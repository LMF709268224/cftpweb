# CandBFF 对外错误码规范与调用范围

状态：已实施，尚未部署。正式编号以 `candbff/apierrors/registry.json` 为准。

核对日期：2026-12-22。方案提交：`7adb7ec6`；微服务源码基线：`aedabb6731103cf3cdcb8b3df07461a5212e8c26`；Casdoor 源码基线：`5e48688824e10fcc199ca19f5723f939ac32fbfa`。本次修改 CandBFF 和 CandWeb，不修改上游代码，不发布服务。

## 1. 迁移前核对结果

- CandBFF 的 `handler/errors.go` 已定义字符串业务错误码，例如 `INVALID_REQUEST`、`PROFILE_UPDATE_FAILED`。其 JSON `code` 当前代表 HTTP 状态，`error_code` 代表业务码，不能把两者混用。
- 业务微服务当前主要使用 gRPC status 加错误文本。扫描已连接服务及 gmail 的实现，未发现统一的 gRPC ErrorInfo/WithDetails 业务错误契约。必须逐个已调用 RPC 核对，不能把 gRPC 的 InvalidArgument、NotFound 等通用分类当作细分业务错误码。
- exam、mall、mbr 等 proto 虽有 `error_code` / `last_error_code` 字段，但已检出的字段属于提醒邮件、任务、NATS 消息记录，不是通用 RPC 失败响应。不能把这些记录字段直接当作当前 API 调用失败原因。
- Casdoor 的用户资料等管理接口主要返回 `status/msg/data`，无统一细分业务错误码。OAuth token 接口应按其独立契约核对，不能笼统归为相同响应结构。
- CandWeb 已有字符串码的中英文映射，并有业务分支依赖旧码或错误原文。迁移时必须同时改这些判断，不能只更换 toast 文案。

## 2. 范围

只盘点 CandBFF 当前实际调用的接口，以及这些接口内部会向调用方返回错误的校验、辅助函数和嵌套调用。

- 静态调用入口清单：10 个业务微服务、111 个不同 RPC，见附录；Casdoor 按 SDK 方法对应到 10 个 HTTP 操作。调用清单与错误模板盘点分别维护，不能将入口数量当作完整错误路径的数量。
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

由 CandBFF 的 `apierrors/registry.json` 维护错误码和映射规则，当前包含 853 个编号（含 BFF 本地错误、上游模板和各服务的未识别/超时/不可用错误）。中文、英文用户文案分别集中维护在 `apierrors/messages/zh.json` 和 `apierrors/messages/en.json`，用数字错误码作为 JSON 键。注册表不重复存放展示文案，实际字段为：

| 字段 | 含义 |
| --- | --- |
| code | 稳定数字业务码 |
| key | 稳定符号名称，供开发和日志使用 |
| source | candbff 或已登记上游来源 |
| methods | 适用 RPC/HTTP 操作；本地模板用 BFF 原始符号码限定 |
| status | 上游 gRPC 分类，或 Casdoor 的 error / oauth；不是 HTTP 状态 |
| template / aliases | 已核对错误模板及其他语言的实际返回文案；OAuth 模板为原生字符串错误码 |
| evidence | 上游源码文件、函数及位置；核对版本见本文开头 |

公开文案以固定文本为主。2026-12-30 起，已核对的字段校验模板允许插入字段标识及数字长度限制，具体规则见 `2026-12-30-specific-candidate-error-feedback.md`。不插入用户填写值、嵌套技术错误、凭证或内部正则配置。HTTP 状态仍由统一响应处理器按 gRPC 分类或原端点语义设置，不能把 HTTP 状态加上来源基数。当前没有停用编号；以后停用时保留原编号和含义，单独登记停用记录，禁止重新分配。

中文和英文都必须提供。两个文案文件的数字键必须与注册表的编号集合完全一致；缺失、多余、空白或包含无效替换字符的文案会使 BFF 初始化及测试失败。另有保留键 `_details`，仅维护字段名称和校验提示模板，中英文字段键集合必须一致。缺少翻译或来源证据时，登记待完善，不能用另一语言顶替或标记为已完成。

## 6. 对 CandWeb 的响应约定

正常失败响应保留 HTTP 状态，JSON 中保持 `code` 为 HTTP 状态，并将 `error_code` 迁移为数字业务码。

CandBFF 根据请求的 `Accept-Language` 返回已经本地化的 `message`，响应头包含 `Content-Language` 和 `X-Request-ID`；中英文文案只在 BFF 的两个语言文件维护。CandWeb 用业务码进行逻辑判断，直接展示返回的用户文案，不再解析上游英文字符串。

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

已增加自动检查：新增直接 RPC / Casdoor SDK 调用或已封装 HTTP 路径未登记、编号冲突、越界或缺翻译时，Go 测试失败。上游模板变化由下述盘点命令的 `-check` 检查；需要本地上游源码才能运行。检查不能根据扫描顺序自动生成或重排正式编号。绕过现有客户端直接新增 HTTP 客户端不在 AST 检查的能力内，代码审查必须同时核对。

## 8. 实施顺序与边界

1. 本文：确认编号区间与规则，并建立实际调用入口清单。
2. 沿入口梳理错误及来源，整理可审阅注册表；不扫描未调用接口来扩大范围。
3. 先实施 BFF 本地错误和统一响应出口，再接入各来源的已核对映射及语言选择。
4. 同步迁移 CandWeb 逻辑判断和展示，补齐自动检查与回归测试。
5. 验证后再按明确部署指令发布。

本轮完成第 1–4 步。注册表包括 67 个 BFF 编号、704 个业务微服务编号和 82 个 Casdoor 编号。未知错误明确使用该来源的 `UNMAPPED` 编号，不伪装成已确认的业务原因；未识别原文保留在服务端日志供后续补充。

### 8.1 维护位置与检查命令

- `candbff/apierrors/registry.json`：固定编号、来源和上游匹配模板。
- `candbff/apierrors/messages/zh.json`：全部数字错误码对应的中文文案。
- `candbff/apierrors/messages/en.json`：全部数字错误码对应的英文文案。
- `candbff/apierrors/calls.json`、`casdoor_calls.json`：直接调用清单，以及 SDK 方法到真实 HTTP 操作的对应关系。
- `docs/admin-feedback/candidate-error-inventory.json`：静态盘点快照；同一模板可出现在多个操作/函数中，不能直接等同于正式错误码。
- `candweb/vue-web/src/lib/apiErrorCodes.generated.ts`：从注册表生成的数字常量，不维护第二份文案。
- `candweb/vue-web/e2e/support/api-errors.ts`：测试直接引用 BFF 的两个文案文件，测试模拟响应不再手写正式业务文案。断网、客户端超时、错误响应格式异常等浏览器自身错误仍集中在前端 `src/lib/locales/zh.ts`、`en.ts` 的 `apiErrors` 中。

在 `candbff` 目录执行：

```powershell
go test ./...
go vet ./...
go run ./tools/errorcatalog -check
go run ./tools/errorinventory -upstream D:/Go/src/cftptest -casdoor D:/Go/src/casdoor -bff . -out ../docs/admin-feedback/candidate-error-inventory.json -check
```

新增登记并人工核对后，运行 `go run ./tools/errorcatalog` 更新前端常量；盘点命令去掉 `-check` 可更新快照。更新快照不是完成映射的证明，仍须人工核对模板、双语文案和测试。扫描工具只生成候选报告，绝不分配或重排公开编号。

### 8.2 明确的覆盖边界与待补契约

- 盘点器按当前入口和源码中的函数调用收集候选错误构造，结果不是类型/数据流证明。数据库驱动、外部 SDK、动态拼接和其他服务透传的全部运行时字符串无法静态穷举。
- 微服务主要仍是 gRPC 分类加文本；可确认的外层错误按当前被调用服务登记，没有可靠嵌套来源信息时不推断 gmail 等内部来源。共享包及嵌套服务的新错误需人工核对实际传播路径。
- Casdoor OAuth 已按原生 `error` 字符串登记；资料、验证码等接口按已核对的实际中英文返回文本匹配。上游改文案后可能变为 `CASDOOR_UNMAPPED`，需要补映射，不能凭关键词猜测。
- 部分 Casdoor SDK 方法把 HTTP 错误转换成普通字符串，无法可靠还原业务分类；这类情况明确显示身份服务的未识别错误。网络类型仍保留时可识别超时/不可用；响应 JSON 结构异常归属 BFF 协议错误 `1011`。
- 个别成功响应的字段缺失不属于“上游返回的错误”。本轮不为缺失业务数据伪造值；例如已完成测验若未返回分数及通过状态，会显示无法读取测验详情，不再构造零分结果。
- 未识别和内部技术错误不把数据库、令牌或网络地址等原文展示给考生。页面展示本地化提示、数字编号和请求编号；运维根据日志补映射。
- 这是错误响应契约变更：CandBFF 与 CandWeb 必须协调发布。前端不兼容旧字符串业务码，遇到旧格式会明确报告接口错误格式异常。发布时应提醒已打开页面的用户刷新。

### 8.3 已覆盖的关键回归

Go 测试覆盖范围/编号唯一性、双语完整性、调用登记、严格模板匹配、gRPC 来源保留、Casdoor 资料/验证码、请求编号和 panic 响应。浏览器测试覆盖中文/英文资料错误、20 秒提示、表单保留、身份字段、邮箱验证，以及阶段订单恢复按数字码判断。付款/订单、测验和邮箱的业务分支使用数字常量，不以错误文案语言决定行为。

## 附录：当前直接 RPC 调用入口

以下清单从 CandBFF 的生产源码调用位置去重提取，不包含测试、临时 cmd 脚本或生成的客户端方法声明。后续需沿各入口继续核对可达错误路径。

### gcc（9 个）

- `GetPipeline`
- `GetPipelineDetail`
- `GetPipelineFinalEligibility`
- `GetPipelineTranslations`
- `GetPublicURL`
- `GetStageTranslations`
- `GetUnitDetail`
- `GetUnitTranslations`
- `ListPipelines`

### gcreds（15 个）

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
- `WithdrawApplication`

### gexam（5 个）

- `GetExamCount`
- `GetExamDetail`
- `GetExamResultDetail`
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

