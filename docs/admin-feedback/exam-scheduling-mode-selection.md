# 考生预约方式配置对接

## 当前规则

按用户转发的新协议，撤销此前“无查询接口，始终开放两种方式”的临时规则。CandBFF 使用 cftp `v0.0.0-20261229100657-94df5d220b65`。

| gcc UnitConfig.exam_delivery_mode | 考试页面和课程学习页面 |
| --- | --- |
| 1 ONLINE_ONLY | 仅线上预约 |
| 2 OFFLINE_ONLY | 仅线下考点预约 |
| 3 BOTH | 同时显示两种预约按钮 |
| 0 UNSPECIFIED | 不显示预约按钮，说明该单元无需考试 |
| 缺失/null/未知值 | 明确提示预约方式不可用，不推定为 BOTH |

删除原先不区分配置的选择弹窗。初次预约仅在已有考试状态为 OPEN 且原有等待同步条件允许时展示；不会根据课程单元状态推定考试 OPEN。

## 数据链路

- 认证 runtime 原有 gcc UnitConfig 映射增加数值 `exam_delivery_mode`，保留显式 0。
- `GET /api/exams`：从 gexam.ListExams 返回的 ExamInfo 读取 `delivery_mode`（新协议中 ListExams 同样包含此字段，不需要新增 GetExam 调用）；保留 `site_name`、`last_termurl_type` 等原始字段。
- 已有 GetExamDetail / gprog.GetCourseUnitDetail 得到课程单元配置 ID，再调用新增的 gcc.GetUnitDetail，读取 `exam_delivery_mode`。该调用失败返回错误，不把失败当成 BOTH 或无考试。没有单元关联数据时模式为 null，前端明确展示不可用。
- 两个页面统一调用 `GET /api/exams/{examId}/schedule-url?url_type=...`。CandBFF 根据归属于当前考生的 GetExamDetail 返回值取得 pipeline / course unit 实例 ID，再调用 gprog.GetExamURL。不再由前端拼上下文，也移除直接调用 gexam.GetScheduleURL 的分支。
- 回调地址继续由 CandBFF 构造。报名/CreateExam 不增加考试方式字段。

## 预约、改期、取消

| 操作 | 前端 url_type | gprog 枚举 |
| --- | --- | --- |
| 线上预约 | proctorsch | ONLINE_SCHED |
| 线下考点预约 | schd | OFFLINE_SCHED |
| 线上改期 | proctorresch | ONLINE_RESCH |
| 线下改期 | reschd | OFFLINE_RESCH |
| 取消预约 | cancel | CANCEL |

只有已预约（SCHEDULED）且没有考试结果的记录展示改期及取消入口；被取消的认证不在课程页面提供这些操作。按钮打开服务返回的 Prometric 页面，不在本地伪造改期/取消成功状态。

实际方式首先取 `delivery_mode`：Proctor 为线上，BrickAndMortar 为线下；考点继续展示 site_name。仅当 delivery_mode 明确为空字符串时，按用户提供的规则用 last_termurl_type 的 proctorsch/proctorresch 或 schd/reschd 展示方式、决定改期参数。未知非空值、缺失字段、cancel 或未知回调类型不得猜测方式；此时不展示改期按钮，提示等待同步，仍可进入取消页面。

gprog 会再次按配置检查预约/改期。拒绝时展示统一数字错误码及双语提示，不自动切换方式。

## 错误规则与证据

- 调用清单新增 gcc.GetUnitDetail，删除直接 gexam.GetScheduleURL。已发布历史错误码保留，不回收或重排。
- gcc 40122 扩展到 GetUnitDetail 的必填校验；新增 40132–40135 对应编号格式、读取失败、单元不存在、配置 JSON 解析失败。
- gprog 70103 扩展到 GetExamURL 的无考试配置；新增 70157/70158 对应不支持线下/线上。
- gprog 70159–70163 对应 GetExamURL 内部调用 gcc.GetUnitDetail 后由 WrapGrpcError 加上 `gcc: ` 前缀的五条已核实模板。保留外层 gprog 编号段，记录来源，不凭前缀泛化猜测其它下游错误。
- 两个中英文文件、注册表、前端生成常量和调用错误盘点同时更新。原有 gprog→gexam 动态错误及未识别上游文本仍按现有 UNMAPPED 规则处理，不把数据库详情展示给用户。
- 源码证据：gcc/server/grpc_get_unit_detail.go、gcc/server/misc.go、gprog/handlers/exam_url_logic.go、cftp/util/helper.go 的 WrapGrpcError、cftp/protofiles/cc.proto 和 exam.proto。

## 契约边界与发布

- 用户约定 0 表示无考试；当前 gprog ValidateExamURLDeliveryMode 对非空 program 且 mode=0 仍放行两种方式。正常 gcc 有考试配置会返回 1/2/3，纯课程返回 0；前端严格执行用户协议，不照搬 gprog 对异常 0 的宽松行为。该上游差异留待维护方确认。
- 普通 proto3 枚举不能区分旧服务没有发送字段与真实 0；因此发布前须确认 gcc/gprog/gexam 均已部署支持上述字段的版本，不能只升级门户依赖包。
- 这次是 CandBFF + CandWeb 联动改动，应协调发布。没有创建真实 Prometric 预约，尚未部署本次变更。

## 验证

- Go 测试覆盖实际配置 0/1/2/3/未知值、缺失响应、统一 gprog 预约/改期/取消参数与服务器上下文，以及严格错误来源/操作/模板匹配。
- 浏览器测试覆盖两个入口的支持方式限制、空/未知模式不可用、实际预约方式优先于回调、空方式的明确兜底、改期/取消参数、拒绝提示与不自动切换方式。
- 增加英文移动端按钮、请求中禁用操作、缺失预约链接后恢复的验证。
- 验证结果：29 项浏览器测试通过；CandBFF 全量测试、go vet、错误目录与调用盘点检查通过；前端 Vue/E2E 类型检查、生产构建及资源压缩通过。
