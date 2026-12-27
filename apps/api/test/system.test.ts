import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApi } from '../src/app.ts'
import { DEMO_PASSWORD, sampleInvoice, type Stack, startStack } from '../src/dev-stack.ts'
import { Lhdn } from '../src/lhdn.ts'
import { migrate } from '../src/migrate.ts'
import { Worker, type WorkerOptions } from '../src/worker.ts'

let s: Stack
let api: INestApplication
let base: string
let workers: Worker[] = []

beforeAll(async () => {
  s = await startStack({ validateMs: 40, searchDelayMs: 40 })
  api = await createApi(s.db, { demoKey: s.secretKey })
  await api.listen(0, '127.0.0.1')
  base = await api.getUrl()
})
afterAll(async () => {
  await api?.close()
  await s?.stop()
})
beforeEach(async () => {
  await s.owner.query('delete from kr_jobs') // work left over by the test before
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
    expect((await call('/invoices', { key: s.b.apiKey })).body.invoices).toEqual([])
    expect((await call('/invoices', { key: '' })).status).toBe(401)
    expect((await call('/invoices', { key: 'kirim_this_key_does_not_exist' })).status).toBe(401)
  })
  it('in the database, even when the code forgets', async () => {
    await create()
    expect((await s.db.pool.query('select * from kr_invoices')).rowCount).toBe(0)
    const rows = await s.db.asCompany(s.b.id, (tx) => tx.query('select * from kr_invoices'))
    expect(rows.rowCount).toBe(0)
    await expect(
      s.db.asCompany(s.b.id, (tx) => tx.query("insert into kr_jobs (invoice_id, company_id) values (gen_random_uuid(), $1)", [s.a.id])),
    ).rejects.toThrow(/row-level security/)
    await expect(s.db.pool.query('select * from kr_api_keys')).rejects.toThrow(/permission denied/)
  })
  it('history cannot be changed', async () => {
    await expect(s.db.asCompany(s.a.id, (tx) => tx.query('delete from kr_invoice_events'))).rejects.toThrow(/permission denied/)
  })
})

describe('cancelling', () => {
  let owner: string
  beforeAll(async () => {
    owner = (await call('/login', { key: '', body: { email: 'aina@contoh.test', password: DEMO_PASSWORD } })).body.token
  })
  const cancel = (id: string, key = owner) => call(`/invoices/${id}/cancel`, { key, body: { reason: 'Wrong buyer' } })
  const valid = async () => {
    const inv = await create()
    run()
    return until(inv.id, 'valid')
  }

  it('works once, for the owner', async () => {
    const inv = await valid()
    expect((await cancel(inv.id, s.a.apiKey)).status).toBe(403)
    expect((await cancel(inv.id)).status).toBe(202)
    await until(inv.id, 'cancelled')
    expect(atLhdn(inv.number)[0]!.cancelled).toBe(true)
    expect((await cancel(inv.id)).status).toBe(409)
  })
  it('notices that it worked when the reply is lost', async () => {
    const inv = await valid()
    s.lhdn.failNext('silence-after-saving')
    await cancel(inv.id)
    const done = await until(inv.id, 'cancelled')
    expect(done.history.map((h: any) => h.what)).not.toContain('could not cancel')
  })
  it('is too late after 72 hours', async () => {
    const inv = await valid()
    await s.owner.query("update kr_invoices set validated_at = now() - interval '73 hours' where id = $1", [inv.id])
    expect((await cancel(inv.id)).status).toBe(409)
  })
})

describe('people', () => {
  const login = async (email: string, password = DEMO_PASSWORD) => call('/login', { key: '', body: { email, password } })
  const session = async (email: string) => (await login(email)).body.token as string

  it('log in, are known, and log out', async () => {
    const key = await session(' Aina@Contoh.test ')
    expect((await call('/me', { key })).body).toEqual({
      name: 'Aina',
      email: 'aina@contoh.test',
      role: 'owner',
      companyName: 'Warung Contoh Enterprise',
      demoUntil: null,
    })
    await call('/logout', { key, method: 'POST' })
    expect((await call('/me', { key })).status).toBe(401)
  })
  it('get the same answer for a wrong email and a wrong password', async () => {
    const [a, b] = [await login('badrul@contoh.test', 'wrong'), await login('nobody@contoh.test', 'wrong')]
    expect(a.status).toBe(401)
    expect(a.body).toEqual(b.body)
  })
  it('are locked out after 5 wrong tries, even with the right password', async () => {
    for (let i = 0; i < 5; i++) expect((await login('chong@rekaan.test', 'wrong')).status).toBe(401)
    expect((await login('chong@rekaan.test')).status).toBe(429)
    await s.owner.query('delete from kr_login_failures')
    expect((await login('chong@rekaan.test')).status).toBe(200)
  })
  it('staff and API keys can make invoices but not manage the company', async () => {
    const key = await session('badrul@contoh.test')
    const inv = await call('/invoices', { key, body: sampleInvoice() })
    expect((await call(`/invoices/${inv.body.id}`, { key })).body.history[0].who).toBe('Badrul')
    for (const path of ['/company/team', '/company/keys']) {
      expect((await call(path, { key })).status).toBe(403)
      expect((await call(path)).status).toBe(403)
    }
  })
  it('an owner adds and removes staff, and the removed one is out at once', async () => {
    const key = await session('aina@contoh.test')
    const person = { email: 'Devi@contoh.test', name: 'Devi', password: 'a-long-password' }
    const { id } = (await call('/company/team', { key, body: person })).body
    expect((await call('/company/team', { key, body: person })).status).toBe(409)
    const devi = (await login('devi@contoh.test', person.password)).body.token
    expect((await call('/me', { key: devi })).body.role).toBe('staff')
    const other = await session('chong@rekaan.test')
    expect((await call(`/company/team/${id}`, { key: other, method: 'DELETE' })).status).toBe(404)
    expect((await call('/company/team', { key: other })).body).toHaveLength(1)
    expect((await call(`/company/team/${id}`, { key, method: 'DELETE' })).status).toBe(204)
    expect((await call('/me', { key: devi })).status).toBe(401)
    expect((await call('/company/team', { key, body: person })).status).toBe(201) // the email is free again
  })
  it('API keys work until they are removed', async () => {
    const key = await session('aina@contoh.test')
    const made = (await call('/company/keys', { key, body: { label: 'till' } })).body.key
    expect((await call('/invoices', { key: made })).status).toBe(200)
    const { id } = (await call('/company/keys', { key })).body.find((k: any) => k.label === 'till')
    await call(`/company/keys/${id}`, { key, method: 'DELETE' })
    expect((await call('/invoices', { key: made })).status).toBe(401)
  })
  it('the app itself cannot read passwords', async () => {
    for (const t of ['kr_users', 'kr_sessions', 'kr_login_failures'])
      await expect(s.db.pool.query(`select * from ${t}`)).rejects.toThrow(/permission denied/)
    await expect(s.db.asCompany(s.a.id, (tx) => tx.query('select key_hash from kr_api_keys'))).rejects.toThrow(/permission denied/)
  })
})

describe('the public demo', () => {
  const start = async () => (await call('/demo', { key: '', method: 'POST' })).body.token as string
  afterEach(() => s.owner.query('delete from kr_demo_starts'))

  it('gives every visitor their own company, which works', async () => {
    const [one, two] = [await start(), await start()]
    expect((await call('/me', { key: one })).body).toMatchObject({ role: 'owner', demoUntil: expect.any(String) })
    const mine = (await call('/invoices', { key: one })).body.invoices
    expect(mine).toHaveLength(3)
    expect((await call(`/invoices/${mine[0].id}`, { key: two })).status).toBe(404)
    await makeWorker().drain(3000) // the way it runs on Vercel
    const after = (await call('/invoices', { key: one })).body.invoices.map((i: any) => i.status)
    expect(after).toEqual(['valid', 'invalid', 'valid'])
  })
  it('a buyer with L loses the reply, and still gets one invoice', async () => {
    const key = await start()
    const i = sampleInvoice()
    const { id, number } = (await call('/invoices', { key, body: { ...i, buyer: { ...i.buyer, tin: 'L20000000030' } } })).body
    await makeWorker().drain(3000)
    const done = (await call(`/invoices/${id}`, { key })).body
    expect(done.status).toBe('valid')
    expect(done.history.map((h: any) => h.what)).toContain('found at LHDN, not sending again')
    expect(atLhdn(number).filter((d) => d.issuerTin !== 'C10000000010')).toHaveLength(1)
  })
  it('stops one visitor after 10 starts an hour', async () => {
    for (let i = 0; i < 10; i++) expect(await start()).toBeTruthy()
    expect((await call('/demo', { key: '', method: 'POST' })).status).toBe(429)
  })
  it('cleans up after a day, and leaves real companies alone', async () => {
    const key = await start()
    const count = async () => Number((await s.owner.query('select count(*) from kr_companies')).rows[0].count)
    await s.owner.query("update kr_companies set demo_until = now() - interval '1 minute' where demo_until is not null")
    expect(await count()).toBeGreaterThan(2)
    await s.db.pool.query('select kr_end_demos()')
    expect(await count()).toBe(2)
    expect((await call('/me', { key })).status).toBe(401)
    expect((await s.owner.query("select 1 from kr_users where email like '%@demo.invalid'")).rowCount).toBe(0)
  })
  it('on Supabase, its public roles get nothing', async () => {
    for (const r of ['anon', 'authenticated']) {
      await s.owner.query(`create role ${r}`)
      await s.owner.query(`grant all on all tables in schema public to ${r}; grant execute on all functions in schema public to ${r}`)
    }
    await migrate(s.ownerUrl)
    const { rows } = await s.owner.query(
      `select count(*) filter (where has_table_privilege('anon', c.oid, 'select,insert,update,delete'))::int as open from pg_class c
       where relname like 'kr\\_%' and relkind = 'r'
       union all select count(*) filter (where has_function_privilege('anon', p.oid, 'execute'))::int from pg_proc p where proname like 'kr\\_%'`,
    )
    expect(rows.map((x) => x.open)).toEqual([0, 0])
    expect((await call('/invoices')).status).toBe(200) // and Kirim itself still works
  })
})

describe('the list', () => {
  it('goes through pages without gaps or repeats, and searches', async () => {
    const key = s.b.apiKey
    const odd = sampleInvoice()
    odd.buyer.name = '100%_Rekaan'
    await call('/invoices', { key, body: odd })
    for (let i = 0; i < 60; i++) await call('/invoices', { key, body: sampleInvoice() })
    const one = (await call('/invoices', { key })).body
    const two = (await call(`/invoices?after=${one.invoices.at(-1).id}`, { key })).body
    const all = [...one.invoices, ...two.invoices].map((i: any) => i.number)
    expect([one.more, two.more]).toEqual([true, false])
    expect(new Set(all).size).toBe(all.length)
    expect(all).toEqual([...all].sort().reverse())
    expect((await call('/invoices?search=%25_', { key })).body.invoices).toHaveLength(1)
    expect((await call('/invoices?status=valid', { key })).body.invoices).toEqual([])
    expect((await call('/invoices?status=nonsense', { key })).status).toBe(400)
    expect((await call('/invoices/summary', { key })).body.waiting).toBeGreaterThan(60)
  })
})

it('says which field is wrong', async () => {
  const i = sampleInvoice()
  const r = await call('/invoices', { body: { ...i, lines: [{ ...i.lines[0], unitPrice: '1.999' }] } })
  expect(r.status).toBe(400)
  expect(r.body.fields[0].path).toBe('lines.0.unitPrice')
})
