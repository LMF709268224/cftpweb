# dev CFtP 报价仅剩 200 美元：课程单元与价格配置 ID 不一致

## 已确认的响应

用户提供的 `GetBundlePricingDetail` 对应 CandBFF 响应中：

- 商品：`01M6JCSTJRE3T6884BWHTW37T8`，GPath `/gcc/pipeline/core/cftp`，商品版本 51。
- 当前认证：`01M9S9DX75DG4NSCVEVAMKVWS2`。
- `display_amount_max=330000`、`display_currency=USD`：商品展示上限仍为 3300 美元。
- `preview_pay_amount=20000`、`can_checkout=true`、`total_saved_amount=0`。
- 当前课程单元 ID 集合：
  - `01M9S9DX8YFBYBPB4RFZT5DB3W`（L0）
  - `01M9S9DX930P84GC0JZVX3V6DY`（L1A）
  - `01M9S9DX93NFDQMGVE274WD92W`（L1B）
  - `01M9S9DX94EVSCBWTTHNHM1K2Q`（L2B）
  - `01M9S9DX95B269W14MS2REB5AH`（L2A）
- `pricing_detail_json.units[].unit_id` 集合为另一组 ID：
  - `01M207D46PDAGGK8QN4Q5GQZW9`
  - `01M207D46RC4VTTEKNSQ8WWSHM`
  - `01M207D46RW9G98JS3S6Q64TYC`
  - `01M207D46T9GQ0JNFJ8MRSMK8S`
  - `01M207D46TR3DTF9Q1RS7BJF8B`
- 两组 ID 无交集。价格配置中的 access 金额依次为 40000、60000、60000、75000、75000 分，另有报名费 20000 分，完整未减免配置合计 330000 分。
- 当前免考预览为 L0/L1B `GRANTED`，L1A `NOT_APPLIED` 且提示已主动放弃免考，L2A/L2B `NOT_APPLIED`。因此不能用商品全额 3300 美元直接替代这个考生的实际报价。
- 只读请求 dev 公共商品列表也确认返回上述当前认证及课程 ID，展示上限仍为 330000。
- 用户未提供原始请求 URL 的查询参数和考生 ID；不虚构其完整请求、支付模式或最终扣款结果。

## 计价与展示代码证据

核对微服务源码 `99f6823b`：`gmall/handlers/bundle_crud_logic.go` 的 `HandleGetBundlePricingDetail`。

1. 第 780–788 行按价格表的 UnitID 建立金额 map。
2. 第 820 行按认证 GPath 加载当前认证版本；第 892–897 行按当前课程 UnitUlid 查金额。
3. map 查找未检查键是否存在，缺失时 Go 返回 int64 零值；当前五个课程都被漏计。
4. 报名费用认证 GPath 查找，仍能匹配，所以最终只剩 20000 分。
5. `can_checkout` 主要跟随免考资格评估，没有因为上述定价缺失置为 false，响应仍允许继续结账。

CandWeb `CheckoutWizardPage.vue`：

- `dynamicPaymentPreview` 直接采用接口 `preview_pay_amount`，所以总价显示 200 美元，不是浏览器将 3300 算成了 200。
- `purchaseLineItems` 按当前单元 ID 过滤价格表，五个旧价格条目均未进入明细，只剩报名费。
- `unitPriceDisplay` 将未找到的免考价格写成 0，造成截图中的 `US$0`；缺失不是已确认免费。

## 修复要求与边界

- 商品维护需核对当前认证版本与原价格条目的真实对应关系，再更新定价配置；不能按数组顺序、名称猜测并自动迁移价格 ID。本次排查未改商品或数据库。
- gmall 必须在报价及创建订单/支付的计价入口区分“明确免费”与“找不到必需价格”，后者应返回明确错误并阻止结账，不能默认按 0 计费。
- CandBFF/CandWeb 应拒绝不完整价格响应并明确提示配置异常；前端不能只显示报名费作为完整报价，也不能把缺失免考费用显示为免费。
- 当前只确认报价响应和页面表现，未创建订单、发起付款或验证实际扣款金额。
- 初次排查时配置错配及价格完整性校验均未修复；后续配置修复结果见下节。价格完整性代码校验仍待处理。

## 已通过微服务接口修复 dev 配置

用户授权直接调用接口修复后，在 `13.212.15.51` 的 dev 服务执行了操作，没有修改 prod 或直接写数据库。

- `gcc.GetPipelineDetail` 读取当前认证，`gcc.GetUnitDetail` 读取五个旧单元。按实际返回的 `glms_course_gpath` 一一对应，并核对名称相同；没有按数组位置或名称猜测迁移。
- 原始商品与拟修改配置备份在服务器 `/home/ubuntu/cftpweb-ops-backups/cftp-pricing-unit-repair/plan.json`，发布结果备份为同目录 `published.json`。
- `gmall.UpdateBundleStructure` 仅支持 Draft，因此通过 `DuplicateBundleDraft` 复制原版本，再修改草稿并调用 `PublishBundle` 发布。
- 新商品 ID：`01MB2VZTQ4HGCD348041YPA6BV`，版本 52，`Active / is_current=true`。名称、翻译、商品内容、Stripe 价格绑定、优惠配置均沿用原商品，仅改五个定价条目的单元 ID。

| 课程路径末段 | 旧单元 ID | 新单元 ID |
| --- | --- | --- |
| cftp_l0 | 01M207D46PDAGGK8QN4Q5GQZW9 | 01M9S9DX8YFBYBPB4RFZT5DB3W |
| l1b_fintech | 01M207D46RC4VTTEKNSQ8WWSHM | 01M9S9DX93NFDQMGVE274WD92W |
| l1a_finance | 01M207D46RW9G98JS3S6Q64TYC | 01M9S9DX930P84GC0JZVX3V6DY |
| l2b_app2 | 01M207D46T9GQ0JNFJ8MRSMK8S | 01M9S9DX94EVSCBWTTHNHM1K2Q |
| l2a_app1 | 01M207D46TR3DTF9Q1RS7BJF8B | 01M9S9DX95B269W14MS2REB5AH |

发布只会取消旧版本的 is_current，旧版本仍为 Active，而创建订单按 Active 判定。为阻止旧页面继续发起错误报价的购买，另调用 `DeprecateBundle` 将原商品 `01M6JCSTJRE3T6884BWHTW37T8` 下架；`CheckBundleEligibility` 已验证旧版本返回 `BUNDLE_NOT_ACTIVE`、不可购买。未删除历史商品、取消订单、修改考生免考资格或发起付款。

验证结果：

- 新版商品公共列表及详情接口正常，课程 ID 集合与五个定价条目的 ID 集合完全一致。
- 展示区间仍为 USD 600–3300。
- 显式放弃所有可选免考的请求：`FULL_PIPELINE` 返回 `preview_pay_amount=330000 / can_checkout=true`；`BY_STAGE` 返回 `60000 / can_checkout=true`。
- 使用账号查询得到的考生身份测试截图里的免考选择时，接口没有返回截图中的 GRANTED，而是 `EXEMPTION_NOT_APPLIED / can_checkout=false`。因此这里不声称已复现原截图登录会话的免考报价，也不据此修改资格记录；个人最终金额应以实际登录会话重新获取的报价为准。
- 新页面地址为 `/checkout/01MB2VZTQ4HGCD348041YPA6BV`；旧链接需从商品列表重新进入。
- 此次为配置变更，无需重新部署 CandBFF/CandWeb；缺失价格不得默认为零的代码防护尚未实施。
