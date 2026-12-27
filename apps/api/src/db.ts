import pg from 'pg'

export type Tx = pg.PoolClient

export class Db {
  readonly pool: pg.Pool
  private closing = false
  constructor(url: string, options: pg.PoolConfig = {}) {
    this.pool = new pg.Pool({ connectionString: url, max: 10, ...options })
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
