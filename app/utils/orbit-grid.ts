import type { OrbitEvent } from '../data/models'
import { compareEvents, isDateKey, lastOccupiedDay } from './orbit-dates.ts'

export const orbitLanes = 3

interface Segment {
  event: OrbitEvent
  lane: number
  start: number
  end: number
}

export function layoutOrbitWeek(days: readonly string[], events: readonly OrbitEvent[], lanes = orbitLanes) {
  const segments: Segment[] = []
  const overflow = days.map(() => 0)
  const busy = days.map(date => Array<boolean>(lanes).fill(!isDateKey(date)))
  const validDays = days.filter(isDateKey)
  if (!validDays.length) return { segments, overflow }
  const candidates = events.map(event => ({ event, last: lastOccupiedDay(event) }))
    .filter(({ event, last }) => event.startDate <= validDays.at(-1)! && validDays[0]! <= last)
    .sort((a, b) =>
      Number(b.last !== b.event.startDate) - Number(a.last !== a.event.startDate) || compareEvents(a.event, b.event),
    )

  for (const { event, last } of candidates) {
    let day = days.findIndex(date => isDateKey(date) && date >= event.startDate)
    let previousLane = -1
    while (day < days.length && isDateKey(days[day]) && days[day]! <= last) {
      let bestEnd = day - 1
      let bestLane = -1
      for (let lane = 0; lane < lanes; lane++) {
        let end = day - 1
        while (end + 1 < days.length && days[end + 1]! <= last && !busy[end + 1]![lane]) end++
        if (end > bestEnd || (end === bestEnd && end >= day && lane === previousLane)) {
          bestEnd = end
          bestLane = lane
        }
      }
      if (bestLane === -1) {
        overflow[day] = overflow[day]! + 1
        day++
        continue
      }

      segments.push({ event, lane: bestLane, start: day, end: bestEnd })
      for (; day <= bestEnd; day++) busy[day]![bestLane] = true
      previousLane = bestLane
    }
  }

  return { segments, overflow }
}
