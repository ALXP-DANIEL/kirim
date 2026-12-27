// npm run load: how fast is it, and does anything get lost or doubled under pressure?
import { randomUUID } from 'node:crypto'
import { cpus } from 'node:os'
import { createApi } from './app.ts'
import { sampleInvoice, startStack } from './dev-stack.ts'
import { Lhdn } from './lhdn.ts'
import { Worker } from './worker.ts'

const COUNT = Number(process.argv[2] ?? 2000)
const CLIENTS = 20
const WORKERS = 4
const s = await startStack({ validateMs: 200, searchDelayMs: 200 })
const api = await createApi(s.db)
await api.listen(0, '127.0.0.1')
const base = await api.getUrl()
const body = JSON.stringify(sampleInvoice())
const took: number[] = []
let left = COUNT
const start = performance.now()
await Promise.all(
  Array.from({ length: CLIENTS }, async (_, i) => {
    const key = i % 2 ? s.a.apiKey : s.b.apiKey
    while (left-- > 0) {
      const t = performance.now()
      const res = await fetch(`${base}/invoices`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        body,
      })
      await res.arrayBuffer()
      if (res.status !== 202) throw new Error(`HTTP ${res.status}`)
      took.push(performance.now() - t)
    }
  }),
)
const made = performance.now()
s.lhdn.failRandomly(0.05)
const workers = Array.from({ length: WORKERS }, () =>
  new Worker(s.db, new Lhdn(s.lhdn.url), { secretKey: s.secretKey, idleMs: 20, pollMs: 300, retryMs: 300 }).start(),
)
const count = async () => Number((await s.owner.query("select count(*) from kr_invoices where status <> 'valid'")).rows[0].count)
const limit = Date.now() + 90_000
// Invoices that lose their reply wait and ask LHDN first, so the last few are slow on purpose.
// That is why "most" and "all" are measured apart.
let most = 0
for (let n = await count(); n && Date.now() < limit; n = await count()) {
  if (n <= COUNT * 0.1) most ||= performance.now()
  await new Promise((ok) => setTimeout(ok, 50))
}
most ||= performance.now()
const sent = performance.now()
const open = await count()
took.sort((a, b) => a - b)
const ms = (p: number) => `${took[Math.floor(took.length * p)]!.toFixed(0)} ms`
console.log(`${cpus()[0]!.model}, everything on one machine
${COUNT} invoices from ${CLIENTS} clients at once, then ${WORKERS} workers with LHDN failing 5% of the time

Create:   ${(COUNT / ((made - start) / 1000)).toFixed(0)} per second. Half within ${ms(0.5)}, 95% within ${ms(0.95)}, 99% within ${ms(0.99)}
Send:     ${((COUNT * 0.9) / ((most - made) / 1000)).toFixed(0)} per second until valid, for the first 90%
The rest: all valid after ${((sent - made) / 1000).toFixed(0)} s, including those that lost their reply
At LHDN:  ${s.lhdn.docs.length}, doubles: ${s.lhdn.docs.length - new Set(s.lhdn.docs.map((d) => d.owner + d.internalId)).size}, not finished: ${open}`)
await Promise.all(workers.map((w) => w.stop()))
await api.close()
await s.stop()
if (open || s.lhdn.docs.length !== COUNT) process.exit(1)
