/* The Scheduler's data and the checks that run on every edit.
 *
 * State (saved whole in IndexedDB, and as a JSON backup):
 *   crew     {id: {id, empNo, name, position, department, signOn, signOff, cabin, nationality,
 *                  fromList, active, notes, daysOff:[iso], aliases:[name key], dinner?: bool}}
 *   duties   {id: {id, name, sheet, ranges: {sea: [[s,e]..], port: [[s,e]..]}, target: {sea, port}, order, half}}
 *   days     {iso: {iso, kind: 'sea'|'port', port, assigns: [{id, crew, duty, ranges, lead, note}], dinner: {crewId: bool}, overrides: []}}
 *   settings rest rule numbers, dinner hours, view hours, snap
 *   master   column mapping learned from the master list, the "my crew" filter, the last import
 * Times are minutes of the day; rest checks use absolute minutes (day number * 1440 + minutes).
 */
(function (root) {
  'use strict';
  var RS = root.RS || {};
  var T = RS.time || require('./time.js'), REST = RS.rest || require('./rest.js'), N = RS.names || require('./names.js');

  var VERSION = 1;

  function rid(p) { return (p || 'x') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function R(text) { return T.parseRanges(text); }

  /* Duties as written on board (Dec 2026 schedules). The MDR times are a starting point to edit in Templates;
     the WFM ones are taken from the real headers. A duty with no times for a kind of day does not run then. */
  function defaultDuties() {
    var list = [
      ['BREAKFAST MDR OPENING', 'MDR', '06:30-10:30', '05:30-09:30'],
      ['BREAKFAST MDR', 'MDR', '07:00-11:00', '06:30-09:30'],
      ['LUNCH MDR', 'MDR', '11:30-14:30', '11:30-14:00'],
      ['BREAKFAST HC ON DUTY', 'WFM', '05:30-11:30', '05:30-11:30'],
      ['TEA TIME HC ON DUTY', 'WFM', '06:30-11:00 & 15:00-16:00', '06:30-11:00 & 15:00-16:00'],
      ['LUNCH W.F.M', 'WFM', '09:30-11:00 & 11:30-16:00', '09:30-11:00 & 11:30-16:00'],
      ['HC SERVICE', 'WFM', '11:30-13:30', '11:30-13:30'],
      ['QUARANTINE TEAM', 'WFM', '06:00-09:00 & 11:30-14:00', '06:00-09:00 & 11:30-14:00'],
      ['SHORESIDE WATER STATION', 'WFM', '', '12:00-14:30'],
      ['BELLBOX PANTRY WITH 1/2 BREAK', 'WFM', '09:00-15:00', '06:00-12:00']
    ];
    var out = {};
    list.forEach(function (d, i) {
      var id = 'd' + (i + 1);
      out[id] = { id: id, name: d[0], sheet: d[1], ranges: { sea: R(d[2]), port: R(d[3]) }, target: { sea: 0, port: 0 }, order: i, half: 0 };
    });
    return out;
  }
  function defaultSettings() {
    return {
      rest: { minRest: 60, daily: 600, weekly: 4620, longPart: 360, maxWork: 840 },
      dinner: { on: true, from: 16 * 60 + 40, to: 23 * 60 },
      view: { from: 5 * 60, to: 23 * 60 + 30 },
      snap: 15,
      sheets: { MDR: 'MAIN DINING ROOM', WFM: 'W.F.M / HORIZON COURT' }
    };
  }
  function empty() {
    return { version: VERSION, crew: {}, duties: defaultDuties(), days: {}, settings: defaultSettings(), master: { learned: {}, filter: { departments: [], positions: [] }, last: null }, log: [] };
  }
  /* older saves get whatever was added since */
  function upgrade(S) {
    var e = empty();
    Object.keys(e).forEach(function (k) { if (S[k] === undefined) S[k] = e[k]; });
    Object.keys(e.settings).forEach(function (k) { if (S.settings[k] === undefined) S.settings[k] = e.settings[k]; });
    S.version = VERSION;
    return S;
  }

  /* ---- reading the state ---- */
  function dutyList(S) { return Object.keys(S.duties).map(function (k) { return S.duties[k]; }).sort(function (a, b) { return a.order - b.order; }); }
  function dutyRanges(S, dutyId, kind) { var d = S.duties[dutyId]; return d ? (d.ranges[kind] || []) : []; }
  function crewList(S, all) {
    return Object.keys(S.crew).map(function (k) { return S.crew[k]; }).filter(function (p) { return all || p.active !== false; })
      .sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  function sameRanges(a, b) { return JSON.stringify(a || []) === JSON.stringify(b || []); }

  function worksDinner(S, crewId, iso) {
    var day = S.days[iso], p = S.crew[crewId];
    if (!day || !p || !S.settings.dinner.on) return false;
    if (!available(S, p, iso).ok) return false;
    if (day.dinner && day.dinner[crewId] !== undefined) return !!day.dinner[crewId];
    return p.dinner !== false;
  }
  function available(S, p, iso) {
    if (!p) return { ok: false, why: 'unknown' };
    if (p.active === false && p.fromList) return { ok: false, why: 'left' };
    if (p.signOn && iso < p.signOn) return { ok: false, why: 'notyet' };
    if (p.signOff && iso > p.signOff) return { ok: false, why: 'signedoff' };
    if ((p.daysOff || []).indexOf(iso) >= 0) return { ok: false, why: 'dayoff' };
    return { ok: true };
  }

  /* one person's work as absolute minutes, from the planned days in [d0, d1] (day numbers), dinner included */
  function workOf(S, crewId, d0, d1) {
    var out = [];
    for (var dn = d0; dn <= d1; dn++) {
      var iso = T.isoOf(dn), day = S.days[iso];
      if (!day) continue;
      day.assigns.forEach(function (a) { if (a.crew === crewId) a.ranges.forEach(function (r) { out.push({ a: dn * 1440 + r[0], b: dn * 1440 + r[1], what: S.duties[a.duty] ? S.duties[a.duty].name : 'duty', assign: a.id, iso: iso }); }); });
      if (worksDinner(S, crewId, iso)) out.push({ a: dn * 1440 + S.settings.dinner.from, b: dn * 1440 + S.settings.dinner.to, what: 'Dinner', dinner: true, iso: iso });
    }
    return out;
  }

  function when(abs) { var dn = Math.floor(abs / 1440); return T.dateText(T.isoOf(dn)) + ' ' + T.fmt(abs - dn * 1440); }

  /* ---- hard rules for one day: rest (MLC), availability, two places at once ---- */
  function checkDay(S, iso) {
    var day = S.days[iso], out = [];
    if (!day) return out;
    var dn = T.dayNum(iso), lo = dn * 1440, hi = lo + 1440;
    var people = {};
    day.assigns.forEach(function (a) { (people[a.crew] = people[a.crew] || []).push(a); });
    Object.keys(people).forEach(function (cid) {
      var p = S.crew[cid], name = p ? p.name : '(unknown person)';
      var av = available(S, p, iso);
      if (!av.ok) {
        var txt = { unknown: 'is not in the crew list', left: 'is no longer on the master list', notyet: 'is not on board yet (signs on ' + (p && p.signOn ? T.dateText(p.signOn) : '') + ')', signedoff: 'has signed off (' + (p && p.signOff ? T.dateText(p.signOff) : '') + ')', dayoff: 'has a day off' }[av.why];
        out.push({ rule: av.why, sev: 'hard', crew: cid, text: name + ' ' + txt + '.', assign: people[cid][0].id });
      }
      /* two places at once, dinner included */
      var iv = workOf(S, cid, dn, dn).sort(function (x, y) { return x.a - y.a; });
      for (var i = 0; i < iv.length; i++) for (var j = i + 1; j < iv.length; j++) {
        if (iv[j].a >= iv[i].b) break;
        if (iv[i].assign && iv[i].assign === iv[j].assign) continue;
        out.push({ rule: 'clash', sev: 'hard', crew: cid, assign: iv[j].assign || iv[i].assign, from: iv[j].a, to: Math.min(iv[i].b, iv[j].b),
          text: name + ' is in two places at once: ' + iv[i].what + ' and ' + iv[j].what + ' ' + T.fmt(iv[j].a) + '-' + T.fmt(Math.min(iv[i].b, iv[j].b)) + '.' });
      }
      /* rest: the week before and after gives the rolling windows their context */
      var work = workOf(S, cid, dn - 7, dn + 7).map(function (x) { return [x.a, x.b]; });
      var res = REST.check(work, (dn - 7) * 1440, (dn + 8) * 1440, S.settings.rest, [lo, hi]);
      var r = S.settings.rest;
      res.problems.forEach(function (q) {
        var t;
        if (q.rule === 'rest24') t = name + ': only ' + T.hoursText(q.value) + ' rest in the 24 h from ' + when(q.from) + ' (MLC needs ' + T.hoursText(r.daily) + ').';
        else if (q.rule === 'split') t = name + ': rest in the 24 h from ' + when(q.from) + ' is ' + (q.longest < r.longPart ? 'in pieces under ' + T.hoursText(r.longPart) : 'split into ' + q.parts + ' periods') + ' (MLC: at most 2 periods, one of at least ' + T.hoursText(r.longPart) + ').';
        else if (q.rule === 'rest7d') t = name + ': only ' + T.hoursText(q.value) + ' rest in the 7 days from ' + when(q.from) + ' (MLC needs ' + T.hoursText(r.weekly) + ').';
        else t = name + ': ' + T.hoursText(q.value) + ' of work without rest, ' + when(q.from) + ' to ' + when(q.to) + ' (MLC: at most ' + T.hoursText(r.maxWork) + ').';
        out.push({ rule: q.rule, sev: 'hard', crew: cid, from: q.from, to: q.to, value: q.value, text: t });
      });
      /* not a rule break, but the week being planned should know */
      if (p && p.signOff && p.signOff >= iso && p.signOff <= T.addDays(iso, 6)) out.push({ rule: 'leaving', sev: 'note', crew: cid, text: name + ' signs off on ' + T.dateText(p.signOff) + '.' });
    });
    return out;
  }
  var RULE_NAMES = { rest24: '10 h rest in 24 h', split: 'Rest in 2 periods', rest7d: '77 h rest in 7 days', gap14: 'Max 14 h without rest',
    clash: 'Two places at once', dayoff: 'Day off', notyet: 'Not on board yet', signedoff: 'Signed off', left: 'Left the list', unknown: 'Unknown person', leaving: 'Signs off soon' };

  /* headcount per duty per slot, with the target inside the duty's own hours */
  function coverage(S, iso, slot) {
    var day = S.days[iso]; slot = slot || 30;
    var v = S.settings.view, out = {};
    if (!day) return out;
    dutyList(S).forEach(function (d) {
      var dr = d.ranges[day.kind] || [], used = day.assigns.some(function (a) { return a.duty === d.id; });
      if (!dr.length && !used) return;
      var tgt = (d.target && d.target[day.kind]) || 0, slots = [];
      for (var t = v.from; t < v.to; t += slot) {
        var mid = t + slot / 2, n = 0;
        day.assigns.forEach(function (a) { if (a.duty === d.id && a.ranges.some(function (r) { return r[0] <= mid && r[1] > mid; })) n++; });
        var inHours = dr.some(function (r) { return r[0] <= mid && r[1] > mid; });
        slots.push({ t: t, n: n, target: inHours ? tgt : 0 });
      }
      out[d.id] = slots;
    });
    return out;
  }

  /* ---- making a day ---- */
  function addAssign(S, iso, crewId, dutyId, ranges) {
    var day = S.days[iso];
    var a = { id: rid('a'), crew: crewId, duty: dutyId, ranges: (ranges || dutyRanges(S, dutyId, day.kind)).map(function (r) { return r.slice(); }), lead: false, note: '' };
    day.assigns.push(a);
    return a;
  }
  /* a new day from the templates, with the team of another day when asked. Times follow the new day's
     kind unless someone had personal hours. Returns who could not be carried over and why. */
  function newDay(S, iso, kind, port, fromIso) {
    S.days[iso] = { iso: iso, kind: kind, port: port || '', assigns: [], dinner: {}, overrides: [] };
    var skipped = [], src = fromIso && S.days[fromIso];
    if (src) {
      src.assigns.forEach(function (a) {
        var p = S.crew[a.crew], av = available(S, p, iso);
        if (!av.ok) { skipped.push({ crew: a.crew, why: av.why }); return; }
        if (!S.duties[a.duty]) return;
        var own = !sameRanges(a.ranges, dutyRanges(S, a.duty, src.kind));
        if (!own && !dutyRanges(S, a.duty, kind).length) { skipped.push({ crew: a.crew, why: 'duty not on this day' }); return; }
        var n = addAssign(S, iso, a.crew, a.duty, own ? a.ranges : null);
        n.lead = a.lead; n.note = a.note;
      });
      Object.keys(src.dinner || {}).forEach(function (k) { S.days[iso].dinner[k] = src.dinner[k]; });
    }
    return skipped;
  }

  /* ---- importing an existing schedule (read by Crew Assigner's parser) into a day ---- */
  function sheetLabel(name) { return /w\.?f\.?m|buffet|horizon|\bhc\b/i.test(name) ? 'WFM' : 'MDR'; }
  function kindOf(sea) { return /port|tender/i.test(sea || '') ? 'port' : /sea/i.test(sea || '') ? 'sea' : ''; }
  function isoOfDate(d) { if (!d) return ''; d = new Date(d); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  /* returns a plan the manager reviews before anything changes: the day, new duties, and names to confirm */
  function planImport(S, res, opts) {
    opts = opts || {};
    var iso = opts.iso || isoOfDate(res.meta && res.meta.date) || T.today();
    var kind = opts.kind || kindOf(res.meta && res.meta.sea) || 'sea';
    var people = crewList(S, true).map(function (p) { return { id: p.id, name: p.name, aliases: p.aliases }; });
    var dutyByKey = {}; dutyList(S).forEach(function (d) { dutyByKey[d.sheet + '|' + N.key(d.name)] = d.id; });
    var groups = [], newDuties = [], names = {};
    res.blocks.forEach(function (b) {
      var text = [b.title].concat(b.subs || [], b.timeFrom ? [b.timeFrom] : []).join(' ');
      var ranges = T.parseRanges(text, kind), name = T.stripTimes(b.title) || b.title, sheet = sheetLabel(b.sheet);
      /* a header that does not name sea and port days holds for both */
      var both = { sea: T.parseRanges(text, 'sea'), port: T.parseRanges(text, 'port') };
      var k = sheet + '|' + N.key(name), dutyId = dutyByKey[k];
      if (!dutyId) {
        var nd = newDuties.filter(function (x) { return x.key === k; })[0];
        if (!nd) { nd = { key: k, id: rid('d'), name: name.toUpperCase() === name ? name : name.toUpperCase(), sheet: sheet, ranges: ranges, both: both }; newDuties.push(nd); }
        dutyId = nd.id;
      }
      var g = { dutyId: dutyId, title: b.title, ranges: ranges, entries: [] };
      res.entries.filter(function (e) { return e.blockKey === b.key; }).forEach(function (e) {
        var hours = e.hours ? T.parseRanges(e.hours, kind) : [];
        var m = N.match(e.name, people);
        names[e.name] = names[e.name] || { name: e.name, match: m, where: [] };
        names[e.name].where.push(b.title);
        g.entries.push({ name: e.name, lead: !!e.lead, ranges: hours.length ? hours : ranges, note: [e.note].concat(e.tags || []).filter(Boolean).join(' · ') });
      });
      groups.push(g);
    });
    return { iso: iso, kind: kind, port: (res.meta && res.meta.port) || '', groups: groups, newDuties: newDuties, names: names };
  }
  /* decide: {scheduleName: crewId | 'new' | 'skip'} for every name that was not an exact or alias match */
  function applyImport(S, plan, decide) {
    /* new duties go in the file's order: right after the duty listed before them there */
    var prev = -1;
    plan.groups.forEach(function (g, i) {
      var nd = plan.newDuties.filter(function (x) { return x.id === g.dutyId; })[0];
      if (nd && !S.duties[nd.id]) S.duties[nd.id] = { id: nd.id, name: nd.name, sheet: nd.sheet, ranges: { sea: nd.both.sea, port: nd.both.port }, target: { sea: 0, port: 0 }, order: prev + (i + 1) / 1000, half: 0 };
      if (S.duties[g.dutyId]) prev = S.duties[g.dutyId].order;
    });
    dutyList(S).forEach(function (d, k) { d.order = k; });
    plan.groups.forEach(function (g) { var d = S.duties[g.dutyId]; if (d && !d.ranges[plan.kind].length && g.ranges.length) d.ranges[plan.kind] = g.ranges; });
    var idOf = {};
    Object.keys(plan.names).forEach(function (nm) {
      var x = plan.names[nm], m = x.match, pick = (decide || {})[nm];
      if (m.how === 'exact' || m.how === 'alias') { idOf[nm] = m.id; return; }
      if (!pick || pick === 'skip') return;
      if (pick === 'new') { var id = rid('c'); S.crew[id] = { id: id, name: N.display(nm), fromList: false, active: true, notes: '', daysOff: [], aliases: [] }; idOf[nm] = id; return; }
      idOf[nm] = pick;
      var p = S.crew[pick], k = N.key(nm);
      if (p && N.key(p.name) !== k && (p.aliases || []).indexOf(k) < 0) p.aliases = (p.aliases || []).concat([k]);
    });
    S.days[plan.iso] = { iso: plan.iso, kind: plan.kind, port: plan.port, assigns: [], dinner: {}, overrides: [] };
    var seen = {};
    plan.groups.forEach(function (g) {
      g.entries.forEach(function (e) {
        var cid = idOf[e.name]; if (!cid) return;
        var k = cid + '|' + g.dutyId; if (seen[k]) return; seen[k] = 1;   /* the same name listed twice under one duty */
        var a = addAssign(S, plan.iso, cid, g.dutyId, e.ranges.length ? e.ranges : null);
        a.lead = e.lead; a.note = e.note;
      });
    });
    return S.days[plan.iso];
  }

  var api = { VERSION: VERSION, rid: rid, empty: empty, upgrade: upgrade, defaultDuties: defaultDuties, dutyList: dutyList, dutyRanges: dutyRanges, crewList: crewList,
    sameRanges: sameRanges, worksDinner: worksDinner, available: available, workOf: workOf, checkDay: checkDay, RULE_NAMES: RULE_NAMES, coverage: coverage,
    addAssign: addAssign, newDay: newDay, planImport: planImport, applyImport: applyImport, sheetLabel: sheetLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.model = api; }
})(typeof window !== 'undefined' ? window : this);
