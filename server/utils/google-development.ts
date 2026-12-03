import { createError, deleteCookie, getCookie, getHeader, getRequestURL, setCookie } from 'h3'
import type { H3Event } from 'h3'
import { isLocalAddress, localSupabase, verifiedCloudUser } from './cloud-development'

const origin = 'http://127.0.0.1:4324'
const callback = '/api/dev/auth/callback'
const accessCookie = 'nectellar-dev-access'
const refreshCookie = 'nectellar-dev-refresh'
const verifierCookie = 'nectellar-dev-pkce'
const cookie = { path: '/api/dev', httpOnly: true, sameSite: 'lax' } as const
const refreshLifetime = 7 * 24 * 60 * 60
type Connection = NonNullable<ReturnType<typeof localSupabase>>
type GoogleConfig = { connection: Connection, subject: string }

export function developmentGoogleConfig(event: H3Event) {
  const address = event.node.req.socket.remoteAddress
  if (!import.meta.dev || (address && !isLocalAddress(address)) || getRequestURL(event).origin !== origin) return null
  const { cloudDevelopment, googleDevelopment } = useRuntimeConfig(event)
  if (String(cloudDevelopment.enabled) !== 'true' || String(googleDevelopment.enabled) !== 'true') return null
  const connection = localSupabase(cloudDevelopment.url, cloudDevelopment.publishableKey)
  const subject = googleDevelopment.allowedSubject
  if (!connection || !/^\d{1,255}$/.test(subject)) return null
  return { connection, subject }
}

// A form POST initiated by the preview UI carries the browser's Origin header.
export function requireDevelopmentOrigin(event: H3Event) {
  if (getHeader(event, 'origin') !== origin) throw createError({ statusCode: 403, statusMessage: 'Invalid request origin' })
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export async function startDevelopmentGoogle(event: H3Event, config: GoogleConfig) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  setCookie(event, verifierCookie, verifier, { ...cookie, path: callback, maxAge: 300 })
  const authorize = new URL('/auth/v1/authorize', config.connection.url)
  authorize.search = new URLSearchParams({
    provider: 'google', redirect_to: origin + callback,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: 's256', scopes: 'openid email profile',
  }).toString()
  return authorize.toString()
}

async function tokenRequest(connection: Connection, grant: 'pkce' | 'refresh_token', body: object) {
  let response: Response
  try {
    response = await fetch(connection.url + '/auth/v1/token?grant_type=' + grant, {
      method: 'POST',
      headers: { apikey: connection.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'Development auth unavailable' })
  }
  if ([400, 401, 403, 422].includes(response.status)) {
    throw createError({ statusCode: 401, statusMessage: 'Invalid session' })
  }
  if (!response.ok) throw createError({ statusCode: 503, statusMessage: 'Development auth unavailable' })
  const session = await response.json().catch(() => null)
  if (!session || typeof session.access_token !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(session.access_token)
    || typeof session.refresh_token !== 'string' || !/^[\w-]+$/.test(session.refresh_token)
    || !Number.isSafeInteger(session.expires_in) || session.expires_in < 1) {
    throw createError({ statusCode: 502, statusMessage: 'Invalid development auth response' })
  }
  return { access: session.access_token as string, refresh: session.refresh_token as string, ttl: session.expires_in as number }
}

async function requireGoogleOwner(config: GoogleConfig, token: string) {
  const user = await verifiedCloudUser(config.connection, token)
  const identities: unknown = user.identities
  // Supabase verifies Google before recording the provider identity. User-editable metadata and email do not authorize.
  if (!Array.isArray(identities) || !identities.some(identity =>
    identity?.provider === 'google' && identity.identity_data?.sub === config.subject)) {
    throw createError({ statusCode: 403, statusMessage: 'Google account not authorized' })
  }
  return { id: user.id }
}

function setSession(event: H3Event, session: Awaited<ReturnType<typeof tokenRequest>>) {
  // This route accepts only the fixed HTTP loopback origin. Any later HTTPS deployment requires Secure cookies.
  setCookie(event, accessCookie, session.access, { ...cookie, maxAge: Math.min(session.ttl, 3600) })
  setCookie(event, refreshCookie, session.refresh, { ...cookie, maxAge: refreshLifetime })
}

async function revoke(connection: Connection, token: string) {
  const response = await fetch(connection.url + '/auth/v1/logout?scope=local', {
    method: 'POST', headers: { apikey: connection.key, Authorization: 'Bearer ' + token },
    redirect: 'error', signal: AbortSignal.timeout(8000),
  }).catch(() => null)
  if (!response?.ok) throw createError({ statusCode: 503, statusMessage: 'Development session revocation unavailable' })
}

export async function completeDevelopmentGoogle(event: H3Event, config: GoogleConfig, code: unknown) {
  const verifier = getCookie(event, verifierCookie)
  deleteCookie(event, verifierCookie, { ...cookie, path: callback })
  if (!verifier || !/^[\w-]{43}$/.test(verifier) || typeof code !== 'string'
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(code)) {
    throw createError({ statusCode: 401, statusMessage: 'Invalid sign-in attempt' })
  }
  const session = await tokenRequest(config.connection, 'pkce', { auth_code: code, code_verifier: verifier })
  try {
    await requireGoogleOwner(config, session.access)
  } catch (error) {
    await revoke(config.connection, session.access).catch(() => {})
    throw error
  }
  setSession(event, session)
}

export async function developmentGoogleSession(event: H3Event, config: GoogleConfig) {
  const token = getCookie(event, accessCookie)
  if (token) return { user: await requireGoogleOwner(config, token), token }
  const refresh = getCookie(event, refreshCookie)
  if (!refresh) return null
  const session = await tokenRequest(config.connection, 'refresh_token', { refresh_token: refresh })
  const user = await requireGoogleOwner(config, session.access)
  setSession(event, session)
  return { user, token: session.access }
}

export async function endDevelopmentGoogle(event: H3Event, config: GoogleConfig) {
  // Clear locally even if the remote service is temporarily unavailable.
  try {
    const session = await developmentGoogleSession(event, config)
    if (session) await revoke(config.connection, session.token)
  } finally {
    deleteCookie(event, accessCookie, cookie)
    deleteCookie(event, refreshCookie, cookie)
    deleteCookie(event, verifierCookie, { ...cookie, path: callback })
  }
}
