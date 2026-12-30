import type { OrbitEvent, Shred, ShredderTask } from '../data/models'
import { clock, minutes, step } from './orbit-timeline.ts'

export function workBlock(title: string) {
  const match = /^W([01][0-9]|2[0-3])([0-5][0-9])-([01][0-9]|2[0-3])([0-5][0-9])$/.exec(title)
  if (!match || match[0] !== title) return
  const startTime = match[1] + ':' + match[2]
  const endTime = match[3] + ':' + match[4]
  if (startTime < endTime) return { startTime, endTime }
}

export function displayColor(event: OrbitEvent) {
  return workBlock(event.title) ? 'orange' : event.color
}

export function taskBlock(task: ShredderTask): OrbitEvent | undefined {
  const range = workBlock(task.title)
  if (!range || !task.due || task.deletedAt) return
  return {
    id: 'task:' + task.id, sourceTaskId: task.id, title: task.title,
    startDate: task.due.date, endDate: task.due.date, ...range,
    allDay: false, color: 'orange', memo: '', shreds: task.shreds,
    createdAt: task.createdAt, updatedAt: task.updatedAt,
  }
}

type Times = { startTime?: string; endTime?: string }
export type ShredAction = ({ title: string } & Times) | { id: string; completed: boolean; inProgress?: boolean }
  | { id: string; times: Times }
  | { id: string; title: string; previousTitle: string }

export function sortedShreds(items: readonly Shred[]) {
  return [...items].sort((a, b) => (a.startTime ?? '24:00').localeCompare(b.startTime ?? '24:00'))
}

export function shredStatus(item: Shred) {
  return item.completed ? 'completed' : item.inProgress ? 'inProgress' : 'open'
}

export function shredOptions(range: ReturnType<typeof workBlock>, start = '') {
  if (!range) return []
  const lower = minutes(start || range.startTime)
  const upper = minutes(range.endTime)
  const options: string[] = []
  for (let point = Math.ceil(lower / step) * step; point <= upper; point += step) {
    if (start ? point > lower : point < upper) options.push(clock(point))
  }
  return options
}

export function validShredTime(range: ReturnType<typeof workBlock>, start: string, end: string) {
  if (!start && !end) return true
  return !!start && !!end && shredOptions(range).includes(start) && shredOptions(range, start).includes(end)
}

export function changeItems(parent: { title: string; shreds?: readonly Shred[] }, action: ShredAction, newId: () => string) {
  const items = parent.shreds ?? []
  const range = workBlock(parent.title)
  if ('id' in action) {
    if (!items.some(item => item.id === action.id)) throw new Error('Missing item')
    return items.map(item => {
      if (item.id !== action.id) return item
      if ('title' in action) {
        const title = action.title.trim()
        if (!title || title.length > 500 || item.title !== action.previousTitle) throw new Error('Invalid or stale title')
        return { ...item, title }
      }
      if ('times' in action) {
        const { startTime, endTime } = action.times
        if (!range || !validShredTime(range, startTime ?? '', endTime ?? '')) throw new Error('Invalid time')
        const updated = { ...item }
        delete updated.startTime
        delete updated.endTime
        return startTime && endTime ? { ...updated, startTime, endTime } : updated
      }
      const updated = { ...item, completed: action.completed }
      delete updated.inProgress
      if (range && action.inProgress && !action.completed) updated.inProgress = true
      return updated
    })
  }
  const title = action.title.trim()
  if (!title || title.length > 500 || items.length >= 200 || !validShredTime(range, action.startTime ?? '', action.endTime ?? '')) {
    throw new Error('Invalid item')
  }
  const times = action.startTime && action.endTime ? { startTime: action.startTime, endTime: action.endTime } : {}
  return [...items, { ...times, title, id: newId(), completed: false }]
}
