<script setup lang="ts">
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from '@lucide/vue'
import { addDays, eventsOn, monthStart, shiftMonth, tokyoToday } from '../utils/orbit-dates'
import { displayColor, workBlock } from '../utils/work-block'
import { clock, dayLayout, dayMinutes, dragOffset, reschedule, slot, step } from '../utils/orbit-timeline'
import { createOrbitRepository, OrbitConflict } from '../data/orbit'
import type { OrbitEvent } from '../data/models'
import { useWorkspaceDatabase } from '../data/sync-workspace'

import { copyMessages } from '../i18n/copy'

const orbit = useOrbitEvents()
const database = useWorkspaceDatabase()
const { t, time, format } = useOrbitText()
const { preferences } = usePreferences()
const ja = computed(() => preferences.value.language === 'ja')
const viewKey = 'nectellar:desktop-orbit-view'
const modes = ['day', 'week', 'month'] as const
const view = ref<typeof modes[number]>('week')
const viewLabel = computed(() => (ja.value
  ? { day: '日', week: '週', month: '月' }
  : { day: 'Day', week: 'Week', month: 'Month' })[view.value])
function cycleView() {
  view.value = modes[(modes.indexOf(view.value) + 1) % modes.length]!
}
const selected = ref(tokyoToday())
const days = computed(() => {
  if (view.value === 'day') return [selected.value]
  const weekday = new Date(selected.value + 'T00:00:00Z').getUTCDay()
  return Array.from({ length: 7 }, (_, i) => addDays(selected.value, i - (weekday + 6) % 7))
})
const range = computed(() => {
  if (view.value === 'month') return format(selected.value, { year: 'numeric', month: 'long' })
  const options = { month: 'short', day: 'numeric' } as const
  const first = format(days.value[0]!, options)
  const last = days.value.at(-1)!
  return (view.value === 'week' ? first + ' – ' : '') + format(last, { ...options, year: 'numeric' })
})
const columns = computed(() => days.value.map(date => ({
  date, allDay: eventsOn(orbit.events.value, date).filter(event => event.allDay),
  timed: dayLayout(orbit.events.value, date),
})))
const dialog = shallowRef<{ event?: OrbitEvent; slot?: ReturnType<typeof slot> }>()
const error = ref('')
const saving = ref(false)
const timeline = useTemplateRef('timeline')
const now = ref(new Date())
const today = computed(() => tokyoToday(now.value))
const currentMinute = computed(() => (now.value.getUTCHours() + 9) % 24 * 60 + now.value.getUTCMinutes())
let timer: number | undefined
function updateClock() {
  now.value = new Date()
  window.clearTimeout(timer)
  timer = window.setTimeout(updateClock, 60000 - now.value.getTime() % 60000)
}
function resume() { if (!document.hidden) updateClock() }
function setInitialHours() {
  const area = timeline.value
  if (area) area.scrollTop = area.scrollHeight * 8 / 24
}
onMounted(() => {
  try {
    const saved = localStorage.getItem(viewKey)
    if (saved === 'day' || saved === 'week' || saved === 'month') view.value = saved
  } catch { /* Storage may be blocked by the browser. */ }
  updateClock()
  setInitialHours()
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('pageshow', updateClock)
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('blur', cancel)
  window.addEventListener('keydown', keydown)
})
onBeforeUnmount(() => {
  window.clearTimeout(timer)
  document.removeEventListener('visibilitychange', resume)
  window.removeEventListener('pageshow', updateClock)
  window.removeEventListener('pointermove', move)
  window.removeEventListener('pointerup', finish)
  window.removeEventListener('pointercancel', cancel)
  window.removeEventListener('blur', cancel)
  window.removeEventListener('keydown', keydown)
})
watch(view, (next, previous) => {
  try { localStorage.setItem(viewKey, next) } catch { /* Keep the current view in memory. */ }
  cancel()
  if (previous === 'month' && next !== 'month') void nextTick(setInitialHours)
})
function navigate(direction: number) {
  cancel()
  selected.value = view.value === 'month'
    ? shiftMonth(monthStart(selected.value), direction)
    : addDays(selected.value, direction * days.value.length)
}
const selectedTask = useState<string | undefined>('desktop-selected-task', () => undefined)
function openEvent(event: OrbitEvent) {
  if (event.sourceTaskId) selectedTask.value = event.sourceTaskId
  dialog.value = { event }
}
function openDay(date: string) { selected.value = date; view.value = 'day' }
function close(saved = false) {
  dialog.value = undefined
  if (saved) void orbit.saved()
}

type Point = { date: string; minute: number; allDay: boolean }
type Drag = { pointer: number; origin: Point; x: number; y: number; event?: OrbitEvent; resize: boolean; moved: boolean }
let drag: Drag | undefined
const preview = shallowRef<OrbitEvent>()
function point(x: number, y: number): Point | undefined {
  const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-workday]')
  if (!target?.dataset.workday) return
  const rect = target.getBoundingClientRect()
  const allDay = target.classList.contains('desk-all-day')
  const raw = (y - rect.top) / rect.height * dayMinutes
  return { date: target.dataset.workday, allDay, minute: allDay ? 0 : Math.max(0, Math.min(dayMinutes, Math.round(raw / step) * step)) }
}
function start(event: PointerEvent, item?: OrbitEvent) {
  if (event.button !== 0 || saving.value || drag || !event.isPrimary) return
  const origin = point(event.clientX, event.clientY)
  if (!origin || (!item && origin.allDay)) return
  event.preventDefault()
  error.value = ''
  drag = { pointer: event.pointerId, origin, x: event.clientX, y: event.clientY,
    event: item, resize: (event.target as HTMLElement).classList.contains('desk-resize'), moved: false }
}
function move(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId) return
  if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return
  drag.moved = true
  const target = point(event.clientX, event.clientY)
  const { origin, event: source, resize } = drag
  preview.value = undefined
  if (!target || target.allDay !== origin.allDay) return
  const delta = dragOffset(origin.date, origin.minute, target.date, target.minute)
  if (source) {
    if (source.sourceTaskId || workBlock(source.title)) return
    if (source.allDay) {
      preview.value = { ...source, startDate: addDays(source.startDate, delta / dayMinutes), endDate: addDays(source.endDate, delta / dayMinutes) }
    } else preview.value = reschedule(source, delta, resize)
    return
  }
  const from = Math.min(dayMinutes - step, Math.min(origin.minute, target.minute))
  const to = Math.max(from + step, Math.max(origin.minute, target.minute))
  preview.value = { ...slot(origin.date, from, to), allDay: false, title: '', memo: '', color: 'blue', id: '', createdAt: '', updatedAt: '' }
}
function cancel() { drag = undefined; preview.value = undefined }
function keydown(event: KeyboardEvent) { if (event.key === 'Escape') cancel() }
async function finish(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId) return
  move(event)
  const { event: source, moved, origin } = drag
  const draft = preview.value
  cancel()
  if (!moved) {
    if (source) openEvent(source)
    else {
      const start = Math.min(dayMinutes - step, origin.minute)
      dialog.value = { slot: slot(origin.date, start, Math.min(dayMinutes, start + 60)) }
    }
    return
  }
  if (!draft) return
  if (!source) {
    dialog.value = { slot: { startDate: draft.startDate, endDate: draft.endDate, startTime: draft.startTime!, endTime: draft.endTime! } }
    return
  }
  if (source.startDate === draft.startDate && source.endDate === draft.endDate
    && source.startTime === draft.startTime && source.endTime === draft.endTime) return
  // The current model has no recurrence. Never apply a series edit without a scope.
  if ('recurrence' in source || 'seriesId' in source) return
  saving.value = true
  try {
    await createOrbitRepository(database()).update(source, draft)
    await orbit.saved()
  } catch (reason) {
    error.value = t(reason instanceof OrbitConflict ? 'conflict' : 'saveError')
    await orbit.refresh()
  } finally { saving.value = false }
}

function position(start: number, finish: number, lane = 0, lanes = 1) {
  return { top: start / dayMinutes * 100 + '%', height: (finish - start) / dayMinutes * 100 + '%',
    left: lane / lanes * 100 + '%', width: 100 / lanes + '%' }
}
</script>
<template>
  <section class="desk-orbit" aria-label="ORBiT">
    <div class="desk-toolbar">
      <h2 class="section-name"><CalendarDays aria-hidden="true" />ORBiT</h2>
      <div class="desk-date-group">
        <button type="button" class="round-control" :aria-label="ja ? '前へ' : 'Previous'" @click="navigate(-1)"><ChevronLeft /></button>
        <strong class="desk-dates" aria-live="polite">{{ range }}</strong>
        <button type="button" class="round-control" :aria-label="ja ? '次へ' : 'Next'" @click="navigate(1)"><ChevronRight /></button>
      </div>
      <div class="desk-controls">
        <button type="button" class="text-control" @click="selected = today">{{ t('today') }}</button>
        <button type="button" class="text-control desk-mode" :aria-label="ja ? '表示期間の切り替え' : 'Change calendar view'"
          @click="cycleView">{{ viewLabel }}</button>
        <CopyTextAction :label="copyMessages[preferences.language].events" :disabled="orbit.status.value !== 'ready'" v-slot="{ copy, pending }">
          <OrbitCopyOptions :month="monthStart(selected)" :today="today" :events="orbit.events.value" :copy="copy" :pending="pending" />
        </CopyTextAction>
        <button type="button" class="round-control" :aria-label="t('add')" :disabled="saving || orbit.status.value !== 'ready'" @click="dialog = {}"><Plus /></button>
      </div>
    </div>
    <p v-if="error || orbit.status.value === 'error'" role="alert" class="form-error">{{ error || t('loadError') }}</p>
    <template v-if="view === 'month'">
      <OrbitMonthGrid hide-controls :month="monthStart(selected)" :today="today" :selected="[selected]" :events="orbit.events.value"
        @move="selected = $event" @today="selected = today" @select="selected = $event" @event="openEvent" @overflow="openDay" />
      <OrbitAgenda :events="eventsOn(orbit.events.value, selected)" interactive @select="openEvent" />
    </template>
    <template v-else>
      <div class="desk-day-headings" :style="{ '--days': days.length }">
        <span />
        <button v-for="date in days" :key="date" type="button" :class="{ today: date === today }"
          @click="openDay(date)">{{ format(date, { weekday: 'short', day: 'numeric' }) }}</button>
        <span class="desk-all-label">{{ t('allDay') }}</span>
        <div v-for="col in columns" :key="'all' + col.date" class="desk-all-day" :data-workday="col.date">
          <button v-for="item in col.allDay" :key="item.id" type="button" :data-color="displayColor(item)"
            class="desk-event" :title="item.title" @pointerdown.stop="start($event, item)"
            @click="$event.detail === 0 && openEvent(item)">{{ item.title }}</button>
          <span v-if="preview?.allDay && eventsOn([preview], col.date).length" class="desk-ghost">{{ preview.title }}</span>
        </div>
      </div>
      <div ref="timeline" class="desk-timeline" :style="{ '--days': days.length }">
        <div class="desk-hours" aria-hidden="true">
          <span v-for="hour in 24" :key="hour">{{ clock((hour - 1) * 60) }}</span>
        </div>
        <div v-for="col in columns" :key="col.date" class="desk-day" :class="{ today: col.date === today }"
          :data-workday="col.date" @pointerdown="start($event)">
          <button v-for="row in col.timed" :key="row.event.id" class="desk-event" type="button"
            :style="position(row.start, row.finish, row.lane, row.lanes)" :data-color="displayColor(row.event)"
            :title="row.event.title + ' · ' + time(row.event)" @pointerdown.stop="start($event, row.event)"
            @click="$event.detail === 0 && openEvent(row.event)">
            <OrbitWorkItems v-if="workBlock(row.event.title) && row.event.shreds?.length" :event="row.event" />
            <template v-else><strong>{{ row.event.title }}</strong><span>{{ time(row.event) }}</span></template>
            <span v-if="!workBlock(row.event.title) && row.event.endTime && row.event.endDate === col.date" class="desk-resize" aria-hidden="true" />
          </button>
          <template v-if="preview && !preview.allDay">
            <div v-for="row in dayLayout([preview], col.date)" :key="row.event.id" class="desk-ghost"
              :style="position(row.start, row.finish)">{{ time(row.event) }}</div>
          </template>
          <div v-if="col.date === today" class="desk-now" :style="{ top: currentMinute / dayMinutes * 100 + '%' }">
            <span>{{ clock(currentMinute) }}</span>
          </div>
        </div>
      </div>
    </template>
    <OrbitEventDialog v-if="dialog" :date="selected" :today="today" :event="dialog.event && orbit.events.value.find(item => item.id === dialog?.event?.id)"
      :tasks="orbit.tasks" :refresh="orbit.saved"  :slot="dialog.slot"
      @saved="close(true)" @close="close()" @conflict="orbit.refresh()" />
  </section>
</template>
