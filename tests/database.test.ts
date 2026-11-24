import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createNectellarDatabase } from '../app/data/database.ts'
import type { OrbitEvent, RushEntry, ShredderHistoryEvent, ShredderTask } from '../app/data/models.ts'

const timestamp = '2026-11-23T00:00:00.000Z'

test('a new database has four empty stores', async () => {
  const database = createNectellarDatabase(new IDBFactory())
  assert.deepEqual(await database.readAll('orbitEvents'), [])
  assert.deepEqual(await database.readAll('shredderTasks'), [])
  assert.deepEqual(await database.readAll('shredderHistory'), [])
  assert.deepEqual(await database.readAll('rushEntries'), [])
})

test('events, tasks, history and Rush positions survive a new connection', async () => {
  const factory = new IDBFactory()
  const database = createNectellarDatabase(factory)
  const event: OrbitEvent = {
    id: 'event',
    title: 'Test event',
    startDate: '2026-11-23',
    endDate: '2026-11-24',
    allDay: true,
    startTime: null,
    endTime: null,
    color: 'green',
    memo: '',
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  const task: ShredderTask = {
    id: 'task',
    title: 'Test task',
    status: 'completed',
    currentCompletionId: 'history',
    starred: true,
    due: { date: '2026-11-23', time: null },
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
  }
  const completed: ShredderHistoryEvent = {
    id: 'history',
    taskId: task.id,
    occurredAt: timestamp,
    kind: 'completed',
    from: 'inProgress',
    title: task.title,
    starred: true,
  }
  const entry: RushEntry = {
    id: 'link',
    name: 'Test link',
    url: 'https://example.com',
    kind: 'link',
    position: 12,
  }

  await database.write([
    { store: 'orbitEvents', kind: 'put', record: event },
    { store: 'shredderTasks', kind: 'put', record: task },
    { store: 'shredderHistory', kind: 'put', record: completed },
    { store: 'rushEntries', kind: 'put', record: entry },
  ])

  const reopened = createNectellarDatabase(factory)
  assert.deepEqual(await reopened.readAll('orbitEvents'), [event])
  assert.deepEqual(await reopened.readAll('shredderTasks'), [task])
  assert.deepEqual(await reopened.readAll('shredderHistory'), [completed])
  assert.deepEqual(await reopened.readAll('rushEntries'), [entry])
  await reopened.write([{ store: 'rushEntries', kind: 'delete', id: entry.id }])
  assert.deepEqual(await database.readAll('rushEntries'), [])
})

test('a failed write batch leaves every store unchanged', async () => {
  const database = createNectellarDatabase(new IDBFactory())
  const entry: RushEntry = { id: 'link', name: 'Test link', url: 'https://example.com', kind: 'link', position: 0 }
  await assert.rejects(database.write([
    { store: 'rushEntries', kind: 'put', record: entry },
    { store: 'orbitEvents', kind: 'put', record: {} as OrbitEvent },
  ]), { name: 'DataError' })
  assert.deepEqual(await database.readAll('rushEntries'), [])
  assert.deepEqual(await database.readAll('orbitEvents'), [])
})
