<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue"
import { apiClient } from "@/lib/apiClient"
import { materialConstraints } from "@/lib/credentialMaterials"
import { useTranslation } from "@/lib/language"

const props = defineProps<{ applicationId: string; constraints: unknown; refreshKey?: string }>()
const emit = defineEmits<{ loaded: [usages: string[]] }>()
const { t } = useTranslation()
const loading = ref(false)
const failed = ref(false)
const files = ref<any[] | null>(null)
const constraints = computed(() => materialConstraints(props.constraints))
let requestId = 0

function fileURL(value: unknown) {
  if (typeof value !== "string") return ""
  try {
    const url = new URL(value)
    return ["https:", "http:"].includes(url.protocol) ? url.href : ""
  } catch { return "" }
}

async function load() {
  const current = ++requestId
  files.value = null
  failed.value = false
  emit("loaded", [])
  if (!props.applicationId) return
  loading.value = true
  try {
    const result = await apiClient(`/api/credentials/applications/${encodeURIComponent(props.applicationId)}`, { suppressErrorToast: true })
    if (current !== requestId) return
    if (!Array.isArray(result?.files) || result.files.some((file: any) => !file || typeof file.file_name !== "string" || typeof file.file_usage !== "string")) {
      throw new Error("Incomplete application files")
    }
    files.value = result.files
    emit("loaded", result.files.map((file: any) => file.file_usage))
  } catch {
    if (current === requestId) failed.value = true
  } finally {
    if (current === requestId) loading.value = false
  }
}
watch(() => [props.applicationId, props.refreshKey], load, { immediate: true })
onBeforeUnmount(() => { requestId += 1 })
</script>

<template>
  <section data-testid="saved-credential-materials" class="min-w-0 space-y-3">
    <h4 class="text-sm font-semibold">{{ t.credentialsPage.savedMaterials }}</h4>
    <p v-if="loading" role="status" class="text-sm text-muted-foreground">{{ t.common.loading }}</p>
    <div v-else-if="failed" role="alert" class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      {{ t.credentialsPage.detailsLoadFailed }}
      <button type="button" class="ml-2 text-primary underline" @click="load">{{ t.credentialsPage.retry }}</button>
    </div>
    <template v-else-if="files !== null">
      <p class="text-xs text-muted-foreground">{{ t.credentialsPage.savedMaterialsHint }}</p>
      <div class="overflow-x-auto rounded-lg border border-border bg-white">
        <table class="w-full table-fixed text-left text-sm">
          <thead class="bg-slate-50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" class="w-10 p-2">{{ t.credentialsPage.materialNumber }}</th>
              <th scope="col" class="w-[28%] p-2">{{ t.credentialsPage.materialCategory }}</th>
              <th scope="col" class="p-2">{{ t.credentialsPage.materialFile }}</th>
              <th scope="col" class="w-24 p-2">{{ t.credentialsPage.actionsColumn }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            <tr v-for="(file, index) in files" :key="index" class="align-top">
              <td class="p-2">{{ index + 1 }}</td>
              <td class="break-words p-2">{{ constraints?.find(item => item.name === file.file_usage)?.display_name ?? t.credentialsPage.materialCategoryUnavailable }}</td>
              <td class="break-all p-2">{{ file.file_name }}</td>
              <td class="p-2"><a v-if="fileURL(file.view_url)" :href="fileURL(file.view_url)" target="_blank" rel="noopener noreferrer" :download="file.file_name" class="text-primary">{{ t.credentialsPage.downloadFile }}</a>
                <span v-else class="text-xs text-amber-800">{{ t.credentialsPage.fileLinkUnavailable }}</span></td>
            </tr>
            <tr v-if="files.length === 0"><td colspan="4" class="p-4 text-center text-muted-foreground">{{ t.credentialsPage.noUploadedFiles }}</td></tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>
