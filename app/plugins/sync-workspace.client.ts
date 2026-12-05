import { createSyncClient, SyncRequestError } from '../data/sync'
import { makeSyncWorkspace, setSyncWorkspace } from '../data/sync-workspace'
import type { SyncState } from '../data/sync'

export default defineNuxtPlugin(async nuxt => {
  if (!import.meta.dev || String(useRuntimeConfig().public.syncWorkspace) !== 'true') return
  const epoch = useState('sync-workspace-epoch', () => 0)
  const state = useState<SyncState | null>('sync-workspace-state', () => null)
  const status = useState('sync-workspace-status', () => 'checking')
  const retry = useState('sync-workspace-retry', () => 0)
  let connect: Promise<void> | undefined
  let workspace: ReturnType<typeof makeSyncWorkspace> | undefined
  let retryAt = 0
  let delay = 2000

  const update = () => connect ??= tick().finally(() => { connect = undefined })

  function changed() {
    const current = workspace
    if (!current) return
    void current.readState().then(local => {
      state.value = local
      epoch.value++
    }).catch(() => {
      state.value = null
      status.value = 'denied'
      epoch.value++
    })
  }

  async function tick() {
    try {
      if (!workspace) {
        const response = await fetch('/api/dev/auth/session', { cache: 'no-store', signal: AbortSignal.timeout(10000) })
        if (!response.ok) throw new SyncRequestError(response.status)
        const session: { user: { id: string } | null } = await response.json()
        if (!session.user) throw new SyncRequestError(401)
        workspace = makeSyncWorkspace(createSyncClient(session.user.id, window.indexedDB), changed)
        setSyncWorkspace(workspace)
      }
      state.value = await workspace.synchronize()
      status.value = 'ready'
      retryAt = 0
      delay = 2000
    } catch (error) {
      const denied = error instanceof SyncRequestError && [401, 403, 404].includes(error.status)
      status.value = denied ? 'denied' : 'offline'
      if (denied) state.value = null
      retryAt = Date.now() + delay
      delay = Math.min(delay * 2, 60000)
    }
  }

  const onVisible = () => { if (!document.hidden) void update() }
  window.addEventListener('online', onVisible)
  document.addEventListener('visibilitychange', onVisible)
  const timer = window.setInterval(() => {
    if (!document.hidden && Date.now() >= retryAt) void update()
  }, 5000)
  const stop = watch(retry, onVisible)
  nuxt.vueApp.onUnmount(() => {
    window.clearInterval(timer)
    window.removeEventListener('online', onVisible)
    document.removeEventListener('visibilitychange', onVisible)
    stop()
    setSyncWorkspace(undefined)
  })
  await update()
})
