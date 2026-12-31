import { expect, test } from "@playwright/test"
import { apiErrorResponse, ApiErrorCodes } from "./support/api-errors"
import { candidateUser, installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"

for (const lang of ["en", "zh"] as const) {
  test(`password visibility, policy and specific rejection (${lang})`, async ({ page }) => {
    let submitted = 0
    await seedAuthenticatedCandidate(page)
    await installCandidateApiMocks(page, ({ pathname }) => {
      if (pathname === "/api/user/me") return { data: { ...candidateUser, language: lang } }
      if (pathname === "/api/public/config/organization") return { data: { country_codes: ["SG"], password_options: ["AtLeast8", "Aa123"] } }
      if (pathname === "/api/user/password") {
        submitted++
        return apiErrorResponse(400, ApiErrorCodes.CASDOOR_PASSWORD_LETTER_DIGIT_REQUIRED, lang)
      }
      return undefined
    })
    await page.goto("/settings?tab=account")
    const form = page.locator("form").filter({ has: page.locator("#settings-oldPassword") })
    await expect(page.locator("#password-requirements")).toContainText(lang === "en" ? "uppercase letter" : "大写英文字母")
    await expect(page.locator("#password-requirements")).not.toContainText(lang === "en" ? "punctuation" : "标点符号")
    for (const key of ["oldPassword", "newPassword", "confirmPassword"]) {
      const input = page.locator(`#settings-${key}`)
      await input.fill("private123")
      await expect(input).toHaveAttribute("type", "password")
      const toggle = page.locator(`button[aria-controls="settings-${key}"]`)
      await toggle.click()
      await expect(input).toHaveAttribute("type", "text")
      await toggle.click()
      await expect(input).toHaveAttribute("type", "password")
    }
    expect(submitted).toBe(0)
    await page.locator("#settings-confirmPassword").fill("different123")
    await form.locator('button:not([type="button"])').click()
    await expect(page.getByText(lang === "en" ? "The new passwords you entered do not match." : "两次输入的新密码不一致", { exact: true })).toBeVisible()
    expect(submitted).toBe(0)
    await page.locator("#settings-confirmPassword").fill("private123")
    await form.locator('button:not([type="button"])').click()
    await expect.poll(() => submitted).toBe(1)
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: lang === "en" ? "Add the missing characters" : "请补齐后重试" })).toBeVisible()
  })
}

for (const options of [undefined, [], ["FutureRule"]]) {
  test(`password rules distinguish unavailable from empty (${JSON.stringify(options)})`, async ({ page }) => {
    await seedAuthenticatedCandidate(page)
    await installCandidateApiMocks(page, ({ pathname }) => {
      if (pathname === "/api/user/me") return { data: { ...candidateUser, language: "en" } }
      if (pathname === "/api/public/config/organization") return { data: { country_codes: ["SG"], password_options: options } }
      return undefined
    })
    await page.goto("/settings?tab=account")
    await expect(page.locator("#settings-oldPassword")).toBeVisible()
    const notice = page.getByText("The full password requirements could not be loaded.", { exact: false })
    if (options?.length === 0) await expect(notice).toHaveCount(0)
    else await expect(notice).toBeVisible()
    await expect(page.locator("#password-requirements li")).toHaveCount(0)
  })
}
