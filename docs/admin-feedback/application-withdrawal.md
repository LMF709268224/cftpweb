# 考生免考／资格申请撤回对接

## 协议与发布范围

- 上游源码和协议：`cftptest/cftp` commit `99f6823b87ea`；CandBFF 依赖升级到 `v0.0.0-20261229123641-99f6823b87ea`。
- 修改 CandBFF、CandWeb；未修改微服务、Casdoor 或数据库，未执行部署。
- `RequestUploadUrl.app_ulid`、`SubmitApplication.app_ulid` 已成为必填，需要同步发布 CandBFF 和 CandWeb，并提示旧页面刷新。Reupload 继续使用 UpdateApplication。
- 已核对 AdminBFF 无直接 InitializeApplication 调用，不新增该调用。

## 请求与状态

- 新增 `POST /api/credentials/applications/{appId}/withdraw` → `gcreds.WithdrawApplication`。申请编号来自当前申请，考生编号只从鉴权上下文注入；不读取前端传入的考生编号。
- PendingUpload / Pending / Reupload 可撤回，Withdrawn 为终态；重复撤回幂等由服务端保证。Approved / Rejected 由服务返回 FailedPrecondition，BFF 按统一规则返回 HTTP 409。
- 申请列表、详情和结账页提供确认弹窗，明确当前申请失效、已付审核费不退款、重新申请按届时规则收费。
- WAIT_REVIEW_FEE_PAYMENT 尚无申请单，使用现有 `/api/orders/cancel` → `gmall.CancelBusinessOrder`，biz_type 固定 CREDENTIAL_APPLICATION；取消整笔申请订单，确认提示说明所有条目会取消。
- 上传和首次提交均携带当前编辑器绑定的 app_ulid。申请改变时清除旧上传列表及保存材料缓存，不把旧材料自动转到新申请。

## 结账刷新与互斥参数

- 受阻卡片使用报价实际返回的 blocking_app_ulids，每个编号提供撤回入口。缺少编号时明确提示去资格申请中心查看，不猜测编号。
- 每次撤回调用结束（包括管理员抢先审批的 409）立即重新读取商品资格、申请、申请订单和报价，分别触发 CheckBundleEligibility / GetBundlePricingDetail，不等待 NATS。
- 刷新期间以及刷新失败后禁止继续下一步和创建购课订单；不会继续使用旧报价。
- WITHDRAWN / REJECTED 可选择放弃免考。操作从 exempted_unit_cc_ulids 删除该单元，同时加入 waived_unit_cc_ulids，然后重新报价。
- 上游放弃后的 exemption_status 仍可能为 WITHDRAWN / REJECTED，不能虚构 WAIVED 状态；以互斥选择及返回的 can_checkout 为准。
- gcreds 已撤回／拒绝时，不再让尚未同步的商城 SUBMITTED 条目锁死原价选择。审批通过按实际资格和 GRANTED 报价继续。缺少 prerequisite_quals 仍按既有 blocker 拦截。

## 错误码维护

- gcreds 新增 60171–60180：撤回锁定／读取／更新失败、终态冲突，以及上传／提交的申请绑定错误；既有同义模板只扩展适用 RPC，不改编号。
- gmall 新增 30356–30360：已撤回免考、已有进行中／待同步／未付款的资格申请订单。
- 新增直接调用清单、双语集中消息和映射测试；候选错误快照以本次源码重新生成。
- 静态快照中撤回的 NATS 序列化错误只记录日志，不向请求传播，因此不分配独立业务码。S3 内部 `app id cannot be empty` 被已登记的 `request upload url: %v` 或 `file verification failed on S3: %v` 包装；不误认为新的直接 RPC 错误。

## 验证边界

- 已通过：`go test ./...`、`go vet ./...`、错误码生成检查、上游错误快照检查、Vue／E2E TypeScript 检查及 Vite 构建。
- 本次撤回与材料上传专项浏览器测试 13/13 通过；扩展认证回归另有 35 个场景通过。
- Go 测试覆盖身份注入、精确申请绑定、缺少编号、异常成功响应、审批竞态及错误映射来源隔离。
- 浏览器模拟接口覆盖确认取消、撤回后详情刷新、原价互斥参数、多笔阻塞、审批竞态、前置资格保留、未付款订单取消及刷新失败。
- 尚未用真实考生申请在 dev 操作撤回／支付；真实业务联调应在同步发布 BFF 和前端后进行，不为测试撤回用户现有申请或扣款。
- 扩展回归中另发现三个未在本次修复的历史测试场景：会员商品仍从 `/certifications` 查找卡片（现已独立入口）；课程完成闭环找不到预期完成状态；Stripe 闭环模拟订单提前返回 PAID，使页面自动结束支付后测试仍尝试点击确认付款。这些场景不作为本次撤回功能已通过的验证。
