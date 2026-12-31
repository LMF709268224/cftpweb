# 修改密码：报错证据与规则展示

## 已确认的问题

截图中的两个请求编号均在 prod CandBFF 保留日志中找到：

- `463e01d2e7dc/Q3cEXbTUZp-035738`，2026-12-28 19:26:31（Asia/Shanghai）。
- `463e01d2e7dc/Q3cEXbTUZp-035765`，2026-12-28 19:30:42（Asia/Shanghai）。

两次 `SetPassword` 均返回 `The password must contain at least one uppercase letter, one lowercase letter and one digit`，旧注册表未收录该规则，因而输出 `120000`。这两次失败是新密码未满足大小写字母及数字组合规则，不是密码修改接口整体不可用。

## 本次实现

- 三个密码框分别提供显示/隐藏按钮，默认为隐藏；按钮不提交表单，支持键盘及中英文读屏标签。
- 英文密码不一致提示改为 `The new passwords you entered do not match.`，停留 20 秒。
- 复用已登记的 `GetOrganization` 调用，在 `/api/public/config/organization` 白名单响应中新增 `password_options`，仅透传 SDK 的 `PasswordOptions`。不返回完整组织或密码敏感配置。
- 设置页按实际返回的 `AtLeast6`、`AtLeast8`、`Aa123`、`SpecialChar`、`NoRepeat` 展示规则；空数组表示没有配置这些附加规则；缺失/null/未知选项明确显示完整规则不可用，不假装使用某个默认策略。
- `SetPassword` 固定检查空格及新旧密码不同，提示也展示这两项。校验仍由 Casdoor 执行；前端不复制复杂度算法或更改组织策略。
- Casdoor 的长度实现使用 Go `len(string)`，实际计 UTF-8 字节；`NoRepeat` 比较相邻字节，并非全串去重；`SpecialChar` 仅接受 ASCII 标点。因此文案不承诺任意 Unicode 符号都满足规则。对于多字节字符，仍以上游实际验证为准。

## 错误码登记

沿用规则文档中的 Casdoor `120000–129999` 段；原编号不变。

| 新编号 | 来源/方法 | 已确认上游模板 |
| --- | --- | --- |
| 120170 | Casdoor / SetPassword | The password must have at least 6 characters |
| 120171 | Casdoor / SetPassword | The password must have at least 8 characters |
| 120172 | Casdoor / SetPassword | The password must contain at least one uppercase letter, one lowercase letter and one digit |
| 120173 | Casdoor / SetPassword | The password must contain at least one special character |
| 120174 | Casdoor / SetPassword | The password must not contain any repeated characters |

证据：`casdoor/controllers/user.go` 的 `SetPassword` → `object.CheckPasswordComplexity` → `object/check_password_complexity.go` 中的五个 validator；中文别名取自 Casdoor `i18n/locales/zh/data.json`。用户文案仍集中在 CandBFF 的 `apierrors/messages/zh.json` 与 `en.json`。

没有新增下游接口，`casdoor_calls.json` 的调用集合不变。此前静态盘点遗漏了 validator map 中函数值的可达错误；本次按源码和运行日志人工补齐，不能将静态盘点视为全部错误已覆盖。

## 边界与后续对齐

- 此修复不调整密码策略；如果产品要改变长度、复杂度或连续重复字符限制，需要单独确认并由 Casdoor 配置管理。
- 未执行真实用户密码修改；回归使用模拟 Casdoor 响应与前端接口。
- 页面是否能显示动态规则依赖新 CandBFF 和 CandWeb 同时部署；旧 BFF 缺少该字段时明确提示无法读取完整规则。

## 验证

- `go test ./...`、`go vet ./...`、`go run ./tools/errorcatalog -check` 通过。
- CandWeb `vue-tsc -b`、E2E TypeScript 检查通过。
- 5 个浏览器回归用例通过：中英文规则及具体错误、密码显示切换且不误提交、不一致时禁止提交、缺失/空数组/未知配置的区别。
- 原有错误码登记未修改，新增 5 个编号；UTF-8 与差异检查通过。
