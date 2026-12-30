<script setup lang="ts">
import { ChevronDown, Plus, Search, X, Zap } from '@lucide/vue'
import Sortable from 'sortablejs'
import { useWorkspaceDatabase } from '../data/sync-workspace'
import type { RushEntry } from '../data/models'
import { createRushRepository, RushConflict, RushInputError } from '../data/rush'
import type { RushInput } from '../data/rush'
import type { RushLabel } from '../i18n/rush'
import { externalUrl, rushHoldDelay, selectRushEntries } from '../utils/rush'

const props = defineProps<{ launcher?: boolean }>()
const allApps = ref(false)
const { t, preferences } = usePreferences()
const expanded = computed(() => !props.launcher || allApps.value)
const label = useRushText()
const database = useWorkspaceDatabase()
const syncEpoch = useState('rush-epoch', () => 0)
const entries = shallowRef<RushEntry[]>([])
const status = ref<'loading' | 'ready' | 'error'>('loading')
const query = ref('')
const searchOpen = ref(false)
const searchButton = useTemplateRef('searchButton')
const searchInput = useTemplateRef('searchInput')
const busy = ref(false)
const dragging = ref(false)
useUpdateGuard(computed(() => busy.value || dragging.value))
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

const mobile = ref(false)
const paged = computed(() => mobile.value && !searchOpen.value)
const page = ref(0)
const pageSize = 9
const pageCount = computed(() => Math.max(1, Math.ceil(visibleEntries.value.length / pageSize)))
const cards = computed(() => paged.value
  ? visibleEntries.value.slice(page.value * pageSize, (page.value + 1) * pageSize)
  : visibleEntries.value)
const insertion = ref<string>()
const ghost = shallowRef<{ name: string; x: number; y: number }>()
let media: MediaQueryList | undefined
let gesture: { pointer: number; x: number; y: number; id?: string; before: string[]; page: number; horizontal: boolean } | undefined
let hold: number | undefined
let edge: number | undefined
let edgeDirection = 0
let edgeLatched = false

function showPage(index: number, animate = true) {
  const next = Math.max(0, Math.min(pageCount.value - 1, index))
  if (next === page.value) return
  const direction = next > page.value ? 1 : -1
  page.value = next
  if (!animate || !paged.value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  void nextTick(() => {
    const element = grid.value
    if (!element) return
    element.getAnimations().forEach(animation => animation.cancel())
    const distance = dragging.value ? element.clientWidth : 22
    element.animate([{ transform: 'translateX(' + direction * distance + 'px)' },
      { transform: 'translateX(0)' }], { duration: 150, easing: 'ease-out' })
  })
}

watch(pageCount, () => showPage(page.value))
watch(paged, () => {
  cancelGesture()
  showPage(0)
  sortable?.option('disabled', paged.value || !canReorder.value || busy.value)
})

function onViewport() { mobile.value = !!media?.matches }

function endGesture(restore = false) {
  const current = gesture
  gesture = undefined
  window.clearTimeout(hold)
  window.clearTimeout(edge)
  edgeDirection = 0
  edgeLatched = false
  if (dragging.value) grid.value?.getAnimations().forEach(animation => animation.cancel())
  if (restore && dragging.value && current) showPage(current.page, false)
  if (dragging.value || current?.horizontal) blockUntil = performance.now() + 350
  dragging.value = false
  insertion.value = undefined
  ghost.value = undefined
  if (current && grid.value?.hasPointerCapture(current.pointer)) grid.value.releasePointerCapture(current.pointer)
}

function cancelGesture() {
  if (!gesture) return
  const wasDragging = dragging.value
  endGesture(true)
  if (wasDragging) void refresh()
}
function lostCapture(event: PointerEvent) { if (event.target === grid.value && gesture?.pointer === event.pointerId) cancelGesture() }
function cancelOnKey(event: KeyboardEvent) { if (event.key === 'Escape') cancelGesture() }
function cancelOnVisibility() { if (document.hidden) cancelGesture() }

function beginGesture(event: PointerEvent) {
  if (gesture && !event.isPrimary) return cancelGesture()
  if (!paged.value || !event.isPrimary || event.button !== 0 || gesture || busy.value) return
  if (event.clientX < 16 || event.clientX > window.innerWidth - 16) return
  grid.value?.getAnimations().forEach(animation => animation.cancel())
  const target = event.target as Element
  const handle = target.closest('.rush-handle')
  const id = handle?.closest<HTMLElement>('.rush-card')?.dataset.rushId
  if (handle && (!id || !canReorder.value)) return
  gesture = {
    pointer: event.pointerId, x: event.clientX, y: event.clientY, id,
    before: entries.value.map(entry => entry.id), page: page.value, horizontal: false,
  }
  if (!id) return
  hold = window.setTimeout(() => {
    if (gesture?.id !== id || gesture.pointer !== event.pointerId) return
    const entry = entries.value.find(item => item.id === id)
    if (!entry) return cancelGesture()
    dragging.value = true
    grid.value?.setPointerCapture(event.pointerId)
    ghost.value = { name: entry.name, x: event.clientX, y: event.clientY }
  }, event.pointerType === 'touch' ? rushHoldDelay : 100)
}

function cardAt(x: number, y: number) {
  const element = grid.value
  if (!element) return
  // Keep the insertion target aligned to the final slot during a page slide.
  const bounds = element.parentElement!.getBoundingClientRect()
  const dx = element.getBoundingClientRect().left - bounds.left
  for (const card of element.querySelectorAll<HTMLElement>('.rush-card')) {
    const rect = card.getBoundingClientRect()
    if (x >= rect.left - dx && x <= rect.right - dx && y >= rect.top && y <= rect.bottom) return card.dataset.rushId
  }
}

function moveGesture(event: PointerEvent) {
  const current = gesture
  if (!current || current.pointer !== event.pointerId) return
  const { clientX: x, clientY: y } = event
  const dx = x - current.x
  const dy = y - current.y
  if (!dragging.value) {
    // A quick horizontal motion over the grip is still a swipe until the hold fires.
    if (current.id && Math.hypot(dx, dy) > 10) {
      window.clearTimeout(hold)
      current.id = undefined
      if (Math.abs(dy) >= Math.abs(dx)) {
        current.horizontal = true
        cancelGesture()
        return
      }
    }
    if (!current.horizontal && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
      current.horizontal = true
      grid.value?.setPointerCapture(event.pointerId)
    }
    return
  }
  if (ghost.value) ghost.value = { ...ghost.value, x, y }
  insertion.value = cardAt(x, y)
  const box = grid.value?.parentElement?.getBoundingClientRect()
  if (!box) return
  const inset = 6
  const zone = 54
  const direction = y < box.top || y > box.bottom ? 0
    : x >= box.left + inset && x <= box.left + zone ? -1
    : x <= box.right - inset && x >= box.right - zone ? 1 : 0
  if (direction === 0) edgeLatched = false
  if (direction === edgeDirection) return
  window.clearTimeout(edge)
  edgeDirection = direction
  if (!direction || edgeLatched || page.value + direction < 0 || page.value + direction >= pageCount.value) return
  edge = window.setTimeout(() => {
    if (!dragging.value || edgeDirection !== direction) return
    edgeLatched = true
    showPage(page.value + direction)
    insertion.value = undefined
    void nextTick(() => { if (ghost.value) insertion.value = cardAt(ghost.value.x, ghost.value.y) })
  }, 225)
}

function finishGesture(event: PointerEvent) {
  const current = gesture
  if (!current || current.pointer !== event.pointerId) return
  if (dragging.value && current.id) {
    grid.value?.getAnimations().forEach(animation => animation.cancel())
    const target = cardAt(event.clientX, event.clientY)
    const slot = target ? current.before.indexOf(target) : -1
    if (slot < 0) {
      cancelGesture()
      return
    }
    const order = current.before.filter(id => id !== current.id)
    order.splice(slot, 0, current.id)
    endGesture()
    void reorder(current.before, order, current.id)
  } else {
    const dx = event.clientX - current.x
    if (!current.id && current.horizontal && Math.abs(dx) >= 35) showPage(page.value + (dx < 0 ? 1 : -1))
    endGesture()
  }
}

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
      if (syncEpoch.value) entries.value = []
      status.value = 'error'
    }
  }
}

watch(syncEpoch, refresh)
watch(() => props.launcher, () => {
  allApps.value = false
  searchOpen.value = false
  query.value = ''
})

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
  if (paged.value) showPage(Math.floor(destination / pageSize))
  await reorder(before, after, id)
  await nextTick()
  grid.value?.querySelector<HTMLButtonElement>('[data-rush-id="' + CSS.escape(id) + '"] .rush-handle')?.focus()
}

watch([canReorder, busy], () => {
  sortable?.option('disabled', paged.value || !canReorder.value || busy.value)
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
  media = window.matchMedia('(max-width: 639px)')
  onViewport()
  media.addEventListener('change', onViewport)
  window.addEventListener('pointermove', moveGesture)
  window.addEventListener('pointerup', finishGesture)
  window.addEventListener('pointercancel', cancelGesture)
  window.addEventListener('blur', cancelGesture)
  window.addEventListener('keydown', cancelOnKey)
  document.addEventListener('visibilitychange', cancelOnVisibility)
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
  cancelGesture()
  media?.removeEventListener('change', onViewport)
  window.removeEventListener('pointermove', moveGesture)
  window.removeEventListener('pointerup', finishGesture)
  window.removeEventListener('pointercancel', cancelGesture)
  window.removeEventListener('blur', cancelGesture)
  window.removeEventListener('keydown', cancelOnKey)
  document.removeEventListener('visibilitychange', cancelOnVisibility)
  generation++
  sortable?.destroy()
  channel?.close()
  window.removeEventListener('focus', focusRefresh)
  document.removeEventListener('visibilitychange', focusRefresh)
})
</script>

<template>
  <section class="rush-section" aria-labelledby="rush-heading">
    <div v-if="launcher" class="desktop-launcher">
      <div class="rush-heading-label"><Zap aria-hidden="true" /><h2 id="rush-heading" class="section-name">Rush</h2></div>
      <div class="desktop-launches">
        <a v-for="entry in entries.slice(0, pageSize)" :key="entry.id" :href="externalUrl(entry.url)"
          target="_blank" rel="noopener noreferrer" :title="entry.name">
          <RushIcon :url="externalUrl(entry.iconUrl)" :desktop="entry.kind === 'desktopTool'" />
          {{ entry.name }}
        </a>
      </div>
      <button type="button" :aria-expanded="allApps" aria-controls="desktop-all-apps" @click="allApps = !allApps">
        {{ preferences.language === 'ja' ? 'すべて' : 'All apps' }} <ChevronDown aria-hidden="true" />
      </button>
    </div>
    <div v-if="launcher && allApps" class="desktop-rush-backdrop" aria-hidden="true" @click.stop="allApps = false" />
    <div v-show="expanded" :id="launcher ? 'desktop-all-apps' : undefined" :class="{ 'desktop-all-apps': launcher }">
      <div class="rush-heading">
        <div v-if="!launcher" class="rush-heading-label">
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
      <div :class="{ 'rush-page-window': paged, 'can-go-left': dragging && page > 0, 'can-go-right': dragging && page + 1 < pageCount }">
        <ul ref="grid" class="rush-grid" :class="{ 'rush-pager-grid': paged }" aria-label="Rush"
          @pointerdown="beginGesture" @lostpointercapture="lostCapture" :aria-busy="status === 'loading'">
          <RushCard v-for="entry in cards" :key="entry.id" :entry="entry" :class="{ 'rush-insert': insertion === entry.id }" :reorder="canReorder" :locked="busy"
            @manage="manage(entry)" @key-move="keyMove($event, entry.id)" @launch="launch" />
          <li v-if="status !== 'ready' || !visibleEntries.length" class="rush-empty">
            <p v-if="status === 'loading'" role="status">{{ t('rushLoading') }}</p>
            <p v-else-if="status === 'error'" role="alert">{{ t('rushError') }}</p>
            <p v-else-if="!entries.length" role="status">{{ t('rushEmpty') }}</p>
            <p v-else role="status">{{ t('rushNoResults') }}</p>
          </li>
        </ul>
      </div>
      <nav v-if="paged && pageCount > 1" class="rush-pages" aria-label="Rush">
        <button v-for="n in pageCount" :key="n" type="button" :aria-current="page === n - 1 ? 'page' : undefined"
          :aria-label="label('page').replace('{page}', String(n)).replace('{total}', String(pageCount))"
          :disabled="dragging" @click="showPage(n - 1)" />
      </nav>
      <Teleport to="body">
        <div v-if="ghost" class="rush-drag-label" aria-hidden="true"
          :style="{ left: ghost.x + 'px', top: ghost.y + 'px' }">{{ ghost.name }}</div>
      </Teleport>
      <p v-if="!paged && canReorder" class="rush-handle-note">{{ label('handleHint') }}</p>
    </div>
    <RushEditor v-if="editor" :entry="editor.entry" :save="save" :remove="remove" @close="editor = null" />
  </section>
</template>
