import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { IDBFactory } from 'fake-indexeddb'
import { createNectellarDatabase } from '../app/data/database.ts'
import { captureDeviceBackup, encryptDeviceBackup, decryptDeviceBackup, prepareDeviceSeed } from '../app/data/sync-backup.ts'

test('full sync on a disposable PostgreSQL database', async () => {
  const db = new PGlite()
  const a = randomUUID()
  const b = randomUUID()
  const outsider = randomUUID()
  try {
    await db.exec(String.raw`
      create role anon nologin;
      create role authenticated nologin;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.jwt() returns jsonb language sql stable as
        'select nullif(current_setting(''request.jwt.claims'', true), '''')::jsonb';
      create function auth.uid() returns uuid language sql stable as
        'select (auth.jwt()->>''sub'')::uuid';
      grant usage on schema auth to anon, authenticated;
    `)
    await db.query('insert into auth.users values ($1), ($2), ($3)', [a, b, outsider])
    const directory = new URL('../supabase/migrations/', import.meta.url)
    for (const file of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
      await db.exec(await readFile(new URL(file, directory), 'utf8'))
    }
    await db.query('insert into nectellar_private.sync_members values ($1), ($2)', [a, b])
    const call = (owner, sql, values, options = {}) => db.transaction(async tx => {
      await tx.exec(options.anon ? 'set local role anon' : 'set local role authenticated')
      await tx.query("select set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({ sub: owner, is_anonymous: options.anonymous ?? false }),
      ])
      return (await tx.query(sql, values)).rows[0].value
    })
    const read = (owner, after = null, options) => call(owner, 'select nectellar_api.sync_read($1) as value', [after], options)
    const write = (owner, operation, payload, id = randomUUID()) => call(owner,
      'select nectellar_api.sync_write($1,$2,$3) as value', [operation, id, JSON.stringify(payload)])
    const code = expected => error => error.code === expected
    await assert.rejects(read(null, null, { anon: true }), code('42501'))
    await assert.rejects(read(a, null, { anonymous: true }), code('PT403'))
    await assert.rejects(read(outsider), code('PT403'))
    await assert.rejects(write(outsider, 'preference.theme', { revision: '0', value: 'dark' }), code('PT403'))
    await assert.rejects(call(a, 'insert into nectellar_private.sync_members values ($1)', [outsider]), code('42501'))
    {
    await db.exec(await readFile(new URL('../docs/hosted-sync-api.review.sql',import.meta.url),'utf8'))
    const recordOwner = randomUUID()
    await db.query('insert into auth.users values ($1)',[recordOwner])
    await db.query('insert into nectellar_private.sync_members(owner_id) values ($1)',[recordOwner])
    const at='2026-12-18T00:00:00.000Z'
    const localTask={id:'phone-task',title:'fixture',memo:'line1\nline2',status:'completed',starred:true,
      due:null,currentCompletionId:'completed-on-phone',createdAt:at,updatedAt:at,deletedAt:null}
    const completion={taskId:localTask.id,id:localTask.currentCompletionId,kind:'completed',from:'open',occurredAt:at,title:localTask.title,starred:true}
    const taskPayload={id:localTask.id,revision:'0',value:{kind:'task',task:localTask,history:[completion]}}
    const requestId=randomUUID()
    const taskSQL='select nectellar_sync_api.sync_write($1,$2,$3) as value'
    await assert.rejects(call(null,taskSQL,['task.record',requestId,JSON.stringify(taskPayload)],{anon:true}),code('42501'))
    await assert.rejects(call(outsider,taskSQL,['task.record',requestId,JSON.stringify(taskPayload)]),code('PT403'))
    assert.deepEqual(await call(recordOwner,taskSQL,['task.record',requestId,JSON.stringify(taskPayload)]),{revision:'1'})
    assert.deepEqual(await write(recordOwner,'task.record',taskPayload,requestId),{revision:'1'})
    await assert.rejects(write(recordOwner,'task.record',taskPayload),code('PT409'))
    const imported=(await read(recordOwner)).data.shredder
    assert.equal(imported.tasks[0].currentCompletionId,completion.id)
    assert.equal(imported.tasks[0].memo,localTask.memo)
    assert.equal(imported.history.length,1)
    const checks = [{ id:'line', title:'Follow up', completed:true }]
    const changed = { ...taskPayload, revision:'1', value:{...taskPayload.value, task:{...localTask, shreds:checks}} }
    await assert.rejects(write(b, 'task.record', changed), code('PT409'))
    await assert.rejects(write(recordOwner, 'task.record', {...changed, value:{...changed.value,
      task:{...localTask, shreds:[...checks, ...checks]}}}), code('23514'))
    await write(recordOwner,'task.record',changed)
    await write(recordOwner,'task.record',{...taskPayload, revision:'2'})
    const kept = (await read(recordOwner)).data.shredder.tasks[0]
    assert.deepEqual(kept.shreds, checks)
    assert.equal(kept.memo, localTask.memo)
    assert.equal(kept.status, localTask.status)
    const event = { id: 'work', title: 'W1900-2300', startDate: '2026-12-01', endDate: '2026-12-01',
      allDay:false, startTime:'19:00', endTime:'23:00', color:'blue', memo:'Keep', createdAt:at, updatedAt:at }
    const shreds = [{ id: 'item', title:'Study', completed:false, startTime:'19:00', endTime:'20:00' }]
    shreds[0].inProgress = true
    const payload = { id:event.id, revision:'0', value:{kind:'orbit',event:{...event,shreds}} }
    await assert.rejects(write(recordOwner,'orbit.record',{...payload, value:{kind:'orbit',event:{...event,
      shreds:[{...shreds[0],completed:true}]}}}),code('23514'))
    await write(recordOwner,'orbit.record',payload)
    await assert.rejects(write(b,'orbit.record',{...payload,revision:'1'}),code('PT409'))
    await write(recordOwner,'orbit.record',{...payload,revision:'1',value:{kind:'orbit',event}})
    const fetched = (await read(recordOwner)).data.orbit.events[0]
    assert.deepEqual(fetched.shreds, shreds)
    assert.equal(fetched.memo, event.memo)
    assert.equal((await read(b)).data.orbit.events.length,0)
    const order = { revision:'0', ids:[localTask.id] }
    const orderId = randomUUID()
    const orderArgs = ['task.order',orderId,JSON.stringify(order)]
    await assert.rejects(call(null,taskSQL,orderArgs,{anon:true}),code('42501'))
    await assert.rejects(call(outsider,taskSQL,orderArgs),code('PT403'))
    await assert.rejects(write(b,'task.order',order),code('PT422'))
    await assert.rejects(write(recordOwner,'task.order',{...order,ids:[localTask.id,localTask.id]}),code('PT422'))
    const beforeOrder = await read(recordOwner)
    assert.deepEqual(await call(recordOwner,taskSQL,orderArgs),{revision:'1'})
    assert.deepEqual(await call(recordOwner,taskSQL,orderArgs),{revision:'1'})
    await assert.rejects(write(recordOwner,'task.order',order),code('PT409'))
    const afterOrder = await read(recordOwner,beforeOrder.cursor)
    assert.deepEqual(afterOrder.data.shredder.order,{revision:'1',ids:[localTask.id]})
    assert.deepEqual(afterOrder.data.shredder.tasks,[kept])
    assert.deepEqual(afterOrder.data.shredder.history,imported.history)
    assert.equal((await read(b)).data.shredder.order,undefined)
    assert.equal((await read(b)).data.shredder.tasks.length,0)
    }
    const empty = await read(a)
    assert.equal(empty.cursor, '0')
    assert.deepEqual(empty.data, {
      orbit: { events: [] }, shredder: { tasks: [], history: [] }, rush: [], language: null, theme: null, weather: null,
    })
    const event = { title: 'Synthetic', startDate: '2026-12-31', endDate: '2027-01-01', allDay: false,
      startTime: '19:05', endTime: '00:00', color: 'green', memo: 'ORBiT note' }
    const schedule = await write(a, 'orbit.create', { event })
    const task = await write(a, 'task.create', { task: { title: 'Synthetic task', memo: 'First\nSecond' } })
    const completed = await write(a, 'task.update', { ...task, task: { status: 'completed' } })
    const first = { id: 'first', name: 'First', url: 'https://example.com', kind: 'link' }
    const second = { id: 'second', name: 'Second', url: 'https://example.com', kind: 'webApp' }
    const order = await write(a, 'rush.replace', { revision: '0', value: [first, second] })
    const language = { revision: '0', value: 'en' }
    const key = randomUUID()
    const response = await write(a, 'preference.language', language, key)
    assert.deepEqual(await write(a, 'preference.language', language, key), response)
    await assert.rejects(write(a, 'preference.language', { ...language, value: 'ja' }, key), code('PT409'))
    await write(a, 'preference.theme', { revision: '0', value: 'dark' })
    const weather = { mode: 'auto', location: { name: 'Synthetic city', latitude: 35, longitude: 139 } }
    await write(a, 'preference.weather', { revision: '0', value: weather })
    const snapshot = await read(a)
    assert.deepEqual(snapshot.data.weather, weather)
    assert.equal(snapshot.data.language, 'en')
    assert.equal(snapshot.data.theme, 'dark')
    assert.equal(snapshot.data.orbit.events[0].memo, event.memo)
    assert.equal(snapshot.data.shredder.tasks[0].memo, 'First\nSecond')
    assert.equal(snapshot.data.shredder.history[0].kind, 'completed')
    assert.deepEqual(await read(a, snapshot.cursor), { ...snapshot, data: {} })
    assert.deepEqual((await read(b)).data, empty.data)
    await assert.rejects(write(b, 'orbit.delete', schedule), code('PT404'))
    await assert.rejects(write(a, 'preference.weather', { revision: snapshot.revisions.weather,
      value: { ...weather, location: { ...weather.location, latitude: 91 } } }), code('23514'))
    assert.deepEqual(await read(a), snapshot)
    await write(a, 'rush.replace', { revision: order.revision, value: [second, first] })
    await assert.rejects(write(a, 'rush.replace', { revision: order.revision, value: [] }), code('PT409'))
    const otherDevice = await read(a, snapshot.cursor)
    assert.deepEqual(Object.keys(otherDevice.data), ['rush'])
    assert.deepEqual(otherDevice.data.rush.map(row => [row.id,row.position]), [['second',0], ['first',1]])
    await write(a, 'rush.replace', { revision: otherDevice.revisions.rush, value: [second] })
    const removed = await read(a)
    await assert.rejects(write(a, 'rush.replace', { revision: removed.revisions.rush, value: [first, second] }), code('PT422'))
    await write(a, 'orbit.delete', schedule)
    await write(a, 'task.update', { ...completed, task: { status: 'inProgress' } })
    const delta = await read(a, removed.cursor)
    assert.equal(delta.data.orbit.events.length, 0)
    assert.equal(delta.data.shredder.history.length, 2)
    assert.deepEqual((await read(b)).data, empty.data)

    const seed = (owner, id, records, preferences) => call(owner,
      'select nectellar_api.sync_seed($1,$2,$3) as value', [id, JSON.stringify(records), JSON.stringify(preferences)])
    const at = '2026-12-05T00:00:00.000Z'
    const backup = {
      orbitEvents: [{ ...event, id: 'existing-orbit-id', createdAt: at, updatedAt: at }],
      shredderTasks: [{
        id: 'existing-task-id', title: 'Retained deleted task', memo: 'Multi\nline',
        status: 'completed', starred: true, due: { date: '2027-01-01', time: null },
        currentCompletionId: 'existing-completion-id', createdAt: at, updatedAt: at, deletedAt: at,
      }],
      shredderHistory: [{
        id: 'existing-completion-id', taskId: 'existing-task-id', kind: 'completed',
        occurredAt: at, from: 'open', title: 'Retained deleted task', starred: true,
      }],
      rushEntries: [{ ...second, position: 0 }],
    }
    const factory = new IDBFactory()
    const local = createNectellarDatabase(factory)
    await local.write(Object.entries(backup).flatMap(([store, rows]) =>
      rows.map(record => ({ kind: 'put', store, record }))))
    const file = await captureDeviceBackup({ label: 'Synthetic iPhone', origin: 'https://example.test', container: 'standalone' },
      factory, { getItem: () => JSON.stringify({ theme: 'dark', weatherMode: weather.mode, weatherLocation: weather.location }) })
    const passphrase = 'synthetic-only-restore-passphrase'
    const restored = await decryptDeviceBackup(await encryptDeviceBackup(file, passphrase), passphrase)
    const { p_export_id: exportId, p_records: records, p_preferences: preferences } = await prepareDeviceSeed(restored)
    assert.deepEqual(records, backup)
    assert.deepEqual(preferences, { theme: 'dark', weather })
    await assert.rejects(seed(b, exportId, records, preferences), code('PT403'))
    await db.query('update nectellar_private.sync_members set can_seed = true where owner_id = $1', [b])
    await assert.rejects(seed(b, exportId, { ...backup, shredderHistory: [] }, {}), code('23503'))
    assert.deepEqual(await read(b), { ...empty, owner: b })
    assert.deepEqual(await seed(b, exportId, records, preferences), {
      counts: { orbitEvents: 1, shredderTasks: 1, shredderHistory: 1, rushEntries: 1 },
    })
    assert.deepEqual(await seed(b, exportId, backup, preferences), await seed(b, exportId, backup, preferences))
    assert.equal((await read(b)).data.shredder.history[0].id, backup.shredderHistory[0].id)
    assert.equal((await read(b)).data.shredder.tasks[0].memo, backup.shredderTasks[0].memo)
    assert.equal((await read(b)).data.shredder.tasks[0].deletedAt, backup.shredderTasks[0].deletedAt)
    assert.equal((await read(b)).data.orbit.events[0].id, backup.orbitEvents[0].id)
    assert.equal((await read(b)).data.rush[0].id, second.id)
    const restoredCloud = (await read(b)).data
    assert.equal(restoredCloud.orbit.events[0].createdAt, at)
    assert.equal(restoredCloud.orbit.events[0].updatedAt, at)
    assert.deepEqual(restoredCloud.shredder.tasks[0].due, backup.shredderTasks[0].due)
    assert.deepEqual(restoredCloud.weather, weather)
    assert.deepEqual(restoredCloud.rush.map(row => [row.id, row.position]), [[second.id, 0]])
    assert.deepEqual(await local.readAll('orbitEvents'), records.orbitEvents)
    await assert.rejects(seed(b, exportId, backup, { theme: 'light' }), code('PT409'))
    await assert.rejects(seed(b, randomUUID(), backup, preferences), code('PT409'))

    const exposed = await db.query(`select proname, prosecdef from pg_proc
      where pronamespace='nectellar_sync_api'::regnamespace order by proname`)
    assert.deepEqual(exposed.rows, [
      { proname: 'sync_read', prosecdef: false }, { proname: 'sync_write', prosecdef: false },
    ])
    const hostedRead = (owner, options) => call(owner, 'select nectellar_sync_api.sync_read() as value', [], options)
    const hostedWrite = (owner, operation, payload) => call(owner,
      'select nectellar_sync_api.sync_write($1,$2,$3) as value', [operation, randomUUID(), JSON.stringify(payload)])
    await assert.rejects(hostedRead(null, { anon: true }), code('42501'))
    await assert.rejects(hostedRead(outsider), code('PT403'))
    await assert.rejects(hostedWrite(outsider, 'preference.theme', { revision: '0', value: 'light' }), code('PT403'))
    await assert.rejects(hostedWrite(b, 'orbit.delete', { ...schedule, revision: '1' }), code('PT404'))
    const allowedSnapshot = await hostedRead(a)
    await hostedWrite(a, 'preference.theme', { revision: allowedSnapshot.revisions.theme, value: 'light' })
    assert.equal((await hostedRead(a)).data.theme, 'light')
    assert.equal((await hostedRead(b)).data.theme, 'dark')
  } finally {
    await db.close()
  }
})
