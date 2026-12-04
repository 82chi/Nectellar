import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'

const origin = 'http://127.0.0.1:4324'
const api = origin + '/api/dev/auth/'
const hosted = 'https://cggekavwntpgztxxonhs.supabase.co'

test('hosted Google uses a separate loopback-only PKCE flow and keeps cloud CRUD closed', async () => {
  const denied = await fetch(api + 'start', {
    method: 'POST', headers: { Origin: 'https://example.com' }, redirect: 'manual',
  })
  assert.equal(denied.status, 403)
  assert.deepEqual(denied.headers.getSetCookie(), [])

  const start = await fetch(api + 'start', {
    method: 'POST', headers: { Origin: origin }, redirect: 'manual',
  })
  assert.equal(start.status, 303)
  assert.equal(start.headers.get('cache-control'), 'no-store')
  assert.equal(start.headers.get('referrer-policy'), 'no-referrer')
  const authorize = new URL(start.headers.get('location'))
  assert.equal(authorize.origin, hosted)
  assert.equal(authorize.pathname, '/auth/v1/authorize')
  assert.equal(authorize.searchParams.get('provider'), 'google')
  assert.equal(authorize.searchParams.get('redirect_to'), api + 'callback')
  assert.equal(authorize.searchParams.get('code_challenge_method'), 's256')
  assert.equal(authorize.searchParams.get('scopes'), 'openid email profile')

  const [pkce] = start.headers.getSetCookie()
  const verifier = pkce.match(/^nectellar-hosted-dev-pkce=([\w-]{43});/)?.[1]
  assert.ok(verifier)
  assert.match(pkce, /;\s*HttpOnly/i)
  assert.match(pkce, /;\s*SameSite=Lax/i)
  assert.match(pkce, /;\s*Path=\/api\/dev\/auth\/callback/i)
  assert.equal(authorize.searchParams.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'))

  const wrongProjectCookies = await fetch(api + 'callback?code=' + randomUUID(), {
    headers: { Cookie: 'nectellar-dev-pkce=' + verifier }, redirect: 'manual',
  })
  assert.equal(wrongProjectCookies.status, 303)
  assert.equal(wrongProjectCookies.headers.get('location'), '/auth/login?error=oauth')
  assert.ok(wrongProjectCookies.headers.getSetCookie().every(cookie => !cookie.startsWith('nectellar-hosted-dev-access=')))

  const session = await fetch(api + 'session', {
    headers: { Cookie: 'nectellar-dev-access=wrong.project.jwt; nectellar-dev-refresh=local-token' },
  })
  assert.equal(session.status, 200)
  assert.deepEqual(await session.json(), { user: null })
  assert.deepEqual(session.headers.getSetCookie(), [])

  const cloud = await fetch(origin + '/api/dev/cloud/orbit')
  assert.equal(cloud.status, 404)
})
