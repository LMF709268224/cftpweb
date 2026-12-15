# 认证课程单元排序未接通

## 核对结论

2026-12-15 根据 admin「认证管线 → 课程单元 → 排序」和 candweb「Module Exemptions」截图核对代码。修正前此处只有前端输入框，课程单元排序尚未形成可保存、可读取的接口契约；不能承诺在 admin 填写数字就能改变考生端卡片顺序。

## 修正前的请求、返回与展示链路

- `adminweb/vue-web/src/pages/PipelinesPage.vue:1487` 编辑 `unit.sort_order`。`saveStructure` 将结构 JSON 提交至 `PUT /api/pipelines/{pipeline_id}/structure`，其中包含编辑后的 `stages[].units[].sort_order`。
- `adminbff/handler/gcc.go:149` 使用标准 `encoding/json.Unmarshal` 解码为 GCC `UpdatePipelineStructureRequest`。当前依赖 `cftp@v0.0.0-20261126104010-b923343f97c9` 的 `UnitConfig` 没有 `sort_order` 字段，因此该未知字段在解码时被忽略，未传给微服务。
- 本地 `D:/Go/src/cftptest/cftp/gcc/cc.pb.go:314` 的 `UnitConfig` 同样没有 `sort_order`。`gcc/server/grpc_update_pipeline_structure.go:501` 写入课程单元时也没有此字段；返回的课程单元对象没有排序值。
- `PipelinesPage.vue:574` 的 `numberValue` 将缺失值显示为 `0`。这不是接口确认的真实排序值；阶段单元摘要另以数组位置代替缺失值，也不能作为排序已保存的证据。
- GCC `gcc/repo/unit_repo.go:39` 查询阶段内课程单元时按 `unit_id` 升序返回。candbff `pipelineExemptionOptions` 筛选豁免单元后保留顺序，candweb `CheckoutWizardPage.vue:2429` 按数组顺序显示，桌面双列布局中第一项在左、第二项在右。
- 阶段的 `sort_order` 已有接口字段，仅控制阶段顺序，不控制阶段内部课程单元的顺序。

以上为代码和依赖契约核对结果，未向 dev/prod 提交真实保存请求，未更改认证配置或发布版本。

## 再次复核与修正

- 微服务本地 HEAD 与 `git ls-remote origin HEAD` 均为 `aedabb6731103cf3cdcb8b3df07461a5212e8c26`，排除了只检查到旧版本地源码的情况。
- `cftp/protofiles/cc.proto:146` 的 `UnitConfig`、`gcc/models/models.go:87` 的 `CourseExam`、`gcc/sqlscripts/postgres_tables.sql:121` 的 `gcc_course_exams` 建表定义均没有单元排序字段。`gcc/repo/unit_write_repo.go` 的写入参数和 SQL 也没有该字段。
- `ListUnitsRequest.sort_order` 是列表按数据库 ID 升序／降序的查询参数，不是某一单元的持久化排序号。`UpdatePipelineStructure` 的 RPC 注释虽提到排序 Stage 或 Unit，但 Unit 的实际契约和实现没有这一能力，不能据注释认为已支持。
- `git blame` 显示单元排序输入框在 `fb86d028c`（`feat(admin): layer pipeline configuration UI`）中加入。当前界面与接口契约不一致，不能把它视为可配置能力。
- 已移除 admin 的课程单元排序输入框、阶段单元摘要中的虚构排序号，以及新增／移动课程单元时生成的 `sort_order`；详情显示中英文「课程单元暂不支持自定义排序」。阶段的真实排序仍保留。
- adminbff 在结构保存接口收到 `stages[].units[].sort_order` 或 `sortOrder` 时返回 HTTP 400，指出字段不支持，即使值为 0 或 null 也不再静默丢弃。适用于原始 JSON 编辑或未刷新的旧版页面；不修改提交的数据来伪装保存成功。

## 验证

- adminbff 定向测试通过：正常结构保存保留阶段排序，拒绝不支持的单元排序字段，未将错误请求传给 GCC。
- adminweb 前端构建及 E2E TypeScript 检查通过。原有三个认证读取用例通过，新增浏览器用例覆盖单元排序不可编辑、无虚构排序摘要、新增单元、跨阶段移动，以及最终保存请求不含单元排序且保留阶段排序。
- 修正代码时未修改微服务代码或真实业务配置；用户推送后的部署结果见下文。

## 2026-12-15 部署记录

- 用户推送后确认远端 `main` 为 `64ccd01ab9c679b566016801785d9f3d957a2471`，服务器工作区干净。在 `13.212.15.51` 的 `/home/ubuntu/cftpweb` 先执行 `bash -l docker_abc.sh --env test adminbff adminweb`，验证通过后执行 `--env prod adminbff adminweb`。
- dev / prod 的四个 admin 容器均为 `healthy`，两个 adminbff 的内部 `/health` 均返回 `OK`。两个环境运行二进制分别与构建产物 SHA-256 一致：adminbff 为 `4b21800281f09444f81b929c8bf6d2617774d2aed81ab30319ccc367d525e0c3`，adminweb 为 `aa7dbefaafb15d06a7f0144b7be5ba11b761f64b7fc51bdc8f4bb0910c8dff86`。构建信息为提交 `64ccd01a`、`vcs.modified=false`。
- 两环境公开 `/pipelines` 均返回 HTTP 200，主资源为 `index-B69S_Vh1.js`。已验证 `PipelinesPage-CWFimLWS.js` 使用排序不可用提示且不含原虚构排序摘要，`language-CPyJgnry.js` 包含正确的中英文提示。
- 部署后验证范围为服务健康、运行版本及线上前端资源；未向线上认证配置发起保存请求。
- 更新前镜像保留为 `localhost/{adminbff,adminweb}:{dev,prod}-before-unit-ordering-64ccd01a`，可用于回滚。

## 后续需补齐

1. GCC 明确课程单元排序契约，并实现存储、保存、读取和查询排序；确认旧数据初始化、相同排序值及版本复制的规则。
2. GCC 确认支持后更新 adminbff 的协议依赖与校验，确保排序值真实传入并回读，再恢复 admin 排序配置。缺失值不能伪装为 `0` 或列表序号。
3. candweb 沿用 GCC 排好序的结果，或在接口明确返回单元排序字段后按约定排序；不得按课程标题、ID 特例或推测的课程编号替代配置。
4. 验证在可编辑草稿中设置 L1A 在 L1B 之前，保存并重新读取后仍保留；按现有版本流程发布后，考生端中英文均显示左 L1A、右 L1B。当前截图为结构锁定状态，已发布版本不能直接修改结构。
