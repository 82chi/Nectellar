<script setup lang="ts">
import { displayColor } from '../utils/work-block'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import type { OrbitEvent } from '../data/models'
import { isDateKey, monthStart, monthWeeks, shiftMonth } from '../utils/orbit-dates'
import { layoutOrbitWeek, orbitLanes } from '../utils/orbit-grid'

const props = defineProps<{
  month: string
  today: string
  selected: readonly string[]
  events?: readonly OrbitEvent[]
  hideControls?: boolean
  blockedDate?: string
  range?: { start: string; end: string }
}>()
const emit = defineEmits<{ move: [month: string]; select: [date: string]; today: []; event: [event: OrbitEvent]; overflow: [date: string] }>()
const { t, count, format } = useOrbitText()
const dates = computed(() => monthWeeks(props.month))
const weekdays = computed(() => dates.value[1]!.map(day => format(day, { weekday: 'short' })))
const selectedDates = computed(() => new Set(props.selected))
const monthGrid = useTemplateRef('monthGrid')
const weekdayRow = useTemplateRef('weekdayRow')
const lanes = ref(orbitLanes)
let resize: ResizeObserver | undefined

function fitWeekLanes() {
  if (!props.events || !monthGrid.value || !weekdayRow.value) return
  const compact = window.matchMedia('(width < 40rem)').matches
  const weekHeight = (monthGrid.value.clientHeight - weekdayRow.value.offsetHeight) / dates.value.length
  lanes.value = compact ? Math.min(orbitLanes, Math.max(1, Math.floor((weekHeight - 34) / 12))) : orbitLanes
}

onMounted(() => {
  if (!props.events || !monthGrid.value) return
  fitWeekLanes()
  resize = new ResizeObserver(fitWeekLanes)
  resize.observe(monthGrid.value)
})
onBeforeUnmount(() => resize?.disconnect())
watch(dates, fitWeekLanes, { flush: 'post' })
const weeks = computed(() => dates.value.map(days => {
  const layout = props.events ? layoutOrbitWeek(days, props.events, lanes.value) : undefined
  return { days, segments: layout?.segments ?? [], overflow: layout?.overflow ?? [] }
}))

function move(offset: number) {
  const next = shiftMonth(props.month, offset)
  if (isDateKey(next)) emit('move', next)
}

function label(date: string) {
  return isDateKey(date) ? format(date, { dateStyle: 'full' }) : t('unavailable')
}

function dateLabel(date: string) {
  const { range } = props
  if (date === range?.start && date === range.end) return label(date) + ' · ' + t('startDate') + ' · ' + t('endDate')
  if (date === range?.start) return label(date) + ' · ' + t('startDate')
  if (date === range?.end) return label(date) + ' · ' + t('endDate')
  return label(date)
}
</script>

<template>
  <div class="orbit-month" :class="{ 'orbit-picker': !events, 'orbit-picker--range': range }">
    <div v-if="!hideControls" class="orbit-month-controls">
      <button class="round-control" type="button" :aria-label="t('previousMonth')" @click="move(-1)"><ChevronLeft aria-hidden="true" /></button>
      <h2 aria-live="polite">{{ format(month, { year: 'numeric', month: 'long' }) }}</h2>
      <button class="round-control" type="button" :aria-label="t('nextMonth')" @click="move(1)"><ChevronRight aria-hidden="true" /></button>
      <button v-if="events" class="text-control orbit-today" type="button" @click="emit('today')">{{ t('today') }}</button>
    </div>
    <div ref="monthGrid" class="orbit-month-grid" :style="{ '--orbit-lanes': lanes }">
      <div ref="weekdayRow" class="orbit-weekdays" aria-hidden="true">
        <span v-for="day in weekdays" :key="day">{{ day }}</span>
      </div>
      <div v-for="week in weeks" :key="week.days[0]" class="orbit-week">
        <div
          v-for="(day, column) in week.days"
          :key="day"
          class="orbit-day-cell"
          :class="{
            'orbit-outside': monthStart(day) !== month, 'orbit-selected': selectedDates.has(day),
            'orbit-range-start': day === range?.start,
            'orbit-in-range': range && range.start <= day && day <= range.end,
          }"
          :style="{ gridColumn: column + 1 }"
        >
          <button
            type="button"
            class="orbit-day"
            :disabled="day === blockedDate || !isDateKey(day) || Boolean(range && day < range.start)"
            :aria-label="dateLabel(day)"
            :aria-current="day === today ? 'date' : undefined"
            :aria-pressed="selectedDates.has(day)"
            :data-orbit-date="day"
            @click="emit('select', day)"
          >
            <span>{{ Number(day.slice(-2)) }}</span>
            <small v-if="day === range?.start || day === range?.end" class="orbit-range-marker" aria-hidden="true">
              {{ t(day === range.start && day === range.end ? 'rangeBoth' : day === range.start ? 'rangeStart' : 'rangeEnd') }}
            </small>
          </button>
        </div>
        <button
          v-for="segment in week.segments"
          :key="segment.event.id + '-' + segment.start"
          type="button"
          class="orbit-bar"
          :data-color="displayColor(segment.event)"
          :title="segment.event.title"
          :aria-label="segment.event.title"
          :style="{ gridColumn: (segment.start + 1) + ' / ' + (segment.end + 2), gridRow: segment.lane + 2 }"
          @click="emit('event', segment.event)"
        >{{ segment.event.title }}</button>
        <template v-for="(total, column) in week.overflow" :key="column">
          <button
            v-if="total"
            type="button"
            class="orbit-overflow"
            :style="{ gridColumn: column + 1 }"
            :aria-label="label(week.days[column]!) + ' ' + count('overflow', total)"
            aria-haspopup="dialog" @click="emit('overflow', week.days[column]!)"
          >{{ count('overflow', total) }}</button>
        </template>
      </div>
    </div>
  </div>
</template>
