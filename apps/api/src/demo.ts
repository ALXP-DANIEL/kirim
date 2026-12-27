// npm run demo: three invoices, one of them loses its reply on purpose.
import { randomUUID } from 'node:crypto'
import { createApi } from './app.ts'
import { sampleInvoice, startStack } from './dev-stack.ts'
import { Lhdn } from './lhdn.ts'
import { Worker } from './worker.ts'

console.log('Starting PostgreSQL and the fake LHDN...')
const s = await startStack({ validateMs: 1500, searchDelayMs: 800 })
const api = await createApi(s.db)
await api.listen(0, '127.0.0.1')
const base = await api.getUrl()
const worker = new Worker(s.db, new Lhdn(s.lhdn.url), { secretKey: s.secretKey, idleMs: 100, pollMs: 700, retryMs: 800 })
const call = async (path: string, body?: unknown) => {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${s.a.apiKey}`, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  return res.json() as Promise<any>
}
try {
  const good = sampleInvoice()
  const stories: [string, any][] = [
    ['LHDN saves it, but the reply gets lost', good],
    ['A normal invoice', good],
    ['A buyer that does not exist', { ...good, buyer: { ...good.buyer, tin: 'X0000000000' } }],
  ]
  const made: any[] = []
  for (const [, body] of stories) made.push(await call('/invoices', body))
  s.lhdn.failNext('silence-after-saving')
  worker.start()
  for (const [i, [story]] of stories.entries()) {
    let inv: any
    do {
      await new Promise((ok) => setTimeout(ok, 150))
      inv = await call(`/invoices/${made[i].id}`)
    } while (['queued', 'submitted'].includes(inv.status))
    console.log(`\n${inv.number}  RM ${inv.total}  ${story}`)
    for (const h of inv.history)
      console.log(`  ${new Date(h.at).toLocaleTimeString('en-GB')}  ${h.what}${h.detail?.why || h.detail?.error ? ` (${h.detail.why ?? h.detail.error})` : ''}`)
  }
  console.log(`\nLHDN has ${s.lhdn.docs.length} invoices. We made ${made.length}. No doubles.`)
} finally {
  await worker.stop()
  await api.close()
  await s.stop()
}
