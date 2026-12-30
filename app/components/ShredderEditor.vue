<script setup lang="ts">
import { GripHorizontal } from '@lucide/vue'
import type { ShredderTask, TaskStatus } from '../data/models'
import type { TaskNotice, useShredder } from '../composables/useShredder'
import { taskStatuses } from '../utils/shredder'

const { store, task, desktop = false, back } = defineProps<{
  store: ReturnType<typeof useShredder>
  task: ShredderTask
  desktop?: boolean
  back?: string
}>()
const router = useRouter()
const editing = ref(!desktop)
const { preferences } = usePreferences()
const cloudWorkspace = useCloudWorkspaceEnabled()
const syncStatus = useState('sync-workspace-status', () => 'checking')
const { t } = useShredderText()
const { onCompositionStart, onCompositionEnd, onTitleKeydown, blocksTitleSubmit } = useShredderKeyboard()
const original = shallowRef<ShredderTask>()
const draft = reactive({ title: '', status: 'open' as TaskStatus, starred: false, date: '', time: '' })
const initial = ref('')
const busy = ref(false)
const error = ref<TaskNotice | null>(null)
const dirty = computed(() => Boolean(original.value) && initial.value !== JSON.stringify(draft))
useUpdateGuard(computed(() => dirty.value || busy.value))
let finished = false

function resetDraft(value: ShredderTask) {
  original.value = value
  Object.assign(draft, { title: value.title, status: value.status, starred: value.starred, date: value.due?.date ?? '', time: value.due?.time ?? '' })
  initial.value = JSON.stringify(draft)
}

function syncDraft(value: ShredderTask) {
  if (!dirty.value) resetDraft(value)
  else if (original.value && original.value.title === value.title && original.value.status === value.status
    && original.value.starred === value.starred && JSON.stringify(original.value.due) === JSON.stringify(value.due)) {
    original.value = value
  }
}
watch(() => task, value => { if (!busy.value) syncDraft(value) }, { immediate: true })

function guardUnload(event: BeforeUnloadEvent) {
  if ((!dirty.value && !store.memoFailed(task.id)) || finished) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(() => window.addEventListener('beforeunload', guardUnload))
onBeforeUnmount(() => window.removeEventListener('beforeunload', guardUnload))
onBeforeRouteLeave(async () => {
  if (finished) return true
  if (busy.value) return false
  await store.finishMemo(task.id)
  return (!dirty.value && !store.memoFailed(task.id)) || window.confirm(t('confirmDiscard'))
})

function cancelEdit() {
  if (dirty.value && !window.confirm(t('confirmDiscard'))) return
  resetDraft(task)
  editing.value = false
}

async function save(remove = false) {
  if (busy.value || !original.value || original.value.deletedAt || (!remove && (!dirty.value || blocksTitleSubmit()))) return
  if (remove && !window.confirm(t('confirmDelete') + '\n' + task.title)) return
  busy.value = true
  await store.finishMemo(task.id)
  if (store.memoFailed(task.id)) {
    busy.value = false
    return
  }
  syncDraft(task)
  const latest = original.value
  error.value = await store.perform(repository => remove ? repository.remove(latest) : repository.update(latest, {
    title: draft.title, status: draft.status, starred: draft.starred,
    due: draft.date ? { date: draft.date, time: draft.time || null } : null,
  }))
  busy.value = false
  if (!error.value) {
    if (desktop) {
      editing.value = false
      if (!remove) resetDraft(task)
      return
    }
    if (!back) return
    if (cloudWorkspace && (navigator.onLine === false || syncStatus.value === 'offline'
      || router.resolve(back).matched.some(record => typeof record.components?.default === 'function'))) {
      // Saving must finish even if the browser has not loaded the return route.
      resetDraft(task)
      return
    }
    finished = true
    await navigateTo(back)
  }
}

const height = ref(180)
let resize: { y: number; height: number; pointer: number } | undefined
function beginResize(event: PointerEvent) {
  if (event.button !== 0) return
  resize = { y: event.clientY, height: height.value, pointer: event.pointerId }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function setHeight(value: number) {
  height.value = Math.max(84, Math.min(value, Math.max(180, window.innerHeight - 320)))
}
function resizeNotes(event: PointerEvent) {
  if (resize?.pointer === event.pointerId) setHeight(resize.height + event.clientY - resize.y)
}

const notes = useTemplateRef('notes')
let observer: ResizeObserver | undefined
let width = 0
function fitMemo() {
  const field = notes.value
  if (!field || desktop || getComputedStyle(field).resize !== 'none') return
  const scroll = field.scrollTop
  field.style.height = '0px'
  field.style.height = field.scrollHeight + field.offsetHeight - field.clientHeight + 'px'
  field.scrollTop = scroll
}

onMounted(() => {
  if (desktop || !notes.value) return
  observer = new ResizeObserver(([entry]) => {
    if (!entry || entry.contentRect.width === width) return
    width = entry.contentRect.width
    fitMemo()
  })
  observer.observe(notes.value)
})
onBeforeUnmount(() => observer?.disconnect())

// Vue keeps the native composition buffer intact while the desktop clock updates.
const memo = computed({
  get: () => store.memoText(task),
  set: (value: string) => store.saveMemo(task, value),
})
watch(memo, fitMemo, { flush: 'post' })
</script>

<template>
  <form class="shredder-edit-form" :class="desktop ? 'desk-task-detail' : 'shredder-surface'"
    novalidate autocomplete="off" @submit.prevent="save()">
    <template v-if="!editing">
      <h3>{{ task.title }}</h3>
      <div class="desk-due">
        <span>{{ t(task.status) }}</span>
        <ShredderDue v-if="task.due" :task="task" :now="store.now.value" />
        <span v-else>{{ t('noDue') }}</span>
      </div>
    </template>
    <fieldset :disabled="busy">
      <label v-if="editing">{{ t('title') }}
        <textarea
          id="shredder-task-title"
          v-model="draft.title"
          name="shredder-task-title"
          rows="1"
          inputmode="text"
          autocomplete="off"
          required
          @compositionstart="onCompositionStart"
          @compositionend="onCompositionEnd"
          @keydown="onTitleKeydown"
        />
      </label>
      <ShredderChecks :parent="task" :change="action => store.perform(repo => repo.changeShred(task.id, action))" />
      <div class="shredder-memo">
        <label class="sr-only" :for="desktop ? 'desktop-notes' : 'shredder-task-memo'">{{ t('memo') }}</label>
        <div :class="{ 'desk-note-box': desktop }">
          <textarea
            :id="desktop ? 'desktop-notes' : 'shredder-task-memo'"
            ref="notes"
            v-model="memo"
            :class="{ 'auto-memo': !desktop }"
            @input="fitMemo"
            :style="desktop ? { height: height + 'px' } : undefined"
            name="shredder-task-memo"
            rows="4"
            inputmode="text"
            autocomplete="off"
            @compositionstart="onCompositionStart"
            @compositionend="onCompositionEnd"
            @keydown="onTitleKeydown"
          />
          <button v-if="desktop" class="desk-note-grip" type="button" :aria-label="preferences.language === 'ja' ? 'メモ欄の高さを調整' : 'Resize notes'"
            @pointerdown="beginResize" @pointermove="resizeNotes" @lostpointercapture="resize = undefined"
            @keydown.up.prevent="setHeight(height - 16)" @keydown.down.prevent="setHeight(height + 16)">
            <GripHorizontal aria-hidden="true" />
          </button>
        </div>
        <small class="shredder-memo-status" role="status" :class="{ 'form-error': store.memoFailed(task.id) }">
          {{ t(store.memoStatus(task)) }}
        </small>
      </div>
      <template v-if="editing">
        <label>{{ t('status') }}
          <select v-model="draft.status" name="status">
            <option v-for="state in taskStatuses" :key="state" :value="state">{{ t(state) }}</option>
          </select>
        </label>
        <label class="shredder-check"><input v-model="draft.starred" type="checkbox"> {{ t('starred') }}</label>
        <ShredderDueFields v-model:date="draft.date" v-model:time="draft.time" />
      </template>
    </fieldset>
    <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
    <div class="dialog-actions">
      <button type="button" class="text-control shredder-danger" :disabled="busy" @click="save(true)">{{ t('delete') }}</button>
      <button v-if="!editing" type="button" class="text-control" :disabled="busy" @click="editing = true">{{ t('edit') }}</button>
      <button v-else-if="desktop" type="button" class="text-control" :disabled="busy" @click="cancelEdit">{{ t('cancel') }}</button>
      <NuxtLink v-else class="text-control shredder-cancel" :to="back">{{ t(dirty ? 'cancel' : 'return') }}</NuxtLink>
      <button v-if="editing" type="submit" class="primary-control" :disabled="busy || !dirty">{{ t(busy ? 'saving' : 'save') }}</button>
    </div>
  </form>
</template>
