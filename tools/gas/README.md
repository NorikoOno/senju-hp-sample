# 管理画面 (GAS) の設定手順

スマホから お知らせ・トピックス・日程・作品・料金 を更新する管理画面です。合言葉を入れて使います。
設計は [ADR-0002](../../docs/adr/0002-admin-page.md) を参照。

| ファイル | 内容 |
|---|---|
| `Code.gs` | サーバー側 (入室、GitHub への読み書き、反映状況の確認) |
| `admin.html` | 管理画面 |
| `appsscript.json` | 設定 (デプロイした人として実行・全員アクセス可) |

GAS プロジェクト「えどぼり書道教室 HP更新」は clasp で作成・転送済みです。設定は管理画面の中で完結します (GAS エディタを開く必要はありません)。

## 1. GitHub のトークンを発行する

1. https://github.com/settings/personal-access-tokens → **Generate new token**
2. Repository access: **Only select repositories** → `senju-hp-sample`
3. Repository permissions:
   - **Contents: Read and write**
   - **Actions: Read-only** (反映状況を画面に出すため)
4. 有効期限は 1 年など長めに。発行された値をコピー

## 2. 管理画面を開いて初期設定する

管理画面の URL を **このスクリプトの持ち主の Google アカウントでログインしたブラウザ** で開く。

```
https://script.google.com/macros/s/AKfycbxSJs_BHbHUMawa6zqUe-UuCXIyXvGILztp2sHNKG0GLwf-s5sKwbwFoNDC--Q5tG8o/exec
```

1. 初回は Google の権限確認が出ることがある。許可する
   (「詳細」→「(安全ではないページ) に移動」→ 許可。自分で作ったスクリプトなので問題ない)
2. 「管理画面の初期設定」に、手順 1 のトークンを貼り、合言葉を決めて「設定して管理画面に入る」
3. トークンに問題があれば、その場で理由が表示される

作業者には **URL と合言葉** を伝えるだけでよい。スマホではホーム画面に追加しておくと便利。

トークンの期限が切れたら、管理画面の「履歴」タブ一番下の「GitHub のトークンを貼り替える」から入れ直す。

## コードを直したとき

```
cd tools/gas
npx clasp push -f                              # Code.gs / admin.html / appsscript.json を転送
npx clasp create-deployment -i <デプロイID>     # 同じ URL のまま新しい版を公開
```

## よくあるトラブル

| 症状 | 原因と対処 |
|---|---|
| 初期設定の画面が出ない | もう設定済み。合言葉を忘れたら GAS エディタのスクリプトプロパティ `ADMIN_PASSWORD` を見る |
| 「GitHub のトークンが無効です」 | 期限切れか値の間違い。作り直して `GITHUB_TOKEN` を更新 |
| 保存はできるが「反映しています…」のまま | トークンに **Actions: Read-only** がない。GitHub の Actions タブで実行自体は確認できる |
| 「ほかの人が先に更新していました」 | 別の人 (または別のタブ) が同じ項目を先に保存した。画面を読み込み直してから直す |
| 合言葉が漏れた | `ADMIN_PASSWORD` を変える。入室中の人も次の操作から入り直しになる |
