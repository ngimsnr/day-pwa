'use strict';

/* UI 層: 描画とイベント。データの規則は Store に任せる。 */
(() => {
  const $ = (sel) => document.querySelector(sel);
  const WEEKDAY_JA = ['月', '火', '水', '木', '金', '土', '日'];

  /* 2026-12 からの試運用: Trade だけを表示する (2026-11-28)。
     Food / Training はデータもコードも残したまま、画面だけ隠している。
     試運用をやめる判断になったら、ここを false に戻すだけで
     2026年7〜11月の食事・トレーニングの記録ごと元の3カード構成に戻る。 */
  const TRIAL_TRADE_ONLY = true;

  let currentTab = 'today';
  let currentDayKey = Store.todayKey();
  let historyScope = 'weekly'; // 週が最重要画面
  let currentInst = 'all'; // History の銘柄 (all / stock / future)
  const offsets = { daily: 0, weekly: 0, monthly: 0, yearly: 0 };
  let selectedCalKey = null;

  /* ---- 書式 ---- */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtNum = (n) => Math.abs(n).toLocaleString('ja-JP');
  const yen = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmtNum(n) + '円';
  const compact = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmtNum(n);
  const pct = (x) => Math.round(x * 100) + '%';
  const titleFor = (key) => {
    const d = Store.parseKey(key);
    return `${d.getMonth() + 1}月${d.getDate()}日(${WEEKDAY_JA[Store.mondayWeekday(d) - 1]})`;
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
      ? '<span class="day-dot" role="img" aria-label="達成"></span>' : '';
    $('#topbar-title').innerHTML = onToday ? esc(titleFor(currentDayKey)) + dot : 'History';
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
    el.innerHTML = `<span class="v">${compact(total)}</span><span class="u">円</span>`;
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

  /* ================= History ================= */

  function renderHistory() {
    updateTopbar();
    const body = $('#history-body');
    let title;
    if (historyScope === 'daily') {
      title = monthTitle(offsets.daily);
      body.innerHTML = dailyHTML();
    } else if (historyScope === 'weekly') {
      title = weekTitle();
      body.innerHTML = periodHTML(Store.weekInterval(offsets.weekly));
    } else if (historyScope === 'monthly') {
      title = monthTitle(offsets.monthly);
      body.innerHTML = periodHTML(Store.monthInterval(offsets.monthly));
    } else {
      title = yearTitle();
      body.innerHTML = periodHTML(Store.yearInterval(offsets.yearly));
    }
    // 期間の前後・期間・銘柄は画面下のドックに出す (本文には操作を置かない)
    setDockCtrl(
      `<div class="navtitle">` +
        `<button class="chev" data-nav="-1" aria-label="前の期間">‹</button>` +
        `<h3>${esc(title)}</h3>` +
        `<button class="chev" data-nav="1" aria-label="次の期間">›</button>` +
      `</div>` +
      scopeSegHTML() + instSegHTML());
  }

  // ドックは画面によって高さが変わる (Today はタブバーだけ / History は操作系3段)。
  // 同じ高さの余白を本文の下に作り、最後の行がドックに隠れないようにする
  function setDockCtrl(html) {
    $('#dock-ctrl').innerHTML = html;
    document.body.style.paddingBottom = ($('#dock').offsetHeight + 8) + 'px';
  }
  window.addEventListener('resize', () => {
    document.body.style.paddingBottom = ($('#dock').offsetHeight + 8) + 'px';
  });

  const sumRow = (label, value, total) =>
    `<div class="sum-row ${total ? 'total' : ''}"><span class="l">${label}</span><span class="v">${value}</span></div>`;

  // ドックのタブ2本。どちらも「何を見るか」を決める対等な操作なので、
  // 大きさ・地の色を揃えてある (入れ子ではないため差をつける理由がない)。
  // 描画のたびに作り直すので、クリックは #dock-ctrl に委譲して受ける
  const SCOPE_LABEL = { daily: '日', weekly: '週', monthly: '月', yearly: '年' };
  const INST_LABEL = { all: 'All', stock: 'Stock', future: 'Future' };

  const segHTML = (label, items, current, attr) =>
    `<div class="segmented" role="tablist" aria-label="${label}">` +
    items.map((k) => {
      const on = k === current;
      return `<button class="seg${on ? ' active' : ''}" data-${attr}="${k}" role="tab" aria-selected="${on}">` +
        (attr === 'scope' ? SCOPE_LABEL[k] : INST_LABEL[k]) + `</button>`;
    }).join('') + `</div>`;

  function scopeSegHTML() {
    return segHTML('期間', ['daily', 'weekly', 'monthly', 'yearly'], historyScope, 'scope');
  }
  function instSegHTML() {
    return segHTML('銘柄', Store.INSTRUMENTS, currentInst, 'inst');
  }

  function weekTitle() {
    const { start, end } = Store.weekInterval(offsets.weekly);
    const last = Store.addDays(end, -1);
    return `Week${Store.isoWeek(start)}　${start.getMonth() + 1}/${start.getDate()}〜${last.getMonth() + 1}/${last.getDate()}`;
  }
  function monthTitle(offset) {
    const { start } = Store.monthInterval(offset);
    return `${start.getFullYear()}年${start.getMonth() + 1}月`;
  }
  function yearTitle() {
    return `${Store.yearInterval(offsets.yearly).start.getFullYear()}年`;
  }

  // History のトレード統計は英語表記 (日本語は Today 側に寄せている)
  const yenEn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + '¥' + fmtNum(v);
  const yenOr = (v) => (v === null ? '—' : yenEn(v)); // 該当日なしは —

  /* ---- 週/月/年 共通サマリー (構成・順序は固定) ---- */
  function tradeStatsHTML(keys) {
    const trade = Store.tradeSummary(keys, currentInst);
    const stats = Store.tradeStats(keys, currentInst);
    // 日数の ( ) は閾値到達の内数 (株・先物は ±5万、合算は ±10万)
    const days = (n, hits) => `${n} day${n === 1 ? '' : 's'} (${hits})`;
    return sumRow('Total', yenEn(trade.total), true) + '<hr class="sep">' +
      sumRow('Wins', days(stats.wins, stats.winHits)) +
      sumRow('Losses', days(stats.losses, stats.lossHits)) +
      sumRow('Avg win', yenOr(stats.avgWin)) + sumRow('Avg loss', yenOr(stats.avgLoss)) +
      sumRow('Max loss', yenOr(stats.maxLoss)) + sumRow('Avg day', yenOr(stats.avgDay)) +
      sumRow('Profit factor', stats.pf === null ? '—' : stats.pf.toFixed(2));
  }

  function periodHTML(interval) {
    const keys = Store.keysIn(interval.start, interval.end);
    let html =
      `<section class="card"><h2 class="card-title">Trade</h2>` +
        tradeStatsHTML(keys) +
      `</section>`;
    if (TRIAL_TRADE_ONLY) return html;

    const rates = Store.foodRates(keys);
    const training = Store.trainingSummary(keys);
    return html +
      `<section class="card"><h2 class="card-title">Food</h2>` +
        (rates
          ? sumRow('Protein', pct(rates.p)) + sumRow('Fat', pct(rates.f)) + sumRow('Carb', pct(rates.c))
          : '<p class="empty">記録なし</p>') +
      `</section>` +
      `<section class="card"><h2 class="card-title">Training</h2>` +
        sumRow('Completed', `${training.completed} / ${training.scheduled} day${training.scheduled === 1 ? '' : 's'}`) +
      `</section>`;
  }

  /* ---- 日 (カレンダー) ---- */
  function dailyHTML() {
    const { start, end } = Store.monthInterval(offsets.daily);
    const keys = Store.keysIn(start, end);
    const todayK = Store.todayKey();
    const blanks = Store.mondayWeekday(start) - 1;

    let cells = WEEKDAY_JA.map((w) => `<span class="cal-wd">${w}</span>`).join('');
    cells += '<span></span>'.repeat(blanks);
    for (const key of keys) {
      const day = Store.state.days[key];
      const cls = ['cal-cell', key === todayK ? 'today' : '', key === selectedCalKey ? 'selected' : ''].join(' ');
      // 取引した日は損益を出す。株と先物が相殺して合計 0 の日も「0」と出し、
      // 取引しなかった日 (空欄) と区別できるようにする
      const txt = Store.dayTraded(day, currentInst) ? compact(Store.dayValue(day, currentInst)) : '';
      cells += `<button class="${cls}" data-key="${key}">` +
        `<span class="cal-day">${Store.parseKey(key).getDate()}</span>` +
        `<span class="cal-profit">${txt}</span></button>`;
    }
    // 日ビューは月次集計を出さない (月ビューと重複するため)
    return `<section class="card"><div class="cal-grid">${cells}</div></section>` +
      (selectedCalKey ? dayDetailHTML(selectedCalKey) : '');
  }

  function dayDetailHTML(key) {
    const day = Store.state.days[key];
    const editBtn = key <= Store.todayKey()
      ? `<button class="text-btn-sm" data-edit-day="${key}">この日を入力</button>` : '';
    let html = `<div class="period-head" id="day-detail"><h3>${titleFor(key)}</h3>${editBtn}</div>`;
    if (!day) return html + '<section class="card"><p class="empty">記録なし</p></section>';

    html += `<section class="card"><h2 class="card-title">Trade</h2>` +
      sumRow('Stock', yen(day.trade.stock)) +
      sumRow('Future', yen(day.trade.future)) + '<hr class="sep">' +
      sumRow('Total', yen(day.trade.stock + day.trade.future), true) +
      `</section>`;
    if (TRIAL_TRADE_ONLY) return html;

    const items = Object.entries(day.food)
      .map(([id, qty]) => ({ t: Store.template(id), qty }))
      .filter((e) => e.t)
      .sort((a, b) => a.t.sortOrder - b.t.sortOrder)
      .map((e) => `<li class="${e.qty > 0 ? '' : 'off'}"><span class="mark">${e.qty > 0 ? '✓' : '−'}</span>${esc(e.t.name)}${e.qty > 1 ? ` ×${e.qty}` : ''}</li>`)
      .join('');
    html += `<section class="card"><h2 class="card-title">Food</h2><ul class="detail-food">${items || '<p class="empty">記録なし</p>'}</ul></section>`;

    const schedule = Store.scheduleFor(key);
    const trainingRows = (schedule && schedule.items.length && day.training)
      ? schedule.items.map((item) =>
          `<div class="sum-row"><span class="l">${esc(item.name)}</span><span class="v">${day.training.done[item.id] || 0} / ${item.sets}</span></div>`
        ).join('')
      : '<p class="empty">記録なし</p>';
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

  $('#dock-ctrl').addEventListener('click', (ev) => {
    const scopeBtn = ev.target.closest('.seg[data-scope]');
    if (scopeBtn) {
      historyScope = scopeBtn.dataset.scope;
      renderHistory();
      return;
    }
    const instBtn = ev.target.closest('.seg[data-inst]');
    if (instBtn) {
      currentInst = instBtn.dataset.inst;
      renderHistory();
      return;
    }
    const nav = ev.target.closest('[data-nav]');
    if (nav) {
      offsets[historyScope] += Number(nav.dataset.nav);
      if (historyScope === 'daily') selectedCalKey = null;
      renderHistory();
    }
  });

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
      if (confirm('現在のデータをバックアップの内容で置き換えます。よろしいですか?')) {
        Store.importJSON(text);
        render();
        alert('読み込みました');
      }
    } catch (e) {
      alert('読み込めませんでした: ' + e.message);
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
    render();
  }
  document.querySelectorAll('.tabbar .tab').forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });

  function render() {
    if (currentTab === 'today') renderToday();
    else renderHistory();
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
    if (active && active.tagName === 'INPUT' && !ev.target.closest('input')) {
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
