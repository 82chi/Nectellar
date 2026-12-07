import { createError, deleteCookie, getCookie, getHeader, isError, setCookie } from 'h3'
import type { H3Event } from 'h3'
import { verifiedCloudUser } from './cloud-development'

export const googleSubject = /^\d{1,255}$/
const refreshLifetime = 7 * 24 * 60 * 60

export type GoogleSessionConfig = {
  connection: { url: string; key: string }
  subject: string
  accessCookieSeconds: number
  origin: string
  apiPath: string
  cookiePrefix: string
  cookiePath: string
}

function sessionCookies(config: GoogleSessionConfig) {
  const prefix = config.cookiePrefix
  return {
    access: prefix + 'access', refresh: prefix + 'refresh', verifier: prefix + 'pkce',
    options: { httpOnly: true, sameSite: 'lax' as const, secure: config.origin.startsWith('https:'), path: config.cookiePath },
  }
}

// A form POST initiated by the preview UI carries the browser's Origin header.
export function requireAccountOrigin(event: H3Event, config: GoogleSessionConfig) {
  if (getHeader(event, 'origin') !== config.origin) throw createError({ statusCode: 403, statusMessage: 'Invalid request origin' })
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export async function startGoogleSession(event: H3Event, config: GoogleSessionConfig) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const { verifier: verifierName, options } = sessionCookies(config)
  setCookie(event, verifierName, verifier, { ...options, path: config.apiPath + '/callback', maxAge: 300 })
  const authorize = new URL('/auth/v1/authorize', config.connection.url)
  authorize.search = new URLSearchParams({
    provider: 'google', redirect_to: config.origin + config.apiPath + '/callback',
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: 's256', scopes: 'openid email profile',
  }).toString()
  return authorize.toString()
}

async function tokenRequest(connection: GoogleSessionConfig['connection'], grant: 'pkce' | 'refresh_token', body: object) {
  let response: Response
  try {
    response = await fetch(connection.url + '/auth/v1/token?grant_type=' + grant, {
      method: 'POST',
      headers: { apikey: connection.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'Authentication unavailable' })
  }
  if ([400, 401, 403, 422].includes(response.status)) {
    throw createError({ statusCode: 401, statusMessage: 'Invalid session' })
  }
  if (!response.ok) throw createError({ statusCode: 503, statusMessage: 'Authentication unavailable' })
  const session = await response.json().catch(() => null)
  if (!session || typeof session.access_token !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(session.access_token)
    || typeof session.refresh_token !== 'string' || !/^[\w-]+$/.test(session.refresh_token)
    || !Number.isSafeInteger(session.expires_in) || session.expires_in < 1) {
    throw createError({ statusCode: 502, statusMessage: 'Invalid authentication response' })
  }
  return { access: session.access_token as string, refresh: session.refresh_token as string, ttl: session.expires_in as number }
}

async function requireGoogleIdentity(config: GoogleSessionConfig, token: string) {
  const user = await verifiedCloudUser(config.connection, token)
  const identities: unknown = user.identities
  // Supabase verifies Google before recording the provider identity. User-editable metadata and email do not authorize.
  if (!Array.isArray(identities) || !identities.some(identity => {
    const subject: unknown = identity?.identity_data?.sub
    return identity?.provider === 'google' && typeof subject === 'string' && googleSubject.test(subject)
      && (config.subject === '' || subject === config.subject)
  })) {
    throw createError({ statusCode: 403, statusMessage: 'Google account not authorized' })
  }
  return { id: user.id }
}

function setSession(event: H3Event, config: GoogleSessionConfig, session: Awaited<ReturnType<typeof tokenRequest>>) {
  const { access, refresh, options } = sessionCookies(config)
  setCookie(event, access, session.access, { ...options, maxAge: Math.min(session.ttl, config.accessCookieSeconds) })
  setCookie(event, refresh, session.refresh, { ...options, maxAge: refreshLifetime })
}

async function revoke(connection: GoogleSessionConfig['connection'], token: string) {
  const response = await fetch(connection.url + '/auth/v1/logout?scope=local', {
    method: 'POST', headers: { apikey: connection.key, Authorization: 'Bearer ' + token },
    redirect: 'error', signal: AbortSignal.timeout(8000),
  }).catch(() => null)
  if (!response?.ok) throw createError({ statusCode: 503, statusMessage: 'Session revocation unavailable' })
}

export async function completeGoogleSession(event: H3Event, config: GoogleSessionConfig, code: unknown) {
  const cookies = sessionCookies(config)
  const verifier = getCookie(event, cookies.verifier)
  deleteCookie(event, cookies.verifier, { ...cookies.options, path: config.apiPath + '/callback' })
  if (!verifier || !/^[\w-]{43}$/.test(verifier) || typeof code !== 'string'
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(code)) {
    throw createError({ statusCode: 401, statusMessage: 'Invalid sign-in attempt' })
  }
  const session = await tokenRequest(config.connection, 'pkce', { auth_code: code, code_verifier: verifier })
  try {
    await requireGoogleIdentity(config, session.access)
  } catch (error) {
    await revoke(config.connection, session.access).catch(() => {})
    throw error
  }
  if (!config.subject) {
    // First sign-in creates the Google identity for an operator to pin. Never issue an application session here.
    deleteCookie(event, cookies.access, cookies.options)
    deleteCookie(event, cookies.refresh, cookies.options)
    await revoke(config.connection, session.access)
    return 'enrollment-required'
  }
  setSession(event, config, session)
  return 'authenticated'
}

export async function readGoogleSession(event: H3Event, config: GoogleSessionConfig) {
  if (!config.subject) return null
  const cookies = sessionCookies(config)
  const token = getCookie(event, cookies.access)
  const refresh = getCookie(event, cookies.refresh)
  if (token) {
    try {
      return { user: await requireGoogleIdentity(config, token), token }
    } catch (error) {
      if (!refresh || !isError(error) || error.statusCode !== 401) throw error
    }
  }
  if (!refresh) return null
  const session = await tokenRequest(config.connection, 'refresh_token', { refresh_token: refresh })
  const user = await requireGoogleIdentity(config, session.access)
  setSession(event, config, session)
  return { user, token: session.access }
}

export async function endGoogleSession(event: H3Event, config: GoogleSessionConfig) {
  // Clear locally even if the remote service is temporarily unavailable.
  try {
    const session = await readGoogleSession(event, config)
    if (session) await revoke(config.connection, session.token)
  } finally {
    const { access, refresh, verifier, options } = sessionCookies(config)
    deleteCookie(event, access, options)
    deleteCookie(event, refresh, options)
    deleteCookie(event, verifier, { ...options, path: config.apiPath + '/callback' })
  }
}
