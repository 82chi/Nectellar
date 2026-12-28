import { useWorkspaceDatabase } from '../data/sync-workspace'
import type { ShredderTask, ShredderHistoryEvent } from '../data/models'
import { createShredderRepository, TaskConflict, TaskValidationError } from '../data/shredder'
import type { TaskIssue } from '../data/shredder'
import { activeTasks, byDate } from '../utils/shredder'

type Repository = ReturnType<typeof createShredderRepository>
export type TaskNotice = TaskIssue | 'conflict' | 'saveError'

export function useShredder() {
  const database = useWorkspaceDatabase()
  const syncEpoch = useState('sync-workspace-epoch', () => 0)
  const data = useState('shredder-data', () => ({ tasks: [] as ShredderTask[], history: [] as ShredderHistoryEvent[] }))
  const status = useState<'loading' | 'ready' | 'error'>('shredder-status', () => 'loading')
  const now = ref(Date.now())
  const cloud = useCloudWorkspaceEnabled()
  const waiting = ref<string[]>([])
  const drafts = reactive(new Map<string, { value: string; saving: boolean; error?: TaskNotice }>())
  const view = useState('sync-workspace-view-epoch', () => 0)
  watch(view, () => { drafts.clear(); waiting.value = [] }, { flush: 'sync' })
  useUpdateGuard(computed(() => drafts.size > 0))
  const active = computed(() => byDate(activeTasks(data.value.tasks), now.value))
  let channel: BroadcastChannel | undefined
  let generation = 0
  let timer: number

  function repository() {
    return createShredderRepository(database())
  }

  async function refresh() {
    const request = ++generation
    try {
      const latest = await repository().list()
      if (request !== generation) return
      now.value = Date.now()
      waiting.value = latest.pendingTaskIds ?? []
      data.value = latest
      status.value = 'ready'
      clearCommittedDrafts()
    } catch {
      if (request === generation) {
        if (syncEpoch.value) data.value = { tasks: [], history: [] }
        status.value = 'error'
      }
    }
  }

  async function perform(operation: (repository: Repository) => Promise<void>): Promise<TaskNotice | null> {
    const session = view.value
    try {
      await operation(repository())
    } catch (error) {
      if (error instanceof TaskConflict) {
        await refresh()
        return 'conflict'
      }
      return error instanceof TaskValidationError ? error.issue : 'saveError'
    }
    if (view.value !== session) return 'saveError'
    channel?.postMessage('tasks-changed')
    await refresh()
    return null
  }

  function memoText(task: ShredderTask) {
    return drafts.get(task.id)?.value ?? task.memo ?? ''
  }

  function memoStatus(task: ShredderTask) {
    const draft = drafts.get(task.id)
    if (draft?.error) return draft.error
    if (draft) return 'saving'
    if (!cloud) return 'localSaved'
    if (waiting.value.includes(task.id) || status.value !== 'ready') return 'syncPending'
    return 'saved'
  }

  const writes = new Map<string, Promise<void>>()
  function saveMemo(task: ShredderTask, value: string) {
    const previous = drafts.get(task.id)?.error === 'saveError' ? task.memo ?? '' : memoText(task)
    if (previous === value) return
    const write = commitMemo(task, previous, value)
    writes.set(task.id, write)
    void write.finally(() => { if (writes.get(task.id) === write) writes.delete(task.id) })
  }

  async function commitMemo(task: ShredderTask, previous: string, value: string) {
    const draft = reactive({ value, saving: true, error: undefined as TaskNotice | undefined })
    drafts.set(task.id, draft)
    // Each input opens its own ordered IndexedDB transaction, even during an earlier write.
    const error = await perform(repo => repo.updateMemo(task.id, previous, value))
    if (drafts.get(task.id) !== draft) return
    if (error || status.value !== 'ready') {
      draft.error = error ?? 'saveError'
      draft.saving = false
    } else {
      draft.saving = false
      clearCommittedDrafts()
    }
  }

  function clearCommittedDrafts() {
    for (const task of data.value.tasks) {
      const draft = drafts.get(task.id)
      if (draft && !draft.saving && !draft.error && draft.value === (task.memo ?? '')) drafts.delete(task.id)
    }
  }

  function refreshVisible() {
    if (!document.hidden) void refresh()
  }

  watch(syncEpoch, refresh)

  onMounted(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('nectellar-shredder')
        channel.onmessage = () => { void refresh() }
      } catch {
        // A tab without a channel refreshes on focus.
      }
    }
    void refresh()
    timer = window.setInterval(() => { now.value = Date.now() }, 250)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
  })

  onBeforeUnmount(() => {
    generation++
    channel?.close()
    window.clearInterval(timer)
    window.removeEventListener('focus', refreshVisible)
    document.removeEventListener('visibilitychange', refreshVisible)
  })

  return {
    data: readonly(data), status: readonly(status), now: readonly(now), active, perform,
    memoText, memoStatus, saveMemo,
    finishMemo: (id: string) => writes.get(id),
    memoFailed: (id: string) => !!drafts.get(id)?.error,
  }
}
