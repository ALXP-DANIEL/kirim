'use client'
import { useActionState } from 'react'
import { startDemo } from '@/app/actions'

export function DemoButton() {
  const [state, action, busy] = useActionState(startDemo, {})
  return (
    <form action={action} className="mb-6">
      <button className="btn-main min-h-12 w-full text-base" disabled={busy}>{busy ? 'Making your company…' : 'Try the demo'}</button>
      <p className="mt-2 text-sm text-soft">No account needed. You get your own made-up company, only you can see it, and it is gone after a day.</p>
      {state.error && <p role="alert" className="mt-2 text-sm text-bad">{state.error}</p>}
    </form>
  )
}
