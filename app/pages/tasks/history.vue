<script setup lang="ts">
import type { ShredderTask } from '../../data/models'
import type { TaskNotice } from '../../composables/useShredder'
import { completedByDate } from '../../utils/shredder'

const store = useShredder()
const { t, format } = useShredderText()
const history = computed(() => [...completedByDate(store.data.value.history)])
const tasks = computed(() => new Map(store.data.value.tasks.map(task => [task.id, task])))
const busy = ref(false)
const error = ref<TaskNotice | null>(null)

useHead(() => ({ title: t('history') + ' · Nectellar' }))

async function reopen(id: string, completionId: string) {
  const task: ShredderTask | undefined = tasks.value.get(id)
  if (busy.value || !task || task.deletedAt || task.currentCompletionId !== completionId) return
  busy.value = true
  error.value = await store.perform(repository => repository.update(task, {
    title: task.title, due: task.due, starred: task.starred, status: 'open',
  }))
  busy.value = false
}
</script>

<template>
  <main id="main-content" class="home shredder-page" tabindex="-1">
    <NuxtLink class="shredder-back" to="/tasks">{{ t('back') }}</NuxtLink>
    <h1 class="shredder-page-title">{{ t('history') }}</h1>
    <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
    <p v-if="store.status.value === 'loading'" class="shredder-message" role="status">{{ t('loading') }}</p>
    <p v-else-if="store.status.value === 'error'" class="shredder-message" role="alert">{{ t('loadError') }}</p>
    <p v-else-if="!history.length" class="shredder-message" role="status">{{ t('noHistory') }}</p>
    <section v-for="[date, events] in history" :key="date" class="shredder-surface shredder-history">
      <h2><time :datetime="date">{{ format(date, { dateStyle: 'full' }) }}</time></h2>
      <ul>
        <li v-for="event in events" :key="event.id" class="shredder-history-row">
          <span class="shredder-state" data-state="completed" aria-hidden="true" />
          <NuxtLink class="shredder-title" :to="{ path: '/tasks/' + event.taskId, query: { from: 'history' } }" :title="event.title">{{ event.title }}</NuxtLink>
          <span v-if="tasks.get(event.taskId)?.deletedAt" class="shredder-history-note">{{ t('deleted') }}</span>
          <button
            v-else-if="tasks.get(event.taskId)?.currentCompletionId === event.id"
            type="button" class="text-control" :disabled="busy" :aria-label="event.title + ' · ' + t('reopen')"
            @click="reopen(event.taskId, event.id)"
          >{{ t('reopen') }}</button>
          <span v-else class="shredder-history-note">{{ t('reopened') }}</span>
        </li>
      </ul>
    </section>
  </main>
</template>
