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
}

const MAX_FAILURES = 5
// Checked when the email does not exist, so that the answer takes equally long.
const nobody = hashPassword(randomBytes(16).toString('hex'))

@Injectable()
export class PeopleService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async login(email: string, password: string): Promise<{ token: string }> {
    const address = email.trim().toLowerCase()
    const mail = sha256(address)
    const { rows } = await this.db.pool.query('select * from login_lookup($1, $2)', [address, mail])
    const u = rows[0]
    if (Number(u.failures) >= MAX_FAILURES) throw new HttpException('Too many tries. Wait 15 minutes.', 429)
    const ok = await checkPassword(password, u.password_hash ?? (await nobody))
    if (!ok || !u.company_id) {
      await this.db.pool.query('select login_failed($1)', [mail])
      throw new UnauthorizedException('Email or password is wrong')
    }
    const token = `sess_${randomBytes(32).toString('base64url')}`
    await this.db.pool.query('select start_session($1, $2, $3)', [sha256(token), u.user_id, u.company_id])
    return { token }
  }

  async logout(token: string) {
    await this.db.pool.query('select end_session($1)', [sha256(token)])
  }

  async whoIs(token: string): Promise<Caller | undefined> {
    const hash = sha256(token)
    if (!token.startsWith('sess_')) {
      const { rows } = await this.db.pool.query('select company_for_key($1) as id', [hash])
      return rows[0].id ? { companyId: rows[0].id, role: 'staff', name: 'API key' } : undefined
    }
    const r = (await this.db.pool.query('select * from session_lookup($1)', [hash])).rows[0]
    if (!r) return undefined
    return {
      companyId: r.company_id,
      userId: r.user_id,
      role: r.role,
      name: r.name,
      email: r.email,
      companyName: r.company_name,
    }
  }

  team(companyId: string) {
    return this.db.asCompany(companyId, async (tx) =>
      (await tx.query('select * from team()')).rows.map((r) => ({ id: r.user_id, name: r.name, email: r.email, role: r.role })),
    )
  }

  async addStaff(companyId: string, p: { email: string; name: string; password: string }) {
    const hash = await hashPassword(p.password)
    try {
      return await this.db.asCompany(companyId, async (tx) => ({
        id: (await tx.query('select add_staff($1, $2, $3) as id', [p.email.toLowerCase(), p.name, hash])).rows[0].id,
      }))
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ConflictException('This email is already in use')
      throw e
    }
  }

  removeStaff(companyId: string, userId: string) {
    return this.db.asCompany(companyId, async (tx) => {
      const r = await tx.query("delete from members where user_id = $1 and role = 'staff'", [userId])
      if (!r.rowCount) throw new NotFoundException('No such staff member')
    })
  }

  keys(companyId: string) {
    return this.db.asCompany(companyId, async (tx) =>
      (await tx.query('select id, label, created_at from api_keys order by created_at desc')).rows.map((r) => ({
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
      await tx.query('insert into api_keys (key_hash, company_id, label) values ($1, $2, $3)', [sha256(key), companyId, label])
      return { key }
    })
  }

  removeKey(companyId: string, id: string) {
    return this.db.asCompany(companyId, async (tx) => {
      const r = await tx.query('delete from api_keys where id = $1', [id])
      if (!r.rowCount) throw new NotFoundException('No such key')
    })
  }
}
