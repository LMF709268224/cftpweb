export type CandidateOption = {
  candidate_ulid: string
  email: string
  display_name: string
  real_name: string
  first_name: string
  last_name: string
}

export type CandidateSelection = CandidateOption | { candidate_ulid: string; input_type: "id" }

export function candidateNames(candidate: CandidateOption): string {
  return [...new Set([
    `${candidate.first_name} ${candidate.last_name}`.trim(),
    candidate.real_name.trim(),
    candidate.display_name.trim(),
  ].filter(Boolean))].join(" · ")
}

export function isCandidateOption(value: unknown): value is CandidateOption {
  if (!value || typeof value !== "object") return false
  const item = value as Record<string, unknown>
  return typeof item.candidate_ulid === "string" && !!item.candidate_ulid.trim()
    && ["email", "display_name", "real_name", "first_name", "last_name"].every((key) => typeof item[key] === "string")
}
