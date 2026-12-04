# Nectellar の開発用 Supabase 基盤

現行UIの正本は IndexedDB `nectellar` v1。予定、タスク、履歴、Rush の4ストアを維持し、Heavy Mellow とテキストコピーもそこから取得する。Googleログインはローカル開発用プレビューでのみ有効化できる。プロフィール入力、データ移行、クラウドからの画面読み込みは後続工程。

## DB設計

| テーブル | 主キーと参照 | 主な列と処理 |
| --- | --- | --- |
| `profiles` | `owner_id uuid` がPK兼 `auth.users(id)` へのFK | 表示名、言語、作成・更新日時、更新番号。プロフィール工程まで権限・APIを付けない。 |
| `orbit_events` | `(owner_id uuid, id text)`、所有者は `auth.users` | タイトル、開始・終了日、終日、開始・終了時刻、色、メモ、日時、更新番号、削除印。 |
| `shredder_tasks` | `(owner_id, id)`、所有者は `auth.users` | タイトル、メモ、状態、Star、期限日・時刻、現在の完了ID、日時、更新番号、削除印。 |
| `shredder_history` | `(owner_id, id)`、`(owner_id, task_id)` がタスクのFK | 発生時刻、完了の直前状態・タイトル・Star、再開元と再開先、Undo期限、取り消し印。 |
| `mutation_receipts` | `(owner_id, request_id uuid)`、所有者は `auth.users` | 操作種別、入力のSHA-256、結果ID・更新番号、作成日時。同じ操作IDと入力には確定済み結果を返す。入力内容自体を複製して保存しない。 |

IDは旧クライアントの32桁文字列を保持できる `text`。日時は壁時計の値を `date`・`time` に、記録時刻を `timestamptz(3)` に保存し、APIは日付を ISO 日付、時刻を `HH:mm`、記録日時をUTCのISO文字列で返す。時刻付き予定の開始時刻は必須、終了時刻は任意。カレンダーへの表示日と東京での期限判定は既存の関数を再利用する方針。

完了参照と再開参照は所有者・タスク・履歴ID・履歴種別の複合FKで制約する。状態変更はタスクの行ロック、更新番号照合、履歴追加・更新を同じトランザクションで行う。Undo は DB 時刻で3秒以内に限り、その完了を通常履歴から除外して直前状態を復元する。削除は論理削除とし、履歴を保持する。複製は開始日の差に合わせて期間を移し、一括で確定する。

将来の `shredder_subtasks` は、`(owner_id uuid, id text)` をPK、`(owner_id, task_id)` を親タスクの複合FKとし、タイトル、状態、順序、更新番号、作成・更新日時、削除印を候補とする。親削除時の挙動と完了の連動は別途決定。追加マイグレーションで本人RLSと親単位のインデックスを導入できる。現時点でテーブル・UI・ソフトウェアAPIは作成しない。

## API契約と権限

`GET /api/dev/cloud/orbit` は未削除の予定、`GET /api/dev/cloud/shredder` は本人のタスクと履歴のスナップショットを返す。後者は過去の履歴表示に必要な削除済みタスクも含む。取り消した完了イベントは通常履歴から除外する。更新番号はJSON上で10進文字列。

両パスの `POST` は次の形を受け付ける。

```text
{ "action": "update", "requestId": "<operation UUID>",
  "payload": { "id": "<record ID>", "revision": "2", "task": { "starred": true } } }
```

| リソース | 操作 | ペイロード |
| --- | --- | --- |
| ORBiT | `create`, `update`, `delete`, `duplicate` | 新規・編集は既存の予定入力 `event`。既存行の操作では `id` と `revision`。複製では `dates`。 |
| Shredder | `create`, `update`, `undo`, `delete` | 新規は `task.title` と任意の `task.due`・`task.memo`。編集は `title`・`memo`・`status`・`starred`・`due` の部分更新。既存行の操作では `id` と `revision`。 |

成功時は操作結果のID・更新番号を返す。再送は同一リクエストID・同一ペイロードを使う。異なる入力でIDを使い回した場合と更新番号の競合は409。他人・削除済み・存在しない対象への更新は404。認証エラーは401、匿名アカウントや権限不足は403、入力エラーは422、上流停止やタイムアウトは502/503。UI同期時はデータを再取得し、競合時は入力を保持して利用者に判断を求める。

Data APIに公開するのは `nectellar_api` のRPC 2本だけ。内部テーブルと補助関数は `nectellar_private` に置く。すべての関数は `SECURITY INVOKER`、全テーブルに所有者RLS。所有者は `auth.uid()` で設定し、利用者に所有者列・主キーの更新、物理削除を許可しない。内部スキーマへのSQL権限はRPCの実行に必要な列・操作に限る。PostgRESTの公開スキーマを広げると、この境界が変わるため、内部スキーマを公開対象に追加しない。

開発時の接続先は `http://127.0.0.1:55321` だけ。NitroはSupabase AuthでBearer JWTを検証し、同じ本人トークンでRPCを実行する。Google開発フラグ有効時はセッションCookieを要求し、Bearerだけのアクセスを拒否する。publishable/anonキーを使い、secret・service_roleキーは受け付けない。フラグ既定OFF、Nuxt開発サーバーはループバック、ビルド済みのProduction/Previewはフラグを立てても404。接続先未確認のホスト型プロジェクトを選ぶ仕組みは含めない。

## 隔離ローカル検証

1. Dockerで使われていないポートであることと、`supabase/config.toml` の `project_id = "nectellar-foundation"` を確認する。CLIは `npx --yes supabase@3.4.0 start`。本構成ではAPI 55321、DB 55322を使用する。同じリポジトリで他のSupabaseへのlinkは行わない。
2. `npx --yes supabase@3.4.0 status -o env` からAPI URLとpublishableキーを取得し、ローカルであることを確認する。値はコミットやログに載せない。環境変数は `NUXT_CLOUD_DEVELOPMENT_ENABLED=true`、`NUXT_CLOUD_DEVELOPMENT_URL=http://127.0.0.1:55321`、`NUXT_CLOUD_DEVELOPMENT_PUBLISHABLE_KEY`。
3. `npm run dev -- --host 127.0.0.1 --port 4324` で起動し、同じ環境変数を設定した別のシェルで `npm run test:cloud-local`。二人のテストユーザーと合成データをローカルに作る。既存のホスト型開発環境や、本番のURL、認証情報を渡さない。
4. `npm run test:db` はDocker不要のPostgreSQLテスト。Authクレームを模擬するため、実JWTの検証は手順3で行う。作業後はこのプロジェクトだけ `npx --yes supabase@3.4.0 stop` で停止する。
5. `npx --yes supabase@3.4.0 migration up` はこのCLIバージョンでローカル既定。実行前に対象スタックを確認し、`--remote` を付けない。適用済みのバージョンは履歴によりスキップされる。共有DBへの適用後は履歴済みのファイルを編集せず、新規マイグレーションで変更する。

## 移行・復元の計画

この節はDB基盤の当初範囲を記録している。Rush・永続設定を含めた最終目標は [全データ同期と初回移行](cloud-sync-design.md) を参照。

- 元データがあるオリジン・ブラウザープロファイルで、予定・タスク・履歴を読み取り専用トランザクションで取得し、バージョン・エクスポートID・件数・チェックサム付きJSONにする。Rushはローカル保持。
- Googleログイン後にAuth UUIDを確定し、ID・日時・履歴参照を維持してドライランする。同じIDで内容一致は再送扱い、内容不一致や削除済みIDは衝突として停止。取り込みは所有者ごとの冪等IDで一括確定する。
- 確定後に件数、ID集合、正規化後ハッシュ、履歴の関連を照合する。合格まで原本は変更しない。原本とバックアップは照合後も保持する。
- 共有DBを更新する前に暗号化した論理バックアップを取得し、Auth UUIDとGoogle identityを含めて隔離先で復元・照合する。Supabase Freeの自動バックアップを前提にせず、開発と本番でプロジェクト・認証情報を分離する。本番適用・移行は通常のVercelビルドから独立させる。

## ホスト型の開発プロジェクトでの初回適用

1. 認証済みSupabase CLIのプロジェクト一覧とDashboardの **Project Settings → General → Reference ID** を照合する。プロジェクトの用途、参照ID、組織、DBホスト名を確認する。本番と他アプリを除外できるまではlinkやSQL適用を行わない。
2. 確認済み開発プロジェクトでマイグレーション履歴、対象スキーマと権限、RLS、Data API公開範囲、対象テーブル件数、Authプロバイダー・登録設定を読み取り専用で調べる。行の内容、メールアドレス、接続文字列、管理キーはログに出さない。
3. 既存DBが空でない場合、対象のDB資格情報をGit管理外のシークレットストアから取得する。スキーマ・データ・適用履歴を暗号化して保管し、Supabase Freeの自動バックアップを前提にしない。Authのユーザーと関連するUUIDの復元可否も確認する。隔離先で復元し、件数・ID集合・履歴FK・RLSを照合する。バックアップに未検証の部分がある状態で適用へ進まない。
4. マイグレーション3本と現行スキーマを照合する。過去2本は作成済みの同名オブジェクトがある場合に停止する。3本目はタスクに `memo text not null default ''` を追加し、該当列の権限と2つのRPC関数定義を更新する。データを書き換えるSQLや削除SQLは含めない。対象環境・差分・バックアップ/復元結果をまとめ、ユーザー承認後に確認済みバージョンだけを適用する。
5. 開発用テストユーザー2名を使い、匿名拒否、所有者分離、予定のCRUD・複製、タスクのCRUD・メモ・履歴・Undo、競合、再送を再検証する。テスト後のデータ処置は合意した範囲に限定する。公開スキーマは `nectellar_api` のみとする。Data APIはNitroのGoogleアカウント制限を通らず、RLSは所有者分離を行う。本番・限定公開へ進む前に、DB/RPCでも登録済みAuth UUIDの許可を検証するか、Authフックで許可済みGoogle identity以外のセッション発行を拒否する。Authフックの利用可否とアクセス経路は別途実環境で確認する。

## 開発用Google認証

開発用のNuxtは `http://127.0.0.1:4324` にだけバインドする。Authの接続先は専用ローカルSupabaseか、承認済みのホスト型プロジェクト `cggekavwntpgztxxonhs`。ホスト型では認証とセッションの検証を行う。ホスト型データのRPCはこの工程では公開せず、既存画面はIndexedDBを使用する。

### Google Cloud Console・Supabase Dashboard

1. Google Cloud Consoleで開発専用プロジェクトを選ぶ。**Google Auth Platform → Branding** でアプリ名を `Nectellar Dev` にし、本人のサポート用メールと連絡先を設定する。**Audience** は `External` の `Testing` のまま、**Test users** に本人のアカウントを追加する。**Data Access** は `openid`、`email`、`profile` の基本スコープまで。
2. **Google Auth Platform → Clients → Create client** で `Web application` の `Nectellar Dev Web` を作る。Authorized JavaScript origins は `http://127.0.0.1:4324`、Authorized redirect URIs は `https://cggekavwntpgztxxonhs.supabase.co/auth/v1/callback`。
3. **開発Supabase → Authentication → URL Configuration** の Site URL は `http://127.0.0.1:4324`、Redirect URLs は `http://127.0.0.1:4324/api/dev/auth/callback` を完全一致で登録する。GoogleからSupabaseへのコールバックと、SupabaseからNitroへの戻り先は別のURL。
4. **Authentication → Sign In / Providers → Google** を有効化し、開発用Client IDとClient Secretを各欄に直接入力する。Skip nonce checks と Allow users without an email はオフのまま。Client SecretをNuxtやGitへ保存しない。

### ローカル環境

Git対象外の `.env.google-hosted.local` を使用する。publishableキーは対象の開発プロジェクトから取得し、環境変数に渡す。

```dotenv
NUXT_CLOUD_DEVELOPMENT_ENABLED=true
NUXT_CLOUD_DEVELOPMENT_URL=https://cggekavwntpgztxxonhs.supabase.co
NUXT_CLOUD_DEVELOPMENT_PUBLISHABLE_KEY=<開発プロジェクトのpublishableキー>
NUXT_GOOGLE_DEVELOPMENT_ENABLED=true
NUXT_GOOGLE_DEVELOPMENT_ALLOWED_SUBJECT=
NUXT_GOOGLE_DEVELOPMENT_ACCESS_COOKIE_SECONDS=10
```

- 起動は `npm run dev -- --host 127.0.0.1 --port 4324 --dotenv .env.google-hosted.local`。検証ページは `http://127.0.0.1:4324/auth/login`。
- 初回のホスト型ログインでは、許可するGoogleの `sub` が空の間、GoogleアカウントをSupabaseで確認した後に検証用セッションを失効させる。ブラウザーにアプリセッションは発行しない。本人が使ったことを確認済みのGoogle identityを開発DBから読み取り、`NUXT_GOOGLE_DEVELOPMENT_ALLOWED_SUBJECT` に設定してから再起動し、本人として再ログインする。複数の候補がある場合は自動選択しない。
- ローカルSupabaseのAuthプロバイダーを使う場合は、隔離した設定で `auth.external.google` を有効化し、開発用のclient_idとsecretを環境変数参照で渡す。Google側のコールバックは `http://127.0.0.1:55321/auth/v1/callback`。ローカルSupabaseの場合は最初から許可する `sub` が必要。
- OAuthはSupabase AuthのPKCE。コード交換・照会・更新・ログアウトはNitro内で実行する。HTTPループバックのみに限定し、Cookieは `HttpOnly; SameSite=Lax`。ローカルとホスト型のCookie名を分ける。本人はSupabaseで検証されたGoogle identityの `sub` で確認し、データ所有者は引き続きSupabase Auth UUID。HTTPS環境へ拡張する場合はSecure Cookieと固定のオリジンで検証する。
- `NUXT_GOOGLE_DEVELOPMENT_ACCESS_COOKIE_SECONDS=10` は更新試験用。通常の初期値は3600秒で、実際のトークン寿命を超えない。ログイン後、10秒以上おいてセッション状態を再取得し、Supabase側で更新トークンのローテーションを照合する。
- `node --test tests/google-development-hosted.mjs` でホスト型開発AuthへのPKCE開始、同一オリジン制約、ローカルCookieの分離、ホスト型RPCの遮断を確認する。実ログイン後は、本人と異なる所有者のRLSをロールバック付きSQLで検証する。Data APIを公開した状態での実JWTによるCRUDは後続の検証。

公式資料 — [GoogleとSupabase Authの設定](https://supabase.com/docs/guides/auth/social-login/auth-google) · [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow) · [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) · [Data APIのスキーマ公開](https://supabase.com/docs/guides/api/securing-your-api) · [マイグレーション](https://supabase.com/docs/guides/local-development/database-migrations) · [バックアップ](https://supabase.com/docs/guides/platform/backups)
