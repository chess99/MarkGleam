import { defineConfig } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'

const node = process.env.MARKGLEAM_NODE_TEST === '1'
const baseURL = node ? 'http://127.0.0.1:5173' : 'http://127.0.0.1:4389'
export default defineConfig({
  testDir: './instance',
  outputDir: '../.data/e2e',
  workers: 1,
  timeout: 90000,
  expect: { timeout: 12000 },
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    screenshot: 'only-on-failure',
  },
  webServer: {
    cwd: resolve(import.meta.dirname, '..'),
    command: node
      ? 'npm run dev'
      : 'npm run preview -- --port 4389 --persist-to .data/instance-' + randomUUID(),
    env: {
      MARKGLEAM_TEST_DIR: '.data/instance-' + randomUUID(),
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_HIDE_BANNER: 'true',
      CI: '1',
    },
    url: baseURL + '/api/access',
    timeout: 160000,
    reuseExistingServer: false,
  },
})
