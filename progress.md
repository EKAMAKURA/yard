# progress（再開したら最初に読む）

ゲーム名は「横浜ベイの逃走者（ランナー）」（ユーザーの決定 U4）。台帳 id・URL は `yard`、フォルダ名は `YOKOHAMA YARD` のまま。

## 完了
- 雛形を作成（2026-12-01、`../ゲーム仕様書/tools/new_game.cjs`）。
- 仕様 v2（`docs/01_spec.md`。仕様レビュー REVISE → §9 に反映。U1 共通構成・U2 封をした記録・U3 練習モード・U4 名前・U5 封を開けない怪盗は探偵の勝ち）。
- 地図・移動・設定・封（`src/rules.js`、SHA-256 は自前）、再生（`src/engine.js`）、練習の探偵（`src/cpu.js`）、同期（`src/game.js`）、画面（`src/app.html`。地図の絵は `data/map.svg`＝原本 mockup の SVG）。
- 試験: 単体6・再生10・練習2・結合6・画面2・ルール3。`.\verify.ps1` 8項目 PASS（2026-12-01）。

- 実装レビュー REVISE（高1・中4・低）→ 反映（仕様 §9.9）。verify 8項目 PASS。
- 公開（2026-12-01）: https://ekamakura.github.io/yard/ 。実 Firebase で許可・拒否18項目を確認（確認用データは消した）。台帳を公開済みに、ホームにカードを追加して deploy。

## 実行中
- なし。

## ブロック中（ユーザー待ち）
- 家族の実機確認（遊んだときに報告をもらう）。

## 次にやること
1. 本物のブラウザで地図の見え方・拡大と移動・タップを確かめる（DOM 代役の試験では絵は見ていない）〔未確認〕。
2. 家族の実機確認（2台以上・iPhone の拡大と移動・音と振動）。

## 変更したファイルと理由
- `docs/01_spec.md`: 仕様 v1→v2（仕様レビューの反映と、ユーザーの決定 U4・U5）。
- `data/map.json`・`data/map.svg`: 原本の写し（map.svg は Main.dc.html の SVG を取り出し、位置の style だけ外した）。
