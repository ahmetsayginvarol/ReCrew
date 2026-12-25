/* recrew_db: the Scheduler's data in a file next to the app.
 *
 * Browsers let a page opened from disk READ a file beside it only as a script, so the file is recrew_db.js:
 * one line of JSON after "window.RECREW_DB =". The page loads it at start with no question asked.
 * WRITING needs the folder, given once with the folder picker (Edge then remembers it and asks, at most once
 * a session, to allow saving). Every save goes to the file; the first save of a day first keeps the file as it
 * was in recrew_db_history/recrew_db_<date>.json (the last 30 days), which "Open a backup…" can open.
 * Someone else saving the file meanwhile (another computer, another tab) is noticed before overwriting it.
 */
(function (root) {
  'use strict';
  var NAME = 'recrew_db.js', ALT = 'recrew_db.json', HIST = 'recrew_db_history', KEEP = 30, APP = 'ReCrewScheduler';

  function wrap(state) { return { app: APP, format: 1, savedAt: state.savedAt || Date.now(), data: state }; }
  /* cur: the file as it is now. Crew Assigner keeps its W.F.M station work in the same file ("assigner");
     the Scheduler writes that part back as it found it. */
  function text(state, cur) {
    var o = wrap(state);
    if (cur && cur.assigner) o.assigner = cur.assigner;
    return '/* ReCrew Scheduler data (recrew_db). Keep it next to ReCrewScheduler.html; the app reads and saves it.\n' +
      '   Crew Assigner keeps its W.F.M stations in it too ("assigner").\n' +
      '   Everything after "window.RECREW_DB =" is JSON. */\nwindow.RECREW_DB = ' + JSON.stringify(o) + ';\n';
  }
  /* the wrapped data from recrew_db.js, or from plain JSON (a backup, or recrew_db.json); null if neither */
  function parse(t) {
    t = String(t || '');
    var i = t.indexOf('window.RECREW_DB'), from = i >= 0 ? t.indexOf('{', i) : t.indexOf('{'), to = t.lastIndexOf('}');
    if (from < 0 || to < from) return null;
    try { var o = JSON.parse(t.slice(from, to + 1)); return o && o.app === APP && o.data ? o : null; } catch (e) { return null; }
  }
  function day(ms) { var d = new Date(ms); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  /* ---- the folder (a FileSystemDirectoryHandle) ---- */
  function supported() { return typeof root.showDirectoryPicker === 'function'; }
  function pick() { return root.showDirectoryPicker({ id: 'recrew-db', mode: 'readwrite' }); }
  function permission(dir, ask) {
    if (!dir || !dir.queryPermission) return Promise.resolve('denied');
    return dir.queryPermission({ mode: 'readwrite' }).then(function (p) { return p === 'granted' || !ask ? p : dir.requestPermission({ mode: 'readwrite' }); });
  }
  function fileText(dir, name) {
    return dir.getFileHandle(name).then(function (h) { return h.getFile(); }).then(function (f) { return f.text(); }, function () { return null; });
  }
  /* what the folder holds: {db, name} or null */
  function read(dir) {
    return fileText(dir, NAME).then(function (t) {
      if (t !== null) return { db: parse(t), name: NAME };
      return fileText(dir, ALT).then(function (t2) { return t2 === null ? null : { db: parse(t2), name: ALT }; });
    });
  }
  function put(dir, name, body) {
    return dir.getFileHandle(name, { create: true }).then(function (h) { return h.createWritable(); })
      .then(function (w) { return w.write(body).then(function () { return w.close(); }); });
  }
  /* keep the file as it was, once a day, and the last KEEP days of it */
  function keep(dir, db, today) {
    if (!db) return Promise.resolve(false);
    var name = 'recrew_db_' + today + '.json';
    return dir.getDirectoryHandle(HIST, { create: true }).then(function (h) {
      return h.getFileHandle(name).then(function () { return false; }, function () {
        return put(h, name, JSON.stringify(db)).then(function () { return prune(h); }).then(function () { return true; });
      });
    });
  }
  function prune(h) {
    if (!h.keys) return Promise.resolve();
    var names = [], it = h.keys();
    function next() {
      return it.next().then(function (r) {
        if (r.done) {
          names = names.filter(function (n) { return /^recrew_db_\d{4}-\d\d-\d\d\.json$/.test(n); }).sort();
          return Promise.all(names.slice(0, Math.max(0, names.length - KEEP)).map(function (n) { return h.removeEntry(n); }));
        }
        names.push(r.value); return next();
      });
    }
    return next();
  }

  /* One linked folder. known = savedAt of the file as this page last read or wrote it; a file saved later than
     that was saved by someone else, and save() stops with {conflict: db} instead of overwriting it. */
  function Link(dir) { this.dir = dir; this.known = 0; this.kept = ''; this.chain = Promise.resolve(); this.lastWrite = 0; }
  Link.prototype.save = function (state, force) {
    var self = this;
    this.chain = this.chain.catch(function () { }).then(function () {
      return read(self.dir).then(function (cur) {
        var db = cur && cur.db;
        if (db && !force && db.savedAt > self.known && db.savedAt !== state.savedAt) { var e = new Error('changed elsewhere'); e.conflict = db; throw e; }
        var today = day(Date.now());
        return (self.kept === today ? Promise.resolve() : keep(self.dir, db, today).then(function () { if (db) self.kept = today; }))
          .then(function () { return put(self.dir, NAME, text(state, db)); })
          .then(function () { self.known = state.savedAt; self.lastWrite = Date.now(); });
      });
    });
    return this.chain;
  };

  var api = { NAME: NAME, HIST: HIST, KEEP: KEEP, wrap: wrap, text: text, parse: parse, day: day, supported: supported, pick: pick, permission: permission, read: read, Link: Link };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.dbfile = api; }
})(typeof window !== 'undefined' ? window : this);
