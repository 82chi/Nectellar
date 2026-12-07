import { getRequestURL } from 'h3'
import type { H3Event } from 'h3'
import { isLocalAddress, localSupabase } from './cloud-development'
import { googleSubject } from './google-session'
import type { GoogleSessionConfig } from './google-session'
import { developmentSupabaseUrl } from './production-account'

const loopbackOrigin = 'http://127.0.0.1:4324'

export function developmentGoogleConfig(event: H3Event): (GoogleSessionConfig & { hosted: boolean }) | null {
  const address = event.node.req.socket.remoteAddress
  if (!import.meta.dev || (address && !isLocalAddress(address))) return null
  const { cloudDevelopment, googleDevelopment } = useRuntimeConfig(event)
  if (String(cloudDevelopment.enabled) !== 'true' || String(googleDevelopment.enabled) !== 'true') return null
  const origin = getRequestURL(event, { xForwardedHost: false }).origin
  const httpsOrigin = String(googleDevelopment.httpsOrigin)
  const secure = origin !== loopbackOrigin
  // Only a fixed tailnet name on a loopback-bound server may use the HTTPS path.
  if (secure && (origin !== httpsOrigin || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(httpsOrigin))) return null
  const { url, publishableKey: key } = cloudDevelopment
  const hosted = url === developmentSupabaseUrl
  const connection = hosted && /^sb_publishable_[A-Za-z0-9_-]+$/.test(key) ? { url, key } : localSupabase(url, key)
  const subject = String(googleDevelopment.allowedSubject)
  const accessCookieSeconds = Number(googleDevelopment.accessCookieSeconds)
  if (!connection || (!googleSubject.test(subject) && !(hosted && !secure && subject === ''))
    || !Number.isInteger(accessCookieSeconds) || accessCookieSeconds < 1 || accessCookieSeconds > 3600) return null
  return {
    connection, hosted, subject, accessCookieSeconds, origin, apiPath: '/api/dev/auth',
    cookiePrefix: hosted ? 'nectellar-hosted-dev-' : 'nectellar-dev-',
    cookiePath: hosted ? '/api/dev/auth' : '/api/dev',
  }
}
