<script setup lang="ts">
import { Plus, X } from '@lucide/vue'
import type { OrbitEvent } from '../data/models'
import { eventsOn, monthStart, tokyoToday } from '../utils/orbit-dates'

import { workBlock } from '../utils/work-block'
import { copyMessages } from '../i18n/copy'

const orbit = useOrbitEvents()
const { preferences } = usePreferences()
const copyLabel = computed(() => copyMessages[preferences.value.language].events)
const { t, format, count } = useOrbitText()
const selected = ref(orbit.today.value)
const view = ref<'month' | 'day' | 'week'>('month')
const hasWork = computed(() => orbit.events.value.some(event => workBlock(event.title)))
const ja = computed(() => preferences.value.language === 'ja')
watch(hasWork, present => { if (!present) view.value = 'month' })
const month = ref(monthStart(selected.value))
const selection = computed(() => eventsOn(orbit.events.value, selected.value))
const dialog = shallowRef<{ event?: OrbitEvent } | null>(null)
const page = useTemplateRef('orbitPage')
const dayDialog = useTemplateRef('dayDialog')
const previewLimit = ref<number | null>(null)
const preview = computed(() => previewLimit.value === null ? selection.value : selection.value.slice(0, previewLimit.value))
const hidden = computed(() => selection.value.length - preview.value.length)
const dayLabel = computed(() => format(selected.value, { month: 'long', day: 'numeric', weekday: 'short' }))

let resize: ResizeObserver | undefined
let returnToDay = false

function fitAgenda() {
  if (!page.value) return
  const compact = window.matchMedia('(width < 40rem)').matches
  const height = page.value.clientHeight
  previewLimit.value = !compact ? null : height < 415 ? 0 : height < 625 ? 1 : height < 750 ? 2 : 3
}

onMounted(() => {
  fitAgenda()
  resize = new ResizeObserver(fitAgenda)
  if (page.value) resize.observe(page.value)
})
onBeforeUnmount(() => resize?.disconnect())

async function showDay(date: string) {
  select(date)
  await nextTick()
  if (!dayDialog.value?.open) dayDialog.value?.showModal()
}

useHead({ title: 'ORBiT · Nectellar' })

function select(date: string) {
  selected.value = date
  month.value = monthStart(date)
}

function showEvent(event: OrbitEvent) {
  returnToDay = dayDialog.value?.open === true
  if (returnToDay) dayDialog.value?.close()
  dialog.value = { event }
}

async function closeEvent(saved = false) {
  dialog.value = null
  if (saved) await orbit.saved()
  if (returnToDay) {
    returnToDay = false
    await nextTick()
    dayDialog.value?.showModal()
  }
}
</script>

<template>
  <main id="main-content" ref="orbitPage" class="home orbit-page" tabindex="-1" :style="{ '--orbit-preview-rows': previewLimit ?? 1 }">
    <div class="orbit-heading">
      <h1 class="section-name"><NuxtLink to="/?heavyMellow=open">ORBiT</NuxtLink></h1>
      <select v-if="hasWork" v-model="view" class="orbit-view" :aria-label="ja ? '表示期間' : 'Calendar view'">
        <option value="month">{{ ja ? '月' : 'Month' }}</option>
        <option value="week">{{ ja ? '週' : 'Week' }}</option>
        <option value="day">{{ ja ? '日' : 'Day' }}</option>
      </select>
      <CopyTextAction :label="copyLabel"  :disabled="orbit.status.value !== 'ready'" v-slot="{ copy, pending }">
        <OrbitCopyOptions :month="month" :today="orbit.today.value" :events="orbit.events.value" :copy="copy" :pending="pending" />
      </CopyTextAction>
    </div>
    <OrbitWorkTimeline v-if="view !== 'month'" :view="view" :date="selected" :events="orbit.events.value"
      @move="select" @event="showEvent" />
    <OrbitMonthGrid v-else
      :month="month"
      :today="orbit.today.value"
      :selected="[selected]"
      :events="orbit.events.value"
      @move="select"
      @select="select"
      @today="select(tokyoToday())"
      @event="showEvent"
      @overflow="showDay"
    />
    <section v-if="view === 'month'" class="orbit-day-agenda" aria-labelledby="orbit-day-heading">
      <div class="orbit-agenda-heading">
        <div>
          <h2 id="orbit-day-heading">{{ dayLabel }}</h2>
          <div v-if="orbit.status.value === 'ready'" class="orbit-agenda-meta">
            <p>{{ count('count', selection.length) }}</p>
            <button v-if="hidden" type="button" class="orbit-agenda-more" aria-haspopup="dialog" @click="showDay(selected)">
              {{ count('overflow', hidden) }}
            </button>
          </div>
        </div>
        <button
          class="text-control orbit-add"
          type="button"
          :disabled="orbit.status.value !== 'ready'"
          @click="dialog = {}"
        ><Plus aria-hidden="true" /> {{ t('add') }}</button>
      </div>
      <p v-if="orbit.status.value === 'loading'" class="orbit-empty" role="status">{{ t('loading') }}</p>
      <div v-else-if="orbit.status.value === 'error'" class="orbit-load-error">
        <p role="alert">{{ t('loadError') }}</p>
        <button class="text-control" type="button" @click="orbit.refresh">{{ t('retry') }}</button>
      </div>
      <OrbitAgenda v-else-if="preview.length || !selection.length" :events="preview" interactive @select="showEvent" />
    </section>
    <dialog ref="dayDialog" class="settings-dialog orbit-dialog" aria-labelledby="orbit-full-day-heading">
      <div class="orbit-dialog-content">
        <div class="orbit-dialog-header">
          <h2 id="orbit-full-day-heading" autofocus tabindex="-1">{{ dayLabel }}</h2>
          <button class="round-control" type="button" :aria-label="t('close')" @click="dayDialog?.close()"><X aria-hidden="true" /></button>
        </div>
        <OrbitAgenda :events="selection" interactive @select="showEvent" />
      </div>
    </dialog>
    <OrbitEventDialog
      v-if="dialog"
      :event="dialog.event && orbit.events.value.find(item => item.id === dialog?.event?.id)"
      :tasks="orbit.tasks" @changed="orbit.saved()"
      :date="selected"
      :today="orbit.today.value"
      @close="closeEvent()"
      @saved="closeEvent(true)"
      @conflict="orbit.refresh"
    />
  </main>
</template>
