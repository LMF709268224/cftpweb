import { ref } from "vue"
import { toast } from "vue-sonner"
import { apiClient } from "@/lib/apiClient"
import { useTranslation } from "@/lib/language"
import { showRequestError } from "./errorFeedback"
import { CANDIDATE_APPLICATION_STATUS_ENUM_NAMES, statusEnumNameForStatus } from "@/lib/status-labels"

export function canWithdrawApplication(status: unknown) {
  return ["APPLICATION_STATUS_PENDING_UPLOAD", "APPLICATION_STATUS_PENDING", "APPLICATION_STATUS_REUPLOAD", "APPLICATION_STATUS_RESUBMIT"]
    .includes(statusEnumNameForStatus(CANDIDATE_APPLICATION_STATUS_ENUM_NAMES, status as string))
}

export function isWithdrawnApplication(status: unknown) {
  return status === "Withdrawn" || status === "WITHDRAWN"
}

export function useApplicationWithdrawal(refresh: () => Promise<void>) {
  const { t } = useTranslation()
  const target = ref("")
  const busy = ref(false)
  function request(appId: string) { if (!busy.value && appId.trim()) target.value = appId }
  function close() { if (!busy.value) target.value = "" }
  async function confirm() {
    if (!target.value || busy.value) return
    busy.value = true
    try {
      const appId = target.value
      const result = await apiClient(`/api/credentials/applications/${encodeURIComponent(appId)}/withdraw`, { method: "POST" })
      if (result?.app_ulid !== appId || result?.status !== "Withdrawn") toast.error(t.value.credentialsPage.withdrawUnconfirmed, { duration: 20_000, closeButton: true })
      else toast.success(t.value.credentialsPage.withdrawSuccess)
    } catch {
      // apiClient displays the centralized numeric error, including approval races.
    } finally {
      target.value = ""
      try { await refresh() } catch (error) { showRequestError(error, t.value.credentialsPage.withdrawRefreshFailed) }
      busy.value = false
    }
  }
  return { target, busy, request, close, confirm }
}
