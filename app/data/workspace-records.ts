import type { OrbitEvent, ShredderTask, ShredderHistoryEvent } from './models'
import { reconcileRecord } from './workspace-reconcile.ts'
import type { WorkspaceRecord } from './workspace-reconcile.ts'
import { createSyncStore, SyncRequestError } from './sync.ts'

export type DeviceRecords = { events: OrbitEvent[]; tasks: ShredderTask[]; history: ShredderHistoryEvent[] }
type Records = Record<string, WorkspaceRecord | null>
export type ServerRecord = { value: WorkspaceRecord | null; revision: string }
type Write = { key:string; revision:string; value:WorkspaceRecord|null; requestId:string }
type TaskOrder = { ids: string[]; revision: string }
type OrderWrite = TaskOrder & { requestId: string }
type State = {
  order?: TaskOrder & { pending?: string; flight?: OrderWrite }
  flight?: Write
  initialized?: boolean
  local: Records
  base: Records
  edits: Record<string, string>
  conflicts: string[]
  taskRevisions?: Record<string, string>
}

export function indexRecords(rows: DeviceRecords): Records {
  const result: Records = {}
  for (const event of rows.events) result['orbit:'+event.id] = {kind:'orbit',event}
  const history = new Map<string,ShredderHistoryEvent[]>()
  for (const item of rows.history) {
    const group = history.get(item.taskId) ?? []
    group.push(item)
    history.set(item.taskId, group)
  }
  for (const task of rows.tasks) result['task:'+task.id] = {kind:'task',task,history:history.get(task.id) ?? []}
  return result
}

export function createRecordWorkspace(owner: string, factory: IDBFactory,
  seed: () => Promise<{ local: DeviceRecords; baseline: DeviceRecords }>,
  transport: {
    read: () => Promise<{ rows: Record<string, ServerRecord>; order?: TaskOrder }>
    putOrder?: (revision: string, ids: string[], requestId: string) => Promise<{ revision: string }>
    put: (key: string, revision: string, value: WorkspaceRecord | null, requestId: string) => Promise<void>
  },
) {
  const store = createSyncStore<State>(owner, factory, 'records-v3')
  let active = true
  const check = () => { if (!active) throw new Error('Workspace detached') }
  const ready = store().then(async current => {
    if (current.initialized) return
    const { local, baseline } = await seed()
    check()
    await store(s => {
      if (!s.initialized) Object.assign(s, { initialized:true, local:indexRecords(local), base:indexRecords(baseline), edits:{}, conflicts:[] })
    })
  })
  async function access(change?: (s:State)=>void) {
    await ready
    check()
    return store(change && (s => { check();change(s) }))
  }
  function localRecords(state: State): DeviceRecords {
    const result: DeviceRecords = { events: [], tasks: [], history: [] }
    const positions = new Map(state.order?.ids.map((id, i) => [id, i]))
    for (const row of Object.values(state.local)) {
      if (row?.kind === 'orbit') result.events.push(row.event)
      if (row?.kind === 'task') {
        const position = positions.get(row.task.id)
        result.tasks.push(position === undefined ? row.task : { ...row.task, position })
        result.history.push(...row.history)
      }
    }
    return result
  }

  return {
    disconnect() { active = false },
    async list() {
      const state = await access()
      const pendingTaskIds = Object.keys(state.local)
        .filter(key => key.startsWith('task:') && (state.edits[key] || !state.taskRevisions?.[key]))
        .map(key => key.slice(5))
      return { ...localRecords(state), pendingTaskIds }
    },
    reorder: (order: (tasks: ShredderTask[]) => string[]) => access(state => {
      const ids = order(localRecords(state).tasks)
      state.order = { revision: state.order?.revision ?? '0', ids, pending: crypto.randomUUID(), flight: state.order?.flight }
    }),
    // User edits and durable outbox identity commit together, without network IO.
    mutate: (change: (records: Readonly<Records>)=>Records) => access(state => {
      for (const [key,value] of Object.entries(change(state.local))) {
        state.local[key] = value
        state.edits[key] = crypto.randomUUID()
      }
    }),
    async sync() {
      if (globalThis.navigator?.locks) return navigator.locks.request('nectellar-records-'+owner, synchronize)
      return synchronize()
    },
  }
  async function deliver(op: Write) {
    check()
    try {
      await transport.put(op.key,op.revision,op.value,op.requestId)
    } catch (error) {
      if (!(error instanceof SyncRequestError) || ![409,422,413].includes(error.status)) throw error
      await access(s => { if(s.flight?.requestId===op.requestId) delete s.flight })
      return false
    }
    await access(s => {
      if(s.flight?.requestId!==op.requestId) return
      delete s.flight
      s.base[op.key] = op.value
      if (op.key.startsWith('task:')) {
        s.taskRevisions ??= {}
        s.taskRevisions[op.key] = String(BigInt(op.revision) + 1n)
      }
      if (s.edits[op.key] === op.requestId) delete s.edits[op.key]
    })
    return true
  }

  async function sendOrder(write: OrderWrite) {
    if (!transport.putOrder) throw new Error('Missing task order transport')
    try {
      const result = await transport.putOrder(write.revision, write.ids, write.requestId)
      if (!/^\d+$/.test(result.revision)) throw new Error('Invalid order receipt')
      await access(s => {
        const order = s.order
        if (!order || order.flight?.requestId !== write.requestId) return
        order.revision = result.revision
        delete order.flight
        if (order.pending === write.requestId) delete order.pending
      })
      return true
    } catch (error) {
      if (!(error instanceof SyncRequestError) || ![409, 422].includes(error.status)) throw error
      await access(s => { if (s.order?.flight?.requestId === write.requestId) delete s.order.flight })
      return false
    }
  }

  async function synchronize() {
    const interrupted = (await access()).flight
    if (interrupted) await deliver(interrupted)
    const prior = (await access()).order?.flight
    if (prior) await sendOrder(prior)
    const { rows: remote, order: serverOrder } = await transport.read()
    check()
    const plan: Write[] = []
    const state = await access(s => {
      const conflicts:string[] = []
      for (const key of new Set([...Object.keys(s.local), ...Object.keys(remote), ...Object.keys(s.base)])) {
        if (key.startsWith('task:')) {
          // A delayed snapshot must not undo an acknowledged local write.
          const known = s.taskRevisions?.[key]
          const incoming = remote[key]?.revision
          if (known && (!incoming || BigInt(incoming) < BigInt(known))) {
            if (s.edits[key]) conflicts.push(key)
            continue
          }
          if (incoming) {
            s.taskRevisions ??= {}
            s.taskRevisions[key] = incoming
          }
        }
        const local = s.local[key] ?? null
        const other = remote[key]?.value ?? null
        const decision = reconcileRecord(s.base[key],local,other,{edited:!!s.edits[key],deleted:!!s.edits[key]&&!local})
        if (decision === 'conflict') { conflicts.push(key);continue }
        if (decision === 'push') {
          const requestId = s.edits[key] ??= crypto.randomUUID()
          plan.push({key,revision:remote[key]?.revision ?? '0',value:local,requestId})
        } else {
          if (decision === 'pull') s.local[key] = other
          s.base[key] = other
          delete s.edits[key]
        }
      }
      if (serverOrder && (!s.order || !s.order.pending)) {
        if (!s.order || BigInt(serverOrder.revision) >= BigInt(s.order.revision)) s.order = serverOrder
      }
      s.conflicts = conflicts
    })
    const conflicts = [...state.conflicts]
    for (const op of plan) {
      const saved = await access(s => {
        if (!s.flight && s.edits[op.key]===op.requestId) s.flight=op
      })
      if (saved.flight?.requestId===op.requestId && !await deliver(op)) conflicts.push(op.key)
    }
    const latest = await access(s => {
      const order = s.order
      if (!order?.pending || order.flight) return
      const next = serverOrder ?? { revision: '0', ids: [] }
      if (JSON.stringify(next.ids) === JSON.stringify(order.ids)) {
        s.order = next
        return
      }
      if (next.revision !== order.revision) {
        conflicts.push('task.order')
        return
      }
      order.flight = { ids: order.ids, revision: order.revision, requestId: order.pending }
    })
    if (latest.order?.flight && !await sendOrder(latest.order.flight)) conflicts.push('task.order')
    return conflicts
  }
}
