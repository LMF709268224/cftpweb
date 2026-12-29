# 考生预约考试方式选择

## 已确认规则

本次用户明确要求：先允许考生选择线上或线下，不等待科目支持方式查询接口；以后接口提供后再补充限制。两种选项的展示不代表已经确认该科目同时支持两种考试方式。

- 考试页面、课程学习页面点击“预约考试”后，共用考试方式选择弹窗。
- 不默认选择方式，确认后才请求预约链接；取消不发请求，每次打开重新选择。
- 线上远程监考传 `url_type=proctorsch`；线下考点传 `url_type=schd`。
- 沿用现有可预约状态判断，不修改报名、准考资格创建、改期或取消预约。
- 获取链接失败或没有返回链接时，保留弹窗，允许重试或重新选择。

## 现有接口链路

两处均调用 `GET /api/exams/{examId}/schedule-url`，不新增 CandBFF 下游调用。

| 入口 | 业务参数 | CandBFF 下游 |
| --- | --- | --- |
| 考试页面 | `url_type` | `gexam.GetScheduleURL`，传 `schd` / `proctorsch` |
| 课程学习页面 | `url_type`、原有 `pipeline_ulid`、`course_ulid` | `gprog.GetExamURL`，传 `OFFLINE_SCHED` / `ONLINE_SCHED` |

证据：`candbff/handler/exam.go` 的 `GetScheduleURL`、`parseExamURLTypeValue` 和 `examURLTypeForGexam`。回调地址由 CandBFF 自行生成，移除前端不再被使用的 `term_url_base` 参数。

## 待上游补充

目前没有查询某门考试支持线上／线下方式的接口。按用户明确批准的临时规则，两项均展示，不根据考试名称、program code、exam code、exam form 或已预约的 delivery_mode 推断支持范围，也不在线上失败时自动改为线下。实际预约仍以微服务及 Prometric 返回结果为准。

后续需上游明确查询接口、科目标识与支持方式字段，再据此限制选项；缺失数据或查询失败不得伪装成两项都支持。

## 验证范围

`candweb/vue-web/e2e/exam-scheduling.spec.ts` 的 7 项测试通过，覆盖两个入口的线上／线下参数与打开返回链接、取消不请求及重开重置、失败后切换方式重试，以及英文移动端弹窗、加载中禁用操作和未返回链接后的恢复。使用模拟接口，不创建真实 Prometric 预约。

前端 Vue 类型检查、E2E 类型检查、Vite 生产构建和资源压缩通过；CandBFF 现有考试请求校验测试 `TestExamHandlersRejectInvalidRequestsBeforeCallingServices` 通过。
