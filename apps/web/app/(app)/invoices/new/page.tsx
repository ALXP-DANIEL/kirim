import type { Metadata } from 'next'
import { InvoiceForm } from '@/components/invoice-form'
import { api, type Buyer } from '@/lib/api'

export const metadata: Metadata = { title: 'New invoice' }

export default async function Page() {
  return <InvoiceForm buyers={await api<Buyer[]>('/invoices/buyers')} />
}
