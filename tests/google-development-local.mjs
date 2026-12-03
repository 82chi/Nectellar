import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'

const base = 'http://127.0.0.1:4324'
const auth = base + '/api/dev/auth/'
const key = process.env.NUXT_CLOUD_DEVELOPMENT_PUBLISHABLE_KEY
assert.ok(key, 'A key for the dedicated local Supabase stack is required')

test('Google development entry points validate origin, bind PKCE to the browser and deny bearer-only access', async () => {
  const denied = await fetch(auth + 'start', {
    method: 'POST', headers: { Origin: 'https://example.com' }, redirect: 'manual',
  })
  assert.equal(denied.status, 403)
  assert.deepEqual(denied.headers.getSetCookie(), [])

  const start = await fetch(auth + 'start', {
    method: 'POST', headers: { Origin: base }, redirect: 'manual',
  })
  assert.equal(start.status, 303)
  const authorize = new URL(start.headers.get('location'))
  assert.equal(authorize.origin, 'http://127.0.0.1:55321')
  assert.equal(authorize.pathname, '/auth/v1/authorize')
  assert.equal(authorize.searchParams.get('provider'), 'google')
  assert.equal(authorize.searchParams.get('redirect_to'), auth + 'callback')
  assert.equal(authorize.searchParams.get('code_challenge_method'), 's256')
  const [verifierCookie] = start.headers.getSetCookie()
  const verifier = verifierCookie.match(/^nectellar-dev-pkce=([\w-]{43});/)?.[1]
  assert.ok(verifier)
  assert.match(verifierCookie, /;\s*HttpOnly/i)
  assert.match(verifierCookie, /;\s*SameSite=Lax/i)
  assert.match(verifierCookie, /;\s*Max-Age=300/i)
  assert.match(verifierCookie, /;\s*Path=\/api\/dev\/auth\/callback/i)
  assert.equal(authorize.searchParams.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'))
  assert.equal(start.headers.get('cache-control'), 'no-store')

  for (const headers of [{}, { Cookie: 'nectellar-dev-pkce=' + verifier }]) {
    const callback = await fetch(auth + 'callback?code=' + randomUUID(), { headers, redirect: 'manual' })
    assert.equal(callback.status, 303)
    assert.equal(callback.headers.get('location'), '/auth/login?error=oauth')
    assert.ok(callback.headers.getSetCookie().some(cookie => cookie.startsWith('nectellar-dev-pkce=;')))
    assert.ok(callback.headers.getSetCookie().every(cookie => !cookie.startsWith('nectellar-dev-access=')))
  }

  const session = await fetch(auth + 'session')
  assert.equal(session.status, 200)
  assert.deepEqual(await session.json(), { user: null })
  const signup = await fetch('http://127.0.0.1:55321/auth/v1/signup', {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: randomUUID() + '@example.com', password: 'Nectellar-local-' + randomUUID() }),
  })
  assert.equal(signup.status, 200)
  const { access_token } = await signup.json()
  assert.ok(access_token)
  const api = base + '/api/dev/cloud/orbit'
  assert.equal((await fetch(api, { headers: { Authorization: 'Bearer ' + access_token } })).status, 401)
  assert.equal((await fetch(api, { headers: { Cookie: 'nectellar-dev-access=' + access_token } })).status, 403)
  assert.equal((await fetch(auth + 'logout', { method: 'POST', headers: { Origin: 'https://example.com' } })).status, 403)
  const logout = await fetch(auth + 'logout', { method: 'POST', headers: { Origin: base }, redirect: 'manual' })
  assert.equal(logout.status, 303)
  assert.ok(logout.headers.getSetCookie().some(cookie => cookie.startsWith('nectellar-dev-refresh=;')))
})
