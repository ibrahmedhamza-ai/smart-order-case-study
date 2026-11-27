// Checks the product matcher and line parser on the supplied notebook page and on messy variants.
// Run: node tests/recognize_check.js
const R = require('../app/recognize.js'), NB = require('../app/notebook.js'), D = require('../app/data.js');
const offered = {}; D.supplier_offers.forEach(o => { offered[o.product_id === 'P031' ? 'P001' : o.product_id] = true; });
const raw = NB.lines.map(l => ({ text: l.kind === 'unreadable' ? '… ٥ جم — ١' : l.raw, read: l.read, crossed: l.kind === 'crossed', legible: l.kind !== 'unreadable', top: l.top, h: l.h }));
const items = R.toItems(raw, { offered, prefix: 'n' });
let fail = 0;
items.forEach((it, i) => {
  const want = NB.lines[i];
  const ok = it.pid === want.pid && it.kind === want.kind && (want.qty == null ? it.qty == null : it.qty === want.qty);
  if (!ok) fail++;
  console.log((ok ? 'ok  ' : 'FAIL') + ' ' + want.id + ' ' + (it.pid || '-') + ' x' + it.qty + ' ' + it.kind + ' conf ' + it.conf.toFixed(2) + (ok ? '' : '   expected ' + want.pid + ' x' + want.qty + ' ' + want.kind));
});
// Variants a pharmacist or an OCR engine might produce.
const variants = [
  ['Panadol extra - 3', 'P001', 3], ['بانادول اكستر ٤', 'P001', 4], ['اوجمنتين شراب — ٢', 'P026', 2], ['Augmentin 1g — 5', 'P002', 5],
  ['كتافلام ـ ١٠', 'P007', 10], ['Brufen 4', 'P003', 4], ['نيكسيوم ٤٠ - ١', 'P006', 1], ['فولتارين جل — ٢', 'P024', 2],
  ['Mucosolvan syrup — 3', 'P028', 3], ['Omega 3 ?', 'P016', null], ['بنادول كولد — ٦', 'P023', 6], ['xqzt — 2', null, 2]
];
variants.forEach(([t, pid, q]) => {
  const it = R.toItems([{ text: t }], { offered })[0];
  const got = it ? it.pid : null, ok = got === pid && (it ? it.qty : null) === q;
  if (!ok) fail++;
  console.log((ok ? 'ok  ' : 'FAIL') + ' "' + t + '" -> ' + got + ' x' + (it ? it.qty : '-') + ' ' + (it ? it.kind + ' ' + it.conf.toFixed(2) : '') + (ok ? '' : '   expected ' + pid + ' x' + q));
});
console.log('FAILURES ' + fail);
process.exit(fail ? 1 : 0);
