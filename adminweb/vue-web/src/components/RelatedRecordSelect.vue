<script setup lang="ts">
import { apiErrorMessage } from "@/lib/apiErrorMessage"
import { toast } from "@/lib/toast"
import { computed, onBeforeUnmount, ref, watch } from "vue"
import RecordSelect from "./RecordSelect.vue"
import { loadRelatedOptions, type RecordKind, type RecordOption } from "@/lib/recordOptions"
import { useAdminLanguage } from "@/lib/language"

const props = defineProps<{ modelValue: string; kind: RecordKind; label: string; candidateId: string; pipelineId: string }>()
const emit = defineEmits<{ "update:modelValue": [value: string]; change: [] }>()
const { t } = useAdminLanguage()
const options = ref<RecordOption[]>([])
const loading = ref(false)
const error = ref(false)
const disabled = computed(() => !props.candidateId || (props.kind === "stage" && !props.pipelineId))
let request = 0
async function load() {
  const token = ++request
  options.value = []
  error.value = false
  loading.value = !disabled.value
  if (disabled.value) return
  try {
    const rows = await loadRelatedOptions(props.kind, props.candidateId, props.pipelineId)
    if (request === token) options.value = rows
  } catch (err) {
    if (request === token) {
      error.value = true
      toast.error(apiErrorMessage(err, t.value.recordSelect.failed))
    }
  } finally {
    if (request === token) loading.value = false
  }
}
watch(() => [props.kind, props.candidateId, props.pipelineId], load, { immediate: true, flush: "sync" })
onBeforeUnmount(() => { request += 1 })
</script>

<template>
  <RecordSelect :key="`${kind}:${candidateId}:${pipelineId}`" :model-value="modelValue" :label="label" :options="options" :loading="loading" :error="error" :disabled="disabled" :hint="disabled ? (!candidateId ? t.recordSelect.selectCandidate : t.recordSelect.selectCertification) : undefined" @update:model-value="emit('update:modelValue', $event)" @change="emit('change')" @retry="load" />
</template>
