import assert from 'node:assert/strict'
import { test } from 'node:test'
import { services } from '../../saas/src/platform/admin.ts'
import { emptyRecords } from '../../saas/src/platform/model.ts'
import { changeRole, permissions } from '../../saas/src/platform/roles.ts'
import { settingsSummary } from '../../saas/src/platform/settings.ts'

const owner = {
  id: 'owner', name: 'Owner', email: 'owner@example.invalid',
  role: 'admin' as const, verified: true, createdAt: 1,
}

test('买断站的新权限组和既有委派均跳过积分流水与订阅台账', () => {
  const state = emptyRecords()
  const member = { ...owner, id: 'member', role: 'user' as const }
  const excluded = ['billing.creditLedger', 'billing.subscriptions']
  state.roles.push({
    id: 'old', name: 'Reports', revision: 1, createdAt: 1, updatedAt: 1,
    scopes: [...excluded, 'billing.orders'], memberIds: [member.id],
  })
  assert.deepEqual(permissions(state, member), ['billing.orders'])
  for (const scope of excluded) {
    assert.ok(!permissions(state, owner).includes(scope))
    assert.throws(() => changeRole(state, {}, owner, 'role.save', { name: 'Hidden', scopes: [scope] }))
  }
})

test('后台只推荐配置 Creem，保留原渠道已有配置且不回显密钥', () => {
  const state = emptyRecords()
  state.passwords[owner.id] = 'test-only'
  const env = { ADMIN_EMAIL: owner.email, TENON_SETTINGS_ENABLED: 'true', STRIPE_SECRET_KEY: 'legacy-test-only' }
  const inventory = services(env).map(service => service.id)
  assert.ok(inventory.includes('creem'))
  assert.ok(!inventory.some(id => ['stripe', 'paypal', 'wechat', 'alipay'].includes(id)))
  const settings = settingsSummary(state, env, owner)
  assert.ok(settings)
  assert.ok(settings.fields.some(field => field.id === 'CREEM_API_KEY'))
  assert.ok(settings.fields.some(field => field.id === 'STRIPE_SECRET_KEY' && field.legacyPayment))
  assert.ok(!settings.fields.some(field => field.id === 'STRIPE_WEBHOOK_SECRET' || field.service === 'PayPal'))
  assert.ok(!JSON.stringify(settings).includes(env.STRIPE_SECRET_KEY))
})
