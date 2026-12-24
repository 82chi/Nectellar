const ja = {
  page: '{total}ページ中{page}ページ',
  url: 'URL', name: '表示名', icon: 'アイコンのURL（任意）', description: '説明（任意）',
  edit: '登録内容を編集', remove: '削除', confirmRemove: 'このアプリをRushから削除しますか？',
  cancel: 'キャンセル', save: '保存', preview: 'プレビュー', fetching: '名称とアイコンを取得中…',
  manual: '公開情報を取得できませんでした。入力した内容で登録できます。',
  invalidUrl: '有効な HTTPS または HTTP のURLを入力してください。',
  invalidIcon: 'アイコンには有効な HTTPS または HTTP のURLを入力してください。',
  invalidName: '表示名を1〜100文字で入力してください。',
  invalidDescription: '説明は160文字以内で入力してください。',
  changed: '登録内容または並び順が別の画面で変更されました。最新の内容を確認してください。',
  saveError: '保存できませんでした。もう一度お試しください。',
  manage: '編集・並び替え', handleHint: 'タップで編集。長押しまたはドラッグ、矢印キーで並び替え。',
  editOnly: '編集', moved: '{name}を{position}番目に移動しました。',
} as const
export type RushLabel = keyof typeof ja
const en = {
  page: 'Page {page} of {total}',
  url: 'URL', name: 'Display name', icon: 'Icon URL (optional)', description: 'Description (optional)',
  edit: 'Edit app', remove: 'Delete', confirmRemove: 'Remove this app from Rush?',
  cancel: 'Cancel', save: 'Save', preview: 'Preview', fetching: 'Getting the name and icon…',
  manual: 'Public details could not be fetched. You can still enter and save them.',
  invalidUrl: 'Enter a valid HTTPS or HTTP URL.',
  invalidIcon: 'Enter a valid HTTPS or HTTP icon URL.',
  invalidName: 'Enter a display name of 1–100 characters.',
  invalidDescription: 'Use no more than 160 characters for the description.',
  changed: 'The app or order changed in another view. Check the latest details.',
  saveError: 'Could not save. Try again.',
  manage: 'Edit or reorder', handleHint: 'Tap to edit. Long-press, drag, or use the arrow keys to reorder.',
  editOnly: 'Edit', moved: 'Moved {name} to position {position}.',
} satisfies Record<RushLabel, string>
export { en, ja }
