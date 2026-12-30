import { toast } from "vue-sonner"
import { ApiClientError } from "./apiClient"
import { preferredLanguage } from "./languagePreference"
import { zh as chinese } from "./locales/zh"
import { en as english } from "./locales/en"

export function requestErrorMessage(error: unknown, operationMessage: string): string {
  if (error instanceof Error && error.message.trim()) return error.message
  return operationMessage
}

export function detailError(key: keyof typeof chinese.errorDetails): Error {
  return new Error((preferredLanguage() === "zh" ? chinese : english).errorDetails[key])
}

// API errors are already localized by CandBFF. Never replace them with a page's
// generic failure toast, or show a second toast over the specific reason.
export function showRequestError(error: unknown, operationMessage: string, options: Parameters<typeof toast.error>[1] = {}) {
  if (error instanceof ApiClientError && error.toastShown) return
  const message = requestErrorMessage(error, operationMessage)
  const zh = preferredLanguage() === "zh"
  const description = error instanceof ApiClientError
    ? `${zh ? "错误编号" : "Error code"}: ${error.errorCode ?? "UNKNOWN_ERROR"}${error.requestId ? ` · ${zh ? "请求编号" : "Request ID"}: ${error.requestId}` : ""}`
    : undefined
  const id = toast.error(message, { ...options, description: description ?? options?.description, duration: 20_000, closeButton: true })
  if (error instanceof ApiClientError) error.toastShown = true
  return id
}
