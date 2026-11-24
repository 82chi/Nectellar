<script setup lang="ts">
import { CalendarDays, TriangleAlert } from '@lucide/vue'
import type { ShredderTask } from '../data/models'
import { isTaskOverdue } from '../utils/shredder'
const props = defineProps<{ task: ShredderTask; now: number }>()
const { t, format } = useShredderText()
const overdue = computed(() => isTaskOverdue(props.task, props.now))
</script>

<template>
  <span v-if="task.due" class="shredder-due">
    <TriangleAlert v-if="overdue" class="shredder-late" aria-hidden="true" />
    <CalendarDays v-else aria-hidden="true" />
    <span v-if="overdue" class="sr-only">{{ t('overdue') }} </span>
    <time :datetime="task.due.date" :class="{ 'shredder-late': overdue }">{{ format(task.due.date, { month: 'short', day: 'numeric' }) }}</time>
    <span v-if="task.due.time">{{ task.due.time }}</span>
  </span>
</template>
