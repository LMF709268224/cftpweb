import { readFileSync } from "node:fs"

export { ApiErrorCodes } from "../../src/lib/apiErrorCodes.generated"

type Language = "zh" | "en"
const catalogs: Record<Language, Record<string, string>> = {
  zh: JSON.parse(readFileSync(new URL("../../../../candbff/apierrors/messages/zh.json", import.meta.url), "utf8")),
  en: JSON.parse(readFileSync(new URL("../../../../candbff/apierrors/messages/en.json", import.meta.url), "utf8")),
}

// Use the same messages as CandBFF; fixtures must not maintain a second catalog.
export function apiErrorMessage(code: number, language: Language = "zh"): string {
  const message = catalogs[language][String(code)]
  if (!message?.trim()) throw new Error(`Missing ${language} API error message: ${code}`)
  return message
}

export function apiErrorResponse(status: number, errorCode: number, language: Language = "zh") {
  return { status, errorCode, message: apiErrorMessage(errorCode, language) }
}
