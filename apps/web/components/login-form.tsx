'use client'
import { useActionState } from 'react'
import { login } from '@/app/actions'

export function LoginForm({ demo }: { demo?: string }) {
  const [state, action, busy] = useActionState(login, {})
  const [email, password] = demo?.split(' ') ?? []
  return (
    <form action={action} className="sheet grid gap-4 p-5">
      <label className="grid gap-1 text-sm font-medium">
        Email
        <input className="field" name="email" type="email" autoComplete="username" required defaultValue={email} />
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Password
        <input className="field" name="password" type="password" autoComplete="current-password" required defaultValue={password} />
      </label>
      {state.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
      <button className="btn-main" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
      {demo && <p className="text-sm text-soft">Demo: the login is filled in for you. Everything here is made up.</p>}
    </form>
  )
}
