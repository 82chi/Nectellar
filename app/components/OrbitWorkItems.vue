<script setup lang="ts">
import type { OrbitEvent } from '../data/models'
import { minutes } from '../utils/orbit-timeline'

const { event } = defineProps<{ event: OrbitEvent }>()
const items = computed(() => (event.shreds ?? []).filter(item => item.startTime))
function offset(time: string) {
  const start = minutes(event.startTime!)
  return (minutes(time) - start) / (minutes(event.endTime!) - start) * 100 + '%'
}
</script>

<template>
  <span class="sr-only">{{ event.title }} {{ event.startTime }}–{{ event.endTime }}</span>
  <span v-for="item in items" :key="item.id" class="desk-work-item" :style="{ top: offset(item.startTime!) }">
    <i class="shredder-state" :data-state="item.completed ? 'completed' : 'open'" aria-hidden="true" />
    {{ item.title }}
  </span>
</template>
