<script setup lang="ts">
import { copyMessages } from '../i18n/copy'
import { workTasksCopyText } from '../utils/copy-text'
import { displayColor, workBlock } from '../utils/work-block'
import type { ShredAction } from '../utils/work-block'
import type { useShredder, TaskNotice } from '../composables/useShredder'
import { CalendarDays, ChevronDown, Ellipsis, X } from '@lucide/vue'
import { useWorkspaceDatabase } from '../data/sync-workspace'
import type { OrbitEvent } from '../data/models'
import { createOrbitRepository, orbitColors, OrbitConflict, OrbitValidationError } from '../data/orbit'
import type { OrbitInput, OrbitInputIssue } from '../data/orbit'
import type { OrbitMessage } from '../i18n/orbit'
import { isDateKey, monthStart } from '../utils/orbit-dates'

const props = defineProps<{ refresh: () => Promise<void>; tasks: ReturnType<typeof useShredder>; event?: OrbitEvent; slot?: Pick<OrbitInput, 'startDate' | 'endDate' | 'startTime' | 'endTime'>; date: string; today: string }>()
const emit = defineEmits<{ close: []; saved: []; conflict: [] }>()
const { t, format, time } = useOrbitText()
const { preferences } = usePreferences()
const dialog = useTemplateRef('eventDialog')
const heading = useTemplateRef('dialogHeading')
const mode = ref<'detail' | 'edit' | 'duplicate' | 'delete'>(props.event ? 'detail' : 'edit')
const initial: OrbitInput = props.event ? {
  title: props.event.title, startDate: props.event.startDate, endDate: props.event.endDate,
  allDay: props.event.allDay, startTime: props.event.startTime, endTime: props.event.endTime,
  color: props.event.color, memo: props.event.memo,
} : {
  title: '', startDate: props.date, endDate: props.date, allDay: true,
  startTime: null, endTime: null, color: 'blue', memo: '',
  ...(props.slot && { ...props.slot, allDay: false }),
}
const draft = reactive({
  ...initial, startTime: initial.startTime ?? '', endTime: initial.endTime ?? '',
})
const quarterHours = Array.from({ length: 96 }, (_, index) =>
  String(Math.floor(index / 4)).padStart(2, '0') + ':' + String((index % 4) * 15).padStart(2, '0'),
)

function timeOptions(savedTime: string | null) {
  // Keep a saved off-grid time available for this field without rounding it.
  return savedTime && !quarterHours.includes(savedTime) ? [...quarterHours, savedTime].sort() : quarterHours
}

const startOptions = timeOptions(initial.startTime)
const endOptions = timeOptions(initial.endTime)
const originalDraft = JSON.stringify(draft)
const saving = ref(false)
const error = ref<OrbitMessage | null>(null)
const copyMonth = ref(monthStart(props.event?.startDate ?? props.date))
const copyDates = ref<string[]>([])
type DateField = 'startDate' | 'endDate'
const datePicker = ref<{ field: DateField; month: string; selected: string }>()
const startDateButton = useTemplateRef('startDateButton')
const endDateButton = useTemplateRef('endDateButton')

const issueMessages = {
  title: 'invalidTitle', date: 'invalidDate', dateOrder: 'invalidDateOrder',
  startTime: 'invalidStartTime', endTime: 'invalidEndTime', timeOrder: 'invalidTimeOrder',
  color: 'invalidColor', memo: 'invalidMemo',
} as const satisfies Record<OrbitInputIssue, OrbitMessage>

const title = computed(() => {
  if (datePicker.value) return t(datePicker.value.field)
  if (mode.value === 'edit') return props.event ? t('edit') : t('add')
  if (mode.value === 'delete') return t('confirmDelete')
  if (mode.value === 'duplicate') return t('duplicate')
  return t('detail')
})

function shortDate(date: string) {
  return isDateKey(date) ? format(date, { year: 'numeric', month: '2-digit', day: '2-digit' }) : ''
}

function openDatePicker(field: DateField) {
  const selected = draft[field]
  datePicker.value = { field, selected, month: monthStart(selected || draft.startDate) }
  heading.value?.focus()
}

function selectDate(date: string) {
  const picker = datePicker.value
  if (!picker || !isDateKey(date) || (picker.field === 'endDate' && date < draft.startDate)) return
  picker.selected = date
}

async function closeDatePicker(apply = false) {
  const picker = datePicker.value
  if (!picker) return
  let focusField = picker.field
  if (apply) {
    if (!picker.selected) return
    draft[picker.field] = picker.selected
    if (titleRange.value) draft.endDate = picker.selected
    error.value = null
    if (picker.field === 'startDate' && draft.endDate < draft.startDate) {
      draft.endDate = ''
      focusField = 'endDate'
    }
  }
  datePicker.value = undefined
  await nextTick()
  const button = focusField === 'startDate' ? startDateButton : endDateButton
  button.value?.focus()
}

function fitVisibleViewport() {
  const element = dialog.value
  const viewport = window.visualViewport
  if (!element || !viewport) return
  const keyboardInset = viewport.scale === 1 ? Math.max(0, window.innerHeight - viewport.height) : 0
  const top = keyboardInset ? viewport.offsetTop : 0
  element.toggleAttribute('data-compact-viewport', keyboardInset > 0 && viewport.height < 360)
  element.style.setProperty('--orbit-viewport-top', `${top}px`)
  element.style.setProperty('--orbit-viewport-bottom', `${Math.max(0, keyboardInset - top)}px`)
  element.style.setProperty('--orbit-viewport-height', keyboardInset ? `${viewport.height}px` : '100dvh')
}

onMounted(() => {
  dialog.value?.showModal()
  fitVisibleViewport()
  window.visualViewport?.addEventListener('resize', fitVisibleViewport)
  window.visualViewport?.addEventListener('scroll', fitVisibleViewport)
})
onUnmounted(() => {
  window.visualViewport?.removeEventListener('resize', fitVisibleViewport)
  window.visualViewport?.removeEventListener('scroll', fitVisibleViewport)
})
watch(mode, async () => {
  error.value = null
  await nextTick()
  heading.value?.focus()
})

function allowDismiss() {
  return !saving.value && (mode.value !== 'edit' || JSON.stringify(draft) === originalDraft || window.confirm(t('discard')))
}

function close(saved = false) {
  dialog.value?.close()
  if (saved) emit('saved')
  else emit('close')
}

function dismiss() {
  if (datePicker.value) void closeDatePicker()
  else if (allowDismiss()) close()
}

function cancelMode() {
  if (!allowDismiss()) return
  if (!props.event || mode.value === 'detail') close()
  else {
    if (mode.value === 'edit') {
      Object.assign(draft, initial, { startTime: initial.startTime ?? '', endTime: initial.endTime ?? '' })
    }
    if (mode.value === 'duplicate' && props.event) {
      copyDates.value = []
      copyMonth.value = monthStart(props.event.startDate)
    }
    mode.value = 'detail'
  }
}

onBeforeRouteLeave(() => allowDismiss())

function pickCopyDate(date: string) {
  if (saving.value || date === props.event?.startDate) return
  copyDates.value = copyDates.value.includes(date)
    ? copyDates.value.filter(item => item !== date)
    : [...copyDates.value, date].sort()
}

async function persist(operation: () => Promise<unknown>) {
  if (saving.value) return
  saving.value = true
  error.value = null
  try {
    await operation()
    close(true)
  } catch (reason) {
    if (reason instanceof OrbitConflict) {
      error.value = 'conflict'
      emit('conflict')
    } else if (reason instanceof OrbitValidationError) {
      error.value = mode.value === 'duplicate' ? 'invalidCopy' : issueMessages[reason.issue]
    } else {
      error.value = 'saveError'
    }
  } finally {
    saving.value = false
  }
}

const database = useWorkspaceDatabase()
const titleRange = computed(() => workBlock(draft.title.trim()))
watch(titleRange, range => {
  if (!range) return
  Object.assign(draft, range, { allDay: false, endDate: draft.startDate })
})
const work = computed(() => props.event && workBlock(props.event.title))
async function changeShred(action: ShredAction): Promise<TaskNotice | null> {
  const event = props.event
  if (!event) return 'saveError'
  if (event.sourceTaskId) {
    const id = event.sourceTaskId
    return props.tasks.perform(repo => repo.changeShred(id, action))
  }
  try {
    await createOrbitRepository(database()).changeShred(event, action)
    await props.refresh()
    return null
  } catch (error) {
    return error instanceof OrbitConflict ? 'conflict' : 'saveError'
  }
}

function save() {
  if (datePicker.value || !draft.endDate) return
  return persist(() => {
    const input: OrbitInput = {
      ...draft,
      startTime: draft.allDay ? null : draft.startTime || null,
      endTime: draft.allDay ? null : draft.endTime || null,
    }
    const repository = createOrbitRepository(database())
    return props.event ? repository.update(props.event, input) : repository.add(input)
  })
}

function duplicate() {
  const source = props.event
  if (source && copyDates.value.length) {
    void persist(() => createOrbitRepository(database()).duplicate(source, copyDates.value))
  }
}

function remove() {
  const source = props.event
  if (source) void persist(() => createOrbitRepository(database()).remove(source))
}
</script>

<template>
  <dialog ref="eventDialog" class="settings-dialog orbit-dialog" :class="{ 'orbit-dialog--form': mode === 'edit', 'orbit-dialog--work': mode === 'detail' && work }" aria-labelledby="orbit-dialog-heading" @cancel.prevent="dismiss" @click.self="dismiss">
    <div class="orbit-dialog-content">
      <div class="orbit-dialog-header">
        <h2 id="orbit-dialog-heading" ref="dialogHeading" tabindex="-1" autofocus>{{ title }}</h2>
        <CopyTextAction v-if="mode === 'detail' && event && work" icon-feedback
          :label="copyMessages[preferences.language].tasks" :get-text="() => workTasksCopyText(event!, preferences.language)" />
        <details v-else-if="mode === 'detail' && event" class="orbit-menu">
          <summary class="round-control" :aria-label="t('actions')"><Ellipsis aria-hidden="true" /></summary>
          <div class="orbit-menu-panel">
            <button type="button" @click="mode = 'duplicate'">{{ t('copyEvent') }}</button>
            <button type="button" @click="mode = 'edit'">{{ t('edit') }}</button>
            <button type="button" class="orbit-danger" @click="mode = 'delete'">{{ t('delete') }}</button>
          </div>
        </details>
        <button class="round-control" type="button" :aria-label="t('close')" :disabled="saving" @click="dismiss"><X aria-hidden="true" /></button>
      </div>

      <div v-if="mode === 'detail' && event" class="orbit-detail">
        <h3 class="orbit-event-title"><span class="orbit-color-mark" :data-color="displayColor(event)" aria-hidden="true" />{{ event.title }}</h3>
        <dl>
          <dt>{{ t('startDate') }}</dt><dd>{{ format(event.startDate, { dateStyle: 'long' }) }}</dd>
          <dt>{{ t('endDate') }}</dt><dd>{{ format(event.endDate, { dateStyle: 'long' }) }}</dd>
          <dt>{{ t('time') }}</dt><dd>{{ time(event) }}</dd>
          <dt>{{ t('color') }}</dt><dd>{{ t(displayColor(event)) }}</dd>
        </dl>
        <ShredderChecks v-if="work" :parent="event" :change="changeShred" />
        <div v-else-if="event.memo" class="orbit-memo">
          <h4>{{ t('memo') }}</h4>
          <p>{{ event.memo }}</p>
        </div>
        <div v-if="work && !event.sourceTaskId" class="dialog-actions work-actions">
          <button type="button" class="text-control" @click="mode = 'duplicate'">{{ t('copyEvent') }}</button>
          <button type="button" class="text-control" @click="mode = 'edit'">{{ t('edit') }}</button>
          <button type="button" class="text-control orbit-danger" @click="mode = 'delete'">{{ t('delete') }}</button>
        </div>
      </div>

      <form v-else-if="mode === 'edit'" class="orbit-form" novalidate @submit.prevent="save">
        <dl v-if="datePicker?.field === 'endDate'" class="orbit-date-range-summary" aria-live="polite">
          <div><dt>{{ t('startDate') }}</dt><dd>{{ shortDate(draft.startDate) }}</dd></div>
          <div><dt>{{ t('endDate') }}</dt><dd>{{ shortDate(datePicker.selected) || t('chooseEndDate') }}</dd></div>
        </dl>
        <div v-if="datePicker" class="orbit-form-scroll orbit-date-picker">
          <OrbitMonthGrid
            :month="datePicker.month" :today="today" :selected="datePicker.selected ? [datePicker.selected] : []"
            :range="datePicker.field === 'endDate' ? { start: draft.startDate, end: datePicker.selected } : undefined"
            @move="datePicker.month = $event" @select="selectDate"
          />
        </div>
        <div v-show="!datePicker" class="orbit-form-scroll">
          <fieldset class="orbit-form-fields" :disabled="saving">
            <label class="orbit-field">
              {{ t('title') }}
              <input v-model="draft.title" name="title" required>
              <small v-if="titleRange">{{ titleRange.startTime }}–{{ titleRange.endTime }}</small>
            </label>
            <div class="orbit-form-pair">
              <div class="orbit-field">
                <span id="orbit-start-date-label">{{ t('startDate') }}</span>
                <button
                  ref="startDateButton" class="orbit-date-input" type="button" name="startDate"
                  aria-labelledby="orbit-start-date-label orbit-start-date-value" @click="openDatePicker('startDate')"
                ><CalendarDays aria-hidden="true" /><span id="orbit-start-date-value">{{ shortDate(draft.startDate) }}</span></button>
              </div>
              <div class="orbit-field">
                <span id="orbit-end-date-label">{{ t('endDate') }}</span>
                <button
                  ref="endDateButton" class="orbit-date-input" type="button" name="endDate"
                  aria-labelledby="orbit-end-date-label orbit-end-date-value"
                  :disabled="!!titleRange"
                  :aria-describedby="draft.endDate ? undefined : 'orbit-end-date-error'"
                  @click="openDatePicker('endDate')"
                ><CalendarDays aria-hidden="true" /><span id="orbit-end-date-value">{{ shortDate(draft.endDate) || t('chooseEndDate') }}</span></button>
              </div>
            </div>
            <p v-if="!draft.endDate" id="orbit-end-date-error" class="form-error" role="status">{{ t('invalidDateOrder') }}</p>
            <label v-if="!titleRange" class="orbit-all-day">
              {{ t('allDay') }}
              <input v-model="draft.allDay" class="sr-only" type="checkbox" role="switch">
              <span class="orbit-switch" aria-hidden="true" />
            </label>
            <div v-if="!titleRange && !draft.allDay" class="orbit-form-pair">
              <label class="orbit-field">
                {{ t('startTime') }}
                <span class="orbit-time-input">
                  <select v-model="draft.startTime" name="startTime" required>
                    <option value="">—</option>
                    <option v-for="slot in startOptions" :key="slot" :value="slot">{{ slot }}</option>
                  </select>
                  <ChevronDown aria-hidden="true" />
                </span>
              </label>
              <label class="orbit-field">
                {{ t('endTime') }} ({{ t('optional') }})
                <span class="orbit-time-input">
                  <select v-model="draft.endTime" name="endTime">
                    <option value="">—</option>
                    <option v-for="slot in endOptions" :key="slot" :value="slot">{{ slot }}</option>
                  </select>
                  <ChevronDown aria-hidden="true" />
                </span>
              </label>
            </div>
            <p v-if="titleRange" class="orbit-color-mark" data-color="orange" :aria-label="t('orange')" />
            <fieldset v-else class="orbit-colors">
              <legend class="sr-only">{{ t('color') }}</legend>
              <div class="orbit-color-options">
                <label v-for="color in orbitColors" :key="color" class="orbit-color-choice" :data-color="color">
                  <input v-model="draft.color" class="sr-only" type="radio" name="color" :value="color" :aria-label="t(color)">
                  <span class="orbit-color-mark" aria-hidden="true" />
                </label>
              </div>
            </fieldset>
            <label v-if="!titleRange" class="orbit-field">
              {{ t('memo') }} ({{ t('optional') }})
              <textarea v-model="draft.memo" name="memo" rows="2" />
            </label>
          </fieldset>
        </div>
        <div v-if="datePicker" class="dialog-actions orbit-form-actions">
          <button class="text-control" type="button" @click="closeDatePicker()">{{ t('cancel') }}</button>
          <button class="primary-control" type="button" :disabled="!datePicker.selected" @click="closeDatePicker(true)">{{ t('applyDate') }}</button>
        </div>
        <template v-else>
          <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
          <div class="dialog-actions orbit-form-actions">
            <button class="text-control" type="button" :disabled="saving" @click="cancelMode">{{ t('cancel') }}</button>
            <button class="primary-control" type="submit" :disabled="saving || !draft.endDate">{{ t(saving ? 'saving' : 'save') }}</button>
          </div>
        </template>
      </form>

      <template v-else-if="mode === 'duplicate' && event">
        <p class="orbit-copy-hint">{{ t('copyHint') }}</p>
        <fieldset :disabled="saving">
          <OrbitMonthGrid
            :month="copyMonth" :today="today" :selected="copyDates" :blocked-date="event.startDate"
            @move="copyMonth = $event" @select="pickCopyDate"
          />
        </fieldset>
        <ul v-if="copyDates.length" class="orbit-copy-dates" :aria-label="t('selection')">
          <li v-for="day in copyDates" :key="day">{{ format(day, { year: 'numeric', month: 'short', day: 'numeric' }) }}</li>
        </ul>
        <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
        <div class="dialog-actions">
          <button class="text-control" type="button" :disabled="saving" @click="cancelMode">{{ t('cancel') }}</button>
          <button class="primary-control" type="button" :disabled="saving || !copyDates.length" @click="duplicate">{{ t(saving ? 'saving' : 'duplicate') }}</button>
        </div>
      </template>

      <template v-else-if="mode === 'delete' && event">
        <p class="orbit-delete-title">{{ event.title }}</p>
        <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
        <div class="dialog-actions">
          <button class="text-control" type="button" :disabled="saving" @click="cancelMode">{{ t('cancel') }}</button>
          <button class="text-control orbit-danger" type="button" :disabled="saving" @click="remove">{{ t(saving ? 'saving' : 'delete') }}</button>
        </div>
      </template>
    </div>
  </dialog>
</template>
