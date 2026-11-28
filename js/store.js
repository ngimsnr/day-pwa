'use strict';

/* データ層: localStorage への永続化・日次レコード生成・集計。UI には依存しない。 */
const Store = (() => {
  const KEY = 'day-app-state-v1';

  /* ---- トレーニングメニュー (週スケジュール)。メニュー変更はここを編集 ---- */
  function defaultSchedules() {
    const upper = () => [
      { id: 'pushup', name: 'プッシュアップ', sets: 3, detail: '15回' },
      { id: 'dbrow', name: 'ワンハンドダンベルロー', sets: 3, detail: '左右10回' },
      { id: 'sideraise', name: 'サイドレイズ', sets: 3, detail: '15回' },
    ];
    const lower = () => [
      { id: 'lunge', name: 'ダンベルバックランジ (5kg×2)', sets: 3, detail: '左右15回' },
      { id: 'calfraise', name: 'カーフレイズ', sets: 3, detail: '15回' },
      { id: 'plank', name: 'プランク', sets: 3, detail: '30秒' },
    ];
    // 土日: フットサルはどちらか1日、もう1日はウォーキング (anyOne = どれか1つ完了で達成)
    const weekend = () => [
      { id: 'futsal', name: 'フットサル', sets: 1, detail: '' },
      { id: 'walk', name: 'ウォーキング', sets: 1, detail: '20分' },
    ];
    // 毎日やるもの。required = anyOne の対象外とし、曜日に関係なく常に必須
    const daily = () => [
      { id: 'pao', name: 'PAO', sets: 3, detail: '30秒', required: true },
    ];
    return [
      { weekday: 1, label: 'Upper', anyOne: false, items: upper().concat(daily()) },
      { weekday: 2, label: 'Lower', anyOne: false, items: lower().concat(daily()) },
      { weekday: 3, label: null, anyOne: false, items: [{ id: 'walk', name: 'ウォーキング', sets: 1, detail: '20分' }].concat(daily()) },
      { weekday: 4, label: 'Upper', anyOne: false, items: upper().concat(daily()) },
      { weekday: 5, label: 'Lower', anyOne: false, items: lower().concat(daily()) },
      { weekday: 6, label: null, anyOne: true, items: weekend().concat(daily()) },
      { weekday: 7, label: null, anyOne: true, items: weekend().concat(daily()) },
    ];
  }

  const DATA_VERSION = 13;

  /* ---- トレードルール (閾値の変更はここを編集) ----
     上にあるほど強い制限。複数成立時は最初に成立したものを表示する。
     level: stop = 白黒反転の帯 / caution = 枠付きの帯。
     判定はラチェット式: 損失ルールは当日安値 (lo)、利益ルールは当日高値 (hi) に
     対して行う。高値/安値は片方向にしか動かないため、いちど発動したモードは
     その日のうちは戻らない (取り返しても・返上しても帯は変わらない) */
  const TRADE_RULES = [
    { id: 'loss-stop',   level: 'stop',    label: '本日終了', cond: '−5万',  test: (m) => m.lo <= -50000 },
    { id: 'profit-stop', level: 'stop',    label: '勝ち逃げ', cond: '+10万', test: (m) => m.hi >= 100000 },
    { id: 'protect',     level: 'caution', label: '利益防衛', cond: '+5万',  test: (m) => m.hi >= 50000 },
  ];

  // その日の損益からモードを判定する。該当なし (通常モード) は rule: null。
  // モードは保存せず毎回導出する: 記録変更時の再判定と日付リセットが自動で成立する。
  // 未確定の現在値も高値/安値に織り込んで判定する (保存前でも帯は即反応する)
  function tradeMode(day) {
    const total = day.trade.stock;
    const m = {
      hi: Math.max(day.trade.hi != null ? day.trade.hi : total, total),
      lo: Math.min(day.trade.lo != null ? day.trade.lo : total, total),
    };
    return { total, rule: TRADE_RULES.find((r) => r.test(m)) || null };
  }

  // 当日の高値/安値ウォーターマークに現在の合計を確定反映する。
  // 入力のたびには呼ばない (打ち間違いの途中経過を焼き付けないため)。
  // 呼び出しは UI 側の安定タイミング: 入力が数秒止まったとき・画面を離れるとき・描画時
  function commitTradeWatermark(day) {
    const total = day.trade.stock;
    const hi = Math.max(day.trade.hi != null ? day.trade.hi : 0, total);
    const lo = Math.min(day.trade.lo != null ? day.trade.lo : 0, total);
    if (day.trade.hi !== hi || day.trade.lo !== lo) {
      day.trade.hi = hi;
      day.trade.lo = lo;
      save();
    }
  }

  /* ---- 初期登録される食材 (分量あたりの PFC)。値の変更はここを編集。
     常時表示される「固定食材」ではなく、新規インストール時に登録される初期ラインナップ ---- */
  const DEFAULT_FOODS = [
    // [名前, 分量, P, F, C]
    ['キウイ', '1個', 0.9, 0.2, 11.5],
    ['ゆで卵', '1個', 6.5, 5.2, 0.2],
    ['鶏むね肉', '100g', 23, 2, 0],
    ['さつまいも', '100g', 1.2, 0.2, 32],
    ['納豆', '1個', 6.6, 4.2, 5.8],
    ['プロテイン', '1杯', 21.8, 1.8, 3.6],
  ];

  function defaultState() {
    return {
      version: DATA_VERSION,
      settings: { proteinTarget: 100, fatTarget: 60, carbTarget: 250 },
      templates: DEFAULT_FOODS.map(([name, unit, p, f, c], i) => ({
        id: 'd' + (i + 1), name, unit, p, f, c, sortOrder: i, lastUsedAt: 0,
      })),
      schedules: defaultSchedules(),
      days: {},
    };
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
    if (!s) return s;
    if (s.version > DATA_VERSION) { recoverFromStaleCode(); return s; }
    if (s.version === 1) migrateV2(s);
    if (s.version === 2) migrateV3(s);
    if (s.version === 3) migrateV4(s);
    if (s.version === 4) migrateV5(s);
    if (s.version === 5) migrateV6(s);
    if (s.version === 6) migrateV7(s);
    if (s.version === 7) migrateV8(s);
    if (s.version === 8) migrateV9(s);
    if (s.version === 9) migrateV10(s);
    if (s.version === 10) migrateV11(s);
    if (s.version === 11) migrateV12(s);
    if (s.version === 12) migrateV13(s);
    return s;
  }

  function migrateV2(s) {
    // 食材テンプレートに分量ラベルを追加
    s.templates.forEach((t) => { if (t.unit == null) t.unit = ''; });

    // 十割そば・鶏むね肉 を「ベースブレッド」(無ければ「パン」) の後ろに挿入
    const defaults = s.templates.filter((t) => t.isDefault).sort((a, b) => a.sortOrder - b.sortOrder);
    if (!defaults.some((t) => t.name === '十割そば')) {
      let anchor = defaults.findIndex((t) => t.name === 'ベースブレッド');
      if (anchor < 0) anchor = defaults.findIndex((t) => t.name === 'パン');
      const at = anchor >= 0 ? anchor + 1 : defaults.length;
      defaults.splice(at, 0,
        { id: 'm-soba', name: '十割そば', unit: '1食', p: 7.5, f: 1.2, c: 43, isDefault: true, lastUsedAt: 0 },
        { id: 'm-chicken', name: '鶏むね肉', unit: '100g', p: 23, f: 2, c: 0, isDefault: true, lastUsedAt: 0 });
      defaults.forEach((t, i) => { t.sortOrder = i; });
      s.templates = defaults.concat(s.templates.filter((t) => !t.isDefault));
    }

    // トレーニングは新メニューへ全面置き換え
    s.schedules = defaultSchedules();

    // 各日: 食事チェック true/false → 個数 (1/0)、トレーニング記録は新形式で作り直し
    for (const key of Object.keys(s.days)) {
      const day = s.days[key];
      const food = {};
      for (const [id, v] of Object.entries(day.food)) {
        food[id] = typeof v === 'number' ? v : (v ? 1 : 0);
      }
      day.food = food;
      day.training = { done: {} };
    }

    s.version = 2;
  }

  // 固定食材の分量と PFC を DEFAULT_FOODS の値に揃える (名前一致で更新)
  function applyDefaultFoods(s) {
    const byName = new Map(DEFAULT_FOODS.map(([name, unit, p, f, c]) => [name, { unit, p, f, c }]));
    s.templates.forEach((t) => {
      const v = t.isDefault && byName.get(t.name);
      if (v) { t.unit = v.unit; t.p = v.p; t.f = v.f; t.c = v.c; }
    });
  }

  function migrateV3(s) {
    applyDefaultFoods(s);
    s.version = 3;
  }

  // v4: 実測 PFC への更新 (2026-07-06)
  function migrateV4(s) {
    applyDefaultFoods(s);
    s.version = 4;
  }

  // v5: キムチの C を実測値に修正
  function migrateV5(s) {
    applyDefaultFoods(s);
    s.version = 5;
  }

  // v6: 豆腐の C を実測値に修正
  function migrateV6(s) {
    applyDefaultFoods(s);
    s.version = 6;
  }

  // 固定食材リストの再編を適用する。
  // リスト外になった旧固定食材は削除せず「追加食材」に降格し、過去の記録は保持する。
  function reorganizeDefaultFoods(s, idPrefix) {
    const names = new Set(DEFAULT_FOODS.map((f) => f[0]));
    DEFAULT_FOODS.forEach(([name, unit, p, f, c], i) => {
      const existing = s.templates.find((t) => t.name === name);
      if (existing) {
        Object.assign(existing, { unit, p, f, c, isDefault: true, sortOrder: i });
      } else {
        s.templates.push({
          id: idPrefix + (i + 1), name, unit, p, f, c,
          isDefault: true, sortOrder: i, lastUsedAt: 0,
        });
      }
    });
    s.templates.forEach((t) => {
      if (t.isDefault && !names.has(t.name)) {
        t.isDefault = false;
        t.sortOrder = 1000 + t.sortOrder;
      }
    });
    // 降格した食材の「未チェックのまま」の行は各日から掃除 (チェック済みの記録は残す)
    const byId = new Map(s.templates.map((t) => [t.id, t]));
    for (const day of Object.values(s.days)) {
      for (const [id, qty] of Object.entries(day.food)) {
        const t = byId.get(id);
        if (qty === 0 && t && !t.isDefault) delete day.food[id];
      }
    }
  }

  // v7: 固定食材を9品に再編 (2026-07-11)。
  function migrateV7(s) {
    reorganizeDefaultFoods(s, 'v7-');
    s.version = 7;
  }

  // v8: ヨーグルト・ブロッコリー・キムチを追加食材に降格し、固定食材を6品に (2026-07-31)。
  function migrateV8(s) {
    reorganizeDefaultFoods(s, 'v8-');
    s.version = 8;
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

  // v11: トレーニングに PAO (1日3回・各30秒) を追加 (2026-10-10)。
  // メニュー定義を最新に入れ替える。done の記録は item の id ごとなのでそのまま残る
  function migrateV11(s) {
    s.schedules = defaultSchedules();
    s.version = 11;
  }

  // v12: 固定食材の概念を廃止 (2026-11-23)。日によって食べるものが変わるため、
  // 常時表示をやめて「その日に食べたものだけを積む」方式にする。
  // 食材自体は登録済みリストとして全て残し、「＋ 追加」から選べる。
  // 各日の未チェック (0) の行は、固定食材を自動投入していた名残なので掃除する
  // (チェック済みの記録はそのまま残す)
  function migrateV12(s) {
    s.templates.forEach((t) => { delete t.isDefault; });
    for (const day of Object.values(s.days)) {
      for (const [id, qty] of Object.entries(day.food)) {
        if (qty === 0) delete day.food[id];
      }
    }
    s.version = 12;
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

  let state;
  try {
    state = migrate(JSON.parse(localStorage.getItem(KEY))) || defaultState();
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

  // その日のレコードを保証する。冪等。
  // 食事は空で始まり、その日に食べたものだけを「＋ 追加」から積む
  // (日によって食べるものが変わるため、常時表示される固定食材は持たない)
  function ensureDay(key) {
    let day = state.days[key];
    if (!day) {
      day = state.days[key] = {
        trade: { stock: 0, future: 0, hi: 0, lo: 0 },
        food: {},
        training: { done: {} },
      };
      save();
    } else if (key === todayKey()) {
      if (!day.training || !day.training.done) { day.training = { done: {} }; save(); }
    }
    return day;
  }

  function scheduleFor(key) {
    const wd = mondayWeekday(parseKey(key));
    return state.schedules.find((s) => s.weekday === wd) || null;
  }

  function template(id) {
    return state.templates.find((t) => t.id === id) || null;
  }

  function addTemplate(name, unit, p, f, c) {
    const t = {
      id: 'x' + Date.now(), name, unit, p, f, c,
      sortOrder: Date.now(), lastUsedAt: Date.now(),
    };
    state.templates.push(t);
    save();
    return t;
  }

  function updateTemplate(id, fields) {
    const t = template(id);
    if (t) { Object.assign(t, fields); save(); }
  }

  // テンプレート削除。全日付の記録からもその食材の行を取り除く
  function deleteTemplate(id) {
    state.templates = state.templates.filter((t) => t.id !== id);
    for (const day of Object.values(state.days)) {
      delete day.food[id];
    }
    save();
  }

  // 登録済み食材の一覧 (最近使った順)。limit 省略で全件
  function recentTemplates(limit) {
    const list = state.templates.slice().sort((a, b) => b.lastUsedAt - a.lastUsedAt);
    return limit ? list.slice(0, limit) : list;
  }

  /* ---- 集計 ---- */

  // チェックした食材の PFC 合計 (個数を掛ける)
  function pfcTotals(day) {
    const acc = { p: 0, f: 0, c: 0 };
    if (!day) return acc;
    for (const [id, qty] of Object.entries(day.food)) {
      if (!qty) continue;
      const t = template(id);
      if (t) { acc.p += t.p * qty; acc.f += t.f * qty; acc.c += t.c * qty; }
    }
    return acc;
  }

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

  // 記録がある日の日次達成率の平均。1日もなければ null。
  function foodRates(keys) {
    const s = state.settings;
    let p = 0, f = 0, c = 0, n = 0;
    for (const key of keys) {
      const day = state.days[key];
      if (!day || !Object.values(day.food).some((q) => q > 0)) continue;
      const t = pfcTotals(day);
      p += t.p / Math.max(s.proteinTarget, 1);
      f += t.f / Math.max(s.fatTarget, 1);
      c += t.c / Math.max(s.carbTarget, 1);
      n += 1;
    }
    return n === 0 ? null : { p: p / n, f: f / n, c: c / n };
  }

  // その日のトレーニングが完了しているか。
  // 通常日 = 全種目のセット完了、anyOne の日 (土日) = どれか1種目の完了で達成。
  function isDayTrainingComplete(day, schedule) {
    if (!schedule || !schedule.items.length) return false;
    const done = (day && day.training && day.training.done) || {};
    const ok = (item) => (done[item.id] || 0) >= item.sets;
    // required の項目は曜日に関係なく全て必須。anyOne はそれ以外にだけ効かせる
    // (これが無いと、土日に PAO だけで達成になってしまう)
    const required = schedule.items.filter((i) => i.required);
    const rest = schedule.items.filter((i) => !i.required);
    if (!required.every(ok)) return false;
    if (!rest.length) return true;
    return schedule.anyOne ? rest.some(ok) : rest.every(ok);
  }

  // その日の「達成」= Training 達成 かつ Food を1つ以上チェック。
  // Trade は含めない (ノートレードの日が未達成になるのは違うため)。
  function isDayComplete(key) {
    const day = state.days[key];
    if (!day) return false;
    const foodRecorded = Object.values(day.food).some((q) => q > 0);
    return foodRecorded && isDayTrainingComplete(day, scheduleFor(key));
  }

  // 達成日数 / 予定日数。未来日は分母に入れない。
  function trainingSummary(keys) {
    const today = todayKey();
    let completed = 0, scheduled = 0;
    for (const key of keys) {
      if (key > today) continue;
      const schedule = scheduleFor(key);
      if (!schedule || !schedule.items.length) continue;
      scheduled += 1;
      if (isDayTrainingComplete(state.days[key], schedule)) completed += 1;
    }
    return { completed, scheduled };
  }

  /* ---- バックアップ ---- */

  function exportJSON() {
    return JSON.stringify(state, null, 1);
  }

  // 取り込むデータは「他人が作った可能性のある外部入力」として扱う。
  // 形が違うものを弾くだけでなく、各フィールドを期待する型・範囲に正規化し、
  // 想定外のキーは捨てる。これが XSS や表示崩れの入口にならないようにする。
  const MONEY = 1e9; // 損益の上限 (10億円)。これを超える値は壊れた入力とみなす
  const str = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);
  const num = (v, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : 0;
  };
  // 範囲外・数値でないものは既定値に倒す (クリップして無理に生かさない)
  const numOr = (v, min, max, dflt) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? n : dflt;
  };

  function sanitizeState(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Unrecognized backup format');
    if (raw.version !== DATA_VERSION) throw new Error('Unrecognized backup format');
    if (!Array.isArray(raw.templates) || !raw.days || typeof raw.days !== 'object') {
      throw new Error('Unrecognized backup format');
    }

    const templates = raw.templates.filter((t) => t && typeof t === 'object').slice(0, 500).map((t, i) => ({
      id: str(t.id, 64) || 'imp-' + i,
      name: str(t.name, 60),
      unit: str(t.unit, 20),
      p: num(t.p, 0, 10000), f: num(t.f, 0, 10000), c: num(t.c, 0, 10000),
      sortOrder: num(t.sortOrder, 0, 1e6),
      lastUsedAt: num(t.lastUsedAt, 0, 1e15),
    })).filter((t) => t.name);

    const ids = new Set(templates.map((t) => t.id));
    const days = {};
    for (const [key, d] of Object.entries(raw.days).slice(0, 20000)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !d || typeof d !== 'object') continue;
      const food = {};
      if (d.food && typeof d.food === 'object') {
        for (const [id, qty] of Object.entries(d.food)) {
          if (ids.has(id)) food[id] = Math.round(num(qty, 0, 9));
        }
      }
      const tr = d.trade && typeof d.trade === 'object' ? d.trade : {};
      const stock = Math.round(num(tr.stock, -MONEY, MONEY));
      const future = Math.round(num(tr.future, -MONEY, MONEY));
      const done = {};
      if (d.training && d.training.done && typeof d.training.done === 'object') {
        for (const [id, n] of Object.entries(d.training.done)) {
          done[str(id, 64)] = Math.round(num(n, 0, 99));
        }
      }
      days[key] = {
        food,
        // 高値/安値は検証できない派生値。範囲外なら最終値から引き直し、
        // 必ず lo <= min(0, stock) かつ hi >= max(0, stock) を満たすよう整合させる
        trade: {
          stock,
          future,
          hi: Math.max(Math.round(numOr(tr.hi, -MONEY, MONEY, Math.max(0, stock))), stock, 0),
          lo: Math.min(Math.round(numOr(tr.lo, -MONEY, MONEY, Math.min(0, stock))), stock, 0),
        },
        training: { done },
      };
    }

    const st = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    return {
      version: DATA_VERSION,
      settings: {
        proteinTarget: numOr(st.proteinTarget, 1, 1000, 100),
        fatTarget: numOr(st.fatTarget, 1, 1000, 60),
        carbTarget: numOr(st.carbTarget, 1, 1000, 250),
      },
      templates,
      // スケジュールは取り込まない。固定メニューを信頼済みの定義で作り直す
      schedules: defaultSchedules(),
      days,
    };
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
    ensureDay, scheduleFor, template, addTemplate, updateTemplate, deleteTemplate, recentTemplates,
    tradeMode, TRADE_RULES, commitTradeWatermark,
    INSTRUMENTS, THRESHOLD, dayValue, dayTraded, firstTradeKey, drawdown,
    pfcTotals, tradeSummary, tradeStats, foodRates, trainingSummary, isDayTrainingComplete, isDayComplete,
    exportJSON, importJSON, exportCSV,
  };
})();
