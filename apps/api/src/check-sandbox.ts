import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { Buyer, Supplier, toUbl } from './invoice.ts'
import { Lhdn, type LhdnDoc } from './lhdn.ts'

/**
 * Sends one RM 1.00 invoice to the LHDN sandbox, finds it by number, waits for the result and cancels it.
 * Only the sandbox (or a simulator on this computer) is allowed: the real system makes real tax documents.
 *
 *   npm run lhdn:check            reads ~/.config/kirim/lhdn-sandbox.json (chmod 600)
 */
const SANDBOX = 'https://preprod-api.myinvois.hasil.gov.my'
const url = process.env.LHDN_CHECK_URL ?? SANDBOX
if (url !== SANDBOX && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('only the LHDN sandbox or this computer')

const file = process.env.LHDN_CHECK_FILE ?? `${homedir()}/.config/kirim/lhdn-sandbox.json`
if (!existsSync(file)) stop(`Missing ${file}. See docs/sandbox.md`)
if (statSync(file).mode & 0o077) stop(`Others can read ${file}. Run: chmod 600 ${file}`)

const parsed = z
  .object({ clientId: z.string().min(1), clientSecret: z.string().min(1), supplier: Supplier, buyer: Buyer.optional() })
  .safeParse(JSON.parse(readFileSync(file, 'utf8')))
// names of the wrong fields only: the values are private
if (!parsed.success) stop(`Fix these in ${file}: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`)
const { clientId, clientSecret, supplier, buyer } = parsed.data!

const lhdn = new Lhdn(url)
const login = { companyId: 'check', clientId, secret: clientSecret }
const number = `KIRIMTEST${Date.now()}`
const line = { description: 'Kirim sandbox test', classification: '022', quantity: '1', unitPrice: '1.00', taxType: '06' as const, taxPercent: 0 }
const { name, tin, idType, idValue, phone, address } = supplier
const document = toUbl(number, supplier, { buyer: buyer ?? { name, tin, idType, idValue, phone, address }, lines: [line] }, new Date())

const sentAt = new Date()
const sent = await lhdn.send(login, number, document)
if (sent.kind === 'not-sent') stop(`Not sent: ${sent.why}`)
if (sent.kind === 'refused') stop(`LHDN refused it: ${JSON.stringify(sent.problem, null, 2)}`)
console.log(`1. sent ${number}: ${sent.kind}`)

const found = await until('found by its number', () => lhdn.find(login, number, sentAt))
console.log('2. found by its number, so a lost reply can be repaired')

const done = await until('a result', async () => {
  const d = await lhdn.status(login, found.submissionUid, found.uuid)
  return d?.status === 'Submitted' ? undefined : d
})
console.log(`3. result: ${done.status}${done.documentStatusReason ? ` (${done.documentStatusReason})` : ''}`)
if (done.status !== 'Valid') stop('LHDN did not find it valid. Open it in the sandbox portal to see why.')

const no = await lhdn.cancel(login, found.uuid, 'Kirim sandbox test')
if (no) stop(`Could not cancel: ${no}`)
console.log('4. cancelled. Everything works.')

async function until(what: string, look: () => Promise<LhdnDoc | undefined>): Promise<LhdnDoc> {
  let last = 'nothing yet'
  for (const end = Date.now() + 60_000; Date.now() < end; await sleep(4000)) {
    try {
      const d = await look()
      if (d) return d
    } catch (e) {
      last = (e as Error).message // the sandbox stalls now and then
    }
  }
  return stop(`Waited a minute for ${what}: ${last}`)
}

function stop(why: string): never {
  console.error(why)
  process.exit(1)
}
