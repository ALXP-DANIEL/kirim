import { toUbl, type NewInvoice, type Supplier } from './invoice.ts'
import type { Db, Tx } from './db.ts'
import type { Lhdn, LhdnDoc, Login } from './lhdn.ts'
import { decrypt } from './secrets.ts'

export interface WorkerOptions {
  secretKey: Buffer
  /** how often to look for work */
  idleMs?: number
  /** wait between "is it valid yet?" (LHDN asks for 3 to 5 seconds) */
  pollMs?: number
  /** first wait after a failure. Doubles each time, at most maxWaitMs */
  retryMs?: number
  maxWaitMs?: number
  /** how often LHDN must say "never seen it" before we send again */
  lookupsBeforeResend?: number
  /** after this many tries a person has to look */
  maxAttempts?: number
  leaseMs?: number
}

interface Job {
  invoice_id: string
  company_id: string
  attempts: number
  lock_token: string
}
interface Row {
  id: string
  number: string
  status: string
  body: NewInvoice
  payload: string | null
  sent_at: Date | null
  lookups: number
  submission_uid: string | null
  lhdn_uuid: string | null
  cancel_reason: string | null
  supplier: Supplier
  lhdn_client_id: string
  lhdn_secret: string
}

class LostLease extends Error {}

/**
 * Takes one invoice at a time and moves it one step:
 *
 *   queued -> submitted -> valid | invalid
 *   valid -> cancelling -> cancelled
 *
 * The rule that prevents double invoices: sent_at is saved BEFORE sending. If anything goes
 * wrong after that (no reply, a crash), the next try asks LHDN first and only sends again
 * after LHDN said several times that it does not have the invoice.
 */
export class Worker {
  private readonly o: Required<WorkerOptions>
  private stopping = false
  private running?: Promise<void>
  private wake = () => {}

  constructor(
    private readonly db: Db,
    private readonly lhdn: Lhdn,
    options: WorkerOptions,
  ) {
    this.o = {
      idleMs: 500,
      pollMs: 4000,
      retryMs: 5000,
      maxWaitMs: 15 * 60_000,
      lookupsBeforeResend: 3,
      maxAttempts: 40,
      leaseMs: 120_000,
      ...options,
    }
  }

  start() {
    this.running ??= this.loop()
    return this
  }

  /** Finishes the invoice it is busy with, then stops. */
  async stop() {
    this.stopping = true
    this.wake()
    await this.running
  }

  private async loop() {
    while (!this.stopping) {
      const busy = await this.once().catch((e: Error) => {
        console.error('worker:', e.message)
        return false
      })
      if (!busy && !this.stopping)
        await new Promise<void>((ok) => {
          const t = setTimeout(ok, this.o.idleMs)
          this.wake = () => (clearTimeout(t), ok())
        })
    }
  }

  /**
   * For a host without a program that always runs (Vercel): works for a while after a request, then stops.
   * If it is cut off halfway, the next request picks the job up, the same as after a crash.
   */
  async drain(forMs: number) {
    const end = Date.now() + forMs
    while (Date.now() < end) {
      if (await this.once()) continue
      const wait = (await this.db.pool.query('select kr_next_job_ms() as ms')).rows[0].ms
      if (wait === null || Date.now() + wait > end) return
      await new Promise((ok) => setTimeout(ok, Math.max(50, wait)))
    }
  }

  /** Does one step of one invoice. False when there is nothing to do. */
  async once(): Promise<boolean> {
    const { rows } = await this.db.pool.query<Job>("select * from kr_claim_job($1 * interval '1 millisecond')", [
      this.o.leaseMs,
    ])
    const job = rows[0]
    if (!job) return false
    try {
      await this.step(job)
    } catch (e) {
      if (e instanceof LostLease) return true // another worker has it now
      const wait = (e as { waitMs?: number }).waitMs
      await this.save(job, (tx) => this.later(tx, job, (e as Error).message, wait)).catch((x) => {
        if (!(x instanceof LostLease)) throw x
      })
    }
    return true
  }

  private async step(job: Job) {
    const inv = await this.db.asCompany(job.company_id, async (tx) => {
      const r = await tx.query<Row>(
        `select i.*, c.supplier, c.lhdn_client_id, c.lhdn_secret
         from kr_invoices i join kr_companies c on c.id = i.company_id where i.id = $1`,
        [job.invoice_id],
      )
      return r.rows[0]!
    })
    const login: Login = {
      companyId: job.company_id,
      clientId: inv.lhdn_client_id,
      secret: decrypt(inv.lhdn_secret, this.o.secretKey, job.company_id),
    }
    if (inv.status === 'cancelling') return this.cancel(job, inv, login)
    if (inv.lhdn_uuid) return this.checkStatus(job, inv, login)
    if (inv.sent_at && inv.lookups < this.o.lookupsBeforeResend) return this.lookUp(job, inv, login)
    return this.send(job, inv, login)
  }

  private async send(job: Job, inv: Row, login: Login) {
    // An uncertain invoice is sent again byte for byte: then LHDN itself can spot a double.
    const payload = inv.sent_at ? inv.payload! : toUbl(inv.number, inv.supplier, inv.body, new Date())
    await this.save(job, async (tx) => {
      await tx.query('update kr_invoices set payload = $2, sent_at = coalesce(sent_at, now()), lookups = 0 where id = $1', [
        inv.id,
        payload,
      ])
      await this.event(tx, job, inv.sent_at ? 'sending again' : 'sending')
    })

    const r = await this.lhdn.send(login, inv.number, payload)
    await this.save(job, async (tx) => {
      switch (r.kind) {
        case 'accepted':
          return this.accepted(tx, job, r.uuid, r.submissionUid)
        case 'refused':
          return this.finish(tx, job, 'rejected', r.problem)
        case 'not-sent':
          // LHDN surely does not have THIS try. An older uncertain try stays uncertain.
          if (!inv.sent_at) await tx.query('update kr_invoices set payload = null, sent_at = null where id = $1', [inv.id])
          return this.later(tx, job, `not sent: ${r.why}`, r.waitMs)
        case 'already-there':
        case 'unknown':
          return this.later(tx, job, r.kind === 'unknown' ? `no clear answer: ${r.why}` : 'LHDN says it was sent before')
      }
    })
  }

  private async lookUp(job: Job, inv: Row, login: Login) {
    const doc = await this.lhdn.find(login, inv.number, inv.sent_at!)
    await this.save(job, async (tx) => {
      if (doc) {
        await this.event(tx, job, 'found at LHDN, not sending again')
        return this.accepted(tx, job, doc.uuid, doc.submissionUid)
      }
      await tx.query('update kr_invoices set lookups = lookups + 1 where id = $1', [inv.id])
      await this.later(tx, job, 'not found at LHDN yet')
    })
  }

  private async checkStatus(job: Job, inv: Row, login: Login) {
    const doc = await this.lhdn.status(login, inv.submission_uid!, inv.lhdn_uuid!)
    await this.save(job, async (tx) => {
      if (doc?.status === 'Valid') {
        await tx.query('update kr_invoices set long_id = $2, validated_at = coalesce($3, now()) where id = $1', [
          inv.id,
          doc.longId,
          doc.dateTimeValidated,
        ])
        return this.finish(tx, job, 'valid')
      }
      if (doc?.status === 'Invalid') return this.finish(tx, job, 'invalid', { error: doc.documentStatusReason })
      if (doc?.status === 'Cancelled') return this.finish(tx, job, 'cancelled')
      await tx.query('update kr_jobs set attempts = 0 where invoice_id = $1', [job.invoice_id]) // waiting is not failing
      await this.reschedule(tx, job, this.o.pollMs)
    })
  }

  /** Looks first, because an earlier try may have worked without us hearing about it. */
  private async cancel(job: Job, inv: Row, login: Login) {
    const now = await this.lhdn.status(login, inv.submission_uid!, inv.lhdn_uuid!)
    const refused = now?.status === 'Cancelled' ? undefined : await this.lhdn.cancel(login, inv.lhdn_uuid!, inv.cancel_reason!)
    await this.save(job, async (tx) => {
      if (!refused) return this.finish(tx, job, 'cancelled')
      await this.event(tx, job, 'could not cancel', { error: refused })
      await tx.query('update kr_invoices set cancel_reason = null where id = $1', [inv.id])
      return this.finish(tx, job, 'valid', { error: refused })
    })
  }

  // --- all writes go through save(), which checks that this worker still owns the job ---

  private save(job: Job, work: (tx: Tx) => Promise<unknown>) {
    return this.db.asCompany(job.company_id, async (tx) => {
      const mine = await tx.query('select 1 from kr_jobs where invoice_id = $1 and lock_token = $2 for update', [
        job.invoice_id,
        job.lock_token,
      ])
      if (!mine.rowCount) throw new LostLease()
      await work(tx)
    })
  }

  private event(tx: Tx, job: Job, what: string, detail?: unknown) {
    return tx.query('insert into kr_invoice_events (company_id, invoice_id, what, detail) values ($1, $2, $3, $4)', [
      job.company_id,
      job.invoice_id,
      what,
      detail === undefined ? null : JSON.stringify(detail),
    ])
  }

  private async accepted(tx: Tx, job: Job, uuid: LhdnDoc['uuid'], submissionUid: string) {
    await tx.query("update kr_invoices set status = 'submitted', lhdn_uuid = $2, submission_uid = $3 where id = $1", [
      job.invoice_id,
      uuid,
      submissionUid,
    ])
    await tx.query('update kr_jobs set attempts = 0 where invoice_id = $1', [job.invoice_id])
    await this.event(tx, job, 'submitted', { uuid })
    await this.reschedule(tx, job, this.o.pollMs)
  }

  private async finish(tx: Tx, job: Job, status: string, problem?: unknown) {
    await tx.query('update kr_invoices set status = $2, problem = $3 where id = $1', [
      job.invoice_id,
      status,
      problem === undefined ? null : JSON.stringify(problem),
    ])
    await this.event(tx, job, status, problem)
    await tx.query('delete from kr_jobs where invoice_id = $1', [job.invoice_id])
  }

  private async later(tx: Tx, job: Job, why: string, waitMs?: number) {
    if (job.attempts >= this.o.maxAttempts) return this.finish(tx, job, 'needs_attention', { error: why })
    await this.event(tx, job, 'trying later', { why })
    const wait = Math.min(this.o.retryMs * 2 ** Math.min(job.attempts - 1, 20), this.o.maxWaitMs)
    // some luck in the wait, so that many invoices do not all come back at the same second
    await this.reschedule(tx, job, Math.max(waitMs ?? 0, wait * (0.5 + Math.random() / 2)))
  }

  private reschedule(tx: Tx, job: Job, ms: number) {
    return tx.query(
      `update kr_jobs set run_at = now() + $2 * interval '1 millisecond', lock_token = null, locked_until = null
       where invoice_id = $1`,
      [job.invoice_id, Math.round(ms)],
    )
  }
}
