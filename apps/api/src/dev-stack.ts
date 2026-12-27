// A real PostgreSQL, the fake LHDN and two pretend companies. Used by the demo and the tests.
// Everything lives in a temporary folder and is gone afterwards.
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type FakeClient, type FakeOptions, startFakeLhdn } from '@kirim/fake-lhdn'
import EmbeddedPostgres from 'embedded-postgres'
import pg from 'pg'
import { Db } from './db.ts'
import { demoClient } from './demo-company.ts'
import type { NewInvoice, Supplier } from './invoice.ts'
import { migrate } from './migrate.ts'
import { encrypt, hashPassword, sha256 } from './secrets.ts'

/** Only for the pretend people in the pretend companies. */
export const DEMO_PASSWORD = 'nasi-lemak-ayam'

const freePort = () =>
  new Promise<number>((ok) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => ok(port))
    })
  })

const supplier = (name: string, tin: string): Supplier => ({
  name,
  tin,
  idType: 'BRN',
  idValue: '202001234567',
  phone: '+60312345678',
  msic: '56101',
  activity: 'Restaurant',
  address: { line: '1 Jalan Contoh', city: 'Shah Alam', postcode: '40000', state: '10', country: 'MYS' },
})

export const sampleInvoice = (over: Partial<NewInvoice> = {}): NewInvoice => ({
  buyer: {
    name: 'Kedai Buku Rekaan Sdn Bhd',
    tin: 'C20000000020',
    idType: 'BRN',
    idValue: '202007654321',
    phone: '+60387654321',
    address: { line: '2 Jalan Rekaan', city: 'Kajang', postcode: '43000', state: '10', country: 'MYS' },
  },
  lines: [
    { description: 'Nasi lemak set', classification: '022', quantity: '3', unitPrice: '12.50', taxType: '02', taxPercent: 6 },
    { description: 'Delivery', classification: '022', quantity: '1', unitPrice: '8.00', taxType: '06', taxPercent: 0 },
  ],
  ...over,
})

export async function startStack(fake: Omit<FakeOptions, 'clients'> = {}) {
  const secretKey = randomBytes(32)
  const dir = await mkdtemp(join(tmpdir(), 'kirim-'))
  const port = await freePort()
  const password = randomBytes(12).toString('hex')
  const postgres = new EmbeddedPostgres({
    databaseDir: join(dir, 'pg'),
    port,
    user: 'owner',
    password,
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: () => {},
  })
  await postgres.initialise()
  await postgres.start()
  const ownerUrl = `postgres://owner:${password}@127.0.0.1:${port}/postgres`
  const owner = new pg.Pool({ connectionString: ownerUrl, max: 2 })
  owner.on('error', () => {}) // PostgreSQL may stop a moment before the last connection is closed
  await owner.query(`create role kirim_app login password '${password}'`)
  await migrate(ownerUrl)

  const fixed: Record<string, FakeClient> = {
    'client-a': { secret: 'secret-a', tin: 'C10000000010' },
    'client-b': { secret: 'secret-b', tin: 'C10000000099' },
  }
  const lhdn = await startFakeLhdn({
    ...fake,
    clients: (id) => fixed[id] ?? demoClient(secretKey).lookup(id),
  })
  const addCompany = async (name: string, tin: string, client: string, secret: string) => {
    const id = randomUUID()
    const apiKey = `kirim_${randomBytes(24).toString('base64url')}`
    await owner.query('insert into kr_companies (id, supplier, lhdn_client_id, lhdn_secret) values ($1, $2, $3, $4)', [
      id,
      supplier(name, tin),
      client,
      encrypt(secret, secretKey, id),
    ])
    await owner.query('insert into kr_api_keys (key_hash, company_id) values ($1, $2)', [sha256(apiKey), id])
    return { id, apiKey }
  }
  const addUser = async (companyId: string, role: 'owner' | 'staff', name: string, email: string) => {
    const { rows } = await owner.query('insert into kr_users (email, name, password_hash) values ($1, $2, $3) returning id', [
      email,
      name,
      await hashPassword(DEMO_PASSWORD),
    ])
    await owner.query('insert into kr_members (company_id, user_id, role) values ($1, $2, $3)', [companyId, rows[0].id, role])
  }
  const a = await addCompany('Warung Contoh Enterprise', 'C10000000010', 'client-a', 'secret-a')
  const b = await addCompany('Bengkel Rekaan Sdn Bhd', 'C10000000099', 'client-b', 'secret-b')
  await addUser(a.id, 'owner', 'Aina', 'aina@contoh.test')
  await addUser(a.id, 'staff', 'Badrul', 'badrul@contoh.test')
  await addUser(b.id, 'owner', 'Chong', 'chong@rekaan.test')
  const appUrl = `postgres://kirim_app:${password}@127.0.0.1:${port}/postgres`
  const db = new Db(appUrl)
  return {
    a,
    b,
    db,
    lhdn,
    owner,
    ownerUrl,
    appUrl,
    secretKey,
    async stop() {
      await lhdn.stop()
      await db.close()
      await owner.end()
      await postgres.stop()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
export type Stack = Awaited<ReturnType<typeof startStack>>
