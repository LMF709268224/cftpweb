import { ApiErrorCodes } from "./apiErrorCodes.generated"
import { ApiClientError, apiClient } from "./apiClient"

export type InProgressStageOrder = {
  stageOrderId: string
  orderStatus: string
  paymentStatus: string
}

const inProgressStageOrderStatuses = new Set([
  "WAIT_EXEMPTION_SELECTION",
  "WAIT_STAGE_PAYMENT",
  "WAIT_PAYMENT",
  "PENDING",
  "PENDING_PAYMENT",
])

export function isInProgressStagePurchaseConflict(error: unknown) {
  if (!(error instanceof ApiClientError)) return false
  return error.errorCode === ApiErrorCodes.GMALL_STAGE_ORDER_IN_PROGRESS
}

export function reportsInProgressStagePurchase(error: unknown) {
  if (!(error instanceof ApiClientError)) return false
  return error.errorCode === ApiErrorCodes.GMALL_STAGE_ORDER_IN_PROGRESS
}

export async function findInProgressStageOrder(): Promise<InProgressStageOrder | null> {
  const params = new URLSearchParams({
    biz_type: "STAGE_PAYMENT",
    page_size: "50",
  })
  const response = await apiClient(`/api/orders?${params.toString()}`, {
    suppressErrorToast: true,
  })
  const orders = Array.isArray(response?.orders) ? response.orders : []

  for (const order of orders) {
    const bizType = String(order?.biz_type || "").trim().toUpperCase()
    const orderStatus = String(order?.order_status || "").trim().toUpperCase()
    const paymentStatus = String(order?.payment_status || "").trim().toUpperCase()
    const stageOrderId = String(order?.biz_ref_ulid || "").trim()
    if (bizType !== "STAGE_PAYMENT" || !stageOrderId || paymentStatus === "PAID" || !inProgressStageOrderStatuses.has(orderStatus)) {
      continue
    }
    return {
      stageOrderId,
      orderStatus,
      paymentStatus,
    }
  }

  return null
}
