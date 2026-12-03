import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'

const api = 'http://127.0.0.1:4324/api/dev/cloud/'
const supabase = 'http://127.0.0.1:55321'
const key = process.env.NUXT_CLOUD_DEVELOPMENT_PUBLISHABLE_KEY
assert.ok(key, 'Set the publishable key of the dedicated local Supabase project')

async function signup() {
  const credentials = { email: randomUUID() + '@example.com', password: 'Local-Nectellar-' + randomUUID() }
  const response = await fetch(supabase + '/auth/v1/signup', {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  })
  assert.equal(response.status, 200, 'Local email signup must succeed without requiring confirmation')
  const { access_token: token, user } = await response.json()
  assert.ok(typeof token === 'string' && typeof user?.id === 'string', 'A real Auth token and ID are required')
  return { token, id: user.id, credentials }
}

async function request(resource, token, input) {
  const response = await fetch(api + resource, {
    method: input ? 'POST' : 'GET',
    headers: {
      ...(input ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: input ? JSON.stringify(input) : undefined,
  })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return { status: response.status, data: await response.json() }
}

function write(resource, token, action, payload, requestId = randomUUID()) {
  return request(resource, token, { action, payload, requestId })
}

function ok(response) {
  assert.equal(response.status, 200, response.data?.statusMessage)
  return response.data
}

test('Nitro and local Supabase Auth/PostgREST enforce owner isolation and transactional writes', async t => {
  assert.equal((await request('orbit')).status, 401)
  assert.equal((await request('orbit', 'abc.def.ghi')).status, 401)
  const a = await signup()
  const b = await signup()
  assert.notEqual(a.id, b.id)

  await t.test('direct Data API is closed to anon and the private schema is not exposed', async () => {
    const anon = await fetch(supabase + '/rest/v1/rpc/cloud_read', {
      method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json', 'Content-Profile': 'nectellar_api' },
      body: JSON.stringify({ p_resource: 'orbit' }),
    })
    assert.ok([401, 403, 404].includes(anon.status))
    const privateTable = await fetch(supabase + '/rest/v1/orbit_events?select=id', {
      headers: { apikey: key, Authorization: 'Bearer ' + a.token, 'Accept-Profile': 'nectellar_private' },
    })
    assert.equal(privateTable.status, 406)
  })

  await t.test('ORBiT keeps date/time fields and enforces replay, concurrent revision and duplicate atomicity', async () => {
    const event = {
      title: 'Year boundary night shift', startDate: '2026-12-31', endDate: '2027-01-01',
      allDay: false, startTime: '17:05', endTime: '10:30', color: 'green', memo: 'Original note',
    }
    assert.equal((await write('orbit', a.token, 'create', { event, owner_id: b.id })).status, 422)
    assert.equal((await write('orbit', a.token, 'create', { event: { ...event, endTime: '24:00' } })).status, 422)
    const requestId = randomUUID()
    const responses = await Promise.all([
      write('orbit', a.token, 'create', { event }, requestId),
      write('orbit', a.token, 'create', { event }, requestId),
    ])
    const born = ok(responses[0])
    assert.deepEqual(ok(responses[1]), born)
    assert.equal((await write('orbit', a.token, 'create', { event: { ...event, title: 'Changed payload' } }, requestId)).status, 409)
    const secondSession = await fetch(supabase + '/auth/v1/token?grant_type=password', {
      method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify(a.credentials),
    })
    assert.equal(secondSession.status, 200)
    const { access_token: secondToken } = await secondSession.json()
    assert.notEqual(secondToken, a.token)
    assert.deepEqual(ok(await request('orbit', secondToken)), ok(await request('orbit', a.token)))
    const first = ok(await request('orbit', a.token)).events
    assert.equal(first.length, 1)
    const { createdAt, updatedAt, ...fields } = first[0]
    assert.deepEqual(fields, { ...born, ...event })
    assert.equal(createdAt, updatedAt)
    assert.match(createdAt, /T\d\d:\d\d:\d\d\.\d{3}Z$/)
    assert.deepEqual(ok(await request('orbit', b.token)), { events: [] })
    assert.equal((await write('orbit', b.token, 'delete', born)).status, 404)

    const edits = await Promise.all(['blue', 'orange'].map(color =>
      write('orbit', a.token, 'update', { ...born, event: { ...event, color } })))
    assert.deepEqual(edits.map(item => item.status).sort(), [200, 409])
    const latest = ok(edits.find(item => item.status === 200))
    assert.equal(latest.revision, '2')

    const duplicateKey = randomUUID()
    assert.equal((await write('orbit', a.token, 'duplicate', {
      ...latest, dates: ['2027-02-01', '9999-12-31'],
    }, duplicateKey)).status, 422)
    assert.equal(ok(await request('orbit', a.token)).events.length, 1)
    const duplicate = ok(await write('orbit', a.token, 'duplicate', {
      ...latest, dates: ['2027-02-01', '2027-02-01', '2027-02-05'],
    }, duplicateKey))
    assert.equal(duplicate.copies.length, 2)
    ok(await write('orbit', a.token, 'delete', latest))
    const remaining = ok(await request('orbit', a.token)).events
    assert.deepEqual(remaining.map(item => [item.startDate, item.endDate, item.startTime, item.memo]), [
      ['2027-02-01', '2027-02-02', '17:05', 'Original note'],
      ['2027-02-05', '2027-02-06', '17:05', 'Original note'],
    ])
  })

  await t.test('Shredder validates task changes, Undo, history and deleted record visibility', async () => {
    const original = ok(await write('shredder', a.token, 'create', { task: { title: 'Open' } }))
    const edited = ok(await write('shredder', a.token, 'update', {
      ...original, task: { title: 'Edited', memo: 'First\n\nSecond', status: 'inProgress', starred: true, due: { date: '2027-01-01', time: '09:10' } },
    }))
    assert.equal((await write('shredder', b.token, 'update', { ...edited, task: { starred: false } })).status, 404)
    assert.equal((await write('shredder', a.token, 'update', { ...original, task: { starred: false } })).status, 409)
    assert.equal((await write('shredder', a.token, 'update', { ...edited, task: { memo: false } })).status, 422)
    const completed = ok(await write('shredder', a.token, 'update', { ...edited, task: { status: 'completed' } }))
    const undone = ok(await write('shredder', a.token, 'undo', completed))
    const snapshot = ok(await request('shredder', a.token))
    assert.equal(snapshot.tasks[0].status, 'inProgress')
    assert.equal(snapshot.tasks[0].starred, true)
    assert.equal(snapshot.tasks[0].memo, 'First\n\nSecond')
    assert.deepEqual(snapshot.tasks[0].due, { date: '2027-01-01', time: '09:10' })
    assert.deepEqual(snapshot.history, [])
    const again = ok(await write('shredder', a.token, 'update', { ...undone, task: { status: 'completed' } }))
    const reopened = ok(await write('shredder', a.token, 'update', { ...again, task: { status: 'open', due: null, memo: '' } }))
    ok(await write('shredder', a.token, 'delete', reopened))
    const archive = ok(await request('shredder', a.token))
    assert.ok(archive.tasks[0].deletedAt)
    assert.equal(archive.tasks[0].due, null)
    assert.equal(archive.tasks[0].memo, '')
    assert.equal(archive.history.length, 2)
    const completion = archive.history.find(item => item.kind === 'completed')
    assert.equal(completion.title, 'Edited')
    assert.equal(completion.starred, true)
    assert.equal(completion.from, 'inProgress')
    assert.equal(archive.history.find(item => item.kind === 'reopened').completionId, completion.id)
    assert.deepEqual(ok(await request('shredder', b.token)), { tasks: [], history: [] })
  })
})
