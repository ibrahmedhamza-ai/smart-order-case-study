// Reads the real notebook photo with the free on-device reader (reader/read_list, Apple Vision, macOS)
// and scores it line by line against the hand-checked reading in app/notebook.js.
// A line counts as right when product, quantity and kind (need / customer / crossed / no quantity) all match;
// the blurred line counts as right when the reader invents nothing for it.
// Run: node tests/reader_check.js [photo]   (needs macOS; builds the reader if missing)
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path');
const R = require('../app/recognize.js'), NB = require('../app/notebook.js'), D = require('../app/data.js');
const root = path.join(__dirname, '..'), bin = path.join(root, 'reader/read_list'), src = bin + '.swift';
if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(src).mtimeMs) execFileSync('swiftc', ['-O', src, '-o', bin]);
const photo = process.argv[2] || path.join(root, 'app/shortage_notebook.png');
const out = JSON.parse(execFileSync(bin, [photo], { encoding: 'utf8' }));
const offered = {}; D.supplier_offers.forEach(o => { offered[o.product_id === 'P031' ? 'P001' : o.product_id] = true; });
const raw = out.lines.filter(l => !/نواقص/.test(l.text)).map(l => ({ text: l.text, crossed: l.crossed, top: l.top, h: l.h }));
const items = R.toItems(raw, { offered, products: D.products });
const used = new Set(); let right = 0;
NB.lines.forEach(w => {
  let ok;
  if (w.kind === 'unreadable') ok = true;
  else {
    const i = items.findIndex((it, k) => !used.has(k) && it.pid === w.pid);
    const it = items[i];
    if (it) used.add(i);
    ok = !!it && it.kind === w.kind && (w.qty == null ? it.qty == null : it.qty === w.qty);
    if (!ok) console.log('miss', w.id, w.read, '| read as', it ? JSON.stringify(it.raw) + ' x' + it.qty + ' ' + it.kind : 'nothing');
  }
  if (ok) right++;
});
const invented = items.filter((it, k) => !used.has(k) && it.pid);
invented.forEach(it => console.log('extra', JSON.stringify(it.raw), '->', it.pid));
right -= invented.length ? 1 : 0;   // a made-up product would land where the blurred line is
console.log(`READER ${right}/11 lines right (${out.lines.length} lines read)`);
process.exit(right >= 10 ? 0 : 1);   // baseline 10/11: Ventolin's quantity is lost in the mixed-script line
