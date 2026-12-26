<script setup lang="ts">
import { GripHorizontal, ListTodo, Plus } from '@lucide/vue'
import type { ShredderTask } from '../data/models'
import type { TaskNotice } from '../composables/useShredder'

const tasks = useShredder()
const { t } = useShredderText()
const { preferences } = usePreferences()
const selected = ref<string>()
const adding = ref(false)
const newTitle = ref('')
const entry = useTemplateRef('entry')
const error = ref<TaskNotice | null>(null)
const saving = ref(false)
const drafts = reactive(new Map<string, { expected: ShredderTask; memo: string }>())
useUpdateGuard(computed(() => saving.value || drafts.size > 0 || !!newTitle.value))
const current = computed(() => tasks.data.value.tasks.find(task => task.id === selected.value && !task.deletedAt))
const rows = computed(() => {
  const active = tasks.active.value
  return current.value?.status === 'completed' ? [current.value, ...active] : active
})
watch(tasks.active, active => {
  if (!current.value && !drafts.has(selected.value ?? '')) selected.value = active[0]?.id
}, { immediate: true })
const memo = computed({
  get: () => current.value ? drafts.get(current.value.id)?.memo ?? current.value.memo ?? '' : '',
  set: (value: string) => {
    const task = current.value
    if (!task) return
    const original = drafts.get(task.id)?.expected ?? task
    if (value === (original.memo ?? '')) drafts.delete(task.id)
    else drafts.set(task.id, { expected: original, memo: value })
  },
})
function select(id: string) {
  selected.value = id
  error.value = null
}
async function toggle(task: ShredderTask) {
  if (saving.value) return
  saving.value = true
  const status = task.status === 'completed' ? 'open' : 'completed'
  const draft = drafts.get(task.id)
  error.value = await tasks.perform(repo => repo.update(task, { ...task, status }))
  if (!error.value) {
    const updated = tasks.data.value.tasks.find(item => item.id === task.id)
    if (updated && draft && draft.expected.updatedAt === task.updatedAt) draft.expected = updated
    if (status === 'completed') selected.value = task.id
  }
  saving.value = false
}
async function save() {
  const task = current.value
  const draft = task && drafts.get(task.id)
  if (!task || !draft || saving.value) return
  saving.value = true
  const text = draft.memo
  error.value = await tasks.perform(repo => repo.update(draft.expected, { ...draft.expected, memo: text }))
  if (!error.value) {
    const latest = tasks.data.value.tasks.find(item => item.id === task.id)
    if (drafts.get(task.id)?.memo === text) drafts.delete(task.id)
    else if (latest && drafts.has(task.id)) drafts.get(task.id)!.expected = latest
  }
  saving.value = false
}
async function add() {
  if (!newTitle.value.trim() || saving.value) return
  saving.value = true
  error.value = await tasks.perform(repo => repo.add(newTitle.value, null))
  if (!error.value) {
    newTitle.value = ''
    adding.value = false
  }
  saving.value = false
}
function toggleAdd() {
  adding.value = !adding.value
  if (adding.value) void nextTick(() => entry.value?.focus())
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

const { grabbed, marker, ghost, mouseDown, touchStart, contextMenu, suppressClick } = useTaskReorder(
  () => rows.value,
  () => saving.value,
  async (before, after) => {
    saving.value = true
    error.value = await tasks.perform(repo => repo.reorder(before, after))
    saving.value = false
  },
)
</script>

<template>
  <section class="desk-tasks" aria-label="Shredder">
    <div class="desk-toolbar">
      <h2 class="section-name"><ListTodo aria-hidden="true" />Shredder</h2>
      <button type="button" class="round-control" :aria-label="t('addTask')" :aria-expanded="adding"
        :disabled="tasks.status.value !== 'ready'" @click="toggleAdd"><Plus /></button>
    </div>
    <form v-if="adding" class="desk-add" @submit.prevent="add">
      <input ref="entry" v-model="newTitle" type="text" :placeholder="t('addPlaceholder')" :aria-label="t('title')"
        :readonly="saving" @keydown.esc="adding = false">
      <button class="text-control" type="submit" :disabled="saving || !newTitle.trim()">{{ t('save') }}</button>
    </form>
    <p v-if="error || tasks.status.value === 'error'" role="alert" class="form-error">{{ t(error ?? 'loadError') }}</p>
    <ul class="desk-task-list" ref="taskList"
        @mousedown="mouseDown" @touchstart.passive="touchStart" @contextmenu="contextMenu"
        @dragstart.prevent @click.capture="suppressClick">
      <li v-for="task in rows" :key="task.id" :class="{ 'task-grabbed': grabbed === task.id, 'task-insert': marker?.id === task.id,
          'task-after': marker?.after, selected: selected === task.id }" :data-task-id="task.id">
        <input type="checkbox" :checked="task.status === 'completed'" :disabled="saving"
          :aria-label="task.title + ' · ' + t(task.status === 'completed' ? 'reopen' : 'completed')"
          @change="toggle(task)">
        <button type="button" data-task-select :aria-pressed="selected === task.id" @click="select(task.id)">
          <strong>{{ task.title }}</strong>
          <ShredderDue v-if="task.due" :task="task" :now="tasks.now.value" />
          <span v-else>—</span>
        </button>
      </li>
      <li v-if="!rows.length">{{ t(tasks.status.value === 'loading' ? 'loading' : 'noTasks') }}</li>
    </ul>
    <div v-if="current" class="desk-task-detail">
      <h3>{{ current.title }}</h3>
      <div class="desk-due">{{ t('due') }} <ShredderDue v-if="current.due" :task="current" :now="tasks.now.value" />
        <span v-else>{{ t('noDue') }}</span>
      </div>
      <label for="desktop-notes">{{ t('memo') }}</label>
      <div class="desk-note-box">
        <textarea id="desktop-notes" v-model="memo" :style="{ height: height + 'px' }" :readonly="saving" />
        <button class="desk-note-grip" type="button" :aria-label="preferences.language === 'ja' ? 'メモ欄の高さを調整' : 'Resize notes'"
          @pointerdown="beginResize" @pointermove="resizeNotes" @lostpointercapture="resize = undefined"
          @keydown.up.prevent="setHeight(height - 16)" @keydown.down.prevent="setHeight(height + 16)">
          <GripHorizontal aria-hidden="true" />
        </button>
      </div>
      <button type="button" class="primary-control" :disabled="saving || !drafts.has(current.id)" @click="save">
        {{ t(saving ? 'saving' : 'save') }}
      </button>
    </div>
    <TaskDragPreview :ghost="ghost" />
  </section>
</template>
