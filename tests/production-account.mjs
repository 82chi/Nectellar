import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { once } from 'node:events'
import { readdir } from 'node:fs/promises'
import { test } from 'node:test'

const production = 'nectellar.vercel.app'
const preview = 'nectellar-review-fixture.vercel.app'
const devProject = 'https://cggekavwntpgztxxonhs.supabase.co'
const prodProject = 'https://abcdefghijklmnopqrst.supabase.co'
const owner = '00000000-0000-4000-8000-000000000001'
const expectedSubject = '12345'
const path = '/api/account/'
const session = { access_token: 'fixture.access.token', refresh_token: 'fixture-refresh', expires_in: 3600 }

// Runs only in the spawned test process. The production bundle has no test dependency or network access to Supabase here.
async function mockSupabase({ project, owner, expectedSubject, session }) {
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    if (url.origin !== project) throw new Error('Unexpected upstream host')
    const headers = new Headers(init.headers)
    if (headers.get('apikey') !== 'sb_publishable_test_only') throw new Error('Unexpected upstream key')
    if (url.pathname === '/auth/v1/token') {
      const body = JSON.parse(init.body)
      if (url.searchParams.get('grant_type') === 'pkce' && body.auth_code === owner && body.code_verifier?.length === 43) {
        return Response.json(session)
      }
      if (body.refresh_token !== session.refresh_token) return new Response(null, { status: 401 })
      return Response.json(session)
    }
    if (url.pathname === '/auth/v1/user' && headers.get('authorization') === 'Bearer ' + session.access_token) {
      const wrongSubject = process.env.FIXTURE_WRONG_SUBJECT === '1'
      return Response.json({ id: owner, role: 'authenticated', is_anonymous: false,
        identities: [{ provider: 'google', identity_data: { sub: wrongSubject ? '99999' : expectedSubject } }] })
    }
    if (url.pathname === '/auth/v1/logout' && url.searchParams.get('scope') === 'local') {
      return new Response(null, { status: 204 })
    }
    if (url.pathname === '/rest/v1/rpc/sync_read' || url.pathname === '/rest/v1/rpc/sync_write') {
      if (headers.get('content-profile') !== 'nectellar_sync_api' || headers.get('authorization') !== 'Bearer ' + session.access_token) {
        return new Response(null, { status: 403 })
      }
      return Response.json(url.pathname.endsWith('read') ? { owner, cursor: '0' } : { revision: '1' })
    }
    return new Response(null, { status: 401 })
  }
}

async function withServer(run, overrides = {}) {
  const listener = http.createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise(resolve => listener.close(resolve))
  const env = {
    SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, NITRO_PORT: String(port), NITRO_HOST: '127.0.0.1',
    VERCEL_ENV: 'production', NUXT_ACCOUNT_ENABLED: 'true', NUXT_PUBLIC_ACCOUNT_ENABLED: 'true',
    NUXT_ACCOUNT_SYNC_ENABLED: 'true', NUXT_PUBLIC_SYNC_WORKSPACE: 'true',
    NUXT_ACCOUNT_ORIGIN: 'https://' + production, NUXT_ACCOUNT_SUPABASE_URL: prodProject,
    NUXT_ACCOUNT_PUBLISHABLE_KEY: 'sb_publishable_test_only', NUXT_ACCOUNT_ALLOWED_GOOGLE_SUBJECT: expectedSubject,
    NUXT_CLOUD_DEVELOPMENT_ENABLED: 'true', NUXT_GOOGLE_DEVELOPMENT_ENABLED: 'true', ...overrides,
  }
  const fixture = { project: env.NUXT_ACCOUNT_SUPABASE_URL, owner, expectedSubject, session }
  const preloader = '(' + mockSupabase.toString() + ')(' + JSON.stringify(fixture) + ')'
  const child = spawn(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preloader).toString('base64'), '.output/server/index.mjs'], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let lastError = ''
  child.stderr.on('data', chunk => { lastError += chunk })
  try {
    const request = (action, options = {}) => new Promise((resolve, reject) => {
      const body = options.body === undefined ? undefined : JSON.stringify(options.body)
      const req = http.request({ host: '127.0.0.1', port, method: options.method ?? 'GET',
        path: action.startsWith('/') ? action : path + action,
        headers: { Host: production, 'X-Forwarded-Proto': 'https', Origin: 'https://' + production,
          ...(body && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }), ...options.headers },
      }, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }))
      })
      req.on('error', reject)
      req.end(body)
    })
    for (let attempt = 0; ; attempt++) {
      try { await request('/'); break }
      catch (error) {
        if (attempt === 50 || child.exitCode !== null) throw new Error('Fixture server unavailable ' + lastError, { cause: error })
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }
    await run(request)
  } catch (error) {
    if (lastError) error.message += '\n' + lastError
    throw error
  } finally {
    if (child.exitCode === null) {
      const closed = once(child, 'exit')
      child.kill()
      await closed
    }
  }
}

test('production build has no development API, seed route or browser credentials', async () => {
  const routes = await readdir(new URL('../.output/server/chunks/routes/api/', import.meta.url))
  assert.deepEqual(routes, ['account'])
  await withServer(async request => {
    const backup = await request('/backup')
    assert.equal(backup.status, 200)
    assert.equal(backup.headers['cache-control'], 'no-store')
    assert.ok(!backup.body.includes('sb_publishable_test_only'))
    const disabled = await request('session')
    assert.equal(disabled.status, 404)
    const devFallback = await request('/api/dev/auth/session')
    assert.match(devFallback.headers['content-type'], /^text\/html/)
  }, { NUXT_ACCOUNT_ENABLED: 'false' })
})

test('production PKCE, cookies, CSRF, account isolation, refresh and logout', async () => {
  await withServer(async request => {
    const guest = await request('session')
    assert.equal(guest.status, 200)
    assert.deepEqual(JSON.parse(guest.body), { user: null })
    assert.equal((await request('sync')).status, 401)
    assert.equal((await request('seed', { method: 'POST' })).status, 404)
    assert.equal((await request('start', { method: 'POST', headers: { Origin: 'https://example.test' } })).status, 403)
    assert.equal((await request('start', { method: 'POST',
      headers: { Host: 'test.vercel.app', 'X-Forwarded-Host': production } })).status, 404)
    assert.equal((await request('session', { headers: { 'X-Forwarded-Proto': 'http' } })).status, 404)
    const started = await request('start', { method: 'POST' })
    assert.equal(started.status, 303)
    const authorize = new URL(started.headers.location)
    assert.equal(authorize.origin, prodProject)
    assert.equal(authorize.searchParams.get('provider'), 'google')
    assert.equal(authorize.searchParams.get('redirect_to'), 'https://' + production + path + 'callback')
    assert.equal(authorize.searchParams.get('code_challenge_method'), 's256')
    const [verifier] = started.headers['set-cookie']
    assertSecure(verifier, path + 'callback')
    assert.equal((await request('callback?code=' + owner)).headers.location, '/auth/login?error=oauth')
    const callback = await request('callback?code=' + owner, { headers: { Cookie: verifier.split(';')[0] } })
    assert.equal(callback.headers.location, '/auth/login')
    const [, access, refresh] = callback.headers['set-cookie']
    assertSecure(access, '/api/account')
    assertSecure(refresh, '/api/account')
    const cookie = access.split(';')[0]
    assert.deepEqual(JSON.parse((await request('session', { headers: { Cookie: cookie } })).body), { user: { id: owner } })
    assert.equal((await request('sync', { headers: { Cookie: cookie, 'X-Nectellar-Sync-Owner': owner } })).status, 200)
    const body = { requestId: owner, operation: 'preference.theme', payload: { revision: '0', value: 'dark' } }
    assert.equal((await request('sync', { method: 'POST', headers: { Cookie: cookie, 'X-Nectellar-Sync-Owner': 'other' }, body })).status, 403)
    assert.equal((await request('sync', { method: 'POST', headers: { Cookie: cookie, 'X-Nectellar-Sync-Owner': owner }, body })).status, 200)
    const renewed = await request('session', { headers: { Cookie: refresh.split(';')[0] } })
    assert.equal(renewed.status, 200)
    assertSecure(renewed.headers['set-cookie'][0], '/api/account')
    const loggedOut = await request('logout', { method: 'POST', headers: { Cookie: cookie, Accept: 'application/json' } })
    assert.equal(loggedOut.status, 204)
    assert.ok(loggedOut.headers['set-cookie'].every(value => /Max-Age=0/i.test(value)))
  })
})

test('staged activation rejects the wrong project and unauthorized Google identity', async () => {
  await withServer(async request => assert.equal((await request('session')).status, 404),
    { NUXT_ACCOUNT_SUPABASE_URL: devProject })
  await withServer(async request => {
    assert.equal((await request('session')).status, 200)
    assert.equal((await request('sync')).status, 404)
  }, { NUXT_ACCOUNT_SYNC_ENABLED: 'false' })
  await withServer(async request => {
    const denied = await request('session', { headers: { Cookie: 'nectellar-account-access=' + session.access_token } })
    assert.equal(denied.status, 403)
  }, { FIXTURE_WRONG_SUBJECT: '1' })
  const env = { VERCEL_ENV: 'preview', VERCEL_URL: preview, NUXT_ACCOUNT_ORIGIN: '', NUXT_ACCOUNT_SUPABASE_URL: devProject }
  await withServer(async request => {
    const start = await request('start', { method: 'POST', headers: { Host: preview, Origin: 'https://' + preview } })
    assert.equal(start.status, 303)
    assert.ok(start.headers['set-cookie'][0].startsWith('nectellar-preview-'))
    assert.equal(new URL(start.headers.location).searchParams.get('redirect_to'), 'https://' + preview + path + 'callback')
    assert.equal((await request('session')).status, 404)
  }, env)
  await withServer(async request => {
    assert.equal((await request('session', { headers: { Host: preview } })).status, 404)
  }, { ...env, NUXT_ACCOUNT_SUPABASE_URL: prodProject })
})

function assertSecure(cookie, scope) {
  assert.match(cookie, /;\s*Secure/i)
  assert.match(cookie, /;\s*HttpOnly/i)
  assert.match(cookie, /;\s*SameSite=Lax/i)
  assert.ok(cookie.toLowerCase().includes('; path=' + scope))
}
