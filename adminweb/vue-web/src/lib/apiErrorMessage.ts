import { ApiError } from "./apiClient"
import { useAdminLanguage } from "./language"

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

// Map only actual error codes. A generic code must not hide a more specific
// message, and free-form messages must not be interpreted as business rules.
export function apiErrorMessage(error: unknown, context: string): string {
  const { t } = useAdminLanguage()
  const copy = t.value.apiErrors
  const payload = error instanceof ApiError ? error.payload : error
  const code = isRecord(payload) && typeof payload.error_code === "string" ? payload.error_code.trim() : ""
  const codes: Record<string, string> = copy.codes
  const mapped = Object.prototype.hasOwnProperty.call(codes, code) ? codes[code] : undefined
  let message = ""
  if (isRecord(payload) && typeof payload.message === "string") message = payload.message.trim()
  else if (typeof payload === "string") message = payload.trim()
  else if (error instanceof Error) message = error.message.trim()

  const parts = [context]
  if (mapped && mapped !== context) parts.push(mapped)
  if (code && !mapped) parts.push(copy.unknownCode(code))
  if (message && message !== code && message !== context && message !== mapped) {
    parts.push(copy.reason(message))
  } else if (!code && !message) {
    parts.push(copy.reasonUnavailable)
  }
  return parts.filter(Boolean).join("\n")
}
