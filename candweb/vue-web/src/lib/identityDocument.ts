export const IDENTITY_TYPES = ["passport", "id_card"] as const
export type IdentityType = typeof IDENTITY_TYPES[number]
export type IdentityDocument = { id_card_type: string | undefined; id_card_last4: string | undefined }

export function isIdentityType(value: unknown): value is IdentityType {
  return value === "passport" || value === "id_card"
}

export function isIDCardLast4(value: unknown): value is string {
  return typeof value === "string" && value.length === 4 && /^[A-Za-z0-9]{4}$/.test(value)
}

export function readIdentityDocument(value: unknown): IdentityDocument {
  const profile = value !== null && typeof value === "object" ? value as Record<string, unknown> : undefined
  return {
    id_card_type: typeof profile?.id_card_type === "string" ? profile.id_card_type : undefined,
    id_card_last4: typeof profile?.id_card_last4 === "string" ? profile.id_card_last4 : undefined,
  }
}
