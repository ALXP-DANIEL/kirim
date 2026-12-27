import type { Metadata } from 'next'
import { InvoiceForm } from '@/components/invoice-form'
import { DEMO_BUYERS } from '@kirim/api/demo-buyers'
import { api, type Buyer, type Me } from '@/lib/api'

export const metadata: Metadata = { title: 'New invoice' }

export default async function Page() {
  const [earlier, me] = await Promise.all([api<Buyer[]>('/invoices/buyers'), api<Me>('/me')])
  const more = me.demoUntil ? DEMO_BUYERS.filter((d) => !earlier.some((b) => b.tin === d.tin)) : []
  return <InvoiceForm buyers={[...earlier, ...more]} />
}
