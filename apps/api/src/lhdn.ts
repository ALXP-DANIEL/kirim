import { sha256 } from './secrets.ts'

export interface Login {
  companyId: string
  clientId: string
  secret: string
}
export interface LhdnDoc {
  uuid: string
  submissionUid: string
  longId: string
  internalId: string
  status: 'Submitted' | 'Valid' | 'Invalid' | 'Cancelled'
  documentStatusReason: string | null
  dateTimeValidated: string | null
}

/**
 * What a send can end in. "unknown" is the important one:
 * we got no clear answer, so LHDN may or may not have the invoice.
 */
export type SendResult =
  | { kind: 'accepted'; uuid: string; submissionUid: string }
  | { kind: 'refused'; problem: unknown }
  | { kind: 'not-sent'; why: string; waitMs?: number }
  | { kind: 'already-there' }
  | { kind: 'unknown'; why: string }

export class LhdnError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly waitMs?: number,
  ) {
    super(message)
  }
}

export class Lhdn {
  private tokens = new Map<string, Promise<{ token: string; until: number }>>()
  constructor(
    private readonly url: string,
    private readonly timeoutMs = 20_000,
  ) {}

  private async login(l: Login) {
    const res = await fetch(`${this.url}/connect/token`, {
      method: 'POST',
      signal: AbortSignal.timeout(this.timeoutMs),
      body: new URLSearchParams({
        client_id: l.clientId,
        client_secret: l.secret,
        grant_type: 'client_credentials',
        scope: 'InvoicingAPI',
      }),
    })
    if (!res.ok) throw new LhdnError(res.status, `LHDN login failed (${res.status})`, retryAfter(res))
    const b = (await res.json()) as { access_token: string; expires_in: number }
    return { token: b.access_token, until: Date.now() + (b.expires_in - 60) * 1000 }
  }

  /** LHDN allows about 12 logins a minute, so one login is shared by all work of a company. */
  private async token(l: Login): Promise<string> {
    const have = this.tokens.get(l.companyId)
    if (have) {
      const t = await have.catch(() => undefined)
      if (t && t.until > Date.now()) return t.token
      if (this.tokens.get(l.companyId) !== have) return this.token(l) // somebody else is renewing it
    }
    const fresh = this.login(l)
    this.tokens.set(l.companyId, fresh)
    fresh.catch(() => this.tokens.get(l.companyId) === fresh && this.tokens.delete(l.companyId))
    return (await fresh).token
  }

  private async call(l: Login, path: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.token(l)
    const res = await fetch(this.url + path, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    if (res.status === 401) this.tokens.delete(l.companyId)
    return res
  }

  async send(l: Login, number: string, document: string): Promise<SendResult> {
    try {
      await this.token(l) // a failed login means nothing was sent, so sort that out first
    } catch (e) {
      return { kind: 'not-sent', why: (e as Error).message, waitMs: (e as LhdnError).waitMs }
    }
    let res: Response
    let body: any
    try {
      res = await this.call(l, '/api/v1.0/documentsubmissions/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          documents: [
            {
              format: 'JSON',
              document: Buffer.from(document).toString('base64'),
              documentHash: sha256(document).toString('hex'),
              codeNumber: number,
            },
          ],
        }),
      })
      body = await res.json().catch(() => undefined)
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code
      if (cause === 'ECONNREFUSED' || cause === 'ENOTFOUND') return { kind: 'not-sent', why: cause }
      return { kind: 'unknown', why: cause ?? (e as Error).name }
    }
    if (res.status === 202) {
      const ok = body?.acceptedDocuments?.[0]
      const uid = body?.submissionUid ?? body?.submissionUID // the docs use both spellings
      if (ok?.uuid && uid) return { kind: 'accepted', uuid: ok.uuid, submissionUid: uid }
      const bad = body?.rejectedDocuments?.[0]
      if (bad) return { kind: 'refused', problem: bad.error }
      return { kind: 'unknown', why: 'accepted without an id' }
    }
    if (res.status === 422 && body?.error?.errorCode === 'DuplicateSubmission') return { kind: 'already-there' }
    if (res.status === 401 || res.status === 429)
      return { kind: 'not-sent', why: `HTTP ${res.status}`, waitMs: retryAfter(res) }
    if (res.status >= 400 && res.status < 500 && res.status !== 408)
      return { kind: 'refused', problem: body?.error ?? { error: `HTTP ${res.status}` } }
    return { kind: 'unknown', why: `HTTP ${res.status}` }
  }

  /** Does LHDN already have an invoice with exactly this number? */
  async find(l: Login, number: string, sentAt: Date): Promise<LhdnDoc | undefined> {
    const q = new URLSearchParams({
      searchQuery: number,
      invoiceDirection: 'Sent',
      submissionDateFrom: new Date(sentAt.getTime() - 3600_000).toISOString(),
      submissionDateTo: new Date(Math.min(Date.now() + 3600_000, sentAt.getTime() + 30 * 86400_000)).toISOString(),
    })
    const b = await this.json(l, `/api/v1.0/documents/search?${q}`)
    const hits = (b.result as LhdnDoc[]).filter((d) => d.internalId === number)
    return hits.find((d) => d.status !== 'Invalid') ?? hits[0]
  }

  async status(l: Login, submissionUid: string, uuid: string): Promise<LhdnDoc | undefined> {
    const b = await this.json(l, `/api/v1.0/documentsubmissions/${encodeURIComponent(submissionUid)}?pageSize=100`)
    return (b.documentSummary as LhdnDoc[]).find((d) => d.uuid === uuid)
  }

  /** undefined when it worked, otherwise why LHDN says no. Throws when there is no clear answer. */
  async cancel(l: Login, uuid: string, reason: string): Promise<string | undefined> {
    const res = await this.call(l, `/api/v1.0/documents/state/${encodeURIComponent(uuid)}/state`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled', reason }),
    })
    const body: any = await res.json().catch(() => undefined)
    if (res.ok && !body?.error) return undefined
    if (res.ok || res.status === 400 || res.status === 403) return body?.error?.error ?? `HTTP ${res.status}`
    throw new LhdnError(res.status, `LHDN answered ${res.status}`, retryAfter(res))
  }

  private async json(l: Login, path: string): Promise<any> {
    const res = await this.call(l, path)
    if (!res.ok) throw new LhdnError(res.status, `LHDN answered ${res.status}`, retryAfter(res))
    return res.json()
  }
}

function retryAfter(res: Response): number | undefined {
  const s = Number(res.headers.get('retry-after'))
  return s > 0 ? s * 1000 : undefined
}
