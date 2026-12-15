# 无效折扣码不应阻断付款

## 原因与复现

- 共用支付组件 `CheckoutPaymentPanel.vue` 已区分输入框内容与 `activeCouponCodes`。预览接口拒绝折扣码时不会替换已确认的金额和折扣码，但旧的 `paymentBlocked` 把 `couponError` 也当成禁止付款条件，导致 Stripe 外层一直保持 `inert` 和 `pointer-events-none`。
- 已用浏览器测试复现：无效码应用后支付按钮仍可见，但真实点击被外层拦截。原有回归只检查可见性，未覆盖点击。

## 实现

- 只有通过预览校验的输入才更新已应用折扣码并重建支付会话。无效输入保留原有会话、金额和已应用折扣，显示中英文弹出提示及行内说明，可以直接继续付款。
- 提示为“折扣码无效，未应用。您可以按当前显示金额继续支付。” / “Invalid discount code. It has not been applied. You can continue paying the amount shown.”
- 输入框有内容、存在错误或已有折扣时显示“移除折扣码 / Remove discount code”。点击后清空输入和提示；若已有折扣，调用无手动折扣码的真实预览，确认成功后更新金额并重建支付会话。
- 手动删空输入执行相同移除流程，无须再次点击应用。只有无效输入且没有已应用折扣时，直接恢复现有会话，不额外初始化 Stripe。
- 预览请求失败与折扣码无效分别提示。失败不覆盖已确认的金额或已应用折扣；移除失败可重试。首次预览失败或金额、币种、可支付字段不完整时不启动支付。
- `can_checkout=false` 仍阻止付款并展示业务阻断原因。订单切换和组件关闭会使旧请求失效，关闭或清除时也移除本组件的提示。
- 修改应用于购买流程和购买记录等使用共用组件的支付入口。本次不修改微服务或 BFF。

## 已确认的接口约定

- `POST /api/mall/payments/preview` 提交 `biz_type`、`biz_ref_ulid`、`promo_codes`；`POST /api/mall/payments/initiate` 只接收已确认的手动折扣码。
- `candbff/handler/mall.go` 的 `bundlePaymentPreviewSummary` 明确返回 `subtotal`、`total`、`can_checkout`；`invalid` 使用 `omitempty`，没有无效码时可省略。前端不把缺失的 `can_checkout` 默认为可支付。
- `D:/Go/src/cftptest/gmall/handlers/payment_preview_logic.go` 从 GPAY 取得真实价格和无效折扣码列表，另行计算免考材料等业务条件对应的 `can_checkout`；`payment_initiate_logic.go` 也会拒绝无效折扣码。
- 系统优惠仍可能存在，故不在前端硬设折扣为零，也不承诺所有失败都恢复原价。已有有效折扣被无效新输入替换失败时保留原折扣，移除后的价格以接口返回为准。

## 验证

- 使用模拟商城接口和模拟 Stripe 的浏览器测试，不执行真实扣款。
- 回归覆盖无效码后直接完成支付、中英文提示、有效码与无效码混输、移除和手动删空、移除失败后重试、预览缺失字段和业务禁止支付。
- 9 项订单浏览器回归及 4 项购买/免考缴费相关回归已分批验证通过。取消订单返回修改的用例首次在个人资料加载阶段超时，单独重跑通过；新增金额断言已按页面实际的美元格式校正。
- `npm run build` 通过，包含 Vue TypeScript 检查、Vite 生产构建及静态资源压缩。构建仍有现有大资源包的体积提醒。
- E2E TypeScript 检查、变更差异检查及修改文件的 Unicode replacement character 检查通过。
