export const copyMessages = {
  ja: {
    events: '予定をコピー', tasks: 'タスクをコピー', copy: 'テキストをコピー', close: '閉じる',
    month: '表示月', range: '期間を指定', all: 'すべての予定',
    copied: 'テキストをコピーしました。', failed: 'クリップボードにコピーできませんでした。',
    manual: '下のテキストを選択して手動でコピーしてください。', selectText: 'テキストを選択',
    eventList: '【ORBiT 予定一覧】', taskList: '【Shredder タスク一覧】', scope: '対象：',
    active: '未着手・進行中', noEvents: '対象予定なし', noTasks: '対象タスクなし', unset: '未設定',
    status: '状態：', due: '期限：', star: 'Star：あり', memo: 'メモ：',
    nextDay: '翌', dateSeparator: '〜', separator: '｜',
  },
  en: {
    events: 'Copy events', tasks: 'Copy tasks', copy: 'Copy text', close: 'Close',
    month: 'Displayed month', range: 'Choose a date range', all: 'All events',
    copied: 'Text copied.', failed: 'Could not copy to the clipboard.',
    manual: 'Select the text below and copy it manually.', selectText: 'Select text',
    eventList: 'ORBiT Events', taskList: 'Shredder Tasks', scope: 'Scope: ',
    active: 'Not started and in progress', noEvents: 'No events in scope', noTasks: 'No tasks in scope', unset: 'Not set',
    status: 'Status: ', due: 'Due: ', star: 'Star: Yes', memo: 'Notes: ',
    nextDay: ' (next day)', dateSeparator: '–', separator: ' | ',
  },
} as const
