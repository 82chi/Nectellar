import { getRequestURL } from 'h3'
import type { H3Event } from 'h3'
import { googleSubject } from './google-session'
import type { GoogleSessionConfig } from './google-session'

export const developmentSupabaseUrl = 'https://cggekavwntpgztxxonhs.supabase.co'
const productionOrigin = 'https://nectellar.vercel.app'
const apiPath = '/api/account'

export function productionAccountConfig(event: H3Event): (GoogleSessionConfig & {
  syncProfile: 'nectellar_sync_api' | null
}) | null {
  if (import.meta.dev) return null
  const { account, public: ui } = useRuntimeConfig(event)
  if (String(account.enabled) !== 'true' || String(ui.accountEnabled) !== 'true') return null
  const { supabaseUrl: url, publishableKey: key } = account
  const env = (globalThis as typeof globalThis & { process?: { env?: Record<string, string> } }).process?.env
  const subject = env?.NUXT_ACCOUNT_ALLOWED_GOOGLE_SUBJECT ?? String(account.allowedGoogleSubject)
  const preview = env?.VERCEL_ENV === 'preview'
  const production = env?.VERCEL_ENV === 'production'
  const origin = account.origin || (preview && env?.VERCEL_URL ? 'https://' + env.VERCEL_URL : '')
  if ((!preview && !production)
    || (production && (origin !== productionOrigin || url === developmentSupabaseUrl))
    || (preview && (origin === productionOrigin || !/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin)
      || url !== developmentSupabaseUrl))
    || !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)
    || !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)
    || !googleSubject.test(subject)
    || getRequestURL(event, { xForwardedHost: false }).origin !== origin) return null
  return {
    connection: { url, key }, subject, origin, apiPath, cookiePath: apiPath, accessCookieSeconds: 3600,
    cookiePrefix: preview ? 'nectellar-preview-' : 'nectellar-account-',
    syncProfile: String(account.syncEnabled) === 'true' && String(ui.syncWorkspace) === 'true' ? 'nectellar_sync_api' : null,
  }
}
