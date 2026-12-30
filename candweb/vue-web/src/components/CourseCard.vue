<script setup lang="ts">
import { showRequestError } from "../lib/errorFeedback"
import { computed, ref } from "vue"
import { RouterLink, useRouter } from "vue-router"
import { toast } from "vue-sonner"
import { AlertCircle, BookOpen, CheckCircle2, ClipboardCheck, Clock, Crown, LoaderCircle, LogIn, Users } from "lucide-vue-next"
import { CANDIDATE_PIPELINE_STATUS_LABELS, statusLabel } from "@/lib/status-labels"
import { startGfiLogin } from "@/lib/gfiLogin"
import { useTranslation } from "@/lib/language"
import { apiClient } from "@/lib/apiClient"
import { membershipPrerequisiteQualificationLabels } from "@/lib/eligibilityBlockers"
import { preloadCheckoutWizard } from "@/router"

type CourseCardStat = { label: string; value: string | number }
type EligibilityBlocker = { blocker_type?: string; description?: string; details?: unknown[] }
type EligibilityPreview = { eligible?: boolean; can_purchase?: boolean; can_unlock?: boolean; blockers?: EligibilityBlocker[] }
type ActiveOrderPreview = { action?: string; order_id?: string; orderId?: string; status?: string; pay_order_id?: string; payOrderId?: string; message?: string }
type PaymentPreview = { subtotal?: number; discount_total?: number; tax_total?: number; total?: number; currency?: string }
type ExemptionOptions = { stages?: any[] }

const props = defineProps<{
  id: string
  pipelineId?: string
  ownedPipelineId?: string
  membershipId?: string
  membershipGpath?: string
  membershipRequiredCredRespaths?: string[]
  itemTypes?: string[]
  isPipelineBundle?: boolean
  isMembershipBundle?: boolean
  certificationNamesByGpath?: Record<string, string>
  title: string
  description: string
  detailUrl?: string
  image?: string
  category?: "course" | "column" | "short"
  provider: string
  duration?: string
  students?: number
  isPurchased?: boolean
  progress?: number
  statusLabel?: string
  statusValue?: string | number
  versionLabel?: string
  priceLabel?: string
  stats?: CourseCardStat[]
  eligibility?: EligibilityPreview | null
  activeOrder?: ActiveOrderPreview | null
  paymentPreview?: PaymentPreview | null
  exemptionOptions?: ExemptionOptions | null
  activeMembership?: Record<string, unknown> | null
  stages?: any[]
  loginRequired?: boolean
}>()

const { t } = useTranslation()
const router = useRouter()
const freshBundle = ref<any | null>(null)
const statusRefreshing = ref(false)
const eligibilityRefreshFailed = ref(false)
const currentEligibility = computed<EligibilityPreview | null>(() => freshBundle.value?.purchase_state?.eligibility || freshBundle.value?.eligibility || props.eligibility || null)
const currentActiveOrder = computed<ActiveOrderPreview | null>(() => freshBundle.value?.purchase_state?.active_order || freshBundle.value?.active_order || props.activeOrder || null)
const currentActiveMembership = computed<Record<string, unknown> | null>(() => freshBundle.value?.active_membership || props.activeMembership || null)
const currentMembershipRequiredCredRespaths = computed(() => {
  const references = freshBundle.value?.membership_required_cred_respaths || props.membershipRequiredCredRespaths
  return Array.isArray(references) ? references : []
})
const blockers = computed(() => currentEligibility.value?.blockers || [])
const credentialCenterBlockers = computed(() => blockers.value.filter((blocker) => [
  "EXEMPTION_DOCUMENTS_PENDING_UPLOAD",
  "EXEMPTION_UNDER_REVIEW",
].includes(String(blocker.blocker_type || ""))))
const credentialCenterBlocker = computed(() => credentialCenterBlockers.value[0])
const hardBlockers = computed(() => blockers.value.filter((blocker) => [
  "MISSING_UNLOCK_QUALIFICATION",
  "FORBIDDEN_QUALIFICATION",
  "CONFLICT_PIPELINE_IN_PROGRESS",
  "CONFLICT_CHECK_UNAVAILABLE",
].includes(String(blocker.blocker_type || ""))))
const isPipelineProduct = computed(() => Boolean(props.isPipelineBundle && props.pipelineId))
const isMembershipProduct = computed(() => Boolean(props.isMembershipBundle || props.itemTypes?.some((type) => String(type).includes("membership"))))
const isCombinationProduct = computed(() => isPipelineProduct.value && isMembershipProduct.value)
const isMembershipOnlyProduct = computed(() => isMembershipProduct.value && !isPipelineProduct.value)
const alreadyPurchasedBlockers = computed(() => blockers.value.filter((blocker) => blocker.blocker_type === "ALREADY_PURCHASED"))
const membershipUpgradeBlocker = computed(() => blockers.value.find((blocker) => blocker.blocker_type === "MEMBERSHIP_UPGRADE_REQUIRED"))
const membershipOrderInProgressBlocker = computed(() => blockers.value.find((blocker) => blocker.blocker_type === "MEMBERSHIP_ORDER_IN_PROGRESS"))
const ownedPipelineId = computed(() => String(freshBundle.value?.owned_pipeline_id || props.ownedPipelineId || "").trim())
const hasPurchasedPipeline = computed(() => Boolean(ownedPipelineId.value) || alreadyPurchasedBlockers.value.some((blocker) => String(blocker.description || "").toLowerCase().includes("pipeline")))
const hasPurchasedMembership = computed(() =>
  Boolean(currentActiveMembership.value) ||
  alreadyPurchasedBlockers.value.some((blocker) => String(blocker.description || "").toLowerCase().includes("membership")),
)
const effectivePurchased = computed(() => {
  if (membershipUpgradeBlocker.value || membershipOrderInProgressBlocker.value) return false
  if (props.isPurchased) return true
  if (isCombinationProduct.value) return hasPurchasedPipeline.value && hasPurchasedMembership.value
  if (isPipelineProduct.value) return hasPurchasedPipeline.value
  if (isMembershipProduct.value) return hasPurchasedMembership.value
  return alreadyPurchasedBlockers.value.length > 0
})
const hasInProgressOrder = computed(() => Boolean(currentActiveOrder.value) || blockers.value.some((blocker) => blocker.blocker_type === "IN_PROGRESS_PURCHASE"))
const resolvedStatusLabel = computed(() =>
  props.statusValue !== undefined ? statusLabel(t.value, CANDIDATE_PIPELINE_STATUS_LABELS, props.statusValue) : props.statusLabel,
)
const purchasedTarget = computed(() => {
  if (!isPipelineProduct.value) return "/membership"
  return ownedPipelineId.value
    ? `/certifications/${encodeURIComponent(ownedPipelineId.value)}`
    : "/my-certifications"
})

function exemptionQualifications(unit: any) {
  return (Array.isArray(unit?.exemption_quals) ? unit.exemption_quals : [])
    .map((qualification: any) => typeof qualification === "string"
      ? qualification.trim()
      : String(qualification?.qual_id || qualification?.qual_ulid || qualification?.cred_def_ulid || "").trim())
    .filter(Boolean)
}

const hasAdditionalExemptionOption = computed(() => {
  if (!credentialCenterBlocker.value || hardBlockers.value.length > 0) return false
  const blockedUnitIds = new Set(
    credentialCenterBlockers.value
      .flatMap((blocker) => blocker.details || [])
      .map((detail) => String(detail || "").trim())
      .filter(Boolean),
  )
  if (blockedUnitIds.size === 0) return false

  const optionStages = freshBundle.value?.purchase_state?.exemption_options?.stages
    || freshBundle.value?.exemption_options?.stages
    || props.exemptionOptions?.stages
  const stages = Array.isArray(optionStages) ? optionStages : []

  return stages
    .flatMap((stage: any) => Array.isArray(stage?.units) ? stage.units : [])
    .some((unit: any) => {
      const unitId = String(unit?.unit_id || unit?.unit_ulid || "").trim()
      return Boolean(unitId && !blockedUnitIds.has(unitId) && exemptionQualifications(unit).length > 0)
    })
})

const cardCopy = computed(() => t.value.courseCard)
const eligibilityCopy = computed(() => isMembershipOnlyProduct.value
  ? {
      checking: cardCopy.value.checkingMembershipEligibility,
      pending: cardCopy.value.membershipEligibilityPending,
      check: cardCopy.value.checkMembershipEligibility,
      failed: cardCopy.value.membershipEligibilityFailed,
      retry: cardCopy.value.retryMembershipEligibility,
      blocked: cardCopy.value.membershipBlocked,
      unavailable: cardCopy.value.membershipUnavailable,
    }
  : {
      checking: cardCopy.value.checkingEnrollmentEligibility,
      pending: cardCopy.value.enrollmentEligibilityPending,
      check: cardCopy.value.checkEnrollmentEligibility,
      failed: cardCopy.value.enrollmentEligibilityFailed,
      retry: cardCopy.value.retryEnrollmentEligibility,
      blocked: cardCopy.value.enrollmentBlocked,
      unavailable: cardCopy.value.enrollmentUnavailable,
    })

const actionCopy = computed(() => {
  if (props.loginRequired) return cardCopy.value.loginToPurchase
  if (effectivePurchased.value) return isPipelineProduct.value ? cardCopy.value.enterCertification : cardCopy.value.membershipCenter
  if (statusRefreshing.value) return cardCopy.value.eligibilityCheckInProgress
  if (eligibilityRefreshFailed.value) return eligibilityCopy.value.retry
  if (membershipUpgradeBlocker.value) return cardCopy.value.goToMembershipUpgrade
  if (membershipOrderInProgressBlocker.value) return cardCopy.value.membershipOrderInProgress
  if (hasInProgressOrder.value) return cardCopy.value.continuePayment
  if (currentEligibility.value?.can_purchase) return isMembershipOnlyProduct.value ? cardCopy.value.becomeMember : cardCopy.value.enrollNow
  if (credentialCenterBlocker.value?.blocker_type === "EXEMPTION_UNDER_REVIEW") return cardCopy.value.viewCertificationRegistration
  if (hasAdditionalExemptionOption.value) return cardCopy.value.continueExemptionSelection
  if (credentialCenterBlocker.value?.blocker_type === "EXEMPTION_DOCUMENTS_PENDING_UPLOAD") return cardCopy.value.uploadExemptionDocuments
  if (currentEligibility.value) return eligibilityCopy.value.unavailable
  return eligibilityCopy.value.check
})

const actionClass = computed(() => {
  if (props.loginRequired) return "bg-primary text-white shadow-sm shadow-primary/20 group-hover:bg-primary/90"
  if (statusRefreshing.value) return "bg-slate-200 text-slate-500"
  if (eligibilityRefreshFailed.value) return "bg-primary text-white shadow-sm shadow-primary/20 group-hover:bg-primary/90"
  if (membershipUpgradeBlocker.value) return "bg-primary text-white shadow-sm shadow-primary/20 group-hover:bg-primary/90"
  if (membershipOrderInProgressBlocker.value) return "bg-slate-200 text-slate-500"
  if (credentialCenterBlocker.value) return "bg-primary text-white shadow-sm shadow-primary/20 group-hover:bg-primary/90"
  if (currentEligibility.value && !effectivePurchased.value && !currentEligibility.value.can_purchase && !hasInProgressOrder.value) {
    return "bg-slate-200 text-slate-500"
  }
  return "bg-primary text-white shadow-sm shadow-primary/20 group-hover:bg-primary/90"
})

function blockerText(blocker?: EligibilityBlocker) {
  if (!blocker) return ""
  if (isCombinationProduct.value && (hasPurchasedPipeline.value !== hasPurchasedMembership.value)) return cardCopy.value.partiallyOwnedBundle
  if (blocker.blocker_type === "MISSING_PREREQUISITE_QUALIFICATION") {
    if (!isMembershipProduct.value) return cardCopy.value.missingQualification
    const qualificationLabels = membershipPrerequisiteQualificationLabels(blocker, currentMembershipRequiredCredRespaths.value)
    return qualificationLabels.length > 0
      ? cardCopy.value.missingNamedQualification.replace("{qualification}", qualificationLabels.join(", "))
      : cardCopy.value.missingMembershipQualification
  }
  if (blocker.blocker_type === "MISSING_UNLOCK_QUALIFICATION") return cardCopy.value.missingMembershipQualification
  if (blocker.blocker_type === "ALREADY_PURCHASED") return cardCopy.value.alreadyPurchased
  if (blocker.blocker_type === "IN_PROGRESS_PURCHASE") return cardCopy.value.inProgressPurchase
  if (blocker.blocker_type === "MEMBERSHIP_UPGRADE_REQUIRED") return blocker.description || cardCopy.value.membershipUpgradeRequired
  if (blocker.blocker_type === "MEMBERSHIP_ORDER_IN_PROGRESS") return blocker.description || cardCopy.value.membershipOrderInProgress
  if (blocker.blocker_type === "PIPELINE_NOT_FOUND") return cardCopy.value.pipelineNotFound
  if (blocker.blocker_type === "FORBIDDEN_QUALIFICATION") return cardCopy.value.forbiddenQualification
  if (blocker.blocker_type === "CONFLICT_PIPELINE_IN_PROGRESS") {
    const conflictingGpath = String(blocker.details?.[0] || "")
    const certificationName = props.certificationNamesByGpath?.[conflictingGpath]
    return certificationName
      ? cardCopy.value.activeCertificationEnrollmentNamed.replace("{certification}", certificationName)
      : cardCopy.value.activeCertificationEnrollment
  }
  if (blocker.blocker_type === "CONFLICT_CHECK_UNAVAILABLE") return cardCopy.value.conflictCheckUnavailable
  if (blocker.blocker_type === "EXEMPTION_DOCUMENTS_PENDING_UPLOAD") return cardCopy.value.exemptionDocumentsPendingUpload
  if (blocker.blocker_type === "EXEMPTION_UNDER_REVIEW") return cardCopy.value.exemptionUnderReview
  return blocker.description || blocker.blocker_type || ""
}

function blockerQualificationIDs(blocker: EligibilityBlocker) {
  const detailIDs = new Set((blocker.details || []).map((detail) => String(detail || "").trim()).filter(Boolean))
  const stages = Array.isArray(freshBundle.value?.stages) ? freshBundle.value.stages : (props.stages || [])
  const IDs = stages.flatMap((stage: any) => Array.isArray(stage?.units) ? stage.units : [])
    .filter((unit: any) => detailIDs.size === 0 || detailIDs.has(String(unit?.unit_id || unit?.unit_ulid || "")))
    .flatMap((unit: any) => Array.isArray(unit?.exemption_quals) ? unit.exemption_quals : [])
    .map((qualification: any) => typeof qualification === "string"
      ? qualification
      : String(qualification?.qual_ulid || qualification?.qual_id || qualification?.cred_def_ulid || ""))
    .filter(Boolean)
  return Array.from(new Set(IDs))
}

async function openCredentialCenter() {
  const qualificationIDs = Array.from(new Set(
    credentialCenterBlockers.value.flatMap(blockerQualificationIDs),
  ))
  await router.push({
    path: "/credentials",
    query: qualificationIDs.length > 0 ? { qual_ids: qualificationIDs.join(",") } : undefined,
  })
}

const accessState = computed(() => {
  if (props.loginRequired) {
    return { label: cardCopy.value.loginRequired, icon: LogIn, className: "border-primary/20 bg-primary/10 text-primary", hint: "" }
  }
  if (effectivePurchased.value) return null
  if (statusRefreshing.value) {
    return { label: eligibilityCopy.value.checking, icon: Clock, className: "border-slate-200 bg-slate-50 text-slate-700", hint: "" }
  }
  if (eligibilityRefreshFailed.value) {
    return { label: eligibilityCopy.value.failed, icon: AlertCircle, className: "border-red-200 bg-red-50 text-red-700", hint: "" }
  }
  if (membershipUpgradeBlocker.value) {
    return {
      label: cardCopy.value.membershipUpgradeRequired,
      icon: Crown,
      className: "border-blue-200 bg-blue-50 text-blue-800",
      hint: blockerText(membershipUpgradeBlocker.value),
    }
  }
  if (membershipOrderInProgressBlocker.value) {
    return {
      label: cardCopy.value.membershipOrderInProgress,
      icon: Clock,
      className: "border-amber-200 bg-amber-50 text-amber-800",
      hint: blockerText(membershipOrderInProgressBlocker.value),
    }
  }
  if (currentEligibility.value?.can_purchase || hasInProgressOrder.value) {
    return { label: isMembershipOnlyProduct.value ? cardCopy.value.readyMembership : cardCopy.value.ready, icon: isMembershipOnlyProduct.value ? Crown : ClipboardCheck, className: "border-emerald-200 bg-emerald-50 text-emerald-700", hint: "" }
  }
  if (currentEligibility.value) {
    return {
      label: credentialCenterBlocker.value?.blocker_type === "EXEMPTION_DOCUMENTS_PENDING_UPLOAD"
        ? cardCopy.value.exemptionDocumentsRequired
        : credentialCenterBlocker.value?.blocker_type === "EXEMPTION_UNDER_REVIEW"
          ? cardCopy.value.exemptionReviewPending
          : eligibilityCopy.value.blocked,
      icon: AlertCircle,
      className: "border-amber-200 bg-amber-50 text-amber-800",
      hint: blockerText(credentialCenterBlocker.value || blockers.value[0]),
    }
  }
  return { label: eligibilityCopy.value.pending, icon: Clock, className: "border-slate-200 bg-slate-50 text-slate-700", hint: "" }
})

async function refreshBundleState() {
  if (!props.id || statusRefreshing.value) return false
  eligibilityRefreshFailed.value = false
  statusRefreshing.value = true
  try {
    freshBundle.value = await apiClient(`/api/mall/bundles/${encodeURIComponent(props.id)}`, { suppressErrorToast: true })
    return true
  } catch (error) {
    eligibilityRefreshFailed.value = true
    console.error("Failed to refresh bundle state", error)
    return false
  } finally {
    statusRefreshing.value = false
  }
}

async function handleCardClick() {
  if (props.loginRequired) {
    try {
      await startGfiLogin()
    } catch (error) {
      console.error("Unable to start GFI login:", error)
      showRequestError(error, t.value.loginPage.errorTitle)
    }
    return
  }
  if (effectivePurchased.value || statusRefreshing.value) return
  void preloadCheckoutWizard()
  const refreshed = await refreshBundleState()
  if (!refreshed) return
  if (effectivePurchased.value) return
  if (membershipUpgradeBlocker.value) {
    await router.push({
      path: "/membership",
      query: {
        tab: "levels",
        ...(props.membershipId ? { upgrade: props.membershipId } : {}),
      },
    })
    return
  }
  if (membershipOrderInProgressBlocker.value) {
    toast.info(blockerText(membershipOrderInProgressBlocker.value))
    return
  }
  if (hasInProgressOrder.value) {
    toast.info(t.value.purchaseDialog?.inProgressPurchaseDesc || cardCopy.value.inProgressPurchase)
    router.push({ path: "/orders" })
    return
  }
  if (credentialCenterBlocker.value) {
    if (credentialCenterBlocker.value.blocker_type === "EXEMPTION_UNDER_REVIEW" || hasAdditionalExemptionOption.value) {
      await router.push(`/checkout/${encodeURIComponent(props.id)}`)
      return
    }
    await openCredentialCenter()
    return
  }
  if (hardBlockers.value.length) {
    toast.info(blockerText(hardBlockers.value[0]))
    return
  }
  router.push(`/checkout/${encodeURIComponent(props.id)}`)
}
const detailLink = computed(() => {
  if (!props.detailUrl) return ""
  try {
    const url = new URL(props.detailUrl)
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : ""
  } catch {
    return ""
  }
})
</script>

<template>
  <div
    data-testid="certification-card"
    :data-bundle-id="id"
    :data-pipeline-id="pipelineId || ''"
    class="group flex h-full flex-col overflow-hidden rounded-lg border border-[#ccd7e8] bg-white transition-colors duration-200 hover:border-primary"
  >
  <component
    :is="effectivePurchased ? RouterLink : 'div'"
    :to="effectivePurchased ? purchasedTarget : undefined"
    :aria-busy="statusRefreshing"
    :aria-disabled="Boolean(membershipOrderInProgressBlocker)"
    class="flex flex-1 flex-col"
    :class="!effectivePurchased && !membershipOrderInProgressBlocker ? 'cursor-pointer' : 'cursor-default'"
    @click="handleCardClick"
    @pointerenter="!effectivePurchased && preloadCheckoutWizard()"
    @focusin="!effectivePurchased && preloadCheckoutWizard()"
  >
    <div class="course-card-media relative h-32 overflow-hidden bg-white sm:h-36 xl:h-40">
      <template v-if="image">
        <img :src="image" :alt="title" class="h-full w-full scale-[1.65] object-contain px-2 py-3 transition-transform duration-500 group-hover:scale-[1.72]" />
      </template>
      <div v-else class="flex h-full items-center justify-center bg-white">
        <div class="flex h-16 w-16 items-center justify-center rounded-xl bg-white text-primary shadow-sm">
          <BookOpen class="h-9 w-9" />
        </div>
      </div>

      <span v-if="effectivePurchased" class="badge absolute right-3 top-3 gap-1 border-0 bg-emerald-500 text-white shadow-sm">
        <CheckCircle2 class="h-3 w-3" />
        {{ isPipelineProduct ? cardCopy.enrolled : t.courses.purchased }}
      </span>

    </div>

    <div class="course-card-body flex flex-1 flex-col p-4 sm:p-5">
      <div class="course-card-summary mb-3 min-h-[104px]">
        <h3 class="course-card-title mb-2 min-h-12 break-words text-lg font-semibold leading-6 text-card-foreground transition-colors group-hover:text-primary">{{ title }}</h3>
        <p class="line-clamp-2 min-h-10 text-sm leading-5 text-muted-foreground">{{ description }}</p>
      </div>

      <div class="course-card-purchase-details mb-3 flex min-h-[70px] flex-col justify-start space-y-2.5">
        <div v-if="resolvedStatusLabel" class="flex flex-wrap gap-2">
          <span class="badge border-primary/20 bg-primary/10 text-primary">{{ resolvedStatusLabel }}</span>
        </div>

        <div class="course-card-detail-slot min-h-[52px]">
          <div v-if="priceLabel" class="space-y-0.5">
            <div class="break-words text-[22px] font-bold leading-tight text-[#002a66] xl:text-[24px] 2xl:text-[26px]">
              {{ priceLabel }}
            </div>
          </div>
          <div v-else class="space-y-0.5">
            <div class="text-sm font-medium leading-5 text-transparent select-none">
              -
            </div>
            <div class="whitespace-nowrap text-[22px] font-bold leading-tight tracking-tight text-emerald-500 xl:text-[24px] 2xl:text-[26px]">
              {{ cardCopy.free }}
            </div>
          </div>
        </div>

        <div v-if="effectivePurchased && progress !== undefined">
          <div class="mb-1.5 flex items-center justify-between text-xs">
            <span class="text-muted-foreground">{{ t.courses.courseProgress }}</span>
            <span class="font-medium text-primary">{{ progress }}%</span>
          </div>
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div class="h-full rounded-full bg-primary transition-all" :style="{ width: `${progress}%` }" />
          </div>
        </div>
      </div>

      <div v-if="stats?.length" class="course-card-stats mb-3 grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted p-2 text-center">
        <div v-for="stat in stats" :key="stat.label" class="course-card-stat rounded-lg bg-white px-2 py-2">
          <div class="text-sm font-semibold text-foreground">{{ stat.value }}</div>
          <div class="truncate text-[11px] text-muted-foreground">{{ stat.label }}</div>
        </div>
      </div>

      <div v-if="duration || students !== undefined" class="mb-4 flex items-center justify-between text-sm text-muted-foreground">
        <div class="flex items-center gap-4">
          <div v-if="duration" class="flex items-center gap-1.5">
            <Clock class="h-4 w-4" />
            <span>{{ duration }}</span>
          </div>
          <div v-if="students !== undefined" class="flex items-center gap-1.5">
            <Users class="h-4 w-4" />
            <span>{{ students.toLocaleString() }}</span>
          </div>
        </div>
      </div>

      <div class="course-card-footer mt-auto border-t border-border pt-3">
        <div v-if="accessState" :class="['course-card-access-state mb-3 rounded-lg border px-3 py-2 text-xs', accessState.className]">
          <div class="flex items-center gap-1.5 font-medium">
            <component :is="accessState.icon" class="h-3.5 w-3.5 shrink-0" />
            {{ accessState.label }}
          </div>
          <div v-if="accessState.hint" class="mt-1 text-[11px] leading-relaxed opacity-80">{{ accessState.hint }}</div>
        </div>
        <div
          :class="[
            'flex h-10 w-full items-center justify-center rounded-lg px-4 text-sm font-semibold transition-all duration-300',
            actionClass,
          ]"
        >
          <LoaderCircle v-if="statusRefreshing" class="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>{{ actionCopy }}</span>
        </div>
      </div>
    </div>
  </component>
  <a
    v-if="detailLink"
    :href="detailLink"
    target="_blank"
    rel="noopener noreferrer"
    class="mx-4 mb-4 w-fit text-sm font-semibold text-primary underline underline-offset-4 hover:no-underline sm:mx-5 sm:mb-5"
    @click.stop
  >
    {{ cardCopy.readMore }} <span aria-hidden="true">↗</span>
  </a>
  </div>
</template>

<style scoped>
@media (max-width: 767px) {
  .course-card-media {
    height: 112px;
  }

  .course-card-body {
    padding: 12px;
  }

  .course-card-summary,
  .course-card-title,
  .course-card-purchase-details,
  .course-card-detail-slot {
    min-height: 0;
  }

  .course-card-summary,
  .course-card-purchase-details {
    margin-bottom: 10px;
  }

  .course-card-title {
    margin-bottom: 6px;
  }

  .course-card-stats {
    margin-bottom: 10px;
    padding: 6px;
  }

  .course-card-stat {
    padding-block: 6px;
  }

  .course-card-footer {
    padding-top: 8px;
  }
}
</style>
