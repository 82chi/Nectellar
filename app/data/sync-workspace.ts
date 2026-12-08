import { getNectellarDatabase } from './database'
import type { createNectellarDatabase, StoreRecords } from './database'
import type { OrbitEvent, ShredderTask } from './models'
import type { Preferences } from './preferences'
import { createSyncClient, SyncRequestError } from './sync'
import type { PendingTaskDraft, SyncData, SyncState } from './sync'
import { selectRushEntries } from '../utils/rush'

type Database = Pick<ReturnType<typeof createNectellarDatabase>, 'readAll' | 'readTaskSnapshot' | 'mutateRecord' | 'mutateTask' | 'mutateRushEntries'>
type WorkspaceClient = ReturnType<typeof createSyncClient>
type RecordData = Omit<OrbitEvent, 'id' | 'createdAt' | 'updatedAt'>

function eventInput(event: OrbitEvent): RecordData {
  const { title, startDate, endDate, allDay, startTime, endTime, color, memo } = event
  return { title, startDate, endDate, allDay, startTime, endTime, color, memo }
}

function withPendingEdits(state: SyncState) {
  const snapshot = state.snapshot
  if (!snapshot) return undefined
  const data = { ...snapshot.data }
  for (const edit of state.pending) {
    const { id, revision } = edit.payload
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
        // The server assigns the real ID. Keep the provisional row read-only until acknowledgement.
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

export function makeSyncWorkspace(client: WorkspaceClient, changed: () => void) {
  let accessible = true
  let disconnected = false

  function disconnect() {
    disconnected = true
    accessible = false
    client.disconnect()
  }

  async function readState() {
    if (!accessible) throw new SyncRequestError(401)
    const state = await client.read()
    if (!accessible) throw new SyncRequestError(401)
    return state
  }

  async function synchronize() {
    if (disconnected) throw new SyncRequestError(401)
    try {
      const state = await client.synchronize()
      if (disconnected) throw new SyncRequestError(401)
      accessible = true
      changed()
      return state
    } catch (error) {
      if (error instanceof SyncRequestError && [401, 403].includes(error.status)) {
        accessible = false
        changed()
      }
      throw error
    }
  }

  async function snapshot() {
    const state = await readState()
    const view = withPendingEdits(state)
    if (!view) throw new Error('Cloud snapshot required')
    return view
  }

  async function submit(operation: string, payload: Record<string, unknown>, draftUpdatedAt?: string, taskDraft?: PendingTaskDraft) {
    await readState()
    await client.enqueue(operation, payload, draftUpdatedAt, taskDraft)
    changed()
    // Saving completes with the IndexedDB transaction. The same queued request ID
    // is used when the workspace can reach the server again.
    if (navigator.onLine !== false) void synchronize().catch(() => undefined)
  }

  const database: Database = {
    async readAll<Name extends keyof StoreRecords>(store: Name) {
      const data = (await snapshot()).data
      const records: { [Key in keyof StoreRecords]: StoreRecords[Key][] } = {
        orbitEvents: data.orbit?.events ?? [],
        rushEntries: data.rush ?? [],
        shredderTasks: data.shredder?.tasks ?? [],
        shredderHistory: data.shredder?.history ?? [],
      }
      return records[store]
    },
    async readTaskSnapshot() {
      const data = (await snapshot()).data
      return data.shredder ?? { tasks: [], history: [] }
    },
    async mutateRecord(store, id, mutate) {
      if (store !== 'orbitEvents') throw new Error('Unsupported workspace store')
      const current = (await snapshot()).data.orbit?.events.find(event => event.id === id)
      const operations = mutate(current as never)
      if (current && operations.every(operation => operation.kind === 'add')) {
        const dates = operations.map(operation => (operation as { record: OrbitEvent }).record.startDate)
        return submit('orbit.duplicate', { id, revision: current.revision, dates })
      }
      const [operation] = operations
      if (!operation || operations.length !== 1) throw new Error('Unsupported ORBiT operation')
      if (operation.kind === 'add') return submit('orbit.create', { event: eventInput(operation.record as OrbitEvent) })
      if (!current) throw new Error('Current cloud event required')
      if (operation.kind === 'delete') return submit('orbit.delete', { id, revision: current.revision })
      const updated = operation.record as OrbitEvent
      const event = eventInput(updated)
      // Re-saving the version already on screen must not queue a stale overwrite.
      if (JSON.stringify(event) === JSON.stringify(eventInput(current))) return
      return submit('orbit.update', { id, revision: current.revision, event }, updated.updatedAt)
    },
    async mutateTask(id, mutate) {
      const data = (await snapshot()).data.shredder
      const current = data?.tasks.find(task => task.id === id)
      const completion = data?.history.find(event => event.id === current?.currentCompletionId)
      const draft = mutate(current, completion)
      const { task, addHistory, deleteHistory } = draft
      const { title, memo, due, status, starred }: ShredderTask = task
      if (!current) return submit('task.create', { task: { title, memo, due } }, undefined, draft)
      const key = { id, revision: current.revision }
      if (deleteHistory) return submit('task.undo', key, undefined, draft)
      if (task.deletedAt) return submit('task.delete', key, undefined, draft)
      return submit('task.update', { ...key, task: { title, memo, due, status, starred } },
        !addHistory ? task.updatedAt : undefined, draft)
    },
    async mutateRushEntries(mutate) {
      const { data, revisions } = await snapshot()
      const entries = data.rush ?? []
      const { puts, deletedId } = mutate(entries)
      const byId = new Map(entries.map(entry => [entry.id, entry]))
      if (deletedId !== undefined) byId.delete(deletedId)
      for (const entry of puts) byId.set(entry.id, entry)
      return submit('rush.replace', { revision: revisions.rush, value: selectRushEntries([...byId.values()], '') })
    },
  }

  async function savePreferences(changes: Partial<Preferences>, current: Preferences) {
    const { revisions } = await snapshot()
    if (changes.language !== undefined) await submit('preference.language', { revision: revisions.language, value: changes.language })
    if (changes.theme !== undefined) await submit('preference.theme', { revision: revisions.theme, value: changes.theme })
    if ('weatherMode' in changes || 'weatherLocation' in changes) {
      const next = { ...current, ...changes }
      await submit('preference.weather', { revision: revisions.weather, value: { mode: next.weatherMode, location: next.weatherLocation } })
    }
  }

  return { database, disconnect, synchronize, readState, savePreferences, resolve: client.resolve }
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
