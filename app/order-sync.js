(function (g) {
  'use strict';

  var idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  var activeKey = 'smart-order-active-id';
  var roleKey = 'smart-order-device-role';
  var fields = ['status', 'settings', 'edits', 'removed', 'added', 'swaps', 'notebook',
    'forced', 'mode', 'payment', 'sentAt', 'orders', 'approvedKey', 'log', 'takenOver', 'editedBy'];

  function get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function set(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* storage may be disabled */ } }

  function create(legacyKey, receive, canReceive) {
    var url = new URL(location.href), link = url.searchParams.get('order'), active = get(activeKey);
    var asRole = url.searchParams.get('as');
    if (asRole === 'mona' || asRole === 'assistant') set(roleKey, asRole);
    url.searchParams.delete('as');
    var enabled = /^https?:$/.test(url.protocol) && g.crypto && typeof g.crypto.randomUUID === 'function';
    var id = enabled ? (idPattern.test(link) ? link : idPattern.test(active) ? active : g.crypto.randomUUID()) : '';
    var localKey = id ? legacyKey + ':' + id : legacyKey;
    var legacy = !link && !idPattern.test(active) ? get(legacyKey) : null;
    if (id || asRole) {
      if (id) url.searchParams.set('order', id);
      history.replaceState(history.state, '', url);
      set(activeKey, id);
    }
    var endpoint = '/api/order/' + id, revision = 0, timer, pending, last, saving = false, polling = false;
    var online = false, initialized = false;

    function snapshot(state) {
      var doc = {};
      fields.forEach(function (key) { doc[key] = state[key] === undefined ? null : state[key]; });
      return JSON.stringify(doc);
    }
    function localState() {
      try { return JSON.parse(get(localKey) || legacy); } catch (e) { return null; }
    }
    function request(options) {
      return fetch(endpoint, Object.assign({ cache: 'no-store', signal: AbortSignal.timeout(4000) }, options));
    }
    function accept(doc) {
      revision = doc.updatedAt;
      last = snapshot(doc.state);
      pending = null;
      receive(doc.state);
    }
    async function pull(initial) {
      if (!id || polling || saving || pending || (!initial && !canReceive())) return;
      polling = true;
      try {
        var response = await request();
        if (!response.ok) return;
        var doc = await response.json();
        if (!Number.isSafeInteger(doc.updatedAt)) return;
        online = true;
        if (!pending && doc.updatedAt > revision && doc.state && (initial || canReceive())) accept(doc);
      } catch (e) { /* use the local copy while the server is unreachable */ }
      finally { polling = false; }
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(push, 500);
    }
    async function push() {
      if (!id || !initialized || !pending || saving) return;
      if (polling) { schedule(); return; }
      var outgoing = pending;
      saving = true;
      try {
        var response = await request({
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: '{"updatedAt":' + revision + ',"state":' + outgoing + '}'
        });
        if (!response.ok && response.status !== 409) return;
        var doc = await response.json();
        if (!Number.isSafeInteger(doc.updatedAt)) return;
        online = true;
        if (response.status === 409) { accept(doc); return; }
        revision = doc.updatedAt;
        last = outgoing;
        if (pending === outgoing) pending = null;
      } catch (e) { /* retry on the next poll or when connectivity returns */ }
      finally {
        saving = false;
        if (pending && pending !== outgoing) schedule();
      }
    }
    function save(state) {
      set(localKey, JSON.stringify(state));
      set(roleKey, state.role);
      if (!id || !initialized) return;
      var next = snapshot(state);
      if (next === pending || (!pending && next === last)) return;
      pending = next === last && !saving ? null : next;
      if (pending) schedule();
    }
    return {
      localState: localState,
      role: function () { return get(roleKey) || (localState() || {}).role; },
      save: save,
      start: async function () {
        if (id) {
          setInterval(function () { if (pending) push(); else pull(false); }, 10000);
          g.addEventListener('online', function () { if (pending) push(); else pull(false); });
          document.addEventListener('visibilitychange', function () { if (!document.hidden) { if (pending) push(); else pull(false); } });
        }
        await pull(true);
        initialized = true;
      },
      canShare: function () { return online; },
      link: function () { var u = new URL(url.href); u.searchParams.set('as', 'mona'); return u.href; },
      flush: async function () { await push(); }
    };
  }

  g.OrderSync = { create: create };
})(window);
