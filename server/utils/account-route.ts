import { createError, defineEventHandler, getHeader, getMethod, getQuery, getRouterParam, isError, sendNoContent, sendRedirect, setHeader, setResponseStatus } from 'h3'
import type { H3Event } from 'h3'
import { completeGoogleSession, endGoogleSession, readGoogleSession, requireAccountOrigin, startGoogleSession } from './google-session'
import type { GoogleSessionConfig } from './google-session'
import { handleAccountSync } from './sync-account'

export function accountHandler(configure: (event: H3Event) => (GoogleSessionConfig & {
  syncProfile: 'nectellar_api' | 'nectellar_sync_api' | null
}) | null) {
  return defineEventHandler(async event => {
    setHeader(event, 'Cache-Control', 'no-store')
    setHeader(event, 'Referrer-Policy', 'no-referrer')
    const config = configure(event)
    const action = getRouterParam(event, 'action')
    const method = getMethod(event)
    try {
      if (!config) throw createError({ statusCode: 404, statusMessage: 'Not found' })
      if (action === 'sync' && config.syncProfile) return await handleAccountSync(event, config, config.syncProfile)
      if (action === 'session' && method === 'GET') {
        const session = await readGoogleSession(event, config)
        return { user: session?.user ?? null }
      }
      if (action === 'start' && method === 'POST') {
        requireAccountOrigin(event, config)
        return sendRedirect(event, await startGoogleSession(event, config), 303)
      }
      if (action === 'callback' && method === 'GET') {
        try {
          const outcome = await completeGoogleSession(event, config, getQuery(event).code)
          const next = outcome === 'enrollment-required' ? '/auth/login?enrollment=pending' : '/auth/login'
          return sendRedirect(event, next, 303)
        } catch {
          return sendRedirect(event, '/auth/login?error=oauth', 303)
        }
      }
      if (action === 'logout' && method === 'POST') {
        requireAccountOrigin(event, config)
        await endGoogleSession(event, config)
        if (getHeader(event, 'accept') === 'application/json') return sendNoContent(event)
        return sendRedirect(event, '/auth/login', 303)
      }
      throw createError({ statusCode: 404, statusMessage: 'Not found' })
    } catch (error) {
      const statusCode = isError(error) ? error.statusCode : 500
      setResponseStatus(event, statusCode)
      return { statusCode, statusMessage: statusCode < 500 && isError(error) ? error.statusMessage : 'Account request failed' }
    }
  })
}
