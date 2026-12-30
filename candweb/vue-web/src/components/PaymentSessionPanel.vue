<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { Loader2 } from "lucide-vue-next"
import { apiClient } from "@/lib/apiClient"
import { ApiErrorCodes } from "@/lib/apiErrorCodes.generated"
import { sanitizePaymentReturnPath } from "@/lib/payment"
import { validateBillingPayment, type BillingPayment } from "@/lib/billing"
import { useTranslation } from "@/lib/language"
import { formatCurrencyMinorAmount } from "@/lib/display"
import { loadStripeFactory } from "@/lib/stripe"
import { detailError, requestErrorMessage } from "@/lib/errorFeedback"

const props = withDefaults(defineProps<{
  bizType: string; bizRefUlid: string; quoteToken: string; orderId?: string; source?: string; returnPath?: string
  extraReturnParams?: Record<string, string | number | boolean | null | undefined>
  couponCodes?: string[]; minHeightClass?: string; redirectOnComplete?: boolean
}>(), { couponCodes: () => [], redirectOnComplete: true })
const emit = defineEmits<{
  "status-change": [status: "loading" | "redirecting" | "embedded" | "error"]
  error: [message: string]; complete: []; busy: [value: boolean]
}>()
const { t, lang } = useTranslation()
const copy = computed(() => t.value.billing)
const payment = ref<BillingPayment | null>(null)
const busy = ref(false)
const ready = ref(false)
const loadingPhase = ref<"" | "preparing" | "form">("")
const isBusy = computed(() => busy.value || loadingPhase.value !== "")
const errorMessage = ref("")
const processing = ref(false)
const paid = ref(false)
const closed = ref(false)
const protocolError = ref(false)
const payOrderId = ref("")
const containerId = `payment-element-${Math.random().toString(36).slice(2)}`
let stripe: any = null
let elements: any = null
let element: any = null
let generation = 0
let pollTimer: ReturnType<typeof setTimeout> | undefined
let pollCount = 0
const action = computed(() => payment.value?.next_action)
const money = (n: number, currency: string) => formatCurrencyMinorAmount(n, currency)
watch(isBusy, value => emit("busy", value), { flush: "sync" })

function destroyElement() {
  loadingPhase.value = ""
  ready.value = false
  element?.destroy()
  element = null
  elements = null
  stripe = null
}
function reset() {
  generation++
  clearTimeout(pollTimer)
  destroyElement()
  payment.value = null
  processing.value = false
  closed.value = false
  protocolError.value = false
  paid.value = false
  payOrderId.value = ""
  errorMessage.value = ""
  busy.value = false
  pollCount = 0
}
watch(() => [props.bizType, props.bizRefUlid, props.quoteToken, JSON.stringify(props.couponCodes)], reset)
onBeforeUnmount(reset)

function returnURL() {
  const url = new URL("/payment-bridge", window.location.origin)
  url.searchParams.set("orderId", payOrderId.value)
  url.searchParams.set("result", "1")
  url.searchParams.set("returnPath", sanitizePaymentReturnPath(props.returnPath, "/orders"))
  return url.toString()
}
function finish() {
  if (paid.value) return
  paid.value = true
  processing.value = false
  clearTimeout(pollTimer)
  destroyElement()
  if (props.redirectOnComplete) {
    const url = new URL(sanitizePaymentReturnPath(props.returnPath, "/orders"), window.location.origin)
    Object.entries(props.extraReturnParams || {}).forEach(([key, value]) => { if (value != null) url.searchParams.set(key, String(value)) })
    url.searchParams.set("payment_status", "success")
    url.searchParams.set("payment_action", props.source || "payment")
    url.searchParams.set("order_id", payOrderId.value)
    window.location.assign(url.toString())
  } else emit("complete")
}
async function checkStatus(auto = false) {
  if (!payOrderId.value) return false
  const current = generation
  clearTimeout(pollTimer)
  const order = await apiClient(`/api/orders/${encodeURIComponent(payOrderId.value)}`, { suppressErrorToast: true })
  if (current !== generation) return true
  if (typeof order?.summary?.payment_status !== "string" || !order.summary.payment_status) throw detailError("paymentStatusMissing")
  if (order.summary.payment_status === "PAID") { finish(); return true }
  if (["CLOSED", "CANCELLED"].includes(order.summary.order_status)) {
    closed.value = true; processing.value = false; destroyElement(); errorMessage.value = copy.value.closed; return true
  }
  if (auto && pollCount++ < 24) pollTimer = setTimeout(() => void manualCheck(true), 5000)
  return false
}
async function recoverOrder() {
  if (payOrderId.value) return checkStatus()
  const current = generation
  const query = new URLSearchParams({ biz_type: props.bizType, biz_ref_ulid: props.bizRefUlid })
  const response = await apiClient(`/api/orders?${query}`, { suppressErrorToast: true })
  if (current !== generation) return true
  if (!Array.isArray(response?.orders) || response.has_more !== false) throw detailError("paymentRecoveryIncomplete")
  const matches = response.orders.filter((order: any) => order.biz_type === props.bizType && order.biz_ref_ulid === props.bizRefUlid)
  const paidOrder = matches.find((order: any) => order.payment_status === "PAID")
  const active = matches.filter((order: any) => !["CLOSED", "CANCELLED"].includes(order.order_status))
  if (active.length > 1 && !paidOrder) throw detailError("paymentOrderAmbiguous")
  const order = paidOrder || active[0]
  if (!order) return false
  if (typeof order.order_id !== "string" || !order.order_id) throw detailError("paymentOrderMissing")
  payOrderId.value = order.order_id
  return checkStatus()
}
async function manualCheck(auto = false) {
  try { await checkStatus(auto) } catch (error) { errorMessage.value = requestErrorMessage(error, t.value.errorDetails.paymentCheckFailed) }
}
async function startPolling() {
  processing.value = true
  pollCount = 0
  await manualCheck(true)
}
async function initiate() {
  if (isBusy.value || closed.value || paid.value || protocolError.value) return
  const current = generation
  busy.value = true
  loadingPhase.value = "preparing"
  errorMessage.value = ""
  emit("status-change", "loading")
  try {
    if (await recoverOrder()) return
    if (current !== generation) return
    const token = action.value === "BILLING_ACTION_REVIEW" ? payment.value!.bill!.review_token : props.quoteToken
    if (!token) throw detailError("billingTokenMissing")
    const response = await apiClient("/api/mall/payments/initiate", {
      method: "POST", suppressErrorToast: true,
      body: JSON.stringify({ biz_type: props.bizType, biz_ref_ulid: props.bizRefUlid, promo_codes: props.couponCodes, accepted_bill_token: token }),
    })
    if (current !== generation) return
    let validated: BillingPayment
    try { validated = validateBillingPayment(response) } catch (error) {
      protocolError.value = true
      throw error
    }
    destroyElement()
    payment.value = validated
    payOrderId.value = validated.pay_order_ulid
    processing.value = false
    if (action.value === "BILLING_ACTION_PAY" || action.value === "BILLING_ACTION_SETUP") {
      loadingPhase.value = "form"
      const [config, factory] = await Promise.all([apiClient("/api/public/config"), loadStripeFactory()])
      if (current !== generation) return
      if (!config?.stripe_publishable_key) throw detailError("stripeKeyMissing")
      stripe = factory(config.stripe_publishable_key, { locale: lang.value === "zh" ? "zh" : "en" })
      elements = stripe.elements({ clientSecret: validated.client_secret })
      element = elements.create("payment")
      element.on("ready", () => {
        if (current !== generation) return
        ready.value = true
        loadingPhase.value = ""
        emit("status-change", "embedded")
      })
      element.on("loaderror", (event: { error?: { message?: string } }) => {
        if (current !== generation) return
        ready.value = false
        loadingPhase.value = ""
        errorMessage.value = event?.error?.message || t.value.errorDetails.stripeFormFailed
        emit("status-change", "error")
        emit("error", errorMessage.value)
      })
      await nextTick()
      if (current !== generation) return
      element.mount(`#${containerId}`)
    } else if (action.value !== "BILLING_ACTION_REVIEW") await startPolling()
  } catch (error: any) {
    if (current !== generation) return
    loadingPhase.value = ""
    if (error?.errorCode === ApiErrorCodes.UPSTREAM_RESPONSE_INVALID) protocolError.value = true
    errorMessage.value = requestErrorMessage(error, copy.value.invalidResponse)
    emit("status-change", "error")
    emit("error", errorMessage.value)
    try { await recoverOrder() } catch { /* Do not reinitiate until a successful status lookup. */ }
  } finally {
    if (current === generation) {
      if (loadingPhase.value === "preparing") loadingPhase.value = ""
      busy.value = false
    }
  }
}
async function confirm() {
  if (busy.value || !ready.value || !elements) return
  const current = generation
  busy.value = true
  errorMessage.value = ""
  try {
    const options = { elements, confirmParams: { return_url: returnURL() }, redirect: "if_required" }
    const result = action.value === "BILLING_ACTION_SETUP" ? await stripe.confirmSetup(options) : await stripe.confirmPayment(options)
    if (current !== generation) return
    if (result.error) { errorMessage.value = result.error.message || t.value.errorDetails.paymentConfirmFailed; return }
    destroyElement()
    await startPolling()
  } catch (error) {
    if (current === generation) { errorMessage.value = requestErrorMessage(error, t.value.errorDetails.paymentConfirmFailed); await startPolling() }
  } finally { if (current === generation) busy.value = false }
}
</script>

<template>
  <div class="space-y-4" :aria-busy="isBusy">
    <div v-if="payment?.bill" class="space-y-3 rounded-lg border p-4" data-testid="billing-bill">
      <p v-if="action === 'BILLING_ACTION_REVIEW'" role="status" class="text-amber-800">{{ copy.review }}</p>
      <div v-for="(line, i) in payment.bill.lines" :key="i" class="border-b pb-2 text-sm">
        <p class="font-semibold">{{ line.description }}</p>
        <p>{{ copy.quantity }}: {{ line.quantity }} · {{ copy.subtotal }}: {{ money(line.subtotal, payment.bill.currency) }}</p>
        <p>{{ copy.discount }}: {{ money(line.discount, payment.bill.currency) }} · {{ copy.tax }}: {{ money(line.tax, payment.bill.currency) }}</p>
      </div>
      <div v-for="(discount, i) in payment.bill.discounts" :key="i" class="flex justify-between text-sm">
        <span>{{ discount.name }} <span v-if="discount.code">({{ discount.code }})</span></span>
        <span>-{{ money(discount.discount, payment.bill.currency) }}</span>
      </div>
      <p>{{ copy.total }}: {{ money(payment.bill.total, payment.bill.currency) }}</p>
      <p class="font-semibold">{{ copy.due }}: {{ money(payment.bill.amount_due, payment.bill.currency) }}</p>
    </div>
    <p v-if="errorMessage" role="alert" class="text-red-700">{{ errorMessage }}</p>
    <p v-if="action === 'BILLING_ACTION_SETUP'">{{ copy.setup }}</p>
    <p v-if="processing || paid" role="status">{{ action === 'BILLING_ACTION_SETTLED' || paid ? copy.settled : copy.processing }}</p>
    <div v-if="loadingPhase" role="status" aria-live="polite" class="flex items-center gap-3 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-primary" data-testid="payment-loading">
      <Loader2 class="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
      <span>{{ loadingPhase === 'preparing' ? copy.preparing : copy.loadingForm }}</span>
    </div>
    <div v-if="!processing && (action === 'BILLING_ACTION_PAY' || action === 'BILLING_ACTION_SETUP')" :id="containerId" />
    <button v-if="!protocolError && !closed && !paid && !processing && (!payment || action === 'BILLING_ACTION_REVIEW')" class="btn btn-primary" :disabled="isBusy || !quoteToken" @click="initiate">
      <Loader2 v-if="loadingPhase === 'preparing'" class="h-4 w-4 animate-spin" aria-hidden="true" />
      {{ loadingPhase === 'preparing' ? copy.preparing : copy.confirmOrder }}
    </button>
    <button v-if="!closed && !paid && !processing && (action === 'BILLING_ACTION_PAY' || action === 'BILLING_ACTION_SETUP')" class="btn btn-primary" :disabled="isBusy || !ready" @click="confirm">
      <Loader2 v-if="loadingPhase === 'form'" class="h-4 w-4 animate-spin" aria-hidden="true" />
      {{ loadingPhase === 'form' ? copy.loadingForm : action === 'BILLING_ACTION_SETUP' ? copy.confirmSetup : copy.pay }}
    </button>
    <button v-if="payOrderId && !paid" class="btn btn-outline" :disabled="isBusy" @click="manualCheck()">{{ copy.checkStatus }}</button>
    <button v-if="!protocolError && errorMessage && payOrderId && !closed && !paid && !busy" class="btn btn-outline" @click="initiate">{{ t.paymentSession.retry }}</button>
  </div>
</template>
