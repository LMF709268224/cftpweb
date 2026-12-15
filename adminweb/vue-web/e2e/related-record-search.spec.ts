import { expect, test, type Page } from "@playwright/test"
import { installAdminApiMocks, seedAuthenticatedAdmin } from "./support/admin"

const candidateA = "01J00000000000000000000001"
const candidateB = "01J00000000000000000000002"
const pageEnd = { has_more: false, next_cursor: "" }
const config = { pipeline_ulid: "config-old", name: "CFtP", version: 2, status: "Deprecated", stages: [{ stage_ulid: "stage-config", name: "Foundation Level 1" }] }
const pipeline = { pipeline_ulid: "enrolment-a", pipeline_cc_ulid: config.pipeline_ulid, candidate_ulid: candidateA, status: 3, created_at: "2026-12-01T00:00:00Z" }

async function chooseCandidate(page: Page, value = candidateA) {
  const input = page.getByPlaceholder("Enter email, name or candidate ID")
  await input.fill(value)
  await input.press("Enter")
}

test("certification filter keeps same-name historical versions across all catalog pages", async ({ page }) => {
  await seedAuthenticatedAdmin(page, "en")
  const queries: URLSearchParams[] = []
  const catalogQueries: URLSearchParams[] = []
  await installAdminApiMocks(page, ({ pathname, url }) => {
    if (pathname === "/api/pipelines") {
      catalogQueries.push(url.searchParams)
      return url.searchParams.get("page_token") === "older"
        ? { data: { ...pageEnd, pipelines: [config] } }
        : { data: { has_more: true, next_cursor: "older", pipelines: [{ ...config, pipeline_ulid: "config-current", version: 3, status: "Active" }] } }
    }
    if (pathname === "/api/prog/pipelines") { queries.push(url.searchParams); return { data: { ...pageEnd, pipelines: [] } } }
    return undefined
  })
  await page.goto("/prog")
  const selector = page.getByRole("combobox", { name: "Certificate Type", exact: true })
  await expect(selector.locator("option")).toHaveText(["All records / Not selected", "CFtP · v3 · Published", "CFtP · v2 · Deprecated"])
  await selector.selectOption(config.pipeline_ulid)
  await expect.poll(() => queries.at(-1)?.get("pipeline_cc_ulid")).toBe(config.pipeline_ulid)
  expect(catalogQueries.at(-1)?.get("page_token")).toBe("older")
  expect(catalogQueries.every(query => !query.has("only_current") && !query.has("status"))).toBe(true)
})

const entries = [
  { tab: "Certification Mail Tasks", path: "/api/prog/mail-tasks", key: "pipeline_ulid", label: "Certification", id: pipeline.pipeline_ulid },
  { tab: "Certification Stages", path: "/api/prog/stages", key: "pipeline_ulid", label: "Certification", id: pipeline.pipeline_ulid },
  { tab: "Certification Course Units", path: "/api/prog/course-units", key: "pipeline_ulid", label: "Certification", id: pipeline.pipeline_ulid },
  { tab: "Order Items", path: "/api/pay/order-items", key: "order_ulid", label: "Order", id: "order-a" },
  { tab: "Mall Mail Tasks", path: "/api/mall/mail-tasks", key: "order_ulid", label: "Order", id: "order-a" },
  { tab: "Exam Transitions", path: "/api/exam-ops/status-transitions", key: "exam_ulid", label: "Exam", id: "exam-a" },
  { tab: "Exam Reminder Mails", path: "/api/exam-ops/reminder-mails", key: "exam_ulid", label: "Exam", id: "exam-a" },
]

for (const entry of entries) test(`${entry.tab}: select a named record and clear it when the candidate changes`, async ({ page }) => {
  await seedAuthenticatedAdmin(page, "en")
  const requests: { path: string; query: URLSearchParams }[] = []
  await installAdminApiMocks(page, ({ pathname, url }) => {
    requests.push({ path: pathname, query: url.searchParams })
    const isA = url.searchParams.get("candidate_ulid") === candidateA
    if (pathname === "/api/prog/pipelines") return { data: { ...pageEnd, pipelines: isA ? [pipeline] : [] } }
    if (pathname === "/api/pipelines/config-old") return { data: config }
    if (pathname === "/api/prog/pipelines/enrolment-a") return { data: { pipeline } }
    if (pathname === "/api/prog/stages") return { data: { ...pageEnd, stages: [] } }
    if (pathname === "/api/mall/orders") return { data: { ...pageEnd, items: isA ? [{ order_ulid: "order-a", candidate_ulid: candidateA, product_name: "Affiliate Membership", order_status: "COMPLETED", created_at: "2026-12-01T00:00:00Z" }] : [] } }
    // ExamInfo deliberately has no candidate_ulid: this matches the actual microservice response.
    if (pathname === "/api/exams") return { data: { ...pageEnd, exams: isA ? [{ exam_ulid: "exam-a", exam_code: "CFtP-E1", exam_status: "DONE" }] : [] } }
    return undefined
  })
  await page.goto("/admin-ops")
  await page.getByRole("button", { name: entry.tab, exact: true }).click()
  const selector = page.getByRole("combobox", { name: entry.label, exact: true })
  await expect(selector).toBeDisabled()
  await chooseCandidate(page)
  await selector.selectOption(entry.id)
  await expect.poll(() => requests.some(request => request.path === entry.path && request.query.get(entry.key) === entry.id)).toBe(true)
  const query = [...requests].reverse().find(request => request.path === entry.path && request.query.get(entry.key) === entry.id)!.query
  if (!["Certification Mail Tasks", "Mall Mail Tasks"].includes(entry.tab)) expect(query.has("candidate_ulid")).toBe(false)
  const previousCount = requests.length
  await chooseCandidate(page, candidateB)
  await expect(selector).toHaveValue("")
  await expect(selector.locator(`option[value="${entry.id}"]`)).toHaveCount(0)
  expect(requests.slice(previousCount).some(request => request.path === entry.path && request.query.get(entry.key) === entry.id)).toBe(false)
})

test("stage selector follows the selected certification and includes later pages", async ({ page }) => {
  await seedAuthenticatedAdmin(page, "en")
  const queries: URLSearchParams[] = []
  await installAdminApiMocks(page, ({ pathname, url }) => {
    if (pathname === "/api/prog/pipelines") return { data: { ...pageEnd, pipelines: [pipeline] } }
    if (pathname === "/api/pipelines/config-old") return { data: config }
    if (pathname === "/api/prog/pipelines/enrolment-a") return { data: { pipeline } }
    if (pathname === "/api/prog/stages") {
      const stage = { stage_ulid: "stage-a", stage_cc_ulid: "stage-config", pipeline_ulid: pipeline.pipeline_ulid, status: 2 }
      return url.searchParams.get("cursor") === "next-stage"
        ? { data: { ...pageEnd, stages: [stage] } }
        : { data: { has_more: true, next_cursor: "next-stage", stages: [] } }
    }
    if (pathname === "/api/prog/course-units") { queries.push(url.searchParams); return { data: { ...pageEnd, course_units: [] } } }
    return undefined
  })
  await page.goto("/admin-ops")
  await page.getByRole("button", { name: "Certification Course Units", exact: true }).click()
  await chooseCandidate(page)
  await page.getByLabel("Certification", { exact: true }).selectOption(pipeline.pipeline_ulid)
  await page.getByLabel("Stage", { exact: true }).selectOption("stage-a")
  await expect.poll(() => queries.at(-1)?.get("stage_ulid")).toBe("stage-a")
  expect(queries.at(-1)?.get("pipeline_ulid")).toBe(pipeline.pipeline_ulid)
  await page.getByLabel("Certification", { exact: true }).selectOption("")
  await expect(page.getByLabel("Stage", { exact: true })).toBeDisabled()
  await expect(page.getByLabel("Stage", { exact: true })).toHaveValue("")
})

test("incomplete option pages show an error and retry without exposing partial results", async ({ page }) => {
  await seedAuthenticatedAdmin(page, "en")
  let broken = true
  await installAdminApiMocks(page, ({ pathname, url }) => {
    if (pathname === "/api/mall/orders") {
      if (url.searchParams.get("cursor")) return broken ? { data: { items: [] } } : { data: { ...pageEnd, items: [] } }
      return { data: { has_more: true, next_cursor: "next", items: [{ order_ulid: "order-a", candidate_ulid: candidateA, product_name: "Membership", order_status: "COMPLETED" }] } }
    }
    return undefined
  })
  await page.goto("/admin-ops")
  await page.getByRole("button", { name: "Order Items", exact: true }).click()
  await chooseCandidate(page)
  await expect(page.getByRole("alert").filter({ hasText: "Options could not be loaded" })).toBeVisible()
  await expect(page.getByLabel("Order", { exact: true })).toBeDisabled()
  await expect(page.getByLabel("Order", { exact: true }).locator('option[value="order-a"]')).toHaveCount(0)
  broken = false
  await page.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(page.getByLabel("Order", { exact: true })).toBeEnabled()
  await expect(page.getByLabel("Order", { exact: true }).locator('option[value="order-a"]')).toHaveCount(1)
})

test("a delayed previous candidate's order options cannot replace the new candidate's options", async ({ page }) => {
  await seedAuthenticatedAdmin(page, "en")
  let requestedA = false
  await installAdminApiMocks(page, ({ pathname, url }) => {
    if (pathname !== "/api/mall/orders") return undefined
    const id = url.searchParams.get("candidate_ulid")!
    const isA = id === candidateA
    if (isA) requestedA = true
    return { delayMs: isA ? 700 : 0, data: { ...pageEnd, items: [{ order_ulid: isA ? "order-a" : "order-b", candidate_ulid: id, product_name: isA ? "Old product" : "New product", order_status: "COMPLETED" }] } }
  })
  await page.goto("/admin-ops")
  await page.getByRole("button", { name: "Order Items", exact: true }).click()
  await chooseCandidate(page)
  await expect.poll(() => requestedA).toBe(true)
  await chooseCandidate(page, candidateB)
  await expect(page.getByLabel("Order", { exact: true }).locator('option[value="order-b"]')).toHaveCount(1)
  await page.waitForTimeout(800)
  await expect(page.getByLabel("Order", { exact: true }).locator('option[value="order-a"]')).toHaveCount(0)
})

test("exam search has four filters and submits the appointment confirmation number", async ({ page }) => {
  await seedAuthenticatedAdmin(page, "en")
  const queries: URLSearchParams[] = []
  await installAdminApiMocks(page, ({ pathname, url }) => {
    if (pathname === "/api/exams") { queries.push(url.searchParams); return { data: { ...pageEnd, exams: [], total: 0 } } }
    return undefined
  })
  await page.goto("/exams")
  await expect(page.getByRole("combobox")).toHaveCount(2)
  await expect(page.getByRole("textbox")).toHaveCount(2)
  await chooseCandidate(page)
  await page.getByPlaceholder("Prometric appointment confirmation number").fill("CONF-123")
  await page.getByRole("button", { name: "Search", exact: true }).click()
  await expect.poll(() => queries.at(-1)?.get("confirmation_number")).toBe("CONF-123")
  expect(queries.at(-1)?.get("candidate_ulid")).toBe(candidateA)
  expect(queries.every(query => !query.has("course_unit_ulid"))).toBe(true)
})
