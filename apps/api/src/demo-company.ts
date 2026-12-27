import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto'
import type { FakeClient } from '@kirim/fake-lhdn'
import type { Db } from './db.ts'
import { address, DEMO_BUYERS } from './demo-buyers.ts'
import type { NewInvoice, Supplier } from './invoice.ts'
import type { InvoicesService } from './invoices.service.ts'
import { encrypt, sha256 } from './secrets.ts'

/** Pretend LHDN logins are calculated, not stored. */
export const demoClient = (key: Buffer) => {
  const secretOf = (id: string) => createHmac('sha256', key).update(`lhdn/${id}`).digest('hex')
  return {
    secretOf,
    lookup: (id: string): FakeClient | undefined =>
      /^demo-C\d{11}-[\da-f-]{36}$/.test(id) ? { secret: secretOf(id), tin: id.slice(5, 17) } : undefined,
  }
}

/** A fresh company with a few invoices. Undefined when there were too many starts. */
export async function startDemo(db: Db, invoices: InvoicesService, key: Buffer, ip: string): Promise<{ token: string } | undefined> {
  const id = randomUUID()
  const tin = `C${randomInt(1e10, 1e11 - 1)}`
  const client = `demo-${tin}-${id}`
  const supplier: Supplier = {
    name: 'Warung Contoh Enterprise', tin, idType: 'BRN', idValue: '202001234567', phone: '+60312345678',
    msic: '56101', activity: 'Restaurant', address,
  }
  const token = `sess_${randomBytes(32).toString('base64url')}`
  const { rows } = await db.pool.query('select kr_start_demo($1, $2, $3, $4, $5, $6, $7, $8) as ok', [
    id, supplier, client, encrypt(demoClient(key).secretOf(client), key, id), randomUUID(), `${id}@demo.invalid`,
    sha256(token), createHmac('sha256', key).update(ip).digest(),
  ])
  if (!rows[0].ok) return undefined
  const line = (description: string, quantity: string, unitPrice: string, tax = 6): NewInvoice['lines'][number] => ({
    description, classification: '022', quantity, unitPrice, taxType: tax ? '02' : '06', taxPercent: tax,
  })
  const samples: NewInvoice[] = [
    { buyer: DEMO_BUYERS[0]!, lines: [line('Nasi lemak set', '3', '12.50'), line('Delivery', '1', '8.00', 0)] },
    { buyer: DEMO_BUYERS[2]!, lines: [line('Teh tarik', '20', '2.80')] },
    { buyer: DEMO_BUYERS[0]!, lines: [line('Catering for 80 people', '80', '18.90')] },
  ]
  for (const [i, s] of samples.entries()) await invoices.create(id, `sample-000${i}`, s, 'You')
  return { token }
}
