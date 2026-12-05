import { useWorkspaceDatabase } from '../data/sync-workspace'
import type { OrbitEvent } from '../data/models'
import { createOrbitRepository } from '../data/orbit'
import { tokyoToday } from '../utils/orbit-dates'

export function useOrbitEvents() {
  const database = useWorkspaceDatabase()
  const syncEpoch = useState('sync-workspace-epoch', () => 0)
  const events = useState<OrbitEvent[]>('orbit-events', () => [])
  const status = useState<'loading' | 'ready' | 'error'>('orbit-status', () => 'loading')
  const today = ref(tokyoToday())
  let channel: BroadcastChannel | undefined
  let current = 0
  let timer: number

  async function refresh() {
    const request = ++current
    try {
      const latest = await createOrbitRepository(database()).list()
      if (request !== current) return
      events.value = latest
      status.value = 'ready'
    } catch {
      if (request === current) {
        if (import.meta.dev && syncEpoch.value) events.value = []
        status.value = 'error'
      }
    }
  }

  function updateDay() {
    today.value = tokyoToday()
  }

  function reloadVisible() {
    updateDay()
    if (!document.hidden) void refresh()
  }

  function saved() {
    channel?.postMessage('orbit-changed')
    return refresh()
  }

  watch(syncEpoch, refresh)

  onMounted(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('nectellar-orbit')
        channel.onmessage = () => { void refresh() }
      } catch {
        // Reload on focus when the browser does not provide a channel.
      }
    }
    updateDay()
    void refresh()
    timer = window.setInterval(updateDay, 30_000)
    window.addEventListener('focus', reloadVisible)
    document.addEventListener('visibilitychange', reloadVisible)
  })

  onBeforeUnmount(() => {
    current++
    channel?.close()
    window.clearInterval(timer)
    window.removeEventListener('focus', reloadVisible)
    document.removeEventListener('visibilitychange', reloadVisible)
  })

  return { events: readonly(events), status: readonly(status), today: readonly(today), refresh, saved }
}
