<script setup lang="ts">
import { computed } from "vue"
import { Loader2 } from "lucide-vue-next"
import { allowedExamScheduleTypes, bookedExamMode, examRescheduleType, type ExamBookingURLType } from "@/lib/examBooking"
import { useTranslation } from "@/lib/language"

const props = defineProps<{
  exam: { exam_delivery_mode?: unknown; delivery_mode?: unknown; last_termurl_type?: unknown }
  canSchedule: boolean
  canManage: boolean
  loading: boolean
}>()
const emit = defineEmits<{ request: [urlType: ExamBookingURLType] }>()
const { t } = useTranslation()
const allowedTypes = computed(() => allowedExamScheduleTypes(props.exam.exam_delivery_mode))
const bookedMode = computed(() => bookedExamMode(props.exam))
const rescheduleType = computed(() => examRescheduleType(props.exam))
</script>

<template>
  <div class="flex max-w-sm flex-col gap-2" data-testid="exam-booking-actions" :aria-busy="loading">
    <p v-if="bookedMode" class="text-sm text-muted-foreground">
      {{ t.examsPage.bookedMode }}: {{ bookedMode === 'online' ? t.examsPage.scheduleOnline : t.examsPage.scheduleOffline }}
    </p>
    <template v-if="canSchedule">
      <p v-if="allowedTypes === null" role="status" class="text-sm text-amber-800">{{ t.examsPage.scheduleModeUnavailable }}</p>
      <p v-else-if="allowedTypes.length === 0" class="text-sm text-muted-foreground">{{ t.examsPage.noExam }}</p>
      <div v-else class="flex flex-wrap gap-2">
        <button v-for="mode in allowedTypes" :key="mode" type="button" class="btn btn-primary rounded-lg" :disabled="loading" @click="emit('request', mode)">
          <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
          {{ mode === 'proctorsch' ? t.examsPage.scheduleOnlineAction : t.examsPage.scheduleOfflineAction }}
        </button>
      </div>
    </template>
    <template v-if="canManage">
      <p v-if="!rescheduleType" role="status" class="text-sm text-amber-800">{{ t.examsPage.bookedModeUnavailable }}</p>
      <div class="flex flex-wrap gap-2">
        <button v-if="rescheduleType" type="button" class="btn btn-primary rounded-lg" :disabled="loading" @click="emit('request', rescheduleType)">
          <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
          {{ t.examsPage.rescheduleExam }}
        </button>
        <button type="button" class="btn btn-outline rounded-lg" :disabled="loading" @click="emit('request', 'cancel')">{{ t.examsPage.cancelExamAppointment }}</button>
      </div>
    </template>
  </div>
</template>
