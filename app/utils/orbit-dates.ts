import type { OrbitEvent } from '../data/models'

const dayMs = 86_400_000
const tokyoFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function tokyoToday(now = new Date()): string {
  const parts = tokyoFormatter.formatToParts(now)
  const part = (type: 'year' | 'month' | 'day') => parts.find(value => value.type === type)!.value
  return [part('year').padStart(4, '0'), part('month'), part('day')].join('-')
}

function utcDate(date: string) {
  return new Date(date + 'T00:00:00.000Z')
}

function dateKey(date: Date) {
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return year + '-' + month + '-' + day
}

export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return dateKey(utcDate(value)) === value
}

export function addDays(date: string, offset: number): string {
  return dateKey(new Date(utcDate(date).getTime() + offset * dayMs))
}

export function dayDistance(from: string, to: string): number {
  return (utcDate(to).getTime() - utcDate(from).getTime()) / dayMs
}

export function monthStart(date: string): string {
  return date.slice(0, 7) + '-01'
}

export function shiftMonth(month: string, offset: number): string {
  const date = utcDate(monthStart(month))
  date.setUTCMonth(date.getUTCMonth() + offset)
  return dateKey(date)
}

export function monthEnd(month: string): string {
  const last = utcDate(monthStart(month))
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  return dateKey(last)
}

export function monthWeeks(month: string): string[][] {
  const first = monthStart(month)
  const last = utcDate(monthEnd(month))
  const leading = utcDate(first).getUTCDay()
  const count = Math.ceil((leading + last.getUTCDate()) / 7)
  return Array.from({ length: count }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => addDays(first, week * 7 + day - leading)),
  )
}

export function dateLabel(date: string, language: 'ja' | 'en', options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(language === 'ja' ? 'ja-JP' : 'en-US', { ...options, timeZone: 'UTC' })
    .format(utcDate(date))
}

type Period = Pick<OrbitEvent, 'startDate' | 'endDate' | 'allDay' | 'endTime'>

export function lastOccupiedDay(event: Period): string {
  // An unspecified end time covers the stated end day through midnight.
  return !event.allDay && event.endTime === '00:00' ? addDays(event.endDate, -1) : event.endDate
}

export function occursOn(event: Period, date: string): boolean {
  return event.startDate <= date && date <= lastOccupiedDay(event)
}

export function compareEvents(left: OrbitEvent, right: OrbitEvent) {
  return Number(right.allDay) - Number(left.allDay)
    || left.startDate.localeCompare(right.startDate)
    || (left.startTime ?? '').localeCompare(right.startTime ?? '')
    || left.createdAt.localeCompare(right.createdAt)
    || left.id.localeCompare(right.id)
}

export function eventsOn(events: readonly OrbitEvent[], date: string): OrbitEvent[] {
  return events.filter(event => occursOn(event, date)).sort(compareEvents)
}
