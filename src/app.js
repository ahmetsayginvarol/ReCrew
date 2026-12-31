(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var KEY = 'crewAssigner.v1', VERSION = '3.9.3';
  var COLORS = ['#2f6fed', '#d9480f', '#2b8a3e', '#9c36b5', '#c2255c', '#0b7285', '#e67700', '#5f3dc4', '#495057', '#a61e4d'];
  var DEFAULT_STATIONS = ['# STATIONS', 'ST 1', 'ST 2', 'ST 3-4', 'ST 5-6', 'ST 7', 'ST 8', '# BUFFET', 'Plates', 'Line Port', 'Line Stb', 'Line IC', 'Omelette (breakfast only)', 'Danish (breakfast only)',
    '# BEVERAGE', 'Coffee Brew', 'Beverage Station', '# LOGISTICS', 'Segretario', 'Dirty Silver', 'Transport', 'Burrito',
    '# MISC', 'Hand Wash Port', 'Hand Wash Stb', 'Greeter'].join('\n');

  /* ------------------------------------------------------------------ state */
  var S, BM = {}, SM = {}, selected = new Set(), undoStack = [];
  /* drag on any computer (mouse/trackpad, touch laptops, tablets); phones use tap-to-place */
  var CANDRAG = !window.matchMedia || matchMedia('(any-pointer:fine), (min-width:761px)').matches;
  function isPhone() { return window.matchMedia && matchMedia('(max-width:760px)').matches; }
  function setTab(t) { document.body.setAttribute('data-tab', t); window.scrollTo(0, 0); renderSelBar(); }

  function fresh() {
    return { v: 1, seq: 0, fileName: '', meta: null, blocks: [], entries: [], hidden: {}, assign: {}, stations: [], placeholder: true,
      assigns: { breakfast: {}, lunch: {} }, ui: { sel: null, leads: false, col: {}, session: 'lunch' } };
  }
  function load() {
    try { var j = localStorage.getItem(KEY); if (j) { var o = JSON.parse(j); if (o && o.v === 1) return o; } } catch (e) { /* storage blocked */ }
    return null;
  }
  /* ---- breakfast / lunch: every service has its own board (same stations, different crew) */
  var SVC = { breakfast: 'Breakfast', lunch: 'Lunch' }, undoBy = {};
  function upgrade(o) {
    if (!o.assigns) o.assigns = { breakfast: {}, lunch: {} };
    if (!o.ui) o.ui = { sel: null, leads: false, col: {} };
    if (!o.ui.session) o.ui.session = 'lunch';
    if (o.assign && Object.keys(o.assign).length && !Object.keys(o.assigns.breakfast).length && !Object.keys(o.assigns.lunch).length) o.assigns[o.ui.session] = o.assign;   /* older saves */
    o.assign = o.assigns[o.ui.session] || (o.assigns[o.ui.session] = {});
    if (!o.stMig2) {   /* v2.6: Omelette and Danish (breakfast only) after the Line stations */
      o.stMig2 = true;
      var st = o.stations || [];
      if (st.length && !st.some(function (s) { return /^(omelette|danish)$/i.test(s.name); })) {
        var at = -1, zone = 'BUFFET';
        st.forEach(function (s, i) { if (/^line\b/i.test(s.name)) { at = i; zone = s.zone; } });
        if (at < 0) st.forEach(function (s, i) { if (/buffet/i.test(s.zone)) { at = i; zone = s.zone; } });
        var add = ['Omelette', 'Danish'].map(function (n) { o.seq = (o.seq || 0) + 1; return { id: 's' + o.seq, name: n, zone: zone, cap: 0, sv: 'breakfast' }; });
        if (at < 0) st.push.apply(st, add); else st.splice.apply(st, [at + 1, 0].concat(add));
      }
    }
    if (!o.stMig3) {   /* v2.21: the side stations are worked one by one: ST 1-2 -> ST 1 + ST 2, ST 7-8 -> ST 7 + ST 8 */
      o.stMig3 = true;
      var moved = 0;
      (o.stations || []).slice().forEach(function (s) {
        var m = /^st\s*(\d)\s*-\s*(\d)$/i.exec(String(s.name).trim()); if (!m || !/^(1-2|7-8)$/.test(m[1] + '-' + m[2])) return;
        var at = o.stations.indexOf(s), cap = s.cap ? Math.ceil(s.cap / 2) : 0;
        var a = { id: s.id, name: 'ST ' + m[1], zone: s.zone, cap: cap }, b;
        if (s.sv) a.sv = s.sv;
        o.seq = (o.seq || 0) + 1; b = { id: 's' + o.seq, name: 'ST ' + m[2], zone: s.zone, cap: cap }; if (s.sv) b.sv = s.sv;
        o.stations.splice(at, 1, a, b);   /* the old id stays with the first half, so today's placements are kept there */
        ['breakfast', 'lunch'].forEach(function (k) { var A = (o.assigns || {})[k] || {}; Object.keys(A).forEach(function (id) { if (A[id] === s.id) moved++; }); });
      });
      if (moved) o.splitNote = moved;
    }
    return o;
  }
  /* a database file connected on a later day: its old board stays in the history (Repeat offers it) */
  function splitNote() {
    if (!S.splitNote) return;
    var n = S.splitNote; delete S.splitNote; save();
    toast('ST 1-2 and ST 7-8 are now ST 1, ST 2, ST 7 and ST 8. ' + n + ' crew who were on the old stations are on ST 1 / ST 7: move half of them to ST 2 / ST 8.');
  }
  function retiredNote() {
    if (!S.retired) return;
    var d = S.retired; delete S.retired; save();
    toast('The database file holds ' + d + '. It is in the history: upload today\'s schedule, then use Repeat if you want that day again.');
  }
  var CREDIT = '© All rights reserved · Created by Ahmet Saygin VAROL';
  function sessStations() { return S.stations.filter(function (s) { return !s.sv || s.sv === S.ui.session; }); }
  function setAssign(m) { S.assign = m; if (DRILL) DRILL.assign = m; else S.assigns[S.ui.session] = m; }
  var DRILL = null;
  var RC_MARK = '<svg class="rc-mark pr" viewBox="0 0 64 64" aria-hidden="true"><rect x="2" y="2" width="28" height="28" rx="7" fill="#0E2233"/> <rect x="34" y="2" width="28" height="28" rx="7" fill="#0C7A8C"/> <rect x="2" y="34" width="28" height="28" rx="7" fill="#0C7A8C"/> <rect x="34" y="34" width="28" height="28" rx="7" fill="#0E2233"/> <circle cx="48" cy="48" r="7.5" fill="#E0A100"/></svg>';   /* the ReCrew mark on printouts */   /* the drill of this day and service while its board is open */
  function svcLabel(k) { return SVC[k || S.ui.session] || ''; }
  /* "1:30" with no AM/PM in a dining schedule is 13:30: hours 1-4 written without a leading zero are afternoon.
     "05:30", "5:30" and anything with AM/PM keep their meaning. */
  function mins(h, m, ap) {
    var raw = String(h); h = +h; m = +(m || 0);
    if (ap) { ap = ap.toLowerCase(); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; }
    else if (h >= 1 && h <= 4 && raw.charAt(0) !== '0') h += 12;
    return h * 60 + m;
  }
  /* write every time the way the readers below expect: "0630-1100" -> "06:30-11:00", "6am" -> "6:00am",
     "6h30" -> "6:30", "noon" -> "12:00pm", "a.m." -> "am" */
  function normTimes(t) {
    return String(t || '')
      .replace(/\b([ap])\.\s?m\.?/gi, '$1m')
      .replace(/\bnoon\b/gi, '12:00pm').replace(/\bmidnight\b/gi, '12:00am')
      .replace(/\b(\d{1,2})h(\d{2})\b/gi, '$1:$2')
      .replace(/\b([01]\d|2[0-3])([0-5]\d)(\s*(?:h|hrs?)?\s*(?:-|–|to|till|until)\s*)([01]\d|2[0-3])([0-5]\d)\b/gi, '$1:$2$3$4:$5')
      .replace(/\b([01]\d|2[0-3])([0-5]\d)\s*(?:h|hrs)\b/gi, '$1:$2').replace(/\b([01]\d|2[0-3])([0-5]\d)\s*(am|pm)\b/gi, '$1:$2$3')
      .replace(/(^|[^\d:.])(\d{1,2})\s*(am|pm)\b/gi, '$1$2:00$3');
  }
  /* a time range in minutes. "12:00 AM" next to a morning or afternoon time is a slip for noon
     ("10:30 AM - 12:00 AM", "12:00 AM - 2:30 PM"); a range that ends earlier than it starts runs past noon/midnight */
  function rangeMins(h1, m1, ap1, h2, m2, ap2) {
    ap1 = ap1 ? ap1.toLowerCase() : ''; ap2 = ap2 ? ap2.toLowerCase() : (ap1 === 'am' && +h2 < +h1 ? 'pm' : '');
    if (ap1 === 'am' && +h1 === 12 && (ap2 === 'pm' || (!ap2 && +h2 >= 1 && +h2 <= 6))) ap1 = 'pm';
    var a = mins(h1, m1, ap1);
    if (ap2 === 'am' && +h2 === 12 && a >= 5 * 60 && a < 12 * 60) ap2 = 'pm';
    var b = mins(h2, m2, ap2);
    while (b <= a) b += 12 * 60;
    return [a, b];
  }
  /* "SEA DAY 09:00-15:00 / PORT DAY 06:00-12:00": keep only the part for today (kind 'sea' or 'port') */
  function dayText(t, kind) {
    t = String(t || '');
    if (!kind || !/\bsea\s*days?\b/i.test(t) || !/\bport\s*days?\b/i.test(t)) return t;
    var other = kind === 'sea' ? 'port' : 'sea';
    return t.replace(new RegExp('\\(\\s*' + other + '\\s*days?\\b[^)]*\\)|\\b' + other + '\\s*days?\\b[^()\\/;|]*', 'gi'), ' ');
  }
  function firstMins(t) { t = normTimes(t); var m = String(t || '').match(/(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?/i); return m ? mins(m[1], m[2], m[3]) : 9999; }
  /* which services a block/person belongs to, from the header words or the times written in it */
  function sessionsOfText(t) {
    t = normTimes(t);
    var out = {};
    if (/break\s*-?\s*fast|\bb\/?fast\b/i.test(t)) out.breakfast = 1;
    if (/\blunch\b/i.test(t)) out.lunch = 1;
    /* a header named for one service can still list a second time range that clearly belongs to the other
       ("LUNCH W.F.M. 9:30-11:00 & 11:30 - 16:00" works breakfast too) */
    if (out.breakfast || out.lunch) {
      var re0 = /(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?\s*(?:-|–|till|to|until)\s*(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?/ig, m0;
      while ((m0 = re0.exec(t))) {
        var r0 = rangeMins(m0[1], m0[2], m0[3], m0[4], m0[5], m0[6]), a0 = r0[0], b0 = r0[1];
        var bo = Math.min(b0, 630) - Math.max(a0, 360), lo = Math.min(b0, 900) - Math.max(a0, 690);
        if (bo >= 30 && lo <= 0) out.breakfast = 1;        /* a range inside breakfast hours only */
        if (lo > 60 && bo <= 0) out.lunch = 1;             /* a range inside lunch hours only */
      }
      return out;
    }
    var re = /(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?\s*(?:-|–|till|to|until)\s*(?:(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?|(end))/ig, m, any = false;
    while ((m = re.exec(t))) {
      any = true;
      var a, b;
      if (m[7]) { a = mins(m[1], m[2], m[3]); b = a + 180; } else { var r1 = rangeMins(m[1], m[2], m[3], m[4], m[5], m[6]); a = r1[0]; b = r1[1]; }
      if (Math.min(b, 630) - Math.max(a, 360) >= 30) out.breakfast = 1;          /* 06:00 - 10:30 */
      if (Math.min(b, 900) - Math.max(a, 690) > 60) out.lunch = 1;               /* 11:30 - 15:00 */
    }
    if (!any) {
      /* only a start time ("REPORT @ 10:00 AM in Bordeaux"): the service that starts around then */
      var st0 = firstMins(t);
      if (st0 >= 5 * 60 && st0 < 10 * 60) out.breakfast = 1;
      else if (st0 >= 10 * 60 && st0 < 15 * 60) out.lunch = 1;
      else { out.breakfast = 1; out.lunch = 1; }                                  /* no times: could be either */
      return out;
    }
    if (!out.breakfast && !out.lunch) { var f0 = firstMins(t); out[f0 < 11 * 60 ? 'breakfast' : 'lunch'] = 1; }
    return out;
  }
  var sessCache = {};
  /* ---- who is on the floor when: each person's hours, from their own hours or their group header */
  var SVC_WIN = { breakfast: [5 * 60, 11 * 60 + 30], lunch: [10 * 60 + 30, 17 * 60] };
  /* their own hours, else their group heading's; a nearby heading only counts when their own has no time range
     ("LUNCH W.F.M 9:30 - 11:00 & 11:30 - 16:00" keeps its break even with "LUNCH W.F.M 11:00 - 16:00" beside it) */
  var OWN_RANGE = /\d{1,2}\s*[:.]\s*\d{2}\s*(?:am|pm)?\s*(?:-|–|till|to|until)\s*\d{1,2}\s*[:.]?\s*\d{0,2}/i;
  function hoursText(e) {
    var b = BM[e.blockKey], dk = S.meta && S.meta.dayKind;
    var also = e.also ? ' & ' + e.also : '';   /* an extra duty from a role heading: "WAITERS 15:00 - 16:00 (WFM BUFFET)" */
    if (e.hours) return dayText(e.hours + also, dk);
    if (!b) return '';
    if (OWN_RANGE.test(normTimes(dayText(b.title, dk)))) return dayText(b.title + also, dk);
    return dayText([b.title].concat(b.subs || [], b.timeFrom ? [b.timeFrom] : []).join(' ') + also, dk);
  }
  /* [[from, to], …] in minutes for this service; a header with only a check-in time ("06:30 AM") runs to the end of the service */
  function rangesOf(e, k, raw) {
    var w = SVC_WIN[k || S.ui.session], t = normTimes(hoursText(e)), out = [], m, any = false;
    var re = /(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?\s*(?:-|–|till|to|until)\s*(?:(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?|(end))/ig;
    while ((m = re.exec(t))) {
      any = true;
      var a, b;
      if (m[7]) { a = mins(m[1], m[2], m[3]); b = w[1]; } else { var r = rangeMins(m[1], m[2], m[3], m[4], m[5], m[6]); a = r[0]; b = r[1]; }
      if (!raw) { a = Math.max(a, w[0]); b = Math.min(b, w[1]); }   /* raw: the real hours, not cut to the service */
      if (b - a >= 30) out.push([a, b]);
    }
    if (!any) { var s0 = firstMins(t); if (s0 >= w[0] && s0 < w[1] - 30) out.push([s0, w[1]]); }
    return out;
  }
  /* the count on a station through the service: [{a, b, n}] where n changes, plus how many have no hours */
  function staffing(es) {
    var iv = [], unknown = 0;
    es.forEach(function (e) { var r = rangesOf(e); if (!r.length) unknown++; r.forEach(function (x) { iv.push(x); }); });
    var pts = []; iv.forEach(function (x) { pts.push(x[0], x[1]); });
    pts = pts.filter(function (p, i) { return pts.indexOf(p) === i; }).sort(function (a, b) { return a - b; });
    var segs = [];
    for (var i = 0; i + 1 < pts.length; i++) {
      var a = pts[i], b = pts[i + 1], n = iv.filter(function (x) { return x[0] <= a && x[1] >= b; }).length + unknown;
      if (segs.length && segs[segs.length - 1].n === n) segs[segs.length - 1].b = b; else segs.push({ a: a, b: b, n: n });
    }
    while (segs.length && segs[0].n === unknown && !unknown) segs.shift();
    while (segs.length && segs[segs.length - 1].n === 0) segs.pop();
    return { segs: segs, unknown: unknown };
  }
  function hm(x) { return ('0' + Math.floor(x / 60) % 24).slice(-2) + ':' + ('0' + x % 60).slice(-2); }
  function staffText(sf) { return sf.segs.map(function (s) { return hm(s.a) + '–' + hm(s.b) + ' ' + s.n; }).join(' · ') + (sf.unknown ? ' (' + sf.unknown + ' with no hours counted all through)' : ''); }
  /* a small strip on the card: one part per time frame, as wide as it is long, with the head count */
  function staffHTML(es, cap) {
    if (!es.length) return '';
    var sf = staffing(es), segs = sf.segs;
    if (segs.length < 2) return '';                       /* the same people all through: nothing to show */
    var a0 = segs[0].a, z = segs[segs.length - 1].b, span = z - a0 || 1;
    return '<div class="stf" title="On this station: ' + esc(staffText(sf)) + '">' + segs.map(function (s) {
      var lvl = !s.n ? 'zero' : (cap && s.n < cap ? 'low' : (s.n < Math.max.apply(null, segs.map(function (x) { return x.n; })) ? 'mid' : 'full'));
      var narrow = (s.b - s.a) / span < 0.16;   /* too short to print its start time under it (still in the tooltip) */
      return '<span class="stf-s ' + lvl + '" style="flex:' + (s.b - s.a) + ' 1 0" title="' + hm(s.a) + '–' + hm(s.b) + ': ' + s.n + ' on station"><b>' + s.n + '</b>' + (narrow ? '' : '<i>' + hm(s.a) + '</i>') + '</span>';
    }).join('') + '<em>' + hm(z) + '</em></div>';
  }
  function inSession(e, k) {
    k = k || S.ui.session;
    if (DRILL && k === S.ui.session && !DRILL.ex[pkey(e.name)]) return false;   /* drill board: only the crew staying */
    var key = e.id + '|' + k;
    if (!(key in sessCache) && e.manual && e.sv) sessCache[key] = e.sv === k;
    if (!(key in sessCache)) { var b = BM[e.blockKey]; var s = sessionsOfText(dayText(e.hours || (b ? [b.title].concat(b.subs || [], b.timeFrom ? [b.timeFrom] : []).join(' ') : ''), S.meta && S.meta.dayKind)); sessCache[key] = !!s[k]; }
    return sessCache[key];
  }
  function sessionCount(k) { return S.entries.filter(function (e) { return !e.lead && !S.hidden[e.id] && inSession(e, k); }).length; }
  var saveTimer;
  function save() {
    recordDay();
    clearTimeout(saveTimer);
    S.savedAt = Date.now();
    saveTimer = setTimeout(writeNow, 120);
  }
  function writeNow() {
    clearTimeout(saveTimer); saveTimer = null;
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage full or blocked: the database file still has it */ }
    if (window.__dbSave) window.__dbSave();
    if (SYNC) SYNC.changed();
  }
  /* never lose the last change when the window is closed, reloaded or hidden */
  function flush() { if (saveTimer) writeNow(); if (window.__dbFlush) window.__dbFlush(); }
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
  function index() {
    BM = {}; SM = {};
    /* every group has its colour (days opened from ReCrew Scheduler before 3.8.1 had none) */
    S.blocks.forEach(function (b, i) { if (typeof b.color !== 'number') b.color = i % COLORS.length; BM[b.key] = b; });
    S.stations.forEach(function (s) { SM[s.id] = s; });
  }
  function newId() { S.seq = (S.seq || 0) + 1; return 's' + S.seq; }

  /* --------------------------------------------------------------- stations */
  /* stations marked with * that nobody is on, in the service being worked */
  function unmanned() {
    var ents = S.entries;
    return sessStations().filter(function (s) { return s.req && !ents.some(function (e) { return S.assign[e.id] === s.id; }); });
  }
  var REQ_TIP = 'Must have at least one person';
  function showNeed(list) {
    $('#needList').innerHTML = list.map(function (s) { return '<li><b>' + esc(s.name) + '</b>' + (s.zone ? ' <span>' + esc(s.zone) + '</span>' : '') + '</li>'; }).join('');
    $('#needSvc').textContent = svcLabel().toLowerCase();
    $('#dlgNeed').showModal();
  }
  function parseStations(text, old) {
    var out = [], zone = '', oldMap = {}, used = {};
    (old || []).forEach(function (s) { oldMap[s.zone + '|' + s.name.toLowerCase()] = s.id; });
    text.split(/\r?\n/).forEach(function (line) {
      line = line.trim(); if (!line) return;
      if (line.charAt(0) === '#') { zone = line.replace(/^#+\s*/, '').trim(); return; }
      var sv = '', sm = line.match(/\s*\((breakfast|lunch)(?:\s+only)?\)\s*/i);
      if (sm) { sv = sm[1].toLowerCase(); line = (line.slice(0, sm.index) + ' ' + line.slice(sm.index + sm[0].length)).replace(/\s+/g, ' ').trim(); }
      /* a star anywhere on the line ("Greeter *", "Greeter*", "Greeter | 1 *") = must have at least one person */
      var req = /[*★✱]/.test(line);
      if (req) line = line.replace(/\s*[*★✱]+\s*/g, ' ').replace(/\s+/g, ' ').trim();
      var cap = 0, m = line.match(/^(.*?)\s*\|\s*(\d+)\s*$/);
      if (m) { line = m[1]; cap = +m[2]; }
      var names = [line], r = line.match(/^(.*?)(\d+)\s*\.\.\s*(\d+)$/);
      if (r) {
        var a = +r[2], b = +r[3]; names = [];
        if (b >= a && b - a < 300) for (var i = a; i <= b; i++) names.push(r[1] + i);
        else names = [line];
      }
      names.forEach(function (n) {
        var k = zone + '|' + n.toLowerCase(), id = oldMap[k];
        if (!id || used[id]) id = newId();
        used[id] = 1; var st = { id: id, name: n, zone: zone, cap: cap, sv: sv }; if (req) st.req = true; out.push(st);
      });
    });
    return out;
  }
  function stationsText(list) {
    var lines = [], zone = null;
    list.forEach(function (s) {
      if (s.zone !== zone) { zone = s.zone; if (zone) lines.push('# ' + zone); }
      lines.push(s.name + (s.req ? ' *' : '') + (s.sv ? ' (' + s.sv + ' only)' : '') + (s.cap ? ' | ' + s.cap : ''));
    });
    return lines.join('\n');
  }

  /* -------------------------------------------------------------- selectors */
  function inSel(key) { return !S.ui.sel || S.ui.sel.indexOf(key) >= 0; }
  function baseVisible(e) { return !S.hidden[e.id] && (!e.lead || S.ui.leads) && inSel(e.blockKey) && (S.ui.allShifts || inSession(e)); }
  /* placed crew always stay on the board; the service ticks only filter the list on the left */
  function onBoard(e) { return !S.hidden[e.id] && !!(S.assign[e.id] && SM[S.assign[e.id]]); }
  function onDuty(e) { return !S.hidden[e.id] && (!e.lead || S.ui.leads) && (S.ui.allShifts || inSession(e)); }
  /* groups you are working on: any group with someone placed (before the first placement: every group) */
  function startedGroups() {
    var g = {}, any = false;
    S.entries.forEach(function (e) { if (onDuty(e) && stationOf(e)) { g[e.blockKey] = 1; any = true; } });
    return any ? g : null;
  }
  function workSet() {
    var g = startedGroups();
    return S.entries.filter(function (e) { return onBoard(e) || (onDuty(e) && !isPlaced(e) && (!g || g[e.blockKey])); });
  }
  function stationOf(e) { var id = S.assign[e.id], s = id && SM[id]; return s && (!s.sv || s.sv === S.ui.session) ? s : null; }
  function query() { return ($('#q').value || '').trim().toLowerCase(); }
  function matches(e, q) {
    if (!q) return true;
    var b = BM[e.blockKey];
    return (e.name + ' ' + e.tags.join(' ') + ' ' + e.role + ' ' + (b ? b.title : '')).toLowerCase().indexOf(q) >= 0;
  }
  function blockSub(b) {
    var p = [];
    if (b.leads && b.leads.length) p.push('Lead: ' + b.leads.join(' / '));
    (b.subs || []).forEach(function (x) { p.push(x); });
    if (b.timeFrom) p.push('hours as in “' + b.timeFrom + '”');
    return p.join(' · ');
  }
  function tagList(e) { return (e.role ? [e.role] : []).concat(e.tags); }

  var dupMap = {};
  function pkey(n) { return String(n).normalize ? String(n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, '') : String(n).toLowerCase().replace(/[^a-z]+/g, ''); }
  function editDist(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev = [], cur, i, k;
    for (k = 0; k <= b.length; k++) prev[k] = k;
    for (i = 1; i <= a.length; i++) {
      cur = [i]; var best = i;
      for (k = 1; k <= b.length; k++) { cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1)); if (cur[k] < best) best = cur[k]; }
      if (best > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  /* the same person with a corrected spelling: one close match only (1 letter in short names, 2 in long ones) */
  function nearKey(k, keys) {
    var max = k.length >= 12 ? 2 : 1, hit = null;
    for (var i = 0; i < keys.length; i++) { if (keys[i] === k) return k; if (editDist(k, keys[i], max) <= max) { if (hit) return null; hit = keys[i]; } }
    return hit;
  }
  function buildDup() {
    dupMap = {};
    S.entries.filter(onBoard).forEach(function (e) { var s = stationOf(e); if (!s) return; var k = pkey(e.name); (dupMap[k] = dupMap[k] || []).push({ id: e.id, st: s.name }); });
  }
  /* the same person can be written in two places of the schedule (two sheets, or two shifts of one service):
     once one of them is on a station, the person counts as placed and is not offered again */
  function isPlaced(e) { return !!stationOf(e) || (dupMap[pkey(e.name)] || []).some(function (x) { return x.id !== e.id; }); }
  function otherPlaces(e) { return (dupMap[pkey(e.name)] || []).filter(function (x) { return x.id !== e.id; }).map(function (x) { return x.st; }); }
  /* ------------------------------------------------------------------ chips */
  /* ---- remarks: a short note on a person ("training at 10 am"), for the schedule day or for every day */
  function remarkOf(e) {
    var r = S.remarks && S.remarks[pkey(e.name)]; if (!r || !r.t) return '';
    return !r.d || (S.meta && r.d === S.meta.iso) ? r.t : '';
  }
  function cleanRemarks() {   /* day remarks of earlier days are dropped */
    var iso = S.meta && S.meta.iso; if (!S.remarks || !iso) return;
    Object.keys(S.remarks).forEach(function (k) { var r = S.remarks[k]; if (r.d && r.d < iso) delete S.remarks[k]; });
  }
  var remarkFor = null;
  function openRemark(id) {
    var e = S.entries.filter(function (z) { return z.id === id; })[0]; if (!e) return;
    var r = (S.remarks || {})[pkey(e.name)] || {};
    remarkFor = e;
    $('#rmkWho').textContent = e.name;
    $('#rmkText').value = remarkOf(e);
    $('#rmkKeep').checked = !!(r.t && !r.d);
    $('#rmkDel').hidden = !remarkOf(e);
    $('#dlgRemark').showModal(); setTimeout(function () { $('#rmkText').focus(); }, 30);
  }
  function saveRemark(del) {
    var e = remarkFor; if (!e) return;
    var k = pkey(e.name), t = del ? '' : String($('#rmkText').value || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    S.remarks = S.remarks || {};
    if (!t) delete S.remarks[k];
    else S.remarks[k] = { t: t, d: $('#rmkKeep').checked ? '' : ((S.meta && S.meta.iso) || ''), n: e.name, at: Date.now() };
    remarkFor = null; $('#dlgRemark').close(); save(); renderAll();
    toast(t ? 'Remark saved for ' + e.name + '.' : 'Remark removed.');
  }
  function hm2(t) { var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function chipHTML(e, inStation, showSvc) {
    var b = BM[e.blockKey], col = COLORS[(b ? b.color : 0) % COLORS.length];
    var tags = '';
    if (e.role) tags += '<i class="t role">' + esc(e.role) + '</i>';
    e.tags.forEach(function (t) { tags += '<i class="t">' + esc(t) + '</i>'; });
    var other = otherPlaces(e), sub = [];
    if (other.length) tags += '<i class="t dupt">⚠ also ' + esc(other.join(', ')) + '</i>';
    if (showSvc && b) sub.push(b.title.length > 34 ? b.title.slice(0, 33) + '…' : b.title);
    if (e.hours) sub.push(e.hours);
    if (e.paper) sub.push('paper: ' + e.paper);
    if (e.note) sub.push(e.note);
    var rmk = remarkOf(e), ci = checkin(e);
    if (ci) tags += '<i class="t cin">✓ ' + esc(hm2(ci.t)) + '</i>';
    var tip = e.name + (rmk ? '\n📝 ' + rmk : '') + (b ? '\n' + b.title : '') + (e.roleNote ? '\n' + e.roleNote : '') + (e.tables ? '\nTables: ' + e.tables : '') + '\n(' + e.sheet + ', row ' + e.row + ')' + (usualText(pkey(e.name)) ? '\n' + usualText(pkey(e.name)) : '');
    return '<div class="chip' + (selected.has(e.id) ? ' sel' : '') + (e.lead ? ' lead' : '') + (other.length ? ' dup' : '') + '" ' + (CANDRAG ? 'draggable="true" ' : '') + 'data-id="' + esc(e.id) + '" style="--c:' + col + '" aria-label="' + esc(tip) + '">' +
      '<div class="l1"><span class="n">' + esc(e.name) + '</span>' + tags + '</div>' +
      (sub.length ? '<div class="l2">' + esc(sub.join(' · ')) + '</div>' : '') +
      (rmk ? '<div class="rmk" data-act="remark">' + esc(rmk) + '</div>' : '') +
      (inStation ? '<button class="x" data-act="unassign" aria-label="Back to the list">×</button>' : '<button class="mo" data-act="more" aria-label="More">⋯</button>') + '</div>';
  }

  /* ----------------------------------------------------------------- render */
  function renderAll() { index(); buildDup(); renderTop(); renderSide(); renderBoard(); renderSelBar(); renderTabs(); $('#empty').classList.toggle('show', !S.entries.length); $('#btnUndo').disabled = !undoStack.length; }

  function renderTop() {
    var sw = $('#sesSwitch');
    sw.hidden = !S.entries.length;
    $$('#sesSwitch [data-ses]').forEach(function (b) { var on = b.getAttribute('data-ses') === S.ui.session; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    var p = $('#schedPill');
    if (!S.meta) { p.hidden = true; return; }
    var parts = [];
    if (S.meta.title) parts.push('<b>' + esc(S.meta.title.replace(/^M\.?\s*V\.?\s*/i, '')) + '</b>');
    if (S.meta.dateText) parts.push(esc(S.meta.dateText));
    if (S.meta.sea) parts.push(esc(S.meta.sea));
    if (S.fileName) parts.push(esc(S.fileName));
    p.innerHTML = parts.join('<span class="sep">•</span>'); p.hidden = false;
  }

  var TR_G = /\d{1,2}\s*[:.]\s*\d{2}\s*(?:am|pm)?\s*(?:-|–|till|to|until)\s*(?:\d{1,2}\s*[:.]\s*\d{2}\s*(?:am|pm)?|end)/ig;
  function groupName(b) {
    if (/\|ungrouped$/.test(b.key)) return 'Other crew';
    var t = String(b.title || '');
    /* a title typed all in brackets: "(BREAKFAST HC ON DUTY @ 5:30 TILL 11:30) & (BBX Pantry …)" -> the first one */
    if (!/[A-Za-z]{3}/.test(t.replace(/\([^)]*\)/g, ' ').replace(/\b(and)\b/gi, ''))) { var m0 = /\(([^)]*)\)/.exec(t); if (m0) t = m0[1]; }
    t = t.replace(/\([^)]*\)/g, ' ').replace(TR_G, ' ').replace(/\b\d{1,2}\s*[:.]\s*\d{2}\s*(am|pm)?\b/ig, ' ')
      .replace(/\b(on\s+duty|duty|schedule)\b/ig, ' ').replace(/\b(till|to|until)\s+end\b/ig, ' ').replace(/[@&|:]+/g, ' ')
      .replace(/\s*\/\s*/g, ' / ').replace(/\s+[-–]\s*$/, '').replace(/\s{2,}/g, ' ').trim();
    /* words left hanging once the hours are gone: "HC Service from", "… Mess From", "Shoreside Water Station - Page -" */
    for (var dz = 0; dz < 3; dz++) t = t.replace(/(\s+|^)(from|till|until|to|at|on|page|ext\.?|tel\.?)[\s\-–,.\/]*$/i, '').trim();
    t = t.replace(/\s+with\b.*$/i, '').replace(/\s+[-–]\s+/g, ' ').replace(/(\s*\/\s*)+$/, '').replace(/^[\s\-–\/]+|[\s\-–,.\/]+$/g, '').replace(/\s{2,}/g, ' ').trim();
    var ACR = { WFM: 1, BBX: 1, MDR: 1, HC: 1, DR: 1, IC: 1, RM: 1, AM: 1, PM: 1, IN: 0 };
    t = t.split(' ').map(function (w, i) {
      if (w !== w.toUpperCase() || /\./.test(w) || !/^[A-Z']{2,}$/.test(w) || ACR[w]) return w;
      var l = w.toLowerCase(); return i && /^(in|of|and|the|at|to)$/.test(l) ? l : w.charAt(0) + l.slice(1);
    }).join(' ');
    return t || CrewParser.clean(String(b.title || '').replace(/\s*[-–]\s*/g, ' – ')).slice(0, 32);
  }
  function nameIsTime(b) { return !/[A-Za-z]{3,}/.test(String(b.title || '').replace(/\b(am|pm|till|to|until|end)\b/ig, '')); }
  /* one span from the first start to the last end, e.g. "07:30–14:30" */
  function groupHours(b) {
    var t = String(b.title || ''), m = t.match(TR_G);
    if (!m && b.timeFrom) m = String(b.timeFrom).match(TR_G);   /* hours taken from the same duty written elsewhere */
    if (!m) return '';
    var lo = 1e9, hi = -1, fmt = function (x) { var h = Math.floor(x / 60) % 24, mi = x % 60; return ('0' + h).slice(-2) + ':' + ('0' + mi).slice(-2); }, endless = false, parts = [];
    m.forEach(function (x) {
      var p = x.match(/(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?[^\d]*(?:(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?)?/i); if (!p) return;
      var a, z = null;
      if (p[4]) { var rr = rangeMins(p[1], p[2], p[3], p[4], p[5], p[6]); a = rr[0]; z = rr[1]; } else a = mins(p[1], p[2], p[3]);
      if (z === null) endless = true; else parts.push([a, z]);
      lo = Math.min(lo, a); if (z !== null) hi = Math.max(hi, z);
    });
    if (lo === 1e9) return '';
    /* a split shift shows its break: "09:30–11:00 & 11:30–16:00", not one long "09:30–16:00" */
    parts.sort(function (x, y) { return x[0] - y[0]; });
    if (!endless && parts.length >= 2 && parts.every(function (p, i) { return !i || p[0] > parts[i - 1][1]; }))
      return parts.map(function (p) { return fmt(p[0]) + '–' + fmt(p[1]); }).join(' & ');
    return fmt(lo) + (hi > lo ? '–' + fmt(hi) : (endless ? '–end' : ''));
  }
  function groupStart(b) { var h = groupHours(b).match(/^(\d{2}):(\d{2})/); return h ? +h[1] * 60 + +h[2] : firstMins(b.title); }
  /* the same group often appears in both halves of the sheet: one button / one list section for both */
  function mergedGroups() {
    var map = {}, list = [];
    S.blocks.forEach(function (b) {
      var all = S.entries.filter(function (e) { return e.blockKey === b.key && onDuty(e); });
      if (!all.length) return;
      var id = groupName(b).toLowerCase() + '|' + groupHours(b);
      var g = map[id];
      if (!g) { g = map[id] = { id: id, b: b, keys: [], all: 0, left: 0 }; list.push(g); }
      g.keys.push(b.key); g.all += all.length; g.left += all.filter(function (e) { return !isPlaced(e); }).length;
    });
    return list.sort(function (a, c) { return groupStart(a.b) - groupStart(c.b) || a.b.sheetIdx - c.b.sheetIdx || a.b.row - c.b.row; });
  }
  function selHas(keys) { return !!(S.ui.sel && keys.every(function (k) { return S.ui.sel.indexOf(k) >= 0; })); }
  function renderSide() {
    /* group buttons: Everyone + one per shift group of this service */
    var groups = mergedGroups();
    var totalLeft = groups.reduce(function (n, g) { return n + g.left; }, 0);
    var gh = '';
    if (groups.length) {
      gh += '<button class="gbtn all' + (!S.ui.sel ? ' on' : '') + '" data-act="grp" data-k="">' + '<b>Everyone</b><small>' + (totalLeft ? totalLeft + ' to place' : '✓ all placed') + '</small></button>';
      groups.forEach(function (g) {
        var on = selHas(g.keys), hrs = nameIsTime(g.b) ? '' : groupHours(g.b);
        gh += '<button class="gbtn' + (on ? ' on' : '') + (g.left ? '' : ' done') + '" data-act="grp" data-k="' + esc(g.keys.join('#')) + '" style="--c:' + COLORS[g.b.color % COLORS.length] + '" title="' + esc(g.b.title) + '">' +
          '<b>' + esc(groupName(g.b)) + '</b><small>' + (hrs ? esc(hrs) + ' · ' : '') + (g.left ? g.left + ' left' : '✓ done') + '</small></button>';
      });
    }
    $('#groups').innerHTML = gh;
    $('#optLeads').checked = !!S.ui.leads; $('#optAll').checked = !!S.ui.allShifts;
    var listed = S.entries.filter(function (e) { return !e.lead && baseVisible(e); }).length;
    var placedN = S.entries.filter(function (e) { return !e.lead && baseVisible(e) && isPlaced(e); }).length;
    $('#listInfo').innerHTML = S.entries.length ? '<b>' + (listed - placedN) + '</b> to place · ' + placedN + ' placed' : '';
    var nh = Object.keys(S.hidden).filter(function (k) { return S.hidden[k]; }).length;
    $('#hiddenInfo').innerHTML = nh ? nh + ' hidden · <button class="link" data-act="unhide">restore</button>' : '';

    /* pool */
    var q = query(), html = '', any = false;
    groups.forEach(function (g) {
      if (S.ui.sel && !g.keys.some(function (k) { return S.ui.sel.indexOf(k) >= 0; })) return;
      var b = g.b, kk = {}; g.keys.forEach(function (k) { kk[k] = 1; });
      var all = S.entries.filter(function (e) { return kk[e.blockKey] && baseVisible(e); });
      if (!all.length) return;
      var free = all.filter(function (e) { return !isPlaced(e) && matches(e, q); });
      if (q && !free.length) return;
      any = true;
      var closed = S.ui.col[b.key];
      var unassigned = all.filter(function (e) { return !isPlaced(e); }).length;
      var leads = [], subs = [];
      g.keys.forEach(function (k) { var x = BM[k]; if (!x) return; (x.leads || []).forEach(function (l) { if (leads.indexOf(l) < 0) leads.push(l); }); (x.subs || []).forEach(function (s2) { if (subs.indexOf(s2) < 0) subs.push(s2); }); });
      var sub = (leads.length ? 'Lead: ' + leads.join(' / ') : '') + (subs.length ? (leads.length ? ' · ' : '') + subs.join(' · ') : '');
      html += '<div class="grp' + (closed ? ' closed' : '') + '"><div class="grp-h" data-grp="' + esc(b.key) + '"><span class="chev">▾</span><span class="dot" style="--c:' + COLORS[b.color % COLORS.length] + '"></span><div class="tt"><div class="ti">' + esc(/\|ungrouped$/.test(b.key) ? 'Other crew (no header above them in the file)' : b.title) + '</div>' +
        (sub ? '<div class="su">' + esc(sub) + '</div>' : '') + '</div><span class="ct' + (unassigned === 0 ? ' done' : '') + '">' + (unassigned === 0 ? '✓ all placed' : unassigned + ' / ' + all.length) + '</span></div><div class="grp-b">' +
        (free.length ? free.map(function (e) { return chipHTML(e, false, false); }).join('') : '<div class="none">' + (q ? 'No match' : 'Everyone is placed') + '</div>') + '</div></div>';
    });
    var only = S.ui.sel && S.ui.sel.length ? '<div class="onlybar"><span>Showing only <b>' + esc(groups.filter(function (g) { return selHas(g.keys); }).map(function (g) { return groupName(g.b); }).join(', ')) + '</b></span><button class="btn primary sm" data-act="grp" data-k="">Show everyone</button></div>' : '';
    setTimeout(updateJump, 0);
    var ph = '';
    if (q) {
      var hits = S.entries.filter(function (e) { return isPlaced(e) && baseVisible(e) && matches(e, q); });
      if (hits.length) ph = '<div class="qplaced"><b>Already placed</b>' + hits.slice(0, 8).map(function (e) { var s = stationOf(e); return '<button class="qp" data-act="findchip" data-id="' + esc(e.id) + '"><span>' + esc(e.name) + '</span><em>' + esc(s ? s.name : '') + ' ▸</em></button>'; }).join('') + (hits.length > 8 ? '<small>+' + (hits.length - 8) + ' more, blinking on the stations</small>' : '') + '</div>';
      if (hits.length && !html) html = ' ';
    }
    $('#pool').innerHTML = only + ph + (html || '<div class="none" style="padding-top:20px">' + (S.entries.length ? (q ? 'Nobody matches “' + esc(q) + '”.' : 'Nobody to show.') : '') + '</div>') + '<div class="wm">' + esc(CREDIT) + '</div>';
  }

  /* when the names are below what is visible, offer a one-tap jump to them */
  var dragNow = false;
  function updateJump() {
    var sd = $('#side'), pool = $('#pool'), j2 = $('#toList'); if (!sd || !pool || !j2) return;
    if (dragNow) { j2.hidden = true; return; }   /* never change the page in the middle of a drag */
    var n = pool.querySelectorAll('.chip').length;
    var first = pool.querySelector('.chip');
    var below = !!first && first.getBoundingClientRect().top > sd.getBoundingClientRect().bottom - 50;
    j2.hidden = !(n && below) || document.body.getAttribute('data-tab') === 'st' && isPhone();
    if (!j2.hidden) { var sr = sd.getBoundingClientRect(); j2.style.left = (sr.left + sr.width / 2) + 'px'; j2.style.bottom = (window.innerHeight - sr.bottom + (isPhone() ? 70 : 14)) + 'px'; }
    if (!j2.hidden) j2.textContent = '↓ See the ' + n + ' name' + (n > 1 ? 's' : '') + (S.ui.sel ? ' you picked' : '');
  }
  function renderBoard() {
    var ents = workSet(), placed = ents.filter(function (e) { return stationOf(e); }).length, pct = ents.length ? Math.round(placed * 100 / ents.length) : 0;
    var bks = {}; ents.forEach(function (e) { if (stationOf(e)) bks[e.blockKey] = 1; });
    var multi = Object.keys(bks).length > 1;
    var view = S.ui.view === 'map' && window.FloorMap ? 'map' : 'cards';
    var dr = drillOf();
    var html = drillBanner() + '<div id="dbNote"></div><div class="board-h"><h2>' + esc(svcLabel()) + (DRILL ? ' · drill' : '') + ' stations</h2>' +
      (S.entries.length && !DRILL ? '<button class="btn sm drillbtn' + (dr ? ' has' : '') + '" data-act="drill" title="' + (dr ? 'Open the drill board (' + esc(dr.time) + ')' : 'Load the drill exemption list and assign the crew who stay at work') + '">🚨 Drill' + (dr ? ' ' + esc(dr.time) : '') + '</button>' : '') +
      (S.entries.length && !DRILL ? (function () { var d = smartData(S.ui.session).days, ok = d >= SMART_MIN_DAYS; return '<button class="btn sm smartbtn' + (ok ? '' : ' wait') + '" data-act="smart" title="' + (ok ? 'Suggest stations for the crew not placed yet, from their work history' : 'Learns from your history: needs ' + SMART_MIN_DAYS + ' earlier ' + svcs(S.ui.session, 2) + ', ' + d + ' so far') + '">✨ Smart assign' + (ok ? '' : ' · ' + d + '/' + SMART_MIN_DAYS) + '</button>'; })() : '') +
      (S.entries.length ? '<button class="btn sm tlbtn' + (S.ui.tl ? ' on' : '') + '" data-act="tl" title="Show who is on the floor at a chosen time">⏱ Timeline</button>' : '') +
      '<div class="vseg" role="group" aria-label="View"><button data-act="view" data-v="cards" class="' + (view === 'cards' ? 'on' : '') + '">Cards</button><button data-act="view" data-v="map" class="' + (view === 'map' ? 'on' : '') + '">Map</button></div><div id="fitHint" class="fit-hint"></div><div class="prog"><span><b>' + placed + '</b> placed · <b>' + (ents.length - placed) + '</b> left' + (startedGroups() ? ' in the groups you started' : '') + '</span><div class="bar"><i style="width:' + pct + '%"></i></div></div></div>';
    if (S.ui.tl && S.entries.length) html += tlBarHTML();
    if (S.placeholder) html += '<div class="note"><span>These are <b>placeholder stations</b>. Replace them with your own list (and map sections) when you are ready.</span><button class="link" data-act="stations">Edit stations</button></div>';
    var own = S.entries.length && !placed && !DRILL && S.offerOwn && S.meta && S.offerOwn === S.meta.dateText ? ownDays() : [];
    var prev = S.entries.length && !placed && !own.length && !DRILL ? lastDay() : null;
    if (own.length) html += '<div class="note repeat"><span>You already placed crew for <b>' + esc(S.offerOwn) + '</b> before (' + own.map(function (h) { return esc(svcLabel(h.sv)) + ' ' + h.items.length; }).join(', ') + '). Bring those placements back?</span><button class="btn primary sm" data-act="restoreown">Restore ' + esc(S.offerOwn.replace(/\s\d{4}$/, '')) + '</button><button class="link" data-act="noown">No, start empty</button></div>';
    if (prev) html += '<div class="note repeat"><span>Same team as before? Place everyone like <b>' + esc(svcLabel(prev.sv)) + ' of ' + esc(prev.date) + '</b>' + (prev.sea ? ' (' + esc(prev.sea.toLowerCase()) + ')' : '') + '.</span><button class="btn primary sm" data-act="repeatlast">Repeat ' + esc(prev.date.replace(/\s\d{4}$/, '')) + ' · ' + prev.items.length + ' crew</button>' + (otherDays().length > 1 ? '<button class="link" data-act="days">Choose another day…</button>' : '') + '</div>';
    if (!S.stations.length) html += '<div class="note"><span>No stations yet.</span><button class="link" data-act="stations">Add stations</button></div>';
    var zones = [], zi = {}, list = sessStations();
    if (view === 'map') { var mp = mapHTML(list, ents, multi); html += mp.html; list = mp.rest; if (list.length) html += '<div class="zone"><h3>Support · not on the map</h3><div class="grid">' + list.map(function (s) { return cardHTML(s, ents, multi); }).join('') + '</div></div>'; list = []; }
    list.forEach(function (s) { if (!(s.zone in zi)) { zi[s.zone] = zones.length; zones.push({ name: s.zone, items: [] }); } zones[zi[s.zone]].items.push(s); });
    zones.forEach(function (z) {
      html += '<div class="zone">' + (z.name ? '<h3>' + esc(z.name) + '</h3>' : '') + '<div class="grid">';
      z.items.forEach(function (s) { html += cardHTML(s, ents, multi); });
      html += '</div></div>';
    });
    $('#board').innerHTML = html + '<div class="wm">' + esc(CREDIT) + ' · v' + VERSION + '</div>';
    markSearch(); applyTL();
    fitFromSelection(); if (typeof DB !== 'undefined') renderDb();
  }
  function cardHTML(s, ents, multi) {
        var html = '';
        var es = ents.filter(function (e) { return S.assign[e.id] === s.id; });
        var cls = s.cap ? (es.length === s.cap ? ' full' : (es.length > s.cap ? ' over' : '')) : '';
        html += '<div class="st' + (selected.size ? ' armed' : '') + (s.req && !es.length ? ' need' : '') + '" data-st="' + esc(s.id) + '"><div class="st-h"><span class="nm">' + esc(s.name) + '</span>' + (s.req ? '<span class="req" title="' + REQ_TIP + '">*</span>' : '') + '<span class="fit"></span><span class="cnt' + cls + '">' + es.length + (s.cap ? ' / ' + s.cap : '') + '</span></div><div class="slots">' +
          (es.length ? es.map(function (e) { return chipHTML(e, true, multi); }).join('') : '<div class="hint">Drop crew here</div>') + '</div>' + staffHTML(es, s.cap) + '</div>';
        return html;
  }
  /* ---- floor map: each mapped station is a drop / tap target on the room drawing */
  function shortName(n) { var t = String(n).replace(/\s*\([^)]*\)/g, '').trim().split(/\s+/); return t.slice(0, 2).join(' '); }
  function mapHTML(list, ents, multi) {
    var rest = [], zs = '', seen = {}, cstates = {};
    list.forEach(function (s) {
      var k = FloorMap.keyOf(s.name), z = k && FloorMap.ZONES[k];
      if (!z || seen[k]) { rest.push(s); return; }
      seen[k] = 1;
      var es = ents.filter(function (e) { return S.assign[e.id] === s.id; });
      var state = !es.length ? 'empty' : (s.cap && es.length < s.cap ? 'short' : 'ok');
      var small = z.w < 100 || z.h < 70;
      if (z.box) cstates[k] = s.req && !es.length ? 'need' : state;
      zs += '<div class="mz st k-' + k + ' ' + state + (s.req && !es.length ? ' need' : '') + (small ? ' small' : '') + (z.box ? ' curved' : '') + (selected.size ? ' armed' : '') + '" data-st="' + esc(s.id) + '" style="' + FloorMap.pct(z) + '" aria-label="' + esc(s.name + (es.length ? ': ' + es.map(function (e) { return e.name; }).join(', ') : ' (nobody yet)') + (function () { var sf = es.length ? staffing(es) : null; return sf && sf.segs.length > 1 ? '\nOn station: ' + staffText(sf) : ''; })()) + '">' +
        (z.box ? '<div class="mz-in" style="' + FloorMap.innerPct(z) + '">' : '') +
        '<div class="mz-h st-h"><b class="nm">' + esc(s.name) + '</b>' + (s.req ? '<span class="req" title="' + REQ_TIP + '">*</span>' : '') + '<span class="fit"></span><span class="cnt">' + es.length + (s.cap ? '/' + s.cap : '') + '</span></div>' +
        '<div class="mz-n">' + es.map(function (e) { return '<span class="chip mini" ' + (CANDRAG ? 'draggable="true" ' : '') + 'data-id="' + esc(e.id) + '" style="--c:' + COLORS[((BM[e.blockKey] || {}).color || 0) % COLORS.length] + '" aria-label="' + esc(e.name + (remarkOf(e) ? '\n📝 ' + remarkOf(e) : '')) + '">' + (remarkOf(e) ? '<b class="rdot"></b>' : '') + esc(shortName(e.name)) + '</span>'; }).join('') + '</div>' + (z.box ? '</div>' : '') + '</div>';
    });
    var html = '<div class="fm-wrap"><div class="fm">' + FloorMap.svg(cstates) + zs + '</div>' +
      '<div class="fm-legend"><span><i class="lg ok"></i>has crew</span><span><i class="lg short"></i>short of the number set</span><span><i class="lg empty"></i>nobody yet</span><span class="fm-tip">Drop names on an area, or select names and click it.</span></div></div>';
    return { html: html, rest: rest };
  }

  function renderTabs() {
    var ents = workSet(), placed = ents.filter(function (e) { return stationOf(e); }).length;
    $('#tabCrew').textContent = 'Crew · ' + (ents.length - placed); $('#tabSt').textContent = 'Stations · ' + placed + '/' + ents.length;
  }
  function renderSelBar() {
    var n = selected.size, bar = $('#selbar');
    bar.classList.toggle('show', n > 0);
    var onSt = document.body.getAttribute('data-tab') === 'st';
    $('.go', bar).classList.toggle('gone', !(isPhone() && !onSt));
    if (n) $('#selTxt').textContent = isPhone() ? (onSt ? n + ' selected · tap a station' : n + ' selected') : n + ' selected · click a station to place them, or drag';
    /* which shift: on a phone the groups are on the other tab, so it is written in the bar */
    var sh = selShifts();
    $('#selShift').textContent = sh.length ? (sh.length === 1 ? 'Shift: ' : 'Shifts: ') + sh.map(function (b) { var h = nameIsTime(b) ? '' : groupHours(b); return groupName(b) + (h ? ' · ' + h : ''); }).join(' / ') : '';
    $('#selShift').hidden = !n || !sh.length;
  }
  function selShifts() {
    var seen = {}, out = [];
    var em = {}; if (selected.size) S.entries.forEach(function (x) { if (selected.has(x.id)) em[x.id] = x; });
    selected.forEach(function (id) { var e = em[id], b = e && BM[e.blockKey]; if (b && !seen[b.key]) { seen[b.key] = 1; out.push(b); } });
    return out;
  }
  /* the selected crew's shift group blinks in the list, so you see where they come from */
  function markShifts() {
    var keys = {}; selShifts().forEach(function (b) { keys[b.key] = 1; });
    var first = null;
    $$('#groups .gbtn').forEach(function (g) {
      var ks = (g.getAttribute('data-k') || '').split('#'), on = ks.some(function (k) { return keys[k]; });
      if (on && !g.classList.contains('shiftfind')) { g.classList.remove('shiftfind'); void g.offsetWidth; }
      g.classList.toggle('shiftfind', on); if (on && !first) first = g;
    });
    $$('#pool .grp').forEach(function (g) { var h = $('.grp-h', g); g.classList.toggle('shiftfind', !!(h && keys[h.getAttribute('data-grp')])); });
    if (first && !isPhone()) { var box = $('#groups'), r = first.getBoundingClientRect(), rb = box.getBoundingClientRect(); if (r.top < rb.top || r.bottom > rb.bottom) first.scrollIntoView({ block: 'nearest' }); }
  }
  /* ---- hover card: where the person comes from and where they have worked */
  var hovT = null, hovId = null, CANHOVER = window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches;
  function hoverHTML(e) {
    var b = BM[e.blockKey], s = stationOf(e), rmk = remarkOf(e), k = pkey(e.name), sv = S.ui.session;
    var hrs = (e.hours || (b && !nameIsTime(b) ? groupHours(b) : '')) + (e.also ? ' & ' + e.also.replace(/\s*\(.*$/, '') : '');
    var h = '<div class="hv-n">' + esc(e.name) + (e.role ? ' <i class="t role">' + esc(e.role) + '</i>' : '') + '</div>';
    h += '<div class="hv-r"><span>From the list</span><b style="--c:' + COLORS[((b || {}).color || 0) % COLORS.length] + '">' + esc(b ? (/\|ungrouped$/.test(b.key) ? 'Other crew (no header)' : b.title) : '—') + '</b></div>';
    if (hrs) h += '<div class="hv-r"><span>Hours</span><b>' + esc(hrs) + '</b></div>';
    h += '<div class="hv-r"><span>' + (DRILL ? 'Drill station' : 'Station') + '</span><b>' + (s ? esc(s.name) : '<em>not placed yet</em>') + '</b></div>';
    if (e.tables) h += '<div class="hv-r"><span>Tables</span><b>' + esc(e.tables) + '</b></div>';
    if (rmk) h += '<div class="hv-rmk">📝 ' + esc(rmk) + '</div>';
    var cs = crewStats(k, sv), csAll = cs ? null : crewStats(k);
    var c = cs || csAll;
    if (c) {
      var lbl = cs ? svcs(sv, c.total) : 'services';
      h += '<div class="hv-h">History · ' + c.total + ' ' + lbl + (cs ? '' : ' (other service)') + '</div><div class="hv-st">' +
        c.stations.slice(0, 4).map(function (x) { var w = Math.round(x.n / c.total * 100); return '<div><span>' + esc(x.st) + '</span><i><u style="width:' + w + '%"></u></i><em>×' + x.n + '</em></div>'; }).join('') + '</div>' +
        '<div class="hv-last">Last: ' + c.recent.slice(0, 3).map(function (r) { return esc(shortDate(r.date)) + ' ' + esc(r.st); }).join(' · ') + '</div>';
    } else h += '<div class="hv-h">History</div><div class="hv-last">No earlier days saved yet.</div>';
    var other = otherPlaces(e); if (other.length) h += '<div class="hv-warn">⚠ Same name also placed at ' + esc(other.join(', ')) + '</div>';
    if (e.sheet) h += '<div class="hv-src">Schedule: ' + esc(e.sheet) + ', row ' + esc(e.row) + '</div>';
    return h;
  }
  function hideHover() { clearTimeout(hovT); hovId = null; if (typeof hovShown !== 'undefined') hovShown = null; var hv = $('#hov'); if (hv) hv.classList.remove('show'); }
  function showHover(chip, x, y) {
    var id = chip.getAttribute('data-id'), e = S.entries.filter(function (z) { return z.id === id; })[0]; if (!e) return;
    var hv = $('#hov'); hv.innerHTML = hoverHTML(e); hv.classList.add('show');
    var w = hv.offsetWidth, hh = hv.offsetHeight, px = x + 16, py = y + 14;
    if (px + w > innerWidth - 8) px = Math.max(8, x - w - 12);
    if (py + hh > innerHeight - 8) py = Math.max(8, y - hh - 12);
    hv.style.left = px + 'px'; hv.style.top = py + 'px';
  }
  if (CANHOVER) {
    var hovShown = null;
    function hovAt(ev) {
      var c = ev.target.closest && ev.target.closest('.chip[data-id]');
      if (!c || dragNow || document.querySelector('dialog[open]') || ev.buttons) { if (hovId || hovShown) { hideHover(); hovShown = null; } return; }
      var id = c.getAttribute('data-id');
      if (hovShown === id) return;
      clearTimeout(hovT); hovId = id;
      if (hovShown) { hideHover(); hovShown = null; hovId = id; }
      var x = ev.clientX, y = ev.clientY;
      hovT = setTimeout(function () { if (hovId === id && c.isConnected) { showHover(c, x, y); hovShown = id; } }, 450);
    }
    document.addEventListener('mouseover', hovAt);
    document.addEventListener('mousemove', hovAt, { passive: true });
    ['mousedown', 'dragstart', 'scroll', 'wheel', 'keydown', 'contextmenu'].forEach(function (t) { document.addEventListener(t, hideHover, true); });
    document.addEventListener('mouseleave', hideHover);
  }

  /* ---- timeline: who is on the floor at the time on the slider */
  var TL_WIN = { breakfast: [5 * 60, 11 * 60 + 30], lunch: [11 * 60 + 30, 16 * 60] }, tlT = null, tlSv = null;
  function tlWin() { return TL_WIN[S.ui.session] || TL_WIN.breakfast; }
  function tlNow() {
    var w = tlWin(), d = new Date(), m = d.getHours() * 60 + d.getMinutes();
    return m >= w[0] && m <= w[1] ? Math.floor(m / 15) * 15 : w[0];
  }
  function tlTime() { if (tlT == null || tlSv !== S.ui.session) { tlT = tlNow(); tlSv = S.ui.session; } return tlT; }
  function tlBarHTML() {
    var w = tlWin(), t = tlTime(), ticks = '';
    for (var h = Math.ceil(w[0] / 60) * 60; h <= w[1]; h += 60) ticks += '<span style="left:' + ((h - w[0]) / (w[1] - w[0]) * 100) + '%">' + fmtMin(h) + '</span>';
    return '<div class="tlbar"><div class="tl-top"><b id="tlTime">' + fmtMin(t) + '</b><span id="tlSum"></span><button class="btn sm tlnow" data-act="tlnow">Now</button></div>' +
      '<div class="tl-track"><input type="range" id="tlR" min="' + w[0] + '" max="' + w[1] + '" step="15" value="' + t + '" aria-label="Time on the floor"><div class="tl-ticks">' + ticks + '</div></div></div>';
  }
  /* on duty at minute t: true, false, or null when their hours are not known */
  function onAt(e, t) {
    var rs = rangesOf(e, null, true); if (!rs.length) return null;
    return rs.some(function (r) { return r[0] <= t && t < r[1]; });
  }
  function tlWhy(e, t) {
    var rs = rangesOf(e, null, true); if (!rs.length) return '';
    var next = rs.filter(function (r) { return r[0] > t; }).map(function (r) { return r[0]; });
    if (next.length) { var n = Math.min.apply(null, next); return (rs.some(function (r) { return r[1] <= t; }) ? 'back ' : 'from ') + fmtMin(n); }
    return 'off ' + fmtMin(Math.max.apply(null, rs.map(function (r) { return r[1]; })));
  }
  function applyTL() {
    var board = $('#board'); if (!board) return;
    board.classList.toggle('tl', !!S.ui.tl);
    if (!S.ui.tl) { $$('#board .tlc').forEach(function (x) { x.remove(); }); return; }
    var t = tlTime(), em = {}; S.entries.forEach(function (e) { em[e.id] = e; });
    $$('#board .chip[data-id]').forEach(function (c) {
      var e = em[c.getAttribute('data-id')], on = e ? onAt(e, t) : null;
      c.classList.toggle('tl-off', on === false); c.classList.toggle('tl-unk', on === null);
      if (on === false) c.setAttribute('data-tl', tlWhy(e, t)); else c.removeAttribute('data-tl');
    });
    var crew = {}, short = 0;
    $$('#board .st[data-st]').forEach(function (box) {
      var sid = box.getAttribute('data-st'), s = SM[sid]; if (!s) return;
      var who = {}; S.entries.forEach(function (e) { if (S.assign[e.id] === sid && onAt(e, t) !== false) { who[pkey(e.name)] = 1; crew[pkey(e.name)] = 1; } });
      var n = Object.keys(who).length, need = s.cap || (s.req ? 1 : 0), isShort = need && n < need;
      if (isShort) short++;
      box.classList.toggle('tl-short', !!isShort); box.classList.toggle('tl-empty', !n);
      var h = $('.st-h', box), tag = $('.tlc', box);
      if (!tag && h) { tag = document.createElement('span'); tag.className = 'tlc'; h.appendChild(tag); }
      if (tag) tag.textContent = n + (need ? '/' + need : '') + ' now';
    });
    var n = Object.keys(crew).length;
    if ($('#tlTime')) $('#tlTime').textContent = fmtMin(t);
    if ($('#tlSum')) $('#tlSum').innerHTML = '<b>' + n + '</b> crew on the floor' + (short ? ' · <span class="tl-warn">' + short + ' station' + (short > 1 ? 's' : '') + ' short</span>' : '');
  }

  /* search: placed crew who match blink on the stations */
  function markSearch() {
    var q = query(), em = {}, first = null;
    if (q) S.entries.forEach(function (e) { if (isPlaced(e) && matches(e, q)) em[e.id] = 1; });
    $$('#board .chip[data-id]').forEach(function (c) {
      var on = !!em[c.getAttribute('data-id')];
      if (on && !c.classList.contains('qhit')) { void c.offsetWidth; }
      c.classList.toggle('qhit', on); if (on && !first) first = c;
    });
    return first;
  }
  function findChip(id) {
    if (isPhone() && document.body.getAttribute('data-tab') !== 'st') $('[data-act=tab-st]').click();
    setTimeout(function () {
      var c = $('#board .chip[data-id="' + id + '"]'); if (!c) return;
      c.scrollIntoView({ block: 'center', behavior: 'smooth' });
      c.classList.remove('qfind'); void c.offsetWidth; c.classList.add('qfind');
      setTimeout(function () { c.classList.remove('qfind'); }, 2600);
    }, 60);
  }
  function refreshSelClasses() {
    $$('.chip').forEach(function (c) { c.classList.toggle('sel', selected.has(c.getAttribute('data-id'))); });
    $$('.st').forEach(function (c) { c.classList.toggle('armed', selected.size > 0); });
    renderSelBar(); markShifts(); fitFromSelection();
  }

  /* ------------------------------------------------------------ crew history */
  /* where each person has worked, built from the saved days (today's open service is left out) */
  var HX = null;
  function hist() {
    if (HX) return HX;
    HX = {};
    var d = S.meta && S.meta.dateText, sv = S.ui.session;
    (S.history || []).forEach(function (h) {
      if (h.date === d && (h.sv || sv) === sv) return;
      h.items.forEach(function (it) { (HX[it.k] = HX[it.k] || { n: it.n, list: [] }).list.push({ date: h.date, iso: h.iso || '', sv: h.sv || '', st: it.st, z: it.z }); });
    });
    Object.keys(HX).forEach(function (k) { HX[k].list.sort(function (a, b) { return (b.iso || '').localeCompare(a.iso || ''); }); });
    return HX;
  }
  function crewStats(k, sv) {
    var H = hist(), x = H[k];
    if (!x) { var nk = k.length > 6 ? nearKey(k, Object.keys(H)) : null; x = nk && H[nk]; }
    if (!x) return null;
    var list = sv ? x.list.filter(function (r) { return (r.sv || sv) === sv; }) : x.list;   /* old records without a service count for both */
    if (!list.length) return null;
    x = { n: x.n, list: list };
    var by = {};
    x.list.forEach(function (r) {
      var s = by[r.st] || (by[r.st] = { st: r.st, z: r.z, n: 0, b: 0, l: 0, last: r.date });
      s.n++; if (r.sv === 'breakfast') s.b++; if (r.sv === 'lunch') s.l++;
    });
    var arr = Object.keys(by).map(function (s) { return by[s]; }).sort(function (a, b) { return b.n - a.n || a.st.localeCompare(b.st); });
    return { name: x.n, total: x.list.length, stations: arr, recent: x.list.slice(0, 12) };
  }
  function shortDate(d) { return String(d || '').replace(/^\w+,\s*/, '').replace(/\s\d{4}$/, ''); }
  function usualText(k) {
    var cs = crewStats(k); if (!cs) return '';
    return 'Worked before: ' + cs.stations.slice(0, 3).map(function (s) { return s.st + ' ×' + s.n; }).join(', ') + ' (last ' + shortDate(cs.recent[0].date) + ')';
  }
  /* badges on the stations for the person being placed */
  function showFit(id) {
    var e = id && S.entries.filter(function (z) { return z.id === id; })[0];
    var cs = e ? crewStats(pkey(e.name)) : null, by = {}, max = 0;
    if (cs) cs.stations.forEach(function (s) { by[s.st.toLowerCase()] = s; if (s.n > max) max = s.n; });
    /* history from before the split: "ST 1-2" counts for both ST 1 and ST 2 */
    Object.keys(by).forEach(function (k) {
      var m = /^st\s*(\d)\s*-\s*(\d)$/.exec(k); if (!m) return;
      [m[1], m[2]].forEach(function (d) { var k2 = 'st ' + d, o = by[k]; if (SM && Object.keys(SM).some(function (id) { return SM[id].name.toLowerCase() === k2; })) { var x = by[k2]; by[k2] = x ? { st: x.st, n: x.n + o.n, last: x.last > o.last ? x.last : o.last } : { st: k2, n: o.n, last: o.last }; if (by[k2].n > max) max = by[k2].n; } });
    });
    document.body.classList.toggle('fitting', !!e);
    $$('.st').forEach(function (el) {
      var s = SM[el.getAttribute('data-st')], f = $('.fit', el); if (!f || !s) return;
      var r = e && by[s.name.toLowerCase()];
      f.textContent = r ? r.n + '×' : '';
      f.title = r ? e.name + ' worked here ' + r.n + ' time' + (r.n > 1 ? 's' : '') + ', last ' + r.last : '';
      el.classList.toggle('best', !!(r && r.n === max && max > 0));
    });
    var hint = $('#fitHint');
    if (hint) hint.innerHTML = e ? (cs ? '<b>' + esc(e.name) + '</b> has worked here before: the numbers show how often.' : '<b>' + esc(e.name) + '</b> has no history yet.') + ' <button class="link" data-act="crewhist" data-k="' + esc(pkey(e.name)) + '">Full history</button>' : '';
  }
  function fitFromSelection() { showFit(selected.size === 1 ? Array.from(selected)[0] : null); }
  var crewSel = null, crewSv = null;
  function openCrew(k) {
    crewSel = k || crewSel; crewSv = crewSv || S.ui.session;
    /* opened for one person: show their record even if it is all in the other service */
    if (k && crewSv !== 'all' && !crewStats(k, crewSv) && crewStats(k)) crewSv = 'all';
    $('#crewQ').value = ''; renderCrew();
    if (!$('#dlgCrew').open) $('#dlgCrew').showModal();
    setTimeout(function () {
      var row = $('#crewList .on'); if (row) row.scrollIntoView({ block: 'nearest' });
      if (k && innerWidth <= 760) { var d = $('#crewDetail'); if (d) d.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    }, 30);
  }
  function renderCrew() {
    var q = ($('#crewQ').value || '').trim().toLowerCase(), H = hist(), fsv = crewSv === 'all' ? null : crewSv;
    $$('#crewSv button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-sv') === (crewSv || 'all')); });
    var today = {}; S.entries.forEach(function (e) { if (!e.lead && !S.hidden[e.id]) today[pkey(e.name)] = e.name; });
    var keys = Object.keys(H); Object.keys(today).forEach(function (k) { if (!H[k]) keys.push(k); });
    var rows = keys.map(function (k) { var cs = crewStats(k, fsv); return { k: k, n: cs ? cs.name : today[k], cs: cs, on: !!today[k] }; })
      .filter(function (r) { return !q || r.n.toLowerCase().indexOf(q) >= 0; })
      .sort(function (a, b) { return (b.on - a.on) || ((b.cs ? b.cs.total : 0) - (a.cs ? a.cs.total : 0)) || a.n.localeCompare(b.n); });
    if (!crewSel || !rows.some(function (r) { return r.k === crewSel; })) crewSel = rows[0] ? rows[0].k : null;
    $('#crewList').innerHTML = rows.length ? rows.map(function (r) {
      return '<button type="button" class="cr' + (r.k === crewSel ? ' on' : '') + '" data-act="crewpick" data-k="' + esc(r.k) + '"><b>' + esc(r.n) + '</b><small>' +
        (r.cs ? r.cs.total + '× · mostly ' + esc(r.cs.stations[0].st) : 'no history yet') + (r.on ? ' · on today' : '') + '</small></button>';
    }).join('') : '<p class="none">Nobody matches.</p>';
    var sel = rows.filter(function (r) { return r.k === crewSel; })[0], h = '';
    if (sel && sel.cs) {
      var cs = sel.cs, max = cs.stations[0].n;
      h = '<h3>' + esc(cs.name) + '</h3><p class="sub">' + cs.total + ' ' + (fsv ? svcLabel(fsv).toLowerCase() + (cs.total > 1 ? (fsv === 'lunch' ? 'es' : 's') : '') : 'service' + (cs.total > 1 ? 's' : '')) + ' on record</p>' +
        '<table class="ht"><thead><tr><th>Station</th><th>Times</th>' + (fsv ? '' : '<th>Bfast</th><th>Lunch</th>') + '<th>Last</th></tr></thead><tbody>' +
        cs.stations.map(function (s) { return '<tr><td>' + esc(s.st) + (s.z ? ' <small>' + esc(s.z) + '</small>' : '') + '</td><td><span class="hbar"><i style="width:' + Math.round(s.n * 100 / max) + '%"></i></span>' + s.n + '</td>' + (fsv ? '' : '<td>' + (s.b || '') + '</td><td>' + (s.l || '') + '</td>') + '<td>' + esc(shortDate(s.last)) + '</td></tr>'; }).join('') +
        '</tbody></table><h4>Recent</h4><ul class="hr">' + cs.recent.map(function (r) { return '<li><span>' + esc(shortDate(r.date)) + (r.sv ? ' · ' + svcLabel(r.sv) : '') + '</span><b>' + esc(r.st) + '</b></li>'; }).join('') + '</ul>';
    } else if (sel) h = '<h3>' + esc(sel.n) + '</h3><p class="sub">' + (fsv && crewStats(sel.k) ? 'No ' + svcLabel(fsv).toLowerCase() + ' history yet. Switch to ' + (fsv === 'breakfast' ? 'Lunch' : 'Breakfast') + ' or Both above.' : 'No history yet. It builds up as you assign.') + '</p>';
    $('#crewDetail').innerHTML = h || '<p class="sub">No crew history yet. Every service you assign is recorded here.</p>';
  }

  /* ------------------------------------------------------------ day history */
  /* Every day's placements are kept (by crew name, shift and station name) so a later day can repeat them. */
  function recordDay() {
    if (DRILL) return;   /* the drill board is not a day's work */
    var d = S.meta && S.meta.dateText; if (!d || !S.entries.length) return;
    index();
    var items = [];
    var sv = S.ui.session;
    S.entries.forEach(function (e) { var s = stationOf(e); if (!s || S.hidden[e.id]) return; items.push({ n: e.name, k: pkey(e.name), sh: shiftOf(e), st: s.name, z: s.zone }); });
    if (!items.length && S.offerOwn === d) return;   /* the earlier placements of this day are still on offer: keep them */
    S.history = (S.history || []).filter(function (h) { return !(h.date === d && (h.sv || sv) === sv); });
    if (items.length) S.history.push({ date: d, iso: S.meta.iso || '', sea: S.meta.sea || '', sv: sv, ts: Date.now(), items: items });
    S.history.sort(function (a, b) { return (b.iso || '').localeCompare(a.iso || '') || b.ts - a.ts; });
    if (S.history.length > 800) S.history.length = 800;   /* about a year of breakfasts and lunches */
  }
  function ownDays() { var d = S.meta && S.meta.dateText; return (S.history || []).filter(function (h) { return h.date === d && h.items.length; }); }
  function restoreOwn() {
    var own = ownDays(), cur = S.ui.session, n = 0;
    own.forEach(function (h) { switchSession(h.sv || cur, true); n += applyDay(h, true, true) || 0; });
    switchSession(cur, true); delete S.offerOwn; undoStack = []; undoBy = {}; commit();
    toast('Restored ' + n + ' placements for ' + (S.meta ? S.meta.dateText : '') + '.');
  }
  function otherDays() { var d = S.meta && S.meta.dateText, sv = S.ui.session; return (S.history || []).filter(function (h) { return h.date !== d && h.items.length && (!h.sv || h.sv === sv); }); }
  function lastDay() {
    var o = otherDays(), iso = S.meta && S.meta.iso;
    var before = iso ? o.filter(function (h) { return h.iso && h.iso < iso; }) : [];
    return before[0] || o[0] || null;
  }
  /* ---- Repeat, step 1: work out what repeating a day would do, without changing anything */
  function findStationLike(it, taken) {
    var c = sessStations().filter(function (s) { return s.name.toLowerCase() === String(it.st).toLowerCase(); });
    var hit = c.filter(function (s) { return s.zone === it.z; })[0] || c[0] || null;
    if (hit) return hit;
    /* a day saved when ST 1-2 was one station: share its crew over ST 1 and ST 2 */
    var m = /^st\s*(\d)\s*-\s*(\d)$/i.exec(String(it.st).trim()); if (!m) return null;
    var parts = sessStations().filter(function (s) { var n = s.name.replace(/\s+/g, ' ').trim().toLowerCase(); return n === 'st ' + m[1] || n === 'st ' + m[2]; });
    if (!parts.length) return null;
    var cnt = function (s) { return (taken[s.id] || 0); };
    return parts.reduce(function (a, b) { return cnt(b) < cnt(a) ? b : a; });
  }
  function planRepeat(h) {
    index(); buildDup();
    var plan = { h: h, same: [], shift: [], noStation: [], fresh: [], gone: [], already: 0 };
    var groups = {}; h.items.forEach(function (it) { (groups[it.k] = groups[it.k] || []).push({ it: it, used: false }); });
    var todayCount = {}, todayKeys = {};
    S.entries.forEach(function (e) { todayKeys[pkey(e.name)] = 1; if (!S.hidden[e.id] && inSession(e)) todayCount[pkey(e.name)] = (todayCount[pkey(e.name)] || 0) + 1; });
    var taken = {}; Object.keys(S.assign).forEach(function (id) { taken[S.assign[id]] = (taken[S.assign[id]] || 0) + 1; });
    var seenKey = {};
    S.entries.forEach(function (e) {
      if (e.lead || S.hidden[e.id] || !inSession(e)) return;
      if (isPlaced(e)) { plan.already++; var g0 = groups[pkey(e.name)]; if (g0) g0.forEach(function (x) { x.used = true; }); return; }
      var k = pkey(e.name), g = groups[k];
      if (!g) { var nk = nearKey(k, Object.keys(groups).filter(function (q) { return !todayKeys[q]; })); g = nk && groups[nk]; }
      if (!g) { if (!seenKey[k]) plan.fresh.push({ e: e }); seenKey[k] = 1; return; }
      var sh = shiftOf(e), free = g.filter(function (x) { return !x.used; });
      var pick = free.filter(function (x) { return x.it.sh === sh; })[0], kind = 'same';
      if (!pick && todayCount[k] === 1 && free.length) { pick = free[0]; kind = pick.it.sh && sh && pick.it.sh !== sh ? 'shift' : 'same'; }
      if (!pick) { if (!seenKey[k] && !g.some(function (x) { return x.used; })) plan.fresh.push({ e: e }); seenKey[k] = 1; return; }
      pick.used = true; seenKey[k] = 1;
      var st = findStationLike(pick.it, taken);
      if (!st) { plan.noStation.push({ e: e, it: pick.it }); return; }
      taken[st.id] = (taken[st.id] || 0) + 1;
      plan[kind].push({ e: e, st: st, it: pick.it, was: pick.it.sh, now: sh });
    });
    Object.keys(groups).forEach(function (k) { groups[k].forEach(function (x) { if (!x.used && !todayKeys[k]) plan.gone.push(x.it); }); });
    /* each station: that day's count, today after repeating, the number set */
    var before = {}; h.items.forEach(function (it) { before[it.st] = (before[it.st] || 0) + 1; });
    plan.stations = sessStations().map(function (s) {
      var now = taken[s.id] || 0;
      return { s: s, was: before[s.name] || 0, now: now };
    }).filter(function (x) { return x.was !== x.now || (x.s.req && !x.now) || (x.s.cap && x.now < x.s.cap && x.was); });
    return plan;
  }
  /* ---- Smart assign: puts the crew who are not placed yet where they fit best, learned from the history */
  var SMART_MIN_DAYS = 5;
  function svcs(sv, n) { var w = SVC[sv].toLowerCase(); return n === 1 ? w : w + (/(ch|sh|s|x)$/.test(w) ? 'es' : 's'); }
  function smartData(sv) {
    var d = S.meta && S.meta.dateText, days = (S.history || []).filter(function (h) { return h.date !== d && (!h.sv || h.sv === sv) && h.items.length; });
    days = days.slice().sort(function (a, b) { return (b.iso || '').localeCompare(a.iso || ''); }).slice(0, 60);
    var person = {}, station = {};
    days.forEach(function (h, di) {
      var cnt = {};
      h.items.forEach(function (it) {
        var p = person[it.k] = person[it.k] || { total: 0, at: {}, last: {} };
        p.total++; p.at[it.st] = (p.at[it.st] || 0) + 1; if (!(it.st in p.last)) p.last[it.st] = di;
        cnt[it.st] = (cnt[it.st] || 0) + 1;
      });
      Object.keys(cnt).forEach(function (st) { var s = station[st] = station[st] || { days: 0, sum: 0, people: {} }; s.days++; s.sum += cnt[st]; });
      h.items.forEach(function (it) { var s = station[it.st]; s.people[it.k] = (s.people[it.k] || 0) + 1; });
    });
    Object.keys(station).forEach(function (st) {
      var s = station[st], counts = Object.keys(s.people).map(function (k) { return s.people[k]; }).sort(function (a, b) { return b - a; });
      s.avg = s.sum / Math.max(1, days.length);
      /* a specialist station: most of its shifts are done by a few regulars (Omelette, Coffee Brew…) */
      var tot = counts.reduce(function (a, b) { return a + b; }, 0), top = counts.slice(0, Math.max(2, Math.ceil(s.avg * 1.5))).reduce(function (a, b) { return a + b; }, 0);
      s.special = days.length >= SMART_MIN_DAYS && tot >= 6 && top / tot >= 0.75;
    });
    /* if nearly every station looks that way, the team simply doesn't rotate: then none is a specialist */
    var sk = Object.keys(station), sp = sk.filter(function (st) { return station[st].special; });
    if (sp.length > Math.max(2, sk.length * 0.35)) sp.forEach(function (st) { station[st].special = false; });
    return { days: days.length, person: person, station: station };
  }
  function smartPlan(mode) {
    index(); buildDup();
    var sv = S.ui.session, D = smartData(sv), plan = { mode: mode, days: D.days, picks: [], left: [] };
    var stations = sessStations(), cur = {};
    stations.forEach(function (s) { cur[s.id] = S.entries.filter(function (e) { return S.assign[e.id] === s.id; }); });
    var target = {};
    stations.forEach(function (s) { var h = D.station[s.name]; target[s.id] = s.cap || (h ? Math.max(1, Math.round(h.avg)) : (s.req ? 1 : 0)); });
    var seen = {}, pool = S.entries.filter(function (e) {
      if (e.lead || S.hidden[e.id] || !inSession(e) || isPlaced(e)) return false;
      var k = pkey(e.name); if (seen[k]) return false; seen[k] = 1; return true;
    });
    function need(s) { return target[s.id] - cur[s.id].length; }
    /* time covered: how much of this station's time with fewer than its number this person would fill */
    function gapFill(e, s) {
      var r = rangesOf(e); if (!r.length) return 0;
      var mine = cur[s.id].map(function (x) { return rangesOf(x); }), gain = 0, t0 = SVC_WIN[sv][0], t1 = SVC_WIN[sv][1];
      for (var t = t0; t < t1; t += 15) {
        var mid = t + 7, on = r.some(function (x) { return mid >= x[0] && mid < x[1]; });
        if (!on) continue;
        var n = mine.filter(function (rr) { return !rr.length || rr.some(function (x) { return mid >= x[0] && mid < x[1]; }); }).length;
        if (n < target[s.id]) gain += 15;
      }
      return gain;
    }
    function score(e, s) {
      var p = D.person[pkey(e.name)] || { total: 0, at: {}, last: {} }, st = D.station[s.name], times = p.at[s.name] || 0, why = [];
      if (st && st.special && !times) return null;              /* regulars only on specialist stations */
      var sc = 0, share = p.total ? times / p.total : 0;
      if (mode === 'rotate') {
        sc += times ? 30 : 10;                                    /* knows the station a little */
        var lst = p.last[s.name], mine = Object.keys(p.last).map(function (x) { return p.last[x]; }), latest = mine.length ? Math.min.apply(null, mine) : -1;
        if (lst === latest) sc -= 60;                             /* where they worked last time: move them on */
        else if (lst != null && lst <= latest + 2) sc -= 25;
        if (times) why.push('worked here ' + times + '×' + (p.last[s.name] > 1 ? ', not recently' : ''));
        else why.push('new station for them (rotation)');
      } else {
        sc += share * 100 + Math.min(times, 10) * 3;
        if (p.last[s.name] === 0) sc += 15;
        if (times) why.push(times === p.total ? 'always here (' + times + ' ' + svcs(sv, times) + ')' : 'here ' + times + ' of their ' + p.total + ' ' + svcs(sv, p.total));
        else if (p.total) why.push('usually elsewhere: no better place left');
        else why.push('no history yet');
      }
      var g = gapFill(e, s);
      if (g) { sc += Math.min(g, 240) / 6; }
      if (s.req && !cur[s.id].length) { sc += 40; why.push('must-staff station'); }
      if (!rangesOf(e).length) sc -= 5;
      return { sc: sc, why: why.join(' · ') };
    }
    var guard = 0;
    while (pool.length && guard++ < 1000) {
      var open = stations.filter(function (s) { return need(s) > 0; });
      if (!open.length) break;
      var best = null;
      pool.forEach(function (e) {
        open.forEach(function (s) {
          var r = score(e, s); if (!r) return;
          var pri = (s.req && !cur[s.id].length ? 1000 : 0) + need(s) * 4;
          var v = r.sc + pri;
          if (!best || v > best.v) best = { e: e, s: s, v: v, why: r.why };
        });
      });
      if (!best) break;
      plan.picks.push({ e: best.e, st: best.s, why: best.why });
      cur[best.s.id].push(best.e);
      pool.splice(pool.indexOf(best.e), 1);
    }
    plan.left = pool;
    plan.short = stations.filter(function (s) { return need(s) > 0; }).map(function (s) { return { s: s, n: cur[s.id].length, t: target[s.id] }; });
    plan.target = target;
    return plan;
  }

  /* ---- the review window shared by Repeat and Smart assign */
  var review = null;
  function rowHTML(id, name, right, sub, checked, cls) {
    return '<label class="rv-row ' + (cls || '') + '">' + (id ? '<input type="checkbox" data-rv="' + esc(id) + '"' + (checked ? ' checked' : '') + '>' : '<span class="rv-dot"></span>') +
      '<span class="rv-n"><b>' + esc(name) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span><span class="rv-st">' + esc(right || '') + '</span></label>';
  }
  function section(title, cls, rows, open, note) {
    if (!rows.length) return '';
    return '<details class="rv-sec ' + cls + '"' + (open ? ' open' : '') + '><summary><b>' + rows.length + '</b> ' + title + '</summary>' + (note ? '<p class="rv-note">' + note + '</p>' : '') + rows.join('') + '</details>';
  }
  function openRepeat(h) {
    var days = otherDays(); if (!h) h = lastDay();
    if (!h) { toast('No earlier ' + svcLabel().toLowerCase() + ' saved yet. Days are saved automatically as you assign.'); return; }
    var p = planRepeat(h);
    review = { kind: 'repeat', plan: p };
    $('#rvTitle').textContent = 'Repeat ' + svcLabel(h.sv) + ' of ' + h.date;
    $('#rvDay').innerHTML = days.map(function (x, i) { return '<option value="' + i + '"' + (x === h ? ' selected' : '') + '>' + esc(x.date) + (x.sea ? ' · ' + esc(x.sea) : '') + ' · ' + x.items.length + ' crew</option>'; }).join('');
    $('#rvDayRow').hidden = days.length < 2;
    var smart = smartData(S.ui.session).days >= SMART_MIN_DAYS;
    var h1 = '<p class="rv-sum">Today\'s schedule compared with <b>' + esc(h.date) + '</b>: ' + (p.same.length + p.shift.length) + ' can go back to the same station' + (p.already ? ', ' + p.already + ' already placed today (kept)' : '') + '.</p>';
    h1 += section('same people, same place', 'ok', p.same.map(function (x) { return rowHTML(x.e.id, x.e.name, x.st.name, x.now, true); }), false);
    h1 += section('on a different shift today', 'warn', p.shift.map(function (x) { return rowHTML(x.e.id, x.e.name, x.st.name, 'was ' + (x.was || '?') + ' → now ' + (x.now || '?'), true, 'warn'); }), true, 'Same station as before, but their hours changed. Untick anyone who should go elsewhere.');
    h1 += section('not on today\'s schedule', 'bad', p.gone.map(function (it) { return rowHTML('', it.n, it.st, 'was ' + (it.sh || 'on duty'), false, 'bad'); }), true, 'Their stations lose them. See the station changes below.');
    h1 += section('not placed on that day (new or unplaced)', 'new', p.fresh.map(function (x) { return rowHTML('', x.e.name, 'to place', shiftOf(x.e), false, 'new'); }), true, smart ? 'Tick <b>Smart-assign the rest</b> below to place them too.' : 'They stay in the list for you to place.');
    h1 += section('station no longer on the list', 'bad', p.noStation.map(function (x) { return rowHTML('', x.e.name, x.it.st, 'stays in the list', false, 'bad'); }), true);
    h1 += section('station changes', 'st', p.stations.map(function (x) {
      var flag = x.s.req && !x.now ? 'must-staff, empty' : (x.now < x.was ? 'short ' + (x.was - x.now) : (x.now > x.was ? '+' + (x.now - x.was) : ''));
      return rowHTML('', x.s.name, x.was + ' → ' + x.now, flag, false, x.now < x.was || (x.s.req && !x.now) ? 'bad' : '');
    }), true);
    $('#rvBody').innerHTML = h1;
    $('#rvSmartRow').hidden = !(smart && (p.fresh.length || p.gone.length));
    $('#rvSmart').checked = false;
    $('#rvKeepRow').hidden = false;
    $('#rvModeRow').hidden = true;
    countReview();
    if (!$('#dlgReview').open) $('#dlgReview').showModal();
  }
  function openSmart(mode) {
    var sv = S.ui.session, D = smartData(sv);
    if (D.days < SMART_MIN_DAYS) { toast('Smart assign learns from your history: it needs ' + SMART_MIN_DAYS + ' earlier ' + svcs(sv, 2) + ', there ' + (D.days === 1 ? 'is 1' : 'are ' + D.days) + ' so far.'); return; }
    mode = mode || (S.ui.smartMode || 'best');
    var p = smartPlan(mode);
    review = { kind: 'smart', plan: p };
    $('#rvTitle').textContent = 'Smart assign · ' + svcLabel();
    $('#rvDayRow').hidden = true; $('#rvSmartRow').hidden = true; $('#rvKeepRow').hidden = true; $('#rvModeRow').hidden = false;
    $$('#rvMode button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-mode') === mode); });
    var by = {}; p.picks.forEach(function (x) { (by[x.st.name] = by[x.st.name] || []).push(x); });
    var h1 = '<p class="rv-sum">Learned from <b>' + p.days + '</b> earlier ' + svcs(sv, p.days) + '. ' + p.picks.length + ' suggested placements' + (p.left.length ? '; ' + p.left.length + ' left in the list because every station already has its usual number' : '') + '. Untick any you don\'t want.</p>';
    h1 += sessStations().filter(function (s) { return by[s.name]; }).map(function (s) {
      return section(esc(s.name) + ' <span class="rv-tg">' + (S.entries.filter(function (e) { return S.assign[e.id] === s.id; }).length + by[s.name].length) + ' / ' + p.target[s.id] + '</span>', 'ok', by[s.name].map(function (x) { return rowHTML(x.e.id, x.e.name, x.st.name, x.why, true); }), true);
    }).join('');
    h1 += section('stations still short', 'bad', p.short.map(function (x) { return rowHTML('', x.s.name, x.n + ' / ' + x.t, x.s.req ? 'must-staff' : 'nobody suitable left', false, 'bad'); }), true);
    h1 += section('not placed', 'new', p.left.map(function (e) { return rowHTML('', e.name, 'stays in the list', shiftOf(e), false, 'new'); }), false);
    $('#rvBody').innerHTML = h1 || '<p class="rv-sum">Nothing to suggest: everyone on duty is already placed.</p>';
    countReview();
    if (!$('#dlgReview').open) $('#dlgReview').showModal();
  }
  function countReview() {
    var n = $$('#rvBody input[data-rv]:checked').length + ($('#rvSmart').checked && !$('#rvSmartRow').hidden ? 1 : 0);
    $('#rvGo').textContent = review && review.kind === 'smart' ? 'Place ' + $$('#rvBody input[data-rv]:checked').length + ' crew' : 'Place ' + $$('#rvBody input[data-rv]:checked').length + ' crew' + ($('#rvSmart').checked && !$('#rvSmartRow').hidden ? ' + smart-assign the rest' : '');
    $('#rvGo').disabled = !n;
  }
  function applyReview() {
    if (!review) return;
    var on = {}; $$('#rvBody input[data-rv]:checked').forEach(function (c) { on[c.getAttribute('data-rv')] = 1; });
    snap();
    var n = 0, p = review.plan;
    if (review.kind === 'repeat') {
      if (!$('#rvKeep').checked) setAssign({});
      p.same.concat(p.shift).forEach(function (x) { if (on[x.e.id]) { S.assign[x.e.id] = x.st.id; n++; } });
    } else p.picks.forEach(function (x) { if (on[x.e.id]) { S.assign[x.e.id] = x.st.id; n++; } });
    var also = review.kind === 'repeat' && $('#rvSmart').checked && !$('#rvSmartRow').hidden;
    commit();
    $('#dlgReview').close();
    if (also) { var sp = smartPlan(S.ui.smartMode || 'best'); snap(); sp.picks.forEach(function (x) { S.assign[x.e.id] = x.st.id; }); commit(); n += sp.picks.length; }
    toast((review.kind === 'repeat' ? 'Repeated ' + p.h.date + ': ' : 'Smart assign: ') + n + ' placed.', 'Undo', undo);
    review = null;
  }
  function applyDay(h, keepToday, quiet) {
    if (!h) return null;
    snap();
    if (!keepToday) setAssign({});
    index();
    function findSt(it) {
      var c = sessStations().filter(function (s) { return s.name.toLowerCase() === it.st.toLowerCase(); });
      var hit = c.filter(function (s) { return s.zone === it.z; })[0] || c[0] || null;
      if (hit) return hit;
      /* a day saved when ST 1-2 was one station: share its crew over ST 1 and ST 2 */
      var m = /^st\s*(\d)\s*-\s*(\d)$/i.exec(it.st.trim()); if (!m) return null;
      var parts = sessStations().filter(function (s) { var n = s.name.replace(/\s+/g, ' ').trim().toLowerCase(); return n === 'st ' + m[1] || n === 'st ' + m[2]; });
      if (!parts.length) return null;
      var cnt = function (s) { return Object.keys(S.assign).filter(function (id) { return S.assign[id] === s.id; }).length; };
      return parts.reduce(function (a, b) { return cnt(b) < cnt(a) ? b : a; });
    }
    var groups = {}; h.items.forEach(function (it) { (groups[it.k] = groups[it.k] || []).push({ it: it, used: false }); });
    var todayCount = {}, todayKeys = {}; S.entries.forEach(function (e) { todayKeys[pkey(e.name)] = 1; if (!S.hidden[e.id] && inSession(e)) todayCount[pkey(e.name)] = (todayCount[pkey(e.name)] || 0) + 1; });
    var placed = 0, noStation = {};
    S.entries.forEach(function (e) {
      if (S.hidden[e.id] || !inSession(e) || (S.assign[e.id] && SM[S.assign[e.id]])) return;
      var g = groups[pkey(e.name)];
      if (!g) { var nk = nearKey(pkey(e.name), Object.keys(groups).filter(function (q) { return !todayKeys[q]; })); g = nk && groups[nk]; }
      if (!g) return;
      var sh = shiftOf(e), free = g.filter(function (x) { return !x.used; });
      var pick = free.filter(function (x) { return x.it.sh === sh; })[0];
      if (!pick && todayCount[pkey(e.name)] === 1) pick = free[0];   /* only one entry today: shift may be written differently */
      if (!pick) return;
      var st = findSt(pick.it);
      if (!st) { noStation[pick.it.st] = 1; return; }
      pick.used = true; S.assign[e.id] = st.id; placed++;
    });
    if (quiet) return placed;
    commit();
    var used = {}; S.entries.forEach(function (e) { if (stationOf(e)) used[e.blockKey] = 1; });
    var left = S.entries.filter(function (e) { return used[e.blockKey] && !e.lead && !S.hidden[e.id] && !isPlaced(e); }).length, ns = Object.keys(noStation);
    toast('Repeated ' + svcLabel(h.sv) + ' of ' + h.date + ': ' + placed + ' placed' + (left ? ' · ' + left + ' new in those services' : '') + (ns.length ? ' · no station named ' + ns.join(', ') : ''), 'Undo', undo);
    return placed;
  }
  function openDays() {
    var days = otherDays();
    if (!days.length) { toast('No other days saved yet. Days are saved automatically as you assign.'); return; }
    var sug = lastDay();
    $('#daysList').innerHTML = days.map(function (h, i) {
      return '<label class="day"><input type="radio" name="day" value="' + i + '"' + (h === sug ? ' checked' : '') + '><span><b>' + esc(h.date) + '</b>' + (h.sea ? ' · ' + esc(h.sea) : '') + (h.sv ? ' · ' + svcLabel(h.sv) : '') + '<small>' + h.items.length + ' crew placed</small></span></label>';
    }).join('');
    $('#dlgDays').showModal();
  }

  function switchSession(k, silent) {
    if (!SVC[k] || k === S.ui.session) return;
    if (DRILL) leaveDrill(true);
    S.assigns[S.ui.session] = S.assign;
    undoBy[S.ui.session] = undoStack; undoStack = undoBy[k] || [];   /* each service has its own undo */
    S.ui.session = k; S.assign = S.assigns[k] || (S.assigns[k] = {}); HX = null;
    S.ui.sel = null; selected.clear();
    if (!silent) { save(); renderAll(); }
  }
  function relabelDate(newIso) {
    var oldText = S.meta.dateText, newText = longDate(newIso);
    if (oldText === newText) return;
    var taken = (S.history || []).some(function (h) { return h.date === newText; });
    if (taken && !window.confirm(newText + ' already has saved assignments. Replace them with this schedule?')) return;
    S.history = (S.history || []).filter(function (h) { return h.date !== oldText && h.date !== newText; });
    if (loadSnap && loadSnap.date === oldText) S.history = S.history.concat(loadSnap.entries);   /* the old date keeps what it had before this file */
    S.meta.iso = newIso; S.meta.dateText = newText;
    loadSnap = { date: newText, at: Date.now(), entries: [] };
    commit(); toast('Schedule date set to ' + newText + '.'); askSession();
  }
  function askSession() {
    $('#sesDate').textContent = S.meta && S.meta.dateText ? S.meta.dateText + (S.meta.sea ? ' · ' + S.meta.sea : '') : 'no date';
    if (!S.entries.length) return;
    $('#sesB').textContent = sessionCount('breakfast') + ' crew';
    $('#sesL').textContent = sessionCount('lunch') + ' crew';
    $$('#dlgSession [data-ses]').forEach(function (b) { b.classList.toggle('cur', b.getAttribute('data-ses') === S.ui.session); });
    var d = $('#dlgSession'); if (!d.open) d.showModal();
  }

  /* ------------------------------------------------------------- database */
  var DB = CrewDB.create({
    getState: function () { return S; },
    setState: function (o) { S = upgrade(o); sessCache = {}; HX = null; selected.clear(); undoStack = []; undoBy = {}; save(); renderAll(); retiredNote(); },
    onStatus: function () { renderDb(); }
  });
  window.__dbSave = function () { DB.changed(); };
  window.__dbFlush = function () { DB.flush(); };
  function dbRun(p, okMsg) {
    p.then(function () { renderDb(); if ($('#dlgDb').open) $('#dlgDb').close(); toast(okMsg); })
     .catch(function (e) { if (e && e.name === 'AbortError') return; renderDb(); toast((e && e.message) || 'Could not use that file.'); });
  }
  function timeOf(t) { return t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''; }
  /* ================================================================ ReCrew Scheduler
     recrew_db.js next to the app holds the days planned in ReCrew Scheduler. The W.F.M crew of a day are read
     from it as from a schedule file; a day opened from it follows the changes made there (placements are kept,
     matched by name and shift, as for a corrected schedule). */
  var RC = null, rcBusy = false, rcEmptyAt = '';
  function rcUi() { var b = $('#rcBtn'), e = $('#rcEmpty'); if (b) b.hidden = !RC; if (e) e.hidden = !RC; }
  function rcOpen(iso, quiet) {
    if (!RC || !iso) return false;
    var res = RecrewLink.toResult(RC, iso);
    if (!res.entries.filter(function (e) { return !e.lead; }).length) { if (!quiet) toast('Nobody is on a W.F.M duty on ' + longDate(iso) + ' in ReCrew Scheduler yet.'); return false; }
    loadParsed(res, 'ReCrew Scheduler', { iso: iso, source: 'recrew', quiet: quiet, sig: RecrewLink.signature(RC, iso) });
    return true;
  }
  /* today when it is planned, else the next planned day, else the last one */
  function rcPickDay() {
    var ds = RecrewLink.days(RC).filter(function (d) { return d.crew; }), t = isoOf(new Date());
    if (!ds.length) return '';
    var on = ds.filter(function (d) { return d.iso >= t; });
    return on.length ? on[0].iso : ds[ds.length - 1].iso;
  }
  function rcCheck(first) {
    if (rcBusy || !window.RecrewLink) return; rcBusy = true;
    RecrewLink.loadBeside().then(function (db) {
      rcBusy = false; RC = db; rcUi();
      if (!db) return;
      /* this computer has not been given the folder yet: Crew Assigner's data in recrew_db is still read */
      if (first && db.assigner && !DB.info.recrew) {
        var d = CrewDB.unwrap(db.assigner);
        if (d && (db.assigner.savedAt || 0) > (S.savedAt || 0)) { S = upgrade(CrewDB.merge(S, d)); sessCache = {}; save(); renderAll(); }
      }
      if (S.meta && S.meta.source === 'recrew' && S.meta.iso) {
        var sig = RecrewLink.signature(db, S.meta.iso);
        if (sig === S.meta.rcSig) return;
        if (!rcOpen(S.meta.iso, true) && rcEmptyAt !== S.meta.iso + sig) { rcEmptyAt = S.meta.iso + sig; toast('ReCrew Scheduler: nobody is on a W.F.M duty on ' + S.meta.dateText + ' now. The board is left as it was.'); }
        return;
      }
      if (first && !S.entries.length) rcOpen(rcPickDay(), false);
    }, function () { rcBusy = false; });
  }
  function openRcDays() {
    if (!RC) { toast('recrew_db.js was not found next to this app. Keep CrewAssigner.html in the folder of ReCrewScheduler.html.'); return; }
    var t = isoOf(new Date()), cur = S.meta && S.meta.source === 'recrew' ? S.meta.iso : '';
    var ds = RecrewLink.days(RC);
    var kind = function (d) { return ({ sea: 'Sea day', port: 'Port', turn: 'Turnaround' }[d.kind] || '') + (d.port ? ' · ' + d.port : ''); };
    $('#rcBody').innerHTML = '<p style="margin-top:0">The W.F.M crew of a day planned in ReCrew Scheduler. Changes made there show up here by themselves; placements are kept.</p>' +
      (ds.length ? '<div class="rc-days">' + ds.slice().reverse().map(function (d) {
        return '<button type="button" class="rc-day' + (d.iso === cur ? ' cur' : '') + (d.crew ? '' : ' none') + '"' + (d.crew ? ' data-act="rcday" data-iso="' + d.iso + '"' : ' disabled') + '><b>' + esc(longDate(d.iso)) + '</b><span class="k">' + esc(kind(d)) + '</span>' +
          (d.iso === t ? '<span class="tag">today</span>' : '') + (d.iso === cur ? '<span class="tag">open</span>' : '') +
          '<span class="n">' + (d.crew ? d.crew + ' crew · ' + d.groups + ' W.F.M dut' + (d.groups === 1 ? 'y' : 'ies') : 'nobody on the W.F.M') + '</span></button>';
      }).join('') + '</div>' : '<p class="muted">No days are planned in ReCrew Scheduler yet.</p>');
    $('#dlgRecrew').showModal();
  }
  /* keep this app's database in recrew_db.js: the folder ReCrew Scheduler was given, or picked now */
  function useRecrewDb() {
    return RecrewLink.getDir().then(function (dir) {
      return dir ? { dir: dir, picked: false } : RecrewLink.pick().then(function (d) { return { dir: d, picked: true }; });
    }).then(function (o) {
      return RecrewLink.has(o.dir).then(function (ok) {
        if (!ok) throw new Error('There is no recrew_db.js in ' + o.dir.name + '. Pick the folder of ReCrew Scheduler, or open ReCrew Scheduler there first.');
        if (o.picked) RecrewLink.putDir(o.dir);
        return DB.useRecrew(o.dir);
      });
    });
  }

  /* ================================================================ cloud sync
     The board is shared as small items, each decided on its own (newest wins):
       st                       the station list
       day                      the schedule of the day (a later date always wins)
       as:<date>:<service>:<id> where one person is placed (station name), per service
       hid:<date>:<id>          "hide – not crew"
       h:<date>:<service>       a finished day in the history
       rmk:<person>             a remark
       nt:<date>:<service>      notes for the next day (printed on the sheets)                 */
  var SYNC = null, FUTURE_KEY = 'crewAssigner.syncFuture';
  /* ---- the board of one service in a compact form, for the crew page and the manager page */
  function snapshot(sv, forCrew) {
    index(); buildDup();
    var A = (S.assigns || {})[sv] || {}, byId = {}, placedKey = {};
    S.stations.forEach(function (s) { byId[s.id] = s; });
    var stations = S.stations.filter(function (s) { return !s.sv || s.sv === sv; });
    S.entries.forEach(function (e) { if (A[e.id] && byId[A[e.id]]) placedKey[pkey(e.name)] = 1; });
    var people = [];
    S.entries.forEach(function (e) {
      if (S.hidden[e.id]) return;
      var s = byId[A[e.id]];
      if (!s && (e.lead || !inSession(e, sv) || placedKey[pkey(e.name)])) return;   /* the same person listed twice: once is enough */
      var b = BM[e.blockKey], p = { id: e.id, n: e.name, st: s ? s.name : '', z: s ? s.zone : '', g: b ? groupName(b) : '', h: rangesOf(e, sv) };
      if (e.role) p.r = e.role;
      if (!forCrew && remarkOf(e)) p.rm = remarkOf(e);
      people.push(p);
    });
    return {
      iso: S.meta.iso, date: S.meta.dateText, sv: sv, svc: SVC[sv],
      stations: stations.map(function (s) { var o = { name: s.name, zone: s.zone }; if (s.cap) o.cap = s.cap; if (s.req) o.req = 1; return o; }),
      people: people
    };
  }
  /* check-ins are made on the manager page (or from the chip menu here): { iso, breakfast: {id: {t, by}}, lunch: {…} } */
  function checkin(e, sv) { var c = S.checkins; return c && S.meta && c.iso === S.meta.iso && c[sv || S.ui.session] ? c[sv || S.ui.session][e.id] : null; }
  function setCheckin(id, on) {
    var iso = S.meta && S.meta.iso; if (!iso) return;
    if (!S.checkins || S.checkins.iso !== iso) S.checkins = { iso: iso, breakfast: {}, lunch: {} };
    var m = S.checkins[S.ui.session] = S.checkins[S.ui.session] || {};
    if (on) m[id] = { t: Date.now(), by: (SYNC && SYNC.config().user) || 'this device' }; else delete m[id];
    save(); renderAll();
  }
  function publish() {
    if (!S.entries.length) { toast('Open a schedule first.'); return; }
    if (!SYNC || !SYNC.isOn()) { toast('Connect to the cloud first (cloud button), then publish.'); return; }
    var sv = S.ui.session, snap = snapshot(sv, true);
    snap.at = Date.now(); snap.by = SYNC.config().user || '';
    S.pub = S.pub || {}; S.pub[S.meta.iso + ':' + sv] = snap;
    Object.keys(S.pub).forEach(function (k) { if (k.slice(0, 10) < S.meta.iso) delete S.pub[k]; });
    save(); SYNC.syncNow();
    var placedN = snap.people.filter(function (p) { return p.st; }).length;
    toast(svcLabel() + ' published to the crew page: ' + placedN + ' crew on stations.');
  }
  function syncItems() {
    var o = {}, iso = S.meta && S.meta.iso;
    o.st = { v: S.stations, t0: S.stAt || 0 };
    if (iso && S.entries.length) {
      o.day = { v: { iso: iso, meta: S.meta, entries: S.entries, blocks: S.blocks, fileName: S.fileName || '' }, r: iso, t0: S.meta.loadedAt || 0 };
      var byId = {}; S.stations.forEach(function (s) { byId[s.id] = s; });
      ['breakfast', 'lunch'].forEach(function (sv) {
        var A = (S.assigns || {})[sv] || {};
        Object.keys(A).forEach(function (id) { var s = byId[A[id]]; if (s) o['as:' + iso + ':' + sv + ':' + id] = { v: { st: s.name, z: s.zone }, t0: S.savedAt || 0 }; });
      });
      Object.keys(S.hidden || {}).forEach(function (id) { if (S.hidden[id]) o['hid:' + iso + ':' + id] = { v: 1, t0: S.savedAt || 0 }; });
    }
    (S.history || []).forEach(function (h) {
      var v = {}; Object.keys(h).forEach(function (k) { if (k !== 'ts') v[k] = h[k]; });
      o['h:' + (h.iso || h.date) + ':' + (h.sv || '')] = { v: v, t0: h.ts || 0 };
    });
    Object.keys(S.remarks || {}).forEach(function (k) { var r = S.remarks[k]; o['rmk:' + k] = { v: r, t0: r.at || 0 }; });
    Object.keys(S.notes || {}).forEach(function (k) { if (/^\d{4}-\d\d-\d\d:/.test(k)) o['nt:' + k] = { v: S.notes[k], t0: S.notes[k].at || 0 }; });
    if (iso && S.entries.length) {
      /* what the manager page shows, kept up to date with every change */
      ['breakfast', 'lunch'].forEach(function (sv) { o['live:' + iso + ':' + sv] = { v: snapshot(sv, false), t0: S.savedAt || 0 }; });
      if (S.checkins && S.checkins.iso === iso) ['breakfast', 'lunch'].forEach(function (sv) { var m = S.checkins[sv] || {}; Object.keys(m).forEach(function (id) { o['ci:' + iso + ':' + sv + ':' + id] = { v: m[id], t0: m[id].t || 0 }; }); });
    }
    Object.keys(S.pub || {}).forEach(function (k) { o['pub:' + k] = { v: S.pub[k], t0: S.pub[k].at || 0 }; });
    if (S.crewCode) o['cfg:crew'] = { v: { code: S.crewCode.code }, t0: S.crewCode.at || 0 };
    return o;
  }
  /* only today's placements and remarks are ever removed through the cloud; old days just stay in the history */
  function syncCanDelete(k) {
    var iso = S.meta && S.meta.iso;
    return k.indexOf('rmk:') === 0 || (!!iso && (k.indexOf('as:' + iso + ':') === 0 || k.indexOf('hid:' + iso + ':') === 0 || k.indexOf('ci:' + iso + ':') === 0));
  }
  function futureGet() { try { return JSON.parse(localStorage.getItem(FUTURE_KEY) || 'null') || { iso: '', items: {} }; } catch (e) { return { iso: '', items: {} }; } }
  function futureSet(f) { try { localStorage.setItem(FUTURE_KEY, JSON.stringify(f)); } catch (e) { } }
  /* the same stations can have other ids on another device: keep every placement on the station of the same name */
  function adoptStations(list) {
    var old = {}; S.stations.forEach(function (s) { old[s.id] = s; });
    var find = function (s) { return list.filter(function (x) { return x.name === s.name && x.zone === s.zone; })[0] || list.filter(function (x) { return x.name === s.name; })[0]; };
    ['breakfast', 'lunch'].forEach(function (sv) {
      var A = (S.assigns || {})[sv] || {};
      Object.keys(A).forEach(function (id) { var s = old[A[id]], n = s && find(s); if (n) A[id] = n.id; else if (!list.some(function (x) { return x.id === A[id]; })) delete A[id]; });
    });
    S.stations = list; index();
  }
  function stationIdFor(v) {
    var c = S.stations.filter(function (s) { return s.name === v.st && s.zone === v.z; })[0] || S.stations.filter(function (s) { return s.name === v.st; })[0];
    return c ? c.id : null;
  }
  function applyAsItem(sv, id, v) {
    var A = S.assigns[sv] = S.assigns[sv] || {};
    if (v === null || v === undefined) { delete A[id]; return true; }
    if (!S.entries.some(function (e) { return e.id === id; })) return false;
    var sid = stationIdFor(v); if (!sid) return false;
    A[id] = sid; return true;
  }
  function syncApply(changes) {
    var applied = [], iso = S.meta && S.meta.iso, f = futureGet(), dayNote = '', order = { st: 0, day: 1 };
    changes = changes.slice().sort(function (a, b) { return (order[a.k] === undefined ? 2 : order[a.k]) - (order[b.k] === undefined ? 2 : order[b.k]); });
    S.assigns = S.assigns || { breakfast: {}, lunch: {} };
    changes.forEach(function (c) {
      var k = c.k, v = c.v;
      if (k === 'st') { if (Array.isArray(v) && v.length) { adoptStations(v); S.stAt = c.t; applied.push(k); } return; }
      if (k === 'day') {
        if (!v || !v.iso || !Array.isArray(v.entries)) return;
        if (!iso || !S.entries.length || v.iso > iso) {
          S.entries = v.entries; S.blocks = v.blocks || []; S.meta = v.meta; S.fileName = v.fileName || '';
          S.assigns = { breakfast: {}, lunch: {} }; S.hidden = {}; delete S.offerOwn; selected.clear(); undoStack = []; undoBy = {};
          iso = v.iso; index(); cleanRemarks();
          if (f.iso === iso) Object.keys(f.items).forEach(function (fk) { var p = fk.split(':'); applyFutureItem(p, fk.slice(p.slice(0, 3).join(':').length + 1), f.items[fk]); });
          f = { iso: '', items: {} };
          dayNote = 'The schedule for ' + (v.meta && v.meta.dateText || v.iso) + ' came in from ' + (c.who || 'another device') + '.';
          applied.push(k);
        } else if (v.iso === iso) {
          var ids = {}; v.entries.forEach(function (e) { ids[e.id] = 1; });
          S.entries = v.entries; S.blocks = v.blocks || []; S.meta = v.meta; S.fileName = v.fileName || '';
          ['breakfast', 'lunch'].forEach(function (sv) { var A = S.assigns[sv] || {}; Object.keys(A).forEach(function (id) { if (!ids[id]) delete A[id]; }); });
          index(); applied.push(k);
        }
        return;
      }
      var p = k.split(':');
      if (p[0] === 'as' || p[0] === 'hid') {
        var rest = k.slice(p.slice(0, p[0] === 'as' ? 3 : 2).join(':').length + 1);
        if (p[1] === iso) { if (p[0] === 'as' ? applyAsItem(p[2], rest, v) : (v ? (S.hidden[rest] = 1) : delete S.hidden[rest], true)) applied.push(k); }
        else if (!iso || p[1] > iso) { if (f.iso !== p[1]) f = p[1] > (f.iso || '') ? { iso: p[1], items: {} } : f; if (f.iso === p[1]) f.items[k] = v; }
        return;
      }
      if (p[0] === 'h') {
        if (!v) return;
        var rec = JSON.parse(JSON.stringify(v)); rec.ts = c.t;
        S.history = (S.history || []).filter(function (h) { return !((h.iso || h.date) === (rec.iso || rec.date) && (h.sv || '') === (rec.sv || '')); });
        S.history.push(rec); S.history.sort(function (a, b) { return (b.iso || '').localeCompare(a.iso || '') || b.ts - a.ts; });
        HX = null; applied.push(k); return;
      }
      if (p[0] === 'ci') {
        if (p[1] !== iso) return;
        if (!S.checkins || S.checkins.iso !== iso) S.checkins = { iso: iso, breakfast: {}, lunch: {} };
        var cm = S.checkins[p[2]] = S.checkins[p[2]] || {}, cid = k.slice(p.slice(0, 3).join(':').length + 1);
        if (v) cm[cid] = v; else delete cm[cid];
        applied.push(k); return;
      }
      if (p[0] === 'pub') { if (v && p[1] >= (iso || '')) { S.pub = S.pub || {}; S.pub[p[1] + ':' + p[2]] = v; applied.push(k); } return; }
      if (k === 'cfg:crew') { if (v && v.code) { S.crewCode = { code: v.code, at: c.t }; applied.push(k); } return; }
      if (p[0] === 'live') return;    /* made from the board itself: nothing to take in */
      if (p[0] === 'nt') { S.notes = S.notes || {}; var nk = k.slice(3); if (v) S.notes[nk] = v; else delete S.notes[nk]; applied.push(k); return; }
      if (p[0] === 'rmk') { S.remarks = S.remarks || {}; var pk = k.slice(4); if (v) S.remarks[pk] = v; else delete S.remarks[pk]; applied.push(k); return; }
    });
    function applyFutureItem(p, rest, v) { if (p[0] === 'as') applyAsItem(p[2], rest, v); else if (v) S.hidden[rest] = 1; }
    futureSet(f);
    S.assign = S.assigns[S.ui.session] = S.assigns[S.ui.session] || {};
    if (DRILL) S.assign = DRILL.assign;   /* the drill board stays open */
    if (applied.length) { save(); renderAll(); if (dayNote) toast(dayNote); }
    return applied;
  }
  function renderSync(s) {
    var p = $('#syncPill'); if (!p) return;
    s = s || (SYNC ? SYNC.status() : { state: 'off' });
    var txt = { off: 'Cloud off', ok: 'Synced', syncing: 'Syncing…', waiting: 'Sync waiting', offline: 'Offline', key: 'Sync key?', error: 'Sync problem' }[s.state] || '';
    if ((s.state === 'offline' || s.state === 'waiting') && s.pending) txt += ' · ' + s.pending;
    p.className = 'dbpill sync ' + s.state; $('#syncTxt').textContent = txt;
    p.title = s.state === 'offline' ? 'No connection: changes are kept here and sent when back online' + (s.pending ? ' (' + s.pending + ' waiting)' : '') : s.state === 'ok' ? 'In step with the cloud' + (s.last ? ' · ' + timeOf(s.last) : '') : (s.error || 'Cloud sync');
    if ($('#dlgSync') && $('#dlgSync').open) fillSync();
  }
  function hostedUrl() { return /^https?:$/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname) ? location.origin : ''; }
  function fillSync() {
    var c = SYNC.config(), s = SYNC.status();
    $('#syncUrl').value = $('#syncUrl').value || c.url || hostedUrl() || (/^https?:$/.test(location.protocol) ? location.origin : '');
    $('#syncUrlRow').hidden = !!hostedUrl() && !c.url;
    var st = { off: 'Not connected. Changes stay on this device.', ok: 'Connected as <b>' + esc(c.user) + '</b>. In step with the cloud' + (c.last ? ' (last ' + timeOf(c.last) + ')' : '') + '.', syncing: 'Connected as <b>' + esc(c.user) + '</b>. Syncing…', waiting: (c.pending || 0) + ' change(s) waiting to be sent.', offline: 'No connection right now. ' + (c.pending ? c.pending + ' change(s) are kept on this device and sent when you are back online.' : 'Everything is kept on this device.'), key: 'The sync key was not accepted (wrong, or cancelled by the admin).', error: 'The cloud answered with a problem: ' + esc(s.error || '') }[s.state] || '';
    $('#syncState').innerHTML = st;
    $('#syncState').className = 'dbcard ' + (s.state === 'ok' || s.state === 'syncing' ? 'ok' : (s.state === 'off' ? '' : 'warn'));
    $('#syncConnected').hidden = !SYNC.isOn(); $('#syncSetup').hidden = SYNC.isOn();
    $('#syncPages').hidden = !SYNC.isOn();
    $('#syncAdmin').hidden = !(SYNC.isOn() && c.admin);
    $('#syncDev').textContent = c.device;
    if (!$('#crewCode').matches(':focus')) $('#crewCode').value = (S.crewCode && S.crewCode.code) || '';
    $('#crewLinks').innerHTML = c.url ? 'Crew page: <b>' + esc(c.url) + '/crew</b> · Manager page: <b>' + esc(c.url) + '/manager</b>' : '';
  }
  function openSync() { $('#syncKey').value = ''; $('#syncUrl').value = ''; $('#newKeyOut').hidden = true; fillSync(); $('#dlgSync').showModal(); if (SYNC.isOn() && SYNC.config().admin) loadKeys(); }
  function loadKeys() {
    $('#keyList').innerHTML = '<li class="muted">Loading…</li>';
    SYNC.api('/api/keys').then(function (j) {
      $('#keyList').innerHTML = (j.keys || []).length ? j.keys.map(function (k) { return '<li class="' + (k.revoked ? 'rev' : '') + '"><b>' + esc(k.name) + '</b> <span>' + esc(k.id) + '… · ' + new Date(k.created).toLocaleDateString() + (k.revoked ? ' · cancelled' : '') + '</span>' + (k.revoked ? '' : '<button type="button" class="link" data-act="keyrevoke" data-id="' + esc(k.id) + '">Cancel key</button>') + '</li>'; }).join('') : '<li class="muted">No keys yet. Create one for each manager below.</li>';
    }, function (e) { $('#keyList').innerHTML = '<li class="muted">Could not load the keys: ' + esc(e.message) + '</li>'; });
  }
  function renderDb() {
    var D = DB.info, pill = $('#dbPill'), st = D.status;
    var txt = { ok: D.name + (D.savedAt ? ' · saved ' + timeOf(D.savedAt) : ''), saving: D.name + ' · saving…', need: 'Reconnect ' + D.name, error: D.name + ' · not saved', off: 'No database file', manual: 'Database file' }[st] || '';
    pill.className = 'dbpill ' + st; pill.title = st === 'error' ? 'Could not save: ' + D.error : 'Database file'; $('#dbTxt').textContent = txt;
    var note = $('#dbNote');
    if (note) note.innerHTML = st === 'need' ? '<div class="note"><span>The database file <b>' + esc(D.name) + '</b> needs your OK to keep saving (a browser rule after reopening).</span><button class="btn primary sm" data-act="dbre">Reconnect</button></div>' : '';
    if ($('#dlgDb').open) fillDb();
  }
  function fillDb() {
    var D = DB.info, h = '';
    if (D.supported) {
      if (D.recrew) h += '<p class="small" style="margin-top:0">The database is kept in <b>recrew_db.js</b>, the data file of ReCrew Scheduler in this folder: one file for both apps.</p>';
      else if (window.RecrewLink && RecrewLink.supported()) h += '<div class="dbcard"><b>recrew_db</b><span>' + (RC ? 'ReCrew Scheduler\'s data file is next to this app.' : 'The data file of ReCrew Scheduler.') + ' Keep the stations, every breakfast and lunch and the crew history in it too, so both apps use one file.</span></div><div class="dbbtns"><button type="button" class="btn primary" data-act="dbrecrew">Use recrew_db (shared with ReCrew Scheduler)…</button></div>';
      if (D.handle && D.status !== 'need') h += '<div class="dbcard ok"><b>' + esc(D.name) + '</b><span>' + (D.status === 'error' ? 'Last save failed: ' + esc(D.error) : 'Connected. Every change is saved into this file' + (D.savedAt ? ' (last ' + timeOf(D.savedAt) + ')' : '') + '.') + '</span></div>' +
        '<div class="dbbtns"><button type="button" class="btn" data-act="dbopen">Switch to another file…</button><button type="button" class="btn" data-act="dboff">Disconnect</button></div>';
      else if (D.status === 'need') h += '<div class="dbcard warn"><b>' + esc(D.name) + '</b><span>Needs your OK to keep saving.</span></div><div class="dbbtns"><button type="button" class="btn primary" data-act="dbre">Reconnect</button><button type="button" class="btn" data-act="dboff">Forget this file</button></div>';
      else h += '<p>Choose where the database lives, for example a work folder that is backed up. Everything (stations, every breakfast and lunch, crew history) is saved into it automatically.</p>' +
        '<div class="dbbtns"><button type="button" class="btn primary" data-act="dbnew">Create new database file…</button><button type="button" class="btn" data-act="dbopen">Open existing file…</button></div>';
      h += '<p class="small">Opening an existing file merges its history with what is on this computer; for today\'s work the newest wins.</p>';
    } else {
      h += '<p>This browser cannot save into a file automatically (phones, Firefox, Safari). Your work is kept in this browser; download the database file to back it up or move it to the PC.</p>' +
        '<div class="dbbtns"><button type="button" class="btn primary" data-act="dbdown">Download crew-db.json</button><button type="button" class="btn" data-act="dbup">Open database file…</button></div>' +
        '<p class="small">Opening a file merges its history with what is here; for today\'s work the newest wins.</p>';
    }
    $('#dbBody').innerHTML = h;
  }
  function openDb() { fillDb(); $('#dlgDb').showModal(); }

  /* ---------------------------------------------------------------- actions */
  function snap() {
    undoStack.push(JSON.stringify({ assign: S.assign, hidden: S.hidden, session: S.ui.session }));
    if (undoStack.length > 80) undoStack.shift();
  }
  function undo() {
    if (!undoStack.length) return;
    var o = JSON.parse(undoStack.pop()); setAssign(o.assign); S.hidden = o.hidden; selected.clear(); commit();
  }
  function commit() { save(); HX = null; renderAll(); }
  function assign(ids, stId) {
    ids = ids.filter(function (id) { return (S.assign[id] || null) !== (stId || null); });
    if (!ids.length) { selected.clear(); refreshSelClasses(); return; }
    snap(); ids.forEach(function (id) { if (stId) S.assign[id] = stId; else delete S.assign[id]; });
    selected.clear(); commit();
  }
  function toast(msg, label, fn) {
    var t = $('#toast'); t.innerHTML = '<span>' + esc(msg) + '</span>' + (label ? '<button class="link" id="toastAct">' + esc(label) + '</button>' : '');
    t.classList.add('show');
    if (label) $('#toastAct').onclick = function () { t.classList.remove('show'); fn(); };
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove('show'); }, label ? 7000 : 3200);
  }

  /* ------------------------------------------------------------ file loading */
  /* ---- schedule date: from the file, checked before it is used */
  function isoOf(d) { d = new Date(d); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function fromIso(iso) { var p = String(iso).split('-'); return new Date(+p[0], +p[1] - 1, +p[2], 12); }
  function longDate(iso) { return fromIso(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); }
  function addDays(iso, n) { var d = fromIso(iso); d.setDate(d.getDate() + n); return isoOf(d); }
  function crewKeys(list) { return list.filter(function (e) { return !e.lead && !e.manual; }).map(function (e) { return pkey(e.name); }).sort().join('|'); }
  var pendingLoad = null, loadSnap = null;
  function askDate(reason, res, fileName, fileIso) {
    pendingLoad = { res: res, fileName: fileName, fileIso: fileIso, reason: reason, latest: pendingLoad && pendingLoad.latest };
    var t = '', p = '', def = fileIso || isoOf(new Date()), alt = '';
    if (reason === 'same') {
      t = 'Is this a new day?';
      p = 'This file is dated <b>' + esc(longDate(fileIso)) + '</b>, the same as the schedule already open, but the crew are different. If the date in the file was not updated, choose the right date.';
      def = addDays(fileIso, 1); alt = 'Corrected schedule for ' + longDate(fileIso).replace(/\s\d{4}$/, '');
    } else if (reason === 'older') {
      t = 'Older date';
      p = 'This file is dated <b>' + esc(longDate(fileIso)) + '</b>, but <b>' + esc(longDate(pendingLoad.latest)) + '</b> has already been worked on. If the date in the file was not updated, choose the right date.';
      def = addDays(pendingLoad.latest, 1); alt = 'Open as ' + longDate(fileIso).replace(/\s\d{4}$/, '');
    } else if (reason === 'manual') {
      t = 'Schedule date'; p = 'The date this schedule is saved under (history, Repeat, crew sheet).'; def = S.meta.iso || def;
    } else {
      t = 'Which day is this schedule for?'; p = 'No date was found at the top of the file.';
    }
    $('#dateT').textContent = t; $('#dateP').innerHTML = p; $('#dateIn').value = def;
    $('#dateAlt').hidden = !alt; $('#dateAlt').textContent = alt;
    var d = $('#dlgSession'); if (d.open) d.close();
    $('#dlgDate').showModal();
  }
  function loadParsed(res, fileName, forced) {
    var reread = !forced && !!rereadIso;
    if (reread) forced = { iso: rereadIso };
    rereadIso = null;
    /* a file with no crew in it (wrong file, empty sheet) never replaces the schedule that is open */
    if (!res.entries.filter(function (e) { return !e.lead; }).length) { toast('No crew names found in ' + (fileName || 'that file') + '. Nothing was changed.'); return; }
    var fileIso = res.meta.date ? isoOf(res.meta.date) : '';
    if (!forced) {
      var latest = (S.history || []).reduce(function (m, h) { return h.iso && h.iso > m ? h.iso : m; }, '');
      if (S.meta && S.meta.iso) latest = S.meta.iso > latest ? S.meta.iso : latest;
      if (!fileIso && res.entries.length) { askDate('nodate', res, fileName, ''); return; }
      if (S.meta && S.meta.iso === fileIso && S.entries.length && crewKeys(S.entries) !== crewKeys(res.entries)) { askDate('same', res, fileName, fileIso); return; }
      if (latest && fileIso < latest && S.meta && S.meta.iso !== fileIso) { pendingLoad = { latest: latest }; askDate('older', res, fileName, fileIso); return; }
    }
    var useIso = forced ? forced.iso : fileIso;
    var dateText = useIso ? longDate(useIso) : '';
    var same = S.meta && dateText && S.meta.dateText === dateText;
    recordDay();   /* the day being replaced stays in history */
    loadSnap = { date: dateText, at: Date.now(), entries: JSON.parse(JSON.stringify((S.history || []).filter(function (h) { return h.date === dateText; }))) };
    var own = (!same && dateText) ? (S.history || []).filter(function (h) { return h.date === dateText; }) : [];   /* this day was worked on before */
    var ids = {}; res.entries.forEach(function (e) { ids[e.id] = 1; });
    var keepAs = { breakfast: {}, lunch: {} }, keepH = {}, carry = null;
    if (same) {   /* corrected schedule for the same day: keep everyone where they were, matched by name and shift */
      index(); carry = {};
      var byId = {}; S.entries.forEach(function (e) { byId[e.id] = e; });
      ['breakfast', 'lunch'].forEach(function (sv) {
        var m = S.assigns[sv] || {}; carry[sv] = [];
        Object.keys(m).forEach(function (id) { var e = byId[id], s = SM[m[id]]; if (e && s) carry[sv].push({ n: e.name, k: pkey(e.name), sh: shiftOf(e), st: s.name, z: s.zone }); });
      });
      var hk = {}; Object.keys(S.hidden).forEach(function (id) { if (byId[id]) hk[pkey(byId[id].name)] = 1; });
      res.entries.forEach(function (e) { if (hk[pkey(e.name)]) keepH[e.id] = 1; });
    }
    S.fileName = fileName; if (own.length) S.offerOwn = dateText; else delete S.offerOwn;   /* set before the first save, so that day's record is kept */
    var iso = useIso;
    S.meta = { loadedAt: Date.now(), fileIso: fileIso, iso: iso, title: res.meta.title, dateText: dateText, sea: res.meta.sea, dayKind: res.meta.dayKind || '', skipped: res.skippedServices || [], otherRead: res.otherRoomsRead || 0, leads: res.meta.leads, sheets: res.sheets, warnings: res.warnings };
    if (forced && forced.source) { S.meta.source = forced.source; S.meta.rcSig = forced.sig || ''; }   /* a day from ReCrew Scheduler: it follows the changes made there */
    var quiet = !!(forced && forced.quiet);
    cleanRemarks();
    if (same) {   /* people added by hand stay when the same day's schedule is uploaded again */
      var manual = S.entries.filter(function (e) { return e.manual && !res.entries.some(function (n) { return pkey(n.name) === pkey(e.name); }); });
      manual.forEach(function (e) { if (e.blockKey !== 'manual' && !res.blocks.some(function (b) { return b.key === e.blockKey; })) e.blockKey = 'manual'; });
      if (manual.some(function (e) { return e.blockKey === 'manual'; }) && !res.blocks.some(function (b) { return b.key === 'manual'; })) res.blocks.push({ key: 'manual', sheet: 'Manual', sheetIdx: 99, band: 0, row: 0, title: 'Added manually', subs: [], leads: [], color: 9 });
      res.entries = res.entries.concat(manual);
    }
    S.blocks = res.blocks; S.entries = res.entries; S.assigns = keepAs; S.assign = keepAs[S.ui.session]; S.hidden = keepH; S.ui.sel = null; S.ui.col = {}; sessCache = {};
    selected.clear(); undoStack = []; undoBy = {};
    if (carry) { index(); var cur0 = S.ui.session; ['breakfast', 'lunch'].forEach(function (sv) { if (!carry[sv].length) return; switchSession(sv, true); applyDay({ date: dateText, sv: sv, items: carry[sv] }, true, true); }); switchSession(cur0, true); undoStack = []; undoBy = {}; }
    commit();
    var crew = res.entries.filter(function (e) { return !e.lead; }).length;
    if (own.length) renderAll();   /* this day was worked on before: offered on the board, never applied by itself */
    if (res.entries.length && !reread && !quiet) askSession();
    if (carry) { var kept = Object.keys(S.assigns.breakfast).length + Object.keys(S.assigns.lunch).length, had = carry.breakfast.length + carry.lunch.length;
      toast((quiet ? 'Updated from ReCrew Scheduler' : reread ? 'Read again' : 'Schedule updated') + ' for ' + dateText + ': ' + kept + ' of ' + had + ' placements kept' + (had > kept ? ' (' + (had - kept) + ' no longer on the W.F.M that day)' : '') + '.'); if (!reread && !quiet) askSession(); return; }
    if (!res.entries.length) toast('No crew names found in that file.');
    else toast((res.meta.dateConflict ? 'Sheets show different dates; using ' + dateText.replace(/\s\d{4}$/, '') + '. ' : '') + 'Loaded ' + crew + ' crew in ' + res.blocks.length + ' services' + (res.warnings.length ? ' · ' + res.warnings.length + ' to check' : ''), res.warnings.length ? 'Review' : '', showInfo);
  }
  function handleFile(file) {
    if (!file) return;
    var ext = (file.name.split('.').pop() || '').toLowerCase(), fr = new FileReader();
    if (ext === 'json') {
      fr.onload = function () {
        try { DB.importText(fr.result); toast('Database file opened: history merged, newest work kept.'); }
        catch (e) { toast('That is not a Crew Assigner database file.'); }
      };
      fr.readAsText(file); return;
    }
    if (ext === 'pdf') {
      fr.onload = function () { lastFile = { data: new Uint8Array(fr.result), name: file.name, pdf: true }; readPdf(new Uint8Array(fr.result), file.name); };
      fr.readAsArrayBuffer(file); return;
    }
    fr.onload = function () {
      try {
        var wb = XLSX.read(new Uint8Array(fr.result), { type: 'array', cellStyles: true, cellDates: true, cellFormula: true, bookFiles: true });
        lastFile = { data: new Uint8Array(fr.result), name: file.name, pdf: false };
        loadParsed(CrewParser.parseWorkbook(XLSX, wb, { allRooms: !!S.ui.allRooms }), file.name);
      } catch (e) { console.error(e); toast('Could not read that file: ' + (e && e.message || e)); }
    };
    fr.readAsArrayBuffer(file);
  }

  /* PDF: rebuild the sheet grid from the printout, then use the same parser as Excel files */
  var pdfReady = false;
  /* the last schedule opened, kept so it can be read again with other settings */
  var lastFile = null, rereadIso = null;
  function rereadLast() {
    rereadIso = (S.meta && S.meta.iso) || null;   /* same day again: placements are kept, no date questions */
    if (!lastFile) { toast('Open the schedule file again to apply this.'); return; }
    if (lastFile.pdf) { readPdf(lastFile.data.slice(), lastFile.name); return; }
    try {
      var wb = XLSX.read(lastFile.data, { type: 'array', cellStyles: true, cellDates: true, cellFormula: true, bookFiles: true });
      loadParsed(CrewParser.parseWorkbook(XLSX, wb, { allRooms: !!S.ui.allRooms }), lastFile.name);
    } catch (e) { toast('Could not read that file again: ' + (e && e.message || e)); }
  }
  function readPdf(data, name) {
    if (!window.pdfjsLib || !window.PdfSheet) { toast('PDF reading is not available in this copy of the app.'); return; }
    if (!pdfReady) {
      var src = document.getElementById('pdfWorker');
      if (src) pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([src.textContent], { type: 'text/javascript' }));
      pdfReady = true;
    }
    toast('Reading PDF…');
    PdfSheet.pdfToWorkbook(pdfjsLib, XLSX, data).then(function (wb) {
      if (wb.textChars < 40) { toast('This PDF is a scanned picture, so there is no text to read. Use the Excel file, or a PDF saved from Excel.'); return; }
      var res = CrewParser.parseWorkbook(XLSX, wb, { allRooms: !!S.ui.allRooms });
      if (wb.pages > 4 && res.entries.length < 20) res.warnings.unshift('The PDF has ' + wb.pages + ' pages: the schedule seems to be split across pages. Save it from Excel with "Fit sheet on one page".');
      loadParsed(res, name);
    }).catch(function (e) {
      console.error(e);
      toast(/password/i.test(String(e && e.name)) ? 'That PDF is password protected.' : 'Could not read that PDF: ' + (e && e.message || e));
    });
  }

  /* ---------------------------------------------------------------- exports */
  function download(name, blob) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function fileStamp() { return (S.meta && S.meta.dateText ? S.meta.dateText.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') : new Date().toISOString().slice(0, 10)); }
  function exportXlsx() {
    var ents = workSet();
    if (!ents.length) { toast('Nothing to export yet.'); return; }
    var wb = XLSX.utils.book_new();
    var a = [['Station', 'Group', 'Crew', 'Role / tag', 'Service', 'Hours']];
    sessStations().forEach(function (s) {
      var es = ents.filter(function (e) { return S.assign[e.id] === s.id; });
      if (!es.length) a.push([s.name, s.zone, '', '', '', '']);
      es.forEach(function (e) { a.push([s.name, s.zone, e.name, tagList(e).join(', '), (BM[e.blockKey] || {}).title || '', e.hours || '']); });
    });
    var w1 = XLSX.utils.aoa_to_sheet(a); w1['!cols'] = [{ wch: 14 }, { wch: 16 }, { wch: 36 }, { wch: 22 }, { wch: 52 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, w1, 'By station');
    var b = [['Crew', 'Station', 'Role / tag', 'Service', 'Hours', 'Position on paper']];
    ents.slice().sort(function (x, y) { return x.name.localeCompare(y.name); }).forEach(function (e) {
      var s = stationOf(e); b.push([e.name, s ? s.name : '', tagList(e).join(', '), (BM[e.blockKey] || {}).title || '', e.hours || '', e.paper || '']);
    });
    var w2 = XLSX.utils.aoa_to_sheet(b); w2['!cols'] = [{ wch: 36 }, { wch: 14 }, { wch: 22 }, { wch: 52 }, { wch: 16 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, w2, 'By crew');
    var un = ents.filter(function (e) { return !isPlaced(e); });
    var c = [['Not placed yet', 'Role / tag', 'Service']]; un.forEach(function (e) { c.push([e.name, tagList(e).join(', '), (BM[e.blockKey] || {}).title || '']); });
    var w3 = XLSX.utils.aoa_to_sheet(c); w3['!cols'] = [{ wch: 36 }, { wch: 22 }, { wch: 52 }];
    XLSX.utils.book_append_sheet(wb, w3, 'Not placed');
    XLSX.writeFile(wb, 'Crew-assignments-' + svcLabel() + '-' + fileStamp() + '.xlsx');
    toast('Excel file saved' + (un.length ? ' · ' + un.length + ' not placed yet' : ''));
  }
  var ZC = ['#0c6b7a', '#2f5aa8', '#7a3e9d', '#2b7a4b', '#a3501a', '#8a2846', '#3d4b59'];
  var TIME_RANGE = /\d{1,2}\s*[:.]\s*\d{2}\s*(?:am|pm)?\s*(?:-|–|till|to)\s*(?:\d{1,2}\s*[:.]\s*\d{2}\s*(?:am|pm)?|end)(?:\s*&\s*\d{1,2}\s*[:.]\s*\d{2}\s*(?:-|–|till|to)\s*(?:\d{1,2}\s*[:.]\s*\d{2}|end))?/i;
  function shiftOf(e) {
    if (e.hours) return e.hours;
    var b = BM[e.blockKey], m = b && (b.title.match(TIME_RANGE) || (b.timeFrom && b.timeFrom.match(TIME_RANGE)));
    return m ? m[0].replace(/\s+/g, ' ').replace(/\s*till\s*/i, ' - ') : '';
  }
  function nbHTML(s) {   /* '9:30 - 11:00 & 11:30 - 16:00': each range stays on one line */
    return String(s).split(/\s*&\s*/).map(function (x) { return '<span class="nw">' + esc(x) + '</span>'; }).join(' &amp; ');
  }
  /* ---- emergency drill: crew on the exemption list stay at work; they get their own board and floor map */
  function drillKey(sv) { var m = S.meta || {}; return (m.iso || m.dateText || 'day') + ':' + (sv || S.ui.session); }
  function drillOf(sv) { return (S.drills || {})[drillKey(sv)] || null; }
  function ensurePdf() {
    if (!window.pdfjsLib) return false;
    if (!pdfReady) { var src = document.getElementById('pdfWorker'); if (src) pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([src.textContent], { type: 'text/javascript' })); pdfReady = true; }
    return true;
  }
  /* any file (PDF, xls, xlsx, csv) as plain text */
  function fileText(f) {
    return new Promise(function (ok, bad) {
      var fr = new FileReader();
      fr.onerror = function () { bad(new Error('could not open the file')); };
      fr.onload = function () {
        var data = new Uint8Array(fr.result);
        if (/\.pdf$/i.test(f.name) || (data[0] === 0x25 && data[1] === 0x50)) {
          if (!ensurePdf()) return bad(new Error('PDF reading is not available in this copy'));
          pdfjsLib.getDocument({ data: data }).promise.then(function (doc) {
            var ps = []; for (var i = 1; i <= doc.numPages; i++) ps.push(doc.getPage(i).then(function (p) { return p.getTextContent(); }).then(function (tc) {
              var out = '', lastY = null;
              tc.items.forEach(function (it) { var y = it.transform ? Math.round(it.transform[5]) : 0; out += (lastY !== null && Math.abs(y - lastY) > 2 ? '\n' : ' ') + it.str; lastY = y; });
              return out;
            }));
            return Promise.all(ps);
          }).then(function (pages) { ok(pages.join('\n')); }, bad);
        } else {
          try { var wb = XLSX.read(data, { type: 'array' }); ok(wb.SheetNames.map(function (n) { return XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: ' ' }); }).join('\n')); }
          catch (e) { bad(e); }
        }
      };
      fr.readAsArrayBuffer(f);
    });
  }
  function toks(s) { return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]+/g, ' ').trim().split(' ').filter(Boolean); }
  function lev1(a, b) {   /* at most one letter different, missing or extra */
    if (a === b) return true; if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
    var i = 0, j = 0, d = 0;
    while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++d > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } }
    return d + (a.length - i) + (b.length - j) <= 1;
  }
  /* who on today's service is on the list: every part of their name inside a short stretch of the list's text */
  function matchExempt(text, sv) {
    var T = toks(text), at = {}; T.forEach(function (t, i) { (at[t] = at[t] || []).push(i); });
    var seen = {}, sure = [], maybe = [];
    S.entries.forEach(function (e) {
      if (e.lead || S.hidden[e.id]) return;
      var k = pkey(e.name); if (seen[k]) return;
      if (!inSessionPlain(e, sv)) return; seen[k] = 1;
      var nt = toks(e.name).filter(function (t) { return t.length > 1 || toks(e.name).length < 3; });
      if (nt.length < 2) return;
      var win = nt.length + 2, starts = at[nt[0]] || [], hit = false;
      nt.forEach(function (t) { if ((at[t] || []).length < starts.length || !starts.length) starts = at[t] || starts; });
      for (var si = 0; si < starts.length && !hit; si++) {
        var lo = Math.max(0, starts[si] - win), hi = Math.min(T.length, starts[si] + win + 1), w = T.slice(lo, hi);
        var got = nt.filter(function (t) { return w.indexOf(t) >= 0; }).length;
        if (got === nt.length) { /* all of them, close together */
          var idx = nt.map(function (t) { var best = -1; for (var q = lo; q < hi; q++) if (T[q] === t && (best < 0 || Math.abs(q - starts[si]) < Math.abs(best - starts[si]))) best = q; return best; });
          if (Math.max.apply(null, idx) - Math.min.apply(null, idx) <= win) hit = true;
        }
      }
      if (hit) { sure.push(e); return; }
      if (nt.length >= 2) {   /* one part spelt differently (Jr., a typo, a missing letter) */
        var all = Object.keys(at);
        for (var mi = 0; mi < nt.length; mi++) {
          var rest = nt.filter(function (_, x) { return x !== mi; });
          if (rest.length < 2 && nt.length < 3) { rest = nt; }
          var st2 = at[rest[0]] || [];
          for (var s2 = 0; s2 < st2.length; s2++) {
            var w2 = T.slice(Math.max(0, st2[s2] - win), st2[s2] + win + 1);
            if (rest.every(function (t) { return w2.indexOf(t) >= 0; }) && w2.some(function (t) { return lev1(t, nt[mi]) || (nt[mi].length >= 5 && t.length >= 5 && (t.indexOf(nt[mi]) === 0 || nt[mi].indexOf(t) === 0)); })) { maybe.push(e); return; }
          }
        }
      }
    });
    return { sure: sure, maybe: maybe };
  }
  function inSessionPlain(e, sv) { var d = DRILL; DRILL = null; var r = inSession(e, sv); DRILL = d; return r; }
  function listDate(text) {
    var m = /(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})/i.exec(text);
    if (!m) return '';
    var d = new Date(m[2] + ' ' + m[1] + ', ' + m[3] + ' 12:00'); if (isNaN(d)) return '';
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function tMin(s) { var m = /^(\d{1,2}):(\d{2})/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : null; }
  function fmtMin(x) { return ('0' + Math.floor(x / 60)).slice(-2) + ':' + ('0' + x % 60).slice(-2); }
  /* 'done': their shift ends at or before the drill; 'later': starts after it; 'break': off at that moment between two parts */
  function atDrill(k, T) {
    if (T == null) return '';
    var rs = []; S.entries.forEach(function (e) { if (pkey(e.name) === k && inSessionPlain(e, S.ui.session)) rs = rs.concat(rangesOf(e, null, true)); });
    if (!rs.length) return '';
    if (rs.some(function (r) { return r[0] <= T && T < r[1]; })) return '';
    var end = Math.max.apply(null, rs.map(function (r) { return r[1]; })), start = Math.min.apply(null, rs.map(function (r) { return r[0]; }));
    if (end <= T) return 'done:' + fmtMin(end);
    if (start > T) return 'later:' + fmtMin(start);
    var back = Math.min.apply(null, rs.filter(function (r) { return r[0] > T; }).map(function (r) { return r[0]; }));
    return 'break:' + fmtMin(back);
  }
  /* who is ticked: on the list, minus those who finished before the drill, plus your own changes */
  function drillPick(d) {
    var T = tMin(d.time); d.ex = {};
    Object.keys(d.found || {}).forEach(function (k) {
      if (d.off && d.off[k]) return;
      if (/^done/.test(atDrill(k, T)) && !(d.on && d.on[k])) return;
      d.ex[k] = d.found[k];
    });
    Object.keys(d.on || {}).forEach(function (k) { if (!(d.off && d.off[k])) d.ex[k] = d.on[k]; });
  }
  var drillDraft = null;
  function openDrill() {
    if (!S.entries.length) { toast('Load today\'s schedule first.'); return; }
    var d = drillOf();
    drillDraft = d ? JSON.parse(JSON.stringify(d)) : { time: S.ui.drillTime || '09:30', ex: {}, file: '', maybe: {} };
    var dd = drillDraft; if (!dd.found) { dd.found = JSON.parse(JSON.stringify(dd.ex)); dd.on = {}; dd.off = {}; } dd.maybe = dd.maybe || {}; dd.on = dd.on || {}; dd.off = dd.off || {};
    $('#drTime').value = drillDraft.time;
    $('#drSv').textContent = svcLabel().toLowerCase();
    renderDrill();
    if (!$('#dlgDrill').open) $('#dlgDrill').showModal();
  }
  function renderDrill() {
    var d = drillDraft, keys = Object.keys(d.ex), mk = Object.keys(d.maybe || {}), T = tMin(d.time);
    index();
    var byK = {}; S.entries.forEach(function (e) { var k = pkey(e.name); if (!byK[k] && inSessionPlain(e, S.ui.session)) byK[k] = e; });
    function row(k, on, tag) {
      var e = byK[k], s = e && S.assigns[S.ui.session][e.id] && SM[S.assigns[S.ui.session][e.id]];
      var at = atDrill(k, T), note = at ? { done: 'finishes ' , later: 'starts ', 'break': 'on a break, back at ' }[at.split(':')[0]] + at.slice(at.indexOf(':') + 1) : '';
      if (at && /^done/.test(at)) note = 'finishes at ' + at.slice(5) + ', before the drill';
      var sub = (e ? shiftOf(e) : '') + (note && !/^done/.test(at) ? ' · ' + note : '');
      return '<label class="rv-row' + (tag || (at && !/^done/.test(at)) ? ' warn' : '') + '"><input type="checkbox" data-drk="' + esc(k) + '"' + (on ? ' checked' : '') + '><span class="rv-n"><b>' + esc(e ? e.name : (d.ex[k] || d.maybe[k] || k)) + '</b>' + (tag ? '<small>' + tag + '</small>' : '<small>' + esc(/^done/.test(at) ? (e ? shiftOf(e) + ' · ' : '') + note : sub) + '</small>') + '</span><span class="rv-st">' + (s ? esc(s.name) : '') + '</span></label>';
    }
    var h = d.file ? '<p class="rv-sum"><b>' + esc(d.file) + '</b>' + (d.warn ? '<br><span class="dr-warn">' + esc(d.warn) + '</span>' : '') + '</p>' : '<p class="rv-sum">Load the exemption list (PDF or Excel). The app finds the ' + esc(svcLabel().toLowerCase()) + ' crew on it; everyone else is at their muster station.</p>';
    if (d.file || keys.length) {
      h += section('staying at work (on the list)', 'ok', keys.map(function (k) { return row(k, true); }), true);
      var gone = Object.keys(d.found || {}).filter(function (k) { return !d.ex[k] && /^done/.test(atDrill(k, T)); });
      h += section('finished before the drill (left out)', 'done', gone.map(function (k) { return row(k, false); }), false, 'On the list, but their shift ends before ' + esc(d.time) + '. Tick anyone who should still be counted.');
      h += section('maybe: name spelt a little differently', 'warn', mk.filter(function (k) { return !d.ex[k]; }).map(function (k) { return row(k, false, 'on the list as a near match: tick if it is them'); }), true);
      var others = Object.keys(byK).filter(function (k) { return !d.ex[k] && !(d.maybe || {})[k] && !(d.found || {})[k]; }).sort(function (a, b) { return byK[a].name.localeCompare(byK[b].name); });
      h += section('not on the list: add someone by hand', 'new', others.map(function (k) { return row(k, false); }), false);
    }
    var wasOpen = {}, sc = $('#drBody').scrollTop; $$('#drBody details').forEach(function (x) { wasOpen[x.className] = x.open; });
    $('#drBody').innerHTML = h;
    $$('#drBody details').forEach(function (x) { if (x.className in wasOpen) x.open = wasOpen[x.className]; });
    $('#drBody').scrollTop = sc;
    var n = keys.length;
    $('#drGo').textContent = n ? 'Assign ' + n + ' crew for the drill' : 'Assign for the drill';
    var nGone = Object.keys(d.found || {}).filter(function (k) { return !d.ex[k] && /^done/.test(atDrill(k, T)); }).length;
    $('#drSum').textContent = d.file ? Object.keys(d.found || {}).length + ' on the list for ' + svcLabel().toLowerCase() + (nGone ? ', ' + nGone + (nGone === 1 ? ' finishes' : ' finish') + ' before ' + d.time + (nGone === 1 ? ' and is' : ' and are') + ' left out' : '') + '.' : '';
    $('#drGo').disabled = !n;
    $('#drDel').hidden = !drillOf();
  }
  function drillTick(k, on) {
    var e = S.entries.filter(function (x) { return pkey(x.name) === k; })[0];
    var d = drillDraft;
    if (on) { delete d.off[k]; if (!d.found[k] || /^done/.test(atDrill(k, tMin(d.time)))) d.on[k] = e ? e.name : k; }
    else { delete d.on[k]; if (d.found[k]) d.off[k] = 1; }
    drillPick(d); renderDrill();
  }
  function loadExempt(f) {
    toast('Reading ' + f.name + '…');
    fileText(f).then(function (text) {
      if (toks(text).length < 20) { toast('No text in that file (a scanned picture?). Use the PDF or Excel the safety office sends.'); return; }
      var r = matchExempt(text, S.ui.session), d = drillDraft;
      d.file = f.name; d.found = {}; d.on = {}; d.off = {}; d.maybe = {};
      r.sure.forEach(function (e) { d.found[pkey(e.name)] = e.name; });
      drillPick(d);
      r.maybe.forEach(function (e) { d.maybe[pkey(e.name)] = e.name; });
      var li = listDate(text), iso = S.meta && S.meta.iso;
      d.warn = li && iso && li !== iso ? 'This list is for ' + longDate(li) + ', the schedule is for ' + S.meta.dateText + '.' : '';
      renderDrill();
      if (!r.sure.length && !r.maybe.length) toast('Nobody on today\'s ' + svcLabel().toLowerCase() + ' schedule is on that list.');
    }, function (e) { toast('Could not read that file: ' + (e && e.message || e)); });
  }
  function saveDrill() {
    var d = drillDraft, old = drillOf();
    d.time = $('#drTime').value || '09:30'; S.ui.drillTime = d.time;
    /* new drill: everyone starts where they are on the regular board, then you move them */
    var A = old ? old.assign || {} : {}, reg = S.assigns[S.ui.session] || {}, keep = {};
    S.entries.forEach(function (e) {
      var k = pkey(e.name); if (!d.ex[k]) return;
      if (A[e.id]) keep[e.id] = A[e.id]; else if (!old && reg[e.id]) keep[e.id] = reg[e.id];
    });
    d.assign = keep; d.at = Date.now();
    S.drills = S.drills || {}; S.drills[drillKey()] = d;
    var ks = Object.keys(S.drills).sort(); while (ks.length > 30) delete S.drills[ks.shift()];
    $('#dlgDrill').close();
    enterDrill();
  }
  function enterDrill() {
    var d = drillOf(); if (!d) return openDrill();
    if (DRILL) leaveDrill(true);
    S.assigns[S.ui.session] = S.assign;
    undoBy[S.ui.session] = undoStack; undoStack = [];
    DRILL = d; S.assign = d.assign = d.assign || {}; sessCache = {}; HX = null; S.ui.sel = null; selected.clear();
    document.body.classList.add('drill');
    save(); renderAll();
  }
  function leaveDrill(silent) {
    if (!DRILL) return;
    DRILL.assign = S.assign; DRILL = null;
    S.assign = S.assigns[S.ui.session] || (S.assigns[S.ui.session] = {});
    undoStack = undoBy[S.ui.session] || []; sessCache = {}; HX = null; S.ui.sel = null; selected.clear();
    document.body.classList.remove('drill');
    if (!silent) { save(); renderAll(); }
  }
  /* run something against the regular board, or the drill board, whatever is open */
  function withBoard(drill, fn) {
    var was = DRILL, d = drillOf();
    if (drill && !d) return '';
    if (!drill && was) { DRILL.assign = S.assign; DRILL = null; S.assign = S.assigns[S.ui.session]; sessCache = {}; HX = null; }
    if (drill && !was) { S.assigns[S.ui.session] = S.assign; DRILL = d; S.assign = d.assign || {}; sessCache = {}; HX = null; }
    try { return fn(); }
    finally {
      if (drill && !was) { DRILL = null; S.assign = S.assigns[S.ui.session]; sessCache = {}; HX = null; }
      if (!drill && was) { S.assigns[S.ui.session] = S.assign; DRILL = drillOf(); S.assign = DRILL.assign; sessCache = {}; HX = null; }
    }
  }
  function drillBanner() {
    if (!DRILL) return '';
    var u = {}; S.entries.forEach(function (e) { if (DRILL.ex[pkey(e.name)] && inSession(e)) u[pkey(e.name)] = 1; }); var n = Object.keys(u).length;
    return '<div class="drillbar"><span>🚨 <b>Drill board · ' + esc(DRILL.time) + '</b> · ' + n + ' crew staying at work. Only they are shown; your regular board is kept.</span>' +
      '<button class="btn sm drplain" data-act="drilledit">Edit list / time</button><button class="btn sm drcancel" data-act="drdel">✕ Cancel the drill</button><button class="btn sm primary" data-act="drillexit">Back to the regular board</button></div>';
  }

  /* ---- notes for the next day: printed on the crew sheet and the floor map page */
  var NOTE_SIGNS = [
    ['', 'No sign'], ['⚠️', 'Important'], ['❗', 'Attention'], ['📢', 'Announcement'], ['ℹ️', 'Information'],
    ['⏰', 'Time / clock change'], ['🚨', 'Drill'], ['⚓', 'Port day'], ['🌊', 'Sea day'], ['🚢', 'Embarkation / disembarkation'],
    ['☀️', 'Weather'], ['🍽️', 'Menu'], ['🍷', 'Wine / beverage'], ['🥂', 'Gala / formal night'], ['👔', 'Uniform'],
    ['👑', 'VIP'], ['🎉', 'Event / party'], ['🎂', 'Birthday / celebration'], ['👥', 'Group'], ['📋', 'Meeting / training'],
    ['🧹', 'Cleaning'], ['🔧', 'Maintenance'], ['⭐', 'Special'], ['✅', 'Reminder']
  ];
  function noteKey(sv) { var m = S.meta || {}; return (m.iso || m.dateText || 'day') + ':' + (sv || S.ui.session); }
  function noteOf(sv) { var n = (S.notes || {})[noteKey(sv)]; return n && n.lines ? n : { title: '', lines: [] }; }
  function nextDayText() {
    var iso = S.meta && S.meta.iso; if (!iso) return '';
    var d = new Date(iso + 'T12:00:00'); if (isNaN(d)) return '';
    d.setDate(d.getDate() + 1);
    return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
  }
  function noteTitle(n) { return (n.title || 'Tomorrow') + (nextDayText() && !n.title ? ' · ' + nextDayText() : ''); }
  function noteLines(sv) { return noteOf(sv).lines.filter(function (l) { return (l.t || '').trim(); }); }
  function noteRow(l) {
    return '<div class="nt-row"><select class="nt-i" aria-label="Sign">' + NOTE_SIGNS.map(function (s) { return '<option value="' + s[0] + '"' + (s[0] === (l.i || '') ? ' selected' : '') + '>' + (s[0] ? s[0] + '  ' : '') + s[1] + '</option>'; }).join('') +
      '</select><input class="nt-t" maxlength="140" placeholder="e.g. Clocks go back 1 hour tonight" value="' + esc(l.t || '') + '"><button type="button" class="nt-x" data-act="ntdel" title="Remove this line">×</button></div>';
  }
  function fillNotes() {
    var n = noteOf();
    $('#ntTitle').value = n.title || ''; $('#ntTitle').placeholder = 'Tomorrow' + (nextDayText() ? ' · ' + nextDayText() : '');
    var lines = n.lines.length ? n.lines : [{ i: '', t: '' }];
    $('#ntList').innerHTML = lines.map(noteRow).join('');
  }
  function readNotes() {
    var lines = $$('#ntList .nt-row').map(function (r) { return { i: $('.nt-i', r).value, t: $('.nt-t', r).value.trim() }; }).filter(function (l) { return l.t; });
    var title = $('#ntTitle').value.trim(), k = noteKey(), old = (S.notes || {})[k];
    if (!lines.length && !title && !old) return;
    if (old && JSON.stringify(old.lines) === JSON.stringify(lines) && (old.title || '') === title) return;
    S.notes = S.notes || {};
    S.notes[k] = { title: title, lines: lines, at: Date.now() };
    /* only the notes of the last 14 days are kept */
    var keys = Object.keys(S.notes).sort(); while (keys.length > 28) delete S.notes[keys.shift()];
    save();
  }
  function notesHTML(sv, cls) {
    var ls = noteLines(sv); if (!ls.length) return '';
    return '<div class="' + cls + '"><h3>' + esc(noteTitle(noteOf(sv))) + '</h3><ul>' + ls.map(function (l) {
      return '<li' + (l.i ? '' : ' class="ni0"') + '><span class="ni">' + (l.i || '•') + '</span><span>' + esc(l.t) + '</span></li>';
    }).join('') + '</ul></div>';
  }
  function printDefaults() {
    var p = S.ui.print || {};
    var one = S.ui.sel && S.ui.sel.length === 1 && BM[S.ui.sel[0]] ? BM[S.ui.sel[0]].title : '';
    return { head: (p.head && p.head !== 'Crew Assignments' && !/^(Breakfast|Lunch)( Service)?$/.test(p.head) ? p.head : '') || one || svcLabel() + ' Service', idx: p.idx !== false, skipEmpty: p.skipEmpty !== false, un: p.un !== false, map: p.map === true };
  }
  function openPrint() {
    var d = printDefaults();
    $('#prHead').value = d.head;
    $('#prIdx').checked = d.idx; $('#prEmpty').checked = d.skipEmpty; $('#prUn').checked = d.un; if ($('#prMap')) { $('#prMap').checked = d.map; $('#prMapRow').hidden = !window.FloorMap; }
    fillNotes();
    var dr = drillOf(); $('#prDrillRow').hidden = !dr || !window.FloorMap; $('#prDrill').checked = !!dr; if (dr) $('#prDrillT').textContent = dr.time;
    $('#dlgPrint').showModal();
  }
  function buildCrewSheet(o) {
    index(); buildDup();
    var ents = workSet(), placed = ents.filter(function (e) { return stationOf(e); });
    var m = S.meta || {}, ship = (m.title || '').replace(/^M\.?\s*V\.?\s*/i, '');
    var sub = [ship, m.dateText, m.sea].filter(Boolean).map(esc).join('<span class="dt">•</span>');
    var svcKeys = S.blocks.map(function (b) { return b.key; });
    var svcs = svcKeys.filter(function (k) { return BM[k] && placed.some(function (e) { return e.blockKey === k; }); }).map(function (k) { return BM[k]; });
    var printed = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    function header(kicker, title, big, bigLbl) {
      return '<header class="ph"><div><div class="ph-k">' + RC_MARK + esc(kicker) + '</div><h1>' + esc(title) + '</h1><div class="ph-s">' + sub + '</div></div>' +
        (big !== null ? '<div class="ph-r"><div class="ph-n">' + big + '</div>' + esc(bigLbl) + '</div>' : '') + '</header>';
    }
    var foot = '<div class="pfoot"><span>Schedule subject to change. Questions? Ask your Restaurant Manager.</span><span class="pwm">' + esc(CREDIT) + '</span><span>Printed ' + esc(printed) + '</span></div>';

    /* page 1: stations */
    var h = '<div class="pp p1">' + header('Crew Assignments · ' + svcLabel(), o.head, placed.length, 'crew placed');
    if (svcs.length && o.head !== (svcs.length === 1 ? svcs[0].title : '')) h += '<div class="psvc">' + svcs.map(function (b) { return '<span>' + esc(b.title) + '</span>'; }).join('') + '</div>';
    var zones = [], zi = {};
    sessStations().forEach(function (s) { if (!(s.zone in zi)) { zi[s.zone] = zones.length; zones.push({ name: s.zone, items: [] }); } zones[zi[s.zone]].items.push(s); });
    var shown = 0, body = '';
    zones.forEach(function (z, i) {
      var cards = '', n = 0, nc = 0;
      z.items.forEach(function (s) {
        var es = placed.filter(function (e) { return S.assign[e.id] === s.id; });
        if (!es.length && o.skipEmpty) return;
        n += es.length; nc++;
        cards += '<div class="ps" style="--zc:' + ZC[i % ZC.length] + '"><div class="ps-h"><b>' + esc(s.name) + '</b><span>' + es.length + (s.cap ? ' / ' + s.cap : '') + '</span></div>' +
          (es.length ? '<ol>' + es.map(function (e) {
            var meta = tagList(e).map(esc).concat(shiftOf(e) ? [nbHTML(shiftOf(e))] : []);
            return '<li><span class="nm">' + esc(e.name) + '</span>' + (meta.length ? '<span class="mt">' + meta.join(' · ') + '</span>' : '') + (remarkOf(e) ? '<span class="prm">' + esc(remarkOf(e)) + '</span>' : '') + '</li>';
          }).join('') + '</ol>' : '<div class="emp">Not staffed</div>') + '</div>';
      });
      if (!cards) return;
      shown++;
      body += '<div class="pz" data-n="' + nc + '" style="--zc:' + ZC[i % ZC.length] + '">' + (z.name ? '<h2>' + esc(z.name) + '<i>' + n + '</i></h2>' : '') + cards + '</div>';
    });
    h += shown ? '<div class="pcols">' + body + '</div>' : '<p class="emp" style="font-size:11pt">Nobody has been placed yet.</p>';
    var un = ents.filter(function (e) { return !isPlaced(e); });
    h += notesHTML(S.ui.session, 'pnote');
    if (o.un && un.length) h += '<div class="pun"><b>Not assigned yet (' + un.length + ') · see your supervisor:</b> ' + un.map(function (e) { return esc(e.name); }).join(' · ') + '</div>';
    h += foot + '</div>';

    if (o.mapOnly) h = '';
    /* optional page: floor map with the names written in each area */
    if (o.map && window.FloorMap) {
      var zs = '', rest = [], seen = {}, cst = {};
      sessStations().forEach(function (s) {
        var k = FloorMap.keyOf(s.name), z = k && FloorMap.ZONES[k];
        var es = placed.filter(function (e) { return S.assign[e.id] === s.id; });
        if (!z || seen[k]) { if (es.length || !o.skipEmpty) rest.push({ s: s, es: es }); return; }
        seen[k] = 1;
        if (z.box) cst[k] = es.length ? 'ok' : 'empty';
        zs += '<div class="pmz k-' + k + (/^st\d+$/.test(k) ? ' big' : (/^line(port|stb)$/.test(k) ? ' mid' : '')) + (es.length ? '' : ' vac') + (z.box ? ' curved' : '') + '" style="' + FloorMap.pct(z.box || z) + '"><b>' + esc(s.name) + '</b>' +
          (es.length ? es.map(function (e) { return '<span class="pn">' + esc(e.name) + (remarkOf(e) ? ' <small class="prm">' + esc(remarkOf(e)) + '</small>' : '') + '</span>'; }).join('') : '<em>Not staffed</em>') + '</div>';
      });
      var side = rest.map(function (r) {
        return '<div class="pms"><b>' + esc(r.s.name) + '<i>' + r.es.length + '</i></b>' + (r.es.length ? r.es.map(function (e) { return '<span>' + esc(e.name) + '</span>'; }).join('') : '<em>Not staffed</em>') + '</div>';
      }).join('');
      var unl = ents.filter(function (e) { return !isPlaced(e); });
      if (o.un && unl.length) side += '<div class="pms un"><b>Not assigned yet<i>' + unl.length + '</i></b>' + unl.map(function (e) { return '<span>' + esc(e.name) + '</span>'; }).join('') + '</div>';
      h += '<div class="pp pm' + (o.drill ? ' pdrill' : '') + '">' + (o.drill ? header('Emergency drill · ' + svcLabel() + ' · only crew staying at work', 'Drill · ' + DRILL.time, placed.length, 'crew staying') : header('Floor map · ' + svcLabel(), o.head, placed.length, 'crew placed')) +
        '<div class="pmw"><div class="pmap">' + FloorMap.svg(cst) + zs + '</div>' + (side ? '<div class="pside">' + side + '</div>' : '') + '</div>' +
        (o.drill ? '' : notesHTML(S.ui.session, 'pnote pm-n' + (noteLines(S.ui.session).length > 4 ? ' c3' : ''))) + foot + '</div>';
    }

    /* page 2: manager check-off, everyone on duty for this service, grouped by shift */
    if (o.idx && ents.length && !o.mapOnly) {
      var order = {}; S.stations.forEach(function (s, i) { order[s.id] = i; });
      var groups = {}, gl = [];
      ents.filter(function (e) { return !e.lead; }).forEach(function (e) {
        var sh = shiftOf(e) || 'No set hours', g = groups[sh];
        if (!g) { g = groups[sh] = { sh: sh, svc: [], rows: [] }; gl.push(g); }
        var b = BM[e.blockKey]; if (b && g.svc.indexOf(b.title) < 0) g.svc.push(b.title);
        g.rows.push(e);
      });
      function startMin(sh) { return firstMins(sh); }
      gl.sort(function (a, b) { return startMin(a.sh) - startMin(b.sh) || a.sh.localeCompare(b.sh); });
      var total = 0, body = '';
      gl.forEach(function (g) {
        g.rows.sort(function (a, b) {
          var sa = stationOf(a), sb = stationOf(b);
          if (sa && sb) return order[sa.id] - order[sb.id] || a.name.localeCompare(b.name);
          if (sa || sb) return sa ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        total += g.rows.length;
        var svcTxt = g.svc.map(function (t) { return t.replace(TIME_RANGE, '').replace(/\s*[@(]\s*$/, '').replace(/\s{2,}/g, ' ').trim(); }).filter(Boolean).join(' · ');
        body += '<section class="ckg' + (g.rows.length > 22 ? ' long' : '') + '"><h3><b>' + nbHTML(g.sh) + '</b><span>' + esc(svcTxt) + '</span><i>' + g.rows.length + '</i></h3>' +
          '<div class="ckr ckh"><span></span><span>Crew</span><span>Station</span><span>Notes</span></div>' +
          g.rows.map(function (e) {
            var s = stationOf(e), tags = tagList(e);
            var cki = checkin(e);
            return '<div class="ckr"><span class="bx">' + (cki ? '✓' : '') + '</span><span class="nm">' + esc(e.name) + (tags.length ? ' <i>' + esc(tags.join(', ')) + '</i>' : '') + '</span>' +
              '<span class="stn' + (s ? '' : ' none') + '">' + (s ? esc(s.name) : 'not placed') + '</span><span class="nt">' + esc(remarkOf(e)) + '</span></div>';
          }).join('') + '</section>';
      });
      h += '<div class="pp p2">' + header('Manager check-off · ' + svcLabel(), 'Crew check-off', total, 'crew on duty') +
        '<div class="ckleg"><span><span class="bx"></span> tick when the crew member is at the station</span><span>Checked by: ____________________</span><span>Time: __________</span></div>' +
        '<div class="pc">' + body + '</div>' + foot + '</div>';
    }
    return h;
  }
  /* Each page must fit one landscape sheet (sized for the smaller of A4 / US Letter).
     Try column counts and text sizes, keep the largest text that fits, else scale the page down. */
  function setCols(pg, k) {
    pg.style.setProperty('--cols', k);
    $$('.pz', pg).forEach(function (z) { var s = Math.min(+z.getAttribute('data-n') || 1, k); z.style.gridColumn = 'span ' + s; z.style.setProperty('--span', s); });
  }
  function fitPages() {
    var el = $('#printSheet');
    el.classList.add('measure');
    var probe = document.createElement('div'); probe.style.height = '100mm'; el.appendChild(probe);
    var mm = probe.getBoundingClientRect().height / 100; probe.remove();
    var maxH = 205 * mm;   /* page height incl. its own margins (A4 210mm, Letter 216mm) */
    function fits(pg) { return pg.getBoundingClientRect().height <= maxH; }
    $$('.pp.pm', el).forEach(function (pg) {
      /* the notes sit under the map: if the page gets too tall, the map is drawn a little smaller */
      var map = $('.pmap', pg), w = 212;
      map.style.width = map.style.flexBasis = '';
      fitMapPage(pg);
      while (!fits(pg) && w > 150) { w -= 4; map.style.width = map.style.flexBasis = w + 'mm'; fitMapPage(pg); }
    });
    $$('.pp', el).forEach(function (pg) {
      if (pg.classList.contains('pm')) return;
      var p1 = pg.classList.contains('p1'), colsList = p1 ? [4, 5, 6, 7, 8] : [1, 2, 3];
      var sizes = [1.3, 1.22, 1.15, 1.08, 1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64], best = null;
      /* for every column count find the biggest text that fits (shrinking the page only as a last resort),
         then keep the column count that gives the largest readable text */
      colsList.forEach(function (k) {
        setCols(pg, k); pg.style.zoom = '';
        var f = null;
        for (var si = 0; si < sizes.length; si++) { pg.style.setProperty('--fs', sizes[si]); if (fits(pg)) { f = sizes[si]; break; } }
        var z = 1;
        if (f !== null) {
          while (f + 0.02 <= sizes[0] + 1e-9) { pg.style.setProperty('--fs', (f + 0.02).toFixed(2)); if (!fits(pg)) break; f += 0.02; }
        } else {
          f = sizes[sizes.length - 1]; pg.style.setProperty('--fs', f);
          var lo = 0.3, hi = 1;
          for (var it = 0; it < 12; it++) { var mid = (lo + hi) / 2; pg.style.zoom = mid; if (fits(pg)) lo = mid; else hi = mid; }
          z = lo;
        }
        var eff = f * z;
        if (!best || eff > best.eff + 0.015) best = { k: k, f: f, z: z, eff: eff };
      });
      setCols(pg, best.k); pg.style.setProperty('--fs', best.f.toFixed(2)); pg.style.zoom = best.z < 1 ? best.z.toFixed(3) : '';
    });
    el.classList.remove('measure');
  }
  /* every area gets the biggest text (up to 9pt) at which all its names fit inside it */
  function fitMapPage(pg) {
    function over(b) { return b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1; }
    $$('.pmz', pg).forEach(function (b) {
      /* names stay on one line each; only if that cannot fit do long names wrap inside their card */
      var f = 11; b.classList.remove('wrap'); b.style.fontSize = f + 'pt';
      while (f > 6 && over(b)) { f -= 0.25; b.style.fontSize = f + 'pt'; }
      if (over(b)) { b.classList.add('wrap'); f = 10; b.style.fontSize = f + 'pt'; while (f > 5 && over(b)) { f -= 0.25; b.style.fontSize = f + 'pt'; } }
    });
    var side = $('.pside', pg);
    if (side) { var f = 8.5; side.style.fontSize = f + 'pt'; while (f > 5 && over(side)) { f -= 0.25; side.style.fontSize = f + 'pt'; } }
  }
  function printBoard(o) {
    if (!S.entries.length) { toast('Load a schedule first.'); return; }
    $('#printSheet').innerHTML = withBoard(false, function () { return buildCrewSheet(Object.assign({}, o, { drill: false })); }) + (o.drill ? withBoard(true, function () { return buildCrewSheet({ head: o.head, map: true, mapOnly: true, drill: true, skipEmpty: o.skipEmpty, un: false }); }) : '');
    fitPages();
    var old = document.title;
    document.title = 'Crew sheet ' + svcLabel() + ' ' + fileStamp();
    var restore = function () { document.title = old; window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    setTimeout(function () { window.print(); setTimeout(restore, 1500); }, 50);
  }

  /* ---------------------------------------------------------------- dialogs */
  function showInfo() {
    var m = S.meta || {}, crew = S.entries.filter(function (e) { return !e.lead; }).length, leads = S.entries.length - crew;
    var sheets = {}; S.entries.forEach(function (e) { sheets[e.sheet] = (sheets[e.sheet] || 0) + (e.lead ? 0 : 1); });
    var h = '<dl class="info-grid"><dt>File</dt><dd>' + esc(S.fileName || '—') + '</dd><dt>Voyage</dt><dd>' + esc((m.title || '—')) + '</dd><dt>Date</dt><dd>' + esc((m.dateText || '—') + (m.sea ? ' · ' + m.sea : '')) + '</dd>' +
      '<dt>Crew found</dt><dd>' + crew + ' in ' + S.blocks.length + ' services (' + leads + ' leads)</dd>' +
      '<dt>By sheet</dt><dd>' + Object.keys(sheets).map(function (k) { return esc(k) + ': ' + sheets[k]; }).join('<br>') + '</dd>' +
      '<dt>App version</dt><dd>' + VERSION + '</dd><dt>Page leads</dt><dd>' + esc((m.leads || []).join(' · ') || '—') + '</dd></dl>';
    if (m.warnings && m.warnings.length) h += '<div><b>To check</b><ul class="warnbox">' + m.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></div>';
    else h += '<p>Nothing flagged: every name sits under a header.</p>';
    if (m.skipped && m.skipped.length) h += '<p class="rooms">' + m.skipped.length + ' service' + (m.skipped.length > 1 ? 's' : '') + ' of another dining room ' + (m.skipped.length > 1 ? 'were' : 'was') + ' left out (see above). <button type="button" class="btn sm" data-act="allrooms" data-v="1">Read them too</button></p>';
    else if (S.ui.allRooms) h += '<p class="rooms">Services of other dining rooms are being read too. <button type="button" class="btn sm" data-act="allrooms" data-v="0">Leave them out again</button></p>';
    $('#infoBody').innerHTML = h; $('#dlgInfo').showModal();
  }
  /* only the services being assigned now; the person is added to this service only */
  function openAdd() {
    var blocks = S.blocks.filter(function (b) { return b.key !== 'manual' && S.entries.some(function (e) { return e.blockKey === b.key && !e.lead && inSession(e); }); });
    var sel = $('#addBlock');
    sel.innerHTML = blocks.map(function (b) { return '<option value="' + esc(b.key) + '">' + esc(b.title) + '</option>'; }).join('') + '<option value="manual">Not on the schedule</option>';
    var ticked = S.ui.sel ? blocks.filter(function (b) { return S.ui.sel.indexOf(b.key) >= 0; }) : [];
    sel.value = ticked.length === 1 ? ticked[0].key : (blocks[0] ? blocks[0].key : 'manual');
    $('#addSvc').textContent = svcLabel();
    $('#addName').value = ''; $('#addTag').value = ''; $('#dlgAdd').showModal(); $('#addName').focus();
  }
  function doAdd() {
    var name = $('#addName').value.trim(); if (!name) return;
    var key = $('#addBlock').value, k = pkey(name);
    var same = S.entries.filter(function (e) { return !S.hidden[e.id] && pkey(e.name) === k && inSession(e); });
    if (same.length) {
      var where = same.map(function (e) { var b = BM[e.blockKey]; return (b ? b.title : '') + (stationOf(e) ? ' (at ' + stationOf(e).name + ')' : ''); }).join('; ');
      if (!window.confirm(name + ' is already on today\'s ' + svcLabel().toLowerCase() + ' schedule:\n' + where + '\n\nAdd a second entry anyway?')) return;
    }
    if (key === 'manual' && !S.blocks.some(function (b) { return b.key === 'manual'; })) S.blocks.push({ key: 'manual', sheet: 'Manual', sheetIdx: 99, band: 0, row: 0, title: 'Added manually', subs: [], leads: [], color: 9 });
    var tag = $('#addTag').value.trim();
    S.entries.push({ id: 'man|' + Date.now().toString(36) + Math.floor(Math.random() * 1e4), name: name, tags: tag ? [tag] : [], hours: '', note: '', blockKey: key, role: '', roleNote: '', lead: false, paper: '', tables: '', review: '', sheet: 'Manual', row: 0, col: 0, manual: true, sv: S.ui.session });
    if (S.ui.sel && S.ui.sel.indexOf(key) < 0) S.ui.sel.push(key);
    sessCache = {}; commit(); toast('Added ' + name + ' to ' + svcLabel().toLowerCase());
  }

  /* ----------------------------------------------------------- context menu */
  function showCtx(x, y, id) {
    var e = S.entries.filter(function (z) { return z.id === id; })[0]; if (!e) return;
    var h = '';
    if (stationOf(e)) h += '<button data-ctx="un">Back to the list</button>';
    if (S.meta && S.meta.iso) h += '<button data-ctx="ci">' + (checkin(e) ? 'Undo check-in' : 'Checked in') + '</button>';
    h += '<button data-ctx="rmk">' + (remarkOf(e) ? 'Edit remark…' : 'Add remark…') + '</button>';
    h += '<button data-ctx="hist">Work history</button>';
    h += '<button data-ctx="hide">Hide — not crew</button>';
    if (e.manual) h += '<button data-ctx="del">Remove this person</button>';
    var c = $('#ctx'); c.innerHTML = h; c.setAttribute('data-id', id); c.style.display = 'block';
    c.style.left = Math.max(6, Math.min(x, innerWidth - 210)) + 'px'; c.style.top = Math.max(6, Math.min(y, innerHeight - 130)) + 'px';
  }
  function hideCtx() { $('#ctx').style.display = 'none'; }

  /* ----------------------------------------------------------------- events */
  function dragIds(ev) { try { return JSON.parse(ev.dataTransfer.getData('text/plain')) || []; } catch (e) { return []; } }
  function hasFiles(ev) { return ev.dataTransfer && Array.prototype.indexOf.call(ev.dataTransfer.types || [], 'Files') >= 0; }
  var dragDepth = 0;

  document.addEventListener('dragstart', function (ev) {
    var c = ev.target.closest && ev.target.closest('.chip'); if (!c) return;
    dragNow = true;
    var id = c.getAttribute('data-id'), ids = selected.has(id) ? Array.from(selected) : [id];
    ev.dataTransfer.setData('text/plain', JSON.stringify(ids)); ev.dataTransfer.effectAllowed = 'move';
    setTimeout(function () { c.classList.add('dragging'); showFit(ids.length === 1 ? ids[0] : null); }, 0);
  });
  /* the dragged chip is often redrawn on drop, and then its dragend never reaches the page: end the drag on drop too */
  document.addEventListener('drop', function () { setTimeout(function () { dragNow = false; setTimeout(updateJump, 50); }, 0); }, true);
  document.addEventListener('mousemove', function (ev) { if (dragNow && !ev.buttons) dragNow = false; }, { passive: true, capture: true });
  document.addEventListener('dragend', function () { dragNow = false; setTimeout(updateJump, 50); fitFromSelection(); $$('.dragging').forEach(function (n) { n.classList.remove('dragging'); }); $$('.over').forEach(function (n) { n.classList.remove('over'); }); });
  document.addEventListener('dragenter', function (ev) {
    if (hasFiles(ev)) { dragDepth++; $('#veil').classList.add('show'); $('#empty').classList.add('hot'); return; }
  });
  document.addEventListener('dragleave', function (ev) {
    if (hasFiles(ev)) { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) { $('#veil').classList.remove('show'); $('#empty').classList.remove('hot'); } return; }
    var t = ev.target.closest && ev.target.closest('.st,#pool'); if (t && !t.contains(ev.relatedTarget)) t.classList.remove('over');
  });
  document.addEventListener('dragover', function (ev) {
    if (hasFiles(ev)) { ev.preventDefault(); return; }
    var t = ev.target.closest && ev.target.closest('.st,#pool'); if (!t) return;
    ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; t.classList.add('over');
  });
  document.addEventListener('drop', function (ev) {
    if (hasFiles(ev)) { ev.preventDefault(); dragDepth = 0; dragNow = false; $('#veil').classList.remove('show'); $('#empty').classList.remove('hot'); handleFile(ev.dataTransfer.files[0]); return; }
    var t = ev.target.closest && ev.target.closest('.st,#pool'); if (!t) return;
    ev.preventDefault(); t.classList.remove('over');
    var ids = dragIds(ev); if (!ids.length) return;
    assign(ids, t.classList.contains('st') ? t.getAttribute('data-st') : null);
  });

  document.addEventListener('click', function (ev) {
    var tg = ev.target;
    if (!tg.closest('#ctx')) hideCtx();
    if (!tg.closest('.menu-wrap')) $('#expMenu').classList.remove('open');

    var ctx = tg.closest('[data-ctx]');
    if (ctx) {
      var id = $('#ctx').getAttribute('data-id'), k = ctx.getAttribute('data-ctx'); hideCtx();
      if (k === 'un') assign([id], null);
      else if (k === 'rmk') openRemark(id);
      else if (k === 'ci') { var ce = S.entries.filter(function (z) { return z.id === id; })[0]; if (ce) setCheckin(id, !checkin(ce)); }
      else if (k === 'hist') { var he = S.entries.filter(function (z) { return z.id === id; })[0]; if (he) openCrew(pkey(he.name)); }
      else if (k === 'hide') { snap(); S.hidden[id] = 1; delete S.assign[id]; selected.delete(id); commit(); toast('Hidden from the lists', 'Undo', undo); }
      else if (k === 'del') { snap(); S.entries = S.entries.filter(function (z) { return z.id !== id; }); delete S.assign[id]; commit(); }
      return;
    }
    var actEl = tg.closest('[data-act]');
    if (actEl) {
      var act = actEl.getAttribute('data-act');
      if (act === 'remark') { var rc0 = tg.closest('.chip'); if (rc0) openRemark(rc0.getAttribute('data-id')); return; }
      if (act === 'rmksave') { saveRemark(false); return; }
      if (act === 'rmkdel') { saveRemark(true); return; }
      if (act === 'unassign') { var chip = tg.closest('.chip'); assign([chip.getAttribute('data-id')], null); return; }
      if (act === 'open') $('#fileIn').click();
      else if (act === 'stations') { $('#stText').value = stationsText(S.stations); $('#dlgStations').showModal(); }
      else if (act === 'add') openAdd();
      else if (act === 'undo') undo();
      else if (act === 'exportmenu') $('#expMenu').classList.toggle('open');
      else if (act === 'xlsx') { $('#expMenu').classList.remove('open'); exportXlsx(); }
      else if (act === 'print') { $('#expMenu').classList.remove('open'); var un0 = unmanned(); if (un0.length) showNeed(un0); else openPrint(); }
      else if (act === 'needfix') { $('#dlgNeed').close(); var n0 = $('.st.need'); if (n0) n0.scrollIntoView({ block: 'center', behavior: 'smooth' }); if (document.body.getAttribute('data-tab') === 'crew' && innerWidth <= 760) { var tb = $('[data-act=tab-st]'); if (tb) tb.click(); } }
      else if (act === 'needprint') { $('#dlgNeed').close(); openPrint(); }
      else if (act === 'db') { $('#expMenu').classList.remove('open'); openDb(); }
      else if (act === 'recrew') { openRcDays(); }
      else if (act === 'rcday') { $('#dlgRecrew').close(); rcOpen(actEl.getAttribute('data-iso'), false); }
      else if (act === 'dbrecrew') { dbRun(useRecrewDb(), 'Saving into recrew_db, shared with ReCrew Scheduler.'); }
      else if (act === 'dbnew') { dbRun(DB.createNew(), 'Database file created. Every change is now saved into it.'); }
      else if (act === 'dbopen') { dbRun(DB.openExisting(), 'Database file connected: history merged, saving into it from now on.'); }
      else if (act === 'dbre') { dbRun(DB.reconnect(), 'Database file reconnected.'); }
      else if (act === 'dboff') { DB.disconnect(); renderDb(); toast('Database file disconnected. Work is still kept in this browser.'); }
      else if (act === 'dbdown') { download('crew-db.json', new Blob([DB.exportText()], { type: 'application/json' })); toast('crew-db.json downloaded. Keep it somewhere safe.'); }
      else if (act === 'dbup') { $('#fileIn').click(); }
      else if (act === 'ses') { var k = actEl.getAttribute('data-ses'); switchSession(k); S.ui.askedAt = Date.now(); save(); if ($('#dlgSession').open) $('#dlgSession').close(); renderAll(); }
      else if (act === 'askses') askSession();
      else if (act === 'chgdate') askDate('manual', null, null, S.meta && S.meta.iso);
      else if (act === 'crewhist') { $('#expMenu').classList.remove('open'); openCrew(actEl.getAttribute('data-k')); }
      else if (act === 'crewpick') { crewSel = actEl.getAttribute('data-k'); renderCrew(); }
      else if (act === 'restoreown') { restoreOwn(); }
      else if (act === 'noown') { delete S.offerOwn; save(); renderBoard(); }
      else if (act === 'repeatlast') { openRepeat(lastDay()); }
      else if (act === 'ntadd') { var nl = $('#ntList'); if (nl.children.length < 8) { nl.insertAdjacentHTML('beforeend', noteRow({ i: '', t: '' })); $('.nt-t', nl.lastElementChild).focus(); } else toast('Up to 8 lines fit on the printout.'); }
      else if (act === 'ntdel') { var row = actEl.closest('.nt-row'), nl2 = $('#ntList'); if (nl2.children.length > 1) row.remove(); else { $('.nt-t', row).value = ''; $('.nt-i', row).value = ''; } }
      else if (act === 'ntclear') { $('#ntTitle').value = ''; $('#ntList').innerHTML = noteRow({ i: '', t: '' }); }
      else if (act === 'drill') { if (drillOf()) enterDrill(); else openDrill(); }
      else if (act === 'drilledit') { openDrill(); }
      else if (act === 'drillexit') { leaveDrill(); }
      else if (act === 'drgo') { saveDrill(); }
      else if (act === 'drdel') { var dk = drillOf(); if (dk && window.confirm('Cancel the ' + dk.time + ' drill for ' + svcLabel().toLowerCase() + '?\n\nIts list and drill assignments are deleted. Your regular board stays as it is.')) { leaveDrill(true); delete S.drills[drillKey()]; if ($('#dlgDrill').open) $('#dlgDrill').close(); save(); renderAll(); toast('Drill cancelled.'); } }
      else if (act === 'drfile') { $('#drFile').click(); }
      else if (DRILL && /^(repeatlast|days|smart)$/.test(act)) { toast('Not on the drill board. Go back to the regular board first.'); }
      else if (act === 'tl') { S.ui.tl = !S.ui.tl; if (S.ui.tl) tlT = null; save(); renderBoard(); }
      else if (act === 'tlnow') { tlT = tlNow(); tlSv = S.ui.session; if ($('#tlR')) $('#tlR').value = tlT; applyTL(); }
      else if (act === 'findchip') { findChip(actEl.getAttribute('data-id')); }
      else if (act === 'smart') { $('#expMenu').classList.remove('open'); openSmart(); }
      else if (act === 'rvgo') { applyReview(); }
      else if (act === 'rvmode') { S.ui.smartMode = actEl.getAttribute('data-mode'); save(); openSmart(S.ui.smartMode); }
      else if (act === 'days') { $('#expMenu').classList.remove('open'); openRepeat(); }
      else if (act === 'help') { $('#expMenu').classList.remove('open'); $('#dlgHelp').showModal(); }
      else if (act === 'info') { $('#expMenu').classList.remove('open'); showInfo(); }
      else if (act === 'clear') { $('#expMenu').classList.remove('open'); if (Object.keys(S.assign).length && window.confirm('Remove every assignment?')) { snap(); setAssign({}); commit(); toast('Cleared', 'Undo', undo); } }
      else if (act === 'grp') {
        var gk = actEl.getAttribute('data-k'), keys = gk ? gk.split('#') : [];
        /* each click adds or removes a group; none left = everyone */
        if (!keys.length) S.ui.sel = null;
        else {
          var cur = S.ui.sel ? S.ui.sel.slice() : [];
          if (selHas(keys)) cur = cur.filter(function (k) { return keys.indexOf(k) < 0; }); else keys.forEach(function (k) { if (cur.indexOf(k) < 0) cur.push(k); });
          S.ui.sel = cur.length ? cur : null;
        }
        selected.clear(); save(); renderAll();
        if (!keys.length) $('#side').scrollTop = 0;
      }
      else if (act === 'allrooms') { S.ui.allRooms = actEl.getAttribute('data-v') === '1'; save(); $('#dlgInfo').close(); rereadLast(); }
      else if (act === 'sync') { openSync(); }
      else if (act === 'publish') { $('#expMenu').classList.remove('open'); publish(); }
      else if (act === 'crewcode') {
        var cc = $('#crewCode').value.trim();
        if (cc.length < 4) { toast('Use at least 4 letters or numbers for the crew code.'); return; }
        S.crewCode = { code: cc, at: Date.now() }; save(); toast('Crew code saved. Crew open ' + (SYNC.config().url || location.origin) + '/crew and enter it once.');
      }
      else if (act === 'syncconnect') {
        var u = ($('#syncUrl').value || hostedUrl()).trim(), k = $('#syncKey').value.trim();
        if (!/^https?:\/\//.test(u)) { toast('Enter the web address of your Crew Assigner site (https://…).'); return; }
        if (!k) { toast('Enter your sync key.'); return; }
        actEl.disabled = true; actEl.textContent = 'Connecting…';
        SYNC.connect(u, k).then(function () { actEl.disabled = false; actEl.textContent = 'Connect'; fillSync(); if (SYNC.config().admin) loadKeys(); toast('Connected. This device now syncs with the cloud.'); },
          function (e) { actEl.disabled = false; actEl.textContent = 'Connect'; toast(e.status === 401 ? 'That sync key was not accepted.' : 'Could not reach ' + u + (e.status ? ' (' + e.message + ')' : ': check the address and the connection.')); });
      }
      else if (act === 'syncnow') { SYNC.syncNow(); }
      else if (act === 'syncoff') { SYNC.disconnect(); fillSync(); toast('Cloud sync turned off on this device. Everything stays here.'); }
      else if (act === 'keynew') {
        var nm = $('#newKeyName').value.trim(); if (!nm) { toast('Give the key a name, e.g. the manager\'s name.'); return; }
        SYNC.api('/api/keys', { name: nm }).then(function (j) { $('#newKeyName').value = ''; $('#newKeyTok').value = j.token; $('#newKeyOut').hidden = false; loadKeys(); }, function (e) { toast('Could not create the key: ' + e.message); });
      }
      else if (act === 'keycopy') { var tk = $('#newKeyTok'); tk.select(); try { navigator.clipboard.writeText(tk.value); toast('Key copied.'); } catch (e) { document.execCommand('copy'); } }
      else if (act === 'keyrevoke') { var kid = actEl.getAttribute('data-id'); if (confirm('Cancel this key? Devices using it stop syncing.')) SYNC.api('/api/keys/revoke', { id: kid }).then(loadKeys); }
      else if (act === 'crewsv') { crewSv = actEl.getAttribute('data-sv'); renderCrew(); }
      else if (act === 'view') { S.ui.view = actEl.getAttribute('data-v'); save(); renderBoard(); }
      else if (act === 'tolist') { var sd = $('#side'), sh = $('#side .search'); sd.scrollTo({ top: Math.max(0, $('#pool').offsetTop - (sh ? sh.offsetHeight + 8 : 0)), behavior: 'smooth' }); }
      else if (act === 'moreopts') { var o = $('#opts'); o.hidden = !o.hidden; $('#moreBtn').textContent = o.hidden ? 'More options' : 'Fewer options'; }
      else if (act === 'unhide') { snap(); S.hidden = {}; commit(); }
      else if (act === 'selclear') { selected.clear(); refreshSelClasses(); }
      else if (act === 'tab-crew') setTab('crew');
      else if (act === 'tab-st') setTab('st');
      else if (act === 'gostations') setTab('st');
      else if (act === 'more') { var mc = tg.closest('.chip'), rc = actEl.getBoundingClientRect(); showCtx(rc.left - 150, rc.bottom + 2, mc.getAttribute('data-id')); }
      return;
    }
    var grp = tg.closest('[data-grp]');
    if (grp) { var gk = grp.getAttribute('data-grp'); S.ui.col[gk] = !S.ui.col[gk]; save(); grp.parentNode.classList.toggle('closed', !!S.ui.col[gk]); return; }
    var chipEl = tg.closest('.chip');
    if (chipEl) { var cid = chipEl.getAttribute('data-id'); if (selected.has(cid)) selected.delete(cid); else selected.add(cid); refreshSelClasses(); return; }
    var st = tg.closest('.st');
    if (st && selected.size) { assign(Array.from(selected), st.getAttribute('data-st')); if (isPhone()) setTab('crew'); return; }
  });

  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.id === 'optLeads') { S.ui.leads = t.checked; selected.clear(); commit(); }
    else if (t.id === 'optAll') { S.ui.allShifts = t.checked; selected.clear(); commit(); }
    else if (t.hasAttribute && t.hasAttribute('data-svc')) {
      var all = S.blocks.map(function (b) { return b.key; }), cur = S.ui.sel ? S.ui.sel.slice() : all.slice(), k = t.getAttribute('data-svc'), i = cur.indexOf(k);
      if (t.checked && i < 0) cur.push(k); if (!t.checked && i >= 0) cur.splice(i, 1);
      S.ui.sel = cur.length === all.length ? null : cur; selected.clear(); save(); index(); buildDup(); renderSide(); renderBoard(); renderTabs(); renderSelBar();
    }
    else if (t.id === 'fileIn') { var f = t.files[0]; t.value = ''; handleFile(f); }
  });
  $('#q').addEventListener('input', function () { renderSide(); renderTabs(); var f = markSearch(); if (f && !isPhone()) { var r = f.getBoundingClientRect(); if (r.top < 60 || r.bottom > innerHeight) f.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } });
  $('#crewQ').addEventListener('input', renderCrew);
  $('#side').addEventListener('scroll', updateJump, { passive: true });
  window.addEventListener('resize', updateJump);
  document.addEventListener('contextmenu', function (ev) { var c = ev.target.closest && ev.target.closest('.chip'); if (!c) return; ev.preventDefault(); showCtx(ev.clientX, ev.clientY, c.getAttribute('data-id')); });
  document.addEventListener('keydown', function (ev) {
    var typing = /INPUT|TEXTAREA|SELECT/.test((ev.target.tagName || ''));
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'z' || ev.key === 'Z') && !typing) { ev.preventDefault(); undo(); }
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && !typing && selected.size) { ev.preventDefault(); assign(Array.from(selected), null); return; }
    if (ev.key === 'Escape') { hideCtx(); $('#expMenu').classList.remove('open'); if (selected.size) { selected.clear(); refreshSelClasses(); } }
  });
  $('#dlgStations').addEventListener('close', function () {
    if ($('#dlgStations').returnValue !== 'save') return;
    var list = parseStations($('#stText').value, S.stations);
    var ids = {}; list.forEach(function (s) { ids[s.id] = 1; });
    snap(); var lost = 0; Object.keys(S.assign).forEach(function (k) { if (!ids[S.assign[k]]) { delete S.assign[k]; lost++; } });
    S.stations = list; S.stAt = Date.now(); S.placeholder = false; commit(); toast(list.length + ' stations saved' + (lost ? ' · ' + lost + ' crew moved back to the list' : ''), lost ? 'Undo' : '', undo);
  });
  $('#dlgDate').addEventListener('close', function () {
    var v = $('#dlgDate').returnValue, P = pendingLoad, iso = $('#dateIn').value; pendingLoad = null;
    if (P && P.reason === 'manual' || !P) { if (v === 'use' && iso) relabelDate(iso); return; }
    if (v === 'use' && iso) loadParsed(P.res, P.fileName, { iso: iso });
    else if (v === 'alt') loadParsed(P.res, P.fileName, { iso: P.fileIso });
    else toast('Schedule not loaded.');
  });
  $('#drFile').addEventListener('change', function () { var f = this.files[0]; this.value = ''; if (f) loadExempt(f); });
  $('#drBody').addEventListener('change', function (ev) { var c = ev.target.closest('[data-drk]'); if (c) drillTick(c.getAttribute('data-drk'), c.checked); });
  $('#drTime').addEventListener('change', function () { if (drillDraft) { drillDraft.time = this.value || '09:30'; drillPick(drillDraft); renderDrill(); } });
  document.addEventListener('input', function (ev) { if (ev.target && ev.target.id === 'tlR') { tlT = +ev.target.value; tlSv = S.ui.session; applyTL(); } });
  $('#rvDay').addEventListener('change', function () { openRepeat(otherDays()[+this.value]); });
  $('#rvBody').addEventListener('change', countReview);
  $('#rvSmart').addEventListener('change', countReview);
  $('#dlgDays').addEventListener('close', function () {
    if ($('#dlgDays').returnValue !== 'apply') return;
    var r = $('#daysList input:checked'); if (!r) return;
    applyDay(otherDays()[+r.value], $('#daysKeep').checked);
  });
  $('#dlgPrint').addEventListener('close', function () {
    readNotes();
    if ($('#dlgPrint').returnValue !== 'print') return;
    var o = { head: $('#prHead').value.trim() || 'Crew Assignments', idx: $('#prIdx').checked, skipEmpty: $('#prEmpty').checked, un: $('#prUn').checked, map: !!($('#prMap') && $('#prMap').checked), drill: !$('#prDrillRow').hidden && $('#prDrill').checked };
    S.ui.print = o; save(); printBoard(o);
  });
  $('#dlgAdd').addEventListener('close', function () { if ($('#dlgAdd').returnValue === 'add') doAdd(); });

  /* ------------------------------------------------------------------- boot */
  document.body.setAttribute('data-tab', 'crew');
  S = upgrade(load() || fresh());
  if (/(^|[#&])allrooms\b/.test(location.hash)) S.ui.allRooms = true;   /* a link can open the app reading every dining room */
  /* first run, or still on the old sample stations: use the standard station list */
  if (!S.stations || (!S.stations.length && S.placeholder !== false) || S.placeholder) {
    var keep = S.stations && S.stations.length && S.placeholder ? {} : null;
    S.stations = parseStations(DEFAULT_STATIONS, []); S.placeholder = false;
    if (keep) { S.assign = {}; }
  }
  renderAll(); splitNote();
  DB.boot().then(function () { renderDb(); rcCheck(true); });
  /* changes made in ReCrew Scheduler show up here: looked for every 15 s and when this window is used again */
  setInterval(function () { rcCheck(false); }, 15000);
  window.addEventListener('focus', function () { rcCheck(false); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) rcCheck(false); });
  if (window.CrewSync) {
    SYNC = CrewSync.create({ items: syncItems, apply: syncApply, canDelete: syncCanDelete, onStatus: renderSync });
    SYNC.start(); renderSync();
  }
  /* the hosted page keeps working without a connection after the first visit */
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(function () { });
  /* a new working session (app opened again after a few hours): ask which service */
  if (S.entries.length && (!S.ui.askedAt || Date.now() - S.ui.askedAt > 3 * 3600 * 1000)) askSession();
  window.__sync = function () { return SYNC; };
  window.__crew = { pkey: function (n) { return pkey(n); }, ranges: function (e) { return rangesOf(e, null, true); }, pick: function (words) { var k = S.blocks.filter(function (b) { return words.some(function (w) { return b.title.indexOf(w) >= 0; }); }).map(function (b) { return b.key; }); S.ui.sel = k.length ? k : null; selected.clear(); save(); renderAll(); return k.length; }, get state() { return S; }, handleFile: handleFile, sheet: function (o) { $('#printSheet').innerHTML = buildCrewSheet(Object.assign(printDefaults(), o || {})); fitPages(); } };
})();
