-- People, their role in a company, and logins.

create table kr_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table kr_members (
  company_id uuid not null references kr_companies,
  user_id uuid not null references kr_users,
  role text not null check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

create table kr_sessions (
  token_hash bytea primary key,
  user_id uuid not null,
  company_id uuid not null,
  expires_at timestamptz not null,
  -- removing a member ends their sessions at the same moment
  foreign key (company_id, user_id) references kr_members (company_id, user_id) on delete cascade
);

create table kr_login_failures (email_hash bytea not null, at timestamptz not null default now());
create index on kr_login_failures (email_hash, at);

alter table kr_api_keys add column id uuid not null default gen_random_uuid() unique, add column label text not null default 'key';
alter table kr_invoice_events add column who text;   -- null means the system did it

-- Members and API keys follow the same wall as invoices.
grant select, insert, delete on kr_members to kirim_app;
grant insert, delete on kr_api_keys to kirim_app;
grant select (id, company_id, label, created_at) on kr_api_keys to kirim_app;   -- not the hash
alter table kr_members enable row level security;
alter table kr_api_keys enable row level security;
create policy own on kr_members using (company_id = kr_current_company()) with check (company_id = kr_current_company());
create policy own on kr_api_keys using (company_id = kr_current_company()) with check (company_id = kr_current_company());

-- users, sessions and login_failures have no company, so the app cannot touch them directly at all.
create function kr_login_lookup(p_email text, p_email_hash bytea)
  returns table (user_id uuid, password_hash text, company_id uuid, failures bigint)
  language sql security definer set search_path = public, pg_temp as $$
  delete from kr_login_failures where at < now() - interval '15 minutes';
  select u.id, u.password_hash, m.company_id,
         (select count(*) from kr_login_failures f where f.email_hash = p_email_hash)
  from (select 1) one
  left join kr_users u on u.email = p_email
  left join lateral (select x.company_id from kr_members x where x.user_id = u.id order by x.created_at limit 1) m on true $$;

create function kr_login_failed(p_email_hash bytea) returns void
  language sql security definer set search_path = public, pg_temp
  as $$ insert into kr_login_failures (email_hash) values (p_email_hash) $$;

create function kr_start_session(p_hash bytea, p_user uuid, p_company uuid) returns void
  language sql security definer set search_path = public, pg_temp as $$
  delete from kr_sessions where expires_at < now();
  insert into kr_sessions values (p_hash, p_user, p_company, now() + interval '7 days') $$;

create function kr_end_session(p_hash bytea) returns void
  language sql security definer set search_path = public, pg_temp
  as $$ delete from kr_sessions where token_hash = p_hash $$;

create function kr_session_lookup(p_hash bytea)
  returns table (company_id uuid, user_id uuid, role text, name text, email text, company_name text, demo_until timestamptz)
  language sql stable security definer set search_path = public, pg_temp as $$
  select s.company_id, s.user_id, m.role, u.name, u.email, c.supplier->>'name', c.demo_until
  from kr_sessions s
  join kr_members m on m.company_id = s.company_id and m.user_id = s.user_id
  join kr_users u on u.id = s.user_id
  join kr_companies c on c.id = s.company_id
  where s.token_hash = p_hash and s.expires_at > now() $$;

-- Names and emails, but only of the company this transaction runs as.
create function kr_team() returns table (user_id uuid, name text, email text, role text)
  language sql stable security definer set search_path = public, pg_temp as $$
  select u.id, u.name, u.email, m.role from kr_members m join kr_users u on u.id = m.user_id
  where m.company_id = kr_current_company() order by m.created_at $$;

create function kr_add_staff(p_email text, p_name text, p_password_hash text) returns uuid
  language plpgsql security definer set search_path = public, pg_temp as $$
  declare new_id uuid;
  begin
    if kr_current_company() is null then raise exception 'no company'; end if;
    insert into kr_users (email, name, password_hash) values (p_email, p_name, p_password_hash) returning id into new_id;
    insert into kr_members (company_id, user_id, role) values (kr_current_company(), new_id, 'staff');
    return new_id;
  end $$;

do $$ declare f text; begin
  foreach f in array array['kr_login_lookup(text, bytea)', 'kr_login_failed(bytea)', 'kr_start_session(bytea, uuid, uuid)',
    'kr_end_session(bytea)', 'kr_session_lookup(bytea)', 'kr_team()', 'kr_add_staff(text, text, text)'] loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to kirim_app', f);
  end loop;
end $$;
