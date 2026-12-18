/* Where the Scheduler keeps its data: IndexedDB in this browser (works from a file on disk, no install).
 * localStorage is the fallback when IndexedDB is blocked. A JSON backup can be saved and opened by hand.
 * This is the browser's own copy; recrew_db (dbfile.js) is the file next to the app. */
(function (root) {
  'use strict';
  var DB = 'recrewScheduler', KEY = 'state', LS = 'recrewScheduler.state';

  function open() {
    return new Promise(function (res, rej) {
      try {
        var r = indexedDB.open(DB, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      } catch (e) { rej(e); }
    });
  }
  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction('kv', mode), q = fn(t.objectStore('kv'));
        t.oncomplete = function () { res(q && q.result); };
        t.onerror = function () { rej(t.error); };
      });
    });
  }
  function load() {
    return tx('readonly', function (s) { return s.get(KEY); }).catch(function () {
      try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { return null; }
    });
  }
  function save(state) {
    var copy = JSON.parse(JSON.stringify(state));
    return tx('readwrite', function (s) { return s.put(copy, KEY); }).catch(function () {
      try { localStorage.setItem(LS, JSON.stringify(copy)); } catch (e) { throw new Error('This browser does not let the Scheduler save. Save a backup file instead.'); }
    });
  }

  function wrap(state) { return { app: 'ReCrewScheduler', format: 1, savedAt: state.savedAt || Date.now(), data: state }; }
  function unwrap(o) { return o && o.app === 'ReCrewScheduler' && o.data ? o.data : null; }

  /* the folder of recrew_db, as the folder picker gave it (Edge keeps such handles in IndexedDB) */
  function getDir() { return tx('readonly', function (s) { return s.get('dir'); }).catch(function () { return null; }); }
  function putDir(dir) { return tx('readwrite', function (s) { return s.put(dir, 'dir'); }); }

  var api = { load: load, save: save, wrap: wrap, unwrap: unwrap, getDir: getDir, putDir: putDir };
  root.RS = root.RS || {}; root.RS.store = api;
})(window);
