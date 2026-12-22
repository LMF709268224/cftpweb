import { expect, test } from "@playwright/test"
import { candidateUser, installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"

for (const language of ["zh", "en"] as const) {
  for (const knownCode of [false, true]) {
    test(`profile errors preserve ${knownCode ? "mapped code" : "unmapped service error"} in ${language} for 20 seconds`, async ({ page }) => {
      await seedAuthenticatedCandidate(page)
      await page.clock.install()
      const reason = knownCode
        ? (language === "zh" ? "证件号码后四位不能为空。" : "Last 4 digits of ID cannot be empty.")
        : (language === "zh" ? "身份管理服务返回了尚未登记的错误。请联系支持人员并提供错误编号和请求编号。" : "Identity service returned an unrecognized error. Please contact support with the error code and request ID.")
      await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/user/me") return { data: { ...candidateUser, language } }
        if (pathname === "/api/user/profile" && method === "PUT") {
          return { status: knownCode ? 400 : 500, errorCode: knownCode ? 120113 : 120000, message: reason }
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
      await expect(toast).toContainText(knownCode ? "120113" : "120000")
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
