import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  // Canvas, PDF and multi-browser export cases are memory intensive. Letting
  // Playwright use every logical CPU can crash Firefox instead of exercising
  // the product, especially while Chromium and WebKit render in parallel.
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4327',
    locale: 'zh-CN',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command:
      process.env.MARKGLEAM_E2E_DEV === 'true'
        ? 'npm run dev -- --host 127.0.0.1 --port 4327 --strictPort --force'
        : 'node tests/browser-server.mjs',
    env: {
      TENON_SANDBOX: 'true',
      TENON_DATA_DIR: '.data/e2e-' + process.pid,
      DATABASE_URL: '',
      TURSO_DATABASE_URL: '',
      APP_URL: 'http://127.0.0.1:4327',
      BETTER_AUTH_URL: 'http://127.0.0.1:4327',
    },
    url: 'http://127.0.0.1:4327/api/access',
    reuseExistingServer: false,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: process.env.PLAYWRIGHT_CHANNEL },
    },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        // 让测试配置文件把 WebP 交给下载接口，便于和 PNG、JPEG 一起检查实际文件头。
        launchOptions: {
          firefoxUserPrefs: { 'browser.download.viewableInternally.enabledTypes': '' },
        },
      },
    },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
})
