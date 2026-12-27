import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt,
  type ScryptOptions,
  timingSafeEqual,
} from 'node:crypto'
import { promisify } from 'node:util'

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

const scryptAsync = promisify<string, Buffer, number, ScryptOptions, Buffer>(scrypt)
const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 2 ** 20 }

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}.${(await scryptAsync(password, salt, 32, COST)).toString('base64')}`
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split('.').map((p) => Buffer.from(p, 'base64'))
  return timingSafeEqual(await scryptAsync(password, salt!, 32, COST), hash!)
}
