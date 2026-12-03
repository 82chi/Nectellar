import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const files = ['20261129000100_cloud_schema.sql', '20261129000200_cloud_api.sql', '20261203000100_shredder_memo.sql']
const a = '00000000-0000-4000-8000-000000000001'
const b = '00000000-0000-4000-8000-000000000002'
const event = {
  title: 'Night shift', startDate: '2026-12-31', endDate: '2027-01-01', allDay: false,
  startTime: '17:05', endTime: '10:30', color: 'green', memo: 'Retained note',
}
const denied = code => error => error.code === code

test('cloud migrations on local PostgreSQL with simulated Auth claims', async t => {
  const db = new PGlite()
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
    await db.query('insert into auth.users values ($1),($2)', [a, b])
    const migrations = await Promise.all(files.map(file => readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8')))
    await db.exec(migrations[0])
    await db.exec(migrations[1])
    const as = (user, operation, options = {}) => db.transaction(async tx => {
      await tx.exec(options.role === 'anon' ? 'set local role anon' : 'set local role authenticated')
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, is_anonymous: options.anonymous ?? false })])
      return operation(tx)
    })
    const read = (user, resource, options) => as(user, async tx =>
      (await tx.query('select nectellar_api.cloud_read($1) as result', [resource])).rows[0].result, options)
    const mutate = (user, action, body, id = randomUUID()) => as(user, async tx =>
      (await tx.query('select nectellar_api.cloud_mutate($1,$2,$3) as result', [action, id, JSON.stringify(body)])).rows[0].result)

    await t.test('additive memo migration preserves existing rows and receipts', async () => {
      const requestId = randomUUID()
      const input = { task: { title: 'Before memo' } }
      const record = await mutate(a, 'task.create', input, requestId)
      const completed = await mutate(a, 'task.update', { ...record, task: { status: 'completed' } })
      await mutate(a, 'task.delete', completed)
      const before = await read(a, 'shredder')
      await db.exec(migrations[2])
      assert.deepEqual(await read(a, 'shredder'), { tasks: [{ ...before.tasks[0], memo: '' }], history: before.history })
      assert.deepEqual(await mutate(a, 'task.create', input, requestId), record)
    })

    await t.test('least privilege, forced RLS, and unauthenticated or anonymous denial', async () => {
      const flags = await db.query("select relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'nectellar_private'::regnamespace and relkind = 'r'")
      assert.equal(flags.rows.length, 5)
      assert.ok(flags.rows.every(row => row.relrowsecurity && row.relforcerowsecurity))
      const definer = await db.query("select count(*)::int as n from pg_proc where pronamespace in ('nectellar_private'::regnamespace,'nectellar_api'::regnamespace) and prosecdef")
      assert.equal(definer.rows[0].n, 0)
      await assert.rejects(read(null, 'orbit', { role: 'anon' }), denied('42501'))
      await assert.rejects(read(null, 'orbit'), denied('PT401'))
      await assert.rejects(read(a, 'orbit', { anonymous: true }), denied('PT403'))
      await assert.rejects(as(a, tx => tx.query('delete from nectellar_private.orbit_events')), denied('42501'))
      await assert.rejects(as(a, tx => tx.query('update nectellar_private.orbit_events set owner_id=$1', [b])), denied('42501'))
    })

    await t.test('ORBiT round-trip, owners, replay, revisions, duplication rollback and soft delete', async () => {
      const key = randomUUID()
      const record = await mutate(a, 'orbit.create', { event }, key)
      assert.deepEqual(await mutate(a, 'orbit.create', { event }, key), record)
      await assert.rejects(mutate(a, 'orbit.create', { event: { ...event, memo: 'different' } }, key), denied('PT409'))
      await assert.rejects(mutate(a, 'orbit.create', { event, owner_id: b }), denied('PT422'))
      await assert.rejects(mutate(a, 'orbit.create', { event: { ...event, endTime: '24:00' } }), denied('PT422'))
      assert.deepEqual(await read(b, 'orbit'), { events: [] })
      await assert.rejects(mutate(b, 'orbit.delete', record), denied('PT404'))
      const initial = (await read(a, 'orbit')).events
      assert.equal(initial.length, 1)
      const { createdAt, updatedAt, ...fields } = initial[0]
      assert.deepEqual(fields, { ...record, ...event })
      assert.match(createdAt, /T\d\d:\d\d:\d\d\.\d{3}Z$/)
      assert.equal(createdAt, updatedAt)
      const edit = await mutate(a, 'orbit.update', { ...record, event: { ...event, color: 'orange' } })
      assert.equal(edit.revision, '2')
      await assert.rejects(mutate(a, 'orbit.update', { ...record, event }), denied('PT409'))

      const duplicateKey = randomUUID()
      const before = await read(a, 'orbit')
      await assert.rejects(mutate(a, 'orbit.duplicate', { ...edit, dates: ['2027-02-01','9999-12-31'] }, duplicateKey), denied('23514'))
      assert.deepEqual(await read(a, 'orbit'), before)
      const copy = await mutate(a, 'orbit.duplicate', { ...edit, dates: ['2027-02-01','2027-02-01','2027-02-03'] }, duplicateKey)
      assert.equal(copy.copies.length, 2)
      const secondDay = (await read(a, 'orbit')).events.find(item => item.id === copy.copies[0].id)
      assert.equal(secondDay.endDate, '2027-02-02')
      assert.equal(secondDay.memo, event.memo)
      assert.equal(secondDay.color, 'orange')
      assert.equal(secondDay.startTime, '17:05')
      await mutate(a, 'orbit.delete', edit)
      assert.equal((await read(a, 'orbit')).events.length, 2)
      await assert.rejects(mutate(a, 'orbit.update', { ...edit, event }), denied('PT404'))
    })

    await t.test('Shredder completion, reopen, undo, deadlines, owner isolation and cross-task constraints', async () => {
      const open = await mutate(a, 'task.create', { task: { title: 'Open', memo: 'A\n\nB' } })
      const other = await mutate(b, 'task.create', { task: { title: 'Private' } })
      const task = await mutate(a, 'task.update', { ...open, task: {
        title: 'Edited', starred: true, status: 'inProgress', due: { date: '2027-01-01', time: '06:10' },
      } })
      await assert.rejects(mutate(b, 'task.update', { ...task, task: { starred: false } }), denied('PT404'))
      await assert.rejects(mutate(a, 'task.update', { ...task, task: { due: { date: null, time: '10:00' } } }), denied('PT422'))
      await assert.rejects(mutate(a, 'task.update', { ...task, task: { memo: null } }), denied('PT422'))
      const completed = await mutate(a, 'task.update', { ...task, task: { status: 'completed' } })
      const snapshot = await read(a, 'shredder')
      assert.equal(snapshot.history[0].from, 'inProgress')
      assert.equal(snapshot.history[0].title, 'Edited')
      assert.equal(snapshot.history[0].starred, true)
      assert.equal(snapshot.tasks.find(item => item.id === task.id).currentCompletionId, snapshot.history[0].id)
      assert.equal(snapshot.tasks.find(item => item.id === task.id).memo, 'A\n\nB')
      assert.deepEqual(snapshot.tasks.find(item => item.id === task.id).due, { date: '2027-01-01', time: '06:10' })
      const undone = await mutate(a, 'task.undo', completed)
      const active = (await read(a, 'shredder')).tasks.find(item => item.id === task.id)
      assert.equal(active.status, 'inProgress')
      assert.equal(active.memo, 'A\n\nB')
      assert.equal((await read(a, 'shredder')).history.some(item => item.taskId === task.id), false)
      await assert.rejects(mutate(a, 'task.undo', undone), denied('PT409'))

      const again = await mutate(a, 'task.update', { ...undone, task: { status: 'completed' } })
      const reopened = await mutate(a, 'task.update', { ...again, task: { status: 'open', due: null, memo: '' } })
      await mutate(a, 'task.delete', reopened)
      const archive = await read(a, 'shredder')
      assert.deepEqual(archive.history.filter(item => item.taskId === task.id).map(item => item.kind).sort(), ['completed', 'reopened'])
      assert.equal(archive.history.find(item => item.kind === 'reopened').completionId, archive.history.find(item => item.taskId === task.id && item.kind === 'completed').id)
      assert.ok(archive.tasks.find(item => item.id === task.id).deletedAt)
      assert.equal(archive.tasks.find(item => item.id === task.id).due, null)
      assert.equal(archive.tasks.find(item => item.id === task.id).memo, '')
      assert.equal((await read(b, 'shredder')).tasks[0].title, 'Private')

      await assert.rejects(as(b, tx => tx.query(
        "insert into nectellar_private.shredder_history(task_id,kind,to_status,completion_id) values ($1,'reopened','open',$2)",
        [other.id, archive.history.find(item => item.taskId === task.id && item.kind === 'completed').id],
      )), denied('23503'))
      const ownOther = await mutate(a, 'task.create', { task: { title: 'Another' } })
      await assert.rejects(as(a, tx => tx.query(
        "update nectellar_private.shredder_tasks set status='completed', current_completion_id=$1 where id=$2",
        [archive.history.find(item => item.taskId === task.id && item.kind === 'completed').id, ownOther.id],
      )), denied('23503'))
    })

    await t.test('accidental replay fails without resetting existing contents', async () => {
      const before = await read(a, 'shredder')
      await assert.rejects(db.exec(migrations[0]), denied('42P06'))
      await db.exec('rollback')
      assert.deepEqual(await read(a, 'shredder'), before)
    })
  } finally {
    await db.close()
  }
})
