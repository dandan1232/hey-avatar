import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:8791'
const db = '.wrangler/e2e/' + process.pid
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: {
    baseURL,
    channel: process.env.PW_CHANNEL || (process.platform === 'win32' ? 'chrome' : undefined),
    screenshot: 'only-on-failure',
  },
  webServer: {
    command:
      'npm run build && npx wrangler d1 migrations apply DB --local --persist-to ' +
      db +
      ' && npx wrangler dev --ip 127.0.0.1 --port 8791 --persist-to ' +
      db +
      ' --var DEMO_MODE:true',
    url: baseURL + '/api/boot',
    reuseExistingServer: false,
    timeout: 120000,
    env: { WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
  },
})
