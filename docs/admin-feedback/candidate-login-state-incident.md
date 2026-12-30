# 考生登录 state 校验失败排查与恢复

## 现场证据

- 用户报告：12 月 28 日北京时间 19:00 左右，同一账号密码首次登录失败，刷新后重试成功。
- 截图请求编号：`463e01d2e7dc/Q3cEXbTUZp-035718`，错误码 `1100`。
- 生产容器 `cftp-prod-candbff` 的容器 ID 为 `463e01d2e7dc`。Docker 和 Loki 均保留了 2026-12-28 11:25:37 UTC（北京时间 19:25:37）的日志：`API error / status=401 / error_code=1100 / detail="invalid or expired login state"`。
- 同一时间窗口的前端遥测记录 `/callback` 中 `/api/auth/login` 返回 401、1100；19:26 左右后续登录进入 `/dashboard`。
- Casdoor 日志在 19:25:35 记录 `/api/login`，该失败流程没有 `/api/login/oauth` 调用；重试流程在 19:26:00 记录 `/api/login`，19:26:01 才记录 `/api/login/oauth`。
- `result=allow` 是 Casdoor 的访问控制日志，不是完整登录响应正文，不能据此臆造其具体返回 JSON。旧日志未保留响应正文。

## 可以确定和不能确定的原因

`handler/auth.go` 的 `Login` 在调用 Casdoor `GetOAuthToken` 之前校验 state。该校验失败会直接返回原 `AUTH_FAILED/1100`，所以截图文案来自 CandBFF 的通用中文映射，不是 Casdoor 返回的密码错误。回调已经携带非空 code、state，否则会在更早的参数检查返回 400。

浏览器中的 `cand_oauth_state` 为 HttpOnly Cookie，有效期 10 分钟，最多保留 5 个待完成登录 state。缺少 Cookie、Cookie 到期、返回的 state 不在 Cookie 集合中等都会进入同一个拒绝分支。旧日志不含 Cookie 是否存在、状态数量及此分支的请求编号；网关未配置访问日志，Loki 也没有命中截图请求编号。因此只能按容器、时间、错误和遥测交叉定位，不能声称已逐请求证明是“过期”还是“不匹配”。用户也无法确认当时登录页是否长时间打开。

不延长有效期、不绕过 state 校验、不把缺失的验证信息补造为有效登录。历史请求的细分触发原因仍待实际复现或新增诊断日志确认。

## 本次修复

1. 登记 CandBFF 本地错误 `1113 / LOGIN_STATE_INVALID`，中英文统一放在 `apierrors/messages/zh.json`、`en.json`。原 `1100` 保留原意，不改号。该变更不新增下游调用。
2. 失败页保留明确原因、错误码和请求编号，提供“重新登录”按钮。按钮调用现有 `/api/auth/login-url` 重新生成登录链接，不重放失败回调里的 code/state；失败页不再 3 秒自动消失。
3. 登录失败不再消费 `post_login_redirect`；只有成功才消费并跳转原目标，用户无需刷新或重新找回原业务页面。重新获取链接失败时按钮可再次操作。
4. 登录链接请求明确使用 `cache: no-store`，配合 BFF 已有的禁止缓存响应头。
5. 新增安全日志：签发时记录请求编号、已有 state 数及有效期；拒绝时记录请求编号、state 数与 `state_cookie_missing_or_empty` 或 `state_mismatch`。不记录原始 state、授权码、Cookie、密码或 token。Cookie 缺失仍不能单凭服务端日志区分过期与浏览器阻止存储，不能把诊断标签当作更细的结论。

## 验证范围

- Go 回归覆盖无 Cookie、state 不匹配时的双语 1113 响应、Casdoor 零调用、其他待完成登录 Cookie 不被清理，以及日志含请求编号但不含登录秘密。
- 浏览器回归覆盖中英文失败原因、停留阅读、保留目标页面、按钮获取新链接并成功返回原目标。
- 这修复了失败原因不明确和必须手工刷新恢复的问题；不能据此声称历史事件的细分触发因素已查明或所有 state 失效都应被放行。
- 本次不修改 Casdoor，不部署生产环境。
