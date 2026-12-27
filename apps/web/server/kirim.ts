// The API, the worker and the pretend LHDN inside one Vercel project.
// On the Mac these run as separate programs instead, see apps/api/src/dev.ts.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createApi } from '@kirim/api/app'
import { Db } from '@kirim/api/db'
import { demoClient } from '@kirim/api/demo-company'
import { Lhdn } from '@kirim/api/lhdn'
import { databaseStore } from '@kirim/api/lhdn-store'
import { Worker } from '@kirim/api/worker'
import { createFakeLhdn } from '@kirim/fake-lhdn'

const need = (name: string) => {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set`)
  return v
}

async function build() {
  const db = new Db(need('KIRIM_DATABASE_URL'), { max: 4, idleTimeoutMillis: 10_000 })
  const secretKey = Buffer.from(need('KIRIM_SECRET_KEY'), 'hex')
  if (secretKey.length !== 32) throw new Error('KIRIM_SECRET_KEY must be 64 hex characters')
  const app = await createApi(db, { demoKey: secretKey, internalKey: need('KIRIM_INTERNAL_KEY') })
  await app.init()
  const lhdn = createFakeLhdn({ clients: demoClient(secretKey).lookup, tokenKey: secretKey, store: databaseStore(db), validateMs: 2000 })
  const worker = new Worker(db, new Lhdn(`${need('KIRIM_URL')}/api/lhdn`, 10_000), {
    secretKey,
    pollMs: 1500,
    retryMs: 1200,
    leaseMs: 30_000,
  })
  let working: Promise<void> | undefined
  return {
    db,
    api: app.getHttpAdapter().getInstance() as (req: IncomingMessage, res: ServerResponse) => void,
    lhdn,
    /** Finishes what is waiting, one round at a time in this copy of the server. */
    work: () =>
      (working ??= worker
        .drain(20_000)
        .catch((e: Error) => console.error('worker:', e.message))
        .finally(() => (working = undefined))),
  }
}

let ready: ReturnType<typeof build> | undefined
export const kirim = () =>
  (ready ??= build().catch((e) => {
    ready = undefined // try again at the next request
    throw e
  }))
