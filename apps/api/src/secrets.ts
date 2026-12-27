import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest()

/** AES-256-GCM. The company id is tied in, so a secret copied to another company cannot be opened. */
export function encrypt(text: string, key: Buffer, companyId: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(companyId))
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}

export function decrypt(sealed: string, key: Buffer, companyId: string): string {
  const b = Buffer.from(sealed, 'base64')
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 })
  d.setAAD(Buffer.from(companyId)).setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}
