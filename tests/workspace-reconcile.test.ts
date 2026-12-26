import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createRecordWorkspace } from '../app/data/workspace-records.ts'
import { reconcileRecord } from '../app/data/workspace-reconcile.ts'
import type { WorkspaceRecord } from '../app/data/workspace-reconcile.ts'

const record = (memo: string): WorkspaceRecord => ({kind:'orbit', event:{
  id:'test-event',title:'Fixture',startDate:'2026-12-18',endDate:'2026-12-18',
  allDay:true,startTime:null,endTime:null,color:'blue',memo,
  createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z',
}})
const idle = {edited:false,deleted:false}
const edit = {edited:true,deleted:false}
test('untracked local records and overlapping edits survive initial cloud reconciliation',()=>{
  assert.equal(reconcileRecord(undefined,record('local'),null,idle),'push')
  assert.equal(reconcileRecord(record('old'),record('local'),record('remote'),edit),'conflict')
  assert.equal(reconcileRecord(undefined,null,record('remote'),idle),'pull')
  assert.equal(reconcileRecord(null,record('new'),null,edit),'push')
})
test('missing rows do not imply a requested delete. A lost reply for the same content converges',()=>{
  assert.equal(reconcileRecord(record('old'),null,record('old'),idle),'conflict')
  assert.equal(reconcileRecord(record('old'),null,record('old'),{edited:true,deleted:true}),'push')
  assert.equal(reconcileRecord(record('old'),record('new'),record('new'),edit),'keep')
  assert.equal(reconcileRecord(record('old'),record('old'),record('new'),idle),'pull')
})

test('an old task snapshot cannot undo an acknowledged memo or clear a later edit', async () => {
  const task = {
    id: 'task', title: 'Fixture', status: 'open' as const, starred: false, due: null,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    deletedAt: null, currentCompletionId: null, memo: 'old',
  }
  const initial = { tasks: [task], events: [], history: [] }
  const key = 'task:task'
  const old = { kind: 'task' as const, task, history: [] }
  const workspace = createRecordWorkspace('00000000-0000-4000-8000-000000000001', new IDBFactory(),
    async () => ({ local: initial, baseline: initial }), {
      read: async () => ({ rows: { [key]: { value: old, revision: '1' } } }),
      put: async () => {},
    })
  const editMemo = (memo: string) => workspace.mutate(() => ({ [key]: { ...old, task: { ...task, memo } } }))
  await editMemo('first')
  await workspace.sync()
  await workspace.sync()
  assert.equal((await workspace.list()).tasks[0]?.memo, 'first')
  await editMemo('last')
  await workspace.sync()
  const state = await workspace.list()
  assert.equal(state.tasks[0]?.memo, 'last')
  assert.deepEqual(state.pendingTaskIds, [task.id])
})
