<script setup lang="ts">
import { displayColor } from '../utils/work-block'
import type { OrbitEvent } from '../data/models'
defineProps<{ events: readonly OrbitEvent[]; interactive?: boolean }>()
const emit = defineEmits<{ select: [event: OrbitEvent] }>()
const { t, time } = useOrbitText()
</script>

<template>
  <p v-if="!events.length" class="orbit-empty">{{ t('empty') }}</p>
  <ul v-else class="orbit-agenda">
    <li v-for="event in events" :key="event.id">
      <component :is="interactive ? 'button' : 'div'" class="orbit-agenda-row" :type="interactive ? 'button' : undefined" @click="interactive && emit('select', event)">
        <span class="orbit-color-mark" :data-color="displayColor(event)" aria-hidden="true" />
        <span class="orbit-agenda-content">
          <strong>{{ event.title }}</strong>
          <span>{{ time(event) }}</span>
        </span>
      </component>
    </li>
  </ul>
</template>
