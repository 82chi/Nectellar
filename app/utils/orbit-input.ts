import type { OrbitEvent } from '../data/models'
import { isDateKey } from './orbit-dates.ts'

export type OrbitInput = Omit<OrbitEvent, 'id' | 'createdAt' | 'updatedAt' | 'sourceTaskId'>
export const orbitColors = ['blue', 'green', 'orange'] as const
export type OrbitInputIssue = 'title' | 'date' | 'dateOrder' | 'startTime' | 'endTime' | 'timeOrder' | 'color' | 'memo'
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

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
