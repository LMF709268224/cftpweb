<script setup lang="ts">
import { Eye, FileText, List, Loader2, Plus, RefreshCw, Send, X } from "lucide-vue-next"
import { computed, nextTick, onMounted, ref, watch } from "vue"
import { toast } from "@/lib/toast"
import ReadonlyField from "@/components/ReadonlyField.vue"
import NotificationParameters from "@/components/NotificationParameters.vue"
import TemplateVariableInsert from "@/components/TemplateVariableInsert.vue"
import { initialTemplatePayload } from "@/lib/notificationTemplate"
import { previewMessageContent, previewMessageTitle, renderMessageTemplateText, type MessagePreviewLanguage } from "@/lib/messagePreview"
import { apiErrorMessage } from "@/lib/apiErrorMessage"
import { apiClient } from "@/lib/apiClient"
import { CREDENTIAL_SOURCE_PDF_CERT } from "@/lib/credentialSource"
import { formatDate, type JsonRecord } from "@/lib/display"
import { useAdminLanguage } from "@/lib/language"
import { pickFirst } from "@/lib/status"

type TabKey = "send" | "sent" | "templates"
type CertificateCategory = { id: string; name: string }

const pageSize = 20
const templatePageSize = 10

const activeTab = ref<TabKey>("send")
const users = ref<JsonRecord[]>([])
const certificateCategoryFilter = ref("all")
const templates = ref<JsonRecord[]>([])
const selectedTemplate = ref<JsonRecord | null>(null)
const selectedUserIds = ref<string[]>([])
const templatePath = ref("")
const payload = ref("{\n}")
const sendTemplate = ref<JsonRecord | null>(null)
const parametersRef = ref<InstanceType<typeof NotificationParameters> | null>(null)
const payloadLoading = ref(false)
const payloadLoadError = ref("")
const msgType = ref(1)
const sending = ref(false)
const sendConfirmOpen = ref(false)
const previewOpen = ref(false)
const previewLanguage = ref<MessagePreviewLanguage>("zh")
const previewTemplate = ref<JsonRecord | null>(null)
const previewValues = ref<Record<string, unknown>>({})

const messages = ref<JsonRecord[]>([])
const messagesLoading = ref(false)
const messagePage = ref(1)
const statusFilter = ref("")
const total = ref(0)
const selectedMessage = ref<JsonRecord | null>(null)
const messageDetailOpen = ref(false)
const templateDetailOpen = ref(false)
const templateEditOpen = ref(false)

const usersLoading = ref(false)
const templatesLoading = ref(false)
const templateSaving = ref(false)
const templatePage = ref(1)
const totalTemplates = ref(0)
const editingTemplatePath = ref("")

const messageCursorStack = ref<string[]>([""])
const messageNextCursor = ref("")
const messageHasMore = ref(false)

const templateCursorStack = ref<string[]>([""])
const templateNextCursor = ref("")
const templateHasMore = ref(false)
const formPath = ref("")
const formTitle = ref("")
const formContent = ref("")
const formDescription = ref("")
const formParameterSchema = ref("{}")
const formVersion = ref(0)
const templateTitleInputRef = ref<HTMLInputElement | null>(null)
const templateContentInputRef = ref<HTMLTextAreaElement | null>(null)
let templateDetailRequestId = 0
let templateEditRequestId = 0
let templatePayloadRequestId = 0
const { t, isZh } = useAdminLanguage()
const copy = computed(() => t.value.messagesAdmin)
const messageTypeLabel = computed(() => [
  copy.value.send.messageTypes.system,
  copy.value.send.messageTypes.examReminder,
  copy.value.send.messageTypes.scoreReport,
  copy.value.send.messageTypes.payment,
  copy.value.send.messageTypes.other,
][msgType.value - 1] || String(msgType.value))
const previewTitle = computed(() => previewMessageTitle(
  renderMessageTemplateText(String(previewTemplate.value?.title_tpl ?? ""), previewValues.value),
  previewLanguage.value,
))
const previewContent = computed(() => previewMessageContent(
  renderMessageTemplateText(String(previewTemplate.value?.content_tpl ?? ""), previewValues.value),
  previewLanguage.value,
))

const tabs = computed(() => [
  { key: "send" as const, label: copy.value.tabs.send, icon: Send, count: selectedUserIds.value.length },
  { key: "sent" as const, label: copy.value.tabs.sent, icon: List, count: total.value },
  { key: "templates" as const, label: copy.value.tabs.templates, icon: FileText, count: totalTemplates.value || templates.value.length },
])
const filteredUsers = computed(() => {
  if (certificateCategoryFilter.value === "all") return users.value
  if (certificateCategoryFilter.value === "none") {
    return users.value.filter((user) => !userCertificateCategories(user).length)
  }
  return users.value.filter((user) => userCertificateCategories(user).some((category) => category.id === certificateCategoryFilter.value))
})
const certificateCategoryOptions = computed(() => {
  const counts = new Map<string, CertificateCategory & { count: number }>()
  for (const user of users.value) {
    for (const category of userCertificateCategories(user)) {
      const current = counts.get(category.id)
      if (current) current.count += 1
      else counts.set(category.id, { ...category, count: 1 })
    }
  }
  return [...counts.values()].sort((left, right) => left.name.localeCompare(right.name))
})
const usersWithoutCertificateCount = computed(() => users.value.filter((user) => !userCertificateCategories(user).length).length)

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))
const templateTotalPages = computed(() => Math.max(1, Math.ceil((totalTemplates.value || templates.value.length) / templatePageSize)))
const selectedTemplateFields = computed(() => selectedTemplate.value || {})
const selectedMessageFields = computed(() => selectedMessage.value || {})

function messageFieldLabel(key: string) {
  const labels = copy.value.sent.fieldLabels as Record<string, string>
  return labels[key] || key
}

function templateFieldLabel(key: string) {
  const labels = copy.value.templates.fieldLabels as Record<string, string>
  return labels[key] || key
}

function templateFieldValue(key: string, value: unknown) {
  if (key.endsWith("_at")) return formatDate(value) || String(value ?? "-")
  return value
}

function userId(user: JsonRecord) {
  return String(pickFirst(user, ["id", "user_id", "candidate_ulid", "ulid"]) || "")
}

function userLabel(user: JsonRecord) {
  return String(pickFirst(user, ["name", "nickname", "email", "phone"]) || copy.value.defaults.user)
}

function userCertificateCategories(user: JsonRecord): CertificateCategory[] {
  if (!Array.isArray(user.certificate_categories)) return []
  return user.certificate_categories.flatMap((category) => {
    if (!category || typeof category !== "object" || Array.isArray(category)) return []
    const id = String(pickFirst(category as JsonRecord, ["id", "cred_def_ulid", "credential_definition_id"]) || "").trim()
    const name = String(pickFirst(category as JsonRecord, ["name", "credential_name", "label"]) || id).trim()
    return id ? [{ id, name }] : []
  })
}

function selectVisibleUsers() {
  selectedUserIds.value = filteredUsers.value.map(userId).filter(Boolean)
}

function changeCertificateCategory() {
  selectedUserIds.value = []
}

function pathOf(template: JsonRecord | null | undefined) {
  return String(pickFirst(template || {}, ["path", "template_path", "template_id"]) || "")
}

function titleOf(template: JsonRecord | null | undefined) {
  return String(pickFirst(template || {}, ["title_tpl", "title", "name", "template_name", "path"]) || pathOf(template) || copy.value.defaults.template)
}

function messageId(message: JsonRecord | null | undefined) {
  return String(pickFirst(message || {}, ["message_id", "msg_id", "id"]) || "")
}

function normalizeParameterSchema(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return ""
  JSON.parse(trimmed)
  return trimmed
}

function validatePayload() {
  if (!payload.value.trim()) return true
  try {
    const parsed = JSON.parse(payload.value)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      toast.error(copy.value.toasts.payloadObjectRequired)
      return false
    }
    return true
  } catch (err) {
    toast.error(copy.value.toasts.payloadInvalid(err instanceof Error ? err.message : String(err)))
    return false
  }
}

let usersRequestId = 0
let templatesListRequestId = 0
let sentMessagesRequestId = 0

function recordList(value: unknown): JsonRecord[] {
  return Array.isArray(value)
    ? value.filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item))
    : []
}

async function loadActiveCertificateCredentials() {
  const credentials: JsonRecord[] = []
  const seenCursors = new Set<string>()
  let cursor = ""

  while (true) {
    const params = new URLSearchParams({ page_size: "100", status: "Active", source: String(CREDENTIAL_SOURCE_PDF_CERT) })
    if (cursor) params.set("cursor", cursor)
    const data = await apiClient<JsonRecord>(`/api/credentials?${params}`)
    credentials.push(...recordList(data.credentials))
    if (!data.has_more) return credentials

    const nextCursor = String(data.next_cursor || "").trim()
    if (!nextCursor || nextCursor === cursor || seenCursors.has(nextCursor)) {
      throw new Error("Credential pagination cursor did not advance")
    }
    seenCursors.add(nextCursor)
    cursor = nextCursor
  }
}

async function loadUsers() {
  const requestId = ++usersRequestId
  usersLoading.value = true
  try {
    const [data, definitionsData, credentials] = await Promise.all([
      apiClient<JsonRecord>("/api/user/list"),
      apiClient<JsonRecord>("/api/credentials/definitions"),
      loadActiveCertificateCredentials(),
    ])
    if (requestId !== usersRequestId) return

    const definitionNames = new Map<string, string>()
    for (const definition of recordList(definitionsData.definitions)) {
      const id = String(pickFirst(definition, ["cred_def_ulid", "id", "credential_definition_id"]) || "").trim()
      const name = String(pickFirst(definition, ["name", "credential_name", "title"]) || id).trim()
      if (id) definitionNames.set(id, name)
    }

    const categoriesByUser = new Map<string, Map<string, CertificateCategory>>()
    for (const credential of credentials) {
      if (credential.source !== CREDENTIAL_SOURCE_PDF_CERT) continue
      const candidateId = String(pickFirst(credential, ["candidate_ulid", "candidate_id", "user_id"]) || "").trim()
      const definitionId = String(pickFirst(credential, ["cred_def_ulid", "catalog_id", "credential_definition_id"]) || "").trim()
      if (!candidateId || !definitionId) continue
      const categoryName = definitionNames.get(definitionId) || definitionId
      const categoryId = `name:${categoryName.toLocaleLowerCase()}`
      const categories = categoriesByUser.get(candidateId) || new Map<string, CertificateCategory>()
      categories.set(categoryId, { id: categoryId, name: categoryName })
      categoriesByUser.set(candidateId, categories)
    }

    users.value = recordList(data.users).map((user) => ({
      ...user,
      certificate_categories: [...(categoriesByUser.get(userId(user))?.values() || [])]
        .sort((left, right) => left.name.localeCompare(right.name)),
    }))
    const availableUserIds = new Set(users.value.map(userId).filter(Boolean))
    selectedUserIds.value = selectedUserIds.value.filter((id) => availableUserIds.has(id))
  } catch (err) {
    if (requestId !== usersRequestId) return
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.usersLoadFailed))
  } finally {
    if (requestId === usersRequestId) usersLoading.value = false
  }
}

async function loadTemplates() {
  const requestId = ++templatesListRequestId
  templatesLoading.value = true
  try {
    const params = new URLSearchParams({
      page_size: String(templatePageSize),
    })
    const cursor = templateCursorStack.value[templatePage.value - 1] || ""
    if (cursor) params.set("cursor", cursor)
    const data = await apiClient<JsonRecord>(`/api/messages/templates?${params}`)
    if (requestId !== templatesListRequestId) return
    const list = Array.isArray(data.templates) ? data.templates : []
    templates.value = list.filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item))
    totalTemplates.value = Number(data.total || data.total_count || templates.value.length)
    templateHasMore.value = Boolean(data.has_more)
    templateNextCursor.value = String(data.next_cursor || "")
    templateCursorStack.value = templateCursorStack.value.slice(0, templatePage.value)
    templateCursorStack.value[templatePage.value] = templateNextCursor.value
    if (!selectedTemplate.value || !templates.value.some((item) => pathOf(item) === pathOf(selectedTemplate.value))) {
      selectedTemplate.value = templates.value[0] || null
    }
  } catch (err) {
    if (requestId !== templatesListRequestId) return
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.templatesLoadFailed))
  } finally {
    if (requestId === templatesListRequestId) templatesLoading.value = false
  }
}

async function loadTemplateDetail(path: string) {
  if (!path) return null
  return apiClient<JsonRecord>(`/api/messages/templates/detail?path=${encodeURIComponent(path)}`)
}

async function selectTemplate(template: JsonRecord) {
  const path = pathOf(template)
  if (!path) return false
  const requestId = ++templateDetailRequestId
  selectedTemplate.value = template
  try {
    const detail = await loadTemplateDetail(path)
    if (requestId !== templateDetailRequestId || pathOf(selectedTemplate.value) !== path) return false
    if (detail) selectedTemplate.value = { ...template, ...detail }
    return true
  } catch (err) {
    if (requestId !== templateDetailRequestId || pathOf(selectedTemplate.value) !== path) return false
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.templateDetailLoadFailed))
    return true
  }
}

async function loadSentMessages() {
  const requestId = ++sentMessagesRequestId
  messagesLoading.value = true
  try {
    const params = new URLSearchParams({
      page_size: String(pageSize),
    })
    const cursor = messageCursorStack.value[messagePage.value - 1] || ""
    if (cursor) params.set("cursor", cursor)
    if (statusFilter.value) params.set("status", statusFilter.value)
    const data = await apiClient<JsonRecord>(`/api/messages/sent?${params}`)
    if (requestId !== sentMessagesRequestId) return
    const list = Array.isArray(data.messages) ? data.messages : []
    messages.value = list.filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item))
    total.value = Number(data.total || messages.value.length)
    messageHasMore.value = Boolean(data.has_more)
    messageNextCursor.value = String(data.next_cursor || "")
    messageCursorStack.value = messageCursorStack.value.slice(0, messagePage.value)
    messageCursorStack.value[messagePage.value] = messageNextCursor.value
    if (!selectedMessage.value || !messages.value.some((item) => messageId(item) === messageId(selectedMessage.value))) {
      openMessage(messages.value[0] || null, messageDetailOpen.value)
    }
    if (!messages.value.length) messageDetailOpen.value = false
  } catch (err) {
    if (requestId !== sentMessagesRequestId) return
    console.error(err)
    messages.value = []
    selectedMessage.value = null
    messageDetailOpen.value = false
    toast.error(apiErrorMessage(err, copy.value.toasts.sentLoadFailed))
  } finally {
    if (requestId === sentMessagesRequestId) messagesLoading.value = false
  }
}

function openMessage(message: JsonRecord | null, open = true) {
  selectedMessage.value = message
  messageDetailOpen.value = open && !!message
}

function closeMessageDetail() {
  messageDetailOpen.value = false
  selectedMessage.value = null
}

async function openTemplateDetail(template: JsonRecord) {
  templateEditRequestId += 1
  templateEditOpen.value = false
  resetTemplateForm()
  const current = await selectTemplate(template)
  if (!current) return
  templateDetailOpen.value = true
}

function closeTemplateDetail() {
  templateDetailRequestId += 1
  templateDetailOpen.value = false
  selectedTemplate.value = null
}

function startTemplateCreate() {
  templateDetailRequestId += 1
  templateEditRequestId += 1
  templateDetailOpen.value = false
  selectedTemplate.value = null
  resetTemplateForm()
  templateEditOpen.value = true
  void nextTick(() => {
    templateTitleInputRef.value?.focus()
  })
}

async function startTemplateEdit(template: JsonRecord | null = selectedTemplate.value) {
  templateDetailRequestId += 1
  templateDetailOpen.value = false
  const current = await editTemplate(template)
  if (!current) return
  templateEditOpen.value = true
  await nextTick()
  templateTitleInputRef.value?.focus()
}

function closeTemplateEdit() {
  templateEditRequestId += 1
  templateEditOpen.value = false
  resetTemplateForm()
}

function openSendConfirmation() {
  if (!selectedUserIds.value.length) {
    toast.error(copy.value.toasts.recipientsRequired)
    return
  }
  if (!templatePath.value) {
    toast.error(copy.value.toasts.templateRequired)
    return
  }
  if (payloadLoading.value || payloadLoadError.value || !validatePayload() || !parametersRef.value?.validate()) return
  sendConfirmOpen.value = true
}

function openMessagePreview() {
  if (!templatePath.value || !sendTemplate.value || payloadLoading.value || payloadLoadError.value) return
  if (!validatePayload() || !parametersRef.value?.validate()) return
  previewValues.value = payload.value.trim() ? JSON.parse(payload.value) as Record<string, unknown> : {}
  previewTemplate.value = { ...sendTemplate.value }
  previewLanguage.value = isZh.value ? "zh" : "en"
  previewOpen.value = true
}

function closeMessagePreview() {
  previewOpen.value = false
}

function closeSendConfirmation() {
  if (!sending.value) sendConfirmOpen.value = false
}

async function sendMessage() {
  if (!sendConfirmOpen.value || sending.value) return
  if (!selectedUserIds.value.length) {
    toast.error(copy.value.toasts.recipientsRequired)
    return
  }
  if (!templatePath.value) {
    toast.error(copy.value.toasts.templateRequired)
    return
  }
  if (payloadLoading.value || payloadLoadError.value || !validatePayload() || !parametersRef.value?.validate()) return

  sending.value = true
  try {
    const data = await apiClient<JsonRecord>("/api/messages/send", {
      method: "POST",
      body: JSON.stringify({
        user_ids: selectedUserIds.value,
        template_path: templatePath.value,
        payload: payload.value,
        msg_type: msgType.value,
      }),
    })
    toast.success(copy.value.toasts.sendSuccess(data.count))
    sendConfirmOpen.value = false
    selectedUserIds.value = []
    templatePath.value = ""
    payload.value = "{\n}"
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.sendFailed))
  } finally {
    sending.value = false
  }
}

async function editTemplate(template: JsonRecord | null = selectedTemplate.value) {
  if (!template) {
    resetTemplateForm()
    return false
  }
  const path = pathOf(template)
  if (!path) {
    resetTemplateForm()
    return false
  }
  const requestId = ++templateEditRequestId
  editingTemplatePath.value = path
  formPath.value = path
  formTitle.value = titleOf(template)
  formDescription.value = String(template.description || "")
  formParameterSchema.value = String(template.parameter_schema ?? "")
  formVersion.value = Number(template.version || 0)
  formContent.value = ""

  try {
    const detail = await loadTemplateDetail(path)
    if (requestId !== templateEditRequestId || editingTemplatePath.value !== path) return false
    if (detail) {
      selectedTemplate.value = { ...template, ...detail }
      formTitle.value = String(detail.title_tpl || formTitle.value)
      formContent.value = String(detail.content_tpl || "")
      formDescription.value = String(detail.description || formDescription.value)
      formParameterSchema.value = String(detail.parameter_schema ?? "")
      formVersion.value = Number(detail.version || formVersion.value)
    }
    return true
  } catch (err) {
    if (requestId !== templateEditRequestId || editingTemplatePath.value !== path) return false
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.templateDetailLoadFailed))
    return true
  }
}

function resetTemplateForm() {
  editingTemplatePath.value = ""
  formPath.value = ""
  formTitle.value = ""
  formContent.value = ""
  formDescription.value = ""
  formParameterSchema.value = "{}"
  formVersion.value = 0
}

async function saveTemplate() {
  const path = editingTemplatePath.value || formPath.value.trim()
  if (!path || !formTitle.value.trim() || !formContent.value.trim()) {
    toast.error(copy.value.toasts.templateFieldsRequired)
    return
  }
  let parameterSchema = "{}"
  try {
    parameterSchema = normalizeParameterSchema(formParameterSchema.value)
  } catch {
    toast.error(copy.value.toasts.parameterSchemaInvalid)
    return
  }

  templateSaving.value = true
  try {
    await apiClient("/api/messages/templates", {
      method: editingTemplatePath.value ? "PUT" : "POST",
      body: JSON.stringify({
        path,
        title_tpl: formTitle.value,
        content_tpl: formContent.value,
        description: formDescription.value,
        parameter_schema: parameterSchema,
        current_version: formVersion.value,
      }),
    })
    toast.success(editingTemplatePath.value ? copy.value.toasts.templateUpdated : copy.value.toasts.templateCreated)
    const savedPath = path
    closeTemplateEdit()
    await loadTemplates()
    const savedTemplate = templates.value.find((item) => pathOf(item) === savedPath)
    if (savedTemplate) await selectTemplate(savedTemplate)
  } catch (err) {
    console.error(err)
    toast.error(apiErrorMessage(err, copy.value.toasts.templateSaveFailed))
  } finally {
    templateSaving.value = false
  }
}

async function loadSendTemplate(path: string) {
  const requestId = ++templatePayloadRequestId
  sendTemplate.value = null
  payloadLoadError.value = ""
  payloadLoading.value = !!path
  if (!path) {
    payload.value = "{\n}"
    return
  }
  try {
    const detail = await loadTemplateDetail(path)
    if (requestId !== templatePayloadRequestId || templatePath.value !== path) return
    sendTemplate.value = detail
    payload.value = initialTemplatePayload(String(detail?.parameter_schema ?? ""), [String(detail?.title_tpl ?? ""), String(detail?.content_tpl ?? "")])
  } catch (err) {
    if (requestId !== templatePayloadRequestId || templatePath.value !== path) return
    payloadLoadError.value = apiErrorMessage(err, copy.value.toasts.templateDetailLoadFailed)
  } finally {
    if (requestId === templatePayloadRequestId) payloadLoading.value = false
  }
}
watch(templatePath, (path) => { void loadSendTemplate(path) })

watch(statusFilter, () => {
  messagePage.value = 1
  messageCursorStack.value = [""]
  messageNextCursor.value = ""
  messageHasMore.value = false
})

watch([activeTab, messagePage, statusFilter], () => {
  if (activeTab.value === "sent") void loadSentMessages()
})

watch(templatePage, () => {
  if (activeTab.value === "templates") void loadTemplates()
})

onMounted(async () => {
  await Promise.all([loadUsers(), loadTemplates()])
})
</script>

<template>
  <section class="mx-auto flex min-h-screen w-full max-w-[1580px] flex-col gap-5 px-4 py-5 md:gap-6 md:px-8 md:py-8">
    <header class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-3xl font-black tracking-tight md:text-4xl">{{ copy.title }}</h1>
        <p class="mt-2 text-slate-600">{{ copy.subtitle }}</p>
      </div>
      <div class="flex flex-wrap gap-3">
        <button class="inline-flex h-10 items-center gap-2 rounded-xl border bg-white px-4 text-sm font-bold shadow-sm" type="button" @click="loadUsers">
          <RefreshCw class="h-4 w-4" :class="usersLoading ? 'animate-spin' : ''" />
          {{ copy.refreshUsers }}
        </button>
        <button class="inline-flex h-10 items-center gap-2 rounded-xl border bg-white px-4 text-sm font-bold shadow-sm" type="button" @click="loadTemplates">
          <RefreshCw class="h-4 w-4" :class="templatesLoading ? 'animate-spin' : ''" />
          {{ copy.refreshTemplates }}
        </button>
      </div>
    </header>

    <section class="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm md:rounded-3xl">
      <div class="grid grid-cols-3 gap-2 md:flex md:flex-wrap md:gap-3">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          class="min-h-16 rounded-2xl border px-2 py-2 text-center transition md:min-h-12 md:flex-none md:min-w-48 md:px-4 md:py-3 md:text-left"
          :class="activeTab === tab.key ? 'border-sky-200 bg-sky-50 shadow-sm' : 'border-slate-100 hover:bg-slate-50'"
          type="button"
          @click="activeTab = tab.key"
        >
          <div class="flex h-full items-center justify-center md:justify-between">
            <span class="inline-flex flex-col items-center justify-center gap-1 whitespace-nowrap text-xs font-black leading-4 md:flex-row md:gap-2 md:text-base">
              <component :is="tab.icon" class="h-4 w-4" />
              {{ tab.label }}
            </span>
            
          </div>
        </button>
      </div>
    </section>

    <div>

      <main class="min-w-0">
        <section v-if="activeTab === 'send'" class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:rounded-3xl md:p-6">
          <h2 class="text-xl font-black">{{ copy.send.title }}</h2>
          <div class="mt-6 grid gap-6 lg:grid-cols-[1fr_1fr]">
            <div>
              <label class="mb-4 block">
                <span class="font-bold">{{ copy.send.certificateCategory }}</span>
                <select v-model="certificateCategoryFilter" class="mt-2 h-11 w-full rounded-xl border border-slate-200 bg-white px-4 disabled:cursor-not-allowed disabled:bg-slate-100" :disabled="usersLoading" @change="changeCertificateCategory">
                  <option value="all">{{ copy.send.allCertificateCategories(users.length) }}</option>
                  <option value="none">{{ copy.send.withoutCertificate(usersWithoutCertificateCount) }}</option>
                  <option v-for="category in certificateCategoryOptions" :key="category.id" :value="category.id">
                    {{ copy.send.certificateCategoryOption(category.name, category.count) }}
                  </option>
                </select>
              </label>
              <div class="mb-2 flex items-center justify-between">
                <label class="font-bold">{{ copy.send.recipients }}</label>
                <div class="flex gap-3 text-sm">
                  <button class="font-bold text-blue-700 disabled:cursor-not-allowed disabled:text-slate-400" :disabled="usersLoading" type="button" @click="selectVisibleUsers">{{ copy.send.selectAll }}</button>
                  <button class="font-bold text-slate-500" type="button" @click="selectedUserIds = []">{{ copy.send.clear }}</button>
                </div>
              </div>
              <div class="max-h-[360px] overflow-y-auto rounded-2xl border border-slate-200 p-3 md:max-h-[520px]">
                <div v-if="usersLoading" class="flex items-center justify-center gap-2 p-6 text-slate-500">
                  <Loader2 class="h-4 w-4 animate-spin" />
                  {{ copy.send.loadingUsers }}
                </div>
                <template v-else>
                  <label v-for="user in filteredUsers" :key="userId(user)" class="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 hover:bg-slate-50">
                    <input v-model="selectedUserIds" class="h-4 w-4" type="checkbox" :value="userId(user)" />
                    <span class="font-semibold">{{ userLabel(user) }}</span>
                    <span v-if="user.email && userLabel(user) !== user.email" class="break-all text-xs text-slate-400">{{ user.email }}</span>
                  </label>
                  <div v-if="!filteredUsers.length" class="p-6 text-center text-slate-500">{{ copy.send.noUsersInCategory }}</div>
                </template>
              </div>
              <p class="mt-2 text-sm text-slate-500">{{ copy.send.selectedUsers(selectedUserIds.length) }}</p>
            </div>

            <div class="space-y-4">
              <label class="block">
                <span class="font-bold">{{ copy.send.template }}</span>
                <select v-model="templatePath" class="mt-2 h-11 w-full rounded-xl border border-slate-200 px-4">
                  <option value="">{{ copy.send.selectTemplate }}</option>
                  <option v-for="template in templates" :key="pathOf(template)" :value="pathOf(template)">
                    {{ titleOf(template) }} ({{ pathOf(template) }})
                  </option>
                </select>
              </label>

              <label class="block">
                <span class="font-bold">{{ copy.send.messageType }}</span>
                <select v-model.number="msgType" class="mt-2 h-11 w-full rounded-xl border border-slate-200 px-4">
                  <option :value="1">{{ copy.send.messageTypes.system }}</option>
                  <option :value="2">{{ copy.send.messageTypes.examReminder }}</option>
                  <option :value="3">{{ copy.send.messageTypes.scoreReport }}</option>
                  <option :value="4">{{ copy.send.messageTypes.payment }}</option>
                  <option :value="5">{{ copy.send.messageTypes.other }}</option>
                </select>
              </label>

              <p v-if="payloadLoading" role="status" class="text-sm text-slate-500">{{ isZh ? '正在加载模板参数...' : 'Loading template parameters...' }}</p>
              <div v-if="payloadLoadError" role="alert" class="text-sm text-red-600">
                {{ payloadLoadError }}
                <button type="button" class="ml-2 underline" @click="loadSendTemplate(templatePath)">{{ copy.refreshTemplates }}</button>
              </div>
              <NotificationParameters ref="parametersRef" v-model="payload" :schema="String(sendTemplate?.parameter_schema ?? '')" :texts="[String(sendTemplate?.title_tpl ?? ''), String(sendTemplate?.content_tpl ?? '')]" :raw-label="copy.send.payload" :disabled="payloadLoading || sending || !!payloadLoadError" />

              <div class="flex flex-wrap gap-3">
                <button class="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 font-bold text-slate-800 disabled:opacity-50 sm:w-auto" :disabled="!sendTemplate || sending || payloadLoading || !!payloadLoadError" type="button" @click="openMessagePreview">
                  <Eye class="h-4 w-4" />
                  {{ isZh ? '预览站内信' : 'Preview message' }}
                </button>
                <button class="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 font-bold text-white disabled:opacity-50 sm:w-auto" :disabled="sending || payloadLoading || !!payloadLoadError" type="button" @click="openSendConfirmation">
                  <Loader2 v-if="sending" class="h-4 w-4 animate-spin" />
                  <Send v-else class="h-4 w-4" />
                  {{ sending ? copy.send.sending : copy.send.sendButton }}
                </button>
              </div>
            </div>
          </div>
        </section>

        <section v-else-if="activeTab === 'sent'" class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:rounded-3xl">
          <div class="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 p-4 md:p-5">
            <div class="min-w-0">
              <h2 class="text-xl font-black">{{ copy.sent.title }}</h2>
              
            </div>
            <div class="flex w-full flex-wrap items-center gap-3 sm:w-auto">
              <span class="rounded-full bg-slate-100 px-3 py-1 text-sm font-black text-slate-600">{{ copy.sent.totalText(total) }}</span>
              <select v-model="statusFilter" class="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 px-4 text-sm sm:flex-none">
              <option value="">{{ copy.sent.allStatus }}</option>
              <option value="0">{{ copy.sent.unread }}</option>
              <option value="1">{{ copy.sent.read }}</option>
            </select>
            </div>
          </div>
          <div class="hidden grid-cols-[minmax(0,1fr)_180px_112px] gap-5 border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs font-black text-slate-500 md:grid">
            <span>{{ copy.sent.columns.message }}</span>
            <span class="text-right">{{ copy.sent.columns.time }}</span>
            <span class="text-right">{{ copy.sent.columns.action }}</span>
          </div>
          <div v-if="messagesLoading" class="p-8 text-center text-slate-500 md:p-12">
            <Loader2 class="mx-auto mb-2 h-6 w-6 animate-spin" />
            {{ copy.sent.loading }}
          </div>
          <div v-else-if="messages.length" class="divide-y divide-slate-100">
            <div
              v-for="message in messages"
              :key="messageId(message)"
              class="flex flex-col gap-3 px-4 py-4 transition hover:bg-sky-50 md:grid md:grid-cols-[minmax(0,1fr)_180px_112px] md:items-center md:gap-5 md:px-5"
              :class="messageId(selectedMessage) === messageId(message) ? 'bg-sky-50' : ''"
            >
              <div class="min-w-0">
                <div class="break-words font-black text-slate-950 md:truncate">{{ pickFirst(message, ["title", "subject", "template_path", "message_id"]) || copy.defaults.message }}</div>
                <div class="mt-1 break-all text-xs font-semibold text-slate-500">{{ copy.sent.idPrefix }}{{ messageId(message) || "-" }}</div>
              </div>
              <div class="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-3 py-2 md:block md:rounded-none md:bg-transparent md:p-0">
                <span class="text-xs font-black text-slate-400 md:hidden">{{ copy.sent.columns.time }}</span>
                <span class="text-right text-sm font-semibold text-slate-500">{{ formatDate(String(pickFirst(message, ["created_at", "sent_at", "updated_at"]) || "")) }}</span>
              </div>
              <div class="text-right">
                <button
                  class="inline-flex w-full items-center justify-center rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-700 transition hover:underline md:w-auto md:border-0 md:bg-transparent md:px-0 md:py-0"
                  type="button"
                  @click.stop="openMessage(message)"
                >
                  {{ copy.sent.viewDetails }}
                </button>
              </div>
            </div>
          </div>
          <div v-else class="p-8 text-center text-slate-500 md:p-12">{{ copy.sent.empty }}</div>
          <div class="flex flex-col items-stretch justify-between gap-3 border-t border-slate-200 p-4 sm:flex-row sm:items-center md:p-5">
            <span class="text-center text-sm font-bold text-slate-500 sm:text-left">{{ copy.sent.pageText(messagePage, totalPages) }}</span>
            <div class="flex flex-col gap-3 sm:flex-row">
              <button class="rounded-xl border px-4 py-2 font-bold disabled:opacity-40" type="button" :disabled="messagePage <= 1" @click="messagePage--">{{ copy.sent.prev }}</button>
              <button class="rounded-xl border px-4 py-2 font-bold disabled:opacity-40" type="button" :disabled="!messageHasMore" @click="messagePage++">{{ copy.sent.next }}</button>
            </div>
          </div>
        </section>

        <section v-else class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:rounded-3xl">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 md:p-5">
            <div class="min-w-0">
              <h2 class="text-xl font-black">{{ copy.templates.listTitle }}</h2>
              
            </div>
            <div class="flex w-full flex-wrap items-center gap-3 sm:w-auto">
              <span class="rounded-full bg-slate-100 px-3 py-1 text-sm font-black text-slate-600">{{ copy.templates.totalText(totalTemplates || templates.length) }}</span>
              <button class="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white shadow-sm sm:flex-none" type="button" @click="startTemplateCreate">
              <Plus class="h-4 w-4" />
              {{ copy.templates.createTitle }}
            </button>
          </div>
          </div>
          <div class="hidden grid-cols-[minmax(0,1fr)_140px_180px_160px] gap-5 border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs font-black text-slate-500 md:grid">
            <span>{{ copy.templates.columns.template }}</span>
            <span class="text-center">{{ copy.templates.columns.version }}</span>
            <span class="text-right">{{ copy.templates.columns.updatedAt }}</span>
            <span class="text-right">{{ copy.templates.columns.action }}</span>
          </div>
          <div v-if="templatesLoading" class="p-8 text-center text-slate-500 md:p-12">
            <Loader2 class="mx-auto mb-2 h-6 w-6 animate-spin" />
            {{ copy.templates.loading }}
          </div>
          <div v-else-if="templates.length" class="divide-y divide-slate-100">
            <div
              v-for="template in templates"
              :key="pathOf(template)"
              class="flex flex-col gap-3 px-4 py-4 transition hover:bg-slate-50 md:grid md:grid-cols-[minmax(0,1fr)_140px_180px_160px] md:items-center md:gap-5 md:px-5"
              :class="pathOf(selectedTemplate) === pathOf(template) ? 'bg-sky-50' : ''"
            >
              <div class="min-w-0">
                <div class="break-words font-black text-slate-950 md:truncate">{{ titleOf(template) }}</div>
                <div class="mt-1 break-all text-sm font-semibold text-slate-500">{{ pathOf(template) }}</div>
                <div v-if="template.description" class="mt-1 break-words text-xs font-semibold text-slate-400 md:truncate">{{ template.description }}</div>
              </div>
              <div class="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-3 py-2 md:block md:rounded-none md:bg-transparent md:p-0 md:text-center">
                <span class="text-xs font-black text-slate-400 md:hidden">{{ copy.templates.columns.version }}</span>
                <span class="inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-600">v{{ String(template.version || "-") }}</span>
              </div>
              <div class="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-3 py-2 md:block md:rounded-none md:bg-transparent md:p-0">
                <span class="text-xs font-black text-slate-400 md:hidden">{{ copy.templates.columns.updatedAt }}</span>
                <span class="text-right text-sm font-semibold text-slate-500">{{ formatDate(String(pickFirst(template, ["updated_at", "created_at"]) || "")) }}</span>
              </div>
              <div class="flex flex-col justify-end gap-3 sm:flex-row">
                <button class="inline-flex items-center justify-center rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-700 transition hover:underline md:border-0 md:bg-transparent md:px-0 md:py-0" type="button" @click="openTemplateDetail(template)">{{ copy.templates.viewDetails }}</button>
                <button class="inline-flex items-center justify-center rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-600 transition hover:underline md:border-0 md:bg-transparent md:px-0 md:py-0" type="button" @click="startTemplateEdit(template)">{{ copy.templates.edit }}</button>
              </div>
            </div>
          </div>
          <div v-else class="p-8 text-center text-slate-500 md:p-12">{{ copy.templates.empty }}</div>
          <div class="flex flex-col items-stretch justify-between gap-3 border-t border-slate-200 p-4 sm:flex-row sm:items-center md:p-5">
            <span class="text-center text-sm font-bold text-slate-500 sm:text-left">{{ copy.sent.pageText(templatePage, templateTotalPages) }}</span>
            <div class="flex flex-col gap-3 sm:flex-row">
              <button class="rounded-xl border px-4 py-2 font-bold disabled:opacity-40" type="button" :disabled="templatePage <= 1 || templatesLoading" @click="templatePage--">{{ copy.sent.prev }}</button>
              <button class="rounded-xl border px-4 py-2 font-bold disabled:opacity-40" type="button" :disabled="!templateHasMore || templatesLoading" @click="templatePage++">{{ copy.sent.next }}</button>
            </div>
          </div>
        </section>
      </main>
    </div>

    <Teleport to="body">
      <div v-if="messageDetailOpen && selectedMessage" class="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-0 md:p-6">
        <section v-modal-dialog="closeMessageDetail" class="flex h-full max-h-none w-full max-w-[1120px] flex-col overflow-hidden rounded-none bg-white shadow-2xl md:h-auto md:max-h-[88vh] md:rounded-3xl">
          <div class="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-4 md:px-6 md:py-5">
            <div class="min-w-0">
              <h2 class="break-words text-xl font-black text-slate-950 md:truncate md:text-2xl">{{ copy.sent.detailTitle }}</h2>
            </div>
            <button
              class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
              type="button"
              :aria-label="copy.sent.close"
              @click="closeMessageDetail"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <div class="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 md:p-5">
            <div class="grid gap-4 md:grid-cols-2">
              <ReadonlyField
                v-for="(value, key) in selectedMessageFields"
                :key="key"
                :label="messageFieldLabel(String(key))"
                :value="value"
                :mono="Array.isArray(value) || (!!value && typeof value === 'object')"
                :max-height="Array.isArray(value) || (!!value && typeof value === 'object') ? '180px' : undefined"
              />
            </div>
          </div>
        </section>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="templateDetailOpen && selectedTemplate" class="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-0 md:p-6">
        <section v-modal-dialog="closeTemplateDetail" class="flex h-full max-h-none w-full max-w-[1120px] flex-col overflow-hidden rounded-none bg-white shadow-2xl md:h-auto md:max-h-[88vh] md:rounded-3xl">
          <div class="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-4 md:px-6 md:py-5">
            <div class="min-w-0">
              <h2 class="break-words text-xl font-black text-slate-950 md:truncate md:text-2xl">{{ copy.templates.detailTitle }}</h2>
              <p class="mt-1 break-all text-sm font-semibold text-slate-500">{{ pathOf(selectedTemplate) }}</p>
            </div>
            <button
              class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
              type="button"
              :aria-label="copy.sent.close"
              @click="closeTemplateDetail"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <div class="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 md:p-5">
            <div class="grid gap-4 md:grid-cols-2">
              <ReadonlyField
                v-for="(value, key) in selectedTemplateFields"
                :key="key"
                :label="templateFieldLabel(String(key))"
                :value="templateFieldValue(String(key), value)"
                :mono="Array.isArray(value) || (!!value && typeof value === 'object')"
                :max-height="Array.isArray(value) || (!!value && typeof value === 'object') ? '180px' : undefined"
              />
            </div>
          </div>
        </section>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="templateEditOpen" class="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-0 md:p-6">
        <form v-modal-dialog="closeTemplateEdit" class="flex h-full max-h-none w-full max-w-[920px] flex-col overflow-hidden rounded-none bg-white shadow-2xl md:h-auto md:max-h-[88vh] md:rounded-3xl" @submit.prevent="saveTemplate">
          <div class="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-4 md:px-6 md:py-5">
            <div class="min-w-0">
              <h2 class="break-words text-xl font-black text-slate-950 md:truncate md:text-2xl">{{ editingTemplatePath ? copy.templates.editTitle : copy.templates.createTitle }}</h2>
              <p v-if="editingTemplatePath" class="mt-1 break-all text-sm font-semibold text-slate-500">{{ formPath }}</p>
            </div>
            <button
              class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
              type="button"
              :aria-label="copy.sent.close"
              @click="closeTemplateEdit"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 md:p-5">
            <label class="block">
              <span class="text-sm font-bold"><span class="mr-1 text-red-500" aria-hidden="true">*</span>{{ copy.templates.path }}</span>
              <input v-model="formPath" class="mt-2 h-11 w-full rounded-xl border border-slate-200 px-4 disabled:bg-slate-100" :disabled="!!editingTemplatePath" />
            </label>
            <div class="block">
              <label for="message-template-title" class="text-sm font-bold"><span class="mr-1 text-red-500" aria-hidden="true">*</span>{{ copy.templates.titleTemplate }}</label>
              <input id="message-template-title" ref="templateTitleInputRef" v-model="formTitle" data-dialog-initial-focus class="mt-2 h-11 w-full rounded-xl border border-slate-200 px-4" />
              <TemplateVariableInsert v-model="formTitle" :schema="formParameterSchema" :texts="[formTitle, formContent]" :target="templateTitleInputRef" :label="isZh ? '插入变量' : 'Insert variable'" :empty-label="isZh ? '暂无变量' : 'No variables'" syntax="message" />
            </div>
            <div class="block">
              <label for="message-template-content" class="text-sm font-bold"><span class="mr-1 text-red-500" aria-hidden="true">*</span>{{ copy.templates.contentTemplate }}</label>
              <textarea id="message-template-content" ref="templateContentInputRef" v-model="formContent" class="mt-2 min-h-56 w-full rounded-xl border border-slate-200 p-4" />
              <TemplateVariableInsert v-model="formContent" :schema="formParameterSchema" :texts="[formTitle, formContent]" :target="templateContentInputRef" :label="isZh ? '插入变量' : 'Insert variable'" :empty-label="isZh ? '暂无变量' : 'No variables'" syntax="message" />
            </div>
            <label class="block">
              <span class="text-sm font-bold">{{ copy.templates.description }}</span>
              <textarea v-model="formDescription" class="mt-2 min-h-24 w-full rounded-xl border border-slate-200 p-4" />
            </label>
            <label class="block">
              <span class="text-sm font-bold">{{ copy.templates.parameterSchema }}</span>
              <textarea v-model="formParameterSchema" class="mt-2 min-h-32 w-full rounded-xl border border-slate-200 p-4 font-mono text-sm" />
            </label>
          </div>

          <div class="flex flex-col items-stretch justify-end gap-3 border-t border-slate-200 px-4 py-4 sm:flex-row sm:items-center md:px-6 md:py-5">
            <button class="inline-flex h-11 min-w-[96px] items-center justify-center rounded-xl border px-5 font-bold" type="button" @click="closeTemplateEdit">{{ copy.templates.cancel }}</button>
            <button class="inline-flex h-11 min-w-[120px] items-center justify-center rounded-xl bg-blue-700 px-5 font-bold text-white shadow-sm disabled:opacity-50" :disabled="templateSaving" type="submit">
              {{ templateSaving ? copy.templates.saving : copy.templates.save }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>
    <Teleport to="body">
      <div v-if="previewOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-6">
        <section v-modal-dialog="closeMessagePreview" role="dialog" aria-modal="true" :aria-label="isZh ? '站内信预览' : 'Message preview'" class="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-white shadow-2xl">
          <header class="flex items-center justify-between gap-3 border-b border-slate-200 p-4 sm:px-6">
            <h2 class="text-lg font-bold text-slate-950">{{ isZh ? '站内信预览' : 'Message preview' }}</h2>
            <button data-dialog-initial-focus type="button" :aria-label="isZh ? '关闭预览' : 'Close preview'" class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-600" @click="closeMessagePreview"><X class="h-4 w-4" /></button>
          </header>
          <div class="min-h-0 overflow-y-auto p-4 sm:p-6">
            <div class="inline-flex rounded-md border border-slate-200 bg-slate-50 p-1" role="group" :aria-label="isZh ? '预览语言' : 'Preview language'">
              <button v-for="language in (['zh', 'en'] as const)" :key="language" type="button" class="rounded px-3 py-1.5 text-sm font-semibold" :class="previewLanguage === language ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'" :aria-pressed="previewLanguage === language" @click="previewLanguage = language">{{ language === 'zh' ? '中文' : 'English' }}</button>
            </div>
            <article class="mt-5 min-w-0 break-words rounded-md border border-slate-200 bg-white p-4 sm:p-5">
              <h3 class="text-lg font-bold text-slate-950">{{ previewTitle }}</h3>
              <div class="mt-4 border-t border-slate-100 pt-2 text-sm leading-7 text-slate-700 [&_a]:text-blue-700 [&_a]:underline [&_h3]:text-base [&_h4]:text-base [&_h5]:text-base [&_h6]:text-base" v-html="previewContent" @click.prevent />
            </article>
          </div>
        </section>
      </div>
    </Teleport>
    <Teleport to="body">
      <div v-if="sendConfirmOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 md:p-6">
        <section v-modal-dialog="closeSendConfirmation" role="dialog" aria-modal="true" :aria-label="isZh ? '确认发送站内信' : 'Confirm message'" class="w-full max-w-lg rounded-lg bg-white p-5 shadow-2xl">
          <h2 class="text-lg font-bold text-slate-950">{{ isZh ? '确认发送站内信' : 'Confirm message' }}</h2>
          <dl class="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt class="text-slate-500">{{ isZh ? '收件人数' : 'Recipients' }}</dt><dd class="font-semibold text-slate-900">{{ selectedUserIds.length }}</dd>
            <dt class="text-slate-500">{{ isZh ? '模板' : 'Template' }}</dt><dd class="break-all font-semibold text-slate-900">{{ templatePath }}</dd>
            <dt class="text-slate-500">{{ isZh ? '消息类型' : 'Message type' }}</dt><dd class="font-semibold text-slate-900">{{ messageTypeLabel }}</dd>
          </dl>
          <div class="mt-4 text-sm font-semibold text-slate-700">{{ isZh ? '模板参数' : 'Template parameters' }}</div>
          <pre class="mt-2 max-h-48 overflow-auto rounded-md bg-slate-50 p-3 text-xs text-slate-800">{{ payload }}</pre>
          <div class="mt-5 flex justify-end gap-3">
            <button data-dialog-initial-focus type="button" class="h-10 rounded-md border border-slate-300 px-4 text-sm font-semibold" :disabled="sending" @click="closeSendConfirmation">{{ isZh ? '返回修改' : 'Back to edit' }}</button>
            <button type="button" class="h-10 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50" :disabled="sending" @click="sendMessage">{{ sending ? copy.send.sending : copy.send.sendButton }}</button>
          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>
