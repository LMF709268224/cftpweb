<script setup lang="ts">
import { ref } from "vue"
import { useTranslation } from "@/lib/language"
import { useBodyScrollLock } from "@/lib/bodyScrollLock"
import { useDialogAccessibility } from "@/lib/dialogAccessibility"
const props = defineProps<{ open: boolean; busy: boolean }>()
const emit = defineEmits<{ close: []; confirm: [] }>()
const { t } = useTranslation()
const dialog = ref<HTMLElement | null>(null)
function close() { if (!props.busy) emit("close") }
useBodyScrollLock(() => props.open)
useDialogAccessibility(() => props.open, dialog, close)
</script>
<template>
  <Teleport to="body">
    <div v-if="open" class="app-safe-area-overlay fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 p-4" @click.self="close">
      <section ref="dialog" role="dialog" aria-modal="true" aria-labelledby="withdraw-title" aria-describedby="withdraw-warning" tabindex="-1" class="app-dialog-viewport w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
        <h2 id="withdraw-title" class="text-lg font-bold">{{ t.credentialsPage.withdrawTitle }}</h2>
        <p id="withdraw-warning" class="mt-4 text-sm leading-7 text-slate-700">{{ t.credentialsPage.withdrawWarning }}</p>
        <div class="mt-6 flex justify-end gap-3">
          <button type="button" class="btn btn-outline" :disabled="busy" @click="close">{{ t.common.cancel }}</button>
          <button type="button" class="btn btn-primary" :disabled="busy" @click="emit('confirm')">{{ busy ? t.common.loading : t.credentialsPage.confirmWithdraw }}</button>
        </div>
      </section>
    </div>
  </Teleport>
</template>
