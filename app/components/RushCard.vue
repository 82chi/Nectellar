<script setup lang="ts">
import { Grip } from '@lucide/vue'
import type { RushEntry } from '../data/models'
import { externalUrl, rushHoldDelay } from '../utils/rush'
import { rushSummaryProviders } from '../utils/rush-summary'

const { entry, reorder, locked } = defineProps<{ entry: RushEntry; reorder: boolean; locked: boolean }>()
const emit = defineEmits<{ manage: []; keyMove: [event: KeyboardEvent]; launch: [event: MouseEvent] }>()
const { t } = usePreferences()
const label = useRushText()
const href = computed(() => externalUrl(entry.url))
const icon = computed(() => externalUrl(entry.iconUrl))
const summary = ref('')
let touchStarted: number | undefined

function rememberPointer(event: PointerEvent) {
  touchStarted = event.pointerType === 'touch' && reorder ? performance.now() : undefined
}

function manage(event: MouseEvent) {
  const longHold = touchStarted !== undefined && performance.now() - touchStarted >= rushHoldDelay
  touchStarted = undefined
  if (!event.detail || !longHold) emit('manage')
}

watch(href, async (url, _, cleanup) => {
  summary.value = ''
  if (!url) return
  const provider = rushSummaryProviders.get(new URL(url).origin)
  if (!provider) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  try {
    const result = await provider(entry, controller.signal)
    if (!controller.signal.aborted) summary.value = result?.trim().slice(0, 100) ?? ''
  } catch {
    // Launching the app does not depend on its optional summary.
  }
}, { immediate: true })
</script>

<template>
  <li class="rush-card" :data-rush-id="entry.id">
    <component
      :is="href ? 'a' : 'span'"
      class="rush-card-link"
      :href="href"
      :target="href ? '_blank' : undefined"
      :rel="href ? 'noopener noreferrer' : undefined"
      :title="entry.description || entry.name"
      :draggable="false"
      @click="emit('launch', $event)"
    >
      <RushIcon :url="icon" :desktop="entry.kind === 'desktopTool'" />
      <span class="rush-card-name">{{ entry.name }}</span>
      <span v-if="summary" class="rush-card-summary">{{ summary }}</span>
      <span v-if="href" class="sr-only"> {{ t('newTab') }}</span>
    </component>
    <button
      type="button" class="rush-handle" :class="{ 'can-reorder': reorder }"
      :aria-label="entry.name + ' · ' + label(reorder ? 'manage' : 'editOnly')"
      :title="label(reorder ? 'handleHint' : 'editOnly')" :disabled="locked"
      @pointerdown.capture="rememberPointer" @click.stop="manage" @keydown="emit('keyMove', $event)" @contextmenu.prevent
    ><Grip aria-hidden="true" /></button>
  </li>
</template>
