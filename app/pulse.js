/* One floating tooltip for every [data-tip] element: hover, keyboard focus or tap. Lives outside table scroll areas so it never gets clipped. */
(function () {
  'use strict';
  var box = document.createElement('div'); box.id = 'tipbox'; box.setAttribute('role', 'tooltip'); document.body.appendChild(box);
  var cur = null;
  function show(el) {
    cur = el; box.textContent = el.getAttribute('data-tip'); box.className = 'show';
    var r = el.getBoundingClientRect(), b = box.getBoundingClientRect(), pad = 8;
    var x = Math.min(Math.max(pad, r.left + r.width / 2 - b.width / 2), window.innerWidth - b.width - pad);
    var y = r.top - b.height - 8; if (y < pad) y = r.bottom + 8;
    box.style.left = x + 'px'; box.style.top = y + 'px';
  }
  function hide() { cur = null; box.className = ''; }
  document.addEventListener('mouseover', function (e) { var t = e.target.closest && e.target.closest('[data-tip]'); if (t) show(t); else if (cur) hide(); });
  document.addEventListener('focusin', function (e) { var t = e.target.closest && e.target.closest('[data-tip]'); if (t) show(t); else hide(); });
  document.addEventListener('click', function (e) { var t = e.target.closest && e.target.closest('[data-tip]'); if (t) { if (cur === t) hide(); else show(t); } }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && cur) hide(); }, true);
  window.addEventListener('scroll', hide, true);
})();
