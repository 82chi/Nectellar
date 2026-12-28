import type { OrbitEvent, ShredderTask, ShredderHistoryEvent } from './models'

export type WorkspaceRecord =
  | { kind: 'orbit'; event: OrbitEvent }
  | { kind: 'task'; task: ShredderTask; history: ShredderHistoryEvent[] }

type Choice = 'keep' | 'pull' | 'push' | 'conflict'

// Compare model fields, not JSON key insertion order or DB history ordering.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, field]) => field !== undefined)
    entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    return '{' + entries.map(([key, field]) => JSON.stringify(key) + ':' + canonical(field)).join(',') + '}'
  }
  return JSON.stringify(value)
}

function content(record: WorkspaceRecord | null) {
  if (!record) return null
  if (record.kind === 'orbit') return canonical({ ...record.event, shreds: record.event.shreds ?? [] })
  return canonical({
    task: { ...record.task, memo: record.task.memo ?? '', shreds: record.task.shreds ?? [] },
    history: record.history.map(row => {
      const { undoUntil: _, ...event } = row as typeof row & {undoUntil?: string}
      return event
    }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  })
}

// undefined means this device never established a baseline for this ID.
// null is a confirmed absence, e.g. before an offline creation.
// A missing local row alone is never authorization to delete a cloud row.
export function reconcileRecord(
  base: WorkspaceRecord | null | undefined,
  local: WorkspaceRecord | null,
  remote: WorkspaceRecord | null,
  intent: { edited: boolean; deleted: boolean },
): Choice {
  const left = content(local)
  const right = content(remote)
  if (left === right) return 'keep'
  if (base === undefined) {
    if (!local) return intent.deleted ? 'conflict' : 'pull'
    if (!remote) return 'push'
    return 'conflict'
  }
  const prior = content(base)
  if (left === prior) return 'pull'
  if (right !== prior) return 'conflict'
  if (!local && !intent.deleted) return 'conflict'
  return 'push'
}
