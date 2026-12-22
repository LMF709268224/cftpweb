# CandBFF 对外错误码规范与调用范围

状态：方案记录，尚未实施数字错误码迁移。具体业务码需按本规范逐项核对后登记，本文的示例不是已上线编号。

核对日期：2026-12-22。cftpweb 基线：`83a80b6e`。本次只确定范围、编号段和映射规则，不修改微服务或 Casdoor，不发布服务。此前暂停的个人资料错误提示代码仍为未提交草稿，不作为本规范已经落地的证明。

## 1. 已确认现状

- CandBFF 的 `handler/errors.go` 已定义字符串业务错误码，例如 `INVALID_REQUEST`、`PROFILE_UPDATE_FAILED`。其 JSON `code` 当前代表 HTTP 状态，`error_code` 代表业务码，不能把两者混用。
- 业务微服务当前主要使用 gRPC status 加错误文本。扫描已连接服务及 gmail 的实现，未发现统一的 gRPC ErrorInfo/WithDetails 业务错误契约。必须逐个已调用 RPC 核对，不能把 gRPC 的 InvalidArgument、NotFound 等通用分类当作细分业务错误码。
- exam、mall、mbr 等 proto 虽有 `error_code` / `last_error_code` 字段，但已检出的字段属于提醒邮件、任务、NATS 消息记录，不是通用 RPC 失败响应。不能把这些记录字段直接当作当前 API 调用失败原因。
- Casdoor 的用户资料等管理接口主要返回 `status/msg/data`，无统一细分业务错误码。OAuth token 接口应按其独立契约核对，不能笼统归为相同响应结构。
- CandWeb 已有字符串码的中英文映射，并有业务分支依赖旧码或错误原文。迁移时必须同时改这些判断，不能只更换 toast 文案。

## 2. 范围

只盘点 CandBFF 当前实际调用的接口，以及这些接口内部会向调用方返回错误的校验、辅助函数和嵌套调用。

- 初步静态调用入口清单：10 个业务微服务、110 个不同 RPC，见附录。这是入口清单，不代表已完成每个入口的错误路径梳理。
- 未调用的管理接口、后台任务内部日志、不会向当前请求传播的错误，不纳入本次业务码登记。
- gmail 当前不在 CandBFF 的直接 gRPC 客户端池中。按约定预留区间；只有已调用接口明确透传且可确认来源的 gmail 错误才进一步核对。
- cfgserver 的 GetSystemConfig 只在启动加载配置时调用，当前不属于向 CandWeb 返回业务错误的请求链路，暂不登记。
- Casdoor 范围包括当前使用的用户读取/更新、邮箱/手机号查询、头像上传、密码修改、组织及应用读取、验证码/邮箱变更、OAuth token 获取与刷新。SDK 方法必须追踪到真实 HTTP 接口，区分本地 JWT 校验和上游响应。
- 保留接口原有鉴权、业务校验、状态及数据语义；本次迁移不得改变业务数据来规避错误。

## 3. 固定编号段

| 来源 | 编号范围 | 基数 | 当前范围 |
| --- | --- | ---: | --- |
| candbff | 1000–9999 | 不做偏移 | BFF 自身校验、鉴权、协议异常等 |
| gmail | 10000–19999 | 10000 | 预留，未直接调用 |
| gexam | 20000–29999 | 20000 | 已调用 RPC |
| gmall | 30000–39999 | 30000 | 已调用 RPC |
| gcc | 40000–49999 | 40000 | 已调用 RPC |
| glms | 50000–59999 | 50000 | 已调用 RPC |
| gcreds | 60000–69999 | 60000 | 已调用 RPC |
| gprog | 70000–79999 | 70000 | 已调用 RPC |
| gpay | 80000–89999 | 80000 | 已调用 RPC |
| gmbr | 90000–99999 | 90000 | 已调用 RPC |
| gmsg | 100000–109999 | 100000 | 已调用 RPC |
| gmid | 110000–119999 | 110000 | 已调用 RPC |
| casdoor | 120000–129999 | 120000 | 已调用 HTTP 接口 |

后续新增来源从未分配区间中登记，不按代码扫描顺序自动重新编号。

编号一经发布，不修改含义、不回收给别的错误；删除的错误码标记停用。重新扫描源码只能添加待核对项，不能重排编号。

## 4. 映射规则

### 4.1 原生业务错误码

必须确认错误码真实存在于失败响应中，而非 HTTP 状态、gRPC 状态或历史任务字段。

- 原业务码为稳定非负整数、在 0–9999 内，且对应目标编号未占用时，可登记为“来源基数 + 原业务码”。
- 原业务码为字符串、超出区间或与已登记编号冲突时，使用显式映射表分配空闲编号，禁止取模、截断或运行时自动拼接。
- 原码和新码的关系必须登记；不能在已有文本映射编号发布后，因上游新加业务码而改变对外编号。
- 偏移只做一次；上游再封装下游错误时，必须有可验证来源信息才能归属到内部服务。

### 4.2 只有错误文本

读取实际调用入口的实现及可达错误分支，按服务、RPC/HTTP 操作、gRPC 分类和已确认错误模板登记。相同文本若在不同语义的操作中出现，应按操作区分。

动态参数按模板处理，例如 `field %q is required but was empty`，不能为不同字段值、用户 ID、日期、文件名各分配一个编号。

- 精确文案或参数化模板必须有源码文件、函数、位置与测试证据。
- 参数化匹配须约束完整模板，不能凭某个英文关键词推断业务含义。
- 重复且语义一致的错误可以共用编号；无法从上游实际响应区分的情况必须记录契约缺口，不虚构更精细的原因。
- `%v` / `%w` 包裹的外部动态错误无法仅靠静态扫描穷举；已确认的外层失败可登记，内部细节不自动变成新的业务类型。
- Casdoor 的语言差异、SDK 对原始文案的处理必须核对。没有结构化错误码时，文本适配仍会受上游文案变更影响。

### 4.3 来源与未识别错误

BFF 在调用边界记录来源和操作名，错误进入统一处理时保留这两项，不依据页面 URL 或错误文本猜服务。

- 已确认的上游业务错误使用该来源的编号。
- BFF 检查到上游响应缺字段、空对象或不符合契约，应登记 BFF 协议错误，不能假装是微服务主动返回的业务码。
- 连接失败、超时、未识别上游错误需要在各来源段显式预留并登记独立编号，必须与原码偏移登记检查冲突。
- 未识别时明确提示“服务返回了尚未识别的错误，请提供请求编号联系管理员”，日志保留来源、操作、上游分类/原文和请求编号，标记为待补映射。不能默认映射成“参数错误”等具体原因。
- 没有真实原始原因时不编造；请求凭证、密码、令牌和内部敏感信息不写入面向用户的文案。
- 微服务包装下游错误但没有保留可验证来源时，登记当前被调用服务已确认的外层错误，记录内部来源缺失。不能仅因为文案提到 gmail 就归为 gmail 错误码。

## 5. 唯一错误码注册表

后续实现中由 CandBFF 维护一份注册表，每项至少包含：

| 字段 | 含义 |
| --- | --- |
| code | 稳定数字业务码 |
| key | 稳定符号名称，供开发和日志使用 |
| source | candbff 或已登记上游来源 |
| operation | 适用 RPC/HTTP 操作 |
| upstream_code / template | 上游原生业务码，或已核对的错误模板 |
| http_status | 对应 HTTP 状态 |
| zh / en | 经核对的中文、英文用户文案 |
| parameters | 可安全展示的参数及类型；没有参数则明确为空 |
| evidence | 上游源码文件、函数、核对版本及测试 |
| status | active / retired |

中文和英文都必须提供。缺少翻译或来源证据时，登记待完善，不能用另一语言顶替或标记为已完成。

## 6. 对 CandWeb 的响应约定

正常失败响应保留 HTTP 状态，JSON 中保持 `code` 为 HTTP 状态，并将 `error_code` 迁移为数字业务码。

推荐 CandBFF 根据请求的 `Accept-Language` 返回已经本地化的 `message`，并附带关联日志的请求编号；中英文文案只在 BFF 注册表维护一份。CandWeb 用业务码进行逻辑判断，直接展示返回的用户文案，不再解析上游英文字符串。

- 不把“统一错误码”实现成仅返回一个数字而没有可展示信息。
- 成功响应不因本次错误迁移而改动。
- 个人资料等错误提示仍按已约定停留 20 秒并可关闭。
- 浏览器断网、客户端超时等根本没有取得 BFF 响应的情况，保留 CandWeb 自身的本地提示，不伪造上游来源。
- 后端与前端协调发布；必须清理旧字符串码及错误原文的业务判断，避免付款恢复、验证码、考试、课程状态等行为回归。
- 统一检查路由 404/405、鉴权、请求解析、panic/超时等未返回正文的错误出口；已开始响应的流式下载、客户端断开、外部回调协议按其实际契约处理，不强塞 JSON。

## 7. 新增调用的强制维护流程

新增或变更 CandBFF 下游调用时，必须在同一个变更中完成：

1. 更新调用入口清单，核对服务所属编号段。
2. 核对实际返回的原生业务码或可达错误模板，包含内部辅助函数向上返回的错误。
3. 更新固定注册表，补齐中英文、参数、来源证据和 HTTP 状态。
4. 增加映射测试，覆盖已知错误、动态参数、未识别错误与来源归属。
5. 若涉及新业务分支，同步修改 CandWeb 的数字码判断及回归测试。
6. 校验无编号重复/越界/复用、无缺失翻译，并将不能确认的契约缺口记录在 docs/admin-feedback/。

实施时增加自动检查：新增调用未登记、编号冲突、缺翻译或上游已有模板被删除时使检查失败。检查不能根据扫描顺序自动生成或重排正式编号。

## 8. 实施顺序与边界

1. 本文：确认编号区间与规则，并建立实际调用入口清单。
2. 沿入口梳理错误及来源，整理可审阅注册表；不扫描未调用接口来扩大范围。
3. 先实施 BFF 本地错误和统一响应出口，再接入各来源的已核对映射及语言选择。
4. 同步迁移 CandWeb 逻辑判断和展示，补齐自动检查与回归测试。
5. 验证后再按明确部署指令发布。

本轮只完成第 1 步。本文不声称已穷举所有动态运行时错误，也不把此前暂停的原文展示方案作为新数字编码方案提交。

## 附录：当前直接 RPC 调用入口

以下清单从 CandBFF 的生产源码调用位置去重提取，不包含测试、临时 cmd 脚本或生成的客户端方法声明。后续需沿各入口继续核对可达错误路径。

### gcc（8 个）

- `GetPipeline`
- `GetPipelineDetail`
- `GetPipelineFinalEligibility`
- `GetPipelineTranslations`
- `GetPublicURL`
- `GetStageTranslations`
- `GetUnitTranslations`
- `ListPipelines`

### gcreds（14 个）

- `CheckCandidateQualification`
- `CheckCredentialValidity`
- `GetApplicationCount`
- `GetApplicationDetail`
- `GetCandidateCredentialCount`
- `GetCredDefTranslations`
- `GetCredentialDefinitionDetail`
- `GetCredentialDetail`
- `GetPrimaryPublicKey`
- `ListCandidateApplications`
- `ListCandidateCredentials`
- `RequestUploadUrl`
- `SubmitApplication`
- `UpdateApplication`

### gexam（6 个）

- `GetExamCount`
- `GetExamDetail`
- `GetExamResultDetail`
- `GetScheduleURL`
- `ListExams`
- `TermUrlCallback`

### glms（24 个）

- `CompleteLessonLearning`
- `CompleteQuiz`
- `CreateViewURL`
- `GetCandidateEnrollmentDetail`
- `GetCandidateQuizPaper`
- `GetCompleteCourse`
- `GetCourseMaterial`
- `GetCourseSummary`
- `GetCourseTranslations`
- `GetLessonAccessUrl`
- `GetLessonDetail`
- `GetLessonVideoPlayURL`
- `GetQuizAttemptDetailCandidate`
- `GetResourcePackFileTranslations`
- `GetResourcePackFileViewURL`
- `GetResourcePackTranslations`
- `ListCandidateEnrollments`
- `ListCourseMaterials`
- `ListQuizAttemptsCandidate`
- `ListResourcePackFiles`
- `ListResourcePacks`
- `SaveQuizDraft`
- `SubmitQuiz`
- `TakeQuiz`

### gmall（30 个）

- `CancelBusinessOrder`
- `CheckBundleEligibility`
- `CreateBundleOrder`
- `CreateCourseRetakeOrder`
- `CreateCredentialApplicationOrder`
- `CreateStageOrder`
- `GetBundle`
- `GetBundleOrderDetail`
- `GetBundleOrderSummary`
- `GetBundlePricingDetail`
- `GetBundleThumbnailURL`
- `GetBundleTranslations`
- `GetCourseRetakeOrderSummary`
- `GetCourseUnitRetakePaymentStatus`
- `GetCredentialApplicationOrderDetail`
- `GetCredentialApplicationOrderSummary`
- `GetOrderCount`
- `GetOrderDetail`
- `GetPipelineOrderDetail`
- `GetStageOrderSummary`
- `InitiatePayment`
- `ListBundleOrders`
- `ListBundles`
- `ListCredentialApplicationOrders`
- `ListOrders`
- `ListPipelineOrders`
- `PreviewMembershipUpgrade`
- `PreviewPayment`
- `SelectStageExemptions`
- `UpgradeMembership`

### gmbr（7 个）

- `CancelMembership`
- `GetActiveMembership`
- `GetMembership`
- `GetMembershipTranslations`
- `ListMembershipBillings`
- `ListMemberships`
- `ListUserMemberships`

### gmid（1 个）

- `GetUlidByUUID`

### gmsg（6 个）

- `DeleteMessages`
- `GetMessage`
- `GetMessageCount`
- `GetTemplate`
- `ListMessages`
- `MarkAsRead`

### gpay（2 个）

- `GetInvoice`
- `ListOrderItems`

### gprog（12 个）

- `CandidateApplyRetake`
- `CandidateSignupExam`
- `ExamUrlCallback`
- `GetCourseUnitDetail`
- `GetExamURL`
- `GetPipelineCertificateViewURL`
- `GetPipelineCount`
- `GetPipelineDetail`
- `ListCandidatePipelines`
- `ListPipelines`
- `ListStatusTransitionLogs`
- `ValidateRetakeEligibility`

