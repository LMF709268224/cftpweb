import { apiClient } from "./apiClient"
import type { JsonRecord } from "./display"

export type RecordKind = "pipeline" | "stage" | "order" | "exam"
export type RecordOption = {
  id: string
  name: string | null
  status: string | null
  version?: number | null
  date?: string
}

export function requiredText(record: JsonRecord, key: string): string {
  const value = record[key]
  if (typeof value !== "string" || !value.trim()) throw new Error(`Missing ${key}`)
  return value.trim()
}

function text(record: JsonRecord, key: string): string | null {
  return typeof record[key] === "string" && record[key].trim() ? record[key].trim() : null
}

function record(value: unknown): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid record")
  return value as JsonRecord
}

// These BFF list endpoints return explicit pagination metadata and arrays, including empty pages.
export async function completeRecordList(endpoint: string, key: string, cursorKey = "cursor"): Promise<JsonRecord[]> {
  const result: JsonRecord[] = []
  const cursors = new Set<string>()
  let cursor = ""
  for (;;) {
    const url = new URL(endpoint, window.location.origin)
    url.searchParams.set("page_size", "100")
    if (cursor) url.searchParams.set(cursorKey, cursor)
    const data = await apiClient<JsonRecord>(`${url.pathname}${url.search}`)
    if (!Array.isArray(data[key]) || typeof data.has_more !== "boolean" || typeof data.next_cursor !== "string") {
      throw new Error("Incomplete record list")
    }
    result.push(...data[key].map(record))
    if (!data.has_more) {
      if (data.next_cursor) throw new Error("Inconsistent record pagination")
      return result
    }
    cursor = data.next_cursor
    if (!cursor || cursors.has(cursor)) throw new Error("Record pagination did not advance")
    cursors.add(cursor)
  }
}

export async function loadCertificationCatalog() {
  // GCC's existing HTTP contract uses page_token, unlike runtime list endpoints.
  return completeRecordList("/api/pipelines", "pipelines", "page_token")
}

export function certificationOption(item: JsonRecord): RecordOption {
  return {
    id: requiredText(item, "pipeline_ulid"),
    name: text(item, "name"),
    status: text(item, "status"),
    version: typeof item.version === "number" && Number.isInteger(item.version) ? item.version : null,
  }
}

function runtimeStatus(value: unknown, kind: "pipeline" | "stage"): string | null {
  const names = kind === "pipeline"
    ? ["UNSPECIFIED", "RUNNING", "WAIT_FINAL_ELIG", "COMPLETED", "ISSUING_CERT", "CANCELLED"]
    : ["UNSPECIFIED", "WAIT_CANDIDATE", "RUNNING", "COMPLETED"]
  if (typeof value !== "number" || !Number.isInteger(value) || value === 0) return null
  return names[value] ?? null
}

async function configuration(id: string) {
  const data = await apiClient<JsonRecord>(`/api/pipelines/${encodeURIComponent(id)}`)
  if (requiredText(data, "pipeline_ulid") !== id) throw new Error("Certification configuration mismatch")
  return data
}

export async function loadRelatedOptions(kind: RecordKind, candidateId: string, pipelineId: string): Promise<RecordOption[]> {
  if (!candidateId) throw new Error("Candidate required")
  if (kind === "stage") {
    if (!pipelineId) throw new Error("Certification required")
    const [stages, detail] = await Promise.all([
      completeRecordList(`/api/prog/stages?pipeline_ulid=${encodeURIComponent(pipelineId)}`, "stages"),
      apiClient<JsonRecord>(`/api/prog/pipelines/${encodeURIComponent(pipelineId)}`),
    ])
    const pipeline = record(detail.pipeline)
    if (requiredText(pipeline, "pipeline_ulid") !== pipelineId || requiredText(pipeline, "candidate_ulid") !== candidateId) {
      throw new Error("Certification ownership mismatch")
    }
    const config = await configuration(requiredText(pipeline, "pipeline_cc_ulid"))
    if (!Array.isArray(config.stages)) throw new Error("Missing certification stages")
    const names = new Map(config.stages.map(record).map(stage => [requiredText(stage, "stage_ulid"), text(stage, "name")]))
    return stages.map(stage => {
      if (requiredText(stage, "pipeline_ulid") !== pipelineId) throw new Error("Stage ownership mismatch")
      return {
        id: requiredText(stage, "stage_ulid"),
        name: names.get(requiredText(stage, "stage_cc_ulid")) ?? null,
        status: runtimeStatus(stage.status, "stage"),
      }
    })
  }
  const endpoints = {
    pipeline: ["/api/prog/pipelines", "pipelines"],
    order: ["/api/mall/orders", "items"],
    exam: ["/api/exams", "exams"],
  } as const
  const [path, key] = endpoints[kind]
  const rows = await completeRecordList(`${path}?candidate_ulid=${encodeURIComponent(candidateId)}`, key)
  // ExamInfo does not return candidate_ulid; its list endpoint applies candidate_ulid on the server.
  if (kind !== "exam") for (const row of rows) {
    if (requiredText(row, "candidate_ulid") !== candidateId) throw new Error("Candidate ownership mismatch")
  }
  if (kind === "pipeline") {
    const configs = new Map<string, JsonRecord>()
    for (const id of new Set(rows.map(row => requiredText(row, "pipeline_cc_ulid")))) {
      configs.set(id, await configuration(id))
    }
    return rows.map(row => {
      const config = configs.get(requiredText(row, "pipeline_cc_ulid"))!
      return {
        ...certificationOption(config),
        id: requiredText(row, "pipeline_ulid"),
        status: runtimeStatus(row.status, "pipeline"),
        date: text(row, "created_at") ?? undefined,
      }
    })
  }
  return rows.map(row => ({
    id: requiredText(row, kind === "order" ? "order_ulid" : "exam_ulid"),
    name: text(row, kind === "order" ? "product_name" : "exam_code"),
    status: text(row, kind === "order" ? "order_status" : "exam_status"),
    date: text(row, kind === "order" ? "created_at" : "appointment_start_time") ?? undefined,
  }))
}
