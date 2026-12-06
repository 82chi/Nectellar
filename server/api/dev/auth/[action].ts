import { createError, defineEventHandler, getHeader, getMethod, getQuery, getRouterParam, isError, sendNoContent, sendRedirect, setHeader, setResponseStatus } from 'h3'
import {
  completeDevelopmentGoogle, developmentGoogleConfig, developmentGoogleSession, endDevelopmentGoogle,
  requireDevelopmentOrigin, startDevelopmentGoogle,
} from '../../../utils/google-development'
import { handleDevelopmentSync } from '../../../utils/sync-development'

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'no-store')
  setHeader(event, 'Referrer-Policy', 'no-referrer')
  const config = developmentGoogleConfig(event)
  const action = getRouterParam(event, 'action')
  const method = getMethod(event)
  try {
    if (!config) throw createError({ statusCode: 404, statusMessage: 'Not found' })
    if (action === 'sync') return await handleDevelopmentSync(event, config)
    if (action === 'session' && method === 'GET') {
      const session = await developmentGoogleSession(event, config)
      return { user: session?.user ?? null }
    }
    if (action === 'start' && method === 'POST') {
      requireDevelopmentOrigin(event, config)
      return sendRedirect(event, await startDevelopmentGoogle(event, config), 303)
    }
    if (action === 'callback' && method === 'GET') {
      try {
        const outcome = await completeDevelopmentGoogle(event, config, getQuery(event).code)
        const next = outcome === 'enrollment-required' ? '/auth/login?enrollment=pending' : '/auth/login'
        return sendRedirect(event, next, 303)
      } catch {
        return sendRedirect(event, '/auth/login?error=oauth', 303)
      }
    }
    if (action === 'logout' && method === 'POST') {
      requireDevelopmentOrigin(event, config)
      await endDevelopmentGoogle(event, config)
      if (getHeader(event, 'accept') === 'application/json') return sendNoContent(event)
      return sendRedirect(event, '/auth/login', 303)
    }
    throw createError({ statusCode: 404, statusMessage: 'Not found' })
  } catch (error) {
    const statusCode = isError(error) ? error.statusCode : 500
    setResponseStatus(event, statusCode)
    return { statusCode, statusMessage: statusCode < 500 && isError(error) ? error.statusMessage : 'Development request failed' }
  }
})
