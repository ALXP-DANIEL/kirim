'use client'
import { useActionState } from 'react'
import { addKey, addStaff } from '@/app/actions'

export function StaffForm() {
  const [state, action, busy] = useActionState(addStaff, {})
  return (
    <form key={state.done} action={action} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
      <label className="grid gap-1 text-sm font-medium">Name<input className="field" name="name" required maxLength={100} autoComplete="off" /></label>
      <label className="grid gap-1 text-sm font-medium">Email<input className="field" name="email" type="email" required autoComplete="off" /></label>
      <label className="grid gap-1 text-sm font-medium">First password<input className="field" name="password" type="password" required minLength={10} autoComplete="new-password" placeholder="At least 10 characters" /></label>
      <button className="btn-quiet" disabled={busy}>{busy ? 'Adding…' : 'Add staff'}</button>
      {state.error && <p role="alert" className="text-sm text-bad sm:col-span-4">{state.fields?.[0]?.message ?? state.error}</p>}
    </form>
  )
}

export function KeyForm() {
  const [state, action, busy] = useActionState(addKey, {})
  return (
    <>
      {state.secret && (
        <div role="status" className="mb-4 rounded-md border border-good p-3 text-sm">
          <p className="font-semibold text-good">Copy it now. It is shown only once.</p>
          <code className="break-all select-all">{state.secret}</code>
        </div>
      )}
      <form action={action} className="flex flex-wrap items-end gap-3">
        <label className="grid grow gap-1 text-sm font-medium sm:max-w-64">What is it for?<input className="field" name="label" required maxLength={50} placeholder="Till at the counter" autoComplete="off" /></label>
        <button className="btn-quiet" disabled={busy}>{busy ? 'Making…' : 'Make a key'}</button>
        {state.error && <p role="alert" className="w-full text-sm text-bad">{state.error}</p>}
      </form>
    </>
  )
}
