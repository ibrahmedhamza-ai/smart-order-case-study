/*
 * Smart Order planning engine. Plain JS so the same file runs in the browser and in Node tests.
 *
 * Two jobs:
 *   1. Suggest a basket from Pulse sales + stock (forecast, usable stock, inbound, reservations).
 *   2. Build the best supplier plan for the confirmed basket.
 *
 * "Best" = cover every confirmed pack we can, then minimise
 *          cash payable (net goods + delivery fees)
 *        + expected lost sales from late or cancelled deliveries (reliability priced in, in EGP).
 * Values marked GUESS are assumptions the pharmacist can change in the Assumptions panel.
 */
(function (g) {
  'use strict';

  var DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var ALIASES = { P031: 'P001' }; // P031 "PANADOL EXTRA 24TAB." is the same pack as P001 (same ingredient, strength, pack)

  var DEFAULTS = {
    todayISO: '2026-11-22',
    weekday: 'Sun',          // The brief and notebook say Saturday, but 22 Nov 2026 is a Sunday, sales weeks start on Sundays and
                             // Nile Med's open orders are due Tue 24 (a Nile Med delivery day). We follow the calendar.
    switchThreshold: 0.2,    // GUESS: use the 12-week average unless the last 4 weeks differ by more than 20%.
    minWeeklyForTrend: 3,    // GUESS: below 3 packs a week there are too few sales to call a trend.
    coverDays: 7,            // GUESS: order up to 7 days of demand (a weekly rhythm; she can top up any evening).
    lostSalePct: 35,         // GUESS: a lost sale costs ~35% of list price (margin + customer who may not come back).
    rebuyDays: 2,            // GUESS: if a line is cancelled, ~2 more days to get it from someone else.
    expiryBufferDays: 14,    // GUESS: stock must sell at least 2 weeks before expiry to count as usable.
    orderHandlingEgp: 40,    // GUESS: each extra delivery costs ~EGP 40 of staff time to receive, check and file.
    riskPricing: true,
    excludedSuppliers: []
  };

  function r2(x) { return Math.round(x * 100) / 100; }
  function isoToUTC(iso) { var p = iso.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2] || 1); }
  function daysBetween(aIso, bIso) { return Math.round((isoToUTC(bIso) - isoToUTC(aIso)) / 86400000); }
  function addDays(iso, n) { return new Date(isoToUTC(iso) + n * 86400000).toISOString().slice(0, 10); }
  function endOfMonth(ym) { var p = ym.split('-').map(Number); return new Date(Date.UTC(p[0], p[1], 0)).toISOString().slice(0, 10); }

  function Engine(data, settings) {
    this.data = data;
    this.s = Object.assign({}, DEFAULTS, settings || {});
    this._index();
  }

  Engine.DEFAULTS = DEFAULTS;
  Engine.ALIASES = ALIASES;
  Engine.DAY_NAMES = DAY_NAMES;
  Engine.addDays = addDays;
  Engine.daysBetween = daysBetween;

  Engine.prototype._index = function () {
    var d = this.data, self = this;
    this.products = {}; d.products.forEach(function (p) { self.products[p.product_id] = p; });
    this.suppliers = {}; d.suppliers.forEach(function (s) {
      s.min = +s.min_order_egp; s.fee = +s.delivery_fee_egp; s.cancel = +s.lines_cancelled_after_accept_pct_90d / 100;
      s.lead = +s.actual_avg_lead_time_days_90d; s.promised = +s.promised_lead_time_days;
      self.suppliers[s.supplier_id] = s;
    });
    this.sales = {};
    d.sales_weekly_12w.forEach(function (r) { (self.sales[r.product_id] = self.sales[r.product_id] || []).push(r); });
    Object.keys(this.sales).forEach(function (k) { self.sales[k].sort(function (a, b) { return a.week_start < b.week_start ? -1 : 1; }); });
    this.offers = {};
    d.supplier_offers.forEach(function (o) {
      var pid = ALIASES[o.product_id] || o.product_id;
      var m = /^(\d+)\+(\d+)$/.exec((o.bonus || '').trim());
      var exp = /expiry (\d{4}-\d{2})/.exec(o.note || '');
      var off = {
        sid: o.supplier_id, pid: pid, listedAs: o.product_id,
        list: +o.list_price_egp, disc: +o.discount_pct,
        net: r2(+o.list_price_egp * (1 - +o.discount_pct / 100)),
        bonus: m ? { buy: +m[1], free: +m[2] } : null,
        avail: +o.packs_available, note: o.note || '',
        expiry: exp ? endOfMonth(exp[1]) : null
      };
      (self.offers[pid] = self.offers[pid] || []).push(off);
    });
  };

  // ---------- dates and delivery ----------
  Engine.prototype.todayDow = function () { return DAY_NAMES.indexOf(this.s.weekday); };
  Engine.prototype.dowOf = function (iso) { return (this.todayDow() + daysBetween(this.s.todayISO, iso) % 7 + 7) % 7; };
  Engine.prototype.dayLabel = function (iso) {
    var p = iso.split('-');
    var mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+p[1] - 1];
    return DAY_NAMES[this.dowOf(iso)] + ' ' + (+p[2]) + ' ' + mon;
  };
  // Order is sent tonight after closing. Arrival = today + rounded-up lead time, moved to the next delivery day.
  Engine.prototype.eta = function (sid, usePromised) {
    var s = this.suppliers[sid];
    var lead = Math.max(1, Math.ceil(usePromised ? s.promised : s.lead));
    var iso = addDays(this.s.todayISO, lead);
    if (s.delivery_days !== 'Daily' && s.delivery_days !== 'On request') {
      for (var i = 0; i < 7; i++) {
        if (s.delivery_days.indexOf(DAY_NAMES[this.dowOf(iso)]) >= 0) break;
        iso = addDays(iso, 1);
      }
    }
    return iso;
  };
  Engine.prototype.etaDays = function (sid, usePromised) { return daysBetween(this.s.todayISO, this.eta(sid, usePromised)); };

  // ---------- demand, stock, basket ----------
  Engine.prototype.forecast = function (pid) {
    var rows = this.sales[pid] || [];
    var v = rows.map(function (r) { return +r.packs_sold; });
    if (!v.length) return { weekly: 0, daily: 0, avg4: 0, avg12: 0, trend: 0, weeks: v, noData: true };
    var avg12 = v.reduce(function (a, b) { return a + b; }, 0) / v.length;
    var last4 = v.slice(-4); var avg4 = last4.reduce(function (a, b) { return a + b; }, 0) / last4.length;
    // Rule: 12-week average by default; switch to the last 4 weeks when they differ by more than the threshold.
    // Volume floor: under minWeeklyForTrend packs a week, a % change is noise (Omega 3: 1.6 -> 2.5 reads as +58%).
    var trend = avg12 ? avg4 / avg12 - 1 : 0;
    var switched = Math.abs(trend) > this.s.switchThreshold && Math.max(avg12, avg4) >= this.s.minWeeklyForTrend;
    var weekly = switched ? avg4 : avg12;
    return { weekly: weekly, daily: weekly / 7, avg4: avg4, avg12: avg12, trend: trend, basis: switched ? '4w' : '12w',
      falling: switched && trend < 0, rising: switched && trend > 0, weeks: v, total: v.reduce(function (a, b) { return a + b; }, 0) };
  };

  // Usable stock: sold first-expiry-first; packs that cannot sell before (expiry - buffer) are at risk, not usable.
  Engine.prototype.stock = function (pid) {
    var self = this, f = this.forecast(pid);
    var batches = this.data.stock_on_hand.filter(function (b) { return (ALIASES[b.product_id] || b.product_id) === pid; })
      .map(function (b) { return { batch: b.batch, qty: +b.packs_on_hand, expiry: b.expiry_date, dte: daysBetween(self.s.todayISO, b.expiry_date) }; })
      .sort(function (a, b) { return a.dte - b.dte; });
    var cum = 0, usable = 0, atRisk = 0, onHand = 0;
    batches.forEach(function (b) {
      onHand += b.qty;
      var capacity = f.daily * Math.max(0, b.dte - self.s.expiryBufferDays) - cum;
      var take = Math.min(b.qty, Math.max(0, Math.floor(capacity)));
      b.usable = take; b.atRisk = b.qty - take;
      cum += take; usable += take; atRisk += b.qty - take;
    });
    return { onHand: onHand, usable: usable, atRisk: atRisk, batches: batches };
  };

  Engine.prototype.inbound = function (pid) {
    var self = this, horizon = addDays(this.s.todayISO, this.s.coverDays);
    return this.data.open_orders.filter(function (o) { return o.product_id === pid && o.expected_delivery <= horizon; })
      .map(function (o) { return { qty: +o.packs, date: o.expected_delivery, sid: o.supplier_id, status: o.status, day: daysBetween(self.s.todayISO, o.expected_delivery) }; });
  };

  // Suggested packs to order now, before any notebook input.
  Engine.prototype.suggestion = function (pid, reserved) {
    reserved = reserved || 0;
    var f = this.forecast(pid), st = this.stock(pid), inb = this.inbound(pid);
    var inbound = inb.reduce(function (a, o) { return a + o.qty; }, 0);
    var target = Math.ceil(f.daily * this.s.coverDays);
    var available = st.usable - reserved + inbound;
    var qty = f.daily > 0 ? Math.max(0, Math.ceil(target - available)) : 0;
    var daysLeft = f.daily > 0 ? Math.max(0, st.usable - reserved) / f.daily : Infinity;
    return { pid: pid, qty: qty, target: target, forecast: f, stock: st, inbound: inbound, inboundList: inb, reserved: reserved, daysLeft: daysLeft };
  };

  Engine.prototype.catalogue = function () {
    var self = this;
    return this.data.products.filter(function (p) { return !ALIASES[p.product_id]; }).map(function (p) { return p.product_id; })
      .filter(function (pid) { return !!self.products[pid]; });
  };

  // Products with the same active ingredient, strength and form (a different brand or generic of the same medicine).
  Engine.prototype.substitutes = function (pid) {
    var p = this.products[pid], self = this;
    if (!p) return [];
    return this.catalogue().filter(function (q) {
      var o = self.products[q];
      return q !== pid && o.active_ingredient === p.active_ingredient && o.strength === p.strength && o.form === p.form;
    });
  };
  Engine.prototype.bestNet = function (pid) {
    var o = (this.offers[pid] || []).slice().sort(function (a, b) { return a.net - b.net; })[0];
    return o ? o.net : null;
  };

  // Projected stockout days (in packs of demand lost) before an arrival on day T, given current stock and inbound.
  Engine.prototype.lostPacksBefore = function (pid, T, reserved) {
    var f = this.forecast(pid); if (!f.daily) return 0;
    var st = this.stock(pid), inb = this.inbound(pid);
    var s = st.usable - (reserved || 0), lost = 0;
    for (var d = 1; d < T; d++) {
      inb.forEach(function (o) { if (o.day === d) s += o.qty; });
      if (s >= f.daily) { s -= f.daily; } else { lost += f.daily - Math.max(0, s); s = 0; }
    }
    return lost;
  };

  // Expected EGP of lost sales if this line is bought from supplier sid (reliability priced in).
  Engine.prototype.riskCost = function (pid, sid, reserved) {
    var s = this.suppliers[sid], p = this.products[pid];
    var T = this.etaDays(sid);
    var onTime = this.lostPacksBefore(pid, T, reserved);
    var ifCancelled = this.lostPacksBefore(pid, T + this.s.rebuyDays, reserved);
    var lost = (1 - s.cancel) * onTime + s.cancel * ifCancelled;
    var list = (this.offers[pid] || [])[0] ? this.offers[pid][0].list : 0;
    return { egp: lost * list * this.s.lostSalePct / 100, lostPacks: lost, onTime: onTime, ifCancelled: ifCancelled, etaDays: T };
  };

  // ---------- supplier plan ----------
  function paidFor(q, bonus) {
    if (!bonus) return q;
    var n = q - Math.floor(q / (bonus.buy + bonus.free)) * bonus.free;
    return n >= bonus.buy ? n : q;
  }
  Engine.paidFor = paidFor;

  // Max packs worth buying from an offer that has a known expiry (P2P stock): must sell before expiry - buffer.
  Engine.prototype.offerCap = function (off, need) {
    var cap = off.avail;
    if (off.expiry) {
      var f = this.forecast(off.pid), st = this.stock(off.pid);
      var sellable = Math.floor(f.daily * Math.max(0, daysBetween(this.s.todayISO, off.expiry) - this.s.expiryBufferDays) - st.usable);
      cap = Math.min(cap, Math.max(0, sellable));
    }
    return Math.min(cap, need);
  };

  /*
   * lines: [{pid, qty, reserved}]  options: {riskPricing, forced:{pid:sid}, maxSuppliers, excluded:[sid]}
   * Exhaustive over supplier subsets (7 suppliers = 127 subsets). Within a subset, each line goes to its cheapest
   * effective offer (cash + risk), splitting only when stock runs out. Suppliers under their minimum are topped up
   * by moving lines to them at the least extra cost; if that fails the subset is infeasible. No filler products.
   */
  Engine.prototype.plan = function (lines, options) {
    options = options || {};
    var self = this;
    var risk = options.riskPricing !== undefined ? options.riskPricing : this.s.riskPricing;
    var handling = options.handling !== undefined ? options.handling : this.s.orderHandlingEgp;
    var forced = options.forced || {};
    var excluded = (options.excluded || this.s.excludedSuppliers || []);
    var sids = Object.keys(this.suppliers).filter(function (s) { return excluded.indexOf(s) < 0; });
    lines = lines.filter(function (l) { return l.qty > 0; });

    // Pre-compute candidate offers per line with effective cost.
    var cand = {};
    lines.forEach(function (l) {
      cand[l.pid] = (self.offers[l.pid] || []).filter(function (o) { return sids.indexOf(o.sid) >= 0; }).map(function (o) {
        var rc = self.riskCost(l.pid, o.sid, l.reserved);
        var cap = self.offerCap(o, l.qty);
        // If this supplier cancels, the line is bought again from the best other offer: part of the discount is never realised.
        var others = (self.offers[l.pid] || []).filter(function (x) { return x.sid !== o.sid; });
        var fallbackNet = others.length ? Math.min.apply(null, others.map(function (x) { return x.net; })) : o.net;
        var p = self.suppliers[o.sid].cancel;
        rc.rebuyEgp = p * Math.max(0, fallbackNet - o.net) * l.qty;
        rc.fallbackNet = fallbackNet;
        rc.total = rc.egp + rc.rebuyEgp;
        return { o: o, cap: cap, risk: rc, riskEgp: risk ? rc.total : 0 };
      }).filter(function (c) { return c.cap > 0; });
    });

    function costOf(c, q) { return paidFor(q, c.o.bonus) * c.o.net; }

    // Fill one line from the offers in the subset: forced supplier first, otherwise the cheapest way, including taking
    // exactly whole bonus groups from a bonus offer and the rest elsewhere.
    function fill(l, order, first) {
      var left = l.qty, parts = [], cost = 0;
      if (first) { parts.push({ c: first.c, q: first.q }); left -= first.q; }
      order.forEach(function (c) {
        if (left <= 0 || (first && c === first.c)) return;
        var q = Math.min(left, c.cap); parts.push({ c: c, q: q }); left -= q;
      });
      parts.forEach(function (x) { cost += costOf(x.c, x.q) + x.c.riskEgp * x.q / l.qty; });
      return { parts: parts, left: left, cost: cost };
    }
    function assignLine(l, cs) {
      var perPack = cs.slice().sort(function (a, b) {
        if (forced[l.pid]) { if (a.o.sid === forced[l.pid]) return -1; if (b.o.sid === forced[l.pid]) return 1; }
        return (costOf(a, Math.min(l.qty, a.cap)) / Math.min(l.qty, a.cap) + a.riskEgp / l.qty) - (costOf(b, Math.min(l.qty, b.cap)) / Math.min(l.qty, b.cap) + b.riskEgp / l.qty);
      });
      var best = fill(l, perPack);
      if (forced[l.pid]) return best;
      cs.forEach(function (c) {
        if (!c.o.bonus) return;
        var grp = c.o.bonus.buy + c.o.bonus.free;
        for (var k = 1; k * grp <= Math.min(c.cap, l.qty); k++) {
          var tryIt = fill(l, perPack, { c: c, q: k * grp });
          if (tryIt.left < best.left || (tryIt.left === best.left && tryIt.cost < best.cost - 1e-9)) best = tryIt;
        }
      });
      return best;
    }

    function evaluate(subset) {
      var inSet = {}; subset.forEach(function (s) { inSet[s] = true; });
      for (var fp in forced) if (!inSet[forced[fp]]) return null;
      var portions = [], uncovered = [];
      lines.forEach(function (l) {
        var cs = cand[l.pid].filter(function (c) { return inSet[c.o.sid]; });
        var best = assignLine(l, cs);
        best.parts.forEach(function (x) { portions.push({ pid: l.pid, c: x.c, qty: x.q, lineQty: l.qty, share: x.q / l.qty }); });
        var left = best.left;
        if (left > 0) uncovered.push({ pid: l.pid, qty: left, reason: cs.length || cand[l.pid].length ? 'not enough stock offered' : 'no supplier offers it' });
      });
      function goods(sid) { return portions.reduce(function (a, p) { return a + (p.c.o.sid === sid ? costOf(p.c, p.qty) : 0); }, 0); }
      // Top up suppliers under minimum by moving whole portions to them at the least extra cost.
      for (var k = 0; k < subset.length; k++) {
        var sid = subset[k], s = self.suppliers[sid];
        if (goods(sid) >= s.min) continue;
        var moves = portions.filter(function (p) { return p.c.o.sid !== sid && !forced[p.pid]; }).map(function (p) {
          var alt = cand[p.pid].filter(function (c) { return c.o.sid === sid && c.cap >= p.qty; })[0];
          if (!alt) return null;
          var extra = (costOf(alt, p.qty) + alt.riskEgp * p.share) - (costOf(p.c, p.qty) + p.c.riskEgp * p.share);
          return { p: p, alt: alt, extra: extra, adds: costOf(alt, p.qty) };
        }).filter(Boolean).sort(function (a, b) { return a.extra / a.adds - b.extra / b.adds; });
        for (var m = 0; m < moves.length && goods(sid) < s.min; m++) {
          var mv = moves[m], need = s.min - goods(sid);
          var qMove = mv.alt.o.bonus ? mv.p.qty : Math.min(mv.p.qty, Math.ceil((need - 1e-9) / mv.alt.o.net));
          if (qMove < mv.p.qty) {   // move only the packs needed to reach the minimum
            mv.p.qty -= qMove; mv.p.share = mv.p.qty / mv.p.lineQty;
            portions.push({ pid: mv.p.pid, c: mv.alt, qty: qMove, lineQty: mv.p.lineQty, share: qMove / mv.p.lineQty });
          } else mv.p.c = mv.alt;
        }
      }
      var bySup = {};
      portions.forEach(function (p) {
        var arr = (bySup[p.c.o.sid] = bySup[p.c.o.sid] || []);
        var same = arr.filter(function (x) { return x.pid === p.pid && x.c.o === p.c.o && !p.c.o.bonus; })[0];
        if (same) { same.qty += p.qty; same.share = same.qty / same.lineQty; } else if (p.qty > 0) arr.push(p);
      });
      for (var i = 0; i < subset.length; i++) {
        var id = subset[i];
        if (!bySup[id]) return null;                       // dominated by the subset without it
        if (goods(id) + 1e-9 < self.suppliers[id].min) return null;  // minimum not met
      }
      var cash = 0, riskEgp = 0;
      var orders = subset.map(function (id) {
        var s = self.suppliers[id], g = 0, rk = 0;
        var ls = bySup[id].map(function (p) {
          var paid = paidFor(p.qty, p.c.o.bonus), total = r2(paid * p.c.o.net);
          g += total; rk += p.c.risk.total * p.share;
          return { pid: p.pid, qty: p.qty, paid: paid, free: p.qty - paid, unitNet: p.c.o.net, list: p.c.o.list, disc: p.c.o.disc,
            bonus: p.c.o.bonus, listedAs: p.c.o.listedAs, note: p.c.o.note, total: total, risk: p.c.risk, riskEgp: p.c.risk.total * p.share };
        });
        g = r2(g); cash += g + s.fee; riskEgp += rk;
        return { sid: id, supplier: s, lines: ls, goods: g, fee: s.fee, total: r2(g + s.fee), min: s.min, eta: self.eta(id), etaPromised: self.eta(id, true), riskEgp: rk };
      });
      var uncoveredPacks = uncovered.reduce(function (a, u) { return a + u.qty; }, 0);
      return { orders: orders, uncovered: uncovered, uncoveredPacks: uncoveredPacks, cash: r2(cash), riskEgp: r2(riskEgp),
        objective: cash + (risk ? riskEgp : 0) + handling * subset.length, handlingEgp: handling * subset.length, suppliers: subset.length };
    }

    var best = null, n = sids.length;
    for (var mask = 1; mask < (1 << n); mask++) {
      var subset = []; for (var b = 0; b < n; b++) if (mask & (1 << b)) subset.push(sids[b]);
      if (options.maxSuppliers && subset.length > options.maxSuppliers) continue;
      var res = evaluate(subset);
      if (!res) continue;
      if (!best || res.uncoveredPacks < best.uncoveredPacks ||
        (res.uncoveredPacks === best.uncoveredPacks && (options.fewest ? (res.suppliers < best.suppliers || (res.suppliers === best.suppliers && res.objective < best.objective - 1e-6)) : res.objective < best.objective - 1e-6))) best = res;
    }
    if (!best) {
      var unc = lines.map(function (l) { return { pid: l.pid, qty: l.qty, reason: 'no feasible supplier combination' }; });
      best = { orders: [], uncovered: unc, uncoveredPacks: unc.reduce(function (a, u) { return a + u.qty; }, 0), cash: 0, riskEgp: 0, objective: 0, suppliers: 0, infeasible: true };
    }
    best.orders.sort(function (a, b) { return b.total - a.total; });
    best.requestedPacks = lines.reduce(function (a, l) { return a + l.qty; }, 0);
    best.expectedCancelledLines = r2(best.orders.reduce(function (a, o) { return a + o.lines.length * o.supplier.cancel; }, 0));
    best.lineCount = best.orders.reduce(function (a, o) { return a + o.lines.length; }, 0);
    best.latestEta = best.orders.reduce(function (a, o) { return o.eta > a ? o.eta : a; }, '');
    return best;
  };

  // Recommended plan plus two reference plans for comparison.
  Engine.prototype.plans = function (lines, forced) {
    var rec = this.plan(lines, { forced: forced });
    var paper = this.plan(lines, { riskPricing: false, handling: 0 });
    // Price the "cheapest on paper" plan's risk with the same rule, for an honest comparison.
    var fewest = this.plan(lines, { fewest: true });
    return { recommended: rec, paper: paper, fewest: fewest };
  };

  // Whole-basket effect of moving one line to another supplier (same plan mode as the current plan).
  Engine.prototype.alternatives = function (lines, forced, pid, mode) {
    var self = this, opts = Object.assign({}, mode || {});
    var base = this.plan(lines, Object.assign({}, opts, { forced: forced }));
    var current = {};
    base.orders.forEach(function (o) { o.lines.forEach(function (l) { if (l.pid === pid) current[o.sid] = true; }); });
    var bestBySup = {};
    (this.offers[pid] || []).forEach(function (o) { if (!bestBySup[o.sid] || o.net < bestBySup[o.sid].net) bestBySup[o.sid] = o; });
    return Object.keys(bestBySup).map(function (k) { return bestBySup[k]; }).filter(function (o) { return !current[o.sid] && (self.s.excludedSuppliers || []).indexOf(o.sid) < 0; }).map(function (o) {
      var f = Object.assign({}, forced); f[pid] = o.sid;
      var p = self.plan(lines, Object.assign({}, opts, { forced: f }));
      var ok = !p.infeasible && p.orders.some(function (x) { return x.sid === o.sid && x.lines.some(function (l) { return l.pid === pid; }); });
      return { sid: o.sid, offer: o, plan: p, deltaCash: r2(p.cash - base.cash), deltaRisk: r2(p.riskEgp - base.riskEgp), deltaUncovered: p.uncoveredPacks - base.uncoveredPacks, feasible: ok };
    }).sort(function (a, b) { return a.deltaCash - b.deltaCash; });
  };

  if (typeof module !== 'undefined') module.exports = Engine; else g.SmartOrderEngine = Engine;
})(this);
