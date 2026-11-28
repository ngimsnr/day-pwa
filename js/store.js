'use strict';

/* データ層: localStorage への永続化・日次レコード生成・集計。UI には依存しない。
   2026-11-28 から Trade 専用。保存データは { version, days: { 'YYYY-MM-DD': { trade: { stock, future } } } } だけ。
   食事・トレーニングの記録は本人の了承を得て v15 で削除した。 */
const Store = (() => {
  const KEY = 'day-app-state-v1';

  const DATA_VERSION = 15;

  function defaultState() {
    return { version: DATA_VERSION, days: {} };
  }

  /* ---- 既存端末データの移行 (v1 → v2 → v3)。記録は保ったまま新形式へ ---- */
  // データがコードより新しい = 古いキャッシュが居座っている状態。
  // このまま動かすと存在しないフィールドを参照して集計が静かに NaN になるため
  // (2026-08-19 に発生)、キャッシュを捨ててコードを取り直す。
  function recoverFromStaleCode() {
    if (typeof caches === 'undefined') return;
    caches.keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => location.reload())
      .catch(() => {});
  }

  function migrate(s) {
    // 形が違うもの (days が無いなど) は触らずに返す。取り込みなら sanitizeState が弾く
    if (!s || typeof s !== 'object' || !s.days || typeof s.days !== 'object') return s;
    if (s.version > DATA_VERSION) { recoverFromStaleCode(); return s; }
    // v2〜v8 は食事・トレーニングだけの移行で、損益には触れていない。
    // その記録は v15 で消すので、ここは版を進めるだけでよい
    if (!(s.version >= 9)) s.version = 8;
    if (s.version === 8) migrateV9(s);
    if (s.version === 9) migrateV10(s);
    // v11 (トレーニングメニュー) と v12 (食事の整理) も同じ理由で版を進めるだけ
    if (s.version === 10 || s.version === 11) s.version = 12;
    if (s.version === 12) migrateV13(s);
    if (s.version === 13) migrateV14(s);
    if (s.version === 14) migrateV15(s);
    return s;
  }

  // v9: トレードの当日高値/安値ウォーターマークを追加 (2026-08-16)。
  // 過去日は途中経過が残っていないため、最終値 (と日初の 0) で初期化する
  function migrateV9(s) {
    for (const day of Object.values(s.days)) {
      const total = day.trade.stock + (day.trade.future || 0);
      day.trade.hi = Math.max(0, total);
      day.trade.lo = Math.min(0, total);
    }
    s.version = 9;
  }

  // v10: 先物取引をやめたため Future を廃止し、Stock のみに (2026-08-19)。
  // 過去の future の値も削除する。高値/安値は future を含んでいたので、
  // v9 と同じ規則で stock だけから引き直す (stock 単独の途中経過は残っていないため)
  function migrateV10(s) {
    for (const day of Object.values(s.days)) {
      delete day.trade.future;
      const total = day.trade.stock;
      day.trade.hi = Math.max(0, total);
      day.trade.lo = Math.min(0, total);
    }
    s.version = 10;
  }

  // v13: Trade を Stock / Future の2本立てにする (2026-11-28)。
  // 既存の stock には一切手を付けない。過去日は先物の記録を持たないので
  // (v10 の 2026-08-19 で削除済み・復元不能) future: 0 を補う。
  // これにより 2026年7〜11月の合算 (stock + future) は従来の数字と完全に一致する。
  function migrateV13(s) {
    for (const day of Object.values(s.days)) {
      if (typeof day.trade.future !== 'number') day.trade.future = 0;
    }
    s.version = 13;
  }

  // v14: Trade 専用を本採用にし、使わなくなった派生データを片付ける (2026-11-28)。
  // 消すのは、帯の判定に使っていた日中の高値/安値 (hi/lo) と、
  // コードから作り直していたトレーニングメニュー (schedules) だけ。どちらも本人の入力ではない。
  // 食事・トレーニングの記録 (templates / settings / days[].food / days[].training) は
  // 画面では使わないが、本人の入力なので残す。stock / future には触れない
  function migrateV14(s) {
    for (const day of Object.values(s.days)) {
      delete day.trade.hi;
      delete day.trade.lo;
    }
    delete s.schedules;
    s.version = 14;
  }

  // v15: 食事・トレーニングの記録を削除する (2026-11-28、本人の了承済み)。
  // v14 では画面から外したあとも保存データに残していた。元には戻せない。
  // 損益 (days[].trade) には触れない
  function migrateV15(s) {
    for (const day of Object.values(s.days)) {
      delete day.food;
      delete day.training;
    }
    delete s.templates;
    delete s.settings;
    delete s.schedules;
    s.version = 15;
  }

  let state;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    const from = raw && raw.version;
    state = migrate(raw);
    if (!state || !state.days) state = defaultState();
    // 版が上がったらその場で保存し直す。次の入力まで待つと、移行で消した記録が
    // 保存領域に残り続け、起動のたびに移行をやり直すことになる。
    // (データがコードより新しいときは migrate が何も変えないので、ここで上書きはしない)
    else if (from !== state.version) save();
  } catch (e) {
    state = defaultState();
  }

  function save() {
    localStorage.setItem(KEY, JSON.stringify(state));
  }

  /* ---- 日付ヘルパー (すべて端末ローカル時刻・月曜始まり) ---- */

  function dateKey(d) {
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function parseKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function todayKey() { return dateKey(new Date()); }
  function mondayWeekday(d) { return d.getDay() === 0 ? 7 : d.getDay(); } // 1=月〜7=日
  function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }

  // [start, end) の日付キー列
  function keysIn(start, end) {
    const keys = [];
    for (let d = new Date(start); d < end; d = addDays(d, 1)) keys.push(dateKey(d));
    return keys;
  }

  function weekInterval(offset) {
    const now = new Date();
    const start = addDays(now, -(mondayWeekday(now) - 1) + offset * 7);
    start.setHours(0, 0, 0, 0);
    return { start, end: addDays(start, 7) };
  }
  function monthInterval(offset) {
    const now = new Date();
    return {
      start: new Date(now.getFullYear(), now.getMonth() + offset, 1),
      end: new Date(now.getFullYear(), now.getMonth() + offset + 1, 1),
    };
  }
  function yearInterval(offset) {
    const y = new Date().getFullYear() + offset;
    return { start: new Date(y, 0, 1), end: new Date(y + 1, 0, 1) };
  }

  /* ---- 日次レコード ---- */

  // その日のレコードを保証する。冪等
  function ensureDay(key) {
    let day = state.days[key];
    if (!day) {
      day = state.days[key] = { trade: { stock: 0, future: 0 } };
      save();
    }
    return day;
  }

  /* ---- 集計 ---- */

  /* ---- Trade の銘柄 (2026-12 から Stock / Future の2本立て) ----
     合算 (all) は両方の合計。( ) の内数に使う閾値は銘柄ごとに持つ。
     判定はその日の最終値に対して行う (日中の高値/安値は見ない) ---- */
  const INSTRUMENTS = ['all', 'stock', 'future'];
  const THRESHOLD = { all: 100000, stock: 50000, future: 50000 };

  // 選択中の銘柄での、その日の損益
  function dayValue(day, inst) {
    if (!day) return 0;
    if (inst === 'stock') return day.trade.stock;
    if (inst === 'future') return day.trade.future;
    return day.trade.stock + day.trade.future;
  }

  // その日に取引があったか。2本立てでは株と先物が相殺して合計 0 になる日があるため、
  // 合計が 0 かどうかでは取引日を判定できない (どちらかが 0 でなければ取引日とみなす)
  function dayTraded(day, inst) {
    if (!day) return false;
    if (inst === 'all') return day.trade.stock !== 0 || day.trade.future !== 0;
    return day.trade[inst] !== 0;
  }

  function tradeSummary(keys, inst) {
    let total = 0;
    for (const key of keys) {
      const day = state.days[key];
      if (day) total += dayValue(day, inst);
    }
    return { total };
  }

  // 期間内のトレード統計。取引がなかった日 (株・先物ともに 0) は数えない。
  // ( ) の内数は閾値に届いた日数: Wins は +閾値以上 / Losses は −閾値以下
  // (株・先物は ±5万、合算は ±10万)。
  // 相殺で合計 0 になった取引日は勝ちにも負けにも入れないが、Avg day の分母には入れる。
  // 勝ち/負けが 0 日のときの平均は null (UI 側で「—」表示)。
  function tradeStats(keys, inst) {
    const th = THRESHOLD[inst] || THRESHOLD.all;
    const s = {
      wins: 0, losses: 0, winSum: 0, lossSum: 0,
      maxLoss: 0, winHits: 0, lossHits: 0, traded: 0,
    };
    for (const key of keys) {
      const day = state.days[key];
      if (!dayTraded(day, inst)) continue;
      s.traded += 1;
      const v = dayValue(day, inst);
      if (v > 0) {
        s.wins += 1; s.winSum += v;
        if (v >= th) s.winHits += 1;
      } else if (v < 0) {
        s.losses += 1; s.lossSum += v;
        if (v < s.maxLoss) s.maxLoss = v;
        if (v <= -th) s.lossHits += 1;
      }
    }
    return {
      wins: s.wins,
      losses: s.losses,
      winHits: s.winHits,
      lossHits: s.lossHits,
      avgWin: s.wins ? Math.round(s.winSum / s.wins) : null,
      avgLoss: s.losses ? Math.round(s.lossSum / s.losses) : null,
      maxLoss: s.losses ? s.maxLoss : null,
      avgDay: s.traded ? Math.round((s.winSum + s.lossSum) / s.traded) : null,
      // 総利益 ÷ 総損失。負け日ゼロは割れないので null (UI では —)
      pf: s.lossSum < 0 ? s.winSum / -s.lossSum : null,
      // 勝ち日率 = 勝ち日 ÷ (勝ち日 + 負け日)。損益 0 の日は分母に入れない
      // (Avg day とは分母が違う: あちらは取引した日すべて)。
      // 単独で追うと損切りを遅らせる動機になるため、Analytics で平均利益・平均損失・PF と並べてだけ出す
      winRate: (s.wins + s.losses) ? s.wins / (s.wins + s.losses) : null,
    };
  }

  // 最初に取引した日 (Analytics の All の起点)。記録がなければ null
  function firstTradeKey() {
    const keys = Object.keys(state.days)
      .filter((k) => dayTraded(state.days[k], 'all'))
      .sort();
    return keys.length ? keys[0] : null;
  }

  // 累積損益とドローダウン。期間の初日を 0 として取引日ごとの損益を積み上げ、
  // その時点までの最高値からの下げ幅を測る。
  // series[0] は起点 (期間の初日・0円)、以降は取引日ごとに1点。
  // dd.from / dd.to は series の添字 (最高値の点 → 谷の点)
  function drawdown(keys, inst) {
    const series = [{ key: keys[0], cum: 0 }];
    let cum = 0, peak = 0, peakIdx = 0, peakKey = keys[0];
    let dd = { amount: 0, from: 0, to: 0, fromKey: null, toKey: null };
    for (const key of keys) {
      const day = state.days[key];
      if (!dayTraded(day, inst)) continue;
      cum += dayValue(day, inst);
      const i = series.length;
      series.push({ key, cum });
      if (cum > peak) { peak = cum; peakIdx = i; peakKey = key; }
      if (peak - cum > dd.amount) dd = { amount: peak - cum, from: peakIdx, to: i, fromKey: peakKey, toKey: key };
    }
    return { series, total: cum, peak, peakKey, current: peak - cum, dd };
  }

  /* ---- バックアップ ---- */

  function exportJSON() {
    return JSON.stringify(state, null, 1);
  }

  // 最後にバックアップを書き出した時刻。記録はこの端末の中にしかないので、
  // 設定画面で「何日前か」を出して書き出し忘れに気づけるようにする。
  // 記録本体とは別のキーに置く (データ形式を変えない・取り込みで上書きされない)。
  // 書き出しボタンを押した時刻であって、ファイルの保存までは確認できない
  const BACKUP_KEY = 'day-last-backup';
  function markBackup() {
    try { localStorage.setItem(BACKUP_KEY, String(Date.now())); } catch (e) { /* 保存できなくても書き出しは続ける */ }
  }
  function lastBackupAt() {
    try {
      const v = Number(localStorage.getItem(BACKUP_KEY));
      return v > 0 ? v : null;
    } catch (e) {
      return null;
    }
  }

  // 取り込むデータは「他人が作った可能性のある外部入力」として扱う。
  // 形が違うものを弾くだけでなく、各フィールドを期待する型・範囲に正規化し、
  // 想定外のキーは捨てる。これが XSS や表示崩れの入口にならないようにする。
  const MONEY = 1e9; // 損益の上限 (10億円)。これを超える値は壊れた入力とみなす
  const num = (v, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : 0;
  };

  function sanitizeState(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Unrecognized backup format');
    if (raw.version !== DATA_VERSION) throw new Error('Unrecognized backup format');
    if (!raw.days || typeof raw.days !== 'object' || Array.isArray(raw.days)) {
      throw new Error('Unrecognized backup format');
    }
    const days = {};
    for (const [key, d] of Object.entries(raw.days).slice(0, 20000)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !d || typeof d !== 'object') continue;
      const tr = d.trade && typeof d.trade === 'object' ? d.trade : {};
      days[key] = {
        trade: {
          stock: Math.round(num(tr.stock, -MONEY, MONEY)),
          future: Math.round(num(tr.future, -MONEY, MONEY)),
        },
      };
    }
    return { version: DATA_VERSION, days };
  }

  function importJSON(text) {
    if (typeof text !== 'string' || text.length > 20 * 1024 * 1024) {
      throw new Error('Unrecognized backup format');
    }
    state = sanitizeState(migrate(JSON.parse(text)));
    save();
  }

  function exportCSV() {
    const rows = [['date', 'stock', 'future', 'total']];
    for (const key of Object.keys(state.days).sort()) {
      const t = state.days[key].trade;
      rows.push([key, t.stock, t.future, t.stock + t.future]);
    }
    return rows.map((r) => r.join(',')).join('\n');
  }

  return {
    get state() { return state; },
    save,
    dateKey, parseKey, todayKey, mondayWeekday, addDays, keysIn,
    weekInterval, monthInterval, yearInterval,
    ensureDay,
    INSTRUMENTS, THRESHOLD, dayValue, dayTraded, firstTradeKey, drawdown,
    tradeSummary, tradeStats,
    exportJSON, importJSON, exportCSV, markBackup, lastBackupAt,
  };
})();
