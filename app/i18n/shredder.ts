const ja = {
  subtitle: 'タスク管理', addTask: 'タスクを追加', addPlaceholder: 'タスクを追加…',
  title: 'タスク名', memo: 'メモ', status: '状態', open: '未着手', inProgress: '進行中', completed: '完了',
  star: 'Star を付ける', unstar: 'Star を外す', starred: 'Star 付き',
  due: '期限', dueDate: '期限日', dueTime: '期限時刻（任意）', noDue: '期限なし',
  overdue: '期限超過', apply: '適用', cancel: 'キャンセル', save: '保存', delete: '削除',
  edit: '編集', saved: '保存されました', localSaved: '端末に保存済み', syncPending: '端末に保存済み・同期待ち',
  undo: '取り消す', saving: '保存中…', noTasks: '未完了のタスクはありません',
  noResults: '一致するタスクはありません', loading: 'タスクを読み込み中…', loadError: 'タスクを読み込めませんでした。',
  invalidTitle: 'タスク名を入力してください。', invalidDue: '有効な期限日・期限時刻を入力してください。',
  invalidTask: 'タスクの内容を確認してください。', saveError: '保存できませんでした。もう一度お試しください。',
  conflict: 'タスクが変更されたか、取り消し可能な時間が過ぎました。最新の内容を確認してください。',
  return: '戻る', detail: 'タスク詳細', back: 'タスク一覧へ戻る', backHistory: '完了履歴へ戻る',
  confirmDiscard: '未保存の変更を破棄しますか？', confirmDelete: 'このタスクを削除しますか？',
  missing: 'タスクが見つかりません。', deleted: '削除済み', deletedNote: 'このタスクは削除済みです。',
  history: '完了履歴', historyLink: '完了履歴を見る', noHistory: '完了履歴はありません',
  reopen: '再開', reopened: '再開済み',
  searchLabel: 'Shredder のタスクを検索', searchPlaceholder: 'タスク名で検索',
  unfinished: '未完了 {n}件',
} as const

export type ShredderMessage = keyof typeof ja

const en = {
  subtitle: 'Task management', addTask: 'Add task', addPlaceholder: 'Add a task…',
  title: 'Task name', memo: 'Notes', status: 'Status', open: 'Not started', inProgress: 'In progress', completed: 'Completed',
  star: 'Star task', unstar: 'Unstar task', starred: 'Starred',
  due: 'Due date', dueDate: 'Due date', dueTime: 'Due time (optional)', noDue: 'No due date',
  overdue: 'Overdue', apply: 'Apply', cancel: 'Cancel', save: 'Save', delete: 'Delete',
  edit: 'Edit', saved: 'Saved', localSaved: 'Saved on this device', syncPending: 'Saved on this device · Waiting to sync',
  undo: 'Undo', saving: 'Saving…', noTasks: 'No unfinished tasks',
  noResults: 'No matching tasks', loading: 'Loading tasks…', loadError: 'Tasks could not be loaded.',
  invalidTitle: 'Enter a task name.', invalidDue: 'Enter a valid due date and time.',
  invalidTask: 'Check the task details.', saveError: 'Could not save. Try again.',
  conflict: 'The task changed or the undo period ended. Check the latest details.',
  return: 'Back', detail: 'Task details', back: 'Back to tasks', backHistory: 'Back to completion history',
  confirmDiscard: 'Discard unsaved changes?', confirmDelete: 'Delete this task?',
  missing: 'Task not found.', deleted: 'Deleted', deletedNote: 'This task has been deleted.',
  history: 'Completion history', historyLink: 'View completion history', noHistory: 'No completion history',
  reopen: 'Reopen', reopened: 'Reopened',
  searchLabel: 'Search Shredder tasks', searchPlaceholder: 'Search by task name',
  unfinished: '{n} unfinished',
} satisfies Record<ShredderMessage, string>

export { ja, en }
