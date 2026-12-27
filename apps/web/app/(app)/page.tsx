import Link from 'next/link'
import { AutoRefresh } from '@/components/auto-refresh'
import { api, type Invoice } from '@/lib/api'
import { day, rm, status, TONE } from '@/lib/words'

const FILTERS = [
  ['', 'All'],
  ['queued,submitted,cancelling', 'On the way'],
  ['valid', 'Valid'],
  ['invalid,rejected,needs_attention', 'Problems'],
] as const

export default async function Page({ searchParams }: PageProps<'/'>) {
  const p = await searchParams
  const pick = (k: string) => (typeof p[k] === 'string' ? p[k] : '')
  const filter = FILTERS.some(([v]) => v === pick('status')) ? pick('status') : ''
  const search = pick('search').slice(0, 100)
  const query = (over: Record<string, string>) => {
    const q = Object.entries({ status: filter, search, ...over }).filter(([, v]) => v)
    return q.length ? `?${new URLSearchParams(q)}` : ''
  }
  const after = /^[\da-f-]{36}$/.test(pick('after')) ? pick('after') : ''
  const [{ invoices, more }, sum] = await Promise.all([
    api<{ invoices: Invoice[]; more: boolean }>(`/invoices${query({ after })}`),
    api<{ valid: number; validTotal: string; waiting: number; problems: number }>('/invoices/summary'),
  ])

  return (
    <>
      <AutoRefresh on={sum.waiting > 0} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-sm font-medium text-soft">Valid this month</h1>
          <p className="text-4xl font-bold tracking-tight tabular-nums">RM {rm(sum.validTotal)}</p>
          <p className="mt-1 text-sm text-soft">
            {sum.valid} valid, {sum.waiting} on the way,{' '}
            <span className={sum.problems ? 'font-semibold text-bad' : ''}>{sum.problems} with a problem</span>
          </p>
        </div>
        <Link href="/invoices/new" className="btn-main">New invoice</Link>
      </div>

      <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filter" className="-mx-2 flex flex-wrap text-sm">
          {FILTERS.map(([value, label]) => (
            <Link
              key={label}
              href={`/${query({ status: value })}`}
              aria-current={filter === value ? 'page' : undefined}
              className="rounded px-2 py-2 font-medium text-soft hover:text-ink aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-2 aria-[current]:underline-offset-8"
            >
              {label}
            </Link>
          ))}
        </nav>
        <form className="flex w-full gap-2 sm:w-auto">
          {filter && <input type="hidden" name="status" value={filter} />}
          <input className="field" type="search" name="search" defaultValue={search} placeholder="Number or buyer" aria-label="Search" />
          <button className="btn-quiet">Search</button>
        </form>
      </div>

      {invoices.length === 0 ? (
        <div className="sheet px-6 py-14 text-center">
          <p className="font-semibold">{search || filter ? 'Nothing matches' : 'No invoices yet'}</p>
          <p className="mt-1 text-sm text-soft">
            {search || filter ? 'Try another word or filter.' : 'Make the first one, and see how LHDN answers.'}
          </p>
        </div>
      ) : (
        <ul className="sheet divide-y divide-rule">
          {invoices.map((i) => {
            const s = status(i.status)
            return (
              <li key={i.id}>
                <Link href={`/invoices/${i.id}`} className="grid grid-cols-[1fr_auto] gap-x-4 px-4 py-3 hover:bg-canvas sm:grid-cols-[1fr_11rem_8rem]">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{i.buyerName}</span>
                    <span className="text-sm text-soft tabular-nums">{i.number}, {day(i.createdAt)}</span>
                  </span>
                  <span className={`order-3 text-sm font-semibold sm:order-none sm:self-center ${TONE[s.tone]}`}>{s.label}</span>
                  <span className="text-right font-semibold tabular-nums sm:self-center">RM {rm(i.total)}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <div className="mt-4 flex justify-between text-sm font-medium">
        {after ? <Link className="py-2 text-brand" href={`/${query({})}`}>Back to newest</Link> : <span />}
        {more && <Link className="py-2 text-brand" href={`/${query({ after: invoices.at(-1)!.id })}`}>Older invoices</Link>}
      </div>
    </>
  )
}
