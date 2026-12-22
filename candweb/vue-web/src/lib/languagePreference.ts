export type Lang = "zh" | "en"

export function systemLanguage(): Lang {
  const language = typeof navigator === "undefined" ? "" : navigator.language.toLowerCase()
  return language === "zh" || language.startsWith("zh-") ? "zh" : "en"
}

export function preferredLanguage(): Lang {
  const stored = typeof window === "undefined" ? null : localStorage.getItem("app_lang")
  return stored === "zh" || stored === "en" ? stored : systemLanguage()
}
