<script setup lang="ts">
import { useTranslation } from "@/lib/language"
import { IDENTITY_TYPES, isIdentityType } from "@/lib/identityDocument"

const identityType = defineModel<string | undefined>("identityType")
const last4 = defineModel<string | undefined>("last4")
const { t } = useTranslation()
</script>

<template>
  <div class="grid gap-4 sm:grid-cols-2" data-testid="identity-document-editor">
    <label class="space-y-2">
      <span class="text-sm font-medium">{{ t.identityDocument.type }}</span>
      <select v-model="identityType" class="input cursor-pointer" data-testid="registration-identity-type">
        <option :value="undefined" disabled>{{ t.identityDocument.selectType }}</option>
        <option value="">{{ t.identityDocument.selectType }}</option>
        <option v-if="identityType && !isIdentityType(identityType)" :value="identityType" disabled>{{ t.identityDocument.unknownType.replace('{value}', identityType) }}</option>
        <option v-for="type in IDENTITY_TYPES" :key="type" :value="type">{{ t.identityDocument.types[type] }}</option>
      </select>
      <span v-if="identityType === undefined" class="block text-xs text-amber-800">{{ t.identityDocument.unavailable }}</span>
    </label>
    <label class="space-y-2">
      <span class="text-sm font-medium">{{ t.identityDocument.last4 }}</span>
      <input v-model="last4" data-testid="registration-id-last4" class="input" type="text" inputmode="text" maxlength="4" pattern="[A-Za-z0-9]{4}" autocomplete="off" />
      <span class="block text-xs text-muted-foreground">{{ t.identityDocument.last4Hint }}</span>
      <span v-if="last4 === undefined" class="block text-xs text-amber-800">{{ t.identityDocument.unavailable }}</span>
    </label>
  </div>
</template>
