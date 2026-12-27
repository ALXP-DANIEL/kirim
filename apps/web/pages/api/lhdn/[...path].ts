import type { NextApiRequest, NextApiResponse } from 'next'
import { kirim } from '@/server/kirim'

export const config = { api: { bodyParser: false, externalResolver: true } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  req.url = req.url!.replace(/^\/api\/lhdn/, '')
  await (await kirim()).lhdn.handle(req, res)
}
