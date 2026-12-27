'use client'
import { type Buyer, type Line, NewInvoice, totals } from '@kirim/api/invoice'
import { formatSen } from '@kirim/api/money'
import { useRef, useState, useTransition } from 'react'
import { createInvoice } from '@/app/actions'
import { rm, STATES } from '@/lib/words'

type Row = Line & { key: number }
const TAXES = [
  ['06/0', 'No tax'],
  ['02/6', 'Service tax 6%'],
  ['02/8', 'Service tax 8%'],
  ['01/5', 'Sales tax 5%'],
  ['01/10', 'Sales tax 10%'],
] as const
const newBuyer: Buyer = {
  name: '', tin: '', idType: 'BRN', idValue: '', phone: '+60',
  address: { line: '', city: '', postcode: '', state: '10', country: 'MYS' },
}
const emptyLine = { description: '', classification: '022', quantity: '1', unitPrice: '', taxType: '06', taxPercent: 0 } as const
const HINTS: Record<string, string> = {
  'buyer.name': 'Fill in the name',
  'buyer.tin': 'Letters and numbers, like C20000000020',
  'buyer.idValue': 'Fill in the number',
  'buyer.phone': 'Like +60312345678',
  'buyer.address.line': 'Fill in the address',
  'buyer.address.city': 'Fill in the city',
  'buyer.address.postcode': '5 digits',
  description: 'What did you sell?',
  quantity: 'Above 0, at most 3 decimals',
  unitPrice: 'Above 0, like 12.50',
}

export function InvoiceForm({ buyers }: { buyers: Buyer[] }) {
  const [buyer, setBuyer] = useState<Buyer>(buyers[0] ?? newBuyer)
  const [rows, setRows] = useState<Row[]>([{ ...emptyLine, key: 0 }])
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [error, setError] = useState<string>()
  const [busy, start] = useTransition()
  const nextRow = useRef(1)
  const sendKey = useRef<string>(undefined) // the same key for every click, so one invoice only
  const form = useRef<HTMLFormElement>(null)

  let sum: ReturnType<typeof totals> | undefined
  try {
    sum = totals(rows)
  } catch {} // half typed

  const show = (issues: { path: string }[]) => {
    setProblems(Object.fromEntries(issues.map((i) => [i.path, HINTS[i.path] ?? HINTS[i.path.split('.').at(-1)!] ?? 'Check this'])))
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus())
  }
  const submit = () => {
    const parsed = NewInvoice.safeParse({ buyer, lines: rows.map(({ key: _, ...l }) => l) })
    setError(undefined)
    if (!parsed.success) return show(parsed.error.issues.map((i) => ({ path: i.path.join('.') })))
    setProblems({})
    sendKey.current ??= crypto.randomUUID()
    start(async () => {
      try {
        const r = await createInvoice(sendKey.current!, parsed.data)
        if (r?.fields?.length) show(r.fields)
        if (r?.error) setError(r.error)
      } catch {
        setError('No connection. Nothing is lost, press Send again.')
      }
    })
  }
  const line = (key: number, change: Partial<Line>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)))
  const input = (path: string, label: string, value: string, set: (v: string) => void, more: React.ComponentProps<'input'> = {}) => (
    <label className="grid content-start gap-1 text-sm font-medium">
      {label}
      <input
        className="field"
        value={value}
        onChange={(e) => {
          set(e.target.value)
          if (path in problems) setProblems(({ [path]: _, ...rest }) => rest)
        }}
        aria-invalid={path in problems}
        aria-describedby={path in problems ? `p-${path}` : undefined}
        {...more}
      />
      {path in problems && <span id={`p-${path}`} className="text-bad">{problems[path]}</span>}
    </label>
  )
  const edit = (change: Partial<Buyer>) => setBuyer({ ...buyer, ...change })
  const place = (change: Partial<Buyer['address']>) => edit({ address: { ...buyer.address, ...change } })

  return (
    <form ref={form} noValidate action={submit} className="grid gap-6">
      <h1 className="text-2xl font-bold tracking-tight">New invoice</h1>

      <section className="sheet p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Buyer</h2>
          {buyers.length > 0 && (
            <select
              className="field sm:w-64"
              aria-label="Earlier buyers"
              value={buyers.findIndex((b) => b.tin === buyer.tin && b.idValue === buyer.idValue)}
              onChange={(e) => (setProblems({}), setBuyer(buyers[Number(e.target.value)] ?? newBuyer))}
            >
              {buyers.map((b, i) => <option key={b.tin + b.idValue} value={i}>{b.name}</option>)}
              <option value={-1}>Somebody new</option>
            </select>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {input('buyer.name', 'Name', buyer.name, (name) => edit({ name }))}
          {input('buyer.tin', 'Tax number (TIN)', buyer.tin, (tin) => edit({ tin: tin.toUpperCase().trim() }), { autoCapitalize: 'characters' })}
          <div className="grid grid-cols-[8.5rem_1fr] gap-2">
            <label className="grid content-start gap-1 text-sm font-medium">
              ID type
              <select className="field" value={buyer.idType} onChange={(e) => edit({ idType: e.target.value as Buyer['idType'] })}>
                <option value="BRN">Business</option>
                <option value="NRIC">IC</option>
                <option value="PASSPORT">Passport</option>
                <option value="ARMY">Army</option>
              </select>
            </label>
            {input('buyer.idValue', 'ID number', buyer.idValue, (idValue) => edit({ idValue }))}
          </div>
          {input('buyer.phone', 'Phone', buyer.phone, (phone) => edit({ phone: phone.replace(/[\s-]/g, '') }), { type: 'tel' })}
          <div className="sm:col-span-2">{input('buyer.address.line', 'Address', buyer.address.line, (l) => place({ line: l }))}</div>
          <div className="grid grid-cols-[7rem_1fr] gap-2">
            {input('buyer.address.postcode', 'Postcode', buyer.address.postcode, (postcode) => place({ postcode }), { inputMode: 'numeric', maxLength: 5 })}
            {input('buyer.address.city', 'City', buyer.address.city, (city) => place({ city }))}
          </div>
          <label className="grid content-start gap-1 text-sm font-medium">
            State
            <select className="field" value={buyer.address.state} onChange={(e) => place({ state: e.target.value })}>
              {STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
        </div>
      </section>

      <section className="sheet p-4 sm:p-5">
        <h2 className="mb-4 font-semibold">What you sold</h2>
        <ol className="grid gap-4 divide-y divide-rule">
          {rows.map((r, i) => (
            <li key={r.key} className="grid grid-cols-2 gap-3 pb-4 sm:grid-cols-[1fr_5.5rem_7rem_10rem_auto]">
              <div className="col-span-2 sm:col-span-1">{input(`lines.${i}.description`, 'Description', r.description, (description) => line(r.key, { description }))}</div>
              {input(`lines.${i}.quantity`, 'Quantity', r.quantity, (quantity) => line(r.key, { quantity: quantity.trim() }), { inputMode: 'decimal' })}
              {input(`lines.${i}.unitPrice`, 'Price (RM)', r.unitPrice, (unitPrice) => line(r.key, { unitPrice: unitPrice.trim() }), { inputMode: 'decimal', placeholder: '0.00' })}
              <label className="grid content-start gap-1 text-sm font-medium">
                Tax
                <select
                  className="field"
                  value={`${r.taxType}/${r.taxPercent}`}
                  onChange={(e) => {
                    const [taxType, percent] = e.target.value.split('/')
                    line(r.key, { taxType: taxType as Line['taxType'], taxPercent: Number(percent) })
                  }}
                >
                  {TAXES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
              </label>
              <button
                type="button"
                className="btn self-start justify-self-end text-soft hover:text-bad sm:mt-6"
                disabled={rows.length === 1}
                aria-label={`Remove line ${i + 1}`}
                onClick={() => (setProblems({}), setRows(rows.filter((x) => x.key !== r.key)))}
              >
                Remove
              </button>
            </li>
          ))}
        </ol>
        <button type="button" className="btn-quiet mt-1" disabled={rows.length >= 200} onClick={() => setRows([...rows, { ...emptyLine, key: nextRow.current++ }])}>
          Add line
        </button>
      </section>

      <section className="sheet sticky bottom-0 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4 sm:static sm:p-5">
        <div>
          <p className="text-2xl font-bold tabular-nums" aria-live="polite">RM {sum ? rm(formatSen(sum.total)) : '–'}</p>
          <p className="text-sm text-soft tabular-nums">{sum ? `of which tax RM ${rm(formatSen(sum.tax))}` : 'Fill in the lines'}</p>
        </div>
        <button className="btn-main px-6" disabled={busy}>{busy ? 'Sending…' : 'Send to LHDN'}</button>
        {(error || Object.keys(problems).length > 0) && (
          <p role="alert" className="w-full text-sm text-bad">{error ?? 'Some fields need another look.'}</p>
        )}
      </section>
    </form>
  )
}
