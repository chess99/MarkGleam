// Adapted from TenonBox 0.5.0 (Apache-2.0). MarkGleam tests its own lifetime quote and access.
import { createCipheriv, generateKeyPairSync, sign, verify } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { createApi } from '../../saas/src/platform/api.ts'
import { sqliteStore } from '../../saas/src/platform/local.ts'
import product from '../../saas/src/product.json' with { type: 'json' }

const origin = 'https://store.example.invalid'
const person = { email: 'owner@example.invalid', name: 'Admin', password: crypto.randomUUID() }
const other = { email: 'buyer@example.invalid', name: 'User', password: crypto.randomUUID() }
const { id: planId, price, cnyPrice } = product.lifetime
const yuan = (cnyPrice / 100).toFixed(2)

for (const channel of ['alipay', 'wechat'] as const)
  test(
    '人民币 ' + channel + '：正式模式 SQLite 绑定收款、退款请求丢回执、重开库以同号复核',
    async (t) => {
      const gen = () =>
        generateKeyPairSync('rsa', {
          modulusLength: 2048,
          publicKeyEncoding: { type: 'spki', format: 'pem' },
          privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        })
      const merchant = gen(),
        gateway = gen(),
        v3 = '01234567890123456789012345678901'
      const signed = (data: string) =>
        sign('sha256', Buffer.from(data), gateway.privateKey).toString('base64')
      const urlFormSignature = (form: URLSearchParams) => {
        form.sort()
        return [...form].map(([k, v]) => k + '=' + v).join('&')
      }
      const wxHeaders = (raw: string) => {
        const stamp = String(Math.floor(Date.now() / 1000))
        return {
          'wechatpay-serial': 'PUB_KEY_ID_TST',
          'wechatpay-timestamp': stamp,
          'wechatpay-nonce': 'fixture',
          'wechatpay-signature': signed(stamp + '\nfixture\n' + raw + '\n'),
        }
      }
      const env = {
        BETTER_AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(),
        APP_URL: origin,
        ALIPAY_APP_ID: 'app',
        ALIPAY_SELLER_ID: 'seller',
        ALIPAY_PRIVATE_KEY: merchant.privateKey,
        ALIPAY_PUBLIC_KEY: gateway.publicKey,
        WECHAT_APP_ID: 'wxapp',
        WECHAT_MCH_ID: '3100',
        WECHAT_CERT_SERIAL: 'ABCDEF',
        WECHAT_PRIVATE_KEY: merchant.privateKey,
        WECHAT_PUBLIC_KEY_ID: 'PUB_KEY_ID_TST',
        WECHAT_PUBLIC_KEY: gateway.publicKey,
        WECHAT_API_V3_KEY: v3,
      }
      const dir = mkdtempSync(join(tmpdir(), 'markgleam-domestic-' + channel))
      let db = await sqliteStore(dir, 'production', 'migrate'),
        api = createApi(db, env)
      t.after(async () => {
        await db.close()
        rmSync(dir, { recursive: true, force: true })
      })
      const send = (route: string, obj: object, cookie = '') =>
        api(
          new Request(origin + '/api/' + route, {
            method: 'POST',
            headers: {
              origin,
              cookie,
              'content-type': 'application/json',
              'idempotency-key': crypto.randomUUID(),
            },
            body: JSON.stringify(obj),
          }),
        )
      const login = async (u: typeof person) => {
        const r = await send('auth/register', u)
        assert.equal(r.status, 200)
        return r.headers.get('set-cookie')!.split(';')[0]
      }
      const operator = await login(person),
        buyer = await login(other)
      await db.atomic([
        {
          query: sql`UPDATE users SET role='admin',verified=1,verified_at=created_at WHERE email=${person.email}`,
          expected: 1,
        },
      ])
      const orderId = (
        await (
          await send(
            'actions/billing.checkout',
            { planId, expectedPrice: price, expectedCnyPrice: cnyPrice, expectedCredits: 0 },
            buyer,
          )
        ).json()
      ).orderId
      const access = async () =>
        (await api(new Request(origin + '/api/access', { headers: { cookie: buyer } }))).json()
      assert.deepEqual((await access()).checkouts, ['alipay', 'wechat'])
      assert.equal((await access()).entitlement, 'free')
      const rejected = await send(
        'payments/' + channel + '/session',
        { orderId, mode: 'pc', expectedAmount: cnyPrice - 1 },
        buyer,
      )
      assert.equal(rejected.status, 409)
      let returnState: 'wait' | 'paid' = 'wait',
        number = '',
        grossOK = true,
        posts = 0,
        phase: 'absent' | 'processing' | 'partial' | 'done' = 'absent',
        query = 0
      const tx = '630000008888',
        proof = () => 'TB' + number
      t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
        const u = new URL(input)
        if (channel === 'alipay') {
          assert.equal(u.href, 'https://openapi.alipay.com/gateway.do')
          const form = new URLSearchParams(String(init.body)),
            sig = form.get('sign')!
          form.delete('sign')
          assert.ok(
            verify(
              'sha256',
              Buffer.from(urlFormSignature(form)),
              merchant.publicKey,
              Buffer.from(sig, 'base64'),
            ),
          )
          const name = form.get('method')!,
            biz = JSON.parse(form.get('biz_content')!)
          assert.equal(form.get('app_id'), 'app')
          assert.equal(biz.out_trade_no, number)
          if (biz.trade_no !== undefined) assert.equal(biz.trade_no, tx)
          let body: object
          if (name === 'alipay.trade.refund') {
            assert.equal(biz.out_request_no, proof())
            assert.equal(biz.refund_amount, yuan)
            posts++
            throw Error('lost reply')
          } else if (name === 'alipay.trade.query') {
            body = {
              code: '10000',
              out_trade_no: number,
              trade_no: tx,
              trade_status:
                biz.trade_no || returnState === 'paid' ? 'TRADE_SUCCESS' : 'WAIT_BUYER_PAY',
              total_amount: grossOK ? yuan : ((cnyPrice - 1) / 100).toFixed(2),
              buyer_pay_amount: yuan,
              trans_currency: 'CNY',
            }
          } else {
            query++
            assert.equal(name, 'alipay.trade.fastpay.refund.query')
            assert.equal(biz.out_request_no, proof())
            body =
              phase === 'absent'
                ? { code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST' }
                : {
                    code: '10000',
                    trade_no: tx,
                    out_trade_no: number,
                    out_request_no: proof(),
                    total_amount: yuan,
                    refund_amount: phase === 'partial' ? '0.01' : yuan,
                    ...(phase !== 'processing' && { refund_status: 'REFUND_SUCCESS' }),
                  }
          }
          const raw = JSON.stringify({ ...body, msg: '含空格的网关响应' }, null, 1)
          return new Response(
            '{"' +
              name.replaceAll('.', '_') +
              '_response":' +
              raw +
              ',"sign":"' +
              signed(raw) +
              '"}',
          )
        }
        assert.equal(u.origin, 'https://api.mch.weixin.qq.com')
        const hdr = new Headers(init.headers).get('authorization')!,
          fields = Object.fromEntries(
            [...hdr.matchAll(/(\w+)="([^"]+)"/g)].map((a) => [a[1], a[2]]),
          )
        const auth = [
          init.method,
          u.pathname + u.search,
          fields.timestamp,
          fields.nonce_str,
          init.body ?? '',
          '',
        ].join('\n')
        assert.ok(
          verify(
            'sha256',
            Buffer.from(auth),
            merchant.publicKey,
            Buffer.from(fields.signature, 'base64'),
          ),
        )
        let body: object,
          status = 200
        if (u.pathname === '/v3/pay/transactions/native') {
          number = JSON.parse(String(init.body)).out_trade_no
          body = { code_url: 'weixin://wxpay/bizpayurl?pr=test' }
        } else if (u.pathname === '/v3/pay/transactions/out-trade-no/' + number) {
          body = {
            appid: 'wxapp',
            mchid: '3100',
            out_trade_no: number,
            transaction_id: tx,
            trade_state: returnState === 'paid' ? 'SUCCESS' : 'NOTPAY',
            trade_type: 'NATIVE',
            amount: { total: cnyPrice, currency: 'CNY', payer_total: cnyPrice },
          }
        } else if (u.pathname === '/v3/pay/transactions/id/' + tx) {
          assert.equal(u.searchParams.get('mchid'), '3100')
          body = {
            appid: 'wxapp',
            mchid: '3100',
            out_trade_no: number,
            transaction_id: tx,
            trade_state: phase === 'done' ? 'REFUND' : 'SUCCESS',
            trade_type: 'NATIVE',
            amount: {
              currency: 'CNY',
              total: grossOK ? cnyPrice : cnyPrice - 1,
              payer_total: cnyPrice,
            },
          }
        } else if (u.pathname === '/v3/refund/domestic/refunds') {
          assert.deepEqual(JSON.parse(String(init.body)), {
            transaction_id: tx,
            out_refund_no: proof(),
            amount: { total: cnyPrice, refund: cnyPrice, currency: 'CNY' },
          })
          posts++
          throw Error('lost reply')
        } else {
          query++
          assert.equal(u.pathname, '/v3/refund/domestic/refunds/' + proof())
          if (phase === 'absent') {
            body = { code: 'RESOURCE_NOT_EXISTS' }
            status = 404
          } else
            body = {
              out_refund_no: proof(),
              refund_id: 'wx001',
              transaction_id: tx,
              out_trade_no: number,
              status: phase === 'processing' ? 'PROCESSING' : 'SUCCESS',
              amount: {
                refund: phase === 'partial' ? 1 : cnyPrice,
                total: cnyPrice,
                payer_total: cnyPrice,
                payer_refund: phase === 'partial' ? 1 : cnyPrice,
                currency: 'CNY',
              },
            }
        }
        const raw = JSON.stringify(body)
        return new Response(raw, { status, headers: wxHeaders(raw) })
      })
      const gate = await send(
        'payments/' + channel + '/session',
        { orderId, locale: 'zh', mode: 'pc', expectedAmount: cnyPrice },
        buyer,
      )
      const hosted = await gate.json()
      assert.equal(gate.status, 200, JSON.stringify(hosted))
      let webhook: Request
      if (channel === 'alipay') {
        const callback = new URL(new URL(hosted.url).searchParams.get('return_url')!)
        assert.equal(callback.pathname, '/pricing/')
        assert.equal(callback.searchParams.get('checkout'), orderId)
        number = JSON.parse(new URL(hosted.url).searchParams.get('biz_content')!).out_trade_no
        const data = new URLSearchParams({
          out_trade_no: number,
          trade_no: tx,
          charset: 'utf-8',
          total_amount: yuan,
          trade_status: 'TRADE_SUCCESS',
          app_id: 'app',
          seller_id: 'seller',
          notify_type: 'trade_status_sync',
        })
        data.set('sign', signed(urlFormSignature(data)))
        data.set('sign_type', 'RSA2')
        webhook = new Request(origin + '/api/payments/alipay/webhook', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: data,
        })
      } else {
        const payload = {
          mchid: '3100',
          appid: 'wxapp',
          transaction_id: tx,
          out_trade_no: number,
          trade_type: 'NATIVE',
          trade_state: 'SUCCESS',
          amount: { total: cnyPrice, currency: 'CNY' },
        }
        const nonce = 'abcdefghijkl',
          ad = 'test',
          aes = createCipheriv('aes-256-gcm', Buffer.from(v3), Buffer.from(nonce))
        aes.setAAD(Buffer.from(ad))
        const ciphertext = Buffer.concat([
          aes.update(JSON.stringify(payload)),
          aes.final(),
          aes.getAuthTag(),
        ]).toString('base64')
        const raw = JSON.stringify({
          event_type: 'TRANSACTION.SUCCESS',
          resource_type: 'encrypt-resource',
          resource: {
            original_type: 'transaction',
            algorithm: 'AEAD_AES_256_GCM',
            nonce,
            associated_data: ad,
            ciphertext,
          },
        })
        webhook = new Request(origin + '/api/payments/wechat/webhook', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...wxHeaders(raw) },
          body: raw,
        })
      }
      assert.equal((await access()).order.currency, 'CNY')
      assert.equal((await access()).order.amount, cnyPrice)
      assert.equal((await access()).order.paymentProvider, channel)
      assert.equal((await access()).order.checkout, undefined)
      const checkReturn = async (who: string) => {
        const r = await send('payments/status', { orderId }, who)
        return [r.status, (await r.json()).status]
      }
      assert.deepEqual(await checkReturn(operator), [404, undefined])
      assert.deepEqual(await checkReturn(buyer), [200, 'unconfirmed'])
      returnState = 'paid'
      assert.deepEqual(await checkReturn(buyer), [
        200,
        channel === 'alipay' ? 'paid-awaiting-notice' : 'paid',
      ])
      const first = await api(webhook.clone())
      assert.equal(first.ok, true)
      const ack = await api(webhook)
      assert.ok(ack.ok, await ack.text())
      assert.deepEqual(await checkReturn(buyer), [200, 'paid'])
      assert.equal((await access()).entitlement, 'lifetime')
      const refund = async (action: string, who = operator) =>
        send(
          'payments/' + channel + '/refund',
          { action, orderId, ...(action === 'submit' && { period: 'keep' }) },
          who,
        )
      const rec = async (action: string) => {
        const r = await refund(action)
        const j = await r.json()
        assert.equal(r.status, 200, JSON.stringify(j))
        return j
      }
      assert.equal((await refund('submit', buyer)).status, 403)
      assert.equal(query, 0)
      grossOK = false
      assert.equal((await refund('submit')).status, 409)
      assert.equal(posts, 0)
      grossOK = true
      const checked = await rec('check')
      assert.equal(checked.currency, 'CNY')
      assert.equal(checked.amount, cnyPrice)
      assert.equal(checked.state, 'none')
      await Promise.all([refund('submit'), refund('submit')])
      assert.equal(posts, 1)
      await db.close()
      db = await sqliteStore(dir, 'production', 'migrate')
      api = createApi(db, env)
      assert.equal((await rec('record')).state, 'unknown')
      assert.equal((await rec('submit')).state, 'unknown')
      phase = 'processing'
      assert.equal((await rec('submit')).state, channel === 'wechat' ? 'pending' : 'review')
      phase = 'partial'
      assert.equal((await rec('submit')).state, 'partial')
      phase = 'done'
      assert.equal((await access()).entitlement, 'lifetime')
      const final = await rec('check')
      assert.equal(final.state, 'succeeded')
      assert.equal(final.local, 'refunded')
      assert.equal(final.effects.credits, 0)
      assert.equal(posts, 1)
      assert.equal((await rec('submit')).effects.credits, 0)
      assert.equal(posts, 1)
      assert.equal((await access()).entitlement, 'free')
      assert.equal((await access()).order.status, 'refunded')
    },
  )
