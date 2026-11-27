// Reads the original CSVs (read-only) and writes app/data.js for the browser and tests.
import fs from 'node:fs';
// The data pack sits next to this file (submission copy) or one folder up (working copy).
const dir = fs.existsSync(new URL('./data/products.csv', import.meta.url)) ? new URL('./data/', import.meta.url) : new URL('../data/', import.meta.url);
function parse(name) {
  const text = fs.readFileSync(new URL(name, dir), 'utf8').trim();
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  row.push(cur); rows.push(row);
  const [h, ...body] = rows;
  return body.map(r => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}
const files = ['products', 'sales_weekly_12w', 'stock_on_hand', 'suppliers', 'supplier_offers', 'purchases_90d', 'open_orders'];
const data = Object.fromEntries(files.map(f => [f, parse(f + '.csv')]));
const out = '/* Generated from data/*.csv by build-data.mjs. Do not edit. */\n' +
  '(function(g){var D=' + JSON.stringify(data) + ';if(typeof module!=="undefined")module.exports=D;else g.CASE_DATA=D;})(this);\n';
fs.writeFileSync(new URL('./app/data.js', import.meta.url), out);
console.log(Object.entries(data).map(([k, v]) => k + ':' + v.length).join(' '));
