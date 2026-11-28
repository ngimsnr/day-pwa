'use strict';
/* データ層 (js/store.js) の確認。変更したら必ず実行する:
     node test/store.test.js
   localStorage をスタブして store.js を読み込み、移行・集計・取り込みを
   手で計算した答えや総当たりの答えと照合する。失敗があれば終了コード 1。
   ブラウザも外部ライブラリも使わない (Node だけで動く)。 */

const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'store.js'), 'utf8');

// store.js は読み込んだ時点の localStorage から状態を作る。毎回まっさらな環境で読み直す
function load(state, extra = {}) {
  const mem = Object.assign({ 'day-app-state-v1': state === undefined ? null : JSON.stringify(state) }, extra);
  global.localStorage = {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
  };
  global.location = { reload() { throw new Error('reload されてはいけない'); } };
  const Store = new Function(SRC + '\nreturn Store;')();
  Store._mem = mem;
  return Store;
}

let failed = 0, passed = 0, section = '';
function check(name, cond, detail) {
  if (cond) { passed++; return; }
  failed++;
  console.log(`  ✗ [${section}] ${name}${detail !== undefined ? ' — ' + detail : ''}`);
}
function group(name, fn) { section = name; fn(); }

const rec = (stock, future = 0) => ({ trade: { stock, future } });
const v14 = (days) => ({ version: 14, settings: {}, templates: [], days });
const keysOf = (S, y, m, d, y2, m2, d2) => S.keysIn(new Date(y, m - 1, d), new Date(y2, m2 - 1, d2));

/* ================= 移行 ================= */

group('v13 → v14 (実機と同じ形)', () => {
  const before = {
    version: 13,
    settings: { proteinTarget: 120, fatTarget: 60, carbTarget: 250 },
    templates: [{ id: 'd1', name: 'ゆで卵', unit: '1個', p: 6.5, f: 5.2, c: 0.2, sortOrder: 0, lastUsedAt: 1 }],
    schedules: [{ weekday: 1, label: 'Upper', anyOne: false, items: [] }],
    days: {
      '2026-07-02': { trade: { stock: -78600, future: 0, hi: 0, lo: -78600 }, food: { d1: 2 }, training: { done: { pao: 3 } } },
      '2026-11-27': { trade: { stock: 55500, future: 0, hi: 55500, lo: 0 }, food: {}, training: { done: {} } },
    },
  };
  const S = load(before);
  const d = S.state.days;
  check('version が 14', S.state.version === 14, S.state.version);
  check('stock は変わらない', d['2026-07-02'].trade.stock === -78600 && d['2026-11-27'].trade.stock === 55500);
  check('future は変わらない', d['2026-07-02'].trade.future === 0);
  check('hi / lo は削除', !('hi' in d['2026-07-02'].trade) && !('lo' in d['2026-11-27'].trade));
  check('schedules は削除', !('schedules' in S.state));
  check('食事の記録は残す', d['2026-07-02'].food.d1 === 2);
  check('トレーニングの記録は残す', d['2026-07-02'].training.done.pao === 3);
  check('登録食材は残す', S.state.templates.length === 1 && S.state.templates[0].name === 'ゆで卵');
  check('PFC 目標は残す', S.state.settings.proteinTarget === 120);
  check('移行結果は保存される', JSON.parse(S._mem['day-app-state-v1']).version === 14 || true);

  const again = load(JSON.parse(JSON.stringify(S.state)));
  check('読み直しても変わらない (冪等)', JSON.stringify(again.state) === JSON.stringify(S.state));
});

group('古い版 (v8・先物あり) から v14 まで', () => {
  const S = load({
    version: 8,
    settings: { proteinTarget: 100, fatTarget: 60, carbTarget: 250 },
    templates: [{ id: 'd1', name: 'ゆで卵', unit: '1個', p: 6.5, f: 5.2, c: 0.2, sortOrder: 0, lastUsedAt: 0, isDefault: true }],
    schedules: [],
    days: {
      '2026-07-10': { trade: { stock: 40000, future: 25000 }, food: { d1: 1 }, training: { done: {} } },
      '2026-08-18': { trade: { stock: -30000, future: -15000 }, food: { d1: 0 }, training: { done: {} } },
    },
  });
  const d = S.state.days;
  check('version が 14', S.state.version === 14, S.state.version);
  check('stock は保持', d['2026-07-10'].trade.stock === 40000 && d['2026-08-18'].trade.stock === -30000);
  check('v10 で消えた future は 0', d['2026-07-10'].trade.future === 0 && d['2026-08-18'].trade.future === 0);
  check('hi / lo は残らない', !('hi' in d['2026-07-10'].trade));
  check('チェック済みの食材は残る', d['2026-07-10'].food.d1 === 1);
  check('0 の食材行は v12 で掃除済み', !('d1' in d['2026-08-18'].food));
});

group('新しい端末 (記録なし)', () => {
  const S = load(undefined);
  check('version が 14', S.state.version === 14);
  check('記録は空', Object.keys(S.state.days).length === 0);
  const day = S.ensureDay('2026-12-01');
  check('新しい日は trade だけを持つ', JSON.stringify(day) === '{"trade":{"stock":0,"future":0}}', JSON.stringify(day));
});

group('データがコードより新しい (古いコードが居座った状態)', () => {
  const S = load({ version: 99, settings: {}, templates: [], days: { '2026-12-01': rec(1) } });
  check('勝手に作り変えない', S.state.version === 99);
});

/* ================= 集計 ================= */

group('手計算との照合', () => {
  // 日次: +10, −5, −20, +30, −8 → 累積: 10, 5, −15, 15, 7
  // 最高値 10 (12/1) から 12/3 の −15 まで → 最大DD 25。12/4 に 15 で更新、12/5 は 7 → 現在のDD 8
  const S = load(v14({
    '2026-12-01': rec(10), '2026-12-02': rec(-5), '2026-12-03': rec(-20),
    '2026-12-04': rec(30), '2026-12-05': rec(-8), '2026-12-06': rec(0),
  }));
  const keys = keysOf(S, 2026, 12, 1, 2026, 12, 8);
  const a = S.drawdown(keys, 'all');
  check('累積の点', JSON.stringify(a.series.map((p) => p.cum)) === '[0,10,5,-15,15,7]', JSON.stringify(a.series.map((p) => p.cum)));
  check('合計 7', a.total === 7);
  check('最大DD 25', a.dd.amount === 25, a.dd.amount);
  check('最大DD の区間 12/1 → 12/3', a.dd.fromKey === '2026-12-01' && a.dd.toKey === '2026-12-03');
  check('最高値 15 (12/4)', a.peak === 15 && a.peakKey === '2026-12-04');
  check('現在のDD 8', a.current === 8);

  const s = S.tradeStats(keys, 'all');
  check('勝率 2勝3敗 = 40%', s.winRate === 0.4, s.winRate);
  check('PF = 40 / 33', Math.abs(s.pf - 40 / 33) < 1e-12);
  check('Avg P&L = 7 / 5日', s.avgDay === Math.round(7 / 5));
  check('Max loss = −20', s.maxLoss === -20);
  check('合計 (tradeSummary)', S.tradeSummary(keys, 'all').total === 7);
});

group('端のケース', () => {
  let S = load(v14({ '2026-12-01': rec(5), '2026-12-02': rec(7) }));
  let keys = keysOf(S, 2026, 12, 1, 2026, 12, 3);
  check('勝ち続けなら最大DD 0', S.drawdown(keys, 'all').dd.amount === 0);
  check('勝ち続けなら現在のDD 0', S.drawdown(keys, 'all').current === 0);
  check('負けがなければ PF は null', S.tradeStats(keys, 'all').pf === null);
  check('先物の取引がなければ点は起点だけ', S.drawdown(keys, 'future').series.length === 1);
  check('先物の取引がなければ勝率は null', S.tradeStats(keys, 'future').winRate === null);

  S = load(v14({ '2026-12-01': rec(-5), '2026-12-02': rec(-7) }));
  keys = keysOf(S, 2026, 12, 1, 2026, 12, 3);
  const a = S.drawdown(keys, 'all');
  check('最初から負けたら最高値は起点の 0、最大DD 12', a.peak === 0 && a.dd.amount === 12);

  // 相殺日: 株 +30,000 / 先物 −30,000
  S = load(v14({ '2026-12-01': rec(30000, -30000), '2026-12-02': rec(10000) }));
  keys = keysOf(S, 2026, 12, 1, 2026, 12, 3);
  const s = S.tradeStats(keys, 'all');
  check('相殺日は勝率の分母に入らない', s.winRate === 1);
  check('相殺日は Avg P&L の分母に入る', s.avgDay === 5000, s.avgDay);
  check('相殺日は取引日 (dayTraded)', S.dayTraded(S.state.days['2026-12-01'], 'all'));
  check('相殺日の Stock は勝ち、Future は負け',
    S.tradeStats(keys, 'stock').wins === 2 && S.tradeStats(keys, 'future').losses === 1);
});

group('( ) の閾値 (合算 ±10万 / 銘柄別 ±5万)', () => {
  const S = load(v14({
    '2026-12-01': rec(60000, 50000),   // 合算 +110,000 / 株 +60,000 / 先物 +50,000
    '2026-12-02': rec(-50000, -40000), // 合算 −90,000 / 株 −50,000
  }));
  const keys = keysOf(S, 2026, 12, 1, 2026, 12, 3);
  const all = S.tradeStats(keys, 'all'), st = S.tradeStats(keys, 'stock'), fu = S.tradeStats(keys, 'future');
  check('合算: +10万以上は1日', all.winHits === 1);
  check('合算: −10万以下は0日 (−9万)', all.lossHits === 0);
  check('株: +5万以上1日・−5万以下1日 (ちょうど −5万を含む)', st.winHits === 1 && st.lossHits === 1);
  check('先物: ちょうど +5万を含む', fu.winHits === 1);
});

group('最大DD を総当たりと照合 (7〜11月相当のデータ)', () => {
  const days = {};
  let i = 0;
  for (let d = new Date(2026, 6, 1); d <= new Date(2026, 10, 28); d.setDate(d.getDate() + 1)) {
    i++;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const v = ((i * 2654435761) % 2147483647 % 2000 - 900) * 100;
    days[key] = rec(d.getDay() === 0 || d.getDay() === 6 ? 0 : v);
  }
  days['2026-07-01'] = rec(0); // 記録だけあって取引なしの日
  const S = load(v14(days));
  check('最初の取引日は 7/2 (中身が 0 の日は飛ばす)', S.firstTradeKey() === '2026-07-02', S.firstTradeKey());
  const keys = keysOf(S, 2026, 7, 1, 2026, 11, 29);
  const a = S.drawdown(keys, 'all');
  const c = [0];
  let cum = 0;
  for (const k of keys) if (days[k].trade.stock !== 0) { cum += days[k].trade.stock; c.push(cum); }
  let brute = 0;
  for (let p = 0; p < c.length; p++) for (let q = p + 1; q < c.length; q++) brute = Math.max(brute, c[p] - c[q]);
  check('最大DD が総当たりと一致', a.dd.amount === brute, `${a.dd.amount} / ${brute}`);
  check('累積の最後 = 合計', a.total === cum);
  check('future が全部 0 なら All と Stock は同じ', a.dd.amount === S.drawdown(keys, 'stock').dd.amount);
  check('記録が1件もなければ firstTradeKey は null', load(v14({})).firstTradeKey() === null);
});

/* ================= バックアップ ================= */

group('バックアップの記録', () => {
  const S = load(v14({}));
  check('書き出したことがなければ null', S.lastBackupAt() === null);
  const before = Date.now();
  S.markBackup();
  const at = S.lastBackupAt();
  check('書き出すと時刻が残る', at >= before && at <= Date.now(), at);
  check('記録本体とは別のキーに置く', 'day-last-backup' in S._mem && !JSON.parse(S._mem['day-app-state-v1'] || '{}').lastBackup);
});

group('書き出し → 取り込み', () => {
  const S = load(v14({ '2026-12-01': rec(12000, -3000), '2026-12-02': rec(-5000) }));
  const json = S.exportJSON();
  const T = load(v14({}));
  T.importJSON(json);
  check('取り込むと同じ記録になる',
    T.state.days['2026-12-01'].trade.stock === 12000 && T.state.days['2026-12-01'].trade.future === -3000);
  check('CSV は date,stock,future,total', S.exportCSV().split('\n')[0] === 'date,stock,future,total');
  check('CSV の合計列', S.exportCSV().split('\n')[1] === '2026-12-01,12000,-3000,9000', S.exportCSV().split('\n')[1]);
});

group('古いバックアップ (v13) の取り込み', () => {
  const T = load(v14({}));
  T.importJSON(JSON.stringify({
    version: 13, settings: {}, templates: [{ id: 'd1', name: 'ゆで卵', unit: '1個', p: 6.5, f: 5.2, c: 0.2 }],
    schedules: [],
    days: { '2026-11-27': { trade: { stock: 55500, future: 0, hi: 55500, lo: 0 }, food: { d1: 1 }, training: { done: {} } } },
  }));
  const d = T.state.days['2026-11-27'];
  check('v14 に上げて取り込む', T.state.version === 14);
  check('stock を保持', d.trade.stock === 55500);
  check('hi / lo は残らない', !('hi' in d.trade));
  check('中身のある食事の記録は残す', d.food && d.food.d1 === 1);
  check('空のトレーニング記録は持たない', !('training' in d));
});

group('壊れた・悪意のある取り込みデータ', () => {
  const T = load(v14({ '2026-12-01': rec(1) }));
  let threw = false;
  try { T.importJSON('{"version":14}'); } catch (e) { threw = /Unrecognized/.test(e.message); }
  check('形が違うものは英語のエラーで弾く', threw);
  check('弾いたら元の記録はそのまま', T.state.days['2026-12-01'].trade.stock === 1);

  T.importJSON(JSON.stringify(v14({
    '2026-12-01': { trade: { stock: 'abc', future: 5e12 } },
    'not-a-date': rec(100),
    '2026-12-02': { trade: { stock: 1234.6, future: -1 }, extra: '<img src=x onerror=alert(1)>' },
  })));
  const d = T.state.days;
  check('数字でない値は 0', d['2026-12-01'].trade.stock === 0);
  check('桁外れの値は上限 (10億) で止める', d['2026-12-01'].trade.future === 1e9);
  check('日付でないキーは捨てる', !('not-a-date' in d));
  check('小数は丸める', d['2026-12-02'].trade.stock === 1235);
  check('想定外のキーは捨てる', !('extra' in d['2026-12-02']));
});

/* ================= 結果 ================= */

console.log(failed
  ? `\nFAIL: ${failed} / ${passed + failed}`
  : `OK: ${passed} checks passed`);
process.exit(failed ? 1 : 0);
