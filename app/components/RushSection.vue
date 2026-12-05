<script setup lang="ts">
import { Plus, Search, X, Zap } from '@lucide/vue'
import Sortable from 'sortablejs'
import { useWorkspaceDatabase } from '../data/sync-workspace'
import type { RushEntry } from '../data/models'
import { createRushRepository, RushConflict, RushInputError } from '../data/rush'
import type { RushInput } from '../data/rush'
import type { RushLabel } from '../i18n/rush'
import { rushHoldDelay, selectRushEntries } from '../utils/rush'

const { t } = usePreferences()
const label = useRushText()
const database = useWorkspaceDatabase()
const syncEpoch = useState('sync-workspace-epoch', () => 0)
const entries = shallowRef<RushEntry[]>([])
const status = ref<'loading' | 'ready' | 'error'>('loading')
const query = ref('')
const searchOpen = ref(false)
const searchButton = useTemplateRef('searchButton')
const searchInput = useTemplateRef('searchInput')
const busy = ref(false)
const dragging = ref(false)
const editor = shallowRef<{ entry?: RushEntry } | null>(null)
const error = ref<RushLabel | null>(null)
const announcement = ref('')
const grid = useTemplateRef('grid')
const visibleEntries = computed(() => selectRushEntries(entries.value, dragging.value ? '' : query.value))
const canReorder = computed(() => status.value === 'ready' && entries.value.length > 1 && !query.value.trim())
let sortable: Sortable | undefined
let channel: BroadcastChannel | undefined
let original: string[] = []
let blockUntil = 0
let generation = 0

async function toggleSearch() {
  searchOpen.value = !searchOpen.value
  if (!searchOpen.value) {
    query.value = ''
    searchButton.value?.focus()
    return
  }
  await nextTick()
  searchInput.value?.focus()
}

function repository() {
  return createRushRepository(database())
}

async function refresh() {
  if (dragging.value) return
  const load = ++generation
  try {
    const saved = await repository().list()
    if (load !== generation || dragging.value) return
    entries.value = saved
    status.value = 'ready'
  } catch {
    if (load === generation && !dragging.value) {
      if (import.meta.dev && syncEpoch.value) entries.value = []
      status.value = 'error'
    }
  }
}

watch(syncEpoch, refresh)

async function commit(operation: () => Promise<void>): Promise<RushLabel | null> {
  if (busy.value) return 'saveError'
  busy.value = true
  error.value = null
  try {
    await operation()
    channel?.postMessage('rush-changed')
    await refresh()
    return null
  } catch (reason) {
    if (reason instanceof RushConflict) {
      await refresh()
      return 'changed'
    }
    return reason instanceof RushInputError ? reason.issue : 'saveError'
  } finally {
    busy.value = false
  }
}

function manage(entry: RushEntry) {
  if (!busy.value && !dragging.value && performance.now() >= blockUntil) editor.value = { entry }
}

function launch(event: MouseEvent) {
  if (dragging.value || performance.now() < blockUntil) event.preventDefault()
}

function save(input: RushInput) {
  const entry = editor.value?.entry
  return commit(() => entry ? repository().update(entry, input) : repository().add(input))
}

function remove() {
  const entry = editor.value?.entry
  return commit(() => entry ? repository().remove(entry) : Promise.reject(new RushConflict()))
}

async function reorder(before: string[], after: string[], id: string) {
  const position = after.indexOf(id)
  if (position < 0 || (before.length === after.length && before.every((value, index) => value === after[index]))) {
    await refresh()
    return
  }
  error.value = await commit(() => repository().reorder(before, after))
  if (!error.value) {
    const entry = entries.value.find(item => item.id === id)
    announcement.value = label('moved').replace('{name}', entry?.name ?? '').replace('{position}', String(position + 1))
  }
}

async function keyMove(event: KeyboardEvent, id: string) {
  if (!grid.value || !canReorder.value || busy.value || dragging.value) return
  const columns = getComputedStyle(grid.value).gridTemplateColumns.split(/\s+/).length
  const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }
  const offset = offsets[event.key]
  if (offset === undefined) return
  event.preventDefault()
  const before = entries.value.map(entry => entry.id)
  const index = before.indexOf(id)
  const destination = index + offset
  if (index < 0 || destination < 0 || destination >= before.length) return
  const after = before.filter(value => value !== id)
  after.splice(destination, 0, id)
  await reorder(before, after, id)
  await nextTick()
  grid.value?.querySelector<HTMLButtonElement>('[data-rush-id="' + CSS.escape(id) + '"] .rush-handle')?.focus()
}

watch([canReorder, busy], () => {
  sortable?.option('disabled', !canReorder.value || busy.value)
}, { flush: 'sync' })

function focusRefresh() {
  if (!document.hidden) void refresh()
}

onMounted(() => {
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel('nectellar-rush')
      channel.onmessage = () => { void refresh() }
    } catch {
      // Re-read the saved order when a tab regains focus.
    }
  }
  window.addEventListener('focus', focusRefresh)
  document.addEventListener('visibilitychange', focusRefresh)
  if (grid.value) {
    sortable = Sortable.create(grid.value, {
      draggable: '.rush-card',
      handle: '.rush-handle',
      dataIdAttr: 'data-rush-id',
      disabled: !canReorder.value,
      delay: rushHoldDelay,
      delayOnTouchOnly: true,
      touchStartThreshold: 5,
      fallbackTolerance: 4,
      forceFallback: true,
      fallbackOnBody: true,
      ghostClass: 'rush-sort-ghost',
      onStart() {
        original = entries.value.map(entry => entry.id)
        dragging.value = true
      },
      onEnd(event) {
        const after = sortable?.toArray() ?? original
        // Vue owns the keyed DOM; restore it before applying the saved order.
        sortable?.sort(original)
        dragging.value = false
        blockUntil = performance.now() + 350
        const id = event.item.dataset.rushId
        const nativeEvent = 'originalEvent' in event ? event.originalEvent : undefined
        const cancelled = nativeEvent instanceof Event && ['pointercancel', 'touchcancel'].includes(nativeEvent.type)
        if (!cancelled && id && canReorder.value && !busy.value) void reorder(original, after, id)
        else void refresh()
      },
    })
  }
  void refresh()
})

onBeforeUnmount(() => {
  generation++
  sortable?.destroy()
  channel?.close()
  window.removeEventListener('focus', focusRefresh)
  document.removeEventListener('visibilitychange', focusRefresh)
})
</script>

<template>
  <section class="rush-section" aria-labelledby="rush-heading">
    <div class="rush-heading">
      <div class="rush-heading-label">
        <Zap aria-hidden="true" />
        <h2 id="rush-heading" class="section-name">Rush</h2>
      </div>
      <div class="rush-actions">
        <button
          ref="searchButton"
          class="round-control"
          type="button"
          :aria-label="t(searchOpen ? 'closeSearch' : 'searchLabel')"
          :aria-expanded="searchOpen"
          aria-controls="rush-search"
          @click="toggleSearch"
        >
          <X v-if="searchOpen" aria-hidden="true" />
          <Search v-else aria-hidden="true" />
        </button>
        <button class="round-control rush-add" type="button" :disabled="status !== 'ready' || busy || dragging" :aria-label="t('rushAdd')" @click="editor = {}">
          <Plus aria-hidden="true" />
        </button>
      </div>
      <div v-show="searchOpen" id="rush-search" class="search-field rush-search" role="search" aria-labelledby="rush-heading">
        <Search aria-hidden="true" />
        <input
          ref="searchInput"
          v-model="query"
          type="search"
          :aria-label="t('searchLabel')"
          :placeholder="t('searchPlaceholder')"
          @keydown.esc.stop="toggleSearch"
        >
      </div>
    </div>
    <p v-if="error" class="form-error rush-message" role="alert">{{ label(error) }}</p>
    <span class="sr-only" role="status">{{ announcement }}</span>
    <ul ref="grid" class="rush-grid" aria-label="Rush" :aria-busy="status === 'loading'">
      <RushCard v-for="entry in visibleEntries" :key="entry.id" :entry="entry" :reorder="canReorder" :locked="busy"
        @manage="manage(entry)" @key-move="keyMove($event, entry.id)" @launch="launch" />
      <li v-if="status !== 'ready' || !visibleEntries.length" class="rush-empty">
        <p v-if="status === 'loading'" role="status">{{ t('rushLoading') }}</p>
        <p v-else-if="status === 'error'" role="alert">{{ t('rushError') }}</p>
        <p v-else-if="!entries.length" role="status">{{ t('rushEmpty') }}</p>
        <p v-else role="status">{{ t('rushNoResults') }}</p>
      </li>
    </ul>
    <p v-if="canReorder" class="rush-handle-note">{{ label('handleHint') }}</p>
    <RushEditor v-if="editor" :entry="editor.entry" :save="save" :remove="remove" @close="editor = null" />
  </section>
</template>
