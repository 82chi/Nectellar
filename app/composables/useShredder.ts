import { useWorkspaceDatabase } from '../data/sync-workspace'
import type { ShredderTask, ShredderHistoryEvent } from '../data/models'
import { createShredderRepository, TaskConflict, TaskValidationError } from '../data/shredder'
import type { TaskIssue } from '../data/shredder'
import { activeTasks } from '../utils/shredder'

type Repository = ReturnType<typeof createShredderRepository>
export type TaskNotice = TaskIssue | 'conflict' | 'saveError'

export function useShredder() {
  const database = useWorkspaceDatabase()
  const syncEpoch = useState('sync-workspace-epoch', () => 0)
  const data = useState('shredder-data', () => ({ tasks: [] as ShredderTask[], history: [] as ShredderHistoryEvent[] }))
  const status = useState<'loading' | 'ready' | 'error'>('shredder-status', () => 'loading')
  const now = ref(Date.now())
  const active = computed(() => activeTasks(data.value.tasks))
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
      data.value = latest
      status.value = 'ready'
    } catch {
      if (request === generation) {
        if (import.meta.dev && syncEpoch.value) data.value = { tasks: [], history: [] }
        status.value = 'error'
      }
    }
  }

  async function perform(operation: (repository: Repository) => Promise<void>): Promise<TaskNotice | null> {
    try {
      await operation(repository())
    } catch (error) {
      if (error instanceof TaskConflict) {
        await refresh()
        return 'conflict'
      }
      return error instanceof TaskValidationError ? error.issue : 'saveError'
    }
    channel?.postMessage('tasks-changed')
    await refresh()
    return null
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

  return { data: readonly(data), status: readonly(status), now: readonly(now), active, perform }
}
