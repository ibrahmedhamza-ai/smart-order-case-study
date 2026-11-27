// Cross-checks the engine's search against an exact MILP (HiGHS, installed with `npm install`).
// Same objective: paid goods + delivery fees + expected late/cancel cost + per-delivery handling. Coverage first.
const path = require('path');
const E = require('../app/engine.js'), D = require('../app/data.js');
// Run `npm install` in the repo root first.
const highsPath = require.resolve('highs');
(async () => {
  const highs = await require(highsPath)();
  const e = new E(D);
  const L = e.catalogue().map(pid => { const r = pid === 'P010' ? 2 : 0; return { pid, qty: e.suggestion(pid, r).qty, reserved: r }; }).filter(l => l.qty > 0);
  for (const mode of [{ name: 'recommended', o: {} }, { name: 'paper', o: { riskPricing: false, handling: 0 } }]) {
    const risk = mode.o.riskPricing !== false, handling = mode.o.handling ?? e.s.orderHandlingEgp;
    const obj = [], rows = [], ints = [], bins = [];
    const supRows = {};
    L.forEach((l, i) => {
      const cov = [];
      // best offer per supplier (P031 alias can give two offers for one supplier)
      const by = {}; (e.offers[l.pid] || []).forEach(o => { if (!by[o.sid] || o.net < by[o.sid].net) by[o.sid] = o; });
      Object.values(by).forEach(o => {
        const cap = e.offerCap(o, l.qty); if (cap <= 0) return;
        const rc = e.riskCost(l.pid, o.sid, l.reserved);
        const others = (e.offers[l.pid] || []).filter(x => x.sid !== o.sid);
        const fb = others.length ? Math.min(...others.map(x => x.net)) : o.net;
        const rTot = rc.egp + e.suppliers[o.sid].cancel * Math.max(0, fb - o.net) * l.qty;
        const n = `n_${i}_${o.sid}`, f = `f_${i}_${o.sid}`, g = `g_${i}_${o.sid}`;
        const perPack = risk ? rTot / l.qty : 0;
        obj.push(`+ ${(o.net + perPack).toFixed(6)} ${n}`, `+ ${perPack.toFixed(6)} ${f}`);
        ints.push(n, f, g);
        cov.push(`+ ${n} + ${f}`);
        if (o.bonus) { rows.push(`b1_${i}_${o.sid}: ${o.bonus.buy} ${g} - ${n} <= 0`, `b2_${i}_${o.sid}: ${f} - ${o.bonus.free} ${g} = 0`); }
        else rows.push(`b0_${i}_${o.sid}: ${f} = 0`, `b3_${i}_${o.sid}: ${g} = 0`);
        rows.push(`cap_${i}_${o.sid}: ${n} + ${f} - ${cap} y_${o.sid} <= 0`);
        (supRows[o.sid] = supRows[o.sid] || []).push(`+ ${o.net} ${n}`);
      });
      obj.push(`+ 1000000 u_${i}`); ints.push(`u_${i}`);
      rows.push(`cov_${i}: ${cov.join(' ') || ''} + u_${i} = ${l.qty}`);
    });
    Object.keys(supRows).forEach(sid => {
      const s = e.suppliers[sid];
      obj.push(`+ ${s.fee + handling} y_${sid}`); bins.push(`y_${sid}`);
      rows.push(`min_${sid}: ${supRows[sid].join(' ')} - ${s.min} y_${sid} >= 0`);
    });
    const lp = `Minimize\n obj: ${obj.join(' ')}\nSubject To\n ${rows.join('\n ')}\nBounds\n${bins.map(b => ` 0 <= ${b} <= 1`).join('\n')}\nGenerals\n ${ints.join(' ')}\nBinaries\n ${bins.join(' ')}\nEnd`;
    const r = highs.solve(lp, { output_flag: false, mip_rel_gap: 0 });
    const p = e.plan(L, mode.o);
    const engineObj = p.objective + p.uncoveredPacks * 1e6;
    if (process.env.SHOW) { const cols = Object.entries(r.Columns).filter(([k, v]) => v.Primal > 0.5 && !k.startsWith("g_")).map(([k, v]) => k.replace(/_(\d+)_/, (m, i) => "_" + L[i].pid + "_") + "=" + Math.round(v.Primal)); console.log(cols.join(" ")); p.orders.forEach(o => console.log(o.sid, o.lines.map(l => l.pid + "x" + l.qty + (l.free ? "(" + l.free + "f)" : "")).join(" "))); }
    console.log(mode.name.padEnd(12), 'MILP', r.Status, r.ObjectiveValue.toFixed(2), ' engine', engineObj.toFixed(2), ' gap', (engineObj - r.ObjectiveValue).toFixed(2));
  }
})().catch(err => { console.error(err); process.exit(1); });
