<script setup lang="ts">
import { ListTodo, Plus } from '@lucide/vue'
import { workBlock } from '../utils/work-block'
import { nextTaskStatus, taskRows } from '../utils/shredder'
import type { ShredderTask } from '../data/models'
import type { TaskNotice } from '../composables/useShredder'

const tasks = useShredder()
const { t } = useShredderText()
const selected = useState<string | undefined>('desktop-selected-task', () => undefined)
const adding = ref(false)
const newTitle = ref('')
const newDate = ref('')
const entry = useTemplateRef('entry')
const error = ref<TaskNotice | null>(null)
const saving = ref(false)
useUpdateGuard(computed(() => saving.value || !!newTitle.value))
const current = computed(() => tasks.data.value.tasks.find(task => task.id === selected.value && !task.deletedAt))
const rows = computed(() => taskRows(tasks.data.value.tasks, tasks.data.value.history, '', tasks.now.value))
watch(tasks.active, active => {
  if (!current.value) selected.value = active[0]?.id
}, { immediate: true })

function select(id: string) {
  selected.value = id
  error.value = null
}

async function update(task: ShredderTask, action: 'cycle' | 'star' | 'undo') {
  if (saving.value) return
  saving.value = true
  await tasks.finishMemo(task.id)
  const latest = tasks.data.value.tasks.find(row => row.id === task.id)
  if (latest && !tasks.memoFailed(task.id)) {
    error.value = await tasks.perform(repo => action === 'undo' ? repo.undo(latest) : repo.update(latest, {
      ...latest,
      status: action === 'cycle' ? nextTaskStatus[latest.status] : latest.status,
      starred: action === 'star' ? !latest.starred : latest.starred,
    }))
  }
  saving.value = false
}

async function add() {
  if (!newTitle.value.trim() || saving.value) return
  saving.value = true
  error.value = await tasks.perform(repo => repo.add(newTitle.value, workBlock(newTitle.value.trim()) && newDate.value ? { date: newDate.value, time: null } : null))
  if (!error.value) {
    newTitle.value = ''
    newDate.value = ''
    adding.value = false
  }
  saving.value = false
}
function toggleAdd() {
  adding.value = !adding.value
  if (adding.value) void nextTick(() => entry.value?.focus())
}

const { displayRows, rowStyle, grabbed, ghost, mouseDown, touchStart, contextMenu, suppressClick } = useTaskReorder(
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
      <ShredderCopy :tasks="tasks.data.value.tasks" :disabled="tasks.status.value !== 'ready'" />
      <button type="button" class="round-control" :aria-label="t('addTask')" :aria-expanded="adding"
        :disabled="tasks.status.value !== 'ready'" @click="toggleAdd"><Plus /></button>
    </div>
    <form v-if="adding" class="desk-add" @submit.prevent="add">
      <input ref="entry" v-model="newTitle" type="text" :placeholder="t('addPlaceholder')" :aria-label="t('title')"
        :readonly="saving" @keydown.esc="adding = false">
      <input v-if="workBlock(newTitle.trim())" v-model="newDate" type="date" :aria-label="t('dueDate')">
      <button class="text-control" type="submit" :disabled="saving || !newTitle.trim()">{{ t('save') }}</button>
    </form>
    <p v-if="error || tasks.status.value === 'error'" role="alert" class="form-error">{{ t(error ?? 'loadError') }}</p>
    <ul class="desk-task-list" ref="taskList" :class="{ 'task-dragging': grabbed }"
        @mousedown="mouseDown" @touchstart.passive="touchStart" @contextmenu="contextMenu"
        @dragstart.prevent @click.capture="suppressClick">
      <ShredderRow v-for="task in displayRows" :key="task.id" :task="task" :now="tasks.now.value"
        selectable :selected="selected === task.id" :busy="saving" :pending-create="false"
        :style="rowStyle(task.id)" :class="{ 'task-grabbed': grabbed === task.id, selected: selected === task.id }"
        @select="select(task.id)" @cycle="update(task, 'cycle')" @star="update(task, 'star')" @undo="update(task, 'undo')"
      />
      <li v-if="!rows.length">{{ t(tasks.status.value === 'loading' ? 'loading' : 'noTasks') }}</li>
    </ul>
    <ShredderEditor v-if="current" :key="current.id" desktop :store="tasks" :task="current" />
    <TaskDragPreview :ghost="ghost" />
  </section>
</template>
