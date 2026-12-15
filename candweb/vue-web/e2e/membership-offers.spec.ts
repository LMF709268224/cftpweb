import { expect, test, type Page } from "@playwright/test"
import { installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"

const membershipOffer = {
  bundle_id: "membership-affiliate",
  membership_id: "plan-affiliate",
  is_membership_bundle: true,
  is_pipeline_bundle: false,
  bundle_item_types: ["membership"],
  is_current: true,
  status: "Active",
  name: "Affiliate Membership",
  description: "Affiliate membership subscription",
  display_amount_min: 4900,
  display_amount_max: 4900,
  display_currency: "USD",
  eligibility: { can_purchase: true, blockers: [] },
  purchase_state: { eligibility: { can_purchase: true, blockers: [] } },
}
const certificationOffer = {
  bundle_id: "certification-cfta", pipeline_id: "pipeline-cfta",
  is_membership_bundle: false, is_pipeline_bundle: true,
  name: "CFtA Certification", description: "Certification programme", category_tips: "Certification",
  eligibility: { can_purchase: true, blockers: [] },
}

function catalogPage(bundles: unknown[], page = 1) {
  return {
    bundles: bundles.slice((page - 1) * 100, page * 100),
    total: bundles.length, page, page_size: 100, total_pages: Math.ceil(bundles.length / 100),
  }
}

async function installOffersMocks(page: Page) {
  await installCandidateApiMocks(page, ({ pathname, url }) => {
    if (pathname === "/api/mall/bundles") return { data: catalogPage([certificationOffer, membershipOffer], Number(url.searchParams.get("page") || 1)) }
    if (pathname === `/api/mall/bundles/${membershipOffer.bundle_id}`) return { data: membershipOffer }
    if (pathname === `/api/mall/bundles/${membershipOffer.bundle_id}/pricing-detail`) return { data: { bundle: membershipOffer } }
    if (pathname === "/api/membership/plans") return { data: { memberships: [{ membership_ulid: "plan-affiliate", name: "Affiliate", tier_level: 1 }] } }
    if (pathname === "/api/membership/history") return { data: { memberships: [], total: 0, total_pages: 0, has_more: false, next_cursor: "", prev_cursor: "" } }
    return undefined
  })
}

test("membership offers stay in membership navigation across entry, search, refresh and return", async ({ page }, testInfo) => {
  await seedAuthenticatedCandidate(page)
  await installOffersMocks(page)
  await page.goto("/membership")
  await page.getByRole("link", { name: "加入 Affiliate 会员" }).click()
  await expect(page).toHaveURL(/\/membership\/offers$/)
  const membershipCard = page.locator(`[data-bundle-id="${membershipOffer.bundle_id}"]`)
  const certificationCard = page.locator(`[data-bundle-id="${certificationOffer.bundle_id}"]`)
  const membershipNav = page.locator('aside nav a[href="/membership"]').last()
  const certificationNav = page.locator('aside nav a[href="/certifications"]').last()
  await expect(membershipCard).toBeVisible()
  await expect(certificationCard).toHaveCount(0)
  await expect(membershipNav).toHaveClass(/bg-sidebar-accent/)
  await expect(certificationNav).not.toHaveClass(/bg-sidebar-accent/)
  await expect(page.locator(".page-panel > header")).toHaveText("会员资格")
  await expect(page.locator(".courses-category-filter")).toHaveCount(0)
  await page.getByRole("textbox", { name: "搜索..." }).fill("does-not-match")
  await expect(page.getByText("没有匹配的内容", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "清空搜索" }).click()
  await expect(membershipCard).toBeVisible()
  await expect(certificationCard).toHaveCount(0)
  await page.getByRole("link", { name: "返回会员资格" }).click()
  await page.getByRole("button", { name: "比较会员方案" }).click()
  await page.locator(".membership-level-card").getByRole("link", { name: "立即加入" }).click()
  await expect(membershipCard).toBeVisible()
  await certificationNav.click()
  await expect(page).toHaveURL(/\/certifications$/)
  await expect(certificationCard).toBeVisible()
  await expect(membershipCard).toHaveCount(0)
  await membershipNav.click()
  await page.getByTestId("membership-offers-link").click()
  await expect(membershipCard).toBeVisible()
  await page.reload()
  await expect(membershipCard).toBeVisible()
  await page.goto("/membership/offers?category=Course")
  await expect(membershipCard).toBeVisible()
  await expect(certificationCard).toHaveCount(0)
  await page.getByRole("button", { name: "中文 / EN" }).click()
  await expect(page.getByRole("heading", { name: "Membership offers" })).toBeVisible()
  await expect(page.locator(".page-panel > header")).toHaveText("Membership")
  await expect(page.locator(".courses-category-filter")).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath("membership-offers-desktop.png"), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(membershipCard).toBeVisible()
  await expect(page.getByRole("link", { name: "Back to Membership", exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath("membership-offers-mobile.png"), fullPage: true })
})

test("membership offer continues into the existing checkout and browser back restores offers", async ({ page }) => {
  await seedAuthenticatedCandidate(page)
  await installOffersMocks(page)
  await page.goto("/membership/offers")
  await page.locator(`[data-bundle-id="${membershipOffer.bundle_id}"]`).click()
  await expect(page).toHaveURL(`/checkout/${membershipOffer.bundle_id}`)
  await page.goBack()
  await expect(page).toHaveURL(/\/membership\/offers$/)
  await expect(page.locator(`[data-bundle-id="${membershipOffer.bundle_id}"]`)).toBeVisible()
})

test("membership offers include products after the first catalog page", async ({ page }) => {
  await seedAuthenticatedCandidate(page)
  const bundles = [
    ...Array.from({ length: 100 }, (_, index) => ({ ...certificationOffer, bundle_id: `certification-${index}` })),
    membershipOffer,
  ]
  const pages: number[] = []
  await installCandidateApiMocks(page, ({ pathname, url }) => {
    if (pathname !== "/api/mall/bundles") return undefined
    const requestedPage = Number(url.searchParams.get("page"))
    pages.push(requestedPage)
    return { data: catalogPage(bundles, requestedPage) }
  })
  await page.goto("/membership/offers")
  await expect(page.locator("[data-bundle-id]")).toHaveCount(1)
  await expect(page.locator(`[data-bundle-id="${membershipOffer.bundle_id}"]`)).toBeVisible()
  expect(pages).toEqual([1, 2])
})

for (const invalid of [
  { name: "missing pagination", data: { bundles: [] } },
  { name: "incomplete page", data: { ...catalogPage([membershipOffer]), bundles: [] } },
  { name: "missing membership classification", data: catalogPage([{ ...membershipOffer, is_membership_bundle: undefined }]) },
]) {
  test(`membership offers show an error for ${invalid.name} and can retry`, async ({ page }) => {
    await seedAuthenticatedCandidate(page)
    let complete = false
    await installCandidateApiMocks(page, ({ pathname }) => {
      if (pathname === "/api/mall/bundles") return { data: complete ? catalogPage([]) : invalid.data }
      return undefined
    })
    await page.goto("/membership/offers")
    await expect(page.getByText("会员商品加载失败", { exact: true })).toBeVisible()
    await expect(page.getByText("暂无会员商品", { exact: true })).toHaveCount(0)
    complete = true
    await page.getByRole("button", { name: "重新加载" }).click()
    await expect(page.getByText("暂无会员商品", { exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "清空搜索" })).toHaveCount(0)
  })
}

test("guest membership join remembers the membership offers destination", async ({ page }) => {
  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/membership/plans") return { data: { memberships: [{ membership_ulid: "plan-affiliate", name: "Affiliate", tier_level: 1 }] } }
    if (pathname === "/api/mall/bundles") return { data: catalogPage([membershipOffer]) }
    if (pathname === "/api/auth/login-url") return { data: { url: "http://127.0.0.1:4173/mock-casdoor-login" } }
    return undefined
  })
  await page.route("**/mock-casdoor-login", (route) => route.fulfill({ contentType: "text/html", body: "<p>Mock login</p>" }))
  await page.goto("/membership")
  await page.locator(".membership-level-card").getByRole("button", { name: "立即加入" }).click()
  await expect(page).toHaveURL(/\/mock-casdoor-login$/)
  expect(await page.evaluate(() => sessionStorage.getItem("post_login_redirect"))).toBe("/membership/offers")
})
