import { apiClient } from "@/lib/apiClient"
import { rememberPostLoginRedirect } from "@/lib/authStorage"
import { detailError } from "./errorFeedback"

export async function startGfiLogin(postLoginRedirect?: string) {
  if (postLoginRedirect) rememberPostLoginRedirect(postLoginRedirect)

  const callbackUrl = encodeURIComponent(`${window.location.origin}/callback`)
  const response = await apiClient(`/api/auth/login-url?callback=${callbackUrl}`, {
    cache: "no-store",
    timeoutMs: 10000,
    suppressErrorToast: true,
    suppressAuthRedirect: true,
  })

  if (!response?.url) throw detailError("loginURLMissing")
  window.location.assign(response.url)
}
