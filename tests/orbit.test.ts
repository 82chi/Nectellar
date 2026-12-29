import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createNectellarDatabase } from '../app/data/database.ts'
import type { OrbitEvent } from '../app/data/models.ts'
import { createOrbitRepository, OrbitConflict, OrbitValidationError, orbitInputIssue } from '../app/data/orbit.ts'
import type { OrbitInput } from '../app/data/orbit.ts'
import { addDays, dayDistance, eventsOn, isDateKey, monthWeeks, occursOn, shiftMonth, tokyoToday } from '../app/utils/orbit-dates.ts'
import { layoutOrbitWeek } from '../app/utils/orbit-grid.ts'

const now = () => new Date('2026-11-23T03:00:00.000Z')
const input: OrbitInput = {
  title: 'Test event', startDate: '2026-11-27', endDate: '2026-11-29', allDay: true,
  startTime: null, endTime: null, color: 'blue', memo: 'Test memo',
}

function event(id: string, changes: Partial<OrbitInput> = {}): OrbitEvent {
  return { ...input, ...changes, id, createdAt: now().toISOString(), updatedAt: now().toISOString() }
}

function fixture() {
  const factory = new IDBFactory()
  let id = 0
  function connect() {
    return createOrbitRepository(createNectellarDatabase(factory), () => 'event-' + ++id, now)
  }
  return { factory, connect }
}

test('Tokyo today changes at 15:00 UTC', () => {
  assert.equal(tokyoToday(new Date('2026-11-22T14:59:59.999Z')), '2026-11-22')
  assert.equal(tokyoToday(new Date('2026-11-22T15:00:00.000Z')), '2026-11-23')
})

test('weeks run Sunday through Saturday across month, year and leap-day boundaries', () => {
  assert.deepEqual(monthWeeks('2027-01-01')[0], [
    '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02',
  ])
  assert.equal(monthWeeks('2026-02-01').length, 4)
  assert.ok(monthWeeks('2028-02-01').flat().includes('2028-02-29'))
  assert.equal(shiftMonth('2026-12-01', 1), '2027-01-01')
  assert.equal(shiftMonth('2027-01-01', -1), '2026-12-01')
  assert.equal(addDays('2028-02-29', 1), '2028-03-01')
  assert.equal(isDateKey('2027-02-29'), false)
  const yearEnd = event('last', { startDate: '9999-12-31', endDate: '9999-12-31' })
  const lastWeek = monthWeeks('9999-12-01').at(-1)!
  assert.equal(layoutOrbitWeek(lastWeek, [yearEnd]).segments.length, 1)
})

test('all-day and unspecified end times include the end day, but timed midnight ends exclude it', () => {
  const end = '2027-01-01'
  const crossing: Partial<OrbitInput> = { startDate: '2026-12-31', endDate: end }
  const midnight = event('midnight', { ...crossing, allDay: false, startTime: '19:00', endTime: '00:00' })
  const allDay = event('all-day', crossing)
  const noEnd = event('no-end', { ...crossing, allDay: false, startTime: '19:00' })
  const timed = event('timed', { ...crossing, allDay: false, startTime: '19:00', endTime: '00:01' })
  assert.equal(occursOn(midnight, '2026-12-31'), true)
  assert.equal(occursOn(midnight, end), false)
  assert.deepEqual(eventsOn([midnight, allDay, noEnd, timed], end).map(item => item.id).sort(), ['all-day', 'no-end', 'timed'])
  assert.equal(occursOn(allDay, '2027-01-02'), false)
})

test('bars span weeks and months with exactly three lanes and correct daily overflow', () => {
  const span = event('span', { startDate: '2026-11-28', endDate: '2026-12-02' })
  const days = monthWeeks('2026-12-01')[0]!
  const entries = [span, ...[1, 2, 3, 4].map(i => event(String(i), { startDate: '2026-11-30', endDate: '2026-11-30' }))]
  const { segments, overflow } = layoutOrbitWeek(days, entries)
  assert.deepEqual(segments.filter(s => s.event.id === 'span').map(s => [s.start, s.end]), [[0, 3]])
  assert.deepEqual(segments.filter(s => s.start <= 1 && 1 <= s.end).map(s => s.lane).sort(), [0, 1, 2])
  assert.deepEqual(overflow, [0, 2, 0, 0, 0, 0, 0])
  const compact = layoutOrbitWeek(days, entries, 1)
  assert.deepEqual(compact.segments.map(segment => [segment.event.id, segment.start, segment.end]), [['span', 0, 3]])
  assert.deepEqual(compact.overflow, [0, 4, 0, 0, 0, 0, 0])
  const previousWeek = monthWeeks('2026-11-01')[3]!
  assert.deepEqual(layoutOrbitWeek(previousWeek, [span]).segments.map(s => [s.start, s.end]), [[6, 6]])
  for (const [position, day] of days.entries()) {
    const shown = segments.filter(segment => segment.start <= position && position <= segment.end).length
    assert.equal(shown + overflow[position]!, eventsOn(entries, day).length)
  }
})

test('the repository validates dates, same-day times, all-day times, colors and required titles', async () => {
  const repository = fixture().connect()
  for (const change of [
    { title: '  ' }, { endDate: '2026-11-26' }, { startDate: '2027-02-29' },
    { color: 'purple' }, { allDay: false }, { startTime: '12:00' }, { allDay: false, startTime: '24:00' },
    { endDate: input.startDate, allDay: false, startTime: '12:00', endTime: '12:00' },
  ]) {
    const invalid = { ...input, ...change } as OrbitInput
    assert.ok(orbitInputIssue(invalid))
    await assert.rejects(repository.add(invalid), OrbitValidationError)
  }
  assert.equal(orbitInputIssue({ ...input, allDay: false, startTime: '19:00', endTime: '00:00' }), undefined)
  assert.equal(orbitInputIssue({ ...input, allDay: false, startTime: '19:00', endTime: null }), undefined)
  assert.deepEqual(await repository.list(), [])
})

test('creation, edit, deletion and reload preserve records and reject a stale edit', async () => {
  const { connect } = fixture()
  const a = connect()
  const b = connect()
  const source = await a.add(input)
  assert.deepEqual(await b.list(), [source])
  const outcomes = await Promise.allSettled([
    a.update(source, { ...input, title: 'First change' }),
    b.update(source, { ...input, title: 'Second change' }),
  ])
  assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1)
  const rejection = outcomes.find(item => item.status === 'rejected')
  assert.ok(rejection?.reason instanceof OrbitConflict)
  const [latest] = await b.list()
  assert.ok(latest)
  assert.equal(latest.createdAt, source.createdAt)
  assert.ok(latest.updatedAt > source.updatedAt)
  await assert.rejects(a.remove(source), OrbitConflict)
  await b.remove(latest)
  assert.deepEqual(await a.list(), [])
})

test('copies retain all content and duration, deduplicate dates, and accept more than thirty destinations', async () => {
  const repository = fixture().connect()
  const source = await repository.add({ ...input, allDay: false, startTime: '18:00', endTime: '00:00', color: 'orange' })
  await assert.rejects(repository.duplicate(source, [source.startDate]), OrbitValidationError)
  const one = await repository.duplicate(source, ['2026-11-30'])
  assert.equal(one[0]?.endDate, '2026-12-02')
  const selected = Array.from({ length: 31 }, (_, index) => addDays('2026-12-01', index))
  const copies = await repository.duplicate(source, [...selected, selected[0]!])
  assert.equal(copies.length, 31)
  assert.equal(new Set([source, ...one, ...copies].map(copy => copy.id)).size, 33)
  for (const copy of [...one, ...copies]) {
    assert.equal(dayDistance(copy.startDate, copy.endDate), 2)
    assert.deepEqual([copy.title, copy.memo, copy.color, copy.allDay, copy.startTime, copy.endTime],
      [source.title, source.memo, source.color, source.allDay, source.startTime, source.endTime])
  }
  assert.deepEqual((await repository.list()).find(item => item.id === source.id), source)
})

test('a failed batch rolls back, and changed or deleted sources never yield partial copies', async () => {
  const { factory, connect } = fixture()
  const a = connect()
  const b = connect()
  const source = await a.add(input)
  const ids = ['first-copy', source.id]
  const colliding = createOrbitRepository(createNectellarDatabase(factory), () => ids.shift()!, now)
  await assert.rejects(colliding.duplicate(source, ['2026-12-01', '2026-12-02']), { name: 'ConstraintError' })
  assert.deepEqual(await a.list(), [source])
  const updated = await b.update(source, { ...input, memo: 'Change in another tab' })
  await assert.rejects(a.duplicate(source, ['2026-12-01', '2026-12-02']), OrbitConflict)
  await b.remove(updated)
  await assert.rejects(a.duplicate(updated, ['2026-12-01', '2026-12-02']), OrbitConflict)
  assert.deepEqual(await a.list(), [])
})

test('W blocks use strict same-day titles and remain projections of their parent task', async () => {
  const { workBlock, taskBlock } = await import('../app/utils/work-block.ts')
  for (const title of ['W2400-2500', 'W2300-0100', 'W1800-1800', 'W1960-2300', 'W1900-2300 extra', '日勤', '夜勤']) {
    assert.equal(workBlock(title), undefined)
  }
  const title = 'W1900-2300'
  const task = { id: 'A', title, due: null, createdAt: now().toISOString(), updatedAt: now().toISOString(),
    currentCompletionId: null, deletedAt: null, status: 'open' as const, starred: false, memo: 'Notes' }
  assert.equal(taskBlock(task), undefined)
  const block = taskBlock({ ...task, due: { date: input.startDate, time: '09:00' } })!
  assert.equal(block.startTime, '19:00')
  assert.equal(block.endTime, '23:00')
  assert.equal(block.sourceTaskId, task.id)
  assert.equal(block.memo, '')
  const repo = fixture().connect()
  const direct = await repo.add({ ...input, title })
  assert.equal(direct.endDate, direct.startDate)
  assert.equal(direct.allDay, false)
  for (const [startTime, endTime] of [['18:59','20:00'], ['22:00','22:00'], ['22:00','23:01']]) {
    await assert.rejects(repo.changeShred(direct, { title: 'Exercise', startTime, endTime }))
  }
  await repo.changeShred(direct, { title:'Exercise', startTime:'22:15', endTime:'23:00' })
  const saved = (await repo.list())[0]!
  assert.equal(saved.memo, input.memo)
  assert.equal(saved.shreds?.[0]?.startTime, '22:15')
  await repo.changeShred(saved, { id: saved.shreds![0]!.id, completed: true })
  assert.equal((await repo.list())[0]?.shreds?.[0]?.completed, true)
  await assert.rejects(repo.update(block, input), OrbitConflict)
})

test('SHREDS keep legacy times on status changes and allow unassigned times', async () => {
  const { workBlock, changeItems, shredOptions, validShredTime } = await import('../app/utils/work-block.ts')
  const title = 'W1200-1530'
  const range = workBlock(title)
  assert.equal(shredOptions(range).at(-1), '15:15')
  assert.equal(shredOptions(range, '12:30').at(-1), '15:30')
  assert.equal(validShredTime(range, '', ''), true)
  assert.equal(validShredTime(range, '12:30', ''), false)
  assert.equal(validShredTime(range, '12:31', '13:00'), false)
  const original = { id: 'a', title: 'Old', startTime: '12:07', endTime: '13:04', completed: false }
  const shreds = changeItems({ title, shreds: [original] }, { id: 'a', completed: false, inProgress: true }, () => 'x')
  assert.deepEqual(shreds, [{ ...original, inProgress: true }])
  const completed = changeItems({ title, shreds }, { id: 'a', completed: true }, () => 'x')
  assert.deepEqual(completed, [{ ...original, completed: true }])
  const untimed = changeItems({ title, shreds: completed }, { id: 'a', times: {} }, () => 'x')
  assert.deepEqual(untimed, [{ id: 'a', title: 'Old', completed: true }])
})

test('SHREDS rename keeps the status, original clock values and position; W color is display only', async () => {
  const { changeItems, displayColor } = await import('../app/utils/work-block.ts')
  const original = event('1', { title: 'W1900-2300', color: 'green' })
  assert.equal(displayColor(original), 'orange')
  assert.equal(original.color, 'green')
  assert.equal(displayColor(event('2', { title: 'W2300-0100', color: 'blue' })), 'blue')
  const shreds = [{ id: 'a', title: 'One', completed: true, startTime: '19:07', endTime: '20:09' },
    { id: 'b', title: 'Two', completed: false, inProgress: true }]
  const rename = (title: string) => changeItems({ ...original, shreds }, { id: 'a', title, previousTitle: 'One' }, () => 'new')
  assert.deepEqual(rename('New'), [{ ...shreds[0], title: 'New' }, shreds[1]])
  assert.throws(() => rename('  '))
})
