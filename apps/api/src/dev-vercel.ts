// npm run dev:vercel: the built screens with everything inside one program, the way it runs on Vercel.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { startStack } from './dev-stack.ts'

const port = process.env.PORT ?? '3100'
const s = await startStack()
const web = spawn('npx', ['next', 'start', '-H', 'localhost', '-p', port], {
  cwd: fileURLToPath(new URL('../../web', import.meta.url)),
  stdio: 'inherit',
  env: {
    ...process.env,
    KIRIM_DATABASE_URL: s.appUrl,
    KIRIM_SECRET_KEY: s.secretKey.toString('hex'),
    KIRIM_INTERNAL_KEY: randomBytes(16).toString('hex'),
    KIRIM_URL: `http://localhost:${port}`,
    CRON_SECRET: 'local',
  },
})
let ending = false
const end = async () => {
  if (ending) return
  ending = true
  web.kill('SIGTERM')
  await s.stop()
  process.exit()
}
process.on('SIGINT', end).on('SIGTERM', end)
web.on('exit', end)
