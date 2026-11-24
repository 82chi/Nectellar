<script setup lang="ts">
import { Plus } from '@lucide/vue'
import type { OrbitEvent } from '../data/models'
import { eventsOn, monthStart, tokyoToday } from '../utils/orbit-dates'

const orbit = useOrbitEvents()
const { t, format, count } = useOrbitText()
const selected = ref(orbit.today.value)
const month = ref(monthStart(selected.value))
const selection = computed(() => eventsOn(orbit.events.value, selected.value))
const dialog = shallowRef<{ event?: OrbitEvent } | null>(null)

useHead({ title: 'ORBiT · Nectellar' })

function select(date: string) {
  selected.value = date
  month.value = monthStart(date)
}

function showEvent(event: OrbitEvent) {
  dialog.value = { event }
}

async function afterSave() {
  dialog.value = null
  await orbit.saved()
}
</script>

<template>
  <main id="main-content" class="home orbit-page" tabindex="-1">
    <h1 class="section-name">ORBiT</h1>
    <OrbitMonthGrid
      :month="month"
      :today="orbit.today.value"
      :selected="[selected]"
      :events="orbit.events.value"
      @move="select"
      @select="select"
      @today="select(tokyoToday())"
      @event="showEvent"
    />
    <section class="orbit-day-agenda" aria-labelledby="orbit-day-heading">
      <div class="orbit-agenda-heading">
        <div>
          <h2 id="orbit-day-heading">{{ format(selected, { month: 'long', day: 'numeric', weekday: 'short' }) }}</h2>
          <p v-if="orbit.status.value === 'ready'">{{ count('count', selection.length) }}</p>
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
      <OrbitAgenda v-else :events="selection" interactive @select="showEvent" />
    </section>
    <OrbitEventDialog
      v-if="dialog"
      :event="dialog.event"
      :date="selected"
      :today="orbit.today.value"
      @close="dialog = null"
      @saved="afterSave"
      @conflict="orbit.refresh"
    />
  </main>
</template>
