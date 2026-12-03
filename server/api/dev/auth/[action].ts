import { createError, defineEventHandler, getMethod, getQuery, getRouterParam, isError, sendRedirect, setHeader, setResponseStatus } from 'h3'
import {
  completeDevelopmentGoogle, developmentGoogleConfig, developmentGoogleSession, endDevelopmentGoogle,
  requireDevelopmentOrigin, startDevelopmentGoogle,
} from '../../../utils/google-development'

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'no-store')
  setHeader(event, 'Referrer-Policy', 'no-referrer')
  const config = developmentGoogleConfig(event)
  const action = getRouterParam(event, 'action')
  const method = getMethod(event)
  try {
    if (!config) throw createError({ statusCode: 404, statusMessage: 'Not found' })
    if (action === 'session' && method === 'GET') {
      const session = await developmentGoogleSession(event, config)
      return { user: session?.user ?? null }
    }
    if (action === 'start' && method === 'POST') {
      requireDevelopmentOrigin(event)
      return sendRedirect(event, await startDevelopmentGoogle(event, config), 303)
    }
    if (action === 'callback' && method === 'GET') {
      try {
        await completeDevelopmentGoogle(event, config, getQuery(event).code)
        return sendRedirect(event, '/auth/login', 303)
      } catch {
        return sendRedirect(event, '/auth/login?error=oauth', 303)
      }
    }
    if (action === 'logout' && method === 'POST') {
      requireDevelopmentOrigin(event)
      await endDevelopmentGoogle(event, config)
      return sendRedirect(event, '/auth/login', 303)
    }
    throw createError({ statusCode: 404, statusMessage: 'Not found' })
  } catch (error) {
    const statusCode = isError(error) ? error.statusCode : 500
    setResponseStatus(event, statusCode)
    return { statusCode, statusMessage: statusCode < 500 && isError(error) ? error.statusMessage : 'Development auth request failed' }
  }
})
