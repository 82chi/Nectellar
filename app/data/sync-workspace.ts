import { createNectellarDatabase, getNectellarDatabase } from './database'
import type { StoreRecords } from './database'
import type { OrbitEvent, ShredderTask } from './models'
import type { Preferences } from './preferences'
import { createSyncStore, SyncRequestError } from './sync'
import type { SyncData, SyncState } from './sync'
import { createRushSync } from './rush-sync'

type Database = Pick<ReturnType<typeof createNectellarDatabase>, 'readAll' | 'readTaskSnapshot' | 'mutateRecord' | 'mutateTask' | 'mutateRushEntries'>
type RecordData = Omit<OrbitEvent, 'id' | 'createdAt' | 'updatedAt'>

function withPendingEdits(state: SyncState) {
  const snapshot = state.snapshot
  if (!snapshot) return undefined
  const data = { ...snapshot.data }
  for (const edit of state.pending) {
    const { id, revision } = edit.payload
    if (!edit.blocked) {
      if (edit.operation === 'preference.language') data.language = edit.payload.value as Preferences['language']
      if (edit.operation === 'preference.theme') data.theme = edit.payload.value as Preferences['theme']
      if (edit.operation === 'preference.weather') data.weather = edit.payload.value as SyncData['weather']
    }
    const updatedAt = edit.draftUpdatedAt
    if (edit.operation === 'orbit.update' && data.orbit && updatedAt && typeof revision === 'string') {
      const event = edit.payload.event as RecordData
      data.orbit = { events: data.orbit.events.map(row => row.id === id
        ? { ...row, ...event, revision, updatedAt } : row) }
    }
    if (edit.taskDraft && data.shredder) {
      const { task, addHistory, deleteHistory } = edit.taskDraft
      const { tasks, history } = data.shredder
      if (edit.operation === 'task.create') {
        // Retain the device-generated provisional ID in the local store.
        data.shredder = { tasks: [...tasks, { ...task, revision: '0' }], history }
      } else if (typeof revision === 'string' && tasks.some(row => row.id === id && !row.deletedAt)) {
        data.shredder = {
          tasks: tasks.map(row => row.id === id ? {
            ...task, revision,
            currentCompletionId: task.status === row.status && !addHistory ? row.currentCompletionId : task.currentCompletionId,
          } : row),
          history: addHistory ? [...history, addHistory] : history.filter(event => event.id !== deleteHistory),
        }
      }
    } else if (edit.operation === 'task.update' && data.shredder && updatedAt && typeof revision === 'string') {
      // Outbox entries saved before task projections stored just the edited fields.
      const { title, memo, due, starred } = edit.payload.task as ShredderTask
      data.shredder = { ...data.shredder, tasks: data.shredder.tasks.map(row => row.id === id
        ? { ...row, title, memo, due, starred, revision, updatedAt } : row) }
    }
  }
  return { ...snapshot, data }
}

// Leave the v1 snapshot and outbox intact. The local stores are populated
// only in the atomic creation transaction, never on a later login.
export function makeSyncWorkspace(owner: string, changed: (state: SyncState) => void, requestSync: () => void) {
  let disconnected = false
  const legacy = createSyncStore(owner, indexedDB)()
  const rush = createRushSync(owner, indexedDB, legacy)
  const ready = legacy.then(state => {
    if (state.snapshot && state.snapshot.owner !== owner) throw new SyncRequestError(403)
    const data = withPendingEdits(state)?.data
    const local = createNectellarDatabase(indexedDB, 'nectellar-device-v2-' + owner, {
      orbitEvents: data?.orbit?.events,
      shredderTasks: data?.shredder?.tasks.map(({ revision: _, ...task }) => task),
      shredderHistory: data?.shredder?.history,
    })
    return { local, data }
  })
  function check() {
    if (disconnected) throw new SyncRequestError(401)
  }
  async function device() {
    const { local } = await ready
    check()
    return local
  }
  const database: Database = {
    async readAll<Name extends keyof StoreRecords>(name: Name) {
      if (name !== 'rushEntries') return (await device()).readAll(name)
      const entries = await rush.list()
      check()
      return entries as StoreRecords[Name][]
    },
    async readTaskSnapshot() { return (await device()).readTaskSnapshot() },
    async mutateRecord(...args) { return (await device()).mutateRecord(...args) },
    async mutateTask(...args) { return (await device()).mutateTask(...args) },
    async mutateRushEntries(mutate) {
      check()
      const committed = await rush.mutate(mutate)
      if (disconnected) return
      changed(committed)
      requestSync()
    },
  }
  return {
    database,
    defaults: async () => cloudPreferences((await ready).data, { language: 'ja', theme: 'light', weatherMode: 'manual', weatherLocation: null }),
    disconnect() { disconnected = true; rush.disconnect() },
    synchronize: rush.synchronize, readState: rush.read, resolve: rush.resolve,
  }
}

let workspace: ReturnType<typeof makeSyncWorkspace> | undefined

export function setSyncWorkspace(value: typeof workspace) {
  workspace = value
}

export function getSyncWorkspace() {
  return workspace
}

export function useWorkspaceDatabase() {
  const remote = useCloudWorkspaceEnabled()
  return (): Database => {
    if (!remote) return getNectellarDatabase()
    if (!workspace) throw new Error('Authenticated sync workspace required')
    return workspace.database
  }
}

export function cloudPreferences(data: Partial<SyncData> | undefined, fallback: Preferences): Preferences {
  return {
    language: data?.language ?? fallback.language, theme: data?.theme ?? fallback.theme,
    weatherMode: data?.weather?.mode ?? fallback.weatherMode,
    weatherLocation: data?.weather ? data.weather.location : fallback.weatherLocation,
  }
}
