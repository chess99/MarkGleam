# 服务商配置与结算

本机沙盒（TENON_SANDBOX=true）拒绝外部支付和模型请求。要联调供应商测试环境，请使用独立数据库、HTTPS 的 APP_URL、TENON_SANDBOX=false 和 PAYMENT_TEST_MODE=true，并使用各自测试凭据。PAYMENT_TEST_MODE 只切换 Creem、PayPal 地址和 Stripe 事件环境校验，Stripe API 实际环境由密钥决定。模型接口没有此测试模式，配置真实凭据会产生费用。优先使用服务端环境变量，部分字段也支持由站点所有者[加密配置](settings.md)。离线协议测试替换了 fetch，未连接真实账号，未验证商户开通状态、审核、线上税费、模型权限或额度。

## 收款与退款

浏览器先通过 billing.checkout、billing.renew 或 submission.create 取得订单。随后 POST /api/payments/{渠道}/session，传入 `{orderId}`。有 `url` 时才跳转。重开 Creem 单次结账可能只返回订单状态，此时刷新原订单，勿沿用缓存的收银台地址。APP_URL 必须为 HTTPS。托管结账回跳后，网站从商户接口复查本站绑定的原交易或首期发票；也接受独立验签通知，不依据 URL 里的成功标记入账。每份订单锁定一个支付渠道并复用会话。请求正在处理时不重新创建。Creem 自动订阅首次创建响应遗失后，只能等待签名完成通知恢复绑定并查单；不要在渠道或本站重复创建。请勿在待付款订单存在时切换商户、环境或续订方式。

| 渠道 | 环境变量 | 事件目的地 |
| --- | --- | --- |
| Stripe | STRIPE_SECRET_KEY、STRIPE_WEBHOOK_SECRET | /api/payments/stripe/webhook |
| Creem | CREEM_API_KEY、CREEM_WEBHOOK_SECRET、CREEM_PRODUCTS | /api/payments/creem/webhook |
| PayPal | PAYPAL_CLIENT_ID、PAYPAL_CLIENT_SECRET、PAYPAL_WEBHOOK_ID | /api/payments/paypal/webhook |

- Stripe 创建结账会话时使用首次选择的中文或英文，并用当前已验证账号的邮箱预填收据地址。重试沿用首次参数，获得会话后移除临时邮箱副本。客户端不能指定收据地址。
- 支付接口的渠道请求异常和回调失败以 `payment_failed` 记录请求编号、操作、分类和状态。微信普通网关错误保留 HTTP 状态码，查单与查退款的 404 仍须通过验签才可作为业务判断依据。日志不记录请求体、商户响应、邮箱和支付凭据。
- Stripe 使用原始请求体和 Stripe-Signature 校验，接受 5 分钟内签名。请配置结账及退款事件 checkout.session.completed、checkout.session.async_payment_succeeded、checkout.session.expired、charge.refunded、refund.created、refund.updated、refund.failed。会话过期事件会释放待支付订单。
- 默认月付、年付为手动预付。配置 STRIPE_AUTO_RENEW=true 可为 Stripe 新购月付、年付启用自动扣款。预付套餐在到期前的手动续期仍为单笔付款。请将 Stripe API 和上述 webhook 目的地版本固定为 **2024-06-20**，另订阅 invoice.paid、customer.subscription.updated、customer.subscription.deleted。仅支持单项、无折扣、无税费差额、无试用和按整期付款，勿在后台改价或按比例切换套餐。
- Stripe 自动订阅按 invoice.paid 的账单行期间发放，校验签名、商户环境、下单时写入的绑定值、支付标识、金额和周期。首付沿用结账订单，续费每期一单。订阅状态变更通知不发积分。相同发票重试不会重复到账，新的重叠账期被拒绝。续费早于首付或退款早于收款时返回 409，请确保服务商重试，最终失败时按先支付后退款的顺序重放。未支付不延长权益。POST /api/payments/stripe/cancel 以本人会话停止续费，成功或收到取消事件后本地记为已停止。取消仅支持到期终止，不支持重新开启。支付平台退款不会自动停掉下一期扣款，需单独取消。
- Creem 使用 HMAC-SHA256 签名的 checkout.completed 和 refund.created。CREEM_PRODUCTS 为商品 JSON 映射，如 `{"spark":"prod_x","studio-month":"prod_y","studio-year":"prod_z","submission":"prod_w"}`。此映射中的商品须为 USD 单次付款，开启动态定价，禁用优惠。提交 custom_price 以服务端定价为准。若买家在 Creem 用本币付款，订单的 amount、amount_paid 仍是商品美元价格和美元实付。查单及退款按订单的 fx_currency、fx_amount 和 fx_amount_paid 核对交易，退款累计金额与交易实付相等时才撤销权益。缺少换汇快照的非美元退款需要人工核对，勿用实时汇率补算。
- Creem 单次付款回跳或重开原收银台时先查原会话。渠道返回 `processing` 时暂停续付，同一账户再次购买该积分包会复用原订单。可在账单查单，恢复 `pending` 后可继续，确认 `expired` 后才解除绑定。仅凭回跳地址或网络超时不会释放会话。
- 若单次付款的全退通知先到，服务端核实签名、环境、原会话、商品、订单及交易金额后直接将订单记为已退款，不发放积分、不计佣金。查单确认全退也按此处理。后到的付款通知不会再发货。缺少关联信息时按已有交易号核对，尚未入账且无法关联时返回 409，需保留通知并重试。部分退款保留原权益。
- Creem 自动续费单独配置 `CREEM_RECURRING_PRODUCTS`，如 `{"studio-month":"prod_recurring"}`。对应的 USD 月/年商品必须启用、定价与本地一致、单数量、无试用或折扣。订阅不传单次动态价格，并在创建前读取商户商品核价。自动续费按 USD 发票逐期核对，不套用单次付款的换汇快照。订阅 `subscription.paid`、`subscription.active`、`subscription.scheduled_cancel`、`subscription.canceled` 和 `subscription.expired` 通知；按已付交易逐期入账，绑定首期会话，授权与开通消息不发积分。失败或拖欠不延长已付权益；期末取消独立回查渠道，不自动退款。若创建时网络断开且未取得会话号，签名结账通知可在独立回查后恢复原绑定；通知也缺失则人工核对，不自动重建。
- PayPal 使用 Orders v2。订阅 CHECKOUT.ORDER.APPROVED、PAYMENT.CAPTURE.COMPLETED、PAYMENT.CAPTURE.REFUNDED。通过 PayPal 的验证接口核实 webhook 后，服务端按会话捕获支付，使用固定的 PayPal-Request-Id。退款需包含相关 capture_id，并查询实际捕获状态。
- Stripe、PayPal、Creem、支付宝与微信支付的合资格已付订单可由已验证的站点管理员在「订单」详情办理原路全额退款；[国内通道](domestic.md)仅处理有原商户绑定、币种金额明确的人民币订单。PayPal 核对原订单及 Capture；Creem 核对原结账会话及交易，以含税实付金额为全退金额。发起前先持久化唯一请求，响应丢失后只能复查；只有渠道独立确认全退才处理本地权益。部分退款、争议、自动扣款失败后的催收和异常对账需由商户处理。拒审付费展示申请时在支付渠道全额退款，到账后系统下架并退回审批。结账时若产生额外税费，除上述 Creem 场景外，平台金额不符会拒绝入账。

### Stripe 退款：商户核对与恢复

仅支持直连商户、USD 和原渠道全额退款，不支持 Connect 或指定其他收款人。需允许读取当前账户、原 Checkout Session / 发票、PaymentIntent（含 Charge）和退款列表，以及创建退款。核对商户、模式、交易、币种和金额后才允许发起；订阅续费须能溯源至首次绑定与原发票。找不到历史凭据时不要猜测或补造。

已提交后网络断开、页面关闭、商户仍处理或无法断定结果：重新打开订单，选择「向 Stripe 核对」，不要在其他窗口重复退款。本站会保留发起记录，之后只查询；即使幂等键已过期也不自动重发。当站点已记录发起、但 Stripe 长时间没有记录时，须由商户用原交易核对。已失败、部分退款或异常组合不允许本站补退。渠道后续报告失败或状态改变时，对照渠道状态与本地已处理记录人工对账，不自动把权益发放第二次。退款列表超过 100 条需人工核对。从旧快照恢复后须先核对快照时间之后发生的渠道交易，再重新开放退款。并发查询、通知和重放不会重复处理权益。Stripe 确认为全额退款仅表示渠道处理结果，无法证明持卡人账单已显示入账。

## 生成服务

创作台的 POST /api/ai/run 传入 `{taskId,provider}`，由本人浏览器会话执行。先在事务内持久化领取标记，再发起网络请求。OpenAI、Gemini 已领取的任务不会二次外发。失败只记录通用错误，按原批次释放预占。进程中断时，已领取任务等待 5 分钟后再次请求即可释放，未领取的任务 1 小时后在后续业务写入中清理。图像不写入状态表，存储返回的 HTTPS 地址可直接用于下载。外部调用若已发生，失败释放本地积分无法撤销服务商费用。

| 服务 | 设置 |
| --- | --- |
| OpenAI 兼容文本 | OPENAI_API_KEY，OPENAI_MODEL 默认 gpt-4.1-mini，OPENAI_BASE_URL 默认 https://api.openai.com/v1，要求支持 chat/completions 和 max_completion_tokens |
| Gemini 文本 | GEMINI_API_KEY，GEMINI_MODEL 默认 gemini-2.5-flash，使用 v1beta generateContent |
| OpenAI 图像 | 同上 OpenAI 配置，OPENAI_IMAGE_MODEL 默认 gpt-image-1.5，要求 images/generations 返回 PNG 的 b64_json，另配置媒体存储 |

可选简单的 HTTPS 存储网关。IMAGE_PUT_URL 为可接受 PUT 的目录，IMAGE_WRITE_TOKEN 使用 Bearer 认证，IMAGE_PUBLIC_URL 指向对应的公开读取目录。写入文件名为随机 UUID。

## 协议参考

- Stripe [Checkout](https://docs.stripe.com/api/checkout/sessions/create)、[订阅事件](https://docs.stripe.com/billing/subscriptions/webhooks)、[发票对象](https://docs.stripe.com/api/invoices/object?api-version=2024-06-20)
- Creem [结账](https://docs.creem.io/api-reference/endpoint/create-checkout)、[订阅通知](https://docs.creem.io/code/webhooks)、[期末取消](https://docs.creem.io/api-reference/endpoint/cancel-subscription)
- PayPal [订单](https://developer.paypal.com/docs/api/orders/v2/)、[回调校验](https://developer.paypal.com/docs/api/webhooks/v1/)、[Capture 退款](https://developer.paypal.com/api/payments/v2)。Creem [原交易全退](https://docs.creem.io/api-reference/endpoint/refund-payment)
- OpenAI [图片](https://platform.openai.com/docs/api-reference/images/create)、[文本](https://platform.openai.com/docs/api-reference/chat/create)，Gemini [文本](https://ai.google.dev/gemini-api/docs/text-generation)

## S3 与 Cloudflare R2

启用原生存储后优先于简单网关。配置以下服务端环境变量。

| 配置 | 说明 |
| --- | --- |
| S3_ENDPOINT | 区域 HTTPS 根地址。R2 使用 https://账户标识.r2.cloudflarestorage.com ，不要附加桶名或路径 |
| S3_BUCKET | 桶名，使用路径式访问 |
| S3_REGION | AWS 区域名，R2 使用 auto |
| S3_ACCESS_KEY_ID、S3_SECRET_ACCESS_KEY | 针对该桶的写入密钥。临时凭据另设 S3_SESSION_TOKEN |
| S3_PUBLIC_URL | 指向该桶根目录的 HTTPS 文件分发地址，按实际配置带目录或桶名 |

服务端以 SHA-256 计算内容摘要，用 Web Crypto 签署 SigV4 单次 PUT。媒体使用随机文件名，返回的分发 URL 允许持有链接的人读取。部署前确认媒体公开策略、跨域下载和生命周期设置。此实现不提供私有读签名、自动清理或分片上传。协议依据见 [AWS SigV4](https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html) 和 [R2 S3 API](https://developers.cloudflare.com/r2/api/s3/api/)。

## Replicate 异步媒体

设置 REPLICATE_API_TOKEN，并按需配置 REPLICATE_IMAGE_VERSION、REPLICATE_MUSIC_VERSION、REPLICATE_VIDEO_VERSION。每项填写已发布的具体模型版本哈希。图像和视频模型需接受 `input.prompt` 与 `input.aspect_ratio`，音乐模型需接受 `input.prompt`；请勿选用还要求额外必填输入的版本。需另行启用上述 S3 存储或简单网关。服务端固定请求 [Replicate Predictions API](https://replicate.com/docs/reference/http)，未绑定特定第三方模型。

对话页只展示服务端允许的具体模型。`OPENAI_CHAT_MODELS`、`GEMINI_CHAT_MODELS` 可分别列出最多 16 个逗号分隔的模型 ID；未设置时使用各自的单模型配置。OpenRouter 使用 OpenAI 兼容入口和路由商的实际模型 ID。沙盒只列出 `sandbox:local`，不外连。

1. 先用带稳定 `Idempotency-Key` 的 `actions/ai.chat` 提交 `{prompt, model, id?}`。获得回执前丢线，可在核对期限内复用原键和相同输入取回同一个任务；不创建第二轮。积分此时只是预占。
2. 用本人的浏览器会话和同源 POST `/api/ai/stream`，正文 `{taskId}`。接口先持久化领取，再向所选模型发起一次请求；每个 `snapshot` SSE 事件包含已保存的本轮全文（非增量拼接）和状态。续传使用同一任务；`Last-Event-ID` 可跳过已见快照。原始 HTML 和回答内图片不渲染，已确认的正文支持 Markdown。
3. 供应商明确完整结束且正文落库，才把预占记为消耗。取消观察不代表取消生成；如服务仍在运行可重新打开接着读。进程异常退出且无法确认上游结果时不重新派发；已领取任务超过 5 分钟，在维护或下次读取时释放。输出超过限制、截断、供应商不完整结束均不作为完成交付；本地释放不能撤销供应商已经产生的费用。被停用的账户／会话不能重新读取结果。
4. 先运行本地模拟供应商专项 `node --import tsx --test src/platform/chat-stream.test.ts`。发行仓库构建两个目标后，还可分别运行 `node tests/chat-runtimes.mjs node` 和 `node tests/chat-runtimes.mjs d1`。它们不调用真实模型；部署前仍需单独确认模型可用、实际账单与输出上限。

POST /api/ai/run 传入 `{taskId,provider:"replicate"}`。首次创建预测，后续同参请求使用已持久化的预测 ID 查询。返回 pending=true 表示尚未交付。作品库可查看服务商进度、文件下载、存储确认或具体重试原因。已提交但未收到预测 ID 的请求不会重发，超时退回积分。已持久化 ID 时轮询网络异常保留任务，等待重查，最长 1 小时。常驻 Node 服务每 15 秒、Workers Cron 每分钟扫描到期任务，每批最多顺序处理 4 个。Node 服务在进程启动时初始化任务定时器。服务进程休眠、未启动或未启用 Cron 时不会后台处理，超时后按既有规则释放预占。

Replicate、Fal 和 Kie 确认生成成功后，若白名单内的媒体下载返回 408、429、5xx 或明确触发 30 秒下载超时，任务仍为 pending，下次轮询用原预测 ID 查询并重新下载。首次派发起 1 小时的期限不延长，也不会重新提交生成。下载不跟随重定向；地址、大小或格式验证失败、其他下载错误及存储写入失败均按失败处理。已保存预测编号的任务可以在关闭页面后继续。未开始派发、缺少上游编号、同步文本/图像调用均不由后台另行派发。升级前已有编号且仍有轮询租约的旧记录，无法确定此前是否已写存储，保守等待超时，不重放。开始 PUT 前持久化保存阶段；PUT 结果未知或服务在此处中断时不再重写文件，即使租约过期。失败或超时释放预占，可能的孤立文件需站长在存储端独立核实。

模型输出须为 HTTPS 文件 URL 或 URL 列表，只取第一个，限 [replicate.delivery 及其子域](https://replicate.com/docs/topics/predictions/output-files)，禁止重定向。文件限 24 MiB，按文件标识接收 PNG、JPEG、WebP、WAV、MP3、MP4，下载后立即持久化。不可重试的下载失败、媒体校验失败、上游失败或取消均释放预占。请根据实际模型价格调整服务端积分成本。

所有协议测试均使用本地模拟数据。可运行 `npm test`，覆盖签名、退款与重放、图像上传、异步恢复、上下文隔离等行为。真实账号、真实桶、外网回调和模型结果未在本次测试中验证。

## Fal 与 Kie 图像生成

两条路径均需要已启用的 [文件存储](#s3-与-cloudflare-r2) 或 HTTPS 上传网关，并使用服务端密钥。前端从 GET /api/state 的 providers.imageProviders 读取可用模型。只要配置对应密钥和存储，该列表即可独立提供 fal 或 kie，无需 OpenAI 凭据。

| 配置项 | provider | 默认模型（可配置） | 文件来源 |
| --- | --- | --- | --- |
| FAL_KEY + 可选 FAL_IMAGE_MODEL | fal | fal-ai/flux/schnell | fal.media 及其子域 |
| KIE_API_KEY + 可选 KIE_IMAGE_MODEL | kie | google/nano-banana | 仅 tempfile.aiquickdraw.com |

1. 用 ai.create 创建 image 任务。POST /api/ai/run 传入 `{"taskId":"内部任务编号","provider":"fal"}` 或将 provider 改成 kie。首次请求只创建一个上游任务，记录任务标识。图像比例取自 style，支持 3:4、4:3、1:1、16:9，其余使用方形。模型输出请求 PNG。
2. pending 为 true 时可关闭页面，稍后从作品库检查。与 Replicate 共用领取、轮询、超时和积分结算逻辑。任务绑定供应商后不能切换。服务端按任务标识拼装查询地址，不使用供应商返回的状态或结果查询 URL。Fal 分别查询状态和最终结果，Kie 轮询 recordInfo 并从 resultJson.resultUrls 读取首张图。
3. 鉴权头只发往对应的固定 API 域名。结果文件仅允许表内来源、HTTPS 默认端口、无用户信息的直连地址。拒绝重定向。文件下载不携带 API 密钥，按 24 MiB 限制及格式校验后持久化。供应商若改用其他 CDN，需先核实并更新白名单，系统不会自动放宽来源。
4. 查询临时断网、限流或服务端暂不可用时保留预占，等待重查。上游拒绝创建、明确失败、返回其他任务标识、结果来源不符、下载或写入失败均结束任务并释放未过期预占。仅使用离线协议样例和模拟网络测试，未向真实供应商提交任务。

具体参数见 [Fal 模型](https://fal.ai/models/fal-ai/flux/schnell/api)、[Fal 队列](https://fal.ai/docs/documentation/model-apis/inference/queue)、[Fal CDN](https://fal.ai/docs/documentation/model-apis/fal-cdn)、[Kie 模型](https://docs.kie.ai/market/google/nano-banana)、[Kie 状态查询](https://docs.kie.ai/market/common/get-task-detail)。

## OpenRouter 对话和文本

沿用 OpenAI 兼容接口，前端 provider 仍为 openai。将以下三项配在服务器的部署环境中。OPENAI_API_KEY 填写 OpenRouter 的密钥。模型编号为示例，请根据供应商当前可用列表与成本选择。自定义端点会替换该部署的默认 OpenAI 文本服务。

```dotenv
OPENAI_BASE_URL=https://openrouter.ai/api/v1
OPENAI_MODEL=openai/gpt-4o-mini
OPENAI_API_KEY=
```

服务端调用 [OpenRouter Chat Completions](https://openrouter.ai/docs/api/reference/overview)，传递 messages 和 max_tokens。使用此地址时不启用 OpenAI 图片接口，图片可独立选择 Fal、Kie 或 Replicate。现有账户权限、可用模型和实际费率需在供应商环境核实。

### 创作台模型与交付

`FAL_IMAGE_MODEL` 默认为 `fal-ai/flux/schnell`，`KIE_IMAGE_MODEL` 默认为 `google/nano-banana`。自定义 ID 使用服务内的路径，不接受 URL。请选择兼容相同图像请求字段和结果结构的模型；更换模型不会让已发出的任务改投新模型。Replicate 图片与视频将风格写进提示词，并传 `aspect_ratio`；所配版本须支持该字段，音乐不传画幅。

成品下载需要作品所有者的有效会话。外部文件只从站点配置的 HTTPS 对象前缀读取，不转发 Cookie/Authorization，不接受任意网址或跳转。存储有变更时应保留作品原始读路径；无法核实来源时下载会失败。删除已结束作品会移除库内记录和站内下载入口，不回退积分、不向外部存储执行不可逆删除，已分享的公开对象不自动撤回。
