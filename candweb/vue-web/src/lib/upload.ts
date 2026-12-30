import { detailError } from "./errorFeedback"

export const UPLOAD_TIMEOUT_MS = 30000

export async function sha256Hex(file: File) {
  const buffer = await file.arrayBuffer()
  const hash = await crypto.subtle.digest("SHA-256", buffer)
  return Array.from(new Uint8Array(hash)).map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

export async function uploadWithTimeout(url: string, init: RequestInit) {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS)
  try {
    let response: Response
    try {
      response = await fetch(url, { ...init, signal: controller.signal })
    } catch {
      throw detailError(controller.signal.aborted ? "uploadTimeout" : "uploadNetworkFailed")
    }
    if (!response.ok) {
      const error = detailError("uploadHTTPFailed")
      error.message = error.message.replace("{{status}}", String(response.status))
      throw error
    }
    return response
  } finally {
    window.clearTimeout(timeoutId)
  }
}
