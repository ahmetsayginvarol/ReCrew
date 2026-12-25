/* Crew Assigner local database: one JSON file the manager chooses (e.g. crew-db.json).
 * Chrome / Edge: the app keeps a link to the file and saves into it automatically.
 * Other browsers and phones: the same file is saved and opened by hand. */
(function (root) {
  'use strict';
  var FORMAT = 2;
  var supported = !!(root.showSaveFilePicker && root.showOpenFilePicker);
  var types = [{ description: 'Crew Assigner database', accept: { 'application/json': ['.json'] } }];

  /* --- tiny IndexedDB key/value store (remembers which file is the database) --- */
  function idb() {
    return new Promise(function (res, rej) {
      try { var r = indexedDB.open('crewAssigner', 1); r.onupgradeneeded = function () { r.result.createObjectStore('kv'); }; r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; } catch (e) { rej(e); }
    });
  }
  function kv(mode, fn) { return idb().then(function (db) { return new Promise(function (res, rej) { try { var t = db.transaction('kv', mode), s = t.objectStore('kv'), q = fn(s); t.oncomplete = function () { res(q && q.result); }; t.onerror = function () { rej(t.error); }; } catch (e) { rej(e); } }); }); }
  function kvGet(k) { return kv('readonly', function (s) { return s.get(k); }).catch(function () { return null; }); }
  function kvSet(k, v) { return kv('readwrite', function (s) { return s.put(v, k); }).catch(function () { return null; }); }
  function kvDel(k) { return kv('readwrite', function (s) { return s.delete(k); }).catch(function () { return null; }); }

  /* --- merging: history from both sides is kept; the newer side wins for today's work --- */
  function unwrap(o) {
    if (o && o.app === 'CrewAssigner' && o.data) return o.data;
    if (o && o.v === 1 && (o.entries || o.history)) return o;     /* older project files */
    return null;
  }
  function merge(local, file) {
    var hist = {}, put = function (h) { var k = h.date + '|' + (h.sv || ''); if (!hist[k] || (h.ts || 0) > (hist[k].ts || 0)) hist[k] = h; };
    (local.history || []).forEach(put); (file.history || []).forEach(put);
    var newer = (file.savedAt || 0) > (local.savedAt || 0) ? file : local;
    var out = JSON.parse(JSON.stringify(newer));
    /* The schedule open on this device stays. The file's board is only taken when it is newer work on the
       same day, or when nothing is open here and the file's day is today or later. An older day is never
       put back on the board by itself: it is in the history, and Repeat offers it. */
    var lday = local.meta && local.meta.iso, fday = file.meta && file.meta.iso;
    var hasLocal = local.entries && local.entries.length, d = new Date();
    var today = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    var takeFile = hasLocal ? lday === fday : !!fday && fday >= today;
    if (newer === file && !takeFile) {
      if (!hasLocal && file.entries && file.entries.length) out.retired = (file.meta && file.meta.dateText) || fday || 'An earlier day';
      ['entries', 'blocks', 'assigns', 'assign', 'hidden', 'meta', 'fileName', 'offerOwn'].forEach(function (k) { out[k] = local[k] === undefined ? null : JSON.parse(JSON.stringify(local[k])); });
      if (!out.entries) out.entries = []; if (!out.blocks) out.blocks = []; if (!out.hidden) out.hidden = {};
      if (!out.assigns) out.assigns = { breakfast: {}, lunch: {} };
    }
    out.history = Object.keys(hist).map(function (k) { return hist[k]; }).sort(function (a, b) { return (b.iso || '').localeCompare(a.iso || '') || (b.ts || 0) - (a.ts || 0); });
    /* notes for the next day: the newer of each is kept */
    var notes = {}; [local.notes || {}, file.notes || {}].forEach(function (n) { Object.keys(n).forEach(function (k) { if (!notes[k] || (n[k].at || 0) > (notes[k].at || 0)) notes[k] = n[k]; }); });
    out.notes = notes;
    out.ui = local.ui || out.ui;              /* screen settings stay as they are on this device */
    if (out.ui && newer.ui) out.ui.session = newer.ui.session || out.ui.session;
    return out;
  }
  function pack(state) { return JSON.stringify({ app: 'CrewAssigner', format: FORMAT, savedAt: Date.now(), data: state }); }

  function create(opts) {
    var D = { supported: supported, recrew: false, handle: null, name: '', status: supported ? 'off' : 'manual', savedAt: 0, error: '' };
    var writing = false, again = false, timer = null;
    function set(st, err) { D.status = st; D.error = err || ''; opts.onStatus(D); }
    function write() {
      if (!D.handle || D.status === 'need') return Promise.resolve();
      if (writing) { again = true; return Promise.resolve(); }
      writing = true; set('saving');
      var body = pack(opts.getState());
      return D.handle.createWritable().then(function (w) { return w.write(body).then(function () { return w.close(); }); })
        .then(function () { D.savedAt = Date.now(); writing = false; set('ok'); if (again) { again = false; return write(); } })
        .catch(function (e) { writing = false; set('error', e && e.message || String(e)); });
    }
    function schedule() { if (!D.handle) return; clearTimeout(timer); timer = setTimeout(write, 700); }
    function flushNow() { if (timer) { clearTimeout(timer); timer = null; write(); } }
    function readFile(h) {
      return h.getFile().then(function (f) { return f.text(); }).then(function (t) {
        if (!t.trim()) return null;
        var o; try { o = JSON.parse(t); } catch (e) { throw new Error('This file is not a Crew Assigner database.'); }
        var d = unwrap(o); if (!d) throw new Error('This file is not a Crew Assigner database.');
        return d;
      });
    }
    /* a recrew_db folder is stored as the folder (a handle look-alike cannot be stored) */
    function adopt(h) {
      D.handle = h; D.name = h.name || 'database'; D.recrew = !!h.recrew;
      return kvSet('dbHandle', h.recrew ? { recrewDir: h.dir } : h);
    }
    function revive(h) { return h && h.recrewDir && root.RecrewLink ? root.RecrewLink.handle(h.recrewDir) : h; }
    function loadFrom(h) {          /* read the file, merge it in, write the merged result back */
      return readFile(h).then(function (d) {
        if (d) opts.setState(merge(opts.getState(), d));
        return write();
      });
    }
    var api = {
      info: D,
      changed: schedule,
      flush: flushNow,
      createNew: function () {
        return root.showSaveFilePicker({ suggestedName: 'crew-db.json', types: types }).then(function (h) { return adopt(h).then(write).then(function () { return 'created'; }); });
      },
      openExisting: function () {
        return root.showOpenFilePicker({ types: types, multiple: false }).then(function (hs) {
          var h = hs[0];
          return (h.requestPermission ? h.requestPermission({ mode: 'readwrite' }) : Promise.resolve('granted')).then(function (p) {
            if (p !== 'granted') throw new Error('Permission to save into the file was not given.');
            return adopt(h).then(function () { return loadFrom(h); }).then(function () { return 'opened'; });
          });
        });
      },
      reconnect: function () {
        var h = D.handle; if (!h) return Promise.resolve();
        return h.requestPermission({ mode: 'readwrite' }).then(function (p) {
          if (p !== 'granted') { set('need'); throw new Error('Permission was not given.'); }
          set('ok'); return loadFrom(h);
        });
      },
      /* the database inside recrew_db.js, shared with ReCrew Scheduler: what is in it and here is merged */
      useRecrew: function (dir) {
        var h = root.RecrewLink.handle(dir);
        return h.requestPermission({ mode: 'readwrite' }).then(function (p) {
          if (p !== 'granted') throw new Error('Permission to save in ' + dir.name + ' was not given.');
          return adopt(h).then(function () { return loadFrom(h); }).then(function () { set('ok'); return 'opened'; });
        });
      },
      disconnect: function () { D.handle = null; D.name = ''; D.recrew = false; clearTimeout(timer); set(supported ? 'off' : 'manual'); return kvDel('dbHandle'); },
      boot: function () {
        if (!supported) { set('manual'); return Promise.resolve(); }
        var stored = root.__crewTestHandle ? Promise.resolve(root.__crewTestHandle) : kvGet('dbHandle');
        return stored.then(function (h) {
          h = revive(h);
          /* nothing chosen yet: the folder of recrew_db that ReCrew Scheduler was given on this computer */
          if (!h && root.RecrewLink) return root.RecrewLink.getDir().then(function (dir) {
            if (!dir) { set('off'); return; }
            return root.RecrewLink.has(dir).then(function (ok) {
              if (!ok) { set('off'); return; }
              var rh = root.RecrewLink.handle(dir);
              return adopt(rh).then(function () { return rh.queryPermission({ mode: 'readwrite' }); }).then(function (p) {
                if (p === 'granted') { set('ok'); return loadFrom(rh); }
                set('need');
              });
            });
          });
          if (!h || !h.queryPermission) { set('off'); return; }
          D.handle = h; D.name = h.name || 'database'; D.recrew = !!h.recrew;
          return h.queryPermission({ mode: 'readwrite' }).then(function (p) {
            if (p === 'granted') { set('ok'); return loadFrom(h); }
            set('need');
          });
        }).catch(function (e) { set('error', e && e.message || String(e)); });
      },
      /* manual route (phones / other browsers) */
      exportText: function () { return pack(opts.getState()); },
      importText: function (t) {
        var o = JSON.parse(t), d = unwrap(o); if (!d) throw new Error('This file is not a Crew Assigner database.');
        opts.setState(merge(opts.getState(), d)); schedule();
      }
    };
    return api;
  }
  root.CrewDB = { create: create, merge: merge, unwrap: unwrap };
})(typeof window !== 'undefined' ? window : this);
