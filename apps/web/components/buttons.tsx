'use client'
import { useState, useTransition } from 'react'
import { cancelInvoice, remove, retry } from '@/app/actions'

export const PrintButton = () => <button type="button" className="btn-quiet" onClick={() => window.print()}>Print or save as PDF</button>

export function RetryButton({ id }: { id: string }) {
  const [busy, start] = useTransition()
  const [error, setError] = useState<string>()
  return (
    <>
      <button type="button" className="btn-main mt-3" disabled={busy} onClick={() => start(async () => setError((await retry(id)).error))}>
        {busy ? 'Starting…' : 'Try again'}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
    </>
  )
}

/** Asks once more in place, instead of a pop-up. */
export function RemoveButton({ kind, id, name }: { kind: 'team' | 'keys'; id: string; name: string }) {
  const [sure, setSure] = useState(false)
  const [busy, start] = useTransition()
  const [error, setError] = useState<string>()
  if (error) return <p role="alert" className="text-sm text-bad">{error}</p>
  return sure ? (
    <span className="flex items-center gap-2">
      <button type="button" className="btn text-bad" disabled={busy} onClick={() => start(async () => setError((await remove(kind, id)).error))}>
        Yes, remove {name}
      </button>
      <button type="button" className="btn text-soft" onClick={() => setSure(false)}>Keep</button>
    </span>
  ) : (
    <button type="button" className="btn text-soft hover:text-bad" onClick={() => setSure(true)} aria-label={`Remove ${name}`}>Remove</button>
  )
}

export function CancelInvoice({ id, until }: { id: string; until: string }) {
  const [open, setOpen] = useState(false)
  const [busy, start] = useTransition()
  const [error, setError] = useState<string>()
  if (!open)
    return (
      <div className="mt-5 border-t border-rule pt-4">
        <button type="button" className="btn-quiet w-full" onClick={() => setOpen(true)}>Cancel this invoice</button>
        <p className="mt-2 text-sm text-soft">Possible until {until}.</p>
      </div>
    )
  return (
    <form
      className="mt-5 grid gap-3 border-t border-rule pt-4"
      action={(f) => start(async () => setError((await cancelInvoice(id, String(f.get('reason')))).error))}
    >
      <label className="grid gap-1 text-sm font-medium">
        Why? LHDN and the buyer can see this
        <input className="field" name="reason" required minLength={3} maxLength={300} autoFocus />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn-quiet text-bad" disabled={busy}>{busy ? 'Asking…' : 'Yes, cancel it'}</button>
        <button type="button" className="btn text-soft" onClick={() => setOpen(false)}>Keep it</button>
      </div>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
    </form>
  )
}
