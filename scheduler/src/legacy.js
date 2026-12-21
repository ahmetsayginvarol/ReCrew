/* Moving old schedules in: many Excel files at once, each a day on the board.
 * The old files are laid out the same way day to day, but their headings are written freely
 * ("HC Service from 11:30 TILL 1:30", "BellBox Support 11:00 - 13:30", "(BREAKFAST HC ON DUTY @ 5:30 TILL 11:30) & ( BBX … )").
 * Here every heading is boiled down to a comparable name, headings of one name are grouped by their hours
 * (a duty split in time, 11:30-13:30 and 13:30-15:30, stays two duties), each group is matched to a duty of
 * ours, and the hours most people worked across the files are offered as the duty's template hours.
 * Nothing changes until the manager confirms the plan (apply).
 */
(function (root) {
  'use strict';
  var node = typeof module !== 'undefined' && module.exports;
  var T = node ? require('./time.js') : root.RS.time;
  var N = node ? require('./names.js') : root.RS.names;
  var M = node ? require('./model.js') : root.RS.model;

  var STOP = { TO: 1, THE: 1, IN: 1, AT: 1, WITH: 1, AND: 1, FROM: 1, TILL: 1, UNTIL: 1, ON: 1, OF: 1, REPORT: 1, FOR: 1, ONLY: 1, A: 1 };
  var ROLE_ONLY = /^(JR|JUNIOR|ASST|ASSISTANT|HEAD|SENIOR|SR)?\s*(WAITERS?|WAITRESS(ES)?|CAPOS?|SUPERVISORS?|RUNNERS?|BUSBOYS?|HOSTS?|HOSTESS(ES)?|ATTENDANTS?|STAFF|TEAM)$/;
  var ONE_TIME = /\b\d{1,2}[:.]\d{2}\s*(?:[ap]\.?\s?m\.?)?(?![\w])|\b\d{1,2}\s*[ap]\.?\s?m\b\.?/gi;
  var COMBINED = /\)\s*&\s*\(/;

  /* ---- names of duties ---- */
  /* the heading as a duty name: times, "@" and trailing dots gone. "REPORT @ 10:00 AM in Bordeaux" -> "REPORT in Bordeaux" */
  function clean(title) {
    var s = T.stripTimes(title) || String(title || '');
    s = s.replace(ONE_TIME, ' ').replace(/(^|\s)[@\-–]+(?=\s|$)/g, ' ').replace(/\(\s*\)/g, ' ');
    return s.replace(/\s+/g, ' ').replace(/^[\s.,;:\-–@&]+|[\s.,;:\-–@&]+$/g, '').trim();
  }
  /* the comparable key: spelling variants made one, little words and remarks in brackets left out */
  function canon(s) {
    s = String(s || '').toUpperCase()
      .replace(/W\s*\.\s*F\s*\.\s*M\.?|\bW\.?F\.?M\b/g, 'WFM')
      .replace(/\bB\.?\s*BOX\b|\bBBX\b|\bBELL\s*BOX\b/g, 'BELLBOX')
      .replace(/\bFRESCO\s+BALDI\b/g, 'FRESCOBALDI')
      .replace(/\bJR\s*\./g, 'JR ')
      .replace(/\bOFFICERS?'?S?\b/g, 'OFFICERS');
    var bare = s.replace(/\([^)]*\)/g, ' ');
    if (words(bare).length && !ROLE_ONLY.test(words(bare).join(' '))) s = bare;
    return words(s).join(' ');
  }
  function words(s) { return String(s || '').replace(/[^A-Z0-9\/ ]+/g, ' ').split(/\s+/).filter(function (w) { return w && !STOP[w]; }); }
  function display(s) { s = String(s || '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim(); return s.toUpperCase(); }

  /* 0..1: words of two duty names that pair up (a typo or two allowed) */
  function lev(a, b) {
    var prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  function similar(a, b) {
    var A = a.split(' ').filter(Boolean), B = b.split(' ').filter(Boolean);
    if (!A.length || !B.length) return 0;
    var used = {}, got = 0;
    A.forEach(function (w) {
      var best = -1, bs = 0;
      B.forEach(function (v, i) { if (used[i]) return; var m = Math.max(w.length, v.length), r = 1 - lev(w, v) / m; if (r > bs) { bs = r; best = i; } });
      if (best >= 0 && bs >= 0.8) { used[best] = 1; got += bs; }
    });
    return 2 * got / (A.length + B.length);
  }

  /* ---- hours ---- */
  function minutes(rs) { return (rs || []).reduce(function (a, r) { return a + r[1] - r[0]; }, 0); }
  function common(a, b) {
    var n = 0;
    (a || []).forEach(function (r) { (b || []).forEach(function (q) { n += Math.max(0, Math.min(r[1], q[1]) - Math.max(r[0], q[0])); }); });
    return n;
  }
  /* how much two sets of hours are the same work: shared time over the shorter one */
  function overlap(a, b) { var m = Math.min(minutes(a), minutes(b)); return m ? common(a, b) / m : 0; }
  /* "Breakfast Service Bordeaux 06:30 AM": a start only */
  function startOf(text) {
    var m = String(text || '').match(/(\d{1,2})[:.](\d{2})\s*([ap])?\.?\s?m?/i);
    if (!m) return null;
    var h = +m[1] % 12, mm = +m[2], ap = (m[3] || '').toLowerCase();
    if (ap === 'p') h += 12; else if (!ap && +m[1] === 12) h = 12; else if (!ap && h * 60 + mm < 300) h += 12;
    return h * 60 + mm;
  }
  function shift(rs, by) { return rs.map(function (r) { return [r[0] + by, r[1] + by]; }); }

  /* ---- reading the files ---- */
  function isoOf(d) { if (!d) return ''; d = new Date(d); if (isNaN(d)) return ''; return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  /* one heading and its people */
  function readBlock(b, res, kind) {
    var title = String(b.title || ''), both2 = COMBINED.test(title), parts = both2 ? title.split(COMBINED) : [title];
    var name = clean(both2 ? parts[0].replace(/[()]/g, ' ') : title), key = canon(name);
    var also = parts.slice(1).map(function (p) { return clean(p.replace(/[()]/g, ' ')); }).filter(Boolean);
    var subs = (b.subs || []).filter(function (s) { var k = canon(clean(s)); return k && k !== key; });
    var own = T.parseRanges(title, kind), text = title;
    /* "WAITERS 15:00 - 16:00 (WFM BUFFET)" under "TEA TIME HC ON DUTY @ 06:30 TILL 11:00": the line above names the duty */
    if (subs.length && ROLE_ONLY.test(canon(name.replace(/\([^)]*\)/g, ' ')))) {
      also.unshift(name); name = clean(subs[0]); key = canon(name); text = title + ' ' + subs[0];
    } else if (!own.length) text = [title].concat(b.subs || [], b.timeFrom ? [b.timeFrom] : []).join(' ');
    var both = { sea: T.parseRanges(text, 'sea'), port: T.parseRanges(text, 'port'), turn: T.parseRanges(text, 'turn') };
    var ranges = both[kind], start = ranges.length ? ranges[0][0] : startOf(text);
    var chart = (res.charts || {})[b.key] || null;
    var entries = res.entries.filter(function (e) { return e.blockKey === b.key; }).map(function (e) {
      var mine = e.hours ? T.parseRanges(e.hours, kind) : [];
      return { name: e.name, lead: !!e.lead, ranges: mine.length ? mine : ranges, own: !!mine.length, note: [e.note].concat(e.tags || []).filter(Boolean).join(' · ') };
    });
    return { key: b.key, sheet: M.sheetLabel(b.sheet), title: title, name: display(name) || display(title), canon: key || canon(title), also: also,
      ranges: ranges, both: both, split: /\bsea\s*days?\b/i.test(text) && /\bport\s*days?\b/i.test(text), start: start, chart: chart, entries: entries };
  }

  /* a workbook is one day, or one day a sheet when its sheets carry different dates */
  function readBook(file, res, opts) {
    var meta = res.meta || {}, bySheet = {}, isos = {};
    (meta.dates || []).forEach(function (x) { var i = isoOf(x.date); if (i) { bySheet[x.sheet] = i; isos[i] = 1; } });
    var list = Object.keys(isos).sort();
    if (list.length < 2) list = [list[0] || isoOf(meta.date)];
    var kind0 = M.kindOf(meta) || 'sea';
    return list.map(function (iso, n) {
      var key = file + '#' + n, o = (opts.days || {})[key] || {};
      var day = { key: key, file: file, iso: o.iso !== undefined ? o.iso : iso, kind: o.kind || kind0, port: o.port !== undefined ? o.port : (meta.port || ''), blocks: [], warnings: res.warnings || [] };
      res.blocks.forEach(function (b) {
        if (list.length > 1 && bySheet[b.sheet] && bySheet[b.sheet] !== iso) return;
        if (!res.entries.some(function (e) { return e.blockKey === b.key; })) return;
        day.blocks.push(readBlock(b, res, day.kind));
      });
      return day;
    });
  }

  /* ---- the plan ---- */
  /* books: [{file, res}] where res is CrewParser.parseWorkbook (+ charts from M.readCharts)
     opts.days: {dayKey: {iso, kind, port}} what the manager corrected */
  function plan(S, books, opts) {
    opts = opts || {};
    var days = [];
    books.forEach(function (bk) { days = days.concat(readBook(bk.file, bk.res, opts)); });
    var seen = {};
    days.forEach(function (d) {
      d.planned = !!(d.iso && S.days[d.iso]);
      d.twin = d.iso && seen[d.iso] ? seen[d.iso] : '';   /* two files of one date: the first is used */
      if (d.iso && !seen[d.iso]) seen[d.iso] = d.file;
    });

    /* headings of one name in one place, grouped by hours: blocks whose hours are mostly the same work */
    var groups = {}, order = [];
    days.forEach(function (d) {
      d.blocks.forEach(function (b) {
        var g = b.sheet + '|' + b.canon;
        if (!groups[g]) { groups[g] = []; order.push(g); }
        groups[g].push({ day: d, b: b });
      });
    });
    var rows = [];
    order.forEach(function (g) {
      var list = groups[g], clusters = [];
      list.forEach(function (x) {
        var hit = x.b.ranges.length ? clusters.filter(function (c) { return c.some(function (y) { return y.b.ranges.length && overlap(y.b.ranges, x.b.ranges) >= 0.5; }); }) : [];
        if (!x.b.ranges.length) { clusters.length ? clusters.reduce(function (a, c) { return c.length > a.length ? c : a; }, clusters[0]).push(x) : clusters.push([x]); return; }
        if (!hit.length) { clusters.push([x]); return; }
        var into = hit[0];
        hit.slice(1).forEach(function (c) { into.push.apply(into, c); clusters.splice(clusters.indexOf(c), 1); });
        into.push(x);
      });
      clusters.sort(function (a, c) { return firstStart(a) - firstStart(c); });
      /* the plainest way the heading was written names the duty; a part of a split duty adds its start */
      var base = list.map(function (x) { return x.b.name; }).sort(function (a, c) { return a.length - c.length; })[0];
      clusters.forEach(function (c, i) { rows.push(makeRow(g, c, i, clusters.length, base)); });
    });
    suggest(S, rows);

    /* names, once for all the files */
    var people = M.crewList(S, true).map(function (p) { return { id: p.id, name: p.name, aliases: p.aliases }; });
    var names = {};
    days.forEach(function (d) {
      d.blocks.forEach(function (b) {
        b.entries.forEach(function (e) {
          if (!names[e.name]) names[e.name] = { name: e.name, match: N.match(e.name, people), where: [], days: {} };
          if (names[e.name].where.indexOf(b.name) < 0) names[e.name].where.push(b.name);
          names[e.name].days[d.iso] = 1;
        });
      });
    });
    var cg = null;
    days.forEach(function (d) { d.blocks.forEach(function (b) { if (b.chart) cg = b.chart; }); });   /* the newest file's chart */
    var sq = function (x) { return (x.label + '|' + x.tables).replace(/\s+/g, '').toLowerCase(); };
    var chartDiffers = !!cg && cg.filter(function (r) { return r.label || r.tables; }).map(sq).join('\n') !== (S.stations || []).map(sq).join('\n');
    return { days: days, rows: rows, names: names, chartDiffers: chartDiffers, chartRows: cg ? cg.filter(function (r) { return r.label || r.tables; }).length : 0 };
  }
  function firstStart(c) { var s = c.map(function (x) { return x.b.start; }).filter(function (v) { return v != null; }); return s.length ? Math.min.apply(null, s) : 9999; }

  function makeRow(g, c, i, n, base) {
    var b0 = c[0].b, st = firstStart(c), row = { key: g + '|' + i, sheet: b0.sheet, canon: b0.canon, name: base + (n > 1 && st < 9999 ? ' ' + T.fmt(st) : ''), base: base, part: i, parts: n,
      titles: [], also: [], blocks: c, days: {}, people: 0, chart: false, votes: { sea: {}, port: {}, turn: {} }, starts: { sea: {}, port: {}, turn: {} }, both: null, split: false };
    c.forEach(function (x) {
      var b = x.b, k = x.day.kind;
      if (row.titles.indexOf(b.title) < 0) row.titles.push(b.title);
      b.also.forEach(function (a) { if (row.also.indexOf(a) < 0) row.also.push(a); });
      row.days[x.day.key] = 1;
      row.people += b.entries.length;
      if (b.chart) row.chart = true;
      if (!row.both || (b.split && !row.split)) { row.both = b.both; row.split = b.split; }
      b.entries.forEach(function (e) {
        if (e.ranges.length) { var t = T.rangesText(e.ranges); row.votes[k][t] = (row.votes[k][t] || 0) + 1; }
        else if (b.start != null) row.starts[k][b.start] = (row.starts[k][b.start] || 0) + 1;
      });
    });
    row.nDays = Object.keys(row.days).length;
    row.hours = { sea: mode(row.votes.sea), port: mode(row.votes.port), turn: mode(row.votes.turn) };
    var h = row.hours.port || row.hours.turn || row.hours.sea;
    if (n > 1 && h && h.length) row.name = base + ' ' + T.fmt(h[0][0]);
    return row;
  }
  /* the hours most people worked; ties go to the earlier written */
  function mode(v) {
    var best = null;
    Object.keys(v).forEach(function (t) { if (!best || v[t] > v[best]) best = t; });
    return best === null ? null : T.parseRanges(best);
  }

  /* which duty of ours each row is */
  function suggest(S, rows) {
    var duties = M.dutyList(S), mem = (S.legacy && S.legacy.map) || [];
    var stationDuties = duties.filter(function (d) { return d.stations && d.sheet === 'MDR'; });
    var claimed = {};
    var rowHours = function (r) { return r.hours.port || r.hours.turn || r.hours.sea || []; };
    var bestBy = function (list, r) {
      var h = rowHours(r), top = null, sc = -1;
      list.forEach(function (d) { var s = h.length ? Math.max(overlap(h, d.ranges.port), overlap(h, d.ranges.sea), overlap(h, d.ranges.turn || [])) : 0; if (s > sc) { sc = s; top = d; } });
      return { d: top, s: sc };
    };
    var sameName = function (r) {
      var all = duties.filter(function (d) { var c = canon(d.name); return c === r.canon || c.replace(/ \d+$/, '') === r.canon; });
      var here = all.filter(function (d) { return d.sheet === r.sheet; });
      return here.length ? here : all;   /* "HC SERVICE" may be on the other sheet in our templates */
    };
    /* a name split in time: each part takes the duty of that name whose hours fit it best */
    var byName = {}, done = {};
    rows.forEach(function (r) {
      if (r.parts < 2 || done[r.sheet + '|' + r.canon]) return;
      done[r.sheet + '|' + r.canon] = 1;
      var parts = rows.filter(function (x) { return x.sheet === r.sheet && x.canon === r.canon && !x.chart; }), pairs = [];
      sameName(r).forEach(function (d) { parts.forEach(function (x) { var h = rowHours(x); pairs.push({ r: x, d: d, s: h.length ? Math.max(overlap(h, d.ranges.port), overlap(h, d.ranges.sea), overlap(h, d.ranges.turn || [])) : 0 }); }); });
      pairs.sort(function (a, b) { return b.s - a.s; });
      var usedD = {};
      pairs.forEach(function (p) { if (p.s >= 0.5 && !byName[p.r.key] && !usedD[p.d.id]) { byName[p.r.key] = p.d.id; usedD[p.d.id] = 1; claimed[p.d.id] = 1; } });
    });
    rows.forEach(function (r) {
      r.options = [];
      /* 1. what the manager chose before */
      var mm = mem.filter(function (x) { return x.sheet === r.sheet && x.canon === r.canon && (x.target === 'skip' || S.duties[x.target]) && (!x.ranges.length || !rowHours(r).length || overlap(x.ranges, rowHours(r)) >= 0.5); });
      if (mm.length) { set(r, mm[0].target, 'remembered'); return; }
      /* 2. a station chart goes to the meal's station duty */
      if (r.chart && stationDuties.length) {
        var meal = (r.titles.join(' ').match(/breakfast|brunch|lunch/i) || [''])[0].toUpperCase();
        var byMeal = meal && stationDuties.filter(function (d) { return d.name.toUpperCase().indexOf(meal) >= 0; })[0];
        set(r, (byMeal || stationDuties[0]).id, 'chart'); return;
      }
      /* 3. the same name ("HC SERVICE", "HC SERVICE 2"): settled for the whole name at once, below */
      if (byName[r.key]) { set(r, byName[r.key], 'name'); return; }
      if (sameName(r).length && r.parts === 1) { set(r, bestBy(sameName(r), r).d.id, 'name'); return; }
      /* 4. one part of a combined heading names a duty of ours */
      var alt = duties.filter(function (d) { return d.sheet === r.sheet && !claimed[d.id] && r.also.some(function (a) { return canon(a) === canon(d.name); }); })[0];
      if (alt) { set(r, alt.id, 'name'); return; }
      /* 5. a name that is nearly the same */
      var sim = duties.map(function (d) { return { d: d, s: similar(r.canon, canon(d.name)) * (d.sheet === r.sheet ? 1 : 0.85) }; })
        .filter(function (x) { return x.s >= 0.75 && !claimed[x.d.id] && canon(x.d.name).replace(/ \d+$/, '') !== r.canon; }).sort(function (a, b) { return b.s - a.s; });
      if (sim.length) { set(r, sim[0].d.id, 'similar', sim[0].s); return; }
      set(r, 'new', 'new');
    });
    function set(r, target, how, score) { r.suggest = target; r.how = how; r.score = score || 1; if (target !== 'new' && target !== 'skip' && how !== 'chart') claimed[target] = 1; }
  }

  /* ---- template hours ---- */
  /* map: {rowKey: dutyId | 'new' | 'skip'}. Returns what the files say about each duty's hours:
     changes: [{key, dutyId, name, kind, now, files, count, of, days, others:[{text, n}], how:'change'|'set'|'start'}]
     fresh:   [{rowKey, name, sheet, ranges:{sea, port}, guessed}] the new duties and their hours */
  function hours(S, P, map) {
    var agg = {}, fresh = [];
    P.rows.forEach(function (r) {
      var t = map[r.key] || r.suggest;
      if (t === 'skip') return;
      if (t === 'new') { fresh.push(newHours(r, P)); return; }
      var a = agg[t] = agg[t] || { votes: { sea: {}, port: {}, turn: {} }, starts: { sea: {}, port: {}, turn: {} }, days: { sea: {}, port: {}, turn: {} } };
      M.KINDS.forEach(function (k) {
        Object.keys(r.votes[k]).forEach(function (x) { a.votes[k][x] = (a.votes[k][x] || 0) + r.votes[k][x]; });
        Object.keys(r.starts[k]).forEach(function (x) { a.starts[k][x] = (a.starts[k][x] || 0) + r.starts[k][x]; });
      });
      r.blocks.forEach(function (x) { a.days[x.day.kind][x.day.key] = 1; });
    });
    var changes = [];
    Object.keys(agg).forEach(function (id) {
      var d = S.duties[id], a = agg[id]; if (!d) return;
      M.KINDS.forEach(function (k) {
        var now = M.hours(d, k), v = a.votes[k], of = sum(v), nd = Object.keys(a.days[k]).length;
        var top = mode(v);
        if (top) {
          if (M.sameRanges(top, now)) return;
          var t = T.rangesText(top);
          changes.push({ key: id + '|' + k, dutyId: id, name: d.name, kind: k, now: now, files: top, count: v[t], of: of, days: nd, how: now.length ? 'change' : 'set',
            others: Object.keys(v).filter(function (x) { return x !== t; }).sort(function (p, q) { return v[q] - v[p]; }).slice(0, 3).map(function (x) { return { text: x, n: v[x] }; }) });
          return;
        }
        var st = a.starts[k], s0 = null;
        Object.keys(st).forEach(function (x) { if (s0 === null || st[x] > st[s0]) s0 = x; });
        if (s0 === null) return;
        s0 = +s0;
        if (now.length && now[0][0] === s0) return;
        changes.push({ key: id + '|' + k, dutyId: id, name: d.name, kind: k, now: now, files: now.length ? shift(now, s0 - now[0][0]) : [[s0, s0 + 240]], count: st[s0], of: sum(st), days: nd,
          how: 'start', guessed: !now.length, others: [] });
      });
    });
    return { changes: changes, fresh: fresh };
  }
  function lastChart(d) { var c = null; d.blocks.forEach(function (b) { if (b.chart) c = b.chart; }); return c; }
  function sum(v) { return Object.keys(v).reduce(function (a, x) { return a + v[x]; }, 0); }
  /* a new duty's hours on each kind of day, and the kinds it runs on: a kind of day the files have but
     where the duty never appears is left unticked ("Water Station" on port days only) */
  function newHours(r, P) {
    var seen = { sea: r.hours.sea, port: r.hours.port, turn: r.hours.turn }, guessed = false, had = {}, on = {};
    (P ? P.days : []).forEach(function (d) { had[d.kind] = 1; });
    M.KINDS.forEach(function (k) {
      if (seen[k]) return;
      var st = r.starts[k], s0 = null;
      Object.keys(st).forEach(function (x) { if (s0 === null || st[x] > st[s0]) s0 = x; });
      if (s0 !== null) { seen[k] = [[+s0, +s0 + 240]]; guessed = true; }
    });
    var worked = {};
    M.KINDS.forEach(function (k) { worked[k] = !!seen[k] || r.blocks.some(function (x) { return x.day.kind === k; }); });
    /* a kind of day not in the files: the heading's own hours for it, or those of the nearest kind */
    var NEAR = { sea: ['port', 'turn'], port: ['turn', 'sea'], turn: ['port', 'sea'] };
    M.KINDS.forEach(function (k) {
      if (!seen[k]) seen[k] = r.split && r.both && r.both[k].length ? r.both[k] : (seen[NEAR[k][0]] || seen[NEAR[k][1]] || []);
      on[k] = worked[k] || !had[k];
    });
    return { rowKey: r.key, name: r.name, sheet: r.sheet, ranges: seen, on: on, guessed: guessed, stations: r.chart };
  }

  /* ---- doing it ---- */
  /* decide: { map: {rowKey: target}, keep: {changeKey: true} (leave the template, people keep their hours),
               names: {scheduleName: crewId|'new'|'skip'}, replace: {dayKey: true}, useChart } */
  function apply(S, P, decide) {
    decide = decide || {};
    var map = {}, out = { days: [], places: 0, newDuties: [], updated: [], skipped: [] };
    P.rows.forEach(function (r) { map[r.key] = (decide.map || {})[r.key] || r.suggest; });
    var H = hours(S, P, map);

    /* new duties, placed after the duty above them in the first file they are in */
    var made = {}, taken = {};
    M.dutyList(S).forEach(function (d) { taken[d.sheet + '|' + d.name.toUpperCase()] = 1; });
    H.fresh.forEach(function (f) {
      var nm = f.name, n = 2;
      while (taken[f.sheet + '|' + nm]) nm = f.name + ' ' + n++;
      taken[f.sheet + '|' + nm] = 1;
      var id = M.rid('d');
      S.duties[id] = { id: id, name: nm, sheet: f.sheet, ranges: { sea: f.ranges.sea, port: f.ranges.port, turn: f.ranges.turn }, on: f.on, target: { sea: 0, port: 0, turn: 0 }, order: 1e6, half: 0, stations: !!f.stations };
      made[f.rowKey] = id; out.newDuties.push(nm);
    });
    var rowOf = {};
    P.rows.forEach(function (r) { r.blocks.forEach(function (x) { rowOf[x.day.key + '|' + x.b.key] = r; }); var t = map[r.key]; r.target = t === 'new' ? made[r.key] : t === 'skip' ? null : t; });
    var placed = {}, prev = -1;
    P.days.forEach(function (d) {
      d.blocks.forEach(function (b) {
        var r = rowOf[d.key + '|' + b.key], id = r && r.target; if (!id || !S.duties[id]) return;
        if (made[r.key] && !placed[id]) { S.duties[id].order = prev + 0.001 * (Object.keys(placed).length + 1); placed[id] = 1; }
        prev = S.duties[id].order;
      });
    });
    M.dutyList(S).forEach(function (d, k) { d.order = k; });

    /* template hours: the files' most common hours, unless the manager kept ours */
    H.changes.forEach(function (c) {
      if (c.how !== 'set' && (decide.keep || {})[c.key]) return;
      var dd = S.duties[c.dutyId];
      dd.ranges[c.kind] = c.files.map(function (r) { return r.slice(); });
      dd.on = dd.on || M.onFrom(dd.ranges); dd.on[c.kind] = true;   /* worked on that kind of day in the files */
      out.updated.push(c.name + ' (' + c.kind + ')');
    });

    /* what was chosen is remembered for the next files */
    S.legacy = S.legacy || { map: [] };
    P.rows.forEach(function (r) {
      var t = r.target || 'skip', h = r.hours.port || r.hours.turn || r.hours.sea || [];
      S.legacy.map = S.legacy.map.filter(function (x) { return !(x.sheet === r.sheet && x.canon === r.canon && (!x.ranges.length || !h.length || overlap(x.ranges, h) >= 0.5)); });
      S.legacy.map.push({ sheet: r.sheet, canon: r.canon, ranges: h, target: t });
    });

    /* people */
    var idOf = {};
    Object.keys(P.names).forEach(function (nm) {
      var x = P.names[nm], m = x.match, pick = (decide.names || {})[nm];
      if (m.how === 'exact' || m.how === 'alias') { idOf[nm] = m.id; return; }
      if (!pick || pick === 'skip') return;
      if (pick === 'new') { var id = M.rid('c'); S.crew[id] = { id: id, name: N.display(nm), fromList: false, active: true, notes: '', daysOff: [], aliases: [] }; idOf[nm] = id; return; }
      if (!S.crew[pick]) return;
      idOf[nm] = pick;
      var p = S.crew[pick], k = N.key(nm);
      if (N.key(p.name) !== k && (p.aliases || []).indexOf(k) < 0) p.aliases = (p.aliases || []).concat([k]);
    });

    /* the days */
    var list = P.days.slice().sort(function (a, b) { return a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0; });
    var last = list.filter(function (d) { return d.blocks.some(function (b) { return b.chart; }); }).pop();   /* the station list comes from the newest chart */
    list.forEach(function (d) {
      if (!T.isIso(d.iso) || d.twin || (d.planned && !(decide.replace || {})[d.key])) { out.skipped.push(d); return; }
      S.days[d.iso] = { iso: d.iso, kind: d.kind, port: d.port, assigns: [], dinner: {}, overrides: [] };
      var seen = {};
      d.blocks.forEach(function (b) {
        var r = rowOf[d.key + '|' + b.key], id = r && r.target; if (!id || !S.duties[id]) return;
        var tpl = M.hours(S.duties[id], d.kind);
        b.entries.forEach(function (e) {
          var cid = idOf[e.name]; if (!cid) return;
          var k = cid + '|' + id; if (seen[k]) return; seen[k] = 1;
          var a = M.addAssign(S, d.iso, cid, id, e.ranges.length && !M.sameRanges(e.ranges, tpl) ? e.ranges : null);
          a.lead = e.lead; a.note = e.note; out.places++;
        });
        if (b.chart) M.importChart(S, d.iso, id, b.chart, idOf, !!decide.useChart && d === last && b.chart === lastChart(d));
      });
      out.days.push(d.iso);
    });
    return out;
  }

  var api = { clean: clean, canon: canon, similar: similar, overlap: overlap, startOf: startOf, readBook: readBook, plan: plan, hours: hours, apply: apply };
  if (node) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.legacy = api; }
})(typeof window !== 'undefined' ? window : this);
