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
    return getErrorMessage("INVALID_ERROR_RESPONSE", lang)
  }
  return message
}
