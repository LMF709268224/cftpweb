# 会员商品入口与导航

## 问题与处理

会员页的「加入 Affiliate 会员」和「立即加入」原先跳到 `/certifications?category=membership`。该地址复用认证目录的页头、侧栏选中状态和分类按钮，点击「认证 / 课程」后无法在该页回到会员商品。

- 新增 `/membership/offers`，仍复用商品卡片和现有购买资格检查、结算流程，但页面固定显示会员商品。
- 左侧保持「会员资格」选中，页头显示「会员资格 / Membership」，移除该页的认证、课程分类按钮。
- 会员页两个加入入口统一进入新地址，顶部增加始终可见的「会员商品 / Membership offers」入口。商品页提供「返回会员资格」。
- 未登录用户仍在公开会员方案页登录，登录完成后进入会员商品页。
- 旧的 `/certifications?category=membership` 地址重定向到新页；保留其余查询参数及 hash，避免旧链接继续进入错误导航。认证目录不再通过该分类参数展示会员商品。
- 搜索与清空搜索始终限定会员商品；刷新、浏览器返回、再次点击会员导航均可重新访问。会员购买成功页的次要按钮改为「返回会员商品」，主要按钮继续进入会员中心。

## 接口与边界

- 使用现有 `GET /api/mall/bundles?status=Active&page=N&page_size=100`，无需新增 BFF 或微服务接口。
- BFF `ListBundles` 的响应包含 `bundles`、`total`、`page`、`page_size`、`total_pages`。会员页逐页读取完整列表，再依据明确返回的 `is_membership_bundle === true` 选取商品，避免会员商品在第二页以后时被漏掉。
- 商品分类不再从 `items_json` 或类型名称猜测为会员；会员卡片使用实际商品名称，缺少介绍时明确提示不可用，不生成课程阶段数量作为会员介绍。
- 校验分页元数据、每页数量、商品分类以及会员商品的 ID、名称、认证商品标志。缺失字段、分页不完整或读取中总数变化时显示加载失败并允许重试，不伪装为空列表。
- 会员商品读取状态使用 BFF 的 `purchase_state`。价格、资格和购买仍由现有接口决定；本次未修改购买条件、支付请求或会员升级规则。
- 当前商品接口没有会员专用筛选参数，因此需要读取混合目录的所有页。将来目录规模较大时可由 BFF 提供按类型筛选，再在筛选后的列表上分页；当前未虚构该参数。

## 验证与发布

- 15 个定向 Chromium 用例通过，覆盖两个加入入口、固定入口、侧栏与页头、搜索、清空、刷新、分类参数隔离、浏览器返回、结算跳转、跨页商品、异常与真实空列表、游客登录返回、原有认证目录及购买成功页。
- 已检查桌面与手机截图，手机布局无横向溢出。
- 前端与 E2E TypeScript 检查、`npm run build`（含打包与压缩）通过。
- 2026-12-15 已将 `515b5b91` 的 `candweb` 部署至 dev / prod。

## 2026-12-15 部署记录

- 用户推送后确认远端 `main` 为 `515b5b91bfb0f79b6ef5af67aa3d395379d6adf5`，服务器工作区干净。使用 `/home/ubuntu/cftpweb/docker_abc.sh --env test candweb` 部署 dev 并验证，再使用 `--env prod candweb` 部署 prod。
- 两个 candweb 容器均为 `healthy`，对应 candbff 也保持健康。运行二进制 SHA-256 均为 `52f0f9eb82f6af050c98ae1fc493417695917f6acc46e1e24532b7cf56850558`，与构建产物一致；Go 构建信息为 `515b5b91`、`vcs.modified=false`。
- 两环境 `/membership/offers` 均返回 HTTP 200，加载主资源 `index-C3H1ZmGO.js`。已核对线上 `CoursesPage-Czh8Z2dx.js`、`MembershipPage-_sx4jfEK.js`、`CheckoutSuccessPage-rzDcH1ci.js` 包含会员商品限定逻辑与新入口。
- 两环境公开商品接口均返回两项会员商品，分页元数据、会员分类、商品 ID 和名称符合新页面读取契约。部署后验证范围为服务健康、运行版本、线上资源和公开接口；未发起真实购买。
- 旧镜像保留为 `localhost/candweb:{dev,prod}-before-membership-offers-515b5b91`，可用于回滚。
