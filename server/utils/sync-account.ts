import { createError, getHeader, getMethod, getQuery, readBody } from 'h3'
import type { H3Event } from 'h3'
import { cloudRPC, parseMutation } from './cloud-development'
import { readGoogleSession, requireAccountOrigin } from './google-session'
import type { GoogleSessionConfig } from './google-session'
import { externalUrl } from '../../app/utils/rush'
import { isWeatherLocation } from '../../app/data/preferences'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cursor(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value)
    && (value.length < 19 || value <= '9223372036854775807')
}

function invalid(): never {
  throw createError({ statusCode: 422, statusMessage: 'Invalid sync request' })
}

export function parseSyncMutation(input: unknown) {
  if (!record(input) || !Object.keys(input).every(key => ['operation', 'requestId', 'payload'].includes(key))) {
    return invalid()
  }
  const { operation, requestId, payload } = input
  if (typeof operation !== 'string' || typeof requestId !== 'string' || !uuid.test(requestId) || !record(payload)) {
    return invalid()
  }
  const [group, action] = operation.split('.')
  if (group === 'orbit' || group === 'task') {
    if (operation !== group + '.' + action) return invalid()
    return parseMutation(group === 'orbit' ? 'orbit' : 'shredder', { action, requestId, payload })
  }
  if (Object.keys(payload).length !== 2 || !cursor(payload.revision) || !Object.hasOwn(payload, 'value')) return invalid()
  const { value } = payload
  if (operation === 'rush.replace') {
    if (!Array.isArray(value) || value.some(entry => !record(entry)
      || typeof entry.url !== 'string' || !externalUrl(entry.url)
      || ('iconUrl' in entry && (typeof entry.iconUrl !== 'string' || !externalUrl(entry.iconUrl))))) return invalid()
  } else if (operation === 'preference.language') {
    if (value !== 'ja' && value !== 'en') return invalid()
  } else if (operation === 'preference.theme') {
    if (value !== 'light' && value !== 'dark') return invalid()
  } else if (operation === 'preference.weather') {
    if (!record(value) || (value.mode !== 'manual' && value.mode !== 'auto')
      || (value.location !== null && !isWeatherLocation(value.location))) return invalid()
  } else {
    return invalid()
  }
  return { p_operation: operation, p_request_id: requestId, p_payload: payload }
}

export async function handleAccountSync(event: H3Event, config: GoogleSessionConfig, profile: 'nectellar_api' | 'nectellar_sync_api') {
  const method = getMethod(event)
  if (method !== 'GET' && method !== 'POST') throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  if (method === 'POST') requireAccountOrigin(event, config)
  const session = await readGoogleSession(event, config)
  if (!session) throw createError({ statusCode: 401, statusMessage: 'Google session required' })
  const owner = getHeader(event, 'x-nectellar-sync-owner')
  if ((method === 'POST' || owner !== undefined) && owner !== session.user.id) {
    throw createError({ statusCode: 403, statusMessage: 'Sync account changed' })
  }
  // A full-sync tab must not treat a Rush-only snapshot as its entire workspace.
  const scope = getHeader(event, 'x-nectellar-sync-scope')
  if (scope !== 'rush-v2' && scope !== 'records-v3') {
    throw createError({ statusCode: 426, statusMessage: 'Reload required' })
  }
  if (method === 'GET') {
    const { after } = getQuery(event)
    if (after !== undefined && !cursor(after)) return invalid()
    const result = await cloudRPC(config.connection, session.token, 'sync_read', { p_after: after ?? null }, profile)
    if (!record(result) || !record(result.data) || !record(result.revisions)) throw createError({ statusCode: 502 })
    if (scope === 'records-v3') return {
      owner: result.owner, cursor: result.cursor,
      data: { orbit: result.data.orbit, shredder: result.data.shredder },
    }
    return {
      owner: result.owner, cursor: result.cursor, revisions: { rush: result.revisions.rush },
      data: result.data.rush === undefined ? {} : { rush: result.data.rush },
    }
  }
  if (getHeader(event, 'content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw createError({ statusCode: 415, statusMessage: 'JSON required' })
  }
  const bytes = getHeader(event, 'content-length')
  if (!bytes || getHeader(event, 'transfer-encoding')) {
    throw createError({ statusCode: 411, statusMessage: 'Content length required' })
  }
  if (!/^\d+$/.test(bytes) || Number(bytes) > 1024 * 1024) {
    throw createError({ statusCode: 413, statusMessage: 'Sync request too large' })
  }
  const body:unknown = await readBody(event)
  if (scope === 'records-v3') {
    if (!record(body) || !['orbit.record','task.record','task.order'].includes(String(body.operation))
      || typeof body.requestId !== 'string' || !uuid.test(body.requestId) || !record(body.payload)
      || !cursor(body.payload.revision)) return invalid()
    if (body.operation === 'task.order') {
      const ids = body.payload.ids
      if (!Array.isArray(ids) || ids.length > 10000 || new Set(ids).size !== ids.length
        || ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 200)) return invalid()
    } else if (typeof body.payload.id !== 'string') return invalid()
    return cloudRPC(config.connection, session.token, 'sync_write',
      { p_operation:body.operation, p_request_id:body.requestId, p_payload:body.payload }, profile)
  }
  const mutation = parseSyncMutation(body)
  if (mutation.p_operation !== 'rush.replace') return invalid()
  return cloudRPC(config.connection, session.token, 'sync_write', mutation, profile)
}
