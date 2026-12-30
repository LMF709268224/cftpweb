<script setup lang="ts">
import { showRequestError } from "../lib/errorFeedback"
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { RouterLink, useRoute, useRouter } from "vue-router"
import { toast } from "vue-sonner"
import { ArrowLeft, Crown, GraduationCap, Search } from "lucide-vue-next"
import AppShell from "@/components/AppShell.vue"
import CourseCard from "@/components/CourseCard.vue"
import PageFeedback from "@/components/PageFeedback.vue"
import { apiClient } from "@/lib/apiClient"
import { isAuthenticated } from "@/lib/authStorage"
import { bundleDisplayPriceLabel } from "@/lib/bundleDisplayPrice"
import { useTranslation } from "@/lib/language"
import { fetchMembershipOffers } from "@/lib/membershipOffers"
import { preloadCheckoutWizard } from "@/router"

const props = withDefaults(defineProps<{ membershipOnly?: boolean }>(), { membershipOnly: false })
const { t, lang } = useTranslation()
const route = useRoute()
const router = useRouter()
type CourseCategoryFilter = "catalog" | "Certification" | "Course" | "membership"

const searchQuery = ref("")
const activeCategory = computed<CourseCategoryFilter>(() => {
  if (props.membershipOnly) return "membership"
  const category = route.query.category
  return category === "Certification" || category === "Course" ? category : "catalog"
})
const refreshKey = ref(0)
const allCourses = ref<any[]>([])
const loading = ref(false)
const loadError = ref(false)
let paymentPollInterval: number | undefined
let checkoutPreloadTimer: number | undefined
let dataRequestId = 0

function clearPaymentPollInterval() {
  if (paymentPollInterval === undefined) return
  window.clearInterval(paymentPollInterval)
  paymentPollInterval = undefined
}

const emptyCopy = computed(() => props.membershipOnly ? {
  ...t.value.courses,
  loadFailed: t.value.membership.offersLoadFailed,
  loadFailedDesc: t.value.membership.offersLoadFailedDesc,
  noAvailableTitle: t.value.membership.noOffers,
  noAvailableDesc: t.value.membership.noOffersDesc,
} : t.value.courses)
const hasFilter = computed(() => Boolean(searchQuery.value.trim()) || (!props.membershipOnly && activeCategory.value !== "catalog"))
const categoryOptions = computed<Array<{ key: CourseCategoryFilter; label: string }>>(() => [
  { key: "Certification", label: t.value.courses.categoryTipsCertification },
  { key: "Course", label: t.value.courses.categoryTipsCourse },
])

function selectCategory(category: CourseCategoryFilter) {
  if (props.membershipOnly) return
  void router.replace({ query: { ...route.query, category: activeCategory.value === category ? undefined : category } })
}

function clearFilters() {
  searchQuery.value = ""
  if (!props.membershipOnly) void router.replace({ query: { ...route.query, category: undefined } })
}

function normalizedCategoryTips(value: unknown) {
  return String(value || "").trim().toLowerCase()
}

function matchesCourseCategory(course: any, category: CourseCategoryFilter) {
  if (category === "membership") return Boolean(course.isMembershipBundle)
  if (!course.isPipelineBundle) return false
  if (category === "catalog") return true
  return Boolean(course.isPipelineBundle) && normalizedCategoryTips(course.categoryTips) === normalizedCategoryTips(category)
}

const filteredCourses = computed(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  return allCourses.value.filter((course) => {
    const matchesCategory = matchesCourseCategory(course, activeCategory.value)
    const matchesSearch = !keyword ||
      course.title.toLowerCase().includes(keyword) ||
      course.description.toLowerCase().includes(keyword)
    return matchesCategory && matchesSearch
  })
})

function certificationDisplayName(value?: string) {
  return String(value || "").replace(/\bPipeline\b/g, "Certification").replace(/管线/g, "专业认证")
}

function certificationShortName(value?: string) {
  return /^([A-Za-z][A-Za-z0-9]{1,7})\s+(?:Pipeline|Certification)\s+Bundle$/i.exec(String(value || "").trim())?.[1] || ""
}

function normalizeBundleItemType(value: unknown) {
  return String(value || "").trim().toLowerCase().replace(/-/g, "_")
}

function bundleItemTypes(bundle: any) {
  const fromBackend = Array.isArray(bundle?.bundle_item_types)
    ? bundle.bundle_item_types.map(normalizeBundleItemType).filter(Boolean)
    : []
  const fromItemsJson: string[] = []
  try {
    const parsed = JSON.parse(String(bundle?.items_json || ""))
    const items = Array.isArray(parsed) ? parsed : [parsed]
    for (const item of items) {
      if (item && typeof item === "object") {
        const type = normalizeBundleItemType(item.item_type || item.type || item.itemType || item.kind)
        if (type) fromItemsJson.push(type)
      }
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (Array.isArray(parsed.pipelines)) fromItemsJson.push("pipeline")
      if (Array.isArray(parsed.memberships)) fromItemsJson.push("membership")
    }
  } catch {
    // items_json is optional and legacy bundles may not have a typed payload.
  }
  return Array.from(new Set([...fromBackend, ...fromItemsJson]))
}

function isPipelineBundle(bundle: any, itemTypes: string[]) {
  if (bundle?.is_pipeline_bundle === true) return true
  return itemTypes.some((type) => type.includes("pipeline"))
}

async function fetchData() {
  const requestId = ++dataRequestId
  const membershipOnly = props.membershipOnly
  const showPageError = membershipOnly || allCourses.value.length === 0
  loading.value = true
  if (showPageError) loadError.value = false
  try {
    const res = membershipOnly
      ? { bundles: await fetchMembershipOffers() }
      : await apiClient("/api/mall/bundles")
    if (requestId !== dataRequestId) return
    if (!Array.isArray(res?.bundles)) throw new Error("MALL_BUNDLES_INVALID_RESPONSE")
    const bundles = res.bundles
    const certificationNamesByGpath = Object.fromEntries(
      bundles
        .filter((bundle: any) => typeof bundle?.pipeline_gpath === "string" && bundle.pipeline_gpath)
        .map((bundle: any) => [bundle.pipeline_gpath, certificationShortName(bundle.name)]),
    )
    allCourses.value = bundles.map((b: any) => {
      const stages = Array.isArray(b?.stages) ? b.stages : []
      const itemTypes = bundleItemTypes(b)
      const pipelineBundle = membershipOnly ? b.is_pipeline_bundle === true : isPipelineBundle(b, itemTypes)
      const membershipBundle = b.is_membership_bundle === true
      const unitCount = stages.reduce((total: number, stage: any) => total + (Array.isArray(stage?.units) ? stage.units.length : 0), 0)
      const awardCertCount = Array.isArray(b?.award_certs) ? b.award_certs.length : 0
      const firstStageNames = stages.slice(0, 2).map((stage: any) => stage?.name).filter(Boolean).join(" / ")
      return {
        id: b.bundle_id,
        pipelineId: pipelineBundle ? b.pipeline_id : "",
        ownedPipelineId: pipelineBundle ? b.owned_pipeline_id : "",
        membershipId: membershipBundle ? b.membership_id : "",
        membershipGpath: membershipBundle ? b.membership_gpath : "",
        membershipRequiredCredRespaths: membershipBundle && Array.isArray(b?.membership_required_cred_respaths)
          ? b.membership_required_cred_respaths
          : [],
        itemTypes,
        isPipelineBundle: pipelineBundle,
        isMembershipBundle: membershipBundle,
        certificationNamesByGpath,
        title: membershipOnly ? b.name : certificationDisplayName(b.name) || t.value.common.unknownCourse,
        description: membershipOnly
          ? (typeof b.description === "string" ? b.description : t.value.membership.offerDescriptionUnavailable)
          : String(b.description || "").trim() || firstStageNames || `${stages.length} ${t.value.courses.stages} / ${unitCount} ${t.value.courses.units}`,
        detailUrl: b.detail_url,
        provider: b.category_tips || t.value.courses.certificationPath,
        isPurchased: false,
        image: typeof b?.thumbnail_url === "string" ? b.thumbnail_url : "",
        priceLabel: bundleDisplayPriceLabel(b) || t.value.courseCard.priceUnavailable,
        categoryTips: String(b.category_tips || "").trim(),
        students: typeof b.purchase_count === "number" ? b.purchase_count : undefined,
        versionLabel: `${t.value.courses.version} ${b.version || 0}`,
        eligibility: b?.eligibility || null,
        activeOrder: membershipOnly ? b?.purchase_state?.active_order : b?.purchase_state?.active_order || b?.active_order || null,
        paymentPreview: membershipOnly ? b?.purchase_state?.payment_preview : b?.purchase_state?.payment_preview || b?.payment_preview || null,
        exemptionOptions: membershipOnly ? b?.purchase_state?.exemption_options : b?.purchase_state?.exemption_options || b?.exemption_options || null,
        activeMembership: b?.active_membership || null,
        stages,
        stats: pipelineBundle ? [
          { label: t.value.courses.stages, value: stages.length },
          { label: t.value.courses.units, value: unitCount },
          { label: t.value.courses.awardedCertificates, value: awardCertCount },
        ] : [],
      }
    })
    loadError.value = false
  } catch (error) {
    if (requestId !== dataRequestId) return
    console.error(error)
    if (showPageError) loadError.value = true
    showRequestError(error, t.value.common.error)
  } finally {
    if (requestId === dataRequestId) loading.value = false
  }
}

function handlePaymentReturn() {
  const url = new URL(window.location.href)
  const paymentStatus = url.searchParams.get("payment_status")
  if (!paymentStatus) return

  const purchasedPipelineId = url.searchParams.get("pipeline_id")
  const purchasedBundleId = url.searchParams.get("bundle_id")
  const targetId = purchasedBundleId || purchasedPipelineId
  const copy = t.value.paymentReturnHandler || {}

  if (paymentStatus === "success") {
    toast.success(copy.purchaseSuccess)
    if (purchasedPipelineId && targetId) {
      allCourses.value = allCourses.value.map((course) =>
        course.id === targetId || course.pipelineId === purchasedPipelineId ? { ...course, eligibilityRefreshKey: Date.now() } : course,
      )
    }

    // Start a short polling loop to wait for the Stripe webhook to update the backend order status
    let attempts = 0
    clearPaymentPollInterval()
    paymentPollInterval = window.setInterval(() => {
      attempts++
      void fetchData().then(() => {
        const targetCourse = allCourses.value.find((c) => c.id === targetId || c.pipelineId === purchasedPipelineId)
        // If the active order has cleared, the webhook has finished processing
        if (targetCourse && !targetCourse.activeOrder) {
          clearPaymentPollInterval()
        }
      })
      if (attempts >= 6) clearPaymentPollInterval()
    }, 2500)
  } else if (paymentStatus === "cancelled") {
    toast.warning(copy.cancelled)
  } else if (paymentStatus === "failed") {
    toast.error(copy.failed)
  }

  localStorage.removeItem("pending_mall_payment")
  refreshKey.value += 1
  url.searchParams.delete("payment_status")
  url.searchParams.delete("payment_action")
  url.searchParams.delete("order_id")
  url.searchParams.delete("pipeline_id")
  url.searchParams.delete("bundle_id")
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`)
}

watch([refreshKey, lang], () => {
  searchQuery.value = ""
  void fetchData()
})

watch(() => props.membershipOnly, () => {
  clearPaymentPollInterval()
  allCourses.value = []
  searchQuery.value = ""
  void fetchData()
})

onMounted(() => {
  handlePaymentReturn()
  void fetchData().finally(() => {
    checkoutPreloadTimer = window.setTimeout(() => void preloadCheckoutWizard(), 500)
  })
})

onBeforeUnmount(() => {
  dataRequestId += 1
  clearPaymentPollInterval()
  if (checkoutPreloadTimer !== undefined) window.clearTimeout(checkoutPreloadTimer)
})
</script>

<template>
  <AppShell content-class="p-0">
    <div class="page-panel">
      <header class="flex h-16 items-center border-b border-border bg-white px-5">
        <component :is="membershipOnly ? Crown : GraduationCap" class="mr-4 h-4 w-4 text-slate-700" />
        <span class="text-sm font-medium text-foreground">{{ membershipOnly ? t.membership.title : t.courses.title }}</span>
      </header>

      <main class="px-5 py-8 md:px-8 lg:px-10">
        <RouterLink v-if="membershipOnly" to="/membership" class="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline">
          <ArrowLeft class="h-4 w-4" /> {{ t.membership.backToMembership }}
        </RouterLink>
        <div class="courses-page-intro mb-6">
          <h1 class="text-3xl font-bold tracking-tight text-foreground">{{ activeCategory === 'membership' ? t.courses.membershipOffersTitle : t.courses.title }}</h1>
          <p class="mt-2 text-muted-foreground">{{ activeCategory === 'membership' ? t.courses.membershipOffersSubtitle : t.courses.subtitle }}</p>
        </div>

        <div class="courses-page-controls mb-4 flex flex-col gap-3 rounded-[16px] bg-white p-4 shadow-[0_10px_24px_rgba(15,74,82,0.05)] lg:flex-row lg:items-center lg:justify-between">
          <div v-if="!membershipOnly" class="courses-category-scroll overflow-x-auto">
            <div class="courses-category-filter inline-flex min-w-max rounded-lg bg-[#f6fafb] p-1">
              <button
                v-for="option in categoryOptions"
                :key="option.key"
                type="button"
                :class="[
                  'courses-category-option h-9 rounded-md px-3 text-sm font-semibold transition-colors',
                  activeCategory === option.key ? 'bg-primary text-white shadow-sm shadow-primary/20' : 'text-muted-foreground hover:bg-white hover:text-foreground',
                ]"
                :aria-pressed="activeCategory === option.key"
                @click="selectCategory(option.key)"
              >
                {{ option.label }}
              </button>
            </div>
          </div>

          <RouterLink v-if="!membershipOnly && !isAuthenticated()" to="/membership" class="inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-md border border-slate-200 px-3 text-sm font-semibold text-[#002a66] hover:bg-slate-50">
            <Crown class="h-4 w-4" aria-hidden="true" />
            {{ t.courses.membershipsLink }}
          </RouterLink>

          <div class="courses-search relative w-full lg:ml-auto lg:max-w-md">
            <Search class="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input v-model="searchQuery" class="input pl-10" :placeholder="t.courses.searchPlaceholder" :aria-label="t.courses.searchPlaceholder" />
          </div>
        </div>

        <PageFeedback v-if="loading && allCourses.length === 0" kind="loading" :loading-label="t.common.loading" />

        <PageFeedback
          v-else-if="loadError"
          kind="error"
          :title="emptyCopy.loadFailed"
          :description="emptyCopy.loadFailedDesc"
          :action-label="emptyCopy.retry"
          @action="fetchData"
        />

        <div v-else-if="filteredCourses.length > 0" class="courses-page-grid grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
          <CourseCard v-for="course in filteredCourses" :key="`${course.id}-${course.eligibilityRefreshKey || 0}`" v-bind="course" />
        </div>

        <PageFeedback
          v-else
          kind="empty"
          :title="hasFilter ? emptyCopy.noSearchTitle : emptyCopy.noAvailableTitle"
          :description="hasFilter ? emptyCopy.noSearchDesc : emptyCopy.noAvailableDesc"
        >
          <template #icon><Search class="h-8 w-8" /></template>
          <template v-if="hasFilter" #action>
            <button class="btn btn-primary mt-5 rounded-lg shadow-sm shadow-primary/20" @click="clearFilters">
              {{ emptyCopy.clearSearch }}
            </button>
          </template>
        </PageFeedback>
      </main>
    </div>
  </AppShell>
</template>

<style scoped>
@media (min-width: 1024px) and (max-width: 1399px) {
  .courses-page-controls {
    flex-wrap: wrap;
  }

  .courses-category-scroll {
    flex: 0 0 auto;
    min-width: 0;
    overflow-x: visible;
  }

  .courses-category-filter {
    width: auto;
    min-width: 0;
  }

  :global(html[lang="en"] .courses-page-controls .courses-category-option) {
    min-width: 0;
    padding-inline: 8px;
    font-size: 13px;
    white-space: nowrap;
  }

  .courses-search {
    width: clamp(180px, 28vw, 320px);
    max-width: 320px;
    min-width: 180px;
    flex: 0 1 320px;
  }

  :global(html[lang="en"] .courses-page-controls .courses-search) {
    width: 220px;
    max-width: 220px;
    flex-basis: 220px;
  }
}

@media (max-width: 767px) {
  .courses-page-intro {
    margin-bottom: 16px;
  }

  .courses-page-controls {
    gap: 8px;
    margin-bottom: 12px;
    padding: 8px;
  }

  .courses-category-scroll {
    overflow-x: hidden;
  }

  .courses-category-filter {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    width: 100%;
    min-width: 0;
  }

  .courses-category-option {
    min-width: 0;
    height: 32px;
    padding-inline: 4px;
    font-size: 11px;
    line-height: 1;
  }

  .courses-page-grid {
    gap: 12px;
  }
}
</style>
