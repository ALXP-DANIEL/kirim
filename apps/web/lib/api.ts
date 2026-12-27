import 'server-only'
import type { Buyer, Line, NewInvoice } from '@kirim/api/invoice'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'

export const COOKIE = 'kirim'
const url = process.env.API_URL ?? (process.env.KIRIM_URL ? `${process.env.KIRIM_URL}/api/v1` : 'http://127.0.0.1:4100')

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields: { path: string; message: string }[] = [],
  ) {
    super(message)
  }
}

/** The browser never talks to the API itself. The login stays in a cookie that scripts cannot read. */
export async function api<T>(path: string, o: { method?: string; body?: unknown; idempotencyKey?: string } = {}): Promise<T> {
  const token = (await cookies()).get(COOKIE)?.value
  const key = process.env.KIRIM_INTERNAL_KEY
  const ip = (await headers()).get('x-real-ip')
  const res = await fetch(url + path, {
    method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(key && ip ? { 'x-kirim-key': key, 'x-kirim-ip': ip } : {}),
      ...(o.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(o.idempotencyKey ? { 'idempotency-key': o.idempotencyKey } : {}),
    },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  })
  if (res.status === 401 && path !== '/login' && path !== '/demo') redirect('/login')
  const text = await res.text()
  const data = text ? JSON.parse(text) : undefined
  if (!res.ok) throw new ApiError(res.status, data?.message ?? 'Something went wrong', data?.fields)
  return data
}

export interface Me {
  name: string
  email: string
  role: 'owner' | 'staff'
  companyName: string
  demoUntil: string | null
}
export interface Invoice {
  id: string
  number: string
  status: string
  net: string
  tax: string
  total: string
  buyerName: string
  longId: string | null
  lhdnUuid: string | null
  problem: { error?: string } | null
  createdAt: string
  cancelUntil: string | null
  cancelReason: string | null
}
export type InvoiceDetail = Invoice & { buyer: Buyer; lines: Line[]; history: Event[] }
export interface Event {
  what: string
  who: string | null
  detail: { why?: string; error?: string } | null
  at: string
}
export type { Buyer, NewInvoice }
