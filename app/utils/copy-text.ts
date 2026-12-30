import type { OrbitEvent, ShredderTask } from '../data/models.ts'
import type { Language } from '../data/preferences.ts'
import { copyMessages } from '../i18n/copy.ts'
import { ja as orbitJa, en as orbitEn } from '../i18n/orbit.ts'
import { ja as taskJa, en as taskEn } from '../i18n/shredder.ts'
import { addDays, compareEvents, isDateKey, lastOccupiedDay } from './orbit-dates.ts'
import { sortedShreds, shredStatus } from './work-block.ts'
import { activeTasks, byDate } from './shredder.ts'

export interface CopyDateRange {
  start: string
  end: string
}

export function isCopyDateRange({ start, end }: CopyDateRange) {
  return isDateKey(start) && isDateKey(end) && start <= end
}

function uniqueRecords<T extends { id: string }>(records: readonly T[]): T[] {
  return [...new Map(records.map(record => [record.id, record])).values()]
}

function line(text: string) {
  return text.replace(/\r\n?|\n/g, ' ')
}

export function orbitCopyText(events: readonly OrbitEvent[], language: Language, range?: CopyDateRange): string {
  const copy = copyMessages[language]
  const orbit = language === 'ja' ? orbitJa : orbitEn
  const entries = uniqueRecords(events)
    .filter(event => !range || (event.startDate <= range.end && lastOccupiedDay(event) >= range.start))
    .sort((left, right) => left.startDate.localeCompare(right.startDate) || compareEvents(left, right))
    .map(event => {
      const date = event.startDate === event.endDate ? event.startDate : event.startDate + copy.dateSeparator + event.endDate
      let when: string = orbit.allDay
      if (!event.allDay) {
        let end = event.endTime ?? orbit.noEndTime
        if (event.endTime && event.endDate === addDays(event.startDate, 1)) {
          end = language === 'ja' ? copy.nextDay + end : end + copy.nextDay
        }
        when = event.startTime + copy.dateSeparator + end
      }
      const row = [date, line(event.title), when].join(copy.separator)
      return event.memo ? row + '\n  ' + copy.memo + event.memo.replace(/\r\n?|\n/g, '\n  ') : row
    })
  const scope = range ? range.start + copy.dateSeparator + range.end : copy.all
  return [copy.eventList, copy.scope + scope, '', entries.length ? entries.join('\n') : copy.noEvents].join('\n')
}

export function workTasksCopyText(event: OrbitEvent, language: Language) {
  const copy = copyMessages[language]
  const labels = language === 'ja' ? taskJa : taskEn
  const items = sortedShreds(event.shreds ?? [])
  const groups = [items.filter(item => !item.completed), items.filter(item => item.completed)]
  const rows = groups.flatMap((group, index) => {
    if (!group.length) return []
    const lines = group.map(item => {
      const time = item.startTime ? item.startTime + copy.dateSeparator + item.endTime : copy.unset
      return [time, line(item.title), labels[shredStatus(item)]].join(copy.separator)
    })
    return index ? ['', 'CONFETTI', ...lines] : lines
  })
  return [event.startDate + copy.separator + event.title, ...(rows.length ? rows : [copy.noTasks])].join('\n')
}

export function shredderCopyText(tasks: readonly ShredderTask[], language: Language): string {
  const copy = copyMessages[language]
  const labels = language === 'ja' ? taskJa : taskEn
  const entries = byDate(activeTasks(uniqueRecords(tasks)), Date.now())
    .map(task => {
      const due = task.due ? [task.due.date, task.due.time].filter(Boolean).join(' ') : copy.unset
      const fields = ['■ ' + line(task.title), copy.status + labels[task.status], copy.due + due]
      if (task.starred) fields.push(copy.star)
      if (task.memo?.trim()) fields.push(copy.memo.trimEnd(), task.memo)
      return fields.join('\n')
    })
  return [copy.taskList, copy.scope + copy.active, '', entries.length ? entries.join('\n\n') : copy.noTasks].join('\n')
}
