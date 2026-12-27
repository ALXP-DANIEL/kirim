import { randomBytes } from 'node:crypto'
import {
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common'
import { Db } from './db.ts'
import { checkPassword, hashPassword, sha256 } from './secrets.ts'

/** Who is asking. An API key acts as staff: it can make invoices, not manage the company. */
export interface Caller {
  companyId: string
  userId?: string
  role: 'owner' | 'staff'
  name: string
  email?: string
  companyName?: string
  demoUntil?: Date | null
}

const MAX_FAILURES = 5
// Checked when the email does not exist, so that the answer takes equally long.
const nobody = hashPassword(randomBytes(16).toString('hex'))

@Injectable()
export class PeopleService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async login(email: string, password: string, ip: string): Promise<{ token: string }> {
    const address = email.trim().toLowerCase()
    const mail = sha256(address)
    const { rows } = await this.db.pool.query('select * from kr_login_lookup($1, $2)', [address, mail])
    const u = rows[0]
    // One address may fail more often than one email, because an office shares it.
    const place = sha256(`ip/${ip}`)
    const fromHere = await this.db.pool.query("select failures from kr_login_lookup('', $1)", [place])
    if (Number(u.failures) >= MAX_FAILURES || Number(fromHere.rows[0].failures) >= MAX_FAILURES * 6) throw new HttpException('Too many tries. Wait 15 minutes.', 429)
    const ok = await checkPassword(password, u.password_hash ?? (await nobody))
    if (!ok || !u.company_id) {
      await this.db.pool.query('select kr_login_failed($1), kr_login_failed($2)', [mail, place])
      throw new UnauthorizedException('Email or password is wrong')
    }
    const token = `sess_${randomBytes(32).toString('base64url')}`
    await this.db.pool.query('select kr_start_session($1, $2, $3)', [sha256(token), u.user_id, u.company_id])
    return { token }
  }

  async logout(token: string) {
    await this.db.pool.query('select kr_end_session($1)', [sha256(token)])
  }

  async whoIs(token: string): Promise<Caller | undefined> {
    const hash = sha256(token)
    if (!token.startsWith('sess_')) {
      const { rows } = await this.db.pool.query('select kr_company_for_key($1) as id', [hash])
      return rows[0].id ? { companyId: rows[0].id, role: 'staff', name: 'API key' } : undefined
    }
    const r = (await this.db.pool.query('select * from kr_session_lookup($1)', [hash])).rows[0]
    if (!r) return undefined
    return {
      companyId: r.company_id,
      userId: r.user_id,
      role: r.role,
      name: r.name,
      email: r.email,
      companyName: r.company_name,
      demoUntil: r.demo_until,
    }
  }

  team(companyId: string) {
    return this.db.asCompany(companyId, async (tx) =>
      (await tx.query('select * from kr_team()')).rows.map((r) => ({ id: r.user_id, name: r.name, email: r.email, role: r.role })),
    )
  }

  async addStaff(companyId: string, p: { email: string; name: string; password: string }) {
    const hash = await hashPassword(p.password)
    try {
      return await this.db.asCompany(companyId, async (tx) => ({
        id: (await tx.query('select kr_add_staff($1, $2, $3) as id', [p.email.toLowerCase(), p.name, hash])).rows[0].id,
      }))
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ConflictException('This email is already in use')
      throw e
    }
  }

  removeStaff(companyId: string, userId: string) {
    return this.db.asCompany(companyId, async (tx) => {
      const { rows } = await tx.query('select kr_remove_staff($1) as ok', [userId])
      if (!rows[0].ok) throw new NotFoundException('No such staff member')
    })
  }

  keys(companyId: string) {
    return this.db.asCompany(companyId, async (tx) =>
      (await tx.query('select id, label, created_at from kr_api_keys order by created_at desc')).rows.map((r) => ({
        id: r.id,
        label: r.label,
        createdAt: r.created_at,
      })),
    )
  }

  /** The key is shown this one time. Only its hash is kept. */
  addKey(companyId: string, label: string) {
    const key = `kirim_${randomBytes(24).toString('base64url')}`
    return this.db.asCompany(companyId, async (tx) => {
      await tx.query('insert into kr_api_keys (key_hash, company_id, label) values ($1, $2, $3)', [sha256(key), companyId, label])
      return { key }
    })
  }

  removeKey(companyId: string, id: string) {
    return this.db.asCompany(companyId, async (tx) => {
      const r = await tx.query('delete from kr_api_keys where id = $1', [id])
      if (!r.rowCount) throw new NotFoundException('No such key')
    })
  }
}
