import type { RushEntry } from './models'
import type { PendingMutation, SyncState, SyncSnapshot } from './sync.ts'
import { createSyncStore, syncRequest, SyncRequestError } from './sync.ts'

type Edit = PendingMutation & { base?: RushEntry[] }
interface RushState extends SyncState {
  initialized?: boolean
  pending: Edit[]
}
const value = (edit: Edit) => edit.payload.value as RushEntry[]
const remote = (state: RushState) => state.snapshot?.data.rush ?? []
const revision = (state: RushState) => state.snapshot?.revisions.rush ?? '0'
function view(state: RushState) {
  const latest = state.pending.findLast(edit => !edit.blocked)
  return latest ? value(latest) : remote(state)
}

const ids = (rows: RushEntry[]) => JSON.stringify(rows.map(row => row.id))
function same(a?: RushEntry, b?: RushEntry) {
  return a?.id === b?.id && a?.url === b?.url && a?.name === b?.name && a?.kind === b?.kind
    && a?.iconUrl === b?.iconUrl && a?.description === b?.description
}
function equal(a: RushEntry[], b: RushEntry[]) {
  return a.length === b.length && a.every((row, i) => same(row, b[i]))
}

// Replay only this device's changes. Never replace a newer list wholesale.
export function mergeRush(base: RushEntry[], next: RushEntry[], server: RushEntry[]) {
  const before = new Map(base.map(row => [row.id, row]))
  const local = new Map(next.map(row => [row.id, row]))
  const result = new Map(server.map(row => [row.id, row]))
  for (const id of new Set([...before.keys(), ...local.keys()])) {
    const from = before.get(id)
    const to = local.get(id)
    if (same(from, to) || same(result.get(id), to)) continue
    if (!same(result.get(id), from)) return null
    if (to) result.set(id, to)
    else result.delete(id)
  }
  const original = ids(base.filter(row => local.has(row.id)))
  const requested = ids(next.filter(row => before.has(row.id)))
  if (original !== requested) {
    const current = ids(server.filter(row => before.has(row.id) && local.has(row.id)))
    if (current !== original && current !== requested) return null
    const ordered = next.filter(row => result.has(row.id)).map(row => result.get(row.id)!)
    let index = 0
    return [...result.values()].map((row, position) => ({
      ...(local.has(row.id) ? ordered[index++]! : row), position,
    }))
  }
  return [...result.values()].map((row, position) => ({ ...row, position }))
}

function mutation(base: RushEntry[], rows: RushEntry[], rev: string): Edit {
  return { operation: 'rush.replace', requestId: crypto.randomUUID(), base,
    payload: { revision: rev, value: rows }, attempted: false }
}

export function createRushSync(owner: string, factory: IDBFactory, legacy: Promise<SyncState>, fetcher = fetch) {
  const store = createSyncStore<RushState>(owner, factory, 'rush-v2')
  let disconnected = false
  const check = () => { if (disconnected) throw new SyncRequestError(401) }
  const ready = legacy.then(old => store(state => {
    if (state.initialized) return
    if (old.snapshot && old.snapshot.owner !== owner) throw new SyncRequestError(403)
    if (old.snapshot?.data.rush) state.snapshot = { ...old.snapshot, data: { rush: old.snapshot.data.rush } }
    for (const edit of old.pending) {
      if (edit.operation !== 'rush.replace') continue
      const base = edit.payload.revision === revision(state) ? remote(state)
        : edit.payload.revision === '0' ? [] : undefined
      state.pending.push({ ...edit, base, blocked: edit.blocked === 409 && base ? undefined : edit.blocked })
    }
    state.initialized = true
  }))
  async function access(fn?: (state: RushState) => void) {
    await ready
    check()
    const result = await store(fn && (s => { check(); fn(s) }))
    check()
    return result
  }

  async function pull() {
    const current = (await access()).snapshot
    const path = current ? '?after=' + current.cursor : ''
    const incoming = await syncRequest<SyncSnapshot>(owner, fetcher, path)
    if (incoming.owner !== owner || !/^\d+$/.test(incoming.cursor) || !/^\d+$/.test(incoming.revisions.rush)) {
      throw new Error('Invalid Rush snapshot')
    }
    await access(state => {
      if (BigInt(revision(state)) > BigInt(incoming.revisions.rush)) return
      const rush = incoming.data.rush ?? state.snapshot?.data.rush
      if (!rush) throw new Error('Missing Rush list')
      state.snapshot = { ...incoming, data: { rush } }
    })
  }

  async function synchronize() {
    const first = await access()
    if (!first.snapshot || !first.pending.some(edit => !edit.blocked)) await pull()
    // A replay may return a receipt older than a different device's latest write.
    const replay = first.pending.some(edit => edit.attempted && !edit.blocked)
    let conflicts = 0
    while (true) {
      // Freeze attempted payloads, including across tab races and response loss.
      const state = await access(s => {
        for (const edit of s.pending) {
          if (edit.blocked) continue
          if (!edit.attempted && edit.base && !equal(edit.base, remote(s))) {
            const merged = mergeRush(edit.base, value(edit), remote(s))
            if (!merged) { edit.blocked = 409; continue }
            Object.assign(edit, mutation(remote(s), merged, revision(s)))
          } else if (!edit.attempted && edit.base) {
            edit.payload.revision = revision(s)
          }
          edit.attempted = true
          break
        }
      })
      const edit = state.pending.find(item => !item.blocked)
      if (!edit) {
        if (!replay) return state
        await pull()
        return access()
      }
      const { operation, requestId, payload } = edit
      try {
        const ack = await syncRequest<{ revision: string }>(owner, fetcher, '', { operation, requestId, payload })
        if (!/^\d+$/.test(ack.revision)) throw new Error('Invalid Rush receipt')
        await access(s => {
          if (!s.pending.some(item => item.requestId === requestId)) return
          if (s.snapshot && BigInt(ack.revision) >= BigInt(revision(s))) {
            s.snapshot.data.rush = value(edit)
            s.snapshot.revisions.rush = ack.revision
            s.snapshot.cursor = ack.revision
          }
          s.pending = s.pending.filter(item => item.requestId !== requestId)
        })
      } catch (error) {
        if (!(error instanceof SyncRequestError) || ![409, 422, 413].includes(error.status)) throw error
        if (error.status === 409) await pull()
        await access(s => {
          const index = s.pending.findIndex(item => item.requestId === requestId)
          if (index < 0) return
          const merged = error.status === 409 && edit.base && ++conflicts <= 3
            ? mergeRush(edit.base, value(edit), remote(s)) : null
          if (!merged) s.pending[index]!.blocked = error.status
          else if (equal(merged, remote(s))) s.pending.splice(index, 1)
          else s.pending[index] = mutation(remote(s), merged, revision(s))
        })
      }
    }
  }

  return {
    read: () => access(),
    list: async () => view(await access()),
    disconnect() { disconnected = true },
    synchronize,
    resolve: (id: string) => access(s => {
      s.pending = s.pending.filter(edit => !edit.blocked || edit.requestId !== id)
    }),
    mutate: (fn: (rows: RushEntry[]) => { puts: readonly RushEntry[]; deletedId?: string }) => access(s => {
      const rows = view(s)
      const { puts, deletedId } = fn(rows)
      const map = new Map(rows.map(row => [row.id, row]))
      if (deletedId !== undefined) map.delete(deletedId)
      for (const row of puts) map.set(row.id, row)
      const next = [...map.values()].sort((a, b) => a.position - b.position)
      const last = s.pending.at(-1)
      const replace = last?.attempted === false && !last.blocked && last.base && equal(last.base, remote(s))
        && s.pending.filter(item => !item.blocked).length === 1
      if (replace) s.pending.pop()
      const base = replace ? remote(s) : rows
      if (!equal(base, next)) s.pending.push(mutation(base, next, revision(s)))
    }),
  }
}
