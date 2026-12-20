import { SyncRequestError } from '../data/sync'
import type { SyncState } from '../data/sync'
import { makeSyncWorkspace, setSyncWorkspace } from '../data/sync-workspace'
import { preferencesKey, readPreferences } from '../data/preferences'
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
  const rushEpoch = useState('rush-epoch', () => 0)
  const viewEpoch = useState('sync-workspace-view-epoch', () => 0)
  const state = useState<SyncState | null>('sync-workspace-state', () => null)
  const status = useState('sync-workspace-status', () => 'checking')
  const retry = useState('sync-workspace-retry', () => 0)
  const orbitEvents = useState<OrbitEvent[]>('orbit-events', () => [])
  const shredderData = useState('shredder-data', () => ({ tasks: [] as ShredderTask[], history: [] as ShredderHistoryEvent[] }))
  const preferences = useState('preferences', () => readPreferences())
  const key = useState('device-preferences-key', () => preferencesKey + '.guest')
  let workspace: ReturnType<typeof makeSyncWorkspace> | undefined
  let owner: string | null = null
  let running = false
  let again = false
  let timer: number | undefined
  let backoff = 2000
  let generation = 0

  function selectPreferences(id: string | null) {
    key.value = preferencesKey + '.' + (id ?? 'guest')
    try {
      const stored = localStorage.getItem(key.value)
      preferences.value = readPreferences({ getItem: () => stored })
      return stored === null
    } catch {
      preferences.value = readPreferences()
      return false
    }
  }

  function detach() {
    generation++
    window.clearTimeout(timer)
    workspace?.disconnect()
    workspace = undefined
    owner = null
    setSyncWorkspace(undefined)
    state.value = null
    selectPreferences(null)
    orbitEvents.value = []
    shredderData.value = { tasks: [], history: [] }
    viewEpoch.value++
    epoch.value++
    rushEpoch.value++
  }

  function schedule(delay = 240) {
    window.clearTimeout(timer)
    if (!suspended.value && navigator.onLine) timer = window.setTimeout(update, delay)
  }

  function attach(id: string) {
    const current = makeSyncWorkspace(id, local => {
      if (workspace === current) state.value = local
    }, schedule)
    workspace = current
    owner = id
    setSyncWorkspace(current)
    const missing = selectPreferences(id)
    const initial = preferences.value
    void Promise.all([current.readState(), current.defaults()]).then(([local, defaults]) => {
      if (workspace !== current) return
      if (missing && preferences.value === initial) preferences.value = defaults
      state.value = local
      epoch.value++
      rushEpoch.value++
    }).catch(() => { if (workspace === current) status.value = 'offline' })
  }

  async function update() {
    if (suspended.value || !navigator.onLine) return
    if (running) { again = true; return }
    running = true
    window.clearTimeout(timer)
    let ticket = generation
    try {
      const id = await readAccountOwner()
      if (ticket !== generation || suspended.value) return
      if (!id) throw new SyncRequestError(401)
      if (owner && owner !== id) detach()
      ticket = generation
      if (!workspace) attach(id)
      rememberSyncOwner(id)
      const current = workspace!
      const conflicts = await current.synchronize()
      const local = await current.readState()
      if (workspace !== current || suspended.value) return
      state.value = local
      rushEpoch.value++
      epoch.value++
      status.value = conflicts.length ? 'record-conflict' : 'ready'
      backoff = 2000
    } catch (error) {
      if (ticket !== generation || suspended.value) return
      const denied = error instanceof SyncRequestError && [401, 403, 404].includes(error.status)
      status.value = denied ? 'denied' : 'offline'
      if (denied && error.status !== 401) {
        rememberSyncOwner(null)
        detach()
      }
      if (!denied && backoff <= 32000) {
        schedule(backoff)
        backoff *= 2
      }
    } finally {
      running = false
      if (again) { again = false; schedule() }
    }
  }

  const resume = () => { if (!document.hidden) schedule(100) }
  const restored = (e: PageTransitionEvent) => { if (e.persisted) resume() }
  const onOwnerChanged = (event: StorageEvent) => {
    if (event.key !== cachedSyncOwnerKey || owner === event.newValue) return
    detach()
    if (event.newValue) resume()
    else status.value = 'denied'
  }
  window.addEventListener('storage', onOwnerChanged)
  window.addEventListener('online', resume)
  window.addEventListener('pageshow', restored)
  document.addEventListener('visibilitychange', resume)
  const stopRetry = watch(retry, resume)
  const stopAccount = watch(suspended, value => {
    if (!value) return
    detach()
    status.value = 'denied'
  }, { flush: 'sync' })
  nuxt.vueApp.onUnmount(() => {
    window.clearTimeout(timer)
    window.removeEventListener('storage', onOwnerChanged)
    window.removeEventListener('online', resume)
    window.removeEventListener('pageshow', restored)
    document.removeEventListener('visibilitychange', resume)
    stopRetry()
    stopAccount()
  })
  const cached = cachedSyncOwner()
  if (cached) attach(cached)
  else selectPreferences(null)
  if (navigator.onLine) void update()
})
