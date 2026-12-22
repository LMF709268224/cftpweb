import { expect, test } from "@playwright/test"
import {
  installCandidateApiMocks,
  installStripeCheckoutMock,
  seedAuthenticatedCandidate,
  type ApiMockResponse,
} from "./support/candidate"

type OrderFixture = {
  order_id: string
  product_name: string
  order_status: string
  payment_status: string
  amount?: number
  currency?: string
  biz_type?: string
  biz_ref_ulid?: string
}

function orderFixture(overrides: Partial<OrderFixture> = {}): OrderFixture {
  return {
    order_id: "order-pending",
    product_name: "CFtP Pending Bundle",
    order_status: "WAIT_PAYMENT",
    payment_status: "UNPAID",
    amount: 63000,
    currency: "USD",
    biz_type: "BUNDLE_PURCHASE",
    biz_ref_ulid: "bundle-cftp",
    ...overrides,
  }
}

function orderListResponse(orders: OrderFixture[]): ApiMockResponse {
  return {
    data: {
      orders,
      total_orders: orders.length,
      total_label: String(orders.length),
      total_pages: 1,
      has_more: false,
      next_cursor: "",
      prev_cursor: "",
    },
  }
}

function paymentPreview(overrides: Record<string, unknown> = {}) {
  return {
    subtotal: 63000,
    discount_total: 0,
    tax_total: 0,
    total: 63000,
    currency: "USD",
    can_checkout: true,
    ...overrides,
  }
}

function completedOrderDetail(order: OrderFixture) {
  return {
    found: true,
    summary: {
      order_id: order.order_id,
      biz_type: order.biz_type,
      biz_ref_ulid: order.biz_ref_ulid,
      product_name: order.product_name,
      order_status: "COMPLETED",
      payment_status: "PAID",
      amount: order.amount,
      currency: order.currency,
      meta: {
        product_name: order.product_name,
      },
    },
    paid_at: "2026-08-05T10:00:00Z",
    items: [{
      item_type: "course",
      item_id: "course-1",
      title: "CFtP Certification Course",
      base_price: 12900,
      quantity: 1,
    }, {
      item_type: "course",
      item_id: "course-2",
      title: "Fractional Price Course",
      base_price: 1299,
      quantity: 1,
    }, {
      item_type: "course",
      item_id: "course-3",
      title: "Trailing Zero Price Course",
      base_price: 1250,
      quantity: 1,
    }],
    exemptions: [{
      course_cc_ulid: "course-exempted-1",
      credential_ulid: "credential-1",
    }],
  }
}

test.beforeEach(async ({ page }) => {
  await seedAuthenticatedCandidate(page)
})

test("订单状态与可执行按钮保持一致", async ({ page }) => {
  const pendingOrder = orderFixture()
  const completedOrder = orderFixture({
    order_id: "order-completed",
    product_name: "CFtP Completed Bundle",
    order_status: "COMPLETED",
    payment_status: "PAID",
  })
  const paidPendingOrder = orderFixture({
    order_id: "order-paid-pending",
    product_name: "CFtP Paid Pending Bundle",
    order_status: "WAIT_PAYMENT",
    payment_status: "PAID",
  })
  const checkoutPendingOrder = orderFixture({
    order_id: "order-checkout-pending",
    product_name: "CFtP Checkout Pending Bundle",
    order_status: "PENDING",
    payment_status: "WAIT_PAY",
  })
  const failedPaymentOrder = orderFixture({
    order_id: "order-payment-failed",
    product_name: "CFtP Failed Payment Bundle",
    order_status: "PENDING",
    payment_status: "FAILED",
  })

  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/orders") {
      return orderListResponse([pendingOrder, completedOrder, paidPendingOrder, checkoutPendingOrder, failedPaymentOrder])
    }
    if (pathname === `/api/orders/${failedPaymentOrder.order_id}`) {
      return { data: { found: true, summary: { ...failedPaymentOrder, meta: { product_name: failedPaymentOrder.product_name } } } }
    }
    return undefined
  })

  await page.goto("/orders", { waitUntil: "domcontentloaded" })

  const pendingRow = page.locator(".order-row").filter({ hasText: pendingOrder.product_name })
  await expect(pendingRow.getByText("待支付", { exact: true })).toBeVisible()
  await expect(pendingRow.getByRole("button", { name: "继续支付" })).toBeVisible()
  await expect(pendingRow.getByRole("button", { name: "取消支付" })).toBeVisible()

  const completedRow = page.locator(".order-row").filter({ hasText: completedOrder.product_name })
  await expect(completedRow.getByText("已完成", { exact: true })).toBeVisible()
  await expect(completedRow.getByRole("button", { name: "继续支付" })).toHaveCount(0)

  const paidPendingRow = page.locator(".order-row").filter({ hasText: paidPendingOrder.product_name })
  await expect(paidPendingRow.getByText("已支付，处理中", { exact: true })).toBeVisible()
  await expect(paidPendingRow.getByRole("button", { name: "继续支付" })).toHaveCount(0)
  await expect(paidPendingRow.getByRole("button", { name: "取消支付" })).toHaveCount(0)

  const checkoutPendingRow = page.locator(".order-row").filter({ hasText: checkoutPendingOrder.product_name })
  await expect(checkoutPendingRow.getByText("待支付", { exact: true })).toBeVisible()

  const failedPaymentRow = page.locator(".order-row").filter({ hasText: failedPaymentOrder.product_name })
  await expect(failedPaymentRow.getByText("支付失败", { exact: true })).toBeVisible()

  await page.evaluate(() => {
    localStorage.setItem("app_lang", "en")
    window.dispatchEvent(new Event("lang_change"))
  })
  await expect(page.getByRole("heading", { name: "Purchase History", level: 1 })).toBeVisible()
  await expect(pendingRow.getByText("Awaiting Payment", { exact: true })).toBeVisible()
  await expect(failedPaymentRow.getByText("Payment failed", { exact: true })).toBeVisible()
  await failedPaymentRow.locator("button").first().click()
  await expect(page.getByRole("dialog", { name: "Order Details" }).getByText("Payment failed", { exact: true })).toBeVisible()
})

test("订单详情展示商品明细", async ({ page }) => {
  const order = orderFixture({
    order_id: "order-priced",
    product_name: "CFtP Priced Bundle",
    order_status: "COMPLETED",
    payment_status: "PAID",
    amount: 630,
  })

  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/orders") return orderListResponse([order])
    if (pathname === `/api/orders/${order.order_id}`) return { data: completedOrderDetail(order) }
    return undefined
  })

  await page.goto("/orders", { waitUntil: "domcontentloaded" })
  await page.locator(".order-row").filter({ hasText: order.product_name }).click()

  const dialog = page.getByRole("dialog", { name: "订单详情" })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText("商品明细", { exact: true })).toBeVisible()
  await expect(dialog.getByText("CFtP Certification Course", { exact: true })).toBeVisible()
  await expect(dialog.getByText("USD 129", { exact: true })).toBeVisible()
  await expect(dialog.getByText("USD 12.99", { exact: true })).toBeVisible()
  await expect(dialog.getByText("USD 12.5", { exact: true })).toBeVisible()
  await expect(dialog.getByText("数量", { exact: true })).toHaveCount(3)
  await expect(dialog.getByText("价格", { exact: true })).toHaveCount(0)
  await expect(dialog.getByText("业务订单详情", { exact: true })).toHaveCount(0)
})

test("订单筛选只应用最后一次请求返回的数据", async ({ page }) => {
  const initialOrder = orderFixture({
    order_id: "order-initial",
    product_name: "INITIAL-ORDER",
  })
  const staleOrder = orderFixture({
    order_id: "order-stale",
    product_name: "STALE-ORDER",
    order_status: "COMPLETED",
    payment_status: "PAID",
  })
  const latestOrder = orderFixture({
    order_id: "order-latest",
    product_name: "LATEST-ORDER",
    order_status: "CANCELLED",
  })
  let completedRequests = 0

  await installCandidateApiMocks(page, async ({ pathname, url }) => {
    if (pathname !== "/api/orders") return undefined

    const status = url.searchParams.get("status")
    if (status === "COMPLETED") {
      completedRequests += 1
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      return orderListResponse([staleOrder])
    }
    if (status === "CANCELLED") return orderListResponse([latestOrder])
    return orderListResponse([initialOrder])
  })

  await page.goto("/orders", { waitUntil: "domcontentloaded" })
  await expect(page.getByText("INITIAL-ORDER", { exact: true })).toBeVisible()

  const statusFilter = page.locator("#order-status-filter")
  await statusFilter.selectOption("COMPLETED")
  await expect.poll(() => completedRequests).toBe(1)
  await statusFilter.selectOption("CANCELLED")

  await expect(page.getByText("LATEST-ORDER", { exact: true })).toBeVisible()
  await page.waitForTimeout(1_100)
  await expect(page.getByText("LATEST-ORDER", { exact: true })).toBeVisible()
  await expect(page.getByText("STALE-ORDER", { exact: true })).toHaveCount(0)
})

test("从托管支付返回后清理查询参数并同步为已完成", async ({ page }) => {
  const order = orderFixture({
    order_id: "order-hosted-return",
    product_name: "CFtP Hosted Return Bundle",
  })

  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/orders") return orderListResponse([order])
    if (pathname === `/api/orders/${order.order_id}`) {
      return { data: completedOrderDetail(order) }
    }
    return undefined
  })

  await page.goto(`/orders?payment_status=success&payment_action=orders&order_id=${order.order_id}`, {
    waitUntil: "domcontentloaded",
  })

  await expect(page).toHaveURL("http://127.0.0.1:4173/orders")
  const row = page.locator(".order-row").filter({ hasText: order.product_name })
  await expect(row.getByText("已完成", { exact: true })).toBeVisible()
  await expect(row.getByRole("button", { name: "继续支付" })).toHaveCount(0)
})

test("无效促销码不阻止完成支付，成功后留在订单页并刷新状态", async ({ page }) => {
  const order = orderFixture({
    order_id: "order-embedded-payment",
    product_name: "CFtP Embedded Payment Bundle",
  })
  let paymentCompleted = false
  let orderListRequests = 0
  let successURL = ""
  const paymentCodes: string[][] = []

  await installStripeCheckoutMock(page)
  await installCandidateApiMocks(page, ({ pathname, body }) => {
    if (pathname === "/api/orders") {
      orderListRequests += 1
      return orderListResponse([
        paymentCompleted
          ? { ...order, order_status: "COMPLETED", payment_status: "PAID" }
          : order,
      ])
    }
    if (pathname === "/api/mall/payments/preview") {
      const codes = (body as { promo_codes?: string[] } | null)?.promo_codes || []
      return {
        data: paymentPreview({ invalid: codes.map((code) => ({ code, reason: "Promotion code not found" })) }),
      }
    }
    if (pathname === "/api/mall/payments/initiate") {
      paymentCodes.push((body as { promo_codes?: string[] } | null)?.promo_codes || [])
      successURL = String((body as { success_url?: string } | null)?.success_url || "")
      return { data: { payment_key: "cs_test_playwright_secret" } }
    }
    if (pathname === `/api/orders/${order.order_id}`) {
      return { data: completedOrderDetail(order) }
    }
    return undefined
  })

  await page.goto("/orders", { waitUntil: "domcontentloaded" })

  const initialRow = page.locator(".order-row").filter({ hasText: order.product_name })
  await initialRow.getByRole("button", { name: "继续支付" }).click()
  await expect(page.getByRole("heading", { name: "继续支付", exact: true })).toBeVisible()

  const completePaymentButton = page.getByTestId("fake-stripe-complete")
  await expect(completePaymentButton).toBeVisible()
  await expect.poll(() => successURL).toContain("/orders?payment_status=success")

  await page.getByRole("button", { name: "有促销码？" }).click()
  await page.locator("#purchase-coupon-input").fill("missing-code")
  await page.getByRole("button", { name: "应用促销码" }).click()
  await expect(page.getByRole("alert").filter({ hasText: "未知促销码" })).toBeVisible()
  await expect(page.locator("[data-sonner-toast]")).toContainText("您可以按当前显示金额继续支付")
  expect(paymentCodes).toEqual([[]])

  paymentCompleted = true
  await completePaymentButton.click()

  await expect(page).toHaveURL("http://127.0.0.1:4173/orders")
  await expect(page.getByRole("heading", { name: "继续支付", exact: true })).toHaveCount(0)
  await expect.poll(() => orderListRequests).toBeGreaterThanOrEqual(2)

  const completedRow = page.locator(".order-row").filter({ hasText: order.product_name })
  await expect(completedRow.getByText("已完成", { exact: true })).toBeVisible()
  await expect(completedRow.getByRole("button", { name: "继续支付" })).toHaveCount(0)
})

test("促销码提示本地化、保留有效折扣并支持移除和删空恢复", async ({ page }) => {
  const order = orderFixture({
    order_id: "order-invalid-promotion-code",
    product_name: "CFtP Invalid Promotion Code Bundle",
  })

  const paymentCodes: string[][] = []
  await installStripeCheckoutMock(page)
  await installCandidateApiMocks(page, ({ pathname, body }) => {
    if (pathname === "/api/orders") return orderListResponse([order])
    if (pathname === "/api/mall/payments/preview") {
      const promotionCodes = (body as { promo_codes?: string[] } | null)?.promo_codes || []
      return {
        data: paymentPreview({
          total: promotionCodes.includes("SAVE10") ? 53000 : 63000,
          invalid: promotionCodes.some((code) => code !== "SAVE10")
            ? [{ code: "", reason: "Promotion code not found" }]
            : [],
          discount_total: promotionCodes.includes("SAVE10") ? 10000 : 0,
          breakdown: promotionCodes.includes("SAVE10") ? [{ code: "SAVE10", discount: 10000 }] : [],
        }),
      }
    }
    if (pathname === "/api/mall/payments/initiate") {
      paymentCodes.push((body as { promo_codes?: string[] } | null)?.promo_codes || [])
      return { data: { payment_key: "cs_test_playwright_secret" } }
    }
    return undefined
  })

  await page.goto("/orders", { waitUntil: "domcontentloaded" })
  const row = page.locator(".order-row").filter({ hasText: order.product_name })
  await row.getByRole("button", { name: "继续支付" }).click()
  await expect(page.getByTestId("fake-stripe-complete")).toBeVisible()

  const couponInput = page.locator("#purchase-coupon-input")
  await expect(couponInput).toHaveCount(0)
  await page.getByRole("button", { name: "有促销码？" }).click()
  await couponInput.fill("missing-code")
  await page.getByRole("button", { name: "应用促销码" }).click()
  await expect(page.getByText("未知促销码", { exact: true })).toBeVisible()
  await expect(page.getByText("Promotion code not found", { exact: true })).toHaveCount(0)
  await expect(page.getByTestId("fake-stripe-complete")).toBeVisible()
  await page.getByTestId("fake-stripe-complete").click({ trial: true, timeout: 3000 })
  expect(paymentCodes).toEqual([[]])

  await page.evaluate(() => {
    localStorage.setItem("app_lang", "en")
    window.dispatchEvent(new Event("lang_change"))
  })
  await page.getByRole("button", { name: "Apply promotion code" }).click()
  await expect(page.getByText("Unknown promotion code", { exact: true })).toBeVisible()
  await expect(page.getByText("Promotion code not found", { exact: true })).toHaveCount(0)
  await expect(page.getByTestId("fake-stripe-complete")).toBeVisible()

  await couponInput.fill("SAVE10")
  await page.getByRole("button", { name: "Apply promotion code" }).click()
  await expect.poll(() => paymentCodes).toContainEqual(["SAVE10"])
  await expect(page.getByTestId("fake-stripe-complete")).toBeVisible()
  await expect(page.locator(".app-dialog-viewport").getByText("US$530", { exact: true })).toBeVisible()

  await couponInput.fill("SAVE10, missing-code")
  await page.getByRole("button", { name: "Apply promotion code" }).click()
  await expect(page.getByRole("alert")).toHaveText("Unknown promotion code")
  await page.getByTestId("fake-stripe-complete").click({ trial: true, timeout: 3000 })
  expect(paymentCodes).toEqual([[], ["SAVE10"]])
  await expect(page.locator(".app-dialog-viewport").getByText("US$530", { exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Remove promotion code", exact: true }).click()
  await expect.poll(() => paymentCodes[paymentCodes.length - 1]).toEqual([])
  await expect(couponInput).toHaveValue("")
  await expect(page.locator(".app-dialog-viewport").getByRole("alert")).toHaveCount(0)
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0)
  await expect(page.locator(".app-dialog-viewport").getByText("US$530", { exact: true })).toHaveCount(0)
  await page.getByTestId("fake-stripe-complete").click({ trial: true, timeout: 3000 })

  await couponInput.fill("SAVE10")
  await page.getByRole("button", { name: "Apply promotion code" }).click()
  await expect.poll(() => paymentCodes[paymentCodes.length - 1]).toEqual(["SAVE10"])
  await couponInput.fill("")
  await expect.poll(() => paymentCodes[paymentCodes.length - 1]).toEqual([])
  await page.getByTestId("fake-stripe-complete").click({ trial: true, timeout: 3000 })

  await couponInput.fill("missing-code")
  await page.getByRole("button", { name: "Apply promotion code" }).click()
  await expect(page.getByRole("alert")).toHaveText("Unknown promotion code")
  await couponInput.fill("")
  await expect(page.locator(".app-dialog-viewport").getByRole("alert")).toHaveCount(0)
  await page.getByTestId("fake-stripe-complete").click({ trial: true, timeout: 3000 })
  expect(paymentCodes).toEqual([[], ["SAVE10"], [], ["SAVE10"], []])
})

test("移除折扣接口失败时保留已确认金额并可重试移除", async ({ page }) => {
  const order = orderFixture()
  const paymentCodes: string[][] = []
  let previewFails = false
  await installStripeCheckoutMock(page)
  await installCandidateApiMocks(page, ({ pathname, body }) => {
    if (pathname === "/api/orders") return orderListResponse([order])
    if (pathname === "/api/mall/payments/preview") {
      if (previewFails) return { status: 503, code: 503, message: "Preview unavailable" }
      const codes = (body as { promo_codes?: string[] } | null)?.promo_codes || []
      return { data: paymentPreview({ total: codes.length ? 53000 : 63000, discount_total: codes.length ? 10000 : 0 }) }
    }
    if (pathname === "/api/mall/payments/initiate") {
      paymentCodes.push((body as { promo_codes?: string[] } | null)?.promo_codes || [])
      return { data: { payment_key: "cs_test_playwright_secret" } }
    }
    return undefined
  })
  await page.goto("/orders", { waitUntil: "domcontentloaded" })
  await page.locator(".order-row").getByRole("button", { name: "继续支付" }).click()
  await expect(page.getByTestId("fake-stripe-complete")).toBeVisible()
  await page.getByRole("button", { name: "有促销码？" }).click()
  await page.locator("#purchase-coupon-input").fill("SAVE10")
  await page.getByRole("button", { name: "应用促销码" }).click()
  await expect.poll(() => paymentCodes).toEqual([[], ["SAVE10"]])

  previewFails = true
  await page.getByRole("button", { name: "移除促销码", exact: true }).click()
  const dialog = page.locator(".app-dialog-viewport")
  await expect(dialog.getByRole("alert")).toHaveText("促销码预览失败，请稍后重试。")
  await expect(dialog.getByRole("status")).toContainText("本次修改未应用")
  await expect(dialog.getByText("$530", { exact: true })).toBeVisible()
  await page.getByTestId("fake-stripe-complete").click({ trial: true, timeout: 3000 })
  expect(paymentCodes).toEqual([[], ["SAVE10"]])

  previewFails = false
  await page.getByRole("button", { name: "移除促销码", exact: true }).click()
  await expect.poll(() => paymentCodes).toEqual([[], ["SAVE10"], []])
  await expect(dialog.getByRole("alert")).toHaveCount(0)
  await expect(dialog.getByText("$530", { exact: true })).toHaveCount(0)
  await page.getByTestId("fake-stripe-complete").click({ trial: true, timeout: 3000 })
})

test("支付预览不完整或明确禁止付款时不创建支付会话", async ({ page }) => {
  const order = orderFixture()
  let mode: "incomplete" | "blocked" | "allowed" = "incomplete"
  let initiateCalls = 0
  await installStripeCheckoutMock(page)
  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/orders") return orderListResponse([order])
    if (pathname === "/api/mall/payments/preview") {
      if (mode === "incomplete") return { data: paymentPreview({ can_checkout: undefined }) }
      return { data: paymentPreview({ can_checkout: mode === "allowed", checkout_blocker_reason: "Exemption documents require review" }) }
    }
    if (pathname === "/api/mall/payments/initiate") {
      initiateCalls += 1
      return { data: { payment_key: "cs_test_playwright_secret" } }
    }
    return undefined
  })
  await page.goto("/orders", { waitUntil: "domcontentloaded" })
  await page.locator(".order-row").getByRole("button", { name: "继续支付" }).click()
  await expect(page.locator(".app-dialog-viewport").getByRole("alert")).toHaveText("促销码预览失败，请稍后重试。")
  expect(initiateCalls).toBe(0)
  await expect(page.getByTestId("fake-stripe-complete")).toHaveCount(0)

  mode = "blocked"
  await page.getByRole("button", { name: "应用促销码" }).click()
  await expect(page.getByText("Exemption documents require review", { exact: true })).toBeVisible()
  expect(initiateCalls).toBe(0)
  await expect(page.getByTestId("fake-stripe-complete")).toHaveCount(0)

  mode = "allowed"
  await page.getByRole("button", { name: "应用促销码" }).click()
  await page.getByTestId("fake-stripe-complete").click({ trial: true, timeout: 3000 })
  expect(initiateCalls).toBe(1)
})

test("取消未支付订单后刷新列表并隐藏该订单", async ({ page }) => {
  const order = orderFixture({
    order_id: "order-cancel",
    product_name: "CFtP Cancel Bundle",
    biz_ref_ulid: "bundle-order-cancel",
  })
  let cancelled = false
  let cancelBody: unknown
  let orderListRequests = 0

  await installCandidateApiMocks(page, ({ pathname, method, body }) => {
    if (pathname === "/api/orders") {
      orderListRequests += 1
      return orderListResponse(cancelled ? [] : [order])
    }
    if (pathname === "/api/orders/cancel" && method === "POST") {
      cancelBody = body
      cancelled = true
      return { data: { success: true } }
    }
    return undefined
  })

  await page.goto("/orders", { waitUntil: "domcontentloaded" })
  const row = page.locator(".order-row").filter({ hasText: order.product_name })
  await row.getByRole("button", { name: "取消支付" }).click()

  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "取消订单" }).click()

  await expect.poll(() => cancelBody).toEqual({
    biz_type: "BUNDLE_PURCHASE",
    biz_ref_ulid: "bundle-order-cancel",
  })
  await expect.poll(() => orderListRequests).toBeGreaterThanOrEqual(2)
  await expect(row).toHaveCount(0)
})
