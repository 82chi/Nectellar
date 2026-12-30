import { changeItems, workBlock } from '../utils/work-block.ts'
import type { ShredAction } from '../utils/work-block.ts'
import type { OrbitEvent } from './models'
import type { createNectellarDatabase } from './database'
import { addDays, dayDistance, isDateKey } from '../utils/orbit-dates.ts'

import { orbitInputIssue } from '../utils/orbit-input.ts'
import type { OrbitInput, OrbitInputIssue } from '../utils/orbit-input.ts'

export { orbitColors, orbitInputIssue } from '../utils/orbit-input.ts'
export type { OrbitInput, OrbitInputIssue } from '../utils/orbit-input.ts'

export class OrbitConflict extends Error {}
export class OrbitValidationError extends Error {
  readonly issue: OrbitInputIssue

  constructor(issue: OrbitInputIssue) {
    super(issue)
    this.issue = issue
  }
}

function validatedInput<Input extends OrbitInput>(input: Input): Input {
  const range = workBlock(input.title.trim())
  if (range) input = { ...input, ...range, endDate: input.startDate, allDay: false }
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

function requireSnapshot(current: OrbitEvent | undefined, expected: OrbitEvent): asserts current is OrbitEvent {
  const changed = (key: keyof OrbitEvent) => key === 'shreds'
    ? JSON.stringify(current?.shreds) !== JSON.stringify(expected.shreds)
    : current?.[key] !== expected[key]
  if (expected.sourceTaskId || !current || (Object.keys(expected) as (keyof OrbitEvent)[]).some(changed)) {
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
    async changeShred(expected: OrbitEvent, action: ShredAction) {
      if (expected.sourceTaskId || !workBlock(expected.title)) throw new OrbitConflict()
      await database.mutateRecord('orbitEvents', expected.id, current => {
        requireSnapshot(current, expected)
        const shreds = changeItems(current, action, newId)
        const updatedAt = new Date(Math.max(now().getTime(), Date.parse(expected.updatedAt) + 1)).toISOString()
        return [{ kind: 'put', record: { ...current, shreds, updatedAt } }]
      })
    },
    async update(expected: OrbitEvent, input: OrbitInput) {
      const updatedAt = new Date(Math.max(now().getTime(), Date.parse(expected.updatedAt) + 1)).toISOString()
      const updated = validatedEvent({ ...input, shreds: expected.shreds?.map(item => ({ ...item })), id: expected.id, createdAt: expected.createdAt, updatedAt })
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
      if (expected.sourceTaskId) throw new OrbitConflict()
      const selected = [...new Set(dates)].sort()
      if (!selected.length || selected.some(date => !isDateKey(date) || date === expected.startDate)) {
        throw new OrbitValidationError('date')
      }
      const duration = dayDistance(expected.startDate, expected.endDate)
      const copies = selected.map(startDate => createEvent({ ...expected, shreds: expected.shreds?.map(item => ({ ...item })), startDate, endDate: addDays(startDate, duration) }))
      await database.mutateRecord('orbitEvents', expected.id, current => {
        requireSnapshot(current, expected)
        return copies.map(record => ({ kind: 'add', record }))
      })
      return copies
    },
  }
}
