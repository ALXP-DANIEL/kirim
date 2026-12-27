import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import { Db } from './db.ts'
import { type Buyer, type NewInvoice, totals } from './invoice.ts'
import { formatSen } from './money.ts'
import { sha256 } from './secrets.ts'

const FIELDS = `id, number, status, net_sen, tax_sen, total_sen, lhdn_uuid, long_id, problem, created_at, validated_at, cancel_reason, body->'buyer'->>'name' as buyer_name`
const view = (r: any) => ({
  id: r.id as string,
  number: r.number as string,
  status: r.status as string,
  net: formatSen(BigInt(r.net_sen)),
  tax: formatSen(BigInt(r.tax_sen)),
  total: formatSen(BigInt(r.total_sen)),
  lhdnUuid: r.lhdn_uuid as string | null,
  longId: r.long_id as string | null,
  problem: r.problem as unknown,
  createdAt: r.created_at as Date,
  /** LHDN stops taking cancellations 72 hours after it found the invoice valid */
  cancelUntil: r.status === 'valid' && r.validated_at ? new Date(r.validated_at.getTime() + 72 * 3600_000) : null,
  cancelReason: r.cancel_reason as string | null,
  buyerName: (r.buyer_name ?? r.body?.buyer?.name) as string,
})

@Injectable()
export class InvoicesService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** Saves the invoice and its job together. The same key twice gives the same invoice back. */
  create(companyId: string, key: string, input: NewInvoice, who: string) {
    const hash = sha256(JSON.stringify(input))
    const sum = totals(input.lines)
    return this.db.asCompany(companyId, async (tx) => {
      // This also makes requests of one company wait for each other, so numbers have no gaps.
      const c = await tx.query('update kr_companies set next_number = next_number + 1 where id = $1 returning next_number, demo_until', [
        companyId,
      ])
      const old = await tx.query(
        `select k.request_hash, i.* from kr_idempotency_keys k join kr_invoices i on i.id = k.invoice_id where k.key = $1`,
        [key],
      )
      if (old.rows[0]) {
        if (!hash.equals(old.rows[0].request_hash))
          throw new ConflictException('This Idempotency-Key was used for a different invoice')
        await tx.query('update kr_companies set next_number = next_number - 1 where id = $1', [companyId])
        return view(old.rows[0])
      }
      const n = c.rows[0].next_number - 1
      if (c.rows[0].demo_until && n > 100) throw new ConflictException('The demo stops at 100 invoices')
      const number = `INV${new Date().getFullYear()}${String(n).padStart(6, '0')}`
      const { rows } = await tx.query(
        `insert into kr_invoices (company_id, number, body, net_sen, tax_sen, total_sen)
         values ($1, $2, $3, $4, $5, $6) returning ${FIELDS}`,
        [companyId, number, JSON.stringify(input), sum.net, sum.tax, sum.total],
      )
      const id = rows[0].id
      await tx.query('insert into kr_idempotency_keys (company_id, key, request_hash, invoice_id) values ($1, $2, $3, $4)', [
        companyId,
        key,
        hash,
        id,
      ])
      await tx.query("insert into kr_invoice_events (company_id, invoice_id, what, who) values ($1, $2, 'created', $3)", [companyId, id, who])
      await tx.query('insert into kr_jobs (company_id, invoice_id) values ($1, $2)', [companyId, id])
      return view(rows[0])
    })
  }

  /** Newest first, 50 at a time. "after" is the id of the last invoice already seen. */
  list(companyId: string, f: { status?: string; search?: string; after?: string } = {}) {
    return this.db.asCompany(companyId, async (tx) => {
      const like = f.search ? `%${f.search.replace(/[\\%_]/g, '\\$&')}%` : null
      const { rows } = await tx.query(
        `select ${FIELDS} from kr_invoices
         where ($1::text is null or status = any (string_to_array($1, ',')))
           and ($2::text is null or number ilike $2 or body->'buyer'->>'name' ilike $2)
           and ($3::uuid is null or (created_at, number) < (select created_at, number from kr_invoices where id = $3))
         order by created_at desc, number desc limit 51`,
        [f.status ?? null, like, f.after ?? null],
      )
      return { invoices: rows.slice(0, 50).map(view), more: rows.length > 50 }
    })
  }

  /** This month in numbers, for the top of the list. */
  summary(companyId: string) {
    return this.db.asCompany(companyId, async (tx) => {
      const { rows } = await tx.query(
        `select count(*) filter (where status = 'valid')::int as valid,
                coalesce(sum(total_sen) filter (where status = 'valid'), 0) as valid_sen,
                count(*) filter (where status in ('queued', 'submitted', 'cancelling'))::int as waiting,
                count(*) filter (where status in ('invalid', 'rejected', 'needs_attention'))::int as problems
         from kr_invoices
         where created_at >= date_trunc('month', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur'`,
      )
      const r = rows[0]
      return { valid: r.valid, validTotal: formatSen(BigInt(r.valid_sen)), waiting: r.waiting, problems: r.problems }
    })
  }

  /** Buyers of earlier invoices, so nobody types an address twice. */
  buyers(companyId: string): Promise<Buyer[]> {
    return this.db.asCompany(companyId, async (tx) => {
      const { rows } = await tx.query(
        `select buyer from (
           select distinct on (body->'buyer'->>'tin', body->'buyer'->>'idValue') body->'buyer' as buyer, created_at
           from kr_invoices where status = 'valid'
           order by body->'buyer'->>'tin', body->'buyer'->>'idValue', created_at desc) b
         order by created_at desc limit 100`,
      )
      return rows.map((r) => r.buyer)
    })
  }

  get(companyId: string, id: string) {
    return this.db.asCompany(companyId, async (tx) => {
      const { rows } = await tx.query(`select ${FIELDS}, body from kr_invoices where id = $1`, [id])
      if (!rows[0]) throw new NotFoundException('No such invoice')
      const events = await tx.query('select what, detail, at, who from kr_invoice_events where invoice_id = $1 order by id', [id])
      return { ...view(rows[0]), ...(rows[0].body as NewInvoice), history: events.rows }
    })
  }

  /** For an invoice that gave up. It goes on where it stopped, so it still asks LHDN before sending. */
  retry(companyId: string, id: string, who: string) {
    return this.db.asCompany(companyId, async (tx) => {
      const { rowCount } = await tx.query(
        `update kr_invoices set problem = null, status = case when cancel_reason is not null then 'cancelling' when lhdn_uuid is null then 'queued' else 'submitted' end
         where id = $1 and status = 'needs_attention'`,
        [id],
      )
      if (!rowCount) throw new ConflictException('Only an invoice that needs attention can be tried again')
      await tx.query("insert into kr_invoice_events (company_id, invoice_id, what, who) values ($1, $2, 'retry asked', $3)", [companyId, id, who])
      await tx.query('insert into kr_jobs (company_id, invoice_id) values ($1, $2)', [companyId, id])
    })
  }

  cancel(companyId: string, id: string, reason: string, who: string) {
    return this.db.asCompany(companyId, async (tx) => {
      const { rowCount } = await tx.query(
        `update kr_invoices set status = 'cancelling', cancel_reason = $2, problem = null
         where id = $1 and status = 'valid' and validated_at > now() - interval '72 hours'`,
        [id, reason],
      )
      if (!rowCount) throw new ConflictException('Only a valid invoice can be cancelled, within 72 hours')
      await tx.query(
        "insert into kr_invoice_events (company_id, invoice_id, what, who, detail) values ($1, $2, 'cancel asked', $3, $4)",
        [companyId, id, who, JSON.stringify({ why: reason })],
      )
      await tx.query('insert into kr_jobs (company_id, invoice_id) values ($1, $2)', [companyId, id])
    })
  }
}
