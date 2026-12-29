export type PendingPaymentSession = {
  orderId?: string
  bizType?: string
  bizRefUlid?: string
  source?: string
  returnPath?: string
}

const PAYMENT_RETURN_VALIDATION_ORIGIN = "https://payment-return.invalid"

function internalPaymentReturnPath(value: unknown) {
  if (typeof value !== "string") return ""
  const candidate = value.trim()
  if (!candidate.startsWith("/") || candidate.startsWith("//")) return ""

  try {
    const parsed = new URL(candidate, PAYMENT_RETURN_VALIDATION_ORIGIN)
    if (parsed.origin !== PAYMENT_RETURN_VALIDATION_ORIGIN) return ""
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return ""
  }
}

export function sanitizePaymentReturnPath(value: unknown, fallback = "") {
  return internalPaymentReturnPath(value) || internalPaymentReturnPath(fallback)
}
