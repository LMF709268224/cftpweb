# 考生个人资料：证件类型与证件号码后四位

## 已实现

- 设置 → 个人资料新增证件类型下拉框、证件号码后四位输入框。
- 购买课程的个人资料步骤、确认步骤，以及考试报名的个人资料区域显示这两个字段；从编辑资料标签页返回时沿用原有焦点刷新。
- 类型按 Casdoor `docs/identity-registration.md` 的固定值处理：`passport` 显示「护照 / Passport」，`id_card` 显示「身份证 / ID card」。界面语言不改变保存值。
- 后四位接受 4 位 ASCII 英文字母或数字字符串（`A–Z`、`a–z`、`0–9`），例如 `0123`、`006H`、`123X`、`0a7X`；保留大小写和前导零，不接受空格、标点、全角字符或其他文字。不读取、截取或提交完整证件号。
- 按 Casdoor 文档，旧用户没有证件值时显示「未填写」，编辑框为空，不自动选择类型。未修改的历史值不阻止保存其他资料。
- 保存后重新读取资料，核对实际修改的字段；读取失败或返回值不一致时提示无法确认保存结果，不显示成功。

## 接口对应关系

| Candweb / BFF 字段 | Casdoor 字段 | 读取 / 修改 |
| --- | --- | --- |
| `id_card_type` | `idCardType` | `GET /api/user/me` / `PUT /api/user/profile` |
| `id_card_last4` | `properties.idCardLast4` | 同上 |

BFF 沿用 `GET /api/get-user?id=组织/用户名` 获取完整用户，修改后通过 SDK 调用 `POST /api/update-user`。更新时保留其他用户字段和扩展属性；未提交的新字段保持原值，显式空字符串表示请求清空。前端只提交实际修改的新字段。

这两个字段属于 Casdoor 用户资料，未添加到课程购买或考试报名微服务请求中。

## 配置与接口边界

- Casdoor 以原 `signupApplication` 的当前注册项配置判断允许类型、是否必填。BFF 校验固定枚举和非空格式，并将 Casdoor 已定义的类型/必填/格式错误转换为中英文提示；不会绕过拒绝、改用另一类型或生成后四位。
- 当前 `/api/user/me` 没有返回应用级 `signupItems.options`、`required`、`visible`。下拉框采用文档规定的两个类型；若原注册应用仅允许其中一个，Casdoor 拒绝不允许的选择并在页面显示错误。页面不推断必填状态。若后续要求在页面动态隐藏应用未允许的选项，需要另行确认并接入这些配置字段。
- Casdoor 文档明确允许旧用户缺少证件属性，BFF 将其返回为空字符串。若 Candweb 收到的 BFF 响应缺少字段或类型错误，编辑控件禁用并明确显示「证件信息暂不可用」，不当作旧用户空值。
- Casdoor 需要发布对应功能；组织「账户项」的 `ID card type`、`Properties` 查看和修改规则须按 Casdoor 文档配置为允许本人操作。本次未修改线上 Casdoor 配置。
- 2026-12-15 已将 `6b6ffc50` 的 `candbff` 与 `candweb` 同时部署至 dev / prod，详见下方部署记录。

## 验证范围

- 后端：资料读取、大小写与前导零、类型与字母数字格式、未提交/显式清空、旧值保留、其他属性保留、Casdoor 拒绝信息。
- 前端：中英文固定下拉框、保存后读取、格式阻止提交、旧用户空值与缺字段区别、旧值不回写、服务端校验失败、保存结果不一致。
- 购买与报名：只读显示、返回页面刷新、确认页中英文显示，保持业务请求契约不变。

本地检查：`go test ./handler ./server`、`npm run build`（含前端类型检查、打包与压缩）、E2E TypeScript 检查通过。Chromium 的 7 个新增证件用例、2 个购买/报名用例和 7 个现有设置用例通过；设置用例补充等待地区选项加载，避免在数据尚未加载时误触发已有必填校验。接口交互通过 mock 验证，尚未针对线上 Casdoor 写入真实用户资料。

## 后四位字母数字校验更新

- 注册页、Casdoor 注册/修改接口、CandBFF 和考生端统一接受恰好 4 位 ASCII 英文字母或数字。`006H`、`123X`、`0a7X` 和纯字母均可原样保存；空格、标点、全角字符、非字符串和长度错误仍被拒绝。
- 证件类型代码、接口字段名、必填配置和旧值处理保持原契约；不新增数据库字段，不转换大小写，也不去掉前导零。
- 英文显示改为 `Last 4 characters of ID`，输入框使用文本键盘。错误码 `1109`、`120113`、`120114` 保持不变，更新中英文提示及 Casdoor 上游错误消息匹配。
- 这次校验变更需要将 Casdoor、CandBFF、Candweb 配套发布。代码修改不代表已部署；上面的旧版部署状态不包含这次更新。
- 已验证 CandBFF 的 `handler`、`apierrors`、`server` 测试，以及 12 项 Chromium 证件资料用例，包括字母、大小写和前导零保存后回读、非法输入拦截、旧用户资料修改和错误反馈。

## 2026-12-15 部署记录

- 用户推送后，确认远端 `main` 为 `6b6ffc50dc86034ab3121e0c50a11088ed8572b3`，服务器工作区干净。
- 在 `13.212.15.51` 的 `/home/ubuntu/cftpweb` 使用 `docker_abc.sh --env test candbff candweb` 部署 dev，检查通过后使用 `--env prod candbff candweb` 部署 prod。
- 四个容器 `cftp-{dev,prod}-{candbff,candweb}` 均为 `healthy`。两环境 BFF 容器内 `/health` 返回 `OK`。
- 两环境运行中的 BFF、Web 二进制分别与构建产物 SHA-256 一致。构建信息确认提交 `6b6ffc50`，`vcs.modified=false`。
- 两站首页正常返回，新主资源为 `index-nqbe8HQ_.js`；线上 `SettingsPage-DjXGiz13.js` 包含证件类型下拉框、后四位输入框及对应字段。未登录访问 `/api/user/me` 均返回预期的 HTTP 401。
- 发布验证覆盖服务健康、运行版本和线上资源；未进行真实账号证件资料写入测试，也未更改 Casdoor 配置。
- 上一版镜像保留为 `localhost/{candbff,candweb}:{dev,prod}-before-identity-6b6ffc50`，便于需要时回滚。
