<script setup lang="ts">
import { computed } from "vue"
import { useTranslation } from "@/lib/language"
import { isIdentityType, isIDCardLast4 } from "@/lib/identityDocument"

const props = defineProps<{ identityType?: string; last4?: string }>()
const { t } = useTranslation()
const typeLabel = computed(() => {
  if (typeof props.identityType !== "string") return t.value.identityDocument.unavailable
  if (props.identityType === "") return t.value.identityDocument.notProvided
  return isIdentityType(props.identityType)
    ? t.value.identityDocument.types[props.identityType]
    : t.value.identityDocument.unknownType.replace("{value}", props.identityType)
})
const last4Label = computed(() => {
  if (typeof props.last4 !== "string") return t.value.identityDocument.unavailable
  if (props.last4 === "") return t.value.identityDocument.notProvided
  return isIDCardLast4(props.last4) ? props.last4 : t.value.identityDocument.invalidStoredLast4
})
</script>

<template>
  <dl data-testid="identity-document-summary" class="grid gap-4 sm:grid-cols-2">
    <div class="space-y-1">
      <dt class="text-sm text-muted-foreground">{{ t.identityDocument.type }}</dt>
      <dd data-testid="identity-document-type" class="break-words text-sm font-medium">{{ typeLabel }}</dd>
    </div>
    <div class="space-y-1">
      <dt class="text-sm text-muted-foreground">{{ t.identityDocument.last4 }}</dt>
      <dd data-testid="identity-document-last4" class="text-sm font-medium">{{ last4Label }}</dd>
    </div>
  </dl>
</template>
