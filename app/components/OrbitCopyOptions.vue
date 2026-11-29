<script setup lang="ts">
import { CalendarDays } from '@lucide/vue'
import type { OrbitEvent } from '../data/models'
import { copyMessages } from '../i18n/copy'
import { isCopyDateRange, orbitCopyText } from '../utils/copy-text'
import { monthEnd, monthStart } from '../utils/orbit-dates'

const props = defineProps<{
  month: string; today: string; events: readonly OrbitEvent[]; pending: boolean; copy: (text: string) => Promise<void>
}>()
const { preferences } = usePreferences()
const messages = computed(() => copyMessages[preferences.value.language])
const { t, format } = useOrbitText()
const scope = ref<'month' | 'range' | 'all'>('month')
const displayed = computed(() => ({ start: monthStart(props.month), end: monthEnd(props.month) }))
const custom = reactive({ ...displayed.value })
const range = computed(() => scope.value === 'all' ? undefined : scope.value === 'month' ? displayed.value : custom)
const valid = computed(() => !range.value || isCopyDateRange(range.value))
const editing = ref<'start' | 'end'>()
const pickerMonth = ref(props.month)
const startButton = useTemplateRef('startButton')
const endButton = useTemplateRef('endButton')
const pickerHeading = useTemplateRef('pickerHeading')

async function editDate(field: 'start' | 'end') {
  pickerMonth.value = monthStart(field === 'end' && !isCopyDateRange(custom) ? custom.start : custom[field])
  editing.value = field
  await nextTick()
  pickerHeading.value?.focus()
}

async function finishDate(date?: string) {
  const field = editing.value
  if (!field) return
  if (date) custom[field] = date
  editing.value = undefined
  await nextTick()
  const button = field === 'start' ? startButton : endButton
  button.value?.focus()
}

function submit() {
  if (!valid.value || editing.value || props.pending) return
  return props.copy(orbitCopyText(props.events, preferences.value.language, range.value))
}
</script>

<template>
  <form class="orbit-copy-options" @submit.prevent="submit">
    <template v-if="editing">
      <h3 ref="pickerHeading" tabindex="-1">{{ t(editing === 'start' ? 'startDate' : 'endDate') }}</h3>
      <OrbitMonthGrid
        :month="pickerMonth" :today="today" :selected="[custom[editing]]"
        :range="editing === 'end' ? custom : undefined"
        @move="pickerMonth = $event" @select="finishDate"
      />
      <button type="button" class="text-control" @click="finishDate()">{{ t('cancel') }}</button>
    </template>
    <template v-else>
      <fieldset :aria-label="messages.events" class="orbit-copy-scopes" :disabled="pending">
        <label>
          <input v-model="scope" type="radio" name="copyScope" value="month">
          {{ messages.month }}（{{ format(month, { year: 'numeric', month: 'long' }) }}）
        </label>
        <label><input v-model="scope" type="radio" name="copyScope" value="range">{{ messages.range }}</label>
        <label><input v-model="scope" type="radio" name="copyScope" value="all">{{ messages.all }}</label>
      </fieldset>
      <template v-if="scope === 'range'">
        <div class="orbit-form-pair">
          <div class="orbit-field">
            <span id="orbit-copy-start-label">{{ t('startDate') }}</span>
            <button ref="startButton" class="orbit-date-input" type="button" aria-labelledby="orbit-copy-start-label orbit-copy-start-value" @click="editDate('start')">
              <CalendarDays aria-hidden="true" /><span id="orbit-copy-start-value">{{ custom.start }}</span>
            </button>
          </div>
          <div class="orbit-field">
            <span id="orbit-copy-end-label">{{ t('endDate') }}</span>
            <button ref="endButton" class="orbit-date-input" type="button" aria-labelledby="orbit-copy-end-label orbit-copy-end-value" @click="editDate('end')">
              <CalendarDays aria-hidden="true" /><span id="orbit-copy-end-value">{{ custom.end }}</span>
            </button>
          </div>
        </div>
        <p v-if="!valid" class="form-error" role="alert">{{ t('invalidDateOrder') }}</p>
      </template>
      <button type="submit" class="primary-control" :disabled="!valid || pending">{{ messages.copy }}</button>
    </template>
  </form>
</template>

<style scoped>
.orbit-copy-options,
.orbit-copy-scopes { display: grid; gap: .4rem; min-width: 0; }
.orbit-copy-options h3 { font-size: .875rem; font-weight: 650; }
.orbit-copy-options h3:focus { outline: none; }
.orbit-copy-scopes label {
  display: flex;
  align-items: center;
  min-height: 2.75rem;
  gap: .55rem;
  padding: .4rem .6rem;
  border: 1px solid var(--line);
  border-radius: .65rem;
  font-size: .875rem;
  cursor: pointer;
}
.orbit-copy-scopes label:has(input:checked) {
  background: var(--surface-soft);
  border-color: var(--focus);
}
.orbit-copy-scopes input { flex: none; accent-color: var(--text); }
.orbit-copy-options button:disabled { opacity: .55; }
</style>
