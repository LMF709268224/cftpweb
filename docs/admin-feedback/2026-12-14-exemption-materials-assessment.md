# 免考模板预览与多文件材料管理评估（2026-12-14）

## 范围与结论

评估用户截图的第 2、3 项，尚未实施功能或修改线上数据。第 2 项是较小改动；第 3 项需要 gcreds、BFF、考生端和管理员审核展示协同，不宜仅修改上传控件。

依据：cftpweb `900a74e2`；candbff 当前依赖的 cftp 协议版本 `v0.0.0-20261126104010-b923343f97c9`；本地 cftptest `2023493` 的 gcreds 实现。本次为静态代码核对，未对线上申请执行上传、删除或提交，也未采集实际接口响应。下文的请求及响应字段来自代码契约，不是线上调用记录。

## 第 2 项：模板预览和下载

- `candweb/vue-web/src/components/CredentialAttachmentList.vue:59` 的预览与下载都使用 `attachment.download_url`；预览已有 `target="_blank"`，因此仅增加“新窗口打开”不能解决下载行为。
- 当前 `CredentialAttachment` 只提供 `download_url`，没有独立的预览地址。gcreds `server/grpc_definition.go:345` 经 `CreateViewURL` 生成链接；`server/s3_store.go:170` 的 GET 签名没有分别设置预览与下载响应头。
- PDF／图片可设计独立预览页，核对文件可访问性、类型以及 `Content-Disposition`，必要时由服务端签发适合预览的 URL。Word／Excel 若要求保持原版排版在线预览，需要可用的文档预览或转换能力，不能将下载链接当成预览成功。
- 用户截图明确允许预览做不到时仅保留下载；这是可选产品方案，本次没有实施隐藏按钮或自动切换行为。
- 截图第 1 项的 `NoSuchKey` 属于文件不存在的问题；若目标模板仍不可访问，应先由数据负责人修复，预览界面不能修复缺失对象。
- 浏览器响应行为参考：[MDN Content-Disposition](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Disposition)。实际模板的响应头尚未核验，不能认定当前下载一定由该响应头引起。

## 第 3 项：已有能力与缺口

| 需求 | 当前实现与限制 | 所需工作 |
| --- | --- | --- |
| 每个 exemption 保留一个模板 | 已有 `AdminUpdateCredentialDefinitionAttachments`，可更新模板附件列表 | 由业务确认各 exemption 对应哪个模板，通过管理端配置；不可直接截取数组第一项 |
| 上传文件统一逐行展示 | 考生端两个入口都用“用途 → 单个文件”的内存对象；文件选择只取 `files[0]` | 改为文件列表，统一序号、文件名、类别、备注、状态、操作；同时调整报名流程和资格认证申请页 |
| 同一类别上传多个文件 | S3 路径为 `applications/{candidate}/{definition}/{usage}.{ext}`；同用途同扩展名会指向同一对象。重传时也以 `file_usage` 为键合并文件 | 微服务提供文件级稳定标识和不冲突的对象键，并修改校验、提交、重传及文件回显，不能只给 input 增加 multiple |
| 类别下拉和必填规则 | 已有 `file_usage` 及 `file_constraints.name/type/is_required`；微服务要求用途属于定义的约束，且文件类型严格等于约束类型 | 确认并配置六类材料的稳定标识及中英文名称；仅免考申请表必填，其余可选；明确同类允许数量 |
| 学员逐文件备注 | BFF 提交／更新请求、gcreds `FileInfo`、申请文件模型均无备注字段；`audit_remark` 是管理员审核意见 | 增加逐文件备注的持久化、提交／更新及详情输出；管理员审核页显示；不可复用 `audit_remark` 或 `file_usage` 存备注 |
| Word／PDF／JPG 混合上传 | 客户端按单一类型限制扩展名；微服务按约束的单一 `type` 精确匹配 | 微服务明确允许的类型集合、扩展名、大小、数量限制。若首期只接收 PDF，须采用双方确认的 PDF 约束，不能用未指定类型绕过限制 |
| 上传成功后仍可管理 | 已提交材料可由申请详情读取；未提交材料目前只在页面内存中，关闭弹窗会清空，单次 PUT 对象存储不等于保存申请材料 | 当前页面展示可以改；若要求刷新、关闭重开后恢复未提交材料，需草稿登记、查询、修改机制 |
| 删除 | 当前按钮仅移除本次前端选择。`UpdateApplication` 只接受 Reupload，按用途合并后重新进入审核；省略一个旧文件不会删除它 | 明确文件级删除或完整列表替换契约、允许操作的申请状态、必填材料校验及对象清理策略；审核中／通过后不能擅自开放修改 |

截图给出的材料类别：Exemption Application Form（必填）、Academic Transcript、Degree & Education Certificate、CV、Work Experience Proof、Others（后五类可选）。这些是待落到资格定义中的业务要求，不代表现有定义已经配置一致。

## 当前接口字段核对

以下是现有字段形状，省略实际业务值；没有将建议字段冒充现有接口。

- `POST /api/credentials/upload-url`：BFF 接收 `cred_def_ulid`、`file_hash`、`file_ext`、`content_type`、`file_usage`，调用 `RequestUploadUrl`。前端使用返回的 `upload_url`、`signed_headers`、`file_key` 上传对象；尚无文件级备注或草稿登记接口。
- `POST /api/credentials/submit`：`cred_def_ulid` + `files[]`；文件字段为 `file_hash`、`file_name`、`file_type`、`file_ext`、`file_size`、`file_usage`。
- `PUT /api/credentials/update`：`app_ulid` + 同样的 `files[]`；语义为退回后的补交并进入审核，不是任意状态的草稿保存或删除接口。
- `GET /api/credentials/applications/{appId}`：文件输出为 `file_hash`、`file_name`、`file_type`、`file_ext`、`file_size`、`file_usage`、`view_url`。不存在文件级稳定 ID、学员备注或明确排序字段。
- 备注不一定需要独立 RPC：可以扩展现有提交／更新／详情协议及存储；若要求上传后随时编辑且未提交也能恢复，需要独立的草稿材料操作能力。

## 给微服务负责人的确认清单

1. 每个文件的稳定标识、对象键、顺序和多文件规则是什么？同类别、同扩展名的两份文件必须可以共存。
2. 逐文件备注如何保存、读取、修改？空备注、清空备注与字段未传如何区分？长度限制是什么？审核通过后的文件快照是否也保留备注？
3. 上传完成后是否要求刷新恢复？如果要求，如何确认对象上传成功并登记草稿，如何查询草稿材料？
4. 删除是取消材料关联还是删除存储对象？各申请状态允许哪些操作？如何保留审核所需的历史记录？
5. 六类材料的稳定标识及中英文名称、仅申请表必填、允许类型集合与数量／大小上限如何提供？既有申请和定义如何调整？
6. 模板预览提供独立签名地址、可预览内容还是文档转换结果？不支持的格式是否按截图方案仅显示下载？

接口与规则确认后，再实施考生端两个入口和管理员审核展示，并验证同类多文件不覆盖、备注回显、删除权限、必填校验及退回补交。当前缺口未通过前端占位、默认值或本地持久化伪装为已支持。
