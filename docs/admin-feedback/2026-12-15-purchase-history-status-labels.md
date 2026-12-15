# 购买记录英文文案与 Pending 含义

## 本次修改

- 购买记录页状态下拉框的 `All Statuses` 改为 `All Records`。
- `WAIT_PAYMENT` 和 `PENDING_PAYMENT` 的英文文案统一为用户指定的 `Awaiting Payment`。当前源代码原文已为 `Awaiting payment`，本次同时统一大小写。
- 页面标题当前已经是 `Purchase History`。本次只改文案，没有改订单状态、筛选条件或支付流程。

## Pending 的实际范围

购买记录下拉框的 `Pending` 对应 GMALL 通用订单表的 `order_status=PENDING`。不是课程学习阶段，也不是资格申请审核状态。

- `gmall/handlers/payment_initiate_logic.go:431`：创建支付订单时写入 `PENDING`，此时 `payment_status=UNPAID`，尚未付款。重建支付订单也采用同样状态。
- `gmall/handlers/payment_create_helper.go:101` 创建 GPAY 支付会话成功后，调用 `gmall/repo/order_update_repo.go:49` 保存支付入口，将订单置为 `PENDING`、支付状态置为 `WAIT_PAY`。用户仍可能尚未付款。
- 支付结果尚未被商城确认处理时，订单仍保留原状态。处理支付成功后，套餐订单处理器 `gmall/handlers/bundle_order_paid_handler.go:102`、阶段订单处理器 `stage_order_progress_logic.go:81` 等将通用订单更新为 `COMPLETED`、支付状态为 `PAID`。
- 最初创建普通收费订单时可以是 `WAIT_PAYMENT + UNPAID`，见 `gmall/handlers/order_meta_helper.go:249`；因此 `WAIT_PAYMENT` 和 `PENDING` 都可能包含用户尚未付款的订单，不能把 `PENDING` 解释成“已付款”或“等待审核”。

## 筛选与显示的差异

- `candweb/vue-web/src/pages/OrdersPage.vue` 的下拉框传 `status=PENDING`；`candbff/handler/payment.go` 原样转给 GMALL，`gmall/repo/order_repo.go:58` 按 `order_status` 精确筛选。
- 同页订单徽标使用订单状态与支付状态组合显示：`PENDING + UNPAID/WAIT_PAY` 显示 `Awaiting Payment`；尚未完结的订单若返回 `payment_status=PAID` 显示 `Paid, Processing`；返回支付失败时显示 `Payment failed`。
- 因此当前选择 `Pending` 后，列表中可能仍显示 `Awaiting Payment`。若要让下拉分类完全对应用户可见的支付状态，需要另行确认分类规则并调整接口筛选，不能仅改英文名称或在当前分页内过滤。

## 验证

- Vue TypeScript 检查通过；现有订单状态浏览器回归通过，覆盖中英文状态及支付操作，并更新了对应的英文文案预期。
- 本次未部署线上环境。
