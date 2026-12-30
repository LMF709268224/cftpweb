import { expect, test } from "@playwright/test"
import { apiErrorMessage, apiErrorResponse, ApiErrorCodes } from "./support/api-errors"
import {
  candidateUser,
  installCandidateApiMocks,
  seedAuthenticatedCandidate,
} from "./support/candidate"

test("未登录访问受保护页面时保留目标地址并进入登录流程", async ({ page }) => {
  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/auth/login-url") {
      return { data: { url: "http://127.0.0.1:4173/e2e-login-target" } }
    }
    return undefined
  })

  await page.goto("/orders", { waitUntil: "domcontentloaded" })

  await expect(page).toHaveURL(/\/e2e-login-target$/)
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("post_login_redirect"))).toBe("/orders")
})

test("登录回调成功后主动离开页面不会被旧定时器重新跳转", async ({ page }) => {
  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/auth/login") {
      return { data: { user: candidateUser } }
    }
    return undefined
  })

  await page.goto("/callback?code=e2e-code&state=e2e-state", { waitUntil: "domcontentloaded" })
  await expect(page.getByRole("heading", { name: "认证成功", exact: true })).toBeVisible()

  await page.evaluate(async () => {
    const modulePath = "/src/router/index.ts"
    const { router } = await import(modulePath)
    await router.push("/")
  })
  await expect(page).toHaveURL(/\/$/)

  await page.waitForTimeout(1_200)
  await expect(page).toHaveURL(/\/$/)
})

for (const language of ["zh", "en"] as const) {
  test(`登录验证失效可重新发起登录并保留目标页面 (${language})`, async ({ page }) => {
    let loginRequests = 0
    let loginUrlRequests = 0
    await page.addInitScript((language) => {
      localStorage.setItem("app_lang", language)
      sessionStorage.setItem("post_login_redirect", "/orders")
    }, language)
    await installCandidateApiMocks(page, ({ pathname, body }) => {
      if (pathname === "/api/auth/login") {
        loginRequests += 1
        if ((body as { state?: string }).state === "fresh-state") {
          return { data: { user: candidateUser } }
        }
        return apiErrorResponse(401, ApiErrorCodes.LOGIN_STATE_INVALID, language)
      }
      if (pathname === "/api/auth/login-url") {
        loginUrlRequests += 1
        return { data: { url: "http://127.0.0.1:4173/callback?code=fresh-code&state=fresh-state" } }
      }
      return undefined
    })

    await page.goto("/callback?code=old-code&state=old-state", { waitUntil: "domcontentloaded" })
    await expect(page.getByRole("alert")).toHaveText(apiErrorMessage(ApiErrorCodes.LOGIN_STATE_INVALID, language))
    await page.waitForTimeout(3_200)
    await expect(page).toHaveURL(/state=old-state$/)
    expect(loginRequests).toBe(1)
    expect(loginUrlRequests).toBe(0)
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("post_login_redirect"))).toBe("/orders")

    await page.getByRole("button", { name: language === "zh" ? "重新登录" : "Sign in again", exact: true }).click()
    await expect(page).toHaveURL(/\/orders$/)
    expect(loginUrlRequests).toBe(1)
    expect(loginRequests).toBe(2)
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("post_login_redirect"))).toBeNull()
  })
}

test("公共商城移动端菜单只保留语言和认证入口", async ({ page }) => {
  await page.setViewportSize({ width: 382, height: 739 })
  await installCandidateApiMocks(page)

  await page.goto("/", { waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Open menu" }).click()

  await expect(page.getByRole("button", { name: "关于", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "中文", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "English", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "登录", exact: true })).toBeVisible()
})

test("遥测不会发送页面或 API 地址中的查询参数和 hash", async ({ page }) => {
  const telemetryEvents: Array<{
    event_name?: string
    payload?: { url?: string }
    url?: string
  }> = []

  await installCandidateApiMocks(page, ({ pathname, body }) => {
    if (pathname === "/api/e2e-telemetry-error") {
      return apiErrorResponse(500, ApiErrorCodes.INTERNAL_ERROR)
    }
    if (pathname === "/api/public/telemetry") {
      const batch = body as { events?: typeof telemetryEvents } | undefined
      telemetryEvents.push(...(batch?.events || []))
    }
    return undefined
  })

  await page.goto("/?code=oauth-code-secret&state=oauth-state-secret#oauth-hash-secret", { waitUntil: "domcontentloaded" })
  await page.evaluate(async () => {
    const modulePath = "/src/lib/apiClient.ts"
    const { apiClient } = await import(modulePath)
    try {
      await apiClient("/api/e2e-telemetry-error?token=api-query-secret#api-hash-secret", {
        suppressErrorToast: true,
        suppressAuthRedirect: true,
      })
    } catch {
      // This request fails intentionally so its telemetry payload can be inspected.
    }
  })

  await expect.poll(() => telemetryEvents.some((event) => event.event_name === "api_error"), { timeout: 10_000 }).toBe(true)

  const apiErrorEvent = telemetryEvents.find((event) => event.event_name === "api_error")
  expect(apiErrorEvent?.url).toBe("http://127.0.0.1:4173/")
  expect(apiErrorEvent?.payload?.url).toBe("/api/e2e-telemetry-error")
  expect(JSON.stringify(telemetryEvents)).not.toContain("oauth-code-secret")
  expect(JSON.stringify(telemetryEvents)).not.toContain("oauth-state-secret")
  expect(JSON.stringify(telemetryEvents)).not.toContain("oauth-hash-secret")
  expect(JSON.stringify(telemetryEvents)).not.toContain("api-query-secret")
  expect(JSON.stringify(telemetryEvents)).not.toContain("api-hash-secret")
})

test("access token 过期时只刷新一次并继续停留在当前页面", async ({ page }) => {
  let userRequests = 0
  let refreshRequests = 0

  await seedAuthenticatedCandidate(page)
  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/user/me") {
      userRequests += 1
      if (userRequests === 1) {
        return apiErrorResponse(401, ApiErrorCodes.TOKEN_EXPIRED)
      }
      return { data: candidateUser }
    }
    if (pathname === "/api/auth/refresh") {
      refreshRequests += 1
      return { data: { refreshed: true } }
    }
    return undefined
  })

  await page.goto("/settings", { waitUntil: "domcontentloaded" })

  await expect(page.getByRole("heading", { name: "设置", exact: true })).toBeVisible()
  await expect.poll(() => userRequests).toBeGreaterThanOrEqual(2)
  await expect.poll(() => refreshRequests).toBe(1)
  await expect.poll(() => page.evaluate(() => localStorage.getItem("is_authenticated"))).toBe("true")
  await expect(page.getByText(apiErrorMessage(ApiErrorCodes.TOKEN_EXPIRED))).toHaveCount(0)
})

test("refresh token 也失效时清理本地会话并提示重新登录", async ({ page }) => {
  await seedAuthenticatedCandidate(page)
  await installCandidateApiMocks(page, ({ pathname }) => {
    if (pathname === "/api/user/me" || pathname === "/api/auth/refresh") {
      return apiErrorResponse(401, ApiErrorCodes.TOKEN_EXPIRED)
    }
    if (pathname === "/api/auth/login-url") {
      return { data: { url: "http://127.0.0.1:4173/e2e-login-target" } }
    }
    return undefined
  })

  await page.goto("/settings", { waitUntil: "domcontentloaded" })

  await expect(page.getByText(apiErrorMessage(ApiErrorCodes.TOKEN_EXPIRED))).toBeVisible()
  await expect.poll(() => page.evaluate(() => localStorage.getItem("is_authenticated"))).toBeNull()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("post_login_redirect"))).toBe("/settings")
})
