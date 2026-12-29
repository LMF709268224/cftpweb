# Cand Stripe Billing 接入

依据用户提供的 `stripe-billing-bff.md`；仅修改 CandBFF / CandWeb，不修改微服务、Casdoor。初次实施未部署，后续部署状态见末尾。

## 客户端与接口

- cftp 客户端锁定 `v0.0.0-20261228215240-31af1bf5bf6c`，已移除 Checkout payment_key、success_url、cancel_url。
- 继续调用 gmall PreviewPayment / InitiatePayment；业务单仍通过原来的四种建单 RPC 创建。会员等级升级仍保留专用流程。
- PreviewPayment 使用登录态 candidate_ulid，保留有序 promo_codes；HTTP 显式返回 quote_token、金额、can_checkout、优惠列表及免考诊断。空列表为 []，零金额/false 不省略。
- InitiatePayment 校验业务单归属，原样透传 accepted_bill_token、有序 promo_codes；显式映射字符串 next_action 和数字金额的 bill，不用发票 ID 当付款凭证。
- GET /api/orders 增加 biz_ref_ulid 过滤，仍与登录考生和 biz_type 一起传给已登记的 gmall.ListOrders；用于发起失败/重试前寻找原支付单。列表失败或不完整不当作没有订单。
- GET /api/orders/{payOrderID} 继续通过 gmall.GetOrderDetail 校验归属，返回 stripe_invoice_id；有 price_detail 时显式返回 promo_codes（包括真实空列表），没有价格快照时不猜优惠码。
- 补考准备只创建/复用业务单；不提前 InitiatePayment。已付费/业务确认免费的补考保留原处理。

## 交互与凭证

1. 打开页面、输入或应用促销码仅预览。无效码展示 reason，用户修正或移除后重新预览；无效输入不进入正式支付请求。应用码、订单、quote_token 始终来自同一次有效预览。
2. 明确点击确认账单后才 InitiatePayment。REVIEW 展示正式账单，用户再次确认才提交 review_token，金额变低也不自动接受。
3. PAY / SETUP 分别使用 Payment Element 的 confirmPayment / confirmSetup；SETTLED / PROCESSING 只查支付单状态；未知动作或缺失必需字段停止提交。
4. 账单逐行列 subtotal/discount/tax，逐券分别展示，不按同名合并，不把逐行优惠和逐券优惠相加。按币种格式化 total / amount_due。
5. 提交期间禁用促销码和付款操作；切换预览卸载旧 Element；回调和查询结果用请求代数隔离，避免过期响应覆盖当前订单。
6. Stripe secret 仅在页面内存；返回 URL 只带支付单号。Stripe 追加参数在路由初始化前清除，不写入缓存、分析事件或自建 URL。返回后限频查询后台 PAID；不依据浏览器回调自行发放权益。
7. 继续支付先读取原订单及公开 promo_codes；保留系统 coupon 在服务端处理，不将它们当用户码提交。缺少恢复资料时明确报错。

## 错误码维护

未新增下游 RPC。调用清单 `apierrors/calls.json` 的 PreviewPayment、InitiatePayment、ListOrders、GetOrderDetail 等仍适用；本次更新调用语义在上文列明，并刷新 `candidate-error-inventory.json`。

依据 gmall `payment_create_helper.go` / `order_update_repo.go` 的实际传播路径，新增稳定编号 30353–30355：未返回最终账单、发票引用保存失败、发票 ID 格式异常。中英文在原统一文案文件维护，已增加来源/操作隔离测试。保留既有编号，不重排。

## 契约边界与联调待办

- gmall 通过 `util.WrapGrpcError("gpay", err)` 返回的内部 Stripe/gpay 动态原因尚未成为完整、稳定的业务码契约；未确认的模板继续使用 gmall 已登记的 UNMAPPED 提示，不能按关键词猜促销码失效原因。预览 invalid[].reason 是业务响应字段，直接展示。
- 历史订单保留服务端已有 price_detail 汇总；本次不新增 gpay.GetOrder，因此不宣称历史订单可恢复逐券实际减免。新支付确认页面使用本次正式 bill 的逐券金额。
- 文档尚未提供专用 dev 候选人/套餐。自动测试使用明确 fixture 验证 HTTP 和浏览器流程；真实 Stripe 沙盒的专属/单次码、订阅续费、拒付、跨标签、3DS、过期边界及权益履约需用专用测试数据联验。
- prod 是否已部署新 gmall/gpay 未在本次操作验证。部署 CandBFF/CandWeb 前必须确认上游版本；新客户端不兼容旧 payment_key 响应。

Stripe.js 参数核对：[confirmPayment](https://docs.stripe.com/js/payment_intents/confirm_payment)、[confirmSetup](https://docs.stripe.com/js/setup_intents/confirm_setup)。

## 验证记录

- Go 全量测试、go vet、错误码目录一致性检查通过。
- Vue 类型检查、Vite 生产构建通过；构建仍有现有大体积 chunk 提示。
- Billing 浏览器回归 8 项通过；订单页 5 项、认证购买/阶段付款/免考审核费付款 3 项通过（均为模拟接口和 Stripe.js）。
- 扩大 grep 时额外选中的“已购认证进入课程、完成课件并通过测验完整闭环”未通过：等待“测验服务暂时繁忙，请稍后重试。”提示超时。失败点是测验错误文案断言，本次未修改该业务路径，未将此项计入通过项。
- 本机默认 Node 16 不符合项目要求，前端检查使用临时 Node 22 执行，未修改系统 Node。

## 部署核对与 dev 发布

用户确认已推送代码，并授权在上游已部署的环境同步更新门户。核对机器 `13.212.15.51` 后，仅更新 dev：

- dev gmall / gpay 运行二进制的 VCS 版本均为 `31af1bf5bf6c5df222e466002642958d865ad3ab`，含 `accepted_bill_token`、`BILLING_ACTION_REVIEW`、`BILLING_ACTION_SETUP`。gRPC 反射未开启；使用明确 proto 调用空 PreviewPayment，返回预期 InvalidArgument，未创建订单。
- prod gmall 为 `2023493b5062905970a458a7de44ed18073465d7`，gpay 为 `f17576242f6ce535abbc31ca6b037236d738f818`；二进制均未包含上述 Billing 字段。未更新 prod 门户或任何上游服务。
- dev candbff / candweb 已部署 `1100cb32d953d9206d1d826f84176933e93fecc1`，均 healthy，运行二进制与本次构建产物逐字节一致。candbff 的 cftp 依赖为文档要求的新版本。
- 公网 `https://cand.devcftp.llwan.top/` 和 public config 返回 200；Stripe publishable key 确认为沙盒类型（未记录完整值）。页面引用 `/assets/index-DdgSh8Bz.js` 与服务器 dist 内容一致。preview/initiate 未登录请求均返回 401。
- 旧 dev 镜像已保留为 `localhost/candbff:rollback-billing-1100cb32-dev` 和 `localhost/candweb:rollback-billing-1100cb32-dev`。发布日志与旧镜像记录位于服务器 `/home/ubuntu/cftp-deployments/20261229T041213Z-billing-1100cb32-dev/`。
- 本次检查未使用真实考生执行付款、绑卡或促销码核销。专用沙盒业务联验仍待进行。
