import { expect, test, type Page } from "@playwright/test"
import { installCandidateApiMocks, seedAuthenticatedCandidate } from "./support/candidate"

const constraints = [
  { name: "application_form", display_name: "免考申请表", type: 2, is_required: true },
  { name: "transcript", display_name: "成绩单", type: 1, is_required: false },
  { name: "cv", display_name: "简历", type: 8, is_required: false },
]
const pdf = { name: "application.pdf", mimeType: "application/pdf", buffer: Buffer.from("application document") }

async function setup(page: Page, options: { reupload?: boolean; missingFiles?: boolean; constraints?: unknown } = {}) {
  const requests: any[] = []
  let status = options.reupload ? "Reupload" : "PendingUpload"
  let savedFiles: any[] = options.reupload ? [{ file_usage: "application_form", file_name: "existing.pdf", file_type: 2, file_ext: ".pdf", file_hash: "a".repeat(64), file_size: 10, view_url: "https://files.example/existing.pdf" }] : []
  let failUpload = false
  await seedAuthenticatedCandidate(page)
  await page.route("https://uploads.example/**", route => route.fulfill({ status: failUpload ? 500 : 200, body: "" }))
  await installCandidateApiMocks(page, ({ pathname, method, body }) => {
    const application = { app_ulid: "materials-application", cred_def_ulid: "materials-definition", credential_name: "材料测试", status }
    if (pathname === "/api/credentials/definitions") return { data: { definitions: [{
      cred_def_ulid: "materials-definition", name: "材料测试", description: "提交免考材料", respath: "/gcreds/exemption",
      file_constraints: Object.hasOwn(options, "constraints") ? options.constraints : constraints,
      attachments: [{ attachment_id: "template", name: "免考申请表模板", file_name: "form.docx", file_size: 100, download_url: "https://files.example/form.docx" }],
    }] } }
    if (pathname === "/api/credentials/applications") return { data: { applications: [application], total: 1, total_pages: 1, total_label: "1", has_more: false, next_cursor: "", prev_cursor: "" } }
    if (pathname === "/api/credentials/applications/materials-application") return { data: options.missingFiles ? application : { ...application, files: savedFiles } }
    if (pathname === "/api/credentials/upload-url") {
      requests.push({ kind: "upload", body })
      return { data: { upload_url: "https://uploads.example/evidence", file_key: "applications/evidence", signed_headers: {} } }
    }
    if ((pathname === "/api/credentials/submit" && method === "POST") || (pathname === "/api/credentials/update" && method === "PUT")) {
      requests.push({ kind: "submit", method, body })
      const incoming = (body as any).files
      savedFiles = [...savedFiles.filter(file => !incoming.some((item: any) => item.file_usage === file.file_usage)), ...incoming.map((file: any) => ({ ...file, view_url: "https://files.example/submitted" }))]
      status = "Pending"
      return { data: { ...application, status } }
    }
    return undefined
  })
  await page.goto("/credentials?qual_ulids=materials-definition")
  const dialog = page.locator(".credentials-apply-dialog")
  await expect(dialog).toBeVisible()
  return { dialog, requests, failUpload: () => { failUpload = true } }
}

test("材料按类别逐行管理，必填校验、删除和提交后回显", async ({ page }) => {
  const { dialog, requests } = await setup(page)
  const table = dialog.getByTestId("credential-material-table")
  await expect(dialog.getByRole("link", { name: "预览模板" })).toHaveCount(0)
  await expect(table.getByRole("combobox")).toHaveCount(0)
  await expect(table.locator("tbody tr[data-material-usage]")).toHaveCount(3)
  await expect(table.getByRole("button", { name: "选择文件", exact: true })).toHaveCount(3)
  const applicationRow = table.locator('[data-material-usage="application_form"]')
  await expect(applicationRow).toContainText("必填")
  await expect(table.locator('[data-material-usage="transcript"]')).toContainText("选填")
  const chooseFile = applicationRow.getByRole("button", { name: "选择文件", exact: true })
  await expect(chooseFile).toHaveCSS("border-top-left-radius", "6px")
  const chooser = page.waitForEvent("filechooser")
  await chooseFile.click()
  await (await chooser).setFiles(pdf)
  await expect(table.locator('[data-material-usage="application_form"]')).toContainText(pdf.name)
  await expect(applicationRow.getByRole("button", { name: "更换", exact: true })).toBeVisible()
  await table.locator('[id="file-transcript"]').setInputFiles({ name: "transcript.jpg", mimeType: "image/jpeg", buffer: Buffer.from("image") })
  await expect(table.locator("tbody tr[data-material-usage]")).toHaveCount(3)
  await table.locator('[data-material-usage="application_form"]').getByRole("button", { name: "删除", exact: true }).click()
  await expect(chooseFile).toBeVisible()
  await dialog.getByRole("button", { name: "提交审核", exact: true }).click()
  await expect(page.getByText("请先上传所有必填证明材料后再提交", { exact: true })).toBeVisible()
  expect(requests.filter(item => item.kind === "submit")).toHaveLength(0)
  await table.locator('[id="file-application_form"]').setInputFiles(pdf)
  await expect(table.locator('[data-material-usage="application_form"]')).toContainText(pdf.name)
  await dialog.getByRole("button", { name: "提交审核", exact: true }).click()
  await expect.poll(() => requests.filter(item => item.kind === "submit").length).toBe(1)
  const submission = requests.find(item => item.kind === "submit")
  expect(submission.body.app_ulid).toBe("materials-application")
  expect(requests.filter(item => item.kind === "upload").every(item => item.body.app_ulid === "materials-application")).toBe(true)
  expect(submission.body.files).toHaveLength(2)
  expect(submission.body.files).toEqual(expect.arrayContaining([
    expect.objectContaining({ file_usage: "application_form", file_type: 2 }),
    expect.objectContaining({ file_usage: "transcript", file_type: 1 }),
  ]))
  await expect(page.getByRole("dialog").getByText(pdf.name, { exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole("button", { name: "查看详情", exact: true }).first().click()
  await expect(page.getByRole("dialog").getByText(pdf.name, { exact: true })).toBeVisible()
})

test("格式按类别校验，Word 提供下载，替换失败保留当前列表", async ({ page }) => {
  const { dialog, requests, failUpload } = await setup(page)
  await dialog.locator('[id="file-application_form"]').setInputFiles({ name: "wrong.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("word") })
  await expect(page.getByText("不支持的文件格式，仅支持 PDF", { exact: true })).toBeVisible()
  expect(requests).toHaveLength(0)
  await dialog.locator('[id="file-cv"]').setInputFiles({ name: "cv.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("cv") })
  const row = dialog.locator('[data-material-usage="cv"]')
  await expect(row.getByRole("link", { name: "下载", exact: true })).toHaveAttribute("download", "cv.docx")
  await expect(row.getByRole("link", { name: "预览", exact: true })).toHaveCount(0)
  failUpload()
  await dialog.locator('[id="file-cv"]').setInputFiles({ name: "replacement.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("new cv") })
  await expect(page.getByText(/上传失败: S3 upload failed: 500/)).toBeVisible()
  await expect(row).toContainText("cv.docx")
  await expect(row).not.toContainText("replacement.docx")
})

test("退回补交回显已提交材料并允许仅补充选填材料", async ({ page }) => {
  const { dialog, requests } = await setup(page, { reupload: true })
  const saved = dialog.getByTestId("saved-credential-materials")
  await expect(saved.getByText("existing.pdf", { exact: true })).toBeVisible()
  await expect(saved.getByRole("button", { name: "删除", exact: true })).toHaveCount(0)
  await dialog.locator('[id="file-cv"]').setInputFiles({ name: "cv.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("cv") })
  await expect(dialog.locator('[data-material-usage="cv"]')).toBeVisible()
  await dialog.getByRole("button", { name: "提交审核", exact: true }).click()
  await expect.poll(() => requests.filter(item => item.kind === "submit").length).toBe(1)
  const submission = requests.find(item => item.kind === "submit")
  expect(submission.method).toBe("PUT")
  expect(submission.body.files).toHaveLength(1)
  expect(submission.body.files[0].file_usage).toBe("cv")
})

test("不完整材料要求不能变成默认类型或空列表", async ({ page }) => {
  const { dialog, requests } = await setup(page, { constraints: [{ name: "form", display_name: "申请表", is_required: true }] })
  await expect(dialog.getByRole("alert")).toContainText("材料要求加载失败")
  await expect(dialog.locator('input[type="file"]')).toHaveCount(0)
  await dialog.getByRole("button", { name: "提交审核", exact: true }).click()
  expect(requests).toHaveLength(0)
})

test("材料详情缺少 files 时显示失败，移动端列表不超出页面", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { dialog } = await setup(page, { reupload: true, missingFiles: true })
  const saved = dialog.getByTestId("saved-credential-materials")
  await expect(saved.getByRole("alert")).toContainText("申请详情加载失败")
  await expect(saved.getByText("该申请暂未返回已上传文件。", { exact: true })).toHaveCount(0)
  await dialog.locator('[id="file-application_form"]').setInputFiles({ ...pdf, name: `${"材料".repeat(35)}.pdf` })
  await expect(dialog.locator('[data-material-usage="application_form"]')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
