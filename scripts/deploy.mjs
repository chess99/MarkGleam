import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const config = '.output-worker/server/wrangler.json'
const target = JSON.parse(readFileSync('platform/' + config, 'utf8'))
const id = process.env.MARKGLEAM_D1_ID
if (
  !id ||
  id === '00000000-0000-0000-0000-000000000000' ||
  target.name !== 'markgleam' ||
  target.main !== 'app.mjs' ||
  target.d1_databases?.[0]?.database_id !== id ||
  target.vars?.TENON_SANDBOX === 'true'
) {
  throw Error('请确认 MARKGLEAM_D1_ID 并在项目根目录重新运行 npm run build')
}
execFileSync('./node_modules/.bin/wrangler', ['deploy', '--config', config, '--keep-vars'], {
  cwd: 'platform',
  stdio: 'inherit',
})
