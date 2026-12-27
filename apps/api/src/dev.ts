// npm run dev: everything at once, with pretend companies. Gone when you stop it.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createApi } from './app.ts'
import { DEMO_PASSWORD, sampleInvoice, startStack } from './dev-stack.ts'
import { InvoicesService } from './invoices.service.ts'
import { Lhdn } from './lhdn.ts'
import { Worker } from './worker.ts'

const port = process.env.PORT ?? '3100'
const s = await startStack({ validateMs: 2500, searchDelayMs: 1000 })
const api = await createApi(s.db, { demoKey: s.secretKey })
await api.listen(0, '127.0.0.1')
const worker = new Worker(s.db, new Lhdn(s.lhdn.url), { secretKey: s.secretKey, pollMs: 1500, retryMs: 1500 }).start()

const shop = new InvoicesService(s.db)
const one = sampleInvoice()
await shop.create(s.a.id, 'sample-0001', one, 'Aina')
await shop.create(s.a.id, 'sample-0002', { ...one, buyer: { ...one.buyer, name: 'Pembeli Tersilap Enterprise', tin: 'X0000000000' } }, 'Badrul')
await shop.create(s.a.id, 'sample-0003', { ...one, lines: [{ ...one.lines[0]!, description: 'Catering for 80 people', quantity: '80', unitPrice: '18.90' }] }, 'Aina')

const web = spawn('npx', ['next', process.env.KIRIM_WEB ?? 'dev', '-H', 'localhost', '-p', port], {
  cwd: fileURLToPath(new URL('../../web', import.meta.url)),
  stdio: 'inherit',
  env: { ...process.env, API_URL: await api.getUrl(), KIRIM_DEMO_LOGIN: `aina@contoh.test ${DEMO_PASSWORD}` },
})
let ending = false
const end = async () => {
  if (ending) return
  ending = true
  web.kill('SIGTERM')
  await worker.stop()
  await api.close()
  await s.stop()
  process.exit()
}
process.on('SIGINT', end).on('SIGTERM', end)
web.on('exit', end)
// "f" + Enter loses the next reply from LHDN, to see what happens then
process.stdin.on('data', (d) => {
  if (String(d).trim() === 'f') s.lhdn.failNext('silence-after-saving')
})
process.stdin.unref()
console.log('\nPress f and Enter to lose the next reply from LHDN on purpose.\n')
