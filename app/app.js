/* Smart Order prototype UI. Vanilla JS, renders from one state object. */
(function () {
  'use strict';
  var Engine = window.SmartOrderEngine, DATA = window.CASE_DATA, NB = window.NOTEBOOK, REC = window.Recognizer;
  var KEY = 'smart-order-claude-v2';
  var readerAvailable;
  var noReaderMessage = 'Photo reading isn’t set up here yet. Use a page under “Previously uploaded”, or search and add items.';
  // Pages uploaded before, newest first, so a list can be reopened without photographing it again. Kept apart from the draft: Start over keeps them.
  var RECENT = 'smart-order-claude-recent-pages', RECENT_MAX = 3;
  function recentPages() { try { return JSON.parse(localStorage.getItem(RECENT)) || []; } catch (e) { return []; } }
  function rememberPage(pg) {
    var list = [pg].concat(recentPages()).slice(0, RECENT_MAX);
    while (list.length) { try { localStorage.setItem(RECENT, JSON.stringify(list)); return; } catch (e) { list.pop(); } }   // storage full: drop the oldest
  }
  var PEOPLE = { assistant: { name: 'Karim', role: 'Assistant', initials: 'K' }, mona: { name: 'Dr. Mona', role: 'Owner', initials: 'M' } };

  // ---------- state ----------
  function fresh() {
    return {
      role: 'assistant', tab: 'basket', status: 'draft', settings: Object.assign({}, Engine.DEFAULTS),
      edits: {}, removed: {}, added: {}, expanded: {}, showAll: false, swaps: {},
      notebook: { read: false, decisions: {}, manual: {}, merged: null, mergedAt: null },
      forced: {}, mode: 'recommended', payment: {}, sentAt: null, orders: null, approvedKey: null, log: []
    };
  }
  var sync = window.OrderSync.create(KEY, applySharedOrder, function () { return !modalOpen(); });
  var S = load(sync.localState()) || fresh();
  function load(v) {
    try {
      if (!v || !v.settings) return null;
      // A basket saved by an older version may lack newer keys (e.g. swaps). Fill them in so nothing reads undefined.
      var f = fresh(); Object.keys(f).forEach(function (k) { if (v[k] == null && f[k] != null) v[k] = f[k]; });
      Object.keys(Engine.DEFAULTS).forEach(function (k) { if (v.settings[k] === undefined) v.settings[k] = Engine.DEFAULTS[k]; });
      v.paper = null; v.adding = null; v.swapDraft = null; if (v.tab === 'notebook') v.tab = 'basket'; return v;
    } catch (e) { return null; }
  }
  function save() { sync.save(S); }
  function applySharedOrder(doc) {
    var ready = load(doc);
    if (!ready) return;
    var previous = S;
    closeModal();
    S = Object.assign(ready, {
      role: previous.role, tab: previous.tab === 'orders' && !ready.orders ? 'basket' : previous.tab,
      expanded: previous.expanded, showAll: previous.showAll,
      monaEdit: ready.status === 'awaiting' && previous.monaEdit,
      rsupOpen: previous.rsupOpen, rordOpen: previous.rordOpen
    });
    engine();
    render();
    if (previous.status !== S.status) {
      if (S.status === 'awaiting' && S.role === 'mona') toast('Karim sent tonight’s order for your approval.');
      if (S.status === 'submitted' && S.role === 'assistant') toast('Dr. Mona approved and placed the orders.');
    }
  }

  // ---------- helpers ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function egp(n) { return 'EGP ' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function egp0(n) { return 'EGP ' + Math.round(n).toLocaleString('en-US'); }
  function num(n, d) { return (Math.round(n * Math.pow(10, d || 0)) / Math.pow(10, d || 0)).toLocaleString('en-US'); }
  function pct(x) { return (x > 0 ? '+' : '') + Math.round(x * 100) + '%'; }
  function now() { var d = new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function chip(text, tone, title) { return '<span class="chip ' + (tone || '') + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + esc(text) + '</span>'; }
  function guess(title) { return '<span class="guess" tabindex="0" data-tip="' + esc(title || 'An assumption. Change it in Assumptions.') + '">Guess</span>'; }
  function tip(text) { return '<span class="tip" tabindex="0" role="note" aria-label="' + esc(text) + '" data-tip="' + esc(text) + '">i</span>'; }
  var eng, cache = {};
  function engine() { eng = new Engine(DATA, S.settings); cache = {}; return eng; }
  engine();
  function pname(pid) { return eng.products[pid] ? eng.products[pid].name : pid; }
  function shortName(pid) { return pname(pid).split(' ')[0]; }
  function units(pid) { return +eng.products[pid].units_per_pack || 1; }
  function swapConv(from, to, packs) { return Math.ceil(packs * units(from) / units(to)); }
  function sname(sid) { return eng.suppliers[sid].name.replace(' (P2P seller)', ''); }
  function initials(name) {
    var prefix = /^(?:al|el)-/i.exec(name);
    var words = name.replace(/^(?:al|el)-/i, '').trim().split(/\s+/);
    var distinct = words.filter(function (word) { return !/^(?:pharmacy|co\.?|distribution|supply|pharma)$/i.test(word); });
    if (prefix) distinct.unshift(prefix[0]);
    return (distinct.length >= 2 ? distinct : words).slice(0, 2).map(function (word) { return word.charAt(0); }).join('').toUpperCase();
  }
  function locked() { return S.status === 'submitted' || (S.status === 'draft' && !!S.takenOver && S.role === 'assistant'); }

  // ---------- notebook page: lines and decisions ----------
  // The supplied sample page goes through the same matcher as any uploaded photo; only its reading is pre-done.
  var offeredMap = {}; DATA.supplier_offers.forEach(function (o) { offeredMap[Engine.ALIASES[o.product_id] || o.product_id] = true; });
  var sampleCache = null;
  function sampleItems() {
    if (sampleCache) return sampleCache;
    var raw = NB.lines.map(function (l) { return { text: l.kind === 'unreadable' ? '… ٥ جم — ١' : l.raw, read: l.read, crossed: l.kind === 'crossed', legible: l.kind !== 'unreadable', top: l.top, h: l.h }; });
    sampleCache = REC.toItems(raw, { offered: offeredMap, prefix: 'n' }).map(function (it, i) { it.hint = NB.lines[i].hint; it.src = 'sample'; return it; });
    return sampleCache;
  }
  function pageLines() { return (S.notebook.source === 'upload' ? (S.notebook.lines || []) : sampleItems()).concat(S.notebook.extra || []); }
  // Start a new page: one page at a time, so a new photo replaces the previous page's lines and choices.
  function newPage(o) {
    var keep = S.notebook;
    S.notebook = Object.assign({ read: false, decisions: {}, manual: {}, merged: null, mergedAt: null, extra: [], summary: null }, o || {});
    if (keep.merged && (o || {}).source === keep.source && o.source === 'sample') { S.notebook.decisions = keep.decisions; S.notebook.merged = keep.merged; S.notebook.mergedAt = keep.mergedAt; S.notebook.extra = keep.extra || []; S.notebook.summary = keep.summary; }
    cache = {};
  }
  function readPhoto(file) {
    S.paper = { open: true, step: 'reading', note: 'opening the photo' }; paperModal();
    // Retain the checked reading for the saved notebook when no reader is configured.
    var isSample = file.size === 119625 && /png/.test(file.type);
    REC.hasLocalReader().then(function (canRead) {
      readerAvailable = canRead;
      if (!canRead && isSample) {
        newPage({ source: 'sample' });
        setTimeout(function () { S.notebook.read = true; if (S.paper) { S.paper = { open: true, step: 'review', matchedSample: true }; paperModal(); } }, 900);
        return;
      }
      if (!canRead) {
        S.paper = { open: true, step: 'upload', error: 'Photo reading isn’t set up here yet.' }; paperModal();
        return;
      }
      readLive(file);
    });
  }
  function readLive(file) {
    var img;
    REC.shrink(file).then(function (r) {
      img = r;
      var el = document.getElementById('readprog'); if (el) el.textContent = ' automatically…';
      return REC.read(r.dataUrl);
    }).then(function (res) {
      var items = REC.toItems(res.lines, { offered: offeredMap, products: DATA.products, catalogue: eng.catalogue(), prefix: 'u' + Date.now().toString(36) + '-' }).map(function (it) { it.src = 'upload'; return it; });
      newPage({ source: 'upload', read: true, image: img.dataUrl, aspect: img.aspect, engine: res.engine, lines: items });
      var d = new Date();
      rememberPage({ id: 'r' + d.getTime().toString(36), at: eng.dayLabel(S.settings.todayISO) + ', ' + now(), image: img.dataUrl, aspect: img.aspect, engine: res.engine, lines: items });
      if (S.paper) { S.paper = { open: true, step: 'review' }; paperModal(); }
      changed(); if (S.paper) paperModal();
    }).catch(function (err) {
      var noReader = err && /no photo reader/.test(err.message);
      S.paper = { open: true, step: 'upload', error: noReader ? 'Photo reading isn’t set up here yet.' : 'Couldn’t read that photo (' + (err && err.message ? err.message : 'unknown error') + ').' }; paperModal();
    });
  }
  // A line as the pharmacist has corrected it: product and quantity overrides from the review screen.
  function eff(it, decs) {
    var d = (decs || S.notebook.decisions)[it.id] || {}, pid = d.pid || it.pid, qty = d.qty != null && d.qty !== '' && !isNaN(d.qty) ? +d.qty : it.qty;
    var kind = it.kind;
    if (pid !== it.pid || (kind === 'unreadable' && pid)) kind = !offeredMap[pid] ? 'unavailable' : qty == null ? 'noqty' : it.kind === 'customer' ? 'customer' : 'need';
    if (kind === 'noqty' && qty != null && d.qty != null) kind = 'need';
    return Object.assign({}, it, { pid: pid, qty: qty, kind: kind });
  }
  function nbOptions(item, sugQty, sug) {
    var q = item.qty;
    switch (item.kind) {
      case 'need':
        var o = [];
        if (sugQty >= q) o.push({ v: 'max', label: 'Keep ' + sugQty + ' (already covers the ' + q + ')' });
        else if (sugQty === 0 && sug && sug.inbound > 0) o.push({ v: 'none', label: 'Covered: ' + sug.stock.usable + ' on hand + ' + sug.inbound + ' arriving ' + eng.dayLabel(sug.inboundList[0].date) });
        else o.push({ v: 'max', label: 'Order ' + Math.max(q, sugQty) + (sugQty ? ' (raise suggestion of ' + sugQty + ')' : ' (from notebook)') });
        o.push({ v: 'add', label: 'Order ' + (sugQty + q) + ' (suggestion ' + sugQty + ' + notebook ' + q + ')' });
        if (o[0].v !== 'none') o.push({ v: 'none', label: 'Don’t order' });
        else o.push({ v: 'max', label: 'Order ' + q + ' anyway' });
        return o;
      case 'customer':
        return [{ v: 'reserve', label: 'Hold ' + q + ' on-hand packs for the customer, reorder for walk-ins' }, { v: 'max', label: 'Don’t hold, just order' }];
      case 'unreadable':
        return [{ v: 'followup', label: 'Ask whoever wrote it (keep on follow-up list)' }, { v: 'manual', label: 'I know what it is…' }, { v: 'skip', label: 'Not a product line (skip)' }];
      case 'unavailable':
        return [{ v: 'followup', label: 'Keep on follow-up list' }];
      case 'noqty':
        return [{ v: 'none', label: 'Don’t order (enough stock)' }, { v: 'manual', label: 'Order a quantity…' }];
      case 'crossed':
        return [{ v: 'ignore', label: 'Ignore (crossed out)' }, { v: 'max', label: 'Order ' + q + ' anyway' }];
    }
    return [];
  }

  // Effects of the merged notebook on each product: {pid: {mode, qty, item}}
  function nbEffects() {
    var out = {}, m = S.notebook.merged;
    if (!m) return out;
    pageLines().forEach(function (raw) {
      var d = m[raw.id]; if (!d) return;
      var it = eff(raw, m), pid = it.pid, qty = it.qty;
      if (d.v === 'manual') { qty = +qty || 0; if (!pid || !qty) return; out[pid] = { mode: 'max', qty: qty, item: it }; return; }
      if (!pid || d.v === 'skip') return;
      if (d.v === 'max' || d.v === 'add' || d.v === 'reserve') out[pid] = { mode: d.v, qty: qty, item: it };
      else out[pid] = { mode: d.v, qty: 0, item: it };
    });
    return out;
  }

  // ---------- basket ----------
  function basket() {
    if (cache.basket) return cache.basket;
    var eff = nbEffects(), lines = [], rest = [], all = {};
    eng.catalogue().forEach(function (pid) {
      var e = eff[pid] || null;
      var reserved = e && e.mode === 'reserve' ? e.qty : 0;
      var sug = eng.suggestion(pid, reserved);
      var qty = sug.qty;
      if (e && e.mode === 'max') qty = Math.max(qty, e.qty);
      if (e && e.mode === 'add') qty = sug.qty + e.qty;
      if (e && e.mode === 'none' && e.item.kind === 'need') qty = sug.qty; // notebook says covered; Pulse suggestion stays
      var auto = qty;
      if (S.edits[pid] != null) qty = S.edits[pid];
      var hasOffer = (eng.offers[pid] || []).length > 0;
      var line = { pid: pid, p: eng.products[pid], sug: sug, nb: e, qty: qty, auto: auto, edited: S.edits[pid] != null, reserved: reserved, hasOffer: hasOffer };
      line.adj = 0;
      line.inBasket = !S.removed[pid] && (auto > 0 || S.added[pid] || (S.edits[pid] != null && S.edits[pid] > 0));
      all[pid] = line;
    });
    // Substitute swaps: move packs from one product to a same-molecule product, converted by tablet count.
    Object.keys(S.swaps || {}).forEach(function (from) {
      var sw = S.swaps[from], a = all[from], b = all[sw.to];
      if (!a || !b || !a.inBasket) return;
      var packs = Math.min(sw.packs, a.qty); if (packs <= 0) return;
      var conv = swapConv(from, sw.to, packs);
      a.qty -= packs; a.adj -= packs; a.swapOut = { to: sw.to, packs: packs, conv: conv };
      b.qty += conv; b.adj += conv; b.swapIn = { from: from, packs: packs, conv: conv }; b.inBasket = true;
    });
    Object.keys(all).forEach(function (pid) { var l = all[pid]; l.flags = flags(l); (l.inBasket ? lines : rest).push(l); });
    lines.sort(function (a, b) { return a.sug.daysLeft - b.sug.daysLeft; });
    cache.basket = { lines: lines, rest: rest, eff: eff };
    return cache.basket;
  }

  function flags(l) {
    var f = [], fc = l.sug.forecast;
    if (fc.rising) f.push(chip('Demand up ' + pct(fc.trend), 'amber', 'Last 4 weeks vs 12-week average. Using the last 4 weeks.'));
    if (fc.falling) f.push(chip('Demand down ' + pct(fc.trend), 'amber', 'Last 4 weeks vs 12-week average. Check before cutting the order.'));
    if (l.p.needs_fridge === 'yes') f.push(chip('Fridge', 'blue'));
    if (l.reserved) f.push(chip(l.reserved + ' held for customer', 'purple'));
    if (l.nb) f.push(chip('From paper', 'teal'));
    if (l.edited) f.push(chip('Edited', 'grey'));
    if (l.swapOut) f.push(chip(l.swapOut.packs + ' swapped to ' + shortName(l.swapOut.to), 'purple'));
    if (l.swapIn) f.push(chip('+' + l.swapIn.conv + ' replacing ' + shortName(l.swapIn.from), 'purple'));
    if (l.sug.stock.atRisk) f.push(chip(l.sug.stock.atRisk + ' may expire unsold', 'red'));
    var short = l.sug.stock.batches.filter(function (b) { return b.dte < 60; })[0];
    if (short) f.push(chip(short.qty + ' expire ' + eng.dayLabel(short.expiry).slice(4), 'amber', 'Sell this batch first'));
    if (l.pid === 'P001') f.push(chip('Listed twice in stock', 'grey', 'The two listings are the same product. Their offers are compared together.'));
    if (!l.hasOffer) f.push(chip('No supplier sells it', 'red'));
    return f.join(' ');
  }

  function why(l) {
    var fc = l.sug.forecast, st = l.sug.stock, s = l.sug;
    if (fc.noData) return 'No sales in the last 12 weeks.';
    var t = 'Sells ' + num(fc.weekly, 1) + '/week';
    t += fc.basis === '4w' ? ' (last 4 weeks; 12-week average was ' + num(fc.avg12, 1) + ')' : ' (12-week average)';
    t += '. ' + (st.usable - l.reserved) + ' usable on hand' + (isFinite(s.daysLeft) ? ' ≈ ' + num(s.daysLeft, 1) + ' days' : '');
    if (s.inbound) t += ', ' + s.inbound + ' arriving ' + eng.dayLabel(s.inboundList[0].date);
    t += '. Order up to ' + S.settings.coverDays + ' days (' + s.target + ' packs)';
    t += l.sug.qty > 0 ? ' → ' + l.sug.qty + '.' : ' → nothing needed.';
    if (l.nb && l.nb.mode === 'max' && l.nb.qty > l.sug.qty) t += ' Paper list asks for ' + l.nb.qty + '.';
    if (l.nb && l.nb.mode === 'add') t += ' Plus ' + l.nb.qty + ' from the paper list.';
    if (l.reserved) t += ' ' + l.reserved + ' on hand held for tomorrow’s customer.';
    return t;
  }

  function basis(l) {
    var fc = l.sug.forecast, t = fc.noData ? 'No sales' : fc.basis === '4w' ? 'Last 4 wks' : '12-wk avg';
    if (l.nb && l.nb.mode === 'max' && l.nb.qty > l.sug.qty) t += ' · paper ' + l.nb.qty;
    if (l.nb && l.nb.mode === 'add') t += ' · +' + l.nb.qty + ' paper';
    if (l.reserved) t += ' · ' + l.reserved + ' held';
    return '<span class="basis">' + t + '</span> ' + tip(why(l));
  }
  // Why a product is not in tonight's basket: a headline and the arithmetic behind it, from the same numbers the row shows.
  function restReason(l) {
    var fc = l.sug.forecast, st = l.sug.stock, sg = l.sug, cover = S.settings.coverDays, inb = sg.inbound;
    var paper = '';
    if (l.nb) paper = l.nb.item.kind === 'noqty' ? ' On the paper list without a quantity.' : l.nb.item.qty ? ' The paper list asked for ' + l.nb.item.qty + '.' : ' On the paper list.';
    var codeine = /codeine/i.test(l.p.active_ingredient || '');
    if (S.removed[l.pid]) return { h: 'Removed by you', t: l.auto ? 'Smart Order suggested ' + l.auto + ' (' + (sg.stock.usable - l.reserved) + ' on hand ≈ ' + num(sg.daysLeft, 1) + ' days).' : 'Not needed for the next ' + cover + ' days anyway.' };
    if (!l.hasOffer) return { h: 'No supplier offers it today', t: (fc.noData ? 'None in stock and no sales in the last 12 weeks.' : st.onHand + ' on hand.') + paper + (codeine ? ' It contains codeine, so it may need a controlled-drug order.' : '') + (l.nb ? ' It stays on the follow-up list: ask your distributor’s salesman.' : '') };
    if (fc.noData) return { h: 'No sales in 12 weeks', t: st.onHand + ' on hand and nothing sold, so nothing to replace.' + paper };
    var usable = st.usable - l.reserved, have = usable + inb, days = have / fc.daily, w = num(fc.weekly, 1);
    var exp = function (iso) { var q = iso.split('-'); return +q[2] + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+q[1] - 1] + ' ' + q[0]; };
    var t = (st.atRisk ? st.onHand + ' on hand, but ' + st.atRisk + ' may expire before they sell (exp. ' + exp(st.batches[0].expiry) + '). The ' + usable + ' that will sell' : usable + ' on hand') +
      (inb ? ' + ' + inb + ' already ordered from ' + sname(sg.inboundList[0].sid) + ', due ' + eng.dayLabel(sg.inboundList[0].date) : '') +
      (inb ? ' = ' + have + ' packs ≈ ' : st.atRisk ? ' last ≈ ' : ' = ') + num(days, 1) + ' days at ' + w + '/week. Needs ' + cover + ' days (' + sg.target + ' packs).';
    var h = inb ? 'Covered by an order already on its way' : st.atRisk ? 'Overstocked' : 'Enough stock';
    if (fc.falling) {
      var old = have / (fc.avg12 / 7);
      h = 'Sales dropped, still covered';
      t = 'Sales fell to ' + w + '/week (12-week average ' + num(fc.avg12, 1) + '). ' + t + (old >= cover ? ' Even at the old rate it lasts ' + num(old, 1) + ' days.' : ' At the old rate it would last only ' + num(old, 1) + ' days: check before relying on the drop.');
    } else if (fc.rising) t += ' Uses the last 4 weeks (' + w + '/week), which are higher than the 12-week average.';
    if (inb && sg.inboundList[0].day > sg.daysLeft) {
      var soonest = Math.min.apply(null, (eng.offers[l.pid] || []).map(function (o) { return eng.etaDays(o.sid); }).concat([99]));
      t += ' The ' + usable + ' on hand last about ' + num(sg.daysLeft, 1) + ' days, so it may run out shortly before the delivery' + (soonest >= sg.inboundList[0].day ? '; a new order tonight would not arrive any sooner.' : '.');
    }
    return { h: h, t: t + paper };
  }
  function restCell(l) { var r = restReason(l); return '<b class="rh">' + esc(r.h) + '</b><div class="rt">' + esc(r.t) + '</div>'; }

  // ---------- plan ----------
  var MODES = {
    recommended: { label: 'Recommended', opts: {}, desc: 'Lowest cost with late and cancelled deliveries priced in.' },
    paper: { label: 'Lowest price on paper', opts: { riskPricing: false, handling: 0 }, desc: 'Prices and fees only. Ignores reliability.' },
    fewest: { label: 'Fewest deliveries', opts: { fewest: true }, desc: 'Same coverage, fewest suppliers.' },
    nodelta: { label: 'Without Delta', opts: function () { return { excluded: (S.settings.excludedSuppliers || []).concat(['S2']) }; }, desc: 'Skips Delta (31% of lines cancelled). Pays a little more, mostly on credit.' }
  };
  function modeOpts(m) { var o = MODES[m].opts; return typeof o === 'function' ? o() : o; }
  // Paid at the door: suppliers whose chosen payment is cash or wallet. Credit is paid later.
  function cashOnDelivery(p) { return p.orders.reduce(function (a, o) { return a + (/credit/.test(payFor(o.sid)) ? 0 : o.total); }, 0); }
  function deltaShare(p) {
    var goods = p.orders.filter(function (o) { return o.sid === 'S2'; }).reduce(function (a, o) { return a + o.goods; }, 0);
    return Math.round(goods / Math.max(1, p.cash) * 100) + '%';
  }
  // How much Delta's share depends on the lost-sale guess: re-plan the same basket at 20% and 60%.
  function deltaSensitivity() {
    if (cache.sens) return cache.sens;
    var lines = planLines(), out = {};
    var opts = Object.assign({}, modeOpts(S.mode), { forced: S.forced });
    [20, 60].forEach(function (x) { var e = new Engine(DATA, Object.assign({}, S.settings, { lostSalePct: x })); out[x] = deltaShare(e.plan(lines, opts)); });
    cache.sens = out; return out;
  }
  function orderableLines(b) { return b.lines.filter(function (l) { return l.qty > 0; }); }
  function planLines() { return orderableLines(basket()).map(function (l) { return { pid: l.pid, qty: l.qty, reserved: l.reserved }; }); }
  function reviewTotalNote(b, p) { return p.orders.length + ' suppliers · ' + orderableLines(b).length + ' products · incl. delivery'; }
  function planFor(mode, withForced) {
    var k = 'plan:' + mode + (withForced ? JSON.stringify(S.forced) : '');
    if (!cache[k]) cache[k] = eng.plan(planLines(), Object.assign({}, modeOpts(mode), { forced: withForced ? S.forced : {} }));
    return cache[k];
  }
  function currentPlan() { return planFor(S.mode, true); }
  function planKey(p) { return JSON.stringify(p.orders.map(function (o) { return [o.sid, o.lines.map(function (l) { return l.pid + 'x' + l.qty; })]; })); }

  function payOptions(sid) {
    return eng.suppliers[sid].payment_terms.split(/,| or /).map(function (x) { return x.trim(); }).filter(Boolean)
      .map(function (x) { return x.replace(/ only$/, ''); });
  }
  function payFor(sid) {
    if (S.payment[sid]) return S.payment[sid];
    var o = payOptions(sid), credit = o.filter(function (x) { return /credit/.test(x); })[0];
    return credit || o[0];
  }

  // ---------- render ----------
  var root = document.getElementById('app');
  function render() {
    save();
    var b = basket(), p = currentPlan(), me = PEOPLE[S.role];
    var packs = b.lines.reduce(function (a, l) { return a + l.qty; }, 0);
    var html = '';
    html += topnav(me);
    if (watching()) {
      html += watchScreen(b, p) + '<div id="modal"></div><div id="toast"></div>';
      root.innerHTML = html;
      return;
    }
    if (reviewing()) {
      html += reviewScreen(b, p) + reviewFooter(p) + '<div id="modal"></div><div id="toast"></div>';
      root.innerHTML = html;
      return;
    }
    html += '<main class="page">';
    html += '<div class="crumbs">Inventory <span>/</span> Smart Order</div>';
    html += '<div class="titlebar"><div><h1>Smart Order ' + statusChip() + '</h1></div>' +
      (S.takenOver && S.role === 'assistant' && S.status === 'draft' ? '' : '<div class="actions"><button class="btn outline" data-act="assumptions">Assumptions</button><button class="btn ghost" data-act="reset">Start over</button></div>' +
        '<details class="more"><summary aria-label="More actions"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg></summary>' +
        '<div class="moremenu"><button data-act="assumptions">Assumptions</button><button data-act="reset">Start over</button></div></details>') + '</div>';
    html += banner();
    if (S.status !== 'draft') html += stepCard();
    var followupCount = followups().length;
    html += '<div class="kpis">' +
      kpi('Products to order', orderableLines(b).length, packs + ' packs') +
      kpi('Plan total', egp(p.cash), MODES[S.mode].label + ' · incl. delivery') +
      kpi('Expected arrival', p.latestEta ? eng.dayLabel(p.latestEta) : '—', 'Last delivery') +
      kpi('Not covered', p.uncoveredPacks + ' packs', followupCount ? followupCount + ' to follow up' : 'Nothing to follow up', p.uncoveredPacks || followupCount ? 'coverage warn' : 'coverage') +
      '</div>';
    html += tabs();
    html += '<section class="tabbody">';
    if (S.tab === 'basket') html += basketTab(b);
    if (S.tab === 'plan') html += planTab(b, p);
    if (S.tab === 'orders') html += ordersTab();
    html += '</section></main>';
    html += footer(b, p, packs);
    html += '<div id="modal"></div><div id="toast"></div>';
    root.innerHTML = html;
    if (S.paper && S.paper.open) paperModal();
    else if (S.adding) addModal();
  }

  // ---------- Dr. Mona's review (after Karim sends the order) ----------
  // Light, phone-first: what she is committing to, then only what needs her judgment. Approve & place, or Edit.
  // ---------- Dr. Mona while Karim is still preparing ----------
  // Her job is different from Karim's: a status card, the few things that can't wait, and a way to take over.
  function watching() { return S.role === 'mona' && S.status === 'draft' && !S.takenOver; }
  function headsUp(b, p) {
    var holds = b.lines.concat(b.rest).filter(function (l) { return l.reserved; }).map(function (l) {
      return { tone: 'purple', title: 'Holding ' + l.reserved + ' ' + shortName(l.pid) + ' for a customer', text: 'From the paper list. ' + (l.qty ? 'Karim is ordering ' + l.qty + ' more.' : 'Not on the order yet.') };
    });
    var low = b.lines.filter(function (l) { return !l.reserved && isFinite(l.sug.daysLeft) && l.sug.daysLeft <= 2; })
      .sort(function (a, c) { return a.sug.daysLeft - c.sug.daysLeft; })
      .map(function (l) {
        var d = l.sug.daysLeft;
        return { tone: d < 1 ? 'red' : 'amber', title: l.p.name + ': ' + (d < 0.5 ? 'out of stock' : 'about ' + num(d, 1) + ' days left'),
          text: l.sug.stock.onHand + ' on hand, sells ' + num(l.sug.forecast.weekly, 1) + ' a week. ' + (l.qty ? 'Karim’s basket has ' + l.qty + '.' : 'Not in Karim’s basket.') };
      });
    var top = low.slice(0, holds.length ? 2 : 3).concat(holds.slice(0, 1));
    return { items: top, more: low.length + holds.length - top.length };
  }
  // Order progress, shown to Dr. Mona from drafting to placed (and to Karim once he has sent it).
  function stepper() {
    var merged = !!(S.notebook && S.notebook.merged), st = S.status;
    var labels = ['Basket drafted', merged ? 'Paper list added' : st === 'draft' ? 'Paper list' : 'No paper list', S.role === 'mona' ? 'Sent to you' : 'Sent to Dr. Mona', 'Orders placed'];
    var state = st === 'draft' ? ['done', merged ? 'done' : 'cur', merged ? 'cur' : '', '']
      : st === 'awaiting' ? ['done', merged ? 'done' : 'skip', 'cur', '']
      : ['done', merged ? 'done' : 'skip', 'done', 'done'];
    return '<ol class="wsteps">' + labels.map(function (l, i) {
      var c = state[i];
      return '<li class="' + c + '"><i>' + (c === 'done' ? '✓' : c === 'skip' ? '–' : i + 1) + '</i><span>' + l + '</span></li>';
    }).join('') + '</ol>';
  }
  function stepCard() { return '<div class="card rsteps">' + stepper() + '</div>'; }
  function watchScreen(b, p) {
    if (wide()) return watchDesk(b, p);
    var lines = b.lines.filter(function (l) { return l.qty > 0; }), packs = lines.reduce(function (a, l) { return a + l.qty; }, 0);
    var hu = headsUp(b, p), merged = !!S.notebook.merged;
    var h = '<main class="page review watch">';
    h += '<div class="crumbs">Inventory <span>/</span> Smart Order</div>';
    h += '<div class="rhead"><h1>Tonight’s order ' + chip('Karim is preparing', 'blue') + '</h1></div>';
    h += '<div class="card rsum wstatus"><div class="wlead"><span class="wav">' + PEOPLE.assistant.initials + '</span><div><b>Karim is preparing tonight’s order</b><div class="muted small">You’ll get a notification when he sends it for your approval.</div></div></div>' +
      stepper() + '' +
      '<div class="rgrid"><div><div class="kl">Lines ready</div><b>' + lines.length + '</b><div class="muted small">' + packs + ' packs</div></div>' +
      '<div><div class="kl">Running total</div><b>' + egp(p.cash) + '</b><div class="muted small">' + p.orders.length + ' suppliers so far</div></div>' +
      '<div><div class="kl">Paper list</div><b>' + (merged ? 'Added ' + esc(S.notebook.mergedAt) : 'Not added yet') + '</b></div>' +
      '<div><div class="kl">Goes out</div><b>Tonight</b></div></div></div>';
    h += '<div class="card"><h2>Can’t wait' + (hu.items.length ? ' <span class="count">' + hu.items.length + '</span>' : '') + '</h2>';
    h += hu.items.length ? '<ul class="eye">' + hu.items.map(function (x) { return '<li><i class="dot ' + x.tone + '"></i><div><b>' + esc(x.title) + '</b><div class="muted small">' + esc(x.text) + '</div></div></li>'; }).join('') + '</ul>' +
      (hu.more > 0 ? '<p class="muted small wmore">' + hu.more + ' more running low. Karim has them in the basket.</p>' : '')
      : '<p class="muted">Nothing runs out in the next 2 days.</p>';
    h += '</div>';
    h += '<div class="card wtake"><div><h2>Want to do it yourself?</h2><p class="muted small">Take over to edit the basket and place the orders yourself. Karim’s work so far is kept, and his screen becomes read-only.</p></div>' +
      '<button class="btn primary" data-act="takeover">Take over</button></div>';
    h += '</main>';
    return h;
  }
  function takeoverModal() {
    modal('Take over tonight’s order?', '<p class="lead">You’ll finish the basket and place the orders yourself.</p><ul class="wlist"><li>Karim’s edits and paper list are kept.</li><li>Karim sees that you took over. His screen becomes read-only.</li><li>You can hand it back to him any time before you place the orders.</li></ul>',
      '<button class="btn outline" data-act="close">Cancel</button><button class="btn primary" data-act="confirmtakeover">Take over</button>', { icon: 'M', cls: 'smalldlg' });
  }

  function reviewing() { return S.role === 'mona' && S.status === 'awaiting' && !S.monaEdit; }
  function needsEye(b, p) {
    function who(pid) { return (S.editedBy || {})[pid] === 'mona' ? 'You' : 'Karim'; }
    var out = [];   // {tone, title, text}
    b.lines.concat(b.rest).forEach(function (l) {
      if (l.edited && l.qty !== l.auto + l.adj) out.push({ tone: 'grey', title: who(l.pid) + ' changed ' + l.p.name, text: 'Ordering ' + l.qty + ' (Smart Order suggested ' + (l.auto + l.adj) + ').' });
    });
    Object.keys(S.removed || {}).forEach(function (pid) { var l = b.rest.filter(function (x) { return x.pid === pid; })[0]; if (l && l.auto) out.push({ tone: 'grey', title: who(pid) + ' removed ' + pname(pid), text: 'Smart Order suggested ' + l.auto + '.' }); });
    Object.keys(S.added || {}).forEach(function (pid) { var l = b.lines.filter(function (x) { return x.pid === pid; })[0]; if (l && !l.auto) out.push({ tone: 'grey', title: who(pid) + ' added ' + pname(pid), text: l.qty + ' packs. Not suggested from sales.' }); });
    b.lines.forEach(function (l) {
      if (l.swapOut) out.push({ tone: 'purple', title: 'Substitute: ' + l.swapOut.packs + ' ' + shortName(l.pid) + ' → ' + l.swapOut.conv + ' ' + shortName(l.swapOut.to), text: 'Same medicine, cheaper. Only for patients whose doctor allows it.' });
      if (l.reserved) out.push({ tone: 'purple', title: 'Holding ' + l.reserved + ' ' + shortName(l.pid) + ' for a customer', text: 'From the paper list: customer coming back tomorrow.' });
    });
    var fromPaper = b.lines.filter(function (l) { return l.nb && l.qty > 0; }).length;
    if (fromPaper) out.push({ tone: 'teal', title: fromPaper + ' lines from the paper list', text: 'Read from the notebook photo and checked by Karim.' });
    Object.keys(S.forced || {}).forEach(function (pid) { out.push({ tone: 'grey', title: pname(pid) + ' moved to ' + sname(S.forced[pid]), text: 'Karim chose this supplier over the recommended one.' }); });
    if (S.mode !== 'recommended') {
      var rec = planFor('recommended', false), d = p.cash - rec.cash;
      out.push({ tone: 'amber', title: 'Plan: ' + MODES[S.mode].label, text: (d >= 0 ? egp(d) + ' more' : egp(-d) + ' less') + ' than the recommended plan.' });
    }
    var dl = p.orders.filter(function (o) { return o.sid === 'S2'; })[0];
    if (dl) out.push({ tone: 'amber', title: egp0(dl.total) + ' with Delta (' + deltaShare(p) + ')', text: 'Cheapest, but cancels about 1 in 3 lines. Only lines with enough on the shelf to wait for a replacement.' });
    p.uncovered.forEach(function (u) { out.push({ tone: 'red', title: pname(u.pid) + ': ' + u.qty + ' packs short', text: 'Not enough offered today. Stays on the follow-up list.' }); });
    followups().forEach(function (f) { out.push({ tone: 'red', title: f.it.pid ? pname(f.it.pid) : 'Unreadable paper line', text: (function (t) { return t.charAt(0).toUpperCase() + t.slice(1); })(f.text.replace(/^[^:]*: /, '')) }); });
    return out;
  }
  function reviewScreen(b, p) {
    if (wide()) return reviewDesk(b, p);
    var etas = p.orders.map(function (o) { return o.eta; }).sort(), cod = cashOnDelivery(p);
    var range = dayRange(etas);
    var items = needsEye(b, p);
    var h = '<main class="page review">';
    h += '<div class="crumbs">Inventory <span>/</span> Smart Order</div>';
    h += '<div class="rhead"><h1>Tonight’s order ' + statusChip() + '</h1><div class="muted">From Karim at ' + esc(S.sentAt || '') + '</div></div>';
    h += stepCard();
    h += '<div class="card rsum"><div class="rtotal"><div class="kl">Total</div><div class="big">' + egp(p.cash) + '</div><div class="muted small">' + reviewTotalNote(b, p) + '</div></div>' +
      '<div class="rgrid"><div><div class="kl">Suppliers</div><b>' + p.orders.length + '</b></div>' +
      '<div><div class="kl">Deliveries</div><b class="delivery-range">' + range + '</b></div>' +
      '<div><div class="kl">Cash on delivery</div><b>' + egp0(cod) + '</b><div class="muted small">' + egp0(p.cash - cod) + ' on credit</div></div>' +
      '<div><div class="kl">Covered</div><b>' + (p.requestedPacks - p.uncoveredPacks) + ' of ' + p.requestedPacks + ' packs</b></div></div></div>';
    h += '<div class="card"><h2>Needs your eye' + (items.length ? ' <span class="count">' + items.length + '</span>' : '') + '</h2>';
    h += items.length ? eyeList(items) : '<p class="muted">Nothing unusual. Every line follows the suggestion.</p>';
    h += '</div>';
    h += '<details class="card rsup"' + (S.rsupOpen ? ' open' : '') + '><summary><b>' + p.orders.length + ' supplier orders</b><span class="muted small"> · ' + orderableLines(b).length + ' products</span></summary><div class="rorders">' +
      p.orders.map(function (o) {
        var n = o.lines.length;
        return '<details class="rord"' + ((S.rordOpen || {})[o.sid] ? ' open' : '') + ' data-sid="' + o.sid + '"><summary><div class="rom"><b>' + esc(sname(o.sid)) + '</b><div class="muted small">' + n + ' line' + (n === 1 ? '' : 's') + ' · ' + eng.dayLabel(o.eta) + ' · ' + esc(payFor(o.sid)) + '</div></div><b class="rot">' + egp(o.total) + '</b></summary>' +
          rlinesHtml(o) + '</details>';
      }).join('') + '</div></details>';
    h += '</main>';
    return h;
  }
  function reviewFooter(p) {
    return '<footer class="sticky review"><div class="fl"><span>' + p.orders.length + ' orders</span><b>' + egp(p.cash) + '</b></div><div class="fr">' +
      '<button class="btn outline" data-act="monaedit">Edit</button>' +
      '<button class="btn primary" data-act="confirmapprove" id="confirmapprove"' + (p.orders.length ? '' : ' disabled') + '>Approve &amp; place ' + p.orders.length + ' orders</button></div></footer>';
  }

  // ---------- Dr. Mona on a desktop/tablet browser ----------
  // Phones keep the single-column review above. Wider screens get the same layout language as the rest of
  // Smart Order: title bar, KPI tiles, the content in two columns, actions in the sticky footer.
  var WIDE = window.matchMedia ? window.matchMedia('(min-width: 721px)') : null;
  function wide() { return !WIDE || WIDE.matches; }
  if (WIDE) { var onWide = function () { if (S.role === 'mona' && (watching() || reviewing())) render(); }; if (WIDE.addEventListener) WIDE.addEventListener('change', onWide); else if (WIDE.addListener) WIDE.addListener(onWide); }
  function eyeList(items) {
    return '<ul class="eye">' + items.map(function (x) { return '<li><i class="dot ' + x.tone + '"></i><div><b>' + esc(x.title) + '</b><div class="muted small">' + esc(x.text) + '</div></div></li>'; }).join('') + '</ul>';
  }
  function rlinesHtml(o) {
    return '<ul class="rlines">' + o.lines.map(function (l) {
      return '<li><div class="rlm"><span>' + esc(pname(l.pid)) + '</span><div class="muted small">' + (l.free ? l.paid : l.qty) + ' × ' + egp(l.unitNet) + (l.free ? ' + ' + l.free + ' free = ' + l.qty + ' packs' : '') + '</div></div><span class="rlt">' + egp(l.total) + '</span></li>';
    }).join('') +
      '<li class="rsub"><span>Goods</span><span>' + egp(o.goods) + '</span></li><li class="rsub"><span>Delivery</span><span>' + (o.fee ? egp(o.fee) : 'Free') + '</span></li><li class="rsum2"><span>Order total</span><b>' + egp(o.total) + '</b></li></ul>';
  }
  function dayRange(etas) {
    if (!etas.length) return '—';
    var a = eng.dayLabel(etas[0]), z = eng.dayLabel(etas[etas.length - 1]);
    if (a === z) return a;
    var am = a.split(' '), zm = z.split(' ');
    return (am[2] && am[2] === zm[2] ? am[0] + ' ' + am[1] : a) + ' – ' + z;   // "Tue 24 – Wed 25 Nov"
  }
  function reviewDesk(b, p) {
    var etas = p.orders.map(function (o) { return o.eta; }).sort(), cod = cashOnDelivery(p);
    var items = needsEye(b, p), covered = p.requestedPacks - p.uncoveredPacks;
    var h = '<main class="page mdesk">';
    h += '<div class="crumbs">Inventory <span>/</span> Smart Order</div>';
    h += '<div class="titlebar"><div><h1>Tonight’s order ' + statusChip() + '</h1></div></div>';
    h += '<div class="strip hot"><b>Sent by Karim at ' + esc(S.sentAt || '') + '</b><span class="sep">·</span>Approve to place the orders, or edit first</div>';
    h += stepCard();
    h += '<div class="kpis">' +
      kpi('Total', egp(p.cash), reviewTotalNote(b, p)) +
      kpi('Deliveries', dayRange(etas), etas.length + ' deliveries over ' + etas.filter(function (e, i) { return etas.indexOf(e) === i; }).length + ' days') +
      kpi('Cash on delivery', egp0(cod), egp0(p.cash - cod) + ' on credit') +
      kpi('Covered', covered + ' of ' + p.requestedPacks, p.uncoveredPacks ? p.uncoveredPacks + ' packs short' : 'Every pack covered', p.uncoveredPacks ? 'warn' : '') +
      '</div>';
    h += '<div class="mcols"><section class="card msup"><div class="cardhead"><div><h2>Supplier orders</h2><p class="muted small">Open a supplier to see its lines.</p></div></div>' +
      '<div class="mrow mhd"><span>Supplier</span><span>Lines</span><span>Delivery</span><span>Payment</span><span class="r">Total</span><span></span></div>' +
      p.orders.map(function (o) {
        var n = o.lines.length;
        return '<details class="rord mord"' + ((S.rordOpen || {})[o.sid] ? ' open' : '') + ' data-sid="' + o.sid + '"><summary class="mrow"><b>' + esc(sname(o.sid)) + '</b><span>' + n + '</span><span>' + eng.dayLabel(o.eta) + '</span><span>' + esc(payFor(o.sid)) + '</span><b class="r rot">' + egp(o.total) + '</b></summary>' + rlinesHtml(o) + '</details>';
      }).join('') +
      '<div class="mrow mft"><b>' + p.orders.length + ' orders</b><span>' + p.lineCount + '</span><span></span><span></span><b class="r">' + egp(p.cash) + '</b><span></span></div></section>';
    h += '<aside class="mside"><section class="card"><h2>Needs your eye' + (items.length ? ' <span class="count">' + items.length + '</span>' : '') + '</h2>' +
      (items.length ? eyeList(items) : '<p class="muted">Nothing unusual. Every line follows the suggestion.</p>') + '</section></aside></div>';
    h += '</main>';
    return h;
  }
  function watchDesk(b, p) {
    var lines = b.lines.filter(function (l) { return l.qty > 0; }), packs = lines.reduce(function (a, l) { return a + l.qty; }, 0);
    var hu = headsUp(b, p), merged = !!S.notebook.merged;
    var h = '<main class="page mdesk watch">';
    h += '<div class="crumbs">Inventory <span>/</span> Smart Order</div>';
    h += '<div class="titlebar"><div><h1>Tonight’s order ' + chip('Karim is preparing', 'blue') + '</h1></div></div>';
    h += '<div class="card wstatus mstatus"><div class="wlead"><span class="wav">' + PEOPLE.assistant.initials + '</span><div><b>Karim is preparing tonight’s order</b><div class="muted small">You’ll get a notification when he sends it for your approval.</div></div></div>' +
      stepper() + '</div>';
    h += '<div class="kpis">' +
      kpi('Lines ready', lines.length, packs + ' packs') +
      kpi('Running total', egp(p.cash), p.orders.length + ' suppliers so far') +
      kpi('Paper list', merged ? 'Added' : 'Not added yet', merged ? 'At ' + esc(S.notebook.mergedAt) : 'Karim adds it before sending') +
      kpi('Goes out', 'Tonight', 'After you approve') +
      '</div>';
    h += '<div class="mcols"><section class="card"><h2>Can’t wait' + (hu.items.length ? ' <span class="count">' + hu.items.length + '</span>' : '') + '</h2>' +
      (hu.items.length ? eyeList(hu.items) + (hu.more > 0 ? '<p class="muted small wmore">' + hu.more + ' more running low. Karim has them in the basket.</p>' : '') : '<p class="muted">Nothing runs out in the next 2 days.</p>') + '</section>';
    h += '<aside class="mside"><section class="card mtake"><h2>Want to do it yourself?</h2><p class="muted small">Take over to edit the basket and place the orders yourself. Karim’s work so far is kept, and his screen becomes read-only.</p>' +
      '<button class="btn primary" data-act="takeover">Take over</button></section></aside></div>';
    h += '</main>';
    return h;
  }

  function topnav(me) {
    var items = ['Dashboard', 'Point of Sale', 'Inventory', 'Marketplace', 'Purchase', 'Seller P2P', 'Partners', 'Reports', 'Settings'];
    var drop = { Inventory: ['Inventory Overview', 'Smart Order'], Marketplace: ['Search Product on Marketplace', 'Marketplace Distributors', 'Marketplace Orders'] };
    return '<header class="topnav"><div class="brand"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M2 12h4l3-7 4 14 3-7h6" fill="none" stroke="#04BCA6" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><b>Pulse</b></div>' +
      '<nav>' + items.map(function (i) {
        var dd = drop[i] ? '<div class="dd">' + drop[i].map(function (x) { return '<a class="' + (x === 'Smart Order' ? 'on' : 'stub') + '">' + x + '</a>'; }).join('') + '</div>' : '';
        return '<div class="ni' + (i === 'Inventory' ? ' active' : '') + '"><a class="' + (i === 'Inventory' ? '' : 'stub') + '">' + i + (drop[i] || ['Point of Sale', 'Purchase', 'Seller P2P', 'Partners', 'Reports', 'Settings'].indexOf(i) >= 0 ? ' <small>▾</small>' : '') + '</a>' + dd + '</div>';
      }).join('') + '</nav>' +
      '<div class="right"><span class="wallet">EGP 0.00</span><span class="icon" title="Notifications">' + bell() + (S.status === 'awaiting' && S.role === 'mona' ? '<i class="dot"></i>' : '') + '</span>' +
      '<div class="avatar" data-act="rolemenu"><span class="av">' + me.initials + '</span><span class="who"><b>' + me.name + '</b><small>' + me.role + '</small></span><small>▾</small>' +
      '<div class="menu" id="rolemenu"><div class="mh">Viewing as</div>' +
      ['assistant', 'mona'].map(function (r) { return '<a data-act="role" data-role="' + r + '" class="' + (S.role === r ? 'on' : '') + '">' + PEOPLE[r].name + ' <small>' + PEOPLE[r].role + (r === 'mona' ? ', approves orders' : ', prepares orders') + '</small></a>'; }).join('') +
      (sync.canShare() ? '<button class="share-order" data-act="share-order">Copy link for Dr. Mona</button>' : '<div class="mh">Both roles share this browser.</div>') +
      '</div></div></div></header>';
  }
  async function copyOrderLink() {
    try {
      await Promise.all([navigator.clipboard.writeText(sync.link()), sync.flush()]);
      document.getElementById('rolemenu').classList.remove('open');
      toast('Order link copied for Dr. Mona.');
    } catch (e) {
      document.getElementById('rolemenu').classList.remove('open');
      modal('Link for Dr. Mona', '<p class="muted small">Open this on Dr. Mona’s phone. It shows this order, live.</p><input class="linkbox" readonly value="' + esc(sync.link()) + '" onfocus="this.select()">', '<button class="btn primary" data-act="close">Done</button>', { icon: '↗', cls: 'smalldlg', focus: '.linkbox' });
    }
  }
  function bell() { return '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>'; }
  function statusChip() {
    var m = { draft: ['Draft', 'grey'], awaiting: ['Awaiting approval', 'amber'], submitted: ['Submitted', 'green'] }[S.status];
    return chip(m[0], m[1]);
  }
  function banner() {
    var t = '<b>' + eng.dayLabel(S.settings.todayISO) + '</b>' + ' ' + guess(S.settings.weekday === 'Sun' ? 'The notebook says Saturday, but 22 Nov 2026 is a Sunday. The data agrees: sales weeks start on Sundays and Nile Med’s open orders are due Tue 24, a Nile Med delivery day. Delivery days follow Sunday. Change it in Assumptions.' : 'Using Saturday as the notebook says. On the calendar 22 Nov 2026 is a Sunday, so weekday names here are shifted. Change it in Assumptions.') + '<span class="sep">·</span>Orders go out tonight', r = '';
    if (S.status === 'draft' && S.role === 'assistant') r = S.takenOver ? '<b>Dr. Mona took over at ' + esc(S.takenOver.at) + '</b> \u00B7 view only' : '<span class="rq">Only Dr. Mona can approve</span>';
    if (S.status === 'draft' && S.role === 'mona') r = S.takenOver ? '<b>You took over from Karim at ' + esc(S.takenOver.at) + '</b> \u00B7 approve when ready' : '<span class="rq">Review and approve when ready</span>';
    if (S.status === 'awaiting' && S.role === 'mona') r = '<b>Editing Karim\u2019s order</b> \u00B7 approve when you\u2019re done';
    if (S.status === 'awaiting' && S.role === 'assistant') r = 'Sent to Dr. Mona at ' + esc(S.sentAt) + ' · still editable';
    if (S.status === 'submitted') r = 'Orders placed · read-only';
    return '<div class="strip' + ((S.status === 'awaiting' || S.takenOver) && S.status !== 'submitted' && S.role === 'mona' ? ' hot' : '') + '">' + t + (r ? '<span class="sep' + (r.indexOf('class="rq"') > 0 ? ' rq' : '') + '">·</span>' + r : '') + '</div>';
  }
  function kpi(label, val, note, tone) { return '<div class="kpi ' + (tone || '') + '"><div class="kl">' + label + '</div><div class="kv">' + val + '</div><div class="kn">' + note + '</div></div>'; }
  function tabs() {
    var t = [['basket', '1. Basket'], ['plan', '2. Supplier plan'], ['orders', '3. Orders']];
    return '<div class="tabs">' + t.map(function (x) {
      var dis = x[0] === 'orders' && !S.orders;
      var badge = '';
      return '<button class="tab' + (S.tab === x[0] ? ' on' : '') + '" data-act="tab" data-tab="' + x[0] + '"' + (dis ? ' disabled' : '') + '>' + x[1] + badge + '</button>';
    }).join('') + '</div>';
  }

  // ---------- basket tab ----------
  function basketTab(b) {
    var h = '';
    if (S.status === 'draft' && S.takenOver && S.role === 'assistant') h += '<div class="callout takeover"><span><b>Dr. Mona took over this order at ' + esc(S.takenOver.at) + '.</b> She’ll finish and place it. Your changes so far are kept.</span></div>';
    if (!locked()) {
      if (S.notebook.merged) { var fu = followups().length; h += '<div class="callout ok"><span>Paper list added at ' + esc(S.notebook.mergedAt) + (S.notebook.summary ? ': ' + esc(S.notebook.summary) : fu ? ' · ' + fu + ' to follow up' : '') + '</span><button class="btn sm ghost" data-act="paper">Review</button></div>'; }
    }
    h += '<div class="card"><div class="cardhead"><div><h2>Suggested basket</h2><p class="muted small">Most urgent first</p></div>' +
      (locked() ? '' : '<button class="btn primary" data-act="addopen">+ Add</button>') + '</div>';
    h += '<div class="tablewrap"><table class="grid basket"><thead><tr><th></th><th>Product</th><th class="n">On hand</th><th class="n">Coming</th><th class="n">Sells / week</th><th class="n">Days left</th><th class="n">Suggested</th><th class="n">Final qty</th><th>Basis</th><th></th></tr></thead><tbody>';
    b.lines.forEach(function (l) {
      var fc = l.sug.forecast, open = S.expanded[l.pid];
      var days = isFinite(l.sug.daysLeft) ? num(l.sug.daysLeft, 1) : '—';
      h += '<tr class="' + (l.sug.daysLeft < 2 ? 'urgent' : '') + '">' +
        '<td><button class="chev' + (open ? ' open' : '') + '" data-act="expand" data-pid="' + l.pid + '" aria-label="Details">›</button></td>' +
        '<td data-l="Product"><b>' + esc(l.p.name) + '</b><div class="flags">' + l.flags + '</div></td>' +
        '<td class="n" data-l="On hand">' + l.sug.stock.onHand + '</td>' +
        '<td class="n" data-l="Coming">' + (l.sug.inbound || '—') + '</td>' +
        '<td class="n" data-l="Sells / week">' + num(fc.weekly, 1) + (fc.basis === '4w' ? ' <span class="trend ' + (fc.trend > 0 ? 'up' : 'down') + '">' + (fc.trend > 0 ? '▲' : '▼') + '</span>' : '') + '</td>' +
        '<td class="n" data-l="Days left"><span class="days ' + (l.sug.daysLeft < 2 ? 'red' : l.sug.daysLeft < 4 ? 'amber' : '') + '">' + days + '</span></td>' +
        '<td class="n" data-l="Suggested">' + l.auto + '</td>' +
        '<td class="n" data-l="Final qty">' + qtyInput(l) + '</td>' +
        '<td class="why" data-l="Basis">' + basis(l) + subNote(l) + '</td>' +
        '<td>' + (locked() ? '' : '<button class="x" data-act="remove" data-pid="' + l.pid + '" title="Remove from basket">×</button>') + '</td></tr>';
      if (open) h += '<tr class="detail"><td></td><td colspan="9">' + detail(l) + '</td></tr>';
    });
    h += '</tbody></table></div></div>';
    // Products not ordered
    var notes = b.rest.filter(function (l) { return l.sug.stock.atRisk || l.sug.forecast.falling || l.nb || S.removed[l.pid] || l.sug.forecast.noData || !l.hasOffer || (l.sug.inbound && l.sug.daysLeft < S.settings.coverDays); });
    var list = S.showAll ? b.rest : notes;
    h += '<div class="card"><div class="cardhead"><div><h2>Not ordering tonight</h2><p class="muted small">' + b.rest.length + ' products, each with the reason' + (S.showAll || notes.length === b.rest.length ? '' : ' · showing the ' + notes.length + ' worth a look') + '</p></div>' +
      (notes.length === b.rest.length ? '' : '<button class="btn sm ghost" data-act="showall">' + (S.showAll ? 'Only worth a look' : 'Show all ' + b.rest.length) + '</button>') + '</div>';
    h += '<div class="tablewrap"><table class="grid compact rest"><thead><tr><th>Product</th><th class="n">On hand</th><th class="n">Coming</th><th class="n">Sells / week</th><th class="n">Days left</th><th>Why not ordered</th><th></th></tr></thead><tbody>' +
      list.map(function (l) {
        var sg = l.sug;
        return '<tr><td data-l="Product"><b>' + esc(l.p.name) + '</b><div class="flags">' + l.flags + '</div></td><td class="n" data-l="On hand">' + sg.stock.onHand + '</td><td class="n" data-l="Coming">' + (sg.inbound ? sg.inbound + '<div class="small muted">' + esc(eng.dayLabel(sg.inboundList[0].date).slice(0, 3)) + '</div>' : '—') + '</td><td class="n" data-l="Sells / week">' + num(sg.forecast.weekly, 1) + '</td><td class="n" data-l="Days left">' + (isFinite(sg.daysLeft) ? num(sg.daysLeft, 1) : '—') + '</td><td class="why reason" data-l="Why">' + restCell(l) + '</td><td>' +
          (locked() || !l.hasOffer ? '' : '<button class="btn sm outline" data-act="readd" data-pid="' + l.pid + '">Add</button>') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
    return h;
  }
  function qtyInput(l) {
    if (locked()) return '<b>' + l.qty + '</b>';
    return '<div class="qty"><button data-act="dec" data-pid="' + l.pid + '">−</button><input type="number" min="0" value="' + l.qty + '" data-act="qty" data-pid="' + l.pid + '" aria-label="Final quantity for ' + esc(l.p.name) + '"><button data-act="inc" data-pid="' + l.pid + '">+</button></div>' +
      (l.edited ? '<a class="reset" data-act="undoedit" data-pid="' + l.pid + '">reset</a>' : '');
  }
  function subNote(l) {
    var subs = eng.substitutes(l.pid);
    if (!subs.length || (!l.qty && !l.swapOut) || l.swapIn) return '';
    var to = subs[0], a = eng.bestNet(l.pid), b = eng.bestNet(to);
    if (a == null || b == null) return '';
    var perTabA = a / units(l.pid), perTabB = b / units(to);
    if (!l.swapOut && perTabB >= perTabA) return '';   // only suggest substitutes that cost less
    var t = l.swapOut ? '<b>' + l.swapOut.packs + ' of ' + (l.swapOut.packs + l.qty) + ' swapped to ' + esc(pname(to)) + '</b> (' + l.swapOut.conv + ' pack' + (l.swapOut.conv === 1 ? '' : 's') + ').' :
      '<b>Substitute available:</b> ' + esc(pname(to)) + ', same ' + esc(eng.products[to].active_ingredient.toLowerCase()) + ' ' + esc(eng.products[to].strength) + '. ' +
      egp(perTabB) + ' vs ' + egp(perTabA) + ' a tablet' + (perTabB < perTabA ? ' (' + Math.round((1 - perTabB / perTabA) * 100) + '% cheaper)' : '') + '.';
    return '<div class="swap">' + t + (locked() ? '' : ' <button class="btn sm outline" data-act="swap" data-pid="' + l.pid + '" data-to="' + to + '">' + (l.swapOut ? 'Change' : 'Swap\u2026') + '</button>') + '</div>';
  }
  function detail(l) {
    var fc = l.sug.forecast, max = Math.max.apply(null, fc.weeks.concat([1]));
    var bars = '<div class="spark" title="Packs sold per week, last 12 weeks">' + fc.weeks.map(function (v, i) { return '<i style="height:' + Math.max(2, v / max * 40) + 'px" class="' + (i >= fc.weeks.length - 4 ? 'recent' : '') + '" title="' + v + '"></i>'; }).join('') + '</div>';
    var batches = l.sug.stock.batches.map(function (b) { return b.qty + ' packs, batch ' + esc(b.batch) + ', exp. ' + b.expiry + (b.atRisk ? ' (' + b.atRisk + ' may not sell in time)' : ''); }).join('<br>') || 'No stock';
    var offs = (eng.offers[l.pid] || []).slice().sort(function (a, b) { return a.net - b.net; });
    var sups = {}; offs.forEach(function (o) { sups[o.sid] = 1; });
    var offerNote = offs.length ? 'Cheapest today: ' + esc(sname(offs[0].sid)) + ' at ' + egp(offs[0].net) + ' a pack. ' + Object.keys(sups).length + ' supplier' + (Object.keys(sups).length > 1 ? 's' : '') + ' offer it.' +
      (l.qty > 0 ? '<div><button class="btn sm outline" data-act="compare" data-pid="' + l.pid + '">Compare offers in supplier plan</button></div>' : '') : 'No supplier offers it today.';
    return '<p class="whyfull">' + esc(why(l)) + '</p><div class="detailgrid"><div><div class="dl">Weekly sales (last 4 in teal)</div>' + bars + '<div class="muted">12-wk avg ' + num(fc.avg12, 1) + ' · last 4 wks ' + num(fc.avg4, 1) + ' · using ' + (fc.basis === '4w' ? 'last 4 weeks' : '12-week average') + '</div></div>' +
      '<div><div class="dl">Stock by batch</div>' + batches + (l.sug.inboundList.length ? '<div class="dl">Already ordered</div>' + l.sug.inboundList.map(function (o) { return o.qty + ' from ' + esc(sname(o.sid)) + ', due ' + eng.dayLabel(o.date) + ' (' + esc(o.status) + ')'; }).join('<br>') : '') + '</div>' +
      '<div class="offers"><div class="dl">Suppliers</div>' + offerNote + '</div></div>';
  }

  // ---------- add from paper (modal) ----------
  function nbResult(it, d, sug) {
    switch (d.v) {
      case 'max': return sug && sug.qty >= it.qty ? 'Already in the basket (' + sug.qty + ')' : 'Order ' + Math.max(it.qty || 0, sug ? sug.qty : 0);
      case 'add': return 'Order ' + ((sug ? sug.qty : 0) + it.qty) + ' (' + it.qty + ' on top of the suggestion)';
      case 'none': return it.kind === 'need' && sug && sug.inbound ? 'Not needed: ' + sug.inbound + ' already arriving ' + eng.dayLabel(sug.inboundList[0].date) : 'Not ordered';
      case 'reserve': return 'Hold ' + it.qty + ' on the shelf for the customer, order ' + (sug ? sug.qty : 0) + ' for everyone else';
      case 'ignore': return 'Skipped: crossed out';
      case 'followup': return 'On the follow-up list';
      case 'manual': return it.pid && it.qty ? 'Order ' + it.qty + ' of ' + pname(it.pid) : 'Pick the product and quantity below';
      case 'skip': return 'Skipped: not a product line';
    }
    return '';
  }
  function paperGroup(it) {
    if (it.kind === 'unreadable' || it.kind === 'noqty' || it.check) return 'ask';
    if (it.kind === 'unavailable') return 'cant';
    return 'ok';
  }
  function decisionFor(it, opts) {
    var d = S.notebook.decisions[it.id] || {};
    var v = opts.some(function (o) { return o.v === d.v; }) ? d.v : opts[0] ? opts[0].v : null;
    return Object.assign({}, d, { v: v });
  }
  function lineOptions(raw) {
    var it = eff(raw), sug = it.pid ? eng.suggestion(it.pid, it.kind === 'customer' ? it.qty || 0 : 0) : null;
    var opts = nbOptions(it, sug ? sug.qty : 0, sug);
    if (raw.src === 'extra' && it.kind === 'unreadable') opts = [{ v: 'manual', label: 'Order this product' }, { v: 'skip', label: 'Remove this line' }];
    return { it: it, sug: sug, opts: opts, d: decisionFor(raw, opts) };
  }
  function readerNote() {
    if (readerAvailable === undefined) return 'Checking photo reading…';
    return readerAvailable ? 'Read automatically (Arabic and English). Crossed-out lines are detected. Faint or smudged lines can be missed, so check the page and use “Add a line it missed”.' : noReaderMessage;
  }
  function paperModal() {
    save();
    var P = S.paper || {}, n = S.notebook, h = '', actions = '';
    if (P.step === 'upload') {
      h += '<label class="drop"><input type="file" accept="image/*" capture="environment" data-act="upload" hidden>' +
        '<div class="dropicon">' + camera() + '</div><b>Take a photo or upload your shortage list</b><div class="muted small">Handwritten Arabic or English. One page at a time. Every line is matched to a product and you confirm it before it joins the basket.</div></label>';
      if (readerAvailable === undefined) REC.hasLocalReader().then(function (available) {
        readerAvailable = available;
        var note = document.getElementById('reader-note'); if (note) note.textContent = readerNote();
      });
      h += '<p class="muted small" id="reader-note" aria-live="polite">' + esc(readerNote()) + '</p>';
      if (P.error && (readerAvailable !== false || P.error !== 'Photo reading isn’t set up here yet.')) h += '<div class="warnline">' + esc(P.error) + '</div>';
      h += '<h3 class="gh">Previously uploaded</h3>' + recentPages().map(function (pg) {
        return '<div class="sample"><img src="' + pg.image + '" alt="Shortage list, ' + esc(pg.at) + '"><div><b>Shortage list · ' + esc(pg.at) + '</b><div class="muted small">' + pg.lines.length + ' line' + (pg.lines.length === 1 ? '' : 's') + ' read' + '</div><button class="btn primary sm" data-act="userecent" data-id="' + esc(pg.id) + '">Use this page</button></div></div>';
      }).join('') +
        '<div class="sample"><img src="shortage_notebook.png" alt="Shortage notebook, ' + esc(eng.dayLabel(S.settings.todayISO)) + '"><div><b>Shortage notebook · ' + esc(eng.dayLabel(S.settings.todayISO)) + '</b><div class="muted small">' + NB.lines.length + ' lines, read and checked</div><button class="btn primary sm" data-act="readnb">Use this page</button></div></div>';
      actions = '<button class="btn outline" data-act="closepaper">Cancel</button>';
    } else if (P.step === 'reading') {
      h += '<div class="reading"><span class="spin"></span> Reading the page<span id="readprog">' + (P.note ? ' · ' + esc(P.note) : '…') + '</span></div>';
    } else {
      var lines = pageLines(), groups = { ok: [], ask: [], cant: [] };
      lines.forEach(function (raw) { var x = lineOptions(raw); if (x.d.v === 'skip' && raw.src === 'extra') return; groups[paperGroup(Object.assign({}, x.it, { check: raw.check && !(S.notebook.decisions[raw.id] || {}).pid }))].push(raw); });
      var ask = groups.ask.length, total = groups.ok.length + ask + groups.cant.length;
      if (n.source === 'upload') h += '<div class="upimg"><img src="' + esc(n.image) + '" alt="Your photo"><div class="small muted">Check each line against your handwriting. Lines it couldn’t match are under <b>Needs you</b>.</div></div>';
      if (P.matchedSample) h += '<p class="muted small">This page was read before, so its checked reading is used.</p>';
      h += '<p class="lead">Found <b>' + total + ' line' + (total === 1 ? '' : 's') + '</b>. ' + groups.ok.length + ' matched' + (ask ? ', <b>' + ask + ' need you</b>' : '') + (groups.cant.length ? ' and ' + groups.cant.length + ' can’t be ordered here' : '') + '.</p>';
      if (ask) h += '<h3 class="gh">Needs you</h3>' + groups.ask.map(paperRow).join('');
      if (groups.ok.length) h += '<h3 class="gh">Matched</h3>' + groups.ok.map(paperRow).join('');
      if (groups.cant.length) h += '<h3 class="gh">Can’t be ordered here</h3>' + groups.cant.map(paperRow).join('');
      h += '<button class="btn sm outline" data-act="nbaddline">+ Add a line it missed</button>';
      if (n.source !== 'upload') h += '<p class="muted small">The handwriting on this page was read and checked when it was uploaded; matching to products uses today’s stock and offers.</p>';
      actions = '<button class="btn ghost" data-act="rescan">Use a different photo</button><button class="btn primary" data-act="mergenb"' + (locked() ? ' disabled' : '') + '>' + (n.merged ? 'Update basket' : 'Add to basket') + '</button>';
    }
    modal('Add from paper', h, actions);
    var dlg = document.querySelector('.dialog'); if (dlg) dlg.classList.add('paper');
  }
  function paperRow(raw) {
    var x = lineOptions(raw), it = x.it, sug = x.sug, opts = x.opts, d = x.d;
    var picked = !!(S.notebook.decisions[raw.id] || {}).pid;
    var flag = raw.kind === 'unreadable' && !picked ? chip('Unclear', 'red') : raw.check && !picked ? chip('Check the match', 'amber', 'Best guess ' + Math.round(raw.conf * 100) + '% similar') : '';
    var title = it.pid ? esc(pname(it.pid)) : raw.src === 'extra' ? 'New line' : 'Can’t match this line';
    var sel = opts.length > 1 ? '<select data-act="nbdecide" data-id="' + esc(raw.id) + '"' + (locked() ? ' disabled' : '') + '>' + opts.map(function (o) { return '<option value="' + o.v + '"' + (o.v === d.v ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') + '</select>' : '';
    var showPick = raw.src === 'upload' || raw.src === 'extra' || raw.check || (raw.kind === 'unreadable' && (d.v === 'manual' || picked));
    var showQty = raw.src === 'upload' || raw.src === 'extra' || d.v === 'manual';
    var readAs = raw.src === 'sample' && raw.kind === 'unreadable' ? esc(raw.read) : raw.raw ? 'Read as: <span dir="auto">' + esc(raw.raw) + '</span>' + (raw.read && raw.read !== raw.raw ? ' · ' + esc(raw.read) : '') : (raw.read ? esc(raw.read) : '');
    return '<div class="prow' + (it.kind === 'crossed' ? ' crossed' : '') + '">' + crop(raw) +
      '<div class="pmain"><div class="pt"><b>' + title + '</b>' + (it.qty != null ? ' <span class="pq">× ' + esc(it.qty) + '</span>' : ' <span class="pq">no quantity</span>') + (flag ? ' ' + flag : '') + '</div>' +
      (readAs ? '<div class="small muted">' + readAs + '</div>' : '') +
      '<div class="presult">' + esc(nbResult(it, d, sug)) + '</div>' +
      '<div class="small muted">' + esc(nbContext(it, null, sug)) + '</div>' +
      '<div class="pctl">' + sel + (showPick || showQty ? mapPick(raw, it, showPick, showQty) : '') + '</div></div></div>';
  }
  function camera() { return '<svg viewBox="0 0 24 24" width="28" height="28"><path d="M4 8h3l2-3h6l2 3h3v11H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>'; }
  function openPaper(step) { S.paper = { open: true, step: step || (S.notebook.read ? 'review' : 'upload') }; paperModal(); }

  function crop(it) {
    if (it.top == null || it.h == null) return '<div class="crop none"></div>';
    var W = 190, hgt, top, iw, ih, left, src;
    if (it.src === 'sample') { iw = W * 2.05; ih = iw * 1200 / 900; left = 0.355 * iw; src = 'shortage_notebook.png'; }
    else if (it.left != null && it.w) {   // zoom to the line the reader found
      iw = Math.min(W * 4, W / ((it.w + 4) / 100)); ih = iw * (S.notebook.aspect || 1.3); left = Math.max(0, it.left - 2) / 100 * iw; src = S.notebook.image;
      hgt = Math.min(60, Math.max(18, (it.h + 1.5) / 100 * ih)); top = Math.max(0, it.top - 0.75) / 100 * ih;
      return '<div class="crop" style="width:' + W + 'px;height:' + Math.round(hgt) + 'px"><img src="' + esc(src) + '" alt="" style="width:' + Math.round(iw) + 'px;top:-' + Math.round(top) + 'px;left:-' + Math.round(left) + 'px"></div>';
    }
    else { iw = W; ih = iw * (S.notebook.aspect || 1.3); left = 0; src = S.notebook.image; }   // whole line width: Arabic runs right to left
    hgt = Math.max(18, (it.h + 1) / 100 * ih); top = Math.max(0, it.top - 0.5) / 100 * ih;
    return '<div class="crop" style="width:' + W + 'px;height:' + Math.round(hgt) + 'px"><img src="' + esc(src) + '" alt="" style="width:' + Math.round(iw) + 'px;top:-' + Math.round(top) + 'px;left:-' + Math.round(left) + 'px"></div>';
  }
  function nbContext(it, line, sug) {
    if (it.kind === 'unreadable') return it.src === 'extra' ? 'Pick the product and how many.' : 'Pick the product only if you know it, or keep it on the follow-up list.';
    if (it.kind === 'unavailable') return 'No supplier offers it today.' + (it.pid === 'P025' ? ' No sales or stock either. Contains codeine: may need a controlled-drug order.' : '');
    if (!sug) return '';
    var st = sug.stock, t = st.onHand + ' on hand';
    if (sug.inbound) t += ', ' + sug.inbound + ' arriving ' + eng.dayLabel(sug.inboundList[0].date);
    t += ', sells ' + num(sug.forecast.weekly, 1) + '/week. Suggested ' + sug.qty + '.';
    if (it.kind === 'customer') t += ' The ' + st.onHand + ' on hand can be held for the customer; only ' + (eng.offers[it.pid] || []).reduce(function (a, o) { return a + o.avail; }, 0) + ' packs are offered anywhere today.';
    if (it.kind === 'noqty' && sug.forecast.weekly) t += ' About ' + num(st.onHand / sug.forecast.weekly, 0) + ' weeks of stock; ' + st.atRisk + ' may expire unsold.';
    if (it.kind === 'crossed') t += ' Crossed out, but sales say it runs out in ~' + num(sug.daysLeft, 0) + ' days, so the suggestion stays.';
    if (eng.products[it.pid] && eng.products[it.pid].needs_fridge === 'yes') t += ' Fridge item: someone must receive it.';
    if (it.hint) t += ' ' + it.hint;
    return t;
  }
  // Product and quantity controls. Best matches from the reader come first, then the whole catalogue.
  function mapPick(raw, it, showPick, showQty) {
    var h = '<div class="manual">';
    if (showPick) {
      var cands = (raw.cands || []).filter(function (c) { return c.score >= 0.3; }), seen = {};
      var top = cands.map(function (c) { seen[c.pid] = 1; return '<option value="' + esc(c.pid) + '"' + (it.pid === c.pid ? ' selected' : '') + '>' + esc(pname(c.pid)) + ' (' + Math.round(c.score * 100) + '% match)</option>'; }).join('');
      var rest = eng.catalogue().filter(function (pid) { return !seen[pid]; }).map(function (pid) { return '<option value="' + pid + '"' + (it.pid === pid ? ' selected' : '') + '>' + esc(pname(pid)) + '</option>'; }).join('');
      h += '<select data-act="nbpid" data-id="' + esc(raw.id) + '" aria-label="Product"><option value="">Choose product…</option>' + (top ? '<optgroup label="Best matches">' + top + '</optgroup><optgroup label="All products">' + rest + '</optgroup>' : rest) + '</select>';
    }
    if (showQty) h += '<input type="number" min="0" placeholder="Qty" value="' + esc(it.qty != null ? it.qty : '') + '" data-act="nbqty" data-id="' + esc(raw.id) + '" aria-label="Quantity">';
    return h + '</div>';
  }

  // Merge the reviewed page into the basket and say what it changed.
  function mergePage() {
    var before = currentPlan().cash, dec = {}, c = { covered: 0, raised: 0, held: 0, follow: 0, skipped: 0, notOrdered: 0 };
    pageLines().forEach(function (raw) {
      var x = lineOptions(raw), d = x.d, it = x.it, sug = x.sug;
      if (d.v === 'manual' && !(+it.qty > 0 && it.pid)) d.v = raw.src === 'extra' ? 'skip' : it.kind === 'unreadable' ? 'followup' : 'none';
      dec[raw.id] = d;
      if (d.v === 'max') { if (sug && sug.qty >= it.qty) c.covered++; else c.raised++; }
      else if (d.v === 'add' || d.v === 'manual') c.raised++;
      else if (d.v === 'reserve') c.held++;
      else if (d.v === 'followup') c.follow++;
      else if (d.v === 'ignore' || d.v === 'skip') { if (raw.src !== 'extra') c.skipped++; }
      else if (d.v === 'none') c.notOrdered++;
    });
    S.notebook.merged = dec; S.notebook.mergedAt = now();
    cache = {};
    var after = currentPlan().cash, diff = after - before, parts = [];
    if (c.covered) parts.push(c.covered + ' already in the basket');
    if (c.raised) parts.push(c.raised + ' added or raised');
    if (c.held) parts.push(c.held + ' held for a customer');
    if (c.notOrdered) parts.push(c.notOrdered + ' not needed');
    if (c.follow) parts.push(c.follow + ' to follow up');
    if (c.skipped) parts.push(c.skipped + ' skipped');
    S.notebook.summary = parts.join(', ') + '. Plan total ' + (Math.abs(diff) < 0.005 ? 'unchanged at ' + egp(after) : (diff > 0 ? 'up ' : 'down ') + egp(Math.abs(diff)) + ' to ' + egp(after)) + '.';
    S.log.push({ at: now(), who: PEOPLE[S.role].name, what: 'Added notebook page' });
  }

  // ---------- add to basket (one entry point: search the catalogue, or upload a photo of a list) ----------
  function addRows(q) {
    var b = basket(), all = {}; b.lines.forEach(function (l) { all[l.pid] = { l: l, inB: true }; }); b.rest.forEach(function (l) { all[l.pid] = { l: l, inB: false }; });
    var nq = REC.norm(q || ''), pids = eng.catalogue();
    var scored = pids.map(function (pid) {
      var p = eng.products[pid], hay = REC.norm(p.name + ' ' + p.active_ingredient), s = 0;
      if (!nq) s = 1;
      else if (hay.indexOf(nq) >= 0) s = 2 + (REC.norm(p.name).indexOf(nq) === 0 ? 1 : 0);
      else { var m = REC.match(q, [pid])[0]; s = m && m.score >= 0.45 ? m.score : 0; }
      return { pid: pid, s: s, x: all[pid] };
    }).filter(function (r) { return r.s > 0 && r.x; });
    scored.sort(function (a, b) {
      if (b.s !== a.s && nq) return b.s - a.s;
      if (a.x.inB !== b.x.inB) return a.x.inB ? 1 : -1;            // things not yet in the basket first
      return a.x.l.sug.daysLeft - b.x.l.sug.daysLeft;               // then the most urgent
    });
    if (!scored.length) return '<p class="muted small" style="padding:12px 4px">No product matches “' + esc(q) + '”. Try the brand or the active ingredient, in English or Arabic.</p>';
    return scored.map(function (r) { return addRow(r.pid, r.x); }).join('');
  }
  // One row of the Add dialog. Products already in the basket keep their badge and get the same stepper, with Update instead of Add.
  function addEntry(pid) {
    var b = basket(), l = b.lines.filter(function (x) { return x.pid === pid; })[0];
    if (l) return { l: l, inB: true };
    l = b.rest.filter(function (x) { return x.pid === pid; })[0];
    return l ? { l: l, inB: false } : null;
  }
  function addRow(pid, x) {
    var l = x.l, sg = l.sug, fc = sg.forecast, inB = x.inB, cur = inB ? l.qty : Math.max(1, sg.qty || 0);
    var meta = sg.stock.onHand + ' on hand · sells ' + num(fc.weekly, 1) + '/wk' + (isFinite(sg.daysLeft) ? ' · ' + num(sg.daysLeft, 1) + ' days left' : '') + (sg.inbound ? ' · ' + sg.inbound + ' arriving' : '');
    if (sg.qty === 0 && !inB) {
      var reason = restReason(l).h;
      if (reason !== 'Enough stock') meta += ' · ' + reason;
      else if (sg.daysLeft >= S.settings.coverDays) meta += ' · enough stock for ' + S.settings.coverDays + ' days';
    }
    var right;
    if (!inB && !l.hasOffer) right = '<span class="chip red">No supplier sells it</span>';
    else right = (inB ? '<span class="chip teal">In basket: ' + l.qty + '</span>' : '') +
      '<div class="qty"><button data-act="aqstep" data-d="-1" data-pid="' + pid + '" aria-label="Less">−</button><input type="number" min="' + (inB ? 0 : 1) + '" value="' + cur + '" id="aq-' + pid + '" data-cur="' + (inB ? l.qty : '') + '" aria-label="Quantity for ' + esc(l.p.name) + '"><button data-act="aqstep" data-d="1" data-pid="' + pid + '" aria-label="More">+</button></div>' +
      '<button class="btn sm ' + (inB ? 'outline' : 'primary') + '" data-act="addpick" data-pid="' + pid + '" id="ab-' + pid + '"' + (inB ? ' disabled' : '') + '>' + (inB ? 'Update' : 'Add') + '</button>';
    return '<div class="addrow" id="ar-' + pid + '"><div class="am"><b>' + esc(l.p.name) + '</b><div class="small muted">' + esc(meta) + '</div></div><div class="ar">' + right + '</div></div>';
  }
  // Keep the Update button honest: enabled only when the number differs from what's in the basket. At 0 it removes.
  function syncAddBtn(pid) {
    var inp = document.getElementById('aq-' + pid), btn = document.getElementById('ab-' + pid);
    if (!inp || !btn || inp.getAttribute('data-cur') === '') return;
    var v = Math.max(0, Math.round(+inp.value || 0)), cur = +inp.getAttribute('data-cur');
    btn.disabled = v === cur; btn.textContent = v === 0 ? 'Remove' : 'Update';
    btn.className = 'btn sm ' + (v === cur ? 'outline' : 'primary');
  }
  function refreshAddRow(pid) {
    var row = document.getElementById('ar-' + pid), x = addEntry(pid);
    if (row && x) row.outerHTML = addRow(pid, x);
  }
  function addModal() {
    var q = (S.adding && S.adding.q) || '';
    var body = '<div class="addtop"><input type="search" id="addq" data-act="addq" placeholder="Search name or ingredient (EN or عربي)" value="' + esc(q) + '" autocomplete="off">' +
      '<button class="btn outline" data-act="paper">' + camera() + '<span>Upload a photo of a list</span></button></div>' +
      '<p class="muted small">' + (q ? 'Best matches' : 'Not in the basket yet, most urgent first') + '</p><div id="addlist" class="addlist">' + addRows(q) + '</div>';
    modal('Add to basket', body, '<button class="btn primary" data-act="close">Done</button>', { icon: '+', cls: 'adddlg', focus: '#addq' });
  }

  // ---------- plan tab ----------
  function followups() {
    var out = [], m = S.notebook.merged;
    if (!m) return out;
    pageLines().forEach(function (raw) {
      var d = m[raw.id]; if (!d || d.v !== 'followup') return;
      var it = eff(raw, m);
      out.push({ it: it, text: it.kind === 'unavailable' ? pname(it.pid) + (it.qty ? ' (' + it.qty + ')' : '') + ': no supplier offers it.' + (it.pid === 'P025' ? ' Possibly a controlled drug.' : '') + ' Ask your distributor’s salesman.' :
        'Unreadable notebook line' + (raw.src === 'upload' && raw.raw ? ' (“' + raw.raw + '”)' : '') + ': ask whoever wrote it.' });
    });
    return out;
  }
  function planTab(b, p) {
    var h = '';
    if (!S.notebook.merged && !locked()) h += '<div class="callout">Paper list not added yet. <button class="btn sm" data-act="addopen">Add products or a photo</button></div>';
    // plan choice
    h += '<div class="plans">' + Object.keys(MODES).map(function (m) {
      var pl = planFor(m, m === S.mode), delta = pl.cash - planFor('recommended', S.mode === 'recommended').cash;
      return '<button class="plancard' + (S.mode === m ? ' on' : '') + '" data-act="mode" data-mode="' + m + '"><div class="pt">' + MODES[m].label + (m === 'recommended' ? ' ' + chip('Best', 'teal') : '') + '</div>' +
        '<div class="pv">' + egp(pl.cash) + (m !== 'recommended' ? ' <small>' + (delta >= 0 ? '+' : '−') + egp(Math.abs(delta)).replace('EGP ', '') + '</small>' : '') + '</div>' +
        '<div class="pd">' + MODES[m].desc + '</div>' +
        '<div class="pstats"><span><b>' + pl.orders.length + '</b> deliveries</span><span>Last <b>' + (pl.latestEta ? eng.dayLabel(pl.latestEta) : '—') + '</b></span>' +
        '<span title="Expected cost of late or cancelled lines">Risk <b>' + egp0(pl.riskEgp) + '</b></span>' +
        '<span title="Share of the plan with Delta, which cancels 31% of its lines">Delta <b>' + deltaShare(pl) + '</b></span>' +
        '<span title="Paid in cash or wallet when the goods arrive. The rest is on supplier credit.">Cash on delivery <b>' + egp0(cashOnDelivery(pl)) + '</b></span></div></button>';
    }).join('') + '</div>';
    h += '<details class="how"><summary>How the plan is chosen</summary><p>First cover every confirmed pack we can. Then pick the lowest total of prices, delivery fees and the expected cost of late or cancelled deliveries (lost sales while the shelf is empty, and paying more to rebuy elsewhere). Each extra delivery is counted as ' + egp0(S.settings.orderHandlingEgp) + ' of staff time ' + guess() + '. Minimum orders are met without adding products you didn’t ask for. Payment terms are not priced in: each plan shows how much is paid in cash on delivery, and the rest goes on the supplier’s credit.</p></details>';
    if (Object.keys(S.forced).length) h += '<div class="callout">You changed ' + Object.keys(S.forced).length + ' supplier choice(s). <button class="btn sm ghost" data-act="clearforced">Undo changes</button></div>';
    p.orders.forEach(function (o) { h += supplierCard(o, p); });
    // uncovered
    var fu = followups();
    if (p.uncovered.length || fu.length) {
      h += '<div class="card uncovered"><h2>Not covered by this plan</h2><ul>';
      p.uncovered.forEach(function (u) {
        var tot = (eng.offers[u.pid] || []).reduce(function (a, o) { return a + o.avail; }, 0);
        h += '<li><b>' + esc(pname(u.pid)) + ': ' + u.qty + ' packs short.</b> ' + (u.pid === 'P010' ? 'Only ' + tot + ' packs are offered today (Al-Salam pharmacy). Your 2 on hand are held for tomorrow’s customer. Ask your distributors’ salesmen and check again tomorrow.' : esc(u.reason) + '.') + '</li>';
      });
      fu.forEach(function (f) { h += '<li>' + esc(f.text) + '</li>'; });
      h += '</ul></div>';
    }
    return h;
  }
  function supplierCard(o, p) {
    var s = o.supplier, minOk = o.goods >= o.min, rel = s.cancel >= 0.2 ? 'red' : s.cancel >= 0.08 ? 'amber' : 'green';
    var h = '<div class="card supplier"><div class="shead"><div class="slogo">' + esc(initials(sname(o.sid))) + '</div><div class="sname"><h3>' + esc(sname(o.sid)) + ' ' + chip(s.type === 'p2p' ? 'Pharmacy (P2P)' : 'Distributor', 'grey') + '</h3>' +
      '<div class="smeta">' + chip(Math.round(s.cancel * 100) + '% cancelled', rel, 'Lines cancelled after accepting, last 90 days') + ' ' + chip(s.lead + ' days avg · promises ' + s.promised, s.lead > s.promised + 1 ? 'red' : 'grey', 'Actual average lead time vs promised') + ' ' + chip(s.delivery_days, 'grey', 'Delivery days') + '</div></div>' +
      '<div class="seta"><div class="muted small">Expected</div><b>' + eng.dayLabel(o.eta) + '</b>' + (o.eta !== o.etaPromised ? '<div class="muted small">promised ' + eng.dayLabel(o.etaPromised) + '</div>' : '') + '</div></div>';
    if (s.supplier_id === 'S2') h += '<div class="warnline">Cheapest, but cancels ~1 in 3 lines. Gets mostly lines that can wait. ' + tip('Delta cancels about 1 in 3 lines after accepting and averages ' + s.lead + ' days. This plan gives Delta a line only when its saving outweighs the expected lost sales if Delta is late or cancels. Any line that may still run short says so.') +
      (function () { var sv = deltaSensitivity(); return '<div class="small">Delta’s share is ' + deltaShare(p) + ' now (a lost sale = ' + S.settings.lostSalePct + '% of list price ' + guess('Set in Assumptions. Currently ' + S.settings.lostSalePct + '% of list price.') + '). It would be ' + sv[20] + ' at 20% and ' + sv[60] + ' at 60%. Compare with the “Without Delta” plan above.</div>'; })() + '</div>';
    h += '<div class="tablewrap"><table class="grid compact plines"><thead><tr><th>Product</th><th class="n">Qty</th><th class="n">List</th><th class="n">Disc.</th><th class="n">Net / pack</th><th class="n">Line total</th><th>Notes</th><th></th></tr></thead><tbody>';
    o.lines.forEach(function (l) {
      var notes = [];
      if (l.free) notes.push(chip('Bonus ' + l.bonus.buy + '+' + l.bonus.free + ': pay ' + l.paid + ', get ' + l.qty, 'green'));
      if (l.listedAs !== l.pid) notes.push(chip('Listed twice in stock', 'grey', 'The two listings are the same product. Their offers are compared together.'));
      if (l.note) notes.push(chip(l.note, 'grey'));
      if (l.risk.lostPacks >= 0.5) notes.push(chip('~' + num(l.risk.lostPacks, 1) + ' lost sales', 'amber', 'Expected lost sales before this delivery arrives (or its replacement, if cancelled)'));
      if (S.forced[l.pid] === o.sid) notes.push(chip('Your choice', 'purple'));
      if (eng.products[l.pid].needs_fridge === 'yes') notes.push(chip('Fridge', 'blue', 'Someone must receive it in person'));
      h += '<tr><td data-l="Product"><b>' + esc(pname(l.pid)) + '</b></td><td class="n" data-l="Qty">' + l.qty + '</td><td class="n" data-l="List">' + egp(l.list) + '</td><td class="n" data-l="Disc.">' + l.disc + '%</td><td class="n" data-l="Net">' + egp(l.unitNet) + '</td><td class="n" data-l="Total"><b>' + egp(l.total) + '</b></td><td data-l="Notes">' + notes.join(' ') + '</td>' +
        '<td>' + ('<button class="btn sm ghost" data-act="alts" data-pid="' + l.pid + '">Compare offers</button>') + '</td></tr>';
    });
    h += '</tbody></table></div>';
    var pays = payOptions(o.sid);
    h += '<div class="sfoot"><div class="minbar"><div class="muted small">Minimum order ' + egp0(o.min) + (minOk ? ' ✓ met' : ' not met') + '</div><div class="bar"><i style="width:' + Math.min(100, o.goods / Math.max(1, o.min) * 100) + '%"></i></div></div>' +
      '<label class="pay">Pay by <select data-act="pay" data-sid="' + o.sid + '"' + (locked() ? ' disabled' : '') + '>' + pays.map(function (x) { return '<option' + (payFor(o.sid) === x ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></label>' +
      '<div class="sums"><span>Goods ' + egp(o.goods) + '</span><span>Delivery ' + egp(o.fee) + '</span><b>' + egp(o.total) + '</b></div></div></div>';
    return h;
  }

  // ---------- orders tab ----------
  function ordersTab() {
    if (!S.orders) return '<div class="card">No orders placed yet.</div>';
    var h = '<div class="callout ok">Dr. Mona approved at ' + esc(S.orders.at) + '. ' + S.orders.list.length + ' orders sent, ' + egp(S.orders.total) + ' in total. ' + tip('Status as last reported by each supplier.') + '</div>';
    S.orders.list.forEach(function (o) {
      h += '<div class="card supplier"><div class="shead"><div class="slogo">' + esc(initials(o.name)) + '</div><div class="sname"><h3>' + esc(o.name) + ' <span class="muted small">' + esc(o.id) + '</span></h3><div class="smeta">' + chip(o.status, o.status === 'Accepted' ? 'green' : 'amber') + ' ' + chip('Pay by ' + o.payment, 'grey') + '</div></div><div class="seta"><div class="muted small">Expected</div><b>' + esc(o.eta) + '</b></div></div>' +
        '<table class="grid compact olist"><thead><tr><th>Product</th><th class="n">Qty</th><th class="n">Line total</th></tr></thead><tbody>' +
        o.lines.map(function (l) { return '<tr><td>' + esc(l.name) + (l.free ? ' <span class="muted small">(' + esc(l.free) + ' free)</span>' : '') + '</td><td class="n">' + esc(l.qty) + '</td><td class="n">' + egp(l.total) + '</td></tr>'; }).join('') +
        '</tbody></table><div class="sfoot"><span></span><span></span><div class="sums"><span>Delivery ' + egp(o.fee) + '</span><b>' + egp(o.total) + '</b></div></div></div>';
    });
    if (S.orders.outstanding.length) h += '<div class="card uncovered"><h2>Still to buy</h2><ul>' + S.orders.outstanding.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul><p class="muted small">These stay on tomorrow’s Smart Order until they’re resolved.</p></div>';
    if (S.orders.watch) h += '<div class="banner info">' + esc(S.orders.watch) + '</div>';
    return h;
  }

  // ---------- footer ----------
  function footer(b, p, packs) {
    var left = '<div class="fl"><span>' + (p.requestedPacks - p.uncoveredPacks) + ' of ' + p.requestedPacks + ' packs covered · ' + p.orders.length + ' suppliers</span><b>' + egp(p.cash) + '</b></div>', right = '';
    if (S.status === 'submitted') right = '<button class="btn outline" data-act="tab" data-tab="orders">View orders</button><button class="btn primary" data-act="reset">Start a new order</button>';
    else {
      if (S.tab === 'basket') right += '<button class="btn outline" data-act="tab" data-tab="plan">See supplier plan</button>';
      if (S.role === 'assistant') right += '<button class="btn primary" data-act="send"' + (S.status === 'awaiting' || S.takenOver ? ' disabled' : '') + '>' + (S.takenOver ? 'Dr. Mona is finishing it' : S.status === 'awaiting' ? 'Sent to Dr. Mona' : 'Send to Dr. Mona for approval') + '</button>';
      else right += (S.status === 'awaiting' ? '<button class="btn outline" data-act="monasummary">Back to summary</button>' : S.takenOver ? '<button class="btn outline" data-act="handback">Hand back</button>' : '') + '<button class="btn primary" data-act="approve"' + (p.orders.length ? '' : ' disabled') + '>Approve &amp; place ' + p.orders.length + ' orders</button>';
    }
    return '<footer class="sticky">' + left + '<div class="fr">' + right + '</div></footer>';
  }

  // ---------- modals ----------
  // One dialog at a time. Remembers what had focus so closing puts the user back where they were.
  var modalReturn = null;
  function modalOpen() { var m = document.getElementById('modal'); return !!(m && m.firstChild); }
  function modal(title, body, actions, opts) {
    opts = opts || {};
    var m = document.getElementById('modal'), isNew = !modalReturn;
    if (isNew) { modalReturn = opts.returnTo || document.activeElement; var tt = document.getElementById('toast'); if (tt) tt.className = ''; }
    m.innerHTML = '<div class="scrim" data-act="close"></div><div class="dialog' + (opts.cls ? ' ' + opts.cls : '') + '" role="dialog" aria-modal="true" aria-labelledby="dlgtitle" tabindex="-1"><div class="dh"><span class="dicon" aria-hidden="true">' + (opts.icon || '✓') + '</span><h2 id="dlgtitle">' + esc(title) + '</h2><button class="x" data-act="close" aria-label="Close">×</button></div><div class="db">' + body + '</div><div class="da">' + (actions || '') + '</div></div>';
    document.body.classList.add('modal-open');
    if (isNew || opts.focus) {
      // On touch screens focus the dialog itself, so the keyboard doesn't jump up over it.
      var touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      var f = (opts.focus && !touch && m.querySelector(opts.focus)) || m.querySelector('.dialog');
      if (f) { f.focus(); if (f.select) f.select(); }
    }
  }
  function closeModal() {
    var m = document.getElementById('modal'); if (m) m.innerHTML = '';
    document.body.classList.remove('modal-open');
    S.swapDraft = null;
    var r = modalReturn; modalReturn = null;
    if (typeof r === 'string') r = document.querySelector(r);
    if (r && r.isConnected && r.focus) r.focus();
  }
  function focusables() { return Array.prototype.slice.call(document.querySelectorAll('#modal .dialog button:not([disabled]), #modal .dialog input:not([disabled]):not([hidden]), #modal .dialog select:not([disabled]), #modal .dialog a[data-act], #modal .dialog label.drop')); }
  function toast(t) { var el = document.getElementById('toast'); if (!el) return; el.textContent = t; el.className = 'show'; setTimeout(function () { el.className = ''; }, 2600); }

  function assumptions() {
    var s = S.settings;
    function row(label, input, note) { return '<div class="arow"><label>' + label + ' ' + guess(note) + '</label>' + input + '</div>'; }
    var sup = Object.keys(eng.suppliers).map(function (sid) { return '<label class="chk"><input type="checkbox" data-set="sup" value="' + sid + '"' + ((s.excludedSuppliers || []).indexOf(sid) < 0 ? ' checked' : '') + '> ' + esc(sname(sid)) + '</label>'; }).join('');
    modal('Assumptions', '<p class="muted small">Changes recalculate the basket and plan.</p>' +
      row('Today is', '<select data-set="weekday"><option value="Sun"' + (s.weekday === 'Sun' ? ' selected' : '') + '>Sunday 22 Nov (calendar and data)</option><option value="Sat"' + (s.weekday === 'Sat' ? ' selected' : '') + '>Saturday 22 Nov (as the brief says)</option></select>', 'The brief says Saturday, but 22 Nov 2026 is a Sunday. Sales weeks start on Sundays and Nile Med’s orders are due Tue 24, one of its delivery days. Changes which delivery days apply.') +
      row('Order enough for', '<input type="number" min="3" max="21" data-set="coverDays" value="' + s.coverDays + '"> days', 'A week of selling. She can top up any evening.') +
      row('Switch to recent weeks when they differ by', '<input type="number" min="5" max="100" data-set="switchThreshold" value="' + Math.round(s.switchThreshold * 100) + '"> %', '12-week average by default; last 4 weeks when demand has clearly moved (cold and flu season).') +
      row('A lost sale costs', '<input type="number" min="0" max="100" data-set="lostSalePct" value="' + s.lostSalePct + '"> % of list price', 'Margin plus the chance the customer goes elsewhere next time.') +
      row('If a line is cancelled, rebuying takes', '<input type="number" min="0" max="7" data-set="rebuyDays" value="' + s.rebuyDays + '"> more days', 'Cancellations are found out at delivery time.') +
      row('Each extra delivery costs', '<input type="number" min="0" max="500" data-set="orderHandlingEgp" value="' + s.orderHandlingEgp + '"> EGP', 'Staff time to receive, check and file.') +
      row('Usable stock must sell', '<input type="number" min="0" max="90" data-set="expiryBufferDays" value="' + s.expiryBufferDays + '"> days before expiry', 'Packs that can’t sell in time don’t count as stock.') +
      '<div class="arow"><label>Suppliers to use</label><div class="sups">' + sup + '</div></div>' +
      '<p class="muted small">Interface in English for now; product search and paper lists accept Arabic.</p>',
      '<button class="btn ghost" data-act="defaults">Reset to defaults</button><button class="btn primary" data-act="close">Done</button>');
  }

  function alternativesModal(pid) {
    var mode = modeOpts(S.mode);
    var alts = eng.alternatives(planLines(), S.forced, pid, mode);
    var cur = currentPlan(), inPlan = [];
    cur.orders.forEach(function (o) { o.lines.forEach(function (l) { if (l.pid === pid) inPlan.push({ o: o, l: l }); }); });
    function offerCells(o) {
      return '<td class="n" data-l="List">' + egp(o.list) + '</td><td class="n" data-l="Disc.">' + o.disc + '%</td><td class="n" data-l="Net / pack"><b>' + egp(o.net) + '</b></td><td data-l="Bonus">' + (o.bonus ? o.bonus.buy + '+' + o.bonus.free : '') + '</td><td class="n" data-l="Available">' + o.avail + (o.note ? '<div class="small muted">' + esc(o.note) + '</div>' : '') + '</td>';
    }
    function supCell(sid, extra) {
      var s = eng.suppliers[sid];
      return '<td><b>' + esc(sname(sid)) + '</b>' + (extra || '') + '<div class="small muted">' + Math.round(s.cancel * 100) + '% cancelled \u00B7 arrives ' + eng.dayLabel(eng.eta(sid)) + '</div></td>';
    }
    var rows = inPlan.map(function (x) {
      var o = (eng.offers[pid] || []).filter(function (f) { return f.sid === x.o.sid && f.net === x.l.unitNet; })[0];
      return '<tr class="inplan">' + supCell(x.o.sid, ' ' + chip('In plan: ' + x.l.qty, 'teal') + (o.listedAs !== pid ? ' <span class="small muted">listed as ' + o.listedAs + '</span>' : '')) + offerCells(o) + '<td class="n" data-l="Whole basket">\u2014</td><td class="n" data-l="Late / cancel">\u2014</td><td></td></tr>';
    }).join('') + alts.map(function (a) {
      return '<tr>' + supCell(a.sid, a.offer.listedAs !== pid ? ' <span class="small muted">listed as ' + a.offer.listedAs + '</span>' : '') + offerCells(a.offer) +
        '<td class="n" data-l="Whole basket">' + (a.feasible ? '<b class="' + (a.deltaCash > 0 ? 'red' : 'green') + '">' + (a.deltaCash >= 0 ? '+' : '\u2212') + egp(Math.abs(a.deltaCash)) + '</b>' : '<span class="muted">Not possible</span>') + '</td>' +
        '<td class="n" data-l="Late / cancel">' + (a.feasible ? (a.deltaRisk >= 0 ? '+' : '\u2212') + egp0(Math.abs(a.deltaRisk)) : '') + (a.deltaUncovered > 0 ? '<div class="small red">' + a.deltaUncovered + ' packs uncovered</div>' : '') + '</td>' +
        '<td>' + (a.feasible && !locked() ? '<button class="btn sm outline" data-act="force" data-pid="' + pid + '" data-sid="' + a.sid + '">Use</button>' : '') + '</td></tr>';
    }).join('');
    var body = '<p class="muted small">All offers today. Whole basket shows the effect after re-planning (minimums, fees).</p>' +
      '<div class="tablewrap"><table class="grid compact offers"><thead><tr><th>Supplier</th><th class="n">List</th><th class="n">Disc.</th><th class="n">Net / pack</th><th>Bonus</th><th class="n">Available</th><th class="n">Whole basket</th><th class="n">Late / cancel cost</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    modal('Offers for ' + pname(pid), body, (S.forced[pid] ? '<button class="btn ghost" data-act="unforce" data-pid="' + pid + '">Back to recommended</button>' : '') + '<button class="btn outline" data-act="close">Close</button>');
  }

  // ---------- substitute swap ----------
  function bestOffer(pid) { return (eng.offers[pid] || []).slice().sort(function (a, b) { return a.net - b.net; })[0] || null; }
  function lineOf(pid) { return basket().lines.filter(function (x) { return x.pid === pid; })[0] || null; }
  // Plan total if the swaps were `swaps` instead of S.swaps. Full re-plan, same engine and mode as the footer total.
  function cashWithSwaps(swaps) {
    var keepS = S.swaps, keepC = cache;
    S.swaps = swaps; cache = {};
    try { return currentPlan().cash; } finally { S.swaps = keepS; cache = keepC; }
  }
  function swapMax(from) { var l = lineOf(from); return l ? l.qty + (l.swapOut ? l.swapOut.packs : 0) : 0; }

  function swapModal(from, to) {
    var l = lineOf(from); if (!l || !eng.products[to]) return;
    var cur = S.swaps[from] && S.swaps[from].to === to ? S.swaps[from].packs : 0;
    var max = swapMax(from);
    var start = cur ? Math.min(cur, max) : Math.ceil(max / 2);   // half by default: some patients will want the brand
    var others = {}; Object.keys(S.swaps).forEach(function (k) { if (k !== from) others[k] = S.swaps[k]; });
    S.swapDraft = { from: from, to: to, packs: start, cur: cur, max: max, base: cashWithSwaps(others), now: currentPlan().cash };
    var A = bestOffer(from), B = bestOffer(to), sa = eng.suggestion(from), sb = eng.suggestion(to);
    var pa = A.net / units(from), pb = B.net / units(to);
    function col(pid, s, o) {
      return { pack: units(pid) + ' tablets', price: egp(o.net) + '<div class="small muted">' + esc(sname(o.sid)) + (o.avail < 20 ? ', only ' + o.avail + ' available' : '') + '</div>',
        sells: num(s.forecast.weekly, 1) + ' packs', stock: s.stock.onHand + ' packs' + (s.inbound ? '<div class="small muted">+' + s.inbound + ' arriving</div>' : '') };
    }
    var ca = col(from, sa, A), cb = col(to, sb, B);
    function row(label, x, y, cls) { return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><th scope="row">' + label + '</th><td>' + x + '</td><td>' + y + '</td></tr>'; }
    var body = '<p class="swaplead">Same medicine: <b>' + esc(eng.products[to].active_ingredient) + ' ' + esc(eng.products[to].strength) + ' ' + esc(eng.products[to].form) + 's</b>. Packs are converted by tablet count, rounded up.</p>' +
      '<div class="swapcmpwrap"><table class="swapcmp"><thead><tr><th></th><th scope="col"><span class="dl">Ordering now</span>' + esc(pname(from)) + '</th><th scope="col"><span class="dl">Substitute</span>' + esc(pname(to)) + '</th></tr></thead><tbody>' +
      row('Pack size', ca.pack, cb.pack) +
      row('Best price today', ca.price, cb.price) +
      row('Per tablet', egp(pa), egp(pb) + (pb < pa ? ' ' + chip(Math.round((1 - pb / pa) * 100) + '% cheaper', 'green') : ''), 'hl') +
      row('Sells per week', ca.sells, cb.sells) +
      row('On hand', ca.stock, cb.stock) +
      '</tbody></table></div>' +
      '<div class="swapctl"><label for="swapqty">Packs of ' + esc(shortName(from)) + ' to move</label><div class="qty"><button type="button" id="swapminus" data-act="swapq" data-d="-1" aria-label="One pack fewer">\u2212</button><input id="swapqty" type="number" inputmode="numeric" min="0" max="' + max + '" step="1" value="' + start + '" data-act="swapqty"><button type="button" id="swapplus" data-act="swapq" data-d="1" aria-label="One pack more">+</button></div><span class="muted">of ' + max + ' on the order</span></div>' +
      '<div class="swapres" id="swapres" aria-live="polite"></div>' +
      '<div class="warnline"><b>Check with the prescription first.</b> Swap only the packs for patients whose doctor allows the generic. Patients who must stay on ' + esc(shortName(from)) + ' still need it, so keep enough on the order for them.</div>';
    modal('Swap ' + shortName(from) + ' for ' + shortName(to), body,
      (cur ? '<button class="btn ghost" data-act="unswap" data-pid="' + from + '">Remove swap</button><span class="sp"></span>' : '') +
      '<button class="btn outline" data-act="close">Cancel</button><button class="btn primary" id="swapapply" data-act="applyswap">Apply</button>',
      { icon: '\u21C4', cls: 'swapdlg', focus: '#swapqty', returnTo: '[data-act="swap"][data-pid="' + from + '"]' });
    updateSwap();
  }

  function setSwapPacks(v, fromTyping) {
    var d = S.swapDraft; if (!d) return;
    v = Math.round(+v); if (!isFinite(v)) v = 0;
    d.packs = Math.max(0, Math.min(d.max, v));
    var inp = document.getElementById('swapqty');
    if (inp && !fromTyping) inp.value = d.packs;
    updateSwap();
  }

  function updateSwap() {
    var d = S.swapDraft; if (!d) return;
    var n = d.packs, conv = swapConv(d.from, d.to, n), keep = d.max - n;
    var sw = {}; Object.keys(S.swaps).forEach(function (k) { if (k !== d.from) sw[k] = S.swaps[k]; });
    if (n > 0) sw[d.from] = { to: d.to, packs: n };
    var after = cashWithSwaps(sw), delta = after - d.now;
    var res = document.getElementById('swapres');
    if (res) res.innerHTML = n ?
      '<div class="swapmath">' + n + ' \u00D7 ' + units(d.from) + ' = ' + n * units(d.from) + ' tablets \u2192 <b>' + conv + ' pack' + (conv === 1 ? '' : 's') + ' of ' + esc(shortName(d.to)) + '</b> (' + conv * units(d.to) + ' tablets)</div>' +
      '<div class="swaporder">Order becomes <b>' + keep + ' ' + esc(shortName(d.from)) + '</b> + <b>' + conv + ' ' + esc(shortName(d.to)) + '</b> extra</div>' :
      '<div class="swapmath muted">No packs moved. The order stays ' + d.max + ' ' + esc(shortName(d.from)) + '.</div>';
    var tot = '<div class="swaptotal"><span>Plan total after re-planning</span><b>' + egp(after) + '</b>' +
      (Math.abs(delta) >= 0.005 ? '<span class="chip ' + (delta < 0 ? 'green' : 'red') + '">' + (delta < 0 ? '\u2212' : '+') + egp(Math.abs(delta)) + ' vs now</span>' : '<span class="chip grey">no change</span>') +
      '<div class="small muted">Whole basket, re-planned with minimum orders and delivery fees.</div></div>';
    if (res) res.innerHTML += tot;
    var minus = document.getElementById('swapminus'), plus = document.getElementById('swapplus'), ap = document.getElementById('swapapply');
    if (minus) minus.disabled = n <= 0;
    if (plus) plus.disabled = n >= d.max;
    if (ap) {
      ap.disabled = n === d.cur;
      ap.textContent = d.cur && !n ? 'Remove swap' : d.cur ? 'Update swap' : 'Apply swap';
    }
  }

  function applySwap(packs) {
    var d = S.swapDraft; if (!d) return;
    var from = d.from, to = d.to, was = currentPlan().cash;
    if (packs > 0) S.swaps[from] = { to: to, packs: packs }; else delete S.swaps[from];
    S.log.push({ at: now(), who: PEOPLE[S.role].name, what: packs > 0 ? 'Swapped ' + packs + ' ' + shortName(from) + ' to ' + shortName(to) : 'Removed ' + shortName(from) + ' swap' });
    closeModal(); changed();
    var diff = currentPlan().cash - was;
    var change = Math.abs(diff) < 0.005 ? 'Plan total unchanged.' : 'Plan total ' + (diff < 0 ? 'down ' : 'up ') + egp(Math.abs(diff)) + '.';
    toast((packs > 0 ? 'Swap applied: ' + packs + ' ' + shortName(from) + ' \u2192 ' + swapConv(from, to, packs) + ' ' + shortName(to) + '. ' : 'Swap removed. ') + change);
    var b = document.querySelector('[data-act="swap"][data-pid="' + from + '"]'); if (b) b.focus();
  }

  function approveModal() {
    var p = currentPlan();
    var body = '<table class="grid compact sumlist"><thead><tr><th>Supplier</th><th class="n">Lines</th><th>Expected</th><th>Pay by</th><th class="n">Total</th></tr></thead><tbody>' +
      p.orders.map(function (o) { return '<tr><td>' + esc(sname(o.sid)) + '</td><td class="n">' + o.lines.length + '<span class="ms"> line' + (o.lines.length === 1 ? '' : 's') + ' ·</span></td><td>' + eng.dayLabel(o.eta) + '</td><td>' + esc(payFor(o.sid)) + '</td><td class="n"><b>' + egp(o.total) + '</b></td></tr>'; }).join('') +
      '<tr class="tot"><td colspan="4">Total payable</td><td class="n"><b>' + egp(p.cash) + '</b></td></tr></tbody></table>';
    if (p.uncoveredPacks || followups().length) body += '<p class="warnline">Not covered: ' + p.uncovered.map(function (u) { return esc(pname(u.pid)) + ' (' + u.qty + ' short)'; }).concat(followups().map(function (f) { return esc(f.it.pid ? pname(f.it.pid) : 'unreadable line'); })).join(', ') + '. These stay on the follow-up list.</p>';
    modal('Approve and place ' + p.orders.length + ' orders', body, '<button class="btn outline" data-act="close">Cancel</button><button class="btn primary" data-act="confirmapprove" id="confirmapprove">Approve and place orders</button>');
  }

  function placeOrders() {
    var p = currentPlan(), key = planKey(p);
    if (S.approvedKey === key && S.orders) { closeModal(); S.tab = 'orders'; render(); return; } // a repeat tap never duplicates orders
    var btn = document.getElementById('confirmapprove'); if (btn) { btn.disabled = true; btn.textContent = 'Placing…'; }
    var seq = 100 + Math.floor(Math.random() * 800);
    S.approvedKey = key;
    S.orders = {
      at: now(), total: p.cash,
      list: p.orders.map(function (o, i) {
        return { id: 'SO-2211-' + (seq + i), sid: o.sid, name: sname(o.sid), eta: eng.dayLabel(o.eta), payment: payFor(o.sid), fee: o.fee, total: o.total, status: 'Sent',
          lines: o.lines.map(function (l) { return { name: pname(l.pid), qty: l.qty, free: l.free, total: l.total }; }) };
      }),
      outstanding: p.uncovered.map(function (u) { return pname(u.pid) + ': ' + u.qty + ' packs short. Only ' + (eng.offers[u.pid] || []).reduce(function (a, o) { return a + o.avail; }, 0) + ' offered today.'; })
        .concat(followups().map(function (f) { return f.text; })),
      watch: p.orders.some(function (o) { return o.sid === 'S2'; }) ? 'Delta cancels about 1 in 3 lines. If it cancels any, Smart Order will flag it and suggest the next best supplier in tomorrow’s order.' : ''
    };
    S.status = 'submitted'; S.tab = 'orders'; S.monaEdit = false;
    closeModal(); render();
    setTimeout(function () { if (!S.orders) return; S.orders.list.forEach(function (o) { o.status = 'Accepted'; }); render(); }, 1500);
  }

  // ---------- events ----------
  function changed() { cache = {}; render(); }
  function setEdit(pid, v) { if (locked()) return; v = Math.max(0, Math.round(+v || 0)); var l = basket().lines.filter(function (x) { return x.pid === pid; })[0]; S.edits[pid] = Math.max(0, v - (l ? l.adj : 0)); (S.editedBy = S.editedBy || {})[pid] = S.role; changed(); }

  document.addEventListener('click', function (ev) {
    var more = document.querySelector('details.more[open]');
    if (more && !ev.target.closest('details.more > summary')) more.removeAttribute('open');
    var t = ev.target.closest('[data-act]'); if (!t) { var m = document.getElementById('rolemenu'); if (m) m.classList.remove('open'); return; }
    var a = t.getAttribute('data-act'), pid = t.getAttribute('data-pid');
    if (t.tagName === 'SELECT' || (t.tagName === 'INPUT' && a !== 'readnb')) return;
    switch (a) {
      case 'tab': if (t.disabled) return; S.tab = t.getAttribute('data-tab'); render(); window.scrollTo(0, 0); break;
      case 'expand': S.expanded[pid] = !S.expanded[pid]; render(); break;
      case 'inc': setEdit(pid, (basket().lines.filter(function (l) { return l.pid === pid; })[0] || { qty: 0 }).qty + 1); break;
      case 'dec': setEdit(pid, (basket().lines.filter(function (l) { return l.pid === pid; })[0] || { qty: 1 }).qty - 1); break;
      case 'swap': if (locked()) return; swapModal(pid, t.getAttribute('data-to')); break;
      case 'swapq': if (S.swapDraft) setSwapPacks(S.swapDraft.packs + (+t.getAttribute('data-d'))); break;
      case 'applyswap': if (S.swapDraft && !t.disabled) applySwap(S.swapDraft.packs); break;
      case 'unswap': if (S.swapDraft) applySwap(0); break;
      case 'undoedit': delete S.edits[pid]; changed(); break;
      case 'remove': (S.editedBy = S.editedBy || {})[pid] = S.role; S.removed[pid] = true; delete S.added[pid]; delete S.edits[pid]; Object.keys(S.swaps).forEach(function (k) { if (k === pid || S.swaps[k].to === pid) delete S.swaps[k]; }); changed(); toast(pname(pid) + ' removed. It’s listed under Not ordering tonight.'); break;
      case 'readd': (S.editedBy = S.editedBy || {})[pid] = S.role; delete S.removed[pid]; S.added[pid] = true; if (eng.suggestion(pid).qty === 0 && S.edits[pid] == null) S.edits[pid] = 1; changed(); break;
      case 'addproduct':
        var v = (document.getElementById('addpid') || {}).value || '';
        var found = eng.catalogue().filter(function (x) { return pname(x).toLowerCase() === v.trim().toLowerCase(); })[0];
        if (!found) { toast('Pick a product from the list.'); return; }
        (S.editedBy = S.editedBy || {})[found] = S.role; delete S.removed[found]; S.added[found] = true; if (eng.suggestion(found).qty === 0) S.edits[found] = 1; changed(); toast(pname(found) + ' added.'); break;
      case 'showall': S.showAll = !S.showAll; render(); break;
      case 'paper': S.adding = null; openPaper(); break;
      case 'addopen': S.adding = { q: '' }; addModal(); break;
      case 'aqstep':
        var si = document.getElementById('aq-' + pid); if (!si) return;
        si.value = Math.max(+si.min || 0, Math.round(+si.value || 0) + (+t.getAttribute('data-d'))); syncAddBtn(pid); break;
      case 'addpick':
        if (t.disabled || locked()) return;
        var inp = document.getElementById('aq-' + pid), wasIn = inp && inp.getAttribute('data-cur') !== '';
        var want = Math.max(wasIn ? 0 : 1, Math.round(+(inp && inp.value) || 0));
        if (wasIn) {
          (S.editedBy = S.editedBy || {})[pid] = S.role; if (want === 0) { S.removed[pid] = true; delete S.added[pid]; delete S.edits[pid]; changed(); toast(pname(pid) + ' removed from the basket.'); }
          else { delete S.removed[pid]; S.added[pid] = true; setEdit(pid, want); toast(pname(pid) + ' updated to ' + want + '.'); }
        } else {
          delete S.removed[pid]; S.added[pid] = true;
          var sq = eng.suggestion(pid).qty; if (want !== sq) S.edits[pid] = want; else delete S.edits[pid];
          changed(); toast(pname(pid) + ' added (' + want + ').');
        }
        refreshAddRow(pid); break;
      case 'closepaper': S.paper = null; closeModal(); break;
      case 'rescan': S.paper = { open: true, step: 'upload' }; paperModal(); break;
      case 'userecent':
        var pg = recentPages().filter(function (x) { return x.id === t.getAttribute('data-id'); })[0];
        if (pg) { newPage({ source: 'upload', read: true, image: pg.image, aspect: pg.aspect, engine: pg.engine, lines: pg.lines }); S.paper = { open: true, step: 'review' }; changed(); paperModal(); }
        break;
      case 'readnb':
        newPage({ source: 'sample' }); S.paper = { open: true, step: 'reading' }; paperModal();
        setTimeout(function () { S.notebook.read = true; if (S.paper) { S.paper.step = 'review'; paperModal(); } }, 900); break;
      case 'nbaddline':
        S.notebook.extra = (S.notebook.extra || []).concat([{ id: 'x' + Date.now(), raw: '', read: '', pid: null, qty: null, conf: 0, cands: [], kind: 'unreadable', src: 'extra' }]);
        paperModal(); break;
      case 'mergenb':
        mergePage(); changed(); S.paper = null; closeModal(); toast('Paper list added. ' + S.notebook.summary); break;
      case 'mode': S.mode = t.getAttribute('data-mode'); S.forced = {}; changed(); break;
      case 'alts': alternativesModal(pid); break;
      case 'compare': S.tab = 'plan'; render(); window.scrollTo(0, 0); alternativesModal(pid); break;
      case 'force': S.forced[pid] = t.getAttribute('data-sid'); closeModal(); changed(); toast('Plan updated for the whole basket.'); break;
      case 'unforce': delete S.forced[pid]; closeModal(); changed(); break;
      case 'clearforced': S.forced = {}; changed(); break;
      case 'assumptions': assumptions(); break;
      case 'defaults': S.settings = Object.assign({}, Engine.DEFAULTS); engine(); changed(); assumptions(); break;
      case 'close': S.paper = null; S.adding = null; closeModal(); break;
      case 'share-order': copyOrderLink(); break;
      case 'rolemenu': document.getElementById('rolemenu').classList.toggle('open'); break;
      case 'role': S.role = t.getAttribute('data-role'); render(); toast('Now viewing as ' + PEOPLE[S.role].name + '.'); break;
      case 'takeover': if (S.role !== 'mona' || S.status !== 'draft') return; takeoverModal(); break;
      case 'confirmtakeover': S.takenOver = { at: now() }; S.tab = 'basket'; S.log.push({ at: now(), who: PEOPLE.mona.name, what: 'Took over the order from Karim' }); closeModal(); render(); window.scrollTo(0, 0); toast('You’re in charge of tonight’s order. Karim can see that.'); break;
      case 'handback': S.takenOver = null; S.log.push({ at: now(), who: PEOPLE.mona.name, what: 'Handed the order back to Karim' }); render(); window.scrollTo(0, 0); toast('Handed back to Karim.'); break;
      case 'monaedit': S.monaEdit = true; S.tab = 'basket'; render(); window.scrollTo(0, 0); break;
      case 'monasummary': S.monaEdit = false; render(); window.scrollTo(0, 0); break;
      case 'send': if (S.takenOver) return; S.status = 'awaiting'; S.sentAt = now(); S.monaEdit = false; render(); toast(sync.canShare() ? 'Sent. Dr. Mona can review it from the shared order link.' : 'Sent. Switch to Dr. Mona (avatar menu) to review it.'); break;
      case 'approve': if (S.role !== 'mona') return; approveModal(); break;
      case 'confirmapprove': placeOrders(); break;
      case 'reset':
        if (locked() && S.status !== 'submitted') return;
        if (S.status !== 'submitted' && !confirm('Start over? Your edits and paper list will be cleared.')) return;
        var role = S.role; S = fresh(); S.role = role; engine(); changed(); break;
    }
  });
  document.addEventListener('toggle', function (ev) {
    var d = ev.target; if (!d || d.tagName !== 'DETAILS') return;
    if (d.classList.contains('rsup')) S.rsupOpen = d.open;
    if (d.classList.contains('rord')) { (S.rordOpen = S.rordOpen || {})[d.getAttribute('data-sid')] = d.open; }
    if (d.classList.contains('rsup') || d.classList.contains('rord')) save();
  }, true);
  document.addEventListener('change', function (ev) {
    var t = ev.target, a = t.getAttribute('data-act'), set = t.getAttribute('data-set');
    if (a === 'qty') setEdit(t.getAttribute('data-pid'), t.value);
    if (a === 'swapqty' && S.swapDraft) setSwapPacks(t.value);
    if (a === 'nbdecide') { var id = t.getAttribute('data-id'); S.notebook.decisions[id] = Object.assign({}, S.notebook.decisions[id], { v: t.value }); save(); paperModal(); }
    if (a === 'upload' && t.files && t.files[0]) readPhoto(t.files[0]);
    if (a === 'nbpid') { var id2 = t.getAttribute('data-id'); S.notebook.decisions[id2] = Object.assign({}, S.notebook.decisions[id2], { pid: t.value || null }); save(); paperModal(); }
    if (a === 'nbqty') { var id3 = t.getAttribute('data-id'); S.notebook.decisions[id3] = Object.assign({}, S.notebook.decisions[id3], { qty: t.value === '' ? null : +t.value }); save(); paperModal(); }
    if (a === 'pay') { S.payment[t.getAttribute('data-sid')] = t.value; save(); }
    if (set) {
      var s = S.settings;
      if (set === 'weekday') s.weekday = t.value;
      else if (set === 'switchThreshold') s.switchThreshold = (+t.value || 20) / 100;
      else if (set === 'sup') { var ex = s.excludedSuppliers || []; s.excludedSuppliers = t.checked ? ex.filter(function (x) { return x !== t.value; }) : ex.concat([t.value]); }
      else s[set] = +t.value;
      S.forced = {}; engine(); changed(); assumptions();
    }
  });

  // Typing in the swap counter updates the preview live; the value is clamped when the field loses focus.
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t.getAttribute('data-act') === 'swapqty' && S.swapDraft && t.value !== '') setSwapPacks(t.value, true);
    if (t.id && t.id.indexOf('aq-') === 0) syncAddBtn(t.id.slice(3));
    if (t.getAttribute('data-act') === 'addq' && S.adding) { S.adding.q = t.value; var lst = document.getElementById('addlist'); if (lst) lst.innerHTML = addRows(t.value); var lab = lst && lst.previousElementSibling; if (lab) lab.textContent = t.value ? 'Best matches' : 'Not in the basket yet, most urgent first'; }
  });
  // Dialog keyboard: Esc closes, Tab stays inside, Enter in the swap counter applies.
  document.addEventListener('keydown', function (ev) {
    if (!modalOpen()) return;
    if (ev.key === 'Escape') { ev.preventDefault(); S.paper = null; S.adding = null; closeModal(); return; }
    if (ev.key === 'Enter' && ev.target.id && ev.target.id.indexOf('aq-') === 0) {
      ev.preventDefault(); var ab = document.getElementById('ab-' + ev.target.id.slice(3)); if (ab && !ab.disabled) ab.click();
      return;
    }
    if (ev.key === 'Enter' && ev.target.id === 'swapqty') {
      ev.preventDefault(); setSwapPacks(ev.target.value);
      var ap = document.getElementById('swapapply'); if (ap && !ap.disabled) applySwap(S.swapDraft.packs);
      return;
    }
    if (ev.key === 'Tab') {
      var f = focusables(); if (!f.length) return;
      var first = f[0], last = f[f.length - 1], inside = document.querySelector('#modal .dialog').contains(document.activeElement);
      if (ev.shiftKey && (document.activeElement === first || !inside)) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && (document.activeElement === last || !inside)) { ev.preventDefault(); first.focus(); }
    }
  });

  var localRole = sync.role();
  S.role = Object.hasOwn(PEOPLE, localRole) ? localRole : 'assistant';
  sync.start().then(render);
  window.__smartOrder = { state: function () { return S; }, engine: function () { return eng; }, plan: currentPlan, basket: basket };
})();
