<script setup lang="ts">
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import type { OrbitEvent } from '../data/models'
import { addDays, eventsOn } from '../utils/orbit-dates'
import { clock, dayLayout, dayMinutes } from '../utils/orbit-timeline'
import { displayColor, workBlock } from '../utils/work-block'

const { date, view, events } = defineProps<{ date: string; view: 'week' | 'day'; events: readonly OrbitEvent[] }>()
const emit = defineEmits<{ move: [date: string]; event: [event: OrbitEvent] }>()
const { format, t, time } = useOrbitText()
const days = computed(() => {
  if (view === 'day') return [date]
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
  return Array.from({ length: 7 }, (_, i) => addDays(date, i - (weekday + 6) % 7))
})
const columns = computed(() => days.value.map(day => ({
  day, timed: dayLayout(events, day), allDay: eventsOn(events, day).filter(item => item.allDay),
})))
const grid = useTemplateRef('grid')
onMounted(() => {
  if (grid.value) grid.value.scrollTop = 8 * 46
})
</script>

<template>
  <section class="work-timeline" :style="{ '--days': days.length }">
    <div class="orbit-month-controls">
      <button class="round-control" type="button" :aria-label="t('previousMonth')" @click="emit('move', addDays(date, -days.length))"><ChevronLeft /></button>
      <h2>{{ format(days[0]!, { month:'short', day:'numeric' }) }}<template v-if="view === 'week'"> – {{ format(days[6]!, { month:'short', day:'numeric' }) }}</template></h2>
      <button class="round-control" type="button" :aria-label="t('nextMonth')" @click="emit('move', addDays(date, days.length))"><ChevronRight /></button>
    </div>
    <div ref="grid" class="work-grid">
      <span />
      <div v-for="col in columns" :key="col.day" class="work-heading">
        {{ format(col.day, { day: 'numeric', weekday: 'short' }) }}
        <button v-for="item in col.allDay" :key="item.id" type="button" :data-color="displayColor(item)" @click="emit('event', item)">{{ item.title }}</button>
      </div>
      <div class="work-hours"><span v-for="hour in 24" :key="hour">{{ clock((hour-1)*60) }}</span></div>
      <div v-for="col in columns" :key="col.day" class="work-day">
        <button v-for="row in col.timed" :key="row.event.id" class="desk-event" type="button" :data-color="displayColor(row.event)"
          :style="{ top: row.start / dayMinutes * 100 + '%', height: (row.finish-row.start) / dayMinutes * 100 + '%',
            left: row.lane / row.lanes * 100 + '%', width: 100 / row.lanes + '%' }"
          @click="emit('event', row.event)">
          <OrbitWorkItems v-if="workBlock(row.event.title) && row.event.shreds?.length" :event="row.event" />
          <template v-else>{{ row.event.title }} {{ time(row.event) }}</template>
        </button>
      </div>
    </div>
  </section>
</template>
