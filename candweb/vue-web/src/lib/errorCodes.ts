import { en } from "./locales/en"
import { zh } from "./locales/zh"

type Language = "zh" | "en"

// Only failures created in the browser use this catalog. API messages are localized by CandBFF.
export function getErrorMessage(code: string | undefined | null, lang: Language = "zh"): string {
  const messages = (lang === "zh" ? zh : en).apiErrors
  return messages[(code || "UNKNOWN_ERROR") as keyof typeof messages] || messages.UNKNOWN_ERROR
}

export function localizeApiErrorMessage(code: unknown, message: unknown, lang: Language = "zh"): string {
  if (typeof code !== "number" || !Number.isInteger(code) || code < 1000 || typeof message !== "string" || !message.trim()) {
    return lang === "zh" ? "服务器返回了无效的错误信息，请联系支持人员。" : "The server returned an invalid error response. Please contact support."
  }
  return message
}
