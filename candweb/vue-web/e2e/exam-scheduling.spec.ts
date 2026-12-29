import { expect, test, type Page } from "@playwright/test"
import { installCandidateApiMocks, seedAuthenticatedCandidate, type ApiMockResponse } from "./support/candidate"

const examID = "exam-scheduling"
const pipelineID = "pipeline-scheduling"
const pipelineInstanceID = "pipeline-instance-scheduling"
const courseID = "course-scheduling"
const unitID = "unit-scheduling"
const schedulePath = `/api/exams/${examID}/schedule-url`
const exam = { exam_id: examID, exam_status: "OPEN", course_unit_status: "EXAM_OPEN", course_unit_ulid: unitID, course_name: "Scheduling Course" }

function scheduleButton(page: Page, entry: "exams" | "course") {
  return (entry === "course" ? page.locator("#course-exam-content") : page).getByRole("button", { name: "去预约考试", exact: true })
}

async function openSchedulingPage(page: Page, entry: "exams" | "course", respond: (url: URL) => ApiMockResponse | Promise<ApiMockResponse>) {
  await seedAuthenticatedCandidate(page)
  await page.context().route("https://scheduler.example.test/**", route => route.fulfill({ body: "Scheduling page" }))
  await installCandidateApiMocks(page, ({ pathname, url }) => {
    if (pathname === schedulePath) return respond(url)
    if (pathname === "/api/exams") return { data: { exams: [exam], total: 1, total_pages: 1, has_more: false } }
    if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: {
      instance: { pipeline_ulid: pipelineInstanceID },
      config: { pipeline_cc_ulid: pipelineID, name: "Scheduling Certification", stages: [{
        stage_id: "stage-scheduling", name: "Stage 1", runtime_status: "EXAM_OPEN", units: [{
          unit_id: unitID, course_unit_ulid: unitID, glms_course_id: courseID,
          name: "Scheduling Course", runtime_status: "EXAM_OPEN", exam_id: examID,
        }],
      }] },
      next_step: { action: "schedule_exam", course_id: courseID, course_unit_ulid: unitID, status: "EXAM_OPEN" },
      pipeline_status: "LEARNING", current_stage_name: "Stage 1", current_stage_status: "EXAM_OPEN", current_unit_status: "EXAM_OPEN",
    } }
    if (pathname === `/api/pipeline/courses/${courseID}/complete`) return { data: {
      complete_course: { course: { course_id: courseID, title: "Scheduling Course" }, chapters: [], materials: [], quizzes: [] },
      quiz_progress: {},
    } }
    if (pathname === "/api/progress") return { data: { records: [] } }
    if (pathname === `/api/progress/courses/${courseID}/sync`) return { data: { progress_percentage: 100, completed_lessons_count: 0, passed_quizzes_count: 0 } }
    return undefined
  })
  await page.goto(entry === "exams" ? "/exams" : `/certifications/${pipelineID}/learn/${courseID}`)
  if (entry === "course") await page.locator('[data-testid="certification-flow-step"][data-step-id="exam"]').first().click()
  await scheduleButton(page, entry).click()
  await expect(page.getByRole("dialog", { name: "选择考试方式" })).toBeVisible()
}

for (const entry of ["exams", "course"] as const) {
  for (const mode of [{ value: "proctorsch", label: "线上考试（远程监考）" }, { value: "schd", label: "线下考试（考点）" }]) {
    test(`${entry}: ${mode.label} sends the selected mode only on confirmation`, async ({ page }) => {
      const requests: URL[] = []
      const targetURL = `https://scheduler.example.test/?path=${mode.value}`
      await openSchedulingPage(page, entry, url => {
        requests.push(url)
        return { data: { url: targetURL } }
      })
      const dialog = page.getByRole("dialog")
      await expect(dialog.getByRole("button", { name: "前往预约" })).toBeDisabled()
      await dialog.getByRole("radio", { name: mode.label, exact: true }).check()
      expect(requests).toHaveLength(0)
      const popupPromise = page.waitForEvent("popup")
      await dialog.getByRole("button", { name: "前往预约" }).click()
      const popup = await popupPromise
      await expect(popup).toHaveURL(targetURL)
      await expect(dialog).toHaveCount(0)
      expect(requests).toHaveLength(1)
      expect(Object.fromEntries(requests[0].searchParams)).toEqual(entry === "course"
        ? { url_type: mode.value, pipeline_ulid: pipelineInstanceID, course_ulid: unitID }
        : { url_type: mode.value })
      await popup.close()
    })
  }

  test(`${entry}: cancel resets selection, a failed request can retry another mode`, async ({ page }) => {
    const requests: URL[] = []
    await openSchedulingPage(page, entry, url => {
      requests.push(url)
      return requests.length === 1
        ? { status: 503, message: "Scheduling unavailable" }
        : { data: { url: "https://scheduler.example.test/?path=schd" } }
    })
    const dialog = page.getByRole("dialog")
    await dialog.getByRole("radio", { name: "线上考试（远程监考）", exact: true }).check()
    await dialog.getByRole("button", { name: "取消", exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(requests).toHaveLength(0)
    await expect(scheduleButton(page, entry)).toBeFocused()
    await scheduleButton(page, entry).click()
    await expect(dialog.getByRole("button", { name: "前往预约" })).toBeDisabled()
    await dialog.getByRole("radio", { name: "线上考试（远程监考）", exact: true }).check()
    await dialog.getByRole("button", { name: "前往预约" }).click()
    await expect(page.getByText("获取考试预约链接失败，请稍后重试。", { exact: true })).toBeVisible()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole("button", { name: "前往预约" })).toBeEnabled()
    await dialog.getByRole("radio", { name: "线下考试（考点）", exact: true }).check()
    const popupPromise = page.waitForEvent("popup")
    await dialog.getByRole("button", { name: "前往预约" }).click()
    const popup = await popupPromise
    await expect(popup).toHaveURL("https://scheduler.example.test/?path=schd")
    expect(requests.map(url => url.searchParams.get("url_type"))).toEqual(["proctorsch", "schd"])
    await popup.close()
  })
}

test("English mobile dialog blocks duplicate requests and recovers from a missing URL", async ({ page }, testInfo) => {
  let release!: (response: ApiMockResponse) => void
  let requests = 0
  const pendingResponse = new Promise<ApiMockResponse>(resolve => { release = resolve })
  await openSchedulingPage(page, "exams", () => { requests += 1; return pendingResponse })
  await page.getByRole("dialog").getByRole("button", { name: "取消", exact: true }).click()
  await page.getByRole("button", { name: "中文 / EN", exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole("button", { name: "Go to schedule exam", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Choose your exam format" })
  await expect(dialog.getByRole("radio", { name: "Online (remote proctoring)", exact: true })).toBeVisible()
  await dialog.getByRole("radio", { name: "In person (test centre)", exact: true }).check()
  await page.screenshot({ path: testInfo.outputPath("schedule-mode-mobile.png") })
  await dialog.getByRole("button", { name: "Continue to scheduling" }).click()
  await expect.poll(() => requests).toBe(1)
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled()
  await expect(dialog.getByRole("radio").first()).toBeDisabled()
  await expect(dialog.getByRole("button", { name: "Loading...", exact: true })).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeVisible()
  release({ data: { url: "" } })
  await expect(page.getByText("No scheduling link was returned. Please try again later.", { exact: true })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Continue to scheduling" })).toBeEnabled()
  expect(requests).toBe(1)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
})
