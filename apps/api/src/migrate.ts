import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

/** Runs each new file of db/ once, in order. Needs the owner's login, not kirim_app. */
export async function migrate(ownerUrl: string, options: pg.ClientConfig = {}) {
  const dir = new URL('../db/', import.meta.url)
  const c = new pg.Client({ connectionString: ownerUrl, ...options })
  await c.connect()
  try {
    await c.query('select pg_advisory_lock(727001)')
    await c.query('create table if not exists kr_migrations (name text primary key, at timestamptz default now())')
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      if ((await c.query('select 1 from kr_migrations where name = $1', [name])).rowCount) continue
      await c.query('begin')
      await c.query(await readFile(new URL(name, dir), 'utf8'))
      await c.query('insert into kr_migrations (name) values ($1)', [name])
      await c.query('commit')
    }
    await c.query(CLOSE_DOORS)
  } finally {
    await c.end()
  }
}

/**
 * Supabase opens every new table and function in "public" to its web API. Kirim does not use that API,
 * so its roles lose all rights here, after every migration. On plain PostgreSQL those roles do not exist.
 */
const CLOSE_DOORS = `do $$ declare r text; x record; begin
  for x in select c.oid::regclass as name from pg_class c
           where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'kr\\_%' loop
    execute format('alter table %s enable row level security', x.name);
  end loop;
  for r in select rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    for x in select c.oid::regclass as name from pg_class c
             where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'kr\\_%' loop
      execute format('revoke all on %s from %I', x.name, r);
    end loop;
    for x in select p.oid::regprocedure as name from pg_proc p
             where p.pronamespace = 'public'::regnamespace and p.proname like 'kr\\_%' loop
      execute format('revoke all on function %s from public, %I', x.name, r);
    end loop;
  end loop;
end $$`
