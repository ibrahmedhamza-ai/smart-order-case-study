"""Independent check of Smart Order plans against the raw CSVs, using Decimal. Does not import the app's engine."""
import csv, json, subprocess, sys
from decimal import Decimal as D, ROUND_HALF_UP
from pathlib import Path
here = Path(__file__).resolve().parents[1]
root = here / 'data' if (here / 'data' / 'products.csv').exists() else here.parent / 'data'
rd = lambda f: list(csv.DictReader(open(root / f, encoding='utf-8')))
sup = {s['supplier_id']: s for s in rd('suppliers.csv')}
offers = {(o['supplier_id'], o['product_id']): o for o in rd('supplier_offers.csv')}
out = json.loads(subprocess.check_output(['node', str(Path(__file__).with_name('dump_plans.js'))]))
q2 = lambda x: x.quantize(D('0.01'), rounding=ROUND_HALF_UP)
fails = 0
def check(name, plan, need):
    global fails
    got = {}
    total = D(0)
    for o in plan['orders']:
        s = sup[o['sid']]; goods = D(0)
        for l in o['lines']:
            off = offers[(o['sid'], l['listedAs'])]
            net = q2(D(off['list_price_egp']) * (1 - D(off['discount_pct']) / 100))
            paid = l['qty']
            if off['bonus']:
                b, f = map(int, off['bonus'].split('+'))
                n = l['qty'] - (l['qty'] // (b + f)) * f
                if n >= b: paid = n
            assert paid == l['paid'], (name, l)
            assert l['qty'] <= int(off['packs_available']), ('availability', name, l)
            line = q2(net * paid)
            if line != q2(D(str(l['total']))): print('LINE MISMATCH', name, l, line); fails += 1
            goods += line
            pid = 'P001' if l['pid'] == 'P031' else l['pid']
            got[pid] = got.get(pid, 0) + l['qty']
        if goods < D(s['min_order_egp']): print('MIN NOT MET', name, o['sid'], goods); fails += 1
        if q2(goods) != q2(D(str(o['goods']))): print('GOODS MISMATCH', name, o['sid'], goods, o['goods']); fails += 1
        total += goods + D(s['delivery_fee_egp'])
    if q2(total) != q2(D(str(plan['cash']))): print('TOTAL MISMATCH', name, total, plan['cash']); fails += 1
    unc = {u['pid']: u['qty'] for u in plan.get('uncovered', [])}
    for l in need:
        if got.get(l['pid'], 0) + unc.get(l['pid'], 0) != l['qty']: print('COVERAGE MISMATCH', name, l, got.get(l['pid'])); fails += 1
    print(f"{name:12s} EGP {q2(total):>10}  " + ', '.join(f"{o['sid']} {o['total']}" for o in plan['orders']) + (f"  uncovered {unc}" if unc else ''))
for k, p in out['plans'].items(): check(k, p, out['lines'])
check('alt P001->S1', out['alt'], out['lines'])
check('nodelta', out['nodelta'], out['lines'])
if any(o['sid'] == 'S2' for o in out['nodelta']['orders']): print('DELTA IN WITHOUT DELTA'); fails += 1
d = D(str(out['alt']['cash'])) - D(str(out['plans']['recommended']['cash']))
print('Alternative (Panadol Extra from Nile Med) vs recommended: EGP', q2(d))
# Substitute swap: recompute the tablet conversion from products.csv and check the swapped basket and its plan.
prod = {p['product_id']: p for p in rd('products.csv')}
sw = out['swap']; spec = sw['spec']
tabs = spec['packs'] * int(prod[spec['from']]['units_per_pack']); per = int(prod[spec['to']]['units_per_pack'])
conv = -(-tabs // per)
if conv != sw['conv'] or conv * per < tabs: print('SWAP CONVERSION MISMATCH', conv, sw['conv']); fails += 1
base = {l['pid']: l['qty'] for l in out['lines']}; exp = dict(base)
exp[spec['from']] -= spec['packs']; exp[spec['to']] = exp.get(spec['to'], 0) + conv
got_lines = {l['pid']: l['qty'] for l in sw['lines']}
if {k: v for k, v in exp.items() if v > 0} != got_lines: print('SWAP BASKET MISMATCH', exp, got_lines); fails += 1
check('swap ' + spec['from'] + '->' + spec['to'], sw['plan'], sw['lines'])
print(f"Swap {spec['packs']} {prod[spec['from']]['name']} -> {conv} {prod[spec['to']]['name']} ({tabs} tablets): EGP", q2(D(str(sw['plan']['cash'])) - D(str(out['plans']['recommended']['cash']))))
print('FAILURES', fails); sys.exit(1 if fails else 0)
