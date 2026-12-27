'use server'
import { cookies } from 'next/headers'
import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { api, ApiError, COOKIE, type NewInvoice } from '@/lib/api'

export interface Result {
  error?: string
  fields?: { path: string; message: string }[]
  secret?: string
  done?: number
}
const failed = (e: unknown): Result => {
  if (e instanceof ApiError) return { error: e.message, fields: e.fields }
  if (e instanceof TypeError || (e as Error).name === 'TimeoutError') return { error: 'Kirim cannot be reached right now. Try again.' }
  throw e // redirects travel as errors too
}

const remember = async (token: string) =>
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 7 * 86400,
  })

export async function startDemo(_: Result): Promise<Result> {
  try {
    await remember((await api<{ token: string }>('/demo', { method: 'POST' })).token)
  } catch (e) {
    return failed(e)
  }
  redirect('/')
}

export async function login(_: Result, form: FormData): Promise<Result> {
  try {
    const { token } = await api<{ token: string }>('/login', { body: { email: form.get('email'), password: form.get('password') } })
    await remember(token)
  } catch (e) {
    return failed(e)
  }
  redirect('/')
}

export async function logout() {
  await api('/logout', { method: 'POST' }).catch(() => {})
  ;(await cookies()).delete(COOKIE)
  redirect('/login')
}

export async function createInvoice(key: string, invoice: NewInvoice): Promise<Result> {
  let id: string
  try {
    id = (await api<{ id: string }>('/invoices', { body: invoice, idempotencyKey: key })).id
  } catch (e) {
    return failed(e)
  }
  redirect(`/invoices/${id}`)
}

async function act(work: () => Promise<string | void>): Promise<Result> {
  try {
    const secret = await work()
    refresh()
    return { secret: secret ?? undefined, done: Date.now() }
  } catch (e) {
    return failed(e)
  }
}
export const retry = async (id: string): Promise<Result> => act(() => api(`/invoices/${encodeURIComponent(id)}/retry`, { method: 'POST' }))
export const cancelInvoice = async (id: string, reason: string): Promise<Result> =>
  act(() => api(`/invoices/${encodeURIComponent(id)}/cancel`, { body: { reason } }))
export const addStaff = async (_: Result, f: FormData): Promise<Result> =>
  act(async () => {
    await api('/company/team', { body: { name: f.get('name'), email: f.get('email'), password: f.get('password') } })
  })
export const addKey = async (_: Result, f: FormData): Promise<Result> =>
  act(async () => (await api<{ key: string }>('/company/keys', { body: { label: f.get('label') } })).key)
export const remove = async (kind: 'team' | 'keys', id: string): Promise<Result> =>
  act(() => api(`/company/${kind === 'team' ? 'team' : 'keys'}/${encodeURIComponent(id)}`, { method: 'DELETE' }))
