import type { OrbitEvent } from '../data/models'
import { addDays, dayDistance, eventsOn } from './orbit-dates.ts'

export const dayMinutes = 1440
export const step = 15
export const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
export const clock = (value: number) => String(Math.floor(value / 60) % 24).padStart(2, '0')
  + ':' + String(value % 60).padStart(2, '0')

export function timePoint(date: string, value: number) {
  return { date: addDays(date, Math.floor(value / dayMinutes)), time: clock((value % dayMinutes + dayMinutes) % dayMinutes) }
}

export function slot(date: string, from: number, to: number) {
  const end = timePoint(date, to)
  return { startDate: date, endDate: end.date, startTime: clock(from), endTime: end.time }
}

export function reschedule(event: OrbitEvent, delta: number, resize: boolean) {
  if (event.allDay || !event.startTime || (resize && !event.endTime)) return
  const start = timePoint(event.startDate, minutes(event.startTime) + (resize ? 0 : delta))
  const end = timePoint(event.endDate, (event.endTime ? minutes(event.endTime) : 0) + delta)
  if (event.endTime && (end.date < start.date || (end.date === start.date && end.time <= start.time))) return
  return { ...event, startDate: start.date, startTime: start.time, endDate: end.date, endTime: event.endTime && end.time }
}

export function dayLayout(events: readonly OrbitEvent[], date: string) {
  const rows = eventsOn(events, date).filter(e => !e.allDay).map(event => {
    const start = event.startDate === date ? minutes(event.startTime!) : 0
    const finish = event.endDate === date && event.endTime ? minutes(event.endTime) : dayMinutes
    return { event, start, finish, lane: 0, lanes: 1 }
  }).sort((a, b) => a.start - b.start || a.finish - b.finish)
  assignLanes(rows)
  return rows
}

export function assignLanes<T extends { start: number; finish: number; lane: number; lanes: number }>(rows: T[]) {
  const groups: T[][] = []
  let group: T[] = []
  let ends: number[] = []
  const finishGroup = () => {
    if (!group.length) return
    for (const row of group) row.lanes = ends.length
    groups.push(group)
  }
  for (const row of rows) {
    if (ends.every(end => end <= row.start)) {
      finishGroup()
      group = []
      ends = []
    }
    const free = ends.findIndex(end => end <= row.start)
    row.lane = free < 0 ? ends.length : free
    ends[row.lane] = row.finish
    group.push(row)
  }
  finishGroup()
  return groups
}

export function dragOffset(fromDate: string, fromMinute: number, toDate: string, toMinute: number) {
  return dayDistance(fromDate, toDate) * dayMinutes + toMinute - fromMinute
}
