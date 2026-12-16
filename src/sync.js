/* Crew Assigner – two-way sync with the shared cloud database (Cloudflare Worker + D1).
   The app works from its own copy at all times. This engine finds what changed in that copy, keeps it in a
   queue while there is no connection, sends it when there is, and hands back what other devices changed.
   It knows nothing about crew or stations: the app turns its state into "items" (key -> value) and back. */
(function (root) {
  'use strict';
  var STORE = 'crewAssigner.sync';

  function hash(s) {                       /* FNV-1a, enough to notice that an item changed */
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0; }
    return h.toString(36) + ':' + s.length;
  }
  function stable(v) { return JSON.stringify(v === undefined ? null : v); }
  function rid() { var a = new Uint8Array(6); (root.crypto || {}).getRandomValues ? root.crypto.getRandomValues(a) : a.forEach(function (x, i) { a[i] = Math.random() * 256; }); return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }

  function create(app) {
    /* app: { items(): {k: {v, r, t0}}, apply(changes) -> keys applied, canDelete(k), onStatus(state), fetch?, now? } */
    var st = load();
    var busy = false, again = false, timer = null, debounce = null, status = { state: 'off' };
    var F = app.fetch || function (u, o) { return root.fetch(u, o); };

    function load() {
      var o = null; try { o = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { }
      o = o || {};
      o.device = o.device || 'd-' + rid();
      o.url = o.url || ''; o.key = o.key || '';
      o.cursor = o.cursor || 0; o.hashes = o.hashes || {}; o.outbox = o.outbox || {};
      o.skew = o.skew || 0; o.last = o.last || 0; o.user = o.user || ''; o.admin = !!o.admin;
      return o;
    }
    function persist() { try { localStorage.setItem(STORE, JSON.stringify(st)); } catch (e) { } }
    function now() { return Date.now() + (st.skew || 0); }
    function base() { return String(st.url || '').replace(/\/+$/, ''); }
    function setStatus(s, extra) {
      status = { state: s, pending: Object.keys(st.outbox).length, last: st.last, user: st.user, admin: st.admin, error: extra || '' };
      if (app.onStatus) app.onStatus(status);
    }
    function on() { return !!(st.url && st.key); }

    /* compare the app's items with what was last sent or received, queue the differences */
    function diff(initial) {
      var items = app.items(), seen = {}, n = 0;
      Object.keys(items).forEach(function (k) {
        var it = items[k], h = hash(stable(it.v)); seen[k] = 1;
        if (st.hashes[k] === h) return;
        var known = k in st.hashes;
        st.outbox[k] = { k: k, v: it.v, r: it.r || '', t: known && !initial ? now() : (it.t0 || 0), d: st.device };
        st.hashes[k] = h; n++;
      });
      Object.keys(st.hashes).forEach(function (k) {
        if (seen[k]) return;
        if (app.canDelete(k)) { st.outbox[k] = { k: k, v: null, r: '', t: now(), d: st.device }; n++; }
        delete st.hashes[k];
      });
      if (n) persist();
      return n;
    }
    /* after items came in from the cloud: what the app now holds for them is in step, not a new change */
    function markSynced(keys) {
      if (!keys || !keys.length) return;
      var items = app.items();
      keys.forEach(function (k) { if (items[k]) st.hashes[k] = hash(stable(items[k].v)); else delete st.hashes[k]; });
      persist();
    }
    function beats(a, b) {     /* same rule as the server */
      if ((a.r || '') !== (b.r || '')) return (a.r || '') > (b.r || '');
      if (a.t !== b.t) return a.t > b.t;
      return (a.d || '') > (b.d || '');
    }

    function request(path, body) {
      var t0 = Date.now();
      return F(base() + path, {
        method: body ? 'POST' : 'GET',
        headers: Object.assign({ 'Authorization': 'Bearer ' + st.key }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined, cache: 'no-store'
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (j && j.now) st.skew = Math.round(j.now - (t0 + Date.now()) / 2);
          if (!r.ok) { var e = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; }
          return j;
        });
      });
    }

    function syncNow() {
      if (!on()) { setStatus('off'); return Promise.resolve(); }
      if (busy) { again = true; return Promise.resolve(); }
      busy = true; again = false;
      diff(false);
      setStatus('syncing');
      var sent = {};
      function round() {
        var keys = Object.keys(st.outbox).slice(0, 500), changes = keys.map(function (k) { sent[k] = st.outbox[k]; return st.outbox[k]; });
        return request('/api/sync', { since: st.cursor, changes: changes }).then(function (j) {
          /* sent items are now on the server, unless something newer was there (then it is in "lost") */
          keys.forEach(function (k) { if (st.outbox[k] === sent[k]) delete st.outbox[k]; });
          var incoming = (j.changes || []).concat(j.lost || []).filter(function (c) {
            if (c.d === st.device && !(j.lost || []).some(function (x) { return x.k === c.k; })) return false;   /* our own change coming back */
            var mine = st.outbox[c.k];
            return !mine || beats(c, mine);    /* a newer edit made here while sending stays */
          });
          incoming.forEach(function (c) { delete st.outbox[c.k]; });
          if (incoming.length) markSynced(app.apply(incoming) || []);
          st.cursor = j.cursor || st.cursor; st.user = j.user || st.user; st.admin = !!j.admin;
          persist();
          if (j.more || Object.keys(st.outbox).length) return round();
        });
      }
      return round().then(function () {
        st.last = Date.now(); persist(); busy = false; setStatus('ok');
        if (again) return syncNow();
      }, function (e) {
        busy = false; persist();
        if (e && e.status === 401) setStatus('key', 'The sync key was not accepted.');
        else if (e && e.status) setStatus('error', e.message);
        else setStatus('offline', '');
      });
    }

    function changed() {           /* the app saved: send soon */
      if (!on()) return;
      diff(false);
      setStatus(status.state === 'syncing' ? 'syncing' : (Object.keys(st.outbox).length ? 'waiting' : status.state), status.error);
      clearTimeout(debounce); debounce = setTimeout(syncNow, 1200);
    }
    function start() {
      clearInterval(timer);
      timer = setInterval(function () { if (!document.hidden && navigator.onLine !== false) syncNow(); }, 20000);
      root.addEventListener('online', function () { syncNow(); });
      document.addEventListener('visibilitychange', function () { if (!document.hidden) syncNow(); });
      setStatus(on() ? (Object.keys(st.outbox).length ? 'waiting' : 'ok') : 'off');
      if (on()) syncNow();
    }
    function connect(url, key) {
      var prev = { url: st.url, key: st.key };
      st.url = String(url || '').trim().replace(/\/+$/, ''); st.key = String(key || '').trim();
      return request('/api/ping').then(function (j) {
        st.user = j.user || ''; st.admin = !!j.admin;
        /* a new connection: send everything this device has (with its own times), then take in the cloud's */
        if (prev.url !== st.url || prev.key !== st.key) { st.cursor = 0; st.hashes = {}; st.outbox = {}; diff(true); }
        persist();
        return syncNow().then(function () { return j; });
      }, function (e) { st.url = prev.url; st.key = prev.key; persist(); throw e; });
    }
    function disconnect() { st.key = ''; st.cursor = 0; st.hashes = {}; st.outbox = {}; st.user = ''; st.admin = false; persist(); setStatus('off'); }
    function api(path, body) { return request(path, body); }
    return {
      start: start, changed: changed, syncNow: syncNow, connect: connect, disconnect: disconnect, api: api,
      config: function () { return { url: st.url, key: st.key, device: st.device, user: st.user, admin: st.admin, last: st.last, pending: Object.keys(st.outbox).length }; },
      status: function () { return status; }, isOn: on
    };
  }
  root.CrewSync = { create: create, hash: hash };
})(typeof window !== 'undefined' ? window : this);
