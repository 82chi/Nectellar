import type { OrbitInput } from '../../app/utils/orbit-input'
import { orbitInputIssue } from '../../app/utils/orbit-input'
import { isDateKey } from '../../app/utils/orbit-dates'
import { createError } from 'h3'

export const isLocalAddress = (address?: string) =>
  address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'

export function localSupabase(url: string, key: string) {
  if (url !== 'http://127.0.0.1:55321' || !isPublishableKey(key)) return null
  return { url, key }
}

function isPublishableKey(key: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true
  if (!isJWT(key)) return false
  try {
    const payload = JSON.parse(atob(key.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/')))
    return payload?.role === 'anon'
  } catch {
    return false
  }
}

function isJWT(value: string) {
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)
}

export function requireToken(header: string | undefined) {
  const token = header?.match(/^Bearer ([^\s]+)$/i)?.[1]
  if (!token || !isJWT(token)) throw createError({ statusCode: 401, statusMessage: 'Bearer token required' })
  return token
}

export type CloudResource = 'orbit' | 'shredder'

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function keys(value: Record<string, unknown>, allowed: readonly string[]) {
  return Object.keys(value).every(key => allowed.includes(key))
}

function exact(value: Record<string, unknown>, expected: readonly string[]) {
  return Object.keys(value).length === expected.length && keys(value, expected)
}

function invalid(): never {
  throw createError({ statusCode: 422, statusMessage: 'Invalid cloud mutation' })
}

function validTask(input: unknown, creating: boolean) {
  if (!object(input) || Object.keys(input).length === 0) return false
  if (!keys(input, creating ? ['title', 'memo', 'due'] : ['title', 'memo', 'due', 'status', 'starred'])) return false
  if ((creating || 'title' in input) && (typeof input.title !== 'string' || !input.title.trim())) return false
  if ('memo' in input && typeof input.memo !== 'string') return false
  if ('status' in input && input.status !== 'open' && input.status !== 'inProgress' && input.status !== 'completed') return false
  if ('starred' in input && typeof input.starred !== 'boolean') return false
  const due = input.due
  return !('due' in input) || due === null || (object(due) && exact(due, ['date', 'time'])
    && isDateKey(due.date) && (due.time === null || (typeof due.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(due.time))))
}

export function parseMutation(resource: CloudResource, input: unknown) {
  if (!object(input) || !exact(input, ['action', 'requestId', 'payload'])) return invalid()
  const { action, requestId, payload } = input
  if (!object(payload) || typeof requestId !== 'string'
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) return invalid()
  const change = ['id', 'revision']
  if (action !== 'create' && (typeof payload.id !== 'string' || !payload.id.trim()
    || typeof payload.revision !== 'string' || !/^[1-9]\d{0,18}$/.test(payload.revision)
    || (payload.revision.length === 19 && payload.revision > '9223372036854775807'))) return invalid()

  if (resource === 'orbit') {
    if (action === 'create' || action === 'update') {
      const event = payload.event
      if (!exact(payload, action === 'create' ? ['event'] : [...change, 'event']) || !object(event)
        || !exact(event, ['title', 'startDate', 'endDate', 'allDay', 'startTime', 'endTime', 'color', 'memo'])
        || orbitInputIssue(event as unknown as OrbitInput)) return invalid()
      return { p_operation: 'orbit.' + action, p_request_id: requestId, p_payload: payload }
    }
    if (action === 'duplicate' && exact(payload, [...change, 'dates'])
      && Array.isArray(payload.dates) && payload.dates.length && payload.dates.every(isDateKey)) {
      return { p_operation: 'orbit.duplicate', p_request_id: requestId, p_payload: payload }
    }
    if (action === 'delete' && exact(payload, change)) {
      return { p_operation: 'orbit.delete', p_request_id: requestId, p_payload: payload }
    }
    return invalid()
  }

  if ((action === 'create' || action === 'update') && exact(payload, action === 'create' ? ['task'] : [...change, 'task'])
    && validTask(payload.task, action === 'create')) {
    return { p_operation: 'task.' + action, p_request_id: requestId, p_payload: payload }
  }
  if ((action === 'undo' || action === 'delete') && exact(payload, change)) {
    return { p_operation: 'task.' + action, p_request_id: requestId, p_payload: payload }
  }
  return invalid()
}

type LocalSupabase = NonNullable<ReturnType<typeof localSupabase>>
type ApiProfile = 'nectellar_api' | 'nectellar_sync_api'

async function callSupabase(connection: LocalSupabase, token: string, path: string, body?: object, profile: ApiProfile = 'nectellar_api') {
  try {
    return await fetch(connection.url + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        apikey: connection.key, Authorization: 'Bearer ' + token,
        ...(body ? { 'Content-Type': 'application/json', 'Content-Profile': profile } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'Development database unavailable' })
  }
}

async function responseJSON(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'Invalid development database response' })
  }
}

export async function verifiedCloudUser(connection: LocalSupabase, token: string) {
  const response = await callSupabase(connection, token, '/auth/v1/user')
  if ([400, 401, 403].includes(response.status)) throw createError({ statusCode: 401, statusMessage: 'Invalid session' })
  if (!response.ok) throw createError({ statusCode: 503, statusMessage: 'Development auth unavailable' })
  const user = await responseJSON(response)
  if (!object(user) || typeof user.id !== 'string' || user.role !== 'authenticated' || user.is_anonymous !== false) {
    throw createError({ statusCode: 403, statusMessage: 'Authenticated account required' })
  }
  return { id: user.id, identities: user.identities }
}

const databaseErrors: Record<string, [number, string]> = {
  PT401: [401, 'Invalid session'],
  PT403: [403, 'Operation forbidden'],
  '42501': [403, 'Operation forbidden'],
  PT404: [404, 'Record not found'],
  PT409: [409, 'Revision or request conflict'],
  '40001': [409, 'Revision or request conflict'],
  '40P01': [409, 'Revision or request conflict'],
  PT422: [422, 'Invalid cloud mutation'],
  '22003': [422, 'Invalid cloud mutation'],
  '22007': [422, 'Invalid cloud mutation'],
  '22008': [422, 'Invalid cloud mutation'],
  '22P02': [422, 'Invalid cloud mutation'],
  '23502': [422, 'Invalid cloud mutation'],
  '23514': [422, 'Invalid cloud mutation'],
}

export async function cloudRPC(connection: LocalSupabase, token: string, rpc: 'cloud_read' | 'cloud_mutate' | 'sync_read' | 'sync_write', body: object, profile?: ApiProfile) {
  const response = await callSupabase(connection, token, '/rest/v1/rpc/' + rpc, body, profile)
  const result = await responseJSON(response)
  if (response.ok) return result
  const [statusCode, statusMessage] = (object(result) && typeof result.code === 'string'
    && Object.hasOwn(databaseErrors, result.code) ? databaseErrors[result.code] : undefined)
    ?? [502, 'Development database request failed']
  throw createError({ statusCode, statusMessage })
}
