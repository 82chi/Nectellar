import assert from 'node:assert/strict'
import test from 'node:test'
import type { OrbitEvent, ShredderTask } from '../app/data/models.ts'
import { isCopyDateRange, orbitCopyText, shredderCopyText } from '../app/utils/copy-text.ts'
import { monthEnd } from '../app/utils/orbit-dates.ts'

const stamp = '2026-01-01T00:00:00.000Z'

function event(id: string, startDate: string, endDate = startDate, fields: Partial<OrbitEvent> = {}): OrbitEvent {
  return {
    id, title: id, startDate, endDate, allDay: true, startTime: null, endTime: null,
    color: 'blue', memo: '', createdAt: stamp, updatedAt: stamp, ...fields,
  }
}

function task(id: string, fields: Partial<ShredderTask> = {}): ShredderTask {
  return {
    id, title: id, status: 'open', starred: false, due: null, currentCompletionId: null,
    createdAt: stamp, updatedAt: stamp, deletedAt: null, ...fields,
  }
}

test('copy ranges reject reversed and invalid dates and use the actual end of the displayed month', () => {
  assert.equal(monthEnd('2028-02-01'), '2028-02-29')
  assert.equal(monthEnd('9999-12-01'), '9999-12-31')
  assert.ok(isCopyDateRange({ start: '2026-12-31', end: '2027-01-01' }))
  assert.ok(isCopyDateRange({ start: '2027-01-01', end: '2027-01-01' }))
  assert.ok(!isCopyDateRange({ start: '2027-01-01', end: '2026-12-31' }))
  assert.ok(!isCopyDateRange({ start: '2027-02-29', end: '2027-03-01' }))
})

test('ORBiT keeps overlapping days, excludes an empty midnight boundary and emits one row per ID in date order', () => {
  const night = event('夜勤', '2026-11-24', '2026-11-25', {
    allDay: false, startTime: '17:00', endTime: '10:30', memo: '引き継ぎ\r\n２行目',
  })
  const events = [
    event('年越し', '2026-12-30', '2027-01-03'),
    event('月内', '2026-11-28'),
    night,
    event('期間を包含', '2026-10-15', '2026-12-02'),
    event('開始のみ', '2026-11-02', '2026-11-02', { allDay: false, startTime: '09:35' }),
    event('月初00時まで', '2026-10-31', '2026-11-01', { allDay: false, startTime: '22:00', endTime: '00:00' }),
    night,
  ]
  const before = structuredClone(events)
  assert.equal(orbitCopyText(events, 'ja', { start: '2026-11-01', end: '2026-11-30' }), [
    '【ORBiT 予定一覧】', '対象：2026-11-01〜2026-11-30', '',
    '2026-10-15〜2026-12-02｜期間を包含｜終日',
    '2026-11-02｜開始のみ｜09:35〜終了時刻未指定',
    '2026-11-24〜2026-11-25｜夜勤｜17:00〜翌10:30',
    '  メモ：引き継ぎ', '  ２行目', '2026-11-28｜月内｜終日',
  ].join('\n'))
  assert.match(orbitCopyText(events, 'en', { start: '2027-01-01', end: '2027-01-01' }), /2026-12-30–2027-01-03 \| 年越し \| All day/)
  assert.match(orbitCopyText(events, 'en'), /Scope: All events[\s\S]+17:00–10:30 \(next day\)/)
  assert.match(orbitCopyText(events, 'ja', { start: '2028-01-01', end: '2028-01-31' }), /対象予定なし$/)
  assert.deepEqual(events, before)
})

test('Shredder copies active tasks in the native sort order with due times and Star', () => {
  const starred = task('Starred', { status: 'inProgress', starred: true, memo: 'First line\n\nSecond line' })
  const tasks = [
    task('No deadline', { memo: ' \n ' }), task('Gone', { deletedAt: stamp, memo: 'Hidden' }),
    task('Done', { status: 'completed', memo: 'Also hidden' }),
    task('Timed', { due: { date: '2026-12-01', time: '09:25' } }), starred, starred,
    task('Date only', { due: { date: '2026-12-01', time: null } }),
  ]
  const before = structuredClone(tasks)
  const result = shredderCopyText(tasks, 'en')
  assert.equal(result, [
    'Shredder Tasks', 'Scope: Not started and in progress', '',
    '■ Starred', 'Status: In progress', 'Due: Not set', 'Star: Yes', 'Notes:', 'First line', '', 'Second line', '',
    '■ Timed', 'Status: Not started', 'Due: 2026-12-01 09:25', '',
    '■ Date only', 'Status: Not started', 'Due: 2026-12-01', '',
    '■ No deadline', 'Status: Not started', 'Due: Not set',
  ].join('\n'))
  assert.match(shredderCopyText(tasks, 'ja'), /状態：進行中\n期限：未設定\nStar：あり\nメモ：\nFirst line\n\nSecond line/)
  assert.match(shredderCopyText(tasks.filter(item => item.deletedAt || item.status === 'completed'), 'ja'), /対象タスクなし$/)
  assert.deepEqual(tasks, before)
})
