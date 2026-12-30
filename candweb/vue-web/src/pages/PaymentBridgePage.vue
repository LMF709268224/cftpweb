<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from "vue"
import { useRoute, useRouter } from "vue-router"
import { ArrowLeft, Wallet } from "lucide-vue-next"
import CheckoutPaymentPanel from "@/components/CheckoutPaymentPanel.vue"
import { apiClient } from "@/lib/apiClient"
import { sanitizePaymentReturnPath, type PendingPaymentSession } from "@/lib/payment"
import { useTranslation } from "@/lib/language"
import { detailError, requestErrorMessage } from "@/lib/errorFeedback"

const route = useRoute()
const router = useRouter()
const { t } = useTranslation()
const session = ref<PendingPaymentSession>({})
const ready = ref(false)
const resultMessage = ref("")
const resultError = ref(false)
const promoCodes = ref<string[]>([])
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
let checks = 0

const copy = computed(() => t.value.paymentBridge)

const orderLabel = computed(() => session.value.orderId || session.value.bizRefUlid || session.value.bizType || copy.value.loading)

async function hydrateSession() {
  const returnPath = sanitizePaymentReturnPath(route.query.returnPath)
  session.value = {
    bizType: String(route.query.bizType || "").trim(),
    bizRefUlid: String(route.query.bizRefUlid || "").trim(),
    orderId: String(route.query.orderId || "").trim(),
    source: String(route.query.source || "").trim(),
    returnPath,
  }
  if (session.value.orderId) await loadOrder()
  else {
    ready.value = Boolean(session.value.bizType && session.value.bizRefUlid)
    if (!ready.value) { resultError.value = true; resultMessage.value = t.value.errorDetails.paymentContextMissing }
  }
}

async function loadOrder() {
  clearTimeout(timer)
  try {
    const order = await apiClient(`/api/orders/${encodeURIComponent(session.value.orderId!)}`)
    if (disposed) return
    const summary = order?.summary
    if (typeof summary?.payment_status !== "string" || !summary.payment_status) throw detailError("paymentStatusMissing")
    resultError.value = false
    if (summary.payment_status === "PAID") { resultMessage.value = t.value.billing.settled; return }
    if (["CLOSED", "CANCELLED"].includes(summary.order_status)) { resultMessage.value = t.value.billing.closed; return }
    if (route.query.result === "1") {
      resultMessage.value = t.value.billing.processing
      if (checks++ < 24) timer = setTimeout(() => void loadOrder(), 5000)
      return
    }
    if (!summary.biz_type || !summary.biz_ref_ulid || !Array.isArray(order.promo_codes)) throw detailError("paymentContextMissing")
    session.value.bizType = summary.biz_type
    session.value.bizRefUlid = summary.biz_ref_ulid
    promoCodes.value = order.promo_codes
    ready.value = true
  } catch (error) { if (!disposed) { resultError.value = true; resultMessage.value = requestErrorMessage(error, t.value.billing.invalidResponse) } }
}
onBeforeUnmount(() => { disposed = true; clearTimeout(timer) })

function goBack() {
  if (session.value.returnPath) {
    router.push(session.value.returnPath)
    return
  }
  if (window.history.length > 1) router.back()
  else router.push("/orders")
}

onMounted(hydrateSession)
</script>

<template>
  <main class="candidate-portal app-min-viewport-height app-safe-area-compact-padding flex items-center justify-center bg-background text-foreground">
    <section class="w-full max-w-6xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-none md:rounded-3xl md:shadow-[0_18px_55px_rgba(15,74,82,0.12)]">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 md:gap-4 md:px-6 md:py-5">
        <div class="flex min-w-0 flex-1 items-center gap-3">
          <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-primary">
            <Wallet class="h-6 w-6" />
          </div>
          <div class="min-w-0">
            <h1 class="text-2xl font-bold tracking-tight">{{ copy.title }}</h1>
            <p class="mt-1 break-all text-sm text-slate-500">{{ orderLabel }}</p>
          </div>
        </div>
        <button class="inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50" @click="goBack">
          <ArrowLeft class="h-4 w-4" />
          {{ copy.back }}
        </button>
      </div>

      <div class="p-3 sm:p-4 md:p-6">
        <div v-if="resultMessage" class="space-y-4" :role="resultError ? 'alert' : 'status'">
          <p>{{ resultMessage }}</p>
          <button class="btn btn-outline" @click="loadOrder">{{ t.billing.checkStatus }}</button>
          <button class="btn btn-primary" @click="router.push('/orders')">{{ t.paymentBridge.back }}</button>
        </div>
        <div v-else-if="!ready" class="flex min-h-[64vh] items-center justify-center text-sm text-slate-500">
          {{ copy.loading }}
        </div>
        <CheckoutPaymentPanel
          v-else
          :biz-type="session.bizType!"
          :biz-ref-ulid="session.bizRefUlid!"
          :initial-coupon-codes="promoCodes"
          :order-id="session.orderId"
          :source="session.source"
          :return-path="session.returnPath"
          min-height-class="min-h-[64vh]"
        />
      </div>
    </section>
  </main>
</template>
