// A stand-in for LHDN's MyInvois, with the same paths, limits and habits as the public docs.
// It can also misbehave on purpose. Losing a reply after saving the invoice is the nasty one.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Fault =
  | 'error-before-saving' //  500, invoice not saved
  | 'error-after-saving' //   500, but the invoice IS saved
  | 'silence-after-saving' // saved, then the line goes dead
  | 'too-many-requests' //    429

interface Doc {
  uuid: string
  submissionUid: string
  longId: string
  internalId: string
  owner: string
  issuerTin: string
  total: number
  receivedAt: number
  problem?: { errorCode: string; error: string }
  cancelled?: boolean
}

export interface FakeOptions {
  port?: number
  /** how long checking takes, and how long until search can find a new invoice */
  validateMs?: number
  /** the real one gives 72 hours */
  cancelWindowMs?: number
  searchDelayMs?: number
  tokenSeconds?: number
  clients: Record<string, { secret: string; tin: string }>
}

const failure = (code: string, error: string, inner?: unknown) => ({
  error: { propertyName: null, errorCode: code, error, errorMS: error, ...(inner ? { innerError: inner } : {}) },
})
const one = (x: any, ...path: string[]): any => path.reduce((o, k) => o?.[k]?.[0], x)
const amount = (x: any, ...path: string[]) => Math.round(Number(one(x, ...path)?._) * 100)

/** Checked at once: a broken document never gets in. */
function structureProblem(inv: any, tin: string) {
  if (!inv) return { errorCode: 'Structure', error: 'Not a UBL invoice' }
  const supplier = one(inv, 'AccountingSupplierParty', 'Party')
  const supplierTin = supplier?.PartyIdentification?.find((p: any) => one(p, 'ID')?.schemeID === 'TIN')
  if (one(supplierTin, 'ID')?._ !== tin) return { errorCode: 'IncorrectSubmitter', error: 'Supplier TIN is not yours' }
  const issued = Date.parse(`${one(inv, 'IssueDate')?._}T${one(inv, 'IssueTime')?._}`)
  if (!(Math.abs(Date.now() - issued) < 72 * 3600_000)) return { errorCode: 'IssueDate', error: 'Issue date is too old' }
}

/** Checked later, like the real one: the invoice is in, and turns out invalid. */
function contentProblem(inv: any) {
  const lines: any[] = inv.InvoiceLine ?? []
  const net = lines.reduce((s, l) => s + amount(l, 'LineExtensionAmount'), 0)
  const tax = lines.reduce((s, l) => s + amount(l, 'TaxTotal', 'TaxAmount'), 0)
  if (
    net !== amount(inv, 'LegalMonetaryTotal', 'TaxExclusiveAmount') ||
    tax !== amount(inv, 'TaxTotal', 'TaxAmount') ||
    net + tax !== amount(inv, 'LegalMonetaryTotal', 'PayableAmount')
  )
    return { errorCode: 'Totals', error: 'The lines do not add up to the total' }
  const buyer = one(inv, 'AccountingCustomerParty', 'Party')
  const tin = buyer?.PartyIdentification?.find((p: any) => one(p, 'ID')?.schemeID === 'TIN')
  // our own rule, to have a buyer that always fails
  if (String(one(tin, 'ID')?._).startsWith('X')) return { errorCode: 'BuyerTin', error: 'Buyer TIN does not exist' }
}

export async function startFakeLhdn(options: FakeOptions) {
  const { validateMs = 1500, cancelWindowMs = 72 * 3600_000, searchDelayMs = 500, tokenSeconds = 3600, clients } = options
  const docs: Doc[] = []
  const tokens = new Map<string, { client: string; until: number }>()
  const seen = new Map<string, number>()
  const faults: Fault[] = []
  const calls = { login: 0, submit: 0, search: 0, status: 0, cancel: 0 }
  let randomFaults: { chance: number } | undefined

  const reply = (res: ServerResponse, status: number, body: unknown, headers = {}) =>
    res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))
  const read = async (req: IncomingMessage) => {
    const parts: Buffer[] = []
    for await (const p of req) parts.push(p as Buffer)
    return Buffer.concat(parts)
  }
  const statusOf = (d: Doc) =>
    Date.now() - d.receivedAt < validateMs ? 'Submitted' : d.problem ? 'Invalid' : d.cancelled ? 'Cancelled' : 'Valid'
  const summary = (d: Doc) => ({
    uuid: d.uuid,
    submissionUid: d.submissionUid,
    longId: statusOf(d) === 'Valid' ? d.longId : '',
    internalId: d.internalId,
    issuerTin: d.issuerTin,
    dateTimeReceived: new Date(d.receivedAt).toISOString(),
    dateTimeValidated: statusOf(d) === 'Submitted' ? null : new Date(d.receivedAt + validateMs).toISOString(),
    totalPayableAmount: d.total / 100,
    status: statusOf(d),
    documentStatusReason: statusOf(d) === 'Invalid' ? d.problem!.error : null,
  })

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url!, 'http://lhdn')
    const body = await read(req)

    if (req.method === 'POST' && url.pathname === '/connect/token') {
      calls.login++
      const form = new URLSearchParams(body.toString())
      const client = clients[form.get('client_id') ?? '']
      if (!client || client.secret !== form.get('client_secret')) return reply(res, 400, { error: 'invalid_client' })
      const token = randomBytes(24).toString('hex')
      tokens.set(token, { client: form.get('client_id')!, until: Date.now() + tokenSeconds * 1000 })
      return reply(res, 200, { access_token: token, token_type: 'Bearer', expires_in: tokenSeconds })
    }

    const session = tokens.get(req.headers.authorization?.replace('Bearer ', '') ?? '')
    if (!session || session.until < Date.now()) return reply(res, 401, failure('Unauthorized', 'Log in again'))
    const me = session.client

    if (req.method === 'POST' && url.pathname.replace(/\/$/, '') === '/api/v1.0/documentsubmissions') {
      calls.submit++
      const all: Fault[] = ['error-before-saving', 'error-after-saving', 'silence-after-saving', 'too-many-requests']
      const fault =
        faults.shift() ??
        (randomFaults && Math.random() < randomFaults.chance ? all[Math.floor(Math.random() * all.length)] : undefined)
      if (fault === 'error-before-saving') return reply(res, 500, failure('InternalServerError', 'Try later'))
      if (fault === 'too-many-requests')
        return reply(res, 429, failure('TooManyRequests', 'Slow down'), { 'retry-after': '1' })
      if (body.length > 5 * 1024 * 1024) return reply(res, 400, failure('MaximumSizeExceeded', 'At most 5 MB'))

      const print = `${me}/${createHash('sha256').update(body).digest('hex')}`
      const before = seen.get(print)
      if (before && Date.now() - before < 600_000)
        return reply(res, 422, failure('DuplicateSubmission', 'The same was sent before'), {
          'retry-after': String(Math.ceil((before + 600_000 - Date.now()) / 1000)),
        })

      let list: any[]
      try {
        list = JSON.parse(body.toString()).documents
        if (!Array.isArray(list) || !list.length || list.length > 100) throw 0
      } catch {
        return reply(res, 400, failure('BadStructure', 'Send 1 to 100 documents'))
      }
      const submissionUid = randomBytes(13).toString('hex').toUpperCase()
      const acceptedDocuments: unknown[] = []
      const rejectedDocuments: unknown[] = []
      for (const d of list) {
        const raw = Buffer.from(String(d.document), 'base64')
        let inv: any
        try {
          inv = JSON.parse(raw.toString()).Invoice?.[0]
        } catch {}
        const problem =
          createHash('sha256').update(raw).digest('hex') !== d.documentHash
            ? { errorCode: 'Hash', error: 'documentHash does not match' }
            : raw.length > 300 * 1024
              ? { errorCode: 'MaximumSizeExceeded', error: 'At most 300 KB' }
              : structureProblem(inv, clients[me]!.tin)
        if (problem) {
          rejectedDocuments.push({ invoiceCodeNumber: d.codeNumber, error: problem })
          continue
        }
        const doc: Doc = {
          uuid: randomUUID().replaceAll('-', '').toUpperCase().slice(0, 26),
          submissionUid,
          longId: randomBytes(20).toString('hex').toUpperCase(),
          internalId: one(inv, 'ID')._,
          owner: me,
          issuerTin: clients[me]!.tin,
          total: amount(inv, 'LegalMonetaryTotal', 'PayableAmount'),
          receivedAt: Date.now(),
          problem: contentProblem(inv),
        }
        docs.push(doc)
        acceptedDocuments.push({ uuid: doc.uuid, invoiceCodeNumber: doc.internalId })
      }
      if (acceptedDocuments.length) seen.set(print, Date.now())
      if (fault === 'error-after-saving') return reply(res, 500, failure('InternalServerError', 'Try later'))
      if (fault === 'silence-after-saving') return req.socket.destroy()
      return reply(res, 202, { submissionUid, acceptedDocuments, rejectedDocuments })
    }

    if (url.pathname === '/api/v1.0/documents/search') {
      calls.search++
      const q = url.searchParams.get('searchQuery') ?? ''
      const from = url.searchParams.get('submissionDateFrom')
      const to = url.searchParams.get('submissionDateTo')
      if (!from || !to || /[^A-Za-z0-9 ]/.test(q)) return reply(res, 400, failure('BadArgument', 'Bad search'))
      const found = docs.filter(
        (d) =>
          d.owner === me &&
          d.internalId.includes(q) && // free text: INV1 also finds INV10
          d.receivedAt >= Date.parse(from) &&
          d.receivedAt <= Date.parse(to) &&
          Date.now() - d.receivedAt >= searchDelayMs,
      )
      return reply(res, 200, { result: found.map(summary), metadata: { totalPages: 1, totalCount: found.length } })
    }

    const cancelId = /^\/api\/v1\.0\/documents\/state\/(\w+)\/state$/.exec(url.pathname)?.[1]
    if (req.method === 'PUT' && cancelId) {
      calls.cancel++
      const doc = docs.find((d) => d.uuid === cancelId)
      if (doc?.owner !== me) return reply(res, 403, failure('Forbidden', 'Not your document'))
      const fault = faults.shift()
      if (fault === 'error-before-saving') return reply(res, 500, failure('InternalServerError', 'Try later'))
      const want = JSON.parse(body.toString())
      if (want.status !== 'cancelled' || !want.reason || want.reason.length > 300)
        return reply(res, 400, failure('BadArgument', 'Give a reason of at most 300 characters'))
      if (statusOf(doc) !== 'Valid') return reply(res, 400, failure('IncorrectState', 'Only a valid invoice can be cancelled'))
      if (Date.now() - doc.receivedAt - validateMs > cancelWindowMs)
        return reply(res, 400, failure('OperationPeriodOver', 'The time to cancel is over'))
      doc.cancelled = true
      if (fault === 'silence-after-saving') return req.socket.destroy()
      return reply(res, 200, { uuid: doc.uuid, status: 'Cancelled' })
    }

    const uid = /^\/api\/v1\.0\/documentsubmissions\/(\w+)$/.exec(url.pathname)?.[1]
    if (req.method === 'GET' && uid) {
      calls.status++
      const mine = docs.filter((d) => d.owner === me && d.submissionUid === uid)
      if (!mine.length) return reply(res, 404, failure('NotFound', 'No such submission'))
      const states = new Set(mine.map(statusOf))
      const overallStatus = states.has('Submitted')
        ? 'in progress'
        : states.size > 1
          ? 'partially valid'
          : states.has('Valid')
            ? 'valid'
            : 'invalid'
      return reply(res, 200, {
        submissionUid: uid,
        documentCount: mine.length,
        overallStatus,
        documentSummary: mine.map(summary),
      })
    }
    reply(res, 404, failure('NotFound', 'No such page'))
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => (res.headersSent ? res.destroy() : reply(res, 500, failure('InternalServerError', 'Bug'))))
  })
  await new Promise<void>((ok) => server.listen(options.port ?? 0, '127.0.0.1', ok))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    docs,
    calls,
    /** The next submissions go wrong like this, one fault each. */
    failNext: (...f: Fault[]) => void faults.push(...f),
    failRandomly: (chance: number) => void (randomFaults = chance ? { chance } : undefined),
    forgetTokens: () => tokens.clear(),
    stop: () =>
      new Promise<void>((ok) => {
        server.close(() => ok())
        server.closeAllConnections()
      }),
  }
}
export type FakeLhdn = Awaited<ReturnType<typeof startFakeLhdn>>
