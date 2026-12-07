import {
  createError, defineEventHandler, getHeader, getMethod, getRequestURL, getRouterParam, isError, readBody, setHeader, setResponseStatus,
} from 'h3'
import type { H3Event } from 'h3'
import { cloudRPC, isLocalAddress, localSupabase, parseMutation, requireToken, verifiedCloudUser } from '../../../utils/cloud-development'
import { developmentGoogleConfig } from '../../../utils/google-development'
import { readGoogleSession, requireAccountOrigin } from '../../../utils/google-session'
import { developmentSupabaseUrl } from '../../../utils/production-account'

async function handleCloud(event: H3Event) {
  // Nitro's local worker can receive the request through a named pipe.
  const address = event.node.req.socket.remoteAddress
  if (!import.meta.dev || (address && !isLocalAddress(address))
    || !['127.0.0.1', 'localhost', '[::1]'].includes(getRequestURL(event).hostname)) {
    throw createError({ statusCode: 404, statusMessage: 'Not found' })
  }
  const config = useRuntimeConfig(event).cloudDevelopment
  if (String(config.enabled) !== 'true' || config.url === developmentSupabaseUrl) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  const resource = getRouterParam(event, 'resource')
  if (resource !== 'orbit' && resource !== 'shredder') throw createError({ statusCode: 404, statusMessage: 'Not found' })
  const method = getMethod(event)
  if (method !== 'GET' && method !== 'POST') {
    setHeader(event, 'Allow', 'GET, POST')
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }

  const connection = localSupabase(config.url, config.publishableKey)
  if (!connection) throw createError({ statusCode: 503, statusMessage: 'Local development database not configured' })
  let token: string
  if (String(useRuntimeConfig(event).googleDevelopment.enabled) === 'true') {
    const google = developmentGoogleConfig(event)
    if (!google) throw createError({ statusCode: 404, statusMessage: 'Not found' })
    if (method === 'POST') requireAccountOrigin(event, google)
    const session = await readGoogleSession(event, google)
    if (!session) throw createError({ statusCode: 401, statusMessage: 'Google session required' })
    token = session.token
  } else {
    token = requireToken(getHeader(event, 'authorization'))
    await verifiedCloudUser(connection, token)
  }

  if (method === 'GET') return cloudRPC(connection, token, 'cloud_read', { p_resource: resource })
  if (getHeader(event, 'content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw createError({ statusCode: 415, statusMessage: 'JSON required' })
  }
  const length = getHeader(event, 'content-length')
  if (!length || getHeader(event, 'transfer-encoding')) {
    throw createError({ statusCode: 411, statusMessage: 'Content length required' })
  }
  if (!/^\d+$/.test(length) || Number(length) > 65536) {
    throw createError({ statusCode: 413, statusMessage: 'Request body too large' })
  }
  return cloudRPC(connection, token, 'cloud_mutate', parseMutation(resource, await readBody(event)))
}

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'no-store')
  try {
    return await handleCloud(event)
  } catch (error) {
    // Keep errors in this API's JSON response instead of invoking Nuxt's error page.
    const status = isError(error) ? error.statusCode : 500
    setResponseStatus(event, status)
    return {
      statusCode: status,
      statusMessage: isError(error) && status < 500 ? error.statusMessage : 'Development cloud request failed',
    }
  }
})
