import { detailError } from "./errorFeedback"

export type BillingLine = { price_id: string; description: string; quantity: number; subtotal: number; discount: number; tax: number }
export type BillingDiscount = { name?: string; code?: string; discount: number }
export type BillingBill = { invoice_id: string; currency: string; total: number; amount_due: number; lines: BillingLine[]; discounts: BillingDiscount[]; review_token: string }
export type BillingAction = "BILLING_ACTION_REVIEW" | "BILLING_ACTION_PAY" | "BILLING_ACTION_SETUP" | "BILLING_ACTION_SETTLED" | "BILLING_ACTION_PROCESSING"
export type BillingPayment = { pay_order_ulid: string; next_action: BillingAction; client_secret?: string; bill: BillingBill | null }

export function validateBillingPayment(value: any): BillingPayment {
  const actions = ["BILLING_ACTION_REVIEW", "BILLING_ACTION_PAY", "BILLING_ACTION_SETUP", "BILLING_ACTION_SETTLED", "BILLING_ACTION_PROCESSING"]
  if (!value || typeof value.pay_order_ulid !== "string" || !value.pay_order_ulid || !actions.includes(value.next_action)) throw detailError("billingActionInvalid")
  const needsSecret = value.next_action === "BILLING_ACTION_PAY" || value.next_action === "BILLING_ACTION_SETUP"
  if (needsSecret ? typeof value.client_secret !== "string" || !value.client_secret : Boolean(value.client_secret)) throw detailError("billingCredentialInvalid")
  const bill = value.bill
  if (bill == null && value.next_action === "BILLING_ACTION_PROCESSING") return value
  if (!bill || typeof bill.invoice_id !== "string" || !bill.invoice_id || typeof bill.currency !== "string" || !bill.currency
    || !Number.isSafeInteger(bill.total) || !Number.isSafeInteger(bill.amount_due)
    || !Array.isArray(bill.lines) || !Array.isArray(bill.discounts)
    || bill.lines.some((line: any) => !line || typeof line.description !== "string" || ![line.quantity, line.subtotal, line.discount, line.tax].every(Number.isSafeInteger))
    || bill.discounts.some((item: any) => !item || !Number.isSafeInteger(item.discount))
    || (value.next_action === "BILLING_ACTION_REVIEW" && (typeof bill.review_token !== "string" || !bill.review_token))) throw detailError("billingBillInvalid")
  return value
}

export function clearStripeReturnParameters() {
  // Remove legacy persisted Checkout credentials; new billing sessions use order IDs.
  window.localStorage.removeItem("pending_payment_session")
  const url = new URL(window.location.href)
  let changed = false
  for (const key of ["payment_intent", "payment_intent_client_secret", "setup_intent", "setup_intent_client_secret", "redirect_status"]) {
    if (url.searchParams.has(key)) { url.searchParams.delete(key); changed = true }
  }
  if (changed) window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash)
}
