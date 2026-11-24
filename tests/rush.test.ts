import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createNectellarDatabase } from '../app/data/database.ts'
import type { RushEntry } from '../app/data/models.ts'
import { createRushRepository, RushConflict, RushInputError } from '../app/data/rush.ts'
import { normalizeRushUrl, selectRushEntries } from '../app/utils/rush.ts'
import { fetchRushIcon } from '../app/utils/rush-metadata.ts'

const input = { url: 'example.com', name: 'App', iconUrl: '', description: 'Description' }
const now = () => new Date('2026-11-23T04:00:00Z')

test('bare domains use HTTPS and unsafe schemes and credentials are rejected', () => {
  assert.equal(normalizeRushUrl(' example.com/a '), 'https://example.com/a')
  assert.equal(normalizeRushUrl('http://localhost:3000/'), 'http://localhost:3000/')
  assert.equal(normalizeRushUrl('https://example.com/?id=one#launch'), 'https://example.com/?id=one#launch')
  for (const value of ['javascript:alert(1)', 'data:text/html,hello', 'file:///test', 'vscode://path',
    'https://user:pass@example.com', 'user@example.com', 'https://example.com\\evil', '//example.com', 'words only']) {
    assert.equal(normalizeRushUrl(value), undefined)
  }
})

test('existing records survive edits and deletion; new records append with timestamps', async () => {
  const factory = new IDBFactory()
  const db = createNectellarDatabase(factory)
  const repository = createRushRepository(db, () => 'new', now)
  const legacy: RushEntry = { id: 'old', name: 'Legacy', kind: 'desktopTool', url: 'https://example.org/', position: 0 }
  await db.write([{ store: 'rushEntries', kind: 'put', record: legacy }])
  await repository.add(input)
  const [old, recent] = await createRushRepository(createNectellarDatabase(factory)).list()
  assert.deepEqual(old, legacy)
  assert.equal(recent?.createdAt, now().toISOString())
  assert.equal(recent?.updatedAt, now().toISOString())
  assert.equal(recent?.position, 1)
  await repository.update(recent!, { ...input, url: 'new.example.com', name: 'Edited', iconUrl: 'new.example.com/icon.png' })
  const changed = (await repository.list())[1]!
  assert.equal(changed.iconUrl, 'https://new.example.com/icon.png')
  assert.equal(changed.createdAt, recent?.createdAt)
  assert.ok(changed.updatedAt! > recent!.updatedAt!)
  await assert.rejects(repository.remove(recent!), RushConflict)
  await repository.remove(legacy)
  assert.deepEqual((await repository.list()).map(entry => [entry.id, entry.name, entry.position]), [['new', 'Edited', 0]])
})

test('a saved reorder can include more than twelve entries and protects concurrent order', async () => {
  const factory = new IDBFactory()
  const database = createNectellarDatabase(factory)
  let index = 0
  const repository = createRushRepository(database, () => 'id-' + index++, now)
  for (let i = 0; i < 15; i++) await repository.add({ ...input, name: 'App ' + i })
  const before = (await repository.list()).map(entry => entry.id)
  const after = [before.at(-1)!, ...before.slice(0, -1)]
  await repository.reorder(before, after)
  const saved = await createRushRepository(createNectellarDatabase(factory)).list()
  assert.deepEqual(saved.map(entry => entry.id), after)
  assert.deepEqual(selectRushEntries(saved, 'APP 14').map(entry => entry.id), ['id-14'])
  await assert.rejects(repository.reorder(before, [...before].reverse()), RushConflict)
  await assert.rejects(repository.reorder(after, [...after.slice(1), after[1]!]), RushConflict)
})

test('invalid input and a failed delete/reindex leave previous records intact', async () => {
  const database = createNectellarDatabase(new IDBFactory())
  let id = 0
  const repository = createRushRepository(database, () => 'id-' + id++, now)
  await assert.rejects(repository.add({ ...input, iconUrl: 'javascript:alert(1)' }), RushInputError)
  await assert.rejects(repository.add({ ...input, name: '   ' }), RushInputError)
  await repository.add(input)
  await repository.add(input)
  const saved = await repository.list()
  const faulty = createRushRepository({
    readAll: database.readAll,
    mutateRushEntries: operation => database.mutateRushEntries(entries => {
      const result = operation(entries)
      return { ...result, puts: [...result.puts, {} as RushEntry] }
    }),
  })
  await assert.rejects(faulty.remove(saved[0]!), { name: 'DataError' })
  assert.deepEqual(await repository.list(), saved)
})

test('anonymous icon fetch omits credentials, referrer, query and redirects; nonimages are rejected', async context => {
  const mock = context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://example.com/icon')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.referrerPolicy, 'no-referrer')
    assert.equal(init.redirect, 'error')
    assert.equal(init.mode, 'cors')
    return new Response('not an image', { headers: { 'content-type': 'text/html' } })
  })
  assert.equal(await fetchRushIcon('https://example.com/icon?token=test#x', new AbortController().signal), undefined)
  assert.equal(mock.mock.callCount(), 1)
})
