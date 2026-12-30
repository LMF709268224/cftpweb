import { expect, test } from "@playwright/test"
import { apiErrorMessage, apiErrorResponse, ApiErrorCodes } from "./support/api-errors"
import { candidateUser, installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"

for (const language of ["zh", "en"] as const) {
  for (const suppress of [false, true]) {
    test(`specific API reason survives page catch (${language}, suppressed=${suppress})`, async ({ page }) => {
      await seedAuthenticatedCandidate(page)
      await page.clock.install()
      const code = ApiErrorCodes.PROFILE_LAST_NAME_TOO_LONG
      await installCandidateApiMocks(page, ({ pathname }) => {
        if (pathname === "/api/user/me") return { data: { ...candidateUser, language } }
        if (pathname === "/api/error-feedback-test") return apiErrorResponse(400, code, language)
        return undefined
      })
      await page.goto("/settings")
      await expect(page.getByRole("combobox", { name: /^\* (国家|Country)$/ })).toHaveValue("SG")
      await page.evaluate(async (suppress) => {
        const apiModule = "/src/lib/apiClient.ts"
        const feedbackModule = "/src/lib/errorFeedback.ts"
        const { apiClient } = await import(apiModule)
        const { showRequestError } = await import(feedbackModule)
        try { await apiClient("/api/error-feedback-test", { suppressErrorToast: suppress }) }
        catch (error) {
          showRequestError(error, "GENERIC_FAILURE_MUST_NOT_APPEAR")
          showRequestError(error, "SECOND_GENERIC_FAILURE_MUST_NOT_APPEAR")
        }
      }, suppress)
      const toast = page.locator('[data-sonner-toast][data-type="error"]')
      await expect(toast).toHaveCount(1)
      await expect(toast).toContainText(apiErrorMessage(code, language))
      await expect(toast).toContainText(String(code))
      await expect(page.getByText("GENERIC_FAILURE_MUST_NOT_APPEAR", { exact: true })).toHaveCount(0)
      await page.mouse.move(0, 0)
      await page.clock.fastForward(19_000)
      await expect(toast).toBeVisible()
      await page.clock.fastForward(2_000)
      await expect(toast).toHaveCount(0)
    })
  }

  test(`file upload shows HTTP rejection in ${language}`, async ({ page }) => {
    await seedAuthenticatedCandidate(page)
    await installCandidateApiMocks(page, ({ pathname }) => pathname === "/api/user/me" ? { data: { ...candidateUser, language } } : undefined)
    await page.route("**/test-upload", route => route.fulfill({ status: 403, body: "private storage details" }))
    await page.goto("/settings")
    await expect(page.getByRole("combobox", { name: /^\* (国家|Country)$/ })).toHaveValue("SG")
    const reason = await page.evaluate(async () => {
      const uploadModule = "/src/lib/upload.ts"
      const { uploadWithTimeout } = await import(uploadModule)
      try { await uploadWithTimeout("/test-upload", { method: "PUT", body: "example" }); return "unexpected success" }
      catch (error) { return (error as Error).message }
    })
    expect(reason).toContain("403")
    expect(reason).toContain(language === "zh" ? "文件存储服务拒绝上传" : "File storage rejected the upload")
    expect(reason).not.toContain("private storage details")
  })
}
