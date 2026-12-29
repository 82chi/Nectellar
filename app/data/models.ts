export interface OrbitEvent {
  shreds?: readonly Shred[]
  sourceTaskId?: string
  id: string
  title: string
  startDate: string
  endDate: string
  allDay: boolean
  startTime: string | null
  endTime: string | null
  color: 'green' | 'blue' | 'orange'
  memo: string
  createdAt: string
  updatedAt: string
}

export type TaskStatus = 'open' | 'inProgress' | 'completed'
export type ActiveTaskStatus = Exclude<TaskStatus, 'completed'>

export interface Shred {
  inProgress?: boolean
  startTime?: string
  endTime?: string
  id: string
  title: string
  completed: boolean
}

export interface ShredderTask {
  shreds?: readonly Shred[]
  position?: number
  id: string
  title: string
  memo?: string
  status: TaskStatus
  starred: boolean
  due: { date: string; time: string | null } | null
  currentCompletionId: string | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export type ShredderHistoryEvent = {
  id: string
  taskId: string
  occurredAt: string
} & (
  | { kind: 'completed'; from: ActiveTaskStatus; title: string; starred: boolean }
  | { kind: 'reopened'; completionId: string; to: ActiveTaskStatus }
)

export interface RushEntry {
  id: string
  name: string
  url: string
  kind: 'webApp' | 'link' | 'desktopTool'
  iconUrl?: string
  position: number
  description?: string
  createdAt?: string
  updatedAt?: string
}
