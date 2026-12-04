const ja = {
  home: 'ホームへ戻る',
  back: 'ログインのプレビューへ戻る',
  login: 'ログイン',
  logout: 'ログアウト',
  oauthError: 'Googleでログインできませんでした。',
  enrollmentPending: 'Googleアカウントを確認しました。開発用アカウントの登録が必要です。',
  google: 'Googleで続ける',
  loginPreview: 'プレビュー · Google認証は未接続です',
  profilePreviewLink: 'プロフィール設定をプレビュー',
  profile: 'プロフィール設定',
  displayName: '表示名',
  email: 'メールアドレス',
  language: '表示言語',
  continue: '続ける',
  profilePreview: 'プレビュー · 入力内容は保存されません',
} as const

const en = {
  home: 'Back to Home',
  back: 'Back to the sign-in preview',
  login: 'Sign in',
  logout: 'Sign out',
  oauthError: 'Could not sign in with Google.',
  enrollmentPending: 'Google account verified. Development enrollment is required.',
  google: 'Continue with Google',
  loginPreview: 'Preview · Google sign-in is unavailable',
  profilePreviewLink: 'Preview profile setup',
  profile: 'Set up your profile',
  displayName: 'Display name',
  email: 'Email address',
  language: 'Display language',
  continue: 'Continue',
  profilePreview: 'Preview · Your entries are not saved',
} satisfies Record<keyof typeof ja, string>

export const authPreviewMessages = { ja, en }
