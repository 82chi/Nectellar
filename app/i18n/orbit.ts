const ja = {
  previousMonth: '前月', nextMonth: '翌月', today: '今日', add: '予定を追加',
  loading: '予定を読み込み中…', loadError: '予定を読み込めませんでした。', retry: '再読み込み',
  empty: '予定はありません', count: '{n}件', overflow: '＋{n}件', todayCount: '今日の予定 {n}件',
  detail: '予定の詳細', actions: '予定の操作', close: '閉じる', time: '時間',
  edit: '編集', delete: '削除', copyEvent: '予定をコピー', duplicate: '複製', title: 'タイトル',
  startDate: '開始日', endDate: '終了日', allDay: '終日', startTime: '開始時刻', endTime: '終了時刻',
  optional: '任意', noEndTime: '終了時刻未指定', color: '予定色', blue: '青', orange: 'オレンジ',
  green: '緑', memo: 'メモ', save: '保存', cancel: 'キャンセル', saving: '保存中…',
  discard: '未保存の変更を破棄しますか？', confirmDelete: 'この予定を削除しますか？',
  rangeStart: '開始', rangeEnd: '終了', rangeBoth: '両方', applyDate: '適用', chooseEndDate: '日付を選択',
  copyHint: '複製先の開始日を選択してください。', selection: '選択した日付', unavailable: 'この日は選択できません',
  conflict: '別の画面で予定が変更または削除されました。閉じて最新の予定を開き直してください。',
  saveError: '保存できませんでした。入力内容は保持されています。',
  invalidTitle: 'タイトルを入力してください。', invalidDate: '有効な開始日・終了日を入力してください。',
  invalidDateOrder: '終了日は開始日以降にしてください。', invalidStartTime: '開始時刻を入力してください。',
  invalidEndTime: '有効な終了時刻を入力してください。', invalidTimeOrder: '同日内の終了時刻は開始時刻より後にしてください。',
  invalidColor: '予定色を選択してください。', invalidMemo: 'メモを確認してください。',
  invalidCopy: '複製先の日付が有効な範囲に入りません。',
} as const

type OrbitMessage = keyof typeof ja

const en = {
  previousMonth: 'Previous month', nextMonth: 'Next month', today: 'Today', add: 'Add event',
  loading: 'Loading events…', loadError: 'Events could not be loaded.', retry: 'Reload',
  empty: 'No events', count: '{n} events', overflow: '+{n} more', todayCount: '{n} events today',
  detail: 'Event details', actions: 'Event actions', close: 'Close', time: 'Time',
  edit: 'Edit', delete: 'Delete', copyEvent: 'Copy event', duplicate: 'Duplicate', title: 'Title',
  startDate: 'Start date', endDate: 'End date', allDay: 'All day', startTime: 'Start time', endTime: 'End time',
  optional: 'optional', noEndTime: 'No end time', color: 'Event color', blue: 'Blue', orange: 'Orange',
  green: 'Green', memo: 'Memo', save: 'Save', cancel: 'Cancel', saving: 'Saving…',
  discard: 'Discard unsaved changes?', confirmDelete: 'Delete this event?',
  rangeStart: 'Start', rangeEnd: 'End', rangeBoth: 'Both', applyDate: 'Apply', chooseEndDate: 'Select date',
  copyHint: 'Select the start dates for the new events.', selection: 'Selected dates', unavailable: 'This date is unavailable',
  conflict: 'This event was changed or deleted in another view. Close this view and reopen the latest event.',
  saveError: 'Could not save. Your input has been kept.',
  invalidTitle: 'Enter a title.', invalidDate: 'Enter valid start and end dates.',
  invalidDateOrder: 'The end date must be on or after the start date.', invalidStartTime: 'Enter a start time.',
  invalidEndTime: 'Enter a valid end time.', invalidTimeOrder: 'For a single day, the end time must be after the start time.',
  invalidColor: 'Select a color.', invalidMemo: 'Check the memo.',
  invalidCopy: 'The destination date is outside the supported range.',
} satisfies Record<OrbitMessage, string>

export { ja, en }
export type { OrbitMessage }
