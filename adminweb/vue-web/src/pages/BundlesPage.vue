<script setup lang="ts">
import { Copy, Loader2, Plus, RefreshCw, Save, Send, Trash2, UploadCloud, X } from "lucide-vue-next"
import { computed, onMounted, ref, watch } from "vue"
import { toast } from "@/lib/toast"

import PricingEditor from "@/components/PricingEditor.vue"
import TranslationsEditor from "@/components/TranslationsEditor.vue"
import { apiErrorMessage } from "@/lib/apiErrorMessage"
import { apiClient } from "@/lib/apiClient"
import { fetchAllCursorRecords } from "@/lib/cursorPagination"
import { formatDate, formatMinorAmount, type JsonRecord } from "@/lib/display"
import { useAdminLanguage } from "@/lib/language"
import { badgeClass, pickFirst } from "@/lib/status"

type BundleForm = {
  bundle_ulid: string
  bundle_gpath: string
  name: string
  description: string
  detail_url: string
  items_json: string
  pricing_json: string
  thumbnail_object_key: string
  thumbnail_file_hash: string
}

type DetailTab = "summary" | "meta" | "pricing" | "schema" | "actions"
type Mode = "detail" | "create"
type BundleItemType = "pipeline" | "membership"
type DisplayPricingSyncResponse = {
  total_processed?: number
  total_updated?: number
  failed_bundle_ulids?: string[]
}
type CreateBundleItem = {
  key: number
  item_type: BundleItemType
  pipeline_gpath: string
  ref_ulid: string
}
type SummaryField = {
  label: string
  value: string
}
type DetailField = {
  key: string
  label: string
  value: unknown
}
type LinkedItemView = {
  type: string
  ref: string
}
type PriceRefView = {
  label: string
  priceId: string
  productId: string
}
type UnitPricingView = {
  unitId: string
  prices: PriceRefView[]
}
type PipelinePricingView = {
  pipelineId: string
  priceId: string
  productId: string
}
type PricingPreviewView = {
  units: UnitPricingView[]
  pipelines: PipelinePricingView[]
  packageCoupon: string
  memberships: number
  qualReviews: number
}
type TargetOption = {
  id: string
  title: string
  subtitle: string
}
type PricingSelectOption = {
  id: string
  label: string
  subtitle?: string
  durationMonths?: number
}

const emptyForm: BundleForm = {
  bundle_ulid: "",
  bundle_gpath: "",
  name: "",
  description: "",
  detail_url: "",
  items_json: "[]",
  pricing_json: "{}",
  thumbnail_object_key: "",
  thumbnail_file_hash: "",
}

const bundles = ref<JsonRecord[]>([])
const selected = ref<JsonRecord | null>(null)
const form = ref<BundleForm>({ ...emptyForm })
const createItems = ref<CreateBundleItem[]>([])
const pipelineOptions = ref<JsonRecord[]>([])
const membershipOptions = ref<JsonRecord[]>([])
const linkedUnitOptions = ref<PricingSelectOption[]>([])
const targetOptionsLoading = ref(false)
const pricingTargetsLoading = ref(false)
const loading = ref(false)
const syncingDisplayPricing = ref(false)
const saving = ref(false)
const publishing = ref(false)
const deprecating = ref(false)
const deleting = ref(false)
const duplicating = ref(false)
const detailOpen = ref(false)
const statusFilter = ref("")
const offset = ref(0)
const total = ref(0)
const hasMore = ref(false)
const nextCursor = ref("")
const prevCursor = ref("")
const lastPage = ref(1)

const activeTab = ref<DetailTab>("summary")
const mode = ref<Mode>("detail")
const showDeprecateConfirm = ref(false)
const showDeleteConfirm = ref(false)
const replacementPipelineId = ref("")
const replacementMembershipId = ref("")
const limit = 10
let listRequestId = 0
let detailRequestId = 0
let nextCreateItemKey = 1
const { t } = useAdminLanguage()
const copy = computed(() => t.value.bundlesAdmin)
const bundleTranslationFields = computed(() => [
  { key: "name", label: copy.value.fields.name, maxLength: 128 },
  { key: "description", label: copy.value.fields.description, kind: "textarea" as const, maxLength: 1024 },
])

const currentPage = computed(() => Math.floor(offset.value / limit) + 1)
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / limit)))
const canPrev = computed(() => offset.value > 0)
const canNext = computed(() => hasMore.value)
const statusActionBusy = computed(() => publishing.value || deprecating.value || deleting.value || duplicating.value)
const selectedId = computed(() => selected.value ? bundleUlid(selected.value) : "")
const selectedStatusKey = computed(() => bundleStatusKey(selected.value))
const canCloneSelectedBundle = computed(() => !!selectedId.value)
const canPublishSelectedBundle = computed(() => !!selectedId.value && selectedStatusKey.value === "draft")
const canDeprecateSelectedBundle = computed(() => !!selectedId.value && selectedStatusKey.value === "published")
const canDeleteSelectedBundle = computed(() => !!selectedId.value && selectedStatusKey.value === "draft")
const statusActionCount = computed(() => [
  canCloneSelectedBundle.value,
  canPublishSelectedBundle.value,
  canDeprecateSelectedBundle.value,
  canDeleteSelectedBundle.value,
].filter(Boolean).length)

const createItemTypeOptions = computed(() => [
  { value: "pipeline" as const, label: copy.value.createItemTypes.pipeline },
  { value: "membership" as const, label: copy.value.createItemTypes.membership },
])
const replacementPipelineOptions = computed<TargetOption[]>(() => pipelineOptions.value
  .map(pipelineTargetOption)
  .filter((option) => hasTargetId(option) && option.id !== currentPipelineRef.value))
const replacementMembershipOptions = computed<TargetOption[]>(() => membershipOptions.value
  .map(membershipTargetOption)
  .filter((option) => hasTargetId(option) && option.id !== currentMembershipRef.value))
const createItemsJson = computed(() => {
  return JSON.stringify(createItems.value.map((item) => item.item_type === "pipeline"
    ? { item_type: item.item_type, pipeline_gpath: item.pipeline_gpath.trim() }
    : { item_type: item.item_type, ref_ulid: item.ref_ulid.trim() }), null, 2)
})
const detailTabs = computed(() => [
  { key: "summary" as const, title: copy.value.tabs.summary, count: selected.value ? 1 : 0 },
  { key: "meta" as const, title: copy.value.tabs.meta, count: 1 },
  { key: "pricing" as const, title: copy.value.tabs.pricing, count: 2 },
  { key: "actions" as const, title: copy.value.tabs.actions, count: statusActionCount.value },
])
const summaryFields = computed<SummaryField[]>(() => {
  const bundle = selected.value
  if (!bundle) return []
  return [
    { label: copy.value.summary.displayPrice, value: displayPrice(bundle) },
    { label: copy.value.summary.version, value: String(bundle.version ?? "-") },
  ]
})
const linkedItemsPreview = computed<LinkedItemView[]>(() => {
  const parsed = parseJsonSilently(form.value.items_json)
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item))
    .map((item) => ({
      type: String(pickFirst(item, ["item_type", "type"]) || "-"),
      ref: String(pickFirst(item, ["pipeline_gpath", "ref_ulid", "ref_id", "ulid", "id"]) || "-"),
    }))
})
const currentPipelineRefs = computed(() => pipelineRefsFromItemsJson(form.value.items_json))
const currentPipelineRef = computed(() => currentPipelineRefs.value[0] || "")
const currentMembershipRefs = computed(() => membershipRefsFromItemsJson(form.value.items_json))
const currentMembershipRef = computed(() => currentMembershipRefs.value[0] || "")
const linkedPipelinePricingOptions = computed<PricingSelectOption[]>(() => currentPipelineRefs.value.map((id) => {
  const target = pipelineOptions.value.find((item) => pipelineTargetOption(item).id === id)
  const option = target ? pipelineTargetOption(target) : null
  return {
    id,
    label: option?.title || id,
    subtitle: option?.subtitle || id,
  }
}))
const linkedMembershipPricingOptions = computed<PricingSelectOption[]>(() => currentMembershipRefs.value.map((id) => {
  const target = membershipOptions.value.find((item) => membershipTargetOption(item).id === id)
  const option = target ? membershipTargetOption(target) : null
  return {
    id,
    label: option?.title || id,
    subtitle: option?.subtitle || id,
    durationMonths: Number(pickFirst(target || {}, ["duration_in_months", "duration_months"])) || 0,
  }
}))
const pricingPreview = computed<PricingPreviewView | null>(() => {
  const parsed = asRecord(parseJsonSilently(form.value.pricing_json))
  if (!parsed) return null
  const units = Array.isArray(parsed.units)
    ? parsed.units.filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item)).map((unit) => {
      const prices = [
        priceRef(copy.value.pricingPreview.access, unit.access),
        priceRef(copy.value.pricingPreview.retake, unit.retake),
        priceRef(copy.value.pricingPreview.exemption, unit.exemption),
      ].filter((item): item is PriceRefView => !!item)
      return {
        unitId: String(unit.unit_id || "-"),
        prices,
      }
    })
    : []
  const pipelines = Array.isArray(parsed.pipelines)
    ? parsed.pipelines.map((value) => {
      const pipeline = asRecord(value)
      const enrollmentFee = asRecord(pipeline?.enrollment_fee)
      return {
        pipelineId: String(pipeline?.pipeline_gpath || "-"),
        priceId: String(enrollmentFee?.stripe_price_id || "-"),
        productId: String(enrollmentFee?.stripe_product_id || "-"),
      }
    })
    : []
  return {
    units,
    pipelines,
    packageCoupon: String(parsed.package_coupon || "-"),
    memberships: Array.isArray(parsed.memberships) ? parsed.memberships.length : 0,
    qualReviews: Array.isArray(parsed.qual_reviews) ? parsed.qual_reviews.length : 0,
  }
})
const selectedFields = computed<DetailField[]>(() => {
  if (!selected.value) return []
  return Object.entries(selected.value)
    .filter(([key]) => !["version", "items_json", "pricing_json"].includes(key))
    .map(([key, value]) => ({
      key,
      label: copy.value.fieldLabels[key as keyof typeof copy.value.fieldLabels] || key.replaceAll("_", " "),
      value,
    }))
})

function bundleUlid(bundle: JsonRecord | null | undefined) {
  return String(pickFirst(bundle || {}, ["bundle_ulid", "bundle_id"]) || "")
}

function bundleName(bundle: JsonRecord | null | undefined) {
  return String(pickFirst(bundle || {}, ["name", "title"]) || copy.value.unnamed)
}

function bundleStatus(bundle: JsonRecord | null | undefined) {
  return pickFirst(bundle || {}, ["status", "raw_status"])
}

function bundleStatusKey(bundle: JsonRecord | null | undefined) {
  const normalized = String(bundleStatus(bundle) || "").trim().toLowerCase()
  if (normalized === "active" || normalized === "published") return "published"
  if (normalized === "deprecated" || normalized === "deprecate") return "deprecated"
  if (normalized === "draft" || normalized === "inactive") return "draft"
  return normalized || "draft"
}

function bundleStatusLabel(bundle: JsonRecord | null | undefined) {
  const key = bundleStatusKey(bundle)
  return copy.value.statusLabels[key as keyof typeof copy.value.statusLabels] || String(bundleStatus(bundle) || "-")
}

function bundleStatusBadgeValue(bundle: JsonRecord | null | undefined) {
  const key = bundleStatusKey(bundle)
  if (key === "published") return "COMPLETED"
  if (key === "deprecated") return "DEPRECATED"
  return "PENDING"
}

function normalizeItemType(value: unknown) {
  return String(value || "").trim().toLowerCase().replace(/-/g, "_")
}

function linkedItemTypeLabel(value: unknown) {
  const type = normalizeItemType(value)
  if (type.includes("pipeline")) return copy.value.createItemTypes.pipeline
  if (type.includes("membership")) return copy.value.createItemTypes.membership
  return String(value || "-")
}

function itemReference(record: JsonRecord) {
  if (isPipelineItem(record)) return String(record.pipeline_gpath || "").trim()
  return String(pickFirst(record, ["ref_ulid", "membership_id"]) || "").trim()
}

function isPipelineItem(record: JsonRecord) {
  const type = normalizeItemType(pickFirst(record, ["item_type", "type", "itemType", "kind"]))
  return type.includes("pipeline") || !!String(record.pipeline_gpath || "").trim()
}

function isMembershipItem(record: JsonRecord) {
  const type = normalizeItemType(pickFirst(record, ["item_type", "type", "itemType", "kind"]))
  return type.includes("membership") || !!String(pickFirst(record, ["membership_id", "membership_ulid"]) || "").trim()
}

function pipelineRefsFromItemsJson(value: string) {
  const parsed = parseJsonSilently(value)
  const items = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" ? [parsed] : []
  const refs = new Set<string>()
  for (const item of items) {
    const record = asRecord(item)
    if (!record || !isPipelineItem(record)) continue
    const ref = itemReference(record)
    if (ref) refs.add(ref)
  }
  return Array.from(refs)
}

function membershipRefsFromItemsJson(value: string) {
  const parsed = parseJsonSilently(value)
  const items = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" ? [parsed] : []
  const refs = new Set<string>()
  for (const item of items) {
    const record = asRecord(item)
    if (!record || !isMembershipItem(record)) continue
    const ref = itemReference(record)
    if (ref) refs.add(ref)
  }
  return Array.from(refs)
}

function pipelineConfigRecord(value: unknown) {
  const record = asRecord(value)
  if (!record) return null
  const pipeline = asRecord(record.pipeline)
  if (pipeline) return asRecord(pipeline.config) || pipeline
  return asRecord(record.config) || record
}

function pipelineUnitIds(value: unknown) {
  const config = pipelineConfigRecord(value)
  const stages = Array.isArray(config?.stages) ? config.stages : []
  const unitIds: string[] = []
  for (const stage of stages) {
    const stageRecord = asRecord(stage)
    if (!Array.isArray(stageRecord?.units)) continue
    for (const item of stageRecord.units) {
      const unit = asRecord(item)
      const unitId = String(pickFirst(unit || {}, ["unit_ulid", "unit_id"]) || "").trim()
      if (unitId) unitIds.push(unitId)
    }
  }
  return unitIds
}

function bundleTargetSummary(bundle: JsonRecord | null | undefined) {
  const directPipelineId = String(pickFirst(bundle || {}, ["pipeline_id", "pipeline_cc_ulid"]) || "")
  const directMembershipId = String(pickFirst(bundle || {}, ["membership_id", "membership_ulid"]) || "")
  const directSummaries = [
    directPipelineId ? `${copy.value.createItemTypes.pipeline} · ${directPipelineId}` : "",
    directMembershipId ? `${copy.value.createItemTypes.membership} · ${directMembershipId}` : "",
  ].filter(Boolean)
  if (directSummaries.length) return directSummaries.join(" + ")

  const parsed = parseJsonSilently(String(bundle?.items_json || ""))
  const items = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" ? [parsed] : []
  const summaries: string[] = []
  for (const item of items) {
    const record = asRecord(item)
    if (!record) continue
    const itemType = String(record.item_type || record.type || record.itemType || record.kind || "").toLowerCase()
    const ref = String(record.pipeline_gpath || record.ref_ulid || record.item_id || record.id || record.pipeline_id || record.pipeline_cc_ulid || record.membership_id || "").trim()
    if (!ref) continue
    if (itemType.includes("pipeline")) summaries.push(`${copy.value.createItemTypes.pipeline} · ${ref}`)
    else if (itemType.includes("membership")) summaries.push(`${copy.value.createItemTypes.membership} · ${ref}`)
    else summaries.push(`${itemType || copy.value.fields.linkedTarget} · ${ref}`)
  }
  if (summaries.length <= 2) return summaries.join(" + ")
  return `${summaries.slice(0, 2).join(" + ")} + ${copy.value.moreLinkedItems(summaries.length - 2)}`
}

function displayPrice(bundle: JsonRecord | null | undefined) {
  const currency = String(bundle?.display_currency || "")
  const min = formatMinorAmount(bundle?.display_amount_min ?? 0)
  const max = formatMinorAmount(bundle?.display_amount_max ?? 0)
  if (!currency || min === null || max === null || (min === "0" && max === "0")) return "-"
  if (min === max) return `${currency} ${min}`
  return `${currency} ${min} - ${max}`
}

function targetStatusText(target: JsonRecord | null | undefined) {
  return String(pickFirst(target || {}, ["status", "raw_status", "runtime_status"]) || "")
}

function targetVersionText(target: JsonRecord | null | undefined) {
  const version = pickFirst(target || {}, ["version", "revision"])
  return version === undefined || version === null || version === "" ? "" : `v${version}`
}

function targetUsable(target: JsonRecord | null | undefined) {
  const status = targetStatusText(target).toLowerCase()
  return !status.includes("deprecated") && !status.includes("deleted")
}

function hasTargetId(option: TargetOption) {
  return !!option.id
}

function targetSubtitle(parts: string[]) {
  return parts.filter(Boolean).join(" · ")
}

function pipelineTargetOption(target: JsonRecord): TargetOption {
  const id = String(pickFirst(target, ["pipeline_gpath"]) || "")
  const title = String(pickFirst(target, ["name", "title", "category_tips"]) || id || copy.value.unnamedTarget)
  return {
    id,
    title,
    subtitle: targetSubtitle([String(pickFirst(target, ["category_tips", "program"]) || ""), targetVersionText(target), targetStatusText(target), id]),
  }
}

function membershipTargetOption(target: JsonRecord): TargetOption {
  const id = String(pickFirst(target, ["membership_ulid", "membership_id"]) || "")
  const title = String(pickFirst(target, ["name", "title", "membership_gpath"]) || id || copy.value.unnamedTarget)
  return {
    id,
    title,
    subtitle: targetSubtitle([String(pickFirst(target, ["membership_gpath", "level", "tier"]) || ""), targetVersionText(target), targetStatusText(target), id]),
  }
}

function createTargetOptions(itemType: BundleItemType) {
  if (itemType === "membership") return membershipOptions.value.map(membershipTargetOption).filter(hasTargetId)
  return pipelineOptions.value.map(pipelineTargetOption).filter(hasTargetId)
}

function selectedCreateTarget(item: CreateBundleItem) {
  const target = item.item_type === "pipeline" ? item.pipeline_gpath : item.ref_ulid
  return createTargetOptions(item.item_type).find((option) => option.id === target) || null
}

function createBundleItem(itemType: BundleItemType = "pipeline"): CreateBundleItem {
  const item = {
    key: nextCreateItemKey,
    item_type: itemType,
    pipeline_gpath: "",
    ref_ulid: "",
  }
  nextCreateItemKey += 1
  return item
}

function addCreateItem() {
  if (createItems.value.length >= 2) return
  const itemType: BundleItemType = createItems.value.some((item) => item.item_type === "pipeline") ? "membership" : "pipeline"
  createItems.value.push(createBundleItem(itemType))
}

function removeCreateItem(index: number) {
  if (createItems.value.length <= 1) return
  createItems.value.splice(index, 1)
}

function changeCreateItemType(item: CreateBundleItem) {
  item.pipeline_gpath = ""
  item.ref_ulid = ""
}

function setCreateItemTarget(item: CreateBundleItem, value: string) {
  if (item.item_type === "pipeline") item.pipeline_gpath = value
  else item.ref_ulid = value
}

function createItemTypeDisabled(item: CreateBundleItem, itemType: BundleItemType) {
  return createItems.value.some((candidate) => candidate.key !== item.key && candidate.item_type === itemType)
}

function isStructuredValue(value: unknown) {
  return Array.isArray(value) || (!!value && typeof value === "object")
}

function jsonText(value: unknown) {
  return JSON.stringify(value ?? {}, null, 2)
}

function detailFieldText(key: string, value: unknown) {
  if (key === "status" || key === "raw_status") return bundleStatusLabel({ [key]: value } as JsonRecord)
  if (key.endsWith("_at")) return formatDate(String(value || "")) || "-"
  const text = String(value ?? "").trim()
  return text || "-"
}

function parseJsonSilently(value: string) {
  try {
    return JSON.parse(value || "")
  } catch {
    return null
  }
}

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null
}

function priceRef(label: string, value: unknown): PriceRefView | null {
  const ref = asRecord(value)
  if (!ref) return null
  return {
    label,
    priceId: String(ref.stripe_price_id || "-"),
    productId: String(ref.stripe_product_id || "-"),
  }
}

function parseJson(value: string, field: string) {
  try {
    return JSON.parse(value || "")
  } catch {
    toast.error(copy.value.jsonInvalid(field))
    return null
  }
}

function isBlank(value: unknown) {
  return String(value ?? "").trim() === ""
}

function validateItemsJson() {
  const parsed = parseJson(form.value.items_json, "items_json")
  if (parsed === null) return false
  if (!Array.isArray(parsed) || parsed.length === 0) {
    toast.error(copy.value.toasts.itemsRequired)
    return false
  }

  const seen = new Set<string>()
  let pipelineCount = 0
  let membershipCount = 0
  for (const [index, item] of parsed.entries()) {
    const record = asRecord(item)
    const reference = record && normalizeItemType(record.item_type) === "pipeline" ? record.pipeline_gpath : record?.ref_ulid
    if (!record || isBlank(record.item_type) || isBlank(reference)) {
      toast.error(copy.value.toasts.itemRequired(index + 1))
      return false
    }
    const itemType = normalizeItemType(record.item_type)
    const ref = String(reference).trim()
    if (itemType !== "pipeline" && itemType !== "membership") {
      toast.error(copy.value.toasts.itemTypeUnsupported(index + 1))
      return false
    }
    if (itemType === "pipeline") pipelineCount += 1
    if (itemType === "membership") membershipCount += 1
    const key = `${itemType}:${ref}`
    if (seen.has(key)) {
      toast.error(copy.value.toasts.itemDuplicate(index + 1))
      return false
    }
    seen.add(key)
  }
  if (pipelineCount > 1) {
    toast.error(copy.value.toasts.pipelineLimit)
    return false
  }
  if (membershipCount > 1) {
    toast.error(copy.value.toasts.membershipLimit)
    return false
  }
  return true
}

function validatePriceObject(value: unknown, label: string) {
  if (value === undefined || value === null || value === "") return true
  const record = asRecord(value)
  if (!record || isBlank(record.stripe_price_id) || isBlank(record.stripe_product_id)) {
    toast.error(copy.value.toasts.priceRefRequired(label))
    return false
  }
  return true
}

function validatePricingJson() {
  const parsed = parseJson(form.value.pricing_json, "pricing_json")
  if (parsed === null) return false
  const pricing = asRecord(parsed)
  if (!pricing) {
    toast.error(copy.value.toasts.pricingObjectRequired)
    return false
  }

  if (Array.isArray(pricing.units)) {
    for (const [index, value] of pricing.units.entries()) {
      const unit = asRecord(value)
      if (!unit || isBlank(unit.unit_id)) {
        toast.error(copy.value.toasts.unitIdRequired(index + 1))
        return false
      }
      if (!validatePriceObject(unit.access, copy.value.pricingPreview.access)) return false
      if (!validatePriceObject(unit.retake, copy.value.pricingPreview.retake)) return false
      if (!validatePriceObject(unit.exemption, copy.value.pricingPreview.exemption)) return false
    }
  }

  if (Array.isArray(pricing.pipelines)) {
    for (const [index, value] of pricing.pipelines.entries()) {
      const pipeline = asRecord(value)
      const pipelineId = String(pipeline?.pipeline_gpath || "").trim()
      if (!pipeline || !pipelineId) {
        toast.error(copy.value.toasts.pipelinePricingRequired(index + 1))
        return false
      }
      if (!currentPipelineRefs.value.includes(pipelineId)) {
        toast.error(copy.value.toasts.pipelinePricingNotLinked(pipelineId))
        return false
      }
      if (!validatePriceObject(pipeline.enrollment_fee, copy.value.toasts.enrollmentFeeLabel(pipelineId))) return false
    }
  }

  if (Array.isArray(pricing.memberships)) {
    if (pricing.memberships.length > 1) {
      toast.error(copy.value.toasts.membershipPricingLimit)
      return false
    }
    for (const [index, value] of pricing.memberships.entries()) {
      const membership = asRecord(value)
      if (!membership || isBlank(membership.membership_id) || Number(membership.duration_months) < 1) {
        toast.error(copy.value.toasts.membershipPricingRequired(index + 1))
        return false
      }
      if (!currentMembershipRefs.value.includes(String(membership.membership_id).trim())) {
        toast.error(copy.value.toasts.membershipPricingNotLinked(index + 1))
        return false
      }
      if (!validatePriceObject(membership, copy.value.toasts.membershipPriceLabel(index + 1))) return false
    }
  }

  if (Array.isArray(pricing.qual_reviews)) {
    for (const [index, value] of pricing.qual_reviews.entries()) {
      const review = asRecord(value)
      if (!review || isBlank(review.qual_id)) {
        toast.error(copy.value.toasts.qualReviewRequired(index + 1))
        return false
      }
      if (!validatePriceObject(review, copy.value.toasts.qualReviewPriceLabel(index + 1))) return false
    }
  }

  return true
}

function validateStructureJson() {
  return validateItemsJson() && validatePricingJson()
}

function formFromBundle(bundle: JsonRecord | null): BundleForm {
  if (!bundle) return { ...emptyForm }
  return {
    bundle_ulid: String(bundle.bundle_ulid || bundle.bundle_id || ""),
    bundle_gpath: String(bundle.bundle_gpath || ""),
    name: String(bundle.name || ""),
    description: String(bundle.description || ""),
    detail_url: typeof bundle.detail_url === "string" ? bundle.detail_url : "",
    items_json: String(bundle.items_json || "[]"),
    pricing_json: String(bundle.pricing_json || "{}"),
    thumbnail_object_key: String(bundle.thumbnail_object_key || ""),
    thumbnail_file_hash: String(bundle.thumbnail_file_hash || ""),
  }
}

function isCurrentListRequest(requestId: number, requestedPage: number, requestedStatus: string) {
  return requestId === listRequestId
    && currentPage.value === requestedPage
    && statusFilter.value === requestedStatus
}

async function load() {
  const requestId = ++listRequestId
  const requestedPage = currentPage.value
  const requestedStatus = statusFilter.value
  const previousPage = lastPage.value
  loading.value = true
  try {
    const params = new URLSearchParams({
      page_size: String(limit),
    })

    let cursor = ""

    if (requestedPage > previousPage) {
      cursor = nextCursor.value
    } else if (requestedPage < previousPage) {
      cursor = prevCursor.value
    }
    if (cursor) params.set("cursor", cursor)
    if (requestedStatus) params.set("status", requestedStatus)

    const data = await apiClient<JsonRecord>(`/api/mall/bundles?${params}`)
    if (!isCurrentListRequest(requestId, requestedPage, requestedStatus)) return

    const list = Array.isArray(data.bundles) ? data.bundles : []
    bundles.value = list.filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item))
    total.value = Number(data.total || 0)
    const isBackward = requestedPage < previousPage
    hasMore.value = isBackward ? true : Boolean(data.has_more)
    nextCursor.value = String(data.next_cursor || "")
    prevCursor.value = String(data?.prev_cursor || "")
    lastPage.value = requestedPage
    if (!detailOpen.value && mode.value !== "create" && !selected.value && bundles.value.length) {
      void selectBundle(bundles.value[0], false)
    }
  } catch (err) {
    if (!isCurrentListRequest(requestId, requestedPage, requestedStatus)) return
    console.error(err)
    bundles.value = []
    total.value = 0
    hasMore.value = false
    nextCursor.value = ""
    toast.error(apiErrorMessage(err, copy.value.toasts.loadFailed))
  } finally {
    if (isCurrentListRequest(requestId, requestedPage, requestedStatus)) loading.value = false
  }
}

function prevPage() {
  if (loading.value || !canPrev.value) return
  offset.value = Math.max(0, offset.value - limit)
}

function nextPage() {
  if (loading.value || !canNext.value) return
  offset.value += limit
}

async function loadCreateTargetOptions() {
  targetOptionsLoading.value = true
  const failures: { label: string; error: unknown }[] = []
  const loadRecords = async (label: string, endpoint: string, itemKey: string) => {
    try {
      return await fetchAllCursorRecords(endpoint, itemKey)
    } catch (err) {
      console.error(err)
      failures.push({ label, error: err })
      return []
    }
  }
  try {
    const [pipelines, memberships] = await Promise.all([
      loadRecords("pipelines", "/api/pipelines?only_current=true", "pipelines"),
      loadRecords("memberships", "/api/memberships", "memberships"),
    ])
    pipelineOptions.value = pipelines.filter(targetUsable)
    membershipOptions.value = memberships.filter(targetUsable)
  } finally {
    if (failures.length) {
      console.warn("Some product target options failed to load", failures)
      toast.error(failures.map(({ error }) => apiErrorMessage(error, copy.value.toasts.targetOptionsLoadFailed)).join("\n\n"))
    }
    targetOptionsLoading.value = false
  }
}

async function loadPricingTargets() {
  const pipelineRefs = currentPipelineRefs.value
  linkedUnitOptions.value = []
  if (!pipelineRefs.length) return

  pricingTargetsLoading.value = true
  try {
    const results = await Promise.allSettled(
      pipelineRefs.map((pipelineGpath) => apiClient<JsonRecord>(`/api/pipelines/by-gpath?pipeline_gpath=${encodeURIComponent(pipelineGpath)}`)),
    )
    const options: PricingSelectOption[] = []
    results.forEach((result, index) => {
      if (result.status !== "fulfilled") {
        console.error("Failed to load linked pipeline pricing targets", result.reason)
        toast.error(apiErrorMessage(result.reason, copy.value.toasts.targetOptionsLoadFailed))
        return
      }
      const pipelineId = pipelineRefs[index]
      const pipelineTarget = pipelineOptions.value.find((item) => pipelineTargetOption(item).id === pipelineId)
      const pipelineLabel = pipelineTarget ? pipelineTargetOption(pipelineTarget).title : pipelineId
      for (const unitId of pipelineUnitIds(result.value)) {
        options.push({
          id: unitId,
          label: `${pipelineLabel} · ${unitId}`,
          subtitle: pipelineId,
        })
      }
    })
    linkedUnitOptions.value = options
  } finally {
    pricingTargetsLoading.value = false
  }
}

async function selectBundle(bundle: JsonRecord, open = true) {
  const id = bundleUlid(bundle)
  const requestId = ++detailRequestId
  selected.value = bundle
  detailOpen.value = open
  mode.value = "detail"
  activeTab.value = "summary"
  showDeprecateConfirm.value = false
  showDeleteConfirm.value = false
  replacementPipelineId.value = ""
  replacementMembershipId.value = ""
  form.value = formFromBundle(bundle)
  if (!open) return
  if (!id) return
  try {
    const detail = await apiClient<JsonRecord>(`/api/mall/bundles/${encodeURIComponent(id)}`)
    if (requestId !== detailRequestId) return
    const actualBundle = (detail.bundle && typeof detail.bundle === "object" ? detail.bundle : detail) as JsonRecord
    selected.value = actualBundle
    form.value = formFromBundle(actualBundle)
  } catch (err) {
    if (requestId !== detailRequestId) return
    toast.error(apiErrorMessage(err, copy.value.toasts.loadFailed))
  }
}

function newBundle() {
  detailRequestId += 1
  selected.value = null
  detailOpen.value = true
  mode.value = "create"
  activeTab.value = "meta"
  showDeprecateConfirm.value = false
  showDeleteConfirm.value = false
  createItems.value = [createBundleItem()]
  form.value = { ...emptyForm }
  void loadCreateTargetOptions()
}

function closeDetail() {
  detailRequestId += 1
  detailOpen.value = false
  if (mode.value === "create") mode.value = "detail"
}

function closeDeleteConfirm() {
  if (deleting.value) return
  showDeleteConfirm.value = false
}

function closeDeprecateConfirm() {
  if (deprecating.value) return
  showDeprecateConfirm.value = false
}

const uploadingThumbnail = ref(false)
const thumbnailFileInput = ref<HTMLInputElement | null>(null)

watch(() => form.value.name, (newName, oldName) => {
  if (mode.value !== "create") return
  const generatePath = (t: string) => t ? `/bundle/${t.trim().toLowerCase().replace(/\s+/g, '_')}` : ''
  const newPath = generatePath(newName)
  const oldPath = generatePath(oldName)
  
  if (!form.value.bundle_gpath || form.value.bundle_gpath === oldPath) {
    form.value.bundle_gpath = newPath
  }
})

async function handleThumbnailUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (!form.value.bundle_ulid) {
    if (mode.value === "create") {
      await createBundle()
      if (!form.value.bundle_ulid) {
        if (thumbnailFileInput.value) thumbnailFileInput.value.value = ""
        return
      }
    } else {
      toast.error(copy.value.toasts.thumbnailStateInvalid)
      if (thumbnailFileInput.value) thumbnailFileInput.value.value = ""
      return
    }
  }

  uploadingThumbnail.value = true
  try {
    const arrayBuffer = await file.arrayBuffer()
    const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('')

    const uploadUrlReq = {
      bundle_ulid: form.value.bundle_ulid,
      file_name: file.name,
      content_type: file.type || "application/octet-stream",
      file_hash: hashHex,
    }
    const uploadUrlRes = await apiClient<JsonRecord>(`/api/mall/bundles/upload-url`, {
      method: "POST",
      body: JSON.stringify(uploadUrlReq),
    })

    const uploadUrl = String(uploadUrlRes.upload_url || "")
    const objectKey = String(uploadUrlRes.object_key || "")
    if (!uploadUrl || !objectKey) throw new Error("Invalid upload URL response")

    const uploadRes = await fetch(uploadUrl, {
      method: "PUT",
      body: file,
      headers: uploadUrlRes.signed_headers as Record<string, string> || {},
    })

    if (!uploadRes.ok) {
      throw new Error(`Upload failed with status ${uploadRes.status}`)
    }

    form.value.thumbnail_object_key = objectKey
    form.value.thumbnail_file_hash = hashHex
    toast.success(copy.value.toasts.thumbnailUploaded)
  } catch (err: any) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.thumbnailUploadFailed))
  } finally {
    uploadingThumbnail.value = false
    if (thumbnailFileInput.value) thumbnailFileInput.value.value = ""
  }
}

function validateDetailUrl() {
  const value = form.value.detail_url.trim()
  if (!value) return true
  try {
    const url = new URL(value)
    if (!/^https?:\/\//i.test(value) || !["http:", "https:"].includes(url.protocol) || !url.hostname ||
      url.username || url.password || /[\s\\<>]/u.test(value) || Array.from(value).length > 2048) {
      throw new Error("Invalid detail_url")
    }
    return true
  } catch {
    toast.error(copy.value.invalidDetailUrl)
    return false
  }
}

async function createBundle() {
  if (!validateDetailUrl()) return
  form.value.items_json = createItemsJson.value
  if (!form.value.bundle_gpath.trim() || !form.value.name.trim()) {
    toast.error(copy.value.toasts.createRequired)
    return
  }
  if (!createItems.value.length || createItems.value.some((item) => !(item.item_type === "pipeline" ? item.pipeline_gpath : item.ref_ulid).trim())) {
    toast.error(copy.value.toasts.targetRequired)
    return
  }
  if (!validateStructureJson()) return

  saving.value = true
  try {
    const data = await apiClient<JsonRecord>("/api/mall/bundles", {
      method: "POST",
      body: JSON.stringify({
        bundle_gpath: form.value.bundle_gpath.trim(),
        name: form.value.name.trim(),
        description: form.value.description.trim(),
        detail_url: form.value.detail_url.trim(),
        items_json: form.value.items_json.trim(),
        pricing_json: form.value.pricing_json.trim(),
        thumbnail_object_key: form.value.thumbnail_object_key.trim(),
        thumbnail_file_hash: form.value.thumbnail_file_hash.trim(),
      }),
    })
    toast.success(copy.value.toasts.created)
    await load()
    const id = String(pickFirst(data, ["bundle_ulid", "bundle_id"]) || "")
    const created = bundles.value.find((item) => bundleUlid(item) === id)
    if (created) await selectBundle(created)
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.createFailed))
  } finally {
    saving.value = false
  }
}

async function saveMeta() {
  if (!selectedId.value) return
  if (!validateDetailUrl()) return
  saving.value = true
  try {
    await apiClient(`/api/mall/bundles/${encodeURIComponent(selectedId.value)}/meta`, {
      method: "PUT",
      body: JSON.stringify({
        name: form.value.name.trim(),
        description: form.value.description.trim(),
        detail_url: form.value.detail_url.trim(),
        thumbnail_object_key: form.value.thumbnail_object_key.trim(),
        thumbnail_file_hash: form.value.thumbnail_file_hash.trim(),
      }),
    })
    toast.success(copy.value.toasts.metaSaved)
    await load()
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.saveFailed))
  } finally {
    saving.value = false
  }
}

async function persistPricing(showToast = true) {
  if (!selectedId.value) return
  saving.value = true
  try {
    const bundleId = selectedId.value
    const data = await apiClient<JsonRecord>("/api/mall/bundles/pricing", {
      method: "PUT",
      body: JSON.stringify({
        bundle_ulid: bundleId,
        items_json: form.value.items_json.trim(),
        pricing_json: form.value.pricing_json.trim(),
      }),
    })
    const actualBundle = (data.bundle && typeof data.bundle === "object" ? data.bundle : data) as JsonRecord
    selected.value = actualBundle
    form.value = formFromBundle(actualBundle)
    await syncBundleDisplayPricing(bundleId)
    await load()
    await refreshSelectedBundleDetail(bundleId)
    if (showToast) toast.success(copy.value.toasts.pricingSaved)
    return true
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.saveFailed))
    return false
  } finally {
    saving.value = false
  }
}

async function savePricing() {
  if (!selectedId.value) return
  if (!validateStructureJson()) return
  await persistPricing()
}

async function duplicateBundle() {
  if (!selected.value || !canCloneSelectedBundle.value || statusActionBusy.value) return
  duplicating.value = true
  try {
    const data = await apiClient<JsonRecord>(`/api/mall/bundles/${encodeURIComponent(selectedId.value)}/duplicate`, {
      method: "POST",
      body: JSON.stringify({ name: copy.value.duplicateName(bundleName(selected.value)) }),
    })
    toast.success(copy.value.toasts.duplicated)
    await load()
    const actualBundle = (data.bundle && typeof data.bundle === "object" ? data.bundle : data) as JsonRecord
    const id = String(pickFirst(actualBundle, ["bundle_ulid", "bundle_id"]) || "")
    const created = bundles.value.find((item) => bundleUlid(item) === id) || actualBundle
    await selectBundle(created)
    activeTab.value = "pricing"
    await loadCreateTargetOptions()
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.duplicateFailed))
  } finally {
    duplicating.value = false
  }
}

async function replacePipelineBindingInForm() {
  const fromId = currentPipelineRef.value.trim()
  const toId = replacementPipelineId.value.trim()
  if (!fromId || !toId) {
    toast.error(copy.value.toasts.relinkRequiresTarget)
    return false
  }
  if (fromId === toId) {
    toast.error(copy.value.toasts.relinkNoChange)
    return false
  }

  const items = parseJson(form.value.items_json, "items_json")
  const pricing = parseJson(form.value.pricing_json, "pricing_json")
  if (!Array.isArray(items) || pricing === null) {
    toast.error(copy.value.toasts.relinkInvalidJson)
    return false
  }
  const pricingRecord = asRecord(pricing)
  if (!pricingRecord) {
    toast.error(copy.value.toasts.relinkInvalidJson)
    return false
  }

  saving.value = true
  try {
    let changed = false
    const refKeys = ["pipeline_gpath"]
    for (const item of items) {
      const record = asRecord(item)
      if (!record) continue
      if (!isPipelineItem(record) && !refKeys.some((key) => String(record[key] || "").trim() === fromId)) continue
      for (const key of refKeys) {
        if (String(record[key] || "").trim() === fromId) {
          record[key] = toId
          changed = true
        }
      }
    }

    if (Array.isArray(pricingRecord.pipelines)) {
      for (const value of pricingRecord.pipelines) {
        const pipeline = asRecord(value)
        if (pipeline && String(pipeline.pipeline_gpath || "").trim() === fromId) {
          pipeline.pipeline_gpath = toId
          changed = true
        }
      }
    }

    if (Array.isArray(pricingRecord.units) && pricingRecord.units.length > 0) {
      try {
        const newRes = await apiClient<JsonRecord>(`/api/pipelines/by-gpath?pipeline_gpath=${encodeURIComponent(toId)}`)
        const newUnits = new Set(pipelineUnitIds(newRes))
        if (pricingRecord.units.some((value) => !newUnits.has(String(asRecord(value)?.unit_id || "")))) {
          toast.error(copy.value.toasts.relinkUnitMapFailed)
          return false
        }
      } catch (err) {
        console.error("Failed to verify target pipeline units:", err)
        toast.error(apiErrorMessage(err, copy.value.toasts.relinkUnitMapFailed))
        return false
      }
    }

    if (!changed) {
      toast.error(copy.value.toasts.relinkNoChange)
      return false
    }

    form.value.items_json = JSON.stringify(items, null, 2)
    form.value.pricing_json = JSON.stringify(pricingRecord, null, 2)
    return true
  } finally {
    saving.value = false
  }
}

async function replaceAndSavePipelineBinding() {
  if (!await replacePipelineBindingInForm()) return
  await savePricing()
}

function replaceMembershipBindingInForm() {
  const fromId = currentMembershipRef.value.trim()
  const toId = replacementMembershipId.value.trim()
  if (!fromId || !toId) {
    toast.error(copy.value.toasts.membershipRelinkRequiresTarget)
    return false
  }
  if (fromId === toId || !replacementMembershipOptions.value.some((option) => option.id === toId)) {
    toast.error(copy.value.toasts.membershipRelinkNoChange)
    return false
  }

  const items = parseJson(form.value.items_json, "items_json")
  const pricing = parseJson(form.value.pricing_json, "pricing_json")
  const pricingRecord = asRecord(pricing)
  if (!Array.isArray(items) || !pricingRecord) {
    toast.error(copy.value.toasts.relinkInvalidJson)
    return false
  }

  let itemChanged = false
  const refKeys = ["ref_ulid", "ref_id", "ulid", "id", "item_id", "membership_id", "membership_ulid"]
  for (const item of items) {
    const record = asRecord(item)
    if (!record || !isMembershipItem(record)) continue
    for (const key of refKeys) {
      if (String(record[key] || "").trim() === fromId) {
        record[key] = toId
        itemChanged = true
      }
    }
  }
  if (!itemChanged) {
    toast.error(copy.value.toasts.membershipRelinkNoChange)
    return false
  }

  const selectedMembership = membershipOptions.value.find((item) => membershipTargetOption(item).id === toId)
  const durationMonths = Number(pickFirst(selectedMembership || {}, ["duration_in_months", "duration_months"])) || 0
  if (Array.isArray(pricingRecord.memberships)) {
    for (const value of pricingRecord.memberships) {
      const membership = asRecord(value)
      if (!membership) continue
      membership.membership_id = toId
      membership.discount_coupon = String(membership.discount_coupon || "").trim()
      if (durationMonths > 0) membership.duration_months = durationMonths
    }
  }

  form.value.items_json = JSON.stringify(items, null, 2)
  form.value.pricing_json = JSON.stringify(pricingRecord, null, 2)
  return true
}

async function replaceAndSaveMembershipBinding() {
  if (!replaceMembershipBindingInForm()) return
  if (await persistPricing()) replacementMembershipId.value = ""
}

async function publish() {
  if (!canPublishSelectedBundle.value || statusActionBusy.value) return
  if (!validateStructureJson()) return
  publishing.value = true
  try {
    await apiClient(`/api/mall/bundles/${encodeURIComponent(selectedId.value)}/publish`, { method: "POST" })
    toast.success(copy.value.toasts.published)
    await load()
    await refreshSelectedBundleDetail()
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.publishFailed))
  } finally {
    publishing.value = false
  }
}

async function deprecate() {
  if (!canDeprecateSelectedBundle.value || statusActionBusy.value) {
    showDeprecateConfirm.value = false
    return
  }
  deprecating.value = true
  try {
    await apiClient(`/api/mall/bundles/${encodeURIComponent(selectedId.value)}/deprecate`, { method: "POST" })
    toast.success(copy.value.toasts.deprecated)
    showDeprecateConfirm.value = false
    await load()
    await refreshSelectedBundleDetail()
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.deprecateFailed))
  } finally {
    deprecating.value = false
  }
}

async function removeBundle() {
  if (!canDeleteSelectedBundle.value || statusActionBusy.value) {
    showDeleteConfirm.value = false
    return
  }
  deleting.value = true
  try {
    await apiClient(`/api/mall/bundles/${encodeURIComponent(selectedId.value)}`, { method: "DELETE" })
    toast.success(copy.value.toasts.deleted)
    selected.value = null
    detailOpen.value = false
    form.value = { ...emptyForm }
    showDeleteConfirm.value = false
    await load()
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.deleteFailed))
  } finally {
    deleting.value = false
  }
}

async function refreshSelectedBundleDetail(bundleId = selectedId.value) {
  if (!bundleId) return
  try {
    const detail = await apiClient<JsonRecord>(`/api/mall/bundles/${encodeURIComponent(bundleId)}`)
    const actualBundle = (detail.bundle && typeof detail.bundle === "object" ? detail.bundle : detail) as JsonRecord
    selected.value = actualBundle
    form.value = formFromBundle(actualBundle)
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.loadFailed))
  }
}

async function syncBundleDisplayPricing(bundleId = selectedId.value) {
  if (!bundleId) throw new Error(copy.value.toasts.selectBundleToSync)
  const result = await apiClient<DisplayPricingSyncResponse>("/api/mall/bundles/sync-display-pricing", {
    method: "POST",
    body: JSON.stringify({ bundle_ulid: bundleId }),
  })
  if (result?.total_processed !== 1 || result.total_updated !== 1 || result.failed_bundle_ulids?.length) {
    console.error("Display pricing sync did not update the selected product", result)
    throw new Error(copy.value.toasts.displayPricingSyncFailed)
  }
}

async function syncDisplayPricing() {
  if (syncingDisplayPricing.value || !selectedId.value) return

  syncingDisplayPricing.value = true
  try {
    await syncBundleDisplayPricing()
    toast.success(copy.value.toasts.displayPricingSynced)
    await load()
    await refreshSelectedBundleDetail()
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.displayPricingSyncFailed))
  } finally {
    syncingDisplayPricing.value = false
  }
}



watch(statusFilter, () => {
  selected.value = null
  lastPage.value = 1

  prevCursor.value = ""
  nextCursor.value = ""
  hasMore.value = false
  if (offset.value !== 0) {
    offset.value = 0
    return
  }
  void load()
})
watch(offset, () => {
  selected.value = null
  void load()
})
watch(createItemsJson, (value) => {
  if (mode.value === "create") form.value.items_json = value
})
watch(activeTab, (tab) => {
  if (tab !== "pricing") return
  void loadCreateTargetOptions().then(loadPricingTargets)
})
watch(() => form.value.items_json, () => {
  if (mode.value === "detail" && activeTab.value === "pricing") void loadPricingTargets()
})
onMounted(load)
</script>

<template>
  <section class="mx-auto flex min-h-screen w-full max-w-[1580px] flex-col gap-5 px-4 py-5 md:gap-6 md:px-8 md:py-8">
    <header class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h1 class="text-3xl font-black tracking-tight md:text-4xl">{{ copy.title }}</h1>
        <p class="mt-2 text-slate-600">{{ copy.subtitle }}</p>
      </div>
      <div class="flex flex-wrap gap-3">
        <button class="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white shadow-sm" type="button" @click="newBundle">
          <Plus class="h-4 w-4" />
          {{ copy.newBundle }}
        </button>
        <button
          class="inline-flex h-10 items-center gap-2 rounded-xl border bg-white px-4 text-sm font-bold shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          :disabled="syncingDisplayPricing || !selectedId || selectedStatusKey === 'deprecated'"
          :title="!selectedId ? copy.toasts.selectBundleToSync : undefined"
          @click="syncDisplayPricing"
        >
          <RefreshCw class="h-4 w-4" :class="syncingDisplayPricing ? 'animate-spin' : ''" />
          {{ copy.syncDisplayPricing }}
        </button>
        <button class="inline-flex h-10 items-center gap-2 rounded-xl border bg-white px-4 text-sm font-bold shadow-sm disabled:cursor-not-allowed disabled:opacity-50" type="button" :disabled="loading" @click="load">
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
          {{ copy.refresh }}
        </button>
      </div>
    </header>

    <section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:rounded-3xl">
        <div class="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-4 py-4 md:p-5">
          <div class="flex min-w-0 flex-wrap items-center gap-3">
            <div class="min-w-0">
              <h2 class="text-xl font-black">{{ copy.listTitle }}</h2>
              <p class="mt-1 text-sm text-slate-500">{{ copy.listDescription }}</p>
            </div>
          <span class="rounded-full bg-slate-100 px-3 py-1 text-sm font-black text-slate-600">{{ copy.totalText(total) }}</span>
          </div>
          <select v-model="statusFilter" class="h-11 w-full rounded-xl border border-slate-200 px-4 text-sm md:w-64">
            <option value="">{{ copy.allStatus }}</option>
            <option value="Draft">{{ copy.statusOptions.Draft }}</option>
            <option value="Active">{{ copy.statusOptions.Active }}</option>
            <option value="Deprecated">{{ copy.statusOptions.Deprecated }}</option>
          </select>
        </div>
        <div v-if="loading" class="px-4 py-10 text-center text-slate-500 md:p-12">
          <Loader2 class="mx-auto mb-2 h-6 w-6 animate-spin" />
          {{ copy.loading }}
        </div>
        <template v-else>
          <div class="hidden grid-cols-[minmax(0,1fr)_160px_110px_170px_112px] gap-4 border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs font-black uppercase tracking-wide text-slate-500 md:grid">
            <span>{{ copy.columns.bundle }}</span>
            <span class="text-center">{{ copy.columns.status }}</span>
            <span class="text-center">{{ copy.columns.version }}</span>
            <span class="text-right">{{ copy.columns.updatedAt }}</span>
            <span class="text-right">{{ copy.columns.action }}</span>
          </div>
          <div
            v-for="bundle in bundles"
            :key="bundleUlid(bundle)"
            class="flex w-full flex-col gap-3 border-b border-slate-100 px-4 py-4 text-left transition last:border-b-0 hover:bg-slate-50 md:grid md:grid-cols-[minmax(0,1fr)_160px_110px_170px_112px] md:gap-4 md:px-5"
            :class="mode === 'detail' && selectedId === bundleUlid(bundle) ? 'bg-sky-50' : ''"
          >
            <div class="min-w-0">
              <div class="break-words text-lg font-black md:truncate">{{ bundleName(bundle) }}</div>
              <div class="mt-1 line-clamp-1 text-sm text-slate-500">{{ bundle.description || copy.noDescription }}</div>
              <div class="mt-2 flex flex-wrap gap-2 text-xs font-semibold text-slate-500">
                <span class="max-w-full break-all rounded-full bg-slate-100 px-2 py-1">{{ copy.displayPricePrefix }}{{ displayPrice(bundle) }}</span>
                <span v-if="bundleTargetSummary(bundle)" class="max-w-full break-all rounded-full bg-slate-100 px-2 py-1">{{ copy.linkedTargetPrefix }}{{ bundleTargetSummary(bundle) }}</span>
                <span class="max-w-full break-all rounded-full bg-slate-100 px-2 py-1">{{ copy.fields.idPrefix }}{{ bundleUlid(bundle) || "-" }}</span>
              </div>
            </div>
            <span class="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-3 py-2 md:block md:self-center md:justify-self-center md:rounded-none md:bg-transparent md:p-0">
              <span class="text-xs font-black text-slate-400 md:hidden">{{ copy.columns.status }}</span>
              <span class="inline-flex rounded-full border px-3 py-1 text-xs font-black" :class="badgeClass(bundleStatusBadgeValue(bundle))">{{ bundleStatusLabel(bundle) }}</span>
            </span>
            <span class="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-3 py-2 md:block md:self-center md:rounded-none md:bg-transparent md:p-0 md:text-center">
              <span class="text-xs font-black text-slate-400 md:hidden">{{ copy.columns.version }}</span>
              <span class="text-sm font-black text-slate-700">{{ copy.fields.versionPrefix }} {{ bundle.version || 0 }}</span>
            </span>
            <span class="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-3 py-2 md:block md:self-center md:justify-self-end md:rounded-none md:bg-transparent md:p-0 md:text-right">
              <span class="text-xs font-black text-slate-400 md:hidden">{{ copy.columns.updatedAt }}</span>
              <span class="text-sm font-semibold text-slate-500">{{ formatDate(String(bundle.updated_at || bundle.created_at || "")) }}</span>
            </span>
            <button class="inline-flex items-center justify-center rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-700 transition hover:underline md:self-center md:justify-self-end md:border-0 md:bg-transparent md:px-0 md:py-0" type="button" @click.stop="selectBundle(bundle)">
              {{ copy.viewDetails }}
            </button>
          </div>
        </template>
        <div v-if="!loading && !bundles.length" class="px-4 py-10 text-center text-slate-500 md:p-12">{{ copy.empty }}</div>
        <div class="flex flex-col items-stretch justify-between gap-3 border-t border-slate-200 px-4 py-4 sm:flex-row sm:items-center md:p-5">
          <span class="text-center text-sm font-bold text-slate-500 sm:text-left">{{ copy.pageText(currentPage, totalPages, total) }}</span>
          <div class="flex gap-3">
            <button class="rounded-xl border px-4 py-2 font-bold disabled:opacity-40" type="button" :disabled="loading || !canPrev" @click="prevPage">{{ copy.prev }}</button>
            <button class="rounded-xl border px-4 py-2 font-bold disabled:opacity-40" type="button" :disabled="loading || !canNext" @click="nextPage">{{ copy.next }}</button>
          </div>
        </div>
    </section>

    <Teleport to="body">
      <div v-if="detailOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-0 md:p-6">
        <section v-modal-dialog="closeDetail" class="flex h-full max-h-none w-full max-w-[1320px] flex-col overflow-hidden rounded-none bg-white shadow-2xl md:h-auto md:max-h-[88vh] md:rounded-3xl">
        <template v-if="mode === 'create'">
          <div class="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-4 md:p-5">
            <div class="min-w-0">
              <h2 class="break-words text-xl font-black md:text-2xl">{{ copy.createTitle }}</h2>
              <p class="mt-1 text-sm text-slate-500">{{ copy.createDescription }}</p>
            </div>
            <button class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-900" type="button" :aria-label="copy.close" @click="closeDetail">
              <X class="h-5 w-5" />
            </button>
          </div>
          <div class="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 md:p-5">
            <section class="rounded-2xl border border-slate-200 bg-slate-50 p-4 md:p-5">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 class="text-lg font-black text-slate-950">{{ copy.createSections.linkTarget }}</h3>
                  <p class="mt-1 text-sm text-slate-500">{{ copy.createSections.linkTargetDesc }}</p>
                </div>
                <div class="flex items-center gap-3">
                  <Loader2 v-if="targetOptionsLoading" class="h-5 w-5 animate-spin text-slate-400" />
                  <button class="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50" type="button" :disabled="createItems.length >= 2" @click="addCreateItem">
                    <Plus class="h-4 w-4" />
                    {{ copy.addLinkedItem }}
                  </button>
                </div>
              </div>
              <div class="mt-4 grid gap-4">
                <div v-for="(item, index) in createItems" :key="item.key" class="rounded-2xl border border-slate-200 bg-white p-4">
                  <div class="grid gap-4 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)_auto]">
                    <label class="grid gap-2 text-sm font-bold">
                      <span><span class="mr-1 text-red-500" aria-hidden="true">*</span>{{ copy.fields.itemType }}</span>
                      <select v-model="item.item_type" class="h-11 rounded-xl border border-slate-200 bg-white px-4" @change="changeCreateItemType(item)">
                        <option v-for="option in createItemTypeOptions" :key="option.value" :value="option.value" :disabled="createItemTypeDisabled(item, option.value)">
                          {{ option.label }}
                        </option>
                      </select>
                      <p class="text-xs font-semibold text-slate-500">{{ copy.itemTypeHint }}</p>
                    </label>
                    <label class="grid gap-2 text-sm font-bold">
                      <span><span class="mr-1 text-red-500" aria-hidden="true">*</span>{{ copy.fields.linkedTarget }}</span>
                      <select :value="item.item_type === 'pipeline' ? item.pipeline_gpath : item.ref_ulid" class="h-11 rounded-xl border border-slate-200 bg-white px-4" :disabled="targetOptionsLoading || !createTargetOptions(item.item_type).length" @change="setCreateItemTarget(item, ($event.target as HTMLSelectElement).value)">
                        <option value="" disabled>{{ targetOptionsLoading ? copy.loadingTargets : copy.selectLinkedTarget }}</option>
                        <option v-for="option in createTargetOptions(item.item_type)" :key="option.id" :value="option.id">{{ option.title }} · {{ option.subtitle }}</option>
                      </select>
                      <p class="text-xs font-semibold text-slate-500">{{ createTargetOptions(item.item_type).length ? copy.linkedTargetHint : copy.noLinkedTargets }}</p>
                    </label>
                    <button class="mt-7 inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 text-slate-400 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40" type="button" :disabled="createItems.length <= 1" :aria-label="copy.removeLinkedItem" @click="removeCreateItem(index)">
                      <Trash2 class="h-4 w-4" />
                    </button>
                  </div>
                  <div v-if="selectedCreateTarget(item)" class="mt-4 rounded-xl border border-sky-100 bg-sky-50 p-4">
                    <div class="text-xs font-black uppercase tracking-wide text-slate-400">{{ copy.selectedTarget }}</div>
                    <div class="mt-2 text-base font-black text-slate-950">{{ selectedCreateTarget(item)?.title }}</div>
                    <div class="mt-1 break-all text-xs font-semibold text-slate-500">{{ selectedCreateTarget(item)?.subtitle }}</div>
                  </div>
                </div>
              </div>
            </section>

            <section class="rounded-2xl border border-slate-200 p-4 md:p-5">
              <h3 class="text-lg font-black text-slate-950">{{ copy.createSections.basicInfo }}</h3>
              <p class="mt-1 text-sm text-slate-500">{{ copy.createSections.basicInfoDesc }}</p>
              <div class="mt-4 grid gap-4 md:grid-cols-2">
                <label class="grid grid-rows-[auto_auto_1.25rem] gap-2 text-sm font-bold md:col-span-2">
                  <span><span class="mr-1 text-red-500" aria-hidden="true">*</span>{{ copy.fields.name }}</span>
                  <input v-model="form.name" class="h-11 rounded-xl border border-slate-200 px-4" maxlength="160" :placeholder="copy.placeholders.name" />
                  <span aria-hidden="true"></span>
                </label>
                <label class="grid grid-rows-[auto_auto_1.25rem] gap-2 text-sm font-bold">
                  {{ copy.fields.thumbnailObjectKey }}
                  <input v-model="form.thumbnail_object_key" class="h-11 rounded-xl border border-slate-200 px-4" :placeholder="copy.placeholders.thumbnailObjectKey" />
                  <p class="text-xs font-semibold text-slate-500">{{ copy.optionalImageHint }}</p>
                </label>
                <label class="grid grid-rows-[auto_auto_1.25rem] gap-2 text-sm font-bold">
                  {{ copy.fields.thumbnailFileHash }}
                  <input v-model="form.thumbnail_file_hash" class="h-11 rounded-xl border border-slate-200 px-4" :placeholder="copy.placeholders.thumbnailFileHash" />
                  <span aria-hidden="true"></span>
                </label>
                <div class="md:col-span-2 mt-2 flex gap-3">
                  <input type="file" ref="thumbnailFileInput" class="hidden" accept="image/*" @change="handleThumbnailUpload" />
                  <button type="button" class="flex w-full items-center justify-center gap-2 rounded-xl border border-blue-500 bg-blue-50 px-4 py-3 font-bold text-blue-700 shadow-sm transition hover:bg-blue-100 disabled:opacity-50 sm:w-auto" :disabled="uploadingThumbnail" @click="thumbnailFileInput?.click()">
                    <Loader2 v-if="uploadingThumbnail" class="h-4 w-4 animate-spin" />
                    <UploadCloud v-else class="h-4 w-4" />
                    {{ uploadingThumbnail ? copy.uploading : copy.uploadThumbnail }}
                  </button>
                </div>
                <label class="grid gap-2 text-sm font-bold md:col-span-2">
                  {{ copy.fields.description }}
                  <textarea v-model="form.description" class="min-h-24 rounded-xl border border-slate-200 p-4" maxlength="1200" :placeholder="copy.placeholders.description" />
                </label>
                <label class="grid gap-2 text-sm font-bold md:col-span-2">
                  {{ copy.fields.detailUrl }}
                  <input v-model="form.detail_url" type="url" maxlength="2048" class="h-11 rounded-xl border border-slate-200 px-4" placeholder="https://" />
                  <span class="text-xs font-normal text-slate-500">{{ copy.detailUrlHint }}</span>
                </label>
              </div>
            </section>

            <details class="rounded-2xl border border-slate-200 bg-white p-4 md:p-5 mt-4">
              <summary class="cursor-pointer text-sm font-black text-slate-700">{{ copy.advancedConfig }}</summary>
              <div class="mt-4 grid gap-4 md:grid-cols-2">
                <label class="grid grid-rows-[auto_auto_1.25rem] gap-2 text-sm font-bold md:col-span-2">
                  <span><span class="mr-1 text-red-500" aria-hidden="true">*</span>{{ copy.fields.bundleGpath }}</span>
                  <input v-model="form.bundle_gpath" class="h-11 rounded-xl border border-slate-200 px-4" :placeholder="copy.placeholders.bundleGpath" />
                  <p class="text-xs font-semibold text-slate-500">{{ copy.bundleGpathHint }}</p>
                </label>
                <label class="grid gap-2 text-sm font-bold md:col-span-2 xl:col-span-1">
                  {{ copy.fields.itemsJson }}
                  <textarea :value="createItemsJson" readonly class="min-h-[180px] rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-6 text-slate-600" />
                </label>
                <label class="grid gap-2 text-sm font-bold">
                  {{ copy.fields.pricingJson }}
                  <textarea v-model="form.pricing_json" class="min-h-[180px] rounded-xl border border-slate-200 p-4 font-mono text-xs leading-6" />
                  <p class="text-xs font-semibold text-slate-500">{{ copy.pricingJsonCreateHint }}</p>
                </label>
              </div>
            </details>
          </div>
          <div class="flex shrink-0 flex-col justify-end border-t border-slate-200 bg-white px-4 py-4 sm:flex-row md:px-5">
            <button class="inline-flex h-11 w-full min-w-[180px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 font-bold text-white disabled:opacity-50 sm:w-auto" type="button" :disabled="saving" @click="createBundle">
              <Plus class="h-4 w-4" />
              {{ copy.createDraft }}
            </button>
          </div>
        </template>

        <div v-else-if="!selected" class="flex items-start justify-between gap-4 p-4 md:p-6">
          <div class="min-w-0">
            <h2 class="text-xl font-black md:text-2xl">{{ copy.detailTitle }}</h2>
            <p class="mt-1 text-sm text-slate-500">{{ copy.detailDescription }}</p>
          </div>
          <button class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-900" type="button" :aria-label="copy.close" @click="closeDetail">
            <X class="h-5 w-5" />
          </button>
        </div>

        <template v-else>
          <div class="border-b border-slate-200 px-4 py-4 md:p-5">
            <div class="flex flex-wrap items-start justify-between gap-4">
              <div class="min-w-0">
                <h2 class="break-words text-xl font-black md:text-2xl">{{ bundleName(selected) }}</h2>
                <p class="mt-1 break-all text-sm text-slate-500">{{ selectedId }}</p>
              </div>
              <div class="flex items-center gap-3">
                <button class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-900" type="button" :aria-label="copy.close" @click="closeDetail">
                  <X class="h-5 w-5" />
                </button>
              </div>
            </div>
          </div>

          <div class="border-b border-slate-200 p-4">
            <div class="flex gap-2 overflow-x-auto">
              <button
                v-for="tab in detailTabs"
                :key="tab.key"
                class="inline-flex h-11 shrink-0 items-center gap-3 rounded-2xl border px-4 text-sm font-black transition"
                :class="activeTab === tab.key ? 'border-sky-200 bg-sky-50 text-slate-950' : 'border-slate-100 bg-white text-slate-700 hover:bg-slate-50'"
                type="button"
                @click="activeTab = tab.key"
              >
                <span>{{ tab.title }}</span>
                <span class="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-black text-slate-600">{{ tab.count }}</span>
              </button>
            </div>
          </div>

          <div class="min-h-0 flex-1 overflow-hidden">
            <main class="h-full min-h-0 max-h-none min-w-0 overflow-y-auto p-4 md:h-[60vh] md:min-h-[360px] md:max-h-[620px] md:p-5">
              <div v-if="activeTab === 'summary'" class="space-y-5">
                <div class="grid gap-4 md:grid-cols-2">
                  <div v-for="field in summaryFields" :key="field.label" class="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <div class="text-xs font-black uppercase text-slate-400">{{ field.label }}</div>
                    <div class="mt-2 break-all text-sm font-black text-slate-800">{{ field.value }}</div>
                  </div>
                </div>
                <div class="rounded-2xl border border-slate-200 bg-white p-4">
                  <div class="text-xs font-black uppercase text-slate-400">{{ copy.summary.description }}</div>
                  <p class="mt-2 whitespace-pre-wrap text-sm font-semibold leading-6 text-slate-700">{{ form.description || "-" }}</p>
                </div>
                <div class="rounded-2xl border border-slate-200 bg-white p-4">
                  <div class="mb-3 text-xs font-black uppercase text-slate-400">{{ copy.pricingPreview.linkedItems }}</div>
                  <div v-if="linkedItemsPreview.length" class="grid gap-2 md:grid-cols-2">
                    <div v-for="item in linkedItemsPreview" :key="`${item.type}-${item.ref}`" class="rounded-xl bg-slate-50 p-3 text-sm">
                        <div class="font-bold text-slate-600">{{ copy.pricingPreview.itemType }}: {{ linkedItemTypeLabel(item.type) }}</div>
                      <div class="mt-1 break-all font-mono text-xs font-bold text-blue-700">{{ copy.pricingPreview.itemRef }}: {{ item.ref }}</div>
                    </div>
                  </div>
                  <div v-else class="rounded-xl border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">
                    {{ copy.pricingPreview.emptyJson }}
                  </div>
                </div>
                <div class="grid gap-4 md:grid-cols-2">
                  <div v-for="field in selectedFields" :key="field.key" class="grid gap-2 text-sm font-bold" :class="isStructuredValue(field.value) ? 'md:col-span-2' : ''">
                    <span class="text-xs font-black uppercase text-slate-400">{{ field.label }}</span>
                    <pre
                      v-if="isStructuredValue(field.value)"
                      class="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-xs leading-5 text-slate-700"
                    >{{ jsonText(field.value) }}</pre>
                    <div v-else class="min-h-11 break-words rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold leading-5 text-slate-700">
                      {{ detailFieldText(field.key, field.value) }}
                    </div>
                  </div>
                </div>
              </div>

              <div v-else-if="activeTab === 'meta'" class="space-y-5">
                <div class="grid gap-4 md:grid-cols-2">
                  <label class="grid gap-2 text-sm font-bold md:col-span-2">
                    {{ copy.fields.bundleUlid }}
                    <input v-model="form.bundle_ulid" disabled class="h-11 rounded-xl border border-slate-200 bg-slate-100 px-4" />
                  </label>
                  <div class="grid gap-2 text-sm font-bold md:col-span-2">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span>{{ copy.fields.name }}</span>
                      <TranslationsEditor
                        v-if="form.bundle_ulid"
                        :endpoint="`/api/mall/bundles/${encodeURIComponent(form.bundle_ulid)}/translations`"
                        :target-id="form.bundle_ulid"
                        :fields="bundleTranslationFields"
                      />
                    </div>
                    <input v-model="form.name" class="h-11 rounded-xl border border-slate-200 px-4" maxlength="160" />
                  </div>
                  <label class="grid gap-2 text-sm font-bold">
                    {{ copy.fields.thumbnailObjectKey }}
                    <input v-model="form.thumbnail_object_key" class="h-11 rounded-xl border border-slate-200 px-4" />
                  </label>
                  <label class="grid gap-2 text-sm font-bold md:col-span-2">
                    {{ copy.fields.description }}
                    <textarea v-model="form.description" class="min-h-28 rounded-xl border border-slate-200 p-4" maxlength="1200" />
                  </label>
                  <label class="grid gap-2 text-sm font-bold md:col-span-2">
                    {{ copy.fields.detailUrl }}
                    <input v-model="form.detail_url" type="url" maxlength="2048" class="h-11 rounded-xl border border-slate-200 px-4" placeholder="https://" />
                    <span class="text-xs font-normal text-slate-500">{{ copy.detailUrlHint }}</span>
                  </label>
                  <label class="grid gap-2 text-sm font-bold md:col-span-2">
                    {{ copy.fields.thumbnailFileHash }}
                    <input v-model="form.thumbnail_file_hash" class="h-11 rounded-xl border border-slate-200 px-4" />
                  </label>
                  <div class="md:col-span-2 mt-2 flex gap-3">
                    <input type="file" ref="thumbnailFileInput" class="hidden" accept="image/*" @change="handleThumbnailUpload" />
                    <button type="button" class="flex w-full items-center justify-center gap-2 rounded-xl border border-blue-500 bg-blue-50 px-4 py-3 font-bold text-blue-700 shadow-sm transition hover:bg-blue-100 disabled:opacity-50 sm:w-auto" :disabled="uploadingThumbnail" @click="thumbnailFileInput?.click()">
                      <Loader2 v-if="uploadingThumbnail" class="h-4 w-4 animate-spin" />
                      <UploadCloud v-else class="h-4 w-4" />
                      {{ uploadingThumbnail ? copy.uploading : copy.uploadThumbnail }}
                    </button>
                  </div>
                </div>

                <details class="rounded-2xl border border-slate-200 bg-white p-4 md:p-5 mt-6 mb-4">
                  <summary class="cursor-pointer text-sm font-black text-slate-700">{{ copy.advancedConfig }}</summary>
                  <div class="mt-4 grid gap-4">
                    <label class="grid gap-2 text-sm font-bold">
                      {{ copy.fields.bundleGpath }}
                      <input v-model="form.bundle_gpath" disabled class="h-11 rounded-xl border border-slate-200 bg-slate-100 px-4" />
                    </label>
                  </div>
                </details>

                <div class="flex justify-stretch sm:justify-end">
                  <button class="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 font-bold text-white disabled:opacity-50 sm:w-auto" type="button" :disabled="saving" @click="saveMeta">
                    <Save class="h-4 w-4" />
                    {{ copy.saveMeta }}
                  </button>
                </div>
              </div>

              <div v-else-if="activeTab === 'pricing'" class="space-y-5">
                <section v-if="currentPipelineRef" class="rounded-2xl border border-sky-200 bg-sky-50 p-4 md:p-5">
                  <div class="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h3 class="text-lg font-black text-slate-950">{{ copy.relink.title }}</h3>
                      <p class="mt-1 text-sm font-semibold text-slate-600">{{ copy.relink.description }}</p>
                    </div>
                    <button class="rounded-xl border bg-white px-4 py-2 text-sm font-bold disabled:opacity-50" type="button" :disabled="targetOptionsLoading" @click="loadCreateTargetOptions">
                      <Loader2 v-if="targetOptionsLoading" class="mr-2 inline h-4 w-4 animate-spin" />
                      {{ copy.relink.reloadTargets }}
                    </button>
                  </div>
                  <div class="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]">
                    <div class="rounded-xl bg-white p-4">
                      <div class="text-xs font-black uppercase text-slate-400">{{ copy.relink.currentPipeline }}</div>
                      <div class="mt-2 break-all font-mono text-xs font-bold text-blue-700">{{ currentPipelineRef }}</div>
                    </div>
                    <label class="grid gap-2 text-sm font-bold">
                      {{ copy.relink.newPipeline }}
                      <select v-model="replacementPipelineId" class="h-11 rounded-xl border border-slate-200 bg-white px-4" :disabled="targetOptionsLoading || !replacementPipelineOptions.length">
                        <option value="">{{ targetOptionsLoading ? copy.relink.loadingTargets : replacementPipelineOptions.length ? copy.relink.selectNewPipeline : copy.relink.noAvailablePipelines }}</option>
                        <option v-for="option in replacementPipelineOptions" :key="option.id" :value="option.id">
                          {{ option.title }} · {{ option.subtitle }}
                        </option>
                      </select>
                    </label>
                    <div class="flex flex-wrap items-end">
                      <button class="inline-flex h-10 items-center justify-center rounded-xl bg-blue-700 px-5 text-sm font-bold text-white disabled:opacity-50" type="button" :disabled="!replacementPipelineId || saving" @click="replaceAndSavePipelineBinding">
                        <Loader2 v-if="saving" class="mr-2 inline h-4 w-4 animate-spin" />
                        {{ copy.relink.save }}
                      </button>
                    </div>
                  </div>
                </section>
                <section v-if="currentMembershipRef" class="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 md:p-5">
                  <div class="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h3 class="text-lg font-black text-slate-950">{{ copy.membershipRelink.title }}</h3>
                      <p class="mt-1 text-sm font-semibold text-slate-600">{{ copy.membershipRelink.description }}</p>
                    </div>
                    <button class="rounded-xl border bg-white px-4 py-2 text-sm font-bold disabled:opacity-50" type="button" :disabled="targetOptionsLoading" @click="loadCreateTargetOptions">
                      <Loader2 v-if="targetOptionsLoading" class="mr-2 inline h-4 w-4 animate-spin" />
                      {{ copy.membershipRelink.reloadTargets }}
                    </button>
                  </div>
                  <div class="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]">
                    <div class="rounded-xl bg-white p-4">
                      <div class="text-xs font-black uppercase text-slate-400">{{ copy.membershipRelink.currentMembership }}</div>
                      <div class="mt-2 break-all font-mono text-xs font-bold text-emerald-700">{{ currentMembershipRef }}</div>
                    </div>
                    <label class="grid gap-2 text-sm font-bold">
                      {{ copy.membershipRelink.newMembership }}
                      <select v-model="replacementMembershipId" class="h-11 rounded-xl border border-slate-200 bg-white px-4" :disabled="targetOptionsLoading || !replacementMembershipOptions.length">
                        <option value="">{{ targetOptionsLoading ? copy.membershipRelink.loadingTargets : replacementMembershipOptions.length ? copy.membershipRelink.selectNewMembership : copy.membershipRelink.noAvailableMemberships }}</option>
                        <option v-for="option in replacementMembershipOptions" :key="option.id" :value="option.id">
                          {{ option.title }} · {{ option.subtitle }}
                        </option>
                      </select>
                    </label>
                    <div class="flex flex-wrap items-end">
                      <button class="inline-flex h-10 items-center justify-center rounded-xl bg-emerald-700 px-5 text-sm font-bold text-white disabled:opacity-50" type="button" :disabled="!replacementMembershipId || saving" @click="replaceAndSaveMembershipBinding">
                        <Loader2 v-if="saving" class="mr-2 inline h-4 w-4 animate-spin" />
                        {{ copy.membershipRelink.save }}
                      </button>
                    </div>
                  </div>
                </section>
                <section class="rounded-2xl border border-slate-200 bg-slate-50 p-4 md:p-5">
                  <div class="mb-5 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 class="text-lg font-black text-slate-950">{{ copy.pricingEditorTitle }}</h3>
                      <p class="mt-1 text-sm font-semibold text-slate-600">{{ copy.pricingEditorDescription }}</p>
                    </div>
                    <div v-if="pricingTargetsLoading" class="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs font-bold text-slate-500">
                      <Loader2 class="h-4 w-4 animate-spin" />
                      {{ copy.loadingPricingTargets }}
                    </div>
                  </div>
                  <PricingEditor
                    v-model="form.pricing_json"
                    :unit-options="linkedUnitOptions"
                    :pipeline-options="linkedPipelinePricingOptions"
                    :membership-options="linkedMembershipPricingOptions"
                  />
                </section>
                <section class="rounded-2xl border border-slate-200 bg-slate-50 p-4 md:p-5">
                  <div class="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 class="text-lg font-black text-slate-950">{{ copy.pricingPreview.title }}</h3>
                      <p class="mt-1 text-sm text-slate-500">{{ copy.pricingPreview.description }}</p>
                    </div>
                    <span class="rounded-full bg-white px-3 py-1 text-xs font-black text-slate-600">
                      {{ copy.summary.displayPrice }}: {{ selected ? displayPrice(selected) : "-" }}
                    </span>
                  </div>

                  <div class="mt-5 grid gap-4 xl:grid-cols-2">
                    <div class="rounded-2xl border border-slate-200 bg-white p-4">
                      <h4 class="font-black text-slate-900">{{ copy.pricingPreview.linkedItems }}</h4>
                      <div v-if="linkedItemsPreview.length" class="mt-3 grid gap-2">
                        <div v-for="item in linkedItemsPreview" :key="`${item.type}-${item.ref}`" class="rounded-xl bg-slate-50 p-3 text-sm">
                            <div class="font-bold text-slate-600">{{ copy.pricingPreview.itemType }}: {{ linkedItemTypeLabel(item.type) }}</div>
                          <div class="mt-1 break-all font-mono text-xs font-bold text-blue-700">{{ copy.pricingPreview.itemRef }}: {{ item.ref }}</div>
                        </div>
                      </div>
                      <div v-else class="mt-3 rounded-xl border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">
                        {{ copy.pricingPreview.emptyJson }}
                      </div>
                    </div>

                    <div class="rounded-2xl border border-slate-200 bg-white p-4">
                      <h4 class="font-black text-slate-900">{{ copy.pricingPreview.otherConfig }}</h4>
                      <div v-if="pricingPreview" class="mt-3 grid gap-2 text-sm">
                        <div class="rounded-xl bg-slate-50 p-3">
                          <span class="font-bold text-slate-500">{{ copy.pricingPreview.packageCoupon }}</span>
                          <div class="mt-1 break-all font-mono text-xs font-bold text-blue-700">{{ pricingPreview.packageCoupon }}</div>
                        </div>
                        <div class="grid gap-2 sm:grid-cols-2">
                          <div class="rounded-xl bg-slate-50 p-3">
                            <span class="font-bold text-slate-500">{{ copy.pricingPreview.memberships }}</span>
                            <div class="mt-1 text-lg font-black">{{ pricingPreview.memberships }}</div>
                          </div>
                          <div class="rounded-xl bg-slate-50 p-3">
                            <span class="font-bold text-slate-500">{{ copy.pricingPreview.qualReviews }}</span>
                            <div class="mt-1 text-lg font-black">{{ pricingPreview.qualReviews }}</div>
                          </div>
                        </div>
                      </div>
                      <div v-else class="mt-3 rounded-xl border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">
                        {{ copy.pricingPreview.invalidJson }}
                      </div>
                    </div>
                  </div>

                  <div v-if="pricingPreview" class="mt-4 grid gap-4">
                    <div class="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                      <div class="border-b border-slate-200 px-4 py-3 font-black">{{ copy.pricingPreview.unitsTitle }}</div>
                      <div v-if="pricingPreview.units.length" class="divide-y divide-slate-100">
                        <div v-for="unit in pricingPreview.units" :key="unit.unitId" class="grid gap-3 p-4 xl:grid-cols-[240px_1fr]">
                          <div>
                            <div class="text-xs font-black uppercase text-slate-400">{{ copy.pricingPreview.unitId }}</div>
                            <div class="mt-1 break-all font-mono text-xs font-bold text-blue-700">{{ unit.unitId }}</div>
                          </div>
                          <div v-if="unit.prices.length" class="grid gap-3 lg:grid-cols-3">
                            <div v-for="price in unit.prices" :key="`${unit.unitId}-${price.label}`" class="rounded-xl bg-slate-50 p-3">
                              <div class="font-black text-slate-900">{{ price.label }}</div>
                              <div class="mt-2 text-xs font-bold text-slate-500">{{ copy.pricingPreview.priceId }}</div>
                              <div class="break-all font-mono text-xs text-blue-700">{{ price.priceId }}</div>
                              <div class="mt-2 text-xs font-bold text-slate-500">{{ copy.pricingPreview.productId }}</div>
                              <div class="break-all font-mono text-xs text-slate-600">{{ price.productId }}</div>
                            </div>
                          </div>
                          <div v-else class="rounded-xl border border-dashed border-slate-200 p-4 text-sm text-slate-500">
                            {{ copy.pricingPreview.notConfigured }}
                          </div>
                        </div>
                      </div>
                      <div v-else class="p-5 text-center text-sm text-slate-500">{{ copy.pricingPreview.notConfigured }}</div>
                    </div>

                    <div class="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                      <div class="border-b border-slate-200 px-4 py-3 font-black">{{ copy.pricingPreview.pipelinesTitle }}</div>
                      <div v-if="pricingPreview.pipelines.length" class="divide-y divide-slate-100">
                        <div v-for="pipeline in pricingPreview.pipelines" :key="pipeline.pipelineId" class="grid gap-3 p-4 md:grid-cols-3">
                          <div>
                            <div class="text-xs font-black uppercase text-slate-400">{{ copy.pricingPreview.pipelineTarget }}</div>
                            <div class="mt-1 break-all font-mono text-xs font-bold text-blue-700">{{ pipeline.pipelineId }}</div>
                          </div>
                          <div>
                            <div class="text-xs font-black uppercase text-slate-400">{{ copy.pricingPreview.priceId }}</div>
                            <div class="mt-1 break-all font-mono text-xs text-blue-700">{{ pipeline.priceId }}</div>
                          </div>
                          <div>
                            <div class="text-xs font-black uppercase text-slate-400">{{ copy.pricingPreview.productId }}</div>
                            <div class="mt-1 break-all font-mono text-xs text-slate-600">{{ pipeline.productId }}</div>
                          </div>
                        </div>
                      </div>
                      <div v-else class="p-5 text-center text-sm text-slate-500">{{ copy.pricingPreview.notConfigured }}</div>
                    </div>
                  </div>

                  <details class="mt-5 rounded-2xl border border-slate-200 bg-white p-4 md:p-5">
                    <summary class="cursor-pointer text-sm font-black text-slate-700">{{ copy.advancedJsonTitle }}</summary>
                    <p class="mt-2 text-sm text-slate-500">{{ copy.advancedJsonHint }}</p>
                    <div class="mt-4 grid gap-4 xl:grid-cols-2">
                      <label class="grid gap-2 text-sm font-bold">
                        {{ copy.fields.itemsJson }}
                        <textarea v-model="form.items_json" class="min-h-[180px] rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-6" />
                      </label>
                      <label class="grid gap-2 text-sm font-bold">
                        {{ copy.fields.pricingJson }}
                        <textarea v-model="form.pricing_json" class="min-h-[180px] rounded-xl border border-slate-200 p-4 font-mono text-xs leading-6" />
                        <p class="text-xs font-semibold text-slate-500">{{ copy.pricingJsonCreateHint }}</p>
                      </label>
                    </div>
                  </details>
                </section>
              </div>

              <div v-else-if="activeTab === 'actions'" class="space-y-5">
                  <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4 md:p-5">
                  <h3 class="font-black">{{ copy.actionsTitle }}</h3>
                  <p class="mt-1 text-sm text-slate-500">{{ copy.actionsDescription }}</p>
                  <div class="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    <button v-if="canCloneSelectedBundle" class="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 text-sm font-bold text-blue-700 shadow-sm transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60" type="button" :disabled="statusActionBusy" @click="duplicateBundle">
                      <Loader2 v-if="duplicating" class="h-4 w-4 animate-spin" />
                      <Copy v-else class="h-4 w-4" />
                      {{ duplicating ? copy.duplicating : copy.duplicateDraft }}
                    </button>
                    <button v-if="canPublishSelectedBundle" class="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-emerald-600 bg-emerald-600 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60" type="button" :disabled="statusActionBusy" @click="publish">
                      <Loader2 v-if="publishing" class="h-4 w-4 animate-spin" />
                      {{ publishing ? copy.publishing : copy.publish }}
                    </button>
                    <button v-if="canDeprecateSelectedBundle" class="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 text-sm font-bold text-amber-700 shadow-sm transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60" type="button" :disabled="statusActionBusy" @click="showDeprecateConfirm = true">
                      <Loader2 v-if="deprecating" class="h-4 w-4 animate-spin" />
                      {{ deprecating ? copy.deprecating : copy.deprecate }}
                    </button>
                    <button v-if="canDeleteSelectedBundle" class="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 text-sm font-bold text-white shadow-sm shadow-red-200 transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60" type="button" :disabled="statusActionBusy" @click="showDeleteConfirm = true">
                      <Loader2 v-if="deleting" class="h-4 w-4 animate-spin" />
                      <Trash2 v-else class="h-4 w-4" />
                      {{ deleting ? copy.deleting : copy.delete }}
                    </button>
                  </div>
                </div>
              </div>

            </main>
          </div>
          <div v-if="activeTab === 'pricing'" class="flex shrink-0 flex-col justify-end border-t border-slate-200 bg-white px-4 py-4 sm:flex-row md:px-5">
            <button class="inline-flex h-11 w-full min-w-[180px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 font-bold text-white disabled:opacity-50 sm:w-auto" type="button" :disabled="saving" @click="savePricing">
              <Send class="h-4 w-4" />
              {{ copy.savePricing }}
            </button>
          </div>
        </template>
        </section>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showDeprecateConfirm && canDeprecateSelectedBundle" class="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4 md:p-6">
        <div v-modal-dialog="closeDeprecateConfirm" class="w-full max-w-md rounded-2xl bg-white p-4 shadow-2xl md:rounded-3xl md:p-6">
          <h2 class="text-xl font-black md:text-2xl">{{ copy.deprecateConfirmTitle }}</h2>
          <p class="mt-3 text-sm text-slate-600">{{ copy.deprecateConfirmDescription }}</p>
          <div class="mt-5 rounded-2xl bg-amber-50 p-4">
            <div class="font-black">{{ bundleName(selected) }}</div>
            <div class="mt-1 break-all text-xs text-slate-500">{{ selectedId }}</div>
          </div>
          <div class="mt-6 flex flex-col items-stretch justify-end gap-3 sm:flex-row sm:items-center">
            <button data-dialog-initial-focus class="inline-flex h-11 min-w-[96px] items-center justify-center rounded-xl border px-5 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60" type="button" :disabled="deprecating" @click="closeDeprecateConfirm">{{ copy.cancel }}</button>
            <button class="inline-flex h-11 min-w-[112px] items-center justify-center gap-2 rounded-xl bg-amber-600 px-5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60" type="button" :disabled="deprecating" @click="deprecate">
              <Loader2 v-if="deprecating" class="h-4 w-4 animate-spin" />
              {{ deprecating ? copy.deprecating : copy.confirmDeprecate }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showDeleteConfirm && canDeleteSelectedBundle" class="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4 md:p-6">
        <div v-modal-dialog="closeDeleteConfirm" class="w-full max-w-md rounded-2xl bg-white p-4 shadow-2xl md:rounded-3xl md:p-6">
          <h2 class="text-xl font-black md:text-2xl">{{ copy.deleteConfirmTitle }}</h2>
          <p class="mt-3 text-sm text-slate-600">{{ copy.deleteConfirmDescription }}</p>
          <div class="mt-5 rounded-2xl bg-slate-50 p-4">
            <div class="font-black">{{ bundleName(selected) }}</div>
            <div class="mt-1 break-all text-xs text-slate-500">{{ selectedId }}</div>
          </div>
          <div class="mt-6 flex flex-col items-stretch justify-end gap-3 sm:flex-row sm:items-center">
            <button data-dialog-initial-focus class="inline-flex h-11 min-w-[96px] items-center justify-center rounded-xl border px-5 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60" type="button" :disabled="deleting" @click="closeDeleteConfirm">{{ copy.cancel }}</button>
            <button class="inline-flex h-11 min-w-[112px] items-center justify-center gap-2 rounded-xl bg-red-600 px-5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60" type="button" :disabled="deleting" @click="removeBundle">
              <Loader2 v-if="deleting" class="h-4 w-4 animate-spin" />
              {{ deleting ? copy.deleting : copy.confirmDelete }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

