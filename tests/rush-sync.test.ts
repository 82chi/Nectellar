import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { createSyncStore } from '../app/data/sync.ts'
import type { SyncState, SyncSnapshot } from '../app/data/sync.ts'
import type { RushEntry } from '../app/data/models'
import { createRushSync, mergeRush } from '../app/data/rush-sync.ts'

const owner = crypto.randomUUID()
const row = (id: string, position = 0): RushEntry => ({ id, name: id, url: 'https://example.test/' + id, kind: 'link', position })
function snapshot(rows: RushEntry[], cursor: string): SyncSnapshot {
  return { owner, cursor, revisions: { rush: cursor, theme: '0', language: '0', orbit: '0', shredder: '0', weather: '0' }, data: { rush: rows } }
}

test('Rush rebase preserves unrelated remote changes and refuses overlapping edits and orders', () => {
  const a = row('a'), b = row('b', 1), c = row('c', 2)
  const local = { ...a, name: 'local' }
  const other = { ...a, name: 'other' }
  assert.equal(mergeRush([a], [local], [other]), null)
  assert.equal(mergeRush([a], [], [other]), null)
  assert.equal(mergeRush([a], [local], []), null)
  assert.equal(mergeRush([a,b,c], [b,a,c], [a,c,b]), null)
  assert.deepEqual(mergeRush([a], [a,b], [other]), [other,b])
})

test('legacy setting conflict does not stop Rush. Lost reply replays exact ID, even after restart', async () => {
  const factory = new IDBFactory()
  const old = createSyncStore(owner, factory)
  const legacy: SyncState = { snapshot: snapshot([], '0'), pending: [
    { operation: 'preference.language', requestId: crypto.randomUUID(), payload: {}, blocked: 409 },
    { operation: 'rush.replace', requestId: crypto.randomUUID(), payload: { revision: '0', value: [row('a')] } },
  ] }
  await old(s => Object.assign(s, legacy))
  const attempts: string[] = []
  const send: typeof fetch = async (_, init) => {
    if (init?.method === 'GET') return Response.json(snapshot([row('a')], '1'))
    assert.equal(init?.method, 'POST')
    const edit = JSON.parse(String(init.body))
    assert.equal(edit.operation, 'rush.replace')
    attempts.push(edit.requestId)
    if (attempts.length === 1) throw new Error('lost')
    return Response.json({ revision: '1' })
  }
  const first = createRushSync(owner, factory, old(), send)
  await assert.rejects(first.synchronize(), /lost/)
  const second = createRushSync(owner, factory, old(), send)
  assert.equal((await second.synchronize()).pending.length, 0)
  assert.deepEqual(attempts, [legacy.pending[1]!.requestId, legacy.pending[1]!.requestId])
  assert.deepEqual(await old(), legacy)
})

test('server conflict remains recoverable without blocking a new add', async () => {
  const factory = new IDBFactory()
  const original = row('a')
  let server = [{ ...original, name: 'other' }]
  const send: typeof fetch = async (_, init) => {
    if (init?.method === 'GET') return Response.json(snapshot(server, '2'))
    const { payload } = JSON.parse(String(init?.body))
    if (payload.revision !== '2') return Response.json({}, { status: 409 })
    server = payload.value
    return Response.json({ revision: '3' })
  }
  const rush = createRushSync(owner, factory, Promise.resolve({ snapshot: snapshot([original], '1'), pending: [] }), send)
  await rush.mutate(() => ({ puts: [{ ...original, name: 'mine' }] }))
  const failed = await rush.synchronize()
  assert.equal(failed.pending[0]?.blocked, 409)
  await rush.mutate(() => ({ puts: [row('b', 1)] }))
  assert.deepEqual((await rush.synchronize()).pending, failed.pending)
  assert.deepEqual(server.map(r => r.name), ['other', 'b'])
})

test('saves during an in-flight write use its acknowledged revision and retain order', async () => {
  const factory = new IDBFactory()
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const writes: {revision: string; value: RushEntry[]}[] = []
  const send: typeof fetch = async (_, init) => {
    writes.push(JSON.parse(String(init?.body)).payload)
    started.resolve()
    await release.promise
    return Response.json({revision: String(writes.length)})
  }
  const rush = createRushSync(owner, factory, Promise.resolve({snapshot:snapshot([], '0'), pending:[]}), send)
  await rush.mutate(() => ({ puts: [row('a')] }))
  const sending = rush.synchronize()
  await started.promise
  await rush.mutate(() => ({ puts: [row('b', 1)] }))
  assert.deepEqual(await rush.list(), [row('a'), row('b', 1)])
  release.resolve()
  assert.equal((await sending).pending.length, 0)
  assert.deepEqual(writes, [
    {revision: '0', value: [row('a')]},
    {revision: '1', value: [row('a'), row('b', 1)]},
  ])
})
