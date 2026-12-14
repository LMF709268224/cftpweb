<script setup lang="ts">
import { computed, ref } from "vue"
import { Download, Eye, Loader2, RefreshCw, Trash2 } from "lucide-vue-next"
import { useTranslation } from "@/lib/language"
import { getFileConstraintInfo } from "@/lib/fileConstraints"
import { materialConstraints, materialPreviewSupported, type MaterialConstraint } from "@/lib/credentialMaterials"

type UploadedFile = { name: string; ext: string; previewUrl: string }
const props = withDefaults(defineProps<{
  constraints: unknown
  files: Record<string, UploadedFile>
  inputPrefix: string
  uploading: string
  disabled: boolean
  editable?: boolean
}>(), { editable: true })
const emit = defineEmits<{
  upload: [constraint: MaterialConstraint, file: File]
  remove: [usage: string]
}>()
const { t } = useTranslation()
const selectedUsage = ref("")
const constraints = computed(() => materialConstraints(props.constraints))
const selected = computed(() => constraints.value?.find((item) => item.name === selectedUsage.value))
const rows = computed(() => Object.entries(props.files).map(([usage, file]) => ({ usage, file })))
const busy = computed(() => props.disabled || Boolean(props.uploading))

function chooseFile(usage: string) {
  if (busy.value || props.editable === false) return
  document.getElementById(`${props.inputPrefix}${usage}`)?.click()
}

function onChange(event: Event, constraint: MaterialConstraint) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (file && !busy.value && props.editable !== false) emit("upload", constraint, file)
}

function formatHint(constraint: MaterialConstraint) {
  const info = getFileConstraintInfo(constraint.type)
  return t.value.credentialsPage.supportedFormats.replace("{{exts}}", info.extLabel).replace("{{limit}}", info.maxLabel)
}

function uploadSuccess(fileName: string) {
  return t.value.credentialsPage.uploadSuccess.replace("{{fileName}}", fileName)
}
</script>

<template>
  <section data-testid="credential-material-table" class="min-w-0 space-y-4">
    <h4 class="text-sm font-semibold">{{ t.credentialsPage.supportingDocuments }}</h4>
    <p v-if="constraints === null" role="alert" class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      {{ t.credentialsPage.materialRequirementsUnavailable }}
    </p>
    <template v-else>
      <ul class="flex flex-wrap gap-2 text-xs">
        <li v-for="constraint in constraints" :key="constraint.name" class="rounded-md border border-border bg-white px-2 py-1">
          {{ constraint.display_name }} · {{ constraint.is_required ? t.credentialsPage.materialRequired : t.credentialsPage.materialOptional }}
        </li>
      </ul>
      <p v-if="editable !== false" class="text-xs text-muted-foreground">{{ t.credentialsPage.materialSessionHint }}</p>
      <input v-for="constraint in constraints" :id="`${inputPrefix}${constraint.name}`" :key="constraint.name" type="file" class="hidden"
        :disabled="busy || editable === false" :accept="getFileConstraintInfo(constraint.type).acceptStr" @change="onChange($event, constraint)" />
    </template>
    <div class="overflow-x-auto rounded-lg border border-border bg-white">
      <table class="w-full table-fixed text-left text-sm">
        <thead class="bg-slate-50 text-xs text-muted-foreground">
          <tr>
            <th scope="col" class="w-10 p-2">{{ t.credentialsPage.materialNumber }}</th>
            <th scope="col" class="w-[28%] p-2">{{ t.credentialsPage.materialCategory }}</th>
            <th scope="col" class="p-2">{{ t.credentialsPage.materialFile }}</th>
            <th scope="col" class="w-24 p-2 sm:w-44">{{ t.credentialsPage.actionsColumn }}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-border">
          <tr v-for="(row, index) in rows" :key="row.usage" :data-material-usage="row.usage" class="align-top">
            <td class="p-2">{{ index + 1 }}</td>
            <td class="break-words p-2">{{ constraints?.find(item => item.name === row.usage)?.display_name ?? t.credentialsPage.materialCategoryUnavailable }}</td>
            <td class="break-all p-2">
              <span class="font-medium">{{ row.file.name }}</span>
              <p class="mt-1 text-xs text-emerald-700">{{ uploadSuccess(row.file.name) }}</p>
            </td>
            <td class="p-2">
              <div class="flex flex-wrap gap-2">
                <a v-if="materialPreviewSupported(row.file.ext)" :href="row.file.previewUrl" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-xs text-primary">
                  <Eye class="h-3.5 w-3.5" />{{ t.credentialsPage.previewFile }}
                </a>
                <a v-else :href="row.file.previewUrl" :download="row.file.name" class="inline-flex items-center gap-1 text-xs text-primary">
                  <Download class="h-3.5 w-3.5" />{{ t.credentialsPage.downloadFile }}
                </a>
                <template v-if="editable !== false">
                  <button type="button" :disabled="busy || constraints === null" class="inline-flex items-center gap-1 text-xs text-primary disabled:opacity-50" @click="chooseFile(row.usage)">
                    <RefreshCw class="h-3.5 w-3.5" />{{ t.credentialsPage.replaceFile }}
                  </button>
                  <button type="button" :disabled="busy" class="inline-flex items-center gap-1 text-xs text-red-700 disabled:opacity-50" @click="emit('remove', row.usage)">
                    <Trash2 class="h-3.5 w-3.5" />{{ t.credentialsPage.removeFile }}
                  </button>
                </template>
              </div>
            </td>
          </tr>
          <tr v-if="editable !== false && constraints !== null" class="align-top bg-slate-50/50">
            <td class="p-2">{{ rows.length + 1 }}</td>
            <td class="p-2">
              <select v-model="selectedUsage" :aria-label="t.credentialsPage.materialCategory" :disabled="busy" class="w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-xs">
                <option value="" disabled>{{ t.credentialsPage.selectMaterialCategory }}</option>
                <option v-for="constraint in constraints" :key="constraint.name" :value="constraint.name" :disabled="Boolean(files[constraint.name])">
                  {{ constraint.display_name }} · {{ constraint.is_required ? t.credentialsPage.materialRequired : t.credentialsPage.materialOptional }}
                </option>
              </select>
            </td>
            <td colspan="2" class="p-2">
              <button type="button" class="btn btn-outline h-9 px-2 text-xs" :disabled="busy || !selected || Boolean(files[selectedUsage])" @click="chooseFile(selectedUsage)">
                <Loader2 v-if="uploading" class="h-4 w-4 animate-spin" />{{ t.credentialsPage.chooseFile }}
              </button>
              <p v-if="selected" class="mt-2 text-xs text-muted-foreground">{{ formatHint(selected) }}</p>
            </td>
          </tr>
          <tr v-else-if="!rows.length && constraints !== null"><td colspan="4" class="p-4 text-center text-muted-foreground">{{ t.credentialsPage.noFileChosen }}</td></tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
