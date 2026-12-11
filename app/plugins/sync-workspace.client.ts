import { createSyncClient, SyncRequestError } from '../data/sync'
import { makeSyncWorkspace, setSyncWorkspace } from '../data/sync-workspace'
import type { SyncState } from '../data/sync'
import type { OrbitEvent, ShredderHistoryEvent, ShredderTask } from '../data/models'
import { accountSessionChannel, cachedSyncOwner, cachedSyncOwnerKey, readAccountOwner, rememberSyncOwner } from '../composables/useAccountSession'

export default defineNuxtPlugin(nuxt => {
  if (!useAccountEnabled() || window.location.pathname.replace(/\/+$/, '') === '/backup') return
  const { suspended } = useAccountSession()
  const channel = accountSessionChannel()
  if (channel) channel.onmessage = event => {
    if (event.data === 'logout') suspended.value = true
  }
  nuxt.vueApp.onUnmount(() => channel?.close())

  if (!useCloudWorkspaceEnabled()) return
  const epoch = useState('sync-workspace-epoch', () => 0)
  const viewEpoch = useState('sync-workspace-view-epoch', () => 0)
  const state = useState<SyncState | null>('sync-workspace-state', () => null)
  const status = useState('sync-workspace-status', () => 'checking')
  const retry = useState('sync-workspace-retry', () => 0)
  const orbitEvents = useState<OrbitEvent[]>('orbit-events', () => [])
  const shredderData = useState('shredder-data', () => ({ tasks: [] as ShredderTask[], history: [] as ShredderHistoryEvent[] }))
  let connect: Promise<void> | undefined
  let workspace: ReturnType<typeof makeSyncWorkspace> | undefined
  let owner: string | null = null
  let retryAt = 0
  let delay = 2000

  const update = () => connect ??= tick().finally(() => { connect = undefined })

  function detach() {
    const hadWorkspace = Boolean(workspace)
    workspace?.disconnect()
    workspace = undefined
    owner = null
    setSyncWorkspace(undefined)
    state.value = null
    if (hadWorkspace) {
      orbitEvents.value = []
      shredderData.value = { tasks: [], history: [] }
      viewEpoch.value++
      epoch.value++
    }
  }

  function changed() {
    const current = workspace
    if (!current) return
    void current.readState().then(local => {
      if (workspace !== current || suspended.value) return
      state.value = local
      epoch.value++
    }).catch(() => {
      if (workspace !== current) return
      detach()
      status.value = 'denied'
    })
  }

  function attach(currentOwner: string) {
    owner = currentOwner
    const current = makeSyncWorkspace(createSyncClient(currentOwner, window.indexedDB), changed, () => { void update() })
    workspace = current
    setSyncWorkspace(current)
    changed()
    return current
  }

  async function tick() {
    if (suspended.value) return
    try {
      const currentOwner = await readAccountOwner()
      if (suspended.value) return
      if (!currentOwner) throw new SyncRequestError(401)
      if (owner !== currentOwner) detach()
      const current = workspace ?? attach(currentOwner)
      rememberSyncOwner(currentOwner)
      const local = await current.synchronize()
      if (workspace !== current || suspended.value) return
      state.value = local
      epoch.value++
      status.value = 'ready'
      retryAt = 0
      delay = 2000
    } catch (error) {
      if (suspended.value) return
      const denied = error instanceof SyncRequestError && [401, 403, 404].includes(error.status)
      status.value = denied ? 'denied' : 'offline'
      if (denied && error.status !== 401) {
        rememberSyncOwner(null)
        detach()
      }
      retryAt = Date.now() + delay
      delay = Math.min(delay * 2, 60000)
    }
  }

  const onVisible = () => { if (!document.hidden) void update() }
  const onOnline = () => {
    retryAt = 0
    if (connect) {
      void connect.then(() => {
        if (status.value !== 'offline') return
        retryAt = 0
        onVisible()
      })
    } else onVisible()
  }
  const onOwnerChanged = (event: StorageEvent) => {
    if (event.key !== cachedSyncOwnerKey || !owner || owner === event.newValue) return
    detach()
  }
  window.addEventListener('storage', onOwnerChanged)
  window.addEventListener('online', onOnline)
  window.addEventListener('pageshow', onVisible)
  document.addEventListener('visibilitychange', onVisible)
  const timer = window.setInterval(() => {
    if (!document.hidden && Date.now() >= retryAt) void update()
  }, 5000)
  const stopRetry = watch(retry, onVisible)
  const stopAccount = watch(suspended, value => {
    if (!value) return
    detach()
    status.value = 'denied'
  }, { flush: 'sync' })
  nuxt.vueApp.onUnmount(() => {
    window.clearInterval(timer)
    window.removeEventListener('storage', onOwnerChanged)
    window.removeEventListener('online', onOnline)
    window.removeEventListener('pageshow', onVisible)
    document.removeEventListener('visibilitychange', onVisible)
    stopRetry()
    stopAccount()
    detach()
  })
  const cached = cachedSyncOwner()
  if (cached) attach(cached)
  if (navigator.onLine !== false) void update()
})
