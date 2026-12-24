import {defineConfig} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'

const port = Number(process.env.TENON_E2E_PORT ?? 4186)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('TENON_E2E_PORT 无效')
const baseURL = 'http://127.0.0.1:' + port
export default defineConfig({
  globalSetup:fileURLToPath(new URL('./tests/e2e.ts', import.meta.url)),
  testDir:'tests', testMatch:'*.spec.ts', workers:1,
  outputDir:'.data/e2e', reporter:'list',
  use:{ baseURL, locale:'zh-CN', viewport:{width:1440,height:950},
    channel:process.env.PLAYWRIGHT_CHANNEL || undefined,
    screenshot:'only-on-failure', trace:'retain-on-failure' },
  webServer:{
    command:'node .output/server/index.mjs', url:baseURL+'/api/state',
    env:{PORT:String(port), HOST:'127.0.0.1', TENON_DATA_DIR:'.data/test-'+randomUUID(),
      DATABASE_URL:'', TENON_SANDBOX:'true', APP_URL:baseURL},
    reuseExistingServer:false,
  }
})
