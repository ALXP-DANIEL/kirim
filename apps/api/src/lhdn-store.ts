import type { Doc, Store } from '@kirim/fake-lhdn'
import type { Db } from './db.ts'

const doc = (r: any): Doc => ({
  uuid: r.uuid, submissionUid: r.submission_uid, longId: r.long_id, internalId: r.internal_id, owner: r.owner,
  issuerTin: r.issuer_tin, total: Number(r.total), receivedAt: Number(r.received_at),
  problem: r.problem ?? undefined, cancelled: r.cancelled,
})

/** Memory for the pretend LHDN on a host where nothing stays in memory between requests. */
export const databaseStore = (db: Db): Store => ({
  async add(docs, print) {
    for (const d of docs)
      await db.pool.query(
        `insert into kr_lhdn_docs (uuid, owner, submission_uid, long_id, internal_id, issuer_tin, total, received_at, problem)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [d.uuid, d.owner, d.submissionUid, d.longId, d.internalId, d.issuerTin, d.total, d.receivedAt, d.problem ? JSON.stringify(d.problem) : null],
      )
    await db.pool.query('delete from kr_lhdn_seen where at < $1', [Date.now() - 600_000])
    await db.pool.query('insert into kr_lhdn_seen values ($1, $2) on conflict (print) do update set at = excluded.at', [print, Date.now()])
  },
  async seenAt(print) {
    const { rows } = await db.pool.query('select at from kr_lhdn_seen where print = $1', [print])
    return rows[0] && Number(rows[0].at)
  },
  async of(owner) {
    return (await db.pool.query('select * from kr_lhdn_docs where owner = $1 order by received_at', [owner])).rows.map(doc)
  },
  async cancel(uuid) {
    await db.pool.query('update kr_lhdn_docs set cancelled = true where uuid = $1', [uuid])
  },
})
