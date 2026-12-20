import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createRecordWorkspace } from '../app/data/workspace-records.ts'
import type { DeviceRecords, ServerRecord } from '../app/data/workspace-records.ts'
import type { WorkspaceRecord } from '../app/data/workspace-reconcile.ts'

test('synthetic PC and phone retain offline edits, task memo and completion history', async () => {
  const owner=crypto.randomUUID(), phoneDB=new IDBFactory(), pcDB=new IDBFactory()
  const empty:DeviceRecords={events:[],tasks:[],history:[]}
  const seed=async()=>({local:empty,baseline:empty})
  const rows:Record<string,ServerRecord>={}
  let online=false,writes=0
  const transport={
    read:async()=>{if(!online) throw Error('offline');return structuredClone(rows)},
    put:async(key:string,revision:string,value:WorkspaceRecord|null)=>{
      assert.equal(revision,rows[key]?.revision ?? '0')
      rows[key]={value:structuredClone(value),revision:String(++writes)}
    },
  }
  let phone=createRecordWorkspace(owner,phoneDB,seed,transport)
  const pc=createRecordWorkspace(owner,pcDB,seed,transport)
  const at='2026-12-18T00:00:00Z'
  const task:WorkspaceRecord={kind:'task',task:{id:'t',title:'test',memo:'first\nsecond',status:'completed',
    starred:false,due:null,currentCompletionId:'h',createdAt:at,updatedAt:at,deletedAt:null},
    history:[{id:'h',taskId:'t',kind:'completed',from:'open',occurredAt:at,title:'test',starred:false}]}
  await phone.mutate(()=>({'task:t':task}))
  await assert.rejects(phone.sync(),/offline/)
  phone.disconnect()
  phone=createRecordWorkspace(owner,phoneDB,seed,transport)
  assert.deepEqual((await phone.list()).history,task.history)
  online=true
  await phone.sync();await pc.sync()
  assert.deepEqual(await pc.list(),await phone.list())
  const reopened:WorkspaceRecord={kind:'task',task:{...task.task,status:'open',currentCompletionId:null},history:[...task.history,
    {id:'r',kind:'reopened',completionId:'h',taskId:'t',to:'open',occurredAt:at}]}
  await pc.mutate(()=>({'task:t':reopened}))
  await pc.sync();await phone.sync()
  assert.deepEqual((await phone.list()).history,reopened.history)
  assert.equal(writes,2)
})

test('lost committed response followed by a new local edit replays its immutable operation', async () => {
  const owner=crypto.randomUUID(), factory=new IDBFactory()
  const empty:DeviceRecords={events:[],tasks:[],history:[]}
  const seed=async()=>({local:empty,baseline:empty})
  let row:ServerRecord|undefined
  const receipts=new Set<string>()
  let lose=true
  const transport={
    read:async():Promise<Record<string,ServerRecord>>=>row?{'orbit:e':structuredClone(row)}:{},
    put:async(_key:string,revision:string,value:WorkspaceRecord|null,requestId:string)=>{
      if(receipts.has(requestId)) return
      assert.equal(revision,row?.revision??'0')
      receipts.add(requestId)
      row={value,revision:String(receipts.size)}
      if(lose){lose=false;throw new Error('lost response')}
    },
  }
  const at='2026-12-18T00:00:00.000Z'
  const event={id:'e',title:'fixture',startDate:'2026-12-18',endDate:'2026-12-18',allDay:true,
    startTime:null,endTime:null,color:'blue' as const,memo:'first',createdAt:at,updatedAt:at}
  let device=createRecordWorkspace(owner,factory,seed,transport)
  await device.mutate(()=>({'orbit:e':{kind:'orbit',event}}))
  await assert.rejects(device.sync(),/lost response/)
  await device.mutate(()=>({'orbit:e':{kind:'orbit',event:{...event,memo:'second'}}}))
  device.disconnect()
  device=createRecordWorkspace(owner,factory,seed,transport)
  assert.deepEqual(await device.sync(),[])
  assert.equal(receipts.size,2)
  assert.equal((row?.value as Extract<WorkspaceRecord,{kind:'orbit'}>).event.memo,'second')
})
