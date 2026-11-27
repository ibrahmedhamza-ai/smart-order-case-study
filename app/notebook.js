/*
 * The notebook page as read from shortage_notebook.png.
 * PROTOTYPE NOTE: the reading below is fixed for the supplied photo (done once with a vision model and checked by hand).
 * A local OCR test (PaddleOCR-VL) misread most quantities on this page, which is why every line goes through review.
 * Positions (top, height in % of the image) let the review table show the exact crop of each line.
 */
(function (g) {
  var NOTEBOOK = {
    header: { raw: 'نواقص — السبت ٢٢/١١', read: 'Shortages — Saturday 22/11' },
    lines: [
      { id: 'n1', raw: 'بنادول اكسترا — ٢ علبة', read: 'Panadol Extra — 2 boxes', pid: 'P001', qty: 2, conf: 0.97, kind: 'need', top: 15, h: 6 },
      { id: 'n2', raw: 'اوجمنتين ١ جم — ٣', read: 'Augmentin 1 g — 3', pid: 'P002', qty: 3, conf: 0.93, kind: 'need', top: 20, h: 6,
        hint: '"1 g" matches the 1 g tablets, not the 457 mg suspension.' },
      { id: 'n3', raw: 'كونجستال — ٥', read: 'Congestal — 5', pid: 'P022', qty: 5, conf: 0.95, kind: 'need', top: 24.5, h: 6 },
      { id: 'n4', raw: 'Ventolin بخاخ — ٢', read: 'Ventolin inhaler — 2', pid: 'P011', qty: 2, conf: 0.96, kind: 'need', top: 30, h: 6 },
      { id: 'n5', raw: 'زيثروماكس ٥٠٠ — ٢ (العميل راجع بكرة)', read: 'Zithromax 500 — 2 (customer coming back tomorrow)', pid: 'P010', qty: 2, conf: 0.94, kind: 'customer', top: 35, h: 6 },
      { id: 'n6', raw: '(unreadable)', read: 'Can’t read this line. Looks like "… 5 g — 1"', pid: null, qty: 1, conf: 0.2, kind: 'unreadable', top: 40, h: 6 },
      { id: 'n7', raw: 'لانتوس قلم — ١ (تلاجة)', read: 'Lantus pen — 1 (fridge)', pid: 'P017', qty: 1, conf: 0.92, kind: 'need', top: 45, h: 6 },
      { id: 'n8', raw: 'سولبادين — ٢', read: 'Solpadeine — 2', pid: 'P025', qty: 2, conf: 0.9, kind: 'unavailable', top: 50, h: 6 },
      { id: 'n9', raw: 'Omega 3 ?', read: 'Omega 3 ? (no quantity)', pid: 'P016', qty: null, conf: 0.9, kind: 'noqty', top: 55.5, h: 6 },
      { id: 'n10', raw: 'فيتاسيد سي — ٣ (مشطوب)', read: 'Vitacid C — 3 (crossed out)', pid: 'P015', qty: 3, conf: 0.88, kind: 'crossed', top: 60, h: 6 },
      { id: 'n11', raw: 'نكسيوم ٤٠ — ٢', read: 'Nexium 40 — 2', pid: 'P006', qty: 2, conf: 0.95, kind: 'need', top: 64, h: 6 }
    ]
  };
  if (typeof module !== 'undefined') module.exports = NOTEBOOK; else g.NOTEBOOK = NOTEBOOK;
})(this);
