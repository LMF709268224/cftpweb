# 管理端关联记录筛选

## 本次范围

- 认证邮件任务、认证阶段、认证课程单元：先用邮箱、姓名或考生 ID 选择考生，再按名称选择其认证实例；课程单元还可选择实例下的阶段。
- 订单明细、商城邮件任务：按考生加载订单，展示商品名称、订单状态、创建时间。
- 考试状态流转、考试提醒邮件：按考生加载考试，展示考试科目代码、流程状态及接口返回的预约时间。
- 认证管理：按配置版本 ID 保留全部版本，不按名称去重、不限制当前版本。显示名称、版本和配置状态；可在已加载选项内按名称或状态缩小范围。
- 考试管理仅保留流程状态、成绩状态、考生、预约确认号四项筛选。考生继续支持邮箱、姓名、ID。

## 接口与边界

- `/api/pipelines` 使用 `page_token`；认证实例、阶段、订单、考试列表使用 `cursor`。所有用于下拉的列表读取完整分页后展示，分页失败、缺失字段或游标循环均显示错误，不展示部分结果为完整列表。
- GCC 认证摘要和 GPROG 阶段列表的 protobuf 默认 JSON 编码原本省略空集合、false 和空游标。本次 BFF 将成功的 protobuf 响应显式序列化为数组、`has_more`、`next_cursor`、`prev_cursor`。缺失整个响应返回 502。考试空数组也显式返回。
- 认证实例与阶段的名称由实际 `pipeline_cc_ulid`、`stage_cc_ulid` 对应的配置读取，不能拿配置 ID 代替实例 ID。
- GPROG 状态为 protobuf 枚举数值，按 `prog.proto` 的枚举解释；没有返回状态或返回 UNSPECIFIED 时显示“状态暂不可用”。名称、版本缺失也显示不可用，不拿其他字段补充。
- `/api/exams` 的 `ExamInfo` 没有 `candidate_ulid` 和 `created_at`。按已确认的服务端 `candidate_ulid` 筛选获取列表，不伪造所属考生或创建时间；有预约时间才展示。
- 订单使用 `/api/mall/orders` 的 `order_ulid`。现有 `GetOrderDetail` 已使用同一个订单 ID 调用 GPAY `ListOrderItems`，不是将业务订单 ID 猜测转换为支付订单 ID。
- 新增的考生控件在阶段、课程单元、订单明细和考试辅助页只用于加载关联选项，不向不支持 `candidate_ulid` 的列表接口发送该字段。需要先选定相应实例／订单／考试再查询。
- 切换考生会清空关联选择，切换认证会清空阶段；过期请求不能覆盖新的选项。配置历史版本保留，已物理删除的配置不能恢复；配置请求失败明确显示错误。

## Prometric 编号核对

- `gexam/gee/eligibility_add.go` 将 `input.ExamID` 写入 `eligibilityid1`，用于考试资格。
- `gexam/server/webhook_worker.go` 分开读取 `EligibilityCode` 与 `ConfirmationNumber`。
- `gexam/server/grpc_exam_schedule.go` 分别传递 `Examid` 与 `Confnum`。
- 因此考试页原有 `confirmation_number` 是预约确认号，不是首次预约使用的资格编号。本次只澄清名称，不把两个字段混用或新增资格编号筛选。

## 验证

- adminbff：`go test ./...` 通过，包含空列表与缺失响应的区分测试。
- adminweb：前端及 E2E 类型检查、生产构建通过。
- 45 项浏览器测试通过，覆盖全部关联选择入口、历史配置分页、阶段联动、清空旧选择、过期请求、选项失败重试和考试四项筛选。
