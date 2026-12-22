import { expect, test } from "@playwright/test"
import { ApiClientError } from "../src/lib/apiClient"
import { ApiErrorCodes } from "../src/lib/apiErrorCodes.generated"
import { localizeApiErrorMessage } from "../src/lib/errorCodes"
import { isInProgressStagePurchaseConflict, reportsInProgressStagePurchase } from "../src/lib/stageOrderRecovery"

test("stage order recovery uses the numeric cause independently of message language", () => {
  for (const message of ["已有进行中的阶段订单", "An existing stage order must be completed"]) {
    const error = new ApiClientError(message, { errorCode: ApiErrorCodes.GMALL_STAGE_ORDER_IN_PROGRESS, status: 409 })
    expect(isInProgressStagePurchaseConflict(error)).toBe(true)
    expect(reportsInProgressStagePurchase(error)).toBe(true)
  }
  const unrelated = new ApiClientError("candidate has an in-progress stage purchase", { errorCode: ApiErrorCodes.PRECONDITION_FAILED, status: 409 })
  expect(isInProgressStagePurchaseConflict(unrelated)).toBe(false)
  expect(reportsInProgressStagePurchase(unrelated)).toBe(false)
})

test("API messages require numeric errors and a nonempty localized message", () => {
  expect(localizeApiErrorMessage(120800, "账号名称包含不允许的字符。", "zh")).toBe("账号名称包含不允许的字符。")
  expect(localizeApiErrorMessage("PROFILE_UPDATE_FAILED", "private upstream reason", "zh")).toBe("服务器返回了无效的错误信息，请联系支持人员。")
  expect(localizeApiErrorMessage(120800, "", "en")).toBe("The server returned an invalid error response. Please contact support.")
})
