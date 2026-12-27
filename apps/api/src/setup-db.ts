// OWNER_DATABASE_URL=... tsx apps/api/src/setup-db.ts <file>
// Makes the login of Kirim, brings the tables up to date, and writes the app's address to <file>.
import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import pg from 'pg'
import { migrate } from './migrate.ts'

const [file] = process.argv.slice(2)
const ownerUrl = process.env.OWNER_DATABASE_URL
if (!ownerUrl || !file) throw new Error('Give OWNER_DATABASE_URL and a file name')
const password = randomBytes(24).toString('hex')
const c = new pg.Client({ connectionString: ownerUrl })
await c.connect()
const known = (await c.query("select 1 from pg_roles where rolname = 'kirim_app'")).rowCount
await c.query(`${known ? 'alter' : 'create'} role kirim_app login password '${password}'`)
await c.end()
await migrate(ownerUrl)
const url = new URL(process.env.POOLED_DATABASE_URL ?? ownerUrl)
url.username = 'kirim_app'
url.password = password
await writeFile(file, url.toString(), { mode: 0o600 })
console.log(known ? 'Login renewed, tables up to date' : 'Login made, tables ready')
