-- People, their role in a company, and logins.

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table members (
  company_id uuid not null references companies,
  user_id uuid not null references users,
  role text not null check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

create table sessions (
  token_hash bytea primary key,
  user_id uuid not null,
  company_id uuid not null,
  expires_at timestamptz not null,
  -- removing a member ends their sessions at the same moment
  foreign key (company_id, user_id) references members (company_id, user_id) on delete cascade
);

create table login_failures (email_hash bytea not null, at timestamptz not null default now());
create index on login_failures (email_hash, at);

alter table api_keys add column id uuid not null default gen_random_uuid() unique, add column label text not null default 'key';
alter table invoice_events add column who text;   -- null means the system did it

-- Members and API keys follow the same wall as invoices.
grant select, insert, delete on members to kirim_app;
grant insert, delete on api_keys to kirim_app;
grant select (id, company_id, label, created_at) on api_keys to kirim_app;   -- not the hash
alter table members enable row level security;
alter table api_keys enable row level security;
create policy own on members using (company_id = current_company()) with check (company_id = current_company());
create policy own on api_keys using (company_id = current_company()) with check (company_id = current_company());

-- users, sessions and login_failures have no company, so the app cannot touch them directly at all.
create function login_lookup(p_email text, p_email_hash bytea)
  returns table (user_id uuid, password_hash text, company_id uuid, failures bigint)
  language sql security definer set search_path = public, pg_temp as $$
  delete from login_failures where at < now() - interval '15 minutes';
  select u.id, u.password_hash, m.company_id,
         (select count(*) from login_failures f where f.email_hash = p_email_hash)
  from (select 1) one
  left join users u on u.email = p_email
  left join lateral (select x.company_id from members x where x.user_id = u.id order by x.created_at limit 1) m on true $$;

create function login_failed(p_email_hash bytea) returns void
  language sql security definer set search_path = public, pg_temp
  as $$ insert into login_failures (email_hash) values (p_email_hash) $$;

create function start_session(p_hash bytea, p_user uuid, p_company uuid) returns void
  language sql security definer set search_path = public, pg_temp as $$
  delete from sessions where expires_at < now();
  insert into sessions values (p_hash, p_user, p_company, now() + interval '7 days') $$;

create function end_session(p_hash bytea) returns void
  language sql security definer set search_path = public, pg_temp
  as $$ delete from sessions where token_hash = p_hash $$;

create function session_lookup(p_hash bytea)
  returns table (company_id uuid, user_id uuid, role text, name text, email text, company_name text)
  language sql stable security definer set search_path = public, pg_temp as $$
  select s.company_id, s.user_id, m.role, u.name, u.email, c.supplier->>'name'
  from sessions s
  join members m on m.company_id = s.company_id and m.user_id = s.user_id
  join users u on u.id = s.user_id
  join companies c on c.id = s.company_id
  where s.token_hash = p_hash and s.expires_at > now() $$;

-- Names and emails, but only of the company this transaction runs as.
create function team() returns table (user_id uuid, name text, email text, role text)
  language sql stable security definer set search_path = public, pg_temp as $$
  select u.id, u.name, u.email, m.role from members m join users u on u.id = m.user_id
  where m.company_id = current_company() order by m.created_at $$;

create function add_staff(p_email text, p_name text, p_password_hash text) returns uuid
  language plpgsql security definer set search_path = public, pg_temp as $$
  declare new_id uuid;
  begin
    if current_company() is null then raise exception 'no company'; end if;
    insert into users (email, name, password_hash) values (p_email, p_name, p_password_hash) returning id into new_id;
    insert into members (company_id, user_id, role) values (current_company(), new_id, 'staff');
    return new_id;
  end $$;

do $$ declare f text; begin
  foreach f in array array['login_lookup(text, bytea)', 'login_failed(bytea)', 'start_session(bytea, uuid, uuid)',
    'end_session(bytea)', 'session_lookup(bytea)', 'team()', 'add_staff(text, text, text)'] loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to kirim_app', f);
  end loop;
end $$;
