/* Phone-only behaviour (≤720px). Does nothing on wider screens.
   - Bottom sheets slide up from the bottom, leave the same way, and can be dragged down to dismiss
     (1:1 tracking, rubber-band upwards, velocity projection decides close vs. snap back).
   - The supplier plan row keeps its scroll position across re-renders and shows page dots.
   Closing always goes through the sheet's own × button, so app state is cleared exactly as before. */
(function () {
  'use strict';
  var PHONE = window.matchMedia('(max-width: 720px)');
  var REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');
  function phone() { return PHONE.matches; }

  // ---------- sheets ----------
  var hadDialog = false, closing = false;
  function dlg() { return document.querySelector('#modal .dialog'); }
  function scrim() { return document.querySelector('#modal .scrim'); }

  function enter(d, s) {
    d.classList.add('m-enter'); if (s) s.classList.add('m-enter');
    d.getBoundingClientRect(); // commit the off-screen start without waiting for a frame
    d.classList.add('m-anim'); d.classList.remove('m-enter'); if (s) s.classList.remove('m-enter');
    setTimeout(function () { d.classList.remove('m-anim'); }, 450);
  }

  // Slide the sheet out along its entry path, then let the app close it.
  function leave(trigger, fromY) {
    var d = dlg(), s = scrim(); if (!d || closing) return;
    closing = true;
    var h = d.offsetHeight || 600;
    d.style.transition = REDUCED.matches ? 'opacity .18s ease' : 'transform .26s cubic-bezier(.4,0,1,1)';
    if (s) { s.style.transition = 'opacity .26s ease'; s.style.opacity = '0'; }
    if (REDUCED.matches) d.style.opacity = '0';
    else d.style.transform = 'translate(-50%,' + Math.max(h, (fromY || 0) + 40) + 'px)';
    setTimeout(function () {
      closing = false;
      var x = trigger && trigger.isConnected ? trigger : document.querySelector('#modal .dialog .x');
      if (x) { x.__mPass = true; x.click(); }
    }, REDUCED.matches ? 180 : 250);
  }

  // Tapping ×, Cancel, Done or the scrim: same exit path as the entry.
  document.addEventListener('click', function (e) {
    if (!phone() || closing) return;
    var t = e.target.closest && e.target.closest('#modal [data-act="close"], #modal [data-act="closepaper"]');
    if (!t || t.__mPass) return;
    e.stopPropagation(); e.preventDefault();
    t.__mPass = true; // the replayed click goes straight to the app
    leave(t);
    setTimeout(function () { t.__mPass = false; }, 600);
  }, true);

  // Drag the grabber/header down to dismiss.
  var drag = null;
  function rubber(over, dim) { var c = 0.55; return (over * dim * c) / (dim + c * Math.abs(over)); }
  function project(v, rate) { rate = rate || 0.998; return (v / 1000) * rate / (1 - rate); }

  document.addEventListener('pointerdown', function (e) {
    if (!phone() || closing || e.button > 0) return;
    var d = dlg(); if (!d) return;
    var head = e.target.closest('.dialog .dh');
    var grabber = e.target === d && e.clientY - d.getBoundingClientRect().top < 28;
    if (!head && !grabber) return;
    if (e.target.closest('button, a, input, select, textarea')) return;
    drag = { d: d, s: scrim(), id: e.pointerId, y0: e.clientY, y: 0, hist: [{ y: e.clientY, t: e.timeStamp }], h: d.offsetHeight, live: false };
    d.setPointerCapture && d.setPointerCapture(e.pointerId);
  }, true);

  document.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dy = e.clientY - drag.y0;
    if (!drag.live) { if (Math.abs(dy) < 6) return; drag.live = true; drag.d.style.transition = 'none'; if (drag.s) drag.s.style.transition = 'none'; }
    drag.y = dy >= 0 ? dy : rubber(dy, drag.h);
    drag.d.style.transform = 'translate(-50%,' + drag.y + 'px)';
    if (drag.s) drag.s.style.opacity = String(Math.max(0, 1 - Math.max(0, drag.y) / drag.h));
    drag.hist.push({ y: e.clientY, t: e.timeStamp }); if (drag.hist.length > 6) drag.hist.shift();
    e.preventDefault();
  }, { passive: false });

  function release(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var g = drag; drag = null;
    if (!g.live) return;
    var a = g.hist[0], b = g.hist[g.hist.length - 1], dt = Math.max(1, b.t - a.t);
    var v = (b.y - a.y) / dt * 1000; // px/s, + is downwards
    var landing = g.y + project(v);
    if (e.type !== 'pointercancel' && (landing > g.h * 0.5 || v > 900) && v > -200) { leave(null, g.y); return; }
    // snap back; a little bounce only because a flick preceded it
    g.d.style.transition = 'transform .4s cubic-bezier(.25,1.25,.4,1)';
    g.d.style.transform = 'translate(-50%,0)';
    if (g.s) { g.s.style.transition = 'opacity .3s ease'; g.s.style.opacity = ''; }
    setTimeout(function () { if (g.d.isConnected) { g.d.style.transition = ''; g.d.style.transform = ''; } }, 420);
  }
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);

  // ---------- plan row ----------
  var planLeft = 0;
  function dots(row) {
    var host = row.nextElementSibling;
    if (!host || !host.classList.contains('plandots')) {
      host = document.createElement('div'); host.className = 'plandots'; host.setAttribute('aria-hidden', 'true');
      for (var i = 0; i < row.children.length; i++) host.appendChild(document.createElement('i'));
      row.parentNode.insertBefore(host, row.nextSibling);
    }
    var w = row.firstElementChild ? row.firstElementChild.offsetWidth + 10 : 1;
    var idx = Math.round(row.scrollLeft / w);
    if (row.scrollLeft + row.clientWidth >= row.scrollWidth - 4) idx = row.children.length - 1;
    for (var j = 0; j < host.children.length; j++) host.children[j].className = j === idx ? 'on' : '';
  }
  function wirePlans() {
    var row = document.querySelector('.plans');
    if (!row || !phone()) { var old = document.querySelector('.plandots'); if (old && !phone()) old.remove(); return; }
    if (row.__m) return; row.__m = true;
    if (planLeft) row.scrollLeft = planLeft;
    else { var on = row.querySelector('.plancard.on'); if (on && on.offsetLeft > row.clientWidth / 2) row.scrollLeft = on.offsetLeft - 16; }
    row.addEventListener('scroll', function () { planLeft = row.scrollLeft; dots(row); }, { passive: true });
    dots(row);
  }

  // ---------- watch re-renders ----------
  var app = document.getElementById('app') || document.body;
  new MutationObserver(function () {
    if (phone()) {
      var d = dlg();
      if (d && !hadDialog && !closing) enter(d, scrim());
      hadDialog = !!d;
    } else hadDialog = !!dlg();
    wirePlans();
  }).observe(app, { childList: true, subtree: true });
  if (PHONE.addEventListener) PHONE.addEventListener('change', wirePlans);
  wirePlans();
})();
