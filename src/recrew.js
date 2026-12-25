/* Crew Assigner with ReCrew Scheduler: one data file for both, recrew_db.js, next to the two apps.
 *
 * Reading: the Scheduler's file is loaded as a script (the one way a page opened from disk may read a file
 * beside it), with no question asked. The W.F.M duties of a planned day become the crew list here, in the same
 * shape the schedule reader gives for an Excel file, so everything else in the app works as it does for a file.
 *
 * Saving: Crew Assigner's own database (stations, every breakfast and lunch, crew history) is kept in the same
 * file, under "assigner". Only that part is written; the Scheduler's part, its save time and its conflict check
 * are left as they are. The Scheduler writes "assigner" back as it found it.
 *
 * The folder: the Scheduler remembers it in this browser (IndexedDB "recrewScheduler"); Crew Assigner uses the
 * same folder without asking again, or it is picked once here.
 */
(function (root) {
  'use strict';
  var NAME = 'recrew_db.js', APP = 'ReCrewScheduler', IDB = 'recrewScheduler';

  /* ---- the file ---- */
  function parse(t) {
    t = String(t || '');
    var i = t.indexOf('window.RECREW_DB'), from = i >= 0 ? t.indexOf('{', i) : t.indexOf('{'), to = t.lastIndexOf('}');
    if (from < 0 || to < from) return null;
    try { var o = JSON.parse(t.slice(from, to + 1)); return o && o.app === APP && o.data ? o : null; } catch (e) { return null; }
  }
  function text(o) {
    return '/* ReCrew Scheduler data (recrew_db). Keep it next to ReCrewScheduler.html; the app reads and saves it.\n' +
      '   Crew Assigner keeps its W.F.M stations in it too ("assigner").\n' +
      '   Everything after "window.RECREW_DB =" is JSON. */\nwindow.RECREW_DB = ' + JSON.stringify(o) + ';\n';
  }
  /* the file beside the app, read again each time (a new script tag; the old one is removed) */
  function loadBeside() {
    return new Promise(function (res) {
      if (typeof document === 'undefined') return res(null);
      var old = document.querySelectorAll('script[data-recrew]');
      for (var k = 0; k < old.length; k++) old[k].remove();
      var keep = root.RECREW_DB; root.RECREW_DB = undefined;
      var el = document.createElement('script');
      el.setAttribute('data-recrew', '1');
      el.src = NAME + '?t=' + Date.now();
      el.onload = function () { var o = root.RECREW_DB; res(o && o.app === APP && o.data ? o : null); };
      el.onerror = function () { root.RECREW_DB = keep; res(null); };
      document.head.appendChild(el);
    });
  }

  /* ---- the folder ---- */
  function kv(mode, fn) {
    return new Promise(function (res, rej) {
      try {
        var r = indexedDB.open(IDB, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onerror = function () { rej(r.error); };
        r.onsuccess = function () {
          try {
            var t = r.result.transaction('kv', mode), q = fn(t.objectStore('kv'));
            t.oncomplete = function () { res(q && q.result); }; t.onerror = function () { rej(t.error); };
          } catch (e) { rej(e); }   /* e.g. a folder that cannot be stored */
        };
      } catch (e) { rej(e); }
    });
  }
  /* the folder the Scheduler was given on this computer, if any */
  function getDir() {
    if (root.__recrewTestDir) return Promise.resolve(root.__recrewTestDir);
    return kv('readonly', function (s) { return s.get('dir'); }).then(function (d) { return d && d.getFileHandle ? d : null; }, function () { return null; });
  }
  function putDir(dir) { return kv('readwrite', function (s) { return s.put(dir, 'dir'); }).catch(function () { }); }
  function pick() { return root.showDirectoryPicker({ id: 'recrew-db', mode: 'readwrite' }); }
  function supported() { return typeof root.showDirectoryPicker === 'function'; }
  function fileText(dir) { return dir.getFileHandle(NAME).then(function (h) { return h.getFile(); }).then(function (f) { return f.text(); }, function () { return null; }); }
  function has(dir) { return fileText(dir).then(function (t) { return !!parse(t); }); }
  function put(dir, body) {
    return dir.getFileHandle(NAME, { create: true }).then(function (h) { return h.createWritable(); })
      .then(function (w) { return w.write(body).then(function () { return w.close(); }); });
  }
  /* A stand-in for a file handle, for the app's database code (db.js): reading gives the "assigner" part of
     recrew_db.js, writing puts it back into the file as it is at that moment. */
  function handle(dir) {
    return {
      name: 'recrew_db', recrew: true, dir: dir,
      queryPermission: function (o) { return dir.queryPermission ? dir.queryPermission(o) : Promise.resolve('granted'); },
      requestPermission: function (o) { return dir.requestPermission ? dir.requestPermission(o) : Promise.resolve('granted'); },
      getFile: function () {
        return fileText(dir).then(function (t) {
          var o = parse(t);
          if (!o) throw new Error('There is no recrew_db.js in ' + dir.name + '. Open ReCrew Scheduler from that folder first.');
          return { text: function () { return Promise.resolve(o.assigner ? JSON.stringify(o.assigner) : ''); } };
        });
      },
      createWritable: function () {
        var body = '';
        return Promise.resolve({
          write: function (d) { body += d; return Promise.resolve(); },
          close: function () {
            return fileText(dir).then(function (t) {
              var o = parse(t);
              if (!o) throw new Error('recrew_db.js in ' + dir.name + ' is missing or cannot be read. Open ReCrew Scheduler from that folder first.');
              o.assigner = JSON.parse(body);
              return put(dir, text(o));
            });
          }
        });
      }
    };
  }

  /* ---- a Scheduler day, as the schedule reader would give it ---- */
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmt(m) { m = Math.round(m) % 1440; return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + m % 60).slice(-2); }
  function rangesText(rs) { return (rs || []).map(function (r) { return fmt(r[0]) + '-' + fmt(r[1]); }).join(' & '); }
  function same(a, b) { return JSON.stringify(a || []) === JSON.stringify(b || []); }
  function hours(d, kind) {
    if (!d) return [];
    if (d.on && d.on[kind] === false) return [];
    var r = (d.ranges || {})[kind];
    if ((!r || !r.length) && kind === 'turn' && !d.on) r = (d.ranges || {}).port;
    return r || [];
  }
  function wfmDuties(X) {
    return Object.keys(X.duties || {}).map(function (k) { return X.duties[k]; }).filter(function (d) { return d.sheet === 'WFM'; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  }
  /* the W.F.M crew of a day: [{duty, hdr, as: [assigns]}], earliest duty first */
  function groups(X, iso) {
    var day = X.days && X.days[iso]; if (!day) return [];
    var out = [];
    wfmDuties(X).forEach(function (d) {
      var as = (day.assigns || []).filter(function (a) { return a.duty === d.id && X.crew[a.crew]; });
      if (!as.length) return;
      var dr = hours(d, day.kind), hdr = dr.length ? dr : as[0].ranges;
      out.push({ duty: d, hdr: hdr, as: as, start: hdr && hdr.length ? hdr[0][0] : 1e9 });
    });
    return out.sort(function (a, b) { return a.start - b.start || (a.duty.order || 0) - (b.duty.order || 0); });
  }
  function days(db) {
    var X = db && db.data; if (!X) return [];
    return Object.keys(X.days || {}).sort().map(function (iso) {
      var gs = groups(X, iso), n = 0;
      gs.forEach(function (g) { n += g.as.length; });
      var d = X.days[iso];
      return { iso: iso, kind: d.kind, port: d.port || '', crew: n, groups: gs.length };
    });
  }
  function dateObj(iso) { var p = iso.split('-'); return new Date(+p[0], +p[1] - 1, +p[2], 12); }
  function kindText(day) { return { port: 'PORT DAY', turn: 'TURNAROUND DAY' }[day.kind] || 'SEA DAY'; }
  function toResult(db, iso) {
    var X = db.data, day = X.days[iso], p = iso.split('-');
    var sheet = +p[2] + ' ' + MON[+p[1] - 1] + ' WFM';
    var res = { meta: { title: ((X.settings || {}).sheets || {}).WFM || 'W.F.M', date: dateObj(iso), sea: day ? kindText(day) + (day.port ? ' ' + day.port : '') : '',
      port: day && day.port || '', dayKind: day && day.kind === 'sea' ? 'sea' : 'port', leads: [], dates: [] },
      blocks: [], entries: [], warnings: [], sheets: [sheet], hiddenSheets: [], skippedServices: [], recrew: true };
    groups(X, iso).forEach(function (g, gi) {
      var key = 'rc|' + g.duty.id;
      var b = { key: key, sheet: sheet, sheetIdx: 0, band: 0, row: gi * 10, title: g.duty.name + ' ' + rangesText(g.hdr), subs: [], leads: [], n: 0, color: gi % 10 };
      var leads = g.as.filter(function (a) { return a.lead; }), crew = g.as.filter(function (a) { return !a.lead; });
      crew.sort(function (x, y) { return ((x.ranges[0] || [0])[0] - (y.ranges[0] || [0])[0]) || X.crew[x.crew].name.localeCompare(X.crew[y.crew].name); });
      leads.concat(crew).forEach(function (a, i) {
        var person = X.crew[a.crew];
        if (a.lead) b.leads.push(person.name);
        res.entries.push({ id: 'rc|' + a.id, name: person.name, tags: [], hours: same(a.ranges, g.hdr) ? '' : rangesText(a.ranges), note: String(a.note || '').replace(/[()]/g, ''),
          blockKey: key, role: '', roleNote: '', lead: !!a.lead, paper: '', tables: '', review: '', sheet: sheet, row: b.row + i + 1, col: 1, recrew: a.crew, position: person.position || '' });
        b.n++;
      });
      res.blocks.push(b);
    });
    return res;
  }
  /* changes on the Scheduler's side that matter here: who is on the W.F.M that day, with which hours and lead marks */
  function signature(db, iso) {
    var X = db && db.data; if (!X || !X.days || !X.days[iso]) return '';
    return JSON.stringify(groups(X, iso).map(function (g) { return [g.duty.name, g.hdr, g.as.map(function (a) { return [a.id, X.crew[a.crew].name, a.ranges, !!a.lead, a.note || '']; })]; }).concat([X.days[iso].kind, X.days[iso].port || '']));
  }

  var api = { NAME: NAME, parse: parse, text: text, loadBeside: loadBeside, getDir: getDir, putDir: putDir, pick: pick, supported: supported, has: has, handle: handle,
    days: days, toResult: toResult, signature: signature, rangesText: rangesText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RecrewLink = api;
})(typeof window !== 'undefined' ? window : this);
