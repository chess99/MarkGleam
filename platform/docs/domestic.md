# 支付宝与微信支付

面向境内直连商户，按人民币订单一次性收款。PC 浏览器使用支付宝电脑网站支付或微信 Native 扫码，移动浏览器使用支付宝手机网站支付或微信 H5。微信内置浏览器的 JSAPI、服务商子商户、委托代扣、跨境收单和部分退款不在当前范围。人民币月付、年付购买固定时长，到期手动续费。只有美元订单参与现有联盟分佣，人民币支付和退款不改变美元佣金余额。

## 部署条件

启用 billing 模块并设置正式环境参数。APP_URL 使用商户实际的 HTTPS 站点根地址，支付平台需允许该域名。系统时钟需与标准时间同步。请在服务端密钥管理中配置私钥和 API 密钥，不要把它们提交到源码、浏览器变量或文档。

```dotenv
TENON_SANDBOX=false
PAYMENT_TEST_MODE=false
APP_URL=https://shop.example.com
CNY_PRICES={"spark":6000,"studio-month":13900,"studio-year":139000,"submission":3600}
```

上表金额为示例，单位是人民币分。生产价格由商户独立设定，无汇率换算。仅保留正整数 1 至 100000000，未设置的商品不提供人民币结账。TENON_SANDBOX=true 拒绝外部请求，PAYMENT_TEST_MODE=true 时两个国内渠道均关闭。国内商户测试应使用隔离环境并遵循各渠道的测试流程。当前接入使用正式域名，配置真实商户资料后将发起真实交易。

### 支付宝

| 环境变量 | 配置 |
| --- | --- |
| ALIPAY_APP_ID | 已签约相应网站支付产品的应用 ID |
| ALIPAY_SELLER_ID | 收款方商户 PID |
| ALIPAY_PRIVATE_KEY | 应用 RSA-2048 私钥，PKCS#8 |
| ALIPAY_PUBLIC_KEY | 支付宝平台 RSA-2048 公钥，SPKI，供异步验签 |

采用普通公钥模式，支持 PEM、裸 Base64 和以字面量 \n 转义的 PEM。将 POST /api/payments/alipay/webhook 暴露给支付宝，允许 application/x-www-form-urlencoded 原始表单。服务端生成 RSA2 签名的收银台地址，异步通知经 URL 解码和参数排序后验签，校验 app_id、seller_id、订单号、商户交易号、金额与交易状态。国内接口的 total_amount 以人民币元表示，若携带币种字段仅接受 CNY。成功后返回纯文本 success。

### 微信支付

| 环境变量 | 配置 |
| --- | --- |
| WECHAT_APP_ID、WECHAT_MCH_ID | 绑定的应用 ID 和直连商户号 |
| WECHAT_PRIVATE_KEY、WECHAT_CERT_SERIAL | 商户 API 证书对应的 RSA-2048 私钥 PKCS#8 和商户证书序列号 |
| WECHAT_PUBLIC_KEY_ID、WECHAT_PUBLIC_KEY | 微信支付平台公钥 ID 与对应的 SPKI 公钥 |
| WECHAT_API_V3_KEY | 32 字节 ASCII API v3 密钥，用于通知解密 |
| WECHAT_TRUSTED_PROXY_IP | 可选，仅当 Node 服务直连指定反向代理时设置。填入 Node 套接字实际看到的代理 IP |

启用微信支付公钥验签模式，在商户平台配置 H5 支付域名。POST /api/payments/wechat/webhook 接收原始 JSON，请保留 Wechatpay-Signature、Wechatpay-Serial、Wechatpay-Timestamp 和 Wechatpay-Nonce 请求头。有退款通知地址配置时使用相同 URL。下单响应与通知均校验签名及五分钟时间窗，通知另用 AES-256-GCM 验证并解密资源，校验商户、应用、交易类型、币种和订单总额。成功时返回 204。

H5 需要真实客户端 IP。Workers 使用平台提供的地址，Node 默认使用连接地址。若配置可信代理，必须限制 Node 仅供该代理访问，并由代理强制覆盖单值 X-Real-IP。H5 跳转仅携带站点源作为 Referer，商户域名必须与配置一致。扫码二维码由本地编码，不向第三方提供支付链接。H5 链接在本地缓存 4 分钟，Native 二维码缓存 110 分钟。关闭后从账单再次打开支付即可重取。

## 订单、回调与对账

1. 通过 billing.checkout、billing.renew 或 submission.create 创建订单。服务端保存创建时的独立美元和人民币报价。历史记录缺少币种时按 USD 展示和核对，缺少人民币快照的订单仅可用原美元渠道。
2. 本人浏览器会话 POST /api/payments/alipay/session 或 /api/payments/wechat/session，JSON 为 `{"orderId":"订单编号","mode":"pc","expectedAmount":6000}`。移动端使用 h5。expectedAmount 只用于核对当前显示价格。服务端锁定渠道、模式、币种与金额，商户单号在重试期间保持不变。待付款订单向本人返回 `paymentMode`，在手机上可重新打开原电脑收银台，手机网站支付订单提示回手机继续。跨设备不改写原单绑定，以保留异步回执的匹配依据。初次签名或请求失败后至少等待 30 秒重试。返回 url 跳转或 qr 图片数据。回跳账单页以本站订单号向渠道查原单；地址栏不能指定交易号或证明已付款。微信 Native 没有浏览器回跳，可在账单手动查。
3. 微信直连原单查询需同时满足已支付、原商户与应用、匹配的交易和人民币全额实付，才能补记入账；退款中、金额不符均不会补发。支付宝原交易查询可显示渠道已收到付款，但普通查询不列出所有外部退款号，仍等原始验签回执入账；无需重付。服务端按渠道、商户单号和支付交易标识核对，重复的已结算回执不会再次发放积分。全额退款通知必须匹配原交易和原金额，退款早于付款会返回 409，需确保重试。支付宝仅接受明确给出全额 refund_fee 的 TRADE_CLOSED 退款。微信退款按 refund_status、退款总额、原订单与原交易核对，缺少币种时沿用原人民币交易。
4. 已验证的站点管理员可在订单详情核对并原路全额退款。仅处理有原始商户绑定的普通人民币订单。历史收款缺少绑定、商户不一致、使用渠道券、币种或金额不明时，请在原商户后台核对。本站不主动发起部分退款、不主动关单、不自动下载账单文件。
5. 微信按商户身份读取原支付与本站退款单，核对商户号、应用、两方订单号、总额和人民币实付。支付宝按原交易和本站退款请求号核对；未查到本站退款号不能证明商家后台没有其他退款。本站只请求整笔原金额，不自动尝试余额或改号重发。外部已有部分退款时，商户平台可能拒绝整额；不要另行重复申请。
6. 提交前持久保存退款意图、原商户及固定退款号。网络失败、处理中、部分退款或渠道响应不明时只查不重发。受理回执不冲权益。以微信已验证 SUCCESS、支付宝该笔 REFUND_SUCCESS 或独立签名的原交易全额退款通知作为最终证据，只冲正一次。保留现有配置，直到所有订单和退款完成核对。


## 验证与资料

运行 `node --import tsx --test src/providers/domestic.test.ts`。离线测试使用临时生成的 RSA 密钥对和独立的 Node 加密实现，覆盖 PC、H5、签名篡改、密文校验、过期、错账、重复回调、退款和佣金隔离。另运行 `node --import tsx --test --test-name-pattern "人民币" src/platform/merchant-refunds.test.ts` 验证两渠道的完整 SQLite 重启、并发和冲正。未使用真实商户资料，未实测生产回调、应用签约、微信客户端唤起或商户后台退款。上线前需在各自商户环境完成验收。

- 支付宝 [电脑网站](https://opendocs.alipay.com/open/270/105899)、[电脑网站通知](https://opendocs.alipay.com/open/270/105902)、[手机网站](https://opendocs.alipay.com/open/203/105285)、[手机网站通知](https://opendocs.alipay.com/open/203/105286)
- 微信支付 [H5 下单](https://pay.weixin.qq.com/doc/v3/merchant/4012791834)、[Native 下单](https://pay.weixin.qq.com/doc/v3/merchant/4012791877)、[支付通知](https://pay.weixin.qq.com/doc/v3/merchant/4012791836)、[退款通知](https://pay.weixin.qq.com/doc/v3/merchant/4013071196)

- 微信直连商户：[按商户单号查询](https://pay.wechatpay.cn/doc/v3/merchant/4013070356)、[按渠道交易号查询](https://pay.wechatpay.cn/doc/v3/merchant/4012526922)、[申请退款](https://pay.wechatpay.cn/doc/v3/merchant/4013070371)、[查询单笔退款](https://pay.wechatpay.cn/doc/v3/merchant/4012791863)。
- 支付宝：[原交易查询](https://aipay.alipay.com/docs/subscribe/api-list/other-basic-interfaces/alipay-trade-query.html)、[统一收单退款](https://aipay.alipay.com/docs/vibe-pay/ai-web-app-payment-qianyi/api-list/alipay-trade-refund.html)、[按退款号查单](https://aipay.alipay.com/docs/vibe-pay/ai-web-app-payment-qianyi/api-list/alipay-trade-fastpay-refund-query.html)。
