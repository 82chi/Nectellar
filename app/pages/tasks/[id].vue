<script setup lang="ts">
import { loadRouteLocation } from 'vue-router'
import type { ShredderTask, TaskStatus } from '../../data/models'
import type { TaskNotice } from '../../composables/useShredder'
import { taskStatuses } from '../../utils/shredder'

const route = useRoute()
const router = useRouter()
const store = useShredder()
const cloudWorkspace = useCloudWorkspaceEnabled()
const syncStatus = useState('sync-workspace-status', () => 'checking')
const { t } = useShredderText()
const { onCompositionStart, onCompositionEnd, onTitleKeydown, blocksTitleSubmit, keyboardInset } = useShredderKeyboard()
const back = computed(() => route.query.from === 'history' ? '/tasks/history' : '/tasks')
const backLabel = computed(() => t(back.value === '/tasks/history' ? 'backHistory' : 'back'))
const task = computed(() => store.data.value.tasks.find(entry => entry.id === route.params.id))
const original = shallowRef<ShredderTask>()
const draft = reactive({ title: '', memo: '', status: 'open' as TaskStatus, starred: false, date: '', time: '' })
const initial = ref('')
const busy = ref(false)
const error = ref<TaskNotice | null>(null)
const dirty = computed(() => Boolean(original.value) && initial.value !== JSON.stringify(draft))
useUpdateGuard(computed(() => dirty.value || busy.value))
let finished = false

useHead(() => ({ title: t('detail') + ' · Nectellar' }))

function resetDraft(value: ShredderTask) {
  original.value = value
  Object.assign(draft, { title: value.title, memo: value.memo ?? '', status: value.status, starred: value.starred, date: value.due?.date ?? '', time: value.due?.time ?? '' })
  initial.value = JSON.stringify(draft)
}

watch(task, value => {
  if (value && !busy.value && !dirty.value) resetDraft(value)
}, { immediate: true })

function guardUnload(event: BeforeUnloadEvent) {
  if (!dirty.value || finished) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(() => {
  window.addEventListener('beforeunload', guardUnload)
  if (cloudWorkspace && navigator.onLine !== false) {
    void loadRouteLocation(router.resolve(back.value)).catch(() => undefined)
  }
})
onBeforeUnmount(() => window.removeEventListener('beforeunload', guardUnload))
onBeforeRouteLeave(() => finished || (!busy.value && (!dirty.value || window.confirm(t('confirmDiscard')))))

async function save(remove = false) {
  const expected = original.value
  if (busy.value || !expected || expected.deletedAt || (!remove && (!dirty.value || blocksTitleSubmit()))) return
  if (remove && !window.confirm(t('confirmDelete'))) return
  busy.value = true
  error.value = await store.perform(repository => remove ? repository.remove(expected) : repository.update(expected, {
    title: draft.title, memo: draft.memo, status: draft.status, starred: draft.starred,
    due: draft.date ? { date: draft.date, time: draft.time || null } : null,
  }))
  busy.value = false
  if (!error.value) {
    if (cloudWorkspace && (navigator.onLine === false || syncStatus.value === 'offline'
      || router.resolve(back.value).matched.some(record => typeof record.components?.default === 'function'))) {
      // Saving must finish even if the browser has not loaded the return route.
      resetDraft(task.value ?? expected)
      return
    }
    finished = true
    await navigateTo(back.value)
  }
}
</script>

<template>
  <main id="main-content" class="home shredder-page shredder-detail-page" :style="{ '--shredder-keyboard-inset': keyboardInset + 'px' }" tabindex="-1">
    <NuxtLink class="shredder-back" :to="back">{{ backLabel }}</NuxtLink>
    <h1 class="shredder-page-title">{{ t('detail') }}</h1>
    <p v-if="store.status.value === 'loading'" class="shredder-message" role="status">{{ t('loading') }}</p>
    <p v-else-if="store.status.value === 'error'" class="shredder-message" role="alert">{{ t('loadError') }}</p>
    <p v-else-if="!original" class="shredder-message" role="status">{{ t('missing') }}</p>
    <section v-else-if="original.deletedAt" class="shredder-surface shredder-deleted">
      <h2>{{ original.title }}</h2><p>{{ t('deletedNote') }}</p>
    </section>
    <form v-else class="shredder-surface shredder-edit-form" novalidate autocomplete="off" @submit.prevent="save()">
      <fieldset :disabled="busy">
        <label>{{ t('title') }}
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
        <label>{{ t('memo') }}
          <textarea
            v-model="draft.memo"
            name="shredder-task-memo"
            rows="4"
            inputmode="text"
            autocomplete="off"
            @compositionstart="onCompositionStart"
            @compositionend="onCompositionEnd"
            @keydown="onTitleKeydown"
          />
        </label>
        <label>{{ t('status') }}
          <select v-model="draft.status" name="status">
            <option v-for="state in taskStatuses" :key="state" :value="state">{{ t(state) }}</option>
          </select>
        </label>
        <label class="shredder-check"><input v-model="draft.starred" type="checkbox"> {{ t('starred') }}</label>
        <ShredderDueFields v-model:date="draft.date" v-model:time="draft.time" />
      </fieldset>
      <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
      <div class="dialog-actions">
        <button type="button" class="text-control shredder-danger" :disabled="busy" @click="save(true)">{{ t('delete') }}</button>
        <NuxtLink class="text-control shredder-cancel" :to="back">{{ t('cancel') }}</NuxtLink>
        <button type="submit" class="primary-control" :disabled="busy || !dirty">{{ t(busy ? 'saving' : 'save') }}</button>
      </div>
    </form>
  </main>
</template>
