# day-pwa

個人用 PWA「Day」。株 (Stock) と先物 (Future) の損益を毎日30秒で記録し、History / Analytics で振り返る。
Food / Training は v14 (2026-11-28) で画面から外した。本人が入力した記録は保存データの中に残してある (読み書きはしない)。

- 公開先: https://ngimsnr.github.io/day-pwa/ (GitHub Pages, main ブランチ root)
- 記録データはユーザー端末の localStorage のみ。サーバー送信なし

## 設計原則

1. **シンプル・ミニマル維持**。機能は足すより削る。「便利そう」だけでは追加しない
2. 配色は White / Black / Gray のみ。**色で情報を伝えない** (達成も損益の正負もモノクロ+記号)
3. 文言・並び順は固定。動的な並び替え・レコメンド・演出はしない。画面の文言は英語 (2026-11-28 統一)
4. 30秒で記録できることを最優先。タップ数を増やす変更は要注意

## 変更時の必須手順

1. データ形式を変える場合: `js/store.js` の `defaultState` の version を +1 し、`migrate` チェーンに `migrateVN` を追加。**既存端末の記録は必ず保持する**
2. `sw.js` の `VERSION` を +1 (忘れると端末に配信されない)
3. 検証: `node --check js/*.js` と `node test/store.test.js` (データ層の移行・集計・取り込みを照合。全項目 OK になること)。移行や集計を変えたら、このテストに確認項目を足す
4. push 後、`gh api -X POST repos/ngimsnr/day-pwa/pages/builds` で Pages 再ビルドを実行し、`sw.js` の配信 VERSION を curl で確認 (CDN キャッシュ最大10分)

## 構成

- `index.html` — 画面骨組み (Today / History / Analytics / 設定)
- `js/store.js` — データ層: 永続化・migrate・集計 (`DEFAULT_FOODS` / `defaultSchedules` は古いデータを移行するためだけに残している)
- `js/app.js` — UI 層: 描画とイベント
- `sw.js` — オフラインキャッシュ + 自動更新 (新 SW 有効化で自動リロード)
- `test/store.test.js` — データ層のテスト (Node だけで動く)
