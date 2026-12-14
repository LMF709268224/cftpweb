export type MaterialConstraint = { name: string; display_name: string; type: number; is_required: boolean }

export function materialConstraints(value: unknown): MaterialConstraint[] | null {
  if (!Array.isArray(value)) return null
  const names = new Set<string>()
  for (const item of value) {
    if (!item || typeof item.name !== "string" || !item.name.trim()
      || typeof item.display_name !== "string" || !item.display_name.trim()
      || ![1, 2, 4, 8].includes(item.type) || typeof item.is_required !== "boolean"
      || names.has(item.name)) return null
    names.add(item.name)
  }
  return value
}

export function materialPreviewSupported(ext: string) {
  return [".pdf", ".jpg", ".jpeg", ".png", ".gif"].includes(ext.toLowerCase())
}
