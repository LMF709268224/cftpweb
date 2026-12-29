import { expect, test, type Page } from "@playwright/test"
import { installCandidateApiMocks, seedAuthenticatedCandidate, type ApiMockResponse } from "./support/candidate"
import { allowedExamScheduleTypes, bookedExamMode, examRescheduleType } from "../src/lib/examBooking"
import { apiErrorResponse, ApiErrorCodes } from "./support/api-errors"

const examID = "exam-scheduling"
const pipelineID = "pipeline-scheduling"
const courseID = "course-scheduling"
const unitID = "unit-scheduling"
const schedulePath = `/api/exams/${examID}/schedule-url`
const baseExam = { exam_id: examID, exam_status: "OPEN", course_unit_status: "EXAM_OPEN", course_unit_ulid: unitID, course_name: "Scheduling Course", exam_delivery_mode: 3, delivery_mode: "" }

async function openSchedulingPage(page: Page, entry: "exams" | "course", overrides: Record<string, unknown>, respond: (url: URL) => ApiMockResponse | Promise<ApiMockResponse>) {
  await seedAuthenticatedCandidate(page)
  await page.context().route("https://scheduler.example.test/**", route => route.fulfill({ body: "Scheduling page" }))
  await installCandidateApiMocks(page, ({ pathname, url }) => {
    if (pathname === schedulePath) return respond(url)
    if (pathname === "/api/exams") return { data: { exams: [{ ...baseExam, ...overrides }], total: 1, total_pages: 1, has_more: false } }
    if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: {
      instance: { pipeline_ulid: "pipeline-instance-scheduling" },
      config: { pipeline_cc_ulid: pipelineID, name: "Scheduling Certification", stages: [{
        stage_id: "stage-scheduling", name: "Stage 1", runtime_status: "EXAM_OPEN", units: [{
          unit_id: unitID, course_unit_ulid: unitID, glms_course_id: courseID,
          name: "Scheduling Course", runtime_status: "EXAM_OPEN", exam_id: examID, exam_delivery_mode: overrides.exam_delivery_mode,
        }],
      }] },
      next_step: { action: "schedule_exam", course_id: courseID, course_unit_ulid: unitID, status: "EXAM_OPEN" },
      pipeline_status: "LEARNING", current_stage_name: "Stage 1", current_stage_status: "EXAM_OPEN", current_unit_status: "EXAM_OPEN",
    } }
    if (pathname === `/api/pipeline/courses/${courseID}/complete`) return { data: {
      complete_course: { course: { course_id: courseID, title: "Scheduling Course" }, chapters: [], materials: [], quizzes: [] }, quiz_progress: {},
    } }
    if (pathname === "/api/progress") return { data: { records: [] } }
    if (pathname === `/api/progress/courses/${courseID}/sync`) return { data: { progress_percentage: 100, completed_lessons_count: 0, passed_quizzes_count: 0 } }
    return undefined
  })
  await page.goto(entry === "exams" ? "/exams" : `/certifications/${pipelineID}/learn/${courseID}`)
  if (entry === "course") await page.locator('[data-testid="certification-flow-step"][data-step-id="exam"]').first().click()
  await expect(page.getByTestId("exam-booking-actions")).toBeVisible()
}

for (const entry of ["exams", "course"] as const) {
  for (const [mode, choices] of [[1, ["proctorsch"]], [2, ["schd"]], [3, ["proctorsch", "schd"]]] as const) {
    for (const selected of choices) {
      test(`${entry}: configured mode ${mode}, booking ${selected}`, async ({ page }) => {
        const requests: URL[] = []
        await openSchedulingPage(page, entry, { exam_delivery_mode: mode }, url => {
          requests.push(url)
          return { data: { url: "https://scheduler.example.test/?path=" + url.searchParams.get("url_type") } }
        })
        const actions = page.getByTestId("exam-booking-actions")
        await expect(actions.getByRole("button", { name: "线上预约", exact: true })).toHaveCount(mode === 2 ? 0 : 1)
        await expect(actions.getByRole("button", { name: "线下考点预约", exact: true })).toHaveCount(mode === 1 ? 0 : 1)
        expect(requests).toHaveLength(0)
        const popupPromise = page.waitForEvent("popup")
        await actions.getByRole("button", { name: selected === "schd" ? "线下考点预约" : "线上预约", exact: true }).click()
        const popup = await popupPromise
        await expect(popup).toHaveURL(`https://scheduler.example.test/?path=${selected}`)
        expect(requests).toHaveLength(1)
        expect(Object.fromEntries(requests[0].searchParams)).toEqual({ url_type: selected })
        await popup.close()
      })
    }
  }

  for (const mode of [0, null, undefined, 99]) {
    test(`${entry}: configuration ${String(mode)} never defaults to BOTH`, async ({ page }) => {
      let requests = 0
      await openSchedulingPage(page, entry, { exam_delivery_mode: mode }, () => { requests++; return { data: {} } })
      const actions = page.getByTestId("exam-booking-actions")
      await expect(actions.getByRole("button")).toHaveCount(0)
      await expect(actions).toContainText(mode === 0 ? "该课程单元无需考试。" : "暂时无法获取该考试支持的预约方式")
      expect(requests).toBe(0)
    })
  }

  for (const scenario of [
    { delivery_mode: "Proctor", last_termurl_type: "schd", expected: "proctorresch", label: "线上考试（远程监考）" },
    { delivery_mode: "BrickAndMortar", last_termurl_type: "proctorsch", expected: "reschd", label: "线下考试（考点）" },
    { delivery_mode: "", last_termurl_type: "proctorsch", expected: "proctorresch", label: "线上考试（远程监考）" },
    { delivery_mode: "", last_termurl_type: "reschd", expected: "reschd", label: "线下考试（考点）" },
  ]) {
    test(`${entry}: reschedule ${scenario.delivery_mode || scenario.last_termurl_type}, then cancel`, async ({ page }) => {
      const requests: string[] = []
      await openSchedulingPage(page, entry, { ...scenario, exam_status: "SCHEDULED", course_unit_status: "EXAM_SCHEDULED", site_name: "Test Centre Singapore", last_termurl_timestamp: "2026-12-29T00:00:00Z" }, url => {
        requests.push(url.searchParams.get("url_type")!)
        return { data: { url: "https://scheduler.example.test/" } }
      })
      const actions = page.getByTestId("exam-booking-actions")
      await expect(actions).toContainText(scenario.label)
      await expect(actions.getByRole("button", { name: "线上预约", exact: true })).toHaveCount(0)
      await expect(actions.getByRole("button", { name: "线下考点预约", exact: true })).toHaveCount(0)
      for (const label of ["前往改期", "前往取消预约"]) {
        const popupPromise = page.waitForEvent("popup")
        await actions.getByRole("button", { name: label, exact: true }).click()
        const popup = await popupPromise
        await expect(popup).toHaveURL("https://scheduler.example.test/")
        await popup.close()
      }
      expect(requests).toEqual([scenario.expected, "cancel"])
    })
  }

  test(`${entry}: unknown booked mode only allows cancellation`, async ({ page }) => {
    await openSchedulingPage(page, entry, { exam_status: "SCHEDULED", delivery_mode: "NewDeliveryMode", last_termurl_type: "proctorsch" }, () => ({ data: {} }))
    const actions = page.getByTestId("exam-booking-actions")
    await expect(actions).toContainText("预约方式尚未同步")
    await expect(actions.getByRole("button", { name: "前往改期", exact: true })).toHaveCount(0)
    await expect(actions.getByRole("button", { name: "前往取消预约", exact: true })).toBeVisible()
  })
}

test("callback fallback requires an explicitly empty mode and an exact known callback", () => {
  expect(bookedExamMode({ delivery_mode: undefined, last_termurl_type: "schd" })).toBeNull()
  expect(bookedExamMode({ delivery_mode: "", last_termurl_type: "cancel" })).toBeNull()
  expect(examRescheduleType({ delivery_mode: "", last_termurl_type: "proctorresch" })).toBe("proctorresch")
  expect(examRescheduleType({ delivery_mode: "", last_termurl_type: "schd" })).toBe("reschd")
  expect(allowedExamScheduleTypes("3")).toBeNull()
})

test("service rejection is localized, permits retry and does not silently switch modes", async ({ page }) => {
  const requests: string[] = []
  await openSchedulingPage(page, "exams", {}, url => {
    requests.push(url.searchParams.get("url_type")!)
    return apiErrorResponse(409, ApiErrorCodes.GPROG_70157)
  })
  const actions = page.getByTestId("exam-booking-actions")
  await actions.getByRole("button", { name: "线下考点预约", exact: true }).click()
  await expect(page.getByText(/该考试不支持线下考点预约或改期/)).toBeVisible()
  await expect(actions.getByRole("button", { name: "线下考点预约", exact: true })).toBeEnabled()
  expect(requests).toEqual(["schd"])
})

test("English mobile booking buttons block concurrent requests and recover from a missing link", async ({ page }, testInfo) => {
  let release!: (value: ApiMockResponse) => void
  let requests = 0
  const pending = new Promise<ApiMockResponse>(resolve => { release = resolve })
  await openSchedulingPage(page, "exams", {}, () => { requests++; return pending })
  await page.getByRole("button", { name: "中文 / EN", exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const actions = page.getByTestId("exam-booking-actions")
  const online = actions.getByRole("button", { name: "Schedule online", exact: true })
  const offline = actions.getByRole("button", { name: "Schedule at a test centre", exact: true })
  await expect(online).toBeVisible()
  await expect(offline).toBeVisible()
  await actions.screenshot({ path: testInfo.outputPath("booking-actions-mobile.png") })
  await online.click()
  await expect.poll(() => requests).toBe(1)
  await expect(online).toBeDisabled()
  await expect(offline).toBeDisabled()
  release({ data: { url: "" } })
  await expect(page.getByText("No scheduling link was returned. Please try again later.", { exact: true })).toBeVisible()
  await expect(online).toBeEnabled()
  await expect(offline).toBeEnabled()
  expect(requests).toBe(1)
})
