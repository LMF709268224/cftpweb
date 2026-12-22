import { expect, test } from "@playwright/test"
import { candidateUser, installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"
import { apiErrorMessage, apiErrorResponse, ApiErrorCodes } from "./support/api-errors"

for (const action of ["back", "submit"] as const) {
  test(`exam ${action} saves profile before leaving, and failed saves can be retried`, async ({ page }) => {
    await seedAuthenticatedCandidate(page)
    let profile: Record<string, any> = { ...candidateUser, id_card_type: "passport", id_card_last4: "0123" }
    const calls: string[] = []
    let rejectSave = true
    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
      if (pathname === "/api/user/me") return { data: profile }
      if (pathname === "/api/user/profile" && method === "PUT") {
        calls.push("profile")
        if (rejectSave) return apiErrorResponse(409, ApiErrorCodes.PHONE_ALREADY_IN_USE)
        const update = body as Record<string, any>
        profile = { ...profile, ...update, address_text: update.address }
        return { data: { code: 0, msg: "success" } }
      }
      if (pathname === "/api/exams/units/unit-save/signup" && method === "POST") {
        calls.push("signup")
        expect(body).toMatchObject({ first_name: "Edited", address: "Updated address" })
        return { data: { success: true } }
      }
      return undefined
    })
    await page.goto("/exams/signup?unitId=unit-save&returnTo=%2Fexams")
    await expect(page.getByTestId("exam-signup-country")).toHaveValue("SG")
    await page.getByTestId("exam-signup-first-name").fill("Edited")
    await page.getByTestId("exam-signup-address").fill("Updated address")
    const suffix = action === "submit" ? "0aB2" : "0042"
    await expect(page.getByTestId("registration-id-last4")).toHaveAttribute("inputmode", "text")
    await page.getByTestId("registration-id-last4").fill(suffix)
    await page.getByTestId(`exam-signup-${action}`).click()
    await expect(page.getByText(apiErrorMessage(ApiErrorCodes.PHONE_ALREADY_IN_USE))).toBeVisible()
    await expect(page.getByTestId("exam-signup-first-name")).toHaveValue("Edited")
    expect(calls).toEqual(["profile"])
    rejectSave = false
    await page.getByTestId(`exam-signup-${action}`).click()
    await expect(page).toHaveURL(/\/exams$/)
    expect(calls).toEqual(action === "submit" ? ["profile", "profile", "signup"] : ["profile", "profile"])
    expect(profile.id_card_last4).toBe(suffix)
  })
}
