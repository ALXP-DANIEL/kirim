import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

export type Tx = pg.PoolClient

export class Db {
  readonly pool: pg.Pool
  private closing = false
  constructor(url: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 10 })
    this.pool.on('error', (e) => this.closing || console.error('database connection lost:', e.message))
  }

  /** Runs work as one company. PostgreSQL hides every other company's rows until it ends. */
  async asCompany<T>(companyId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    const tx = await this.pool.connect()
    let broken: Error | undefined
    try {
      await tx.query('begin')
      await tx.query("select set_config('app.company_id', $1, true)", [companyId])
      const result = await work(tx)
      await tx.query('commit')
      return result
    } catch (e) {
      await tx.query('rollback').catch((r: Error) => (broken = r))
      throw e
    } finally {
      tx.release(broken)
    }
  }

  close() {
    this.closing = true
    return this.pool.end()
  }
}

/** Runs each new file of db/ once, in order. Needs the owner's login, not kirim_app. */
export async function migrate(ownerUrl: string) {
  const dir = new URL('../db/', import.meta.url)
  const c = new pg.Client({ connectionString: ownerUrl })
  await c.connect()
  try {
    await c.query('select pg_advisory_lock(727001)')
    await c.query('create table if not exists migrations (name text primary key, at timestamptz default now())')
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      if ((await c.query('select 1 from migrations where name = $1', [name])).rowCount) continue
      await c.query('begin')
      await c.query(await readFile(new URL(name, dir), 'utf8'))
      await c.query('insert into migrations (name) values ($1)', [name])
      await c.query('commit')
    }
  } finally {
    await c.end()
  }
}
