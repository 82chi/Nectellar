import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createNectellarDatabase } from '../app/data/database.ts'
import type { ShredderTask } from '../app/data/models.ts'
import { createShredderRepository, TaskConflict, TaskValidationError } from '../app/data/shredder.ts'
import { activeTasks, completedByDate, isTaskOverdue, taskRows } from '../app/utils/shredder.ts'

const start = '2026-11-23T00:00:00.000Z'

function fixture() {
  const factory = new IDBFactory()
  let timestamp = Date.parse(start)
  let id = 0
  const clock = () => new Date(timestamp)
  return {
    advance(ms: number) { timestamp += ms },
    connect(idFactory = () => 'test-' + ++id) {
      return createShredderRepository(createNectellarDatabase(factory), idFactory, clock)
    },
    time: () => timestamp,
  }
}

function task(id: string, starred = false, due: ShredderTask['due'] = null): ShredderTask {
  return { id, title: id, status: 'open', starred, due, createdAt: start, updatedAt: start, deletedAt: null, currentCompletionId: null }
}

test('Star, dated/undated, time and stable ties determine ordering independent of expiry', () => {
  const due = (date: string, time: string | null = null) => ({ date, time })
  const tasks = [
    task('z', false, due('2026-11-22')), task('b', true, due('2026-11-28')), task('d', true),
    task('c', true, due('2026-11-28', '11:00')), task('a', true, due('2026-11-28', '11:00')), task('undated'),
  ]
  assert.deepEqual(activeTasks(tasks).map(entry => entry.id), ['a', 'c', 'b', 'd', 'z', 'undated'])
  assert.deepEqual(taskRows(tasks, [], '  Ｃ ', Date.parse(start)).map(entry => entry.id), ['c'])
})

test('date-only and timed deadlines become overdue at their Tokyo boundaries', () => {
  const day = task('day', false, { date: '2026-11-23', time: null })
  const timed = task('timed', false, { date: '2026-11-23', time: '09:00' })
  assert.equal(isTaskOverdue(day, Date.parse('2026-11-23T14:59:59.999Z')), false)
  assert.equal(isTaskOverdue(day, Date.parse('2026-11-23T15:00:00.000Z')), true)
  assert.equal(isTaskOverdue(timed, Date.parse(start)), false)
  assert.equal(isTaskOverdue(timed, Date.parse(start) + 1), true)
  assert.equal(isTaskOverdue({ ...timed, status: 'completed' }, Date.parse(start) + 1), false)
})

test('invalid task fields are rejected and valid edits survive a fresh connection', async () => {
  const { connect } = fixture()
  const repo = connect()
  await assert.rejects(repo.add('  ', null), TaskValidationError)
  await assert.rejects(repo.add('bad date', { date: '2026-02-29', time: null }), TaskValidationError)
  await assert.rejects(repo.add('bad time', { date: '2026-11-23', time: '24:00' }), TaskValidationError)
  await repo.add(' original ', { date: '2026-11-23', time: '09:00' })
  const entry = (await connect().list()).tasks[0]!
  assert.equal(entry.title, 'original')
  assert.equal(entry.status, 'open')
  await repo.update(entry, { ...entry, title: 'edited', starred: true, status: 'inProgress' })
  const edited = (await connect().list()).tasks[0]!
  assert.deepEqual([edited.title, edited.starred, edited.status, edited.due], [
    'edited', true, 'inProgress', { date: '2026-11-23', time: '09:00' },
  ])
})

test('completion stays visible for three seconds across connections and undo restores the previous state', async () => {
  const f = fixture()
  const repo = f.connect()
  await repo.add('task', null)
  let entry = (await repo.list()).tasks[0]!
  await repo.update(entry, { ...entry, status: 'inProgress' })
  f.advance(20)
  entry = (await repo.list()).tasks[0]!
  await repo.update(entry, { ...entry, status: 'completed' })
  let snapshot = await f.connect().list()
  assert.equal(snapshot.tasks[0]?.currentCompletionId, snapshot.history[0]?.id)
  assert.equal(taskRows(snapshot.tasks, snapshot.history, '', f.time()).length, 1)
  assert.equal(taskRows(snapshot.tasks, snapshot.history, '', f.time() + 3000).length, 0)
  f.advance(1000)
  await f.connect().undo(snapshot.tasks[0]!)
  snapshot = await repo.list()
  assert.equal(snapshot.tasks[0]?.status, 'inProgress')
  assert.equal(snapshot.tasks[0]?.currentCompletionId, null)
  assert.deepEqual(snapshot.history, [])
})

test('reopen and re-completion retain dated snapshots, including after task deletion', async () => {
  const f = fixture()
  const repo = f.connect()
  await repo.add('original', null)
  const getTask = async () => (await repo.list()).tasks[0]!
  await repo.update(await getTask(), { ...await getTask(), status: 'completed' })
  f.advance(3001)
  await assert.rejects(repo.undo(await getTask()), TaskConflict)
  await repo.update(await getTask(), { ...await getTask(), status: 'open', title: 'renamed' })
  f.advance(15 * 60 * 60 * 1000)
  await repo.update(await getTask(), { ...await getTask(), status: 'completed' })
  await repo.remove(await getTask())
  const snapshot = await f.connect().list()
  assert.deepEqual(activeTasks(snapshot.tasks), [])
  assert.ok(snapshot.tasks[0]?.deletedAt)
  assert.equal(snapshot.history.filter(event => event.kind === 'reopened').length, 1)
  assert.deepEqual([...completedByDate(snapshot.history)].map(([date, events]) => [date, events.map(event => event.title)]), [
    ['2026-11-24', ['renamed']], ['2026-11-23', ['original']],
  ])
})

test('history-write failure rolls back task status, and stale concurrent updates are rejected', async () => {
  const f = fixture()
  const repo = f.connect()
  await repo.add('first', null)
  await repo.add('second', null)
  const first = (await repo.list()).tasks[0]!
  await repo.update(first, { ...first, status: 'completed' })
  const { tasks, history } = await repo.list()
  const second = tasks[1]!
  const colliding = f.connect(() => history[0]!.id)
  await assert.rejects(colliding.update(second, { ...second, status: 'completed' }), { name: 'ConstraintError' })
  assert.deepEqual(await repo.list(), { tasks, history })

  const result = await Promise.allSettled([
    repo.update(second, { ...second, title: 'first edit' }),
    f.connect().update(second, { ...second, starred: true }),
  ])
  assert.equal(result.filter(outcome => outcome.status === 'fulfilled').length, 1)
  const failed = result.find(outcome => outcome.status === 'rejected')
  assert.ok(failed?.reason instanceof TaskConflict)
})

test('optional memo round-trips without replacing legacy fields or being cleared by list actions', async () => {
  const f = fixture()
  const repo = f.connect()
  await repo.add('Legacy title', { date: '2026-11-28', time: '09:00' })
  const read = async () => (await f.connect().list()).tasks[0]!
  const old = await read()
  assert.equal(old.memo, undefined)
  const memo = '  1行目\n\n2行目  '
  await assert.rejects(repo.update(old, { ...old, memo: null as unknown as string }), TaskValidationError)
  await repo.update(old, { ...old, memo })
  let saved = await read()
  assert.deepEqual({ ...saved, updatedAt: old.updatedAt }, { ...old, memo })

  // List and history actions pass legacy inputs without memo.
  const { title, starred, due } = saved
  await repo.update(saved, { title, starred: !starred, due, status: 'inProgress' })
  saved = await read()
  await repo.update(saved, { title, starred: saved.starred, due, status: 'completed' })
  await repo.undo(await read())
  saved = await read()
  assert.equal(saved.memo, memo)
  assert.equal(saved.status, 'inProgress')
  assert.deepEqual((await repo.list()).history, [])
  await repo.update(saved, { ...saved, status: 'completed' })
  saved = await read()
  await repo.update(saved, { title, starred: saved.starred, due, status: 'open' })
  saved = await read()
  assert.equal(saved.memo, memo)
  assert.deepEqual((await repo.list()).history.map(event => event.kind), ['completed', 'reopened'])

  await repo.update(saved, { ...saved, memo: '' })
  const cleared = await read()
  assert.equal(cleared.memo, '')
  assert.equal(cleared.id, old.id)
  assert.deepEqual(cleared.due, old.due)
  assert.equal(cleared.title, old.title)
})

test('manual task order persists across reconnect, keeps filtered rows in place and rejects stale moves', async () => {
  const f = fixture()
  const repo = f.connect()
  for (const name of ['A', 'B', 'C', 'D']) await repo.add(name, null)
  const original = await repo.list()
  const ids = activeTasks(original.tasks).map(row => row.id)
  await repo.reorder([ids[0]!, ids[2]!], [ids[2]!, ids[0]!])
  const fresh = await f.connect().list()
  assert.deepEqual(activeTasks(fresh.tasks).map(row => row.title), ['C','B','A','D'])
  assert.deepEqual(fresh.history, original.history)
  assert.deepEqual(fresh.tasks.map(row => row.updatedAt), original.tasks.map(row => row.updatedAt))
  await assert.rejects(repo.reorder(ids, [...ids].reverse()), TaskConflict)
})

test('dated tasks sort by distance from today, retain ties and cannot be dragged', async () => {
  const f = fixture()
  const repo = f.connect()
  for (const date of ['2026-11-29', '2026-11-23', '2026-11-22', '2026-11-23', null]) {
    await repo.add(String(date), date ? { date, time: null } : null)
  }
  const { tasks } = await repo.list()
  const ids = taskRows(tasks, [], '', f.time()).map(row => row.id)
  assert.deepEqual(ids, ['test-2','test-4','test-3','test-1','test-5'])
  await assert.rejects(repo.reorder(ids, [...ids].reverse()), TaskConflict)
})
