/* The Scheduler's data and the checks that run on every edit.
 *
 * State (saved whole in IndexedDB, and as a JSON backup):
 *   crew     {id: {id, empNo, name, position, department, signOn, signOff, cabin, nationality,
 *                  fromList, active, notes, daysOff:[iso], aliases:[name key], dinner?: bool}}
 *   duties   {id: {id, name, sheet, ranges: {sea|port|turn: [[s,e]..]}, on: {sea|port|turn: bool}, target: {sea, port, turn}, order, half}}
 *   days     {iso: {iso, kind: 'sea'|'port'|'turn', port, assigns: [{id, crew, duty, ranges, lead, note}], dinner: {crewId: bool}, dinnerHours?: {crewId: [from, to]}, overrides: []}}
 *   skills   [{id, name, group}] the skills offered on the crew card; a person's are crew[id].skills: [skill id]
 *   stations [{id, label, tables, tint}] the MDR station chart as printed (ST # | tables | two names)
 *   day.stations {dutyId: {stationId: {closed, crew: [crewId|null, crewId|null]}}} for duties marked "stations"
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
  /* kinds of day. A turnaround day is a port day where guests leave and new ones board. */
  var KINDS = ['sea', 'port', 'turn'];
  var KIND_NAME = { sea: 'Sea day', port: 'Port day', turn: 'Turnaround day' };
  /* the pages of the printout: the main dining room, the buffet (W.F.M / Horizon Court), and everything else */
  var SHEETS = ['MDR', 'WFM', 'Others', 'InCharge'];   /* InCharge: the duties of the crew in charge of a venue */
  var WFM_RE = /w\.?\s?f\.?\s?m|buffet|horizon|\bhc\b/i;
  function isWfm(name) { return WFM_RE.test(name || ''); }
  /* waiter or junior waiter, from the position as the crew list writes it ("WTR", "JWTR", "Jr. Waiter") */
  function roleOf(pos) {
    var s = String(pos || '').trim().toLowerCase();
    if (!s) return '';
    if (/^j\.?\s?wtr$/.test(s) || (/\b(jr|jnr|junior|asst|assistant)\b/.test(s) && /wait|wtr/.test(s))) return 'junior';
    if (/^wtr$/.test(s) || /^(senior |sr\.? )?wait(er|ress|staff)$/.test(s)) return 'waiter';
    return '';
  }
  function onFrom(rs) { var o = {}; KINDS.forEach(function (k) { o[k] = !!(rs[k] || []).length; }); return o; }
  /* the hours a duty runs on a kind of day: none when it is not ticked for that kind */
  function hours(d, kind) { if (!d) return []; if (d.on && d.on[kind] === false) return []; return (d.ranges && d.ranges[kind]) || []; }
  function newDuty(id, name, sheet, order) { return { id: id, name: name, sheet: sheet, ranges: { sea: [], port: [], turn: [] }, on: { sea: true, port: true, turn: true }, target: { sea: 0, port: 0, turn: 0 }, order: order, half: 0 }; }
  var IC_DUTY = ['CREW IN CHARGE ON DUTY', 'InCharge', '06:30-10:30 & 11:30-14:30', '06:30-10:30 & 11:30-14:30'];
  function isInChargeDuty(S, dutyId) { return !!(S.duties[dutyId] && S.duties[dutyId].sheet === 'InCharge'); }
  function defaultDuties() {
    var list = [
      ['BREAKFAST MDR OPENING', 'MDR', '06:30-10:30', '05:30-09:30'],
      ['BREAKFAST MDR', 'MDR', '07:00-11:00', '06:30-09:30'],
      ['LUNCH MDR', 'MDR', '11:30-14:30', '11:30-14:00'],
      ['BREAKFAST HC ON DUTY', 'WFM', '05:30-11:30', '05:30-11:30'],
      ['TEA TIME HC ON DUTY', 'WFM', '06:30-11:00 & 15:00-16:00', '06:30-11:00 & 15:00-16:00'],
      ['LUNCH W.F.M', 'WFM', '09:30-11:00 & 11:30-16:00', '09:30-11:00 & 11:30-16:00'],
      ['HC SERVICE', 'WFM', '11:30-13:30', '11:30-13:30'],
      ['QUARANTINE TEAM', 'Others', '06:00-09:00 & 11:30-14:00', '06:00-09:00 & 11:30-14:00'],
      ['SHORESIDE WATER STATION', 'Others', '', '12:00-14:30'],
      ['BELLBOX PANTRY WITH 1/2 BREAK', 'Others', '09:00-15:00', '06:00-12:00'],
      IC_DUTY
    ];
    var out = {};
    list.forEach(function (d, i) {
      var id = 'd' + (i + 1);
      var rs = { sea: R(d[2]), port: R(d[3]), turn: R(d[3]) };
      out[id] = { id: id, name: d[0], sheet: d[1], ranges: rs, on: onFrom(rs), target: { sea: 0, port: 0, turn: 0 }, order: i, half: 0, stations: d[0] === 'BREAKFAST MDR' || d[0] === 'LUNCH MDR' };
    });
    return out;
  }
  /* the MDR breakfast station chart as on board (Dec 2026): ST #, its tables, then two names a row */
  var BLUE = 'DEEBF7', YELLOW = 'FFFFCC';
  function defaultStations() {
    return [['1', '3 - 4 - 5 - 6 - 7'], ['2', '8 - 9 - 10 - 11 - 12 - 13 - 14'], ['3', '15 - 16 - 17 - 18 - 19 - 20 - 21 - 22', BLUE], ['4', '23 - 24 - 25 - 26 - 28 - 29 - 30 - 31', BLUE],
      ['5', '27 - 32 - 33', BLUE], ['6', '34 - 35 - 36 - 38 - 39', BLUE], ['7/8', '40 - 41 - 42 - 43 - 44'], ['9', '45 - 46 - 47 - 48 - 49'], ['10', '50 - 51 - 52 - 53 - 54 - 55 - 56'],
      ['11', '57 - 58 - 59 - 60 - 61 - 62 - 63 - 64'], ['12', '65 - 66 - 67 - 69 - 71'], ['14/15', '72 - 73 - 74 - 75 - 76 - 77'], ['15', '78 - 79 - 80 - 81 - 82'], ['16', '84 - 85 - 93'],
      ['16/18', '85 - 93 - 86 - 87 - 88 - 89 - 90'], ['19/21', '101 - 102 - 103 - 104 - 105'], ['20', '94 - 95 - 96 - 97 - 98 - 99 - 100'], ['21', '96 - 97 - 98 - 99 - 100'],
      ['22', '112 - 113 - 114'], ['22/23', '112 - 113 - 114 - 109 - 110'], ['24', '115 - 116 - 117 - 118 - 120'], ['25', '121 - 122 - 123 - 124'], ['26', '125 - 126 - 127'],
      ['27', '128 - 129 - 130 - 106'], ['28', '106 - 107 - 108'], ['29', '131 - 132 - 133 - 134 - 108'], ['30', '135 - 136 - 137'], ['31', '138 - 139 - 140 - 141'],
      ['23/19', 'STNB // Station', YELLOW], ['PASTRY', '', YELLOW], ['TOAST', '', YELLOW], ['STBY / SET-UP DR @ 8am', '', YELLOW], ['HOST', '', YELLOW], ['STBY / SET-UP', '', YELLOW]
    ].map(function (x, i) { return { id: 's' + (i + 1), label: x[0], tables: x[1], tint: x[2] || '' }; });
  }
  /* skills to tick on the crew card; Templates → Skills edits the list */
  function defaultSkills() {
    var g = {
      'Guest service': ['Welcoming', 'Greeter', 'Smiley', 'Warm & friendly', 'Attentive', 'Remembers guests', 'Personal touch', 'Great with families & kids', 'Handles complaints well', 'Polished / formal service'],
      'Sales': ['Upseller', 'Wine upseller', 'Beverage upseller', 'Promotes specialty dining', 'Recommends with confidence'],
      'Pace & teamwork': ['Fast', 'Efficient', 'Calm under pressure', 'Multitasker', 'Organized', 'Team player', 'Reliable', 'Flexible', 'Eye for detail'],
      'Know-how': ['Knowledgeable', 'Menu expert', 'Wine knowledge', 'Allergen aware', 'Knows the ship & ports'],
      'Leadership': ['Natural leader', 'Trainer / mentor', 'Problem solver', 'Good communicator'],
      'Languages': ['English', 'Spanish', 'Italian', 'German', 'French', 'Portuguese', 'Chinese (Mandarin)', 'Japanese', 'Hindi', 'Tagalog']
    };
    var out = [], n = 0;
    Object.keys(g).forEach(function (grp) { g[grp].forEach(function (name) { n++; out.push({ id: 'p' + n, name: name, group: grp }); }); });
    return out;
  }
  var SKILL_GROUPS = ['Guest service', 'Sales', 'Pace & teamwork', 'Know-how', 'Leadership', 'Languages'];
  /* the first presets (Dec 2026), replaced by the ones above: dropped from the list unless someone has them */
  var OLD_PRESETS = ['Waiter (table service)', 'Assistant waiter', 'Head waiter / section lead', 'Host / hostess', 'Wine service / sommelier', 'Bar service', 'Buffet service', 'Room service', 'Banquets & special events', 'Fine dining / specialty restaurant',
    'Pastry', 'Toast', 'Eggs / omelette station', 'Coffee & tea', 'Juice bar', 'Carving station', 'Set-up / stand-by', 'Pantry', 'Bell box pantry', 'Galley runner', 'Water station (shoreside)',
    'Food safety / hygiene certificate', 'Allergen handling', 'Quarantine / outbreak team', 'First aid', 'Crowd management', 'Fire team / emergency duty',
    'Trainer / mentor', 'Opening team', 'Closing team', 'Can lead a group', 'Cash / POS handling'];
  function upgradeSkills(S) {
    if (S.skillsV === 2) return;
    var used = {}; Object.keys(S.crew || {}).forEach(function (c) { (S.crew[c].skills || []).forEach(function (k) { used[k] = 1; }); });
    var have = S.skills || [], byName = {}; have.forEach(function (k) { byName[k.name.toLowerCase()] = k; });
    var list = defaultSkills().map(function (k) { var o = byName[k.name.toLowerCase()]; if (o) { o.group = k.group; o.keep = 1; return o; } return k; });
    /* someone's skills and skills added by hand stay, in their own group */
    have.forEach(function (k) { if (k.keep) return; if (used[k.id] || OLD_PRESETS.indexOf(k.name) < 0) list.push({ id: k.id, name: k.name, group: SKILL_GROUPS.indexOf(k.group) >= 0 ? k.group : (k.group || 'Other') }); });
    list.forEach(function (k) { delete k.keep; });
    S.skills = list; S.skillsV = 2;
  }
  function skillName(S, id) { var k = (S.skills || []).filter(function (x) { return x.id === id; })[0]; return k ? k.name : ''; }
  /* a new skill (or the one of that name already in the list) */
  function addSkill(S, name, group) {
    name = String(name || '').replace(/\s+/g, ' ').trim(); if (!name) return null;
    var have = (S.skills || []).filter(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })[0];
    if (have) return have;
    var k = { id: rid('k'), name: name, group: group || 'Other' }, l = (S.skills || []).slice(), at = -1;
    /* at the end of its group, so the list stays in groups */
    l.forEach(function (x, i) { if (x.group === k.group) at = i; });
    l.splice(at < 0 ? l.length : at + 1, 0, k);
    S.skills = l;
    return k;
  }
  /* a skill taken out of the list is taken off everyone */
  function removeSkill(S, id) {
    S.skills = (S.skills || []).filter(function (x) { return x.id !== id; });
    var n = 0;
    Object.keys(S.crew).forEach(function (c) { var p = S.crew[c]; if (p.skills && p.skills.indexOf(id) >= 0) { p.skills = p.skills.filter(function (x) { return x !== id; }); n++; } });
    return n;
  }
  function defaultSettings() {
    return {
      rest: { minRest: 60, daily: 600, weekly: 4620, longPart: 360, maxWork: 840 },
      dinner: { on: true, from: 16 * 60 + 40, to: 23 * 60 },
      view: { from: 5 * 60, to: 23 * 60 + 30 },
      snap: 15,
      listPos: '',
      sheets: { MDR: 'MAIN DINING ROOM', WFM: 'W.F.M / HORIZON COURT', Others: 'OTHER DUTIES', InCharge: 'CREW IN CHARGE' }
    };
  }
  function empty() {
    return { version: VERSION, crew: {}, duties: defaultDuties(), stations: defaultStations(), skills: defaultSkills(), skillsV: 2, days: {}, settings: defaultSettings(), master: { learned: {}, filter: { departments: [], positions: [] }, last: null }, legacy: { map: [] }, log: [] };
  }
  /* older saves get whatever was added since */
  function upgrade(S) {
    upgradeSkills(S);
    var e = empty();
    Object.keys(e).forEach(function (k) { if (S[k] === undefined) S[k] = e[k]; });
    Object.keys(e.settings).forEach(function (k) { if (S.settings[k] === undefined) S.settings[k] = e.settings[k]; });
    /* saves from before the station chart: the breakfast duty of the MDR gets it, as in the defaults */
    var flagged = Object.keys(S.duties).some(function (k) { return S.duties[k].stations !== undefined; });
    if (!flagged) Object.keys(S.duties).forEach(function (k) { S.duties[k].stations = S.duties[k].name === 'BREAKFAST MDR'; });
    /* lunch in the MDR gets the station chart too (Dec 2026), once */
    if (!S.lunchStations) { Object.keys(S.duties).forEach(function (k) { if (S.duties[k].name === 'LUNCH MDR') S.duties[k].stations = true; }); S.lunchStations = 1; }
    /* saves from before v2 of the column learning kept every unknown heading as "not used", which hid
       sign-on and sign-off columns ("Date On", "Date Leave") the app now knows */
    if (S.master && !S.master.learnV) {
      var kept = {}, L0 = S.master.learned || {};
      Object.keys(L0).forEach(function (k) { if (L0[k] !== '') kept[k] = L0[k]; });
      S.master.learned = kept; S.master.learnV = 2;
    }
    /* turnaround days (Dec 2026): a duty gets the port day's hours for them, and ticks for the kinds it runs on */
    Object.keys(S.duties).forEach(function (k) {
      var d = S.duties[k];
      d.ranges = d.ranges || {}; d.target = d.target || {};
      KINDS.forEach(function (x) { if (!d.ranges[x]) d.ranges[x] = []; });
      if (d.ranges.turn === undefined || (!d.on && !d.ranges.turn.length)) d.ranges.turn = (d.ranges.port || []).map(function (r) { return r.slice(); });
      if (d.target.turn === undefined) d.target.turn = d.target.port || 0;
      if (!d.on) d.on = onFrom(d.ranges);
    });
    /* a board or dinner that ended at 00:00 was saved as ending before it starts: 00:00 is midnight */
    var V = S.settings.view, Dn = S.settings.dinner;
    if (V && V.to === 0) V.to = 1440;
    if (V && V.to - V.from < 180) { V.from = 5 * 60; V.to = 23 * 60 + 30; }
    if (Dn && Dn.to === 0) Dn.to = 1440;
    if (Dn && Dn.to <= Dn.from) { Dn.from = 16 * 60 + 40; Dn.to = 23 * 60; }
    /* a third page, Others (Dec 2026): what is not W.F.M related leaves the W.F.M page, once */
    if (!S.othersSheet) {
      S.settings.sheets = S.settings.sheets || {};
      if (!S.settings.sheets.Others) S.settings.sheets.Others = 'OTHER DUTIES';
      Object.keys(S.duties).forEach(function (k) { var d = S.duties[k]; if (d.sheet === 'WFM' && !isWfm(d.name)) d.sheet = 'Others'; });
      S.othersSheet = 1;
    }
    /* a fifth page, CREW IN CHARGE, with a duty to schedule the crew in charge when needed (Dec 2026) */
    if (!S.inChargeSheet) {
      S.settings.sheets = S.settings.sheets || {};
      if (!S.settings.sheets.InCharge) S.settings.sheets.InCharge = 'CREW IN CHARGE';
      if (!Object.keys(S.duties).some(function (k) { return S.duties[k].sheet === 'InCharge'; })) {
        var n = 1; while (S.duties['d' + n]) n++;
        var nd = newDuty('d' + n, IC_DUTY[0], 'InCharge', Object.keys(S.duties).length);
        nd.ranges = { sea: R(IC_DUTY[2]), port: R(IC_DUTY[3]), turn: R(IC_DUTY[3]) }; nd.on = onFrom(nd.ranges);
        S.duties[nd.id] = nd;
      }
      S.inChargeSheet = 1;
    }
    S.version = VERSION;
    return S;
  }

  /* ---- reading the state ---- */
  function dutyList(S) { return Object.keys(S.duties).map(function (k) { return S.duties[k]; }).sort(function (a, b) { return a.order - b.order; }); }
  function dutyRanges(S, dutyId, kind) { return hours(S.duties[dutyId], kind); }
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
  /* the dinner hours of one person on one day: their own when moved on the board, else the usual ones */
  function dinnerHours(S, crewId, iso) {
    var day = S.days[iso], own = day && day.dinnerHours && day.dinnerHours[crewId];
    return own ? own.slice() : [S.settings.dinner.from, S.settings.dinner.to];
  }
  function setDinnerHours(S, crewId, iso, h) {
    var day = S.days[iso]; if (!day) return;
    day.dinnerHours = day.dinnerHours || {};
    if (!h || (h[0] === S.settings.dinner.from && h[1] === S.settings.dinner.to)) delete day.dinnerHours[crewId];
    else day.dinnerHours[crewId] = [h[0], h[1]];
  }
  /* medical off: from the day it was ticked until a date and time ("2027-01-02T12:00"). Whole days before the
     last one are off; on the last day, duties that start before that time are not allowed. */
  function medUntil(p) {
    var m = p && p.medOff && String(p.medOff.until || '').match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/);
    return m ? { iso: m[1], min: m[2] ? +m[2] * 60 + +m[3] : 0, from: p.medOff.from || '' } : null;
  }
  function medicalOn(p, iso) { var u = medUntil(p); return !!u && iso >= u.from && (iso < u.iso || (iso === u.iso && u.min > 0)); }
  /* the minute of the day from which they may work again on that day (0: all day off before it, 1440: off all day) */
  function medicalFrom(p, iso) { var u = medUntil(p); if (!u || iso < u.from || iso > u.iso) return 0; return iso < u.iso ? 1440 : u.min; }
  function medicalText(p) { var u = medUntil(p); return u ? T.dateText(u.iso) + (u.min ? ' ' + T.fmt(u.min) : '') : ''; }
  function setMedical(S, crewId, on, until, fromIso) {
    var p = S.crew[crewId], out = { days: [] }; if (!p) return out;
    if (!on) { delete p.medOff; return out; }
    p.medOff = { until: until, from: fromIso || '' };
    Object.keys(S.days).forEach(function (iso) {
      var cut = medicalFrom(p, iso); if (!cut) return;
      var day = S.days[iso], n = day.assigns.length;
      day.assigns = day.assigns.filter(function (a) { return a.crew !== crewId || !a.ranges.some(function (r) { return r[0] < cut; }); });
      if (day.assigns.length < n) { out.days.push(iso); tidyStations(S, iso); }
    });
    out.days.sort();
    return out;
  }
  /* crew in charge of a venue: off this schedule from a day on (their duties from then on come off) */
  function setInCharge(S, crewId, on, venue, fromIso) {
    var p = S.crew[crewId], out = { days: [] }; if (!p) return out;
    p.inCharge = !!on; p.inChargeOf = on ? String(venue || '').trim() : (p.inChargeOf || '');
    /* ticked: their other duties from then on come off; unticked: their CREW IN CHARGE duties do */
    Object.keys(S.days).forEach(function (iso) {
      if (fromIso && iso < fromIso) return;
      var day = S.days[iso], n = day.assigns.length;
      day.assigns = day.assigns.filter(function (a) { return a.crew !== crewId || (on ? isInChargeDuty(S, a.duty) : !isInChargeDuty(S, a.duty)); });
      if (day.assigns.length < n) { out.days.push(iso); tidyStations(S, iso); }
    });
    return out;
  }
  function available(S, p, iso, dutyId) {
    if (!p) return { ok: false, why: 'unknown' };
    if (p.active === false && p.fromList) return { ok: false, why: 'left' };
    if (medicalFrom(p, iso) >= 1440) return { ok: false, why: 'medical' };
    /* crew in charge of a venue are not on this schedule */
    if (p.inCharge && !(dutyId && isInChargeDuty(S, dutyId))) return { ok: false, why: 'incharge' };
    /* and the CREW IN CHARGE page's duties are theirs only */
    if (!p.inCharge && dutyId && isInChargeDuty(S, dutyId)) return { ok: false, why: 'notincharge' };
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
      if (worksDinner(S, crewId, iso)) { var dh = dinnerHours(S, crewId, iso); out.push({ a: dn * 1440 + dh[0], b: dn * 1440 + dh[1], what: 'Dinner', dinner: true, iso: iso }); }
    }
    return out;
  }

  /* ---- the station chart of a duty on a day ---- */
  function stationDuties(S, iso) {
    var day = S.days[iso]; if (!day) return [];
    return dutyList(S).filter(function (d) { return d.stations && (hours(d, day.kind).length || day.assigns.some(function (a) { return a.duty === d.id; })); });
  }
  /* rows of the chart, with only people who are on that duty today; and who on the duty has no station */
  function chart(S, iso, dutyId) {
    var day = S.days[iso], on = {}, placed = {};
    day.assigns.forEach(function (a) { if (a.duty === dutyId) on[a.crew] = a; });
    var st = (day.stations && day.stations[dutyId]) || {};
    var rows = (S.stations || []).map(function (x) {
      var c = st[x.id] || {}, crew = [0, 1].map(function (i) { var cid = c.crew && c.crew[i]; if (!cid || !on[cid] || c.closed) return null; (placed[cid] = placed[cid] || []).push(x.label || x.tables || '(no label)'); return cid; });
      return { station: x, closed: !!c.closed, crew: crew };
    });
    var leads = [], free = [];
    Object.keys(on).forEach(function (cid) { if (placed[cid]) return; (on[cid].lead ? leads : free).push(cid); });
    var nm = function (a, b) { return (S.crew[a] ? S.crew[a].name : '').localeCompare(S.crew[b] ? S.crew[b].name : ''); };
    return { rows: rows, leads: leads.sort(nm), free: free.sort(nm), on: on, placed: placed };
  }
  /* put a person on a station's slot (null clears it). With move, their other place is cleared and whoever
     was on this slot takes it (a swap); without, they can hold two places (a station, then pastry). */
  function place(S, iso, dutyId, stationId, slot, crewId, move) {
    var day = S.days[iso];
    day.stations = day.stations || {};
    var st = day.stations[dutyId] = day.stations[dutyId] || {};
    var cell = st[stationId] = st[stationId] || { closed: false, crew: [null, null] };
    var was = cell.crew[slot] || null, from = null;
    if (crewId && move) Object.keys(st).forEach(function (sid) { st[sid].crew.forEach(function (c, i) { if (c === crewId && !(sid === stationId && i === slot)) { from = from || [sid, i]; st[sid].crew[i] = null; } }); });
    cell.crew[slot] = crewId || null;
    if (from && was && was !== crewId) st[from[0]].crew[from[1]] = was;
    cell.closed = false;
  }
  function setClosed(S, iso, dutyId, stationId, closed) {
    var day = S.days[iso];
    day.stations = day.stations || {};
    var st = day.stations[dutyId] = day.stations[dutyId] || {};
    var cell = st[stationId] = st[stationId] || { closed: false, crew: [null, null] };
    cell.closed = !!closed; if (closed) cell.crew = [null, null];
  }
  /* drop places held by people no longer on the duty, and charts of duties without one */
  function tidyStations(S, iso) {
    var day = S.days[iso]; if (!day || !day.stations) return;
    Object.keys(day.stations).forEach(function (did) {
      if (!S.duties[did] || !S.duties[did].stations) { delete day.stations[did]; return; }
      var on = {}; day.assigns.forEach(function (a) { if (a.duty === did) on[a.crew] = 1; });
      var st = day.stations[did];
      Object.keys(st).forEach(function (sid) { st[sid].crew = st[sid].crew.map(function (c) { return c && on[c] ? c : null; }); });
    });
  }

  /* copy one duty's chart to another (breakfast to lunch): closed stations and places. People of the source
     who are not on the target duty are left out, or with addMissing join it first (if they can). */
  function copyStations(S, iso, fromId, toId, addMissing) {
    var day = S.days[iso], out = { placed: 0, added: [], left: [] };
    var src = chart(S, iso, fromId), on = {};
    day.assigns.forEach(function (a) { if (a.duty === toId) on[a.crew] = a; });
    var tr = dutyRanges(S, toId, day.kind);
    day.stations = day.stations || {};
    day.stations[toId] = {};
    var seen = {};
    src.rows.forEach(function (r) {
      if (r.closed) { setClosed(S, iso, toId, r.station.id, true); return; }
      r.crew.forEach(function (cid, i) {
        if (!cid) return;
        if (!on[cid]) {
          var ok = addMissing && available(S, S.crew[cid], iso, toId).ok && tr.length;
          if (!ok) { if (!seen[cid]) out.left.push(cid); seen[cid] = 1; return; }
          on[cid] = addAssign(S, iso, cid, toId); out.added.push(cid);
          on[cid].lead = false;
        }
        place(S, iso, toId, r.station.id, i, cid, false); out.placed++;
      });
    });
    /* the leads of breakfast lead lunch too when they are on it */
    src.leads.forEach(function (cid) {
      if (on[cid]) on[cid].lead = true;
      else if (addMissing && available(S, S.crew[cid], iso, toId).ok && tr.length) { var a = addAssign(S, iso, cid, toId); a.lead = true; on[cid] = a; out.added.push(cid); }
      else if (!seen[cid]) { out.left.push(cid); seen[cid] = 1; }
    });
    return out;
  }
  /* who of a duty's chart is not on another duty: what copyStations would leave out */
  function notOn(S, iso, fromId, toId) {
    var day = S.days[iso], c = chart(S, iso, fromId), on = {};
    day.assigns.forEach(function (a) { if (a.duty === toId) on[a.crew] = 1; });
    var seen = {}, out = [];
    c.rows.forEach(function (r) { r.crew.forEach(function (cid) { if (cid && !on[cid] && !seen[cid]) { seen[cid] = 1; out.push(cid); } }); });
    c.leads.forEach(function (cid) { if (!on[cid] && !seen[cid]) { seen[cid] = 1; out.push(cid); } });
    return out;
  }

  /* switch the teams of two duties on a day: everyone on A goes to B and everyone on B to A, with the new
     duty's hours (personal hours are not kept), their lead mark and note. Someone on both stays on both.
     When both duties have a station chart, the charts go with their teams. */
  function switchTeams(S, iso, aId, bId) {
    var day = S.days[iso], ra = dutyRanges(S, aId, day.kind), rb = dutyRanges(S, bId, day.kind);
    var inA = {}, inB = {}, out = { toB: 0, toA: 0, hours: [] };
    day.assigns.forEach(function (x) { if (x.duty === aId) inA[x.crew] = 1; if (x.duty === bId) inB[x.crew] = 1; });
    day.assigns.forEach(function (x) {
      if (x.duty !== aId && x.duty !== bId) return;
      if (inA[x.crew] && inB[x.crew]) return;
      var fromR = x.duty === aId ? ra : rb, toR = x.duty === aId ? rb : ra;
      if (toR.length && !sameRanges(x.ranges, fromR)) out.hours.push(x.crew);
      if (x.duty === aId) { x.duty = bId; out.toB++; } else { x.duty = aId; out.toA++; }
      if (toR.length) x.ranges = toR.map(function (r) { return r.slice(); });
    });
    var st = day.stations || {}, da = S.duties[aId], db = S.duties[bId];
    if (da && db && da.stations && db.stations) {
      var t = st[aId]; st[aId] = st[bId]; st[bId] = t;
      if (!st[aId]) delete st[aId]; if (!st[bId]) delete st[bId];
      day.stations = st;
    }
    tidyStations(S, iso);
    return out;
  }

  /* ---- a person's record: every planned day, with duties, hours and day off ---- */
  function minutesOn(S, crewId, iso) {
    var dn = T.dayNum(iso), lo = dn * 1440, hi = lo + 1440;
    /* time counted once: a dinner moved over a duty (shown as a clash) does not make the day longer */
    var iv = workOf(S, crewId, dn, dn).map(function (x) { return [Math.max(x.a, lo), Math.min(x.b, hi)]; }).filter(function (r) { return r[1] > r[0]; }).sort(function (a, b) { return a[0] - b[0]; });
    var m = 0, cur = null;
    iv.forEach(function (r) { if (cur && r[0] <= cur[1]) cur[1] = Math.max(cur[1], r[1]); else { if (cur) m += cur[1] - cur[0]; cur = r.slice(); } });
    return cur ? m + cur[1] - cur[0] : m;
  }
  function crewHistory(S, crewId) {
    var p = S.crew[crewId], out = [], off = {};
    ((p && p.daysOff) || []).forEach(function (d) { off[d] = 1; });
    var isos = Object.keys(S.days).concat(Object.keys(off)).filter(function (d, i, a) { return a.indexOf(d) === i; }).sort().reverse();
    isos.forEach(function (iso) {
      var day = S.days[iso], items = [];
      if (day) day.assigns.forEach(function (a) { if (a.crew === crewId) items.push({ duty: a.duty, name: S.duties[a.duty] ? S.duties[a.duty].name : '(deleted duty)', ranges: a.ranges, lead: a.lead, note: a.note }); });
      var places = [];
      if (day && day.stations) Object.keys(day.stations).forEach(function (did) { if (!S.duties[did]) return; var c = chart(S, iso, did); if (c.placed[crewId]) places.push({ duty: did, labels: c.placed[crewId] }); });
      items.sort(function (x, y) { return (x.ranges[0] ? x.ranges[0][0] : 0) - (y.ranges[0] ? y.ranges[0][0] : 0); });
      var dinner = !!day && items.length > 0 && worksDinner(S, crewId, iso);
      if (!items.length && !off[iso]) return;
      out.push({ iso: iso, kind: day ? day.kind : '', port: day ? day.port : '', items: items, places: places, dinner: dinner, off: !!off[iso], minutes: day && items.length ? minutesOn(S, crewId, iso) : 0 });
    });
    return out;
  }
  /* hours over the 7 and 30 days up to iso, and since sign-on; days worked and off; duties by how often */
  function crewTotals(S, crewId, iso) {
    var h = crewHistory(S, crewId), p = S.crew[crewId] || {}, to = iso || T.today();
    var t = { d7: 0, d30: 0, all: 0, days: 0, off: 0, byDuty: {}, from: to };
    var f7 = T.addDays(to, -6), f30 = T.addDays(to, -29);
    h.forEach(function (x) {
      if (x.iso > to) return;
      if (x.items.length) {
        if (!p.signOn || x.iso >= p.signOn) { t.all += x.minutes; t.days++; }
        if (x.iso >= f7) t.d7 += x.minutes;
        if (x.iso >= f30) t.d30 += x.minutes;
        x.items.forEach(function (i) { t.byDuty[i.name] = (t.byDuty[i.name] || 0) + 1; });
      }
      if (x.off) t.off++;
      if (x.iso < t.from) t.from = x.iso;
    });
    return t;
  }

  /* ---- the whole day's board, emptied (the day itself, sea or port, stays) ---- */
  function clearDay(S, iso) {
    var day = S.days[iso]; if (!day) return 0;
    var n = day.assigns.length;
    day.assigns = []; day.stations = {}; day.dinner = {}; day.dinnerHours = {};
    return n;
  }
  /* several people onto one duty: who joined, and who not and why */
  function assignMany(S, iso, crewIds, dutyId) {
    var day = S.days[iso], d = S.duties[dutyId], out = { added: [], skipped: [] };
    if (!day || !d) return out;
    crewIds.forEach(function (cid) {
      var p = S.crew[cid], av = available(S, p, iso, dutyId);
      if (!av.ok) { out.skipped.push({ crew: cid, why: av.why }); return; }
      if (day.assigns.some(function (a) { return a.crew === cid && a.duty === dutyId; })) { out.skipped.push({ crew: cid, why: 'already' }); return; }
      if (!hours(d, day.kind).length) { out.skipped.push({ crew: cid, why: 'notimes' }); return; }
      addAssign(S, iso, cid, dutyId); out.added.push(cid);
    });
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
      /* crew in charge: fine on the CREW IN CHARGE page's duties, not on the others */
      if (!av.ok && av.why === 'incharge' && people[cid].every(function (a) { return isInChargeDuty(S, a.duty); })) av = { ok: true };
      if (av.ok && p && !p.inCharge && people[cid].some(function (a) { return isInChargeDuty(S, a.duty); })) av = { ok: false, why: 'notincharge' };
      if (!av.ok) {
        var txt = { medical: 'is medical off (until ' + medicalText(p) + ')', notincharge: 'is on a CREW IN CHARGE duty but is not crew in charge (tick it on their card)', incharge: 'is crew in charge' + (p && p.inChargeOf ? ' of ' + p.inChargeOf : '') + ' and not on this schedule', unknown: 'is not in the crew list', left: 'is no longer on the master list', notyet: 'is not on board yet (signs on ' + (p && p.signOn ? T.dateText(p.signOn) : '') + ')', signedoff: 'has signed off (' + (p && p.signOff ? T.dateText(p.signOff) : '') + ')', dayoff: 'has a day off' }[av.why];
        var bad = people[cid].filter(function (a) { return av.why === 'incharge' ? !isInChargeDuty(S, a.duty) : av.why === 'notincharge' ? isInChargeDuty(S, a.duty) : true; })[0] || people[cid][0];
        out.push({ rule: av.why, sev: 'hard', crew: cid, text: name + ' ' + txt + '.', assign: bad.id });
      }
      /* medical off until a time on this day: nothing may start before it */
      var mf = p ? medicalFrom(p, iso) : 0;
      if (av.ok && mf > 0 && mf < 1440) people[cid].forEach(function (a) {
        if (a.ranges.some(function (r) { return r[0] < mf; })) out.push({ rule: 'medical', sev: 'hard', crew: cid, text: name + ' is medical off until ' + T.fmt(mf) + ' today but starts ' + (S.duties[a.duty] ? S.duties[a.duty].name : 'a duty') + ' at ' + T.fmt(a.ranges[0][0]) + '.', assign: a.id });
      });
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
    /* the station chart: everyone on the duty has a station, and no open station is left empty */
    stationDuties(S, iso).forEach(function (d) {
      var c = chart(S, iso, d.id);
      if (c.free.length) out.push({ rule: 'nostation', sev: 'note', duty: d.id, text: c.free.length + ' on ' + d.name + ' without a station: ' + c.free.map(function (x) { return S.crew[x] ? S.crew[x].name : '?'; }).join('; ') + '.' });
      Object.keys(c.placed).forEach(function (cid) { if (c.placed[cid].length > 1) out.push({ rule: 'twostations', sev: 'note', crew: cid, duty: d.id, text: (S.crew[cid] ? S.crew[cid].name : '?') + ' is on ' + c.placed[cid].length + ' places: ' + c.placed[cid].join(', ') + '.' }); });
      var empty = c.rows.filter(function (r) { return !r.closed && !r.crew[0] && !r.crew[1] && r.station.label; });
      if (empty.length && Object.keys(c.on).length) out.push({ rule: 'emptystation', sev: 'note', duty: d.id, text: empty.length + ' open station' + (empty.length > 1 ? 's' : '') + ' with nobody (' + d.name + '): ' + empty.map(function (r) { return r.station.label; }).join(', ') + '. Close ' + (empty.length > 1 ? 'them' : 'it') + ' or put someone there.' });
    });
    return out;
  }
  var RULE_NAMES = { rest24: '10 h rest in 24 h', split: 'Rest in 2 periods', rest7d: '77 h rest in 7 days', gap14: 'Max 14 h without rest',
    clash: 'Two places at once', dayoff: 'Day off', notyet: 'Not on board yet', signedoff: 'Signed off', left: 'Left the list', unknown: 'Unknown person', leaving: 'Signs off soon', nostation: 'No station', twostations: 'Two places', emptystation: 'Empty station', medical: 'Medical off', incharge: 'Crew in charge', notincharge: 'Not crew in charge' };

  /* headcount per duty per slot, with the target inside the duty's own hours */
  function coverage(S, iso, slot) {
    var day = S.days[iso]; slot = slot || 30;
    var v = S.settings.view, out = {};
    if (!day) return out;
    dutyList(S).forEach(function (d) {
      var dr = hours(d, day.kind), used = day.assigns.some(function (a) { return a.duty === d.id; });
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
        var p = S.crew[a.crew], av = available(S, p, iso, a.duty);
        if (!av.ok) { skipped.push({ crew: a.crew, why: av.why }); return; }
        if (!S.duties[a.duty]) return;
        var own = !sameRanges(a.ranges, dutyRanges(S, a.duty, src.kind));
        if (!dutyRanges(S, a.duty, kind).length && (!own || (S.duties[a.duty].on || {})[kind] === false)) { skipped.push({ crew: a.crew, why: 'duty not on this day' }); return; }
        var n = addAssign(S, iso, a.crew, a.duty, own ? a.ranges : null);
        n.lead = a.lead; n.note = a.note;
      });
      Object.keys(src.dinner || {}).forEach(function (k) { S.days[iso].dinner[k] = src.dinner[k]; });
      if (src.dinnerHours) { S.days[iso].dinnerHours = {}; Object.keys(src.dinnerHours).forEach(function (k) { if (S.days[iso].assigns.some(function (a) { return a.crew === k; })) S.days[iso].dinnerHours[k] = src.dinnerHours[k].slice(); }); }
      if (src.stations) { S.days[iso].stations = JSON.parse(JSON.stringify(src.stations)); tidyStations(S, iso); }
    }
    return skipped;
  }

  /* ---- importing an existing schedule (read by Crew Assigner's parser) into a day ---- */
  function sheetLabel(name) { return /in\s*charge/i.test(name) ? 'InCharge' : /\bother/i.test(name) ? 'Others' : isWfm(name) ? 'WFM' : 'MDR'; }
  function kindOf(meta) {
    meta = meta || {};
    var sea = meta.sea || '';
    if (/turn\s*-?\s*around|embark/i.test(sea)) return 'turn';
    if (/port|tender/i.test(sea)) return 'port';
    if (/sea/i.test(sea)) return 'sea';
    return meta.dayKind || (meta.port ? 'port' : '');
  }
  /* a chart whose rows carry station numbers and tables ("ST 7/8" | "40 - 41 - 42") */
  var TABLES = /^\d{1,3}(\s*[-–,\/]+\s*\d{1,3}){1,}\s*[-–]?\s*$/;
  function isChart(res, key) {
    var es = res.entries.filter(function (e) { return e.blockKey === key && !e.lead; });
    var n = es.filter(function (e) { return /^ST\b/.test(e.paper || '') && TABLES.test(String(e.tables || '').replace(/\s+/g, ' ')); }).length;
    return n >= 3 && n >= 0.4 * es.length;
  }
  /* the chart's rows straight from the sheet, closed stations included (they hold no names, so the reader
     has no entries for them): {blockKey: [{label, tables, tint, closed, names: [name|null, name|null]}]} */
  function readCharts(XLSX, wb, res) {
    var out = {};
    function txt(ws, r, c) { var x = ws[XLSX.utils.encode_cell({ r: r, c: c })]; return x && x.v != null ? String(x.v).replace(/\s+/g, ' ').trim() : ''; }
    function fill(ws, r, c) { var x = ws[XLSX.utils.encode_cell({ r: r, c: c })], f = x && x.s && (x.s.fgColor || (x.s.fill && x.s.fill.fgColor)); var rgb = f && f.rgb ? String(f.rgb).slice(-6).toUpperCase() : ''; return /^(FFFFFF|000000)?$/.test(rgb) ? '' : rgb; }
    res.blocks.forEach(function (b) {
      if (!isChart(res, b.key)) return;
      var es = res.entries.filter(function (e) { return e.blockKey === b.key; });
      var sheetName = wb.SheetNames.filter(function (n) { return n.replace(/\s+/g, ' ').trim() === es[0].sheet; })[0], ws = sheetName && wb.Sheets[sheetName];
      if (!ws) return;
      var st = es.filter(function (e) { return /^ST\b/.test(e.paper || '') && e.tables; });
      var r0 = Math.min.apply(null, es.map(function (e) { return e.row - 1; })), c1 = Math.min.apply(null, st.map(function (e) { return e.col - 1; }));
      /* the "ST #" cell is two columns left of the first name column, on or above the first row */
      var c0 = c1 - 2, top = -1;
      for (var r = r0; r >= Math.max(0, r0 - 4); r--) if (/^ST\s*#?$/i.test(txt(ws, r, c0))) { top = r; break; }
      if (top < 0 || c0 < 0) return;
      var byCell = {}; es.forEach(function (e) { byCell[(e.row - 1) + ':' + (e.col - 1)] = e.name; });
      var rows = [], range = XLSX.utils.decode_range(ws['!ref']);
      for (r = top + 1; r <= range.e.r; r++) {
        var a = txt(ws, r, c0), t = txt(ws, r, c0 + 1), n1 = txt(ws, r, c0 + 2), n2 = txt(ws, r, c0 + 3);
        if (!a && !t && !n1 && !n2) break;
        if (/subject to change|discrepanc/i.test(a + ' ' + t)) break;
        var closed = /^closed?\W*$/i.test(n1) || /^closed?\W*$/i.test(n2);
        rows.push({ label: a, tables: t, tint: fill(ws, r, c0), closed: closed, names: [byCell[r + ':' + (c0 + 2)] || null, byCell[r + ':' + (c0 + 3)] || null] });
      }
      out[b.key] = rows;
    });
    return out;
  }
  function isoOfDate(d) { if (!d) return ''; d = new Date(d); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  /* returns a plan the manager reviews before anything changes: the day, new duties, and names to confirm */
  function planImport(S, res, opts) {
    opts = opts || {};
    var iso = opts.iso || isoOfDate(res.meta && res.meta.date) || T.today();
    var kind = opts.kind || kindOf(res.meta) || 'sea';
    var charts = res.charts || {}, sdList = dutyList(S).filter(function (d) { return d.stations && d.sheet === 'MDR'; }), stationDuty = sdList[0];
    var people = crewList(S, true).map(function (p) { return { id: p.id, name: p.name, aliases: p.aliases }; });
    var dutyByKey = {}; dutyList(S).forEach(function (d) { dutyByKey[d.sheet + '|' + N.key(d.name)] = d.id; });
    var groups = [], newDuties = [], names = {};
    res.blocks.forEach(function (b) {
      if (!res.entries.some(function (e) { return e.blockKey === b.key; })) return;   /* a heading with nobody under it */
      var text = [b.title].concat(b.subs || [], b.timeFrom ? [b.timeFrom] : []).join(' ');
      var ranges = T.parseRanges(text, kind), name = T.stripTimes(b.title) || b.title, sheet = sheetLabel(b.sheet);
      /* a header that does not name sea and port days holds for both */
      var both = { sea: T.parseRanges(text, 'sea'), port: T.parseRanges(text, 'port') };
      var k = sheet + '|' + N.key(name), dutyId = dutyByKey[k], rows = charts[b.key], start = null;
      if (rows && !ranges.length) {
        /* "Breakfast Service Bordeaux 06:30 AM": a start time only */
        var m = text.match(/(\d{1,2})[:.](\d{2})\s*(am|pm)?/i);
        if (m) { start = (+m[1] % 12 + (/pm/i.test(m[3] || '') ? 12 : +m[1] === 12 ? 12 : 0)) * 60 + +m[2]; }
      }
      /* the station chart goes to the duty that has one, unless the file names a duty of ours */
      if (rows && !dutyId && stationDuty) {
        var meal = (text.match(/breakfast|brunch|lunch/i) || [''])[0].toUpperCase();
        var byMeal = meal && sdList.filter(function (d) { return d.name.toUpperCase().indexOf(meal) >= 0; })[0];
        dutyId = (byMeal || stationDuty).id;
      }
      if (!dutyId) {
        var nd = newDuties.filter(function (x) { return x.key === k; })[0];
        if (!nd) {
          if (start !== null && !ranges.length) { ranges = [[start, start + 240]]; both = { sea: ranges, port: ranges }; }
          nd = { key: k, id: rid('d'), name: name.toUpperCase() === name ? name : name.toUpperCase(), sheet: sheet, ranges: ranges, both: both, stations: !!rows, guessed: start !== null };
          newDuties.push(nd);
        }
        dutyId = nd.id;
      }
      var g = { dutyId: dutyId, title: b.title, ranges: ranges, entries: [], chart: rows || null, start: start };
      res.entries.filter(function (e) { return e.blockKey === b.key; }).forEach(function (e) {
        var hours = e.hours ? T.parseRanges(e.hours, kind) : [];
        var m = N.match(e.name, people);
        names[e.name] = names[e.name] || { name: e.name, match: m, where: [] };
        names[e.name].where.push(b.title);
        g.entries.push({ name: e.name, lead: !!e.lead, ranges: hours.length ? hours : ranges, note: [e.note].concat(e.tags || []).filter(Boolean).join(' · ') });
      });
      groups.push(g);
    });
    /* does the file's chart differ from our station list? */
    var cg = groups.filter(function (g) { return g.chart; })[0], same = true;
    if (cg) {
      var sq = function (x) { return (x.label + '|' + x.tables).replace(/\s+/g, '').toLowerCase(); };
      same = cg.chart.filter(function (r) { return r.label || r.tables; }).map(sq).join('\n') === (S.stations || []).map(sq).join('\n');
    }
    return { iso: iso, kind: kind, port: (res.meta && res.meta.port) || '', groups: groups, newDuties: newDuties, names: names, chartDiffers: !!cg && !same };
  }
  /* decide: {scheduleName: crewId | 'new' | 'skip'} for every name that was not an exact or alias match */
  function applyImport(S, plan, decide) {
    /* new duties go in the file's order: right after the duty listed before them there */
    var prev = -1;
    plan.groups.forEach(function (g, i) {
      var nd = plan.newDuties.filter(function (x) { return x.id === g.dutyId; })[0];
      if (nd && !S.duties[nd.id]) S.duties[nd.id] = { id: nd.id, name: nd.name, sheet: nd.sheet, ranges: { sea: nd.both.sea, port: nd.both.port, turn: nd.both.port }, on: onFrom({ sea: nd.both.sea, port: nd.both.port, turn: nd.both.port }), target: { sea: 0, port: 0, turn: 0 }, order: prev + (i + 1) / 1000, half: 0, stations: !!nd.stations };
      if (S.duties[g.dutyId]) prev = S.duties[g.dutyId].order;
    });
    dutyList(S).forEach(function (d, k) { d.order = k; });
    plan.groups.forEach(function (g) { var d = S.duties[g.dutyId]; if (d && !(d.ranges[plan.kind] || []).length && g.ranges.length) { d.ranges[plan.kind] = g.ranges; if (d.on) d.on[plan.kind] = true; } });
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
    var seen = {}, charted = false;
    plan.groups.forEach(function (g) {
      g.entries.forEach(function (e) {
        var cid = idOf[e.name]; if (!cid) return;
        var k = cid + '|' + g.dutyId; if (seen[k]) return; seen[k] = 1;   /* the same name listed twice under one duty */
        var a = addAssign(S, plan.iso, cid, g.dutyId, e.ranges.length ? e.ranges : null);
        a.lead = e.lead; a.note = e.note;
      });
      /* the file's station list comes from its first chart only */
      if (g.chart) { importChart(S, plan.iso, g.dutyId, g.chart, idOf, !!(decide || {}).__useChart && !charted); charted = true; }
    });
    return S.days[plan.iso];
  }

  /* places from the file's chart. With useChart (or when we have no stations yet) the file's rows become the
     station list, keeping ids of the labels we know; otherwise rows go to our stations of the same label. */
  function importChart(S, iso, dutyId, rows, idOf, useChart) {
    var mine = S.stations || [];
    if (useChart || !mine.length) {
      var byLabel = {}; mine.forEach(function (x) { if (x.label && !byLabel[x.label]) byLabel[x.label] = x; });
      var used = {};
      S.stations = rows.map(function (r) {
        var old = r.label && byLabel[r.label] && !used[byLabel[r.label].id] ? byLabel[r.label] : null;
        var id = old ? old.id : rid('s'); used[id] = 1;
        return { id: id, label: r.label, tables: r.tables, tint: r.tint || (old ? old.tint : '') };
      });
      rows.forEach(function (r, i) { r.sid = S.stations[i].id; });
    } else {
      var taken = {};
      rows.forEach(function (r) {
        var x = mine.filter(function (s) { return !taken[s.id] && s.label === r.label && (!r.label ? s.tables === r.tables : true); })[0];
        if (x) { taken[x.id] = 1; r.sid = x.id; }
      });
    }
    rows.forEach(function (r) {
      if (!r.sid) return;
      if (r.closed) { setClosed(S, iso, dutyId, r.sid, true); return; }
      r.names.forEach(function (nm, i) { var cid = nm && idOf[nm]; if (cid && !(S.days[iso].stations && S.days[iso].stations[dutyId] && S.days[iso].stations[dutyId][r.sid] && S.days[iso].stations[dutyId][r.sid].crew[i])) place(S, iso, dutyId, r.sid, i, cid); });
    });
  }

  var api = { setMedical: setMedical, medicalOn: medicalOn, medicalFrom: medicalFrom, medicalText: medicalText, setInCharge: setInCharge, isInChargeDuty: isInChargeDuty, SHEETS: SHEETS, isWfm: isWfm, roleOf: roleOf, dinnerHours: dinnerHours, setDinnerHours: setDinnerHours, KINDS: KINDS, KIND_NAME: KIND_NAME, hours: hours, newDuty: newDuty, onFrom: onFrom, VERSION: VERSION, rid: rid, empty: empty, upgrade: upgrade, defaultDuties: defaultDuties, dutyList: dutyList, dutyRanges: dutyRanges, crewList: crewList,
    sameRanges: sameRanges, worksDinner: worksDinner, available: available, workOf: workOf, checkDay: checkDay, RULE_NAMES: RULE_NAMES, coverage: coverage,
    addAssign: addAssign, newDay: newDay, planImport: planImport, applyImport: applyImport, sheetLabel: sheetLabel, kindOf: kindOf,
    defaultStations: defaultStations, stationDuties: stationDuties, chart: chart, place: place, setClosed: setClosed, tidyStations: tidyStations, defaultSkills: defaultSkills, SKILL_GROUPS: SKILL_GROUPS, skillName: skillName, addSkill: addSkill, removeSkill: removeSkill, crewHistory: crewHistory, crewTotals: crewTotals, minutesOn: minutesOn, clearDay: clearDay, assignMany: assignMany, copyStations: copyStations, notOn: notOn, switchTeams: switchTeams, readCharts: readCharts, isChart: isChart, importChart: importChart };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.model = api; }
})(typeof window !== 'undefined' ? window : this);
