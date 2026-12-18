/* Crew master list import.
 * The list is a plain table whose columns move and get renamed. The header row is found by looking for
 * known column names; every column is matched to a field by name. Whatever the manager corrects is
 * remembered (learned), so the next list with the same headings needs no questions.
 * A re-import is a reviewable update: who joined, who left, what changed, and possible renames.
 * Fields that only the Scheduler keeps (notes, days off, aliases) are never touched by an import.
 */
(function (root) {
  'use strict';
  var N = root.RS && root.RS.names || (typeof require !== 'undefined' ? require('./names.js') : null);

  var FIELDS = [
    { f: 'empNo', label: 'Crew / employee number', syn: ['crewid', 'crewno', 'crewnumber', 'crewnr', 'employeeno', 'employeenumber', 'employeeid', 'empno', 'empid', 'staffno', 'staffid', 'staffnumber', 'badge', 'badgeno', 'personnelno', 'personnelnumber', 'sapno', 'sapid', 'id', 'idno', 'idnumber', 'seafarerid', 'payrollno'] },
    { f: 'name', label: 'Full name', syn: ['name', 'fullname', 'crewname', 'employeename', 'crewmember', 'seafarer', 'seafarername', 'staffname', 'namesurname', 'surnamename'] },
    { f: 'surname', label: 'Surname / last name', syn: ['surname', 'lastname', 'familyname', 'lname'] },
    { f: 'given', label: 'Given / first names', syn: ['firstname', 'firstnames', 'givenname', 'givennames', 'forename', 'forenames', 'fname', 'firstandmiddlename', 'firstmiddlename', 'othernames', 'middlename'] },
    { f: 'position', label: 'Position / rank', syn: ['position', 'rank', 'jobtitle', 'title', 'job', 'role', 'designation', 'positiondescription', 'positionname', 'rankdescription', 'jobdescription', 'function'] },
    { f: 'department', label: 'Department', syn: ['department', 'dept', 'departmentname', 'division', 'section', 'area', 'deptname', 'departmentdescription'] },
    { f: 'signOn', label: 'Sign-on date', syn: ['signon', 'signondate', 'signedon', 'embark', 'embarkation', 'embarkdate', 'embarkationdate', 'joindate', 'joiningdate', 'joined', 'joining', 'startdate', 'contractstart', 'onboarddate', 'onboard', 'arrival', 'arrivaldate', 'datejoined', 'dateon', 'ondate', 'datesignon', 'datesignedon', 'datejoin', 'datejoining', 'dateembark', 'dateonboard'] },
    { f: 'signOff', label: 'Sign-off date', syn: ['signoff', 'signoffdate', 'signedoff', 'disembark', 'disembarkation', 'disembarkdate', 'disembarkationdate', 'debark', 'debarkdate', 'enddate', 'contractend', 'leavedate', 'leavingdate', 'departure', 'departuredate', 'expectedsignoff', 'plannedsignoff', 'dateleave', 'dateleaving', 'dateoff', 'offdate', 'datesignoff', 'datesignedoff', 'datedisembark', 'datedebark', 'dateofleave'] },
    { f: 'cabin', label: 'Cabin', syn: ['cabin', 'cabinno', 'cabinnumber', 'cabinnr', 'berth', 'room'] },
    { f: 'nationality', label: 'Nationality', syn: ['nationality', 'nation', 'country', 'citizenship', 'nat'] }
  ];
  var BY = {}; FIELDS.forEach(function (x) { BY[x.f] = x; });

  function hnorm(h) { return String(h == null ? '' : h).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ''); }

  /* field for one heading: what the manager taught first, then the known names, then a heading that contains one */
  function fieldOf(h, learned) {
    var k = hnorm(h);
    if (!k) return null;
    if (learned && learned[k] !== undefined) return learned[k] || null;
    /* "Dept4", "Job4", "Rank4": a number after the name is a version of the column, not part of it */
    k = k.replace(/\d+$/, '') || k;
    for (var i = 0; i < FIELDS.length; i++) if (FIELDS[i].syn.indexOf(k) >= 0) return FIELDS[i].f;
    if (k.length < 4) return null;
    for (i = 0; i < FIELDS.length; i++) for (var j = 0; j < FIELDS[i].syn.length; j++) {
      var s = FIELDS[i].syn[j];
      if (s.length >= 4 && k.indexOf(s) >= 0) return FIELDS[i].f;
    }
    return null;
  }

  /* rows: arrays of cell values. The header row is the one among the first 30 that names the most fields. */
  function detect(rows, learned) {
    var best = { row: -1, score: 0, map: [] };
    for (var r = 0; r < Math.min(rows.length, 30); r++) {
      var used = {}, map = [], score = 0;
      (rows[r] || []).forEach(function (h, c) {
        var f = typeof h === 'string' || typeof h === 'number' ? fieldOf(h, learned) : null;
        if (f && !used[f]) { used[f] = 1; map[c] = f; score++; } else map[c] = null;
      });
      if (used.name || used.surname) score += 1;
      if (score > best.score) best = { row: r, score: score, map: map };
    }
    if (best.score < 2) return { row: -1, map: [], headers: [], ok: false };
    var headers = (rows[best.row] || []).map(function (h) { return h == null ? '' : String(h).trim(); });
    for (var c = 0; c < headers.length; c++) if (best.map[c] === undefined) best.map[c] = null;
    var have = {}; best.map.forEach(function (f) { if (f) have[f] = 1; });
    return { row: best.row, map: best.map, headers: headers, ok: !!(have.name || have.surname) };
  }
  /* after an import: remember what each heading holds. "Not used" is remembered only when the manager chose it
     in the columns dialog (taught), so a heading the app did not know yet can still be recognised later. */
  function learn(learned, headers, map, taught) {
    var out = {};
    Object.keys(learned || {}).forEach(function (k) { out[k] = learned[k]; });
    headers.forEach(function (h, c) {
      var k = hnorm(h); if (!k) return;
      if (map[c]) out[k] = map[c];
      else if (taught) out[k] = '';
      else if (out[k] === '') out = without(out, k);
    });
    return out;
  }
  function without(o, key) { var r = {}; Object.keys(o).forEach(function (k) { if (k !== key) r[k] = o[k]; }); return r; }

  /* ---- dates: Date objects (cellDates), Excel day numbers, or text with the day first unless the column says otherwise ---- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  var MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  function dateOf(v, monthFirst) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v)) { var x = new Date(v.getTime() + 12 * 3600e3); return iso(x.getFullYear(), x.getMonth() + 1, x.getDate()); }
    if (typeof v === 'number') {
      if (v < 20000 || v > 80000) return '';
      var u = new Date(Math.round((Math.floor(v) - 25569) * 86400000));
      return iso(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate());
    }
    var s = String(v).trim(), m;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) return iso(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-\/. ]+([A-Za-z]{3,9})\.?[-\/. ,]+(\d{2,4})/))) {
      var mo = MON[m[2].toLowerCase().slice(0, 3)]; if (!mo) return '';
      var y = +m[3]; if (y < 100) y += 2000; return iso(y, mo, +m[1]);
    }
    if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/))) {
      var a = +m[1], b = +m[2], yy = +m[3]; if (yy < 100) yy += 2000;
      var d = monthFirst ? b : a, mm = monthFirst ? a : b;
      if (mm > 12 && d <= 12) { var t = d; d = mm; mm = t; }
      if (mm < 1 || mm > 12 || d < 1 || d > 31) return '';
      return iso(yy, mm, d);
    }
    return '';
  }
  /* a text date column is month-first only when some value can only be read that way (05/25/2026) */
  function monthFirstColumn(vals) {
    var mf = false, df = false;
    vals.forEach(function (v) {
      var m = typeof v === 'string' && v.trim().match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.]\d{2,4}/);
      if (!m) return; if (+m[1] > 12) df = true; if (+m[2] > 12) mf = true;
    });
    return mf && !df;
  }

  function text(v) { return v == null ? '' : String(v instanceof Date ? '' : v).replace(/\s+/g, ' ').trim(); }

  /* rows below the header -> records; rows with no name are skipped */
  function records(rows, headerRow, map) {
    var col = {}; map.forEach(function (f, c) { if (f && col[f] === undefined) col[f] = c; });
    var body = rows.slice(headerRow + 1);
    var mfOn = col.signOn !== undefined && monthFirstColumn(body.map(function (r) { return r[col.signOn]; }));
    var mfOff = col.signOff !== undefined && monthFirstColumn(body.map(function (r) { return r[col.signOff]; }));
    var out = [];
    body.forEach(function (r, i) {
      function g(f) { return col[f] === undefined ? '' : r[col[f]]; }
      var sur = text(g('surname')), giv = text(g('given')), full = text(g('name'));
      var name = sur && giv ? sur + ', ' + giv : full || sur;
      if (!name || !/[A-Za-zÀ-ÿ]{2}/.test(name)) return;
      var emp = text(g('empNo')).replace(/\.0+$/, '');
      out.push({
        row: headerRow + 2 + i, empNo: emp, name: N.display(name),
        position: text(g('position')), department: text(g('department')),
        signOn: dateOf(g('signOn'), mfOn), signOff: dateOf(g('signOff'), mfOff),
        cabin: text(g('cabin')).replace(/\.0+$/, ''), nationality: text(g('nationality'))
      });
    });
    return out;
  }

  /* department / position values with counts, for the "my crew" filter */
  function values(recs, f) {
    var m = {}; recs.forEach(function (r) { var v = r[f] || '(blank)'; m[v] = (m[v] || 0) + 1; });
    return Object.keys(m).sort().map(function (v) { return { value: v, n: m[v] }; });
  }
  /* an empty list means "all" */
  function inFilter(rec, filter) {
    filter = filter || {};
    var d = filter.departments || [], p = filter.positions || [];
    return (!d.length || d.indexOf(rec.department || '(blank)') >= 0) && (!p.length || p.indexOf(rec.position || '(blank)') >= 0);
  }

  var TRACKED = ['name', 'position', 'department', 'signOn', 'signOff', 'cabin', 'nationality', 'empNo'];

  /* crew: {id: person}. Returns the review: added, gone, changed, dups (possible renames or new numbers), same */
  function diff(crew, recs) {
    var people = Object.keys(crew).map(function (id) { return crew[id]; }).filter(function (p) { return p.fromList; });
    var byEmp = {}, byKey = {}, seen = {};
    people.forEach(function (p) { if (p.empNo) byEmp[p.empNo] = p; (byKey[N.key(p.name)] = byKey[N.key(p.name)] || []).push(p); });
    var out = { added: [], gone: [], changed: [], dups: [], same: 0 };
    recs.forEach(function (rec, i) {
      var p = null;
      if (rec.empNo && byEmp[rec.empNo]) p = byEmp[rec.empNo];
      else {
        /* by name only when the number cannot tell (one side has none) */
        var ks = (byKey[N.key(rec.name)] || []).filter(function (q) { return !seen[q.id] && (!q.empNo || !rec.empNo); });
        if (ks.length === 1) p = ks[0];
      }
      if (p && !seen[p.id]) {
        seen[p.id] = 1;
        var fields = [];
        /* fields edited by hand on the crew card are kept */
        TRACKED.forEach(function (f) { if (p.own && p.own[f]) return; if ((rec[f] || '') !== (p[f] || '') && !(f === 'empNo' && !rec.empNo)) fields.push({ f: f, from: p[f] || '', to: rec[f] || '' }); });
        if (!p.active) fields.push({ f: 'active', from: 'left', to: 'back on the list' });
        if (fields.length) out.changed.push({ id: p.id, i: i, fields: fields }); else out.same++;
        return;
      }
      out.added.push(i);
    });
    people.forEach(function (p) { if (!seen[p.id] && p.active) out.gone.push(p.id); });
    /* a joiner who looks like a leaver is maybe the same person renamed or renumbered: ask, never guess */
    out.added = out.added.filter(function (i) {
      var rec = recs[i], best = null;
      out.gone.forEach(function (id) {
        var s = N.similarity(rec.name, crew[id].name);
        if (s >= 0.75 && (!best || s > best.score)) best = { i: i, id: id, score: s };
      });
      if (best && !out.dups.some(function (x) { return x.id === best.id; })) { out.dups.push(best); return false; }
      return true;
    });
    out.gone = out.gone.filter(function (id) { return !out.dups.some(function (x) { return x.id === id; }); });
    return out;
  }

  /* decisions: { dupKey: 'same' | 'new' } with dupKey = i + ':' + id. Returns the new crew object. */
  function apply(crew, recs, d, decisions, now, newId) {
    var out = {}; Object.keys(crew).forEach(function (id) { out[id] = Object.assign({}, crew[id]); });
    function put(p, rec) {
      TRACKED.forEach(function (f) { if (p.own && p.own[f]) return; if (f !== 'empNo' || rec.empNo) p[f] = rec[f] || ''; });
      p.fromList = true; p.active = true; p.listRow = rec.row; delete p.goneAt;
    }
    d.changed.forEach(function (c) { put(out[c.id], recs[c.i]); });
    var added = d.added.slice(), gone = d.gone.slice();
    d.dups.forEach(function (x) {
      if ((decisions || {})[x.i + ':' + x.id] === 'same') {
        var p = out[x.id], oldKey = N.key(p.name);
        put(p, recs[x.i]);
        if (oldKey !== N.key(p.name)) p.aliases = (p.aliases || []).concat([oldKey]).filter(function (k, j, a) { return a.indexOf(k) === j; });
      } else { added.push(x.i); gone.push(x.id); }
    });
    added.forEach(function (i) {
      var id = newId();
      out[id] = { id: id, notes: '', daysOff: [], aliases: [], addedAt: now };
      put(out[id], recs[i]);
    });
    gone.forEach(function (id) { out[id].active = false; out[id].goneAt = now; });
    return out;
  }

  var api = { FIELDS: FIELDS, BY: BY, hnorm: hnorm, fieldOf: fieldOf, detect: detect, learn: learn, records: records, dateOf: dateOf, values: values, inFilter: inFilter, diff: diff, apply: apply };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.master = api; }
})(typeof window !== 'undefined' ? window : this);
