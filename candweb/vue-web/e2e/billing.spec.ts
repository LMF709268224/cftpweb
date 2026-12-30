import { expect, test, type Page } from "@playwright/test"
import { installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"

const bill = { invoice_id: "in_billing_test", currency: "usd", amount_due: 14400, total: 14400,
  lines: [{ price_id: "price_test", description: "Enrollment", quantity: 1, subtotal: 20000, discount: 5600, tax: 0 }],
  discounts: [{ name: "Offer", discount: 2000 }, { name: "Offer", code: "WELCOME20", discount: 3600 }], review_token: "review-opaque" }
const preview = { subtotal: 20000, total: 14400, preview_pay_amount: 14400, tax_total: 0, discount_total: 5600, currency: "usd", can_checkout: true,
  breakdown: bill.discounts, invalid: [], quote_token: "quote-opaque" }

async function stripeMock(page: Page) {
  await page.addInitScript(() => {
    const state = { pay: 0, setup: 0, secret: "", returnURL: "", delayReady: false, ready: () => {}, fail: () => {} }
    ;(window as any).__billing = state
    ;(window as any).Stripe = () => ({
      elements: (options: any) => { state.secret = options.clientSecret; return { create: () => {
        const handlers: Record<string, () => void> = {}
        let node: HTMLElement | null = null
        return { on: (name: string, cb: () => void) => { handlers[name] = cb },
          mount: (selector: string) => {
            node = document.querySelector(selector)
            if (node) node.textContent = "Payment Element"
            state.ready = () => handlers.ready?.()
            state.fail = () => handlers.loaderror?.()
            if (!state.delayReady) state.ready()
          },
          destroy: () => { if (node) node.textContent = "" },
        }
      } } },
      confirmPayment: async (options: any) => { state.pay++; state.returnURL = options.confirmParams.return_url; return {} },
      confirmSetup: async (options: any) => { state.setup++; state.returnURL = options.confirmParams.return_url; return {} },
    })
  })
}

test.beforeEach(async ({ page }) => { await seedAuthenticatedCandidate(page); await stripeMock(page) })

for (const language of ["zh", "en"]) test(`支付请求与表单加载分别显示转圈，真实就绪后才允许付款 (${language})`, async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let initiates = 0
  await installCandidateApiMocks(page, async ({ pathname }) => {
    if (pathname === "/api/orders") return { data: { orders: [], has_more: false } }
    if (pathname === "/api/mall/payments/preview") return { data: preview }
    if (pathname === "/api/mall/payments/initiate") {
      initiates++
      await gate
      return { data: { pay_order_ulid: "pay-1", bill, next_action: "BILLING_ACTION_PAY", client_secret: "pi_test_secret" } }
    }
    return undefined
  })
  await page.goto("/payment-bridge?bizType=BUNDLE_PURCHASE&bizRefUlid=biz-1")
  await page.evaluate(value => {
    localStorage.setItem("app_lang", value)
    window.dispatchEvent(new Event("lang_change"))
  }, language)
  await page.evaluate(() => { (window as any).__billing.delayReady = true })
  const preparing = language === "zh" ? "正在准备支付…" : "Preparing payment…"
  const loadingForm = language === "zh" ? "正在加载支付表单…" : "Loading payment form…"
  await page.getByRole("button", { name: language === "zh" ? "确认账单并继续" : "Confirm bill and continue", exact: true }).click()
  try {
    await expect(page.getByTestId("payment-loading")).toHaveText(preparing)
    await expect(page.getByTestId("payment-loading").locator("svg.animate-spin")).toBeVisible()
    await expect(page.getByRole("button", { name: preparing, exact: true })).toBeDisabled()
    await expect.poll(() => initiates).toBe(1)
  } finally { release() }
  await expect(page.getByTestId("payment-loading")).toHaveText(loadingForm)
  await expect(page.getByRole("button", { name: loadingForm, exact: true })).toBeDisabled()
  await expect(page.getByRole("button", { name: language === "zh" ? "查询支付结果" : "Check payment status", exact: true })).toBeDisabled()
  await page.evaluate(() => (window as any).__billing.ready())
  await expect(page.getByTestId("payment-loading")).toHaveCount(0)
  await expect(page.getByRole("button", { name: language === "zh" ? "确认付款" : "Confirm payment", exact: true })).toBeEnabled()
  expect(initiates).toBe(1)
})

for (const failure of ["initiate", "form"]) test(`支付加载 ${failure} 失败后停止转圈并提示错误`, async ({ page }) => {
  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/orders") return { data: { orders: [], has_more: false } }
    if (pathname === "/api/mall/payments/preview") return { data: preview }
    if (pathname === "/api/mall/payments/initiate") return { data: failure === "initiate" ? {} : { pay_order_ulid: "pay-1", bill, next_action: "BILLING_ACTION_PAY", client_secret: "pi_test_secret" } }
    return undefined
  })
  await page.goto("/payment-bridge?bizType=BUNDLE_PURCHASE&bizRefUlid=biz-1")
  await page.evaluate(() => { (window as any).__billing.delayReady = true })
  await page.getByRole("button", { name: "确认账单并继续", exact: true }).click()
  if (failure === "form") {
    await expect(page.getByText("Payment Element", { exact: true })).toBeVisible()
    await page.evaluate(() => (window as any).__billing.fail())
    await expect(page.getByRole("button", { name: "重试", exact: true })).toBeEnabled()
    await expect(page.getByRole("button", { name: "确认付款", exact: true })).toBeDisabled()
  }
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(page.getByTestId("payment-loading")).toHaveCount(0)
})

test("无效码提示原因，移除后重新确认才计费；金额变化必须再次确认", async ({ page }) => {
  const requests: any[] = []
  await installCandidateApiMocks(page, ({ pathname, body }) => {
    if (pathname === "/api/orders") return { data: { orders: [], has_more: false } }
    if (pathname === "/api/orders/pay-1") return { data: { summary: { payment_status: "UNPAID", order_status: "PENDING" } } }
    if (pathname === "/api/mall/payments/preview") {
      const codes = (body as any).promo_codes
      return { data: { ...preview, invalid: codes.map((code: string) => ({ code, reason: "Promotion code not found" })) } }
    }
    if (pathname === "/api/mall/payments/initiate") {
      requests.push(body)
      return { data: { pay_order_ulid: "pay-1", bill, next_action: requests.length === 1 ? "BILLING_ACTION_REVIEW" : "BILLING_ACTION_PAY", ...(requests.length > 1 ? { client_secret: "pi_test_secret" } : {}) } }
    }
    return undefined
  })
  await page.goto("/payment-bridge?bizType=BUNDLE_PURCHASE&bizRefUlid=biz-1")
  await expect(page.getByRole("button", { name: "确认账单并继续" })).toBeVisible()
  expect(requests).toHaveLength(0)
  await page.getByRole("button", { name: "有促销码？" }).click()
  await page.locator("#purchase-coupon-input").fill("INVALID")
  await page.getByRole("button", { name: "应用促销码" }).click()
  await expect(page.getByRole("alert").filter({ hasText: "未知促销码" }).first()).toBeVisible()
  await expect(page.getByRole("button", { name: "确认账单并继续" })).toHaveCount(0)
  expect(requests).toHaveLength(0)
  await page.getByRole("button", { name: "移除促销码" }).click()
  await page.getByRole("button", { name: "确认账单并继续" }).click()
  await expect(page.getByText("账单已更新，请核对以下金额并重新确认。")).toBeVisible()
  expect(requests).toEqual([{ biz_type: "BUNDLE_PURCHASE", biz_ref_ulid: "biz-1", promo_codes: [], accepted_bill_token: "quote-opaque" }])
  await expect(page.getByText("Payment Element", { exact: true })).toHaveCount(0)
  await page.getByRole("button", { name: "确认账单并继续" }).click()
  await expect(page.getByText("Payment Element", { exact: true })).toBeVisible()
  expect(requests[1].accepted_bill_token).toBe("review-opaque")
  await page.getByRole("button", { name: "确认付款", exact: true }).click()
  await expect(page.getByText(/正在确认支付结果/)).toBeVisible()
  expect(await page.evaluate(() => (window as any).__billing.pay)).toBe(1)
  expect(await page.evaluate(() => (window as any).__billing.returnURL)).toContain("/payment-bridge?orderId=pay-1")
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("pi_test_secret")
})

for (const action of ["SETUP", "SETTLED", "PROCESSING", "UNSPECIFIED"]) {
  test(`账单动作 ${action} 不误用付款流程`, async ({ page }) => {
    let initiated = 0
    await installCandidateApiMocks(page, ({ pathname }) => {
      if (pathname === "/api/orders") return { data: { orders: [], has_more: false } }
      if (pathname === "/api/orders/pay-1") return { data: { summary: { payment_status: "UNPAID", order_status: "PENDING" } } }
      if (pathname === "/api/mall/payments/preview") return { data: preview }
      if (pathname === "/api/mall/payments/initiate") { initiated++; return { data: { pay_order_ulid: "pay-1", bill: { ...bill, amount_due: 0, total: 0 }, next_action: `BILLING_ACTION_${action}`, ...(action === "SETUP" ? { client_secret: "seti_test_secret" } : {}) } } }
      return undefined
    })
    await page.goto("/payment-bridge?bizType=BUNDLE_PURCHASE&bizRefUlid=biz-1")
    await page.getByRole("button", { name: "确认账单并继续" }).click()
    if (action === "SETUP") {
      await page.getByRole("button", { name: "绑定续费方式", exact: true }).click()
      expect(await page.evaluate(() => (window as any).__billing.setup)).toBe(1)
    } else if (action === "UNSPECIFIED") await expect(page.getByRole("alert")).toContainText("支付服务返回的订单编号或下一步支付操作缺失／无效")
    else await expect(page.getByRole("status").filter({ hasText: action === "SETTLED" ? "账单已结清" : "正在确认支付结果" })).toBeVisible()
    expect(initiated).toBe(1)
    expect(await page.evaluate(() => (window as any).__billing.pay)).toBe(0)
  })
}

test("Stripe 返回清除凭证，只查询原支付单", async ({ page }) => {
  let initiates = 0
  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/orders/pay-1") return { data: { summary: { payment_status: "PAID", order_status: "PENDING" } } }
    if (pathname === "/api/mall/payments/initiate") { initiates++; return { data: {} } }
    return undefined
  })
  await page.goto("/payment-bridge?result=1&orderId=pay-1&payment_intent_client_secret=pi_return_secret&redirect_status=succeeded")
  await expect(page.getByText(/账单已结清/)).toBeVisible()
  expect(page.url()).not.toContain("secret")
  expect(page.url()).not.toContain("redirect_status")
  expect(initiates).toBe(0)
})

test("保持用户促销码顺序，输入变更后必须重新预览，预览失败不能计费", async ({ page }) => {
  const requests: any[] = []
  let failPreview = false
  await installCandidateApiMocks(page, ({ pathname, body }) => {
    if (pathname === "/api/orders") return { data: { orders: [], has_more: false } }
    if (pathname === "/api/mall/payments/preview") {
      if (failPreview) return { data: { currency: "usd" } }
      return { data: { ...preview, quote_token: `quote:${(body as any).promo_codes.join(',')}` } }
    }
    if (pathname === "/api/mall/payments/initiate") { requests.push(body); return { data: { bill, pay_order_ulid: "pay-1", next_action: "BILLING_ACTION_PAY", client_secret: "pi_secret" } } }
    return undefined
  })
  await page.goto("/payment-bridge?bizType=BUNDLE_PURCHASE&bizRefUlid=biz-1")
  await page.getByRole("button", { name: "有促销码？" }).click()
  await page.locator("#purchase-coupon-input").fill("SECOND, FIRST")
  await expect(page.getByRole("button", { name: "确认账单并继续" })).toHaveCount(0)
  await page.getByRole("button", { name: "应用促销码" }).click()
  await page.getByRole("button", { name: "确认账单并继续" }).click()
  await expect(page.getByText("Payment Element", { exact: true })).toBeVisible()
  expect(requests[0].promo_codes).toEqual(["SECOND", "FIRST"])
  expect(requests[0].accepted_bill_token).toBe("quote:SECOND,FIRST")
  failPreview = true
  await page.getByRole("button", { name: "移除促销码" }).click()
  await expect(page.getByText("Payment Element", { exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "确认账单并继续" })).toHaveCount(0)
  expect(requests).toHaveLength(1)
})

test("恢复时发现已支付的原单，不再次发起支付", async ({ page }) => {
  let initiates = 0
  await installCandidateApiMocks(page, ({ pathname, url }) => {
    if (pathname === "/api/mall/payments/preview") return { data: preview }
    if (pathname === "/api/orders") {
      expect(url.searchParams.get("biz_ref_ulid")).toBe("biz-1")
      return { data: { orders: [{ order_id: "pay-1", biz_type: "BUNDLE_PURCHASE", biz_ref_ulid: "biz-1", payment_status: "PAID", order_status: "PENDING" }], has_more: false } }
    }
    if (pathname === "/api/orders/pay-1") return { data: { summary: { payment_status: "PAID", order_status: "PENDING" } } }
    if (pathname === "/api/mall/payments/initiate") { initiates++; return { data: {} } }
    return undefined
  })
  await page.goto("/payment-bridge?bizType=BUNDLE_PURCHASE&bizRefUlid=biz-1")
  await page.getByRole("button", { name: "确认账单并继续" }).click()
  await expect(page).toHaveURL(/\/orders/)
  expect(initiates).toBe(0)
})
