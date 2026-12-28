import type { OrbitEvent, Shred, ShredderTask } from '../data/models'

export function workBlock(title: string) {
  const match = /^W([01][0-9]|2[0-3])([0-5][0-9])-([01][0-9]|2[0-3])([0-5][0-9])$/.exec(title)
  if (!match || match[0] !== title) return
  const startTime = match[1] + ':' + match[2]
  const endTime = match[3] + ':' + match[4]
  if (startTime < endTime) return { startTime, endTime }
}

export function taskBlock(task: ShredderTask): OrbitEvent | undefined {
  const range = workBlock(task.title)
  if (!range || !task.due || task.deletedAt) return
  return {
    id: 'task:' + task.id, sourceTaskId: task.id, title: task.title,
    startDate: task.due.date, endDate: task.due.date, ...range,
    allDay: false, color: 'blue', memo: '', shreds: task.shreds,
    createdAt: task.createdAt, updatedAt: task.updatedAt,
  }
}

export type ShredAction = { title: string; startTime?: string; endTime?: string } | { id: string; completed: boolean }

export function validShredTime(range: ReturnType<typeof workBlock>, start: string, end: string) {
  const clock = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
  return !!range && clock.test(start) && clock.test(end) && range.startTime <= start && start < end && end <= range.endTime
}

export function changeItems(parent: { title: string; shreds?: readonly Shred[] }, action: ShredAction, newId: () => string) {
  const items = parent.shreds ?? []
  if ('id' in action) {
    if (!items.some(item => item.id === action.id)) throw new Error('Missing item')
    return items.map(item => item.id === action.id ? { ...item, completed: action.completed } : item)
  }
  const range = workBlock(parent.title)
  const title = action.title.trim()
  if (!title || title.length > 500 || items.length >= 200 || (range && !validShredTime(range, action.startTime ?? '', action.endTime ?? ''))) {
    throw new Error('Invalid item')
  }
  return [...items, { ...action, title, id: newId(), completed: false }]
}
