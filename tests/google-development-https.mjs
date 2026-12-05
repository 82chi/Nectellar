import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'

const secureHost = 'nectellar-test.fixture.ts.net'
const secureOrigin = 'https://' + secureHost
const port = Number(process.env.NECTELLAR_TLS_TEST_PORT ?? '4327')
const callback = '/api/dev/auth/callback'

function request(action, headers, method = 'POST') {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method, path: '/api/dev/auth/' + action,
      headers: { Host: secureHost, 'X-Forwarded-Proto': 'https', Origin: secureOrigin, ...headers },
    }, res => {
      res.resume()
      resolve(res)
    })
    req.on('error', reject)
    req.end()
  })
}

test('private HTTPS preparation fixes origin and uses Secure auth cookies', async () => {
  const wrongHost = await request('start', { Host: 'wrong.fixture.ts.net', 'X-Forwarded-Host': secureHost })
  assert.equal(wrongHost.statusCode, 403)
  assert.equal(wrongHost.headers['set-cookie'], undefined)
  const wrongScheme = await request('start', { 'X-Forwarded-Proto': 'http' })
  assert.equal(wrongScheme.statusCode, 404)
  const wrongOrigin = await request('start', { Origin: 'https://wrong.fixture.ts.net' })
  assert.equal(wrongOrigin.statusCode, 403)

  const started = await request('start')
  assert.equal(started.statusCode, 303)
  assert.equal(new URL(started.headers.location).searchParams.get('redirect_to'), secureOrigin + callback)
  const [verifier] = started.headers['set-cookie']
  assert.match(verifier, /;\s*Secure/i)
  assert.match(verifier, /;\s*HttpOnly/i)
  assert.match(verifier, /;\s*SameSite=Lax/i)
  const callbackWithoutVerifier = await request('callback', {}, 'GET')
  assert.equal(callbackWithoutVerifier.headers.location, '/auth/login?error=oauth')
  assert.ok(callbackWithoutVerifier.headers['set-cookie'].every(cookie => /;\s*Secure/i.test(cookie)))
  const logout = await request('logout')
  assert.equal(logout.statusCode, 303)
  assert.ok(logout.headers['set-cookie'].every(cookie => /;\s*Max-Age=0.*;\s*Secure/i.test(cookie)))
})

test('opt-in hosted sync still requires HTTPS and an authenticated session', {
  skip: process.env.NECTELLAR_TEST_HOSTED_SYNC !== 'true',
}, async () => {
  const httpsGuest = await request('sync', {}, 'GET')
  assert.equal(httpsGuest.statusCode, 401)
  const httpsForeignOrigin = await request('sync', { Origin: 'https://wrong.fixture.ts.net' })
  assert.equal(httpsForeignOrigin.statusCode, 403)
  const loopback = await request('sync', {
    Host: '127.0.0.1:4324', 'X-Forwarded-Proto': 'http', Origin: 'http://127.0.0.1:4324',
  }, 'GET')
  assert.equal(loopback.statusCode, 404)
})
