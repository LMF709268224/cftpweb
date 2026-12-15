import { expect, test, type Page } from "@playwright/test"
import { ApiError } from "../src/lib/apiClient"
import { apiErrorMessage } from "../src/lib/apiErrorMessage"
import { setAdminLanguage } from "../src/lib/language"
import { installAdminApiMocks, seedAuthenticatedAdmin } from "./support/admin"

test("known error codes have Chinese and English messages", () => {
  const error = new ApiError("FORBIDDEN", 403, { error_code: "FORBIDDEN" })
  setAdminLanguage("zh")
  expect(apiErrorMessage(error, "保存失败")).toBe("保存失败\n当前账号没有权限执行此操作。")
  setAdminLanguage("en")
  expect(apiErrorMessage(error, "Save failed")).toBe("Save failed\nYour account does not have permission to perform this action.")
})

test("generic error codes retain the complete specific reason without guessing from keywords", () => {
  setAdminLanguage("zh")
  const reason = 'thumbnail_object_key is invalid: checksum mismatch on S3: expected "abc", got "def"'
  const error = new ApiError(reason, 400, { error_code: "INVALID_REQUEST", message: reason })
  const message = apiErrorMessage(error, "保存失败")
  expect(message).toContain(`具体原因：“${reason}”`)
  expect(message).not.toContain("缺少封面")
  expect(message).not.toContain("封面 Object Key 或")
})

test("string-only and unknown-code errors preserve their original reason", () => {
  setAdminLanguage("en")
  const reason = 'file "Quarterly report" is invalid or missing in S3: checksum mismatch'
  expect(apiErrorMessage(reason, "Publish failed")).toBe(`Publish failed\nReason: “${reason}”`)
  const error = new ApiError(reason, 409, { error_code: "NEW_SERVICE_ERROR", message: reason })
  expect(apiErrorMessage(error, "Publish failed")).toBe(`Publish failed\nError code: NEW_SERVICE_ERROR\nReason: “${reason}”`)
  expect(apiErrorMessage(new ApiError("toString", 400, { error_code: "toString" }), "Save failed")).toBe("Save failed\nError code: toString")
})

test("missing reasons are explicit and non-JSON response text is not truncated", () => {
  setAdminLanguage("zh")
  expect(apiErrorMessage(null, "加载失败")).toContain("未收到具体错误原因")
  const reason = "详细原因".repeat(200)
  expect(apiErrorMessage(new ApiError(reason.slice(0, 500), 400, reason), "保存失败")).toContain(reason)
})

const pack = {
  pack_id: "pack-1", title: "Error feedback pack", description: "Reports",
  respath: "/resources/reports", category: "member", icon: "book",
  status: "Draft", version: 3,
  thumbnail_object_key: "resource-packs/pack-1/thumbnail/cover.png",
  thumbnail_file_hash: "a".repeat(64),
}
const reason = "thumbnail_object_key is invalid: file hash must be exactly 64 hex characters"

async function openPackEditor(page: Page, lang: "zh" | "en" = "zh") {
  await seedAuthenticatedAdmin(page, lang)
  await installAdminApiMocks(page, ({ method, pathname }) => {
    if (method === "GET" && pathname === "/api/lms/resource-packs") return { data: { packs: [pack], total: 1, has_more: false, next_cursor: "" } }
    if (method === "GET" && pathname === "/api/lms/resource-packs/pack-1") return { data: pack }
    if (method === "PUT" && pathname === "/api/lms/resource-packs/pack-1") return { status: 400, errorCode: "INVALID_REQUEST", message: reason }
    if (method === "POST" && pathname === "/api/lms/resource-packs/pack-1/publish") return { status: 409, errorCode: "PRECONDITION_FAILED", message: "thumbnail hash must be a 64 hex character string" }
    return undefined
  })
  await page.goto("/resource-packs")
  await page.getByRole("button", { name: lang === "zh" ? "编辑" : "Edit", exact: true }).click()
  await expect(page.getByPlaceholder(lang === "zh" ? "资源包标题" : "Resource pack title")).toHaveValue(pack.title)
}

for (const lang of ["zh", "en"] as const) {
  test(`resource pack save errors keep their specific reason in ${lang}`, async ({ page }) => {
    await openPackEditor(page, lang)
    await page.getByRole("button", { name: lang === "zh" ? "保存资源包" : "Save Resource Pack", exact: true }).click()
    const notification = page.locator('[data-sonner-toast][data-type="error"]')
    await expect(notification).toContainText(`${lang === "zh" ? "具体原因：" : "Reason: "}“${reason}”`)
    await expect(page.getByRole("heading", { name: lang === "zh" ? "编辑资源包" : "Edit Resource Pack" })).toBeVisible()
    await expect(notification.locator("[data-close-button]")).toBeVisible()
    await notification.locator("[data-close-button]").click()
    await expect(notification).toHaveCount(0)
  })
}

test("error toasts remain readable for 20 seconds", async ({ page }) => {
  await page.clock.install()
  await openPackEditor(page)
  await page.getByRole("button", { name: "保存资源包", exact: true }).click()
  const notification = page.locator('[data-sonner-toast][data-type="error"]')
  await expect(notification).toContainText(reason)
  await page.mouse.move(0, 700)
  await page.clock.fastForward(19_000)
  await expect(notification).toBeVisible()
  await page.clock.fastForward(2_000)
  await expect(notification).toHaveCount(0)
})

test("publish preconditions are not misreported as duplicates or missing thumbnails", async ({ page }) => {
  await openPackEditor(page)
  await page.getByRole("button", { name: "关闭", exact: true }).click()
  await page.getByRole("button", { name: "上架", exact: true }).click()
  const notification = page.locator('[data-sonner-toast][data-type="error"]')
  await expect(notification).toContainText("具体原因：“thumbnail hash must be a 64 hex character string”")
  await expect(notification).not.toContainText("该资源包已存在")
  await expect(notification).not.toContainText("填写封面文件路径或封面文件校验值")
})

test("upload network errors use the same reason format", async ({ page }) => {
  await openPackEditor(page)
  await page.route("**/api/lms/upload-url", (route) => route.abort("failed"))
  await page.locator('input[type="file"]').setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: Buffer.from("image fixture") })
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toContainText("具体原因：“Failed to fetch”")
})

test("other pages preserve server reasons as text", async ({ page }) => {
  await seedAuthenticatedAdmin(page, "en")
  const serverReason = '<script>window.injectedError = true</script> order list unavailable'
  await installAdminApiMocks(page, ({ pathname }) => pathname === "/api/mall/orders"
    ? { status: 503, errorCode: "SERVICE_UNAVAILABLE", message: serverReason }
    : undefined)
  await page.goto("/orders")
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toContainText(`Reason: “${serverReason}”`)
  expect(await page.evaluate(() => "injectedError" in window)).toBe(false)
})
