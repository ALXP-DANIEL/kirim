import type { NextApiRequest, NextApiResponse } from 'next'
import { kirim } from '@/server/kirim'

/** Once a day: old demo companies go. Vercel calls this with CRON_SECRET. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).end()
  const { rows } = await (await kirim()).db.pool.query('select kr_end_demos() as gone')
  res.json({ gone: rows[0].gone })
}
