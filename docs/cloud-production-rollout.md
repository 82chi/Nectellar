# Nectellar 本番公開・移行手順

## 配備の境界

Previewは Vercel Authentication で保護された生成URLを使い、合成データのみを開発Supabase `cggekavwntpgztxxonhs` で試験する。本番は `https://nectellar.vercel.app` と別のSupabaseプロジェクトを使う。本番コードは開発Refを、本番以外での接続は本番専用Refの利用を拒否する。認証と同期は既定で無効で、バックアップは独立して利用できる。Previewを外部に共有するバイパスリンクは作成しない。[VercelのDeployment Protection](https://vercel.com/docs/deployment-protection)

| 環境変数 | 保護付きPreview | Production |
| --- | --- | --- |
| `NUXT_ACCOUNT_ORIGIN` | 未設定ならVercel指定の生成URL、固定する場合も完全一致 | `https://nectellar.vercel.app` |
| `NUXT_ACCOUNT_SUPABASE_URL` | `https://cggekavwntpgztxxonhs.supabase.co` | `https://<本番Ref>.supabase.co` |
| `NUXT_ACCOUNT_PUBLISHABLE_KEY` | 開発プロジェクトのpublishable key | 本番プロジェクトのpublishable key |
| `NUXT_ACCOUNT_ALLOWED_GOOGLE_SUBJECT` | 検証済み本人のGoogle Subject | 本番Authの本人Google identityから照合したSubject |
| `NUXT_ACCOUNT_ENABLED`・`NUXT_PUBLIC_ACCOUNT_ENABLED` | 実機試験で両方true | バックアップ配備では両方false。承認後に認証だけ先行できる |
| `NUXT_ACCOUNT_SYNC_ENABLED`・`NUXT_PUBLIC_SYNC_WORKSPACE` | 実機試験で両方true | 移行結果の照合と切り替え承認まで両方false |

Vercelの **Settings → Environment Variables** で Preview と Production を分ける。VercelのSystem Environment Variablesを有効にして `VERCEL_ENV` を実行時に提供する。構成値のうち `NUXT_PUBLIC_*` はUIのフラグのみ。Google Client SecretはSupabaseのGoogle Providerに、Supabaseの管理者キーは管理作業専用の秘密保管先に格納する。Vercelの通常APIに管理者キーは渡さない。[Vercel環境変数](https://vercel.com/docs/environment-variables)・[Vercelシステム環境変数](https://vercel.com/docs/environment-variables/system-environment-variables)

## 管理画面で必要な作業

1. Supabase Dashboardの **New project** で本番用を選ぶ。組織、プロジェクト名、リージョン、保管済みDBパスワードを確認し、新しいProject Refを控える。DBパスワードや接続文字列をチャットに貼らない。
2. Google Cloud Consoleの **Google Auth Platform → Branding / Audience / Data Access** を確認する。本人限定で開始する場合は、ExternalのTestingで本人を **Test users** に追加する。**Clients → Create client → Web application** で本番専用クライアントを作成し、**Authorized JavaScript origins** は `https://nectellar.vercel.app`、**Authorized redirect URIs** は `https://<本番Ref>.supabase.co/auth/v1/callback` を登録する。
3. 本番Supabaseの **Authentication → Sign In / Providers → Google** にClient IDとClient Secretを登録する。**Authentication → URL Configuration** で **Site URL** は `https://nectellar.vercel.app`、**Redirect URLs** は `https://nectellar.vercel.app/api/account/callback` を完全一致で登録する。Previewは開発SupabaseのRedirect URLsに、その生成URLの `/api/account/callback` だけを追加する。Googleから開発Supabaseへの既存コールバックは維持する。[Supabase Google認証](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)・[Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
4. 認証だけを有効にする段階で本人を登録・照合し、そのAuth UUIDを同期メンバーに登録する。DB所有権はUUID、アプリへのログイン許可はGoogle Subjectを使用する。本人登録後、追加のサインアップを不要とする運用ならSupabaseの新規サインアップも無効にする。

## 段階ごとの合格条件

1. **Preview試験**。未ログインのプライベートウィンドウはVercelの認証要求を受ける。Vercelにサインイン後、PCとiPhone Safariの両方で生成URLを直接開き、同じ本人Googleアカウントでログインする。Cookieのスコープと期限、固定origin・PKCE、匿名と別Subjectの拒否を確認する。合成のORBiT予定とメモ、Shredderの履歴、Rush順序、言語・テーマ・合成の天気設定を両方向で更新する。再読み込み、通信切断と復帰、操作IDの再送、同一レコードの競合、ログアウト後のキャッシュ非表示を確認する。試験用IDと件数を記録し、合成データだけを片付ける。
2. **バックアップだけを配備**。別途承認後、既存の本番URLに配備し、認証・同期フラグはすべてfalseにする。旧版の公開デプロイIDを控える。iPhoneのホーム画面アプリ、Safari、PCそれぞれで **設定 → 端末バックアップ** を開き、端末・保存領域を選択して暗号化バックアップを保存する。PWAは元のアイコンから起動し、そのウィンドウ内で操作する。原本はそのまま残し、パスフレーズはファイルと別に保管する。送付せず、信頼できるPCで暗号化ファイルを個別に検証する。
3. **本番DBと認証を準備**。承認済みRefでマイグレーション一覧とドライランを照合し、スキーマ、既存データ件数、バックアップを確認する。マイグレーション本体と公開用ラッパーSQLは別にレビューする。Data APIの公開スキーマを `nectellar_sync_api` のみにし、公開RPCを `sync_read`・`sync_write` に限定する。RLS、所有者分離、匿名・非メンバー拒否を確認。先行する認証だけのリリースでも既存データはローカルに残す。[Supabase Data APIのアクセス制御](https://supabase.com/docs/guides/api/securing-your-api)
4. **取り込みの承認と照合**。端末別に取得日時、エクスポートID、ハッシュ、コレクション別件数・ID、履歴の参照関係、設定を記録する。iPhone PWAを第一候補とし、Safari実測結果と照合する。同一IDで内容が異なる行、別IDで内容が似た行、Rushの順序と設定差分は人が判断し、別端末の行を黙って上書きしない。候補スナップショットは隔離DBに復元し、同梱した履歴と日時を照合する。件数・含める端末・除外する衝突・手動天気座標の移行を承認後に限り、空の対象アカウントへ既存の `sync_seed` で投入する。seedはData APIの公開範囲外とし、管理手順で一時権限を付与・解除する。一般ユーザー向け取り込みAPIは設けない。内容とIDの照合用に、論理データとアプリの同期応答を別々に確認する。
5. **同期への切り替え**。元の端末別ファイルとクラウドの新しいバックアップを保全し、PC・iPhoneの同一アカウントを確認した後に同期スイッチを承認のうえ切り替える。クラウドキャッシュと未送信の列は原本と別管理。件数・IDが検証されるまでは端末上の編集を止める。

## ロールバック

アプリに異常がある場合は、同期のサーバーとクライアント両方のフラグを無効化し、または直前の承認済みデプロイへVercelからロールバックする。OAuthの異常時は認証側のフラグも両方無効化する。旧版へ戻すと元のローカルデータを使うため、クラウドだけで行った変更はDBと操作レシートに保全し、端末原本と自動統合しない。DBスキーマを巻き戻してデータを消さず、必要に応じて同期APIの公開だけを閉じる。バックアップからの再取り込みを行う場合は別の隔離環境で復元し、同じ照合と承認を繰り返す。
