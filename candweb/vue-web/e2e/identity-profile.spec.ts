import { expect, test, type Page } from "@playwright/test"
import { apiErrorMessage, apiErrorResponse, ApiErrorCodes } from "./support/api-errors"
import { candidateUser, installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"
import { isIDCardLast4 } from "../src/lib/identityDocument"

test.beforeEach(async ({ page }) => {
  await seedAuthenticatedCandidate(page)
})

async function openProfile(page: Page) {
  await page.goto("/settings")
  await expect(page.getByRole("combobox", { name: /^\* (国家|Country)$/ })).toHaveValue("SG")
}

test("identity suffix validation rejects line endings and non-string values", () => {
  for (const value of ["123X\n", "123X\r\n", "123X ", " 123X", 1234, null, undefined]) {
    expect(isIDCardLast4(value)).toBe(false)
  }
})

test("identity dropdown uses fixed codes across languages and preserves leading zeroes after save", async ({ page }) => {
  const profile = { ...candidateUser, language: "en", id_card_type: "passport", id_card_last4: "9876" }
  const writes: Record<string, unknown>[] = []
  await installCandidateApiMocks(page, ({ pathname, method, body }) => {
    if (pathname === "/api/user/me") return { data: profile }
    if (pathname === "/api/user/profile" && method === "PUT") {
      const update = body as Record<string, string>
      writes.push(update)
      profile.id_card_type = update.id_card_type!
      profile.id_card_last4 = update.id_card_last4!
      return { data: { success: true } }
    }
    return undefined
  })
  await openProfile(page)
  const type = page.getByTestId("settings-identity-type")
  const last4 = page.getByTestId("settings-id-card-last4")
  await expect(type).toHaveValue("passport")
  await expect(type).toHaveJSProperty("tagName", "SELECT")
  await expect(type.locator("option")).toHaveText(["Select identity type", "Passport", "ID card"])
  expect(await type.locator("option").evaluateAll((options: HTMLOptionElement[]) => options.map((option) => option.value))).toEqual(["", "passport", "id_card"])
  await page.getByLabel("Language preference").selectOption("zh")
  await expect(type.locator("option")).toHaveText(["请选择证件类型", "护照", "身份证"])
  await expect(type).toHaveValue("passport")
  await type.selectOption("id_card")
  await last4.fill("0123")
  await page.locator("form.settings-form").first().getByRole("button", { name: "保存更改" }).click()
  await expect(page.getByText("个人资料修改成功", { exact: true })).toBeVisible()
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ id_card_type: "id_card", id_card_last4: "0123" })
  expect(writes[0]).not.toHaveProperty("idCard")
  await page.reload()
  await expect(type).toHaveValue("id_card")
  await expect(last4).toHaveValue("0123")
})

test("identity suffix rejects punctuation, non-ASCII characters and short values before saving", async ({ page }) => {
  let writes = 0
  await installCandidateApiMocks(page, ({ pathname, method }) => {
    if (pathname === "/api/user/me") return { data: { ...candidateUser, id_card_type: "passport", id_card_last4: "0123" } }
    if (pathname === "/api/user/profile" && method === "PUT") {
      writes += 1
      return { data: { success: true } }
    }
    return undefined
  })
  await openProfile(page)
  const last4 = page.getByTestId("settings-id-card-last4")
  await expect(last4).toHaveValue("0123")
  await expect(last4).toHaveAttribute("inputmode", "text")
  await expect(last4).toHaveAttribute("maxlength", "4")
  for (const invalid of ["12-A", "12 A", "１２３４", "ＡＢＣＤ", "12éX", "12X"]) {
    await last4.fill(invalid)
    await page.locator("form.settings-form").first().getByRole("button", { name: "保存更改" }).click()
    await expect(page.getByText("证件号码后四位必须为 4 位英文字母或数字。", { exact: true }).last()).toBeVisible()
  }
  expect(writes).toBe(0)
})

for (const [kind, suffix] of [["passport", "006H"], ["id_card", "123X"], ["passport", "0a7X"], ["id_card", "aBcD"]] as const) {
  test(`identity ${kind} preserves suffix ${suffix} after saving and reloading`, async ({ page }) => {
    const profile = { ...candidateUser, id_card_type: "", id_card_last4: "" }
    const writes: Record<string, unknown>[] = []
    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
      if (pathname === "/api/user/me") return { data: profile }
      if (pathname === "/api/user/profile" && method === "PUT") {
        const update = body as Record<string, string>
        writes.push(update)
        profile.id_card_type = update.id_card_type!
        profile.id_card_last4 = update.id_card_last4!
        return { data: { success: true } }
      }
      return undefined
    })
    await openProfile(page)
    const last4 = page.getByTestId("settings-id-card-last4")
    await expect(last4).toBeEnabled()
    await page.getByTestId("settings-identity-type").selectOption(kind)
    await last4.fill(suffix)
    await page.locator("form.settings-form").first().getByRole("button", { name: "保存更改" }).click()
    await expect(page.getByText("个人资料修改成功", { exact: true })).toBeVisible()
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ id_card_type: kind, id_card_last4: suffix })
    await page.reload()
    await expect(last4).toHaveValue(suffix)
  })
}

for (const scenario of [
  { name: "empty historical values", identity: { id_card_type: "", id_card_last4: "" } },
  { name: "unchanged legacy values", identity: { id_card_type: "Legacy document", id_card_last4: "12AB" } },
  { name: "unavailable fields", identity: {} },
]) {
  test(`profile saves other details without inventing or resubmitting ${scenario.name}`, async ({ page }) => {
    const writes: Record<string, unknown>[] = []
    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
      if (pathname === "/api/user/me") return { data: { ...candidateUser, ...scenario.identity } }
      if (pathname === "/api/user/profile" && method === "PUT") {
        writes.push(body as Record<string, unknown>)
        return { data: { success: true } }
      }
      return undefined
    })
    await openProfile(page)
    const type = page.getByTestId("settings-identity-type")
    const last4 = page.getByTestId("settings-id-card-last4")
    await expect(page.getByLabel("* 名 (First Name)", { exact: true })).toHaveValue(candidateUser.first_name)
    if (scenario.identity.id_card_type === undefined) {
      await expect(type).toBeDisabled()
      await expect(last4).toBeDisabled()
      await expect(page.getByText("证件信息暂不可用，请刷新后重试。")).toHaveCount(2)
    } else {
      await expect(type).toBeEnabled()
      await expect(type).toHaveValue(scenario.identity.id_card_type)
      await expect(last4).toHaveValue(scenario.identity.id_card_last4!)
    }
    await page.getByLabel("* 名 (First Name)", { exact: true }).fill("Updated")
    await page.locator("form.settings-form").first().getByRole("button", { name: "保存更改" }).click()
    await expect(page.getByText("个人资料修改成功", { exact: true })).toBeVisible()
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ first_name: "Updated" })
    expect(writes[0]).not.toHaveProperty("id_card_type")
    expect(writes[0]).not.toHaveProperty("id_card_last4")
  })
}

test("identity form keeps edits and displays Casdoor application validation errors", async ({ page }) => {
  const writes: unknown[] = []
  await installCandidateApiMocks(page, ({ pathname, method, body }) => {
    if (pathname === "/api/user/me") return { data: { ...candidateUser, id_card_type: "passport", id_card_last4: "0123" } }
    if (pathname === "/api/user/profile" && method === "PUT") {
      writes.push(body)
      return apiErrorResponse(400, ApiErrorCodes.CASDOOR_ID_LAST4_REQUIRED)
    }
    return undefined
  })
  await openProfile(page)
  const last4 = page.getByTestId("settings-id-card-last4")
  await expect(last4).toHaveValue("0123")
  await last4.fill("")
  await page.locator("form.settings-form").first().getByRole("button", { name: "保存更改" }).click()
  await expect(page.getByText(apiErrorMessage(ApiErrorCodes.CASDOOR_ID_LAST4_REQUIRED), { exact: true })).toBeVisible()
  expect(writes[0]).toMatchObject({ id_card_last4: "" })
  await expect(last4).toHaveValue("")
  await expect(page.getByText("个人资料修改成功", { exact: true })).toHaveCount(0)
})

test("identity save does not report success when readback disagrees", async ({ page }) => {
  await installCandidateApiMocks(page, ({ pathname, method }) => {
    if (pathname === "/api/user/me") return { data: { ...candidateUser, id_card_type: "passport", id_card_last4: "0123" } }
    if (pathname === "/api/user/profile" && method === "PUT") return { data: { success: true } }
    return undefined
  })
  await openProfile(page)
  await expect(page.getByTestId("settings-identity-type")).toHaveValue("passport")
  await page.getByTestId("settings-identity-type").selectOption("id_card")
  await page.locator("form.settings-form").first().getByRole("button", { name: "保存更改" }).click()
  await expect(page.getByText("暂时无法确认保存后的证件信息，请刷新个人资料检查。", { exact: true })).toBeVisible()
  await expect(page.getByTestId("settings-identity-type")).toHaveValue("passport")
  await expect(page.getByText("个人资料修改成功", { exact: true })).toHaveCount(0)
})
