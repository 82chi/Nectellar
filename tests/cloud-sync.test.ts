import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createNectellarDatabase } from '../app/data/database.ts'
import { captureDeviceBackup, compareDeviceBackups, decryptDeviceBackup, encryptDeviceBackup, prepareDeviceSeed } from '../app/data/sync-backup.ts'
import { createSyncClient, SyncRequestError } from '../app/data/sync.ts'

const owner = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const origin = 'https://example.test'
const at = '2026-12-05T00:00:00.000Z'
const event = { id: 'event', title: 'Synthetic', startDate: '2026-12-31', endDate: '2027-01-01',
  allDay: false, startTime: '23:15', endTime: null, color: 'green' as const, memo: 'Line 1\nLine 2', createdAt: at, updatedAt: at }

test('device backups preserve contents, distinguish missing DB, authenticate ciphertext, and detect conflicting IDs', async () => {
  const phone = new IDBFactory()
  const safari = new IDBFactory()
  const pc = new IDBFactory()
  const storage = { getItem: () => '{"language":"ja","theme":"dark"}' }
  const source = { label: 'iPhone', origin, container: 'standalone' as const }
  const preferencesOnly = await captureDeviceBackup(source, phone, storage)
  assert.equal(preferencesOnly.originalDatabase, 'absent')
  assert.equal(preferencesOnly.preferences, storage.getItem())
  assert.deepEqual(preferencesOnly.counts, { orbitEvents: 0, shredderTasks: 0, shredderHistory: 0, rushEntries: 0 })
  assert.deepEqual(await phone.databases(), [])
  const phoneDB = createNectellarDatabase(phone)
  const pcDB = createNectellarDatabase(pc)
  await phoneDB.write([{ kind: 'put', store: 'orbitEvents', record: event }])
  await pcDB.write([{ kind: 'put', store: 'orbitEvents', record: { ...event, memo: 'Other draft' } }])
  const backup = await captureDeviceBackup(source, phone, storage)
  assert.equal(backup.originalDatabase, 'present')
  assert.equal(backup.counts.orbitEvents, 1)
  assert.deepEqual(backup.records.orbitEvents, [event])
  assert.deepEqual(await phoneDB.readAll('orbitEvents'), [event])

  const passphrase = 'synthetic passphrase for tests only'
  const encrypted = await encryptDeviceBackup(backup, passphrase)
  assert.ok(!JSON.stringify(encrypted).includes(event.title))
  assert.deepEqual(await decryptDeviceBackup(encrypted, passphrase), backup)
  assert.deepEqual(await prepareDeviceSeed(backup), {
    p_export_id: backup.exportId, p_records: backup.records, p_preferences: { language: 'ja', theme: 'dark' },
  })
  await assert.rejects(decryptDeviceBackup(encrypted, 'incorrect passphrase'))
  const pcBackup = await captureDeviceBackup({ label: 'PC', origin, container: 'desktop' }, pc, { getItem: () => null })
  const comparison = await compareDeviceBackups(backup, pcBackup)
  assert.deepEqual(comparison.records[0]?.conflicts, ['event'])
  assert.deepEqual(comparison.preferenceDifferences, ['language', 'theme'])
  assert.deepEqual((await compareDeviceBackups(backup, backup)).records[0]?.matches, ['event'])

  const safariDB = createNectellarDatabase(safari)
  const safariEvent = { ...event, id: 'safari-event' }
  await safariDB.write([{ kind: 'put', store: 'orbitEvents', record: safariEvent }])
  const safariBackup = await captureDeviceBackup({ label: 'iPhone Safari', origin, container: 'safari' }, safari, storage)
  const restoredSafari = await decryptDeviceBackup(await encryptDeviceBackup(safariBackup, passphrase), passphrase)
  assert.equal(restoredSafari.source.container, 'safari')
  assert.equal(backup.source.container, 'standalone')
  assert.equal(pcBackup.source.container, 'desktop')
  assert.deepEqual((await compareDeviceBackups(backup, restoredSafari)).records[0]?.possibleDuplicates,
    [{ primary: 'event', secondary: 'safari-event' }])
  assert.deepEqual(await safariDB.readAll('orbitEvents'), [safariEvent])
})

test('devices retry lost responses without duplicating writes and retain conflicts and account-scoped drafts', async () => {
  const phoneFactory = new IDBFactory()
  const pcFactory = new IDBFactory()
  let serverOwner = owner
  let revision = '0'
  let value: string | null = null
  let dropResponse = false
  let dropPullAfterWrite = false
  let acceptedWrite = false
  let offline = false
  const receipts = new Set<string>()
  const fetcher: typeof fetch = async (url, init) => {
    if (offline) throw new TypeError('Offline')
    if (new Headers(init?.headers).get('x-nectellar-sync-owner') !== serverOwner) return new Response(null, { status: 403 })
    if (init?.method === 'POST') {
      const { requestId, payload } = JSON.parse(String(init.body))
      if (!receipts.has(requestId)) {
        if (payload.revision !== revision) return new Response(null, { status: 409 })
        value = payload.value
        revision = (BigInt(revision) + 1n).toString()
        receipts.add(requestId)
      }
      if (dropResponse) throw new TypeError('Response lost')
      acceptedWrite = true
      return Response.json({ revision })
    }
    if (dropPullAfterWrite && acceptedWrite) throw new TypeError('Snapshot response lost')
    const after = new URL(String(url), origin).searchParams.get('after')
    return Response.json({ owner: serverOwner, cursor: revision, revisions: { language: revision },
      data: after === revision ? {} : { language: value } })
  }
  const pc = createSyncClient(owner, pcFactory, fetcher)
  const phone = createSyncClient(owner, phoneFactory, fetcher)
  await Promise.all([pc.synchronize(), phone.synchronize()])
  await phone.enqueue('preference.language', { revision, value: 'en' })
  dropResponse = true
  await assert.rejects(phone.synchronize())
  assert.equal(receipts.size, 1)
  assert.equal((await phone.read()).pending.length, 1)
  dropResponse = false
  const resumed = createSyncClient(owner, phoneFactory, fetcher)
  assert.equal((await resumed.synchronize()).pending.length, 0)
  assert.equal(receipts.size, 1)
  assert.equal((await pc.synchronize()).snapshot?.data.language, 'en')
  await pc.enqueue('preference.language', { revision: '1', value: 'ja' })
  await resumed.enqueue('preference.language', { revision: '1', value: 'en' })
  acceptedWrite = false
  dropPullAfterWrite = true
  await assert.rejects(pc.synchronize())
  const unconfirmed = await pc.read()
  assert.equal(unconfirmed.pending.length, 1)
  assert.equal(unconfirmed.snapshot?.cursor, '1')
  assert.equal(receipts.size, 2)
  dropPullAfterWrite = false
  const confirmed = await pc.synchronize()
  assert.equal(confirmed.pending.length, 0)
  assert.equal(confirmed.snapshot?.cursor, '2')
  assert.equal(confirmed.snapshot?.data.language, 'ja')
  assert.equal(receipts.size, 2)
  const conflicting = (await resumed.synchronize()).pending[0]!
  assert.equal(conflicting.blocked, 409)
  assert.equal(conflicting.payload.value, 'en')
  await resumed.resolve(conflicting.requestId, { revision: '2', value: 'en' })
  offline = true
  await assert.rejects(resumed.synchronize())
  assert.equal((await resumed.read()).pending.length, 1)
  offline = false
  serverOwner = other
  await assert.rejects(resumed.synchronize(), error => error instanceof SyncRequestError && error.status === 403)
  assert.equal((await createSyncClient(other, phoneFactory, fetcher).read()).pending.length, 0)
  serverOwner = owner
  assert.equal((await resumed.synchronize()).pending.length, 0)
  assert.equal((await pc.synchronize()).snapshot?.data.language, 'en')
  assert.ok((await phoneFactory.databases()).every(db => db.name?.startsWith('nectellar-cloud-')))
})

test('disconnect prevents an in-flight sync from sending the signed-out owner queue', async () => {
  const factory = new IDBFactory()
  const inflight = Promise.withResolvers<Response>()
  const requested = Promise.withResolvers<void>()
  const snapshot = { owner, cursor: '0', revisions: {}, data: {} }
  let writes = 0
  const fetcher: typeof fetch = async (_url, init) => {
    if (init?.method === 'POST') writes++
    requested.resolve()
    return inflight.promise
  }
  const client = createSyncClient(owner, factory, fetcher)
  await client.enqueue('preference.theme', { revision: '0', value: 'dark' })
  const sync = client.synchronize()
  const rejected = assert.rejects(sync, error => error instanceof SyncRequestError && error.status === 401)
  await requested.promise
  client.disconnect()
  inflight.resolve(Response.json(snapshot))
  await rejected
  await assert.rejects(client.enqueue('preference.theme', { revision: '0', value: 'light' }))
  assert.equal(writes, 0)
  const previousOwner = await createSyncClient(owner, factory, fetcher).read()
  assert.equal(previousOwner.snapshot, undefined)
  assert.equal(previousOwner.pending[0]?.payload.value, 'dark')
  assert.deepEqual(await createSyncClient(other, factory, fetcher).read(), { pending: [] })
})

test('replays the original receipt and keeps a dependent offline edit if another device advanced the revision', async () => {
  const factory = new IDBFactory()
  const id = crypto.randomUUID()
  const received: { requestId: string; payload: { id: string; revision: string; event: { memo: string } } }[] = []
  const firstWrite = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<void>()
  let revision = '1'
  const fetcher: typeof fetch = async (_url, init) => {
    if (init?.method !== 'POST') return Response.json({ owner, cursor: revision, revisions: {}, data: {} })
    const mutation = JSON.parse(String(init.body)) as (typeof received)[number]
    received.push(mutation)
    if (received.length === 1) {
      revision = '2'
      firstWrite.resolve()
      await reply.promise
      throw new TypeError('Response lost')
    }
    if (received.length === 2) return Response.json({ id, revision: '2' })
    return new Response(null, { status: 409 })
  }
  const phone = createSyncClient(owner, factory, fetcher)
  await phone.enqueue('orbit.update', { id, revision, event: { memo: 'first' } }, 'first')
  const sending = phone.synchronize()
  await firstWrite.promise
  await phone.enqueue('orbit.update', { id, revision: '1', event: { memo: 'second' } }, 'second')
  const saved = await phone.enqueue('orbit.update', { id, revision: '1', event: { memo: 'latest' } }, 'latest')
  assert.equal(saved.pending.length, 2)
  assert.equal(saved.pending[1]?.after, received[0]?.requestId)
  reply.resolve()
  await assert.rejects(sending, /Response lost/)
  revision = '3'
  const resumed = createSyncClient(owner, factory, fetcher)
  const conflict = await resumed.synchronize()
  assert.deepEqual(received[1], received[0], 'A possibly accepted request must be replayed unchanged')
  assert.equal(received[2]?.payload.revision, '2', 'Only advance to this device’s acknowledged revision')
  assert.equal(conflict.pending.length, 1)
  assert.equal(conflict.pending[0]?.blocked, 409)
  assert.equal((conflict.pending[0]?.payload.event as { memo: string }).memo, 'latest')
})
