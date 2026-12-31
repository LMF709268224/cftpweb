<script setup lang="ts">
import { ApiErrorCodes } from "@/lib/apiErrorCodes.generated"
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import { toast } from "vue-sonner"
import { Eye, EyeOff, Loader2, Settings } from "lucide-vue-next"
import AppShell from "@/components/AppShell.vue"
import IdentityNameNotice from "@/components/IdentityNameNotice.vue"
import { IDENTITY_TYPES, isIdentityType, isIDCardLast4, readIdentityDocument } from "@/lib/identityDocument"
import LocalizedDatePicker from "@/components/LocalizedDatePicker.vue"
import { ApiClientError, apiClient } from "@/lib/apiClient"
import { clearAuthSession } from "@/lib/authStorage"
import { getMessage } from "@/lib/messages"
import { useTranslation } from "@/lib/language"
import {
  CN_STATE_LABELS,
  countryUsesCityField,
  countryUsesProvinceField,
  getCachedCountries,
  getChinaCityOptions,
  getCountryCityOptions,
  findCityOption,
  getCountryOptions,
  getOrganizationPhonePrefixes,
  getProvinceOptions,
  getStateCityOptions,
  loadLocationData,
  normalizeAddressCountryCode,
  normalizeLocationForSubmission,
  type CountryOption,
  resolvePhoneCountryCode,
} from "@/lib/locationOptions"
import { GENDER_OPTIONS, PROFILE_TEXT_LIMITS, isValidEmail, isValidInternationalPhone, isValidPostalCode, normalizeGender, normalizeInternationalPhone, normalizePostalCode, trimToMax, validateAdultBirthdate } from "@/lib/profileFormValidation"
import { useUser } from "@/lib/user"

const route = useRoute()
const router = useRouter()
const { t, lang, changeLanguage } = useTranslation()
const { fetchUser, clearUser } = useUser()
const activeTab = ref(String(route.query.tab || "profile"))
const profile = reactive({
  email: "",
  avatar: "",
  firstName: "",
  lastName: "",
  homePhone: "",
  phoneCountryCode: "",
  phone: "",
  gender: "",
  birthday: "",
  idCardType: undefined as string | undefined,
  idCardLast4: undefined as string | undefined,
  country: "",
  province: "",
  city: "",
  address: "",
  postalCode: "",
  affiliation: "",
  title: "",
  bio: "",
  education: "",
  homepage: "",
  linkedin: "",
  twitter: "",
})
const password = reactive({ oldPassword: "", newPassword: "", confirmPassword: "" })
const passwordVisible = reactive({ oldPassword: false, newPassword: false, confirmPassword: false })
const passwordFields = [
  { key: "oldPassword", label: "currentPassword", autocomplete: "current-password" },
  { key: "newPassword", label: "newPassword", autocomplete: "new-password" },
  { key: "confirmPassword", label: "confirmNewPassword", autocomplete: "new-password" },
] as const
const passwordOptions = ref<string[] | null>(null)
const knownPasswordOptions = ["AtLeast6", "AtLeast8", "Aa123", "SpecialChar", "NoRepeat"] as const
const passwordRuleLabels = computed(() => knownPasswordOptions
  .filter(option => passwordOptions.value?.includes(option))
  .map(option => t.value.settings.passwordRules[option]))
const passwordRulesUnavailable = computed(() => passwordOptions.value === null ||
  passwordOptions.value.some(option => !knownPasswordOptions.includes(option as typeof knownPasswordOptions[number])))
const savedIdentityDocument = ref(readIdentityDocument(null))

function applyIdentityDocument(value: unknown) {
  const identity = readIdentityDocument(value)
  savedIdentityDocument.value = identity
  profile.idCardType = identity.id_card_type
  profile.idCardLast4 = identity.id_card_last4
}
const emailChange = reactive({ newEmail: "", oldCode: "", newCode: "", oldCodeSent: false, newCodeSent: false, proof: "", emailError: "", oldError: "", newError: "" })
const isEmailCodeLoading = ref(false)
const isOldEmailVerifyLoading = ref(false)
const isNewEmailCodeLoading = ref(false)
const isEmailConfirmLoading = ref(false)
const emailCodeNow = ref(Date.now())
const emailCodeCooldownUntil = ref(0)
const emailProofExpiresAt = ref(0)
const emailCodeCooldownSeconds = computed(() => Math.max(0, Math.ceil((emailCodeCooldownUntil.value - emailCodeNow.value) / 1000)))
let emailCodeTimer: number | undefined

function startEmailCodeTimer() {
  if (emailCodeTimer !== undefined) return
  emailCodeTimer = window.setInterval(() => {
    emailCodeNow.value = Date.now()
    if (emailChange.proof && emailProofExpiresAt.value <= emailCodeNow.value) {
      resetOldEmailVerification(t.value.settings.oldEmailCodeExpired)
    }
    if (emailCodeCooldownSeconds.value === 0 && !emailChange.proof) {
      window.clearInterval(emailCodeTimer)
      emailCodeTimer = undefined
    }
  }, 1000)
}

function resetOldEmailVerification(message = "") {
  emailChange.proof = ""
  emailChange.oldCode = ""
  emailChange.oldCodeSent = false
  emailChange.newCode = ""
  emailChange.newCodeSent = false
  emailChange.oldError = message
  emailChange.newError = ""
  emailProofExpiresAt.value = 0
}

function isVerificationCodeError(error: unknown) {
  return error instanceof ApiClientError && [
    ApiErrorCodes.CASDOOR_VERIFICATION_CODE_WRONG,
    ApiErrorCodes.CASDOOR_VERIFICATION_CODE_EXPIRED,
    ApiErrorCodes.CASDOOR_VERIFICATION_CODE_USED,
    ApiErrorCodes.CASDOOR_VERIFICATION_CODE_MISSING,
  ].some(code => code === error.errorCode)
}

function isEmailCodeRateLimited(error: unknown) {
  return error instanceof ApiClientError && error.errorCode === ApiErrorCodes.CASDOOR_EMAIL_RATE_LIMITED
}

onBeforeUnmount(() => {
  if (emailCodeTimer !== undefined) window.clearInterval(emailCodeTimer)
})
const isProfileLoading = ref(false)
const isPasswordLoading = ref(false)
const avatarInput = ref<HTMLInputElement | null>(null)
const avatarFile = ref<File | null>(null)
const avatarCanvas = ref<HTMLCanvasElement | null>(null)
const avatarImage = ref<HTMLImageElement | null>(null)
const avatarPreviewURL = ref("")
const avatarZoom = ref(1)
const avatarX = ref(50)
const avatarY = ref(50)
const isAvatarUploading = ref(false)

function renderAvatarCrop() {
  const image = avatarImage.value
  const canvas = avatarCanvas.value
  if (!image || !canvas) return
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const side = Math.min(image.naturalWidth, image.naturalHeight) / avatarZoom.value
  const left = (image.naturalWidth - side) * avatarX.value / 100
  const top = (image.naturalHeight - side) * avatarY.value / 100
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, left, top, side, side, 0, 0, canvas.width, canvas.height)
}

function resetAvatarSelection() {
  if (avatarPreviewURL.value) URL.revokeObjectURL(avatarPreviewURL.value)
  avatarPreviewURL.value = ""
  avatarFile.value = null
  avatarImage.value = null
  if (avatarInput.value) avatarInput.value.value = ""
}

function selectAvatar(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 2 * 1024 * 1024) {
    toast.error(t.value.settings.avatarInvalid)
    resetAvatarSelection()
    return
  }
  resetAvatarSelection()
  avatarFile.value = file
  avatarPreviewURL.value = URL.createObjectURL(file)
  avatarZoom.value = 1
  avatarX.value = 50
  avatarY.value = 50
  const image = new Image()
  const previewURL = avatarPreviewURL.value
  image.onload = () => {
    if (avatarPreviewURL.value !== previewURL) return
    avatarImage.value = image
    renderAvatarCrop()
  }
  image.onerror = () => {
    if (avatarPreviewURL.value !== previewURL) return
    toast.error(t.value.settings.avatarInvalid)
    resetAvatarSelection()
  }
  image.src = previewURL
}

async function uploadAvatar() {
  if (!avatarFile.value || isAvatarUploading.value) return
  isAvatarUploading.value = true
  try {
    const canvas = avatarCanvas.value
    if (!canvas || !avatarImage.value) return
    const cropped = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
    if (!cropped) throw new Error("failed to crop avatar")
    const body = new FormData()
    body.append("avatar", cropped, "avatar.png")
    const result = await apiClient("/api/user/avatar", { method: "POST", body })
    profile.avatar = String(result.avatar || "")
    await fetchUser(true)
    resetAvatarSelection()
    toast.success(t.value.settings.avatarUpdated)
  } catch {
    // apiClient displays the error.
  } finally {
    isAvatarUploading.value = false
  }
}

function updatePreferredLanguage(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (value === "zh" || value === "en") changeLanguage(value)
}

onBeforeUnmount(resetAvatarSelection)

const selectedCountryCode = ref("")
const selectedProvinceCode = ref("")
const organizationPhoneCountryCodes = ref<unknown>([])
const phonePrefixLocale = computed(() => lang.value === "zh" ? "zh-CN" : "en")
const orgPhonePrefixes = computed(() => getOrganizationPhonePrefixes(
  organizationPhoneCountryCodes.value,
  phonePrefixLocale.value,
))
const countryOptions = ref<CountryOption[]>([])
const provinceOptions = ref<any[]>([])
const cityOptions = ref<any[]>([])
const showProvinceField = computed(() => !selectedCountryCode.value || countryUsesProvinceField(selectedCountryCode.value))
const showCityField = computed(() => !selectedCountryCode.value || countryUsesCityField(selectedCountryCode.value))
const genderOptions = GENDER_OPTIONS

function normalizeDate(value: unknown) {
  return typeof value === "string" ? value.split("T")[0] : ""
}

function normalizeAddress(value: unknown, fallback: unknown) {
  if (typeof value === "string") return value
  if (Array.isArray(fallback)) return fallback.join(", ")
  if (typeof fallback === "string") return fallback
  return ""
}

function localizedProvinceName(province: any) {
  return lang.value === "zh" && selectedCountryCode.value === "CN" ? CN_STATE_LABELS[province.isoCode] || province.name : province.name
}

function localizedCityName(city: any) {
  if (typeof city?.localizedName === "string") return city.localizedName
  return city.name
}

function normalizeLocationText(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : ""
}

function normalizeProvinceText(value: unknown) {
  return normalizeLocationText(value)
    .replace(/\s+(province|state|autonomous region|special administrative region)$/i, "")
    .replace(/(壮族自治区|回族自治区|维吾尔自治区|特别行政区|自治区|省|市)$/u, "")
}

function provinceMatchValues(province: any) {
  const values = [province.name, province.isoCode, localizedProvinceName(province)]
  if (selectedCountryCode.value === "CN") {
    values.push(CN_STATE_LABELS[province.isoCode] || "")
  }
  return values
}

function ensureCurrentCityOption() {
  if (!normalizeLocationText(profile.city)) return
  const city = findCityOption(cityOptions.value, profile.city)
  if (city) {
    profile.city = city.name
    return
  }
  if (selectedCountryCode.value === "CN" && selectedProvinceCode.value === "SH") {
    profile.city = ""
    return
  }
  cityOptions.value = [{ name: profile.city, localizedName: profile.city }, ...cityOptions.value]
}

function refreshCountryOptions() {
  countryOptions.value = getCountryOptions(lang.value === "zh" ? "zh-CN" : "en")
}

function refreshProvinceOptions() {
  provinceOptions.value = selectedCountryCode.value ? getProvinceOptions(selectedCountryCode.value) : []
}

function refreshCityOptions() {
  if (!selectedCountryCode.value) {
    cityOptions.value = []
    return
  }
  if (!countryUsesCityField(selectedCountryCode.value)) {
    cityOptions.value = []
    return
  }
  if (selectedProvinceCode.value) {
    const chinaCityOptions = selectedCountryCode.value === "CN"
      ? getChinaCityOptions(selectedProvinceCode.value, lang.value)
      : null
    if (chinaCityOptions) {
      cityOptions.value = chinaCityOptions
      return
    }
    cityOptions.value = getStateCityOptions(selectedCountryCode.value, selectedProvinceCode.value)
    return
  }
  cityOptions.value = provinceOptions.value.length === 0 ? getCountryCityOptions(selectedCountryCode.value) : []
}

function syncLocationSelectionFromProfile() {
  const allCountries = getCachedCountries()
  if (allCountries.length === 0) return
  const countryText = normalizeLocationText(profile.country)
  const zhRegionNames = new Intl.DisplayNames(["zh-CN"], { type: "region" })
  const matchedCountry = allCountries.find((country) =>
    [country.name, country.isoCode, country.phonecode].some((value) => normalizeLocationText(value) === countryText) ||
    normalizeLocationText(zhRegionNames.of(country.isoCode)) === countryText,
  )
  const normalizedCountry = normalizeAddressCountryCode(matchedCountry?.isoCode || "")
  selectedCountryCode.value = normalizedCountry.countryCode
  if (normalizedCountry.provinceCode) {
    profile.country = allCountries.find((country) => country.isoCode === "CN")?.name || "China"
  }
  refreshProvinceOptions()
  if (selectedCountryCode.value && !countryUsesProvinceField(selectedCountryCode.value)) {
    profile.province = ""
  }

  const provinceText = normalizeLocationText(profile.province)
  const matchedProvince = selectedCountryCode.value
    ? provinceOptions.value.find((state) =>
        state.isoCode === normalizedCountry.provinceCode ||
        provinceMatchValues(state).some((value) => normalizeProvinceText(value) === normalizeProvinceText(provinceText)),
      )
    : undefined
  selectedProvinceCode.value = matchedProvince?.isoCode || ""
  if (normalizedCountry.provinceCode && matchedProvince) {
    profile.province = localizedProvinceName(matchedProvince)
  }
  if (selectedCountryCode.value && !countryUsesCityField(selectedCountryCode.value)) {
    profile.city = ""
  }
  refreshCityOptions()
  ensureCurrentCityOption()
}

function handleCountryChange() {
  const country = countryOptions.value.find((item) => item.code === selectedCountryCode.value)
  profile.country = country?.name || ""
  profile.province = ""
  profile.city = ""
  selectedProvinceCode.value = ""
  refreshProvinceOptions()
  refreshCityOptions()
}

function handleProvinceChange() {
  const province = provinceOptions.value.find((item) => item.isoCode === selectedProvinceCode.value)
  profile.province = province ? localizedProvinceName(province) : ""
  profile.city = ""
  refreshCityOptions()
}

function sanitizeProfileForm() {
  profile.firstName = trimToMax(profile.firstName, PROFILE_TEXT_LIMITS.name)
  profile.lastName = trimToMax(profile.lastName, PROFILE_TEXT_LIMITS.name)
  profile.gender = normalizeGender(profile.gender)
  profile.country = trimToMax(profile.country, PROFILE_TEXT_LIMITS.short)
  profile.province = trimToMax(profile.province, PROFILE_TEXT_LIMITS.short)
  profile.city = trimToMax(profile.city, PROFILE_TEXT_LIMITS.short)
  profile.address = trimToMax(profile.address, PROFILE_TEXT_LIMITS.address)
  profile.postalCode = normalizePostalCode(profile.postalCode)
  profile.affiliation = trimToMax(profile.affiliation, PROFILE_TEXT_LIMITS.short)
  profile.title = trimToMax(profile.title, PROFILE_TEXT_LIMITS.short)
  profile.education = trimToMax(profile.education, PROFILE_TEXT_LIMITS.short)
  profile.bio = trimToMax(profile.bio, PROFILE_TEXT_LIMITS.bio)
  profile.homePhone = normalizeInternationalPhone(profile.homePhone)
  profile.phone = normalizeInternationalPhone(profile.phone)
  profile.homepage = profile.homepage.trim()
  profile.linkedin = profile.linkedin.trim()
  profile.twitter = profile.twitter.trim()
}

function validProfileLink(value: string, domains: string[] = []) {
  if (!value) return true
  if (value.length > 100) return false
  try {
    const parsed = new URL(value)
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) return false
    return domains.length === 0 || domains.some((domain) => parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`))
  } catch {
    return false
  }
}

watch(
  () => route.query.tab,
  (tab) => {
    activeTab.value = tab === "account" ? "account" : "profile"
  },
  { immediate: true },
)

function setActiveTab(tab: "profile" | "account") {
  activeTab.value = tab
  void router.replace({ query: { ...route.query, tab } })
}

onMounted(async () => {
  const locationReady = loadLocationData()
    .then(() => {
      refreshCountryOptions()
    })
    .catch((err: unknown) => {
      console.error("Failed to load location data", err)
      toast.error(t.value.common.locationDataLoadFailed, { id: "location-data-load-failed" })
    })

  try {
    const payload = await apiClient("/api/user/me")
    if (payload) {
      applyIdentityDocument(payload)
      profile.email = payload.email || ""
      profile.avatar = payload.avatar || ""
      profile.firstName = payload.first_name || ""
      profile.lastName = payload.last_name || ""
      profile.homePhone = payload.home_phone || payload.phone || ""
      profile.phoneCountryCode = payload.phone_country_code || ""
      profile.phone = payload.phone || ""
      profile.gender = normalizeGender(payload.gender)
      profile.birthday = normalizeDate(payload.birthday)
      profile.country = payload.country || payload.region || ""
      profile.province = payload.province || ""
      profile.city = payload.city || payload.location || ""
      profile.address = normalizeAddress(payload.address_text, payload.address)
      profile.postalCode = payload.postal_code || ""
      profile.affiliation = payload.affiliation || ""
      profile.title = payload.title || ""
      profile.bio = payload.bio || ""
      profile.education = payload.education || ""
      profile.homepage = payload.homepage || ""
      profile.linkedin = payload.linkedin || ""
      profile.twitter = payload.twitter || ""
      await locationReady
      syncLocationSelectionFromProfile()
      
      const configRes = await apiClient("/api/public/config/organization")
      if (Array.isArray(configRes?.password_options) && configRes.password_options.every((option: unknown) => typeof option === "string")) {
        passwordOptions.value = configRes.password_options
      }
      if (configRes && configRes.country_codes) {
        organizationPhoneCountryCodes.value = configRes.country_codes
        profile.phoneCountryCode = resolvePhoneCountryCode(
          profile.phoneCountryCode,
          orgPhonePrefixes.value,
          selectedCountryCode.value,
        )
      }
    }
  } catch {
    // apiClient handles toast.
    await locationReady
  }
})

watch(lang, () => {
  refreshCountryOptions()
  const country = countryOptions.value.find((item) => item.code === selectedCountryCode.value)
  if (country) profile.country = country.name
  const province = provinceOptions.value.find((item) => item.isoCode === selectedProvinceCode.value)
  if (province) profile.province = localizedProvinceName(province)
  refreshCityOptions()
  ensureCurrentCityOption()
})

async function handleUpdateProfile() {
  const identityChanges: Record<string, string> = {}
  if (profile.idCardType !== undefined && profile.idCardType !== savedIdentityDocument.value.id_card_type) {
    if (profile.idCardType !== "" && !isIdentityType(profile.idCardType)) {
      toast.error(t.value.identityDocument.invalidType)
      return
    }
    identityChanges.id_card_type = profile.idCardType
  }
  if (profile.idCardLast4 !== undefined && profile.idCardLast4 !== savedIdentityDocument.value.id_card_last4) {
    if (profile.idCardLast4 !== "" && !isIDCardLast4(profile.idCardLast4)) {
      toast.error(t.value.identityDocument.invalidLast4)
      return
    }
    identityChanges.id_card_last4 = profile.idCardLast4
  }
  sanitizeProfileForm()
  Object.assign(profile, normalizeLocationForSubmission(
    selectedCountryCode.value,
    profile.country,
    profile.province,
    profile.city,
  ))

  const requiredFields = [
    [profile.firstName, t.value.settings.firstName],
    [profile.lastName, t.value.settings.lastName],
    [profile.gender, t.value.settings.gender],
    [profile.birthday, t.value.settings.birthday],
    [profile.country, t.value.settings.country],
    ...(showProvinceField.value ? [[profile.province, t.value.settings.province] as const] : []),
    ...(showCityField.value ? [[profile.city, t.value.settings.city] as const] : []),
    [profile.address, t.value.settings.address],
    [profile.postalCode, t.value.settings.postalCode],
  ] as const
  for (const [value, label] of requiredFields) {
    if (!String(value).trim()) {
      toast.error(t.value.settings.validationRequired.replace("{{field}}", label))
      return
    }
  }
  const birthdateError = validateAdultBirthdate(profile.birthday)
  if (birthdateError) {
    toast.error(t.value.settings[{
      invalid: "validationInvalidBirthdate",
      future: "validationFutureBirthdate",
      underage: "validationUnderage",
    }[birthdateError] as "validationInvalidBirthdate" | "validationFutureBirthdate" | "validationUnderage"])
    return
  }
  if (!isValidInternationalPhone(profile.phone)) {
    toast.error(t.value.settings.validationInvalidPhone.replace("{{field}}", t.value.settings.workPhone))
    return
  }
  if (!isValidPostalCode(profile.postalCode, true)) {
    toast.error(t.value.settings.validationInvalidPostalCode)
    return
  }
  for (const link of [
    { label: t.value.settings.website, value: profile.homepage, domains: [] },
    { label: t.value.settings.linkedin, value: profile.linkedin, domains: ["linkedin.com"] },
    { label: t.value.settings.xProfile, value: profile.twitter, domains: ["x.com", "twitter.com"] },
  ]) {
    if (!validProfileLink(link.value, link.domains)) {
      toast.error(t.value.settings.validationInvalidLink.replace("{{field}}", link.label))
      return
    }
  }
  isProfileLoading.value = true
  try {
    await apiClient("/api/user/profile", {
      method: "PUT",
      body: JSON.stringify({
        ...identityChanges,
        first_name: profile.firstName,
        last_name: profile.lastName,
        home_phone: profile.homePhone,
        phone_country_code: profile.phoneCountryCode,
        phone: profile.phone,
        gender: profile.gender,
        birthday: profile.birthday,
        country: profile.country,
        province: profile.province,
        city: profile.city,
        address: profile.address,
        postal_code: profile.postalCode,
        affiliation: profile.affiliation,
        title: profile.title,
        bio: profile.bio,
        education: profile.education,
        homepage: profile.homepage,
        linkedin: profile.linkedin,
        twitter: profile.twitter,
      }),
    })
    const savedProfile = await fetchUser(true)
    if (!savedProfile) {
      toast.error(t.value.identityDocument.saveUnconfirmed)
      return
    }
    applyIdentityDocument(savedProfile)
    if (Object.entries(identityChanges).some(([key, value]) => savedProfile[key] !== value)) {
      toast.error(t.value.identityDocument.saveUnconfirmed)
      return
    }
    toast.success(getMessage("PROFILE_UPDATE_SUCCESS", lang.value))
  } catch (e) {
    // Error is handled by apiClient toast
  } finally {
    isProfileLoading.value = false
  }
}

async function handleUpdatePassword() {
  const requiredFields = [
    [password.oldPassword, t.value.settings.currentPassword],
    [password.newPassword, t.value.settings.newPassword],
    [password.confirmPassword, t.value.settings.confirmNewPassword],
  ] as const
  for (const [value, label] of requiredFields) {
    if (!value) {
      toast.error(t.value.settings.validationRequired.replace("{{field}}", label))
      return
    }
  }
  if (password.newPassword !== password.confirmPassword) {
    toast.error(getMessage("PASSWORD_MISMATCH", lang.value), { duration: 20_000, closeButton: true })
    return
  }
  isPasswordLoading.value = true
  try {
    await apiClient("/api/user/password", {
      method: "PUT",
      body: JSON.stringify({ old_password: password.oldPassword, new_password: password.newPassword }),
    })
    toast.success(getMessage("PASSWORD_UPDATE_SUCCESS", lang.value))
    clearAuthSession()
    setTimeout(() => { window.location.href = "/login" }, 1500)
  } catch (e) {
    // Error is handled by apiClient toast
  } finally {
    isPasswordLoading.value = false
  }
}

async function sendEmailChangeCode() {
  if (isEmailCodeLoading.value) return
  emailChange.oldError = ""
  emailChange.oldCode = ""
  isEmailCodeLoading.value = true
  try {
    await apiClient("/api/user/email/send-code", { method: "POST", suppressErrorToast: true })
    emailChange.oldCodeSent = true
    emailCodeCooldownUntil.value = Date.now() + 60_000
    startEmailCodeTimer()
    toast.success(t.value.settings.emailCodeSent)
  } catch (error) {
    emailChange.oldError = isEmailCodeRateLimited(error) ? t.value.settings.emailCodeRateLimited : error instanceof Error ? error.message : t.value.settings.emailCodeSendFailed
  } finally {
    isEmailCodeLoading.value = false
  }
}

async function verifyOldEmailCode() {
  if (isOldEmailVerifyLoading.value) return
  emailChange.oldError = ""
  if (!emailChange.oldCodeSent || !/^\d{6}$/.test(emailChange.oldCode)) {
    emailChange.oldError = t.value.settings.oldEmailCodeRequired
    return
  }
  isOldEmailVerifyLoading.value = true
  try {
    const result = await apiClient("/api/user/email/verify-current", {
      method: "POST",
      body: JSON.stringify({ old_code: emailChange.oldCode }),
      suppressErrorToast: true,
    })
    emailChange.proof = result.proof
    emailProofExpiresAt.value = Date.now() + result.expires_in * 1000
    emailChange.oldCode = ""
    startEmailCodeTimer()
  } catch (error) {
    if (isVerificationCodeError(error)) {
      emailChange.oldError = t.value.settings.oldEmailCodeInvalid
    } else {
      emailChange.oldError = error instanceof Error ? error.message : t.value.settings.oldEmailCodeInvalid
    }
  } finally {
    isOldEmailVerifyLoading.value = false
  }
}

async function sendNewEmailCode() {
  if (isNewEmailCodeLoading.value) return
  emailChange.emailError = ""
  emailChange.newError = ""
  if (!emailChange.proof || emailProofExpiresAt.value <= Date.now()) {
    resetOldEmailVerification(t.value.settings.oldEmailCodeExpired)
    return
  }
  const newEmail = emailChange.newEmail.trim().toLowerCase()
  if (!isValidEmail(newEmail)) {
    emailChange.emailError = t.value.settings.newEmailInvalid
    return
  }
  if (newEmail === profile.email.trim().toLowerCase()) {
    emailChange.emailError = t.value.settings.newEmailSame
    return
  }
  if (emailCodeCooldownSeconds.value > 0) {
    emailChange.newError = t.value.settings.emailCodeSwitchCooldown.replace("{seconds}", String(emailCodeCooldownSeconds.value))
    return
  }
  isNewEmailCodeLoading.value = true
  emailChange.newCode = ""
  try {
    await apiClient("/api/user/email/send-new-code", {
      method: "POST",
      body: JSON.stringify({ new_email: newEmail, proof: emailChange.proof }),
      suppressErrorToast: true,
    })
    if (emailChange.newEmail.trim().toLowerCase() !== newEmail) return
    emailChange.newCodeSent = true
    emailCodeCooldownUntil.value = Date.now() + 60_000
    startEmailCodeTimer()
    toast.success(t.value.settings.newEmailCodeSent)
  } catch (error) {
    if (error instanceof ApiClientError && error.errorCode === ApiErrorCodes.CURRENT_EMAIL_PROOF_EXPIRED) {
      resetOldEmailVerification(t.value.settings.oldEmailCodeExpired)
    } else if (error instanceof ApiClientError && error.status === 409) {
      emailChange.emailError = t.value.settings.newEmailUnavailable
    } else {
      emailChange.newError = isEmailCodeRateLimited(error) ? t.value.settings.emailCodeRateLimited : error instanceof Error ? error.message : t.value.settings.emailCodeSendFailed
    }
  } finally {
    isNewEmailCodeLoading.value = false
  }
}

watch(() => emailChange.newEmail, () => {
  emailChange.emailError = ""
  emailChange.newError = ""
  emailChange.newCode = ""
  emailChange.newCodeSent = false
})

async function confirmEmailChange() {
  if (isEmailConfirmLoading.value) return
  emailChange.newError = ""
  if (!emailChange.proof || emailProofExpiresAt.value <= Date.now()) {
    resetOldEmailVerification(t.value.settings.oldEmailCodeExpired)
    return
  }
  if (!isValidEmail(emailChange.newEmail.trim())) {
    emailChange.emailError = t.value.settings.newEmailInvalid
    return
  }
  if (!emailChange.newCodeSent || !/^\d{6}$/.test(emailChange.newCode)) {
    emailChange.newError = t.value.settings.newEmailCodeRequired
    return
  }
  isEmailConfirmLoading.value = true
  try {
    await apiClient("/api/user/email/confirm", {
      method: "POST",
      body: JSON.stringify({ new_email: emailChange.newEmail.trim(), new_code: emailChange.newCode, proof: emailChange.proof }),
      suppressErrorToast: true,
    })
    clearAuthSession()
    clearUser()
    toast.success(t.value.settings.emailChanged)
    await router.replace("/")
  } catch (error) {
    if (error instanceof ApiClientError && error.errorCode === ApiErrorCodes.CURRENT_EMAIL_PROOF_EXPIRED) {
      resetOldEmailVerification(t.value.settings.oldEmailCodeExpired)
    } else if (isVerificationCodeError(error)) {
      emailChange.newError = t.value.settings.newEmailCodeInvalid
    } else {
      emailChange.newError = error instanceof Error ? error.message : t.value.settings.newEmailCodeInvalid
    }
  } finally {
    isEmailConfirmLoading.value = false
  }
}

</script>

<template>
  <AppShell content-class="p-0">
    <div class="page-panel">
      <header class="flex h-16 items-center border-b border-border bg-white px-5">
        <Settings class="mr-4 h-4 w-4 text-slate-700" />
        <span class="text-sm font-medium text-foreground">{{ t.settings.title }}</span>
      </header>

      <main class="settings-main px-5 py-8 md:px-8 lg:px-10">
        <div class="settings-title-row mb-6 flex items-center justify-between space-y-2">
          <h1 class="settings-title text-3xl font-bold tracking-tight">{{ t.settings.title }}</h1>
        </div>
    <div class="settings-stack space-y-4">
      <div class="settings-tabs-shell rounded-[14px] bg-white px-5 pt-4 shadow-[0_10px_24px_rgba(15,74,82,0.04)] md:px-6">
        <div class="settings-tabs flex flex-wrap gap-x-8 gap-y-2 border-b border-border">
          <button
            :class="['settings-tab relative inline-flex cursor-pointer items-center whitespace-nowrap px-1 pb-5 text-base font-medium transition-colors duration-200', activeTab === 'profile' ? 'text-primary' : 'text-foreground hover:text-primary']"
            @click="setActiveTab('profile')"
          >
            {{ t.settings.profileTab }}
            <span v-if="activeTab === 'profile'" class="absolute bottom-[-1px] left-0 h-0.5 w-full rounded-full bg-primary" />
          </button>
          <button
            :class="['settings-tab relative inline-flex cursor-pointer items-center whitespace-nowrap px-1 pb-5 text-base font-medium transition-colors duration-200', activeTab === 'account' ? 'text-primary' : 'text-foreground hover:text-primary']"
            @click="setActiveTab('account')"
          >
            {{ t.settings.accountTab }}
            <span v-if="activeTab === 'account'" class="absolute bottom-[-1px] left-0 h-0.5 w-full rounded-full bg-primary" />
          </button>
        </div>
      </div>
      <div v-if="activeTab === 'profile'" class="settings-panel rounded-md bg-white text-card-foreground">
        <div class="settings-section-header flex flex-col space-y-1.5 p-6">
          <h2 class="text-xl font-semibold leading-none tracking-tight">{{ t.settings.profileTab }}</h2>
          <p class="text-sm text-muted-foreground">{{ t.settings.profileDesc }}</p>
          <IdentityNameNotice class="mt-4" />
        </div>
    <div class="settings-section-content p-6 pt-0">
        <div class="mb-6 flex flex-wrap items-center gap-4 border-b border-border pb-6">
          <div class="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-2xl font-semibold text-primary">
            <img v-if="profile.avatar" :src="profile.avatar" class="h-full w-full object-cover" :alt="t.settings.avatar" />
            <span v-else>{{ (profile.firstName || profile.lastName || '?').charAt(0).toUpperCase() }}</span>
          </div>
          <div class="flex min-w-0 flex-col gap-2">
            <span class="text-sm font-medium">{{ t.settings.avatar }}</span>
            <input ref="avatarInput" class="sr-only" type="file" accept="image/png,image/jpeg" :aria-label="t.settings.avatar" @change="selectAvatar" />
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-outline" @click="avatarInput?.click()">{{ t.settings.chooseAvatar }}</button>
              <button v-if="avatarFile" type="button" class="btn btn-primary" :disabled="isAvatarUploading || !avatarImage" @click="uploadAvatar">
                <Loader2 v-if="isAvatarUploading" class="h-4 w-4 animate-spin" />{{ t.settings.saveAvatar }}
              </button>
            </div>
            <span class="text-xs text-muted-foreground">{{ t.settings.avatarHint }}</span>
          </div>
        </div>
        <div v-show="avatarFile" class="mb-6 max-w-sm space-y-3 border-b border-border pb-6">
          <canvas ref="avatarCanvas" width="256" height="256" class="aspect-square w-48 border border-border object-contain" :aria-label="t.settings.avatarCropPreview" />
          <label class="block space-y-1 text-sm"><span>{{ t.settings.avatarZoom }}</span><input v-model.number="avatarZoom" class="w-full accent-primary" type="range" min="1" max="3" step="0.05" @input="renderAvatarCrop" /></label>
          <label class="block space-y-1 text-sm"><span>{{ t.settings.avatarHorizontal }}</span><input v-model.number="avatarX" class="w-full accent-primary" type="range" min="0" max="100" step="1" @input="renderAvatarCrop" /></label>
          <label class="block space-y-1 text-sm"><span>{{ t.settings.avatarVertical }}</span><input v-model.number="avatarY" class="w-full accent-primary" type="range" min="0" max="100" step="1" @input="renderAvatarCrop" /></label>
        </div>
        <form class="settings-form max-w-2xl space-y-4" novalidate @submit.prevent="handleUpdateProfile">
          <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label class="space-y-2"><span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings.firstName }}</span><input v-model="profile.firstName" class="input" :maxlength="PROFILE_TEXT_LIMITS.name" :placeholder="t.settings.firstNamePlaceholder" required /></label>
            <label class="space-y-2"><span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings.lastName }}</span><input v-model="profile.lastName" class="input" :maxlength="PROFILE_TEXT_LIMITS.name" :placeholder="t.settings.lastNamePlaceholder" required /></label>
            <div class="space-y-2">
              <label for="settings-identity-type" class="text-sm font-medium">{{ t.identityDocument.type }}</label>
              <select id="settings-identity-type" v-model="profile.idCardType" data-testid="settings-identity-type" class="input cursor-pointer"
                :disabled="profile.idCardType === undefined || isProfileLoading">
                <option value="">{{ t.identityDocument.selectType }}</option>
                <option v-if="profile.idCardType && !isIdentityType(profile.idCardType)" :value="profile.idCardType" disabled>
                  {{ t.identityDocument.unknownType.replace('{value}', profile.idCardType) }}
                </option>
                <option v-for="type in IDENTITY_TYPES" :key="type" :value="type">{{ t.identityDocument.types[type] }}</option>
              </select>
              <p v-if="profile.idCardType === undefined" role="status" class="text-xs text-amber-800">{{ t.identityDocument.unavailable }}</p>
            </div>
            <div class="space-y-2">
              <label for="settings-id-card-last4" class="text-sm font-medium">{{ t.identityDocument.last4 }}</label>
              <input id="settings-id-card-last4" v-model="profile.idCardLast4" data-testid="settings-id-card-last4" class="input"
                type="text" inputmode="text" maxlength="4" autocomplete="off" aria-describedby="settings-id-card-last4-hint"
                :disabled="profile.idCardLast4 === undefined || isProfileLoading" />
              <p id="settings-id-card-last4-hint" class="text-xs text-muted-foreground">{{ t.identityDocument.last4Hint }}</p>
              <p v-if="profile.idCardLast4 === undefined" role="status" class="text-xs text-amber-800">{{ t.identityDocument.unavailable }}</p>
            </div>
            <label class="space-y-2"><span class="text-sm font-medium">{{ t.settings.languagePreference }}</span>
              <select class="input cursor-pointer" :value="lang" @change="updatePreferredLanguage">
                <option value="zh">中文</option><option value="en">English</option>
              </select>
            </label>
            <label class="space-y-2">
              <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings.gender }}</span>
              <select v-model="profile.gender" class="input cursor-pointer" required>
                <option value="">{{ t.settings.genderPlaceholder }}</option>
                <option v-for="option in genderOptions" :key="option" :value="option">{{ t.common.genderOptions[option] }}</option>
              </select>
            </label>
            <label class="space-y-2">
              <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings.birthday }}</span>
              <LocalizedDatePicker
                v-model="profile.birthday"
                :language="lang"
                :placeholder="t.settings.birthdayPlaceholder"
                :aria-label="t.settings.birthday"
              />
            </label>

            <label class="space-y-2">
              <span class="text-sm font-medium">{{ t.settings.workPhone }}</span>
              <div class="flex gap-2">
                <select v-if="orgPhonePrefixes.length > 0" v-model="profile.phoneCountryCode" data-testid="settings-phone-country-code" class="input cursor-pointer w-28 shrink-0">
                  <option v-for="prefix in orgPhonePrefixes" :key="prefix.code" :value="prefix.code">{{ prefix.dialCode }} · {{ prefix.name }}</option>
                </select>
                <input
                  id="settings-work-phone"
                  v-model="profile.phone"
                  class="input flex-1"
                  type="tel"
                  inputmode="tel"
                  autocomplete="tel"
                  maxlength="24"
                  :placeholder="t.settings.workPhonePlaceholder"
                />
              </div>
            </label>
            <label class="space-y-2">
              <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings.country }}</span>
              <select v-model="selectedCountryCode" class="input cursor-pointer" required @change="handleCountryChange">
                <option value="">{{ t.settings.countryPlaceholder }}</option>
                <option v-for="country in countryOptions" :key="country.code" :value="country.code">{{ country.displayName }}</option>
              </select>
            </label>
            <label v-if="showProvinceField" class="space-y-2">
              <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings.province }}</span>
              <select v-if="provinceOptions.length > 0" v-model="selectedProvinceCode" class="input cursor-pointer" required @change="handleProvinceChange">
                <option value="">{{ t.settings.provincePlaceholder }}</option>
                <option v-for="province in provinceOptions" :key="province.isoCode" :value="province.isoCode">{{ localizedProvinceName(province) }}</option>
              </select>
              <input v-else v-model="profile.province" class="input" :maxlength="PROFILE_TEXT_LIMITS.short" :placeholder="t.settings.provincePlaceholder" required />
            </label>
            <label v-if="showCityField" class="space-y-2">
              <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings.city }}</span>
              <select v-if="cityOptions.length > 0" v-model="profile.city" data-testid="settings-city" class="input cursor-pointer" required>
                <option value="">{{ t.settings.cityPlaceholder }}</option>
                <option v-for="city in cityOptions" :key="`${city.name}-${city.latitude}-${city.longitude}`" :value="city.name">{{ localizedCityName(city) }}</option>
              </select>
              <input v-else v-model="profile.city" data-testid="settings-city" class="input" :maxlength="PROFILE_TEXT_LIMITS.short" :placeholder="t.settings.cityPlaceholder" required />
            </label>
            <label class="space-y-2"><span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings.postalCode }}</span><input v-model="profile.postalCode" class="input" :maxlength="PROFILE_TEXT_LIMITS.postalCode" pattern="[A-Za-z0-9][A-Za-z0-9 \x2D]*[A-Za-z0-9]" :placeholder="t.settings.postalCodePlaceholder" required @blur="profile.postalCode = normalizePostalCode(profile.postalCode)" /></label>
            <label class="space-y-2 md:col-span-2"><span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings.address }}</span><input v-model="profile.address" class="input" :maxlength="PROFILE_TEXT_LIMITS.address" :placeholder="t.settings.addressPlaceholder" required /></label>
            <label class="space-y-2"><span class="text-sm font-medium">{{ t.settings.affiliation }}</span><input v-model="profile.affiliation" class="input" :maxlength="PROFILE_TEXT_LIMITS.short" :placeholder="t.settings.affiliationPlaceholder" /></label>
            <label class="space-y-2"><span class="text-sm font-medium">{{ t.settings.jobTitle }}</span><input v-model="profile.title" class="input" :maxlength="PROFILE_TEXT_LIMITS.short" :placeholder="t.settings.jobTitlePlaceholder" /></label>
            <label class="space-y-2 md:col-span-2"><span class="text-sm font-medium">{{ t.settings.education }}</span><input v-model="profile.education" class="input" :maxlength="PROFILE_TEXT_LIMITS.short" :placeholder="t.settings.educationPlaceholder" /></label>
            <label class="space-y-2 md:col-span-2"><span class="text-sm font-medium">{{ t.settings.bio }}</span><textarea v-model="profile.bio" class="textarea" :maxlength="PROFILE_TEXT_LIMITS.bio" :placeholder="t.settings.bioPlaceholder" rows="3" /></label>
            <div class="md:col-span-2 border-t border-border pt-5">
              <h3 class="text-base font-semibold">{{ t.settings.personalLinks }}</h3>
            </div>
            <label class="space-y-2 md:col-span-2"><span class="text-sm font-medium">{{ t.settings.website }}</span><input v-model="profile.homepage" class="input" type="url" maxlength="100" placeholder="https://example.com" autocomplete="url" /></label>
            <label class="space-y-2"><span class="text-sm font-medium">{{ t.settings.linkedin }}</span><input v-model="profile.linkedin" class="input" type="url" maxlength="100" placeholder="https://www.linkedin.com/in/" /></label>
            <label class="space-y-2"><span class="text-sm font-medium">{{ t.settings.xProfile }}</span><input v-model="profile.twitter" class="input" type="url" maxlength="100" placeholder="https://x.com/" /></label>
          </div>
          <button class="btn btn-primary" :disabled="isProfileLoading"><Loader2 v-if="isProfileLoading" class="h-4 w-4 animate-spin" /> {{ t.common.save }}</button>
        </form>
        </div>
      </div>
      <div v-if="activeTab === 'account'" class="settings-panel rounded-md bg-white text-card-foreground">
        <div class="settings-section-header flex flex-col space-y-1.5 p-6">
          <h2 class="text-xl font-semibold leading-none tracking-tight">{{ t.settings.email }}</h2>
          <p class="text-sm text-muted-foreground">{{ profile.email || '-' }}</p>
        </div>
        <div class="settings-section-header flex flex-col space-y-1.5 p-6">
          <h2 class="text-xl font-semibold leading-none">{{ t.settings.changeEmail }}</h2>
          <p class="text-sm text-muted-foreground">{{ t.settings.changeEmailDesc }}</p>
        </div>
        <div class="settings-section-content p-6 pt-0">
          <form class="settings-form max-w-xl space-y-4" novalidate @submit.prevent="emailChange.proof ? confirmEmailChange() : verifyOldEmailCode()">
            <template v-if="!emailChange.proof">
              <div>
                <div class="flex flex-wrap items-end gap-3">
                  <label class="min-w-[180px] flex-1 space-y-2"><span class="text-sm font-medium">{{ t.settings.oldEmailCode }}</span><input v-model="emailChange.oldCode" class="input" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" @input="emailChange.oldError = ''" /></label>
                  <button type="button" class="btn btn-outline" :disabled="isEmailCodeLoading || emailCodeCooldownSeconds > 0" @click="sendEmailChangeCode"><Loader2 v-if="isEmailCodeLoading" class="mr-2 h-4 w-4 animate-spin" />{{ t.settings.sendOldEmailCode }}</button>
                  <button type="button" class="btn btn-primary" :disabled="isOldEmailVerifyLoading" @click="verifyOldEmailCode"><Loader2 v-if="isOldEmailVerifyLoading" class="mr-2 h-4 w-4 animate-spin" />{{ t.settings.verifyOldEmailCode }}</button>
                </div>
                <p v-if="emailChange.oldError" class="mt-2 text-sm text-red-600" role="alert">{{ emailChange.oldError }}</p>
                <p v-if="emailCodeCooldownSeconds > 0" class="mt-2 text-sm text-muted-foreground">{{ t.settings.emailCodeCooldown.replace('{seconds}', String(emailCodeCooldownSeconds)) }}</p>
              </div>
            </template>
            <template v-else>
              <p class="text-sm text-emerald-700">{{ t.settings.oldEmailVerified }}</p>
              <div>
                <label class="block space-y-2"><span class="text-sm font-medium">{{ t.settings.newEmail }}</span><input v-model="emailChange.newEmail" class="input" type="email" autocomplete="email" :disabled="isNewEmailCodeLoading || isEmailConfirmLoading" /></label>
                <p v-if="emailChange.emailError" class="mt-2 text-sm text-red-600" role="alert">{{ emailChange.emailError }}</p>
              </div>
              <div>
                <div class="flex flex-wrap items-end gap-3">
                  <label class="min-w-[180px] flex-1 space-y-2"><span class="text-sm font-medium">{{ t.settings.newEmailCode }}</span><input v-model="emailChange.newCode" class="input" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" @input="emailChange.newError = ''" /></label>
                  <button type="button" class="btn btn-outline" :disabled="isNewEmailCodeLoading || emailCodeCooldownSeconds > 0" @click="sendNewEmailCode"><Loader2 v-if="isNewEmailCodeLoading" class="mr-2 h-4 w-4 animate-spin" />{{ t.settings.sendNewEmailCode }}</button>
                </div>
                <p v-if="emailChange.newError" class="mt-2 text-sm text-red-600" role="alert">{{ emailChange.newError }}</p>
                <p v-if="emailCodeCooldownSeconds > 0" class="mt-2 text-sm text-muted-foreground">{{ t.settings.emailCodeSwitchCooldown.replace('{seconds}', String(emailCodeCooldownSeconds)) }}</p>
              </div>
              <button class="btn btn-primary" :disabled="isEmailConfirmLoading"><Loader2 v-if="isEmailConfirmLoading" class="mr-2 h-4 w-4 animate-spin" />{{ t.settings.confirmEmailChange }}</button>
            </template>
          </form>
        </div>
        <div class="settings-section-header flex flex-col space-y-1.5 p-6">
          <h2 class="text-xl font-semibold leading-none tracking-tight">{{ t.settings.updatePassword }}</h2>
          <p class="text-sm text-muted-foreground">{{ t.settings.updatePasswordDesc }}</p>
        </div>
        <div class="settings-section-content p-6 pt-0">
        <form class="settings-form max-w-xl space-y-4" novalidate @submit.prevent="handleUpdatePassword">
          <div id="password-requirements" class="rounded-md border bg-muted/30 p-3 text-sm space-y-2" role="note">
            <p class="font-medium">{{ t.settings.passwordRulesTitle }}</p>
            <p>{{ t.settings.passwordFixedRules }}</p>
            <ul v-if="passwordRuleLabels.length" class="list-disc space-y-1 pl-5">
              <li v-for="rule in passwordRuleLabels" :key="rule">{{ rule }}</li>
            </ul>
            <p v-if="passwordRulesUnavailable" role="status" class="text-amber-800">{{ t.settings.passwordRulesUnavailable }}</p>
          </div>
          <div v-for="field in passwordFields" :key="field.key" class="space-y-2">
            <label :for="`settings-${field.key}`" class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.settings[field.label] }}</label>
            <div class="relative">
              <input :id="`settings-${field.key}`" v-model="password[field.key]" class="input pr-12" :type="passwordVisible[field.key] ? 'text' : 'password'" :autocomplete="field.autocomplete" :aria-describedby="field.key === 'oldPassword' ? undefined : 'password-requirements'" required />
              <button type="button" class="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" :aria-controls="`settings-${field.key}`" :aria-label="`${passwordVisible[field.key] ? t.settings.hidePassword : t.settings.showPassword} · ${t.settings[field.label]}`" :aria-pressed="passwordVisible[field.key]" @click="passwordVisible[field.key] = !passwordVisible[field.key]">
                <EyeOff v-if="passwordVisible[field.key]" class="h-4 w-4" aria-hidden="true" />
                <Eye v-else class="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
          <button class="btn btn-primary" :disabled="isPasswordLoading"><Loader2 v-if="isPasswordLoading" class="h-4 w-4 animate-spin mr-2" /> {{ t.settings.updatePasswordBtn }}</button>
        </form>
        </div>

      </div>
    </div>
      </main>
    </div>
  </AppShell>
</template>

<style scoped>
@media (max-width: 767px) {
  .settings-main {
    padding: 20px 12px;
  }

  .settings-title-row {
    margin-bottom: 16px;
  }

  .settings-title {
    font-size: 24px;
    line-height: 32px;
  }

  .settings-stack > :not([hidden]) ~ :not([hidden]) {
    margin-top: 12px;
  }

  .settings-tabs-shell {
    padding: 8px 12px 0;
  }

  .settings-tabs {
    column-gap: 24px;
    row-gap: 0;
  }

  .settings-tab {
    height: 42px;
    padding: 0 4px;
  }

  .settings-panel {
    border-radius: 8px;
  }

  .settings-section-header {
    gap: 4px;
    padding: 20px 16px 12px;
  }

  .settings-section-header h2 {
    font-size: 18px;
    line-height: 24px;
  }

  .settings-section-header p {
    line-height: 20px;
  }

  .settings-section-content {
    padding: 0 16px 20px;
  }

  .settings-form > :not([hidden]) ~ :not([hidden]) {
    margin-top: 12px;
  }

  .settings-form .grid {
    gap: 12px;
  }

  .settings-form label > * + * {
    margin-top: 6px;
  }

}
</style>
