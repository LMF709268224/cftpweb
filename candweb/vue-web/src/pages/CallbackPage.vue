<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue"
import { useRoute, useRouter } from "vue-router"
import { CheckCircle2, Loader2, ShieldAlert } from "lucide-vue-next"
import { getErrorMessage } from "@/lib/errorCodes"
import { ApiClientError, apiClient } from "@/lib/apiClient"
import { consumePostLoginRedirect, setAuthSession } from "@/lib/authStorage"
import { startGfiLogin } from "@/lib/gfiLogin"
import { useTranslation } from "@/lib/language"

const route = useRoute()
const router = useRouter()
const { t, lang } = useTranslation()
const status = ref<"loading" | "success" | "error">("loading")
const errorMsg = ref("")
const errorCode = ref<number | string>()
const requestId = ref<string>()
const restarting = ref(false)
let redirectTimer: ReturnType<typeof setTimeout> | undefined
let isUnmounted = false

function showError(error: unknown) {
  status.value = "error"
  errorMsg.value = error instanceof ApiClientError ? error.message : getErrorMessage("AUTH_FAILED", lang.value)
  errorCode.value = error instanceof ApiClientError ? error.errorCode : undefined
  requestId.value = error instanceof ApiClientError ? error.requestId : undefined
}

async function restartLogin() {
  if (restarting.value) return
  restarting.value = true
  try {
    // A rejected callback must never be retried with its old authorization code/state.
    // Keep the original destination until a new login actually succeeds.
    await startGfiLogin()
  } catch (error) {
    showError(error)
    restarting.value = false
  }
}

function scheduleRedirect(path: string, delay: number) {
  if (isUnmounted) return

  if (redirectTimer !== undefined) clearTimeout(redirectTimer)
  redirectTimer = setTimeout(() => {
    redirectTimer = undefined
    void router.replace(path)
  }, delay)
}

onBeforeUnmount(() => {
  isUnmounted = true
  if (redirectTimer !== undefined) clearTimeout(redirectTimer)
  redirectTimer = undefined
})

onMounted(async () => {
  const code = String(route.query.code || "")
  const state = String(route.query.state || "")
  const currentLang = lang.value

  if (!code || !state) {
    status.value = "error"
    errorMsg.value = getErrorMessage("INVALID_REQUEST", currentLang)
    return
  }

  try {
    const payload = await apiClient("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ code, state }),
      suppressAuthRedirect: true,
    })
    setAuthSession(payload.user?.name)
    const postLoginRedirect = consumePostLoginRedirect()
    const redirectPath = postLoginRedirect || "/dashboard"
    status.value = "success"
    scheduleRedirect(redirectPath, 1000)
  } catch (err: unknown) {
    showError(err)
  }
})
</script>

<template>
  <div class="candidate-portal app-min-viewport-height app-safe-area-screen flex w-full flex-col items-center justify-center bg-[#edeef2] text-[#1a2233]">
    <div class="mx-4 flex w-full max-w-sm flex-col items-center rounded-[14px] border border-[#002a66]/15 bg-white p-8 text-center">
      <template v-if="status === 'loading'">
        <Loader2 class="h-8 w-8 animate-spin text-[#0957f9]" :stroke-width="1.5" />
        <h2 class="mt-6 text-xl font-semibold text-[#002a66]">{{ t.callbackPage.loadingTitle }}</h2>
        <p class="mt-2 text-sm text-[#525e70]">{{ t.callbackPage.loadingDesc }}</p>
      </template>
      <template v-else-if="status === 'success'">
        <CheckCircle2 class="h-8 w-8 text-[#2f7d4f]" :stroke-width="1.5" />
        <h2 class="mt-6 text-xl font-semibold text-[#002a66]">{{ t.callbackPage.successTitle }}</h2>
        <p class="mt-2 text-sm text-[#525e70]">{{ t.callbackPage.successDesc }}</p>
      </template>
      <template v-else>
        <ShieldAlert class="h-8 w-8 text-[#b3372f]" :stroke-width="1.5" />
        <h2 class="mt-6 text-xl font-semibold text-[#002a66]">{{ t.callbackPage.errorTitle }}</h2>
        <p class="mt-3 w-full rounded-lg border border-[#b3372f]/20 bg-[#fbedeb] p-3 text-sm text-[#b3372f]" role="alert">{{ errorMsg }}</p>
        <p v-if="errorCode" class="mt-3 text-xs text-[#5b6b87]">{{ t.callbackPage.errorCodeLabel }}: {{ errorCode }}</p>
        <p v-if="requestId" class="mt-1 break-all text-xs text-[#5b6b87]">{{ t.callbackPage.requestIdLabel }}: {{ requestId }}</p>
        <button type="button" class="mt-5 rounded-lg bg-[#0957f9] px-5 py-2 text-sm text-white disabled:opacity-50" :disabled="restarting" @click="restartLogin">
          {{ restarting ? t.callbackPage.restarting : t.callbackPage.restartLogin }}
        </button>
        <RouterLink to="/" class="mt-4 text-sm text-[#0957f9]">{{ t.callbackPage.backHome }}</RouterLink>
      </template>
    </div>
  </div>
</template>
