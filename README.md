# えどぼり書道教室 Webサイト

公開URL: https://norikoono.github.io/senju-hp-sample/

## 日常の更新 (スマホの管理画面から)

お知らせ・トピックス・開講日・生徒の作品・料金表は、合言葉で入る管理画面から更新できます。
保存すると GitHub Actions がデータファイルを書き換えて公開し、結果が管理画面に表示されます。AI は使っていません。

- 仕組みの説明: [docs/adr/0002-admin-page.md](docs/adr/0002-admin-page.md)
- 管理画面の設定: [tools/gas/README.md](tools/gas/README.md)

## 手で直す場合

| 更新したいもの | 編集するファイル | 写真の置き場所 |
|---|---|---|
| お知らせ (ページ上部) | `news.js` | - |
| トピックス | `topics.js` | `topics/` |
| 開講日カレンダー | `calendar.js` | - |
| 生徒の作品 | `works.js` | `works/` |
| 月謝・入会金 (料金表) | `fee.js` | - |
| トップ・講師・教室の様子の写真 | - | `images/` (`images/README.md` 参照) |
| 講師紹介など上記以外 | `index.html` | - |

各ファイルの先頭に書き方のコメントがあります。
編集したら commit して push すると、1〜2分で公開サイトに反映されます。

## 開発メモ

```
node tools/validate.js                       # データファイルの検査
RESPONSE_ID=<依頼ID> node tools/apply-update.js   # inbox/<依頼ID>.json を手元で反映
```
