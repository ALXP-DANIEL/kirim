import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApi } from '../src/app.ts'
import { sampleInvoice, type Stack, startStack } from '../src/dev-stack.ts'
import { Lhdn } from '../src/lhdn.ts'
import { Worker, type WorkerOptions } from '../src/worker.ts'

let s: Stack
let api: INestApplication
let base: string
let workers: Worker[] = []

beforeAll(async () => {
  s = await startStack({ validateMs: 40, searchDelayMs: 40 })
  api = await createApi(s.db)
  await api.listen(0, '127.0.0.1')
  base = await api.getUrl()
})
afterAll(async () => {
  await api?.close()
  await s?.stop()
})
beforeEach(async () => {
  await s.owner.query('delete from jobs') // work left over by the test before
  s.lhdn.docs.length = 0
})
afterEach(async () => {
  s.lhdn.failRandomly(0)
  await Promise.all(workers.map((w) => w.stop()))
  workers = []
})

const FAST = { idleMs: 5, pollMs: 20, retryMs: 25, maxWaitMs: 100, leaseMs: 5000 }
const makeWorker = (o: Partial<WorkerOptions> = {}, lhdn = new Lhdn(s.lhdn.url, 2000)) =>
  new Worker(s.db, lhdn, { ...FAST, secretKey: s.secretKey, ...o })
const run = (o?: Partial<WorkerOptions>) => {
  const w = makeWorker(o)
  workers.push(w)
  return w.start()
}

const call = async (path: string, o: { key?: string; body?: unknown; idem?: string; method?: string } = {}) => {
  const res = await fetch(base + path, {
    method: o.method ?? (o.body ? 'POST' : 'GET'),
    headers: {
      ...(o.key === '' ? {} : { authorization: `Bearer ${o.key ?? s.a.apiKey}` }),
      ...(o.body ? { 'content-type': 'application/json', 'idempotency-key': o.idem ?? randomUUID() } : {}),
    },
    body: o.body ? JSON.stringify(o.body) : undefined,
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : undefined }
}
const create = async (body: unknown = sampleInvoice()) => (await call('/invoices', { body })).body
const until = async (id: string, status: string) => {
  let inv: any
  for (let i = 0; i < 400; i++) {
    inv = (await call(`/invoices/${id}`)).body
    if (inv.status === status) return inv
    await new Promise((ok) => setTimeout(ok, 20))
  }
  throw new Error(`still ${inv.status}, wanted ${status}: ${JSON.stringify(inv.history)}`)
}
const atLhdn = (number: string) => s.lhdn.docs.filter((d) => d.internalId === number)

describe('the normal way', () => {
  it('sends an invoice and gets it valid', async () => {
    const made = await call('/invoices', { body: sampleInvoice() })
    expect(made.status).toBe(202)
    expect(made.body).toMatchObject({ status: 'queued', net: '45.50', tax: '2.25', total: '47.75' })
    run()
    const inv = await until(made.body.id, 'valid')
    expect(inv.history.map((h: any) => h.what)).toEqual(['created', 'sending', 'submitted', 'valid'])
    expect(inv.longId).toBeTruthy()
    expect(atLhdn(inv.number)).toMatchObject([{ uuid: inv.lhdnUuid, total: 4775 }])
  })
  it('tells why LHDN found it invalid', async () => {
    const i = sampleInvoice()
    const inv = await create({ ...i, buyer: { ...i.buyer, tin: 'X0000000000' } })
    run()
    expect((await until(inv.id, 'invalid')).problem.error).toContain('Buyer TIN does not exist')
  })
})

describe('no double invoices', () => {
  it('a double click makes one invoice', async () => {
    const idem = randomUUID()
    const body = sampleInvoice()
    const all = await Promise.all(Array.from({ length: 8 }, () => call('/invoices', { body, idem })))
    expect(new Set(all.map((r) => r.body.id)).size).toBe(1)
    const other = await call('/invoices', { idem, body: { ...body, lines: body.lines.slice(1) } })
    expect(other.status).toBe(409)
  })

  it.each(['silence-after-saving', 'error-after-saving'] as const)('%s: finds it instead of sending again', async (fault) => {
    const inv = await create()
    s.lhdn.failNext(fault)
    run()
    const done = await until(inv.id, 'valid')
    const what = done.history.map((h: any) => h.what)
    expect(what).toContain('found at LHDN, not sending again')
    expect(what.filter((w: string) => w.startsWith('sending'))).toHaveLength(1)
    expect(atLhdn(inv.number)).toHaveLength(1)
  })

  it('error-before-saving: asks several times, then sends again', async () => {
    const inv = await create()
    s.lhdn.failNext('error-before-saving')
    run()
    const what = (await until(inv.id, 'valid')).history.map((h: any) => h.what)
    expect(what).toContain('sending again')
    expect(atLhdn(inv.number)).toHaveLength(1)
  })

  it('a worker that dies after sending does not cause a second one', async () => {
    const inv = await create()
    const lhdn = new Lhdn(s.lhdn.url)
    const real = lhdn.send.bind(lhdn)
    let sent!: () => void
    const wasSent = new Promise<void>((ok) => (sent = ok))
    lhdn.send = async (...args) => {
      await real(...args)
      sent()
      return new Promise(() => {}) // gone, never saves the answer
    }
    void makeWorker({ leaseMs: 200 }, lhdn).once()
    await wasSent
    run()
    await until(inv.id, 'valid')
    expect(atLhdn(inv.number)).toHaveLength(1)
  })

  it('100 invoices, 4 workers, LHDN failing 40% of the time', async () => {
    s.lhdn.failRandomly(0.4)
    const made = await Promise.all(Array.from({ length: 100 }, () => create()))
    expect(new Set(made.map((i) => i.number)).size).toBe(100)
    for (let i = 0; i < 4; i++) run({ maxAttempts: 200 })
    for (const i of made) await until(i.id, 'valid')
    expect(s.lhdn.docs.map((d) => d.internalId).sort()).toEqual(made.map((i) => i.number).sort())
  })
})

describe('trouble', () => {
  it('logs in again when the login ran out', async () => {
    run()
    await until((await create()).id, 'valid')
    s.lhdn.forgetTokens()
    await until((await create()).id, 'valid')
  })
  it('gives up after a while, and goes on when asked', async () => {
    const inv = await create()
    s.lhdn.failNext('too-many-requests', 'too-many-requests')
    run({ maxAttempts: 2 })
    await until(inv.id, 'needs_attention')
    expect(atLhdn(inv.number)).toHaveLength(0)
    expect((await call(`/invoices/${inv.id}/retry`, { method: 'POST' })).status).toBe(202)
    await until(inv.id, 'valid')
    expect((await call(`/invoices/${inv.id}/retry`, { method: 'POST' })).status).toBe(409)
  })
})

describe('companies stay apart', () => {
  it('through the API', async () => {
    const inv = await create()
    expect((await call(`/invoices/${inv.id}`, { key: s.b.apiKey })).status).toBe(404)
    expect((await call('/invoices', { key: s.b.apiKey })).body).toEqual([])
    expect((await call('/invoices', { key: '' })).status).toBe(401)
    expect((await call('/invoices', { key: 'kirim_this_key_does_not_exist' })).status).toBe(401)
  })
  it('in the database, even when the code forgets', async () => {
    await create()
    expect((await s.db.pool.query('select * from invoices')).rowCount).toBe(0)
    const rows = await s.db.asCompany(s.b.id, (tx) => tx.query('select * from invoices'))
    expect(rows.rowCount).toBe(0)
    await expect(
      s.db.asCompany(s.b.id, (tx) => tx.query("insert into jobs (invoice_id, company_id) values (gen_random_uuid(), $1)", [s.a.id])),
    ).rejects.toThrow(/row-level security/)
    await expect(s.db.pool.query('select * from api_keys')).rejects.toThrow(/permission denied/)
  })
  it('history cannot be changed', async () => {
    await expect(s.db.asCompany(s.a.id, (tx) => tx.query('delete from invoice_events'))).rejects.toThrow(/permission denied/)
  })
})

it('says which field is wrong', async () => {
  const i = sampleInvoice()
  const r = await call('/invoices', { body: { ...i, lines: [{ ...i.lines[0], unitPrice: '1.999' }] } })
  expect(r.status).toBe(400)
  expect(r.body.fields[0].path).toBe('lines.0.unitPrice')
})
