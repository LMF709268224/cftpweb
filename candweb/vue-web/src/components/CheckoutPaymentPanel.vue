<template>
  <div class="space-y-4">
    <!-- Price Summary -->
    <div v-if="paymentPreview" class="rounded-lg bg-muted/30 p-4 border border-border">
      <div class="mb-3 text-sm font-semibold">{{ t.checkoutWizard.priceSummary }}</div>
      <div class="space-y-2 text-sm">
        <div class="flex justify-between">
          <span class="text-muted-foreground">{{ t.checkoutWizard.subtotal }}</span>
          <span class="font-medium">{{ paymentPreview.amount_label || formatMoney(paymentPreview.subtotal, paymentPreview.currency) }}</span>
        </div>
        <template v-if="paymentPreview.breakdown && paymentPreview.breakdown.length > 0">
          <div v-for="(item, idx) in paymentPreview.breakdown" :key="idx" class="flex justify-between text-emerald-600 text-sm">
            <span class="text-emerald-600/80">{{ getDiscountLabel(item) }}</span>
            <span class="font-medium">-{{ formatMoney(item.discount, paymentPreview.currency) }}</span>
          </div>
        </template>
        <template v-else-if="paymentPreview.discount_total">
          <div class="flex justify-between text-emerald-600 text-sm">
            <span class="text-emerald-600/80">{{ t.checkoutWizard.discount }}</span>
            <span class="font-medium">-{{ formatMoney(paymentPreview.discount_total, paymentPreview.currency) }}</span>
          </div>
        </template>
        <div class="flex justify-between">
          <span>{{ t.billing.tax }}</span>
          <span>{{ formatMoney(paymentPreview.tax_total, paymentPreview.currency) }}</span>
        </div>
        <div class="mt-2 flex justify-between border-t border-border pt-2">
          <span class="font-semibold text-foreground">{{ t.checkoutWizard.total }}</span>
          <span class="text-lg font-bold text-foreground">{{ paymentPreview.pay_amount_label || formatMoney(paymentPreview.total, paymentPreview.currency) }}</span>
        </div>
      </div>
    </div>

    <!-- Coupon Input -->
    <CouponInputBlock
      :model-value="couponInput"
      :active-coupon-codes="activeCouponCodes"
      :loading="couponPreviewLoading || paymentBusy"
      :error="couponError"
      :notice="couponNotice"
      :cannot-pay-reason="cannotPayReason"
      @update:model-value="updateCouponInput"
      @apply="applyCouponCodes"
      @clear="clearCouponCodes"
    />

    <!-- Billing confirmation only; previews never create a Stripe invoice. -->
    <div :class="paymentBlocked ? 'pointer-events-none opacity-60' : ''" :inert="paymentBlocked || undefined" :aria-busy="couponPreviewLoading">
      <PaymentSessionPanel
        v-if="bizRefUlid && paymentPreview && checkoutAllowed === true && !paymentBlocked"
        :biz-type="bizType"
        :biz-ref-ulid="bizRefUlid"
        :order-id="orderId"
        :source="source"
        :return-path="returnPath"
        :extra-return-params="extraReturnParams"
        :redirect-on-complete="redirectOnComplete"
        :quote-token="paymentPreview.quote_token"
        :min-height-class="minHeightClass"
        :coupon-codes="activeCouponCodes"
        @busy="paymentBusy = $event"
        @complete="emit('complete')"
        @error="emit('error', $event)"
        @status-change="emit('status-change', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { toast } from "vue-sonner"
import { apiClient } from "@/lib/apiClient"
import { detailError, requestErrorMessage, showRequestError } from "@/lib/errorFeedback"
import { formatCurrencyMinorAmount } from "@/lib/display"
import { useTranslation } from "@/lib/language"
import CouponInputBlock from "@/components/CouponInputBlock.vue"
import PaymentSessionPanel from "@/components/PaymentSessionPanel.vue"

const props = withDefaults(defineProps<{
  bizType: string
  bizRefUlid: string
  orderId?: string
  source?: string
  returnPath?: string
  extraReturnParams?: Record<string, any>
  redirectOnComplete?: boolean
  minHeightClass?: string
  initialCouponCodes?: string[]
}>(), {
  redirectOnComplete: true,
  minHeightClass: "min-h-[60vh]",
  initialCouponCodes: () => [],
})

const emit = defineEmits<{
  "status-change": [status: "loading" | "redirecting" | "embedded" | "error"]
  error: [message: string]
  complete: []
}>()

const { t } = useTranslation()

const paymentPreview = ref<any>(null)
const paymentBusy = ref(false)
const couponInput = ref(normalizeCouponCodes(props.initialCouponCodes).join(", "))
const activeCouponCodes = ref<string[]>([])
const couponPreviewLoading = ref(false)
const couponErrorKind = ref<"" | "invalid" | "preview">("")
const previewError = ref("")
const invalidCoupons = ref<any[]>([])
const checkoutAllowed = ref<boolean | null>(null)
const checkoutBlockerReason = ref("")
let paymentPreviewRequestToken = 0
let couponToastId: string | number | undefined

const paymentBlocked = computed(() => couponPreviewLoading.value || !paymentPreview.value || checkoutAllowed.value !== true || couponErrorKind.value !== "" || !sameCouponCodes(couponInputCodes(), activeCouponCodes.value))
const couponError = computed(() => {
  if (couponErrorKind.value === "invalid") return invalidCouponMessage(invalidCoupons.value)
  if (couponErrorKind.value === "preview") return previewError.value
  return ""
})
const couponNotice = computed(() => {
  if (!paymentPreview.value || checkoutAllowed.value !== true) return ""
  if (couponErrorKind.value === "invalid") return t.value.billing.invalidPromo
  if (!sameCouponCodes(couponInputCodes(), activeCouponCodes.value)) return t.value.billing.unappliedPromo
  return ""
})
const cannotPayReason = computed(() => checkoutAllowed.value === false
  ? checkoutBlockerReason.value || t.value.purchaseDialog.paymentUnavailable
  : "")

function formatMoney(amount?: number, currency = "usd") {
  return formatCurrencyMinorAmount(amount, currency) || "-"
}

function getDiscountLabel(item: any) {
  let label = item.name || item.description || item.code || t.value.checkoutWizard.discount
  // Remove backend's unformatted minor units from label if present (e.g. ": -75000 usd")
  return label.replace(/:\s*-\d+(\.\d+)?\s*[a-zA-Z]*$/i, '')
}

function normalizeCouponCodes(codes: string[]) {
  return codes.map((c) => c.trim()).filter(Boolean)
}

function couponInputCodes() {
  return normalizeCouponCodes(couponInput.value.split(/[\s,;，；]+/))
}

function sameCouponCodes(left: string[], right: string[]) {
  return left.length === right.length && left.every((code, index) => code === right[index])
}

function localizeInvalidCouponReason(reason: string) {
  if (reason.toLowerCase() === "promotion code not found") {
    return t.value.purchaseDialog.couponUnknown
  }
  return reason
}

function invalidCouponMessage(invalid: any[]) {
  const details = invalid
    .map((item) => {
      const code = String(item?.code || "").trim()
      const reason = localizeInvalidCouponReason(String(item?.reason || "").trim())
      if (code && reason) return `${code}: ${reason}`
      return code || reason
    })
    .filter(Boolean)
    .join("; ")
  return details || t.value.purchaseDialog.couponInvalidTitle
}

function validatePaymentPreview(value: any) {
  if (!value || !Number.isSafeInteger(value.subtotal) || value.subtotal < 0
    || !Number.isSafeInteger(value.total) || value.total < 0
    || !Number.isSafeInteger(value.tax_total) || !Number.isSafeInteger(value.discount_total)
    || typeof value.currency !== "string" || !value.currency.trim()
    || typeof value.can_checkout !== "boolean"
    || !Array.isArray(value.invalid) || !Array.isArray(value.breakdown)
    || typeof value.quote_token !== "string" || (value.can_checkout && value.invalid.length === 0 && !value.quote_token)) {
    throw detailError("paymentPreviewIncomplete")
  }
  return value
}

function requestPaymentPreview(codes: string[]) {
  return apiClient("/api/mall/payments/preview", {
    method: "POST",
    body: JSON.stringify({
      biz_type: props.bizType,
      biz_ref_ulid: props.bizRefUlid,
      promo_codes: codes,
    }),
    suppressErrorToast: true,
  })
}

function updateCheckoutPermission(preview: any) {
  checkoutAllowed.value = preview.can_checkout
  checkoutBlockerReason.value = preview.checkout_blocker_reason || ""
}

function acceptPaymentPreview(preview: any, codes: string[]) {
  paymentPreview.value = preview
  updateCheckoutPermission(preview)
  if (!sameCouponCodes(activeCouponCodes.value, codes)) activeCouponCodes.value = codes
}

function dismissCouponToast() {
  if (couponToastId !== undefined) toast.dismiss(couponToastId)
  couponToastId = undefined
}

async function refreshPaymentPreviewWithCoupons(codes: string[]) {
  if (paymentBusy.value) return false
  if (!props.bizType || !props.bizRefUlid) return false
  const normalizedCodes = normalizeCouponCodes(codes)
  const requestToken = ++paymentPreviewRequestToken
  couponPreviewLoading.value = true
  dismissCouponToast()
  couponErrorKind.value = ""
  invalidCoupons.value = []
  try {
    const response = await requestPaymentPreview(normalizedCodes)
    if (requestToken !== paymentPreviewRequestToken) return false
    const res = validatePaymentPreview(response)
    updateCheckoutPermission(res)
    const invalid = res.invalid
    if (invalid.length > 0) {
      paymentPreview.value = null
      activeCouponCodes.value = []
      invalidCoupons.value = invalid
      couponErrorKind.value = "invalid"
      couponToastId = toast.error(t.value.purchaseDialog.couponInvalidTitle, { description: couponError.value, duration: 20_000, closeButton: true })
      return false
    }
    acceptPaymentPreview(res, normalizedCodes)
    return true
  } catch (error) {
    if (requestToken !== paymentPreviewRequestToken) return false
    console.error("Failed to fetch payment preview:", error)
    previewError.value = requestErrorMessage(error, t.value.purchaseDialog.couponPreviewFailed)
    couponErrorKind.value = "preview"
    couponToastId = showRequestError(error, previewError.value)
    return false
  } finally {
    if (requestToken === paymentPreviewRequestToken) {
      couponPreviewLoading.value = false
    }
  }
}

async function applyCouponCodes() {
  const nextCodes = couponInputCodes()
  await refreshPaymentPreviewWithCoupons(nextCodes)
}

async function clearCouponCodes() {
  if (paymentBusy.value) return
  dismissCouponToast()
  couponInput.value = ""
  couponErrorKind.value = ""
  invalidCoupons.value = []
  await refreshPaymentPreviewWithCoupons([])
}

function updateCouponInput(value: string) {
  if (paymentBusy.value) return
  const hadInput = couponInputCodes().length > 0
  couponInput.value = value
  if (hadInput && couponInputCodes().length === 0) void clearCouponCodes()
}

function resetPaymentPreview() {
  dismissCouponToast()
  paymentPreviewRequestToken += 1
  paymentPreview.value = null
  activeCouponCodes.value = []
  checkoutAllowed.value = null
  checkoutBlockerReason.value = ""
  couponErrorKind.value = ""
  invalidCoupons.value = []
  couponPreviewLoading.value = false
  couponInput.value = normalizeCouponCodes(props.initialCouponCodes).join(", ")
  if (props.bizType && props.bizRefUlid) {
    void refreshPaymentPreviewWithCoupons(props.initialCouponCodes)
  }
}

watch(() => [props.bizType, props.bizRefUlid], resetPaymentPreview)
onMounted(resetPaymentPreview)

onBeforeUnmount(() => {
  dismissCouponToast()
  paymentPreviewRequestToken += 1
})
</script>
