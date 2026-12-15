<script setup lang="ts">
import { apiErrorMessage } from "@/lib/apiErrorMessage"
import { toast } from "@/lib/toast"
import { computed, onBeforeUnmount, ref, useId, watch } from "vue"
import { Loader2, X } from "lucide-vue-next"
import { apiClient } from "@/lib/apiClient"
import { candidateNames, isCandidateOption, type CandidateOption, type CandidateSelection } from "@/lib/candidateSearch"
import { useAdminLanguage } from "@/lib/language"

const props = defineProps<{ modelValue: CandidateSelection | null }>()
const emit = defineEmits<{
  "update:modelValue": [value: CandidateSelection | null]
  change: []
  submit: []
}>()
const { t } = useAdminLanguage()
const copy = computed(() => t.value.candidateSearch)
const inputID = useId()
const query = ref("")
const selected = ref<CandidateSelection | null>(props.modelValue)
const directID = computed(() => /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(query.value.trim()) ? query.value.trim() : "")
const items = ref<CandidateOption[]>([])
const loading = ref(false)
const hasMore = ref(false)
const searched = ref(false)
const error = ref(false)
const chooseRequired = ref(false)
const expanded = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let requestID = 0
let pending: Promise<boolean> | null = null
let completedQuery: string | null = null

function invalidate() {
  clearTimeout(timer)
  requestID += 1
  pending = null
  loading.value = false
  items.value = []
  hasMore.value = false
  searched.value = false
  error.value = false
  chooseRequired.value = false
  completedQuery = null
}

watch(() => props.modelValue, (value) => {
  selected.value = value
  if (value) {
    invalidate()
    query.value = "input_type" in value ? value.candidate_ulid : [candidateNames(value), value.email].filter(Boolean).join(" — ")
    expanded.value = false
  }
}, { immediate: true })

function onInput(value: string) {
  invalidate()
  selected.value = null
  query.value = value
  expanded.value = true
  if (value.trim() && !directID.value) timer = setTimeout(() => { void lookup() }, 250)
}

async function lookup(): Promise<boolean> {
  clearTimeout(timer)
  if (pending) return pending
  const keyword = query.value.trim()
  if (!keyword) return false
  if (completedQuery === keyword && !error.value) return true
  const token = ++requestID
  loading.value = true
  error.value = false
  expanded.value = true
  pending = (async () => {
    try {
      const data = await apiClient<{ candidates: unknown; has_more: unknown }>(`/api/user/search?q=${encodeURIComponent(keyword)}`)
      if (token !== requestID) return false
      if (!data || !Array.isArray(data.candidates) || !data.candidates.every(isCandidateOption) || typeof data.has_more !== "boolean") {
        throw new Error("Incomplete candidate search response")
      }
      items.value = data.candidates
      hasMore.value = data.has_more
      searched.value = true
      completedQuery = keyword
      return true
    } catch (err) {
      if (token === requestID) {
        error.value = true
        toast.error(apiErrorMessage(err, copy.value.failed))
        items.value = []
        searched.value = false
      }
      return false
    } finally {
      if (token === requestID) {
        loading.value = false
        pending = null
      }
    }
  })()
  return pending
}

function select(candidate: CandidateSelection, notify = true) {
  invalidate()
  selected.value = candidate
  expanded.value = false
  emit("update:modelValue", candidate)
  if (notify) emit("change")
}

function clear() {
  invalidate()
  selected.value = null
  query.value = ""
  expanded.value = false
  emit("update:modelValue", null)
  emit("change")
}

// Used by every parent search action: unresolved input must never become an unfiltered query.
async function resolve(): Promise<boolean> {
  if (selected.value) return true
  if (!query.value.trim()) {
    emit("update:modelValue", null)
    return true
  }
  if (directID.value) {
    select({ candidate_ulid: directID.value, input_type: "id" }, false)
    return true
  }
  if (!await lookup()) return false
  if (items.value.length === 1 && !hasMore.value) {
    select(items.value[0]!, false)
    return true
  }
  chooseRequired.value = items.value.length > 0
  return false
}

defineExpose({ resolve })
onBeforeUnmount(invalidate)
</script>

<template>
  <div class="relative grid gap-2 text-sm font-bold" data-testid="candidate-search">
    <label :for="inputID">{{ copy.label }}</label>
    <div class="relative">
      <input :id="inputID" :value="query" class="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 pr-10 font-normal" :placeholder="copy.placeholder" autocomplete="off" :aria-expanded="expanded" :aria-controls="`${inputID}-results`" :aria-busy="loading" @input="onInput(($event.target as HTMLInputElement).value)" @keydown.enter.prevent.stop="emit('submit')" @keydown.esc="expanded = false" @focus="expanded = !modelValue && !!query.trim()" />
      <button v-if="query || modelValue" type="button" class="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-slate-500 hover:bg-slate-100" :aria-label="copy.clear" @click="clear"><X class="h-4 w-4" /></button>
    </div>
    <div v-if="expanded && query.trim()" :id="`${inputID}-results`" class="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 min-w-[260px] overflow-auto rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
      <button v-if="directID" type="button" class="w-full rounded-lg p-2 text-left text-blue-700 hover:bg-blue-50" @click="select({ candidate_ulid: directID, input_type: 'id' })">{{ copy.useID }}</button>
      <p v-else-if="loading" role="status" class="flex items-center gap-2 p-2 text-slate-500"><Loader2 class="h-4 w-4 animate-spin" />{{ copy.loading }}</p>
      <div v-else-if="error" role="alert" class="p-2 text-red-700">{{ copy.failed }} <button type="button" class="underline" @click="lookup">{{ copy.retry }}</button></div>
      <template v-else-if="searched">
        <p v-if="!items.length" role="status" class="p-2 text-slate-500">{{ copy.noMatches }}</p>
        <p v-if="chooseRequired" role="status" class="p-2 text-slate-600">{{ copy.choose }}</p>
        <button v-for="item in items" :key="item.candidate_ulid" type="button" class="block w-full rounded-lg px-3 py-2 text-left hover:bg-blue-50 focus:bg-blue-50" data-testid="candidate-search-option" @click="select(item)">
          <span class="block break-words">{{ candidateNames(item) || copy.nameUnavailable }}</span>
          <span class="block break-all text-xs font-normal text-slate-600">{{ item.email || copy.emailUnavailable }}</span>
          <span class="block break-all text-xs font-normal text-slate-400">{{ item.candidate_ulid }}</span>
        </button>
        <p v-if="hasMore" role="status" class="p-2 text-slate-500">{{ copy.refine }}</p>
      </template>
    </div>
  </div>
</template>
