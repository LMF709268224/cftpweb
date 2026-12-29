export type ExamScheduleURLType = "schd" | "proctorsch"
export type ExamBookingURLType = ExamScheduleURLType | "reschd" | "proctorresch" | "cancel"

export function allowedExamScheduleTypes(mode: unknown): ExamScheduleURLType[] | null {
  switch (mode) {
    case 0: return []
    case 1: return ["proctorsch"]
    case 2: return ["schd"]
    case 3: return ["proctorsch", "schd"]
    default: return null
  }
}

export function bookedExamMode(exam: { delivery_mode?: unknown; last_termurl_type?: unknown }): "online" | "offline" | null {
  if (exam.delivery_mode === "Proctor") return "online"
  if (exam.delivery_mode === "BrickAndMortar") return "offline"
  // Only an empty delivery_mode permits the explicitly agreed callback fallback.
  if (exam.delivery_mode !== "") return null
  if (["proctorsch", "proctorresch"].includes(String(exam.last_termurl_type))) return "online"
  if (["schd", "reschd"].includes(String(exam.last_termurl_type))) return "offline"
  return null
}

export function examRescheduleType(exam: { delivery_mode?: unknown; last_termurl_type?: unknown }): "reschd" | "proctorresch" | null {
  const mode = bookedExamMode(exam)
  return mode === "online" ? "proctorresch" : mode === "offline" ? "reschd" : null
}

export function canRequestExamBooking(exam: { exam_delivery_mode?: unknown; delivery_mode?: unknown; last_termurl_type?: unknown }, type: ExamBookingURLType, canSchedule: boolean, canManage: boolean) {
  if (type === "schd" || type === "proctorsch") return canSchedule && allowedExamScheduleTypes(exam.exam_delivery_mode)?.includes(type) === true
  if (type === "cancel") return canManage
  return canManage && examRescheduleType(exam) === type
}
