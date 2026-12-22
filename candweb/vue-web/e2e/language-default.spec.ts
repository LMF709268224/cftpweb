import { expect, test } from "@playwright/test"
import { installCandidateApiMocks } from "./support/candidate"

for (const [locale, expected] of [["zh-CN", "zh-CN"], ["zh-TW", "zh-CN"], ["en-US", "en"], ["de-DE", "en"]]) {
  test(`default language follows ${locale} and API headers agree`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ locale, baseURL })
    try {
      const page = await context.newPage()
      await installCandidateApiMocks(page)
      await page.goto("/")
      await expect(page.locator("html")).toHaveAttribute("lang", expected)
      const request = page.waitForRequest("**/api/e2e-language")
      await page.evaluate(async () => {
        const modulePath = "/src/lib/apiClient.ts"
        const { apiClient } = await import(modulePath)
        await apiClient("/api/e2e-language")
      })
      expect((await request).headers()["accept-language"]).toBe(expected === "en" ? "en-US" : "zh-CN")
    } finally {
      await context.close()
    }
  })
}

test("an explicit language preference is retained over the system default", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ locale: "en-US", baseURL })
  try {
    const page = await context.newPage()
    await page.addInitScript(() => localStorage.setItem("app_lang", "zh"))
    await installCandidateApiMocks(page)
    await page.goto("/")
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN")
  } finally {
    await context.close()
  }
})
