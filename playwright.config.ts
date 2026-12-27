import { defineConfig, devices } from '@playwright/test'

const port = 3187
export default defineConfig({
  testDir: 'apps/web/e2e',
  timeout: 25_000,
  workers: 1,
  use: { actionTimeout: 4000, baseURL: `http://localhost:${port}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  // the real thing: built screens, real PostgreSQL, fake LHDN. Run "npm run build" first
  webServer: {
    command: `npx tsx apps/api/src/${process.env.LIKE_VERCEL ? 'dev-vercel' : 'dev'}.ts`,
    env: { PORT: String(port), KIRIM_WEB: 'start' },
    url: `http://localhost:${port}/login`,
    timeout: 60_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 8000 },
  },
})
