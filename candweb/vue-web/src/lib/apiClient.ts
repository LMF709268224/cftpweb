import { toast } from "vue-sonner"
import { clearAuthSession, rememberPostLoginRedirect, setAuthSession } from "./authStorage"
import { getErrorMessage, localizeApiErrorMessage } from "./errorCodes"
import { telemetry } from "./telemetry"
import { preferredLanguage } from "./languagePreference"

type ApiClientOptions = RequestInit & {
  timeoutMs?: number
  suppressErrorToast?: boolean
  suppressAuthRedirect?: boolean
}

const DEFAULT_API_TIMEOUT_MS = 60000
const REFRESH_TIMEOUT_MS = 15000
const REFRESH_ENDPOINT = "/api/auth/refresh"
const LOGOUT_ENDPOINT = "/api/auth/logout"
const UNAUTHORIZED_TOAST_ID = "candidate-session-expired"
const isSilentResourceEndpoint = (endpoint: string) => /\/thumbnail-url(?:[/?#]|$)/.test(endpoint)
let refreshPromise: Promise<boolean> | null = null
let loginRedirectScheduled = false

type ApiClientErrorMeta = {
  toastShown?: boolean
  errorCode?: number | string
  status?: number
  requestId?: string
}

export class ApiClientError extends Error {
  toastShown: boolean
  errorCode?: number | string
  status?: number
  requestId?: string

  constructor(message: string, meta: ApiClientErrorMeta = {}) {
    super(message)
    this.name = "ApiClientError"
    this.toastShown = meta.toastShown === true
    this.errorCode = meta.errorCode
    this.requestId = meta.requestId
    this.status = meta.status
  }
}

function shouldAttemptRefresh(endpoint: string) {
  try {
    const url = new URL(endpoint, window.location.origin)
    return url.origin === window.location.origin
      && url.pathname.startsWith("/api/")
      && !url.pathname.startsWith("/api/auth/")
      && !url.pathname.startsWith("/api/public/")
  } catch {
    return false
  }
}

async function performSessionRefresh() {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS)
  try {
    const response = await fetch(REFRESH_ENDPOINT, {
      method: "POST",
      credentials: "include",
      signal: controller.signal,
    })
    if (!response.ok) return false

    const payload = await response.json().catch(() => null)
    if (!payload || (payload.code !== 200 && payload.code !== 201)) return false

    setAuthSession()
    return true
  } catch {
    return false
  } finally {
    window.clearTimeout(timeoutId)
  }
}

function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = performSessionRefresh().finally(() => {
      refreshPromise = null
    })
  }
  return refreshPromise
}

function clearSessionAndRedirect(showErrorToast: (message: string, id?: string) => void, currentLang: "zh" | "en") {
  if (loginRedirectScheduled) return
  loginRedirectScheduled = true

  rememberPostLoginRedirect(window.location.pathname + window.location.search + window.location.hash)
  clearAuthSession()
  void fetch(LOGOUT_ENDPOINT, { method: "POST", credentials: "include", keepalive: true }).catch(() => undefined)
  showErrorToast(getErrorMessage("UNAUTHORIZED", currentLang), UNAUTHORIZED_TOAST_ID)
  window.setTimeout(() => {
    window.location.href = "/login"
  }, 1500)
}

export async function apiClient(endpoint: string, options: ApiClientOptions = {}) {
  return requestApi(endpoint, options, true)
}

async function requestApi(endpoint: string, options: ApiClientOptions, allowRefresh: boolean): Promise<any> {
  const {
    timeoutMs = DEFAULT_API_TIMEOUT_MS,
    suppressErrorToast = isSilentResourceEndpoint(endpoint),
    suppressAuthRedirect = false,
    signal,
    ...fetchOptions
  } = options
  const currentLang = preferredLanguage()
  const headers = new Headers(options.headers)
  if (!headers.has("Accept-Language")) {
    headers.set("Accept-Language", currentLang === "zh" ? "zh-CN" : "en-US")
  }
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs)
  const showErrorToast = (message: string, id?: string) => {
    if (!suppressErrorToast) toast.error(message, { id: id || `api-error:${message}`, duration: 20_000, closeButton: true })
  }

  if (signal) {
    if (signal.aborted) {
      controller.abort()
    } else {
      signal.addEventListener("abort", () => controller.abort(), { once: true })
    }
  }

  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }

  let res: Response
  try {
    res = await fetch(endpoint, {
      credentials: "include",
      ...fetchOptions,
      headers,
      signal: controller.signal,
    })
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === "AbortError"
    const errorCode = isAbort ? "REQUEST_TIMEOUT" : "NETWORK_ERROR"
    const errorMsg = getErrorMessage(errorCode, currentLang)
    showErrorToast(errorMsg)
    telemetry.track("api_error", { url: endpoint, error_code: errorCode, message: errorMsg })
    throw new ApiClientError(errorMsg, { errorCode, toastShown: !suppressErrorToast })
  } finally {
    window.clearTimeout(timeoutId)
  }

  if (res.status === 401) {
    if (allowRefresh && shouldAttemptRefresh(endpoint) && await refreshSession()) {
      return requestApi(endpoint, options, false)
    }
    if (!suppressAuthRedirect) clearSessionAndRedirect(() => {}, currentLang)
  }

  let data: any
  try {
    data = await res.json()
  } catch {
    if (!res.ok) {
      const errorMsg = getErrorMessage("HTTP_ERROR_RESPONSE", currentLang).replace("{{status}}", String(res.status))
      showErrorToast(errorMsg)
      telemetry.track("api_error", { url: endpoint, error_code: "HTTP_ERROR_RESPONSE", status: res.status })
      throw new ApiClientError(errorMsg, { errorCode: "HTTP_ERROR_RESPONSE", status: res.status, requestId: res.headers.get("X-Request-ID") || undefined, toastShown: !suppressErrorToast })
    }
    return res
  }

  if (!res.ok || !data || typeof data !== "object" || (data.code !== 200 && data.code !== 201)) {
    const errorMsg = localizeApiErrorMessage(data?.error_code, data?.message, currentLang)
    const errorCode = typeof data?.error_code === "number" && Number.isInteger(data.error_code) && data.error_code >= 1000
      ? data.error_code : "INVALID_ERROR_RESPONSE"
    const requestId = res.headers.get("X-Request-ID") || undefined
    if (!suppressErrorToast) {
      const label = currentLang === "zh" ? "错误编号" : "Error code"
      const requestLabel = currentLang === "zh" ? "请求编号" : "Request ID"
      toast.error(errorMsg, {
        id: `api-error:${errorCode}:${errorMsg}`,
        description: `${label}: ${errorCode}${requestId ? ` · ${requestLabel}: ${requestId}` : ""}`,
        duration: 20_000,
        closeButton: true,
      })
    }
    telemetry.track("api_error", {
      url: endpoint,
      error_code: data?.error_code,
      message: typeof data?.message === "string" ? data.message : undefined,
      status: res.status,
    })
    throw new ApiClientError(errorMsg, {
      toastShown: !suppressErrorToast,
      errorCode,
      requestId,
      status: res.status,
    })
  }

  return data.data
}
