import { expect, test } from "@playwright/test"
import { installAdminApiMocks, seedAuthenticatedAdmin } from "./support/admin"

const candidateA = { candidate_ulid: "01J00000000000000000000001", email: "alex.a@example.test", display_name: "Alex Wang", real_name: "王明", first_name: "Alex", last_name: "Wang" }
const candidateB = { ...candidateA, candidate_ulid: "01J00000000000000000000002", email: "alex.b@example.test" }
const directID = "01J00000000000000000000003"
const listData = { items: [], orders: [], exams: [], pipelines: [], mails: [], tasks: [], total: 0, has_more: false, next_cursor: "", prev_cursor: "" }
const entryPoints = [
  { page: "/prog", api: "/api/prog/pipelines", tab: "" },
  { page: "/exams", api: "/api/exams", tab: "" },
  { page: "/orders", api: "/api/mall/orders", tab: "" },
  { page: "/admin-ops", api: "/api/mall/mail-tasks", tab: "Mall Mail Tasks" },
  { page: "/admin-ops", api: "/api/memberships/mails", tab: "Membership Mail Tasks" },
  { page: "/admin-ops", api: "/api/prog/mail-tasks", tab: "Certification Mail Tasks" },
]

for (const entry of entryPoints) {
  test(`${entry.tab || entry.page}: email, duplicate names and direct candidate ID`, async ({ page }) => {
    await seedAuthenticatedAdmin(page, "en")
    const requests: URLSearchParams[] = []
    const lookups: string[] = []
    await installAdminApiMocks(page, ({ pathname, url }) => {
      if (pathname === "/api/user/search") {
        const query = url.searchParams.get("q") || ""
        lookups.push(query)
        return { data: { candidates: query.includes("@") ? [candidateA] : [candidateA, candidateB], has_more: false } }
      }
      if (pathname === entry.api) { requests.push(url.searchParams); return { data: listData } }
      return undefined
    })
    await page.goto(entry.page)
    if (entry.tab) await page.getByRole("button", { name: entry.tab, exact: true }).click()
    const input = page.getByPlaceholder("Enter email, name or candidate ID")
    await input.fill("alex.a@example.test")
    await page.getByRole("button", { name: "Search", exact: true }).click()
    await expect.poll(() => requests.at(-1)?.get("candidate_ulid")).toBe(candidateA.candidate_ulid)

    const requestCount = requests.length
    await input.fill("Alex Wang")
    await page.getByRole("button", { name: "Search", exact: true }).click()
    await expect(page.getByText("Multiple candidates match. Select the candidate to search.")).toBeVisible()
    expect(requests).toHaveLength(requestCount)
    await page.getByTestId("candidate-search-option").filter({ hasText: candidateB.email }).click()
    await expect.poll(() => requests.at(-1)?.get("candidate_ulid")).toBe(candidateB.candidate_ulid)

    const lookupCount = lookups.length
    await input.fill(directID)
    await input.press("Enter")
    await expect.poll(() => requests.at(-1)?.get("candidate_ulid")).toBe(directID)
    expect(lookups).toHaveLength(lookupCount)
    await expect(input).toHaveValue(directID)

    const beforeClear = requests.length
    await page.getByRole("button", { name: "Clear candidate filter", exact: true }).click()
    await expect(input).toHaveValue("")
    if (entry.tab === "Certification Mail Tasks") {
      await expect(page.getByText(/Please fill required filters first:/)).toBeVisible()
      expect(requests).toHaveLength(beforeClear)
    } else {
      await expect.poll(() => requests.length).toBe(beforeClear + 1)
      expect(requests.at(-1)?.has("candidate_ulid")).toBe(false)
    }
  })
}

test("failed, incomplete and empty lookups never submit an unfiltered business search", async ({ page }) => {
  await seedAuthenticatedAdmin(page, "en")
  const requests: URLSearchParams[] = []
  let response: "valid" | "failed" | "incomplete" | "empty" = "valid"
  await installAdminApiMocks(page, ({ pathname, url }) => {
    if (pathname === "/api/user/search") {
      if (response === "failed") return { status: 503, message: "Search unavailable" }
      if (response === "incomplete") return { data: { candidates: [candidateA] } }
      return { data: { candidates: response === "empty" ? [] : [candidateA], has_more: false } }
    }
    if (pathname === "/api/mall/orders") { requests.push(url.searchParams); return { data: listData } }
    return undefined
  })
  await page.goto("/orders")
  const input = page.getByPlaceholder("Enter email, name or candidate ID")
  await input.fill(candidateA.email)
  await input.press("Enter")
  await expect.poll(() => requests.at(-1)?.get("candidate_ulid")).toBe(candidateA.candidate_ulid)
  const count = requests.length
  for (const mode of ["failed", "incomplete", "empty"] as const) {
    response = mode
    await input.fill(mode)
    await input.press("Enter")
    await expect(page.getByTestId("candidate-search").getByText(mode === "empty" ? "No matching candidates. Check the email or name." : "Candidate search failed or returned incomplete information. Please retry.", { exact: false })).toBeVisible()
    if (mode === "failed") await expect(page.locator('[data-sonner-toast][data-type="error"]').last()).toContainText('Reason: “Search unavailable”')
    expect(requests).toHaveLength(count)
  }
  response = "failed"
  await input.fill(directID)
  await input.press("Enter")
  await expect.poll(() => requests.at(-1)?.get("candidate_ulid")).toBe(directID)
})

test("a delayed name lookup cannot replace a newer email selection", async ({ page }) => {
  await seedAuthenticatedAdmin(page, "en")
  const requests: URLSearchParams[] = []
  await installAdminApiMocks(page, ({ pathname, url }) => {
    if (pathname === "/api/user/search") {
      return url.searchParams.get("q") === "slow"
        ? { delayMs: 800, data: { candidates: [candidateB], has_more: false } }
        : { data: { candidates: [candidateA], has_more: false } }
    }
    if (pathname === "/api/mall/orders") { requests.push(url.searchParams); return { data: listData } }
    return undefined
  })
  await page.goto("/orders")
  const input = page.getByPlaceholder("Enter email, name or candidate ID")
  const slowResponse = page.waitForResponse((response) => new URL(response.url()).searchParams.get("q") === "slow")
  await input.fill("slow")
  await input.press("Enter")
  await input.fill(candidateA.email)
  await input.press("Enter")
  await expect.poll(() => requests.at(-1)?.get("candidate_ulid")).toBe(candidateA.candidate_ulid)
  await slowResponse
  await expect(input).toHaveValue(/alex\.a@example\.test/)
  expect(requests.filter((params) => params.get("candidate_ulid") === candidateB.candidate_ulid)).toHaveLength(0)
})
