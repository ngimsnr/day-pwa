'use strict';

/* UI 層: 描画とイベント。データの規則は Store に任せる。
   画面は Today (記録) / History (各期間に何があったか) / Analytics (直近の推移) の3つ。
   表示はすべて英語 (2026-11-28 に統一)。色で情報を伝えない (正負は記号と上下で表す)。 */
(() => {
  const $ = (sel) => document.querySelector(sel);

  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const WD_LETTER = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];

  let currentTab = 'today';
  let currentDayKey = Store.todayKey();
  let historyScope = 'weekly'; // 週が最重要画面
  let currentInst = 'all'; // 銘柄 (all / stock / future)。History と Analytics で共通
  let analyticsRange = 'm3'; // Analytics の期間 (m1 / m3 / all)
  const offsets = { daily: 0, weekly: 0, monthly: 0, yearly: 0 };
  let selectedCalKey = null;

  // 年のグラフ (月ごとの棒) に引く、月の目安の線
  const MONTHLY_GOAL = 1000000;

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

  /* ================= トップバー ================= */

  function updateTopbar() {
    const onToday = currentTab === 'today';
    $('#day-prev').hidden = !onToday;
    $('#day-next').hidden = !onToday;
    $('#day-next').disabled = currentDayKey >= Store.todayKey();
    $('#btn-today-back').hidden = !onToday || currentDayKey === Store.todayKey();
    $('#topbar-title').textContent = onToday ? titleFor(currentDayKey)
      : currentTab === 'history' ? 'History' : 'Analytics';
  }

  /* ================= Today ================= */

  function renderToday() {
    const day = Store.ensureDay(currentDayKey);
    updateTopbar();
    setDockCtrl(''); // Today に操作系は無い (ドックはタブバーだけ)
    for (const field of ['stock', 'future']) {
      const value = day.trade[field];
      $('#in-' + field).value = value === 0 ? '' : fmtNum(value);
      setSign($('#sign-' + field), value < 0);
    }
    renderTodayTotal(day);
  }

  // 今日の合計。判定も帯も出さない (ルールは体に染み付いたので画面に出す必要がない)。
  // 未記録の日は控えめな字にして「まだ入れていない」が一目で分かるようにする
  function renderTodayTotal(day) {
    const el = $('#today-total');
    el.classList.toggle('empty', day.trade.stock === 0 && day.trade.future === 0);
    el.textContent = yen(day.trade.stock + day.trade.future);
  }

  /* ---- 日付の移動 (過去日の入力) ---- */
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

  /* ---- 入力。打った瞬間に保存する (保存ボタンは置かない) ---- */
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
      const day = Store.ensureDay(currentDayKey);
      day.trade[field] = signBtn.classList.contains('minus') ? -magnitude : magnitude;
      Store.save();
      input.value = digits ? fmtNum(magnitude) : '';
      renderTodayTotal(day);
    };
    input.addEventListener('input', apply);
    // iOS の数字キーボードにはマイナスが無いので、符号はボタンで切り替える
    signBtn.addEventListener('click', () => {
      setSign(signBtn, !signBtn.classList.contains('minus'));
      apply();
    });
  }
  bindTrade('stock');
  bindTrade('future');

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
      : `<section class="card"><div id="bars"></div>` +
        (currentInst === 'all'
          ? '<p class="bar-legend" id="bar-legend"><span><i class="lg-s"></i>Stock</span><span><i class="lg-f"></i>Future</span></p>'
          : '') +
        `</section>` +
        `<section class="card" id="stats-card">${tradeStatsHTML(Store.keysIn(iv.start, iv.end))}</section>`;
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

  /* ---- 棒グラフ ---- */

  // 棒の元データ。週は平日の5本、月は1日1本 (取引のない日は空き)、年は1か月1本 (月の合計)。
  // vals は選んでいる銘柄の損益、parts は株と先物の内訳 (All のときの塗り分けに使う)。
  // keys は棒を押したときの行き先 (日なら 'YYYY-MM-DD'、月なら 'YYYY-MM')
  function barData(iv) {
    if (historyScope === 'yearly') {
      const y = iv.start.getFullYear();
      const vals = [], parts = [], keys = [];
      for (let m = 0; m < 12; m++) {
        let sum = 0, any = false, s = 0, f = 0;
        for (const key of Store.keysIn(new Date(y, m, 1), new Date(y, m + 1, 1))) {
          const day = Store.state.days[key];
          if (Store.dayTraded(day, currentInst)) { any = true; sum += Store.dayValue(day, currentInst); }
          if (day) { s += day.trade.stock; f += day.trade.future; }
        }
        vals.push(any ? sum : null);
        parts.push({ s, f });
        keys.push(`${y}-${String(m + 1).padStart(2, '0')}`);
      }
      // 月は数字 (頭文字だと J・M・A が重なる)。1日あたりの閾値 (±50K/±100K) は月の合計には引かず、
      // 代わりに月の目安として +100万円 に点線を引く (2026-11-28 本人の指定)
      return { vals, parts, keys, labels: keys.map((_, m) => String(m + 1)), th: 0, goal: MONTHLY_GOAL };
    }
    let keys = Store.keysIn(iv.start, iv.end);
    // 週は平日の5本だけ (土日は取引がないので枠もいらない)
    if (historyScope === 'weekly') keys = keys.filter((k) => Store.mondayWeekday(Store.parseKey(k)) <= 5);
    return {
      vals: keys.map((k) => {
        const day = Store.state.days[k];
        return Store.dayTraded(day, currentInst) ? Store.dayValue(day, currentInst) : null;
      }),
      parts: keys.map((k) => {
        const day = Store.state.days[k];
        return day ? { s: day.trade.stock, f: day.trade.future } : { s: 0, f: 0 };
      }),
      keys,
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
    const legend = $('#bar-legend');
    // カード内側の余白・凡例・カード間・画面下端
    const rest = 32 + (legend ? legend.offsetHeight + 8 : 0) + 14 + $('#stats-card').offsetHeight + 14 + 16;
    const avail = window.innerHeight - ($('#dock').offsetHeight + 8) - top - rest;
    host.innerHTML = barSVG(barData(iv), host.clientWidth, Math.max(120, Math.min(300, Math.floor(avail))));
  }

  // 正負は色ではなく、0 の線から上か下かで表す。点線は ( ) の閾値の目安。
  // 縦軸は点線が必ず入る範囲にとるので、毎週同じ枠で見比べられる。
  // 取引のない期間も枠だけは描く (カードの高さが変わって画面が跳ねないように)。
  // All のときは株 (白) と先物 (グレー) に塗り分ける。同じ向きのものは 0 から株 → 先物の順に積み、
  // 向きが逆の日は上下に分かれる。そのため棒が点線を越えて見えても ( ) に入らない日がある
  // (( ) は株と先物を合算した値で数える。逆に、数えた日の棒が点線に届かないことは無い)
  function barSVG(b, width, H) {
    const nums = b.vals.filter((v) => v !== null);
    const split = currentInst === 'all';
    const ext = split
      ? b.parts.flatMap((p) => [Math.max(0, p.s) + Math.max(0, p.f), Math.min(0, p.s) + Math.min(0, p.f)])
      : nums;
    const padL = 44, padR = 4, padT = 6, padB = 18;
    // 月の目安の線も必ず入る範囲にとる (届いていない月でも、線までの距離が見える)
    let max = Math.max(0, b.th, b.goal || 0, ...ext);
    const min = Math.min(0, -b.th, ...ext);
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
      if (b.goal) { line(b.goal, 'bar-th'); label(b.goal); }
      // 目盛りは目安の線より上に棒が伸びたときだけ足す (線と重なるなら省く)
      if (max > (b.goal || 0) && y(b.goal || 0) - y(max) > 14) label(max);
      if (min < 0 && y(min) - y(0) > 14) label(min);
    }
    // a から c までの範囲に棒を1本描く
    const seg = (cls, x, a, c) => {
      const top = Math.min(y(a), y(c)), h = Math.max(1, Math.abs(y(a) - y(c)));
      parts.push(`<rect class="${cls}" x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"></rect>`);
    };
    b.vals.forEach((v, i) => {
      if (v === null) return;
      const x = padL + slot * i + (slot - bw) / 2;
      if (split) {
        const { s, f } = b.parts[i];
        if (s) seg('bar', x, 0, s);
        if (f) {
          const base = (f > 0) === (s > 0) ? s : 0; // 同じ向きなら株の先に積む
          seg('bar bar-f', x, base, base + f);
        }
        return;
      }
      seg(currentInst === 'future' ? 'bar bar-f' : 'bar', x, 0, v); // 先物だけのときもグレー
    });
    b.labels.forEach((l, i) => {
      if (l) parts.push(`<text class="ch-label" x="${(padL + slot * (i + 0.5)).toFixed(1)}" y="${H - 4}" text-anchor="middle">${l}</text>`);
    });
    if (!nums.length) {
      parts.push(`<text class="ch-label" x="${(padL + iw / 2).toFixed(1)}" y="${(y(0) - 8).toFixed(1)}" text-anchor="middle">No trades</text>`);
    }
    // 押せる範囲は棒の太さではなく、その日 (月) の枠の高さいっぱい。細い棒でも押しやすくする
    b.vals.forEach((v, i) => {
      if (v === null) return;
      parts.push(`<rect class="bar-hit" x="${(padL + slot * i).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${H}" ` +
        `data-bar="${b.keys[i]}"></rect>`);
    });
    return `<svg class="chart" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" role="img" ` +
      `aria-label="P&amp;L by ${historyScope === 'yearly' ? 'month' : 'day'}">${parts.join('')}</svg>`;
  }

  // 棒を押すと一段細かい表示へ移る。
  // 週・月の棒 → その日 (Day のカレンダーで選んだ状態。下に Stock / Future の内訳)
  // 年の棒 → その月 (Month)
  // 元の週・年へは下の期間タブで戻れる (戻り先の期間は変わっていない)
  function drillDown(key) {
    const now = new Date();
    const monthOffset = (y, m) => (y - now.getFullYear()) * 12 + (m - now.getMonth());
    if (key.length === 7) {
      const [y, m] = key.split('-').map(Number);
      offsets.monthly = monthOffset(y, m - 1);
      historyScope = 'monthly';
      renderHistory();
      return;
    }
    const d = Store.parseKey(key);
    offsets.daily = monthOffset(d.getFullYear(), d.getMonth());
    historyScope = 'daily';
    selectedCalKey = key;
    renderHistory();
    document.getElementById('day-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    const head = `<div class="period-head" id="day-detail"><h3>${titleFor(key)}</h3>${editBtn}</div>`;
    if (!Store.dayTraded(day, 'all')) return head + '<section class="card"><p class="empty">No trades</p></section>';
    return head + `<section class="card">` +
      sumRow('Stock', yen(day.trade.stock)) +
      sumRow('Future', yen(day.trade.future)) + '<hr class="sep">' +
      sumRow('Total', yen(day.trade.stock + day.trade.future), true) +
      `</section>`;
  }

  $('#history-body').addEventListener('click', (ev) => {
    const bar = ev.target.closest('[data-bar]');
    if (bar) {
      drillDown(bar.dataset.bar);
      return;
    }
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

  // 折れ線の座標。描画と、指でなぞったときの位置合わせの両方で使う
  function lineGeometry(a, width) {
    const n = a.series.length;
    if (n < 2) return null;
    const H = 168, padL = 44, padR = 8, padT = 8, padB = 8;
    const vals = a.series.map((p) => p.cum);
    let max = Math.max(0, ...vals);
    const min = Math.min(0, ...vals);
    if (max === min) max = min + 1;
    const iw = width - padL - padR, ih = H - padT - padB;
    return {
      width, H, padL, padR, padT, padB, iw, ih, n, max, min,
      x: (i) => padL + iw * i / (n - 1),
      y: (v) => padT + ih * (max - v) / (max - min),
    };
  }

  // 累積損益の折れ線。横軸は取引日 (休場日で線が平らに伸び、横ばいが長く見えないように)。
  // 最大ドローダウンの区間に薄い帯を敷く。色は使わない
  function lineSVG(a, g) {
    if (!g) return '<p class="empty">No trades in this period</p>';
    const { width, H, padL, padR, padT, padB, ih, n, max, min, x, y } = g;
    const parts = [];
    if (a.dd.amount > 0) {
      parts.push(`<rect class="ch-band" x="${x(a.dd.from).toFixed(1)}" y="${padT}" ` +
        `width="${Math.max(2, x(a.dd.to) - x(a.dd.from)).toFixed(1)}" height="${ih}"></rect>`);
    }
    parts.push(`<line class="ch-zero" x1="${padL}" x2="${width - padR}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"></line>`);
    parts.push(`<path class="ch-line" d="${a.series.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.cum).toFixed(1)}`).join(' ')}"></path>`);
    parts.push(`<circle class="ch-dot" cx="${x(n - 1).toFixed(1)}" cy="${y(a.series[n - 1].cum).toFixed(1)}" r="3"></circle>`);
    // 縦軸の目盛りは「最高値・0・最安値」の3つだけ。0 に近すぎるものは重なるので省く
    const ticks = [0];
    if (max > 0 && y(0) - y(max) > 14) ticks.push(max);
    if (min < 0 && y(min) - y(0) > 14) ticks.push(min);
    for (const t of ticks) {
      parts.push(`<text class="ch-label" x="${padL - 8}" y="${(y(t) + 3.5).toFixed(1)}" text-anchor="end">${kfmt(t)}</text>`);
    }
    // 指でなぞったときの縦線と点 (ふだんは隠しておく)
    parts.push(`<line class="ch-guide" x1="0" x2="0" y1="${padT}" y2="${H - padB}" visibility="hidden"></line>`);
    parts.push(`<circle class="ch-cursor" cx="0" cy="0" r="4" visibility="hidden"></circle>`);
    return `<svg class="chart scrub" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" role="img" ` +
      `aria-label="Cumulative P&amp;L">${parts.join('')}</svg>`;
  }

  // 折れ線を指でなぞると、その日の残高と日付を上の合計の位置に出す (指を離すと元に戻る)。
  // 縦のスクロールは妨げない (CSS の touch-action: pan-y)
  function bindScrub(svg, a, g) {
    const guide = svg.querySelector('.ch-guide');
    const cursor = svg.querySelector('.ch-cursor');
    const totalEl = $('#pl-total');
    const whenEl = $('#pl-when');
    const show = (clientX) => {
      const px = clientX - svg.getBoundingClientRect().left;
      const i = Math.max(0, Math.min(g.n - 1, Math.round((px - g.padL) / g.iw * (g.n - 1))));
      const p = a.series[i];
      const x = g.x(i).toFixed(1);
      guide.setAttribute('x1', x);
      guide.setAttribute('x2', x);
      guide.setAttribute('visibility', 'visible');
      cursor.setAttribute('cx', x);
      cursor.setAttribute('cy', g.y(p.cum).toFixed(1));
      cursor.setAttribute('visibility', 'visible');
      totalEl.textContent = yen(p.cum);
      whenEl.textContent = md(p.key);
    };
    const hide = () => {
      guide.setAttribute('visibility', 'hidden');
      cursor.setAttribute('visibility', 'hidden');
      totalEl.textContent = yen(a.total);
      whenEl.textContent = '';
    };
    svg.addEventListener('pointerdown', (ev) => show(ev.clientX));
    svg.addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'mouse' || ev.buttons) show(ev.clientX);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) svg.addEventListener(type, hide);
  }

  function renderAnalytics() {
    updateTopbar();
    const keys = rangeKeys();
    const s = Store.tradeStats(keys, currentInst);
    const a = Store.drawdown(keys, currentInst);
    const none = a.series.length < 2; // この期間に取引が1日もない
    const lastKey = a.series[a.series.length - 1].key;
    $('#analytics-body').innerHTML =
      `<section class="card"><h2 class="card-title pl-head">P&amp;L<span class="pl-when" id="pl-when"></span></h2>` +
        `<p class="pl-total" id="pl-total">${yen(a.total)}</p>` +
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
    const g = lineGeometry(a, host.clientWidth);
    host.innerHTML = lineSVG(a, g);
    if (g) bindScrub(host.querySelector('svg'), a, g);
  }

  /* ================= 設定 ================= */

  const sheetSettings = $('#sheet-settings');

  // 最後にバックアップを書き出した日。記録はこの端末の中にしかないので、
  // 30日を超えたら (または一度も書き出していなければ) 文字を強くして気づけるようにする
  function renderBackupStatus() {
    const el = $('#backup-status');
    const at = Store.lastBackupAt();
    if (!at) {
      el.textContent = 'Last backup: never';
      el.classList.add('stale');
      return;
    }
    const startOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const days = Math.round((startOf(Date.now()) - startOf(at)) / 86400000);
    el.textContent = 'Last backup: ' + (days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);
    el.classList.toggle('stale', days > 30);
  }

  $('#btn-settings').addEventListener('click', () => {
    renderBackupStatus();
    sheetSettings.hidden = false;
  });
  $('#settings-done').addEventListener('click', () => {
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
  $('#btn-export-json').addEventListener('click', () => {
    download(`day-backup-${Store.todayKey()}.json`, Store.exportJSON(), 'application/json');
    Store.markBackup();
    renderBackupStatus();
  });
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

  // 入力欄の外をタップしたらキーボードを閉じる (iOS の数字キーボードには完了ボタンがないため)。
  // 行 (label) のどこを押しても入力欄に入るので、行の中のタップでは閉じない
  document.addEventListener('pointerdown', (ev) => {
    const active = document.activeElement;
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
        // 再読み込みの最中などは更新確認が失敗することがある。次に戻ってきたときにまた確認するので握りつぶす
        navigator.serviceWorker.getRegistration()
          .then((r) => (r ? r.update() : null))
          .catch(() => {});
      }
    });
  }

  render();
})();
