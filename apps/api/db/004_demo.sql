-- A private company for every visitor of the public demo, gone after a day.
create table kr_demo_starts (ip_hash bytea not null, at timestamptz not null default now());
create index on kr_demo_starts (at);

create function kr_start_demo(p_company uuid, p_supplier jsonb, p_client text, p_secret text,
                              p_user uuid, p_email text, p_session bytea, p_ip bytea) returns boolean
  language plpgsql security definer set search_path = public, pg_temp as $$
  begin
    delete from kr_demo_starts where at < now() - interval '1 day';
    if (select count(*) >= 500 or count(*) filter (where ip_hash = p_ip and at > now() - interval '1 hour') >= 10
        from kr_demo_starts) then return false; end if;
    insert into kr_demo_starts (ip_hash) values (p_ip);
    insert into kr_companies (id, supplier, lhdn_client_id, lhdn_secret, demo_until)
      values (p_company, p_supplier, p_client, p_secret, now() + interval '1 day');
    -- no password can ever match this, the visitor is logged in directly
    insert into kr_users (id, email, name, password_hash) values (p_user, p_email, 'You', 'none.none');
    insert into kr_members (company_id, user_id, role) values (p_company, p_user, 'owner');
    insert into kr_sessions values (p_session, p_user, p_company, now() + interval '1 day');
    return true;
  end $$;

create function kr_end_demos() returns int
  language plpgsql security definer set search_path = public, pg_temp as $$
  declare gone uuid[]; people uuid[];
  begin
    select array_agg(id) into gone from kr_companies where demo_until < now();
    if gone is null then return 0; end if;
    select array_agg(user_id) into people from kr_members where company_id = any (gone);
    delete from kr_lhdn_docs where owner in (select lhdn_client_id from kr_companies where id = any (gone));
    delete from kr_jobs where company_id = any (gone);
    delete from kr_invoice_events where company_id = any (gone);
    delete from kr_idempotency_keys where company_id = any (gone);
    delete from kr_invoices where company_id = any (gone);
    delete from kr_api_keys where company_id = any (gone);
    delete from kr_members where company_id = any (gone);
    delete from kr_users u where u.id = any (people) and not exists (select 1 from kr_members m where m.user_id = u.id);
    delete from kr_companies where id = any (gone);
    return cardinality(gone);
  end $$;

-- Removing somebody frees their email, unless they also work for another company.
create function kr_remove_staff(p_user uuid) returns boolean
  language plpgsql security definer set search_path = public, pg_temp as $$
  begin
    delete from kr_members where company_id = kr_current_company() and user_id = p_user and role = 'staff';
    if not found then return false; end if;
    delete from kr_users u where u.id = p_user and not exists (select 1 from kr_members m where m.user_id = u.id);
    return true;
  end $$;

-- For places without a program that always runs: how long until there is work? Null when there is none.
create function kr_next_job_ms() returns double precision
  language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(0, extract(epoch from min(greatest(run_at, coalesce(locked_until, run_at))) - now()) * 1000) from kr_jobs $$;

-- What the pretend LHDN remembers. Not part of the product.
create table kr_lhdn_docs (
  uuid text primary key, owner text not null, submission_uid text not null, long_id text not null,
  internal_id text not null, issuer_tin text not null, total bigint not null, received_at bigint not null,
  problem jsonb, cancelled boolean not null default false
);
create index on kr_lhdn_docs (owner, submission_uid);
create table kr_lhdn_seen (print text primary key, at bigint not null);
grant select, insert, update, delete on kr_lhdn_docs, kr_lhdn_seen to kirim_app;
alter table kr_lhdn_docs enable row level security;
alter table kr_lhdn_seen enable row level security;
create policy app on kr_lhdn_docs to kirim_app using (true) with check (true);
create policy app on kr_lhdn_seen to kirim_app using (true) with check (true);

do $$ declare f text; begin
  foreach f in array array['kr_start_demo(uuid, jsonb, text, text, uuid, text, bytea, bytea)', 'kr_end_demos()',
    'kr_remove_staff(uuid)', 'kr_next_job_ms()'] loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to kirim_app', f);
  end loop;
end $$;
