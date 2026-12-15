<script setup lang="ts">
import { ChevronLeft, ChevronRight, FileBadge, Loader2, RefreshCw, X } from "lucide-vue-next"
import { computed, onMounted, ref } from "vue"
import { toast } from "@/lib/toast"
import { apiErrorMessage } from "@/lib/apiErrorMessage"
import { apiClient } from "@/lib/apiClient"
import { formatDate, humanizeKey, isPrimitive, type JsonRecord } from "@/lib/display"
import { useAdminLanguage } from "@/lib/language"
import { pickFirst } from "@/lib/status"

const PAGE_SIZE = 10

const requests = ref<JsonRecord[]>([])
const credentialNames = ref<Record<string, string>>({})
const selected = ref<JsonRecord | null>(null)
const loading = ref(false)
const detailLoading = ref(false)
const detailOpen = ref(false)
const page = ref(1)
const total = ref(0)
const hasMore = ref(false)
const nextCursor = ref("")
const prevCursor = ref("")
const lastPage = ref(1)
const { t } = useAdminLanguage()
const copy = computed(() => t.value.pdfRequests)
let detailRequestId = 0


const primaryFieldKeys = ["issue_date", "created_at", "updated_at"]
const businessFieldKeys = ["request_ulid", "request_id", "id", "pdf_request_ulid", "degree_no", "cert_no", "candidate_name", "status", "error_msg", "error_message", "retry_count", "max_retries", "scheduled_at", ...primaryFieldKeys]
const primaryFields = computed(() => {
  if (!selected.value) return []
  return primaryFieldKeys
    .filter((key) => selected.value?.[key] !== undefined && selected.value?.[key] !== null && selected.value?.[key] !== "")
    .map((key) => ({
      key,
      label: fieldLabel(key),
      value: formatFieldValue(key, selected.value?.[key]),
    }))
})
const templateFields = computed(() => {
  const raw = selected.value?.template_params
  if (typeof raw !== "string" || !raw.trim()) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return []
    return Object.entries(parsed).map(([key, value]) => ({
      key,
      label: humanizeKey(key),
      value: value && typeof value === "object" ? JSON.stringify(value, null, 2) : String(value ?? "-"),
    }))
  } catch {
    return []
  }
})
const technicalFields = computed(() => {
  if (!selected.value) return []
  return Object.entries(selected.value)
    .filter(([key, value]) => isPrimitive(value) && !businessFieldKeys.includes(key) && (key !== "template_params" || !templateFields.value.length))
    .map(([key, value]) => ({ key, label: fieldLabel(key), value: formatFieldValue(key, value) }))
})

function fieldLabel(key: string) {
  return copy.value.fieldLabels[key as keyof typeof copy.value.fieldLabels] || humanizeKey(key)
}

function requestUlid(request: JsonRecord) {
  return String(pickFirst(request, ["request_ulid", "request_id", "id", "pdf_request_ulid"]) || "")
}

function certificateNumber(request: JsonRecord) {
  return String(pickFirst(request, ["degree_no", "cert_no"]) || "").trim()
}

function candidateName(request: JsonRecord) {
  return String(request.candidate_name || "").trim()
}

function credentialName(request: JsonRecord) {
  const id = String(request.cred_def_ulid || "").trim()
  return credentialNames.value[id] || ""
}

function failureReason(request: JsonRecord) {
  return String(pickFirst(request, ["error_message", "error_msg"]) || "").trim()
}

function nextScheduledAt(request: JsonRecord) {
  if (Number(request.status) === 3) return ""
  const value = String(request.scheduled_at || "").trim()
  const scheduled = Date.parse(value)
  return Number.isFinite(scheduled) && scheduled > Date.now() ? formatDate(value) : ""
}

function isCurrentDetailRequest(requestId: number, id: string) {
  return requestId === detailRequestId && detailOpen.value && !!selected.value && requestUlid(selected.value) === id
}

function statusLabel(value: unknown) {
  const status = Number(value)
  if (status === 1) return copy.value.statuses.pending
  if (status === 2) return copy.value.statuses.generating
  if (status === 3) return copy.value.statuses.success
  if (status === 4) return copy.value.statuses.failed
  return String(value || copy.value.statuses.unknown)
}

function statusBadgeClass(value: unknown) {
  const status = Number(value)
  if (status === 1) return "border-amber-200 bg-amber-50 text-amber-700"
  if (status === 2) return "border-blue-200 bg-blue-50 text-blue-700"
  if (status === 3) return "border-emerald-200 bg-emerald-50 text-emerald-700"
  if (status === 4) return "border-red-200 bg-red-50 text-red-700"
  return "border-slate-200 bg-slate-50 text-slate-600"
}

function statusNote(value: unknown) {
  const status = Number(value)
  if (status === 1) return copy.value.statusNotes.pending
  if (status === 2) return copy.value.statusNotes.generating
  if (status === 3) return copy.value.statusNotes.success
  if (status === 4) return copy.value.statusNotes.failed
  return copy.value.statusNotes.unknown
}

function formatFieldValue(key: string, value: unknown) {
  if (key === "status") return statusLabel(value)
  if (key.endsWith("_at") || key.endsWith("_date")) return formatDate(value)
  if (value === null || value === undefined || value === "") return "-"
  return String(value)
}

async function openRequest(request: JsonRecord | null, open = true) {
  const requestId = ++detailRequestId
  selected.value = request
  detailOpen.value = !!request && open
  detailLoading.value = false
  const id = request ? requestUlid(request) : ""
  if (!id || !open) return
  detailLoading.value = true
  try {
    const detail = await apiClient<JsonRecord>(`/api/pdf-requests/${encodeURIComponent(id)}/detail`)
    if (!isCurrentDetailRequest(requestId, id)) return
    const merged = { ...request, ...detail }
    if (requestUlid(merged) !== id) throw new Error(`PDF request detail response ID does not match ${id}`)
    selected.value = merged
  } catch (err) {
    if (!isCurrentDetailRequest(requestId, id)) return
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.loadFailed))
  } finally {
    if (isCurrentDetailRequest(requestId, id)) detailLoading.value = false
  }
}

function closeDetail() {
  detailRequestId += 1
  detailOpen.value = false
  detailLoading.value = false
}

let listRequestId = 0

async function load(nextPage = page.value) {
  const requestId = ++listRequestId
  loading.value = true
  try {
    const params = new URLSearchParams({ page_size: String(PAGE_SIZE) })

    let cursor = ""

    if (nextPage > lastPage.value) {

      cursor = nextCursor.value

    } else if (nextPage < lastPage.value) {

      cursor = prevCursor.value


    }

    

    if (cursor) params.set("cursor", cursor)


    const data = await apiClient<JsonRecord>(`/api/pdf-requests?${params}`)
    if (requestId !== listRequestId) return
    const list = Array.isArray(data.requests) ? data.requests : []
    const selectedId = selected.value ? requestUlid(selected.value) : ""

    page.value = nextPage
    total.value = Number(data.total || list.length)
    const isBackward = page.value < lastPage.value
    hasMore.value = isBackward ? true : Boolean(data.has_more)
    lastPage.value = page.value
nextCursor.value = String(data.next_cursor || "")
    prevCursor.value = String(data?.prev_cursor || "")

    lastPage.value = nextPage

    requests.value = list.filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item))
    const nextSelected = requests.value.find((item) => requestUlid(item) === selectedId) || requests.value[0] || null
    if (!nextSelected) {
      closeDetail()
      selected.value = null
    } else if (detailOpen.value && requestUlid(nextSelected) === selectedId && selected.value) {
      selected.value = { ...selected.value, ...nextSelected }
    } else {
      if (detailOpen.value) closeDetail()
      selected.value = nextSelected
    }
  } catch (err) {
    if (requestId !== listRequestId) return
    console.error(err)
    requests.value = []
    closeDetail()
    selected.value = null
    hasMore.value = false
    nextCursor.value = ""
    toast.error(apiErrorMessage(err, copy.value.toasts.loadFailed))
  } finally {
    if (requestId === listRequestId) loading.value = false
  }
}

function goPage(nextPage: number) {
  if (nextPage < 1 || nextPage === page.value) return
  if (nextPage > page.value && !hasMore.value) return
  if (Math.abs(nextPage - page.value) !== 1) return
  load(nextPage)
}

async function loadCredentialNames() {
  try {
    const data = await apiClient<JsonRecord>("/api/credentials/definitions")
    const list = Array.isArray(data.definitions) ? data.definitions : []
    credentialNames.value = Object.fromEntries(list
      .filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item))
      .map((item) => [String(item.cred_def_ulid || "").trim(), String(item.name || "").trim()])
      .filter(([id, name]) => id && name))
  } catch (err) {
    console.error(err)
  }
}

function refresh() {
  void load(page.value)
  void loadCredentialNames()
}

onMounted(() => {
  void load(1)
  void loadCredentialNames()
})
</script>

<template>
  <section class="mx-auto flex min-h-screen w-full max-w-[1480px] flex-col gap-5 px-4 py-5 md:gap-6 md:px-8 md:py-8">
    <header class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h1 class="text-3xl font-black tracking-tight md:text-4xl">{{ copy.title }}</h1>
        <p class="mt-2 text-slate-600">{{ copy.subtitle }}</p>
      </div>
      <button class="inline-flex items-center gap-2 rounded-xl border bg-white px-4 py-3 text-sm font-bold shadow-sm disabled:cursor-not-allowed disabled:opacity-50" type="button" :disabled="loading" @click="refresh">
        <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
        {{ copy.refresh }}
      </button>
    </header>

    <section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:rounded-3xl">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 md:p-5">
        <div class="min-w-0">
          <h2 class="text-xl font-black">{{ copy.listTitle }}</h2>
          <p class="mt-1 text-sm text-slate-500">{{ copy.listDescription }}</p>
        </div>
        
      </div>
      <div class="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_180px_150px_110px] gap-5 border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs font-black text-slate-500 xl:grid">
        <span>{{ copy.columns.candidate }}</span>
        <span>{{ copy.columns.certificate }}</span>
        <span>{{ copy.columns.status }}</span>
        <span>{{ copy.columns.createdAt }}</span>
        <span>{{ copy.columns.action }}</span>
      </div>

      <div v-if="loading" class="px-4 py-10 text-center text-slate-500 md:p-12">
        <Loader2 class="mx-auto mb-2 h-6 w-6 animate-spin" />
        {{ copy.loading }}
      </div>
      <div v-else-if="!requests.length" class="px-4 py-10 text-center text-slate-500 md:p-12">{{ copy.empty }}</div>
      <div v-else class="divide-y divide-slate-100">
        <div
          v-for="request in requests"
          :key="requestUlid(request)"
          class="grid gap-4 px-4 py-4 md:grid-cols-2 md:gap-5 md:px-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_180px_150px_110px] xl:items-center"
          :class="detailOpen && requestUlid(selected || {}) === requestUlid(request) ? 'bg-sky-50' : ''"
        >
          <div class="min-w-0">
            <div class="mb-1 text-xs font-bold text-slate-500 xl:hidden">{{ copy.columns.candidate }}</div>
            <div class="break-words text-sm font-bold text-slate-900">{{ candidateName(request) || copy.candidateNameUnavailable }}</div>
          </div>
          <div class="min-w-0">
            <div class="mb-1 text-xs font-bold text-slate-500 xl:hidden">{{ copy.columns.certificate }}</div>
            <div class="break-words text-sm font-bold text-slate-900">{{ credentialName(request) || certificateNumber(request) || copy.certificateNumberUnavailable }}</div>
            <div v-if="credentialName(request)" class="mt-1 break-words text-xs text-slate-500">{{ copy.certificateNumber }}{{ certificateNumber(request) || copy.certificateNumberUnavailable }}</div>
          </div>
          <div class="min-w-0">
            <div class="mb-1 text-xs font-bold text-slate-500 xl:hidden">{{ copy.columns.status }}</div>
            <span class="inline-flex max-w-full truncate rounded-full border px-3 py-1 text-xs font-black" :class="statusBadgeClass(request.status)">
              {{ statusLabel(request.status) }}
            </span>
            <div class="mt-1 text-xs text-slate-500">{{ statusNote(request.status) }}</div>
          </div>
          <div class="min-w-0">
            <div class="mb-1 text-xs font-bold text-slate-500 xl:hidden">{{ copy.columns.createdAt }}</div>
            <div class="text-sm text-slate-600">{{ formatDate(request.created_at) || copy.noCreatedAt }}</div>
          </div>
          <div class="md:col-span-2 xl:col-span-1">
            <button
              class="inline-flex w-full items-center justify-center rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-700 transition hover:underline md:w-auto md:border-0 md:bg-transparent md:px-0 md:py-0"
              type="button"
              @click.stop="openRequest(request)"
            >
              {{ copy.viewDetails }}
            </button>
          </div>
        </div>
      </div>

      <div class="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-4 md:p-5">
        <div class="hidden md:block"></div>
        <div class="flex w-full gap-3 md:w-auto">
          <button
            class="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40 md:flex-none"
            type="button"
            :disabled="page <= 1 || loading"
            @click="goPage(page - 1)"
          >
            <ChevronLeft class="h-4 w-4" />
            {{ copy.prev }}
          </button>
          <button
            class="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40 md:flex-none"
            type="button"
            :disabled="!hasMore || loading"
            @click="goPage(page + 1)"
          >
            {{ copy.next }}
            <ChevronRight class="h-4 w-4" />
          </button>
        </div>
      </div>
    </section>

    <Teleport to="body">
      <div v-if="detailOpen && selected" class="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-0 md:p-6">
        <section v-modal-dialog="closeDetail" class="flex h-full max-h-none w-full max-w-[1120px] flex-col overflow-hidden rounded-none bg-white shadow-2xl md:h-auto md:max-h-[88vh] md:rounded-3xl">
          <div class="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-4 md:px-6 md:py-5">
            <div class="flex min-w-0 items-start gap-3">
              <span class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-700">
                <FileBadge class="h-5 w-5" />
              </span>
              <div class="min-w-0">
              <h2 class="text-xl font-black text-slate-950 md:text-2xl">{{ copy.detailTitle }}</h2>
              </div>
            </div>
            <button
              class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
              type="button"
              :aria-label="copy.close"
              @click="closeDetail"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <div v-if="detailLoading" class="p-12 text-center text-slate-500">
            <Loader2 class="mx-auto mb-2 h-6 w-6 animate-spin" />
            {{ copy.loading }}
          </div>
          <div v-else class="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 md:p-5">
            <div class="grid gap-4 border-b border-slate-200 pb-5 md:grid-cols-2">
              <div>
                <div class="text-xs font-bold text-slate-500">{{ copy.columns.candidate }}</div>
                <div class="mt-1 break-words text-lg font-bold text-slate-950">{{ candidateName(selected) || copy.candidateNameUnavailable }}</div>
              </div>
              <div>
                <div class="text-xs font-bold text-slate-500">{{ copy.columns.certificate }}</div>
                <div class="mt-1 break-words text-lg font-bold text-slate-950">{{ credentialName(selected) || copy.credentialNameUnavailable }}</div>
                <div class="mt-1 break-words text-sm text-slate-600">{{ copy.certificateNumber }}{{ certificateNumber(selected) || copy.certificateNumberUnavailable }}</div>
              </div>
              <div class="md:col-span-2">
                <div class="text-xs font-bold text-slate-500">{{ copy.columns.status }}</div>
                <div class="mt-2 flex flex-wrap items-center gap-3">
                  <span class="inline-flex rounded-full border px-3 py-1 text-xs font-black" :class="statusBadgeClass(selected.status)">{{ statusLabel(selected.status) }}</span>
                  <span class="text-sm text-slate-600">{{ statusNote(selected.status) }}</span>
                </div>
              </div>
            </div>

            <section v-if="Number(selected.status) === 4 || failureReason(selected)" class="border-l-4 border-red-400 bg-red-50 px-4 py-3">
              <h3 class="text-sm font-bold text-red-900">{{ Number(selected.status) === 4 ? copy.failureReason : copy.previousFailureReason }}</h3>
              <p class="mt-1 whitespace-pre-wrap break-words text-sm text-red-800">{{ failureReason(selected) || copy.failureReasonUnavailable }}</p>
            </section>

            <section v-if="Number(selected.max_retries) > 0 || nextScheduledAt(selected)" class="space-y-1 text-sm text-slate-600">
              <p v-if="Number(selected.max_retries) > 0">{{ copy.automaticRetries(Number(selected.retry_count || 0), Number(selected.max_retries)) }}</p>
              <p v-if="nextScheduledAt(selected)">{{ copy.nextScheduledAt }}{{ nextScheduledAt(selected) }}</p>
            </section>

            <section v-if="primaryFields.length || templateFields.length">
              <h3 class="border-b border-slate-200 pb-2 text-sm font-black text-slate-900">{{ copy.certificateDetails }}</h3>
              <dl class="divide-y divide-slate-100">
                <div v-for="field in [...primaryFields, ...templateFields]" :key="field.key" class="grid gap-1 py-3 text-sm md:grid-cols-[180px_minmax(0,1fr)] md:gap-4">
                  <dt class="font-bold text-slate-500">{{ field.label }}</dt>
                  <dd class="min-w-0 whitespace-pre-wrap break-words font-semibold text-slate-900">{{ field.value }}</dd>
                </div>
              </dl>
            </section>
            <details v-if="technicalFields.length || requestUlid(selected)" class="border-t border-slate-200 pt-3">
              <summary class="cursor-pointer text-sm font-bold text-slate-700">{{ copy.technicalDetails }}</summary>
              <dl class="mt-2 divide-y divide-slate-100">
                <div v-if="requestUlid(selected)" class="grid gap-1 py-3 text-sm md:grid-cols-[180px_minmax(0,1fr)] md:gap-4">
                  <dt class="font-bold text-slate-500">{{ copy.fieldLabels.request_ulid }}</dt>
                  <dd class="min-w-0 break-all font-semibold text-slate-700">{{ requestUlid(selected) }}</dd>
                </div>
                <div v-for="field in technicalFields" :key="field.key" class="grid gap-1 py-3 text-sm md:grid-cols-[180px_minmax(0,1fr)] md:gap-4">
                  <dt class="font-bold text-slate-500">{{ field.label }}</dt>
                  <dd class="min-w-0 whitespace-pre-wrap break-all font-semibold text-slate-700">{{ field.value }}</dd>
                </div>
              </dl>
            </details>

          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>
