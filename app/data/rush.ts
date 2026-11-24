import type { RushEntry } from './models'
import type { createNectellarDatabase } from './database'
import { normalizeRushUrl, selectRushEntries } from '../utils/rush.ts'

export type RushInput = { url: string; name: string; iconUrl: string; description: string }
export type RushIssue = 'invalidUrl' | 'invalidIcon' | 'invalidName' | 'invalidDescription'

export class RushInputError extends Error {
  readonly issue: RushIssue
  constructor(issue: RushIssue) {
    super(issue)
    this.issue = issue
  }
}
export class RushConflict extends Error {}

function validate(input: RushInput) {
  const url = normalizeRushUrl(input.url)
  const iconUrl = input.iconUrl.trim() ? normalizeRushUrl(input.iconUrl) : undefined
  const name = input.name.trim()
  const description = input.description.trim()
  if (!url) throw new RushInputError('invalidUrl')
  if (input.iconUrl.trim() && !iconUrl) throw new RushInputError('invalidIcon')
  if (!name || name.length > 100) throw new RushInputError('invalidName')
  if (description.length > 160) throw new RushInputError('invalidDescription')
  return { url, iconUrl, name, description }
}

function sameOrder(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function requireEntry(entries: RushEntry[], expected: RushEntry) {
  const current = entries.find(entry => entry.id === expected.id)
  if (!current || (Object.keys(expected) as (keyof RushEntry)[]).some(key => current[key] !== expected[key])
    || current.updatedAt !== expected.updatedAt) throw new RushConflict('The entry changed')
  return current
}

function randomId() {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID()
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function createRushRepository(
  database: Pick<ReturnType<typeof createNectellarDatabase>, 'readAll' | 'mutateRushEntries'>,
  newId = randomId,
  now = () => new Date(),
) {
  function updateStamp(entry: RushEntry) {
    const time = now().getTime()
    const previous = entry.updatedAt ? Date.parse(entry.updatedAt) : time - 1
    const at = new Date(Math.max(time, Number.isFinite(previous) ? previous + 1 : time)).toISOString()
    return { createdAt: entry.createdAt ?? at, updatedAt: at }
  }

  function reindex(entries: readonly RushEntry[]) {
    return entries.flatMap((entry, position) => entry.position === position
      ? [] : [{ ...entry, position, ...updateStamp(entry) }])
  }

  return {
    async list() {
      return selectRushEntries(await database.readAll('rushEntries'), '')
    },
    async add(input: RushInput) {
      const fields = validate(input)
      const id = newId()
      await database.mutateRushEntries(entries => {
        if (entries.some(entry => entry.id === id)) throw new RushConflict('The ID already exists')
        const ordered = selectRushEntries(entries, '')
        const at = now().toISOString()
        const entry: RushEntry = { ...fields, id, kind: 'webApp', position: ordered.length, createdAt: at, updatedAt: at }
        return { puts: [...reindex(ordered), entry] }
      })
    },
    async update(expected: RushEntry, input: RushInput) {
      const fields = validate(input)
      await database.mutateRushEntries(entries => {
        const current = requireEntry(entries, expected)
        return { puts: [{ ...current, ...fields, ...updateStamp(current) }] }
      })
    },
    async remove(expected: RushEntry) {
      await database.mutateRushEntries(entries => {
        requireEntry(entries, expected)
        const remaining = selectRushEntries(entries.filter(entry => entry.id !== expected.id), '')
        return { puts: reindex(remaining), deletedId: expected.id }
      })
    },
    async reorder(expected: readonly string[], order: readonly string[]) {
      await database.mutateRushEntries(entries => {
        const current = selectRushEntries(entries, '').map(entry => entry.id)
        const byId = new Map(entries.map(entry => [entry.id, entry]))
        if (!sameOrder(current, expected) || order.length !== current.length
          || new Set(order).size !== current.length || order.some(id => !byId.has(id))) {
          throw new RushConflict('The order changed')
        }
        return { puts: reindex(order.map(id => byId.get(id)!)) }
      })
    },
  }
}
