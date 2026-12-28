import type { ShredderTask, ShredderHistoryEvent } from './models'
import type { createNectellarDatabase } from './database'
import { isDateKey } from '../utils/orbit-dates.ts'
import { activeTasks, taskStatuses, undoAvailable } from '../utils/shredder.ts'

export type TaskInput = Pick<ShredderTask, 'title' | 'status' | 'starred' | 'due' | 'memo'>
export type TaskIssue = 'invalidTitle' | 'invalidDue' | 'invalidTask'
export class TaskConflict extends Error {}
export class TaskValidationError extends Error {
  readonly issue: TaskIssue
  constructor(issue: TaskIssue) {
    super(issue)
    this.issue = issue
  }
}

const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

function validate(input: TaskInput): TaskInput {
  if (typeof input.title !== 'string' || !input.title.trim()) throw new TaskValidationError('invalidTitle')
  if (!taskStatuses.includes(input.status) || typeof input.starred !== 'boolean'
    || (input.memo !== undefined && typeof input.memo !== 'string')) throw new TaskValidationError('invalidTask')
  const due = input.due
  if (due !== null && (!due || !isDateKey(due.date)
    || (due.time !== null && (typeof due.time !== 'string' || !timePattern.test(due.time))))) {
    throw new TaskValidationError('invalidDue')
  }
  return {
    title: input.title.trim(), status: input.status, starred: input.starred,
    due: due && { date: due.date, time: due.time },
    ...(input.memo === undefined ? {} : { memo: input.memo }),
  }
}

function requireCurrent(task: ShredderTask | undefined, expected: ShredderTask): ShredderTask {
  if (!task || task.deletedAt || task.updatedAt !== expected.updatedAt) {
    throw new TaskConflict('The task was edited or deleted')
  }
  return task
}

function requireCompletion(task: ShredderTask, event: ShredderHistoryEvent | undefined) {
  if (event?.kind !== 'completed' || task.currentCompletionId !== event.id || task.id !== event.taskId) {
    throw new TaskConflict('The current completion has changed')
  }
  return event
}

function randomId() {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
}

export function createShredderRepository(
  database: Pick<ReturnType<typeof createNectellarDatabase>, 'readTaskSnapshot' | 'mutateTask' | 'reorderTasks'>,
  newId = randomId,
  now = () => new Date(),
) {
  function updatedAt(task: ShredderTask) {
    return new Date(Math.max(now().getTime(), Date.parse(task.updatedAt) + 1)).toISOString()
  }

  return {
    list: () => database.readTaskSnapshot(),
    async reorder(before: string[], after: string[]) {
      await database.reorderTasks(tasks => {
        const ids = activeTasks(tasks).map(task => task.id)
        const included = new Set(before)
        const visible = ids.filter(id => included.has(id))
        if (visible.length !== before.length || visible.some((id, i) => id !== before[i])
          || after.length !== before.length || new Set(after).size !== before.length
          || after.some(id => !included.has(id))) throw new TaskConflict('The order changed')
        let next = 0
        return ids.map(id => included.has(id) ? after[next++]! : id)
      })
    },
    async add(title: string, due: TaskInput['due']) {
      const fields = validate({ title, due, status: 'open', starred: false })
      const id = newId()
      await database.mutateTask(id, current => {
        if (current) throw new TaskConflict('Task ID already exists')
        const at = now().toISOString()
        return { task: { ...fields, id, createdAt: at, updatedAt: at, currentCompletionId: null, deletedAt: null } }
      })
    },
    async changeShred(taskId: string, action: { title: string } | { id: string; completed: boolean }) {
      await database.mutateTask(taskId, current => {
        if (!current || current.deletedAt) throw new TaskConflict()
        const items = current.shreds ?? []
        let shreds
        if ('title' in action) {
          const title = action.title.trim()
          if (!title || title.length > 500 || items.length >= 200) throw new TaskValidationError('invalidTask')
          shreds = [...items, { id: newId(), title, completed: false }]
        } else {
          const found = items.find(item => item.id === action.id)
          if (!found || found.completed === action.completed) throw new TaskConflict()
          shreds = items.map(item => item.id === action.id ? { ...item, completed: action.completed } : item)
        }
        return { task: { ...current, shreds, updatedAt: updatedAt(current) } }
      })
    },
    async updateMemo(id: string, previous: string, memo: string) {
      await database.mutateTask(id, current => {
        if (!current || current.deletedAt || (current.memo ?? '') !== previous) throw new TaskConflict()
        return { task: { ...current, memo, updatedAt: updatedAt(current) } }
      })
    },
    async update(expected: ShredderTask, input: TaskInput) {
      const fields = validate(input)
      await database.mutateTask(expected.id, (snapshot, completion) => {
        const current = requireCurrent(snapshot, expected)
        const at = updatedAt(current)
        const task = { ...current, ...fields, updatedAt: at }

        if (current.status !== 'completed' && fields.status === 'completed') {
          const id = newId()
          return {
            task: { ...task, currentCompletionId: id },
            addHistory: { id, taskId: task.id, kind: 'completed', occurredAt: at, from: current.status, title: task.title, starred: task.starred },
          }
        }
        if (current.status === 'completed' && fields.status !== 'completed') {
          const previous = requireCompletion(current, completion)
          return {
            task: { ...task, currentCompletionId: null },
            addHistory: { id: newId(), taskId: task.id, kind: 'reopened', occurredAt: at, completionId: previous.id, to: fields.status },
          }
        }
        return { task }
      })
    },
    async undo(expected: ShredderTask) {
      await database.mutateTask(expected.id, (snapshot, event) => {
        const current = requireCurrent(snapshot, expected)
        const completion = requireCompletion(current, event)
        if (!undoAvailable(current, completion, now().getTime())) throw new TaskConflict('The undo period expired')
        return {
          task: { ...current, status: completion.from, currentCompletionId: null, updatedAt: updatedAt(current) },
          deleteHistory: completion.id,
        }
      })
    },
    async remove(expected: ShredderTask) {
      await database.mutateTask(expected.id, snapshot => {
        const current = requireCurrent(snapshot, expected)
        const at = updatedAt(current)
        return { task: { ...current, updatedAt: at, deletedAt: at } }
      })
    },
  }
}
