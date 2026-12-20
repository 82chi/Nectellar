import type { OrbitEvent, ShredderTask, ShredderHistoryEvent } from './models'
import { reconcileRecord } from './workspace-reconcile.ts'
import type { WorkspaceRecord } from './workspace-reconcile.ts'
import { createSyncStore, SyncRequestError } from './sync.ts'

export type DeviceRecords = { events: OrbitEvent[]; tasks: ShredderTask[]; history: ShredderHistoryEvent[] }
type Records = Record<string, WorkspaceRecord | null>
export type ServerRecord = { value: WorkspaceRecord | null; revision: string }
type Write = { key:string; revision:string; value:WorkspaceRecord|null; requestId:string }
type State = {
  flight?: Write
  initialized?: boolean
  local: Records
  base: Records
  edits: Record<string, string>
  conflicts: string[]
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
    read: () => Promise<Record<string, ServerRecord>>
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
  return {
    disconnect() { active = false },
    async list() {
      const state = await access()
      const result:DeviceRecords = {events:[],tasks:[],history:[]}
      for (const row of Object.values(state.local)) {
        if (row?.kind === 'orbit') result.events.push(row.event)
        if (row?.kind === 'task') { result.tasks.push(row.task); result.history.push(...row.history) }
      }
      return result
    },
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
      if (s.edits[op.key] === op.requestId) delete s.edits[op.key]
    })
    return true
  }

  async function synchronize() {
    const interrupted = (await access()).flight
    if (interrupted) await deliver(interrupted)
    const remote = await transport.read()
    check()
    const plan: Write[] = []
    const state = await access(s => {
      const conflicts:string[] = []
      for (const key of new Set([...Object.keys(s.local), ...Object.keys(remote), ...Object.keys(s.base)])) {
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
      s.conflicts = conflicts
    })
    const conflicts = [...state.conflicts]
    for (const op of plan) {
      const saved = await access(s => {
        if (!s.flight && s.edits[op.key]===op.requestId) s.flight=op
      })
      if (saved.flight?.requestId===op.requestId && !await deliver(op)) conflicts.push(op.key)
    }
    return conflicts
  }
}
