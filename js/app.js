'use strict';

/* UI 層: 描画とイベント。データの規則は Store に任せる。 */
(() => {
  const $ = (sel) => document.querySelector(sel);
  // 表示はすべて英語 (2026-11-28 に統一)
  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const WD_LETTER = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];

  /* 2026-12 からの試運用: Trade だけを表示する (2026-11-28)。
     Food / Training はデータもコードも残したまま、画面だけ隠している。
     試運用をやめる判断になったら、ここを false に戻すだけで
     2026年7〜11月の食事・トレーニングの記録ごと元の3カード構成に戻る。 */
  const TRIAL_TRADE_ONLY = true;

  let currentTab = 'today';
  let currentDayKey = Store.todayKey();
  let historyScope = 'weekly'; // 週が最重要画面
  let currentInst = 'all'; // 銘柄 (all / stock / future)。History と Analytics で共通
  let analyticsRange = 'm3'; // Analytics の期間 (m1 / m3 / all)
  const offsets = { daily: 0, weekly: 0, monthly: 0, yearly: 0 };
  let selectedCalKey = null;

  /* ---- 書式 ---- */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 金額は「+¥12,300」。マイナスは U+2212 (ハイフンより幅が揃う)
  const fmtNum = (n) => Math.abs(n).toLocaleString('en-US');
  const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '');
  const yen = (n) => sign(n) + '¥' + fmtNum(n);
  const yenOr = (v) => (v === null ? '—' : yen(v)); // 該当日なしは —
  const compact = (n) => sign(n) + fmtNum(n); // カレンダーのセル (狭いので通貨記号なし)
  const pct = (x) => Math.round(x * 100) + '%';
  // 「Nov 27」
  const md = (key) => {
    const d = Store.parseKey(key);
    return `${MON[d.getMonth()]} ${d.getDate()}`;
  };
  // 「Sat, Nov 28」
  const titleFor = (key) => {
    const d = Store.parseKey(key);
    return `${WD[Store.mondayWeekday(d) - 1]}, ${MON[d.getMonth()]} ${d.getDate()}`;
  };
  // グラフ縦軸の目盛り。千円単位 (K)、100万円以上は M
  const kfmt = (v) => {
    if (v === 0) return '0';
    const a = Math.abs(v);
    return sign(v) + (a >= 1e6 ? (a / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : Math.round(a / 1000) + 'K');
  };
  // 「3セット × 15回」/ 1セット物は「20分」だけ。
  // schedules は importJSON で任意の値を入れられるため、HTML に出す前にエスケープする
  const targetText = (item) => item.sets > 1
    ? `${item.sets}セット × ${esc(item.detail)}`
    : esc(item.detail || '');

  /* ================= Today ================= */

  function renderToday() {
    const day = Store.ensureDay(currentDayKey);
    updateTopbar();
    setDockCtrl(''); // Today に操作系は無い (ドックはタブバーだけ)
    renderTradeInputs(day);
    if (TRIAL_TRADE_ONLY) return;
    renderPFC(day);
    renderFoodLists(day);
    renderTraining(day);
  }

  /* ---- 日付ナビゲーション (過去日の入力) ---- */
  function updateTopbar() {
    const onToday = currentTab === 'today';
    $('#day-prev').hidden = !onToday;
    $('#day-next').hidden = !onToday;
    $('#day-next').disabled = currentDayKey >= Store.todayKey();
    $('#btn-today-back').hidden = !onToday || currentDayKey === Store.todayKey();
    // 達成した日は日付の横に点が灯る
    const dot = !TRIAL_TRADE_ONLY && Store.isDayComplete(currentDayKey)
      ? '<span class="day-dot" role="img" aria-label="Done"></span>' : '';
    $('#topbar-title').innerHTML = onToday ? esc(titleFor(currentDayKey)) + dot
      : currentTab === 'history' ? 'History' : 'Analytics';
  }
  function goToDay(key) {
    currentDayKey = key;
    renderToday();
  }
  $('#day-prev').addEventListener('click', () =>
    goToDay(Store.dateKey(Store.addDays(Store.parseKey(currentDayKey), -1))));
  $('#day-next').addEventListener('click', () => {
    const next = Store.dateKey(Store.addDays(Store.parseKey(currentDayKey), 1));
    if (next <= Store.todayKey()) goToDay(next);
  });
  $('#btn-today-back').addEventListener('click', () => goToDay(Store.todayKey()));

  /* ---- Trade ---- */
  function renderTradeInputs(day) {
    // 描画時点の保存値は打ち終わった値とみなし、高値/安値に確定反映する
    Store.commitTradeWatermark(day);
    for (const field of ['stock', 'future']) {
      const value = day.trade[field];
      const input = $('#in-' + field);
      input.value = value === 0 ? '' : fmtNum(value);
      setSign($('#sign-' + field), value < 0);
    }
    renderTodayTotal(day);
    renderTradeMode(day);
  }

  // 今日の合計。判定も帯も出さない (ルールは体に染み付いたので画面に出す必要がない)。
  // 未記録の日は控えめな字にして「まだ入れていない」が一目で分かるようにする
  function renderTodayTotal(day) {
    const total = day.trade.stock + day.trade.future;
    const recorded = day.trade.stock !== 0 || day.trade.future !== 0;
    const el = $('#today-total');
    el.classList.toggle('empty', !recorded);
    el.innerHTML = `<span class="v">${yen(total)}</span>`;
  }

  // 高値/安値の確定は入力が止まってから行う。キー入力ごとに確定すると
  // 桁の打ち間違い (−5,000 のつもりが −50,000 等) がその日のモードとして
  // 焼き付いてしまうため。帯の表示自体は tradeMode が現在値も織り込むので即応する
  let watermarkTimer = null;
  function scheduleWatermarkCommit(dayKey) {
    clearTimeout(watermarkTimer);
    watermarkTimer = setTimeout(() => Store.commitTradeWatermark(Store.ensureDay(dayKey)), 3000);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      clearTimeout(watermarkTimer);
      Store.commitTradeWatermark(Store.ensureDay(currentDayKey));
    }
  });

  // 損益連動のモード帯とルール一覧。判定は Store.tradeMode (保存しない・毎回導出)
  function renderTradeMode(day) {
    const { total, rule } = Store.tradeMode(day);
    const strip = $('#trade-mode');
    strip.className = 'trade-mode ' + (rule ? rule.level : 'normal');
    strip.innerHTML =
      `<span class="tm-label">${esc(rule ? rule.label : '通常')}</span>` +
      `<span class="tm-total">${yen(total)}</span>`;

    // ルール一覧 (閾値順の固定3行)。発動中の行のみ強調
    $('#trade-rules').innerHTML = ['loss-stop', 'protect', 'profit-stop'].map((id) => {
      const r = Store.TRADE_RULES.find((x) => x.id === id);
      const active = rule && rule.id === id;
      return `<div class="rule-row${active ? ' active' : ''}">` +
        `<span class="l">${esc(r.cond)}</span>` +
        `<span class="v">${esc(r.label)}</span></div>`;
    }).join('');
  }
  function setSign(btn, minus) {
    btn.textContent = minus ? '−' : '+';
    btn.classList.toggle('minus', minus);
  }
  function bindTrade(field) {
    const input = $('#in-' + field);
    const signBtn = $('#sign-' + field);
    const apply = () => {
      const digits = input.value.replace(/[^0-9]/g, '');
      const magnitude = digits ? parseInt(digits, 10) : 0;
      const minus = signBtn.classList.contains('minus');
      const day = Store.ensureDay(currentDayKey);
      day.trade[field] = minus ? -magnitude : magnitude;
      Store.save();
      input.value = digits ? fmtNum(magnitude) : '';
      renderTodayTotal(day); // 記録した瞬間に合計を更新
      renderTradeMode(day);
      scheduleWatermarkCommit(currentDayKey); // 高値/安値は入力が止まってから確定
    };
    input.addEventListener('input', apply);
    signBtn.addEventListener('click', () => {
      setSign(signBtn, !signBtn.classList.contains('minus'));
      apply();
    });
  }
  bindTrade('stock');
  bindTrade('future');

  /* ---- Food ---- */
  function renderPFC(day) {
    const t = Store.pfcTotals(day);
    const s = Store.state.settings;
    // 幅は HTML の style 属性ではなく描画後に CSSOM で指定する。
    // style 属性を使わないことで CSP の style-src を 'unsafe-inline' なしで厳格化できる
    const bar = (label, cur, target) =>
      `<div class="pfc"><div class="pfc-head"><b>${label}</b><span>${Math.round(cur)} / ${target}</span></div><div class="pfc-track"><div class="pfc-fill"></div></div></div>`;
    const host = $('#pfc-bars');
    host.innerHTML = bar('P', t.p, s.proteinTarget) + bar('F', t.f, s.fatTarget) + bar('C', t.c, s.carbTarget);
    const widths = [
      [t.p, s.proteinTarget], [t.f, s.fatTarget], [t.c, s.carbTarget],
    ].map(([cur, target]) => Math.min(cur / Math.max(target, 1), 1) * 100);
    host.querySelectorAll('.pfc-fill').forEach((el, i) => { el.style.width = widths[i] + '%'; });
  }

  function renderFoodLists(day) {
    const entries = Object.entries(day.food)
      .map(([id, qty]) => ({ template: Store.template(id), qty, id }))
      .filter((e) => e.template)
      .sort((a, b) => a.template.sortOrder - b.template.sortOrder);

    const row = (e) => {
      // 食材名・分量はユーザーの自由入力。HTML に差し込む前に必ずエスケープする
      const name = esc(e.template.name);
      const unit = e.template.unit
        ? `<span class="food-unit">${esc(e.template.unit)}</span>` : '';
      const stepper = e.qty > 0
        ? `<span class="qty-ctl">` +
          `<button class="qty-btn" data-id="${esc(e.id)}" data-q="-1" aria-label="${name}を減らす">−</button>` +
          `<span class="qty-val">×${e.qty}</span>` +
          `<button class="qty-btn" data-id="${esc(e.id)}" data-q="1" aria-label="${name}を増やす">＋</button>` +
          `</span>`
        : '';
      return `<li data-id="${esc(e.id)}" class="${e.qty > 0 ? '' : 'off'}" role="checkbox" aria-checked="${e.qty > 0}" aria-label="${name}">` +
        `<span class="checkmark"></span><span class="food-name">${name}${unit}</span>${stepper}</li>`;
    };

    $('#food-list').innerHTML = entries.map(row).join('');
  }

  function bindFoodList(sel) {
    $(sel).addEventListener('click', (ev) => {
      const day = Store.ensureDay(currentDayKey);
      const qbtn = ev.target.closest('.qty-btn');
      if (qbtn) {
        // 個数の増減 (×1〜×9)。×1 で − を押したらチェック解除
        const id = qbtn.dataset.id;
        const next = (day.food[id] || 1) + Number(qbtn.dataset.q);
        day.food[id] = next <= 0 ? 0 : Math.min(9, next);
      } else {
        const li = ev.target.closest('li[data-id]');
        if (!li) return;
        day.food[li.dataset.id] = day.food[li.dataset.id] > 0 ? 0 : 1;
      }
      Store.save();
      renderPFC(day);
      renderFoodLists(day);
      updateTopbar();
    });
  }
  bindFoodList('#food-list');

  /* ---- Training (1日複数種目) ---- */
  function renderTraining(day) {
    const body = $('#training-body');
    const schedule = Store.scheduleFor(currentDayKey);
    if (!schedule || !schedule.items.length || !day.training) {
      body.innerHTML = '<p class="tr-rest">今日は休みの日です</p>';
      return;
    }
    const done = day.training.done;
    const row = (item) => {
      const n = done[item.id] || 0;
      const name = esc(item.name);
      const boxes = Array.from({ length: item.sets }, (_, i) =>
        `<button class="tr-box ${i < n ? 'done' : ''}" data-item="${esc(item.id)}" data-i="${i}" aria-label="${name} セット${i + 1}" aria-pressed="${i < n}"></button>`
      ).join('');
      const target = targetText(item);
      return `<div class="tr-item">` +
        `<div><span class="tr-name">${name}</span>${target ? `<span class="tr-target">${target}</span>` : ''}</div>` +
        `<div class="tr-sets">${boxes}<span class="tr-count">${n} / ${item.sets}</span></div>` +
        `</div>`;
    };
    // 毎日やる項目 (required) は曜日メニューと分けて出す。
    // 混ぜると anyOne の「どちらか1つで達成」が必須項目にも掛かって見えてしまう
    const daily = schedule.items.filter((i) => i.required);
    const menu = schedule.items.filter((i) => !i.required);

    let html = '';
    if (menu.length) {
      if (schedule.label) html += `<p class="tr-menu-label">${esc(schedule.label)}</p>`;
      if (schedule.anyOne) html += '<p class="tr-hint">どちらか1つで達成</p>';
      html += menu.map(row).join('');
    }
    if (daily.length) {
      html += `<p class="mini-label">毎日</p>` + daily.map(row).join('');
    }
    body.innerHTML = html;
  }
  $('#training-body').addEventListener('click', (ev) => {
    const box = ev.target.closest('.tr-box');
    if (!box) return;
    const i = Number(box.dataset.i);
    const itemId = box.dataset.item;
    const day = Store.ensureDay(currentDayKey);
    const current = day.training.done[itemId] || 0;
    day.training.done[itemId] = i < current ? i : i + 1;
    Store.save();
    renderTraining(day);
    updateTopbar();
  });

  /* ---- 追加食材シート ---- */
  const sheetAdd = $('#sheet-addfood');
  // 登録済み食材の一覧。名前欄の入力でそのまま絞り込む (専用の検索窓は持たない)
  function renderRecentList() {
    const all = Store.recentTemplates();
    const query = $('#af-name').value.trim();
    const shown = query ? all.filter((t) => t.name.includes(query)) : all;
    $('#af-recent-wrap').hidden = all.length === 0;
    $('#af-recent').innerHTML = shown.map((t) => {
      const unit = t.unit ? ` <span class="food-unit">${esc(t.unit)}</span>` : '';
      return `<li data-id="${t.id}">${esc(t.name)}${unit}<span class="pfc-mini">P${t.p} F${t.f} C${t.c}</span></li>`;
    }).join('');
  }
  $('#btn-addfood').addEventListener('click', () => {
    for (const id of ['#af-name', '#af-unit', '#af-p', '#af-f', '#af-c']) $(id).value = '';
    $('#addfood-save').disabled = true;
    renderRecentList();
    sheetAdd.hidden = false;
  });
  $('#af-name').addEventListener('input', () => {
    $('#addfood-save').disabled = $('#af-name').value.trim() === '';
    renderRecentList();
  });
  $('#addfood-cancel').addEventListener('click', () => { sheetAdd.hidden = true; });
  $('#addfood-save').addEventListener('click', () => {
    const num = (sel) => {
      const v = parseFloat($(sel).value.replace(/[^0-9.]/g, ''));
      return Number.isFinite(v) ? v : 0;
    };
    const t = Store.addTemplate(
      $('#af-name').value.trim(), $('#af-unit').value.trim(),
      num('#af-p'), num('#af-f'), num('#af-c'));
    addToToday(t.id);
  });
  $('#af-recent').addEventListener('click', (ev) => {
    const li = ev.target.closest('li[data-id]');
    if (li) addToToday(li.dataset.id);
  });
  function addToToday(templateId) {
    const day = Store.ensureDay(currentDayKey);
    // すでにある食材をもう一度追加したら個数 +1
    day.food[templateId] = Math.min(9, (day.food[templateId] || 0) + 1);
    const t = Store.template(templateId);
    if (t) t.lastUsedAt = Date.now();
    Store.save();
    sheetAdd.hidden = true;
    renderToday();
  }

  /* ================= 画面下の操作ドック ================= */

  // ドックは画面によって高さが変わる (Today はタブバーだけ / History は3段 / Analytics は2段)。
  // 同じ高さの余白を本文の下に作り、最後の行がドックに隠れないようにする
  function setDockCtrl(html) {
    $('#dock-ctrl').innerHTML = html;
    document.body.style.paddingBottom = ($('#dock').offsetHeight + 8) + 'px';
  }
  window.addEventListener('resize', () => {
    if (currentTab === 'today') document.body.style.paddingBottom = ($('#dock').offsetHeight + 8) + 'px';
    else render(); // グラフの幅と高さを画面に合わせて描き直す
  });

  const sumRow = (label, value, total, sub) =>
    `<div class="sum-row${total ? ' total' : ''}"><span class="l">${label}</span>` +
    `<span class="v">${value}${sub ? `<span class="sub">${sub}</span>` : ''}</span></div>`;

  // ドックのタブ。期間と銘柄はどちらも「何を見るか」を決める対等な操作なので、
  // 大きさ・地の色を揃えてある。描画のたびに作り直すので、クリックは #dock-ctrl に委譲して受ける
  const SCOPE_LABEL = { daily: 'Day', weekly: 'Week', monthly: 'Month', yearly: 'Year' };
  const RANGE_LABEL = { m1: '1M', m3: '3M', all: 'All' };
  const INST_LABEL = { all: 'All', stock: 'Stock', future: 'Future' };
  const segHTML = (label, items, labels, current, attr) =>
    `<div class="segmented" role="tablist" aria-label="${label}">` +
    items.map((k) => {
      const on = k === current;
      return `<button class="seg${on ? ' active' : ''}" data-${attr}="${k}" role="tab" aria-selected="${on}">${labels[k]}</button>`;
    }).join('') + `</div>`;
  const instSegHTML = () => segHTML('Instrument', Store.INSTRUMENTS, INST_LABEL, currentInst, 'inst');

  $('#dock-ctrl').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-scope],[data-inst],[data-range],[data-nav]');
    if (!b || b.disabled) return;
    if (b.dataset.scope) historyScope = b.dataset.scope;
    else if (b.dataset.inst) currentInst = b.dataset.inst;
    else if (b.dataset.range) analyticsRange = b.dataset.range;
    else {
      offsets[historyScope] += Number(b.dataset.nav);
      if (historyScope === 'daily') selectedCalKey = null;
    }
    render();
  });

  /* ================= History ================= */

  // 日 (カレンダー) と月は暦の月、週は月曜始まり、年は暦年で区切る
  function scopeInterval(scope, offset) {
    if (scope === 'weekly') return Store.weekInterval(offset);
    if (scope === 'yearly') return Store.yearInterval(offset);
    return Store.monthInterval(offset);
  }
  // 「Nov 23 – 29」(月をまたぐ週は「Nov 30 – Dec 6」) / 「November 2026」/ 「2026」
  function periodTitle(scope, iv) {
    const s = iv.start;
    if (scope === 'weekly') {
      const e = Store.addDays(iv.end, -1);
      const endMonth = s.getMonth() === e.getMonth() ? '' : MON[e.getMonth()] + ' ';
      return `${MON[s.getMonth()]} ${s.getDate()} – ${endMonth}${e.getDate()}`;
    }
    if (scope === 'yearly') return String(s.getFullYear());
    return `${MONTH[s.getMonth()]} ${s.getFullYear()}`;
  }

  function renderHistory() {
    updateTopbar();
    const iv = scopeInterval(historyScope, offsets[historyScope]);
    const daily = historyScope === 'daily';
    // 日はカレンダーだけ (日ごとの表そのものなので、棒グラフも月次集計も出さない)。
    // 週・月・年はグラフと集計を別のカードにする
    $('#history-body').innerHTML = daily
      ? calendarHTML(iv)
      : `<section class="card"><div id="bars"></div></section>` +
        `<section class="card" id="stats-card">${tradeStatsHTML(Store.keysIn(iv.start, iv.end))}</section>` +
        foodTrainingHTML(iv);
    // 次の期間が今日より先なら › を押せなくする (Today の日付送りと同じ扱い)
    const next = scopeInterval(historyScope, offsets[historyScope] + 1);
    setDockCtrl(
      `<div class="navtitle">` +
        `<button class="chev" data-nav="-1" aria-label="Previous period">‹</button>` +
        `<h3>${esc(periodTitle(historyScope, iv))}</h3>` +
        `<button class="chev" data-nav="1" aria-label="Next period"${next.start > new Date() ? ' disabled' : ''}>›</button>` +
      `</div>` +
      segHTML('Period', ['daily', 'weekly', 'monthly', 'yearly'], SCOPE_LABEL, historyScope, 'scope') +
      instSegHTML());
    if (!daily) drawBars(iv);
  }

  /* ---- 集計 (構成・順序は固定) ----
     ( ) は閾値に届いた日数 (株・先物は ±50K、合算は ±100K)。
     勝率と最大利益日は載せない (勝率は損切りを遅らせる動機に、最大利益日は欲を育てる方向に働くため) */
  function tradeStatsHTML(keys) {
    const total = Store.tradeSummary(keys, currentInst).total;
    const s = Store.tradeStats(keys, currentInst);
    return sumRow('Total', yen(total), true) + '<hr class="sep">' +
      sumRow('Wins', `${s.wins} (${s.winHits})`) +
      sumRow('Losses', `${s.losses} (${s.lossHits})`) +
      sumRow('Avg win', yenOr(s.avgWin)) +
      sumRow('Avg loss', yenOr(s.avgLoss)) +
      sumRow('Max loss', yenOr(s.maxLoss)) +
      sumRow('Avg P&amp;L', yenOr(s.avgDay)) +
      sumRow('Profit factor', s.pf === null ? '—' : s.pf.toFixed(2));
  }

  // 試運用中 (TRIAL_TRADE_ONLY) は出さない。戻したときのために残している
  function foodTrainingHTML(iv) {
    if (TRIAL_TRADE_ONLY) return '';
    const keys = Store.keysIn(iv.start, iv.end);
    const rates = Store.foodRates(keys);
    const training = Store.trainingSummary(keys);
    return `<section class="card"><h2 class="card-title">Food</h2>` +
        (rates
          ? sumRow('Protein', pct(rates.p)) + sumRow('Fat', pct(rates.f)) + sumRow('Carb', pct(rates.c))
          : '<p class="empty">No records</p>') +
      `</section>` +
      `<section class="card"><h2 class="card-title">Training</h2>` +
        sumRow('Completed', `${training.completed} / ${training.scheduled} day${training.scheduled === 1 ? '' : 's'}`) +
      `</section>`;
  }

  /* ---- 棒グラフ ---- */

  // 棒の元データ。週は平日の5本、月は1日1本 (取引のない日は空き)、年は1か月1本 (月の合計)
  function barData(iv) {
    if (historyScope === 'yearly') {
      const y = iv.start.getFullYear();
      const vals = [];
      for (let m = 0; m < 12; m++) {
        let sum = 0, any = false;
        for (const key of Store.keysIn(new Date(y, m, 1), new Date(y, m + 1, 1))) {
          const day = Store.state.days[key];
          if (Store.dayTraded(day, currentInst)) { any = true; sum += Store.dayValue(day, currentInst); }
        }
        vals.push(any ? sum : null);
      }
      // 月は数字 (頭文字だと J・M・A が重なる)。閾値は1日あたりの規則なので、月の合計には引かない
      return { vals, labels: vals.map((_, m) => String(m + 1)), th: 0 };
    }
    let keys = Store.keysIn(iv.start, iv.end);
    // 週は平日の5本だけ (土日は取引がないので枠もいらない)
    if (historyScope === 'weekly') keys = keys.filter((k) => Store.mondayWeekday(Store.parseKey(k)) <= 5);
    return {
      vals: keys.map((k) => {
        const day = Store.state.days[k];
        return Store.dayTraded(day, currentInst) ? Store.dayValue(day, currentInst) : null;
      }),
      // 週は曜日の頭文字、月は 1・8・15・22・29 日だけ数字
      labels: keys.map((k) => {
        const d = Store.parseKey(k);
        if (historyScope === 'weekly') return WD_LETTER[Store.mondayWeekday(d) - 1];
        return (d.getDate() - 1) % 7 === 0 ? String(d.getDate()) : '';
      }),
      th: Store.THRESHOLD[currentInst],
    };
  }

  // グラフの高さ = 画面の高さから、上のバー・集計カード・下のドックを引いた残り。
  // 画面の下に余白を残さない。小さい画面では 120px を下限にしてスクロールさせる
  function drawBars(iv) {
    const host = $('#bars');
    const top = $('#history-body').getBoundingClientRect().top + window.scrollY;
    const rest = 32 + 14 + $('#stats-card').offsetHeight + 14 + 16; // カード内側の余白・カード間・画面下端
    const avail = window.innerHeight - ($('#dock').offsetHeight + 8) - top - rest;
    host.innerHTML = barSVG(barData(iv), host.clientWidth, Math.max(120, Math.min(300, Math.floor(avail))));
  }

  // 正負は色ではなく、0 の線から上か下かで表す。点線は ( ) の閾値。
  // 縦軸は閾値の線が必ず入る範囲にとるので、毎週同じ枠で「線を越えた日」を見比べられる。
  // 取引のない期間も枠だけは描く (カードの高さが変わって画面が跳ねないように)
  function barSVG(b, width, H) {
    const nums = b.vals.filter((v) => v !== null);
    const padL = 44, padR = 4, padT = 6, padB = 18;
    let max = Math.max(0, b.th, ...nums);
    const min = Math.min(0, -b.th, ...nums);
    if (max === min) max = min + 1;
    const iw = width - padL - padR, ih = H - padT - padB, slot = iw / b.vals.length;
    const bw = Math.max(2, Math.min(20, slot * 0.6));
    const y = (v) => padT + ih * (max - v) / (max - min);
    const parts = [];
    const line = (v, cls) => {
      const yy = y(v).toFixed(1);
      parts.push(`<line class="${cls}" x1="${padL}" x2="${width - padR}" y1="${yy}" y2="${yy}"></line>`);
    };
    const label = (v) => parts.push(
      `<text class="ch-label" x="${padL - 8}" y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end">${kfmt(v)}</text>`);
    line(0, 'bar-zero');
    label(0);
    if (b.th) {
      line(b.th, 'bar-th'); line(-b.th, 'bar-th');
      label(b.th); label(-b.th);
    } else {
      if (max > 0 && y(0) - y(max) > 14) label(max);
      if (min < 0 && y(min) - y(0) > 14) label(min);
    }
    b.vals.forEach((v, i) => {
      if (v === null) return;
      const x = padL + slot * i + (slot - bw) / 2;
      // 相殺で 0 の日は、取引があったことだけ分かるよう 0 の線上に薄い印を置く
      const h = v === 0 ? 1.5 : Math.max(1, Math.abs(y(v) - y(0)));
      const top = v === 0 ? y(0) - 0.75 : Math.min(y(0), y(v));
      parts.push(`<rect class="bar" x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"></rect>`);
    });
    b.labels.forEach((l, i) => {
      if (l) parts.push(`<text class="ch-label" x="${(padL + slot * (i + 0.5)).toFixed(1)}" y="${H - 4}" text-anchor="middle">${l}</text>`);
    });
    if (!nums.length) {
      parts.push(`<text class="ch-label" x="${(padL + iw / 2).toFixed(1)}" y="${(y(0) - 8).toFixed(1)}" text-anchor="middle">No trades</text>`);
    }
    return `<svg class="chart" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" role="img" ` +
      `aria-label="P&amp;L by ${historyScope === 'yearly' ? 'month' : 'day'}">${parts.join('')}</svg>`;
  }

  /* ---- 日 (カレンダー) ---- */
  function calendarHTML(iv) {
    const todayK = Store.todayKey();
    let cells = WD_LETTER.map((w) => `<span class="cal-wd">${w}</span>`).join('');
    cells += '<span></span>'.repeat(Store.mondayWeekday(iv.start) - 1);
    for (const key of Store.keysIn(iv.start, iv.end)) {
      const day = Store.state.days[key];
      const cls = ['cal-cell', key === todayK ? 'today' : '', key === selectedCalKey ? 'selected' : ''].join(' ');
      // 取引した日は損益を出す。株と先物が相殺して合計 0 の日も「0」と出し、
      // 取引しなかった日 (空欄) と区別できるようにする
      const txt = Store.dayTraded(day, currentInst) ? compact(Store.dayValue(day, currentInst)) : '';
      cells += `<button class="${cls}" data-key="${key}">` +
        `<span class="cal-day">${Store.parseKey(key).getDate()}</span>` +
        `<span class="cal-profit">${txt}</span></button>`;
    }
    return `<section class="card"><div class="cal-grid">${cells}</div></section>` +
      (selectedCalKey ? dayDetailHTML(selectedCalKey) : '');
  }

  function dayDetailHTML(key) {
    const day = Store.state.days[key];
    const editBtn = key <= Store.todayKey()
      ? `<button class="text-btn-sm" data-edit-day="${key}">Edit</button>` : '';
    let html = `<div class="period-head" id="day-detail"><h3>${titleFor(key)}</h3>${editBtn}</div>`;
    const traded = day && (day.trade.stock !== 0 || day.trade.future !== 0);
    html += traded
      ? `<section class="card">` +
          sumRow('Stock', yen(day.trade.stock)) +
          sumRow('Future', yen(day.trade.future)) + '<hr class="sep">' +
          sumRow('Total', yen(day.trade.stock + day.trade.future), true) +
        `</section>`
      : '<section class="card"><p class="empty">No trades</p></section>';
    if (TRIAL_TRADE_ONLY || !day) return html;

    const items = Object.entries(day.food)
      .map(([id, qty]) => ({ t: Store.template(id), qty }))
      .filter((e) => e.t)
      .sort((a, b) => a.t.sortOrder - b.t.sortOrder)
      .map((e) => `<li class="${e.qty > 0 ? '' : 'off'}"><span class="mark">${e.qty > 0 ? '✓' : '−'}</span>${esc(e.t.name)}${e.qty > 1 ? ` ×${e.qty}` : ''}</li>`)
      .join('');
    html += `<section class="card"><h2 class="card-title">Food</h2><ul class="detail-food">${items || '<p class="empty">No records</p>'}</ul></section>`;

    const schedule = Store.scheduleFor(key);
    const trainingRows = (schedule && schedule.items.length && day.training)
      ? schedule.items.map((item) =>
          `<div class="sum-row"><span class="l">${esc(item.name)}</span><span class="v">${day.training.done[item.id] || 0} / ${item.sets}</span></div>`
        ).join('')
      : '<p class="empty">No records</p>';
    html += `<section class="card"><h2 class="card-title">Training${schedule && schedule.label ? ` (${esc(schedule.label)})` : ''}</h2>${trainingRows}</section>`;
    return html;
  }

  $('#history-body').addEventListener('click', (ev) => {
    const edit = ev.target.closest('[data-edit-day]');
    if (edit) {
      currentDayKey = edit.dataset.editDay;
      selectTab('today');
      return;
    }
    const cell = ev.target.closest('.cal-cell[data-key]');
    if (cell) {
      selectedCalKey = cell.dataset.key === selectedCalKey ? null : cell.dataset.key;
      renderHistory();
      if (selectedCalKey) {
        document.getElementById('day-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  });

  /* ================= Analytics ================= */
  /* History が「過去の各期間に何があったか」を見る画面なのに対し、
     Analytics は「直近でどう推移しているか」を見る画面。
     上から 結果 (P&L) → 痛み (Drawdown) → 原因 (Daily) の順に並べる。
     数字はすべて保存済みの日次の記録から計算するだけで、データは増やさない */

  // 期間は今日から遡って区切る (History は暦の週・月で区切る)。All は最初の取引日から
  function rangeKeys() {
    const today = Store.parseKey(Store.todayKey());
    let start;
    if (analyticsRange === 'all') {
      start = Store.parseKey(Store.firstTradeKey() || Store.todayKey());
    } else {
      const months = analyticsRange === 'm1' ? 1 : 3;
      start = new Date(today.getFullYear(), today.getMonth() - months, today.getDate() + 1);
    }
    return Store.keysIn(start, Store.addDays(today, 1));
  }

  // 累積損益の折れ線。横軸は取引日 (休場日で線が平らに伸び、横ばいが長く見えないように)。
  // 最大ドローダウンの区間に薄い帯を敷く。色は使わない
  function lineSVG(a, width) {
    const series = a.series;
    if (series.length < 2) return '<p class="empty">No trades in this period</p>';
    const H = 168, padL = 44, padR = 8, padT = 8, padB = 8;
    const vals = series.map((p) => p.cum);
    let max = Math.max(0, ...vals);
    const min = Math.min(0, ...vals);
    if (max === min) max = min + 1;
    const iw = width - padL - padR, ih = H - padT - padB, n = series.length;
    const x = (i) => padL + iw * i / (n - 1);
    const y = (v) => padT + ih * (max - v) / (max - min);
    const parts = [];
    if (a.dd.amount > 0) {
      parts.push(`<rect class="ch-band" x="${x(a.dd.from).toFixed(1)}" y="${padT}" ` +
        `width="${Math.max(2, x(a.dd.to) - x(a.dd.from)).toFixed(1)}" height="${ih}"></rect>`);
    }
    parts.push(`<line class="ch-zero" x1="${padL}" x2="${width - padR}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"></line>`);
    parts.push(`<path class="ch-line" d="${series.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.cum).toFixed(1)}`).join(' ')}"></path>`);
    parts.push(`<circle class="ch-dot" cx="${x(n - 1).toFixed(1)}" cy="${y(series[n - 1].cum).toFixed(1)}" r="3"></circle>`);
    // 縦軸の目盛りは「最高値・0・最安値」の3つだけ。0 に近すぎるものは重なるので省く
    const ticks = [0];
    if (max > 0 && y(0) - y(max) > 14) ticks.push(max);
    if (min < 0 && y(min) - y(0) > 14) ticks.push(min);
    for (const t of ticks) {
      parts.push(`<text class="ch-label" x="${padL - 8}" y="${(y(t) + 3.5).toFixed(1)}" text-anchor="end">${kfmt(t)}</text>`);
    }
    return `<svg class="chart" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" role="img" ` +
      `aria-label="Cumulative P&amp;L">${parts.join('')}</svg>`;
  }

  function renderAnalytics() {
    updateTopbar();
    const keys = rangeKeys();
    const s = Store.tradeStats(keys, currentInst);
    const a = Store.drawdown(keys, currentInst);
    const none = a.series.length < 2; // この期間に取引が1日もない
    const lastKey = a.series[a.series.length - 1].key;
    $('#analytics-body').innerHTML =
      `<section class="card"><h2 class="card-title">P&amp;L</h2>` +
        `<p class="pl-total">${yen(a.total)}</p>` +
        `<div class="chart-host" id="line-chart"></div>` +
        (none ? '' : `<div class="ch-x"><span>${md(keys[0])}</span><span>${md(lastKey)}</span></div>`) +
        (a.dd.amount > 0 ? '<p class="ch-legend"><i></i>Max drawdown period</p>' : '') +
      `</section>` +
      `<section class="card"><h2 class="card-title">Drawdown</h2>` +
        sumRow('Max drawdown', a.dd.amount > 0 ? yen(-a.dd.amount) : '—', false,
          a.dd.amount > 0 ? `${md(a.dd.fromKey)} → ${md(a.dd.toKey)}` : '') +
        // 取引がない期間に「At peak」と出すと誤解を招くので — にする
        sumRow('Current', none ? '—' : a.current > 0 ? yen(-a.current) : '¥0', false,
          none ? '' : a.current > 0 ? `since ${md(a.peakKey)} peak` : 'At peak') +
        sumRow('Peak', a.peak > 0 ? yen(a.peak) : '—', false, a.peak > 0 ? md(a.peakKey) : '') +
      `</section>` +
      // 勝率は単独で見ないよう、平均利益・平均損失・PF と1本の流れで並べる
      // (どれくらい勝つか → 勝った日の平均 → 負けた日の平均 → まとめた PF → 結果)
      `<section class="card"><h2 class="card-title">Daily</h2>` +
        sumRow('Win rate', s.winRate === null ? '—' : pct(s.winRate)) +
        sumRow('Avg win', yenOr(s.avgWin)) +
        sumRow('Avg loss', yenOr(s.avgLoss)) +
        sumRow('Profit factor', s.pf === null ? '—' : s.pf.toFixed(2)) +
        sumRow('Avg P&amp;L', yenOr(s.avgDay)) +
      `</section>`;
    setDockCtrl(segHTML('Range', ['m1', 'm3', 'all'], RANGE_LABEL, analyticsRange, 'range') + instSegHTML());
    const host = $('#line-chart');
    host.innerHTML = lineSVG(a, host.clientWidth);
  }

  /* ================= 設定 ================= */

  const sheetSettings = $('#sheet-settings');
  $('#btn-settings').addEventListener('click', () => {
    const s = Store.state.settings;
    $('#set-p').value = s.proteinTarget;
    $('#set-f').value = s.fatTarget;
    $('#set-c').value = s.carbTarget;
    editingExtraId = null;
    if (!TRIAL_TRADE_ONLY) renderExtrasEditor();
    sheetSettings.hidden = false;
  });

  /* ---- 追加食材の編集・削除 ---- */
  let editingExtraId = null;

  function renderExtrasEditor() {
    const extras = Store.state.templates
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt);
    $('#extras-group').hidden = extras.length === 0;
    $('#extras-list').innerHTML = extras.map((t) => {
      if (t.id === editingExtraId) {
        return `<div class="extra-edit" data-id="${t.id}">` +
          `<div class="form-row"><label>名前</label><input id="ee-name" type="text" value="${esc(t.name)}"></div>` +
          `<div class="form-row"><label>分量</label><input id="ee-unit" type="text" value="${esc(t.unit)}" placeholder="1個 / 100g など"></div>` +
          `<div class="form-row"><label>P (g)</label><input id="ee-p" type="text" inputmode="decimal" value="${t.p}"></div>` +
          `<div class="form-row"><label>F (g)</label><input id="ee-f" type="text" inputmode="decimal" value="${t.f}"></div>` +
          `<div class="form-row"><label>C (g)</label><input id="ee-c" type="text" inputmode="decimal" value="${t.c}"></div>` +
          `<div class="extra-actions">` +
          `<button class="text-btn-sm" data-ee="delete">削除</button>` +
          `<span class="spacer"></span>` +
          `<button class="text-btn-sm" data-ee="cancel">キャンセル</button>` +
          `<button class="text-btn-sm strong" data-ee="save">保存</button>` +
          `</div></div>`;
      }
      const unit = t.unit ? ` <span class="food-unit">${esc(t.unit)}</span>` : '';
      return `<div class="form-row extra-row" data-id="${t.id}" role="button">` +
        `<span>${esc(t.name)}${unit}</span>` +
        `<span class="pfc-mini">P${t.p} F${t.f} C${t.c}</span></div>`;
    }).join('');
  }

  $('#extras-list').addEventListener('click', (ev) => {
    const action = ev.target.closest('[data-ee]');
    if (action) {
      const id = editingExtraId;
      if (action.dataset.ee === 'save') {
        const name = $('#ee-name').value.trim();
        if (!name) return;
        const num = (sel) => {
          const v = parseFloat($(sel).value.replace(/[^0-9.]/g, ''));
          return Number.isFinite(v) ? v : 0;
        };
        Store.updateTemplate(id, {
          name, unit: $('#ee-unit').value.trim(),
          p: num('#ee-p'), f: num('#ee-f'), c: num('#ee-c'),
        });
        editingExtraId = null;
      } else if (action.dataset.ee === 'delete') {
        if (!confirm('この食材を削除します。過去の記録からも消えます。よろしいですか?')) return;
        Store.deleteTemplate(id);
        editingExtraId = null;
      } else {
        editingExtraId = null;
      }
      renderExtrasEditor();
      return;
    }
    const row = ev.target.closest('.extra-row[data-id]');
    if (row) {
      editingExtraId = row.dataset.id;
      renderExtrasEditor();
    }
  });
  $('#settings-done').addEventListener('click', () => {
    const num = (sel, fallback) => {
      const v = parseInt($(sel).value.replace(/[^0-9]/g, ''), 10);
      return Number.isFinite(v) && v > 0 ? v : fallback;
    };
    const s = Store.state.settings;
    s.proteinTarget = num('#set-p', s.proteinTarget);
    s.fatTarget = num('#set-f', s.fatTarget);
    s.carbTarget = num('#set-c', s.carbTarget);
    Store.save();
    sheetSettings.hidden = true;
    render();
  });

  /* ---- バックアップ ---- */
  function download(filename, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  $('#btn-export-json').addEventListener('click', () =>
    download(`day-backup-${Store.todayKey()}.json`, Store.exportJSON(), 'application/json'));
  $('#btn-export-csv').addEventListener('click', () =>
    download(`day-trade-${Store.todayKey()}.csv`, Store.exportCSV(), 'text/csv'));
  $('#btn-import-json').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (confirm('Replace all current data with this backup?')) {
        Store.importJSON(text);
        render();
        alert('Backup imported.');
      }
    } catch (e) {
      alert('Could not import: ' + e.message);
    }
    ev.target.value = '';
  });

  /* ================= タブ・起動 ================= */

  function selectTab(tab) {
    currentTab = tab;
    document.querySelectorAll('.tabbar .tab').forEach((b) =>
      b.classList.toggle('active', b.dataset.tab === tab));
    $('#view-today').hidden = tab !== 'today';
    $('#view-history').hidden = tab !== 'history';
    $('#view-analytics').hidden = tab !== 'analytics';
    window.scrollTo(0, 0);
    render();
  }
  document.querySelectorAll('.tabbar .tab').forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });

  function render() {
    if (currentTab === 'today') renderToday();
    else if (currentTab === 'history') renderHistory();
    else renderAnalytics();
  }

  // 試運用中に隠す要素。要素自体は残しておき hidden を外すだけで戻せるようにする
  if (TRIAL_TRADE_ONLY) {
    for (const sel of ['#trade-mode', '#sep-rules', '#trade-rules', '#card-food', '#card-training',
                       '#settings-pfc', '#extras-group']) {
      const el = $(sel);
      if (el) el.hidden = true;
    }
  }

  // 日付が変わっていたら新しい日へ移る (0時自動生成に相当)。
  // 過去日を編集中の場合はその日に留まる。
  let knownToday = Store.todayKey();
  function rolloverIfNeeded() {
    const key = Store.todayKey();
    if (key !== knownToday) {
      const wasOnToday = currentDayKey === knownToday;
      knownToday = key;
      if (wasOnToday) currentDayKey = key;
      selectedCalKey = null;
      render();
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) rolloverIfNeeded();
  });
  window.addEventListener('pageshow', rolloverIfNeeded);

  // 別タブ/別ウィンドウがデータを書き換えたら読み直す (iPhone 単体では発火しない)
  window.addEventListener('storage', (ev) => {
    if (ev.key === 'day-app-state-v1') location.reload();
  });

  // 入力欄の外をタップしたらキーボードを閉じる (iOS の数字キーボードには完了ボタンがないため)
  document.addEventListener('pointerdown', (ev) => {
    const active = document.activeElement;
    // 行 (label) のどこを押しても入力欄に入るので、行の中のタップでは閉じない
    if (active && active.tagName === 'INPUT' && !ev.target.closest('input, .trade-row')) {
      active.blur();
    }
  });

  // クリックジャッキング対策。GitHub Pages ではレスポンスヘッダを設定できず
  // frame-ancestors も meta では効かないため、埋め込まれたら自分で抜け出す
  if (window.top !== window.self) {
    try { window.top.location = window.self.location; }
    catch (e) { document.documentElement.innerHTML = ''; }
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js');
    // 新バージョンが有効になったら一度だけ再読み込みして即反映
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) location.reload();
      hadController = true;
    });
    // アプリに戻ってきたタイミングで更新を確認
    // (iOS はホームに戻ってもページが生き続けるため、これがないと更新に気づけない)
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        navigator.serviceWorker.getRegistration().then((r) => { if (r) r.update(); });
      }
    });
  }

  render();
})();
