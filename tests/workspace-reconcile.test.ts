import assert from 'node:assert/strict'
import { test } from 'node:test'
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
