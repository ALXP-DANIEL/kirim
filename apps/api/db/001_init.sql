-- Every row belongs to a company. The app logs in as kirim_app, and PostgreSQL itself
-- hides the rows of other companies (row level security). A forgotten WHERE cannot leak data.

create table companies (
  id uuid primary key default gen_random_uuid(),
  supplier jsonb not null,
  lhdn_client_id text not null,
  lhdn_secret text not null,           -- encrypted, see secrets.ts
  next_number int not null default 1,
  created_at timestamptz not null default now()
);

create table api_keys (
  key_hash bytea primary key,          -- sha256, the key itself is never stored
  company_id uuid not null references companies,
  created_at timestamptz not null default now()
);

create table invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies,
  number text not null check (number ~ '^[A-Z0-9]{1,50}$'),   -- LHDN search takes no special characters
  status text not null default 'queued'
    check (status in ('queued', 'submitted', 'valid', 'invalid', 'cancelled', 'rejected', 'needs_attention')),
  body jsonb not null,
  net_sen bigint not null,
  tax_sen bigint not null,
  total_sen bigint not null,
  -- sending
  payload text,                        -- the exact document, kept while we do not know if LHDN has it
  sent_at timestamptz,                 -- set BEFORE sending. Set without a uuid = "LHDN may have it"
  lookups int not null default 0,
  submission_uid text,
  lhdn_uuid text unique,
  long_id text,
  problem jsonb,
  created_at timestamptz not null default now(),
  unique (company_id, number),
  unique (company_id, id)
);
create index on invoices (company_id, created_at desc, id);

create table idempotency_keys (
  company_id uuid not null references companies,
  key text not null,
  request_hash bytea not null,
  invoice_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (company_id, key),
  foreign key (company_id, invoice_id) references invoices (company_id, id) deferrable initially deferred
);

-- What happened, in order. The app may add lines but never change or remove them.
create table invoice_events (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  invoice_id uuid not null,
  what text not null,
  detail jsonb,
  at timestamptz not null default now(),
  foreign key (company_id, invoice_id) references invoices (company_id, id)
);
create index on invoice_events (invoice_id, id);

-- The queue. It is saved in the same transaction as the invoice, so none can exist without the other.
create table jobs (
  invoice_id uuid primary key,
  company_id uuid not null,
  run_at timestamptz not null default now(),
  attempts int not null default 0,
  lock_token uuid,
  locked_until timestamptz,
  foreign key (company_id, invoice_id) references invoices (company_id, id)
);
create index on jobs (run_at);

grant usage on schema public to kirim_app;
grant select on companies to kirim_app;
grant update (next_number) on companies to kirim_app;
grant select, insert, update on invoices to kirim_app;
grant select, insert on idempotency_keys, invoice_events to kirim_app;
grant select, insert, update, delete on jobs to kirim_app;

create function current_company() returns uuid language sql stable
  as $$ select nullif(current_setting('app.company_id', true), '')::uuid $$;

alter table companies enable row level security;
create policy own on companies using (id = current_company());
do $$ declare t text; begin
  foreach t in array array['invoices', 'idempotency_keys', 'invoice_events', 'jobs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy own on %I using (company_id = current_company()) with check (company_id = current_company())', t);
  end loop;
end $$;

-- Two small doors through that wall, both run with the rights of the owner.
create function company_for_key(hash bytea) returns uuid
  language sql stable security definer set search_path = public, pg_temp
  as $$ select company_id from api_keys where key_hash = hash $$;

create function claim_job(lease interval)
  returns table (invoice_id uuid, company_id uuid, attempts int, lock_token uuid)
  language sql security definer set search_path = public, pg_temp as $$
  update jobs j set lock_token = gen_random_uuid(), locked_until = now() + lease, attempts = j.attempts + 1
  where j.invoice_id = (
    select q.invoice_id from jobs q
    where q.run_at <= now() and (q.locked_until is null or q.locked_until < now())
    order by q.run_at limit 1
    for update skip locked)          -- many workers, never the same job
  returning j.invoice_id, j.company_id, j.attempts, j.lock_token $$;

revoke execute on function company_for_key(bytea), claim_job(interval) from public;
grant execute on function company_for_key(bytea), claim_job(interval), current_company() to kirim_app;
