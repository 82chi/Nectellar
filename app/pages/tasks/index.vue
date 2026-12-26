<script setup lang="ts">
import { CalendarCheck } from '@lucide/vue'
import type { ShredderTask } from '../../data/models'
import type { TaskNotice } from '../../composables/useShredder'
import { nextTaskStatus, taskRows } from '../../utils/shredder'

import { copyMessages } from '../../i18n/copy'
import { shredderCopyText } from '../../utils/copy-text'

const store = useShredder()
const { preferences } = usePreferences()
const copyLabel = computed(() => copyMessages[preferences.value.language].tasks)
const copyTasks = () => shredderCopyText(store.data.value.tasks, preferences.value.language)
const { t } = useShredderText()
const query = useState('shredder-query', () => '')
const visible = computed(() => taskRows(store.data.value.tasks, store.data.value.history, query.value, store.now.value))
const busy = ref(false)
useUpdateGuard(busy)
const error = ref<TaskNotice | null>(null)
const dockSpace = ref(94)

useHead({ title: 'Shredder · Nectellar' })

function pendingCreate(task: ShredderTask) {
  return 'revision' in task && task.revision === '0'
}

function add(title: string, due: ShredderTask['due']) {
  return store.perform(repository => repository.add(title, due))
}

async function update(task: ShredderTask, action: 'cycle' | 'star' | 'undo') {
  if (busy.value) return
  busy.value = true
  error.value = await store.perform(repository => {
    if (action === 'undo') return repository.undo(task)
    return repository.update(task, {
      title: task.title, memo: task.memo, due: task.due,
      status: action === 'cycle' ? nextTaskStatus[task.status] : task.status,
      starred: action === 'star' ? !task.starred : task.starred,
    })
  })
  busy.value = false
}

const { grabbed, marker, ghost, mouseDown, touchStart, contextMenu, suppressClick } = useTaskReorder(
  () => visible.value,
  () => busy.value,
  async (before, after) => {
    busy.value = true
    error.value = await store.perform(repo => repo.reorder(before, after))
    busy.value = false
  },
)
</script>

<template>
  <main id="main-content" class="home shredder-page shredder-list-page" :style="{ '--shredder-dock-space': dockSpace + 'px' }" tabindex="-1">
    <div class="shredder-heading">
      <span class="shredder-heading-icon"><CalendarCheck aria-hidden="true" /></span>
      <div>
        <h1 class="section-name"><NuxtLink to="/?heavyMellow=open">Shredder</NuxtLink></h1>
        <p>{{ t('subtitle') }}</p>
      </div>
      <CopyTextAction :label="copyLabel" :get-text="copyTasks" icon-feedback :disabled="store.status.value !== 'ready'" />
    </div>
    <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
    <section class="shredder-surface">
      <p v-if="store.status.value === 'loading'" class="shredder-message" role="status">{{ t('loading') }}</p>
      <p v-else-if="store.status.value === 'error'" class="shredder-message" role="alert">{{ t('loadError') }}</p>
      <p v-else-if="!visible.length" class="shredder-message" role="status">{{ t(query.trim() ? 'noResults' : 'noTasks') }}</p>
      <ul v-else class="shredder-list" ref="taskList"
        @mousedown="mouseDown" @touchstart.passive="touchStart" @contextmenu="contextMenu"
        @dragstart.prevent @click.capture="suppressClick">
        <ShredderRow
          v-for="task in visible" :key="task.id" :class="{ 'task-grabbed': grabbed === task.id, 'task-insert': marker?.id === task.id,
          'task-after': marker?.after }" :task="task" :now="store.now.value" :busy="busy" :pending-create="pendingCreate(task)"
          @cycle="update(task, 'cycle')" @star="update(task, 'star')" @undo="update(task, 'undo')"
        />
      </ul>
    </section>
    <NuxtLink class="shredder-footer-link" to="/tasks/history">{{ t('historyLink') }}</NuxtLink>
    <ShredderQuickAdd :ready="store.status.value === 'ready'" :add="add" @space="dockSpace = $event" />
    <TaskDragPreview :ghost="ghost" />
  </main>
</template>
