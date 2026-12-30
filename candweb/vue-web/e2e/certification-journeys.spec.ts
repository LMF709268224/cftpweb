import { expect, test, type Page } from "@playwright/test"
import { apiErrorMessage, apiErrorResponse, ApiErrorCodes } from "./support/api-errors"
import {
    candidateUser,
    installCandidateApiMocks,
    installStripePaymentMock,
    billingPaymentFixture,
    seedAuthenticatedCandidate,
} from "./support/candidate"
import { localizeApiErrorMessage } from "../src/lib/errorCodes"

const bundleID = "bundle-regression"
const pipelineID = "pipeline-regression"
const pipelineGpath = "/gcc/pipeline/core/cftp"
const pipelineInstanceID = "pipeline-instance-regression"
const courseID = "course-regression"
const lessonID = "lesson-regression"
const quizID = "quiz-regression"

async function waitForCheckoutProfile(page: Page) {
    const form = page.getByTestId("checkout-step-registration")
    await expect.poll(async () => {
        const fields = form.locator("input[required], select[required]")
        const missing: string[] = []
        for (let index = 0; index < await fields.count(); index += 1) {
            const field = fields.nth(index)
            if (!await field.isVisible()) continue
            if (await field.getAttribute("type") === "checkbox") continue
            if (!String(await field.inputValue()).trim()) {
                missing.push(await field.getAttribute("id") || `field-${index + 1}`)
            }
        }
        return missing
    }, {
        message: "candidate profile should finish loading before checkout submission",
        timeout: 15_000,
    }).toEqual([])
}

const bundle = {
    bundle_id: bundleID,
    pipeline_id: pipelineID,
    name: "CFtP Regression Certification",
    description: "认证购买完整流程回归数据",
    bundle_item_types: ["pipeline"],
    is_pipeline_bundle: true,
    stages: [],
    eligibility: { can_purchase: true, can_unlock: false, blockers: [] },
    purchase_state: {
        eligibility: { can_purchase: true, can_unlock: false, blockers: [] },
        exemption_options: { stages: [] },
        payment_preview: {
            quote_token: "quote-test",
            breakdown: [],
            invalid: [],
            can_checkout: true,
            subtotal: 10000,
            discount_total: 0,
            tax_total: 0,
            total: 10000,
            currency: "USD",
        },
    },
}

function pipelineList() {
    return {
        list: [{
            pipeline_cc_ulid: pipelineID,
            pipeline_ulid: pipelineInstanceID,
            pipeline_name: "CFtP Regression Certification",
            current_stage_name: "Regression Stage",
            progress_available: true,
            progress: 50,
            status: "LEARNING",
            started_at: "2026-08-06T00:00:00Z",
        }],
    }
}

function pipelineRuntime() {
    return {
        instance: { pipeline_ulid: pipelineInstanceID },
        config: {
            pipeline_cc_ulid: pipelineID,
            name: "CFtP Regression Certification",
            description: "认证学习完整流程回归数据",
            stages: [{
                stage_id: "stage-regression",
                name: "Regression Stage",
                sort_order: 1,
                runtime_status: "LEARNING",
                units: [{
                    unit_id: "unit-regression",
                    course_unit_ulid: "course-unit-regression",
                    glms_course_id: courseID,
                    name: "Regression Learning Course",
                    runtime_status: "LEARNING",
                }],
            }],
        },
        next_step: {
            action: "continue_learning",
            course_id: courseID,
            course_unit_ulid: "course-unit-regression",
            lesson_id: lessonID,
            status: "LEARNING",
        },
        pipeline_status: "LEARNING",
        current_stage_name: "Regression Stage",
        current_stage_status: "LEARNING",
        current_unit_status: "LEARNING",
    }
}

test.beforeEach(async ({ page }) => {
    await seedAuthenticatedCandidate(page)
})

test("认证报名成功页按订单商品显示项目名称", async ({ page }) => {
    await installCandidateApiMocks(page, ({ pathname }) => {
        const productNames: Record<string, string> = {
            "/api/orders/order-cftp": "CFtP Pipeline Bundle",
            "/api/orders/order-cfta": "CFtA Certification Bundle",
            "/api/orders/order-membership": "Affiliate Membership Package",
        }
        if (pathname.startsWith("/api/orders/order-")) {
            return {
                data: {
                    summary: { meta: { product_name: productNames[pathname] || "" } },
                    items: [{ item_type: pathname === "/api/orders/order-membership" ? "membership" : "pipeline" }],
                },
            }
        }
        return undefined
    })

    await page.goto("/checkout/success/order-cftp?purchase_type=certification", { waitUntil: "domcontentloaded" })
    await expect(page.getByRole("heading", { name: "认证报名成功" })).toBeVisible()
    await expect(page.getByText("您已成功报名CFtP认证项目。", { exact: true })).toBeVisible()

    await page.evaluate(() => {
        window.localStorage.setItem("app_lang", "en")
        window.dispatchEvent(new Event("lang_change"))
    })
    await expect(page.getByRole("heading", { name: "Certification Registration Successful" })).toBeVisible()
    await expect(page.getByText("You have successfully registered for the CFtP programme.", { exact: true })).toBeVisible()

    await page.goto("/checkout/success/order-cfta?purchase_type=certification", { waitUntil: "domcontentloaded" })
    await expect(page.getByText("您已成功报名CFtA认证项目。", { exact: true })).toBeVisible()

    await page.goto("/checkout/success/order-unknown?purchase_type=certification", { waitUntil: "domcontentloaded" })
    await expect(page.getByText("您已成功报名认证项目。", { exact: true })).toBeVisible()

    await page.goto("/checkout/success/order-membership?purchase_type=membership", { waitUntil: "domcontentloaded" })
    await expect(page.getByRole("heading", { name: "会员资格购买成功" })).toBeVisible()
})

test("证书成功提示在名称前说明认证类型", async ({ page }) => {
    const completedPipelineID = "pipeline-completed-cfta"
    let english = false
    const completedRuntime = () => ({
        instance: {
            pipeline_ulid: "pipeline-instance-completed-cfta",
            completed_at: "2026-09-01T00:00:00Z",
        },
        config: {
            pipeline_cc_ulid: completedPipelineID,
            name: english ? "CFtA Accreditation Track" : "CFtA认证",
            stages: [],
            award_certs: [{ qual_ulid: "certificate-cfta" }],
        },
        next_step: { action: "view_certificate" },
        pipeline_status: "COMPLETED",
    })

    await installCandidateApiMocks(page, ({ pathname }) => {
        if (pathname === `/api/mall/pipelines/${completedPipelineID}/runtime`) return { data: completedRuntime() }
        return undefined
    })

    await page.goto(`/certifications/${completedPipelineID}`, { waitUntil: "domcontentloaded" })
    await expect(page.getByText("你已经成功获得以下专业认证：", { exact: true })).toBeVisible()

    english = true
    await page.evaluate(() => {
        localStorage.setItem("app_lang", "en")
        window.dispatchEvent(new Event("lang_change"))
    })
    await expect(page.getByText("You have successfully earned the following certification:", { exact: true })).toBeVisible()
    const certificateDetails = page.getByRole("heading", { name: "Certificate Details", exact: true }).locator("..")
    await expect(certificateDetails.getByText("CFtA Accreditation Track", { exact: true })).toBeVisible()
})

test("商城已购认证在管理员发布新版本后进入用户购买的版本", async ({ page }) => {
    const currentPipelineID = "pipeline-config-v2"
    const ownedPipelineID = "pipeline-config-v1"
    const updatedBundle = {
        ...bundle,
        pipeline_id: currentPipelineID,
        owned_pipeline_id: ownedPipelineID,
        eligibility: {
            can_purchase: false,
            can_unlock: false,
            blockers: [{ blocker_type: "ALREADY_PURCHASED", description: "pipeline already purchased" }],
        },
        purchase_state: {
            ...bundle.purchase_state,
            eligibility: {
                can_purchase: false,
                can_unlock: false,
                blockers: [{ blocker_type: "ALREADY_PURCHASED", description: "pipeline already purchased" }],
            },
        },
    }

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/mall/bundles" && method === "GET") {
            return { data: { bundles: [updatedBundle] } }
        }
        if (pathname === `/api/mall/pipelines/${ownedPipelineID}/runtime` && method === "GET") {
            return { data: pipelineRuntime() }
        }
        return undefined
    })

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    const card = page.locator(`[data-testid="certification-card"][data-bundle-id="${bundleID}"]`)
    await expect(card.getByText("已报名", { exact: true })).toBeVisible()
    await card.click()

    await expect(page).toHaveURL(new RegExp(`/certifications/${ownedPipelineID}$`))
})

test("历史订单缺少管线订单时仍按已拥有的认证实例展示卡片", async ({ page }) => {
    const ownedPipelineID = "pipeline-config-legacy"
    const legacyBundle = {
        ...bundle,
        owned_pipeline_id: ownedPipelineID,
    }

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/mall/bundles" && method === "GET") {
            return { data: { bundles: [legacyBundle] } }
        }
        if (pathname === `/api/mall/pipelines/${ownedPipelineID}/runtime` && method === "GET") {
            return { data: pipelineRuntime() }
        }
        return undefined
    })

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    const card = page.locator(`[data-testid="certification-card"][data-bundle-id="${bundleID}"]`)
    await expect(card.getByText("已报名", { exact: true })).toBeVisible()
    await expect(card.getByText("进入我的认证", { exact: true })).toBeVisible()
    await card.click()
    await expect(page).toHaveURL(new RegExp(`/certifications/${ownedPipelineID}$`))
})

test("已完成阶段可重入课程且补充资料排版正确", async ({ page }) => {
    const completedCourseID = "course-completed-review"
    const unavailableCourseID = "course-without-access"
    await page.setViewportSize({ width: 1800, height: 900 })

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) {
            return {
                data: {
                    instance: { pipeline_ulid: pipelineInstanceID },
                    config: {
                        pipeline_cc_ulid: pipelineID,
                        name: "Completed Course Review Certification",
                        stages: [{
                            stage_id: "stage-completed-review",
                            name: "Completed Stage",
                            runtime_status: "STAGE_STATUS_COMPLETED",
                            units: [
                                {
                                    unit_id: "unit-completed-review",
                                    glms_course_id: completedCourseID,
                                    name: "Completed Review Course",
                                    has_learning_access: true,
                                    enrollment_status: "completed",
                                },
                                {
                                    unit_id: "unit-without-access",
                                    glms_course_id: unavailableCourseID,
                                    name: "Unavailable Future Course",
                                },
                            ],
                        }],
                    },
                    pipeline_status: "PIPELINE_STATUS_RUNNING",
                },
            }
        }
        if (pathname === `/api/mall/courses/${completedCourseID}`) {
            return { data: { course_id: completedCourseID, title: "Completed Review Course", duration_min: 30 } }
        }
        if (pathname === `/api/mall/courses/${completedCourseID}/thumbnail-url`) return { data: {} }
        if (pathname === `/api/pipeline/courses/${completedCourseID}/complete`) {
            return {
                data: {
                    complete_course: {
                        course: { course_id: completedCourseID, title: "Completed Review Course", duration_min: 30 },
                        chapters: [],
                        supplementary_material: {
                            data_json: JSON.stringify({ items: [{
                                chapter: "Chapter 1: Overview of Fintech",
                                type: "article",
                                title: "What is fintech? 6 main types of fintech and how they work",
                                description: "A long resource description for layout verification.",
                                resource_link: "https://example.com/resources/fintech-overview-and-extended-reference",
                            }] }),
                        },
                    },
                },
            }
        }
        if (pathname === `/api/progress/courses/${completedCourseID}/sync` && method === "POST") {
            return { data: { success: true, course_status: "completed", progress_percentage: 100 } }
        }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}`, { waitUntil: "domcontentloaded" })

    const completedCourse = page.locator(`[data-testid="course-unit-link"][data-course-id="${completedCourseID}"]`)
    await expect(completedCourse).toBeVisible()
    await expect(page.locator(`[data-testid="course-unit-row"][data-course-id="${completedCourseID}"]`).getByText("学习：已完成", { exact: true })).toBeVisible()
    await expect(page.locator(`[data-testid="course-unit-link"][data-course-id="${unavailableCourseID}"]`)).toHaveCount(0)

    await completedCourse.click()
    await expect(page).toHaveURL(new RegExp(`/certifications/${pipelineID}/learn/${completedCourseID}`))
    await expect(page.getByRole("heading", { name: "Completed Review Course", exact: true }).first()).toBeVisible()
    await expect(page.getByTestId("supplementary-content-nav").getByText("补充资料", { exact: true })).toBeVisible()
    await page.getByTestId("learning-tab").click()
    const table = page.locator(".supplementary-table")
    await expect(table.getByText("补充资料", { exact: true })).toBeVisible()
    await expect(table.locator(".supplementary-table-header > div")).toHaveCount(4)
    const aligned = await table.evaluate((element) => {
        const header = [...element.querySelectorAll(".supplementary-table-header > div")]
        const row = [...element.querySelectorAll(".supplementary-grid:not(.supplementary-table-header) > div")]
        return header.every((cell, index) => Math.abs(cell.getBoundingClientRect().left - row[index].getBoundingClientRect().left) < 1)
    })
    expect(aligned).toBe(true)
    await page.evaluate(() => {
        window.localStorage.setItem("app_lang", "en")
        window.dispatchEvent(new Event("lang_change"))
    })
    await expect(page.getByTestId("supplementary-content-nav").getByText("Supplementary Materials", { exact: true })).toBeVisible()
    await expect(table.getByText("Supplementary Materials", { exact: true })).toBeVisible()
    await page.setViewportSize({ width: 850, height: 900 })
    await expect(table.locator(".supplementary-table-header")).toBeHidden()
    const noOverflow = await table.evaluate((element) => element.scrollWidth <= element.clientWidth)
    expect(noOverflow).toBe(true)
})

test("商城和结账页展示并拦截层级互斥资格", async ({ page }) => {
    const blockerCases = [
        {
            id: "bundle-forbidden-qualification",
            type: "FORBIDDEN_QUALIFICATION",
            message: "已持有更高级别的资格认证，不能报读",
        },
        {
            id: "bundle-conflict-in-progress",
            type: "CONFLICT_PIPELINE_IN_PROGRESS",
            message: "您目前已有进行中的 CFtP 认证项目。",
        },
        {
            id: "bundle-conflict-unavailable",
            type: "CONFLICT_CHECK_UNAVAILABLE",
            message: "暂时无法核验互斥专业认证状态",
        },
        {
            id: "bundle-missing-prerequisite",
            type: "MISSING_PREREQUISITE_QUALIFICATION",
            message: "缺少资格认证",
        },
        {
            id: "bundle-missing-membership-qualification",
            type: "MISSING_UNLOCK_QUALIFICATION",
            message: "缺少会员资格所需的前置资格认证",
        },
    ]
    const conflictingGpath = "/gcc/pipeline/core/cftp"
    const blockedBundles = blockerCases.map((blocker) => ({
        ...bundle,
        bundle_id: blocker.id,
        name: blocker.type === "CONFLICT_PIPELINE_IN_PROGRESS" ? "CFtA Pipeline Bundle" : `Blocked ${blocker.id}`,
        eligibility: { can_purchase: false, can_unlock: false, blockers: [{ blocker_type: blocker.type, description: blocker.message, details: blocker.type === "CONFLICT_PIPELINE_IN_PROGRESS" ? [conflictingGpath] : [] }] },
        purchase_state: {
            ...bundle.purchase_state,
            eligibility: { can_purchase: false, can_unlock: false, blockers: [{ blocker_type: blocker.type, description: blocker.message, details: blocker.type === "CONFLICT_PIPELINE_IN_PROGRESS" ? [conflictingGpath] : [] }] },
        },
    }))
    const enrolledBundle = {
        ...bundle,
        bundle_id: "bundle-cftp-enrolled",
        name: "CFtP Pipeline Bundle",
        pipeline_gpath: conflictingGpath,
        eligibility: { can_purchase: false, can_unlock: false, blockers: [{ blocker_type: "ALREADY_PURCHASED", description: "pipeline already purchased" }] },
        purchase_state: {
            ...bundle.purchase_state,
            eligibility: { can_purchase: false, can_unlock: false, blockers: [{ blocker_type: "ALREADY_PURCHASED", description: "pipeline already purchased" }] },
        },
    }

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/mall/bundles" && method === "GET") return { data: { bundles: [...blockedBundles, enrolledBundle] } }
        const blockedBundle = blockedBundles.find((item) => pathname === `/api/mall/bundles/${item.bundle_id}`)
        if (blockedBundle && method === "GET") return { data: blockedBundle }
        if (pathname.endsWith("/pricing-detail")) return { data: {} }
        return undefined
    })

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    for (const blocker of blockerCases) {
        const card = page.locator(`[data-testid="certification-card"][data-bundle-id="${blocker.id}"]`)
        await expect(card.getByText(blocker.message, { exact: true })).toBeVisible()
    }
    const enrolledCard = page.locator('[data-testid="certification-card"][data-bundle-id="bundle-cftp-enrolled"]')
    await expect(enrolledCard.getByText("已报名", { exact: true })).toBeVisible()
    await expect(enrolledCard.getByText("进入我的认证", { exact: true })).toBeVisible()
    await page.evaluate(() => {
        window.localStorage.setItem("app_lang", "en")
        window.dispatchEvent(new Event("lang_change"))
    })
    await expect(enrolledCard.getByText("Enrolled", { exact: true })).toBeVisible()
    await expect(enrolledCard.getByText("Access My Certification", { exact: true })).toBeVisible()
    const conflictCard = page.locator('[data-testid="certification-card"][data-bundle-id="bundle-conflict-in-progress"]')
    await expect(conflictCard.getByText("You already have an active CFtP enrollment.", { exact: true })).toBeVisible()
    await expect(conflictCard.getByText("Enrollment Unavailable", { exact: true }).first()).toBeVisible()
    await page.evaluate(() => {
        window.localStorage.setItem("app_lang", "zh")
        window.dispatchEvent(new Event("lang_change"))
    })

    await page.locator(`[data-testid="certification-card"][data-bundle-id="${blockerCases[0].id}"]`).click()
    await expect(page).toHaveURL(/\/certifications$/)

    await page.goto(`/checkout/${blockerCases[1].id}`, { waitUntil: "domcontentloaded" })
    const blockerPanel = page.getByTestId("checkout-eligibility-blockers")
    await expect(blockerPanel).toContainText("你有互斥专业认证正在进行，请先完成或取消后再购买")
    await expect(page.getByTestId("checkout-next")).toBeDisabled()
})

test("会员商品展示升级、在途订单和前置资格 blocker", async ({ page }) => {
    const targetMembershipID = "membership-plan-charterholder"
    const upgradeBundleID = "bundle-membership-upgrade-required"
    const pendingBundleID = "bundle-membership-order-pending"
    const missingQualificationBundleID = "bundle-membership-missing-qualification"
    const pendingDescription = "会员升级订单正在处理，请等待激活完成。"
    const requiredCredRespath = "/gcreds/core/cftp"
    const missingQualificationDescription = "candidate does not satisfy prerequisite qualification /gcreds/core/cftp for membership Charterholder Membership"
    const membershipBundle = {
        ...bundle,
        pipeline_id: "",
        membership_id: targetMembershipID,
        bundle_item_types: ["membership"],
        is_pipeline_bundle: false,
        is_membership_bundle: true,
        active_membership: {
            membership_ulid: "membership-plan-affiliate",
            status: "active",
        },
    }
    const upgradeBundle = {
        ...membershipBundle,
        bundle_id: upgradeBundleID,
        name: "Charterholder Membership",
        eligibility: {
            can_purchase: false,
            blockers: [{
                blocker_type: "MEMBERSHIP_UPGRADE_REQUIRED",
                description: "请使用会员补差价升级通道。",
            }],
        },
        purchase_state: {
            eligibility: {
                can_purchase: false,
                blockers: [{
                    blocker_type: "MEMBERSHIP_UPGRADE_REQUIRED",
                    description: "请使用会员补差价升级通道。",
                }],
            },
        },
    }
    const pendingBundle = {
        ...membershipBundle,
        bundle_id: pendingBundleID,
        name: "Pending Membership",
        eligibility: {
            can_purchase: false,
            blockers: [{
                blocker_type: "MEMBERSHIP_ORDER_IN_PROGRESS",
                description: pendingDescription,
            }],
        },
        purchase_state: {
            eligibility: {
                can_purchase: false,
                blockers: [{
                    blocker_type: "MEMBERSHIP_ORDER_IN_PROGRESS",
                    description: pendingDescription,
                }],
            },
        },
    }
    const missingQualificationBundle = {
        ...membershipBundle,
        bundle_id: missingQualificationBundleID,
        name: "Charterholder Membership Prerequisite",
        active_membership: null,
        membership_required_cred_respaths: [requiredCredRespath],
        eligibility: {
            can_purchase: false,
            blockers: [{
                blocker_type: "MISSING_PREREQUISITE_QUALIFICATION",
                description: missingQualificationDescription,
            }],
        },
        purchase_state: {
            eligibility: {
                can_purchase: false,
                blockers: [{
                    blocker_type: "MISSING_PREREQUISITE_QUALIFICATION",
                    description: missingQualificationDescription,
                }],
            },
        },
    }

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/mall/bundles" && method === "GET") {
            return { data: { bundles: [upgradeBundle, pendingBundle, missingQualificationBundle] } }
        }
        if (pathname === `/api/mall/bundles/${upgradeBundleID}` && method === "GET") return { data: upgradeBundle }
        if (pathname === `/api/mall/bundles/${pendingBundleID}` && method === "GET") return { data: pendingBundle }
        if (pathname === `/api/mall/bundles/${missingQualificationBundleID}` && method === "GET") return { data: missingQualificationBundle }
        if (pathname.endsWith("/pricing-detail")) return { data: {} }
        return undefined
    })

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    const upgradeCard = page.locator(`[data-testid="certification-card"][data-bundle-id="${upgradeBundleID}"]`)
    await expect(upgradeCard.getByText("需要补差价升级", { exact: true })).toBeVisible()
    await expect(upgradeCard.getByText("前往升级会员资格", { exact: true })).toBeVisible()
    await upgradeCard.click()
    await expect(page).toHaveURL(new RegExp(`/membership\\?tab=levels&upgrade=${targetMembershipID}$`))

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    const pendingCard = page.locator(`[data-testid="certification-card"][data-bundle-id="${pendingBundleID}"]`)
    await expect(pendingCard.getByText(pendingDescription, { exact: true })).toBeVisible()
    await pendingCard.click()
    await expect(page).toHaveURL(/\/certifications$/)

    const missingQualificationCard = page.locator(`[data-testid="certification-card"][data-bundle-id="${missingQualificationBundleID}"]`)
    await expect(missingQualificationCard.getByText("缺少前置资格认证：CFTP", { exact: true })).toBeVisible()

    await page.goto(`/checkout/${upgradeBundleID}`, { waitUntil: "domcontentloaded" })
    const blockerPanel = page.getByTestId("checkout-eligibility-blockers")
    await expect(blockerPanel).toContainText("请使用会员补差价升级通道。")
    await blockerPanel.getByRole("button", { name: "前往升级会员资格", exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/membership\\?tab=levels&upgrade=${targetMembershipID}$`))

    await page.goto(`/checkout/${missingQualificationBundleID}`, { waitUntil: "domcontentloaded" })
    const missingQualificationBlockers = page.getByTestId("checkout-eligibility-blockers")
    await expect(missingQualificationBlockers.getByText("缺少前置资格认证：CFTP", { exact: true })).toBeVisible()

    await page.evaluate(() => {
        window.localStorage.setItem("app_lang", "en")
        window.dispatchEvent(new Event("lang_change"))
    })
    await expect(missingQualificationBlockers.getByText("Missing prerequisite qualification: CFTP", { exact: true })).toBeVisible()
})

test("免考材料待上传时显示本地化原因并进入对应资格申请", async ({ page }) => {
    const blockedBundleID = "bundle-exemption-documents-pending"
    const blockedUnitID = "unit-exemption-documents-pending"
    const blockedQualificationID = "qualification-exemption-documents-pending"
    const backendDescription = "exemption review permission is active, but required documents have not been uploaded"
    const pendingBundle = {
        ...bundle,
        bundle_id: blockedBundleID,
        name: "Pending Exemption Documents",
        stages: [{
            stage_id: "stage-exemption-documents-pending",
            name: "L1",
            units: [{
                unit_id: blockedUnitID,
                name: "L1A Finance",
                allow_exemption: true,
                exemption_quals: [blockedQualificationID],
            }],
        }],
        eligibility: {
            can_purchase: false,
            can_unlock: false,
            blockers: [{
                blocker_type: "EXEMPTION_DOCUMENTS_PENDING_UPLOAD",
                description: backendDescription,
                details: [blockedUnitID],
            }],
        },
        purchase_state: {
            ...bundle.purchase_state,
            eligibility: {
                can_purchase: false,
                can_unlock: false,
                blockers: [{
                    blocker_type: "EXEMPTION_DOCUMENTS_PENDING_UPLOAD",
                    description: backendDescription,
                    details: [blockedUnitID],
                }],
            },
        },
    }

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/mall/bundles" && method === "GET") return { data: { bundles: [pendingBundle] } }
        if (pathname === `/api/mall/bundles/${blockedBundleID}` && method === "GET") return { data: pendingBundle }
        return undefined
    })

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    const card = page.locator(`[data-testid="certification-card"][data-bundle-id="${blockedBundleID}"]`)
    await expect(card.getByText("请先上传免考材料", { exact: true })).toBeVisible()
    await expect(card.getByText("免考材料尚未上传。请先前往资格认证申请上传材料，完成审核后再购买专业认证。", { exact: true })).toBeVisible()
    await expect(card.getByText("去上传材料", { exact: true })).toBeVisible()
    await expect(card).not.toContainText(backendDescription)

    await page.evaluate(() => {
        localStorage.setItem("app_lang", "en")
        window.dispatchEvent(new Event("lang_change"))
    })
    const englishCard = page.locator(`[data-testid="certification-card"][data-bundle-id="${blockedBundleID}"]`)
    await expect(englishCard.getByText("Exemption documents required", { exact: true })).toBeVisible()
    await expect(englishCard.getByText("Upload Documents", { exact: true })).toBeVisible()
    await expect(englishCard).not.toContainText(backendDescription)

    await englishCard.click()
    await expect(page).toHaveURL(new RegExp(`/credentials\\?qual_ids=${blockedQualificationID}$`))
})

test("商城一个免考审核中且仍可选择另一个免考时进入报名流程", async ({ page }) => {
    const reviewBundleID = "bundle-one-exemption-under-review"
    const reviewedUnitID = "unit-one-exemption-under-review"
    const availableUnitID = "unit-another-exemption-available"
    const reviewBlocker = { blocker_type: "EXEMPTION_UNDER_REVIEW", details: [reviewedUnitID] }
    const reviewBundle = {
        ...bundle,
        bundle_id: reviewBundleID,
        stages: [{
            stage_id: "stage-one-exemption-under-review",
            units: [
                { unit_id: reviewedUnitID, allow_exemption: true, exemption_quals: ["qualification-under-review"] },
                { unit_id: availableUnitID, allow_exemption: true, exemption_quals: ["qualification-available"] },
            ],
        }],
        eligibility: { can_purchase: false, can_unlock: false, blockers: [reviewBlocker] },
        purchase_state: {
            ...bundle.purchase_state,
            eligibility: { can_purchase: false, can_unlock: false, blockers: [reviewBlocker] },
            exemption_options: { stages: [{ units: [
                { unit_id: reviewedUnitID, exemption_quals: [{ qual_id: "qualification-under-review" }] },
                { unit_id: availableUnitID, exemption_quals: [{ qual_id: "qualification-available" }] },
            ] }] },
        },
    }

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/mall/bundles" && method === "GET") return { data: { bundles: [reviewBundle] } }
        if (pathname === `/api/mall/bundles/${reviewBundleID}` && method === "GET") return { data: reviewBundle }
        return undefined
    })

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    const card = page.locator(`[data-testid="certification-card"][data-bundle-id="${reviewBundleID}"]`)
    await expect(card.getByText("查看认证报名进度", { exact: true })).toBeVisible()
    await card.click()
    await expect(page).toHaveURL(new RegExp(`/checkout/${reviewBundleID}$`))
})

test("商城免考审核中时显示报名进度入口并进入报名流程", async ({ page }) => {
    const blockedBundleID = "bundle-mixed-exemption-review"
    const underReviewUnitID = "unit-exemption-under-review"
    const pendingUploadUnitID = "unit-exemption-pending-upload"
    const underReviewQualificationID = "qualification-exemption-under-review"
    const pendingUploadQualificationID = "qualification-exemption-pending-upload"
    const mixedBundle = {
        ...bundle,
        bundle_id: blockedBundleID,
        name: "Mixed Exemption Review",
        stages: [{
            stage_id: "stage-mixed-exemption-review",
            name: "L1",
            units: [
                {
                    unit_id: underReviewUnitID,
                    name: "L1A Finance",
                    allow_exemption: true,
                    exemption_quals: [underReviewQualificationID],
                },
                {
                    unit_id: pendingUploadUnitID,
                    name: "L1B Fintech",
                    allow_exemption: true,
                    exemption_quals: [pendingUploadQualificationID],
                },
            ],
        }],
        eligibility: {
            can_purchase: false,
            can_unlock: false,
            blockers: [
                {
                    blocker_type: "EXEMPTION_UNDER_REVIEW",
                    details: [underReviewUnitID],
                },
                {
                    blocker_type: "EXEMPTION_DOCUMENTS_PENDING_UPLOAD",
                    details: [pendingUploadUnitID],
                },
            ],
        },
        purchase_state: {
            ...bundle.purchase_state,
            eligibility: {
                can_purchase: false,
                can_unlock: false,
                blockers: [
                    {
                        blocker_type: "EXEMPTION_UNDER_REVIEW",
                        details: [underReviewUnitID],
                    },
                    {
                        blocker_type: "EXEMPTION_DOCUMENTS_PENDING_UPLOAD",
                        details: [pendingUploadUnitID],
                    },
                ],
            },
        },
    }

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/mall/bundles" && method === "GET") return { data: { bundles: [mixedBundle] } }
        if (pathname === `/api/mall/bundles/${blockedBundleID}` && method === "GET") return { data: mixedBundle }
        return undefined
    })

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    const card = page.locator(`[data-testid="certification-card"][data-bundle-id="${blockedBundleID}"]`)
    await expect(card.getByText("免考申请审核中", { exact: true })).toBeVisible()
    await expect(card.getByText("您的免考申请正在审核中。请等待所有相关免考申请审核完成后，再继续完成认证报名及付款流程。", { exact: true })).toBeVisible()
    await expect(card.getByText("查看认证报名进度", { exact: true })).toBeVisible()
    await page.evaluate(() => {
        localStorage.setItem("app_lang", "en")
        window.dispatchEvent(new Event("lang_change"))
    })
    await expect(card.getByText("Exemption Application Under Review", { exact: true })).toBeVisible()
    await expect(card.getByText("Your exemption application is currently under review. Once all applicable exemption reviews are complete, you can proceed with your certification registration and payment.", { exact: true })).toBeVisible()
    await expect(card.getByText("View Your Certification Registration", { exact: true })).toBeVisible()
    await card.click()
    await expect(page).toHaveURL(new RegExp(`/checkout/${blockedBundleID}$`))
})

test("已有免考待上传时仍可从商城为另一科目独立建单", async ({ page }) => {
    const parallelBundleID = "bundle-parallel-exemption-applications"
    const stageID = "stage-parallel-exemption-applications"
    const pendingUnitID = "unit-exemption-pending-upload"
    const availableUnitID = "unit-exemption-available"
    const pendingQualificationID = "qualification-exemption-pending-upload"
    const availableQualificationID = "qualification-exemption-available"
    let applicationOrderBody: unknown

    const blocker = {
        blocker_type: "EXEMPTION_DOCUMENTS_PENDING_UPLOAD",
        description: "one exemption application still requires documents",
        details: [pendingUnitID],
    }
    const parallelBundle = {
        ...bundle,
        bundle_id: parallelBundleID,
        name: "Parallel Exemption Applications",
        stages: [{
            stage_id: stageID,
            name: "L1",
            units: [
                {
                    unit_id: pendingUnitID,
                    name: "L1A Finance",
                    allow_exemption: true,
                    exemption_quals: [pendingQualificationID],
                },
                {
                    unit_id: availableUnitID,
                    name: "L1B Fintech",
                    allow_exemption: true,
                    exemption_quals: [availableQualificationID],
                },
            ],
        }],
        eligibility: { eligible: false, can_purchase: false, can_unlock: false, blockers: [blocker] },
        purchase_state: {
            ...bundle.purchase_state,
            eligibility: { eligible: false, can_purchase: false, can_unlock: false, blockers: [blocker] },
            exemption_options: {
                stages: [{
                    stage_id: stageID,
                    stage_name: "L1",
                    units: [
                        {
                            unit_id: pendingUnitID,
                            unit_name: "L1A Finance",
                            allow_exemption: true,
                            qualified: false,
                            exemption_quals: [{ qual_id: pendingQualificationID, name: "Finance Exemption" }],
                        },
                        {
                            unit_id: availableUnitID,
                            unit_name: "L1B Fintech",
                            allow_exemption: true,
                            qualified: false,
                            exemption_quals: [{ qual_id: availableQualificationID, name: "Fintech Exemption" }],
                        },
                    ],
                }],
            },
        },
    }

    await installCandidateApiMocks(page, ({ pathname, url, method, body }) => {
        if (pathname === "/api/mall/bundles" && method === "GET") return { data: { bundles: [parallelBundle] } }
        if (pathname === `/api/mall/bundles/${parallelBundleID}` && method === "GET") return { data: parallelBundle }
        if (pathname === "/api/credentials/definitions") {
            return {
                data: {
                    definitions: [
                        { cred_def_ulid: pendingQualificationID, name: "Finance Exemption", respath: "/gcreds/core/finance" },
                        { cred_def_ulid: availableQualificationID, name: "Fintech Exemption", respath: "/gcreds/core/fintech" },
                    ],
                },
            }
        }
        if (pathname === "/api/credentials/applications") {
            const qualificationID = String(url.searchParams.get("cred_def_ulid") || "")
            return {
                data: {
                    applications: qualificationID === pendingQualificationID
                        ? [{
                            app_ulid: "application-finance-pending-upload",
                            cred_def_ulid: pendingQualificationID,
                            status: "APPLICATION_STATUS_PENDING_UPLOAD",
                        }]
                        : [],
                },
            }
        }
        if (pathname === "/api/credentials/application-orders" && method === "GET") {
            return {
                data: {
                    orders: [{
                        application_order_ulid: "application-order-finance-pending-upload",
                        order_status: "UPLOAD_READY",
                        items: [{ qual_id: pendingQualificationID, item_status: "PENDING" }],
                    }],
                },
            }
        }
        if (pathname === "/api/credentials/application-orders" && method === "POST") {
            applicationOrderBody = body
            return {
                data: {
                    application_order_ulid: "application-order-fintech-under-review",
                    order_status: "UNDER_REVIEW",
                },
            }
        }
        return undefined
    })

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    const card = page.locator(`[data-testid="certification-card"][data-bundle-id="${parallelBundleID}"]`)
    await expect(card.getByText("继续选择免考", { exact: true })).toBeVisible()
    await card.click()
    await expect(page).toHaveURL(new RegExp(`/checkout/${parallelBundleID}$`))

    await page.locator(`[data-testid="checkout-exemption-apply"][data-unit-id="${availableUnitID}"]`).click()
    await page.locator(`[data-testid="checkout-create-qualification-order"][data-unit-id="${availableUnitID}"]`).click()
    await page.getByTestId("checkout-confirm-qualification-order").click()

    await expect.poll(() => applicationOrderBody).toEqual({
        pipeline_cc_ulid: pipelineID,
        bundle_ulid: parallelBundleID,
        qual_ulids: [availableQualificationID],
    })
})

test("终审资格已有待上传申请时仍可为另一资格独立建单", async ({ page }) => {
    const pendingQualificationID = "qualification-final-pending-upload"
    const newQualificationID = "qualification-final-new-order"
    const sourceBundleID = "retired-bundle-final-qualification"
    let applicationOrderBody: unknown
    let bundleListRequests = 0

    await installCandidateApiMocks(page, ({ pathname, url, method, body }) => {
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) {
            return {
                data: {
                    instance: { pipeline_ulid: pipelineInstanceID },
                    bundle_ulid: sourceBundleID,
                    config: {
                        pipeline_cc_ulid: pipelineID,
                        name: "Parallel Final Qualifications",
                        stages: [],
                        final_audit_quals: [
                            { qual_ulid: pendingQualificationID, name_hint: "Pending Upload Qualification" },
                            { qual_ulid: newQualificationID, name_hint: "New Qualification" },
                        ],
                    },
                    next_step: { action: "final_qualification" },
                    pipeline_status: "PIPELINE_STATUS_WAIT_FINAL_ELIG",
                },
            }
        }
        if (pathname === "/api/credentials/definitions") {
            return {
                data: {
                    definitions: [
                        {
                            cred_def_ulid: pendingQualificationID,
                            name: "Pending Upload Qualification",
                            latest_application: {
                                app_ulid: "application-final-pending-upload",
                                cred_def_ulid: pendingQualificationID,
                                status: "APPLICATION_STATUS_PENDING_UPLOAD",
                            },
                        },
                        { cred_def_ulid: newQualificationID, name: "New Qualification" },
                    ],
                },
            }
        }
        if (pathname === "/api/credentials/applications") {
            const qualificationID = String(url.searchParams.get("cred_def_ulid") || "")
            return {
                data: {
                    applications: qualificationID === pendingQualificationID
                        ? [{
                            app_ulid: "application-final-pending-upload",
                            cred_def_ulid: pendingQualificationID,
                            status: "APPLICATION_STATUS_PENDING_UPLOAD",
                        }]
                        : [],
                },
            }
        }
        if (pathname === "/api/credentials/qualifications") {
            return {
                data: {
                    qualifications: [
                        { qual_id: pendingQualificationID, eligible: false },
                        { qual_id: newQualificationID, eligible: false },
                    ],
                },
            }
        }
        if (pathname === "/api/mall/bundles") bundleListRequests += 1
        if (pathname === "/api/credentials/application-orders" && method === "POST") {
            applicationOrderBody = body
            return {
                data: {
                    application_order_ulid: "application-order-final-new",
                    order_status: "UNDER_REVIEW",
                },
            }
        }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}`, { waitUntil: "domcontentloaded" })
    const action = page.getByTestId("final-qualification-action")
    await expect(action).toBeVisible()
    await expect(action).toContainText("提交资格认证申请")
    await action.click()

    await expect.poll(() => applicationOrderBody).toEqual({
        pipeline_cc_ulid: pipelineID,
        bundle_ulid: sourceBundleID,
        qual_ulids: [newQualificationID],
    })
    expect(bundleListRequests).toBe(0)
    await expect(page).toHaveURL(new RegExp(`/certifications/${pipelineID}$`))
})

test("资格申请页路由参数变化时刷新对应资格", async ({ page }) => {
    const initialQualificationID = "qualification-route-initial"
    const redirectedQualificationID = "qualification-route-redirected"

    await installCandidateApiMocks(page, ({ pathname, url }) => {
        if (pathname === "/api/credentials/definitions") {
            const qualificationIDs = String(url.searchParams.get("qual_ulids") || "")
            const qualificationID = qualificationIDs === redirectedQualificationID
                ? redirectedQualificationID
                : initialQualificationID
            return {
                data: {
                    definitions: [{
                        cred_def_ulid: qualificationID,
                        name: qualificationID === redirectedQualificationID
                            ? "Redirected Qualification"
                            : "Initial Qualification",
                        category: "Exemption",
                        respath: `/gcreds/core/${qualificationID}`,
                    }],
                },
            }
        }
        if (pathname === "/api/credentials/applications") return { data: { applications: [] } }
        return undefined
    })

    await page.goto("/credentials", { waitUntil: "domcontentloaded" })
    await expect(page.getByText("Initial Qualification", { exact: true })).toBeVisible()

    await page.evaluate((qualificationID) => {
        window.history.pushState({}, "", `/credentials?qual_ulids=${qualificationID}`)
        window.dispatchEvent(new PopStateEvent("popstate"))
    }, redirectedQualificationID)

    await expect(page.getByText("Redirected Qualification", { exact: true })).toBeVisible()
    await expect(page.getByText("Initial Qualification", { exact: true })).toHaveCount(0)
})

test("已持有有效资格的课程自动免考且不可取消", async ({ page }) => {
    const stageID = "stage-auto-exemption"
    const unitID = "unit-auto-exemption"
    const includedUnits = [
        { unit_id: "unit-foundation", name: "CFtP Foundation Course", amount: 220000 },
        { unit_id: "unit-finance", name: "L1A Finance", amount: 75000 },
        { unit_id: "unit-fintech", name: "L1B Fintech", amount: 75000 },
    ]
    const qualificationID = "qualification-auto-exemption"
    const applicationID = "application-auto-exemption-approved"
    const automaticExemptionBundle = {
        ...bundle,
        stages: [{
            stage_id: stageID,
            name: "Automatic Exemption Stage",
            sort_order: 1,
            units: [
                { unit_id: unitID, name: "CFtA Course" },
                ...includedUnits.map(({ unit_id, name }) => ({ unit_id, name })),
            ],
        }],
        purchase_state: {
            ...bundle.purchase_state,
            exemption_options: {
                stages: [{
                    index: 0,
                    stage_id: stageID,
                    stage_name: "Automatic Exemption Stage",
                    units: [{
                        unit_id: unitID,
                        unit_name: "CFtA Course",
                        allow_exemption: true,
                        qualified: true,
                        exemption_quals: [{
                            qual_id: qualificationID,
                            name: "CFtA Certification",
                            eligible: true,
                            credential_status: "CREDENTIAL_STATUS_ACTIVE",
                        }],
                    }],
                }],
            },
        },
    }
    let purchaseBody: unknown
    const pricingModes: string[] = []

    await installCandidateApiMocks(page, ({ pathname, url, method, body }) => {
        if (pathname === `/api/mall/bundles/${bundleID}` && method === "GET") return { data: automaticExemptionBundle }
        if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) {
            pricingModes.push(String(url.searchParams.get("payment_mode") || ""))
            return {
                data: {
                    can_checkout: true,
                    preview_pay_amount: 395000,
                    total_saved_amount: 5000,
                    units_preview: [{ unit_cc_ulid: unitID, exemption_status: "GRANTED" }],
                    pricing_detail_json: JSON.stringify({
                        pipelines: [{
                            pipeline_gpath: pipelineGpath,
                            enrollment_fee: { amount: 20000, currency: "USD" },
                        }],
                        units: [
                            {
                                unit_id: unitID,
                                access: { amount: 10000, currency: "USD" },
                                exemption: { amount: 5000, currency: "USD" },
                            },
                            ...includedUnits.map(({ unit_id, amount }) => ({
                                unit_id,
                                access: { amount, currency: "USD" },
                            })),
                        ],
                        memberships: [],
                    }),
                },
            }
        }
        if (pathname === "/api/credentials/definitions") {
            return { data: { definitions: [{ cred_def_ulid: qualificationID, name: "CFtA Certification" }] } }
        }
        if (pathname === "/api/credentials/applications") {
            return {
                data: {
                    applications: [{
                        app_ulid: applicationID,
                        cred_def_ulid: qualificationID,
                        status: "APPLICATION_STATUS_APPROVED",
                    }],
                },
            }
        }
        if (pathname === `/api/credentials/applications/${applicationID}`) {
            return {
                data: {
                    app_ulid: applicationID,
                    status: "APPLICATION_STATUS_APPROVED",
                    files: [{
                        file_hash: "employment-proof-hash",
                        file_name: "employment-proof.pdf",
                        file_ext: ".pdf",
                        view_url: "https://files.example/employment-proof.pdf?signature=temporary",
                    }],
                },
            }
        }
        if (pathname === "/api/user/me") return { data: candidateUser }
        if (pathname === "/api/user/profile" && method === "PUT") return { data: { success: true } }
        if (pathname === `/api/mall/bundles/${bundleID}/purchase` && method === "POST") {
            purchaseBody = body
            return {
                data: {
                    bundle_order_ulid: "order-auto-exemption",
                    order_status: "COMPLETED",
                },
            }
        }
        return undefined
    })

    await page.goto(`/checkout/${bundleID}`, { waitUntil: "domcontentloaded" })

    await expect(page.locator(`[data-testid="checkout-exemption-apply"][data-unit-id="${unitID}"]`)).toHaveCount(0)
    await expect(page.locator(`[data-testid="checkout-exemption-waive"][data-unit-id="${unitID}"]`)).toHaveCount(0)
    await expect(page.getByText("系统自动免考", { exact: true })).toBeVisible()
    const qualificationCard = page.locator(".checkout-unit-card").filter({
        has: page.getByText("CFtA Course", { exact: true }),
    })
    await qualificationCard.getByRole("button", { name: "查看证明材料", exact: true }).click()
    const uploadedFilesDialog = page.getByRole("dialog", { name: "已上传文件" })
    await expect(uploadedFilesDialog.getByText("employment-proof.pdf", { exact: true })).toBeVisible()
    await expect(uploadedFilesDialog.getByRole("link", { name: "查看", exact: true })).toHaveAttribute(
        "href",
        "https://files.example/employment-proof.pdf?signature=temporary",
    )
    await uploadedFilesDialog.getByRole("button", { name: "关闭", exact: true }).click()
    await expect(page.getByTestId("checkout-included-items")).toBeVisible()
    await expect(page.getByTestId("checkout-included-item")).toHaveCount(5)
    const exemptionItem = page.locator(`[data-testid="checkout-included-item"][data-item-id="${unitID}"]`)
    await expect(exemptionItem).toContainText("免考认定费")
    await expect(exemptionItem).toContainText("50")
    const enrollmentFeeItem = page.locator(`[data-testid="checkout-included-item"][data-item-id="${pipelineGpath}"]`)
    await expect(enrollmentFeeItem).toContainText("报名费")
    await expect(enrollmentFeeItem).toContainText("一次性费用")
    for (const unit of includedUnits) {
        const item = page.locator(`[data-testid="checkout-included-item"][data-item-id="${unit.unit_id}"]`)
        await expect(item).toContainText(unit.name)
        await expect(item).toContainText((unit.amount / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }))
    }
    await expect(page.locator(".checkout-step-one-title")).toContainText("模块免考")
    await expect(page.locator(".checkout-total")).toContainText("总费用")
    await expect(page.locator(".checkout-total")).toContainText("3,950")
    const totalPrecedesPaperSelection = await page.locator(".checkout-total").evaluate((total) => {
        const paperSelection = document.querySelector(".checkout-step-one-title")
        return Boolean(paperSelection && (total.compareDocumentPosition(paperSelection) & Node.DOCUMENT_POSITION_FOLLOWING))
    })
    expect(totalPrecedesPaperSelection).toBe(true)
    expect(pricingModes).toContain("FULL_PIPELINE")

    await page.getByRole("button", { name: "中文 / EN" }).click()
    await expect(page.locator(".checkout-step-one-title")).toContainText("Module Exemptions")
    await expect(qualificationCard.getByRole("button", { name: "View Supporting Documents", exact: true })).toBeVisible()
    await expect(enrollmentFeeItem).toContainText("Enrollment fee")
    await expect(enrollmentFeeItem).toContainText("One-time Fee")
    await expect(page.locator(`[data-testid="checkout-included-item"][data-item-id="unit-foundation"]`)).toContainText("CFtP Foundation Course")
    await expect(page.locator(`[data-testid="checkout-included-item"][data-item-id="unit-finance"]`)).toContainText("L1A Finance")
    await expect(page.locator(`[data-testid="checkout-included-item"][data-item-id="unit-fintech"]`)).toContainText("L1B Fintech")
    await expect(page.locator(".checkout-total")).toContainText("Total Fee")

    await page.getByTestId("checkout-selection-next").click()
    await waitForCheckoutProfile(page)
    await page.getByTestId("checkout-agreement").check()
    await page.getByTestId("checkout-next").click()
    await expect(page.getByTestId("checkout-step-review")).toBeVisible()
    const reviewLineItems = page.getByTestId("checkout-review-line-items")
    await expect(reviewLineItems.getByTestId("checkout-review-line-item")).toHaveCount(5)
    await expect(reviewLineItems.locator(`[data-item-id="${pipelineGpath}"]`)).toContainText("Enrollment fee")
    await expect(reviewLineItems.locator(`[data-item-id="${pipelineGpath}"]`)).toContainText("One-time Fee")
    await expect(reviewLineItems.locator(`[data-item-id="${unitID}"]`)).toContainText("Exemption recognition fee")
    await expect(reviewLineItems.locator('[data-item-id="unit-fintech"]')).toContainText("L1B Fintech")
    const confirmPay = page.getByTestId("checkout-confirm-pay")
    await expect(confirmPay).toBeVisible()
    await expect(confirmPay).toBeEnabled()
    await confirmPay.click()

    await expect(page).toHaveURL(/\/checkout\/success\/order-auto-exemption/)
    expect(purchaseBody).toEqual({
        payment_mode: "FULL_PIPELINE",
        selected_exemptions_json: JSON.stringify({
            [pipelineID]: {
                stages: [{
                    stage_cc_ulid: stageID,
                    exempted_unit_cc_ulids: [unitID],
                    waived_unit_cc_ulids: [],
                }],
            },
        }),
    })
})

test("系统资格、自动免考和按原价购买以管线维度提交完整决定", async ({ page }) => {
    const systemStageID = "stage-system-decision"
    const visibleStageID = "stage-visible-decisions"
    const systemUnitID = "unit-system-decision"
    const unqualifiedSystemUnitID = "unit-system-unqualified-decision"
    const grantedUnitID = "unit-granted-decision"
    const waivedUnitID = "unit-waived-decision"
    const systemQualificationID = "qualification-system-decision"
    const grantedQualificationID = "qualification-granted-decision"
    const waivedQualificationID = "qualification-waived-decision"
    let pricingSelections: unknown
    const pricingModes: string[] = []

    const decisionBundle = {
        ...bundle,
        stages: [
            {
                stage_id: systemStageID,
                name: "System Stage",
                units: [
                    { unit_id: systemUnitID, name: "System Course" },
                    { unit_id: unqualifiedSystemUnitID, name: "Unqualified System Course" },
                ],
            },
            {
                stage_id: visibleStageID,
                name: "Visible Stage",
                sort_order: 1,
                units: [
                    { unit_id: grantedUnitID, name: "Granted Course" },
                    { unit_id: waivedUnitID, name: "Full Price Course" },
                ],
            },
        ],
        purchase_state: {
            ...bundle.purchase_state,
            exemption_options: {
                stages: [
                    {
                        stage_id: systemStageID,
                        stage_name: "System Stage",
                        units: [
                            {
                                unit_id: systemUnitID,
                                unit_name: "System Course",
                                allow_exemption: true,
                                qualified: true,
                                exemption_quals: [{ qual_id: systemQualificationID, name: "System Qualification" }],
                            },
                            {
                                unit_id: unqualifiedSystemUnitID,
                                unit_name: "Unqualified System Course",
                                allow_exemption: true,
                                qualified: false,
                                exemption_quals: [{ qual_id: systemQualificationID, name: "System Qualification" }],
                            },
                        ],
                    },
                    {
                        stage_id: visibleStageID,
                        stage_name: "Visible Stage",
                        sort_order: 1,
                        units: [
                            {
                                unit_id: grantedUnitID,
                                unit_name: "Granted Course",
                                allow_exemption: true,
                                qualified: true,
                                exemption_quals: [{
                                    qual_id: grantedQualificationID,
                                    name: "Granted Qualification",
                                    eligible: true,
                                    credential_status: "CREDENTIAL_STATUS_ACTIVE",
                                }],
                            },
                            {
                                unit_id: waivedUnitID,
                                unit_name: "Full Price Course",
                                allow_exemption: true,
                                qualified: false,
                                exemption_quals: [{ qual_id: waivedQualificationID, name: "Waived Qualification" }],
                            },
                        ],
                    },
                ],
            },
        },
    }
    const expectedSelections = {
        [pipelineID]: {
            stages: [
                {
                    stage_cc_ulid: systemStageID,
                    exempted_unit_cc_ulids: [],
                    waived_unit_cc_ulids: [systemUnitID, unqualifiedSystemUnitID],
                },
                {
                    stage_cc_ulid: visibleStageID,
                    exempted_unit_cc_ulids: [grantedUnitID],
                    waived_unit_cc_ulids: [waivedUnitID],
                },
            ],
        },
    }

    await installCandidateApiMocks(page, ({ pathname, url, method }) => {
        if (pathname === `/api/mall/bundles/${bundleID}` && method === "GET") return { data: decisionBundle }
        if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) {
            pricingSelections = JSON.parse(url.searchParams.get("selected_exemptions_json") || "{}")
            const requestedPaymentMode = String(url.searchParams.get("payment_mode") || "")
            pricingModes.push(requestedPaymentMode)
            return {
                data: {
                    can_checkout: JSON.stringify(pricingSelections) === JSON.stringify(expectedSelections),
                    checkout_blocker_reason: "EXEMPTIONS_UNCONFIRMED_WAIVER",
                    preview_pay_amount: requestedPaymentMode === "BY_STAGE" ? 65000 : 145000,
                    units_preview: [
                        { unit_cc_ulid: systemUnitID, exemption_status: "GRANTED" },
                        { unit_cc_ulid: grantedUnitID, exemption_status: "GRANTED" },
                    ],
                    pricing_detail_json: JSON.stringify({
                        units: [
                            { unit_id: systemUnitID, access: { amount: 70000, currency: "USD" } },
                            { unit_id: unqualifiedSystemUnitID, access: { amount: 65000, currency: "USD" } },
                            { unit_id: grantedUnitID, access: { amount: 75000, currency: "USD" } },
                            { unit_id: waivedUnitID, access: { amount: 80000, currency: "USD" } },
                        ],
                    }),
                },
            }
        }
        if (pathname === "/api/credentials/definitions") {
            return {
                data: {
                    definitions: [
                        {
                            cred_def_ulid: systemQualificationID,
                            name: "System Qualification",
                            respath: "/gcreds/core/system/internal",
                        },
                        {
                            cred_def_ulid: grantedQualificationID,
                            name: "Granted Qualification",
                            respath: "/gcreds/core/granted",
                        },
                        {
                            cred_def_ulid: waivedQualificationID,
                            name: "Waived Qualification",
                            respath: "/gcreds/core/waived",
                        },
                    ],
                },
            }
        }
        if (pathname === "/api/credentials/applications") return { data: { applications: [] } }
        if (pathname === "/api/credentials/application-orders") {
            return {
                data: {
                    orders: [{
                        application_order_ulid: "existing-decision-order",
                        order_status: "UPLOAD_READY",
                        items: [{ qual_id: grantedQualificationID, item_status: "APPROVED" }],
                    }],
                },
            }
        }
        if (pathname === "/api/user/me") return { data: candidateUser }
        return undefined
    })

    await page.goto(`/checkout/${bundleID}`, { waitUntil: "domcontentloaded" })
    await expect(page.locator(".checkout-unit-card").getByText("System Course", { exact: true })).toHaveCount(0)
    await expect(page.locator(".checkout-unit-card").getByText("Unqualified System Course", { exact: true })).toHaveCount(0)
    await expect(page.getByText("系统自动免考", { exact: true }).first()).toBeVisible()
    await page.locator(`[data-testid="checkout-exemption-waive"][data-unit-id="${waivedUnitID}"]`).click()
    await expect(page.getByTestId("checkout-included-items").getByText("Full Price Course", { exact: true })).toBeVisible()
    await expect(page.getByTestId("checkout-included-items").getByText("System Course", { exact: true })).toHaveCount(0)
    await expect(page.getByTestId("checkout-included-items").getByText("Unqualified System Course", { exact: true })).toBeVisible()
    await expect(page.locator(".checkout-total")).toContainText("1,450")
    await page.getByTestId("checkout-selection-next").click()

    await expect(page.getByTestId("checkout-step-registration")).toBeVisible()
    expect(pricingSelections).toEqual(expectedSelections)
    await waitForCheckoutProfile(page)
    await page.getByTestId("checkout-agreement").check()
    await page.getByTestId("checkout-next").click()
    await expect(page.getByTestId("checkout-step-review")).toBeVisible()
    const stagePaymentOption = page.getByTestId("checkout-stage-payment-option")
    const stagePaymentToggle = page.getByTestId("checkout-stage-payment-toggle")
    await expect(stagePaymentOption).toBeHidden()
    await expect(stagePaymentToggle).toHaveAttribute("aria-expanded", "false")
    await stagePaymentToggle.click()
    await expect(stagePaymentOption).toBeVisible()
    await expect(stagePaymentToggle).toHaveAttribute("aria-expanded", "true")
    await stagePaymentOption.locator('input[type="radio"][value="BY_STAGE"]').check()
    await expect(page.getByTestId("checkout-step-review").getByText(/\$650/, { exact: true }).last()).toBeVisible()
    expect(pricingModes).toContain("BY_STAGE")
})

test("资格审核轮询刷新后继续隐藏系统管理资格", async ({ page }) => {
    const pollingBundleID = "bundle-system-filter-polling"
    const visibleQualificationID = "qualification-review-polling"
    const systemQualificationID = "qualification-system-polling"
    let applicationStatus = "APPLICATION_STATUS_PENDING"
    let bundleRequests = 0
    const pollingBundle = {
        ...bundle,
        bundle_id: pollingBundleID,
        stages: [{
            stage_id: "stage-review-polling",
            name: "Review Polling Stage",
            sort_order: 1,
            units: [
                { unit_id: "unit-review-polling", name: "Reviewed Course" },
                { unit_id: "unit-system-polling", name: "System Only Course" },
            ],
        }],
        purchase_state: {
            ...bundle.purchase_state,
            exemption_options: {
                stages: [{
                    stage_id: "stage-review-polling",
                    stage_name: "Review Polling Stage",
                    units: [
                        {
                            unit_id: "unit-review-polling",
                            unit_name: "Reviewed Course",
                            allow_exemption: true,
                            qualified: false,
                            exemption_quals: [{ qual_id: visibleQualificationID, name: "Reviewed Qualification" }],
                        },
                        {
                            unit_id: "unit-system-polling",
                            unit_name: "System Only Course",
                            allow_exemption: true,
                            qualified: false,
                            exemption_quals: [{ qual_id: systemQualificationID, name: "System Managed Qualification" }],
                        },
                    ],
                }],
            },
        },
    }

    await page.clock.install()
    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === `/api/mall/bundles/${pollingBundleID}` && method === "GET") {
            bundleRequests += 1
            return { data: pollingBundle }
        }
        if (pathname === `/api/mall/bundles/${pollingBundleID}/pricing-detail`) {
            return { data: { units: [], memberships: [] } }
        }
        if (pathname === "/api/credentials/definitions") {
            return {
                data: {
                    definitions: [
                        { cred_def_ulid: visibleQualificationID, name: "Reviewed Qualification", respath: "/gcreds/core/reviewed" },
                        { cred_def_ulid: systemQualificationID, name: "System Managed Qualification", respath: "/gcreds/core/system/internal" },
                    ],
                },
            }
        }
        if (pathname === "/api/credentials/applications") {
            return { data: { applications: [{ app_ulid: "application-review-polling", status: applicationStatus }] } }
        }
        return undefined
    })

    await page.goto(`/checkout/${pollingBundleID}`, { waitUntil: "domcontentloaded" })
    await expect(page.getByText("Reviewed Course", { exact: true })).toBeVisible()
    await expect(page.getByText("System Only Course", { exact: true })).toHaveCount(0)

    applicationStatus = "APPLICATION_STATUS_APPROVED"
    await page.clock.fastForward(30_000)
    await expect.poll(() => bundleRequests).toBeGreaterThan(1)
    await expect(page.getByText("System Only Course", { exact: true })).toHaveCount(0)
})

test("结账资格申请提供模板下载与材料列表", async ({ page }) => {
    const stageID = "stage-template-application"
    const unitID = "unit-template-application"
    const qualificationID = "qualification-template-application"
    const systemUnitID = "unit-system-qualification"
    const systemQualificationID = "qualification-system-only"
    let uploadRequest: any
    let submitRequest: any
    let pricingSelections: any
    let applicationStatus = "APPLICATION_STATUS_PENDING_UPLOAD"
    let applicationOrderRequests = 0
    const checkoutBundle = {
        ...bundle,
        stages: [{
            stage_id: stageID,
            name: "Template Application Stage",
            sort_order: 1,
            units: [
                { unit_id: unitID, name: "Template Application Course" },
                { unit_id: systemUnitID, name: "System Only Course" },
            ],
        }],
        purchase_state: {
            ...bundle.purchase_state,
            exemption_options: {
                stages: [{
                    index: 0,
                    stage_id: stageID,
                    stage_name: "Template Application Stage",
                    units: [
                        {
                            unit_id: unitID,
                            unit_name: "Template Application Course",
                            allow_exemption: true,
                            qualified: false,
                            exemption_quals: [{ qual_id: qualificationID, name: "Work Experience Qualification" }],
                        },
                        {
                            unit_id: systemUnitID,
                            unit_name: "System Only Course",
                            allow_exemption: true,
                            qualified: false,
                            exemption_quals: [{ qual_id: systemQualificationID, name: "System Managed Qualification" }],
                        },
                    ],
                }],
            },
        },
    }
    const checkoutBundleWithApplicationEligibility = () => {
        const blockerType = applicationStatus === "APPLICATION_STATUS_PENDING"
            ? "EXEMPTION_UNDER_REVIEW"
            : "EXEMPTION_DOCUMENTS_PENDING_UPLOAD"
        const eligibility = {
            can_purchase: false,
            can_unlock: false,
            blockers: [{ blocker_type: blockerType, details: [unitID] }],
        }
        return {
            ...checkoutBundle,
            eligibility,
            purchase_state: {
                ...checkoutBundle.purchase_state,
                eligibility,
            },
        }
    }

    await page.route("https://uploads.example/**", async (route) => {
        await route.fulfill({ status: 200, body: "" })
    })
    await installCandidateApiMocks(page, ({ pathname, url, method, body }) => {
        if (pathname === `/api/mall/bundles/${bundleID}` && method === "GET") {
            return { data: checkoutBundleWithApplicationEligibility() }
        }
        if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) {
            pricingSelections = JSON.parse(url.searchParams.get("selected_exemptions_json") || "{}")
            const reviewGranted = applicationStatus === "APPLICATION_STATUS_APPROVED"
            return {
                data: {
                    preview_pay_amount: reviewGranted ? 115000 : 155000,
                    units_preview: [{ unit_cc_ulid: unitID, exemption_status: reviewGranted ? "GRANTED" : "IN_PROGRESS" }],
                    pricing_detail_json: JSON.stringify({
                        pipelines: [{ pipeline_gpath: pipelineGpath, enrollment_fee: { amount: 20000, currency: "USD" } }],
                        units: [
                            {
                                unit_id: unitID,
                                access: { amount: 60000, currency: "USD" },
                                exemption: { amount: 20000, currency: "USD" },
                            },
                            { unit_id: systemUnitID, access: { amount: 75000, currency: "USD" } },
                        ],
                    }),
                },
            }
        }
        if (pathname === "/api/credentials/definitions") {
            return {
                data: {
                    definitions: [
                        {
                            cred_def_ulid: qualificationID,
                            name: "Work Experience Qualification",
                            description: "Upload signed work experience evidence.",
                            respath: "/gcreds/core/work-experience",
                            file_constraints: [{
                                name: "Employment Certificate",
                                display_name: "雇佣证明",
                                type: 2,
                                is_required: true,
                            }],
                            attachments: [{
                                attachment_id: "checkout-template-1",
                                name: "工作经验证明模板",
                                file_name: "work-experience-template.docx",
                                file_size: 4096,
                                download_url: "https://downloads.example/work-experience-template.docx",
                            }],
                        },
                        {
                            cred_def_ulid: systemQualificationID,
                            name: "System Managed Qualification",
                            respath: "/gcc/credential/system/internal-certification",
                            file_constraints: [],
                        },
                    ],
                },
            }
        }
        if (pathname === "/api/credentials/applications") {
            return {
                data: {
                    applications: [{
                        app_ulid: "application-template-pending-upload",
                        cred_def_ulid: qualificationID,
                        status: applicationStatus,
                    }],
                },
            }
        }
        if (pathname === "/api/credentials/application-orders") {
            applicationOrderRequests += 1
            return {
                data: {
                    orders: [{
                        application_order_ulid: "active-template-order",
                        order_status: "UPLOAD_READY",
                        items: [{ qual_id: qualificationID, item_status: "PENDING" }],
                    }],
                },
            }
        }
        if (pathname === "/api/credentials/upload-url" && method === "POST") {
            uploadRequest = body
            return {
                data: {
                    upload_url: "https://uploads.example/employment-certificate.pdf",
                    file_key: "credentials/employment-certificate.pdf",
                    signed_headers: {},
                },
            }
        }
        if (pathname === "/api/credentials/submit" && method === "POST") {
            submitRequest = body
            applicationStatus = "APPLICATION_STATUS_PENDING"
            return { data: { app_ulid: "application-template-pending-upload", cred_def_ulid: qualificationID, status: "PENDING" } }
        }
        if (pathname === "/api/credentials/applications/application-template-pending-upload") {
            return { data: { files: submitRequest.files.map((file: any) => ({ ...file, view_url: "https://files.example/submitted.pdf" })) } }
        }
        return undefined
    })

    await page.goto(`/checkout/${bundleID}`, { waitUntil: "domcontentloaded" })
    const blockerPanel = page.getByTestId("checkout-eligibility-blockers")
    await expect(blockerPanel.getByRole("heading", { name: "流程暂未继续", exact: true })).toBeVisible()
    await expect(blockerPanel.getByText("您的免考申请材料尚未提交，请在下方或者前往【资格认证申请】上传并提交材料，待审核通过后，再完成认证报名支付。", { exact: true })).toBeVisible()
    await expect(page.locator(".checkout-unit-card").getByText("System Only Course", { exact: true })).toHaveCount(0)
    await expect.poll(() => pricingSelections).toEqual({
        [pipelineID]: {
            stages: [{
                stage_cc_ulid: stageID,
                exempted_unit_cc_ulids: [],
                waived_unit_cc_ulids: [systemUnitID],
            }],
        },
    })
    await expect(page.locator(`[data-testid="checkout-exemption-apply"][data-unit-id="${unitID}"]`)).toHaveCount(0)

    await expect(page.getByRole("heading", { name: "工作经验证明模板", exact: true })).toBeVisible()
    await expect(page.getByRole("link", { name: "预览模板" })).toHaveCount(0)
    await expect(page.getByRole("link", { name: "下载模板" })).toHaveAttribute("download", "work-experience-template.docx")
    const materialRow = page.locator('[data-material-usage="Employment Certificate"]')
    await expect(materialRow.getByText("雇佣证明", { exact: true })).toBeVisible()
    await expect(materialRow.getByText("必填", { exact: true })).toBeVisible()
    await expect(materialRow.getByRole("button", { name: "选择文件", exact: true })).toBeVisible()
    await expect(page.locator(`[id="qualification-file-${unitID}-Employment Certificate"]`)).toHaveCount(1)

    const qualificationCard = page.locator(".checkout-unit-card").filter({
        has: page.getByText("Template Application Course", { exact: true }),
    })
    await expect(qualificationCard.getByRole("button", { name: "上传证明材料", exact: true })).toHaveCount(0)
    await expect(qualificationCard.getByRole("button", { name: "取消", exact: true })).toHaveCount(0)
    await expect(qualificationCard.getByRole("button", { name: "提交审核", exact: true })).toBeVisible()

    await page.locator(`[id="qualification-file-${unitID}-Employment Certificate"]`).setInputFiles({
        name: "employment-certificate.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("pdf-content"),
    })
    await expect(page.getByText("employment-certificate.pdf 上传成功", { exact: true })).toBeVisible()
    await expect(qualificationCard.getByRole("link", { name: "预览", exact: true })).toHaveAttribute("href", /^blob:/)

    const fileChooserPromise = page.waitForEvent("filechooser")
    await qualificationCard.getByRole("button", { name: "更换", exact: true }).click()
    const fileChooser = await fileChooserPromise
    await fileChooser.setFiles({
        name: "replacement-certificate.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("replacement-pdf-content"),
    })
    await expect(page.getByText("replacement-certificate.pdf 上传成功", { exact: true })).toBeVisible()

    await qualificationCard.getByRole("button", { name: "删除", exact: true }).click()
    await expect(page.getByText("replacement-certificate.pdf 上传成功", { exact: true })).toHaveCount(0)
    await page.getByRole("button", { name: "提交审核", exact: true }).click()
    await expect(page.getByText("请先上传所有必填证明材料后再提交", { exact: true })).toBeVisible()
    expect(submitRequest).toBeUndefined()

    await page.locator(`[id="qualification-file-${unitID}-Employment Certificate"]`).setInputFiles({
        name: "employment-certificate.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("pdf-content"),
    })
    await expect(page.getByText("employment-certificate.pdf 上传成功", { exact: true })).toBeVisible()
    const initialApplicationOrderRequests = applicationOrderRequests
    await page.getByRole("button", { name: "提交审核", exact: true }).click()
    const submitConfirmDialog = page.getByTestId("checkout-qualification-submit-confirm-dialog")
    await expect(submitConfirmDialog.getByText("您的免考申请即将正式提交审核。提交后，审核期间将无法修改或删除已上传的证明材料。请在提交前确认所有申请信息及证明材料完整、准确。", { exact: true })).toBeVisible()
    await submitConfirmDialog.getByRole("button", { name: "取消", exact: true }).click()
    expect(submitRequest).toBeUndefined()
    await page.getByRole("button", { name: "提交审核", exact: true }).click()
    await submitConfirmDialog.getByRole("button", { name: "提交申请", exact: true }).click()

    expect(uploadRequest.file_usage).toBe("Employment Certificate")
    expect(submitRequest.files).toHaveLength(1)
    expect(submitRequest.files[0].file_usage).toBe("Employment Certificate")
    await expect.poll(() => applicationOrderRequests).toBeGreaterThan(initialApplicationOrderRequests)
    await expect(qualificationCard).toContainText("免考申请已提交，目前正在审核中。")
    await expect(qualificationCard).toContainText("我们正在审核你的证明材料。审核结果确定后，我们会通知你。")
    await expect(qualificationCard).not.toContainText("资格认证申请已创建，请在下方上传材料。")
    const savedMaterials = qualificationCard.getByTestId("saved-credential-materials")
    await expect(savedMaterials.getByText("employment-certificate.pdf", { exact: true })).toBeVisible()
    await expect(savedMaterials.getByRole("button", { name: "删除", exact: true })).toHaveCount(0)
    await expect(blockerPanel.getByRole("heading", { name: "免考申请审核中" })).toBeVisible()
    await expect(blockerPanel).toContainText("您的免考申请正在审核中。审核完成后，您即可继续完成认证考试报名与付款。")
    await expect(blockerPanel).not.toContainText("您的免考申请材料尚未提交")
    await expect(page.getByTestId("checkout-selection-next")).toBeDisabled()
    const reviewItem = page.locator(`[data-testid="checkout-included-item"][data-item-id="${unitID}"]`)
    await expect(reviewItem).toContainText("$600")
    await expect(reviewItem).not.toContainText("免考认定费")
    await expect(page.locator(".checkout-total")).toContainText("$1,550")

    await page.getByRole("button", { name: "中文 / EN" }).click()
    await expect(blockerPanel.getByRole("heading", { name: "Exemption Application Under Review" })).toBeVisible()
    await expect(blockerPanel).toContainText("Your exemption application is currently under review. You will be able to proceed with your certification registration and payment once the review is complete.")
    await expect(qualificationCard).toContainText("Your exemption application has been submitted and is currently under review.")
    await expect(qualificationCard).toContainText("We are reviewing your supporting documents. You will be notified once a decision has been made.")

    applicationStatus = "APPLICATION_STATUS_APPROVED"
    await page.reload({ waitUntil: "domcontentloaded" })
    await expect(reviewItem).toContainText("免考认定费")
    await expect(reviewItem).toContainText("$200")
    await expect(page.locator(".checkout-total")).toContainText("$1,150")
})

test("资格申请页允许 PendingUpload 申请上传", async ({ page }) => {
    const includedQualificationID = "qualification-active-order-included"
    let uploadRequests = 0

    await page.route("https://uploads.example/**", async (route) => {
        await route.fulfill({ status: 200, body: "" })
    })
    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === "/api/credentials/definitions") {
            return {
                data: {
                    definitions: [{
                        cred_def_ulid: includedQualificationID,
                        name: "Included Qualification",
                        category: "Exemption",
                        respath: "/gcreds/core/included",
                        file_constraints: [{
                            name: "Employment Certificate",
                            display_name: "雇佣证明",
                            type: 2,
                            is_required: true,
                        }],
                        latest_application: {
                            app_ulid: "application-active-order-pending-upload",
                            cred_def_ulid: includedQualificationID,
                            status: "APPLICATION_STATUS_PENDING_UPLOAD",
                        },
                    }],
                },
            }
        }
        if (pathname === "/api/credentials/applications") {
            return {
                data: {
                    applications: [{
                        app_ulid: "application-active-order-pending-upload",
                        cred_def_ulid: includedQualificationID,
                        status: "APPLICATION_STATUS_PENDING_UPLOAD",
                    }],
                },
            }
        }
        if (pathname === "/api/credentials/upload-url" && method === "POST") {
            uploadRequests += 1
            return {
                data: {
                    upload_url: `https://uploads.example/final-qualification-${uploadRequests}.pdf`,
                    file_key: `credentials/final-qualification-${uploadRequests}.pdf`,
                    signed_headers: {},
                },
            }
        }
        return undefined
    })

    await page.goto("/credentials", { waitUntil: "domcontentloaded" })

    const includedQualificationCard = page.locator(".credential-definition-card").filter({
        has: page.getByText("Included Qualification", { exact: true }),
    })
    await expect(includedQualificationCard.getByRole("button", { name: "上传证明材料", exact: true })).toBeEnabled()
    await expect(page.getByText("Excluded Qualification", { exact: true })).toHaveCount(0)
    await includedQualificationCard.getByRole("button", { name: "上传证明材料", exact: true }).click()
    const applyDialog = page.locator(".credentials-apply-dialog")
    await expect(applyDialog.getByText("Included Qualification", { exact: true })).toBeVisible()

    const fileInput = applyDialog.locator('[id="file-Employment Certificate"]')
    await fileInput.setInputFiles({
        name: "final-qualification.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("final-qualification-pdf"),
    })
    await expect(applyDialog.getByText("final-qualification.pdf 上传成功", { exact: true })).toBeVisible()
    await expect(applyDialog.getByRole("link", { name: "预览", exact: true })).toHaveAttribute("href", /^blob:/)

    const fileChooserPromise = page.waitForEvent("filechooser")
    await applyDialog.getByRole("button", { name: "更换", exact: true }).click()
    const fileChooser = await fileChooserPromise
    await fileChooser.setFiles({
        name: "replacement-final-qualification.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("replacement-final-qualification-pdf"),
    })
    await expect(applyDialog.getByText("replacement-final-qualification.pdf 上传成功", { exact: true })).toBeVisible()
    await expect(applyDialog.getByText("final-qualification.pdf 上传成功", { exact: true })).toHaveCount(0)

    await applyDialog.getByRole("button", { name: "删除", exact: true }).click()
    await expect(applyDialog.getByText("replacement-final-qualification.pdf 上传成功", { exact: true })).toHaveCount(0)
    await expect(applyDialog.getByRole("link", { name: "预览", exact: true })).toHaveCount(0)
    expect(uploadRequests).toBe(2)
})

test("资格申请记录详情显示完整审核备注和已上传文件", async ({ page }) => {
    const auditRemark = "材料清晰，审核已通过。\n请在后续认证流程中继续使用该资格；如资格信息发生变化，请及时联系管理员更新。"
    const fileURL = "https://files.example.com/application/evidence.pdf?signature=test"
    let auditAt = "2026-08-30T12:34:56Z"
    await installCandidateApiMocks(page, ({ pathname }) => {
        if (pathname === "/api/credentials/definitions") return { data: { definitions: [] } }
        if (pathname === "/api/credentials/applications") {
            return {
                data: {
                    applications: [
                        {
                            app_ulid: "application-without-audit-remark",
                            credential_name: "Pending Upload Qualification",
                            credential_category: "Exemption",
                            status: "APPLICATION_STATUS_PENDING_UPLOAD",
                            audit_remark: "",
                            created_at: "2026-08-29T00:00:00Z",
                        },
                        {
                            app_ulid: "application-with-audit-remark",
                            credential_name: "Approved Qualification",
                            credential_category: "Exemption",
                            status: "APPLICATION_STATUS_APPROVED",
                            audit_remark: auditRemark,
                            audit_at: "2026-08-30T12:34:56Z",
                            created_at: "2026-08-29T12:23:45Z",
                        },
                    ],
                    total: 2,
                },
            }
        }
        if (pathname === "/api/credentials/applications/application-with-audit-remark") {
            return {
                data: {
                    app_ulid: "application-with-audit-remark",
                    status: "APPLICATION_STATUS_APPROVED",
                    audit_remark: "",
                    audit_at: auditAt,
                    created_at: "2026-08-29T12:23:45Z",
                    files: [{
                        file_hash: "evidence-file-hash",
                        file_name: "employment-evidence.pdf",
                        file_ext: ".pdf",
                        file_size: 2048,
                        file_usage: "Employment Certificate",
                        view_url: fileURL,
                    }],
                },
            }
        }
        return undefined
    })

    await page.goto("/credentials", { waitUntil: "domcontentloaded" })

    await expect(page.getByText("状态", { exact: true })).toBeVisible()
    await expect(page.getByText("创建时间", { exact: true })).toBeVisible()
    await expect(page.getByText("操作", { exact: true })).toBeVisible()
    await expect(page.getByText(auditRemark, { exact: true })).toHaveCount(0)
    const viewDetailsButtons = page.getByRole("button", { name: "查看详情", exact: true })
    await expect(viewDetailsButtons).toHaveCount(1)
    const pendingUploadRow = page.locator(".application-row").filter({ has: page.getByText("Pending Upload Qualification", { exact: true }) })
    await expect(pendingUploadRow).toContainText("2026年8月29日")
    await expect(pendingUploadRow.getByRole("button", { name: "查看详情", exact: true })).toHaveCount(0)
    const approvedRow = page.locator(".application-row").filter({ has: page.getByText("Approved Qualification", { exact: true }) })
    await expect(approvedRow).toContainText("2026年8月29日")
    const viewDetailsButton = page.locator("[data-testid='application-view-details']")
    await viewDetailsButton.click()

    const applicationDetailDialog = page.getByTestId("application-detail-dialog")
    await expect(applicationDetailDialog).toBeVisible()
    await expect(applicationDetailDialog.getByText("Approved Qualification", { exact: true })).toBeVisible()
    await expect(applicationDetailDialog.getByTestId("application-submitted-at")).toHaveText(/^2026年8月29日 \d{2}:23:45$/)
    await expect(applicationDetailDialog.getByText("管理员操作时间", { exact: true })).toBeVisible()
    await expect(applicationDetailDialog.getByTestId("application-admin-action-at")).toHaveText(/^2026年8月30日 \d{2}:34:56$/)
    await expect(applicationDetailDialog.getByTestId("application-audit-remark-content")).toHaveText(auditRemark)
    await expect(applicationDetailDialog.getByText("employment-evidence.pdf", { exact: true })).toBeVisible()
    await expect(applicationDetailDialog.getByRole("link", { name: "预览", exact: true })).toHaveAttribute("href", fileURL)
    await expect(applicationDetailDialog.getByRole("link", { name: "下载", exact: true })).toHaveAttribute("download", "employment-evidence.pdf")
    await applicationDetailDialog.getByTestId("application-detail-close").click()
    await expect(applicationDetailDialog).toBeHidden()
    await expect(viewDetailsButton).toBeFocused()
    auditAt = "null"
    await viewDetailsButton.click()
    await expect(applicationDetailDialog.getByTestId("application-admin-action-at")).toHaveText("未记录")
    await applicationDetailDialog.getByTestId("application-detail-close").click()
    await page.getByRole("button", { name: "中文 / EN" }).click()
    await expect(page.getByText("Created At", { exact: true })).toBeVisible()
    await expect(pendingUploadRow).toContainText("29 Aug 2026")
    await expect(approvedRow).toContainText("29 Aug 2026")
})

test("免考选择完成后按资格创建独立订单，已拒绝资格仍可重新申请或按原价购买", async ({ page }) => {
    const selectionBundleID = "bundle-explicit-exemption-decisions"
    const stageID = "stage-explicit-exemption-decisions"
    const applyUnitID = "unit-apply-exemption"
    const waiveUnitID = "unit-waive-exemption"
    const alternateApplyQualificationID = "qualification-alternate-apply-exemption"
    const applyQualificationID = "qualification-apply-exemption"
    const waiveQualificationID = "qualification-waive-exemption"
    let applicationOrderBody: any

    const selectionBundle = {
        ...bundle,
        bundle_id: selectionBundleID,
        stages: [{
            stage_id: stageID,
            name: "Explicit Exemption Decisions",
            sort_order: 1,
            units: [
                { unit_id: applyUnitID, name: "Apply Exemption Course" },
                { unit_id: waiveUnitID, name: "Full Price Course" },
            ],
        }],
        purchase_state: {
            ...bundle.purchase_state,
            exemption_options: {
                stages: [{
                    stage_id: stageID,
                    stage_name: "Explicit Exemption Decisions",
                    units: [
                        {
                            unit_id: applyUnitID,
                            unit_name: "Apply Exemption Course",
                            allow_exemption: true,
                            qualified: false,
                            exemption_quals: [
                                { qual_id: alternateApplyQualificationID, name: "Alternate Apply Qualification" },
                                { qual_id: applyQualificationID, name: "Apply Qualification" },
                            ],
                        },
                        {
                            unit_id: waiveUnitID,
                            unit_name: "Full Price Course",
                            allow_exemption: true,
                            qualified: false,
                            exemption_quals: [{ qual_id: waiveQualificationID, name: "Waive Qualification" }],
                        },
                    ],
                }],
            },
        },
    }

    await installCandidateApiMocks(page, ({ pathname, url, method, body }) => {
        if (pathname === `/api/mall/bundles/${selectionBundleID}` && method === "GET") return { data: selectionBundle }
        if (pathname === `/api/mall/bundles/${selectionBundleID}/pricing-detail`) return { data: { can_checkout: true } }
        if (pathname === "/api/credentials/definitions") {
            return {
                data: {
                    definitions: [
                        { cred_def_ulid: alternateApplyQualificationID, name: "Alternate Apply Qualification", respath: "/gcreds/core/alternate-apply" },
                        { cred_def_ulid: applyQualificationID, name: "CFtP 1A级财务豁免", respath: "/gcreds/core/apply" },
                        { cred_def_ulid: waiveQualificationID, name: "Waive Qualification", respath: "/gcreds/core/waive" },
                    ],
                },
            }
        }
        if (pathname === "/api/credentials/applications") {
            const qualificationID = url.searchParams.get("cred_def_ulid")
            return {
                data: {
                    applications: qualificationID === applyQualificationID
                        ? [{
                            cred_def_ulid: applyQualificationID,
                            status: "APPLICATION_STATUS_REJECTED",
                        }]
                        : [],
                },
            }
        }
        if (pathname === "/api/credentials/application-orders" && method === "GET") {
            return {
                data: {
                    orders: [{
                        application_order_ulid: "application-order-rejected-qualification",
                        order_status: "UNDER_REVIEW",
                        items: [{ qual_id: applyQualificationID, item_status: "REJECTED" }],
                    }],
                },
            }
        }
        if (pathname === "/api/credentials/application-orders" && method === "POST") {
            applicationOrderBody = body
            return {
                data: {
                    application_order_ulid: "application-order-explicit-selection",
                    order_status: "WAIT_REVIEW_FEE_PAYMENT",
                },
            }
        }
        if (pathname === "/api/mall/payments/preview" && method === "POST") {
            return { data: bundle.purchase_state.payment_preview }
        }
        return undefined
    })

    await page.goto(`/checkout/${selectionBundleID}`, { waitUntil: "domcontentloaded" })
    const selectionNextButton = page.getByTestId("checkout-selection-next")
    await expect(page.getByText("尚未选择", { exact: true })).toHaveCount(1)
    await expect(page.getByText("资格认证申请未通过", { exact: true })).toBeVisible()
    const chineseApplyButton = page.locator(`[data-testid="checkout-exemption-apply"][data-unit-id="${applyUnitID}"]`)
    const chineseWaiveButton = page.locator(`[data-testid="checkout-exemption-waive"][data-unit-id="${waiveUnitID}"]`)
    await expect(chineseApplyButton).toHaveAttribute("role", "radio")
    await expect(chineseApplyButton).toHaveAttribute("aria-checked", "false")
    await expect(chineseApplyButton).toContainText("提交您的学位证书和学业成绩单。")
    await expect(chineseApplyButton).toContainText("免考费：")
    await expect(chineseWaiveButton).toContainText("参加考试")
    await expect(chineseWaiveButton).toContainText("参加该模块的考试。")
    await page.getByRole("button", { name: "中文 / EN" }).click()
    await expect(page.getByText("No option selected", { exact: true })).toHaveCount(1)
    const englishApplyButton = page.locator(`[data-testid="checkout-exemption-apply"][data-unit-id="${applyUnitID}"]`)
    const englishWaiveButton = page.locator(`[data-testid="checkout-exemption-waive"][data-unit-id="${waiveUnitID}"]`)
    await expect(englishApplyButton).toHaveAttribute("role", "radio")
    await expect(englishApplyButton).toHaveAttribute("aria-checked", "false")
    await expect(englishApplyButton).toContainText("Submit your degree certificate and academic transcript.")
    await expect(englishApplyButton).toContainText("Exemption Fee:")
    await expect(englishWaiveButton).toContainText("Take the Examination")
    await expect(englishWaiveButton).toContainText("Take the examination for this module.")
    await englishWaiveButton.click()
    await expect(englishWaiveButton).toHaveAttribute("aria-checked", "true")
    await expect(englishWaiveButton).toHaveClass(/is-selected/)
    await expect(englishApplyButton).toHaveAttribute("aria-checked", "false")
    await expect(page.getByText("No option selected", { exact: true })).toHaveCount(0)
    await page.getByRole("button", { name: "EN / 中文" }).click()
    await expect(selectionNextButton).toBeEnabled()
    await selectionNextButton.click()
    await expect(page.getByText("请先为“Apply Exemption Course”选择“申请免考”或“参加考试”。", { exact: true })).toBeVisible()

    await page.getByRole("button", { name: "中文 / EN" }).click()
    await selectionNextButton.click()
    await expect(page.getByText("Choose Apply for Exemption or Take the Examination for “Apply Exemption Course” first.", { exact: true })).toBeVisible()
    await page.getByRole("button", { name: "EN / 中文" }).click()

    const waiveButton = page.locator(`[data-testid="checkout-exemption-waive"][data-unit-id="${waiveUnitID}"]`)
    await expect(waiveButton).toContainText("参加考试")
    await page.locator(`[data-testid="checkout-exemption-apply"][data-unit-id="${applyUnitID}"]`).click()
    await page.locator(`[data-testid="checkout-exemption-qualification-select"][data-unit-id="${applyUnitID}"]`).selectOption(applyQualificationID)
    await expect(page.locator("h4").filter({ hasText: /^CFtP 金融课程模块（L1A）免考申请$/ })).toBeVisible()
    await waiveButton.click()
    await expect(page.getByText("尚未选择", { exact: true })).toHaveCount(0)

    expect(applicationOrderBody).toBeUndefined()
    await expect(page.getByText("这里仅展示申请要求和官方模板。请先点击申请该项免考并上传相关证明材料。", { exact: true })).toBeVisible()
    await selectionNextButton.click()
    await expect(page.getByText("请先为“Apply Exemption Course”创建免考资格认证审核申请。", { exact: true })).toBeVisible()

    const createApplicationButton = page.locator(
        `[data-testid="checkout-create-qualification-order"][data-unit-id="${applyUnitID}"]`,
    )
    await createApplicationButton.click()

    const confirmDialog = page.getByTestId("checkout-qualification-order-confirm-dialog")
    await expect(confirmDialog).toBeVisible()
    await expect(confirmDialog.getByText("请确认您要申请免考的科目。", { exact: true })).toBeVisible()
    await expect(confirmDialog.getByText("所选科目", { exact: true })).toBeVisible()
    await expect(confirmDialog.getByText("Apply Exemption Course", { exact: true })).toBeVisible()
    await expect(confirmDialog.getByText("CFtP 金融课程模块（L1A）免考申请", { exact: true })).toBeVisible()
    await expect(confirmDialog.getByText("Waive Exemption Course", { exact: true })).toHaveCount(0)
    await expect(confirmDialog.getByText("重要提示：撤回与审核费", { exact: true })).toBeVisible()
    await expect(confirmDialog.getByText("待上传、待审核或待补交的申请可以撤回。已支付的审核费不予退还，重新申请将按届时规则收费。", { exact: true })).toBeVisible()
    await expect(confirmDialog.getByText("您需要上传相关证明材料并等待审核。审核完成后，方可继续认证注册及付款流程。最终费用将根据审核结果确定。", { exact: true })).toBeVisible()
    await page.setViewportSize({ width: 375, height: 667 })
    await expect.poll(async () => {
        const dialogBounds = await confirmDialog.boundingBox()
        const footerBounds = await confirmDialog.locator("footer").boundingBox()
        return Boolean(dialogBounds && footerBounds
            && dialogBounds.y >= 0
            && dialogBounds.y + dialogBounds.height <= 667
            && footerBounds.y + footerBounds.height <= 667)
    }).toBe(true)
    await page.setViewportSize({ width: 1280, height: 720 })
    expect(applicationOrderBody).toBeUndefined()

    await page.getByTestId("checkout-cancel-qualification-order").click()
    await expect(confirmDialog).toBeHidden()
    expect(applicationOrderBody).toBeUndefined()

    await createApplicationButton.click()
    await page.getByTestId("checkout-confirm-qualification-order").click()

    await expect.poll(() => applicationOrderBody).toEqual({
        pipeline_cc_ulid: pipelineID,
        bundle_ulid: selectionBundleID,
        qual_ulids: [applyQualificationID],
    })
    await expect(page.getByTestId("checkout-step-payment")).toBeVisible()
})

test("分阶段购买先完成免考声明再创建阶段订单", async ({ page }) => {
    const stageID = "stage-by-stage-exemption"
    const stageInstanceID = "stage-instance-by-stage-exemption"
    const exemptedUnitID = "unit-stage-exempted"
    const waivedUnitID = "unit-stage-waived"
    const exemptedQualificationID = "qualification-stage-exempted"
    const waivedQualificationID = "qualification-stage-waived"
    let stageOrderBody: any

    const runtime = {
        instance: { pipeline_ulid: pipelineInstanceID },
        bundle_ulid: bundleID,
        config: {
            pipeline_cc_ulid: pipelineID,
            name: "By-stage Exemption Certification",
            stages: [{
                stage_id: stageID,
                name: "By-stage Exemption Stage",
                sort_order: 1,
                runtime_status: "STAGE_STATUS_WAIT_CANDIDATE",
                units: [
                    {
                        unit_id: exemptedUnitID,
                        name: "Eligible Exemption Course",
                        allow_exemption: true,
                        exemption_quals: [{
                            qual_id: exemptedQualificationID,
                            name: "Eligible Stage Qualification",
                            eligible: true,
                            credential_status: "CREDENTIAL_STATUS_ACTIVE",
                        }],
                    },
                    {
                        unit_id: waivedUnitID,
                        name: "Waived Exemption Course",
                        allow_exemption: true,
                        exemption_quals: [{
                            qual_id: waivedQualificationID,
                            name: "Unavailable Stage Qualification",
                        }],
                    },
                ],
            }],
        },
        next_step: {
            action: "wait_candidate",
            stage_id: stageInstanceID,
            status: "STAGE_STATUS_WAIT_CANDIDATE",
        },
        pipeline_status: "PIPELINE_STATUS_LEARNING",
        current_stage_name: "By-stage Exemption Stage",
        current_stage_status: "STAGE_STATUS_WAIT_CANDIDATE",
    }

    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: runtime }
        if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) {
            return {
                data: {
                    pricing_detail_json: JSON.stringify({
                        units: [
                            {
                                unit_id: exemptedUnitID,
                                access: { amount: 60000, currency: "USD" },
                                exemption: { amount: 20000, currency: "USD" },
                            },
                            {
                                unit_id: waivedUnitID,
                                access: { amount: 75000, currency: "USD" },
                                exemption: { amount: 0, currency: "USD" },
                            },
                        ],
                    }),
                },
            }
        }
        if (pathname === "/api/credentials/qualifications") {
            return {
                data: {
                    qualifications: [{
                        qual_id: exemptedQualificationID,
                        eligible: true,
                        credential_status: "CREDENTIAL_STATUS_ACTIVE",
                    }],
                },
            }
        }
        if (pathname === `/api/mall/pipelines/${pipelineID}/stages/${stageID}/purchase` && method === "POST") {
            stageOrderBody = body
            return {
                data: {
                    stage_order_ulid: "stage-order-explicit-selection",
                    order_status: "COMPLETED",
                },
            }
        }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}`, { waitUntil: "domcontentloaded" })
    await page.getByRole("button", { name: "解锁当前阶段", exact: true }).click()

    await expect(page.getByText("选择当前阶段免考", { exact: true })).toBeVisible()
    expect(stageOrderBody).toBeUndefined()

    const exemptedUnit = page.locator(`[data-testid="stage-exemption-unit"][data-unit-id="${exemptedUnitID}"]`)
    await expect(exemptedUnit.getByTestId("stage-exemption-fee")).toHaveText("免考认定费 US$200.00")
    await expect(exemptedUnit.getByTestId("stage-access-fee")).toHaveText("课程原价 US$600.00")
    await expect(exemptedUnit.getByText("已持有有效资格认证，系统将自动应用免考并按免考认定费结算。", { exact: true })).toBeVisible()
    const qualifiedWaiveButton = exemptedUnit.getByRole("button", { name: "已有资格认证，自动按免考价结算", exact: true })
    await expect(qualifiedWaiveButton).toBeDisabled()

    const waivedUnit = page.locator(`[data-testid="stage-exemption-unit"][data-unit-id="${waivedUnitID}"]`)
    await expect(waivedUnit.getByTestId("stage-exemption-fee")).toHaveText("免考认定费 US$0.00")
    await expect(waivedUnit.getByTestId("stage-access-fee")).toHaveText("课程原价 US$750.00")

    await page.getByRole("button", { name: "放弃免考，原价购买", exact: true }).last().click()
    await page.getByRole("button", { name: "确认并继续", exact: true }).click()

    await expect.poll(() => stageOrderBody).toEqual({
        pipeline_ulid: pipelineInstanceID,
        stage_ulid: stageInstanceID,
        selected_exemptions_json: JSON.stringify({
            stage_cc_ulid: stageID,
            exempted_unit_cc_ulids: [exemptedUnitID],
            waived_unit_cc_ulids: [waivedUnitID],
        }),
    })
})

test("分阶段购买可先申请免考资格并支付审核费", async ({ page }) => {
    const stageID = "stage-by-stage-qualification-application"
    const stageInstanceID = "stage-instance-by-stage-qualification-application"
    const unitID = "unit-stage-qualification-application"
    const qualificationID = "qualification-stage-application"
    const applicationOrderID = "application-order-stage-exemption"
    let applicationOrderBody: any
    let paymentInitiateBody: any
    let stageOrderCreated = false

    const runtime = {
        instance: { pipeline_ulid: pipelineInstanceID },
        bundle_ulid: bundleID,
        config: {
            pipeline_cc_ulid: pipelineID,
            name: "By-stage Qualification Application Certification",
            stages: [{
                stage_id: stageID,
                name: "By-stage Qualification Application Stage",
                sort_order: 1,
                runtime_status: "STAGE_STATUS_WAIT_CANDIDATE",
                units: [{
                    unit_id: unitID,
                    name: "Qualification Application Course",
                    allow_exemption: true,
                    exemption_quals: [{
                        qual_id: qualificationID,
                        name: "Stage Application Qualification",
                    }],
                }],
            }],
        },
        next_step: {
            action: "wait_candidate",
            stage_id: stageInstanceID,
            stage_cc_ulid: stageID,
            status: "STAGE_STATUS_WAIT_CANDIDATE",
        },
        pipeline_status: "PIPELINE_STATUS_LEARNING",
        current_stage_name: "By-stage Qualification Application Stage",
        current_stage_status: "STAGE_STATUS_WAIT_CANDIDATE",
    }

    await installStripePaymentMock(page)
    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
        if (pathname === "/api/orders") return { data: { orders: [], has_more: false } }
        if (pathname === "/api/orders/pay-billing-regression") return { data: { summary: { payment_status: "PAID", order_status: "COMPLETED" } } }
        if (pathname === "/api/mall/payments/preview") return { data: bundle.purchase_state.payment_preview }
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: runtime }
        if (pathname === "/api/credentials/qualifications") {
            return {
                data: {
                    qualifications: [{
                        qual_id: qualificationID,
                        eligible: false,
                        credential_status: "CREDENTIAL_STATUS_UNSPECIFIED",
                    }],
                },
            }
        }
        if (pathname === "/api/credentials/applications") return { data: { applications: [] } }
        if (pathname === "/api/credentials/application-orders" && method === "POST") {
            applicationOrderBody = body
            return {
                data: {
                    application_order_ulid: applicationOrderID,
                    order_status: "WAIT_REVIEW_FEE_PAYMENT",
                },
            }
        }
        if (pathname === "/api/mall/payments/preview" && method === "POST") {
            return { data: bundle.purchase_state.payment_preview }
        }
        if (pathname === "/api/mall/payments/initiate" && method === "POST") {
            paymentInitiateBody = body
            return { data: billingPaymentFixture() }
        }
        if (pathname === `/api/mall/pipelines/${pipelineID}/stages/${stageID}/purchase` && method === "POST") {
            stageOrderCreated = true
        }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}`, { waitUntil: "domcontentloaded" })
    await page.getByRole("button", { name: "解锁当前阶段", exact: true }).click()

    const applyButton = page.locator(`[data-testid="stage-exemption-apply"][data-unit-id="${unitID}"]`)
    await expect(applyButton).toBeEnabled()
    await expect(applyButton).toHaveText("申请该项免考")
    await applyButton.click()

    const confirmDialog = page.getByTestId("stage-exemption-application-confirm")
    await expect(confirmDialog).toBeVisible()
    await expect(confirmDialog.getByText("请确认您要申请免考的科目。", { exact: true })).toBeVisible()
    await expect(confirmDialog.getByText("重要提示：撤回与审核费", { exact: true })).toBeVisible()
    await expect(confirmDialog.getByText("Qualification Application Course", { exact: true })).toBeVisible()
    await expect(confirmDialog.getByText("Stage Application Qualification", { exact: true })).toBeVisible()
    await page.getByTestId("stage-exemption-confirm-application").click()

    await expect.poll(() => applicationOrderBody).toEqual({
        pipeline_cc_ulid: pipelineID,
        bundle_ulid: bundleID,
        qual_ulids: [qualificationID],
    })
    await page.getByRole("button", { name: "确认账单并继续" }).click()
    await expect.poll(() => paymentInitiateBody).toMatchObject({
        biz_type: "CREDENTIAL_APPLICATION",
        biz_ref_ulid: applicationOrderID,
    })
    expect(stageOrderCreated).toBe(false)
    await expect(page.getByRole("button", { name: "确认付款", exact: true })).toBeVisible()

    await page.getByRole("button", { name: "确认付款", exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/credentials\\?.*qual_ulids=${qualificationID}`))
})

test("分阶段购买全部放弃免考后进入阶段付款", async ({ page }) => {
    const stageID = "stage-by-stage-all-waived"
    const stageInstanceID = "stage-instance-by-stage-all-waived"
    const firstUnitID = "unit-stage-waived-first"
    const secondUnitID = "unit-stage-waived-second"
    const stageOrderID = "stage-order-all-waived"
    let stageOrderBody: any
    let paymentInitiateBody: any

    const runtime = {
        instance: { pipeline_ulid: pipelineInstanceID },
        config: {
            pipeline_cc_ulid: pipelineID,
            name: "By-stage Full Price Certification",
            stages: [{
                stage_id: stageID,
                name: "By-stage Full Price Stage",
                sort_order: 1,
                runtime_status: "STAGE_STATUS_WAIT_CANDIDATE",
                units: [
                    {
                        unit_id: firstUnitID,
                        name: "First Full Price Course",
                        allow_exemption: true,
                        exemption_quals: [{
                            qual_id: "qualification-stage-waived-first",
                            name: "Unavailable First Qualification",
                        }],
                    },
                    {
                        unit_id: secondUnitID,
                        name: "Second Full Price Course",
                        allow_exemption: true,
                        exemption_quals: [{
                            qual_id: "qualification-stage-waived-second",
                            name: "Unavailable Second Qualification",
                        }],
                    },
                ],
            }],
        },
        next_step: {
            action: "wait_candidate",
            stage_id: stageInstanceID,
            stage_cc_ulid: stageID,
            status: "STAGE_STATUS_WAIT_CANDIDATE",
        },
        pipeline_status: "PIPELINE_STATUS_LEARNING",
        current_stage_name: "By-stage Full Price Stage",
        current_stage_status: "STAGE_STATUS_WAIT_CANDIDATE",
    }

    await installStripePaymentMock(page)
    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
        if (pathname === "/api/orders") return { data: { orders: [], has_more: false } }
        if (pathname === "/api/orders/pay-billing-regression") return { data: { summary: { payment_status: "PAID", order_status: "COMPLETED" } } }
        if (pathname === "/api/mall/payments/preview") return { data: bundle.purchase_state.payment_preview }
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: runtime }
        if (pathname === "/api/credentials/qualifications") return { data: { qualifications: [] } }
        if (pathname === `/api/mall/pipelines/${pipelineID}/stages/${stageID}/purchase` && method === "POST") {
            stageOrderBody = body
            return {
                data: {
                    stage_order_ulid: stageOrderID,
                    order_status: "WAIT_STAGE_PAYMENT",
                },
            }
        }
        if (pathname === "/api/mall/payments/initiate" && method === "POST") {
            paymentInitiateBody = body
            return { data: billingPaymentFixture() }
        }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}`, { waitUntil: "domcontentloaded" })
    await page.getByRole("button", { name: "解锁当前阶段", exact: true }).click()

    const waiveButtons = page.getByRole("button", { name: "放弃免考，原价购买", exact: true })
    await expect(waiveButtons).toHaveCount(2)
    await waiveButtons.first().click()
    await waiveButtons.last().click()
    await page.getByRole("button", { name: "确认并继续", exact: true }).click()

    await expect.poll(() => stageOrderBody).toEqual({
        pipeline_ulid: pipelineInstanceID,
        stage_ulid: stageInstanceID,
        selected_exemptions_json: JSON.stringify({
            stage_cc_ulid: stageID,
            exempted_unit_cc_ulids: [],
            waived_unit_cc_ulids: [firstUnitID, secondUnitID],
        }),
    })
    await page.getByRole("button", { name: "确认账单并继续" }).click()
    await expect.poll(() => paymentInitiateBody).toMatchObject({
        biz_type: "STAGE_PAYMENT",
        biz_ref_ulid: stageOrderID,
    })
    expect(paymentInitiateBody.accepted_bill_token).toBe("quote-test")
    await expect(page.getByRole("button", { name: "确认付款", exact: true })).toBeVisible()
})

test("阶段付款因免考资料未完成被阻止时显示明确原因", async ({ page }) => {
    const stageID = "stage-exemption-application-pending"
    const stageInstanceID = "stage-instance-exemption-application-pending"
    const unitID = "unit-exemption-application-pending"
    const courseName = "L1A Finance"
    const expectedMessage = apiErrorMessage(ApiErrorCodes.GMALL_30133)

    const runtime = {
        instance: { pipeline_ulid: pipelineInstanceID },
        config: {
            pipeline_cc_ulid: pipelineID,
            name: "Pending Exemption Application Certification",
            stages: [{
                stage_id: stageID,
                name: "Pending Exemption Application Stage",
                sort_order: 1,
                runtime_status: "STAGE_STATUS_WAIT_CANDIDATE",
                units: [{
                    unit_id: unitID,
                    name: courseName,
                    allow_exemption: true,
                    exemption_quals: [{
                        qual_id: "qualification-exemption-application-pending",
                        name: "Pending Exemption Qualification",
                    }],
                }],
            }],
        },
        next_step: {
            action: "wait_candidate",
            stage_id: stageInstanceID,
            stage_cc_ulid: stageID,
            status: "STAGE_STATUS_WAIT_CANDIDATE",
        },
        pipeline_status: "PIPELINE_STATUS_LEARNING",
        current_stage_name: "Pending Exemption Application Stage",
        current_stage_status: "STAGE_STATUS_WAIT_CANDIDATE",
    }

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: runtime }
        if (pathname === "/api/credentials/qualifications") return { data: { qualifications: [] } }
        if (pathname === `/api/mall/pipelines/${pipelineID}/stages/${stageID}/purchase` && method === "POST") {
            return apiErrorResponse(409, ApiErrorCodes.GMALL_30133)
        }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}`, { waitUntil: "domcontentloaded" })
    await page.getByRole("button", { name: "解锁当前阶段", exact: true }).click()
    await page.getByRole("button", { name: "放弃免考，原价购买", exact: true }).click()
    await page.getByRole("button", { name: "确认并继续", exact: true }).click()

    await expect(page.getByText(expectedMessage, { exact: true })).toBeVisible()
    await expect(page.getByText("当前操作条件不满足，请先补齐必要信息。", { exact: true })).toHaveCount(0)
})

test("阶段免考弹窗直接显示待提交资料和等待审核状态", async ({ page }) => {
    const stageID = "stage-visible-application-status"
    const pendingUploadUnitID = "unit-visible-pending-upload"
    const underReviewUnitID = "unit-visible-under-review"
    const pendingUploadQualificationID = "qualification-visible-pending-upload"
    const underReviewQualificationID = "qualification-visible-under-review"
    const runtime = {
        instance: { pipeline_ulid: pipelineInstanceID },
        config: {
            pipeline_cc_ulid: pipelineID,
            name: "Visible Exemption Status Certification",
            stages: [{
                stage_id: stageID,
                name: "Visible Exemption Status Stage",
                runtime_status: "STAGE_STATUS_WAIT_CANDIDATE",
                units: [
                    {
                        unit_id: pendingUploadUnitID,
                        name: "Pending Upload Course",
                        allow_exemption: true,
                        exemption_quals: [{ qual_id: pendingUploadQualificationID, name: "Pending Upload Qualification" }],
                    },
                    {
                        unit_id: underReviewUnitID,
                        name: "Under Review Course",
                        allow_exemption: true,
                        exemption_quals: [{ qual_id: underReviewQualificationID, name: "Under Review Qualification" }],
                    },
                ],
            }],
        },
        next_step: {
            action: "wait_candidate",
            stage_id: "stage-instance-visible-application-status",
            stage_cc_ulid: stageID,
            status: "STAGE_STATUS_WAIT_CANDIDATE",
        },
        pipeline_status: "PIPELINE_STATUS_LEARNING",
        current_stage_status: "STAGE_STATUS_WAIT_CANDIDATE",
    }

    await installCandidateApiMocks(page, ({ pathname, url }) => {
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: runtime }
        if (pathname === "/api/credentials/qualifications") {
            return {
                data: {
                    qualifications: [pendingUploadQualificationID, underReviewQualificationID].map((qualID) => ({
                        qual_id: qualID,
                        eligible: false,
                        credential_status: "CREDENTIAL_STATUS_UNSPECIFIED",
                    })),
                },
            }
        }
        if (pathname === "/api/credentials/applications") {
            const qualificationID = url.searchParams.get("cred_def_ulid")
            return {
                data: {
                    applications: qualificationID === pendingUploadQualificationID
                        ? [{ cred_def_ulid: qualificationID, status: "APPLICATION_STATUS_PENDING_UPLOAD" }]
                        : [{ cred_def_ulid: qualificationID, status: "APPLICATION_STATUS_PENDING" }],
                },
            }
        }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}`, { waitUntil: "domcontentloaded" })
    await page.getByRole("button", { name: "解锁当前阶段", exact: true }).click()

    const pendingUploadUnit = page.locator(`[data-testid="stage-exemption-unit"][data-unit-id="${pendingUploadUnitID}"]`)
    await expect(pendingUploadUnit.getByText("已创建申请，待提交资料", { exact: true })).toBeVisible()
    await expect(pendingUploadUnit.getByText("免考申请订单已创建，但资料尚未提交。请先完成资料提交。", { exact: true })).toBeVisible()
    await expect(pendingUploadUnit.getByRole("button", { name: "去提交资料", exact: true })).toBeVisible()
    await expect(pendingUploadUnit.getByRole("button", { name: "放弃免考，原价购买", exact: true })).toBeDisabled()

    const underReviewUnit = page.locator(`[data-testid="stage-exemption-unit"][data-unit-id="${underReviewUnitID}"]`)
    await expect(underReviewUnit.getByText("资料已提交，等待管理员审核", { exact: true })).toBeVisible()
    await expect(underReviewUnit.getByText("管理员尚未完成审核。审核期间不能继续支付当前阶段。", { exact: true })).toBeVisible()
    await expect(underReviewUnit.getByRole("button", { name: "查看审核状态", exact: true })).toBeVisible()
    await expect(underReviewUnit.getByRole("button", { name: "放弃免考，原价购买", exact: true })).toBeDisabled()
    await expect(page.getByRole("button", { name: "确认并继续", exact: true })).toBeDisabled()

    await pendingUploadUnit.getByRole("button", { name: "去提交资料", exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/credentials\\?qual_ulids=${pendingUploadQualificationID}$`))
})

test("服务返回的数字码和中英文提示直接展示", () => {
    const zh = apiErrorMessage(ApiErrorCodes.GMALL_30133, "zh")
    const en = apiErrorMessage(ApiErrorCodes.PHONE_ALREADY_IN_USE, "en")
    expect(localizeApiErrorMessage(ApiErrorCodes.GMALL_30133, zh, "zh")).toBe(zh)
    expect(localizeApiErrorMessage(ApiErrorCodes.PHONE_ALREADY_IN_USE, en, "en")).toBe(en)
})

test("旧字符串错误码不再被当成有效接口契约", () => {
    expect(localizeApiErrorMessage("PHONE_ALREADY_IN_USE", "Conflict", "zh")).toBe(
        "服务器返回了无效的错误信息，请联系支持人员。",
    )
})

test("分阶段购买已有未支付订单时跳过免考选择并进入订单页", async ({ page }) => {
    const stageID = "stage-existing-payment"
    const stageInstanceID = "stage-instance-existing-payment"
    const unitID = "unit-existing-payment"
    const existingStageOrderID = "stage-order-existing-payment"
    let stageOrderRequests = 0
    let qualificationRequests = 0
    let stageOrderListRequested = false

    const runtime = {
        instance: { pipeline_ulid: pipelineInstanceID },
        config: {
            pipeline_cc_ulid: pipelineID,
            name: "Existing Stage Payment Certification",
            stages: [{
                stage_id: stageID,
                name: "Existing Payment Stage",
                sort_order: 1,
                runtime_status: "STAGE_STATUS_WAIT_CANDIDATE",
                units: [{
                    unit_id: unitID,
                    name: "Existing Payment Course",
                    allow_exemption: true,
                    exemption_quals: [{
                        qual_id: "qualification-existing-payment",
                        name: "Unavailable Existing Payment Qualification",
                    }],
                }],
            }],
        },
        next_step: {
            action: "wait_candidate",
            stage_id: stageInstanceID,
            stage_cc_ulid: stageID,
            status: "STAGE_STATUS_WAIT_CANDIDATE",
        },
        pipeline_status: "PIPELINE_STATUS_LEARNING",
        current_stage_name: "Existing Payment Stage",
        current_stage_status: "STAGE_STATUS_WAIT_CANDIDATE",
    }

    await installCandidateApiMocks(page, ({ pathname, url, method }) => {
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: runtime }
        if (pathname === "/api/credentials/qualifications") {
            qualificationRequests += 1
            return { data: { qualifications: [] } }
        }
        if (pathname === `/api/mall/pipelines/${pipelineID}/stages/${stageID}/purchase` && method === "POST") {
            stageOrderRequests += 1
            return { data: {} }
        }
        if (pathname === "/api/orders" && method === "GET") {
            if (url.searchParams.get("biz_type") === "STAGE_PAYMENT") stageOrderListRequested = true
            return {
                data: {
                    orders: [{
                        order_id: "payment-order-existing-stage",
                        product_name: "Stage Payment: Existing Payment Stage",
                        biz_type: "STAGE_PAYMENT",
                        biz_ref_ulid: existingStageOrderID,
                        order_status: "PENDING",
                        payment_status: "WAIT_PAY",
                        amount: 750,
                        currency: "USD",
                        created_at: "2026-09-01T07:14:41Z",
                    }],
                    total_orders: 1,
                    total_pages: 1,
                },
            }
        }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}`, { waitUntil: "domcontentloaded" })
    await page.getByRole("button", { name: "解锁当前阶段", exact: true }).click()

    await expect.poll(() => stageOrderListRequested).toBe(true)
    await expect(page).toHaveURL(/\/orders$/)
    await expect(page.getByRole("heading", { name: "选择当前阶段免考", exact: true })).toHaveCount(0)
    await expect(page.getByText("Stage Payment: Existing Payment Stage", { exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "继续支付", exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "取消支付", exact: true })).toBeVisible()
    expect(stageOrderRequests).toBe(0)
    expect(qualificationRequests).toBe(0)
})

test("课程视频预览通过签名地址全屏播放", async ({ page }) => {
    let requestedSignedURL = false
    const signedURL = "https://iframe.videodelivery.net/signed-lesson-token"

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === `/api/pipeline/lessons/${lessonID}/video-play-url` && method === "GET") {
            requestedSignedURL = true
            return { data: { url: signedURL, expires_at: "2026-08-17T12:00:00Z" } }
        }
        return undefined
    })

    await page.goto(`/video-preview/lessons/${lessonID}`, { waitUntil: "domcontentloaded" })

    await expect(page.getByTestId("video-preview-frame")).toHaveAttribute("src", signedURL)
    expect(requestedSignedURL).toBe(true)
})

test("Token 外部课件使用考生凭证打开并保留手动完成流程", async ({ page }) => {
    const tokenLessonID = "lesson-token-courseware"
    let accessURLRequested = false
    let lessonCompleted = false

    await page.context().route("https://partner.example/**", async (route) => {
        await route.fulfill({ status: 200, contentType: "text/html", body: "<title>Partner courseware</title>" })
    })
    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: pipelineRuntime() }
        if (pathname === `/api/mall/courses/${courseID}`) {
            return { data: { course_id: courseID, title: "Regression Learning Course", duration_min: 30 } }
        }
        if (pathname === `/api/mall/courses/${courseID}/thumbnail-url`) return { data: {} }
        if (pathname === `/api/pipeline/courses/${courseID}/complete`) {
            return {
                data: {
                    complete_course: {
                        course: { course_id: courseID, title: "Regression Learning Course", duration_min: 30 },
                        chapters: [{
                            chapter: { chapter_id: "chapter-token", title: "External Content" },
                            lessons: [{
                                lesson: {
                                    lesson_id: tokenLessonID,
                                    title: "Partner Token Lesson",
                                    lesson_type: 8,
                                    external_courseware_ulid: "courseware-1",
                                },
                                quizzes: [],
                            }],
                            quizzes: [],
                        }, {
                            chapter: { chapter_id: "chapter-completed", title: "Completed Content" },
                            lessons: [{
                                lesson: { lesson_id: "lesson-already-completed", title: "Completed Lesson", lesson_type: 3 },
                                quizzes: [],
                            }],
                            quizzes: [],
                        }],
                        materials: [],
                        quizzes: [],
                    },
                    quiz_progress: {},
                },
            }
        }
        if (pathname === "/api/progress") {
            return { data: { records: [{ material_id: "lesson-already-completed" }, ...(lessonCompleted ? [{ material_id: tokenLessonID }] : [])] } }
        }
        if (pathname === `/api/progress/courses/${courseID}/sync` && method === "POST") {
            return { data: { progress_percentage: lessonCompleted ? 100 : 50 } }
        }
        if (pathname === `/api/pipeline/lessons/${tokenLessonID}/access-url` && method === "POST") {
            accessURLRequested = true
            return {
                data: {
                    access_url: "https://partner.example/learn/candidate-access-value",
                    courseware_name: "Partner Academy",
                },
            }
        }
        if (pathname === `/api/pipeline/lessons/${tokenLessonID}/complete` && method === "POST") {
            lessonCompleted = true
            return { data: { success: true } }
        }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}/learn/${courseID}`, { waitUntil: "domcontentloaded" })
    await expect(page.getByTestId("course-journey-panel")).toBeVisible()
    await expect(page.getByTestId("journey-progress")).toHaveText("50%")
    await expect(page.getByTestId("course-chapter")).toHaveCount(2)
    await expect(page.getByTestId("course-chapter").filter({ hasText: "External Content" })).toContainText("0/1")
    await expect(page.getByTestId("course-chapter").filter({ hasText: "Completed Content" })).toContainText("1/1")
    await page.getByTestId("journey-next-action").click()
    await expect(page).toHaveURL(new RegExp(`/learn/${courseID}/lessons/${tokenLessonID}`))
    const popupPromise = page.waitForEvent("popup")
    await page.getByRole("button", { name: /打开外部课件/ }).click()
    const popup = await popupPromise
    await expect.poll(() => popup.url()).toBe("https://partner.example/learn/candidate-access-value")
    expect(accessURLRequested).toBe(true)

    await page.getByTestId("complete-lesson").click()
    await expect(page.locator(`[data-testid="course-lesson"][data-lesson-id="${tokenLessonID}"]`)).toHaveAttribute("data-completed", "true")
    await expect(page.getByTestId("journey-progress")).toHaveText("100%")
    await expect(page.getByTestId("course-chapter").filter({ hasText: "External Content" })).toContainText("1/1")
    await expect(page.getByTestId("journey-next-action")).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByTestId("course-chapter-list")).toBeHidden()
    await page.getByRole("button", { name: "课程目录" }).click()
    await expect(page.getByTestId("course-chapter-list")).toBeVisible()
    expect(lessonCompleted).toBe(true)
})

test("认证从商城下单、Stripe 支付到已购认证完整闭环", async ({ page }) => {
    let paid = false
    let purchaseBody: unknown

    await installStripePaymentMock(page)
    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
        if (pathname === "/api/orders") return { data: { orders: [], has_more: false } }
        if (pathname === "/api/orders/pay-billing-regression") return { data: { summary: { payment_status: "PAID", order_status: "COMPLETED" } } }
        if (pathname === "/api/mall/payments/preview") return { data: bundle.purchase_state.payment_preview }
        if (pathname === "/api/mall/bundles" && method === "GET") return { data: { bundles: [bundle] } }
        if (pathname === `/api/mall/bundles/${bundleID}` && method === "GET") return { data: bundle }
        if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) return { data: {} }
        if (pathname === "/api/user/me") return { data: candidateUser }
        if (pathname === "/api/user/profile" && method === "PUT") return { data: { success: true } }
        if (pathname === `/api/mall/bundles/${bundleID}/purchase` && method === "POST") {
            purchaseBody = body
            return {
                data: {
                    bundle_order_ulid: "order-regression",
                    bundle_pay_order_ulid: "pay-order-regression",
                    order_status: "WAIT_PAYMENT",
                },
            }
        }
        if (pathname === "/api/mall/payments/preview" && method === "POST") {
            return { data: bundle.purchase_state.payment_preview }
        }
        if (pathname === "/api/mall/payments/initiate" && method === "POST") {
            return { data: billingPaymentFixture() }
        }
        if (pathname === "/api/pipeline") return { data: paid ? pipelineList() : { list: [] } }
        return undefined
    })

    await page.goto("/certifications", { waitUntil: "domcontentloaded" })
    await page.locator(`[data-testid="certification-card"][data-bundle-id="${bundleID}"]`).click()

    await expect(page).toHaveURL(new RegExp(`/checkout/${bundleID}$`))
    await expect(page.getByRole("heading", { name: "CFtP® 考试报名", exact: true })).toBeVisible()
    await page.getByRole("button", { name: "中文 / EN" }).click()
    await expect(page.getByRole("heading", { name: "Chartered Fintech Professional (CFtP®) Programme Registration", exact: true })).toBeVisible()
    await page.getByRole("button", { name: "EN / 中文" }).click()
    await expect(page.getByTestId("checkout-step-registration")).toBeVisible()
    await waitForCheckoutProfile(page)
    await page.getByTestId("checkout-agreement").check()
    await page.getByTestId("checkout-next").click()

    await expect(page.getByTestId("checkout-step-review")).toBeVisible()
    await page.getByTestId("checkout-confirm-pay").click()
    await expect(page.getByTestId("checkout-step-payment")).toBeVisible()
    await page.getByRole("button", { name: "确认账单并继续" }).click()
    await expect(page.getByRole("button", { name: "确认付款", exact: true })).toBeVisible()

    paid = true
    await page.getByRole("button", { name: "确认付款", exact: true }).click()
    await expect(page).toHaveURL(/\/checkout\/success\/order-regression/)
    await page.getByRole("link", { name: "查看我的专业认证" }).click()

    await expect(page.locator(
        `[data-testid="owned-certification-details"][data-pipeline-config-id="${pipelineID}"]`,
    )).toBeVisible()
    expect(purchaseBody).toEqual({
        payment_mode: "FULL_PIPELINE",
        selected_exemptions_json: JSON.stringify({ [pipelineID]: { stages: [] } }),
    })
})

test("购买资料可直接编辑，保存失败保留内容，重试保存后进入确认页", async ({ page }) => {
    let profile: Record<string, any> = { ...candidateUser, id_card_type: "passport", id_card_last4: "0123" }
    let rejectSave = true
    const writes: Record<string, any>[] = []
    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
        if (pathname === `/api/mall/bundles/${bundleID}`) return { data: bundle }
        if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) return { data: { can_checkout: true } }
        if (pathname === "/api/user/me") return { data: profile }
        if (pathname === "/api/user/profile" && method === "PUT") {
            const update = body as Record<string, any>
            writes.push(update)
            if (rejectSave) return apiErrorResponse(409, ApiErrorCodes.PHONE_ALREADY_IN_USE)
            profile = { ...profile, ...update, address_text: update.address }
            return { data: { code: 0, msg: "success" } }
        }
        return undefined
    })
    await page.goto(`/checkout/${bundleID}`)
    await waitForCheckoutProfile(page)
    const form = page.getByTestId("checkout-step-registration")
    const firstName = form.locator("input[required]").first()
    await expect(firstName).toBeEditable()
    await expect(form.locator('input[type="email"]')).not.toBeEditable()
    await expect(page.getByRole("link", { name: /编辑个人资料|Edit in Profile/ })).toHaveCount(0)
    await firstName.fill("Updated")
    await page.getByTestId("registration-identity-type").selectOption("id_card")
    await expect(page.getByTestId("registration-id-last4")).toHaveAttribute("inputmode", "text")
    await page.getByTestId("registration-id-last4").fill("0Ab2")
    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    await expect(firstName).toHaveValue("Updated")
    await page.getByTestId("checkout-agreement").check()
    await page.getByTestId("checkout-next").click()
    await expect(page.getByText(apiErrorMessage(ApiErrorCodes.PHONE_ALREADY_IN_USE))).toBeVisible()
    await expect(form).toBeVisible()
    await expect(firstName).toHaveValue("Updated")
    rejectSave = false
    await page.getByTestId("checkout-next").click()
    await expect(page.getByTestId("checkout-step-review")).toBeVisible()
    expect(writes).toHaveLength(2)
    expect(writes[1]).toMatchObject({ first_name: "Updated", id_card_type: "id_card", id_card_last4: "0Ab2" })
    expect(writes[1]).not.toHaveProperty("email")
    expect(writes[1]).not.toHaveProperty("affiliation")
    await expect(page.getByTestId("identity-document-last4")).toHaveText("0Ab2")
})

test("购买资料点击上一步也保存，失败时不离开表单", async ({ page }) => {
    let profile: Record<string, any> = { ...candidateUser, id_card_type: "passport", id_card_last4: "0123" }
    let rejectSave = true
    const stageBundle = {
        ...bundle, name: "Registration Course",
        purchase_state: { ...bundle.purchase_state, exemption_options: { stages: [{
            stage_id: "stage-save-back", name: "Stage",
            units: [{ unit_id: "unit-save-back", name: "Unit", exemption_quals: [{ qual_id: "qual-save-back", name: "Exemption", credential_status: "CREDENTIAL_STATUS_UNSPECIFIED" }] }],
        }] } },
    }
    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
        if (pathname === `/api/mall/bundles/${bundleID}`) return { data: stageBundle }
        if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) return { data: { can_checkout: true } }
        if (pathname === "/api/credentials/definitions") return { data: { definitions: [{ qual_id: "qual-save-back", name: "Exemption", acquisition_method: "ACQUISITION_METHOD_APPLICATION" }] } }
        if (pathname === "/api/user/me") return { data: profile }
        if (pathname === "/api/user/profile" && method === "PUT") {
            if (rejectSave) return apiErrorResponse(409, ApiErrorCodes.PHONE_ALREADY_IN_USE)
            const update = body as Record<string, any>
            profile = { ...profile, ...update, address_text: update.address }
            return { data: { code: 0, msg: "success" } }
        }
        return undefined
    })
    await page.goto(`/checkout/${bundleID}`)
    await page.getByTestId("checkout-exemption-waive").click()
    await page.getByTestId("checkout-selection-next").click()
    await waitForCheckoutProfile(page)
    const form = page.getByTestId("checkout-step-registration")
    await form.locator("input[required]").first().fill("BackSaved")
    await page.getByTestId("checkout-registration-back").click()
    await expect(page.getByText(apiErrorMessage(ApiErrorCodes.PHONE_ALREADY_IN_USE))).toBeVisible()
    await expect(form).toBeVisible()
    rejectSave = false
    await page.getByTestId("checkout-registration-back").click()
    await expect(page.getByTestId("checkout-step-selection")).toBeVisible()
    expect(profile.first_name).toBe("BackSaved")
})

test("购买确认页地区名称随语言切换，切换语言不再次保存资料", async ({ page }) => {
    let profileUpdates = 0
    let profile: Record<string, any> = { ...candidateUser, language: "en", country: "中国", province: "上海", city: "宝山" }
    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
        if (pathname === `/api/mall/bundles/${bundleID}` && method === "GET") return { data: bundle }
        if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) return { data: {} }
        if (pathname === "/api/user/me") return {
            data: profile,
        }
        if (pathname === "/api/user/profile" && method === "PUT") {
            profileUpdates += 1
            const update = body as Record<string, any>
            profile = { ...profile, ...update, address_text: update.address }
            return { data: { success: true } }
        }
        return undefined
    })

    await page.goto(`/checkout/${bundleID}`, { waitUntil: "domcontentloaded" })
    await expect(page.getByTestId("checkout-step-registration")).toBeVisible()
    await waitForCheckoutProfile(page)
    await expect(page.getByTestId("checkout-step-registration").locator('option[value="宝山"]')).toHaveText("Baoshan")
    await page.getByTestId("checkout-agreement").check()
    await page.getByTestId("checkout-next").click()
    const location = page.getByTestId("checkout-review-location")
    await expect(location).toHaveText("Baoshan, Shanghai, China")
    await page.getByRole("button", { name: "EN / 中文" }).click()
    await expect(location).toHaveText("宝山, 上海, 中国")
    await page.getByRole("button", { name: "中文 / EN" }).click()
    await expect(location).toHaveText("Baoshan, Shanghai, China")

    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    await expect(location).toHaveText("Baoshan, Shanghai, China")
    expect(profileUpdates).toBe(1)
})

test("支付步骤说明锁定原因并允许取消订单后返回修改", async ({ page }) => {
    let cancelBody: unknown

    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
        if (pathname === `/api/mall/bundles/${bundleID}` && method === "GET") return { data: bundle }
        if (pathname === `/api/mall/bundles/${bundleID}/pricing-detail`) return { data: {} }
        if (pathname === "/api/user/me") return { data: candidateUser }
        if (pathname === "/api/user/profile" && method === "PUT") return { data: { success: true } }
        if (pathname === `/api/mall/bundles/${bundleID}/purchase` && method === "POST") {
            return { data: { bundle_order_ulid: "order-cancel-regression", order_status: "WAIT_PAYMENT" } }
        }
        if (pathname === "/api/mall/payments/preview" && method === "POST") {
            return { data: bundle.purchase_state.payment_preview }
        }
        if (pathname === "/api/orders/cancel" && method === "POST") {
            cancelBody = body
            return { data: { success: true, order_status: "CANCELLED" } }
        }
        return undefined
    })

    await page.goto(`/checkout/${bundleID}`, { waitUntil: "domcontentloaded" })
    await expect(page.getByTestId("checkout-step-registration")).toBeVisible()
    await waitForCheckoutProfile(page)
    await page.getByTestId("checkout-agreement").check()
    await page.getByTestId("checkout-next").click()
    await page.getByTestId("checkout-confirm-pay").click()

    await expect(page.getByTestId("checkout-step-payment")).toBeVisible()
    await expect(page.getByTestId("checkout-cancel-and-edit")).toHaveCount(0)

    await page.getByTestId("checkout-progress-step-1").click()
    let editDialog = page.getByRole("dialog", { name: "返回修改报名信息？" })
    await expect(editDialog.getByText("待支付订单已经创建，价格和报名选择已锁定，不能直接返回修改。如需调整，请先取消当前订单。", { exact: true })).toBeVisible()
    await editDialog.getByRole("button", { name: "继续支付" }).click()
    await expect(editDialog).toHaveCount(0)

    await page.getByTestId("checkout-progress-step-3").click()
    editDialog = page.getByRole("dialog", { name: "返回修改报名信息？" })
    await expect(editDialog).toBeVisible()
    await editDialog.getByRole("button", { name: "继续支付" }).click()

    await page.getByTestId("checkout-progress-step-2").click()
    editDialog = page.getByRole("dialog", { name: "返回修改报名信息？" })
    await editDialog.getByTestId("checkout-cancel-and-edit").click()

    await expect(page.getByTestId("checkout-step-registration")).toBeVisible()
    expect(cancelBody).toEqual({
        biz_type: "BUNDLE_PURCHASE",
        biz_ref_ulid: "order-cancel-regression",
    })
})

test("已购认证进入课程、完成课件并通过测验完整闭环", async ({ page }) => {
    let lessonCompleted = false
    let quizPassed = false
    let quizStartRequests = 0
    const submittedBodies: unknown[] = []

    await installCandidateApiMocks(page, ({ pathname, method, body }) => {
        if (pathname === "/api/pipeline") return { data: pipelineList() }
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: pipelineRuntime() }
        if (pathname === `/api/mall/courses/${courseID}`) {
            return { data: { course_id: courseID, title: "Regression Learning Course", duration_min: 30 } }
        }
        if (pathname === `/api/mall/courses/${courseID}/thumbnail-url`) return { data: {} }
        if (pathname === `/api/pipeline/courses/${courseID}/complete`) {
            return {
                data: {
                    complete_course: {
                        course: { course_id: courseID, title: "Regression Learning Course", duration_min: 30 },
                        chapters: [{
                            chapter: { chapter_id: "chapter-regression", title: "Regression Chapter" },
                            lessons: [{
                                lesson: {
                                    lesson_id: lessonID,
                                    title: "Regression Lesson",
                                    lesson_type: "article",
                                    body: "<p>Regression lesson content</p>",
                                },
                                quizzes: [],
                            }],
                            quizzes: [],
                        }],
                        materials: [],
                        quizzes: [{
                            quiz: { quiz_id: quizID, title: "Regression Quiz", quiz_type: 1 },
                        }],
                    },
                    quiz_progress: quizPassed ? { [quizID]: { is_passed: true } } : {},
                },
            }
        }
        if (pathname === "/api/progress") {
            return { data: { records: lessonCompleted ? [{ material_id: lessonID }] : [] } }
        }
        if (pathname === `/api/progress/courses/${courseID}/sync` && method === "POST") {
            return {
                data: {
                    progress_percentage: lessonCompleted ? (quizPassed ? 100 : 50) : 0,
                    completed_lessons_count: lessonCompleted ? 1 : 0,
                    passed_quizzes_count: quizPassed ? 1 : 0,
                },
            }
        }
        if (pathname === `/api/pipeline/lessons/${lessonID}/complete` && method === "POST") {
            lessonCompleted = true
            return { data: { success: true } }
        }
        if (pathname === `/api/quizzes/${quizID}/take` && method === "POST") {
            quizStartRequests += 1
            if (quizStartRequests === 1) {
                return { status: 503, message: "quiz service temporarily unavailable" }
            }
            return { data: { attempt_id: "attempt-regression" } }
        }
        if (pathname === "/api/quizzes/attempts/attempt-regression/paper") {
            return {
                data: {
                    attempt_id: "attempt-regression",
                    title: "Regression Quiz",
                    remaining_seconds: 600,
                    questions: [{
                        question_id: "question-regression",
                        question_text: "Which option completes the regression journey?",
                        question_type: 1,
                        points: 10,
                        options: [
                            { option_id: "option-correct", option_text: "Complete the lesson and quiz" },
                            { option_id: "option-wrong", option_text: "Skip all learning" },
                        ],
                    }],
                },
            }
        }
        if (pathname === "/api/quizzes/attempts/attempt-regression/draft" && method === "POST") {
            return { data: { success: true } }
        }
        if (pathname === "/api/quizzes/attempts/attempt-regression/submit" && method === "POST") {
            submittedBodies.push(body)
            quizPassed = true
            return { data: { score: 10, max_score: 10, pass_status: 1, is_passed: true } }
        }
        return undefined
    })

    await page.goto("/my-certifications", { waitUntil: "domcontentloaded" })
    await page.locator(
        `[data-testid="owned-certification-details"][data-pipeline-config-id="${pipelineID}"]`,
    ).click()
    await page.locator(`[data-testid="course-unit-link"][data-course-id="${courseID}"]`).click()

    await expect(page.getByRole("heading", { name: "Regression Learning Course" }).first()).toBeVisible()
    await expect(page.getByTestId("supplementary-content-nav")).toHaveCount(0)
    await page.getByTestId("complete-lesson").click()
    await expect(page.locator(`[data-testid="course-lesson"][data-lesson-id="${lessonID}"]`)).toHaveAttribute("data-completed", "true")

    await page.locator('[data-testid="certification-flow-step"][data-step-id="quiz"]').first().click()
    await page.getByTestId("open-quiz-list").click()
    await page.locator(`[data-testid="start-quiz"][data-quiz-id="${quizID}"]`).click()
    await expect(page.getByText("测验服务暂时繁忙，请稍后重试。", { exact: true })).toBeVisible()
    await expect(page.getByText("操作失败", { exact: true })).toHaveCount(0)
    await page.locator(`[data-testid="start-quiz"][data-quiz-id="${quizID}"]`).click()
    await page.locator('[data-testid="quiz-option"][data-option-id="option-correct"]').click()
    await page.getByTestId("quiz-submit").click()
    await page.getByTestId("quiz-submit-confirm").click()

    await expect(page.getByTestId("quiz-result")).toBeVisible()
    await expect(page.getByText("10", { exact: true }).first()).toBeVisible()
    await page.getByTestId("quiz-return").click()
    await expect(page).toHaveURL(
        new RegExp(`/certifications/${pipelineID}/learn/${courseID}`),
    )
    await page.locator(
        '[data-testid="certification-flow-step"][data-step-id="quiz"]',
    ).first().click()
    await page.locator(
        '[data-testid="certification-flow-step"][data-step-id="lesson"]',
    ).first().click()
    await expect(
        page.locator(`[data-testid="course-lesson"][data-lesson-id="${lessonID}"]`),
    ).toBeVisible()
    expect(submittedBodies).toEqual([{
        submissions: [{
            question_id: "question-regression",
            selected_option_ids: ["option-correct"],
        }],
    }])
    expect(quizStartRequests).toBe(2)
})

test("测验通过但教材未标记完成时提示返回教材", async ({ page }) => {
    const runtime = pipelineRuntime()
    Object.assign(runtime.config.stages[0].units[0], { exam_id: "exam-regression" })

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) return { data: runtime }
        if (pathname === `/api/mall/courses/${courseID}`) {
            return { data: { course_id: courseID, title: "Regression Learning Course", duration_min: 30 } }
        }
        if (pathname === `/api/mall/courses/${courseID}/thumbnail-url`) return { data: {} }
        if (pathname === `/api/pipeline/courses/${courseID}/complete`) {
            return {
                data: {
                    complete_course: {
                        course: { course_id: courseID, title: "Regression Learning Course", duration_min: 30 },
                        chapters: [{
                            chapter: { chapter_id: "chapter-regression", title: "Regression Chapter" },
                            lessons: [{
                                lesson: {
                                    lesson_id: lessonID,
                                    title: "Regression Lesson",
                                    lesson_type: "article",
                                    body: "<p>Regression lesson content</p>",
                                },
                                quizzes: [],
                            }],
                            quizzes: [],
                        }],
                        materials: [],
                        quizzes: [{ quiz: { quiz_id: quizID, title: "Regression Quiz", quiz_type: 1 } }],
                    },
                    quiz_progress: { [quizID]: { is_passed: true } },
                },
            }
        }
        if (pathname === "/api/progress") return { data: { records: [] } }
        if (pathname === `/api/progress/courses/${courseID}/sync` && method === "POST") {
            return { data: { progress_percentage: 50, completed_lessons_count: 0, passed_quizzes_count: 1 } }
        }
        if (pathname === "/api/exams") return { data: { exams: [], total: 0 } }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}/learn/${courseID}`, { waitUntil: "domcontentloaded" })
    await page.locator('[data-testid="certification-flow-step"][data-step-id="exam"]').first().click()

    await expect(page.getByRole("heading", { name: "请先完成教材学习", exact: true })).toBeVisible()
    await expect(page.getByText("测验已通过。请返回教材，在每个教材课时中点击“标记为已完成”。完成后即可预约考试。", { exact: true })).toBeVisible()
    await expect(page.getByTestId("exam-signup-link")).toHaveCount(0)
})

test("同阶段课程可分别进入各自的考试报名", async ({ page }) => {
    const courseAID = "course-parallel-a"
    const courseBID = "course-parallel-b"
    const courseAUnitID = "course-unit-parallel-a"
    const courseBUnitID = "course-unit-parallel-b"
    const lessonBID = "lesson-parallel-b"

    await installCandidateApiMocks(page, ({ pathname, method }) => {
        if (pathname === `/api/mall/pipelines/${pipelineID}/runtime`) {
            return {
                data: {
                    instance: { pipeline_ulid: pipelineInstanceID },
                    config: {
                        pipeline_cc_ulid: pipelineID,
                        name: "Parallel Exam Certification",
                        stages: [{
                            stage_id: "stage-parallel",
                            name: "Parallel Stage",
                            runtime_status: "STAGE_STATUS_RUNNING",
                            units: [
                                {
                                    unit_id: "unit-parallel-a",
                                    course_unit_ulid: courseAUnitID,
                                    glms_course_id: courseAID,
                                    name: "Parallel Course A",
                                    program: "PROGRAM-A",
                                    runtime_status: "COURSE_UNIT_STATUS_WAITING_SIGNUP_EXAM",
                                },
                                {
                                    unit_id: "unit-parallel-b",
                                    course_unit_ulid: courseBUnitID,
                                    glms_course_id: courseBID,
                                    name: "Parallel Course B",
                                    program: "PROGRAM-B",
                                    runtime_status: "COURSE_UNIT_STATUS_WAITING_SIGNUP_EXAM",
                                },
                            ],
                        }],
                    },
                    next_step: {
                        action: "signup_exam",
                        course_id: courseAID,
                        course_unit_ulid: courseAUnitID,
                        status: "COURSE_UNIT_STATUS_WAITING_SIGNUP_EXAM",
                    },
                    pipeline_status: "PIPELINE_STATUS_RUNNING",
                    current_stage_status: "STAGE_STATUS_RUNNING",
                    current_unit_status: "COURSE_UNIT_STATUS_WAITING_SIGNUP_EXAM",
                },
            }
        }
        if (pathname === `/api/pipeline/courses/${courseBID}/complete`) {
            return {
                data: {
                    complete_course: {
                        course: { course_id: courseBID, title: "Parallel Course B", duration_min: 30 },
                        chapters: [{
                            chapter: { chapter_id: "chapter-parallel-b", title: "Parallel Chapter B" },
                            lessons: [{
                                lesson: {
                                    lesson_id: lessonBID,
                                    title: "Parallel Lesson B",
                                    lesson_type: "article",
                                    body: "<p>Completed course content</p>",
                                },
                                quizzes: [],
                            }],
                            quizzes: [],
                        }],
                        materials: [],
                        quizzes: [],
                    },
                    quiz_progress: {},
                },
            }
        }
        if (pathname === "/api/progress") return { data: { records: [{ material_id: lessonBID }] } }
        if (pathname === `/api/progress/courses/${courseBID}/sync` && method === "POST") {
            return { data: { progress_percentage: 100, completed_lessons_count: 1, passed_quizzes_count: 0 } }
        }
        if (pathname === "/api/exams") return { data: { exams: [], total: 0 } }
        return undefined
    })

    await page.goto(`/certifications/${pipelineID}/learn/${courseBID}`, { waitUntil: "domcontentloaded" })
    await page.locator('[data-testid="certification-flow-step"][data-step-id="exam"]').first().click()

    const signupLink = page.getByTestId("exam-signup-link")
    await expect(signupLink).toBeVisible()
    await signupLink.click()
    await expect(page).toHaveURL(
        `http://127.0.0.1:4173/exams/signup?unitId=${courseBUnitID}&pipelineId=${pipelineID}&courseId=${courseBID}`,
    )
})
