# PDPL LINE連携デモ（モック）＋ 申込から口座振替登録までの体験（flow版）

> このフォルダは、9月のデモ（三野輪さん作）をコピーして、「申込から口座振替登録まで」の画面遷移を体験できるようにしたものです。追加した内容は、後ろの「申込から口座振替登録までの体験（このコピーで追加したもの）」にまとめています。既存のLINE連携（LIFFのIDトークン検証、友だち確認、Webhook、プッシュ通知）の作りは変えていません。従来の年収入力の画面は `?legacy=1` で今までどおり開けます。

2026年9月に、LINEまわりの動きの認識を合わせるために作ったデモです。自分たちのLINE公式アカウントとCloudflareのアカウントで、同じものを動かすための手順をまとめています。

本番の仕様・API・採用技術を決めるものではありません。審査結果は固定の値を返すスタブで、杯王・Paysysには接続しません。

## できること

1. 店舗ごとのQRコードを読むと、LINEの中で画面（LIFF）が開く
2. 友だち追加をしていなければ、その場で友だち追加に進む
3. 友だち追加の通知（Webhook）を受けて、利用者を作る
4. 申込を送ると、本人と友だち状態をサーバーで確かめてから、申込を保存する（flow版：申込の入力項目は資料にある項目名。従来版：年収だけ）
5. 約3秒後に、体験用の結果を保存し、LINEのトークに通知を送る（flow版：本文とボタンの通知。従来版：固定の50万円）
6. 通知やリッチメニューから、本人の結果だけを見られる
7. センターの確認画面で、利用者・申込・通知・通信の履歴を見られる

LINEを使わずにPCだけで流れを試す「リハーサル」もあります（通知は送りません）。

## 構成

| 部品 | 内容 |
|---|---|
| LINE公式アカウント | 利用者が友だち追加する相手。通知の送り主 |
| Messaging APIチャネル | 通知の送信（プッシュ）、Webhookの受信、リッチメニュー |
| LINEログインチャネル | 利用者の認証。LIFFアプリの登録先 |
| LIFFアプリ | LINEの中で開く画面の登録（LIFF ID、エンドポイントURL） |
| Cloudflare Worker | 画面の配信、API、Webhookの受け口（`worker.ts`） |
| Durable Object（SQLite） | 利用者・店舗・申込・通知・通信の履歴の保存 |

Messaging APIチャネルとLINEログインチャネルは、必ず同じプロバイダーの下に作ります。プロバイダーが違うと、同じ人でもLINEのユーザーIDが変わります。

## 用意するもの

- LINE公式アカウントを作れるLINEビジネスID、LINE Developersのアカウント
- Cloudflareのアカウント（Workers。無料プランで動きます）
- Node.js 22.14以降、npm
- リッチメニューを設定する場合は Python 3（画像を作り直す場合は Pillow も）
- 確認用のスマートフォン（LINEアプリ）

## 手順

### 1. LINE公式アカウントとMessaging APIチャネルを作る

1. [LINE Official Account Manager](https://manager.line.biz/) で公式アカウントを作る
2. 「設定」→「Messaging API」で利用を有効にし、プロバイダーを選ぶ（あとから変えられません）
3. [LINE Developers](https://developers.line.biz/console/) で、そのプロバイダーにMessaging APIチャネルができたことを確かめる
4. 次の値を控える
   - チャネルID（`messagingChannelId`）
   - チャネルシークレット（`LINE_CHANNEL_SECRET`。Webhookの署名の検証に使う）
   - チャネルアクセストークン（長期）を発行する（`LINE_CHANNEL_ACCESS_TOKEN`。通知の送信に使う）
   - 公式アカウントのベーシックID（`@`で始まるID）

### 2. LINEログインチャネルとLIFFアプリを作る

1. 同じプロバイダーで「新規チャネル作成」→「LINEログイン」を選ぶ。アプリタイプは「ウェブアプリ」
2. 「チャネル基本設定」→「リンクされたLINE公式アカウント」で、手順1の公式アカウントを選ぶ
3. 「LIFF」タブ→「追加」で、次のように登録する

| 項目 | 値 |
|---|---|
| サイズ | Full |
| エンドポイントURL | いったん仮のHTTPSのURL。手順5で `https://<Workerのドメイン>/app` に変える |
| Scope | `openid`、`profile` |
| 友だち追加オプション | On（Normal） |
| Scan QR、モジュールモード | オフ |

4. LINEログインのチャネルID（`loginChannelId`）と、LIFF ID（`liffId`）を控える

開発中のチャネルは、チャネルの権限（Admin・Tester）を持つLINEアカウントだけが使えます。ほかの人に試してもらうときは、Testerに足すか、チャネルを公開します（公開すると開発中には戻せません）。

### 3. ソースコードを自分の環境に合わせる

書き換えるのは2か所です。

`src/config.ts`

```ts
export const config = {
  origin: "https://<Workerのドメイン>",       // 手順4でデプロイすると決まる
  liffId: "<LIFF ID>",
  loginChannelId: "<LINEログインのチャネルID>",
  messagingChannelId: "<Messaging APIのチャネルID>",
  officialAccount: "@<ベーシックID>",
  friendUrl: "https://line.me/R/ti/p/%40<ベーシックIDの@を除いた部分>",
  ...
};
```

`wrangler.jsonc` の `name`（Workerの名前。URLの一部になる）

店舗（架空の2社・2店舗）を変えるときは、同じ `src/config.ts` の `stores` を直します。

### 4. 秘密情報を設定して、デプロイする

```sh
npm ci
npx wrangler login
npm run deploy
npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
npx wrangler secret put LINE_CHANNEL_SECRET
npx wrangler secret put ADMIN_PASSWORD
```

- `npm run deploy` のあとに表示されるURL（`https://<name>.<アカウント>.workers.dev`）が、Workerのドメインです。`src/config.ts` の `origin` をこのURLにして、もう一度 `npm run deploy` します
- `ADMIN_PASSWORD` は、センターの確認画面を開くときのパスワードです。自分で決めます
- 手元で動かすときは、`.env.example` を `.env.local` にコピーして値を入れ、`npm run dev` を実行します。`.env.local` はGitに入れません
- チャネルシークレットとアクセストークンは、コード・ログ・Gitに書きません

### 5. LINEにURLを登録する

| 設定する場所 | 値 |
|---|---|
| LINEログインチャネル →「LIFF」→ エンドポイントURL | `https://<Workerのドメイン>/app` |
| Messaging APIチャネル →「Messaging API設定」→ Webhook URL | `https://<Workerのドメイン>/api/line/webhook` |
| 同じ画面の「Webhookの利用」 | オン |

Webhook URLの「検証」を押して、成功することを確かめます。

LINE Official Account Managerの「応答設定」では、Webhookをオンにします。このデモは、Webhookからメッセージを返しません（あいさつメッセージは、公式アカウントの設定のものが送られます）。

### 6. リッチメニューを設定する（任意）

トークの下に「申込状況・審査結果を見る」のメニューを出します。

```sh
python3 scripts/configure-rich-menu.py
```

- `.env.local` の `LINE_CHANNEL_ACCESS_TOKEN` と、`src/config.ts` の `officialAccount`・`liffId` を使います
- トークンの公式アカウントが `officialAccount` と違うときは、設定せずに止まります
- メニューの画像は `assets/rich-menu.png` です。`python3 scripts/make-rich-menu.py` で作り直せます（フォントの場所はmacOSのものです）
- メッセージは送りません

### 7. 動かして確かめる

1. PCで `https://<Workerのドメイン>/` を開く（店舗QRの入口）
2. `https://<Workerのドメイン>/center` を開き、`ADMIN_PASSWORD` でログインする
3. スマートフォンで店舗QRを読む。LINEの中で画面が開き、未追加なら友だち追加に進む
4. 架空の年収を入れて送る。センターの画面で、申込の保存→スタブへの依頼→結果の保存→LINEへの通知を確かめる
5. スマートフォンに通知が届く。リンクから結果を開く
6. もう1つの店舗のQRでも申し込み、結果が店舗ごとに残ることを確かめる

LINEを使わない確認は、`https://<Workerのドメイン>/rehearsal?entry=sato-shinjuku-demo` を開きます。

自動テストは `npm test` です（LINEのAPIは呼びません）。

## 通信の流れ

| タイミング | 送り元 → 送り先 | 内容 |
|---|---|---|
| 店舗QRを読む | 端末 → LINE（LIFF） | LIFF ID、店舗の入口コード（`entry`） |
| LIFFを開く | LINE → Worker `/app` | 画面の取得 |
| 友だち追加 | LIFF ↔ LINE | `liff.requestFriendship()`、`liff.getFriendship()` |
| 友だち追加・ブロック | LINE → `/api/line/webhook` | follow・unfollow。署名を確かめて、利用者を作る・状態を変える |
| フォームを出す前 | LIFF → `/api/friendship` → LINE | 本人と友だち状態の確認 |
| 申込を送る | LIFF → `/api/application` | IDトークン、アクセストークン、店舗コード、年収、同意 |
| 本人の確認 | Worker → LINE | IDトークンの検証、アクセストークンの検証、プロフィール、友だち状態 |
| 約3秒後 | スタブ → DB | 固定の結果（50万円） |
| 結果の保存のあと | Worker → LINE Messaging API | プッシュ通知（店舗名、結果のLIFFのURL） |
| 通知・メニューから開く | LIFF → `/api/session` → `/api/me` | 本人を確かめ直して、本人の結果だけを返す |

## ファイル

| ファイル | 内容 |
|---|---|
| `worker.ts` | API、Webhook、DB、通知、スタブ |
| `src/config.ts` | LINEのID、WorkerのURL、店舗 |
| `src/main.ts` | 画面（店舗QRの入口、LIFFのフォーム・結果、センター、リハーサル） |
| `src/webhook.ts` | Webhookの署名の検証と、follow・unfollowの取り出し |
| `src/domain.ts` | 入力のチェック |
| `scripts/` | リッチメニューの画像の作成と設定 |
| `tests/` | 自動テスト |
| `wrangler.jsonc` | Workerの設定 |

## 申込から口座振替登録までの体験（このコピーで追加したもの）

方針：資料に書かれている画面・文言・順番だけで作っています。資料にない項目・文言・値は作らず、「資料に記載なし」と画面に出しています。画面・トーク通知の中身は、実画面版（画面遷移イメージ①の実画面版）と同じです。画面ID（`line-liff-03` など）は、画面一覧のとおりです。

### 体験の順番

| 順 | 画面ID | 内容 |
|---|---|---|
| 1 | （QR） | 店舗のQRを読む。画面ではない |
| 2 | line-liff-01 | 申込入口・友だち追加 |
| 3 | line-liff-02 | 申込に関する規約・同意（3つの規約を開いて確認し、チェックすると進める） |
| 4 | line-liff-03 | ユーザー情報入力（資料にある項目名だけ。必須・任意・入力の種類は資料に記載なし） |
| 5 | line-liff-04 | 入力内容の確認 → 「この内容で申し込む」で申込を保存 |
| 6 | line-liff-05 | 申込時審査受付完了 |
| 7 | line-talk-01（保留は line-talk-02 → line-liff-08） | 約3秒後にトークへ審査結果のお知らせ。ボタンで開く |
| 8 | line-liff-06 | 審査結果確認 |
| 9 | paysys-03 → 04 → 05 → 06 | 加盟店の操作。体験用のボタンで代わりに進める（画面の中身が資料にない所は作り込まない） |
| 10 | line-talk-04 | 支払い内容の確認のご案内（トーク）。ボタンで開く |
| 11 | line-liff-12 → line-liff-14 | 最終支払いパターン確認 → 契約合意 |
| 12 | line-liff-13 | 契約申し込み完了（最終の審査中）。約3秒後にトークへ結果 |
| 13 | line-talk-06（NGは line-talk-05） | 契約成立のお知らせ（契約書の交付・口座登録の案内） |
| 14 | line-liff-15 → line-pdf-01 | 契約情報連携・契約書面（トークの「契約内容・書面を見る」） |
| 15 | line-liff-16 → paydesign-01 | 口座振替申し込み → 決済システム側の画面（PDPLでは作らない。ここで体験は終わり） |

分岐（体験用の切り替え。LIFFの下の「体験用の操作」）：申込時の審査結果（OK／保留／利用できない）、確定額の判定（OK／事前審査OKの額を超える→line-liff-11で申し込み直し）、契約時の審査（2回目）（OK／NG）、手続き再開画面（line-liff-10）を挟むか（資料では未決）。「金額を下げるとOK」は議事録ではない案のため入れていません。

### 動かし方

| 目的 | 方法 |
|---|---|
| ブラウザだけで全体を体験（サーバー不要） | 別ファイルの `PDPL_申込から口座振替登録まで_体験モック_20261202.html` をダブルクリック。作り直すときは `npm run build:mock -- <出力するHTMLのパス>` |
| PCで、トークとLIFFを並べて試す（サーバーの動きを含む。LINEには通信しない） | `npm run build` のあと `npm run dev`（`wrangler dev`。ローカルだけで動く）し、`http://localhost:8790/rehearsal` を開く |
| PCで、LINE実機と同じLIFF画面だけを見る | `http://localhost:8790/rehearsal?view=liff` |
| LINE実機 | 下の「LINEで動かすとき」。デプロイはこの作業ではしていません |

### 追加・変更したファイル

| ファイル | 内容 |
|---|---|
| `src/flow/machine.ts` | 流れの状態遷移（画面とWorkerで共通） |
| `src/flow/screens.ts` | 画面ごとの項目・文言（実画面版から。画面一覧の画面名・搭載システム・業務ID入り） |
| `src/flow/messages.ts` | トーク通知（本文とボタン）をLINEのFlex Messageにする |
| `src/flow/ui.ts`、`phone.ts`、`liffpage.ts`、`flow.css` | 画面の描画。`phone.ts`＝トークとLIFFを並べる体験画面、`liffpage.ts`＝LINE実機のLIFF |
| `src/flow/server-driver.ts`、`local.ts`、`boot.ts` | サーバーの記録を使う版／ブラウザだけの版／起動 |
| `worker.ts` | 追加：`/api/flow/start`・`/api/flow/state`・`/api/flow/event`、表 `flows`・`talk_outbox`、時間で進む処理とトーク通知の送信（既存の処理・表は変更なし。利用者の削除・7日削除の対象に新しい表を追加） |
| `src/main.ts` | `/app`・`/rehearsal` を flow版に切り替え（`?legacy=1` で従来の画面） |
| `scripts/build-static-mock.mjs` | ブラウザだけの1ファイルのHTMLを作る |
| `tests/flow-machine.test.ts`、`tests/flow-server.test.ts` | 追加した部分の自動テスト（LINEのAPIは呼ばない） |

### LINEで動かすとき（自分たちのLINE公式アカウント用に置き換える箇所）

置き換える値は、上の「手順」の3〜5と同じです。flow版で追加で必要な設定はありません。

| 場所 | 置き換えるもの |
|---|---|
| `src/config.ts` | `origin`、`liffId`、`loginChannelId`、`messagingChannelId`、`officialAccount`、`friendUrl`（今は三野輪さんの値のまま） |
| `wrangler.jsonc` | `name`（Workerの名前） |
| LINE Developers（LINEログイン→LIFF） | エンドポイントURLを `https://<Workerのドメイン>/app` に |
| LINE Developers（Messaging API） | Webhook URLを `https://<Workerのドメイン>/api/line/webhook` に |
| `wrangler secret put` | `LINE_CHANNEL_ACCESS_TOKEN`、`LINE_CHANNEL_SECRET`、`ADMIN_PASSWORD`（コード・Gitに書かない） |
| `scripts/configure-rich-menu.py` | 変更なし（`src/config.ts` の値を使う） |

トーク通知（審査結果・手続き再開のご案内・審査保留・契約時審査NGなど）は、PDPLセンターからMessaging APIで本文とボタンだけを直接送ります（ファイルは付けません）。ボタンは `https://liff.line.me/<LIFF ID>/?s=<画面ID>` のLIFFを開きます。

### このコピーで確認できていないこと

- LINE実機での動作（実機のLINEで友だち追加・LIFFが開く・トークの通知が届くところ）は、この作業では確認していません。デプロイ・LINEへの送信はしていません。
- トーク通知のFlex Messageが、LINEのAPIに受け付けられるかは未確認です（形は自動テストで確認。送信はしていません）。
- リッチメニューは、従来どおり入口1つ（`assets/rich-menu.png`）のままです。Rev.9の絵（契約前3項目・契約後4項目）は、ブラウザだけの版・リハーサルの画面で再現しています。LINE実機のリッチメニューには反映していません。

## このデモがやっていないこと

- 杯王・Paysysとの通信（スタブが固定の結果を返すだけ）
- 本番向けの認可、監査、不正利用の対策（1人1時間10件の制限だけ）
- 本物の申込の項目・金額の検証（従来版は年収だけ。flow版は、資料にある項目名の入力欄だけで、必須・桁などは決めていない）、毎月の支払い、口座の登録そのもの（決済システム側の画面）
- 通知が届いたかの確認（LINEのAPIが受け付けたことだけを記録する）
- データの長期の保存（検証用のデータは、7日で消える）

## 参考（LINE公式）

- [LIFFアプリを開発する](https://developers.line.biz/ja/docs/liff/developing-liff-apps/)
- [LIFFアプリおよびサーバーでユーザー情報を使用する](https://developers.line.biz/ja/docs/liff/using-user-profile/)
- [LINEログインチャネルにLINE公式アカウントをリンクする](https://developers.line.biz/ja/docs/line-login/link-a-bot/)
- [Messaging APIを始めよう](https://developers.line.biz/ja/docs/messaging-api/getting-started/)
- [フォローイベント](https://developers.line.biz/ja/reference/messaging-api/nojs/#follow-event)
- [リッチメニューを使う](https://developers.line.biz/ja/docs/messaging-api/using-rich-menus/)
