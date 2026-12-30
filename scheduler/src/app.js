/* ReCrew Scheduler: the screens. Data rules live in model.js, rest rules in rest.js; this file draws
 * the state and turns clicks and drags into changes. Every change goes through change(), which keeps an
 * undo step, saves, and redraws, so the checks are always current. */
(function () {
  'use strict';
  var T = RS.time, N = RS.names, MS = RS.master, M = RS.model, L = RS.layout, STORE = RS.store, DBF = RS.dbfile;
  var S = null, ui = { tab: 'board', iso: T.today(), sel: null, search: '', onlyFree: true, view: 'timeline', picks: [], multi: false }, undoStack = [], saveTimer = null;
  var COLORS = ['#0c7a8c', '#7c3aed', '#c2410c', '#15803d', '#be185d', '#1d4ed8', '#a16207', '#0f766e', '#9333ea', '#b91c1c', '#4d7c0f', '#475569'];

  function $(s, el) { return (el || document).querySelector(s); }
  function $$(s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var toastT = null;
  function toast(msg, ms) { var t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('show'); }, ms || 3200); }

  /* ---------------- state, undo, saving ---------------- */
  function change(fn, quiet) {
    undoStack.push(JSON.stringify(S)); if (undoStack.length > 40) undoStack.shift();
    fn();
    if (S.days[ui.iso]) M.tidyStations(S, ui.iso);
    save(); render();
    if (!quiet) $('#btnUndo').disabled = false;
  }
  function undo() {
    if (!undoStack.length) return;
    S = JSON.parse(undoStack.pop()); save(); render();
    $('#btnUndo').disabled = !undoStack.length; toast('Undone.');
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      S.savedAt = Date.now();
      STORE.save(S).catch(function (e) { toast(e.message, 6000); });
      if (db.status === 'linked') writeDb();
    }, 250);
  }

  /* ---------------- recrew_db: the data file next to the app (dbfile.js) ----------------
     status: linked (saving to it) · allow (folder known, Edge wants a click to allow saving) · found (read beside
     the app, folder not given on this computer yet) · none (no file) · conflict (saved elsewhere meanwhile)
     · nosupport (this browser cannot save files) */
  var db = { status: 'none', link: null, dir: null, other: null };
  function appFolder() {
    var p = decodeURIComponent(location.pathname).replace(/\/[^\/]*$/, '');
    return /^\/[A-Za-z]:/.test(p) ? p.slice(1).replace(/\//g, '\\') : p;
  }
  function appFile() { return decodeURIComponent(location.pathname).split('/').pop(); }
  function hasData(X) { return !!X && (Object.keys(X.crew || {}).length > 0 || Object.keys(X.days || {}).length > 0); }
  function stamp(ms) { return ms ? T.dateText(DBF.day(ms)) + ' ' + new Date(ms).toTimeString().slice(0, 5) : 'never'; }
  function renderDb() {
    var c = $('#dbChip'); if (!c) return;
    var txt = { linked: '● recrew_db', allow: '⚠ Allow saving', found: '⚠ recrew_db · not saving', none: '⚠ No recrew_db', conflict: '⚠ recrew_db changed', nosupport: 'recrew_db · read only' }[db.status];
    var tip = { linked: 'Saved to recrew_db' + (db.dir ? ' in ' + db.dir.name : '') + (db.link && db.link.lastWrite ? ' at ' + new Date(db.link.lastWrite).toTimeString().slice(0, 8) : ''),
      allow: 'Edge asks once a session before the app may save to recrew_db. Click to allow.', found: 'recrew_db was read from the app\'s folder; give the folder once to save to it.',
      none: 'No recrew_db yet: data is only in this browser. Click to create or locate it.', conflict: 'recrew_db was saved somewhere else. Click to choose.', nosupport: 'This browser can read recrew_db but cannot save it. Use backups.' }[db.status];
    c.textContent = txt; c.title = tip; c.className = 'btn dbchip ' + db.status;
  }
  function writeDb(force) {
    if (!db.link) return;
    db.link.save(S, force).then(renderDb, function (e) {
      if (e.conflict) { db.status = 'conflict'; db.other = e.conflict; renderDb(); askConflict(); return; }
      db.status = /NotAllowed|Security/.test(e.name || '') ? 'allow' : db.status; renderDb();
      toast('Could not save to recrew_db: ' + (e.message || e) + '. The browser copy is saved.', 8000);
    });
  }
  /* use a folder: its recrew_db and ours are compared; the newer is kept, and a question is asked only when this
     browser has changes the file does not have */
  function connect(dir, how) {
    return DBF.read(dir).then(function (cur) {
      if (cur && !cur.db) { db.status = 'none'; renderDb(); toast(cur.name + ' in ' + dir.name + ' cannot be read, so it is left as it is. Move it away, or pick another folder.', 9000); return; }
      db.dir = dir; db.link = new DBF.Link(dir);
      STORE.putDir(dir).catch(function () { });
      var theirs = cur && cur.db;
      db.link.known = theirs ? theirs.savedAt : 0;
      db.status = 'linked';
      if (theirs && theirs.savedAt !== S.savedAt) {
        if (!hasData(S) || theirs.savedAt > (S.savedAt || 0)) { loadDb(theirs, how === 'locate' || !hasData(S) ? 'Opened recrew_db from ' + dir.name + '.' : 'recrew_db in ' + dir.name + ' is newer (saved ' + stamp(theirs.savedAt) + '): opened it.'); return; }
        renderDb();
        dialog('Which data to keep?', '<p style="margin-top:0">This browser has changes saved <b>' + esc(stamp(S.savedAt)) + '</b> that are not in recrew_db in <b>' + esc(dir.name) + '</b> (saved ' + esc(stamp(theirs.savedAt)) + ').</p>' +
          '<p class="muted">Whichever you drop is still kept in recrew_db_history for today.</p>',
          [{ id: 'file', label: 'Use recrew_db' }, { id: 'mine', label: 'Keep this browser\'s (save it to recrew_db)', cls: 'primary' }],
          function (act) { closeDlg(); if (act === 'file') loadDb(theirs, 'Opened recrew_db.'); else writeDb(true); });
        return;
      }
      renderDb();
      if (!theirs) { S.savedAt = S.savedAt || Date.now(); writeDb(); toast('recrew_db created in ' + dir.name + '. Every change is saved to it.', 5000); }
      else if (how) toast('Saving to recrew_db in ' + dir.name + '.');
    }, function (e) { toast('That folder cannot be read: ' + (e.message || e), 8000); });
  }
  function loadDb(wrapped, msg) {
    S = M.upgrade(wrapped.data); S.savedAt = wrapped.savedAt;
    if (db.link) db.link.known = wrapped.savedAt;
    undoStack = []; $('#btnUndo').disabled = true;
    STORE.save(S).catch(function () { });
    db.status = db.link ? 'linked' : db.status;
    render(); renderDb();
    if (msg) toast(msg, 5000);
  }
  function pickFolder(how) {
    if (!DBF.supported()) { toast('This browser cannot pick a folder. Use Edge or Chrome, or keep backups.', 7000); return; }
    DBF.pick().then(function (dir) {
      closeDlg();
      /* recrew_db is found by itself only next to the app */
      return dir.getFileHandle(appFile()).then(function () { return true; }, function () { return false; }).then(function (beside) {
        if (!beside) toast('Note: ' + dir.name + ' is not the folder of this app, so recrew_db there is only found on this computer (the folder is remembered).', 9000);
        return connect(dir, how);
      });
    }, function (e) { if (e && e.name !== 'AbortError') toast('Could not use that folder: ' + (e.message || e), 7000); });
  }
  function askSetup() {
    var info = hasData(S) ? ' It starts with what this browser has now: ' + Object.keys(S.crew).length + ' crew, ' + Object.keys(S.days).length + ' planned day' + (Object.keys(S.days).length === 1 ? '' : 's') + '.' : '';
    dialog('recrew_db not found', '<p style="margin-top:0">The Scheduler keeps its data in <b>recrew_db</b>, a file in the same folder as the app. There is none next to this copy:</p>' +
      '<p class="mono" style="word-break:break-all;font-size:12.5px;background:var(--soft);padding:6px 8px;border-radius:6px">' + esc(appFolder()) + '</p>' +
      '<ul style="padding-left:18px"><li><b>Create new</b>: pick that folder, and recrew_db is made there.' + esc(info) + '</li>' +
      '<li><b>Locate</b>: pick the folder that holds recrew_db (for example a copy from another computer).</li></ul>' +
      '<p class="muted" style="font-size:12.5px">Edge asks once to let the app save in the folder. Until then, data stays in this browser only.</p>',
      [{ id: 'later', label: 'Not now' }, { id: 'locate', label: 'Locate recrew_db…' }, { id: 'create', label: 'Create new recrew_db', cls: 'primary' }],
      function (act) { if (act === 'later' || act === 'cancel' || act === 'ok') { if (act !== 'ok') closeDlg(); return; } pickFolder(act); });
  }
  function askConflict() {
    var o = db.other; if (!o) return;
    dialog('recrew_db was changed elsewhere', '<p style="margin-top:0">recrew_db was saved at <b>' + esc(stamp(o.savedAt)) + '</b> by another window or computer, after this window last read it. Saving here is paused.</p>' +
      '<p class="muted">Whichever you drop is still kept in recrew_db_history for today.</p>',
      [{ id: 'theirs', label: 'Open their recrew_db (drop my changes)' }, { id: 'mine', label: 'Keep mine (overwrite)', cls: 'danger' }],
      function (act) {
        if (act !== 'theirs' && act !== 'mine') return;
        closeDlg(); db.status = 'linked';
        if (act === 'theirs') { loadDb(o, 'Opened their recrew_db.'); } else { db.link.known = o.savedAt; writeDb(true); toast('Your data is saved to recrew_db.'); }
        db.other = null; renderDb();
      });
  }
  function dbClick() {
    if (db.status === 'none') return askSetup();
    if (db.status === 'conflict') return askConflict();
    if (db.status === 'allow') { DBF.permission(db.dir, true).then(function (p) { if (p === 'granted') connect(db.dir, 'allow'); else toast('Saving to recrew_db was not allowed. Data is kept in this browser.', 6000); }); return; }
    if (db.status === 'found') {
      return dialog('Save to recrew_db', '<p style="margin-top:0">recrew_db was read from the app\'s folder, but this computer has not been given the folder yet, so changes are only kept in this browser.</p><p>Pick this folder once:</p><p class="mono" style="word-break:break-all;font-size:12.5px;background:var(--soft);padding:6px 8px;border-radius:6px">' + esc(appFolder()) + '</p>',
        [{ id: 'cancel', label: 'Not now' }, { id: 'pick', label: 'Pick the folder…', cls: 'primary' }], function (act) { if (act === 'pick') pickFolder('create'); else closeDlg(); });
    }
    if (db.status === 'nosupport') return dialog('recrew_db', '<p style="margin-top:0">This browser reads recrew_db but cannot save it. Open the app in Microsoft Edge or Google Chrome, or use ☰ → Save a backup.</p>', [{ id: 'cancel', label: 'Close' }], function () { closeDlg(); });
    dialog('recrew_db', '<p style="margin-top:0">Every change is saved to <b>recrew_db.js</b> in <b>' + esc(db.dir ? db.dir.name : '') + '</b>' + (db.link && db.link.lastWrite ? ', last at ' + esc(new Date(db.link.lastWrite).toTimeString().slice(0, 8)) : '') + '.</p>' +
      '<p>The first save of each day keeps the file as it was in <b>' + esc(DBF.HIST) + '</b> (the last ' + DBF.KEEP + ' days). Open one with ☰ → Open a backup.</p>' +
      '<p class="muted" style="font-size:12.5px">Copy the whole folder (the app, recrew_db.js and the history) to move to another computer.</p>',
      [{ id: 'other', label: 'Use another folder…' }, { id: 'cancel', label: 'Close', cls: 'primary' }], function (act) { if (act === 'other') pickFolder('locate'); else closeDlg(); });
  }
  function day() { return S.days[ui.iso]; }
  function dutyIdx(id) { var l = M.dutyList(S); for (var i = 0; i < l.length; i++) if (l[i].id === id) return i; return 0; }
  function color(dutyId) { return COLORS[dutyIdx(dutyId) % COLORS.length]; }

  /* kinds of day: sea, port, turnaround */
  function kindOptions(cur) { return M.KINDS.map(function (k) { return '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + M.KIND_NAME[k] + '</option>'; }).join(''); }
  function kindWord(k) { return (M.KIND_NAME[k] || 'day').toLowerCase(); }

  /* ---------------- top bar ---------------- */
  function renderTop() {
    $('#dayPick').value = ui.iso;
    var d = day(), p = $('#dayPill');
    p.className = 'daypill' + (d ? ' ' + d.kind : '');
    p.textContent = d ? (d.kind === 'sea' ? 'Sea day' : (d.kind === 'turn' ? 'Turnaround' : 'Port') + (d.port ? ' · ' + d.port : '')) : 'Not planned';
    $$('.tabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === ui.tab); });
    $$('.tab').forEach(function (t) { t.classList.toggle('on', t.id === 'tab-' + ui.tab); });
  }
  function render() {
    renderTop();
    if (ui.tab === 'board') renderBoard();
    else if (ui.tab === 'roster') renderRoster();
    else if (ui.tab === 'templates') renderTemplates();
    else if (ui.tab === 'rules') renderRules();
  }

  /* ---------------- day board ---------------- */
  var probs = [];
  function span() { return S.settings.view.to - S.settings.view.from; }
  function pct(m) { return ((m - S.settings.view.from) / span() * 100) + '%'; }

  function renderBoard() {
    var d = day();
    $('#empty').hidden = !!d; $('#dayArea').hidden = !d;
    probs = d ? M.checkDay(S, ui.iso) : [];
    renderCrewList();
    if (!d) { renderEmpty(); renderIssues(); return; }
    var g = $('#centre');
    g.style.setProperty('--hour', (60 / span() * 100) + '%');
    g.style.setProperty('--hour0', ((60 - S.settings.view.from % 60) % 60 / span() * 100) + '%');
    /* Timeline, or the station chart of a duty that has one */
    var sd = M.stationDuties(S, ui.iso);
    if (ui.view !== 'timeline' && !sd.some(function (x) { return x.id === ui.view; })) ui.view = 'timeline';
    $('#viewBar').hidden = false;
    $('#viewBar').innerHTML = (sd.length ? '<div class="seg"><button type="button" data-act="view" data-v="timeline" class="' + (ui.view === 'timeline' ? 'on' : '') + '">Timeline</button>' +
      sd.map(function (x) { var c = M.chart(S, ui.iso, x.id); return '<button type="button" data-act="view" data-v="' + x.id + '" class="' + (ui.view === x.id ? 'on' : '') + '">Stations · ' + esc(x.name) + (c.free.length ? ' <span class="tag warn">' + c.free.length + ' to place</span>' : '') + '</button>'; }).join('') + '</div>' : '') +
      '<span class="spacer"></span>' + (function () { var n = onDayPicked().length; return n ? '<span class="selgrp"><span class="selinfo">' + n + ' selected</span><button type="button" class="sbtn danger" data-act="removesel" title="Take the selected people off this day (Delete key)">🗑 Remove selected</button><button type="button" class="sbtn" data-act="pickclear">Clear selection</button></span>' : ''; })() + '<button type="button" class="sbtn" data-act="clearboard" title="Take everyone off this day">✕ Clear board</button><button type="button" class="sbtn" data-act="switchteam" title="Everyone on one shift goes to the other, and the other way round">⇄ Switch team</button>';
    var st = ui.view !== 'timeline';
    $('#dutyBar').hidden = st; $('#gantt').hidden = st; $('#stations').hidden = !st;
    if (st) renderStations(ui.view); else { renderDutyBar(); renderGantt(); }
    renderIssues();
  }

  /* ---- the station chart: ST # | tables | two names, as printed ---- */
  function renderStations(dutyId) {
    var d = day(), x = S.duties[dutyId], c = M.chart(S, ui.iso, dutyId);
    var hours = T.rangesText(M.hours(x, d.kind));
    var nonLeads = Object.keys(c.on).filter(function (cid) { return !c.on[cid].lead; }).sort(function (a, b) { return name(a).localeCompare(name(b)); });
    var anyRole = nonLeads.some(function (k) { return roleOfCrew(k); });
    function opts(cur, slot) {
      var o = '<option value="">—</option>';
      if (cur) o += '<option value="' + cur + '" selected>' + esc(name(cur)) + '</option>';
      /* the left places list waiters only, the right places junior waiters only
         (everyone, when nobody on the chart has a waiter or junior waiter position) */
      var want = slot ? 'junior' : 'waiter', fits = function (k) { return !anyRole || roleOfCrew(k) === want; };
      var free = c.free.filter(function (k) { return k !== cur && fits(k); }), placed = nonLeads.filter(function (k) { return k !== cur && c.placed[k] && fits(k); });
      if (free.length) o += '<optgroup label="No station yet · ' + (anyRole ? ROLE_NAME[want] : 'everyone') + '">' + free.map(function (k) { return '<option value="' + k + '">' + esc(name(k)) + '</option>'; }).join('') + '</optgroup>';
      if (placed.length) {
        o += '<optgroup label="Move here (swap)">' + placed.map(function (k) { return '<option value="' + k + '">' + esc(name(k)) + ' — ' + esc(c.placed[k].join(', ')) + '</option>'; }).join('') + '</optgroup>';
        o += '<optgroup label="Also here (a second place)">' + placed.map(function (k) { return '<option value="+' + k + '">' + esc(name(k)) + ' + ' + esc(c.placed[k].join(', ')) + '</option>'; }).join('') + '</optgroup>';
      }
      return o;
    }
    var rows = c.rows.map(function (r) {
      var sid = r.station.id, tint = r.station.tint ? ' style="background:#' + esc(r.station.tint) + '"' : '';
      var slot = function (i) {
        if (r.closed) return '<td class="sl s' + i + '">CLOSED</td>';
        var cur = r.crew[i];
        return '<td class="sl s' + i + (cur ? ' filled' : '') + '" data-sdrop="' + sid + ':' + i + '"' + tint + '><select data-slot="' + sid + ':' + i + '" aria-label="' + esc((r.station.label || 'Row') + ' ' + (i ? 'junior waiter' : 'waiter')) + '">' + opts(cur, i) + '</select></td>';
      };
      /* the station in the middle: the waiter on its left, the junior waiter on its right */
      return '<tr class="' + (r.closed ? 'closed' : '') + '">' + slot(0) + '<td class="lb"' + tint + '>' + esc(r.station.label) + '</td><td class="tb"' + tint + '>' + esc(r.station.tables) + '</td>' + slot(1) +
        '<td class="cl"><label title="Closed today"><input type="checkbox" data-closed="' + sid + '"' + (r.closed ? ' checked' : '') + '> closed</label></td></tr>';
    }).join('');
    var others = M.stationDuties(S, ui.iso).filter(function (o) { return o.id !== dutyId && M.chart(S, ui.iso, o.id).rows.some(function (r) { return r.closed || r.crew[0] || r.crew[1]; }); });
    $('#stations').innerHTML = '<div class="sthead"><h2>' + esc(x.name + ' ' + hours) + '</h2><span class="muted">' + nonLeads.length + ' crew · ' +
      c.rows.filter(function (r) { return r.closed; }).length + ' closed · Stations and tables are set in Templates</span>' +
      (others.length ? '<span class="spacer"></span>' + others.map(function (o) { return '<button type="button" class="sbtn" data-act="copyst" data-from="' + o.id + '">⧉ Copy stations from ' + esc(o.name) + '</button>'; }).join('') : '') + '</div>' +
      '<div class="free"><b>' + (c.free.length ? c.free.length + ' without a station' : '✓ Everyone has a station') + '</b>' +
      '<span class="muted" style="font-size:12px"> — drag a name onto a place, tap a name then a place, or pick from the lists. Names dropped from the left join ' + esc(x.name) + '.</span>' +
      (c.free.length ? '<div class="schips">' + c.free.map(function (k) { return '<span class="schip' + (isPicked(k) ? ' sel' : '') + '" draggable="true" data-schip="' + k + '">' + esc(name(k)) + '</span>'; }).join('') + '</div>' : '') + '</div>' +
      '<div class="stleads"><b>Leads</b> ' + (c.leads.length ? c.leads.map(function (k) { return '<span class="schip lead" title="Lead (set in the assignment on the Timeline)">' + esc(name(k)) + '</span>'; }).join(' ') : '<span class="muted">none yet (tick “Leads this group” on the Timeline)</span>') + '</div>' +
      '<table class="stc"><thead><tr><th class="s0">Waiter</th><th>ST #</th><th>Tables</th><th class="s1">Junior waiter</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>';
    $('#dayArea').classList.toggle('target-hint', picked().length > 0);
  }
  /* copy another duty's chart here (breakfast to lunch) */
  function copyStationsFrom(fromId) {
    var toId = ui.view, d = day(), from = S.duties[fromId], to = S.duties[toId];
    if (!from || !to) return;
    var cur = M.chart(S, ui.iso, toId), has = cur.rows.some(function (r) { return r.crew[0] || r.crew[1] || r.closed; });
    var missing = M.notOn(S, ui.iso, fromId, toId);
    var canAdd = M.hours(to, d.kind).length;
    function go(add) {
      var res;
      closeDlg();
      change(function () { res = M.copyStations(S, ui.iso, fromId, toId, add); });
      toast('Copied from ' + from.name + ': ' + res.placed + ' place' + (res.placed === 1 ? '' : 's') + (res.added.length ? ', ' + res.added.length + ' joined ' + to.name : '') +
        (res.left.length ? '. Left out (not on ' + to.name + '): ' + res.left.map(name).join('; ') : '') + '. Undo puts it back.', res.left.length ? 9000 : 4500);
    }
    if (!missing.length && !has) return go(false);
    var body = (has ? '<p>This replaces the stations already set on <b>' + esc(to.name) + '</b>.</p>' : '') +
      (missing.length ? '<p><b>' + missing.length + '</b> of the ' + esc(from.name) + ' team ' + (missing.length === 1 ? 'is' : 'are') + ' not on ' + esc(to.name) + ' yet:</p><div class="list" style="max-height:180px;overflow:auto">' +
        missing.map(function (k) { return '<div>' + esc(name(k)) + '</div>'; }).join('') + '</div>' +
        (canAdd ? '' : '<p class="muted">' + esc(to.name) + ' has no times for a ' + kindWord(d.kind) + ', so they can only be left out.</p>') : '');
    var btns = [{ id: 'cancel', label: 'Cancel' }];
    if (missing.length) { btns.push({ id: 'only', label: 'Copy, leave them out' }); if (canAdd) btns.push({ id: 'add', label: 'Copy and add them to ' + to.name, cls: 'primary' }); }
    else btns.push({ id: 'only', label: 'Copy', cls: 'primary' });
    dialog('Copy stations from ' + from.name, body, btns, function (act) { if (act === 'cancel') return closeDlg(); go(act === 'add'); });
  }

  /* switch the teams of two shifts */
  function openSwitch() {
    var d = day(), ds = runningDuties();
    var cnt = function (id) { return d.assigns.filter(function (a) { return a.duty === id; }).length; };
    var withCrew = ds.filter(function (x) { return cnt(x.id); });
    if (ds.length < 2 || !withCrew.length) { toast('Switching needs two shifts on this day with people on at least one.'); return; }
    var a0 = withCrew[0].id, b0 = (ds.filter(function (x) { return x.id !== a0 && x.sheet === S.duties[a0].sheet; })[0] || ds.filter(function (x) { return x.id !== a0; })[0]).id;
    function sel(id, cur) { return '<select id="' + id + '" style="width:100%;max-width:none">' + ds.map(function (x) { return '<option value="' + x.id + '"' + (x.id === cur ? ' selected' : '') + '>' + esc(x.name) + ' · ' + esc(T.rangesText(M.hours(x, d.kind)) || 'no times') + ' · ' + cnt(x.id) + ' on it</option>'; }).join('') + '</select>'; }
    dialog('Switch team', '<p class="muted" style="margin-top:0">Everyone on the first shift goes to the second, and everyone on the second to the first. They take the new shift\'s hours; leads stay leads.</p>' +
      '<div class="form" style="grid-template-columns:auto minmax(0,1fr)"><label for="swA">Shift</label>' + sel('swA', a0) + '<label for="swB">with</label>' + sel('swB', b0) + '</div><div id="swPrev" class="list" style="margin-top:10px"></div>',
      [{ id: 'cancel', label: 'Cancel' }, { id: 'go', label: '⇄ Switch', cls: 'primary' }],
      function (act) {
        if (act === 'cancel') return closeDlg();
        var a = $('#swA').value, b = $('#swB').value;
        if (a === b) { toast('Pick two different shifts.'); return; }
        if (!cnt(a) && !cnt(b)) { toast('Nobody is on either shift.'); return; }
        var res; closeDlg();
        change(function () { res = M.switchTeams(S, ui.iso, a, b); });
        toast('Switched: ' + res.toB + ' → ' + S.duties[b].name + ', ' + res.toA + ' → ' + S.duties[a].name + '.' +
          (res.hours.length ? ' Personal hours reset for ' + res.hours.map(name).join('; ') + '.' : '') + ' Undo puts it back.', res.hours.length ? 8000 : 4500);
      });
    function prev() {
      var a = $('#swA').value, b = $('#swB').value, el = $('#swPrev');
      if (a === b) { el.innerHTML = '<div class="muted">Pick two different shifts.</div>'; return; }
      var both = {}, inA = {}; d.assigns.forEach(function (x) { if (x.duty === a) inA[x.crew] = 1; });
      d.assigns.forEach(function (x) { if (x.duty === b && inA[x.crew]) both[x.crew] = 1; });
      var line = function (from, to) {
        var ps = d.assigns.filter(function (x) { return x.duty === from && !both[x.crew]; });
        var miss = !M.hours(S.duties[to], d.kind).length;
        return '<div><b>' + ps.length + '</b> from ' + esc(S.duties[from].name) + ' → ' + esc(S.duties[to].name) + ' ' + esc(T.rangesText(M.hours(S.duties[to], d.kind))) +
          (miss && ps.length ? ' <span class="tag warn">no ' + kindWord(d.kind) + ' times: they keep their hours</span>' : '') + '</div>';
      };
      el.innerHTML = line(a, b) + line(b, a) + (Object.keys(both).length ? '<div class="muted">' + Object.keys(both).length + ' on both stay as they are.</div>' : '');
    }
    $('#swA').onchange = prev; $('#swB').onchange = prev; prev();
  }

  /* place a person on a slot; someone not on the duty joins it first */
  function placeAt(slotKey, cid, second) {
    var p = slotKey.split(':'), dutyId = ui.view, d = day(), x = S.duties[dutyId];
    if (!x || !S.crew[cid]) return;
    var on = d.assigns.some(function (a) { return a.crew === cid && a.duty === dutyId; });
    if (!on) {
      if (!M.available(S, S.crew[cid], ui.iso, dutyId).ok) { toast(notFor(cid, dutyId)); return; }
      if (!M.hours(x, d.kind).length) { toast(x.name + ' has no times for a ' + kindWord(d.kind) + '. Set them in Templates.'); return; }
    }
    change(function () {
      if (!on) M.addAssign(S, ui.iso, cid, dutyId);
      M.place(S, ui.iso, dutyId, p[0], +p[1], cid, !second);
      ui.sel = null;
    });
    if (!on) toast(name(cid) + ' → ' + x.name + ' and placed.');
  }

  function renderEmpty() {
    var prev = Object.keys(S.days).filter(function (k) { return k < ui.iso; }).sort().pop();
    var others = Object.keys(S.days).sort().reverse();
    var noCrew = !Object.keys(S.crew).length;
    $('#empty').innerHTML = '<h2>' + esc(T.dateText(ui.iso, true)) + ' is not planned yet</h2>' +
      (noCrew ? '<p class="muted">Start by importing the crew master list (Roster tab), or import an existing schedule: its names are added for you to confirm.</p>' : '') +
      '<div class="db" style="padding:0"><div class="two"><div><label class="f">Kind of day</label><select id="ndKind">' + kindOptions('sea') + '</select></div>' +
      '<div><label class="f">Port</label><input type="text" id="ndPort" placeholder="e.g. St Lucia"></div></div>' +
      '<label class="f">Start from</label><select id="ndFrom"><option value="">An empty day (duties from the templates)</option>' +
      others.map(function (k) { return '<option value="' + k + '"' + (k === prev ? ' selected' : '') + '>The team of ' + esc(T.dateText(k, true)) + '</option>'; }).join('') + '</select>' +
      '<p class="muted" style="font-size:12.5px">The team keeps its duties; times follow the templates for the new kind of day, unless someone had personal hours.</p></div>' +
      '<div style="display:flex;gap:8px;margin-top:10px"><button class="sbtn primary" data-act="makeday">Make the day</button><button class="sbtn" data-act="importsched">Import schedules…</button></div>';
  }

  function crewStatus(p) {
    var av = M.available(S, p, ui.iso);
    if (!av.ok && av.why === 'incharge') { var av2 = M.available(S, Object.assign({}, p, { inCharge: false }), ui.iso); if (!av2.ok) av = av2; }
    if (!av.ok && av.why === 'medical') return { ok: false, tag: 'medical off', sub: 'until ' + M.medicalText(p) };
    var mf = M.medicalFrom(p, ui.iso);
    if (av.ok && mf > 0 && mf < 1440) return { ok: true, tag: 'medical', sub: 'medical off until ' + T.fmt(mf) + ' today', warn: true };
    if (!av.ok) return { ok: false, tag: { incharge: 'in charge', dayoff: 'day off', notyet: 'signs on ' + T.dateText(p.signOn), signedoff: 'signed off', left: 'left the list' }[av.why] || av.why };
    if (p.signOff && p.signOff <= T.addDays(ui.iso, 6)) return { ok: true, tag: 'off ' + T.dateText(p.signOff), warn: true };
    return { ok: true };
  }
  function renderCrewList() {
    var d = day(), on = {};
    if (d) d.assigns.forEach(function (a) { on[a.crew] = (on[a.crew] || 0) + 1; });
    var q = N.key(ui.search);
    var sq = ui.search.toLowerCase().trim();
    var skillsOf = function (p) { return (p.skills || []).map(function (k) { return M.skillName(S, k); }).filter(Boolean); };
    var list = M.crewList(S).filter(function (p) { return !q || N.key(p.name).indexOf(q) >= 0 || p.name.toLowerCase().indexOf(sq) >= 0 || (sq.length > 2 && skillsOf(p).some(function (n) { return n.toLowerCase().indexOf(sq) >= 0; })); });
    var pos = renderPosFilter();
    if (pos) list = list.filter(function (p) { return posOf(p) === pos; });
    /* crew in charge of a venue: in their own group at the bottom, not on the schedule */
    var ic = list.filter(function (p) { return p.inCharge; });
    list = list.filter(function (p) { return !p.inCharge; });
    if (ui.onlyFree) list = list.filter(function (p) { return !on[p.id]; });
    list.sort(function (a, b) { return (crewStatus(a).ok ? 0 : 1) - (crewStatus(b).ok ? 0 : 1) || a.name.localeCompare(b.name); });
    if (ui.onlyFree) ic = ic.filter(function (p) { return !on[p.id]; });
    ic.sort(function (a, b) { return a.name.localeCompare(b.name); });
    var item = function (p) {
      var st = crewStatus(p);
      return '<div class="crew' + (st.ok ? '' : ' na') + (isPicked(p.id) ? ' sel' : '') + '" draggable="' + st.ok + '" data-crew="' + p.id + '" title="' + esc(p.name + (p.position ? ' · ' + p.position : '') + (skillsOf(p).length ? '\nSkills: ' + skillsOf(p).join(', ') : '')) + '">' +
        '<div class="nm">' + esc(p.name) + (p.position || sq.length > 2 || st.sub ? '<div class="pos">' + esc(p.position || '') + (st.sub ? '<span class="medsub">' + (p.position ? ' · ' : '') + esc(st.sub) + '</span>' : '') + (sq.length > 2 && p.name.toLowerCase().indexOf(sq) < 0 ? skillsOf(p).filter(function (n) { return n.toLowerCase().indexOf(sq) >= 0; }).map(function (n) { return ' <span class="tag skill">' + esc(n) + '</span>'; }).join('') : '') + '</div>' : '') + '</div>' +
        (on[p.id] ? '<span class="tag ok">on</span>' : '') + (st.tag ? '<span class="tag ' + (st.ok ? 'warn' : 'bad') + '">' + esc(st.tag) + '</span>' : '') + '</div>';
    };
    /* on a station screen the list comes in two sections, waiters and junior waiters (then everyone else) */
    var html = '';
    if (ui.view !== 'timeline' && S.duties[ui.view]) {
      [['waiter', ROLE_NAME.waiter], ['junior', ROLE_NAME.junior], ['', 'Other positions']].forEach(function (g) {
        var ps = list.filter(function (p) { return M.roleOf(p.position) === g[0]; });
        if (ps.length) html += '<div class="crewsec" data-sec="' + (g[0] || 'other') + '">' + g[1] + ' <span>' + ps.length + '</span></div>' + ps.map(item).join('');
      });
    } else html = list.map(item).join('');
    if (ic.length) html += '<div class="crewsec ic" data-sec="incharge">Crew in charge <span>' + ic.length + '</span></div>' + ic.map(function (p) {
      var av = M.available(S, p, ui.iso, icDuty()), ok = av.ok || av.why === 'incharge';
      return '<div class="crew ic' + (ok ? '' : ' na') + (isPicked(p.id) ? ' sel' : '') + '" draggable="' + ok + '" data-crew="' + p.id + '" title="' + esc(p.name + ' is crew in charge' + (p.inChargeOf ? ' of ' + p.inChargeOf : '') + ': off the schedule until unticked on their card. They can go on the duties of the CREW IN CHARGE page.') + '">' +
        '<div class="nm">' + esc(p.name) + '<div class="pos">' + esc((p.inChargeOf ? 'In charge · ' + p.inChargeOf : 'In charge') + (p.position ? ' · ' + p.position : '')) + '</div></div>' +
        (on[p.id] ? '<span class="tag ok">on</span>' : '') + (!ok ? '<span class="tag bad">' + esc(crewStatus(p).tag || '') + '</span>' : '') + '</div>';
    }).join('');
    var any = list.length + ic.length;
    $('#crewList').innerHTML = any ? html : '<p class="hint">' + (Object.keys(S.crew).length ? 'Nobody matches' + (S.settings.listPos ? ' in ' + esc(S.settings.listPos === NOPOS ? 'No position' : S.settings.listPos) + '. <button class="linkbtn" data-act="allpos">Show all positions</button>' : '.') : 'No crew yet. Import the master list in the Roster tab.') + '</p>';
    renderPickBar();
  }

  var ROLE_NAME = { waiter: 'Waiters', junior: 'Junior waiters' };
  function roleOfCrew(cid) { return S.crew[cid] ? M.roleOf(S.crew[cid].position) : ''; }

  /* the position filter above the crew list: every position on the crew, with how many hold it */
  var NOPOS = '~none';
  function posOf(p) { return String(p.position || '').trim() || NOPOS; }
  function renderPosFilter() {
    var el = $('#posFilter'), cur = S.settings.listPos || '', n = {};
    M.crewList(S).forEach(function (p) { var k = posOf(p); n[k] = (n[k] || 0) + 1; });
    if (cur && !n[cur]) n[cur] = 0;   /* kept when nobody holds it today, so the choice is not lost */
    var keys = Object.keys(n).filter(function (k) { return k !== NOPOS; }).sort(function (a, b) { return a.localeCompare(b); });
    if (n[NOPOS] !== undefined) keys.push(NOPOS);
    if (el) {
      el.innerHTML = '<option value="">All positions (' + M.crewList(S).length + ')</option>' + keys.map(function (k) {
        return '<option value="' + esc(k) + '"' + (k === cur ? ' selected' : '') + '>' + esc(k === NOPOS ? 'No position' : k) + ' (' + n[k] + ')</option>';
      }).join('');
      el.hidden = keys.length < 2 && !cur;
      el.classList.toggle('on', !!cur);
    }
    return cur;
  }

  /* ---- picking several people: Ctrl-click (or "Pick several"), Shift-click for a run; then a duty, a place,
     or the bar's actions apply to all of them ---- */
  /* the picked people who are on the day */
  function onDayPicked() { var d = day(); return d ? picked().filter(function (k) { return d.assigns.some(function (a) { return a.crew === k; }); }) : []; }
  function removePicked() {
    var who = onDayPicked(), d = day(); if (!who.length) return false;
    change(function () { d.assigns = d.assigns.filter(function (a) { return who.indexOf(a.crew) < 0; }); clearPicks(); });
    toast((who.length === 1 ? name(who[0]) : who.length + ' people') + ' removed from ' + T.dateText(ui.iso) + '. Undo puts ' + (who.length === 1 ? 'them' : 'them all') + ' back.', 5000);
    return true;
  }
  function picked() { return ui.picks.length ? ui.picks.slice() : ui.sel ? [ui.sel] : []; }
  function isPicked(cid) { return ui.picks.length ? ui.picks.indexOf(cid) >= 0 : ui.sel === cid; }
  function clearPicks() { ui.picks = []; ui.sel = null; ui.anchor = null; }
  function togglePick(cid, range, order) {
    if (!ui.picks.length && ui.sel && ui.sel !== cid) ui.picks = [ui.sel];
    ui.sel = null;
    if (range && ui.anchor && order) {
      var i = order.indexOf(ui.anchor), j = order.indexOf(cid);
      if (i >= 0 && j >= 0) { order.slice(Math.min(i, j), Math.max(i, j) + 1).forEach(function (k) { if (ui.picks.indexOf(k) < 0) ui.picks.push(k); }); ui.anchor = cid; return; }
    }
    var at = ui.picks.indexOf(cid);
    if (at >= 0) ui.picks.splice(at, 1); else ui.picks.push(cid);
    ui.anchor = cid;
  }
  function renderPickBar() {
    var b = $('#pickBar'); if (!b) return;
    var ps = picked(), d = day();
    b.hidden = ps.length < 2 && !ui.multi;
    if (b.hidden) return;
    var onDay = d ? ps.filter(function (k) { return d.assigns.some(function (a) { return a.crew === k; }); }) : [];
    var duties = d ? runningDuties().filter(function (x) { return M.hours(x, d.kind).length; }) : [];
    b.innerHTML = '<div><b>' + ps.length + ' picked</b> <span class="muted">' + (ps.length ? esc(ps.slice(0, 3).map(name).join('; ') + (ps.length > 3 ? ' …' : '')) : 'tap names to pick them') + '</span></div>' +
      (ps.length ? '<div class="muted" style="font-size:12px">' + (ui.view === 'timeline' ? 'Tap a duty, drag them onto one, or:' : 'Tap a place: they fill it and the next free places.') + '</div>' +
        '<div class="pickacts">' + (d ? '<select id="pickDuty" aria-label="Add the picked crew to a duty"><option value="">Add to a duty…</option>' + duties.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('') + '</select>' : '') +
        (onDay.length ? '<button type="button" class="sbtn danger" data-act="pickoff">Take ' + onDay.length + ' off the day</button>' : '') +
        '<button type="button" class="sbtn" data-act="pickclear">Clear</button></div>' : '');
  }
  function assignPicked(dutyId) {
    var ps = picked(), x = S.duties[dutyId], d = day(); if (!ps.length || !x || !d) return;
    if (ps.length === 1) { assign(ps[0], dutyId); clearPicks(); render(); return; }
    var res;
    change(function () { res = M.assignMany(S, ui.iso, ps, dutyId); clearPicks(); });
    var why = { medical: 'medical off', notincharge: 'not crew in charge', incharge: 'crew in charge: CREW IN CHARGE page only', already: 'already on it', notimes: 'no times on a ' + kindWord(d.kind) + '', dayoff: 'day off', notyet: 'not on board', signedoff: 'signed off', left: 'left', unknown: 'unknown' };
    toast(res.added.length + ' → ' + x.name + (res.skipped.length ? '. Not added: ' + res.skipped.map(function (k) { return name(k.crew) + ' (' + (why[k.why] || k.why) + ')'; }).join('; ') : '') + '.', res.skipped.length ? 8000 : 3500);
  }
  /* several picked onto the chart: this place, then the next open empty places in order */
  function placeMany(slotKey, ids) {
    var c = M.chart(S, ui.iso, ui.view), p = slotKey.split(':'), slots = [], started = false;
    c.rows.forEach(function (r) { [0, 1].forEach(function (i) {
      if (r.station.id === p[0] && i === +p[1]) started = true;
      if (started && !r.closed && (!r.crew[i] || (r.station.id === p[0] && i === +p[1]))) slots.push(r.station.id + ':' + i);
    }); });
    var x = S.duties[ui.view], d = day(), skipped = [];
    change(function () {
      ids.forEach(function (cid) {
        var on = d.assigns.some(function (a) { return a.crew === cid && a.duty === ui.view; });
        if (!on && (!M.available(S, S.crew[cid], ui.iso, x.id).ok || !M.hours(x, d.kind).length)) { skipped.push(cid); return; }
        /* a waiter to a left place, a junior waiter to a right one, when one is still open; else the next open place */
        var want = { waiter: '0', junior: '1' }[roleOfCrew(cid)], at = want ? slots.findIndex(function (k) { return k.slice(-1) === want; }) : -1;
        var sl = slots.splice(at >= 0 ? at : 0, 1)[0]; if (!sl) { skipped.push(cid); return; }
        if (!on) M.addAssign(S, ui.iso, cid, ui.view);
        var q = sl.split(':'); M.place(S, ui.iso, ui.view, q[0], +q[1], cid, true);
      });
      clearPicks();
    });
    toast((ids.length - skipped.length) + ' placed' + (skipped.length ? '; not placed: ' + skipped.map(name).join('; ') : '') + '.', skipped.length ? 7000 : 3000);
  }

  function runningDuties() {
    var d = day();
    return M.dutyList(S).filter(function (x) { return M.hours(x, d.kind).length || d.assigns.some(function (a) { return a.duty === x.id; }); });
  }
  function axisHtml() {
    var v = S.settings.view, ticks = '';
    for (var t = Math.ceil(v.from / 60) * 60; t < v.to; t += 60) ticks += '<span style="left:' + pct(t) + '">' + T.fmt(t).slice(0, 2) + '</span>';
    return '<div class="axis"><div></div><div class="tk">' + ticks + '</div></div>';
  }
  function renderDutyBar() {
    var d = day(), cov = M.coverage(S, ui.iso), v = S.settings.view;
    var html = axisHtml();
    runningDuties().forEach(function (x) {
      var sl = cov[x.id] || [], n = d.assigns.filter(function (a) { return a.duty === x.id; }).length, tgt = x.target[d.kind] || 0;
      var mx = Math.max(1, tgt, Math.max.apply(null, sl.map(function (s) { return s.n; }).concat([0])));
      var w = span(), H = 30, step = sl.length ? (w / sl.length) : w, line = '', tl = '', shorts = '';
      sl.forEach(function (s, i) {
        var x0 = i * step, y = H - 2 - s.n / mx * (H - 6), yt = H - 2 - s.target / mx * (H - 6);
        line += (i ? 'L' : 'M') + x0 + ' ' + y + 'L' + (x0 + step) + ' ' + y;
        if (s.target) tl += 'M' + x0 + ' ' + yt + 'L' + (x0 + step) + ' ' + yt;
        if (s.target && s.n < s.target) shorts += '<rect x="' + x0 + '" y="0" width="' + step + '" height="' + H + '" fill="rgba(180,35,24,.15)"><title>' + T.fmt(s.t) + ': ' + s.n + ' of ' + s.target + '</title></rect>';
      });
      var hours = M.hours(x, d.kind).map(function (r) { return '<rect x="' + (r[0] - v.from) + '" y="0" width="' + (r[1] - r[0]) + '" height="' + H + '" fill="' + color(x.id) + '" opacity=".08"/>'; }).join('');
      html += '<div class="dline" data-drop="1" data-duty="' + x.id + '"><div class="dn" title="' + esc(x.name + ' ' + T.rangesText(M.hours(x, d.kind)) + (n ? ' · click to see them on the timeline' : ' · click for details')) + '"><span class="sw" style="background:' + color(x.id) + '"></span><span class="t">' + esc(x.name) + '</span><span class="tag">' + n + (tgt ? '/' + tgt : '') + '</span></div>' +
        '<svg class="curve" viewBox="0 0 ' + w + ' ' + H + '" preserveAspectRatio="none" aria-label="' + esc(x.name) + ' headcount">' + hours + shorts +
        (tl ? '<path d="' + tl + '" stroke="#b42318" stroke-width="1.5" stroke-dasharray="4 3" fill="none" vector-effect="non-scaling-stroke"/>' : '') +
        '<path d="' + line + '" stroke="' + color(x.id) + '" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/></svg></div>';
    });
    $('#dutyBar').innerHTML = html;
  }

  function renderGantt() {
    var d = day(), rows = {}, bad = {}, errA = {};
    probs.forEach(function (p) { if (p.sev === 'hard') { bad[p.crew] = (bad[p.crew] || 0) + 1; if (p.assign) errA[p.assign] = 1; } });
    d.assigns.forEach(function (a) { (rows[a.crew] = rows[a.crew] || []).push(a); });
    var ids = Object.keys(rows).map(function (cid) {
      var as = rows[cid].slice().sort(function (x, y) { return (x.ranges[0] ? x.ranges[0][0] : 0) - (y.ranges[0] ? y.ranges[0][0] : 0); });
      return { cid: cid, as: as, first: as[0], start: as[0].ranges[0] ? as[0].ranges[0][0] : 0 };
    }).sort(function (a, b) { return dutyIdx(a.first.duty) - dutyIdx(b.first.duty) || a.start - b.start || name(a.cid).localeCompare(name(b.cid)); });
    var html = '', sec = null, din = S.settings.dinner;
    ids.forEach(function (r) {
      if (r.first.duty !== sec) {
        sec = r.first.duty;
        var inSec = ids.filter(function (x) { return x.first.duty === sec; }).map(function (x) { return x.cid; }), all = inSec.every(function (c) { return ui.picks.indexOf(c) >= 0; });
        html += '<div class="gsec" data-drop="1" data-duty="' + sec + '" title="Drop a name here to add them to this duty"><input type="checkbox" class="rowpick" data-secpick="' + sec + '"' + (all ? ' checked' : '') + ' title="Select everyone in this group" aria-label="Select everyone in ' + esc(S.duties[sec] ? S.duties[sec].name : '') + '">' + esc(S.duties[sec] ? S.duties[sec].name : '') + '</div>';
      }
      var bars = '';
      r.as.forEach(function (a) {
        var x = S.duties[a.duty];
        a.ranges.forEach(function (rg, i) {
          bars += '<div class="bar' + (a.lead ? ' lead' : '') + (errA[a.id] ? ' err' : '') + '" data-a="' + a.id + '" data-i="' + i + '" style="left:' + pct(rg[0]) + ';width:' + ((rg[1] - rg[0]) / span() * 100) + '%;background:' + color(a.duty) + '" title="' + esc((x ? x.name : '') + ' ' + T.fmt(rg[0]) + '-' + T.fmt(rg[1]) + (a.lead ? ' · lead' : '') + (a.note ? ' · ' + a.note : '')) + '">' +
            '<span class="h l"></span>' + esc(T.fmt(rg[0]) + '-' + T.fmt(rg[1]) + ' ' + (x ? x.name : '')) + '<span class="h r"></span></div>';
        });
      });
      var dh = M.dinnerHours(S, r.cid, ui.iso);
      if (din.on && dh[0] < S.settings.view.to) {
        var dOn = M.worksDinner(S, r.cid, ui.iso), moved = dh[0] !== din.from || dh[1] !== din.to;
        bars += '<div class="bar dinner' + (dOn ? '' : ' off') + (moved && dOn ? ' own' : '') + '" data-dinner="' + r.cid + '" style="left:' + pct(dh[0]) + ';width:' + ((Math.min(dh[1], S.settings.view.to) - dh[0]) / span() * 100) + '%" title="Dinner ' + T.fmt(dh[0]) + '-' + T.fmt(dh[1]) + (moved ? ' (moved; usually ' + T.fmt(din.from) + '-' + T.fmt(din.to) + ')' : '') + '. Counts for rest. Drag to move it, drag an end to stretch it, click for more.">' +
          (dOn ? '<span class="h l"></span>' + esc(T.fmt(dh[0]) + '-' + T.fmt(dh[1]) + ' Dinner') + '<span class="h r"></span>' : 'no dinner') + '</div>';
      }
      html += '<div class="grow' + (ui.picks.indexOf(r.cid) >= 0 ? ' picked' : '') + '" data-row="' + r.cid + '"><div class="glabel" data-crewday="' + r.cid + '" title="Click: crew card · tick or Ctrl+click: select"><input type="checkbox" class="rowpick" data-rowpick="' + r.cid + '"' + (ui.picks.indexOf(r.cid) >= 0 ? ' checked' : '') + ' aria-label="Select ' + esc(name(r.cid)) + '"><span class="nm">' + esc(name(r.cid)) + '</span>' + (bad[r.cid] ? '<span class="bad" title="Rule problems">' + bad[r.cid] + '</span>' : '') + '</div><div class="track">' + bars + '</div></div>';
    });
    $('#gantt').innerHTML = '<div class="gaxis">' + axisHtml() + '</div>' + (html || '<p class="hint" style="padding:20px">Nobody on this day yet. Drag names from the left onto a duty above.</p>');
    $('#dayArea').classList.toggle('target-hint', picked().length > 0);
  }
  function name(cid) { return S.crew[cid] ? S.crew[cid].name : '(unknown)'; }

  function renderIssues() {
    var hard = probs.filter(function (p) { return p.sev === 'hard'; }), notes = probs.filter(function (p) { return p.sev !== 'hard'; });
    var c = $('#issueCount'); c.textContent = hard.length; c.className = 'count' + (hard.length ? ' bad' : '');
    if (!day()) { $('#issueList').innerHTML = ''; return; }
    var html = hard.concat(notes).map(function (p, i) {
      return '<div class="issue' + (p.sev === 'hard' ? '' : ' note') + '"><span class="rn">' + esc(M.RULE_NAMES[p.rule] || p.rule) + '</span>' + esc(p.text) +
        ' <button class="link" type="button" data-act="showme" data-i="' + i + '">Show me</button></div>';
    }).join('');
    $('#issueList').innerHTML = html || '<div class="okmsg">✓ No rule problems on this day.<br><span class="muted" style="font-size:12px">MLC rest, availability and double bookings are checked on every change, with the days before and after.</span></div>';
    ui.issueOrder = hard.concat(notes);
  }
  function showMe(p) {
    var row = $('.grow[data-row="' + p.crew + '"]');
    if (!row) return;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash');
    $$('.band').forEach(function (b) { b.remove(); });
    if (p.from != null) {
      var lo = T.dayNum(ui.iso) * 1440, a = Math.max(p.from - lo, S.settings.view.from), b = Math.min(p.to - lo, S.settings.view.to);
      if (b > a) { var band = document.createElement('div'); band.className = 'band'; band.style.left = pct(a); band.style.width = ((b - a) / span() * 100) + '%'; $('.track', row).appendChild(band); }
    }
  }

  /* ---- assigning crew to duties ---- */
  function assign(cid, dutyId) {
    var d = day(), x = S.duties[dutyId];
    if (!d || !x) return;
    if (d.assigns.some(function (a) { return a.crew === cid && a.duty === dutyId; })) { toast(name(cid) + ' is already on ' + x.name + '.'); return; }
    if (!M.available(S, S.crew[cid], ui.iso, dutyId).ok) { toast(notFor(cid, dutyId)); return; }
    if (!M.hours(x, d.kind).length) { toast(x.name + ' has no times for a ' + kindWord(d.kind) + '. Set them in Templates.'); return; }
    var before = M.checkDay(S, ui.iso).filter(function (p) { return p.crew === cid && p.sev === 'hard'; }).length;
    change(function () { M.addAssign(S, ui.iso, cid, dutyId); ui.sel = null; });
    var after = probs.filter(function (p) { return p.crew === cid && p.sev === 'hard'; }).length;
    toast(name(cid) + ' → ' + x.name + (after > before ? '   ⚠ ' + (after - before) + ' rule problem' + (after - before > 1 ? 's' : '') + ', see Checks' : ''));
  }
  function mergeRanges(rs) {
    var s = rs.slice().sort(function (a, b) { return a[0] - b[0]; }), out = [];
    s.forEach(function (r) { var l = out[out.length - 1]; if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else out.push(r.slice()); });
    return out;
  }
  function findAssign(id) { var d = day(); return d ? d.assigns.filter(function (a) { return a.id === id; })[0] : null; }

  /* dragging a bar: the middle moves it, the ends stretch it; snapped to the board's step */
  var drag = null;
  function onBarDown(e) {
    var bar = e.target.closest('.bar'); if (!bar || e.button > 0) return;
    var tr = bar.parentNode.getBoundingClientRect(), mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'm';
    if (bar.classList.contains('dinner')) {
      /* dinner moves and stretches like a duty; a click opens its own small dialog */
      var cid = bar.getAttribute('data-dinner'), dh = M.dinnerHours(S, cid, ui.iso), off = bar.classList.contains('off');
      drag = { bar: bar, dinner: cid, fixed: off, x: e.clientX, mpp: span() / tr.width, mode: mode, orig: dh, cur: dh.slice(), moved: false };
    } else {
      var a = findAssign(bar.getAttribute('data-a')), i = +bar.getAttribute('data-i');
      drag = { bar: bar, a: a, i: i, x: e.clientX, mpp: span() / tr.width, mode: mode, orig: a.ranges[i].slice(), cur: a.ranges[i].slice(), moved: false };
    }
    bar.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function onBarMove(e) {
    if (!drag) return;
    var dx = e.clientX - drag.x; if (drag.fixed || (!drag.moved && Math.abs(dx) < 4)) return;
    drag.moved = true;
    var snap = S.settings.snap, dm = Math.round(dx * drag.mpp / snap) * snap, o = drag.orig, v = S.settings.view, r;
    if (drag.mode === 'm') { var len = o[1] - o[0], s0 = Math.max(v.from, Math.min(v.to - len, o[0] + dm)); r = [s0, s0 + len]; }
    else if (drag.mode === 'l') r = [Math.max(v.from, Math.min(o[1] - snap, o[0] + dm)), o[1]];
    else r = [o[0], Math.min(v.to, Math.max(o[0] + snap, o[1] + dm))];
    drag.cur = r;
    drag.bar.style.left = pct(r[0]); drag.bar.style.width = ((r[1] - r[0]) / span() * 100) + '%';
    drag.bar.childNodes[1].nodeValue = T.fmt(r[0]) + '-' + T.fmt(r[1]) + (drag.dinner ? ' Dinner' : '');
  }
  function onBarUp() {
    if (!drag) return;
    var dg = drag; drag = null;
    if (dg.dinner) {
      if (!dg.moved) { openDinner(dg.dinner); return; }
      if (M.sameRanges([dg.cur], [dg.orig])) return;
      change(function () { M.setDinnerHours(S, dg.dinner, ui.iso, dg.cur); });
      return;
    }
    if (!dg.moved) { openAssign(dg.a.id); return; }
    if (M.sameRanges([dg.cur], [dg.orig])) return;
    change(function () { var a = findAssign(dg.a.id); a.ranges[dg.i] = dg.cur; a.ranges = mergeRanges(a.ranges); });
  }

  /* ---------------- dialogs ---------------- */
  var dlgHandler = null;
  function dialog(title, body, buttons, onAct) {
    $('#dlgForm').innerHTML = '<div class="dh">' + esc(title) + '</div><div class="db">' + body + '</div><div class="df">' +
      buttons.map(function (b) { return '<button type="button" class="sbtn' + (b.cls ? ' ' + b.cls : '') + '" data-dlg="' + b.id + '">' + esc(b.label) + '</button>'; }).join('') + '</div>';
    dlgHandler = onAct;
    var d = $('#dlg'); d.classList.remove('wide'); if (!d.open) d.showModal();
  }
  function closeDlg() { var d = $('#dlg'); if (d.open) d.close(); dlgHandler = null; }

  /* ---- right-click menu on a person of the day: add a second duty, edit, take off ---- */
  function overlaps(cid, ranges, skip) {
    var d = day(), hit = [];
    d.assigns.forEach(function (a) {
      if (a.crew !== cid || a.id === skip) return;
      if (a.ranges.some(function (r) { return ranges.some(function (q) { return q[0] < r[1] && r[0] < q[1]; }); })) hit.push(S.duties[a.duty] ? S.duties[a.duty].name : 'duty');
    });
    return hit;
  }
  var ctxAt = 0;   /* when a card opened: the scroll that brought it into view does not close it */
  function closeCtx() { var m = $('#ctx'); if (m) m.hidden = true; }
  function openCtx(cid, aid, x, y) {
    var d = day(); if (!d || !S.crew[cid]) return;
    var mine = d.assigns.filter(function (a) { return a.crew === cid; });
    var a = aid ? findAssign(aid) : null, ax = a && S.duties[a.duty];
    var addable = runningDuties().filter(function (x2) { return !mine.some(function (m) { return m.duty === x2.id; }) && M.hours(x2, d.kind).length && M.available(S, S.crew[cid], ui.iso, x2.id).ok; });
    /* the other location first: someone on the MDR is most likely wanted in the W.F.M, and the other way round */
    var here = {}; mine.forEach(function (m) { if (S.duties[m.duty]) here[S.duties[m.duty].sheet] = 1; });
    addable.sort(function (p1, p2) { return (here[p1.sheet] ? 1 : 0) - (here[p2.sheet] ? 1 : 0) || (p1.sheet < p2.sheet ? -1 : p1.sheet > p2.sheet ? 1 : 0) || p1.order - p2.order; });
    var h = '<div class="cx-h"><b>' + esc(name(cid)) + '</b><small>' + esc(mine.map(function (m) { return S.duties[m.duty] ? S.duties[m.duty].name : ''; }).join(' · ') || 'no duty yet') + '</small></div>' +
      '<div class="cx-sub"><div class="cx-t">' + (mine.length ? (mine.length === 1 ? 'Add second duty' : 'Add another duty') : 'Add a duty') + '</div>' +
      (addable.length ? addable.map(function (x2, i) {
        var ov = overlaps(cid, M.hours(x2, d.kind));
        var head = (!i || addable[i - 1].sheet !== x2.sheet) ? '<div class="cx-loc">' + esc((S.settings.sheets && S.settings.sheets[x2.sheet]) || x2.sheet) + '</div>' : '';
        return head + '<button type="button" data-cx="add" data-cid="' + cid + '" data-did="' + x2.id + '"><span class="sw" style="background:' + color(x2.id) + '"></span>' + esc(x2.name) + ' <span class="muted">' + esc(T.rangesText(M.hours(x2, d.kind))) + '</span>' +
          (ov.length ? ' <span class="tag warn" title="Overlaps ' + esc(ov.join(', ')) + '">overlaps</span>' : '') + '</button>';
      }).join('') : '<small>Every duty of this day is taken.</small>') + '</div><hr>' +
      (a ? '<button type="button" data-cx="edit" data-aid="' + a.id + '">Edit ' + esc(ax ? ax.name : 'duty') + '…</button>' : '') +
      '<button type="button" data-cx="crewday" data-cid="' + cid + '">Crew card…</button>' +
      (a ? '<button type="button" data-cx="off" data-aid="' + a.id + '" class="danger">Take off ' + esc(ax ? ax.name : 'this duty') + '</button>' : '');
    var m = $('#ctx');
    if (!m) { m = document.createElement('div'); m.id = 'ctx'; m.className = 'ctx'; m.setAttribute('role', 'menu'); document.body.appendChild(m); }
    m.innerHTML = h; m.hidden = false; m.className = 'ctx'; m.removeAttribute('data-card');
    var w = m.offsetWidth, hh = m.offsetHeight;
    m.style.left = Math.max(4, Math.min(x, innerWidth - w - 6)) + 'px';
    m.style.top = Math.max(4, Math.min(y, innerHeight - hh - 6)) + 'px';
    var f = m.querySelector('button'); if (f) f.focus();
  }
  /* a duty line clicked: when manned, the timeline scrolls to its people and they flash; otherwise its card */
  function dutyClick(did, e) {
    var d = day(), mine = d.assigns.filter(function (a) { return a.duty === did; });
    if (!mine.length) { var r = e.target.closest('.dline').getBoundingClientRect(); return openDutyCard(did, e.clientX || r.left + 40, r.bottom + 4); }
    closeCtx();
    var g = $('#gantt'), sec = g.querySelector('.gsec[data-duty="' + did + '"]');
    var bars = mine.map(function (a) { return g.querySelector('.bar[data-a="' + a.id + '"]'); }).filter(Boolean);
    var to = sec || (bars[0] && bars[0].closest('.grow'));
    if (!to) return;
    var c = $('#centre'), ax = c.querySelector('.gaxis'), off = (ax ? ax.offsetHeight : 0) + 6;
    var y = to.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop - off;
    c.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    var flash = (sec ? [sec] : []).concat(bars.map(function (b) { return b.closest('.grow'); }));
    flash.forEach(function (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); });
    setTimeout(function () { flash.forEach(function (el) { el.classList.remove('flash'); }); }, 2200);
  }
  function openDutyCard(did, x, y) {
    var d = day(), du = S.duties[did]; if (!du) return;
    var hrs = M.hours(du, d.kind), tgt = du.target[d.kind] || 0;
    var kinds = [['sea', 'Sea day'], ['port', 'Port day'], ['turn', 'Turnaround']].map(function (k) {
      var h = M.hours(du, k[0]);
      return '<div class="cx-row"><span>' + k[1] + '</span><b>' + (h.length ? esc(T.rangesText(h)) : '<span class="muted">not active</span>') + '</b>' + (h.length && du.target[k[0]] ? '<span class="muted">' + du.target[k[0]] + ' needed</span>' : '') + '</div>';
    }).join('');
    var sheet = (S.settings.sheets && S.settings.sheets[du.sheet]) || du.sheet;
    var h = '<div class="cx-h"><b><span class="sw" style="background:' + color(did) + '"></span>' + esc(du.name) + '</b><small>' + esc(sheet) + (du.stations ? ' · station chart' : '') + '</small></div>' +
      '<div class="cx-t">Today</div><div class="cx-row"><span>Hours</span><b>' + (hrs.length ? esc(T.rangesText(hrs)) : 'not active today') + '</b></div>' +
      '<div class="cx-row"><span>Manning</span><b class="' + (tgt ? 'bad' : '') + '">Nobody yet' + (tgt ? ' · 0 of ' + tgt + ' needed' : '') + '</b></div>' +
      '<div class="cx-t">Template</div>' + kinds +
      '<small class="cx-tip">To man it, pick crew on the left (or tick several), then click this duty, or drag a name onto it.</small><hr>' +
      '<button type="button" data-cx="tpl" data-did="' + did + '">Edit in Templates…</button>';
    var m = $('#ctx');
    if (!m) { m = document.createElement('div'); m.id = 'ctx'; m.className = 'ctx'; m.setAttribute('role', 'menu'); document.body.appendChild(m); }
    m.innerHTML = h; m.hidden = false; m.setAttribute('data-card', ''); ctxAt = Date.now();
    m.className = 'ctx dcard';
    var w = m.offsetWidth, hh = m.offsetHeight;
    m.style.left = Math.max(4, Math.min(x, innerWidth - w - 6)) + 'px';
    m.style.top = Math.max(4, Math.min(y, innerHeight - hh - 6)) + 'px';
  }
  /* a second duty with its own hours; when they overlap the first, the times open to trim */
  /* a duty of the CREW IN CHARGE page running today (for whether its people can be picked) */
  function icDuty() { var d = day(); if (!d) return null; var x = runningDuties().filter(function (y) { return y.sheet === 'InCharge'; })[0]; return x ? x.id : null; }
  /* why someone can't go on a duty: crew in charge only on the CREW IN CHARGE page */
  function notFor(cid, dutyId) {
    var p = S.crew[cid];
    if (p && p.inCharge) return name(cid) + ' is crew in charge' + (p.inChargeOf ? ' of ' + p.inChargeOf : '') + ': they go only on the duties of the ' + ((S.settings.sheets || {}).InCharge || 'CREW IN CHARGE') + ' page.';
    if (M.isInChargeDuty(S, dutyId)) return S.duties[dutyId].name + ' is for the crew in charge only. Tick Crew in charge on ' + name(cid) + '\'s card first.';
    return name(cid) + ' is not available on this day.';
  }
  function addSecond(cid, dutyId) {
    if (!M.available(S, S.crew[cid], ui.iso, dutyId).ok) { toast(notFor(cid, dutyId)); return; }
    var d = day(), x = S.duties[dutyId], ov = overlaps(cid, M.hours(x, d.kind) || []), id;
    change(function () { id = M.addAssign(S, ui.iso, cid, dutyId).id; });
    if (ov.length) { toast(name(cid) + ' → ' + x.name + '. Its hours overlap ' + ov.join(', ') + ': set the times for this duty.', 6000); openAssign(id); }
    else toast(name(cid) + ' → ' + x.name + ' as well.');
  }
  function onCtxClick(t) {
    var k = t.getAttribute('data-cx'); closeCtx();
    if (k === 'tpl') { ui.tab = 'templates'; render(); var dn = document.querySelector('.page.on [data-dn="' + t.getAttribute('data-did') + '"]'), row = dn && dn.closest('tr'); if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); setTimeout(function () { row.classList.remove('flash'); }, 2200); } return; }
    if (k === 'add') return addSecond(t.getAttribute('data-cid'), t.getAttribute('data-did'));
    if (k === 'edit') return openAssign(t.getAttribute('data-aid'));
    if (k === 'crewday') return openCard(t.getAttribute('data-cid'), 'day');
    if (k === 'off') { var aid = t.getAttribute('data-aid'); change(function () { var dd = day(); dd.assigns = dd.assigns.filter(function (x) { return x.id !== aid; }); }); }
  }
  function onContext(e) {
    if (!day() || ui.tab !== 'board') return;
    var t = e.target.closest('.bar[data-a], .grow[data-row], [data-schip], td.sl.filled, #crewList .crew[data-crew]');
    if (!t) { closeCtx(); return; }
    var cid = null, aid = null;
    if (t.hasAttribute('data-a')) { aid = t.getAttribute('data-a'); var a = findAssign(aid); cid = a && a.crew; }
    else if (t.hasAttribute('data-row')) cid = t.getAttribute('data-row');
    else if (t.hasAttribute('data-schip')) cid = t.getAttribute('data-schip');
    else if (t.hasAttribute('data-crew')) cid = t.getAttribute('data-crew');
    else { var sel = t.querySelector('select'); cid = sel && sel.value.replace(/^\+/, ''); }
    if (!cid) return;
    if (!aid && ui.view !== 'timeline') { var on = day().assigns.filter(function (x) { return x.crew === cid && x.duty === ui.view; })[0]; aid = on && on.id; }
    e.preventDefault();
    openCtx(cid, aid, e.clientX, e.clientY);
  }

  function openAssign(aid) {
    var a = findAssign(aid); if (!a) return;
    var d = day();
    var opts = M.dutyList(S).map(function (x) { return '<option value="' + x.id + '"' + (x.id === a.duty ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('');
    dialog(name(a.crew), '<label class="f">Duty</label><select id="aDuty">' + opts + '</select>' +
      '<label class="f">Times (24-hour; two parts with &amp;)</label><input type="text" id="aTimes" value="' + esc(T.rangesText(a.ranges)) + '">' +
      '<div class="muted" style="font-size:12px;margin-top:3px">Duty times on a ' + kindWord(d.kind) + ': ' + esc(T.rangesText(M.dutyRanges(S, a.duty, d.kind)) || 'none') + '</div>' +
      '<label class="f"><input type="checkbox" id="aLead"' + (a.lead ? ' checked' : '') + '> Leads this group (printed above it, without a number)</label>' +
      '<label class="f">Note (printed in brackets after the name)</label><input type="text" id="aNote" value="' + esc(a.note) + '" maxlength="40">',
      [{ id: 'del', label: 'Take off this duty', cls: 'danger' }, { id: 'reset', label: 'Duty times' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Save', cls: 'primary' }],
      function (act) {
        if (act === 'cancel') return closeDlg();
        if (act === 'reset') { $('#aTimes').value = T.rangesText(M.dutyRanges(S, $('#aDuty').value, d.kind)); return; }
        if (act === 'del') { closeDlg(); change(function () { var dd = day(); dd.assigns = dd.assigns.filter(function (x) { return x.id !== aid; }); }); return; }
        var rs = T.parseRanges($('#aTimes').value);
        if (!rs.length) { toast('Write the times like 06:30-10:30 or 09:30-11:00 & 11:30-16:00.'); return; }
        var dutyId = $('#aDuty').value;
        if (dutyId !== a.duty && day().assigns.some(function (x) { return x.crew === a.crew && x.duty === dutyId; })) { toast(name(a.crew) + ' is already on that duty.'); return; }
        closeDlg();
        change(function () { var x = findAssign(aid); x.duty = dutyId; x.ranges = mergeRanges(rs); x.lead = $('#aLead').checked; x.note = $('#aNote').value.trim(); });
      });
  }

  /* ---- one person's dinner on the day: works it or not, and its hours ---- */
  function openDinner(cid) {
    var d = day(); if (!d || !S.crew[cid]) return;
    var din = S.settings.dinner, h = M.dinnerHours(S, cid, ui.iso), on = M.worksDinner(S, cid, ui.iso), p = S.crew[cid];
    dialog('Dinner · ' + name(cid), '<label class="f"><input type="checkbox" id="dnOn"' + (on ? ' checked' : '') + '> Works dinner on ' + esc(T.dateText(ui.iso, true)) + '</label>' +
      '<div class="two"><div><label class="f">From</label><input type="text" class="tm tmd" id="dnFrom" inputmode="numeric" maxlength="5" autocomplete="off" value="' + T.fmt(h[0]) + '"></div>' +
      '<div><label class="f">Until</label><input type="text" class="tm tmd" id="dnTo" inputmode="numeric" maxlength="5" autocomplete="off" value="' + T.fmt(h[1]) + '"></div></div>' +
      '<p class="muted" style="font-size:12.5px">Digits only: 1700 is 17:00. Usual dinner: ' + T.fmt(din.from) + '-' + T.fmt(din.to) + ' (Rules)' + (p.dinner === false ? '; ' + esc(p.name) + ' does not usually work dinner (Roster)' : '') + '. It counts for the rest checks. On the timeline you can also drag the bar, or drag its ends.</p>',
      [{ id: 'usual', label: 'Usual hours' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Save', cls: 'primary' }],
      function (act) {
        if (act === 'cancel') return closeDlg();
        if (act === 'usual') { $('#dnFrom').value = T.fmt(din.from); $('#dnTo').value = T.fmt(din.to); $('#dnOn').checked = p.dinner !== false; return; }
        var a = T.fromDigits($('#dnFrom').value), b = T.fromDigits($('#dnTo').value), want = $('#dnOn').checked;
        if (a === null || b === null) { ($('#dnFrom').classList.toggle('bad', a === null), $('#dnTo').classList.toggle('bad', b === null)); toast('No such time. Type it in digits, e.g. 1640 or 2300.'); return; }
        if (b <= a) { $('#dnTo').classList.add('bad'); toast('Dinner ends before it starts.'); return; }
        closeDlg();
        change(function () {
          var dd = day(); dd.dinner = dd.dinner || {};
          if (want === (p.dinner !== false)) delete dd.dinner[cid]; else dd.dinner[cid] = want;
          M.setDinnerHours(S, cid, ui.iso, [a, b]);
        });
      });
  }

  /* ---- Clear board: everyone off the day; the day (sea or port, port name) stays ---- */
  function clearBoard() {
    var d = day(); if (!d) return;
    var people = {}; d.assigns.forEach(function (a) { people[a.crew] = 1; });
    var n = Object.keys(people).length;
    if (!d.assigns.length) { toast('The board is already empty.'); return; }
    dialog('Clear the board of ' + T.dateText(ui.iso, true) + '?', '<p style="margin-top:0">This takes <b>' + n + ' people</b> (' + d.assigns.length + ' duty assignment' + (d.assigns.length === 1 ? '' : 's') + ') off the day, with the station charts and dinner changes. The day stays a ' + kindWord(d.kind) + '' + (d.port ? ' in ' + esc(d.port) : '') + '.</p><p class="muted">Undo brings it all back.</p>',
      [{ id: 'cancel', label: 'Cancel' }, { id: 'go', label: 'Clear the board', cls: 'danger' }],
      function (act) { if (act !== 'go') { if (act === 'cancel') closeDlg(); return; } closeDlg(); change(function () { M.clearDay(S, ui.iso); clearPicks(); }); toast('Board cleared. Undo brings it back.', 5000); });
  }

  /* ---- the crew card: profile, this day, and the record of days and hours ---- */
  var PROFILE = [['name', 'Name (Surname, Given names)'], ['empNo', 'Crew / employee number'], ['position', 'Position'], ['department', 'Department'], ['nationality', 'Nationality'], ['cabin', 'Cabin'], ['signOn', 'Sign-on date', 'date'], ['signOff', 'Sign-off date', 'date']];
  function hoursChart(cid, to) {
    var n = 28, W = 900, H = 150, top = 16, base = 124, bw = 18, step = W / n, days = [];
    for (var i = n - 1; i >= 0; i--) { var iso = T.addDays(to, -i), dd = S.days[iso], on = dd && dd.assigns.some(function (a) { return a.crew === cid; }); days.push({ iso: iso, m: on ? M.minutesOn(S, cid, iso) : 0, on: on, off: ((S.crew[cid].daysOff || []).indexOf(iso) >= 0) }); }
    var max = Math.max(12 * 60, Math.max.apply(null, days.map(function (x) { return x.m; })));
    var y = function (m) { return base - (base - top) * m / max; };
    var g = '<line x1="0" x2="' + W + '" y1="' + base + '" y2="' + base + '" stroke="#c9d2db" stroke-width="1"/>' +
      '<line x1="0" x2="' + W + '" y1="' + y(max) + '" y2="' + y(max) + '" stroke="#eef1f4" stroke-width="1"/><text x="0" y="' + (y(max) - 4) + '" font-size="12" fill="#667382">' + T.hoursText(max) + '</text>';
    days.forEach(function (x, k) {
      var cx = k * step + step / 2, bx = cx - bw / 2, tip = T.dateText(x.iso, true) + ': ' + (x.on ? T.hoursText(x.m) + ' of work' : x.off ? 'day off' : 'not planned');
      if (x.on && x.m > 0) {
        var ty = y(x.m), r = Math.min(4, (base - ty) / 2);
        g += '<path d="M' + bx + ' ' + base + 'V' + (ty + r) + 'Q' + bx + ' ' + ty + ' ' + (bx + r) + ' ' + ty + 'H' + (bx + bw - r) + 'Q' + (bx + bw) + ' ' + ty + ' ' + (bx + bw) + ' ' + (ty + r) + 'V' + base + 'Z" fill="' + (x.iso === to ? '#0a5f6d' : '#0c7a8c') + '"/>';
      } else if (x.off) g += '<text x="' + cx + '" y="' + (base - 5) + '" font-size="11" text-anchor="middle" fill="#667382">off</text>';
      if (k % 7 === 0 || x.iso === to) g += '<text x="' + (k === 0 ? k * step : k === n - 1 ? W : cx) + '" y="' + (base + 16) + '" font-size="12" text-anchor="' + (k === 0 ? 'start' : k === n - 1 ? 'end' : 'middle') + '" fill="' + (x.iso === to ? '#16202b' : '#667382') + '">' + esc(T.dateText(x.iso)) + '</text>';
      g += '<rect x="' + (k * step) + '" y="0" width="' + step + '" height="' + H + '" fill="transparent" data-tip="' + esc(tip) + '"><title>' + esc(tip) + '</title></rect>';
    });
    return '<svg class="hchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Hours of work a day, the 28 days to ' + esc(T.dateText(to, true)) + '">' + g + '</svg>';
  }
  function openCard(cid, tab) {
    var p = S.crew[cid], d = day(); if (!p) return;
    var to = d ? ui.iso : T.today(), tot = M.crewTotals(S, cid, to), hist = M.crewHistory(S, cid);
    var own = p.own || {}, offs = (p.daysOff || []).slice().sort();
    tab = tab === 'day' && !d ? 'profile' : (tab || 'profile');
    var st = M.available(S, p, to), stTag = p.active === false ? '<span class="tag bad">left the list</span>' : !st.ok ? '<span class="tag bad">' + esc({ medical: 'medical off until ' + M.medicalText(p), incharge: 'crew in charge', dayoff: 'day off', notyet: 'not on board yet', signedoff: 'signed off' }[st.why] || st.why) + '</span>' : '<span class="tag ok">on board</span>';
    var head = '<div class="cardhead"><div><div class="muted" style="font-size:12.5px">' + esc([p.position, p.department, p.nationality].filter(Boolean).join(' · ') || 'No details yet') + '</div>' +
      ((p.skills || []).length ? '<div class="skillrow">' + p.skills.map(function (k) { return M.skillName(S, k); }).filter(Boolean).map(function (n) { return '<span class="tag skill">' + esc(n) + '</span>'; }).join('') + '</div>' : '') + '</div><div>' + stTag + (!p.fromList ? ' <span class="tag warn">not on the master list</span>' : '') + '</div></div>' +
      '<div class="seg cardtabs">' + [['day', 'This day', !!d], ['profile', 'Profile', true], ['skills', 'Skills' + ((p.skills || []).length ? ' · ' + p.skills.length : ''), true], ['history', 'Work & hours', true]].filter(function (x) { return x[2]; }).map(function (x) { return '<button type="button" data-dlg="tab:' + x[0] + '" class="' + (tab === x[0] ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>';
    /* this day */
    var dayHtml = '';
    if (d) {
      var mine = d.assigns.filter(function (a) { return a.crew === cid; });
      var off = offs.indexOf(ui.iso) >= 0, dn = d.dinner && d.dinner[cid] !== undefined ? (d.dinner[cid] ? 'yes' : 'no') : 'default';
      dayHtml = '<h3 class="ch">' + esc(T.dateText(ui.iso, true)) + ' · ' + M.KIND_NAME[d.kind].toLowerCase() + '</h3>' +
        (mine.length ? '<div class="list">' + mine.map(function (a) { return '<div><span class="sw" style="background:' + color(a.duty) + ';display:inline-block;margin-right:6px"></span><b>' + esc(S.duties[a.duty] ? S.duties[a.duty].name : '') + '</b> ' + esc(T.rangesText(a.ranges)) + (a.lead ? ' <span class="tag">lead</span>' : '') + (a.note ? ' <span class="muted">' + esc(a.note) + '</span>' : '') + ' <button type="button" class="link" data-dlg="edit:' + a.id + '">edit</button></div>'; }).join('') + '</div>' : '<p class="muted">No duty on this day.</p>') +
        '<label class="f">Add a duty (works in two places)</label><select id="cdAdd"><option value="">—</option>' + runningDuties().filter(function (x) { return M.hours(x, d.kind).length && !mine.some(function (a) { return a.duty === x.id; }) && M.available(S, p, ui.iso, x.id).ok; }).map(function (x) { return '<option value="' + x.id + '">' + esc(x.name + ' ' + T.rangesText(M.hours(x, d.kind))) + '</option>'; }).join('') + '</select>' +
        '<label class="f">Dinner on ' + esc(T.dateText(ui.iso)) + ' (' + T.fmt(M.dinnerHours(S, cid, ui.iso)[0]) + '-' + T.fmt(M.dinnerHours(S, cid, ui.iso)[1]) + ', counts for rest; drag the bar on the timeline to change it)</label>' +
        '<select id="cdDin"><option value="default"' + (dn === 'default' ? ' selected' : '') + '>As usual for this person (' + (p.dinner === false ? 'no dinner' : 'works dinner') + ')</option><option value="yes"' + (dn === 'yes' ? ' selected' : '') + '>Works dinner</option><option value="no"' + (dn === 'no' ? ' selected' : '') + '>No dinner</option></select>' +
        '<label class="f"><input type="checkbox" id="cdOff"' + (off ? ' checked' : '') + '> Day off on ' + esc(T.dateText(ui.iso)) + '</label>';
    }
    /* profile */
    var profHtml = '<div class="two">' + PROFILE.map(function (f) {
      return '<div><label class="f" for="cp_' + f[0] + '">' + f[1] + (own[f[0]] ? ' <span class="tag" title="Edited here: the master list does not change it">✎ kept</span>' : '') + '</label><input type="' + (f[2] || 'text') + '" id="cp_' + f[0] + '" value="' + esc(p[f[0]] || '') + '"></div>';
    }).join('') + '</div>' +
      '<div class="medbox"><label class="f"><input type="checkbox" id="cpMed"' + (p.medOff ? ' checked' : '') + '> <b>Medical off</b></label>' +
      '<div class="medrow"' + (p.medOff ? '' : ' hidden') + '><label for="cpMedTo">Off until</label><input type="datetime-local" id="cpMedTo" step="900" value="' + esc(p.medOff ? String(p.medOff.until).slice(0, 16) : '') + '">' +
      '<small class="muted">Not on the schedule from ' + esc(T.dateText(p.medOff && p.medOff.from ? p.medOff.from : ui.iso)) + ' until then: their duties in that time come off, and on the last day nothing may start before the time. It ends by itself.</small></div></div>' +
      '<div class="icbox"><label class="f"><input type="checkbox" id="cpIc"' + (p.inCharge ? ' checked' : '') + '> <b>Crew in charge</b> of a venue: not on this schedule</label>' +
      '<input type="text" id="cpIcOf" placeholder="In charge of, e.g. Crown Grill, Sabatini\'s, Vines" value="' + esc(p.inChargeOf || '') + '"' + (p.inCharge ? '' : ' disabled') + '>' +
      '<small class="muted">Off the schedule on every day until this is unticked: they go to the CREW IN CHARGE group of the crew list, and their duties from ' + esc(T.dateText(ui.iso)) + ' on come off. They can still be scheduled on the duties of the CREW IN CHARGE page (Templates).</small></div>' +
      '<label class="f"><input type="checkbox" id="cpDin"' + (p.dinner === false ? '' : ' checked') + '> Works dinner as usual (' + T.fmt(S.settings.dinner.from) + '-' + T.fmt(S.settings.dinner.to) + ', counts for rest)</label>' +
      '<label class="f">Days off</label><div class="chips" id="cpOffs">' + offs.map(function (x) { return '<span class="chip">' + esc(T.dateText(x, true)) + '<button type="button" data-dlg="rmoff:' + x + '" aria-label="Remove">×</button></span>'; }).join('') +
      '<input type="date" id="cpAddOff" title="Add a day off" style="height:28px;border:1px solid var(--line);border-radius:6px"></div>' +
      '<label class="f" for="cpNotes">Notes</label><textarea id="cpNotes" rows="3">' + esc(p.notes || '') + '</textarea>' +
      ((p.aliases || []).length ? '<p class="muted" style="font-size:12px">Other spellings known: ' + esc(p.aliases.join(' / ')) + '</p>' : '') +
      (p.fromList ? '<p class="muted" style="font-size:12px">Name, number, position and dates come from the master list. What you change here is kept when the list is imported again' + (Object.keys(own).length ? ' · <button type="button" class="link" data-dlg="unown">let the list update ' + Object.keys(own).length + ' edited field' + (Object.keys(own).length > 1 ? 's' : '') + ' again</button>' : '') + '.</p>' : '');
    /* skills: the list's groups, ticked as chips; a skill not in the list can be added here */
    var mineSk = p.skills || [];
    var groups = M.SKILL_GROUPS.concat((S.skills || []).map(function (k) { return k.group; }).filter(function (g, i, a) { return M.SKILL_GROUPS.indexOf(g) < 0 && a.indexOf(g) === i; }));
    var skillHtml = '<p class="muted" style="margin-top:0;font-size:12.5px">Tick what ' + esc(p.name.split(',')[1] ? p.name.split(',')[1].trim().split(' ')[0] : p.name) + ' can do. The list is edited in Templates → Skills. Skills can be searched in the crew list.</p>' +
      groups.map(function (g) {
        var ks = (S.skills || []).filter(function (k) { return k.group === g; }); if (!ks.length) return '';
        return '<div class="ch">' + esc(g) + '</div><div class="skillpick">' + ks.map(function (k) { return '<label class="sk"><input type="checkbox" data-skill="' + k.id + '"' + (mineSk.indexOf(k.id) >= 0 ? ' checked' : '') + '><span>' + esc(k.name) + '</span></label>'; }).join('') + '</div>';
      }).join('') +
      '<div class="ch">Not in the list?</div><div class="addskill"><input type="text" id="skNew" placeholder="A skill, e.g. Storyteller" maxlength="40"><select id="skGroup">' + groups.map(function (g) { return '<option' + (g === 'Guest service' ? ' selected' : '') + '>' + esc(g) + '</option>'; }).join('') + '</select><button type="button" class="sbtn" data-dlg="addskill">Add and tick</button></div>' +
      '<div class="skillpick" id="skAdded"></div>';
    /* work & hours */
    var top = Object.keys(tot.byDuty).sort(function (a, b) { return tot.byDuty[b] - tot.byDuty[a]; });
    var histHtml = '<div class="tiles">' +
      [['Last 7 days', T.hoursText(tot.d7), 'to ' + T.dateText(to)], ['Last 30 days', T.hoursText(tot.d30), 'to ' + T.dateText(to)], ['Days worked', String(tot.days), p.signOn ? 'since sign-on ' + T.dateText(p.signOn) : 'all planned days'], ['Days off', String(tot.off), 'recorded']]
        .map(function (x) { return '<div class="tile"><div class="tl">' + x[0] + '</div><div class="tv">' + esc(x[1]) + '</div><div class="ts">' + esc(x[2]) + '</div></div>'; }).join('') + '</div>' +
      '<div class="ch">Hours of work a day <span class="muted">(dinner included)</span></div>' + hoursChart(cid, to) +
      (top.length ? '<div class="ch">Duties</div><div class="chips">' + top.map(function (k) { return '<span class="chip">' + esc(k) + ' · ' + tot.byDuty[k] + '</span>'; }).join('') + '</div>' : '') +
      '<div class="ch">Day by day</div>' + (hist.length ? '<table class="grid hist"><thead><tr><th>Day</th><th>Duties</th><th>Hours</th></tr></thead><tbody>' + hist.map(function (h) {
        return '<tr' + (h.iso === ui.iso ? ' class="now"' : '') + '><td><button type="button" class="link" data-dlg="go:' + h.iso + '">' + esc(T.dateText(h.iso, true)) + '</button><div class="muted" style="font-size:11.5px">' + (h.kind ? ({ sea: 'Sea', port: 'Port', turn: 'Turnaround' }[h.kind] || '') + (h.port ? ' · ' + esc(h.port) : '') : '') + '</div></td>' +
          '<td>' + (h.items.map(function (i) { return '<div><b>' + esc(i.name) + '</b> ' + esc(T.rangesText(i.ranges)) + (i.lead ? ' <span class="tag">lead</span>' : '') + (i.note ? ' <span class="muted">' + esc(i.note) + '</span>' : '') + '</div>'; }).join('') +
            h.places.map(function (x) { return '<div class="muted" style="font-size:12px">Station ' + esc(x.labels.join(', ')) + '</div>'; }).join('') + (h.dinner ? '<div class="muted" style="font-size:12px">Dinner</div>' : '') + (h.off ? '<span class="tag warn">day off</span>' : '')) + '</td>' +
          '<td style="white-space:nowrap">' + (h.items.length ? T.hoursText(h.minutes) : '') + '</td></tr>';
      }).join('') + '</tbody></table>' : '<p class="muted">No planned days yet.</p>');
    var panels = (d ? '<div class="cpanel" data-panel="day"' + (tab === 'day' ? '' : ' hidden') + '>' + dayHtml + '</div>' : '') +
      '<div class="cpanel" data-panel="profile"' + (tab === 'profile' ? '' : ' hidden') + '>' + profHtml + '</div>' +
      '<div class="cpanel" data-panel="skills"' + (tab === 'skills' ? '' : ' hidden') + '>' + skillHtml + '</div>' +
      '<div class="cpanel" data-panel="history"' + (tab === 'history' ? '' : ' hidden') + '>' + histHtml + '</div>';
    var offList = offs.slice();
    dialog(p.name, head + panels, (d && d.assigns.some(function (a) { return a.crew === cid; }) ? [{ id: 'rm', label: 'Take off this day', cls: 'danger' }] : []).concat([{ id: 'cancel', label: 'Close' }, { id: 'ok', label: 'Save', cls: 'primary' }]),
      function (act) {
        if (act === 'cancel') return closeDlg();
        if (act.indexOf('tab:') === 0) { var tb = act.slice(4); $$('#dlg [data-panel]').forEach(function (x) { x.hidden = x.getAttribute('data-panel') !== tb; }); $$('#dlg .cardtabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-dlg') === act); }); return; }
        if (act.indexOf('go:') === 0) { closeDlg(); ui.iso = act.slice(3); ui.tab = 'board'; render(); return; }
        if (act.indexOf('edit:') === 0) { closeDlg(); return openAssign(act.slice(5)); }
        if (act.indexOf('rmoff:') === 0) { var x0 = act.slice(6); offList = offList.filter(function (x) { return x !== x0; }); var chip = $$('#cpOffs .chip').filter(function (c) { return c.querySelector('[data-dlg="' + act + '"]'); })[0]; if (chip) chip.remove(); return; }
        if (act === 'addskill') {
          var nm = $('#skNew').value.replace(/\s+/g, ' ').trim(); if (!nm) { $('#skNew').focus(); return; }
          var known = (S.skills || []).filter(function (k) { return k.name.toLowerCase() === nm.toLowerCase(); })[0];
          if (known) { var cb = $('#dlg input[data-skill="' + known.id + '"]'); if (cb) cb.checked = true; toast(known.name + ' is in the list: ticked.'); }
          else if (!$$('#skAdded input').some(function (x) { return x.getAttribute('data-newskill').toLowerCase() === nm.toLowerCase(); })) {
            var lab = document.createElement('label'); lab.className = 'sk';
            lab.innerHTML = '<input type="checkbox" checked data-newskill="' + esc(nm) + '" data-group="' + esc($('#skGroup').value) + '"><span>' + esc(nm) + ' <small class="muted">(new)</small></span>';
            $('#skAdded').appendChild(lab);
          }
          $('#skNew').value = ''; return;
        }
        if (act === 'unown') { closeDlg(); change(function () { delete S.crew[cid].own; }); toast('The next master list import updates ' + name(cid) + ' again.'); return; }
        if (act === 'rm') { closeDlg(); change(function () { var dd = day(); dd.assigns = dd.assigns.filter(function (x) { return x.crew !== cid; }); }); return; }
        if (act !== 'ok') return;
        var vals = {}; PROFILE.forEach(function (f) { vals[f[0]] = $('#cp_' + f[0]).value.trim(); });
        if (!vals.name) { toast('A name is needed.'); return; }
        if ((vals.signOn && !T.isIso(vals.signOn)) || (vals.signOff && !T.isIso(vals.signOff))) { toast('Dates as day/month/year, please.'); return; }
        var skOn = $$('#dlg input[data-skill]').filter(function (x) { return x.checked; }).map(function (x) { return x.getAttribute('data-skill'); });
        var skNew = $$('#dlg input[data-newskill]').filter(function (x) { return x.checked; }).map(function (x) { return [x.getAttribute('data-newskill'), x.getAttribute('data-group')]; });
        var addOff = $('#cpAddOff').value, notes = $('#cpNotes').value, dinner = $('#cpDin').checked;
        var medOn = $('#cpMed').checked, medTo = $('#cpMedTo').value, medWas = S.crew[cid].medOff, medOut = null;
        if (medOn && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(medTo)) { toast('Set the date and time they are off until.'); $('#cpMedTo').focus(); return; }
        if (medOn && medTo.slice(0, 10) < ui.iso) { toast('Off until must be after ' + T.dateText(ui.iso) + '.'); $('#cpMedTo').focus(); return; }
        var icOn = $('#cpIc').checked, icOf = $('#cpIcOf').value.trim(), icWas = !!S.crew[cid].inCharge, icOut = null;
        if (icOn && !icOf) { toast('Write what they are in charge of (the venue).'); $('#cpIcOf').focus(); return; }
        var din = $('#cdDin') ? $('#cdDin').value : null, offToday = $('#cdOff') ? $('#cdOff').checked : null, add = $('#cdAdd') ? $('#cdAdd').value : '';
        closeDlg();
        change(function () {
          var q = S.crew[cid];
          PROFILE.forEach(function (f) {
            var k = f[0], v = k === 'name' ? N.display(vals.name) : vals[k];
            if ((q[k] || '') === v) return;
            if (k === 'name') { var ok = N.key(q.name); if (N.key(v) !== ok) q.aliases = (q.aliases || []).concat([ok]).filter(function (z, i, a) { return a.indexOf(z) === i; }); }
            q[k] = v;
            if (q.fromList) { q.own = q.own || {}; q.own[k] = true; }
          });
          q.dinner = dinner; q.notes = notes;
          if (medOn !== !!medWas || (medOn && medWas && medTo !== String(medWas.until).slice(0, 16))) medOut = M.setMedical(S, cid, medOn, medTo, medWas && medOn ? medWas.from || ui.iso : ui.iso);
          if (icOn !== icWas || (icOn && icOf !== (q.inChargeOf || ''))) icOut = M.setInCharge(S, cid, icOn, icOf, ui.iso);
          skNew.forEach(function (x) { var k = M.addSkill(S, x[0], x[1]); if (k && skOn.indexOf(k.id) < 0) skOn.push(k.id); });
          /* in the list's order */
          q.skills = (S.skills || []).map(function (k) { return k.id; }).filter(function (k) { return skOn.indexOf(k) >= 0; });
          var ol = offList.slice(); if (addOff && T.isIso(addOff) && ol.indexOf(addOff) < 0) ol.push(addOff);
          if (offToday !== null) { ol = ol.filter(function (x) { return x !== ui.iso; }); if (offToday) ol.push(ui.iso); }
          q.daysOff = ol.sort();
          if (din !== null) { var dd = day(); dd.dinner = dd.dinner || {}; if (din === 'default') delete dd.dinner[cid]; else dd.dinner[cid] = din === 'yes'; }
        });
        if (medOut && medOn) toast(name(cid) + ' is medical off until ' + M.medicalText(S.crew[cid]) + '.' + (medOut.days.length ? ' Taken off the schedule on ' + medOut.days.length + ' day' + (medOut.days.length > 1 ? 's' : '') + ' (Undo puts them back).' : ''), 6500);
        else if (medWas && !medOn) toast(name(cid) + ' is no longer medical off.');
        else if (icOut && icOn && !icWas) toast(name(cid) + ' is now crew in charge of ' + icOf + '.' + (icOut.days.length ? ' Taken off the schedule on ' + icOut.days.length + ' day' + (icOut.days.length > 1 ? 's' : '') + ' (Undo puts them back).' : ''), 6500);
        else if (icWas && !icOn) toast(name(cid) + ' is back on the schedule.');
        else if (add && !icOn) addSecond(cid, add); else toast('Saved.');
      });
    $('#dlg').classList.add('wide');
  }

  function openDayInfo() {
    var d = day(); if (!d) return;
    dialog(T.dateText(ui.iso, true), '<div class="two"><div><label class="f">Kind of day</label><select id="diKind">' + kindOptions(d.kind) + '</select></div>' +
      '<div><label class="f">Port</label><input type="text" id="diPort" value="' + esc(d.port) + '"></div></div>' +
      '<p class="muted" style="font-size:12.5px">Changing the kind of day moves everyone who keeps the duty times to the other kind\'s times. Personal hours stay.</p>',
      [{ id: 'del', label: 'Delete this day', cls: 'danger' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Save', cls: 'primary' }],
      function (act) {
        if (act === 'cancel') return closeDlg();
        if (act === 'del') { if (!confirm('Delete the plan for ' + T.dateText(ui.iso, true) + '?')) return; closeDlg(); change(function () { delete S.days[ui.iso]; }); return; }
        var kind = $('#diKind').value, port = $('#diPort').value.trim();
        closeDlg();
        change(function () {
          var dd = day();
          if (kind !== dd.kind) dd.assigns.forEach(function (a) { if (M.sameRanges(a.ranges, M.dutyRanges(S, a.duty, dd.kind)) && M.dutyRanges(S, a.duty, kind).length) a.ranges = M.dutyRanges(S, a.duty, kind).map(function (r) { return r.slice(); }); });
          dd.kind = kind; dd.port = port;
        });
      });
  }

  function makeDay() {
    var kind = $('#ndKind').value, port = $('#ndPort').value.trim(), from = $('#ndFrom').value, skipped = [];
    change(function () { skipped = M.newDay(S, ui.iso, kind, port, from || null); });
    if (skipped.length) toast(skipped.length + ' not carried over: ' + skipped.map(function (s) { return name(s.crew) + ' (' + ({ dayoff: 'day off', notyet: 'not on board', signedoff: 'signed off', left: 'left' }[s.why] || s.why) + ')'; }).join(', '), 8000);
    else toast('Day made.' + (from ? ' Team of ' + T.dateText(from) + ' carried over.' : ''));
  }

  /* hard rule problems block print and export unless the manager gives a reason, which is logged */
  function gate(what, go) {
    if (!day()) { toast('Nothing planned on this day.'); return; }
    var hard = M.checkDay(S, ui.iso).filter(function (p) { return p.sev === 'hard'; });
    if (!hard.length) return go();
    dialog(hard.length + ' rule problem' + (hard.length > 1 ? 's' : '') + ' on this day', '<div class="list">' + hard.map(function (p) { return '<div><span class="tag bad">' + esc(M.RULE_NAMES[p.rule]) + '</span> ' + esc(p.text) + '</div>'; }).join('') + '</div>' +
      '<label class="f">To ' + what + ' anyway, write the reason (it is logged with your name for these problems)</label><input type="text" id="ovReason" placeholder="e.g. Captain approved, short-staffed after sign-offs">' +
      '<p class="muted" style="font-size:12px">This is a planning pre-check. The ship\'s hours-of-rest system stays the official record.</p>',
      [{ id: 'cancel', label: 'Go back and fix' }, { id: 'ok', label: 'Go ahead', cls: 'primary' }],
      function (act) {
        if (act === 'cancel') return closeDlg();
        var why = $('#ovReason').value.trim();
        if (why.length < 3) { toast('Please write a reason.'); return; }
        closeDlg();
        change(function () {
          var rec = { at: Date.now(), iso: ui.iso, what: what, reason: why, problems: hard.map(function (p) { return p.text; }) };
          day().overrides.push(rec); S.log.push(rec);
        }, true);
        go();
      });
  }

  /* ---------------- print: a designed PDF (scheduler/src/pdf.js) ---------------- */
  function makePdf() {
    var now = new Date();
    var at = T.dateText(T.today()) + ' ' + ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2);
    return RS.pdf.build(window.jspdf.jsPDF, S, ui.iso, { colorOf: color, printedAt: at, pages: printPages() });
  }
  function pdfName() { return 'Crew schedule ' + ui.iso + '.pdf'; }
  /* Print opens the PDF in a new tab (Edge's PDF viewer prints it, or saves it); Save downloads it */
  /* which pages to print: the duty pages (for the supervisors and the station boards), the crew list (one
     line a person, for the crew); both by default, remembered */
  function printPages() { var p = S.settings.print || {}; return { duties: p.duties !== false, crew: p.crew !== false }; }
  function choosePages(what, go) {
    var p = printPages();
    dialog(what === 'print' ? 'Print' : 'Save PDF',
      '<label class="chk pp"><input type="checkbox" id="pDuties"' + (p.duties ? ' checked' : '') + '> <b>Duty pages</b> <span class="muted">· MDR with the station chart, W.F.M (breakfast, lunch), Others</span></label>' +
      '<label class="chk pp"><input type="checkbox" id="pCrew"' + (p.crew ? ' checked' : '') + '> <b>Crew list A-Z</b> <span class="muted">· one line a person: duties, station, hours and a timeline of the day</span></label>',
      [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: what === 'print' ? 'Print' : 'Save PDF', cls: 'primary' }],
      function (id) {
        if (id !== 'ok') return closeDlg();
        var dd = $('#pDuties').checked, cc = $('#pCrew').checked;
        if (!dd && !cc) { toast('Tick at least one.'); return; }
        S.settings.print = { duties: dd, crew: cc }; save(); closeDlg(); go();
      });
  }
  function doPrint() { choosePages('print', printNow); }
  function printNow() {
    gate('print', function () {
      if (!L.sheets(S, ui.iso).length) { toast('Nobody to print on this day.'); return; }
      var doc = makePdf(), url = URL.createObjectURL(doc.output('blob'));
      var w = window.open(url, '_blank');
      if (!w) { doc.save(pdfName()); toast('The PDF was saved (the browser did not open a new tab). Open it to print.', 6000); }
      setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
    });
  }
  function doPdf() { choosePages('pdf', pdfNow); }
  function pdfNow() {
    gate('save a PDF', function () {
      if (!L.sheets(S, ui.iso).length) { toast('Nobody on this day.'); return; }
      makePdf().save(pdfName()); toast('PDF saved.');
    });
  }
  function doExcel() {
    gate('export', function () {
      var wb = L.toWorkbook(XLSX, S, ui.iso);
      if (!wb.SheetNames.length) { toast('Nobody to export on this day.'); return; }
      XLSX.writeFile(wb, 'Schedule-' + ui.iso + '.xlsx');
      toast('Excel saved. Open it in Crew Assigner as usual.');
    });
  }

  /* ---------------- importing a schedule ---------------- */
  function readBook(file, cb, onErr) {
    var fr = new FileReader();
    fr.onload = function () {
      try { cb(XLSX.read(new Uint8Array(fr.result), { type: 'array', cellStyles: true, cellDates: true, cellFormula: true, bookFiles: true })); }
      catch (e) { if (onErr) onErr(e); else toast('Could not read this file: ' + e.message, 6000); }
    };
    fr.readAsArrayBuffer(file);
  }
  /* one file or many: old schedules become days on the board, and their hours teach the templates */
  var LG = null;
  function importSchedule(files) {
    files = Array.prototype.slice.call(files || []);
    var books = [], bad = [];
    (function next(i) {
      if (i >= files.length) {
        if (bad.length) toast('Not read: ' + bad.join(', '), 6000);
        if (!books.length) { if (!bad.length) toast('No crew names found in ' + (files.length > 1 ? 'these files.' : 'this file.'), 5000); return; }
        LG = { books: books, opts: { days: {} }, map: {}, keep: {}, names: {}, replace: {}, useChart: null };
        reviewLegacy();
        return;
      }
      readBook(files[i], function (wb) {
        try {
          /* every room is read: the MDR's station chart is ours to plan */
          var res = CrewParser.parseWorkbook(XLSX, wb, { allRooms: true });
          res.charts = M.readCharts(XLSX, wb, res);
          if (res.entries.length) books.push({ file: files[i].name, res: res }); else bad.push(files[i].name + ' (no names)');
        } catch (e) { bad.push(files[i].name); }
        next(i + 1);
      }, function () { bad.push(files[i].name); next(i + 1); });
    })(0);
  }
  function lgDutyOptions(sel) {
    var by = {};
    M.dutyList(S).forEach(function (d) { (by[d.sheet] = by[d.sheet] || []).push(d); });
    return '<option value="new"' + (sel === 'new' ? ' selected' : '') + '>➕ New duty</option><option value="skip"' + (sel === 'skip' ? ' selected' : '') + '>Leave out</option>' +
      Object.keys(by).map(function (sh) {
        return '<optgroup label="' + esc(sh) + '">' + by[sh].map(function (d) { return '<option value="' + d.id + '"' + (sel === d.id ? ' selected' : '') + '>' + esc(d.name) + '</option>'; }).join('') + '</optgroup>';
      }).join('');
  }
  var HOW = { remembered: ['ok', 'as last time'], name: ['ok', 'same name'], chart: ['ok', 'station chart'], similar: ['warn', 'similar name'], new: ['', 'not in Templates'] };
  function votesText(v, n) {
    return Object.keys(v).sort(function (a, b) { return v[b] - v[a]; }).slice(0, n || 3).map(function (t) { return esc(t) + ' <span class="muted">×' + v[t] + '</span>'; }).join('<br>');
  }
  function lgCollect() {
    if (!LG || !$('#lgForm')) return;
    $$('[data-lgday]').forEach(function (el) {
      var k = el.getAttribute('data-lgday'), f = el.getAttribute('data-f'), o = LG.opts.days[k] = LG.opts.days[k] || {};
      o[f] = el.value;
    });
    $$('select[data-lgrow]').forEach(function (el) { LG.map[el.getAttribute('data-lgrow')] = el.value; });
    $$('input[data-lgkeep]').forEach(function (el) { if (el.checked) LG.keep[el.getAttribute('data-lgkeep')] = el.value === 'keep'; });
    $$('input[data-lgrep]').forEach(function (el) { LG.replace[el.getAttribute('data-lgrep')] = el.checked; });
    $$('select[data-lgnm]').forEach(function (el) { LG.names[LG.ask[+el.getAttribute('data-lgnm')]] = el.value; });
    if ($('#lgChart')) LG.useChart = $('#lgChart').checked;
  }
  function reviewLegacy() {
    var P = RS.legacy.plan(S, LG.books, LG.opts), map = {};
    P.rows.forEach(function (r) { map[r.key] = LG.map[r.key] || r.suggest; });
    var H = RS.legacy.hours(S, P, map);
    LG.P = P;
    var days = P.days, use = days.filter(function (d) { return T.isIso(d.iso) && !d.twin && (!d.planned || LG.replace[d.key]); });
    var dayRows = days.map(function (d) {
      var st = !T.isIso(d.iso) ? '<span class="tag bad">Pick the date</span>'
        : d.twin ? '<span class="tag warn">Same date as ' + esc(d.twin) + ': left out</span>'
        : d.planned ? '<label class="tag warn" style="cursor:pointer"><input type="checkbox" data-lgrep="' + esc(d.key) + '"' + (LG.replace[d.key] ? ' checked' : '') + '> Already planned: replace it</label>'
        : '<span class="tag ok">New day</span>';
      return '<tr><td>' + esc(d.file) + '</td><td><input type="date" data-lgday="' + esc(d.key) + '" data-f="iso" value="' + esc(d.iso) + '"></td>' +
        '<td><select data-lgday="' + esc(d.key) + '" data-f="kind">' + kindOptions(d.kind) + '</select></td>' +
        '<td><input type="text" data-lgday="' + esc(d.key) + '" data-f="port" value="' + esc(d.port) + '"></td><td>' + st + '</td></tr>';
    }).join('');
    var dutyRows = P.rows.map(function (r) {
      var sel = map[r.key], how = sel === r.suggest ? HOW[r.how] : ['', 'your choice'];
      var hv = {}, sts = [];
      M.KINDS.forEach(function (k) { Object.keys(r.votes[k]).forEach(function (t) { hv[t] = (hv[t] || 0) + r.votes[k][t]; }); sts = sts.concat(Object.keys(r.starts[k])); });
      var hours = Object.keys(hv).length ? votesText(hv) : sts.length ? 'starts ' + T.fmt(+sts[0]) : '<span class="muted">no hours</span>';
      return '<tr' + (sel === 'skip' ? ' class="lgoff"' : '') + '><td><b title="' + esc(r.titles.join('\n')) + '">' + esc(r.name) + '</b>' +
        (r.also.length ? '<br><span class="muted" style="font-size:12px">with ' + esc(r.also.join(' · ')) + '</span>' : '') +
        (r.titles.length > 1 ? '<br><span class="muted" style="font-size:12px">written ' + r.titles.length + ' ways</span>' : '') + '</td>' +
        '<td>' + esc(r.sheet) + '</td><td class="mono">' + hours + '</td><td>' + r.nDays + ' day' + (r.nDays > 1 ? 's' : '') + '<br><span class="muted">' + r.people + ' places</span></td>' +
        '<td><select data-lgrow="' + esc(r.key) + '">' + lgDutyOptions(sel) + '</select><br><span class="tag ' + how[0] + '">' + how[1] + (r.how === 'similar' && sel === r.suggest ? ' ' + Math.round(r.score * 100) + '%' : '') + '</span></td></tr>';
    }).join('');
    var KIND = { sea: 'Sea days', port: 'Port days', turn: 'Turnaround days' };
    var changes = H.changes.map(function (c) {
      var keep = !!LG.keep[c.key], why = c.how === 'start' ? 'the files start at ' + T.fmt(c.files[0][0]) + ' (' + c.count + ' of ' + c.of + ' people)'
        : c.count + ' of ' + c.of + ' places on ' + c.days + ' day' + (c.days > 1 ? 's' : '') + (c.others.length ? '; also ' + c.others.map(function (o) { return o.text + ' ×' + o.n; }).join(', ') : '');
      return '<div class="lgch"><div><b>' + esc(c.name) + '</b> · ' + KIND[c.kind] + '<br><span class="mono">' + (c.now.length ? esc(T.rangesText(c.now)) : '<span class="muted">none</span>') + ' → <b>' + esc(T.rangesText(c.files)) + '</b></span>' +
        (c.guessed ? ' <span class="tag warn">4 hours assumed</span>' : '') + '<br><span class="muted" style="font-size:12px">' + esc(why) + '</span></div>' +
        (c.how === 'set' ? '<span class="tag ok">will be set</span>' :
          '<div class="lgpick"><label><input type="radio" name="k' + esc(c.key) + '" data-lgkeep="' + esc(c.key) + '" value="update"' + (keep ? '' : ' checked') + '> Update the template</label>' +
          '<label><input type="radio" name="k' + esc(c.key) + '" data-lgkeep="' + esc(c.key) + '" value="keep"' + (keep ? ' checked' : '') + '> Keep ours (those people get their own hours)</label></div>') + '</div>';
    }).join('');
    var fresh = H.fresh.map(function (f) {
      var act = M.KINDS.filter(function (k) { return f.on[k]; }), txt = act.map(function (k) { return T.rangesText(f.ranges[k]); });
      var same = txt.every(function (t) { return t === txt[0]; }), none = M.KINDS.every(function (k) { return !f.ranges[k].length; });
      return '<div><span style="flex:1"><b>' + esc(f.name) + '</b> <span class="muted">' + esc(f.sheet) + '</span><br><span class="muted" style="font-size:12px">active on ' +
        (act.length === M.KINDS.length ? 'every day' : esc(act.map(function (k) { return kindWord(k) + 's'; }).join(', ') || 'no day')) + '</span></span>' +
        (none ? '<span class="tag bad">no hours in the files: set them in Templates</span>' : f.guessed ? '<span class="tag warn">start only: 4 hours assumed</span>' : '') +
        '<span class="mono">' + (same ? esc(txt[0] || '') : act.map(function (k, i) { return { sea: 'sea ', port: 'port ', turn: 'turn. ' }[k] + esc(txt[i]); }).join(' · ')) + '</span></div>';
    }).join('');
    /* names, once for all the files */
    var ask = LG.ask = Object.keys(P.names).filter(function (k) { return P.names[k].match.how !== 'exact' && P.names[k].match.how !== 'alias'; });
    var matched = Object.keys(P.names).length - ask.length, anyCrew = Object.keys(S.crew).length;
    var everyone = M.crewList(S, true).map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('');
    var nameRows = ask.map(function (k, i) {
      var m = P.names[k].match, was = LG.names[k];
      var none = !m.options.length || m.options[0].score < 0.75, def = was || (!none ? m.options[0].id : anyCrew ? 'skip' : 'new');
      var o = m.options.map(function (op) { return '<option value="' + op.id + '"' + (def === op.id ? ' selected' : '') + '>' + esc(S.crew[op.id].name) + ' (' + Math.round(op.score * 100) + '%)</option>'; }).join('');
      return '<div><span style="flex:1"><b>' + esc(k) + '</b><br><span class="muted" style="font-size:12px">' + esc(P.names[k].where.slice(0, 3).join(' · ')) + ' · ' + Object.keys(P.names[k].days).length + ' day(s)</span></span><select data-lgnm="' + i + '">' + o +
        '<option value="new"' + (def === 'new' ? ' selected' : '') + '>Add as a new person (not on the master list)</option><option value="skip"' + (def === 'skip' ? ' selected' : '') + '>Leave out</option>' +
        (everyone ? '<optgroup label="Someone else">' + everyone.replace('value="' + def + '"', 'value="' + def + '" selected') + '</optgroup>' : '') + '</select></div>';
    }).join('');
    var nNew = P.rows.filter(function (r) { return map[r.key] === 'new'; }).length, nSkip = P.rows.filter(function (r) { return map[r.key] === 'skip'; }).length;
    var warn = [];
    days.forEach(function (d) { (d.warnings || []).forEach(function (w) { if (warn.indexOf(w) < 0) warn.push(w); }); });
    var scroll = $('#dlg .db') ? $('#dlg .db').scrollTop : 0;
    dialog('Import old schedules', '<div id="lgForm">' +
      '<p style="margin-top:0"><b>' + LG.books.length + '</b> file' + (LG.books.length > 1 ? 's' : '') + ', <b>' + days.length + '</b> day' + (days.length > 1 ? 's' : '') + ', <b>' + P.rows.length + '</b> duties found (' +
        (P.rows.length - nNew - nSkip) + ' known, ' + nNew + ' new' + (nSkip ? ', ' + nSkip + ' left out' : '') + '), <b>' + Object.keys(P.names).length + '</b> names. Check each part below, then import.</p>' +
      '<div class="sect">1. Days</div><table class="grid lgt"><tr><th>File</th><th>Date</th><th>Kind</th><th>Port</th><th></th></tr>' + dayRows + '</table>' +
      '<div class="sect">2. Duties</div><p class="muted" style="margin:0 0 6px">Every heading of the files, grouped by name and hours. A duty the files split in time (11:30-13:30, then 13:30-15:30) stays two duties. Choices are remembered for the next files.</p>' +
      '<div class="lgwrap"><table class="grid lgt"><tr><th>In the files</th><th>Where</th><th>Hours worked</th><th>Seen</th><th>Goes to</th></tr>' + dutyRows + '</table></div>' +
      '<div class="sect">3. Template hours</div>' + (changes ? '<p class="muted" style="margin:0 0 6px">The hours most people worked in the files, where they differ from Templates.</p><div class="lgchs">' + changes + '</div>' : '<p class="muted" style="margin:0">The files agree with the hours in Templates.</p>') +
      (fresh ? '<div class="sect">New duties for Templates</div><div class="list">' + fresh + '</div>' : '') +
      '<div class="sect">4. Names</div><p style="margin:0 0 6px"><b>' + matched + '</b> matched to the crew list. ' + (ask.length ? '<b>' + ask.length + '</b> to confirm:' : 'Nothing to confirm.') +
        (!anyCrew ? ' <span class="tag warn">Tip: import the crew master list first (Roster), then names match by themselves</span>' : '') + '</p>' +
      (ask.length ? '<div class="list" style="max-height:320px">' + nameRows + '</div>' : '') +
      (P.chartDiffers ? '<div class="sect">Station chart</div><label class="f"><input type="checkbox" id="lgChart"' + (LG.useChart !== false ? ' checked' : '') + '> Use the newest file\'s ' + P.chartRows + ' stations and tables as the station list (Templates)</label>' : '') +
      (warn.length ? '<details style="margin-top:10px"><summary class="muted">' + warn.length + ' note' + (warn.length > 1 ? 's' : '') + ' from the reader</summary><ul>' + warn.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></details>' : '') +
      '</div>',
      [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: use.length ? 'Import ' + use.length + ' day' + (use.length > 1 ? 's' : '') : 'Nothing to import', cls: 'primary' }],
      function (act) {
        if (act === 'cancel') { LG = null; return closeDlg(); }
        lgCollect();
        var D = LG.P;
        if (D.days.some(function (d) { return !T.isIso(d.iso); })) { toast('Pick a date for every file.'); return; }
        var decide = { map: LG.map, keep: LG.keep, names: LG.names, replace: LG.replace, useChart: LG.useChart !== false };
        if (!D.days.some(function (d) { return !d.twin && (!d.planned || LG.replace[d.key]); })) { toast('Every day is already planned. Tick "replace" to import it again.'); return; }
        closeDlg(); LG = null;
        var out;
        change(function () { out = RS.legacy.apply(S, D, decide); if (out.days.length) ui.iso = out.days[out.days.length - 1]; ui.tab = 'board'; });
        toast('Imported ' + out.days.length + ' day' + (out.days.length > 1 ? 's' : '') + ', ' + out.places + ' places' +
          (out.newDuties.length ? ', ' + out.newDuties.length + ' new duties' : '') + (out.updated.length ? ', ' + out.updated.length + ' template hours updated' : '') + '.', 6000);
      });
    $('#dlg').classList.add('wide');
    if ($('#dlg .db')) $('#dlg .db').scrollTop = scroll;
  }
  function lgChanged(t) {
    if (!LG || !t.closest || !t.closest('#lgForm')) return false;
    if (t.hasAttribute('data-lgday') || t.hasAttribute('data-lgrow') || t.hasAttribute('data-lgrep')) { lgCollect(); reviewLegacy(); return true; }
    return false;
  }

  /* ---------------- master list import ---------------- */
  function importMaster(file) {
    readBook(file, function (wb) {
      var best = null;
      wb.SheetNames.forEach(function (n) {
        var rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null });
        var d = MS.detect(rows, S.master.learned);
        if (!best || (d.ok && !best.d.ok) || (d.ok === best.d.ok && rows.length > best.rows.length && d.row >= 0)) best = { n: n, rows: rows, d: d };
      });
      if (!best || best.d.row < 0) best = best || { rows: [], d: { row: 0, map: [], headers: [] } };
      var M0 = { rows: best.rows, row: Math.max(0, best.d.row), map: best.d.map.slice(), headers: best.d.headers, file: file.name, sheet: best.n };
      if (best.d.ok) masterFilter(M0); else masterColumns(M0);
    });
  }
  function masterColumns(M0) {
    var hdr = M0.rows[M0.row] || [], sample = M0.rows[M0.row + 1] || [];
    var fieldOpts = '<option value="">— not used —</option>' + MS.FIELDS.map(function (f) { return '<option value="' + f.f + '">' + esc(f.label) + '</option>'; }).join('');
    var rowOpts = M0.rows.slice(0, 30).map(function (r, i) { return '<option value="' + i + '"' + (i === M0.row ? ' selected' : '') + '>Row ' + (i + 1) + ': ' + esc((r || []).filter(function (x) { return x != null; }).slice(0, 4).join(' | ').slice(0, 60)) + '</option>'; }).join('');
    dialog('Master list columns', '<p class="muted" style="margin-top:0">' + esc(M0.file) + (M0.sheet ? ' · sheet ' + esc(M0.sheet) : '') + '. Check what each column holds. Your answers are remembered for the next list.</p>' +
      '<label class="f">The column headings are on</label><select id="mcRow">' + rowOpts + '</select>' +
      '<div class="list" style="margin-top:10px;max-height:340px">' + hdr.map(function (h, c) {
        return '<div><span style="flex:1"><b>' + esc(h == null ? '(no heading)' : h) + '</b><br><span class="muted" style="font-size:12px">e.g. ' + esc(fmtCell(sample[c])) + '</span></span><select data-col="' + c + '">' + fieldOpts.replace('value="' + (M0.map[c] || '') + '"', 'value="' + (M0.map[c] || '') + '" selected') + '</select></div>';
      }).join('') + '</div><p class="muted" style="font-size:12px">A name is needed: either a full name column, or a surname column (with given names).</p>',
      [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Next', cls: 'primary' }],
      function (act) {
        if (act === 'cancel') return closeDlg();
        var r = +$('#mcRow').value;
        if (r !== M0.row) { M0.row = r; M0.map = MS.detect([M0.rows[r]], S.master.learned).map; while (M0.map.length < (M0.rows[r] || []).length) M0.map.push(null); masterColumns(M0); return; }
        var map = []; $$('select[data-col]').forEach(function (s) { map[+s.getAttribute('data-col')] = s.value || null; });
        if (map.indexOf('name') < 0 && map.indexOf('surname') < 0) { toast('Choose which column holds the names.'); return; }
        M0.map = map; M0.headers = (M0.rows[M0.row] || []).map(function (h) { return h == null ? '' : String(h); }); M0.taught = true;
        masterFilter(M0);
      });
  }
  function fmtCell(v) { return v instanceof Date ? MS.dateOf(v) : v == null ? '' : String(v).slice(0, 40); }
  function masterFilter(M0) {
    var recs = MS.records(M0.rows, M0.row, M0.map), f = S.master.filter || { departments: [], positions: [] };
    var remembered = (f.departments || []).length + (f.positions || []).length;
    if (!recs.length) { toast('No crew rows found under the headings. Check the columns.'); masterColumns(M0); return; }
    function boxes(field, chosen) {
      var vals = MS.values(recs, field);
      if (vals.length < 2) return '<p class="muted">' + (vals.length ? esc(vals[0].value) + ' (' + vals[0].n + ')' : 'none') + '</p>';
      return '<div class="chips" style="max-height:170px;overflow:auto">' + vals.map(function (v) { return '<label class="chip" style="padding-right:8px"><input type="checkbox" data-f="' + field + '" value="' + esc(v.value) + '"' + (chosen.indexOf(v.value) >= 0 ? ' checked' : '') + '> ' + esc(v.value) + ' <span class="muted">' + v.n + '</span></label>'; }).join('') + '</div>';
    }
    dialog('Who is my crew?', '<p class="muted" style="margin-top:0">' + recs.length + ' people on the list. Tick the departments and positions you plan. Nothing ticked means everyone.' + (remembered ? ' <b>Your ticks from last time are kept.</b>' : ' Your ticks are remembered for the next list.') + '</p>' +
      '<div class="sect">Departments</div>' + boxes('department', f.departments || []) + '<div class="sect">Positions</div>' + boxes('position', f.positions || []),
      [{ id: 'cols', label: 'Check columns' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Next', cls: 'primary' }],
      function (act) {
        if (act === 'cancel') return closeDlg();
        if (act === 'cols') return masterColumns(M0);
        var nf = { departments: [], positions: [] }, shown = {};
        $$('input[data-f]').forEach(function (b) { var k = b.getAttribute('data-f') === 'department' ? 'departments' : 'positions'; shown[k + '|' + b.value] = 1; if (b.checked) nf[k].push(b.value); });
        /* ticks for values this list does not have (a position nobody holds today) stay for the next list */
        ['departments', 'positions'].forEach(function (k) { (f[k] || []).forEach(function (v) { if (!shown[k + '|' + v] && nf[k].indexOf(v) < 0) nf[k].push(v); }); });
        M0.filter = nf;
        /* remembered right away, even if the import is not finished */
        S.master.filter = nf; save();
        masterReview(M0, recs.filter(function (r) { return MS.inFilter(r, nf); }));
      });
  }
  function masterReview(M0, recs) {
    var d = MS.diff(S.crew, recs), FL = {}; MS.FIELDS.forEach(function (f) { FL[f.f] = f.label; }); FL.active = 'On the list';
    function sec(title, items) { return items.length ? '<div class="sect">' + title + ' (' + items.length + ')</div><div class="list">' + items.join('') + '</div>' : ''; }
    var body = '<p class="muted" style="margin-top:0">' + recs.length + ' people in your crew on this list. ' + d.same + ' unchanged. Skills, notes, days off and confirmed names are kept.</p>' +
      sec('New joiners', d.added.map(function (i) { var r = recs[i]; return '<div>' + esc(r.name) + ' <span class="muted">' + esc([r.position, r.empNo, r.signOn && 'on ' + r.signOn].filter(Boolean).join(' · ')) + '</span></div>'; })) +
      sec('Signed off or no longer on the list', d.gone.map(function (id) { var p = S.crew[id]; return '<div>' + esc(p.name) + ' <span class="muted">' + esc(p.position || '') + '</span></div>'; })) +
      sec('Changed', d.changed.map(function (c) { return '<div><span style="flex:1"><b>' + esc(S.crew[c.id].name) + '</b><br><span class="muted" style="font-size:12px">' + c.fields.map(function (x) { return esc(FL[x.f] || x.f) + ': ' + esc(x.from || '—') + ' → ' + esc(x.to || '—'); }).join('<br>') + '</span></span></div>'; })) +
      sec('Same person? (renamed or new number)', d.dups.map(function (x, k) { var r = recs[x.i], p = S.crew[x.id]; return '<div><span style="flex:1"><b>' + esc(r.name) + '</b> ' + esc(r.empNo) + ' on the list<br><span class="muted" style="font-size:12px">looks like ' + esc(p.name) + ' ' + esc(p.empNo || '') + ' (' + Math.round(x.score * 100) + '%)</span></span><select data-dup="' + k + '"><option value="same">Same person</option><option value="new">Different people</option></select></div>'; }));
    if (!d.added.length && !d.gone.length && !d.changed.length && !d.dups.length) body += '<p class="tag ok">No changes since the last import.</p>';
    dialog('Review the master list', body, [{ id: 'back', label: 'Back' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Apply', cls: 'primary' }], function (act) {
      if (act === 'cancel') return closeDlg();
      if (act === 'back') return masterFilter(M0);
      var dec = {}; $$('select[data-dup]').forEach(function (s) { var x = d.dups[+s.getAttribute('data-dup')]; dec[x.i + ':' + x.id] = s.value; });
      closeDlg();
      change(function () {
        S.crew = MS.apply(S.crew, recs, d, dec, Date.now(), function () { return M.rid('c'); });
        S.master.learned = MS.learn(S.master.learned, M0.headers.length ? M0.headers : (M0.rows[M0.row] || []).map(String), M0.map, !!M0.taught);
        S.master.filter = M0.filter;
        S.master.last = { at: Date.now(), file: M0.file, count: recs.length };
      });
      toast('Crew list updated: ' + d.added.length + ' new, ' + d.gone.length + ' left, ' + d.changed.length + ' changed.');
    });
  }

  /* ---------------- roster ---------------- */
  function renderRoster() {
    var q = (ui.rq || '').toLowerCase(), showGone = !!ui.showGone;
    var list = M.crewList(S, true).filter(function (p) { return (showGone || p.active !== false) && (!q || (p.name + ' ' + (p.position || '') + ' ' + (p.empNo || '')).toLowerCase().indexOf(q) >= 0); });
    var last = S.master.last, f = S.master.filter || {};
    $('#tab-roster').innerHTML = '<h1>Roster</h1><p class="sub">' + (last ? 'Master list ' + esc(last.file) + ', imported ' + esc(new Date(last.at).toLocaleString()) + ' · ' + last.count + ' people' : 'No master list imported yet.') +
      ((f.departments || []).length || (f.positions || []).length ? ' · My crew: ' + esc((f.departments || []).concat(f.positions || []).join(', ')) : '') + '</p>' +
      '<div class="toolbar"><button class="sbtn primary" data-act="importmaster">Import the master list…</button><button class="sbtn" data-act="addcrew">Add a person</button>' +
      '<input type="search" id="rq" placeholder="Find…" value="' + esc(ui.rq || '') + '"><label class="chk" style="margin:0"><input type="checkbox" id="showGone"' + (showGone ? ' checked' : '') + '> Show people who left</label></div>' +
      '<table class="grid"><thead><tr><th>Name</th><th>Position</th><th>No.</th><th>Sign on</th><th>Sign off</th><th>Dinner</th><th>Skills</th><th>Days off</th><th>Notes</th><th></th></tr></thead><tbody>' +
      list.map(function (p) {
        var st = p.active === false ? '<span class="tag bad">left</span>' : !p.fromList ? '<span class="tag warn">not on list</span>' : '';
        if (p.medOff && M.medicalFrom(p, T.today()) > 0) st += ' <span class="tag bad" title="Medical off">medical · until ' + esc(M.medicalText(p)) + '</span>';
        if (p.inCharge) st += ' <span class="tag ic" title="Not on this schedule">in charge' + (p.inChargeOf ? ' · ' + esc(p.inChargeOf) : '') + '</span>';
        return '<tr data-crew="' + p.id + '"><td><button type="button" class="link name" data-card="' + p.id + '" title="Open the crew card">' + esc(p.name) + '</button> ' + st + ((p.aliases || []).length ? '<br><span class="muted" style="font-size:11.5px" title="' + esc(p.aliases.join(' / ')) + '">' + p.aliases.length + ' other spelling' + (p.aliases.length > 1 ? 's' : '') + ' known</span>' : '') + '</td>' +
          '<td>' + esc(p.position || '') + '<br><span class="muted" style="font-size:11.5px">' + esc(p.department || '') + '</span></td><td>' + esc(p.empNo || '') + '</td>' +
          '<td>' + (p.signOn ? esc(T.dateText(p.signOn, true)) : '') + '</td><td>' + (p.signOff ? esc(T.dateText(p.signOff, true)) : '') + '</td>' +
          '<td><input type="checkbox" data-din="' + p.id + '"' + (p.dinner === false ? '' : ' checked') + ' title="Works dinner as usual (counts for rest)"></td>' +
          '<td><button type="button" class="link" data-card="' + p.id + '" data-cardtab="skills" title="' + esc((p.skills || []).map(function (k) { return M.skillName(S, k); }).filter(Boolean).join(', ')) + '">' + ((p.skills || []).length ? p.skills.length + ' skill' + (p.skills.length > 1 ? 's' : '') : 'add') + '</button></td>' +
          '<td><div class="chips">' + (p.daysOff || []).slice().sort().map(function (x) { return '<span class="chip">' + esc(T.dateText(x)) + '<button type="button" data-rmoff="' + p.id + '" data-d="' + x + '" aria-label="Remove">×</button></span>'; }).join('') +
          '<input type="date" data-addoff="' + p.id + '" style="height:28px;width:130px;border:1px solid var(--line);border-radius:6px" title="Add a day off"></div></td>' +
          '<td><input type="text" data-notes="' + p.id + '" value="' + esc(p.notes || '') + '" style="min-width:160px"></td>' +
          '<td>' + (!p.fromList ? '<button class="sbtn danger" type="button" data-delcrew="' + p.id + '" title="Remove this person">×</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table>' + (list.length ? '' : '<p class="muted">Nobody yet.</p>');
  }

  /* ---------------- templates ---------------- */
  function renderTemplates() {
    var ds = M.dutyList(S);
    $('#tab-templates').innerHTML = '<h1>Templates</h1><p class="sub">Duties with their times on sea, port and turnaround days. Tick the kinds of day a duty runs on (Water Station on port days only, Wheelchair Assistance on turnaround days only); unticked, it is left off those days. ' +
      'Targets draw the line on the headcount curves. Hours take digits only and are corrected as you type: 0630 or 630 is 06:30, 11 or 1100 is 11:00, 130 is 13:30 (no duty starts before 05:00). Four digits move on to the next field. “+ part” adds a second part (09:30-11:00 &amp; 11:30-16:00). An end before its start, overlapping parts or a time that cannot be are shown in red and not saved.</p>' +
      '<div class="toolbar"><button class="sbtn primary" data-act="addduty">Add a duty</button></div>' +
      '<table class="grid tpl"><thead><tr><th></th><th>Duty (as printed)</th><th>Sheet</th>' + M.KINDS.map(function (k) { return '<th>' + M.KIND_NAME[k] + '</th>'; }).join('') + '<th title="Headcount target on each kind of day">Target sea / port / turn.</th><th>Print on</th><th title="Crew on this duty get stations from the chart below">Stations</th><th></th></tr></thead><tbody>' +
      ds.map(function (d, i) {
        var on = d.on || {};
        function times(kind) {
          var off = on[kind] === false;
          return '<div class="kday' + (off ? ' off' : '') + '"><label class="kon" title="Runs on ' + kindWord(kind) + 's"><input type="checkbox" data-don="' + d.id + '" data-kind="' + kind + '"' + (off ? '' : ' checked') + '> Active</label>' +
            tmCell(d, kind, off) + '</div>';
        }
        return '<tr><td><span class="sw" style="background:' + COLORS[i % COLORS.length] + ';display:inline-block"></span></td><td><input type="text" data-dn="' + d.id + '" value="' + esc(d.name) + '"></td>' +
          '<td><select data-ds="' + d.id + '">' + M.SHEETS.concat(M.SHEETS.indexOf(d.sheet) < 0 ? [d.sheet] : []).map(function (s) { return '<option value="' + esc(s) + '"' + (d.sheet === s ? ' selected' : '') + '>' + (s === 'InCharge' ? 'Crew in charge' : s) + '</option>'; }).join('') + '</select></td>' +
          M.KINDS.map(function (k) { return '<td>' + times(k) + '</td>'; }).join('') +
          '<td><div class="tgts">' + M.KINDS.map(function (k) { return '<input type="number" min="0" max="99" data-tg="' + d.id + '" data-kind="' + k + '" value="' + ((d.target || {})[k] || '') + '" title="Target on ' + kindWord(k) + 's"' + (on[k] === false ? ' disabled' : '') + '>'; }).join('') + '</div></td>' +
          '<td><select data-dh="' + d.id + '"><option value="0"' + (!d.half ? ' selected' : '') + '>Either half</option><option value="1"' + (d.half === 1 ? ' selected' : '') + '>Left half</option><option value="2"' + (d.half === 2 ? ' selected' : '') + '>Right half</option></select></td>' +
          '<td style="text-align:center"><input type="checkbox" data-dst="' + d.id + '"' + (d.stations ? ' checked' : '') + ' title="Station chart for this duty"></td>' +
          '<td class="row-actions"><button class="sbtn" type="button" data-mv="' + d.id + '" data-dir="-1" title="Up"' + (i ? '' : ' disabled') + '>↑</button><button class="sbtn" type="button" data-mv="' + d.id + '" data-dir="1" title="Down"' + (i < ds.length - 1 ? '' : ' disabled') + '>↓</button><button class="sbtn danger" type="button" data-deld="' + d.id + '" title="Delete">×</button></td></tr>';
      }).join('') + '</tbody></table>' +
      stationsCard() + skillsCard() +
      '<div class="card" style="margin-top:16px"><h2>Sheet titles</h2><div class="form">' + Object.keys(S.settings.sheets).map(function (k) { return '<label>' + k + ' sheet title</label><input type="text" data-sheet="' + k + '" value="' + esc(S.settings.sheets[k]) + '">'; }).join('') + '</div></div>';
  }

  /* ---- the board's panels: drag the dividers to make the crew list and the checks wider; kept on this computer ---- */
  var PANELS = { side: { v: '--sidew', min: 170, max: 520, def: 230 }, issues: { v: '--issw', min: 220, max: 560, def: 290 } }, PKEY = 'recrew.panels';
  function panelWidths() { try { return JSON.parse(localStorage.getItem(PKEY) || '{}') || {}; } catch (e) { return {}; } }
  function applyPanels() {
    var w = panelWidths(), b = $('#tab-board'); if (!b) return;
    Object.keys(PANELS).forEach(function (k) { if (w[k]) b.style.setProperty(PANELS[k].v, w[k] + 'px'); else b.style.removeProperty(PANELS[k].v); });
  }
  function savePanel(k, px) {
    var w = panelWidths();
    if (px == null) delete w[k]; else w[k] = px;
    try { localStorage.setItem(PKEY, JSON.stringify(w)); } catch (e) { /* private window: the width holds until the page is closed */ }
  }
  var splitDrag = null;
  function onSplitDown(e) {
    var el = e.target.closest('.split'); if (!el || e.button > 0) return;
    var k = el.getAttribute('data-split'), r = $('#tab-board').getBoundingClientRect();
    /* the centre keeps at least 360px */
    var other = k === 'side' ? $('#issues').getBoundingClientRect().width : $('#side').getBoundingClientRect().width;
    splitDrag = { el: el, k: k, r: r, room: Math.max(PANELS[k].min, r.width - other - 360) };
    el.classList.add('on'); document.body.classList.add('splitting');
    el.setPointerCapture(e.pointerId); e.preventDefault();
  }
  function onSplitMove(e) {
    if (!splitDrag) return;
    var g = splitDrag, P = PANELS[g.k], px = g.k === 'side' ? e.clientX - g.r.left : g.r.right - e.clientX;
    px = Math.round(Math.max(P.min, Math.min(P.max, g.room, px)));
    g.px = px; $('#tab-board').style.setProperty(P.v, px + 'px');
  }
  function onSplitUp() {
    if (!splitDrag) return;
    var g = splitDrag; splitDrag = null;
    g.el.classList.remove('on'); document.body.classList.remove('splitting');
    if (g.px) savePanel(g.k, g.px);
  }

  /* ---- template hours: time fields that take digits only ("1100" -> 11:00) and refuse what can't be ---- */
  var tmDraft = {};   /* parts being typed, not complete yet: {dutyId|kind: [[start|null, end|null], ..]} */
  function tmParts(d, kind) {
    var k = d.id + '|' + kind;
    if (tmDraft[k]) return tmDraft[k];
    var rs = d.ranges[kind] || [];
    return rs.length ? rs.map(function (r) { return [r[0], r[1]]; }) : [[null, null]];
  }
  function tmCell(d, kind, off) {
    var parts = tmParts(d, kind), k = d.id + '|' + kind, dis = off ? ' disabled' : '';
    var f = function (v, i, j) {
      return '<input type="text" class="tm" inputmode="numeric" maxlength="5" autocomplete="off" data-tm="' + k + '|' + i + '|' + j + '" value="' + (v == null ? '' : T.fmt(v)) + '" placeholder="' + (j ? 'end' : 'start') + '"' + dis +
        ' title="Digits only: 0630, 630 or 6 for 06:30 / 06:00; 1100 for 11:00">';
    };
    return '<div class="tms">' + parts.map(function (p, i) {
      return '<div class="tmr">' + f(p[0], i, 0) + '<span class="tmdash">–</span>' + f(p[1], i, 1) +
        (parts.length > 1 || p[0] != null || p[1] != null ? '<button type="button" class="tmx" data-tmdel="' + k + '|' + i + '" title="Remove these hours"' + dis + '>×</button>' : '') + '</div>';
    }).join('') + (parts.length < 3 && !off ? '<button type="button" class="tmadd" data-tmadd="' + k + '" title="A second part, e.g. 09:30-11:00 & 11:30-16:00">+ part</button>' : '') + '</div>';
  }
  /* reads the cell's fields; saves when every part is whole and sound, keeps a draft while one is half typed */
  function tmCommit(k, quiet) {
    var sp = k.split('|'), id = sp[0], kind = sp[1], d = S.duties[id]; if (!d) return;
    var fields = $$('#tab-templates input.tm[data-tm^="' + k + '|"]'), parts = [], bad = null;
    fields.forEach(function (el) {
      var q = el.getAttribute('data-tm').split('|'), i = +q[2], j = +q[3];
      parts[i] = parts[i] || [null, null];
      var raw = el.value.trim();
      el.classList.remove('bad');
      if (!raw) return;
      var v = T.fromDigits(raw);
      if (v === null) { el.classList.add('bad'); bad = bad || 'No such time: “' + raw + '”. Type it in digits, e.g. 0630 or 1100.'; return; }
      parts[i][j] = v; el.value = T.fmt(v);
    });
    if (bad) { if (!quiet) toast(bad, 4500); return 'bad'; }
    parts = parts.filter(function (p) { return p && (p[0] != null || p[1] != null); });
    var half = parts.some(function (p) { return p[0] == null || p[1] == null; });
    if (half) { tmDraft[k] = parts; return; }
    var wrong = parts.filter(function (p) { return p[1] <= p[0]; })[0];
    if (wrong) { markTm(k, wrong); toast('Ends before it starts: ' + T.fmt(wrong[0]) + '–' + T.fmt(wrong[1]) + '. No duty runs past midnight.', 5000); tmDraft[k] = parts; return; }
    parts.sort(function (a, b) { return a[0] - b[0]; });
    for (var i = 1; i < parts.length; i++) if (parts[i][0] < parts[i - 1][1]) { markTm(k, parts[i]); toast('The parts overlap: ' + T.rangesText([parts[i - 1]]) + ' and ' + T.rangesText([parts[i]]) + '.', 5000); tmDraft[k] = parts; return; }
    delete tmDraft[k];
    if (M.sameRanges(parts, d.ranges[kind] || [])) { renderTemplates(); return; }
    change(function () { d.ranges[kind] = parts; if (parts.length && d.on) d.on[kind] = true; });
  }
  function markTm(k, p) {
    $$('#tab-templates input.tm[data-tm^="' + k + '|"]').forEach(function (el) {
      var v = T.fromDigits(el.value);
      if (v === p[0] || v === p[1]) el.classList.add('bad');
    });
  }
  /* only digits go in; four of them and the cursor moves on */
  function tmInput(el) {
    var dg = el.value.replace(/\D/g, '').slice(0, 4);
    if (el.value !== dg) el.value = dg;
    el.classList.remove('bad');
    if (dg.length < 4) return;
    if (el.classList.contains('tmd')) {
      /* a dialog's time field: shown as a time, then on to the next one */
      var v = T.fromDigits(dg); if (v === null) { el.classList.add('bad'); return; }
      el.value = T.fmt(v);
      var all = $$('#dlg input.tmd'), nx = all[all.indexOf(el) + 1]; if (nx) nx.focus();
      return;
    }
    tmNext(el, false);
  }
  /* to the next field (or back), saving the cell when the cursor leaves it, then finding the field again after redrawing */
  function tmNext(el, back) {
    var all = $$('#tab-templates input:not([disabled]), #tab-templates select:not([disabled]), #tab-templates button:not([disabled])');
    var to = all[all.indexOf(el) + (back ? -1 : 1)], key = to && to.getAttribute('data-tm');
    var cell = el.getAttribute('data-tm').split('|').slice(0, 2).join('|');
    if (tmCommit(cell) === 'bad' && el.classList.contains('bad')) { el.focus(); el.select(); return; }   /* fix this one first */
    var again = key ? $('#tab-templates input[data-tm="' + key + '"]') : null;
    var target = again || (to && document.body.contains(to) ? to : null);
    if (target) { target.focus(); if (target.select) target.select(); }
  }

  function skillsCard() {
    var l = S.skills || [], groups = M.SKILL_GROUPS.concat(l.map(function (k) { return k.group; }).filter(function (g, i, a) { return M.SKILL_GROUPS.indexOf(g) < 0 && a.indexOf(g) === i; }));
    var used = {}; Object.keys(S.crew).forEach(function (c) { (S.crew[c].skills || []).forEach(function (k) { used[k] = (used[k] || 0) + 1; }); });
    return '<div class="card" style="margin-top:16px"><h2>Skills</h2><p class="muted" style="margin:0 0 8px;font-size:12.5px">The skills ticked on the crew card (Skills tab). Rename one and everyone who has it keeps it. Deleting one takes it off everyone.</p>' +
      groups.map(function (g) {
        var ks = l.filter(function (k) { return k.group === g; }); if (!ks.length) return '';
        return '<div class="ch">' + esc(g) + '</div><div class="skilledit">' + ks.map(function (k) {
          return '<span class="chip"><input type="text" data-skname="' + k.id + '" value="' + esc(k.name) + '" aria-label="Skill name" size="' + Math.max(6, k.name.length) + '">' + (used[k.id] ? '<span class="muted" title="People with this skill">' + used[k.id] + '</span>' : '') + '<button type="button" data-skdel="' + k.id + '" aria-label="Delete ' + esc(k.name) + '">×</button></span>';
        }).join('') + '</div>';
      }).join('') +
      '<div class="toolbar" style="margin-top:10px"><input type="text" id="tplSkill" placeholder="New skill" maxlength="40" style="height:32px;border:1px solid var(--line);border-radius:6px;padding:0 8px"><select id="tplSkillGroup" style="height:32px">' + groups.map(function (g) { return '<option' + (g === 'Guest service' ? ' selected' : '') + '>' + esc(g) + '</option>'; }).join('') + '</select><button class="sbtn" data-act="addskill">Add a skill</button><button class="sbtn" data-act="resetskills" title="Put back any preset skill that was deleted">Restore the presets</button></div></div>';
  }
  var TINTS = [['', 'None'], ['DEEBF7', 'Blue'], ['FFFFCC', 'Yellow'], ['E2EFDA', 'Green'], ['FCE4D6', 'Orange']];
  function stationsCard() {
    var l = S.stations || [];
    return '<div class="card" style="margin-top:16px"><h2>MDR stations</h2><p class="muted" style="margin:0 0 8px;font-size:12.5px">Printed in this order as ST # | tables | two names. Rows like PASTRY, HOST or STBY have no tables. ' +
      'Duties ticked under “Stations” above get this chart on the board (Timeline | Stations).</p>' +
      '<table class="grid"><thead><tr><th>ST #</th><th>Tables</th><th>Colour</th><th></th></tr></thead><tbody>' +
      l.map(function (x, i) {
        return '<tr><td><input type="text" data-sf="label" data-si="' + i + '" value="' + esc(x.label) + '" style="width:200px"></td><td><input type="text" data-sf="tables" data-si="' + i + '" value="' + esc(x.tables) + '" style="width:300px"></td>' +
          '<td><select data-sf="tint" data-si="' + i + '"' + (x.tint ? ' style="background:#' + esc(x.tint) + '"' : '') + '>' + TINTS.map(function (t) { return '<option value="' + t[0] + '"' + (x.tint === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') +
          (TINTS.some(function (t) { return t[0] === x.tint; }) ? '' : '<option value="' + esc(x.tint) + '" selected>#' + esc(x.tint) + '</option>') + '</select></td>' +
          '<td class="row-actions"><button class="sbtn" type="button" data-smv="' + i + '" data-dir="-1" title="Up"' + (i ? '' : ' disabled') + '>↑</button><button class="sbtn" type="button" data-smv="' + i + '" data-dir="1" title="Down"' + (i < l.length - 1 ? '' : ' disabled') + '>↓</button><button class="sbtn danger" type="button" data-sdel="' + i + '" title="Delete">×</button></td></tr>';
      }).join('') + '</tbody></table><div class="toolbar" style="margin-top:8px"><button class="sbtn" data-act="addstation">Add a station</button></div></div>';
  }

  /* ---------------- rules ---------------- */
  function renderRules() {
    var r = S.settings.rest, din = S.settings.dinner, v = S.settings.view;
    function num(id, val, step, mlc, note) { return '<label for="' + id + '">' + note + '</label><input type="number" id="' + id + '" step="' + step + '" value="' + val + '" data-mlc="' + (mlc == null ? '' : mlc) + '">'; }
    var log = (S.log || []).slice().reverse().slice(0, 50);
    $('#tab-rules').innerHTML = '<h1>Rules</h1><p class="sub">Checked live on every change. Red problems block printing and Excel unless you write a reason, which is logged.</p>' +
      '<div class="card"><h2>Hours of rest (MLC 2006, Standard A2.3)</h2><div class="form">' +
      num('rDaily', r.daily / 60, 0.5, 10, 'Rest in any 24 hours, at least (hours)') +
      num('rWeekly', r.weekly / 60, 1, 77, 'Rest in any 7 days, at least (hours)') +
      num('rLong', r.longPart / 60, 0.5, 6, 'When rest is split in two, one part at least (hours)') +
      num('rMax', r.maxWork / 60, 0.5, 14, 'Time between rest periods, at most (hours)') +
      num('rMin', r.minRest, 5, null, 'A break shorter than this is not rest (minutes)') +
      '<p class="help">The 24-hour and 7-day windows roll: every 24 hours and every 7 days are checked, across midnight and with the days before and after. Rest may be in no more than two periods, judged on the 24 hours from each start of work. ' +
      'This is a planning pre-check; the ship\'s hours-of-rest system stays the official record.</p></div></div>' +
      '<div class="card"><h2>Dinner (planned on its own schedule)</h2><div class="form">' +
      '<label>Count dinner for rest</label><select id="dOn"><option value="1"' + (din.on ? ' selected' : '') + '>Yes</option><option value="0"' + (din.on ? '' : ' selected') + '>No</option></select>' +
      '<label>Dinner from</label><input type="text" id="dFrom" value="' + T.fmt(din.from) + '"><label>Dinner until</label><input type="text" id="dTo" value="' + T.fmt(din.to) + '">' +
      '<p class="help">Everyone works dinner unless their Roster box is unticked, or it is switched off for a day on the board (click the dinner bar). On the board, a dinner bar can be dragged or stretched for one person on one day.</p></div></div>' +
      '<div class="card"><h2>Board</h2><div class="form"><label>Drag step (minutes)</label><select id="bSnap">' + [5, 10, 15, 30].map(function (s) { return '<option' + (S.settings.snap === s ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select>' +
      '<label>Board starts at</label><input type="text" id="bFrom" value="' + T.fmt(v.from) + '"><label>Board ends at</label><input type="text" id="bTo" value="' + T.fmt(v.to) + '"></div></div>' +
      '<div class="card"><h2>Go-aheads with rule problems</h2>' + (log.length ? '<table class="grid"><thead><tr><th>When</th><th>Day</th><th>For</th><th>Reason</th><th>Problems</th></tr></thead><tbody>' + log.map(function (x) { return '<tr><td>' + esc(new Date(x.at).toLocaleString()) + '</td><td>' + esc(T.dateText(x.iso, true)) + '</td><td>' + esc(x.what) + '</td><td>' + esc(x.reason) + '</td><td>' + x.problems.map(esc).join('<br>') + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="muted">None.</p>') + '</div>';
  }
  function clockOf(s) { var m = String(s || '').trim().match(/^(\d{1,2})[:.]?(\d{2})$/); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; }
  function saveRules(el) {
    var r = S.settings.rest, val = parseFloat(el.value);
    var mlc = el.getAttribute('data-mlc');
    if (mlc && !isNaN(val)) {
      var looser = el.id === 'rMax' ? val > +mlc : val < +mlc;
      if (looser) { toast('That is below the MLC minimum. Kept at ' + mlc + ' h.'); el.value = mlc; val = +mlc; }
    }
    var bad = '';
    change(function () {
      if (el.id === 'rDaily') r.daily = Math.round(val * 60);
      else if (el.id === 'rWeekly') r.weekly = Math.round(val * 60);
      else if (el.id === 'rLong') r.longPart = Math.round(val * 60);
      else if (el.id === 'rMax') r.maxWork = Math.round(val * 60);
      else if (el.id === 'rMin') r.minRest = Math.max(0, Math.round(val));
      else if (el.id === 'dOn') S.settings.dinner.on = el.value === '1';
      else if (el.id === 'bSnap') S.settings.snap = +el.value;
      else {
        var m = clockOf(el.value); if (m === null) { toast('Write the time like 16:40.'); return; }
        /* an end at 00:00 is midnight, the end of the day */
        if ((el.id === 'dTo' || el.id === 'bTo') && m === 0) m = 1440;
        var din = S.settings.dinner, v = S.settings.view;
        var nf = el.id === 'bFrom' ? m : v.from, nt = el.id === 'bTo' ? m : v.to;
        var df = el.id === 'dFrom' ? m : din.from, dt = el.id === 'dTo' ? m : din.to;
        if (nt - nf < 3 * 60) { bad = 'The board must end at least 3 hours after it starts (' + T.fmt(nf) + '). 00:00 as the end means midnight.'; return; }
        if (dt <= df) { bad = 'Dinner must end after it starts (' + T.fmt(df) + '). 00:00 as the end means midnight.'; return; }
        if (el.id === 'dFrom') din.from = m; else if (el.id === 'dTo') din.to = m;
        else if (el.id === 'bFrom') v.from = m; else if (el.id === 'bTo') v.to = m;
      }
    });
    if (bad) { toast(bad, 7000); render(); }
  }

  /* ---------------- events ---------------- */
  function onClick(e) {
    var t = e.target.closest('[data-act],[data-tab],[data-dlg],[data-crew],[data-duty],[data-dinner],[data-crewday],[data-rmoff],[data-mv],[data-deld],[data-delcrew],[data-schip],[data-sdrop],[data-smv],[data-sdel],[data-card],[data-skdel],[data-rowpick],[data-secpick],[data-tmadd],[data-tmdel]');
    if (!t) { $('#menu').classList.remove('open'); return; }
    if (t.hasAttribute('data-dlg')) { if (dlgHandler) dlgHandler(t.getAttribute('data-dlg')); return; }
    if (t.hasAttribute('data-tab')) { ui.tab = t.getAttribute('data-tab'); render(); return; }
    var act = t.getAttribute('data-act');
    if (act !== 'menu') $('#menu').classList.remove('open');
    if (act === 'menu') { $('#menu').classList.toggle('open'); return; }
    if (act === 'prevday' || act === 'nextday') { ui.iso = T.addDays(ui.iso, act === 'prevday' ? -1 : 1); render(); return; }
    if (act === 'dayinfo') { if (day()) openDayInfo(); else { ui.tab = 'board'; render(); } return; }
    if (act === 'undo') return undo();
    if (act === 'db') return dbClick();
    if (act === 'clearboard') return clearBoard();
    if (act === 'pickclear') { clearPicks(); render(); return; }
    if (act === 'pickoff' || act === 'removesel') { removePicked(); return; }
    if (act === 'print') return doPrint();
    if (act === 'pdf') return doPdf();
    if (act === 'excel') return doExcel();
    if (act === 'makeday') return makeDay();
    if (act === 'allpos') { S.settings.listPos = ''; save(); renderCrewList(); return; }
    if (act === 'importsched') { $('#fileSched').value = ''; $('#fileSched').click(); return; }
    if (act === 'importmaster') { $('#fileMaster').value = ''; $('#fileMaster').click(); return; }
    if (act === 'backup') return backup();
    if (act === 'restore') { $('#fileBackup').value = ''; $('#fileBackup').click(); return; }
    if (act === 'showme') {
      var p = ui.issueOrder[+t.getAttribute('data-i')]; if (!p) return;
      if (p.duty && /station/.test(p.rule)) { ui.view = p.duty; renderBoard(); return; }
      if (ui.view !== 'timeline') { ui.view = 'timeline'; renderBoard(); }
      showMe(p); return;
    }
    if (act === 'switchteam') return openSwitch();
    if (act === 'copyst') return copyStationsFrom(t.getAttribute('data-from'));
    if (act === 'view') { ui.view = t.getAttribute('data-v'); ui.sel = null; renderBoard(); return; }
    if (act === 'addskill') { var nv = $('#tplSkill').value, gv = $('#tplSkillGroup').value; if (!nv.trim()) { $('#tplSkill').focus(); return; } change(function () { M.addSkill(S, nv, gv); }); return; }
    if (act === 'resetskills') { var nb = 0; change(function () { M.defaultSkills().forEach(function (k) { if (!(S.skills || []).some(function (x) { return x.name.toLowerCase() === k.name.toLowerCase(); })) { M.addSkill(S, k.name, k.group); nb++; } }); }); toast(nb ? nb + ' preset skill' + (nb > 1 ? 's' : '') + ' put back.' : 'Every preset skill is in the list.'); return; }
    if (act === 'addstation') { change(function () { S.stations.push({ id: M.rid('s'), label: '', tables: '', tint: '' }); }); return; }
    if (act === 'assigner') { window.open('CrewAssigner.html', '_blank'); return; }
    if (act === 'addduty') { change(function () { var id = M.rid('d'); S.duties[id] = M.newDuty(id, 'NEW DUTY', 'MDR', M.dutyList(S).length); }); return; }
    if (act === 'addcrew') {
      var nm = prompt('Name, written as "Surname, Given names":'); if (!nm || !nm.trim()) return;
      change(function () { var id = M.rid('c'); S.crew[id] = { id: id, name: N.display(nm.trim()), fromList: false, active: true, notes: '', daysOff: [], aliases: [] }; }); return;
    }
    if (t.hasAttribute('data-dinner')) {
      var cid = t.getAttribute('data-dinner');
      return;   /* handled on pointer up: drag, or the dinner dialog */
    }
    if (t.hasAttribute('data-rowpick')) { togglePick(t.getAttribute('data-rowpick'), e.shiftKey, $$('#gantt .grow[data-row]').map(function (r) { return r.getAttribute('data-row'); })); renderBoard(); return; }
    if (t.hasAttribute('data-secpick')) {
      var sd0 = t.getAttribute('data-secpick'), rows0 = $$('#gantt .grow[data-row]').filter(function (r) { var prev = r.previousElementSibling; while (prev && !prev.classList.contains('gsec')) prev = prev.previousElementSibling; return prev && prev.getAttribute('data-duty') === sd0; }).map(function (r) { return r.getAttribute('data-row'); });
      if (!ui.picks.length && ui.sel) ui.picks = [ui.sel];
      ui.sel = null;
      if (t.checked) rows0.forEach(function (c) { if (ui.picks.indexOf(c) < 0) ui.picks.push(c); }); else ui.picks = ui.picks.filter(function (c) { return rows0.indexOf(c) < 0; });
      renderBoard(); return;
    }
    if (t.hasAttribute('data-card')) return openCard(t.getAttribute('data-card'), t.getAttribute('data-cardtab') || 'profile');
    if (t.hasAttribute('data-crewday')) {
      var cd = t.getAttribute('data-crewday');
      if (e.ctrlKey || e.metaKey || e.shiftKey || ui.multi) { togglePick(cd, e.shiftKey, $$('#gantt .grow[data-row]').map(function (r) { return r.getAttribute('data-row'); })); renderBoard(); return; }
      return openCard(cd, 'day');
    }
    if (t.hasAttribute('data-rmoff')) { var c1 = t.getAttribute('data-rmoff'), dd = t.getAttribute('data-d'); change(function () { S.crew[c1].daysOff = S.crew[c1].daysOff.filter(function (x) { return x !== dd; }); }); return; }
    if (t.hasAttribute('data-delcrew')) { var c2 = t.getAttribute('data-delcrew'); if (Object.keys(S.days).some(function (k) { return S.days[k].assigns.some(function (a) { return a.crew === c2; }); })) { toast('This person is on a planned day. Take them off first.'); return; } change(function () { delete S.crew[c2]; }); return; }
    if (t.hasAttribute('data-mv')) {
      var id = t.getAttribute('data-mv'), dir = +t.getAttribute('data-dir');
      change(function () { var l = M.dutyList(S), i = l.findIndex(function (x) { return x.id === id; }), j = i + dir; var tmp = l[i]; l[i] = l[j]; l[j] = tmp; l.forEach(function (x, k) { x.order = k; }); }); return;
    }
    if (t.hasAttribute('data-tmadd')) {
      var ka = t.getAttribute('data-tmadd'), sa = ka.split('|'), da = S.duties[sa[0]];
      tmDraft[ka] = tmParts(da, sa[1]).concat([[null, null]]); renderTemplates();
      var nf = $('#tab-templates input[data-tm="' + ka + '|' + (tmDraft[ka].length - 1) + '|0"]'); if (nf) nf.focus();
      return;
    }
    if (t.hasAttribute('data-tmdel')) {
      var kd = t.getAttribute('data-tmdel').split('|'), kk = kd[0] + '|' + kd[1], dd0 = S.duties[kd[0]];
      var left = tmParts(dd0, kd[1]).filter(function (p, i) { return i !== +kd[2]; });
      if (left.some(function (p) { return p[0] == null || p[1] == null; })) { tmDraft[kk] = left.length ? left : [[null, null]]; renderTemplates(); return; }
      delete tmDraft[kk];
      change(function () { dd0.ranges[kd[1]] = left; });
      return;
    }
    if (t.hasAttribute('data-deld')) {
      var did = t.getAttribute('data-deld');
      if (Object.keys(S.days).some(function (k) { return S.days[k].assigns.some(function (a) { return a.duty === did; }); })) { toast('This duty is used on a planned day. Move those people first.'); return; }
      change(function () { delete S.duties[did]; M.dutyList(S).forEach(function (x, k) { x.order = k; }); }); return;
    }
    if (t.hasAttribute('data-crew') && t.classList.contains('crew')) {
      if (t.classList.contains('na')) { toast(name(t.getAttribute('data-crew')) + ' is not available on this day.'); return; }
      var ck = t.getAttribute('data-crew'), several = e.ctrlKey || e.metaKey || e.shiftKey || ui.multi;
      if (several) {
        togglePick(ck, e.shiftKey, $$('#crewList .crew:not(.na)').map(function (r) { return r.getAttribute('data-crew'); }));
      } else { ui.picks = []; ui.sel = ui.sel === ck ? null : ck; ui.anchor = ck; }
      renderCrewList(); if (ui.view !== 'timeline') renderStations(ui.view); else renderGantt();
      $('#dayArea').classList.toggle('target-hint', picked().length > 0);
      if (picked().length === 1 && !several) toast('Now tap ' + (ui.view === 'timeline' ? 'a duty' : 'a place') + ' for ' + name(picked()[0]) + '. Ctrl+click to pick several.', 2200);
      return;
    }
    if (t.hasAttribute('data-duty')) {
      if (picked().length) assignPicked(t.getAttribute('data-duty'));
      /* nobody picked: a duty line jumps to its people on the timeline, or shows its card when nobody is on it */
      else if (t.classList.contains('dline')) dutyClick(t.getAttribute('data-duty'), e);
      return;
    }
    if (t.hasAttribute('data-schip')) {
      var k = t.getAttribute('data-schip');
      if (e.ctrlKey || e.metaKey || e.shiftKey || ui.multi) togglePick(k, e.shiftKey, $$('#stations [data-schip]').map(function (r) { return r.getAttribute('data-schip'); }));
      else { ui.picks = []; ui.sel = ui.sel === k ? null : k; }
      renderStations(ui.view); renderCrewList(); if (picked().length === 1) toast('Now tap a place for ' + name(picked()[0]) + '.', 2000); return;
    }
    if (t.hasAttribute('data-sdrop')) {
      var pk = picked(); if (!pk.length) return; e.preventDefault();
      if (pk.length > 1) placeMany(t.getAttribute('data-sdrop'), pk); else { placeAt(t.getAttribute('data-sdrop'), pk[0]); ui.picks = []; }
      return;
    }
    if (t.hasAttribute('data-skdel')) {
      var kd = t.getAttribute('data-skdel'), kn = M.skillName(S, kd), who = Object.keys(S.crew).filter(function (c) { return (S.crew[c].skills || []).indexOf(kd) >= 0; }).length;
      if (who && !confirm('Delete the skill “' + kn + '”? ' + who + ' ' + (who > 1 ? 'people have' : 'person has') + ' it ticked; it is taken off them.')) return;
      change(function () { M.removeSkill(S, kd); }); return;
    }
    if (t.hasAttribute('data-smv')) {
      var si = +t.getAttribute('data-smv'), sd2 = +t.getAttribute('data-dir');
      change(function () { var l = S.stations, tmp = l[si]; l[si] = l[si + sd2]; l[si + sd2] = tmp; }); return;
    }
    if (t.hasAttribute('data-sdel')) {
      var sx = S.stations[+t.getAttribute('data-sdel')];
      if (!confirm('Delete station ' + (sx.label || '(no label)') + '? People placed there on planned days lose that place.')) return;
      change(function () { S.stations.splice(S.stations.indexOf(sx), 1); }); return;
    }
  }
  function onChange(e) {
    var t = e.target;
    if (t.id === 'dayPick') { if (T.isIso(t.value)) { ui.iso = t.value; render(); } return; }
    if (t.id === 'posFilter') { S.settings.listPos = t.value; save(); renderCrewList(); return; }
    if (t.id === 'onlyFree') { ui.onlyFree = t.checked; renderCrewList(); return; }
    if (t.id === 'pickMulti') { ui.multi = t.checked; if (!t.checked && ui.picks.length < 2) clearPicks(); renderCrewList(); return; }
    if (t.id === 'pickDuty') { if (t.value) assignPicked(t.value); return; }
    if (t.id === 'showGone') { ui.showGone = t.checked; renderRoster(); return; }
    if (lgChanged(t)) return;
    if (t.id === 'fileSched' && t.files.length) return importSchedule(t.files);
    if (t.id === 'fileMaster' && t.files[0]) return importMaster(t.files[0]);
    if (t.id === 'fileBackup' && t.files[0]) return restore(t.files[0]);
    if (t.hasAttribute('data-din')) { var c = t.getAttribute('data-din'); change(function () { S.crew[c].dinner = t.checked; }); return; }
    if (t.hasAttribute('data-notes')) { var c2 = t.getAttribute('data-notes'); change(function () { S.crew[c2].notes = t.value; }); return; }
    if (t.hasAttribute('data-addoff')) { var c3 = t.getAttribute('data-addoff'); if (T.isIso(t.value)) change(function () { var p = S.crew[c3]; p.daysOff = (p.daysOff || []).filter(function (x) { return x !== t.value; }).concat([t.value]); }); return; }
    if (t.hasAttribute('data-dn')) { var d1 = t.getAttribute('data-dn'), v = t.value.trim(); if (v) change(function () { S.duties[d1].name = v; }); return; }
    if (t.hasAttribute('data-ds')) { var d2 = t.getAttribute('data-ds'); change(function () { S.duties[d2].sheet = t.value; }); return; }
    if (t.hasAttribute('data-dh')) { var d3 = t.getAttribute('data-dh'); change(function () { S.duties[d3].half = +t.value; }); return; }
    if (t.hasAttribute('data-tg')) { var d4 = t.getAttribute('data-tg'), k4 = t.getAttribute('data-kind'); change(function () { S.duties[d4].target[k4] = Math.max(0, parseInt(t.value, 10) || 0); }); return; }
    if (t.hasAttribute('data-don')) {
      var d6 = t.getAttribute('data-don'), k6 = t.getAttribute('data-kind');
      change(function () { var dd = S.duties[d6]; dd.on = dd.on || M.onFrom(dd.ranges); dd.on[k6] = t.checked; });
      if (t.checked && !(S.duties[d6].ranges[k6] || []).length) toast('Now write its times for ' + kindWord(k6) + 's.');
      return;
    }
    if (t.hasAttribute('data-tm')) { tmCommit(t.getAttribute('data-tm').split('|').slice(0, 2).join('|')); return; }
    if (t.hasAttribute('data-sheet')) { var k = t.getAttribute('data-sheet'); change(function () { S.settings.sheets[k] = t.value; }); return; }
    if (t.hasAttribute('data-slot')) {
      var v = t.value, sk = t.getAttribute('data-slot'), sp = sk.split(':');
      if (!v) { change(function () { M.place(S, ui.iso, ui.view, sp[0], +sp[1], null); }); return; }
      return placeAt(sk, v.replace(/^\+/, ''), v.charAt(0) === '+');
    }
    if (t.hasAttribute('data-closed')) { var sc = t.getAttribute('data-closed'); change(function () { M.setClosed(S, ui.iso, ui.view, sc, t.checked); }); return; }
    if (t.hasAttribute('data-dst')) { var d6 = t.getAttribute('data-dst'); change(function () { S.duties[d6].stations = t.checked; }); return; }
    if (t.hasAttribute('data-skname')) {
      var kid = t.getAttribute('data-skname'), nv2 = t.value.replace(/\s+/g, ' ').trim(), sk = (S.skills || []).filter(function (x) { return x.id === kid; })[0];
      if (!sk) return;
      if (!nv2) { t.value = sk.name; return; }
      if ((S.skills || []).some(function (x) { return x.id !== kid && x.name.toLowerCase() === nv2.toLowerCase(); })) { toast('“' + nv2 + '” is already in the list.'); t.value = sk.name; return; }
      change(function () { sk.name = nv2; }); return;
    }
    if (t.hasAttribute('data-sf')) {
      var sv = S.stations[+t.getAttribute('data-si')], f = t.getAttribute('data-sf');
      change(function () { sv[f] = f === 'tint' ? t.value : t.value.replace(/\s+/g, ' ').trim(); }); return;
    }
    if (t.closest('#tab-rules')) return saveRules(t);
  }
  function onInput(e) {
    if (e.target.id === 'crewSearch') { ui.search = e.target.value; renderCrewList(); }
    if (e.target.id === 'rq') { ui.rq = e.target.value; var pos = e.target.selectionStart; renderRoster(); var q = $('#rq'); q.focus(); q.setSelectionRange(pos, pos); }
  }
  /* drag a name from the list onto a duty line */
  function onDragStart(e) {
    var s = e.target.closest && e.target.closest('[data-schip]');
    if (s) { e.dataTransfer.setData('text/plain', s.getAttribute('data-schip')); e.dataTransfer.effectAllowed = 'copy'; return; }
    var c = e.target.closest && e.target.closest('.crew'); if (!c || c.classList.contains('na')) return;
    var cid0 = c.getAttribute('data-crew'), many = ui.picks.length > 1 && ui.picks.indexOf(cid0) >= 0;
    e.dataTransfer.setData('text/plain', many ? ui.picks.join(',') : cid0); e.dataTransfer.effectAllowed = 'copy';
  }
  function dropAt(e) { return e.target.closest && e.target.closest('[data-drop],[data-sdrop]'); }
  function onDragOver(e) { var l = dropAt(e); if (!l) return; e.preventDefault(); $$('.drop').forEach(function (x) { if (x !== l) x.classList.remove('drop'); }); l.classList.add('drop'); }
  function onDragLeave(e) { var l = dropAt(e); if (l && !l.contains(e.relatedTarget)) l.classList.remove('drop'); }
  function onDrop(e) {
    var l = dropAt(e); if (!l) return; e.preventDefault(); l.classList.remove('drop');
    var ids = (e.dataTransfer.getData('text/plain') || '').split(',').filter(function (k) { return S.crew[k]; }); if (!ids.length) return;
    if (ids.length > 1) { ui.picks = ids; if (l.hasAttribute('data-sdrop')) placeMany(l.getAttribute('data-sdrop'), ids); else assignPicked(l.getAttribute('data-duty')); return; }
    if (l.hasAttribute('data-sdrop')) placeAt(l.getAttribute('data-sdrop'), ids[0]); else assign(ids[0], l.getAttribute('data-duty'));
  }

  function backup() {
    var blob = new Blob([JSON.stringify(STORE.wrap(S), null, 1)], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ReCrew-Scheduler-backup-' + T.today() + '.json';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast('Backup saved.');
  }
  function restore(file) {
    var fr = new FileReader();
    fr.onload = function () {
      var data = null; try { data = STORE.unwrap(JSON.parse(fr.result)); } catch (e) { }
      if (!data) { toast('This is not a ReCrew Scheduler backup.'); return; }
      if (!confirm('Replace everything here with the backup? (Undo can bring it back.)')) return;
      change(function () { S = M.upgrade(data); });
      toast('Backup opened.');
    };
    fr.readAsText(file);
  }

  /* recrew_db.js beside the app is read as a script: the one way a page opened from disk may read a file there */
  function loadBeside() {
    return new Promise(function (res) {
      var el = document.createElement('script');
      el.src = DBF.NAME + '?t=' + Date.now();
      el.onload = function () { res(window.RECREW_DB && window.RECREW_DB.app ? window.RECREW_DB : null); };
      el.onerror = function () { res(null); };
      document.head.appendChild(el);
    });
  }
  function start() {
    Promise.all([loadBeside(), STORE.load(), STORE.getDir()]).then(function (got) {
      var file = got[0], st = got[1], dir = got[2];
      if (dir && !dir.getFileHandle) dir = null;
      /* the newer of the file and this browser's copy */
      if (file && (!st || !st.savedAt || file.savedAt >= st.savedAt || !hasData(st))) { S = M.upgrade(file.data); S.savedAt = file.savedAt; }
      else S = st ? M.upgrade(st) : M.empty();
      var planned = Object.keys(S.days).sort();
      if (!S.days[ui.iso] && planned.length) { var after = planned.filter(function (k) { return k >= ui.iso; }); ui.iso = after[0] || planned[planned.length - 1]; }
      document.addEventListener('click', function (e) { var c = e.target.closest('[data-cx]'); if (c) return onCtxClick(c); if (!e.target.closest('#ctx')) closeCtx(); onClick(e); });
      document.addEventListener('contextmenu', onContext);
      document.addEventListener('dblclick', function (e) { var c = e.target.closest('#crewList .crew[data-crew]'); if (c) { clearPicks(); openCard(c.getAttribute('data-crew'), day() ? 'day' : 'profile'); } });
      window.addEventListener('scroll', function () { if (Date.now() - ctxAt > 400) closeCtx(); }, true); window.addEventListener('resize', closeCtx);
      document.addEventListener('change', onChange);
      document.addEventListener('input', function (e) { if (e.target.classList && e.target.classList.contains('tm')) return tmInput(e.target); onInput(e); });
      /* a click into a time field selects it all, so what is typed replaces it */
      document.addEventListener('mousedown', function (e) { var el = e.target; if (el.classList && el.classList.contains('tm') && !el.disabled) { e.preventDefault(); el.focus(); el.select(); } });
      document.addEventListener('focusin', function (e) { var el = e.target; if (el.classList && el.classList.contains('tm')) el.select(); });
      document.addEventListener('dragstart', onDragStart);
      document.addEventListener('dragover', onDragOver);
      document.addEventListener('dragleave', onDragLeave);
      document.addEventListener('drop', onDrop);
      var g = $('#gantt');
      g.addEventListener('pointerdown', onBarDown);
      $$('.split').forEach(function (el) {
        el.addEventListener('pointerdown', onSplitDown);
        el.addEventListener('pointermove', onSplitMove);
        el.addEventListener('pointerup', onSplitUp);
        el.addEventListener('pointercancel', onSplitUp);
        el.addEventListener('dblclick', function () { var k = el.getAttribute('data-split'); savePanel(k, null); applyPanels(); });
      });
      applyPanels();
      g.addEventListener('pointermove', onBarMove);
      g.addEventListener('pointerup', onBarUp);
      g.addEventListener('pointercancel', function () { drag = null; render(); });
      $('#dlg').addEventListener('cancel', function () { dlgHandler = null; });
      document.addEventListener('change', function (e) { if (e.target.id === 'cpMed') { var r = document.querySelector('#dlg .medrow'); r.hidden = !e.target.checked; if (e.target.checked) { var f = $('#cpMedTo'); if (!f.value) f.value = T.addDays(ui.iso, 3) + 'T08:00'; f.focus(); } } });
      document.addEventListener('change', function (e) { if (e.target.id === 'cpIc') { var f = $('#cpIcOf'); f.disabled = !e.target.checked; if (e.target.checked) f.focus(); } });
      $('#dlgForm').addEventListener('submit', function (e) { e.preventDefault(); if (dlgHandler) dlgHandler('ok'); });   /* Enter in a field */
      document.addEventListener('keydown', function (e) {
        var tk = e.target && e.target.classList && e.target.classList.contains('tm');
        if (tk) {
          if ((e.key === 'Tab' || e.key === 'Enter') && !e.target.classList.contains('tmd')) { e.preventDefault(); tmNext(e.target, e.shiftKey); return; }
          /* nothing but digits and moving about */
          if (e.key.length === 1 && !/\d/.test(e.key) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); return; }
          /* a digit typed into a finished time ("11:30") starts it again */
          if (/^\d$/.test(e.key) && /:/.test(e.target.value) && e.target.selectionStart === e.target.selectionEnd) e.target.value = '';
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); undo(); }
        var typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !document.activeElement.classList.contains('rowpick');
        if ((e.key === 'Delete' || e.key === 'Backspace') && ui.tab === 'board' && !$('#dlg').open && !typing && onDayPicked().length) { e.preventDefault(); removePicked(); return; }
        if (e.key === 'Escape') { closeCtx(); if (picked().length && !$('#dlg').open) { clearPicks(); render(); } }
      });
      render();
      /* where the data is saved from now on */
      if (dir && DBF.supported()) {
        db.dir = dir;
        DBF.permission(dir, false).then(function (p) {
          if (p === 'granted') return connect(dir);
          db.status = 'allow'; renderDb();
          toast('Click “Allow saving” at the top once, so changes go to recrew_db.', 6000);
        });
      } else if (file) { db.status = DBF.supported() ? 'found' : 'nosupport'; renderDb(); }
      else { db.status = DBF.supported() ? 'none' : 'nosupport'; renderDb(); if (DBF.supported()) askSetup(); }
    });
  }
  window.__rs = function () { return S; };   /* for the end-to-end tests */
  start();
})();
