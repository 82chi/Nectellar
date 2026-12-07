import type { OrbitEvent, RushEntry, ShredderHistoryEvent, ShredderTask } from './models'
import type { Preferences } from './preferences'

export const accountApi = import.meta.dev ? '/api/dev/auth' : '/api/account'

export const syncResources = ['orbit', 'shredder', 'rush', 'language', 'theme', 'weather'] as const
type Resource = typeof syncResources[number]
type Versioned<T> = T & { revision: string }
export interface SyncData {
  orbit: { events: Versioned<OrbitEvent>[] }
  shredder: { tasks: Versioned<ShredderTask>[]; history: ShredderHistoryEvent[] }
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
export interface PendingMutation extends SyncMutation {
  blocked?: number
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

export function createSyncStore(owner: string, factory: IDBFactory) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(owner)) throw new Error('Invalid sync owner')
  const database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('nectellar-cloud-v1-' + owner, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('state')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  return async function update(reduce?: (state: SyncState) => void): Promise<SyncState> {
    const db = await database
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('state', reduce ? 'readwrite' : 'readonly')
      const store = transaction.objectStore('state')
      const get = store.get('current')
      let state: SyncState
      let failure: unknown
      get.onsuccess = () => {
        state = get.result ?? { pending: [] }
        if (!reduce) return
        try {
          reduce(state)
          store.put(state, 'current')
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

async function syncRequest<T>(owner: string, fetcher: typeof fetch, path: string, mutation?: SyncMutation): Promise<T> {
  const response = await fetcher(accountApi + '/sync' + path, {
    method: mutation ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'X-Nectellar-Sync-Owner': owner, ...(mutation && { 'Content-Type': 'application/json' }) },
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

  async function pull(acknowledgedId?: string) {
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
      if (acknowledgedId) local.pending = local.pending.filter(entry => entry.requestId !== acknowledgedId)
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
      const [head] = (await state()).pending
      if (!head || head.blocked) break
      const { operation, requestId, payload } = head
      try {
        await request('', { operation, requestId, payload })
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
      await pull(requestId)
    }
    return pull()
  }

  return {
    disconnect: () => { disconnected = true },
    read: () => state(),
    enqueue: (operation: string, payload: Record<string, unknown>) =>
      state(local => {
        if (disconnected) throw new SyncRequestError(401)
        local.pending.push({ requestId: crypto.randomUUID(), operation, payload })
      }),
    synchronize: () => running ??= flush().finally(() => { running = undefined }),
    // The caller must present the retained edit and the server snapshot before resolving it.
    resolve: (requestId: string, payload?: Record<string, unknown>) => state(local => {
      if (disconnected) throw new SyncRequestError(401)
      const index = local.pending.findIndex(entry => entry.requestId === requestId && entry.blocked)
      if (index < 0) throw new Error('No sync conflict for this request')
      const { operation } = local.pending[index]!
      local.pending.splice(index, 1, ...(payload ? [{ operation, payload, requestId: crypto.randomUUID() }] : []))
    }),
  }
}
