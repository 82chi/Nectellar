import type { OrbitEvent } from './models'
import type { createNectellarDatabase } from './database'
import { addDays, dayDistance, isDateKey } from '../utils/orbit-dates.ts'

export type OrbitInput = Omit<OrbitEvent, 'id' | 'createdAt' | 'updatedAt'>
export const orbitColors = ['blue', 'orange', 'green'] as const
export type OrbitInputIssue = 'title' | 'date' | 'dateOrder' | 'startTime' | 'endTime' | 'timeOrder' | 'color' | 'memo'
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export class OrbitConflict extends Error {}
export class OrbitValidationError extends Error {
  readonly issue: OrbitInputIssue

  constructor(issue: OrbitInputIssue) {
    super(issue)
    this.issue = issue
  }
}

export function orbitInputIssue(input: OrbitInput): OrbitInputIssue | undefined {
  if (typeof input.title !== 'string' || !input.title.trim()) return 'title'
  if (!isDateKey(input.startDate) || !isDateKey(input.endDate) || typeof input.allDay !== 'boolean') return 'date'
  if (input.endDate < input.startDate) return 'dateOrder'
  if (!orbitColors.includes(input.color)) return 'color'
  if (typeof input.memo !== 'string') return 'memo'
  if (input.allDay) {
    if (input.startTime !== null) return 'startTime'
    if (input.endTime !== null) return 'endTime'
    return
  }
  if (typeof input.startTime !== 'string' || !timePattern.test(input.startTime)) return 'startTime'
  if (input.endTime !== null && (typeof input.endTime !== 'string' || !timePattern.test(input.endTime))) return 'endTime'
  if (input.startDate === input.endDate && input.endTime !== null && input.endTime <= input.startTime) return 'timeOrder'
}

function validatedInput<Input extends OrbitInput>(input: Input): Input {
  const issue = orbitInputIssue(input)
  if (issue) throw new OrbitValidationError(issue)
  return { ...input, title: input.title.trim() }
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

function validatedEvent(event: OrbitEvent): OrbitEvent {
  if (typeof event.id !== 'string' || !event.id.trim()
    || !isTimestamp(event.createdAt) || !isTimestamp(event.updatedAt) || event.updatedAt < event.createdAt) {
    throw new Error('Invalid ORBiT event metadata')
  }
  return validatedInput(event)
}

function requireSnapshot(current: OrbitEvent | undefined, expected: OrbitEvent) {
  if (!current || (Object.keys(expected) as (keyof OrbitEvent)[]).some(key => current[key] !== expected[key])) {
    throw new OrbitConflict('The event was edited or deleted')
  }
}

function randomEventId() {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
}

export function createOrbitRepository(
  database: Pick<ReturnType<typeof createNectellarDatabase>, 'readAll' | 'mutateRecord'>,
  newId = randomEventId,
  now = () => new Date(),
) {
  function createEvent(input: OrbitInput): OrbitEvent {
    const timestamp = now().toISOString()
    return validatedEvent({ ...input, id: newId(), createdAt: timestamp, updatedAt: timestamp })
  }

  return {
    async list() {
      return (await database.readAll('orbitEvents')).map(validatedEvent)
    },
    async add(input: OrbitInput) {
      const event = createEvent(input)
      await database.mutateRecord('orbitEvents', event.id, () => [{ kind: 'add', record: event }])
      return event
    },
    async update(expected: OrbitEvent, input: OrbitInput) {
      const updatedAt = new Date(Math.max(now().getTime(), Date.parse(expected.updatedAt) + 1)).toISOString()
      const updated = validatedEvent({ ...input, id: expected.id, createdAt: expected.createdAt, updatedAt })
      await database.mutateRecord('orbitEvents', expected.id, current => {
        requireSnapshot(current, expected)
        return [{ kind: 'put', record: updated }]
      })
      return updated
    },
    async remove(expected: OrbitEvent) {
      await database.mutateRecord('orbitEvents', expected.id, current => {
        requireSnapshot(current, expected)
        return [{ kind: 'delete', id: expected.id }]
      })
    },
    async duplicate(expected: OrbitEvent, dates: readonly string[]) {
      const selected = [...new Set(dates)].sort()
      if (!selected.length || selected.some(date => !isDateKey(date) || date === expected.startDate)) {
        throw new OrbitValidationError('date')
      }
      const duration = dayDistance(expected.startDate, expected.endDate)
      const copies = selected.map(startDate => createEvent({ ...expected, startDate, endDate: addDays(startDate, duration) }))
      await database.mutateRecord('orbitEvents', expected.id, current => {
        requireSnapshot(current, expected)
        return copies.map(record => ({ kind: 'add', record }))
      })
      return copies
    },
  }
}
