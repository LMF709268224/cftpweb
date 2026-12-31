<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import { toast } from "vue-sonner"
import { ArrowLeft, ClipboardList, Loader2, Send } from "lucide-vue-next"
import AppShell from "@/components/AppShell.vue"
import LocalizedDatePicker from "@/components/LocalizedDatePicker.vue"
import { apiClient } from "@/lib/apiClient"
import { useTranslation } from "@/lib/language"
import { useUser } from "@/lib/user"
import { readIdentityDocument } from "@/lib/identityDocument"
import { identityValidation, RegistrationProfileError, saveRegistrationProfile } from "@/lib/registrationProfile"
import IdentityDocumentEditor from "@/components/IdentityDocumentEditor.vue"
import IdentityNameNotice from "@/components/IdentityNameNotice.vue"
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
} from "@/lib/locationOptions"
import { GENDER_OPTIONS, PROFILE_TEXT_LIMITS, isValidEmail, isValidInternationalPhone, isValidPostalCode, normalizeGender, validateAdultBirthdate } from "@/lib/profileFormValidation"

const route = useRoute()
const router = useRouter()
const { t, lang } = useTranslation()
const { currentUser, fetchUser } = useUser()
const unitId = String(route.query.unitId || "")
const pipelineId = String(route.query.pipelineId || "")
const courseId = String(route.query.courseId || "")
const loading = ref(false)
const selectedCountryCode = ref("")
const selectedProvinceCode = ref("")
const countryOptions = ref<CountryOption[]>([])
const provinceOptions = ref<any[]>([])
const cityOptions = ref<any[]>([])
let locationInitializationPromise: Promise<void> | null = null
const showProvinceField = computed(() => !selectedCountryCode.value || countryUsesProvinceField(selectedCountryCode.value))
const showCityField = computed(() => !selectedCountryCode.value || countryUsesCityField(selectedCountryCode.value))
const locationGridClass = computed(() => {
  const fieldCount = 1 + Number(showProvinceField.value) + Number(showCityField.value)
  return fieldCount === 3 ? "sm:grid-cols-3" : fieldCount === 2 ? "sm:grid-cols-2" : "sm:grid-cols-1"
})
const organizationPhoneCountryCodes = ref<unknown>([])
const phonePrefixLocale = computed(() => lang.value === "zh" ? "zh-CN" : "en")
const orgPhonePrefixes = computed(() => getOrganizationPhonePrefixes(
  organizationPhoneCountryCodes.value,
  phonePrefixLocale.value,
))
const genderOptions = GENDER_OPTIONS
const formData = reactive({
  ...readIdentityDocument(undefined),
  first_name: "",
  last_name: "",
  email: "",
  gender: "",
  birthdate: "",
  country: "",
  province: "",
  city: "",
  address: "",
  postal_code: "",
  phone_country_code: "",
  phone: "",
})
const returnTo = computed(() => {
  const value = route.query.returnTo
  return Array.isArray(value) ? String(value[0] || "") : String(value || "")
})
const shouldReturnToExams = computed(() => returnTo.value === "/exams")
const backLink = computed(() => {
  if (shouldReturnToExams.value) return "/exams"
  if (pipelineId && courseId) return `/certifications/${encodeURIComponent(pipelineId)}/learn/${encodeURIComponent(courseId)}`
  if (pipelineId) return `/certifications/${encodeURIComponent(pipelineId)}`
  return "/exams"
})
const backLabel = computed(() => {
  if (shouldReturnToExams.value || (!pipelineId && !courseId)) return t.value.examsPage.backToExams
  if (pipelineId && courseId) return t.value.examSignup.backToLearning
  return t.value.examSignup.backToCertification
})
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
  if (!normalizeLocationText(formData.city)) return
  const city = findCityOption(cityOptions.value, formData.city)
  if (city) {
    formData.city = city.name
    return
  }
  if (selectedCountryCode.value === "CN" && selectedProvinceCode.value === "SH") {
    formData.city = ""
    return
  }
  cityOptions.value = [{ name: formData.city, localizedName: formData.city }, ...cityOptions.value]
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

function syncLocationSelectionFromForm() {
  const allCountries = getCachedCountries()
  if (allCountries.length === 0) return
  const countryText = normalizeLocationText(formData.country)
  const zhRegionNames = new Intl.DisplayNames(["zh-CN"], { type: "region" })
  const matchedCountry = allCountries.find((country: any) =>
    [country.name, country.isoCode, country.phonecode].some((value) => normalizeLocationText(value) === countryText) ||
    normalizeLocationText(zhRegionNames.of(country.isoCode)) === countryText,
  )
  const normalizedCountry = normalizeAddressCountryCode(matchedCountry?.isoCode || "")
  selectedCountryCode.value = normalizedCountry.countryCode
  if (normalizedCountry.provinceCode) {
    formData.country = allCountries.find((country: any) => country.isoCode === "CN")?.name || "China"
  }
  refreshProvinceOptions()
  if (selectedCountryCode.value && !countryUsesProvinceField(selectedCountryCode.value)) {
    formData.province = ""
  }

  const provinceText = normalizeLocationText(formData.province)
  const matchedProvince = selectedCountryCode.value
    ? provinceOptions.value.find((state) =>
        state.isoCode === normalizedCountry.provinceCode ||
        provinceMatchValues(state).some((value) => normalizeProvinceText(value) === normalizeProvinceText(provinceText)),
      )
    : undefined
  selectedProvinceCode.value = matchedProvince?.isoCode || ""
  if (normalizedCountry.provinceCode && matchedProvince) {
    formData.province = localizedProvinceName(matchedProvince)
  }
  if (selectedCountryCode.value && !countryUsesCityField(selectedCountryCode.value)) {
    formData.city = ""
  }
  refreshCityOptions()
  ensureCurrentCityOption()
}

function handleCountryChange() {
  const country = countryOptions.value.find((item) => item.code === selectedCountryCode.value)
  formData.country = country?.name || ""
  formData.province = ""
  formData.city = ""
  selectedProvinceCode.value = ""
  refreshProvinceOptions()
  refreshCityOptions()
}

function handleProvinceChange() {
  const province = provinceOptions.value.find((item) => item.isoCode === selectedProvinceCode.value)
  formData.province = province ? localizedProvinceName(province) : ""
  formData.city = ""
  refreshCityOptions()
}

function normalizeDate(value: unknown) {
  return typeof value === "string" ? value.split("T")[0] : ""
}

const savedIdentity = ref(readIdentityDocument(undefined))
const profileReady = ref(false)

function applyProfileToForm(profile: any) {
  savedIdentity.value = readIdentityDocument(profile)
  Object.assign(formData, savedIdentity.value)
  formData.email = profile.email || ""
  formData.gender = normalizeGender(profile.gender)
  formData.birthdate = normalizeDate(profile.birthday)
  formData.first_name = typeof profile.first_name === "string" ? profile.first_name : ""
  formData.last_name = typeof profile.last_name === "string" ? profile.last_name : ""
  formData.phone_country_code = profile.phone_country_code || ""
  formData.phone = profile.phone || ""
  formData.country = typeof profile.country === "string" ? profile.country : ""
  formData.province = profile.province || ""
  formData.city = typeof profile.city === "string" ? profile.city : ""
  formData.address = typeof profile.address_text === "string" ? profile.address_text : ""
  formData.postal_code = profile.postal_code || ""
  syncLocationSelectionFromForm()
  profileReady.value = true
}

async function loadProfile() {
  try {
    const res = currentUser.value || await fetchUser()
    if (res) {
      applyProfileToForm(res)
    }
  } catch (err) {
    console.error("Failed to load user profile", err)
  }
}

function initializeLocationData() {
  if (!locationInitializationPromise) {
    locationInitializationPromise = loadLocationData()
      .then(() => {
        refreshCountryOptions()
        syncLocationSelectionFromForm()
      })
      .catch((err: unknown) => {
        locationInitializationPromise = null
        console.error("Failed to load location data", err)
        toast.error(t.value.common.locationDataLoadFailed, { id: "location-data-load-failed" })
        throw err
      })
  }
  return locationInitializationPromise
}

async function fetchOrgConfig() {
  try {
    const configRes = await apiClient("/api/public/config/organization")
    if (configRes && configRes.country_codes) {
      organizationPhoneCountryCodes.value = configRes.country_codes
    }
  } catch (err) {
    console.error("Failed to load organization config", err)
  }
}

onMounted(() => {
  void loadProfile()
  void initializeLocationData()
    .then(() => {
      void fetchOrgConfig()
    })
    .catch(() => undefined)
})


watch(lang, () => {
  refreshCountryOptions()
  const country = countryOptions.value.find((item) => item.code === selectedCountryCode.value)
  if (country) formData.country = country.name
  const province = provinceOptions.value.find((item) => item.isoCode === selectedProvinceCode.value)
  if (province) formData.province = localizedProvinceName(province)
  refreshCityOptions()
  ensureCurrentCityOption()
})

function validateRegistration(requireComplete: boolean) {
  const identityError = identityValidation(formData, savedIdentity.value)
  if (identityError) {
    toast.error(t.value.identityDocument[identityError])
    return false
  }
  const requiredFields = [
    ["first_name", t.value.examSignup.formFirstName],
    ["last_name", t.value.examSignup.formLastName],
    ["email", t.value.examSignup.formEmail],
    ["gender", t.value.examSignup.formGender],
    ["birthdate", t.value.examSignup.formBirthdate],
    ["country", t.value.examSignup.formCountry],
    ...(showProvinceField.value ? [["province", t.value.examSignup.formProvince] as const] : []),
    ...(showCityField.value ? [["city", t.value.examSignup.formCity] as const] : []),
    ["address", t.value.examSignup.formAddress],
    ["postal_code", t.value.examSignup.formPostalCode],
  ] as const
  for (const [key, label] of requireComplete ? requiredFields : []) {
    if (!String(formData[key]).trim()) {
      toast.error(t.value.examSignup.validationProfileRequired.replace("{{field}}", label))
      return false
    }
  }
  if (requireComplete && !isValidEmail(formData.email)) {
    toast.error(t.value.examSignup.validationInvalidEmail)
    return false
  }
  const birthdateError = validateAdultBirthdate(formData.birthdate)
  if ((requireComplete || formData.birthdate) && birthdateError) {
    toast.error(t.value.examSignup[{
      invalid: "validationInvalidBirthdate",
      future: "validationFutureBirthdate",
      underage: "validationUnderage",
    }[birthdateError] as "validationInvalidBirthdate" | "validationFutureBirthdate" | "validationUnderage"])
    return false
  }
  if (!isValidInternationalPhone(formData.phone)) {
    toast.error(t.value.examSignup.validationInvalidPhone.replace("{{field}}", t.value.examSignup.formWorkPhone))
    return false
  }
  if (!isValidPostalCode(formData.postal_code, requireComplete)) {
    toast.error(t.value.examSignup.validationInvalidPostalCode)
    return false
  }
  return true
}

async function saveExamProfile(requireComplete: boolean) {
  if (!profileReady.value) throw new RegistrationProfileError("profileUnavailable")
  await initializeLocationData()
  syncLocationSelectionFromForm()
  if (!validateRegistration(requireComplete)) return false
  const saved = await saveRegistrationProfile(formData, savedIdentity.value, selectedCountryCode.value)
  applyProfileToForm(saved)
  Object.assign(formData, normalizeLocationForSubmission(selectedCountryCode.value, formData.country, formData.province, formData.city))
  return true
}

function showSaveError(error: unknown) {
  if (error instanceof RegistrationProfileError) toast.error(t.value.examSignup[error.key], { duration: 20_000, closeButton: true })
  console.error("Unable to save exam registration profile", error)
}

async function handleBack() {
  if (loading.value) return
  loading.value = true
  try {
    if (await saveExamProfile(false)) await router.push(backLink.value)
  } catch (error) {
    showSaveError(error)
  } finally {
    loading.value = false
  }
}

async function handleSubmit() {
  if (loading.value) return
  if (!unitId) {
    toast.error(t.value.errorDetails.unitMissing, { duration: 20_000, closeButton: true })
    return
  }
  loading.value = true
  try {
    if (!await saveExamProfile(true)) return
    const signupData: Record<string, unknown> = { ...formData }
    delete signupData.id_card_type
    delete signupData.id_card_last4
    await apiClient(`/api/exams/units/${encodeURIComponent(unitId)}/signup`, { method: "POST", body: JSON.stringify(signupData) })
    toast.success(t.value.examSignup.success, {
      description: t.value.examSignup.successDescription,
      duration: 6000,
    })
    await router.push("/exams")
  } catch (error) {
    showSaveError(error)
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <AppShell content-class="p-0">
    <div class="page-panel">
      <header class="flex h-16 items-center border-b border-border bg-white px-5">
        <ClipboardList class="mr-4 h-4 w-4 text-slate-700" />
        <span class="text-sm font-medium text-foreground">{{ t.examSignup.title }}</span>
      </header>

      <main class="exam-signup-page px-5 py-8 md:px-8 lg:px-10">
        <button type="button" :disabled="loading || !profileReady" data-testid="exam-signup-back" class="exam-signup-back mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground" @click="handleBack">
          <ArrowLeft class="h-4 w-4" /> {{ backLabel }}
        </button>
        <div class="exam-signup-intro mb-8 max-w-2xl">
          <h1 class="text-3xl font-bold tracking-tight text-foreground">{{ t.examSignup.title }}</h1>
          <p class="mt-2 text-muted-foreground">{{ t.examSignup.subtitle }}</p>
        </div>
        <div class="exam-signup-card max-w-2xl rounded-[16px] bg-white p-6 shadow-[0_10px_24px_rgba(15,74,82,0.05)]">
      <form data-testid="exam-signup-form" class="exam-signup-form space-y-6" novalidate @submit.prevent="handleSubmit">
        <div class="space-y-1">
          <p class="text-sm leading-6 text-muted-foreground">{{ t.examSignup.examProfileSaveHint }}</p>
          <p v-if="!profileReady" role="status" class="text-sm text-amber-800">{{ t.examSignup.profileUnavailable }}</p>
        </div>
        <IdentityNameNotice />
        <fieldset :disabled="loading || !profileReady" class="space-y-6">
        <div class="exam-signup-grid grid gap-4 sm:grid-cols-2">
          <label class="space-y-2"><span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formFirstName }}</span><input v-model="formData.first_name" data-testid="exam-signup-first-name" class="input" :maxlength="PROFILE_TEXT_LIMITS.name" required /></label>
          <label class="space-y-2"><span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formLastName }}</span><input v-model="formData.last_name" data-testid="exam-signup-last-name" class="input" :maxlength="PROFILE_TEXT_LIMITS.name" required /></label>
        </div>
        <IdentityDocumentEditor v-model:identity-type="formData.id_card_type" v-model:last4="formData.id_card_last4" />
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="space-y-2"><span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formEmail }}</span><input v-model="formData.email" data-testid="exam-signup-email" class="input" type="email" readonly :maxlength="PROFILE_TEXT_LIMITS.short" required /><span class="block text-xs text-muted-foreground">{{ t.examSignup.verifiedEmailHint }}</span></label>
          <label class="space-y-2">
            <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formGender }}</span>
            <select v-model="formData.gender" data-testid="exam-signup-gender" class="input cursor-pointer" required>
              <option value="" disabled>{{ t.examSignup.formGender }}</option>
              <option v-for="option in genderOptions" :key="option" :value="option">{{ t.common.genderOptions[option] }}</option>
            </select>
          </label>
        </div>
        <label class="block space-y-2">
          <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formBirthdate }}</span>
          <LocalizedDatePicker
            v-model="formData.birthdate"
            data-testid="exam-signup-birthdate"
            :language="lang"
            :placeholder="lang === 'zh' ? '日/月/年' : 'DD/MM/YYYY'"
            :aria-label="t.examSignup.formBirthdate"
            :disabled="loading || !profileReady"
          />
        </label>
        <div class="exam-signup-grid grid gap-4" :class="locationGridClass">
          <label class="space-y-2">
            <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formCountry }}</span>
            <select v-model="selectedCountryCode" data-testid="exam-signup-country" class="input cursor-pointer" required @change="handleCountryChange">
              <option value="" disabled>{{ t.examSignup.formCountry }}</option>
              <option v-for="country in countryOptions" :key="country.code" :value="country.code">{{ country.displayName }}</option>
            </select>
          </label>
          <label v-if="showProvinceField" class="space-y-2">
            <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formProvince }}</span>
            <select v-if="provinceOptions.length > 0" v-model="selectedProvinceCode" class="input cursor-pointer" required @change="handleProvinceChange">
              <option value="" disabled>{{ t.examSignup.formProvince }}</option>
              <option v-for="province in provinceOptions" :key="province.isoCode" :value="province.isoCode">{{ localizedProvinceName(province) }}</option>
            </select>
            <input v-else v-model="formData.province" class="input" :maxlength="PROFILE_TEXT_LIMITS.short" required />
          </label>
          <label v-if="showCityField" class="space-y-2">
            <span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formCity }}</span>
            <select v-if="cityOptions.length > 0" v-model="formData.city" class="input cursor-pointer" required>
              <option value="" disabled>{{ t.examSignup.formCity }}</option>
              <option v-for="city in cityOptions" :key="`${city.name}-${city.latitude}-${city.longitude}`" :value="city.name">{{ localizedCityName(city) }}</option>
            </select>
            <input v-else v-model="formData.city" class="input" :maxlength="PROFILE_TEXT_LIMITS.short" required />
          </label>
        </div>
        <label class="block space-y-2"><span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formAddress }}</span><input v-model="formData.address" data-testid="exam-signup-address" class="input" :maxlength="PROFILE_TEXT_LIMITS.address" required /></label>
        <label class="block space-y-2"><span class="text-sm font-medium"><span class="text-red-500">*</span> {{ t.examSignup.formPostalCode }}</span><input v-model="formData.postal_code" data-testid="exam-signup-postal-code" class="input" :maxlength="PROFILE_TEXT_LIMITS.postalCode" pattern="[A-Za-z0-9][A-Za-z0-9 \x2D]*[A-Za-z0-9]" required /></label>
        <div class="grid gap-4 sm:grid-cols-1">
          <label class="space-y-2">
            <span class="text-sm font-medium">{{ t.examSignup.formWorkPhone }}</span>
            <div class="exam-signup-phone flex gap-2">
              <select v-if="orgPhonePrefixes.length > 0" v-model="formData.phone_country_code" class="input cursor-pointer w-28 shrink-0">
                <option v-for="prefix in orgPhonePrefixes" :key="prefix.code" :value="prefix.code">{{ prefix.dialCode }} · {{ prefix.name }}</option>
              </select>
              <input
                id="exam-signup-work-phone"
                v-model="formData.phone"
                class="exam-signup-phone-input input min-w-0 flex-1"
                type="tel"
                inputmode="tel"
                autocomplete="tel"
                maxlength="24"
                :placeholder="t.examSignup.formWorkPhonePlaceholder"
              />
            </div>
          </label>
        </div>
        </fieldset>
        <div class="flex justify-end pt-2">
          <button type="submit" data-testid="exam-signup-submit" class="btn btn-primary w-full sm:w-auto" :disabled="loading">
            <template v-if="loading"><Loader2 class="h-4 w-4 animate-spin" /> {{ t.examSignup.submitting }}</template>
            <template v-else><Send class="mr-2 h-4 w-4" /> {{ t.examSignup.submit }}</template>
          </button>
        </div>
      </form>
    </div>
      </main>
    </div>
  </AppShell>
</template>

<style scoped>
@media (max-width: 767px) {
  .exam-signup-back {
    margin-bottom: 16px;
  }

  .exam-signup-intro {
    margin-bottom: 16px;
  }

  .exam-signup-intro h1 {
    font-size: 24px;
    line-height: 32px;
  }

  .exam-signup-intro p {
    margin-top: 6px;
    font-size: 14px;
    line-height: 22px;
  }

  .exam-signup-card {
    padding: 16px;
    border-radius: 12px;
  }

  .exam-signup-form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .exam-signup-form > :not([hidden]) ~ :not([hidden]) {
    margin-top: 0;
  }

  .exam-signup-grid {
    gap: 12px;
  }

  .exam-signup-form label {
    gap: 6px;
  }

  .exam-signup-phone select {
    width: 96px;
  }

  .exam-signup-phone-input {
    min-width: 0;
  }

  .exam-signup-form button[type="submit"] {
    min-height: 44px;
  }
}
</style>
