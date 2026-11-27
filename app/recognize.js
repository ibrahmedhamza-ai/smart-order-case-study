/*
 * Reading a shortage-list photo and mapping each line to a catalogue product.
 *
 *   read(image)  -> raw lines. Claude vision when the pharmacist has added an API key in Assumptions,
 *                   otherwise Apple's free on-device text recognition via serve.py (Arabic + English).
 *                   Tesseract.js was tried and dropped: it read none of the notebook's product lines.
 *                   Every line goes through review either way.
 *   toItems(raw) -> review items: product match (with confidence and runner-up candidates), quantity, notes,
 *                   and a kind that decides how the review screen asks about it.
 *
 * Plain JS so the matcher also runs in Node tests (tests/recognize_check.js).
 */
(function (g) {
  'use strict';

  // Names as pharmacists write them: English brand, plus common Arabic spellings.
  var NAMES = {
    P001: ['panadol extra', 'بنادول اكسترا', 'بانادول اكسترا', 'بنادول اكسترا'],
    P002: ['augmentin 1 g', 'augmentin 1g', 'اوجمنتين ١ جم', 'اوجمنتين 1 جرام', 'اوجمنتين اقراص'],
    P003: ['brufen', 'بروفين'],
    P004: ['concor', 'كونكور'],
    P005: ['glucophage', 'جلوكوفاج', 'جلوكوفاچ'],
    P006: ['nexium', 'نكسيوم', 'نيكسيوم'],
    P007: ['cataflam', 'كتافلام', 'كاتافلام'],
    P008: ['antinal', 'انتينال', 'انتنال'],
    P009: ['flagyl', 'فلاجيل', 'فلاجل'],
    P010: ['zithromax', 'زيثروماكس', 'زيثرومكس'],
    P011: ['ventolin', 'فنتولين', 'فينتولين', 'ventolin بخاخ'],
    P012: ['telfast', 'تلفاست'],
    P013: ['otrivin', 'اوتريفين', 'اوتريفن'],
    P014: ['comtrex', 'كومتركس'],
    P015: ['vitacid c', 'vitacid', 'فيتاسيد سي', 'فيتاسيد'],
    P016: ['omega 3', 'omega', 'اوميجا ٣', 'اوميجا'],
    P017: ['lantus', 'lantus pen', 'لانتوس', 'لانتوس قلم'],
    P018: ['amaryl', 'اماريل'],
    P019: ['crestor', 'كريستور', 'كرستور'],
    P020: ['rosuvast', 'روزوفاست'],
    P021: ['daflon', 'دافلون'],
    P022: ['congestal', 'كونجستال', 'كونجيستال'],
    P023: ['panadol cold flu', 'panadol cold and flu', 'بنادول كولد اند فلو', 'بنادول كولد'],
    P024: ['voltaren emulgel', 'voltaren', 'فولتارين'],
    P025: ['solpadeine', 'سولبادين'],
    P026: ['augmentin 457 susp', 'augmentin syrup', 'اوجمنتين شراب', 'اوجمنتين ٤٥٧'],
    P027: ['kapron', 'كابرون'],
    P028: ['mucosolvan', 'ميوكوسولفان', 'موكوسولفان'],
    P029: ['strepsils', 'ستربسلز'],
    P030: ['milga', 'ميلجا'],
    P032: ['ferrotron', 'فيروترون']
  };

  var AR_DIGITS = '٠١٢٣٤٥٦٧٨٩', FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  function latinDigits(s) {
    return String(s || '').replace(/[٠-٩۰-۹]/g, function (c) { var i = AR_DIGITS.indexOf(c); return String(i >= 0 ? i : FA_DIGITS.indexOf(c)); });
  }
  function norm(s) {
    return latinDigits(s).toLowerCase()
      .replace(/[ً-ْـ]/g, '')            // tashkeel and tatweel
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/چ/g, 'ج')
      .replace(/[^a-z0-9؀-ۿ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function grams(s) { s = ' ' + s + ' '; var o = {}; for (var i = 0; i < s.length - 1; i++) { var k = s.substr(i, 2); o[k] = (o[k] || 0) + 1; } return o; }
  function dice(a, b) {
    var A = grams(a), B = grams(b), inter = 0, na = 0, nb = 0, k;
    for (k in A) { na += A[k]; if (B[k]) inter += Math.min(A[k], B[k]); }
    for (k in B) nb += B[k];
    return na + nb ? 2 * inter / (na + nb) : 0;
  }
  // Best score of a name against the text: whole text, or the best window of the same number of words.
  function nameScore(text, name) {
    var t = text.split(' '), n = name.split(' ').length, best = dice(text, name);
    for (var i = 0; i + n <= t.length; i++) best = Math.max(best, dice(t.slice(i, i + n).join(' '), name));
    return best;
  }

  var DASH = /\s*[—–\-ـ]{1,}\s*/;
  // "زيثروماكس ٥٠٠ — ٢ (العميل راجع بكرة)" -> {name: 'زيثروماكس 500', qty: 2, note: 'العميل راجع بكرة'}
  function parse(raw) {
    var s = latinDigits(raw || '').trim(), note = '';
    s = s.replace(/[(（]([^)）]*)[)）]/g, function (_, x) { note += (note ? '; ' : '') + x.trim(); return ' '; }).trim();
    var unsure = /[?؟]/.test(s);
    s = s.replace(/[?؟]/g, ' ').trim();
    var name = s, qty = null, parts = s.split(DASH).filter(Boolean);
    if (parts.length >= 2) {
      name = parts.slice(0, -1).join(' ');
      var m = /(\d+)/.exec(parts[parts.length - 1]);
      if (m) qty = +m[1]; else name = s;
      // Mixed Arabic/number lines can come back as "زيثروماكس٢ — ٥٠٠": a strength after the dash and the count before it.
      var mm = /^(.*?)\s*(\d{1,2})$/.exec(name);
      if (qty != null && qty >= 100 && mm) { name = mm[1] + ' ' + qty; qty = +mm[2]; }
    } else if (!unsure) {
      var m2 = /^(.*\D)\s(\d{1,2})\s*(علبه|علبة|علب|box|boxes|pcs)?$/.exec(s);   // "Brufen 4" without a dash
      if (m2 && !/omega/i.test(m2[1])) { name = m2[1]; qty = +m2[2]; }
    }
    var lead = /(\d{1,4})$/.exec(name.trim());
    return { name: name.replace(/\s+(علبه|علبة|علب)$/, '').trim(), qty: qty, lead: lead ? +lead[1] : null, note: note, unsure: unsure };
  }

  function match(text, catalogue) {
    var t = norm(text); if (!t) return [];
    var out = [];
    Object.keys(NAMES).forEach(function (pid) {
      if (catalogue && catalogue.indexOf(pid) < 0) return;
      var s = 0; NAMES[pid].forEach(function (n) { s = Math.max(s, nameScore(t, norm(n))); });
      // Strength or form words settle near-ties between two packs of one brand (Augmentin tablets vs suspension).
      if (pid === 'P026' && /457|شراب|susp|syrup/.test(t)) s += 0.15;
      if (pid === 'P002' && /\b1\s?(g|جم|جرام)|1000|875/.test(t)) s += 0.1;
      out.push({ pid: pid, score: Math.min(1, s) });
    });
    return out.sort(function (a, b) { return b.score - a.score; }).slice(0, 4);
  }

  var SURE = 0.72, MAYBE = 0.45;
  // raw: [{text, crossed?, legible?, top?, h?}] -> review items.
  function toItems(raw, opts) {
    opts = opts || {};
    var offered = opts.offered || null;      // pid -> true when some supplier sells it
    return raw.map(function (r, i) {
      var p = parse(r.text), c = r.legible === false ? [] : match(p.name, opts.catalogue);
      var best = c[0] || { pid: null, score: 0 };
      // "نكسيوم ٢ — ٤٠": count and strength swapped by the reader. If the number after the dash is the matched
      // product's strength and the one in the name isn't, swap them back.
      var prod = best.pid && opts.products && opts.products.filter(function (x) { return x.product_id === best.pid; })[0];
      if (prod && p.qty != null && p.lead != null && p.qty !== p.lead) {
        var spec = latinDigits(prod.name + ' ' + (prod.strength || ''));
        var has = function (n) { return new RegExp('(^|[^0-9])' + n + '([^0-9]|$)').test(spec); };
        if (has(p.qty) && !has(p.lead)) { var q = p.qty; p.qty = p.lead; p.lead = q; }
      }
      var it = { id: (opts.prefix || 'u') + (i + 1), raw: r.text, read: r.read || r.text, qty: p.qty, note: p.note, cands: c,
        conf: best.score, top: r.top, h: r.h, left: r.left, w: r.w, pid: best.score >= MAYBE ? best.pid : null, check: best.score >= MAYBE && best.score < SURE };
      if (r.legible === false || !it.pid) it.kind = 'unreadable';
      else if (r.crossed) it.kind = 'crossed';
      else if (offered && !offered[it.pid]) it.kind = 'unavailable';
      else if (/عميل|زبون|راجع|بكره|customer|tomorrow|coming back/i.test(p.note)) it.kind = 'customer';
      else if (p.qty == null) it.kind = 'noqty';
      else it.kind = 'need';
      if (it.kind === 'crossed' && p.qty == null) it.qty = 0;
      return it;
    }).filter(function (it) { return it.kind !== 'unreadable' || norm(it.raw).replace(/[^a-z؀-ۿ]/g, '').length >= 2 || it.raw === ''; });
  }

  // ---------- reading the photo ----------
  var localReader = null;
  function hasLocalReader() {
    if (!localReader) localReader = fetch('/api/read', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : { available: false }; })
      .then(function (j) { return !!j.available; }, function () { return false; });
    return localReader;
  }
  function readOnDevice(dataUrl) {
    return fetch('/api/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: dataUrl }) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'reader failed'); return j; }); })
      .then(function (j) {
        var lines = (j.lines || []).filter(function (l) { return !/نواقص|shortage/i.test(l.text); });   // the page's title line
        return { engine: j.engine || 'device', lines: lines.map(function (l) {
          return { text: l.text, crossed: !!l.crossed, legible: l.legible !== false, read: l.read, top: l.top, h: l.h, left: l.left, w: l.w };
        }) };
      });
  }

  function read(dataUrl) {
    return hasLocalReader().then(function (ok) {
      if (!ok) throw new Error('no photo reader');
      return readOnDevice(dataUrl);
    });
  }

  // Phone photos are large; shrink before storing or sending. Returns {dataUrl, aspect}.
  function shrink(file, maxSide) {
    maxSide = maxSide || 1400;
    return new Promise(function (ok, fail) {
      var fr = new FileReader();
      fr.onerror = function () { fail(new Error('Could not open the photo')); };
      fr.onload = function () {
        var img = new Image();
        img.onerror = function () { fail(new Error('That file is not an image we can read')); };
        img.onload = function () {
          var k = Math.min(1, maxSide / Math.max(img.width, img.height)), w = Math.round(img.width * k), h = Math.round(img.height * k);
          var c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, 0, 0, w, h);
          ok({ dataUrl: c.toDataURL('image/jpeg', 0.85), aspect: h / w, height: h });
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  var API = { hasLocalReader: hasLocalReader, NAMES: NAMES, norm: norm, parse: parse, match: match, toItems: toItems, read: read, shrink: shrink, SURE: SURE, MAYBE: MAYBE };
  if (typeof module !== 'undefined') module.exports = API; else g.Recognizer = API;
})(typeof window !== 'undefined' ? window : this);
