<script setup lang="ts">
import { computed, ref, useId } from "vue"
import { useAdminLanguage } from "@/lib/language"
import type { RecordOption } from "@/lib/recordOptions"

const props = defineProps<{
  modelValue: string
  label: string
  options: RecordOption[]
  loading?: boolean
  error?: boolean
  disabled?: boolean
  hint?: string
}>()
const emit = defineEmits<{ "update:modelValue": [value: string]; change: []; retry: [] }>()
const { t } = useAdminLanguage()
const copy = computed(() => t.value.recordSelect)
const id = useId()
const keyword = ref("")
const status = ref("")
function statusLabel(value: string | null) {
  if (!value) return copy.value.statusUnavailable
  return (copy.value.statuses as Record<string, string>)[value] ?? value
}
function optionLabel(option: RecordOption) {
  return [
    option.name ?? copy.value.nameUnavailable,
    ...(option.version === undefined ? [] : [option.version === null ? copy.value.versionUnavailable : `v${option.version}`]),
    statusLabel(option.status),
    ...(option.date ? [option.date] : []),
  ].join(" · ")
}
const statuses = computed(() => [...new Set(props.options.map(option => option.status).filter((value): value is string => !!value))])
const visible = computed(() => props.options.filter(option =>
  (option.id === props.modelValue) || ((!status.value || option.status === status.value) && optionLabel(option).toLocaleLowerCase().includes(keyword.value.trim().toLocaleLowerCase())),
))
const duplicateLabels = computed(() => {
  const counts = new Map<string, number>()
  for (const option of props.options) counts.set(optionLabel(option), (counts.get(optionLabel(option)) ?? 0) + 1)
  return counts
})
function select(value: string) {
  emit("update:modelValue", value)
  emit("change")
}
</script>

<template>
  <div class="grid gap-2 text-sm font-bold" data-testid="record-select">
    <label :for="id">{{ label }}</label>
    <select :id="id" :value="modelValue" :disabled="disabled || loading || error" class="h-11 min-w-0 w-full rounded-xl border border-slate-200 bg-white px-3 font-normal disabled:bg-slate-50" @change="select(($event.target as HTMLSelectElement).value)">
      <option value="">{{ hint || copy.allRecords }}</option>
      <option v-for="option in visible" :key="option.id" :value="option.id">{{ optionLabel(option) }}{{ (duplicateLabels.get(optionLabel(option)) ?? 0) > 1 ? ` · ${option.id}` : '' }}</option>
    </select>
    <details v-if="!disabled && !loading && !error && options.length" class="text-xs font-normal text-slate-500">
      <summary class="cursor-pointer">{{ copy.narrow }}</summary>
      <div class="mt-2 grid gap-2">
        <input v-model="keyword" :aria-label="`${label} — ${copy.searchName}`" :placeholder="copy.searchName" class="h-9 w-full rounded-lg border border-slate-200 px-2" />
        <select v-model="status" :aria-label="`${label} — ${copy.status}`" class="h-9 rounded-lg border border-slate-200 bg-white px-2" @change="select('')">
          <option value="">{{ copy.allStatuses }}</option>
          <option v-for="value in statuses" :key="value" :value="value">{{ statusLabel(value) }}</option>
        </select>
      </div>
    </details>
    <p v-if="loading" role="status" class="text-xs font-normal text-slate-500">{{ copy.loading }}</p>
    <p v-else-if="error" role="alert" class="text-xs font-normal text-red-700">{{ copy.failed }} <button type="button" class="underline" @click="emit('retry')">{{ copy.retry }}</button></p>
    <p v-else-if="!disabled && !options.length" role="status" class="text-xs font-normal text-slate-500">{{ copy.empty }}</p>
  </div>
</template>
