import { expect, test, type Page } from "@playwright/test"
import { installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"
import { apiErrorResponse, ApiErrorCodes } from "./support/api-errors"

const appID = "withdraw-app"
const qualID = "withdraw-qual"
const unitID = "withdraw-unit"
const pipelineID = "withdraw-pipeline"
const bundleID = "withdraw-bundle"
const definition = { cred_def_ulid: qualID, name: "免考资格", respath: "/gcreds/exemption", file_constraints: [], attachments: [] }

async function setup(page: Page, options: { race?: "Approved" | "Rejected"; prerequisite?: boolean; multiple?: boolean; unpaid?: boolean; refreshFailure?: boolean; waiverPricingFailure?: boolean } = {}) {
  await seedAuthenticatedCandidate(page)
  let status = options.unpaid ? "" : "Pending"
  const blockers = new Set(options.unpaid ? [] : options.multiple ? [appID, "second-app"] : [appID])
  const calls: string[] = []
  const selections: any[] = []
  const cancellationBodies: any[] = []
  let cancelled = false
  let bundleReads = 0
  let priceReads = 0
  await installCandidateApiMocks(page, ({ pathname, method, url, body }) => {
    const application = { app_ulid: appID, candidate_ulid: "candidate", cred_def_ulid: qualID, credential_name: "免考资格", status, files: [] }
    if (pathname === "/api/credentials/definitions") return { data: { definitions: [definition] } }
    if (pathname === "/api/credentials/applications") return { data: { applications: status ? [application] : [], total: status ? 1 : 0, total_pages: 1, has_more: false } }
    if (pathname === `/api/credentials/applications/${appID}`) return { data: application }
    if (pathname.endsWith("/withdraw") && method === "POST") {
      const id = pathname.split("/").at(-2)!
      calls.push(id)
      blockers.delete(id)
      if (options.race) {
        status = options.race
        return apiErrorResponse(409, ApiErrorCodes.GCREDS_60175, "zh")
      }
      if (!blockers.size) status = "Withdrawn"
      return { data: { ...application, app_ulid: id, status: "Withdrawn" } }
    }
    if (pathname === "/api/credentials/application-orders") return { data: { orders: cancelled ? [] : [{
      application_order_ulid: "review-order", order_status: options.unpaid ? "WAIT_REVIEW_FEE_PAYMENT" : "UNDER_REVIEW",
      // Deliberately stale mall state: withdrawal must work before event reconciliation.
      items: [{ qual_id: qualID, item_status: options.unpaid ? "PENDING" : "SUBMITTED" }],
    }] } }
    if (pathname === "/api/orders/cancel") {
      cancellationBodies.push(body)
      cancelled = true
      return { data: { success: true } }
    }
    if (pathname === `/api/mall/bundles/${bundleID}`) {
      bundleReads++
      if (options.refreshFailure && calls.length) return { status: 503, errorCode: ApiErrorCodes.SERVICE_UNAVAILABLE }
      const eligibility = { can_purchase: !blockers.size && !options.prerequisite, blockers: [
        ...(blockers.size ? [{ blocker_type: "EXEMPTION_UNDER_REVIEW", details: [unitID] }] : []),
        ...(options.prerequisite ? [{ blocker_type: "MISSING_PREREQUISITE_QUALIFICATION", details: [] }] : []),
      ] }
      return { data: {
        bundle_id: bundleID, pipeline_id: pipelineID, name: "CFtP Withdrawal Certification", is_pipeline_bundle: true, bundle_item_types: ["pipeline"],
        stages: [{ stage_id: "stage", name: "Stage", sort_order: 1, units: [{ unit_id: unitID, name: "Finance L1A" }] }],
        eligibility,
        purchase_state: { eligibility, exemption_options: { stages: [{ stage_id: "stage", stage_name: "Stage", units: [{
          unit_id: unitID, unit_name: "Finance L1A", allow_exemption: true, qualified: status === "Approved",
          exemption_quals: [{ qual_id: qualID, name: "免考资格", eligible: status === "Approved", credential_status: status === "Approved" ? "CREDENTIAL_STATUS_ACTIVE" : "CREDENTIAL_STATUS_UNSPECIFIED" }],
        }] }] } },
      } }
    }
    if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) {
      priceReads++
      const selection = JSON.parse(url.searchParams.get("selected_exemptions_json") || "{}")
      selections.push(selection)
      const waived = selection[pipelineID]?.stages?.[0]?.waived_unit_cc_ulids?.includes(unitID)
      if (waived && options.waiverPricingFailure) return { status: 503, errorCode: ApiErrorCodes.SERVICE_UNAVAILABLE }
      const granted = status === "Approved"
      return { data: {
        can_checkout: (waived || granted) && !options.prerequisite,
        units_preview: [{ unit_cc_ulid: unitID, unit_name: "Finance L1A", is_blocking_checkout: blockers.size > 0 || (!waived && ["Withdrawn", "Rejected"].includes(status)),
          blocking_app_ulids: [...blockers], exemption_status: granted ? "GRANTED" : status === "Withdrawn" ? "WITHDRAWN" : status === "Rejected" ? "REJECTED" : "IN_PROGRESS" }],
        pricing_detail_json: JSON.stringify({ pipelines: [{ pipeline_gpath: "/gcc/pipeline/core/cftp", enrollment_fee: { amount: 0, currency: "USD" } }], units: [{ unit_id: unitID, access: { amount: 60000, currency: "USD" }, exemption: { amount: 20000, currency: "USD" } }] }),
      } }
    }
    return undefined
  })
  return { calls, selections, cancellationBodies, reads: () => [bundleReads, priceReads] }
}

async function withdraw(page: Page) {
  await page.getByTestId("withdrawal-checkout-card").getByRole("button", { name: "撤回申请", exact: true }).first().click()
  const dialog = page.getByRole("dialog", { name: "撤回申请", exact: true })
  await expect(dialog).toContainText("已支付的审核费不予退还")
  await dialog.getByRole("button", { name: "确认撤回", exact: true }).click()
  await expect(dialog).toBeHidden()
}

test("资格申请详情撤回带确认，撤回后列表与详情同步", async ({ page }) => {
  const { calls } = await setup(page)
  await page.goto("/credentials")
  await page.getByTestId("application-view-details").click()
  const detail = page.getByTestId("application-detail-dialog")
  await detail.getByRole("button", { name: "撤回申请", exact: true }).click()
  await page.getByRole("dialog", { name: "撤回申请", exact: true }).getByRole("button", { name: "取消", exact: true }).click()
  expect(calls).toHaveLength(0)
  await detail.getByRole("button", { name: "撤回申请", exact: true }).click()
  await page.getByRole("button", { name: "确认撤回", exact: true }).click()
  await expect(detail).toContainText("已撤回")
  await expect(detail.getByRole("button", { name: "撤回申请", exact: true })).toHaveCount(0)
  expect(calls).toEqual([appID])
})

test("撤回后立即刷新，放弃免考移除 exempted 并加入 waived", async ({ page }) => {
  const { selections, reads } = await setup(page)
  await page.goto(`/checkout/${bundleID}`)
  await withdraw(page)
  await expect(page.getByTestId("withdrawal-checkout-card")).toHaveCount(0)
  await page.getByTestId("checkout-exemption-waive").click()
  await expect.poll(() => selections.at(-1)?.[pipelineID]?.stages?.[0]?.waived_unit_cc_ulids).toEqual([unitID])
  expect(selections.at(-1)[pipelineID].stages[0].exempted_unit_cc_ulids).toEqual([])
  expect(reads().every(count => count >= 3)).toBe(true)
  await page.getByTestId("checkout-selection-next").click()
  await expect(page.getByTestId("checkout-step-registration")).toBeVisible()
})

for (const race of ["Approved", "Rejected"] as const) test(`管理员抢先 ${race} 时刷新结果`, async ({ page }) => {
  const { reads } = await setup(page, { race })
  await page.goto(`/checkout/${bundleID}`)
  await withdraw(page)
  await expect.poll(() => reads().every(count => count >= 2)).toBe(true)
  if (race === "Approved") {
    await expect(page.getByTestId("withdrawal-checkout-card")).toHaveCount(0)
    await page.getByTestId("checkout-selection-next").click()
    await expect(page.getByTestId("checkout-step-registration")).toBeVisible()
  } else {
    await expect(page.getByTestId("withdrawal-checkout-card")).toHaveCount(0)
    await page.getByTestId("checkout-exemption-waive").click()
    await expect.poll(() => reads().every(count => count >= 3)).toBe(true)
    await page.getByTestId("checkout-selection-next").click()
    await expect(page.getByTestId("checkout-step-registration")).toBeVisible()
  }
})

test("同一单元多笔阻塞申请需分别撤回", async ({ page }) => {
  const { calls } = await setup(page, { multiple: true })
  await page.goto(`/checkout/${bundleID}`)
  await withdraw(page)
  await expect(page.getByTestId("checkout-exemption-waive")).toHaveCount(0)
  await withdraw(page)
  await expect(page.getByTestId("withdrawal-checkout-card")).toHaveCount(0)
  await expect(page.getByTestId("checkout-exemption-waive")).toBeVisible()
  expect(calls).toEqual([appID, "second-app"])
})

test("放弃免考不解除报名前置资格限制", async ({ page }) => {
  await setup(page, { prerequisite: true })
  await page.goto(`/checkout/${bundleID}`)
  await withdraw(page)
  await page.getByTestId("checkout-exemption-waive").click()
  await expect(page.getByTestId("checkout-eligibility-blockers")).toBeVisible()
  await expect(page.getByTestId("checkout-step-registration")).toHaveCount(0)
})

test("未付审核费取消商城订单而非撤回不存在的申请", async ({ page }) => {
  const { calls, cancellationBodies } = await setup(page, { unpaid: true })
  page.on("dialog", dialog => dialog.accept())
  await page.goto(`/checkout/${bundleID}`)
  await page.getByRole("button", { name: "取消未付款的申请订单", exact: true }).click()
  await expect.poll(() => cancellationBodies.length).toBe(1)
  expect(cancellationBodies[0]).toEqual({ biz_type: "CREDENTIAL_APPLICATION", biz_ref_ulid: "review-order" })
  expect(calls).toHaveLength(0)
})

test("撤回后刷新失败不能继续使用旧报价", async ({ page }) => {
  await setup(page, { refreshFailure: true })
  await page.goto(`/checkout/${bundleID}`)
  await withdraw(page)
  await expect(page.locator('[role="alert"]').filter({ hasText: "申请或报价刷新失败" })).toBeVisible()
  await expect(page.getByTestId("checkout-step-registration")).toHaveCount(0)
})

test("撤回后选择参加考试时报价失败，不能继续付款", async ({ page }) => {
  await setup(page, { waiverPricingFailure: true })
  await page.goto(`/checkout/${bundleID}`)
  await withdraw(page)
  await page.getByTestId("checkout-exemption-waive").click()
  await expect(page.locator('[role="alert"]').filter({ hasText: "申请或报价刷新失败" })).toBeVisible()
  await expect(page.getByTestId("checkout-selection-next")).toBeDisabled()
  await expect(page.getByTestId("checkout-step-registration")).toHaveCount(0)
})
