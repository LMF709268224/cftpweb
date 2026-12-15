# 认证课程单元排序未接通

## 核对结论

2026-12-15 根据 admin「认证管线 → 课程单元 → 排序」和 candweb「Module Exemptions」截图核对当前代码。此处只有前端输入框，课程单元排序尚未形成可保存、可读取的接口契约；不能承诺在 admin 填写数字就能改变考生端卡片顺序。

## 请求、返回与展示链路

- `adminweb/vue-web/src/pages/PipelinesPage.vue:1487` 编辑 `unit.sort_order`。`saveStructure` 将结构 JSON 提交至 `PUT /api/pipelines/{pipeline_id}/structure`，其中包含编辑后的 `stages[].units[].sort_order`。
- `adminbff/handler/gcc.go:149` 使用标准 `encoding/json.Unmarshal` 解码为 GCC `UpdatePipelineStructureRequest`。当前依赖 `cftp@v0.0.0-20261126104010-b923343f97c9` 的 `UnitConfig` 没有 `sort_order` 字段，因此该未知字段在解码时被忽略，未传给微服务。
- 本地 `D:/Go/src/cftptest/cftp/gcc/cc.pb.go:314` 的 `UnitConfig` 同样没有 `sort_order`。`gcc/server/grpc_update_pipeline_structure.go:501` 写入课程单元时也没有此字段；返回的课程单元对象没有排序值。
- `PipelinesPage.vue:574` 的 `numberValue` 将缺失值显示为 `0`。这不是接口确认的真实排序值；阶段单元摘要另以数组位置代替缺失值，也不能作为排序已保存的证据。
- GCC `gcc/repo/unit_repo.go:39` 查询阶段内课程单元时按 `unit_id` 升序返回。candbff `pipelineExemptionOptions` 筛选豁免单元后保留顺序，candweb `CheckoutWizardPage.vue:2429` 按数组顺序显示，桌面双列布局中第一项在左、第二项在右。
- 阶段的 `sort_order` 已有接口字段，仅控制阶段顺序，不控制阶段内部课程单元的顺序。

以上为代码和依赖契约核对结果，未向 dev/prod 提交真实保存请求，未更改认证配置或发布版本。

## 后续需补齐

1. GCC 明确课程单元排序契约，并实现存储、保存、读取和查询排序；确认旧数据初始化、相同排序值及版本复制的规则。
2. 更新 adminbff 的协议依赖，确保排序值真实传入并回读。admin 使用实际返回值，去除将缺失排序伪装为 `0` 或列表序号的行为；接口未支持时应明确显示不可用。
3. candweb 沿用 GCC 排好序的结果，或在接口明确返回单元排序字段后按约定排序；不得按课程标题、ID 特例或推测的课程编号替代配置。
4. 验证在可编辑草稿中设置 L1A 在 L1B 之前，保存并重新读取后仍保留；按现有版本流程发布后，考生端中英文均显示左 L1A、右 L1B。当前截图为结构锁定状态，已发布版本不能直接修改结构。
