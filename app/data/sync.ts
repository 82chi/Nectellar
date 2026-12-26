import type { OrbitEvent, RushEntry, ShredderHistoryEvent, ShredderTask } from './models'
import type { Preferences } from './preferences'

export const accountApi = import.meta.dev ? '/api/dev/auth' : '/api/account'

export const syncResources = ['orbit', 'shredder', 'rush', 'language', 'theme', 'weather'] as const
type Resource = typeof syncResources[number]
type Versioned<T> = T & { revision: string }
export interface SyncData {
  orbit: { events: Versioned<OrbitEvent>[] }
  shredder: { order?: { ids: string[]; revision: string }; tasks: Versioned<ShredderTask>[]; history: ShredderHistoryEvent[] }
  rush: RushEntry[]
  language: Preferences['language'] | null
  theme: Preferences['theme'] | null
  weather: { mode: Preferences['weatherMode']; location: Preferences['weatherLocation'] } | null
}
export interface SyncSnapshot {
  owner: string
  cursor: string
  revisions: Record<Resource, string>
  data: Partial<SyncData>
}
export interface SyncMutation {
  requestId: string
  operation: string
  payload: Record<string, unknown>
}
export interface PendingTaskDraft {
  task: ShredderTask
  addHistory?: ShredderHistoryEvent
  deleteHistory?: string
}

export interface PendingMutation extends SyncMutation {
  blocked?: number
  attempted?: boolean
  after?: string
  draftUpdatedAt?: string
  taskDraft?: PendingTaskDraft
}
export interface SyncState {
  snapshot?: SyncSnapshot
  pending: PendingMutation[]
}

export class SyncRequestError extends Error {
  readonly status: number
  constructor(status: number) {
    super('Sync request failed')
    this.status = status
  }
}

export function createSyncStore<T = SyncState>(owner: string, factory: IDBFactory, key = 'current') {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(owner)) throw new Error('Invalid sync owner')
  const database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('nectellar-cloud-v1-' + owner, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('state')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  return async function update(reduce?: (state: T) => void): Promise<T> {
    const db = await database
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('state', reduce ? 'readwrite' : 'readonly')
      const store = transaction.objectStore('state')
      const get = store.get(key)
      let state: T
      let failure: unknown
      get.onsuccess = () => {
        state = get.result ?? { pending: [] }
        if (!reduce) return
        try {
          reduce(state)
          store.put(state, key)
        } catch (error) {
          failure = error
          transaction.abort()
        }
      }
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Cloud cache transaction aborted'))
      transaction.oncomplete = () => resolve(state!)
    })
  }
}

export async function syncRequest<T>(owner: string, fetcher: typeof fetch, path: string, mutation?: SyncMutation, scope = 'rush-v2'): Promise<T> {
  const response = await fetcher(accountApi + '/sync' + path, {
    method: mutation ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'X-Nectellar-Sync-Owner': owner, 'X-Nectellar-Sync-Scope': scope, ...(mutation && { 'Content-Type': 'application/json' }) },
    body: mutation && JSON.stringify(mutation),
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new SyncRequestError(response.status)
  return response.json()
}

export function createSyncClient(owner: string, factory: IDBFactory, fetcher: typeof fetch = fetch) {
  const state = createSyncStore(owner, factory)
  let running: Promise<SyncState> | undefined
  let disconnected = false

  async function request<T>(path: string, mutation?: SyncMutation) {
    if (disconnected) throw new SyncRequestError(401)
    const result = await syncRequest<T>(owner, fetcher, path, mutation)
    if (disconnected) throw new SyncRequestError(401)
    return result
  }

  async function pull(acknowledgement?: { requestId: string; id: unknown; revision: unknown }) {
    const current = (await state()).snapshot
    let snapshot: SyncSnapshot
    let reset = false
    try {
      snapshot = await request<SyncSnapshot>(current ? '?after=' + current.cursor : '')
    } catch (error) {
      if (!current || !(error instanceof SyncRequestError) || error.status !== 409) throw error
      snapshot = await request<SyncSnapshot>('')
      reset = true
    }
    if (snapshot.owner !== owner || !/^\d+$/.test(snapshot.cursor)) throw new Error('Unexpected sync owner or cursor')
    return state(local => {
      if (acknowledgement) {
        const { requestId, id, revision } = acknowledgement
        for (const entry of local.pending) {
          if (entry.after !== requestId) continue
          if (entry.payload.id !== id || typeof revision !== 'string' || !/^[1-9]\d*$/.test(revision)) {
            throw new Error('Missing acknowledged record revision')
          }
          entry.payload.revision = revision
          delete entry.after
        }
        local.pending = local.pending.filter(entry => entry.requestId !== requestId)
      }
      if (reset && local.snapshot?.cursor === current?.cursor) {
        local.snapshot = snapshot
        return
      }
      if (local.snapshot && BigInt(local.snapshot.cursor) > BigInt(snapshot.cursor)) return
      local.snapshot = { ...snapshot, data: { ...local.snapshot?.data, ...snapshot.data } }
    })
  }

  async function flush() {
    // Read before writing so a lost session can't send its pending edits under a different account.
    await pull()
    while (true) {
      const [head] = (await state(local => {
        const first = local.pending[0]
        if (first && !first.blocked && !first.after) first.attempted = true
      })).pending
      if (!head || head.blocked || head.after) break
      const { operation, requestId, payload } = head
      let result: { id?: string; revision?: string }
      try {
        result = await request('', { operation, requestId, payload })
      } catch (error) {
        if (!(error instanceof SyncRequestError) || ![409, 422].includes(error.status)) throw error
        await state(local => {
          const blocked = local.pending.find(entry => entry.requestId === requestId)
          if (blocked) blocked.blocked = error.status
        })
        break
      }
      // Store the refreshed revision and acknowledge the queue item together.
      // If the pull fails, the next flush can replay the same receipt safely.
      await pull({ requestId, id: result?.id, revision: result?.revision })
    }
    return pull()
  }

  return {
    disconnect: () => { disconnected = true },
    read: () => state(),
    enqueue: (operation: string, payload: Record<string, unknown>, draftUpdatedAt?: string, taskDraft?: PendingTaskDraft) =>
      state(local => {
        if (disconnected) throw new SyncRequestError(401)
        const edit: PendingMutation = { requestId: crypto.randomUUID(), operation, payload, attempted: false, draftUpdatedAt, taskDraft }
        if (draftUpdatedAt || (taskDraft && payload.id)) {
          const group = operation.split('.')[0] + '.'
          const index = local.pending.findLastIndex(entry => entry.payload.id === payload.id && entry.operation.startsWith(group))
          const previous = local.pending[index]
          if ((previous?.draftUpdatedAt || previous?.taskDraft) && previous.payload.revision === payload.revision) {
            // Keep completion, reopen and undo operations in order so the server records their history.
            const canReplace = draftUpdatedAt && previous.draftUpdatedAt && previous.operation === operation
              && !previous.taskDraft?.addHistory && !taskDraft?.addHistory
            if (canReplace && !previous.blocked && previous.attempted === false) {
              local.pending[index] = { ...edit, after: previous.after }
              return
            }
            edit.after = previous.requestId
          }
        }
        local.pending.push(edit)
      }),
    synchronize: () => running ??= flush().finally(() => { running = undefined }),
    // The caller must present the retained edit and the server snapshot before resolving it.
    resolve: (requestId: string, payload?: Record<string, unknown>) => state(local => {
      if (disconnected) throw new SyncRequestError(401)
      const index = local.pending.findIndex(entry => entry.requestId === requestId && entry.blocked)
      if (index < 0) throw new Error('No sync conflict for this request')
      const { operation } = local.pending[index]!
      for (const entry of local.pending) {
        if (entry.after !== requestId) continue
        delete entry.after
        entry.blocked = 409
      }
      local.pending.splice(index, 1, ...(payload ? [{ operation, payload, requestId: crypto.randomUUID() }] : []))
    }),
  }
}
