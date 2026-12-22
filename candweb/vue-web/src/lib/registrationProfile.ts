import { apiClient } from "./apiClient"
import { isIdentityType, isIDCardLast4, type IdentityDocument } from "./identityDocument"
import { normalizeLocationForSubmission } from "./locationOptions"
import { normalizeGender, normalizeInternationalPhone, normalizePostalCode } from "./profileFormValidation"
import { useUser } from "./user"

export interface RegistrationProfile extends IdentityDocument {
  first_name: string
  last_name: string
  email: string
  gender: string
  birthdate: string
  country: string
  province: string
  city: string
  address: string
  postal_code: string
  phone_country_code: string
  phone: string
}

export class RegistrationProfileError extends Error {
  constructor(public key: "profileSaveUnconfirmed" | "profileUnavailable") { super(key) }
}

export function identityValidation(form: IdentityDocument, original: IdentityDocument) {
  if (form.id_card_type !== original.id_card_type && form.id_card_type !== "" && !isIdentityType(form.id_card_type)) return "invalidType"
  if (form.id_card_last4 !== original.id_card_last4 && form.id_card_last4 !== "" && !isIDCardLast4(form.id_card_last4)) return "invalidLast4"
  return ""
}

export async function saveRegistrationProfile(form: RegistrationProfile, original: IdentityDocument, countryCode: string) {
  const location = normalizeLocationForSubmission(countryCode, form.country, form.province, form.city)
  const payload: Record<string, string> = {
    first_name: form.first_name.trim(), last_name: form.last_name.trim(),
    gender: normalizeGender(form.gender), birthday: form.birthdate,
    country: location.country, province: location.province, city: location.city,
    address: form.address.trim(), postal_code: normalizePostalCode(form.postal_code),
    phone_country_code: form.phone_country_code, phone: normalizeInternationalPhone(form.phone),
  }
  for (const key of ["id_card_type", "id_card_last4"] as const) {
    if (form[key] !== undefined && form[key] !== original[key]) payload[key] = form[key]
  }
  await apiClient("/api/user/profile", { method: "PUT", body: JSON.stringify(payload) })
  const saved = await useUser().fetchUser(true)
  if (!saved) throw new RegistrationProfileError("profileSaveUnconfirmed")
  for (const [key, value] of Object.entries(payload)) {
    const actual = key === "address" ? saved.address_text : saved[key]
    const normalized = key === "gender" ? normalizeGender(actual) : key === "birthday" && typeof actual === "string" ? actual.split("T")[0] : actual
    if (normalized !== value) throw new RegistrationProfileError("profileSaveUnconfirmed")
  }
  return saved
}
