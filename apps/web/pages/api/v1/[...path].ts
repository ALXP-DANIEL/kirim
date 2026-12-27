import { waitUntil } from '@vercel/functions'
import type { NextApiRequest, NextApiResponse } from 'next'
import { kirim } from '@/server/kirim'

export const config = { api: { bodyParser: false, externalResolver: true }, maxDuration: 30 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const k = await kirim()
  req.url = req.url!.replace(/^\/api\/v1/, '') || '/'
  delete (req as { query?: unknown }).query // Express makes its own
  const done = new Promise<void>((ok) => res.once('close', ok))
  k.api(req, res)
  await done
  if (res.statusCode < 400 && /^\/(invoices|demo)/.test(req.url)) waitUntil(k.work())
}
