import type { ShredderHistoryEvent, ShredderTask } from '../data/models'
import { dayDistance, tokyoToday } from './orbit-dates.ts'

export const undoDuration = 3000
export const taskStatuses = ['open', 'inProgress', 'completed'] as const
export const nextTaskStatus = { open: 'inProgress', inProgress: 'completed', completed: 'open' } as const

function compareTasks(left: ShredderTask, right: ShredderTask) {
  return (left.position ?? Infinity) - (right.position ?? Infinity)
    || Number(right.starred) - Number(left.starred)
    || (left.due?.date ?? '9999-99-99').localeCompare(right.due?.date ?? '9999-99-99')
    || (left.due?.time ?? '24:00').localeCompare(right.due?.time ?? '24:00')
    || left.createdAt.localeCompare(right.createdAt)
    || left.id.localeCompare(right.id)
}

export function isTaskOverdue(task: ShredderTask, now: number) {
  if (!task.due || task.status === 'completed') return false
  const { date, time } = task.due
  return time === null ? date < tokyoToday(new Date(now)) : now > Date.parse(date + 'T' + time + ':00+09:00')
}

export function undoAvailable(task: ShredderTask, event: ShredderHistoryEvent | undefined, now: number) {
  return task.status === 'completed' && !task.deletedAt && event?.kind === 'completed'
    && task.currentCompletionId === event.id && event.taskId === task.id
    && now < Date.parse(event.occurredAt) + undoDuration
}

export function byDate(tasks: ShredderTask[], now: number) {
  const today = tokyoToday(new Date(now))
  const distance = (task: ShredderTask) => task.due ? Math.abs(dayDistance(today, task.due.date)) : Infinity
  return tasks.sort(compareTasks).sort((left, right) => distance(left) - distance(right))
}

export function activeTasks(tasks: readonly ShredderTask[]) {
  return tasks.filter(task => !task.deletedAt && task.status !== 'completed').sort(compareTasks)
}

function searchKey(text: string) {
  return text.trim().normalize('NFKC').toLowerCase()
}

export function taskRows(
  tasks: readonly ShredderTask[],
  history: readonly ShredderHistoryEvent[],
  query: string,
  now: number,
) {
  const events = new Map(history.map(event => [event.id, event]))
  const search = searchKey(query)
  return byDate(tasks.filter(task => !task.deletedAt
    && (task.status !== 'completed' || undoAvailable(task, events.get(task.currentCompletionId ?? ''), now))
    && searchKey(task.title).includes(search)), now)
}

type Completion = Extract<ShredderHistoryEvent, { kind: 'completed' }>

export function completedByDate(history: readonly ShredderHistoryEvent[]) {
  const groups = new Map<string, Completion[]>()
  const completions = history.filter(event => event.kind === 'completed')
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || left.id.localeCompare(right.id))
  for (const event of completions) {
    const date = tokyoToday(new Date(event.occurredAt))
    const group = groups.get(date)
    if (group) group.push(event)
    else groups.set(date, [event])
  }
  return groups
}
