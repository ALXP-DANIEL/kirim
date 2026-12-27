import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { totals } from '@kirim/api/invoice'
import { formatSen, parseDecimal } from '@kirim/api/money'
import { AutoRefresh } from '@/components/auto-refresh'
import { CancelInvoice, PrintButton, RetryButton } from '@/components/buttons'
import { api, ApiError, type InvoiceDetail, type Me } from '@/lib/api'
import { day, EVENTS, rm, STATES, status, time, TONE } from '@/lib/words'

const load = cache(async (id: string) => {
  try {
    return await api<InvoiceDetail>(`/invoices/${encodeURIComponent(id)}`)
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound()
    throw e
  }
})
export async function generateMetadata({ params }: PageProps<'/invoices/[id]'>): Promise<Metadata> {
  return { title: (await load((await params).id)).number }
}

export default async function Page({ params }: PageProps<'/invoices/[id]'>) {
  const [inv, me] = await Promise.all([load((await params).id), api<Me>('/me')])
  const s = status(inv.status)
  const waiting = ['queued', 'submitted', 'cancelling'].includes(inv.status)
  const each = totals(inv.lines).lines
  const a = inv.buyer.address
  return (
    <>
      <AutoRefresh on={waiting} />
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="py-2 text-sm font-medium text-brand">All invoices</Link>
        <PrintButton />
      </div>
      <div className="grid items-start gap-5 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_19rem]">
        <article className="sheet p-5 sm:p-8">
          <header className="flex flex-wrap items-start justify-between gap-6">
            <div>
              <h1 className="text-2xl font-bold tracking-tight tabular-nums">{inv.number}</h1>
              <p className="text-soft">{day(inv.createdAt)}</p>
            </div>
            <p key={inv.status} role="status" className={`${waiting ? 'animate-pulse font-semibold' : 'stamp rounded px-4 py-1 text-xl font-bold uppercase'} ${TONE[s.tone]}`}>
              {s.label}
            </p>
          </header>
          {inv.problem?.error && (
            <div className="mt-6 border-t-2 border-bad pt-3">
              <p className="font-semibold text-bad">What is wrong</p>
              <p>{inv.problem.error}</p>
              {inv.status === 'needs_attention' && <RetryButton id={inv.id} />}
              {['invalid', 'rejected'].includes(inv.status) && <p className="mt-1 text-sm text-soft">LHDN will not count this invoice. Make a new one with the mistake fixed.</p>}
            </div>
          )}
          <div className="mt-6 text-sm">
            <p className="text-soft">For</p>
            <p className="text-base font-semibold">{inv.buyer.name}</p>
            <p>{a.line}, {a.postcode} {a.city}, {STATES.find(([c]) => c === a.state)?.[1]}</p>
            <p className="text-soft">TIN {inv.buyer.tin}, {inv.buyer.idType} {inv.buyer.idValue}</p>
          </div>
          <div className="mt-6">
            <table className="w-full text-sm tabular-nums">
              <thead className="border-b border-rule text-left text-soft">
                <tr><th className="py-2 font-medium">Item</th><th className="hidden px-3 text-right font-medium sm:table-cell">Quantity</th><th className="hidden px-3 text-right font-medium sm:table-cell">Price</th><th className="px-3 text-right font-medium">Tax</th><th className="text-right font-medium">Amount</th></tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {inv.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="py-2 break-words">
                      {l.description}
                      <span className="block text-soft sm:hidden">{l.quantity} × {rm(formatSen(parseDecimal(l.unitPrice, 2)))}</span>
                    </td>
                    <td className="hidden px-3 text-right sm:table-cell">{l.quantity}</td>
                    <td className="hidden px-3 text-right sm:table-cell">{rm(formatSen(parseDecimal(l.unitPrice, 2)))}</td>
                    <td className="px-3 text-right">{l.taxPercent ? `${l.taxPercent}%` : '–'}</td>
                    <td className="text-right">{rm(formatSen(each[i]!.net))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="mt-4 ml-auto grid max-w-64 grid-cols-2 gap-y-1 text-right tabular-nums">
            <dt className="text-soft">Before tax</dt><dd>{rm(inv.net)}</dd>
            <dt className="text-soft">Tax</dt><dd>{rm(inv.tax)}</dd>
            <dt className="border-t border-rule pt-1 text-lg font-bold">Total</dt><dd className="border-t border-rule pt-1 text-lg font-bold">RM {rm(inv.total)}</dd>
          </dl>
          {inv.lhdnUuid && <p className="mt-8 text-xs break-all text-soft">LHDN number {inv.lhdnUuid}</p>}
        </article>

        <section className="sheet no-print p-5">
          <h2 className="mb-3 font-semibold">What happened</h2>
          <ol className="grid gap-3 text-sm">
            {inv.history.map((h, i) => (
              <li key={i} className="grid grid-cols-[auto_1fr] gap-x-4">
                <time dateTime={h.at} className="text-soft tabular-nums">{time(h.at)}</time>
                <span>
                  {EVENTS[h.what] ?? h.what}{h.who && ` by ${h.who}`}
                  {h.detail?.why && <span className="block text-soft">{h.detail.why}</span>}
                </span>
              </li>
            ))}
          </ol>
          {inv.cancelUntil && me.role === 'owner' && new Date(inv.cancelUntil) > new Date() && (
            <CancelInvoice id={inv.id} until={`${day(inv.cancelUntil)}, ${time(inv.cancelUntil).slice(0, 5)}`} />
          )}
        </section>
      </div>
    </>
  )
}
