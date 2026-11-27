// Dumps the basket and the three plans, Without Delta (no notebook, and with the default notebook decisions) as JSON for independent checking.
const E = require('../app/engine.js'), D = require('../app/data.js');
const e = new E(D);
function lines(reserveZithro) {
  return e.catalogue().map(pid => { const r = reserveZithro && pid === 'P010' ? 2 : 0; const s = e.suggestion(pid, r); return { pid, qty: s.qty, reserved: r }; }).filter(l => l.qty > 0);
}
const L = lines(true);
const P = e.plans(L);
const out = { lines: L, plans: {} };
for (const k in P) out.plans[k] = { cash: P[k].cash, riskEgp: P[k].riskEgp, uncovered: P[k].uncovered, orders: P[k].orders.map(o => ({ sid: o.sid, goods: o.goods, fee: o.fee, total: o.total, eta: o.eta, lines: o.lines.map(l => ({ pid: l.pid, listedAs: l.listedAs, qty: l.qty, paid: l.paid, total: l.total })) })) };
// An alternative: force Panadol Extra to Nile Med (whole-basket re-plan)
const alt = e.plan(L, { forced: { P001: 'S1' } });
out.alt = { cash: alt.cash, uncovered: alt.uncovered, orders: alt.orders.map(o => ({ sid: o.sid, goods: o.goods, fee: o.fee, total: o.total, lines: o.lines.map(l => ({ pid: l.pid, listedAs: l.listedAs, qty: l.qty, paid: l.paid, total: l.total })) })) };
// Without Delta: the same basket with Delta (S2) excluded, as the app's fourth plan.
const nd = e.plan(L, { excluded: ['S2'] });
out.nodelta = { cash: nd.cash, uncovered: nd.uncovered, orders: nd.orders.map(o => ({ sid: o.sid, goods: o.goods, fee: o.fee, total: o.total, lines: o.lines.map(l => ({ pid: l.pid, listedAs: l.listedAs, qty: l.qty, paid: l.paid, total: l.total })) })) };
// A substitute swap: move 2 packs of Crestor (P019) to Rosuvast (P020), converted by tablet count in the app's way.
const SW = { from: 'P019', to: 'P020', packs: 2 };
const conv = Math.ceil(SW.packs * +e.products[SW.from].units_per_pack / +e.products[SW.to].units_per_pack);
const LS = L.map(l => Object.assign({}, l));
const a = LS.find(l => l.pid === SW.from); a.qty -= SW.packs;
const b = LS.find(l => l.pid === SW.to); if (b) b.qty += conv; else LS.push({ pid: SW.to, qty: conv, reserved: 0 });
const sp = e.plan(LS.filter(l => l.qty > 0), {});
out.swap = { spec: SW, conv, lines: LS.filter(l => l.qty > 0), plan: { cash: sp.cash, uncovered: sp.uncovered, orders: sp.orders.map(o => ({ sid: o.sid, goods: o.goods, fee: o.fee, total: o.total, lines: o.lines.map(l => ({ pid: l.pid, listedAs: l.listedAs, qty: l.qty, paid: l.paid, total: l.total })) })) } };
process.stdout.write(JSON.stringify(out));
