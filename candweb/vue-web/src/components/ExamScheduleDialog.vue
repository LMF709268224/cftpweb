<script lang="ts">
export type ExamScheduleURLType = "schd" | "proctorsch"
</script>

<script setup lang="ts">
import { ref, watch } from "vue"
import { Loader2 } from "lucide-vue-next"
import { useBodyScrollLock } from "@/lib/bodyScrollLock"
import { useDialogAccessibility } from "@/lib/dialogAccessibility"
import { useTranslation } from "@/lib/language"

const props = defineProps<{ open: boolean; loading: boolean }>()
const emit = defineEmits<{
  "update:open": [open: boolean]
  confirm: [urlType: ExamScheduleURLType]
}>()
const { t } = useTranslation()
const dialogRef = ref<HTMLElement | null>(null)
const selectedType = ref<ExamScheduleURLType | null>(null)

watch(() => props.open, () => { selectedType.value = null })
useBodyScrollLock(() => props.open)
useDialogAccessibility(() => props.open, dialogRef, close)

function close() {
  if (!props.loading) emit("update:open", false)
}

function confirm() {
  if (selectedType.value && !props.loading) emit("confirm", selectedType.value)
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="app-safe-area-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm" @click.self="close">
      <section ref="dialogRef" role="dialog" aria-modal="true" aria-labelledby="exam-schedule-title" aria-describedby="exam-schedule-description" :aria-busy="loading" tabindex="-1" class="app-dialog-viewport max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <h2 id="exam-schedule-title" class="text-xl font-bold text-foreground">{{ t.examsPage.scheduleModeTitle }}</h2>
        <p id="exam-schedule-description" class="mt-2 text-sm text-muted-foreground">{{ t.examsPage.scheduleModeDescription }}</p>
        <form class="mt-5" @submit.prevent="confirm">
          <fieldset :disabled="loading" class="space-y-3">
            <legend class="sr-only">{{ t.examsPage.scheduleModeTitle }}</legend>
            <label class="flex cursor-pointer items-center gap-3 rounded-xl border p-4 focus-within:ring-2 focus-within:ring-primary" :class="selectedType === 'proctorsch' ? 'border-primary bg-primary/5' : 'border-slate-200'">
              <input v-model="selectedType" type="radio" name="exam-schedule-mode" value="proctorsch" class="h-4 w-4 accent-primary" />
              <span class="font-medium text-foreground">{{ t.examsPage.scheduleOnline }}</span>
            </label>
            <label class="flex cursor-pointer items-center gap-3 rounded-xl border p-4 focus-within:ring-2 focus-within:ring-primary" :class="selectedType === 'schd' ? 'border-primary bg-primary/5' : 'border-slate-200'">
              <input v-model="selectedType" type="radio" name="exam-schedule-mode" value="schd" class="h-4 w-4 accent-primary" />
              <span class="font-medium text-foreground">{{ t.examsPage.scheduleOffline }}</span>
            </label>
          </fieldset>
          <div class="mt-6 flex flex-wrap justify-end gap-3">
            <button type="button" class="btn btn-outline" :disabled="loading" @click="close">{{ t.common.cancel }}</button>
            <button type="submit" class="btn btn-primary" :disabled="!selectedType || loading">
              <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
              {{ loading ? t.common.loading : t.examsPage.scheduleContinue }}
            </button>
          </div>
        </form>
      </section>
    </div>
  </Teleport>
</template>
