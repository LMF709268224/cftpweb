import { expect, test } from "@playwright/test"
import { apiErrorMessage, apiErrorResponse, ApiErrorCodes } from "./support/api-errors"
import { candidateUser, installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"

for (const language of ["zh", "en"] as const) {
  for (const knownCode of [false, true]) {
    test(`profile errors preserve ${knownCode ? "mapped code" : "unmapped service error"} in ${language} for 20 seconds`, async ({ page }) => {
      await seedAuthenticatedCandidate(page)
      await page.clock.install()
      const code = knownCode ? ApiErrorCodes.CASDOOR_ID_LAST4_REQUIRED : ApiErrorCodes.CASDOOR_UNMAPPED
      const reason = apiErrorMessage(code, language)
      await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/user/me") return { data: { ...candidateUser, language } }
        if (pathname === "/api/user/profile" && method === "PUT") {
          return apiErrorResponse(knownCode ? 400 : 500, code, language)
        }
        return undefined
      })
      await page.goto("/settings")
      await expect(page.getByRole("combobox", { name: /^\* (国家|Country)$/ })).toHaveValue("SG")
      const firstName = page.getByLabel(language === "zh" ? "* 名 (First Name)" : "* First Name", { exact: true })
      await firstName.fill("Changed")
      await page.locator("form.settings-form").first().getByRole("button", { name: language === "zh" ? "保存更改" : "Save Changes" }).click()
      const text = reason
      const toast = page.locator('[data-sonner-toast][data-type="error"]')
      await expect(toast).toHaveCount(1)
      await expect(toast).toContainText(text)
      await expect(toast).toContainText(String(code))
      await expect(toast.locator("script")).toHaveCount(0)
      await expect(firstName).toHaveValue("Changed")
      await page.mouse.move(0, 0)
      await page.clock.fastForward(19_000)
      await expect(toast).toBeVisible()
      await page.clock.fastForward(2_000)
      await expect(toast).toHaveCount(0)
    })
  }
}
