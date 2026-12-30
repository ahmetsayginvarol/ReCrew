/* The printed schedule as a designed PDF (A4 landscape, one page per sheet when it fits).
 *
 * Each duty is a card: a header with the duty's colour, its name, head count and hours; leads first with a
 * LEAD tag; then numbered names, with personal hours or a note in grey at the right. The MDR station chart is
 * a table (ST | tables | two names) with closed stations greyed out. Cards flow down columns like a
 * newspaper; a long card continues in the next column with its header repeated. The letters are made as
 * big as will still fit the page, so the sheet reads from a distance on the crew notice board.
 *
 * layout() only measures and places (it returns drawing operations), so it can be tested without a PDF;
 * build() draws those operations with jsPDF and the embedded Inter font.
 */
(function (root) {
  'use strict';
  var RS = root.RS || {};
  var T = RS.time || require('./time.js'), L = RS.layout || require('./layout.js'), M = RS.model || require('./model.js');

  var PAGE = { w: 297, h: 210, m: 10 };
  var HEAD_H = 21, FOOT_H = 7, COL_GAP = 6;
  var PT = 0.3528;                                  /* mm per point */
  var MAX_PT = 15, MIN_PT = 6.5;
  var INK = '#16202b', MUTED = '#6b7785', FAINT = '#9aa5b1', LINE = '#dde3e9', ZEBRA = '#f4f6f8', NAVY = '#0e2233', CARD = '#eef2f5';
  var PALETTE = ['#0c7a8c', '#7c3aed', '#c2410c', '#15803d', '#be185d', '#1d4ed8', '#a16207', '#0f766e', '#9333ea', '#b91c1c', '#4d7c0f', '#475569'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function longDate(iso) { var p = iso.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); return DAYS[d.getUTCDay()] + ' ' + (+p[2]) + ' ' + MONTHS[+p[1] - 1] + ' ' + p[0]; }

  /* ---- measuring: the font metrics come from jsPDF; a stand-in measure is used when there is none ---- */
  function measurer(doc) {
    return function (text, font, size) {
      if (!doc) return String(text).length * size * PT * 0.55;
      doc.setFont(font, 'normal'); doc.setFontSize(size);
      return doc.getTextWidth(String(text));
    };
  }
  /* text cut to a width: first a little smaller, then with an ellipsis */
  function fitText(meas, text, font, size, w) {
    text = String(text || '');
    if (meas(text, font, size) <= w) return { t: text, s: size };
    var s2 = size * 0.86;
    if (meas(text, font, s2) <= w) return { t: text, s: s2 };
    var t = text;
    while (t.length > 1 && meas(t + '…', font, s2) > w) t = t.slice(0, -1);
    return { t: t.replace(/\s+$/, '') + '…', s: s2 };
  }

  /* ---- the blocks of a sheet: one per duty, the station chart first ---- */
  function blocksOf(sheet, colorOf) {
    var gs = sheet.halves[0].concat(sheet.halves[1]);
    /* station charts first; on the W.F.M and Others pages the duties run from the earliest to the latest */
    gs.sort(function (a, b) { return (b.chart ? 1 : 0) - (a.chart ? 1 : 0) || (sheet.sheet !== 'MDR' && a.start !== undefined ? L.byStart(a, b) : 0); });
    return gs.map(function (g) {
      var b = { duty: g.duty, name: g.name, hours: g.hours, ranges: g.ranges, count: g.count, color: colorOf(g.duty), chart: !!g.chart, rows: [] };
      if (g.chart) {
        if (g.leadParts.length) b.rows.push({ type: 'leads', people: g.leadParts });
        b.rows.push({ type: 'sthead' });
        /* crew without a station yet are not printed: the printout shows the chart as placed */
        g.stations.forEach(function (x) {
          if (x.free) { b.count -= x.parts.filter(Boolean).length; return; }
          b.rows.push({ type: 'st', label: x.label, tables: x.tables, tint: x.tint, closed: x.closed, people: x.parts });
        });
      } else {
        g.leads.forEach(function (x) { b.rows.push({ type: 'lead', name: x.name, extra: x.extra, sv: x.sv }); });
        g.rows.forEach(function (x) { b.rows.push({ type: 'row', n: x.n, name: x.name, extra: x.extra, sv: x.sv }); });
      }
      return b;
    });
  }

  /* the W.F.M page in two parts, breakfast then lunch, each under its own heading; lunch starts a column of its own.
     Everyone is listed under each service their own hours cover ("09:30-11:00 & 11:30-15:00": both); a duty's card
     shows the part of its hours that falls in that service. */
  function withServices(sheet, blocks) {
    if (sheet.sheet !== 'WFM') return blocks;
    var out = [];
    [['breakfast', 'BREAKFAST'], ['lunch', 'LUNCH']].forEach(function (sv) {
      var bs = [];
      blocks.forEach(function (b) {
        if (b.chart) return;
        var rows = b.rows.filter(function (r) { return r.sv && r.sv[sv[0]]; });
        if (!rows.length) return;
        var n = 0, mine = (b.ranges || []).filter(function (r) { return L.hits(r, sv[0]) || (!L.hits(r, 'breakfast') && !L.hits(r, 'lunch')); });   /* tea time 15:00-16:00 stays */
        rows = rows.map(function (r) { return r.type === 'row' ? Object.assign({}, r, { n: ++n }) : r; });
        bs.push(Object.assign({}, b, { rows: rows, count: rows.length, hours: mine.length ? T.rangesText(mine) : b.hours }));
      });
      if (!bs.length) return;
      out.push({ section: sv[1], count: bs.reduce(function (n, b) { return n + b.count; }, 0), rows: [] });
      out = out.concat(bs);
    });
    return out;
  }

  /* sizes in mm for a name size of s points; the station table is a little tighter */
  function metrics(s, chart) {
    var base = s * PT * 1.62;
    return { s: s, rh: chart ? s * PT * 1.38 : base, hh: base * 1.42, gap: base * 0.75, pad: Math.max(1.4, s * 0.16), line2: s * PT * 1.12 };
  }
  function rowH(r, k) { return r.type === 'sthead' ? k.rh * 0.72 : r.type === 'leads' ? k.rh * 1.1 : k.rh; }

  /* a duty header: the name on one line, or on two when it is long (the hours stay on the first line) */
  function headOf(b, k, w, meas) {
    var s = k.s, pad = k.pad, ns = s * 0.95;
    var hw = b.hours ? meas(b.hours, 'InterSemi', s * 0.86) + pad * 1.5 : 0;
    var room = w - pad * 2 - 1.6 - hw;
    if (meas(b.name, 'InterBold', ns * 0.86) <= room) return { lines: [b.name], h: k.hh, room: room };
    /* wrapped by words: the first line beside the hours, the next ones across the card; at most three */
    var words = b.name.split(/\s+/), lines = [], full = w - pad * 2 - 1.6;
    while (words.length && lines.length < 3) {
      var lw = lines.length ? full : room, l = '';
      while (words.length && meas((l ? l + ' ' : '') + words[0], 'InterBold', ns) <= lw) l = (l ? l + ' ' : '') + words.shift();
      if (!l) l = words.shift();
      if (lines.length === 2 && words.length) { l += ' ' + words.join(' '); words = []; }
      lines.push(l);
    }
    return { lines: lines, h: k.hh + (lines.length - 1) * k.line2, room: room, full: full };
  }

  /* the columns of a page: for the page with the station chart, a wide column for it first */
  function columns(spec, first) {
    var x0 = PAGE.m, top = PAGE.m + HEAD_H, bottom = PAGE.h - PAGE.m - FOOT_H, W = PAGE.w - 2 * PAGE.m, cols = [];
    if (first && spec.chartW) {
      var cw = W * spec.chartW;
      cols.push({ x: x0, y: top, w: cw, h: bottom - top, chart: true });
      x0 += cw + COL_GAP; W -= cw + COL_GAP;
    }
    var n = first && spec.chartW ? spec.n : spec.more || spec.n, w = (W - COL_GAP * (n - 1)) / n;
    for (var i = 0; i < n; i++) cols.push({ x: x0 + i * (w + COL_GAP), y: top, w: w, h: bottom - top });
    return cols;
  }

  /* newspaper flow of the blocks into the columns of as many pages as needed; returns the pieces placed */
  function flow(blocks, spec, kOf, meas) {
    var pages = 0, page = -1, cols = null, ci = 0, used = 0, pieces = [];
    function newPage() { page++; pages++; cols = columns(spec, page === 0); ci = 0; used = 0; }
    function nextCol() { ci++; used = 0; if (ci >= cols.length) newPage(); }
    function skipChartCol() { if (!cols[ci].chart) return; ci++; used = 0; if (ci >= cols.length) newPage(); }
    newPage();
    blocks.forEach(function (b, bi) {
      var k = kOf(b);
      if (b.section) {
        /* a service heading: at the top of a fresh column */
        if (used > 0) nextCol();
        var sh = k.hh * 1.05, sc = cols[ci];
        pieces.push({ block: bi, page: page, col: ci, x: sc.x, y: sc.y + used, w: sc.w, h: sh, section: true, k: k });
        used += sh + k.gap * 0.6;
        return;
      }
      /* the chart has the wide column of the first page to itself; the other cards go beside it */
      if (b.chart && cols[ci].chart === undefined && page === 0 && spec.chartW) { ci = 0; used = 0; }
      if (!b.chart) skipChartCol();
      var i = 0, cont = false;
      while (i < b.rows.length) {
        var col = cols[ci], hd = headOf(b, k, col.w, meas), room = col.h - used - hd.h;
        var n = 0, h = 0, left = b.rows.length - i;
        while (i + n < b.rows.length && h + rowH(b.rows[i + n], k) <= room + 0.01) { h += rowH(b.rows[i + n], k); n++; }
        /* keep at least 3 rows together at the foot of a column (or the whole card if smaller) */
        if (n < Math.min(3, left) && used > 0) { nextCol(); if (!b.chart) skipChartCol(); continue; }
        if (n === 0) { n = 1; h = rowH(b.rows[i], k); }           /* a column too short for even one row */
        /* and never leave one or two rows alone in the next column */
        if (n < left && left - n < 3 && left > 4) { n = left - 3; h = 0; for (var j = i; j < i + n; j++) h += rowH(b.rows[j], k); }
        pieces.push({ block: bi, page: page, col: ci, x: col.x, y: col.y + used, w: col.w, from: i, to: i + n, cont: cont, h: hd.h + h, head: hd, k: k });
        used += hd.h + h + k.gap; i += n; cont = true;
        if (i < b.rows.length) nextCol();
      }
      /* the chart ends its column */
      if (b.chart && cols[ci] && cols[ci].chart) nextCol();
    });
    return { pages: pages, pieces: pieces };
  }

  /* how many names or hours a layout would cut short with "…" */
  function cuts(blocks, f, meas) {
    var o = [];
    f.pieces.forEach(function (pc) { drawPiece(o, blocks[pc.block], pc, meas); });
    return o.filter(function (x) { return x.full && x.v !== x.full; }).length;
  }

  /* the biggest letters that fit on one page without cutting a name short; narrow columns only when the
     letters are small enough */
  var LONG_NAME = 'Mmmmmmmm Mmmmmmmm Mmmmmm';
  function choose(blocks, meas) {
    var chart = blocks.filter(function (b) { return b.chart; })[0], others = blocks.filter(function (b) { return !b.chart; });
    var sizes = []; for (var s = MAX_PT; s >= MIN_PT - 0.01; s -= 0.5) sizes.push(s);
    function wideEnough(spec, s) { var c = columns(spec, true), w = c[c.length - 1].w; return w >= meas(LONG_NAME, 'Inter', s) * 0.95; }
    if (!chart) {
      var specs = [{ n: 2 }, { n: 3 }, { n: 4 }], first = null;
      for (var a = 0; a < sizes.length; a++) for (var i = 0; i < specs.length; i++) {
        if (!wideEnough(specs[i], sizes[a])) continue;
        var k = metrics(sizes[a]), f = flow(blocks, specs[i], function () { return k; }, meas);
        if (f.pages !== 1) continue;
        var pick = { flow: f, size: sizes[a] };
        if (!cuts(blocks, f, meas)) return pick;
        /* a cut name is accepted only when the letters would otherwise get much smaller */
        if (!first) first = pick; else if (first.size - sizes[a] >= 2) return first;
      }
      if (first) return first;
      var kk = metrics(MIN_PT);
      return { flow: flow(blocks, { n: 4 }, function () { return kk; }, meas), size: MIN_PT };
    }
    /* with a station chart: the chart column and the rest each get the biggest letters that fit, the rest
       at most a little bigger than the chart so the page still looks like one */
    var best = null;
    [{ chartW: 0.5, n: 1, more: 3 }, { chartW: 0.5, n: 2, more: 3 }, { chartW: 0.56, n: 1, more: 3 }, { chartW: 0.56, n: 2, more: 3 }, { chartW: 0.44, n: 2, more: 3 }, { chartW: 0.62, n: 1, more: 3 }, { chartW: 0.62, n: 2, more: 3 }, { chartW: 0.68, n: 1, more: 3 }].forEach(function (spec) {
      var sc = MIN_PT, firstSc = 0;
      for (var a = 0; a < sizes.length; a++) {
        var kc = metrics(sizes[a], true), fc = flow([chart], spec, function () { return kc; }, meas);
        if (fc.pieces.length !== 1) continue;   /* the whole chart in its own column */
        if (!firstSc) firstSc = sizes[a];
        if (!cuts([chart], fc, meas)) { sc = sizes[a]; break; }

      }
      /* a chart that only fits by cutting names: the smallest letters, then cut */
      var kc2 = metrics(sc, true), so = MIN_PT, fl = null, firstSo = 0, firstFl = null;
      for (var b2 = 0; b2 < sizes.length; b2++) {
        if (sizes[b2] > sc + 2.5 || !wideEnough(spec, sizes[b2])) continue;
        var ko = metrics(sizes[b2]), f2 = flow(blocks, spec, function (b) { return b.chart ? kc2 : ko; }, meas);
        if (f2.pages !== 1) continue;
        if (!firstFl) { firstFl = f2; firstSo = sizes[b2]; }
        if (!cuts(blocks, f2, meas) || firstSo - sizes[b2] >= 2) { so = firstSo - sizes[b2] >= 2 ? firstSo : sizes[b2]; fl = firstSo - sizes[b2] >= 2 ? firstFl : f2; break; }
      }
      if (!fl && firstFl) { fl = firstFl; so = firstSo; }
      if (!fl) { var km = metrics(MIN_PT); fl = flow(blocks, spec, function (b) { return b.chart ? kc2 : km; }, meas); }
      /* every person counts: the chart's rows at its size, the others at theirs */
      var nc = chart.rows.length, no = others.reduce(function (n, b) { return n + b.rows.length; }, 0);
      var score = (fl.pages === 1 ? 1000 : -fl.pages * 1000) + (sc * nc + so * no) / Math.max(1, nc + no) * 10 + Math.min(sc, so) * 3;

      if (!best || score > best.score) best = { score: score, flow: fl, size: Math.min(sc, so) };
    });
    return best;
  }

  /* ---- the crew list: one line a person, A-Z by surname, for the crew to find their own day ----
     name | position | duties with hours, station and lead | a timeline of the day | hours worked.
     Someone with the day off reads DAY OFF. The letters are as big as fit the fewest pages. */
  function stationText(label) { return /^\d/.test(label) ? 'ST ' + label : label; }
  function crewRows(S, iso) {
    var day = S.days[iso], by = {}, out = [], icWork = {};
    day.assigns.forEach(function (a) { if (S.crew[a.crew] && S.duties[a.duty]) (by[a.crew] = by[a.crew] || []).push(a); });
    var charts = {};
    Object.keys(by).forEach(function (cid) {
      var as = by[cid].slice().sort(function (x, y) { return (x.ranges[0] ? x.ranges[0][0] : 0) - (y.ranges[0] ? y.ranges[0][0] : 0); });
      var duties = as.map(function (a) {
        var du = S.duties[a.duty], bits = [du.name + ' ' + T.rangesText(a.ranges)];
        if (du.stations && (S.stations || []).length) {
          var c = charts[a.duty] = charts[a.duty] || M.chart(S, iso, a.duty);
          if (c.placed[cid]) bits.push(c.placed[cid].map(stationText).join(' + '));
        }
        if (a.lead) bits.push('LEAD');
        if (a.note) bits.push(a.note.replace(/[()]/g, ''));
        return { text: bits.join(' · '), duty: a.duty, name: du.name, ranges: a.ranges };
      });
      /* breakfast and lunch only: the duties' hours, time on two duties at once counted once; no dinner */
      var iv = [].concat.apply([], as.map(function (a) { return a.ranges.map(function (r) { return r.slice(); }); })).sort(function (x, y) { return x[0] - y[0]; });
      var mins = 0, cur = null;
      iv.forEach(function (r) { if (cur && r[0] <= cur[1]) cur[1] = Math.max(cur[1], r[1]); else { if (cur) mins += cur[1] - cur[0]; cur = r; } });
      if (cur) mins += cur[1] - cur[0];
      var row = { cid: cid, name: S.crew[cid].name, pos: S.crew[cid].position || '', duties: duties, mins: mins };
      /* crew in charge on a duty of their page: under their heading, with the venue for a position */
      if (S.crew[cid].inCharge) { row.icPos = true; row.pos = S.crew[cid].inChargeOf || 'In charge'; icWork[cid] = row; }
      else out.push(row);
    });
    M.crewList(S).forEach(function (p) {
      if (by[p.id] || p.inCharge) return;
      if (M.medicalFrom(p, iso) >= 1440 && !(p.signOn && iso < p.signOn) && !(p.signOff && iso > p.signOff)) { out.push({ cid: p.id, name: p.name, pos: p.position || '', off: true, med: 'MEDICAL OFF  ·  UNTIL ' + M.medicalText(p).toUpperCase(), duties: [] }); return; }
      if ((p.daysOff || []).indexOf(iso) >= 0 && !(p.signOn && iso < p.signOn) && !(p.signOff && iso > p.signOff)) out.push({ cid: p.id, name: p.name, pos: p.position || '', off: true, duties: [] });
    });
    out.sort(function (a, b) { return a.name.localeCompare(b.name); });
    /* crew in charge of a venue, under their own heading at the end */
    var ic = M.crewList(S).filter(function (p) { return p.inCharge && !(p.signOn && iso < p.signOn) && !(p.signOff && iso > p.signOff); })
      .sort(function (a, b) { return a.name.localeCompare(b.name); });
    if (ic.length) {
      out.push({ head: 'CREW IN CHARGE', name: '', duties: [], count: ic.length });
      ic.forEach(function (p) { out.push(icWork[p.id] || { cid: p.id, name: p.name, pos: p.position || '', ic: p.inChargeOf || 'a venue', duties: [] }); });
    }
    return out;
  }

  var CREW_COLS = { name: 58, pos: 27, duties: 86, gap: 3, hours: 15 };
  function crewGeom(meas, s, v) {
    var x0 = PAGE.m, x1 = PAGE.w - PAGE.m, c = CREW_COLS;
    var g = { name: x0 + 1.5, pos: x0 + 1.5 + c.name, duties: x0 + 1.5 + c.name + c.pos, hoursR: x1 - 1.5 };
    g.tl = g.duties + c.duties + c.gap; g.tlw = g.hoursR - c.hours - c.gap - g.tl;
    g.from = v.from; g.to = v.to; g.mm = g.tlw / (v.to - v.from);
    return g;
  }
  function crewRowH(r, k, g, meas) {
    if (r.head) return k.rh * 1.6;
    if (r.off || r.ic || !r.duties.length) return k.rh;
    return meas(r.duties.map(function (d) { return d.text; }).join('  /  '), 'Inter', k.ds) <= CREW_COLS.duties - 2 ? k.rh : k.rh * 1.7;
  }
  function crewPages(S, iso, opts, meas, colorOf, day) {
    var rows = crewRows(S, iso); if (!rows.length) return [];
    /* the timeline spans the hours worked this day (whole hours), so the bars are wide enough for their names */
    var lo = 1e9, hi = 0;
    rows.forEach(function (r) { r.duties.forEach(function (d) { d.ranges.forEach(function (rg) { lo = Math.min(lo, rg[0]); hi = Math.max(hi, rg[1]); }); }); });
    var v = lo < hi ? { from: Math.floor(lo / 60) * 60, to: Math.ceil(hi / 60) * 60 } : S.settings.view;
    if (v.to - v.from < 6 * 60) v.to = Math.min(1440, v.from + 6 * 60);
    var top = PAGE.m + HEAD_H, bottom = PAGE.h - PAGE.m - FOOT_H, headH = 7;
    var room = bottom - top - headH;
    function kOf(s) { return { s: s, rh: s * PT * 1.85, ds: s * 0.86 }; }
    function paginate(k, g) {
      var pages = [[]], used = 0;
      rows.forEach(function (r) { var h = crewRowH(r, k, g, meas); if (used + h > room + 0.01 && pages[pages.length - 1].length) { pages.push([]); used = 0; } pages[pages.length - 1].push({ r: r, h: h }); used += h; });
      return pages;
    }
    /* the fewest pages at a readable size, then the biggest letters for that many pages */
    var sizes = []; for (var s = 11; s >= 7.5 - 0.01; s -= 0.5) sizes.push(s);
    var least = paginate(kOf(7.5), crewGeom(meas, 7.5, v)).length, pick = null;
    for (var i = 0; i < sizes.length && !pick; i++) { var kk = kOf(sizes[i]), pp = paginate(kk, crewGeom(meas, sizes[i], v)); if (pp.length <= least) pick = { k: kk, pages: pp }; }
    var k = pick.k, g = crewGeom(meas, k.s, v), sheet = { sheet: 'Crew', title: 'CREW LIST  A-Z' };
    return pick.pages.map(function (list, pi) {
      var o = [], y = top, s = k.s;
      /* the column heads, with the hours of the timeline */
      var hy = y + headH - 2.2, hs = 6.5;
      [['NAME', g.name], ['POSITION', g.pos], ['DUTIES  ·  STATION  ·  HOURS', g.duties]].forEach(function (h) { o.push({ t: 'text', x: h[1], y: hy, s: hs, f: 'InterBold', c: MUTED, v: h[0], cs: 0.3 }); });
      o.push({ t: 'text', x: g.hoursR, y: hy, s: hs, f: 'InterBold', c: MUTED, v: 'TOTAL', a: 'right', cs: 0.3 });
      var step = g.mm * 60 < 4.2 ? 120 : 60;
      for (var t = Math.ceil(g.from / 60) * 60; t <= g.to; t += 60) {
        var tx = g.tl + (t - g.from) * g.mm;
        if ((t / 60) % (step / 60) === 0) o.push({ t: 'text', x: tx, y: hy, s: hs, f: 'InterSemi', c: MUTED, v: T.fmt(t).slice(0, 2), a: 'center' });
      }
      o.push({ t: 'line', x1: PAGE.m, y1: y + headH, x2: PAGE.w - PAGE.m, y2: y + headH, c: NAVY, lw: 0.5 });
      y += headH;
      var y0 = y, total = list.reduce(function (n, it) { return n + it.h; }, 0);   /* the CREW IN CHARGE heading covers them */
      /* zebra rows, then the hour lines of the timeline over them */
      list.forEach(function (it, ri) { if (ri % 2) o.push({ t: 'rect', x: PAGE.m, y: y0 + list.slice(0, ri).reduce(function (n, x) { return n + x.h; }, 0), w: PAGE.w - 2 * PAGE.m, h: it.h, fill: ZEBRA }); });
      for (var t2 = Math.ceil(g.from / 60) * 60; t2 <= g.to; t2 += 60) {
        var lx = g.tl + (t2 - g.from) * g.mm;
        o.push({ t: 'line', x1: lx, y1: y0, x2: lx, y2: y0 + total, c: (t2 / 60) % 6 === 0 ? '#c3ccd5' : LINE, lw: 0.15 });
      }
      var prevL = pi ? null : '';
      list.forEach(function (it, ri) {
        var r = it.r, h = it.h;
        if (r.head) {
          /* a heading row over the rest of the page width, hiding the zebra and hour lines */
          o.push({ t: 'rect', x: PAGE.m, y: y, w: PAGE.w - 2 * PAGE.m, h: h, fill: '#ffffff' });
          o.push({ t: 'text', x: g.name, y: y + h * 0.68, s: s * 0.95, f: 'InterBold', c: '#8a4b0f', v: r.head, cs: 0.6, kind: 'ichead' });
          o.push({ t: 'text', x: g.hoursR, y: y + h * 0.68, s: s * 0.72, f: 'InterSemi', c: MUTED, v: r.count + (r.count === 1 ? ' person' : ' people') + '  ·  not on this schedule', a: 'right' });
          o.push({ t: 'line', x1: PAGE.m, y1: y + h - 0.3, x2: PAGE.w - PAGE.m, y2: y + h - 0.3, c: '#8a4b0f', lw: 0.4 });
          y += h; prevL = null; return;
        }
        var by = y + Math.min(h, k.rh) / 2 + s * PT * 0.36, mid = y + h / 2;
        /* a firmer line where the surname's first letter changes */
        var L0 = (r.name[0] || '').toUpperCase();
        if (ri && L0 !== prevL) o.push({ t: 'line', x1: PAGE.m, y1: y, x2: PAGE.w - PAGE.m, y2: y, c: '#b9c3cd', lw: 0.3 });
        prevL = L0;
        var nb = h > k.rh ? mid + s * PT * 0.36 : by;
        var nf = fitText(meas, r.name, 'InterSemi', s, CREW_COLS.name - 3);
        o.push({ t: 'text', x: g.name, y: nb, s: nf.s, f: 'InterSemi', c: INK, v: nf.t, kind: 'cname', full: r.name });
        var pf = fitText(meas, r.pos, 'Inter', s * 0.8, CREW_COLS.pos - 2);
        o.push({ t: 'text', x: g.pos, y: nb, s: pf.s, f: r.icPos ? 'InterSemi' : 'Inter', c: r.icPos ? '#8a4b0f' : MUTED, v: pf.t });
        if (r.ic) {
          var icf = fitText(meas, 'IN CHARGE  ·  ' + r.ic.toUpperCase(), 'InterBold', s * 0.86, CREW_COLS.duties + g.tlw);
          o.push({ t: 'text', x: g.duties, y: nb, s: icf.s, f: 'InterBold', c: '#8a4b0f', v: icf.t, cs: 0.3, kind: 'ic', full: r.name });
          o.push({ t: 'text', x: g.hoursR, y: nb, s: s * 0.86, f: 'Inter', c: FAINT, v: '-', a: 'right' });
        } else if (r.off) {
          var ot = fitText(meas, r.med || 'DAY OFF', 'InterBold', s * 0.86, CREW_COLS.duties + g.tlw);
          o.push({ t: 'text', x: g.duties, y: nb, s: ot.s, f: 'InterBold', c: r.med ? '#b42318' : '#8a4b0f', v: ot.t, cs: 0.4, kind: r.med ? 'med' : 'off', full: r.name });
          o.push({ t: 'text', x: g.hoursR, y: nb, s: s * 0.86, f: 'Inter', c: FAINT, v: '-', a: 'right' });
        } else {
          var all = r.duties.map(function (d) { return d.text; }).join('  /  ');
          if (h <= k.rh) { var df = fitText(meas, all, 'Inter', k.ds, CREW_COLS.duties - 2); o.push({ t: 'text', x: g.duties, y: by, s: df.s, f: 'Inter', c: INK, v: df.t, kind: 'duties', full: all }); }
          else {
            /* two lines: the duties shared out, the first ones on the first line */
            var ds = r.duties.map(function (d) { return d.text; }), cut = Math.max(1, Math.ceil(ds.length / 2));
            if (ds.length === 1) { var words = ds[0].split(' · '); ds = [words.slice(0, Math.ceil(words.length / 2)).join(' · '), words.slice(Math.ceil(words.length / 2)).join(' · ')]; cut = 1; }
            [ds.slice(0, cut).join('  /  '), ds.slice(cut).join('  /  ')].forEach(function (ln, li) {
              var lf = fitText(meas, ln, 'Inter', k.ds, CREW_COLS.duties - 2);
              o.push({ t: 'text', x: g.duties, y: mid + (li ? 1 : -1) * k.rh * 0.36 + k.ds * PT * 0.36, s: lf.s, f: 'Inter', c: INK, v: lf.t, kind: 'duties', full: ln });
            });
          }
          o.push({ t: 'text', x: g.hoursR, y: nb, s: s * 0.86, f: 'InterSemi', c: INK, v: T.hoursText(r.mins), a: 'right', kind: 'total' });
          /* the timeline: a bar a stretch of duty in its colour, with the shift's name on it (cut to fit), or its
             hours when the name will not go */
          var bh = Math.min(k.rh * 0.62, 4.6), bt = mid - bh / 2;
          function bar(a, b, fill, label, alt) {
            var x1 = g.tl + (Math.max(a, g.from) - g.from) * g.mm, x2 = g.tl + (Math.min(b, g.to) - g.from) * g.mm;
            if (x2 - x1 <= 0.2) return;
            o.push({ t: 'rect', x: x1, y: bt, w: x2 - x1, h: bh, r: Math.min(0.8, bh / 3), fill: fill, kind: 'bar' });
            var ls = Math.min(s * 0.66, bh / PT * 0.78), room = x2 - x1 - 1.4;
            var lf = fitText(meas, label, 'InterSemi', ls, room);
            if (/…$/.test(lf.t) && lf.t.length < 7) lf = meas(alt, 'InterSemi', ls * 0.9) <= room ? { t: alt, s: ls * 0.9 } : { t: '', s: ls };
            if (lf.t) o.push({ t: 'text', x: (x1 + x2) / 2, y: mid + lf.s * PT * 0.36, s: lf.s, f: 'InterSemi', c: '#ffffff', v: lf.t, a: 'center', kind: 'blabel', full: label });
          }
          r.duties.forEach(function (d) { d.ranges.forEach(function (rg) { bar(rg[0], rg[1], colorOf(d.duty), d.name, T.fmt(rg[0]) + '-' + T.fmt(rg[1])); }); });
        }
        y += h;
      });
      o.push({ t: 'line', x1: PAGE.m, y1: y, x2: PAGE.w - PAGE.m, y2: y, c: LINE, lw: 0.3 });
      var n = rows.filter(function (r) { return !r.head && !r.ic && !r.icPos; }).length, off = rows.filter(function (r) { return r.off && !r.med; }).length, nmed = rows.filter(function (r) { return r.med; }).length, nic = rows.filter(function (r) { return r.ic || r.icPos; }).length;
      if (pi === pick.pages.length - 1) o.push({ t: 'text', x: PAGE.m, y: y + 4, s: 6.5, f: 'Inter', c: MUTED, v: (n - off - nmed) + ' working' + (off ? '  ·  ' + off + ' day off' : '') + (nmed ? '  ·  ' + nmed + ' medical off' : '') + (nic ? '  ·  ' + nic + ' in charge' : '') + '  ·  Total: breakfast and lunch hours, dinner not included' });
      return { sheet: 'Crew', ops: pageFrame(sheet, iso, day, pi, pick.pages.length, meas, opts.printedAt).concat(o), size: s };
    });
  }

  /* ---- drawing operations ---- */
  function layout(S, iso, opts) {
    opts = opts || {};
    var meas = measurer(opts.doc || null);
    var colorOf = opts.colorOf || function (id) { var l = M.dutyList(S); for (var i = 0; i < l.length; i++) if (l[i].id === id) return PALETTE[i % PALETTE.length]; return PALETTE[0]; };
    var day = S.days[iso], out = [], what = opts.pages || { duties: true, crew: false };   /* the crew list when asked (Print asks; both by default there) */
    if (what.duties !== false) L.sheets(S, iso).forEach(function (sheet) {
      /* one station chart a page: the first with the other cards, each further one (lunch) on its own */
      var all = withServices(sheet, blocksOf(sheet, colorOf)), charts = all.filter(function (b) { return b.chart; });
      var parts = charts.length > 1 ? charts.map(function (c, i) { return i ? [c] : [c].concat(all.filter(function (b) { return !b.chart; })); }) : [all];
      var pages = [];
      parts.forEach(function (blocks) {
        var pick = choose(blocks, meas), f = pick.flow, at = pages.length;
        /* a chart alone on its page sits in the middle */
        if (blocks.length === 1 && blocks[0].chart && f.pieces.length === 1) f.pieces[0].x = (PAGE.w - f.pieces[0].w) / 2;
        for (var p = 0; p < f.pages; p++) pages.push({ sheet: sheet.sheet, ops: [], size: pick.size });
        f.pieces.forEach(function (pc) { drawPiece(pages[at + pc.page].ops, blocks[pc.block], pc, meas); });
      });
      pages.forEach(function (pg, i) { pg.ops = pageFrame(sheet, iso, day, i, pages.length, meas, opts.printedAt).concat(pg.ops); });
      out = out.concat(pages);
    });
    if (what.crew) out = out.concat(crewPages(S, iso, opts, meas, colorOf, day));
    return out;
  }

  function pageFrame(sheet, iso, day, i, n, meas, printedAt) {
    var o = [], x0 = PAGE.m, x1 = PAGE.w - PAGE.m, y = PAGE.m;
    o.push({ t: 'text', x: x0, y: y + 3.2, s: 7.5, f: 'InterBold', c: '#0c7a8c', v: 'CREW SCHEDULE', cs: 0.5 });
    o.push({ t: 'text', x: x0, y: y + 12, s: 20, f: 'InterBold', c: NAVY, v: sheet.title + (n > 1 ? '  (' + (i + 1) + '/' + n + ')' : '') });
    o.push({ t: 'text', x: x1, y: y + 9, s: 15, f: 'InterBold', c: NAVY, v: longDate(iso), a: 'right' });
    var pill = ({ port: 'PORT DAY', turn: 'TURNAROUND DAY' }[day.kind] || 'SEA DAY') + (day.port ? '  ·  ' + day.port.toUpperCase() : '');
    var pw = meas(pill, 'InterSemi', 8) + 6;
    o.push({ t: 'rect', x: x1 - pw, y: y + 11.6, w: pw, h: 5.2, r: 2.6, fill: { port: '#1d6b3a', turn: '#8a4b0f' }[day.kind] || '#1d4f7a' });
    o.push({ t: 'text', x: x1 - pw / 2, y: y + 15.3, s: 8, f: 'InterSemi', c: '#ffffff', v: pill, a: 'center' });
    o.push({ t: 'line', x1: x0, y1: y + HEAD_H - 2.5, x2: x1, y2: y + HEAD_H - 2.5, c: NAVY, lw: 0.5 });
    var fy = PAGE.h - PAGE.m;
    o.push({ t: 'text', x: x0, y: fy, s: 7, f: 'Inter', c: MUTED, v: 'Subject to change  ·  All times are 24-hour ship time' });
    o.push({ t: 'text', x: x1, y: fy, s: 7, f: 'Inter', c: MUTED, v: (printedAt ? 'Printed ' + printedAt + '  ·  ' : '') + 'ReCrew Scheduler', a: 'right' });
    return o;
  }

  /* a name with its grey extra (personal hours, note) on the right: the name comes first, the extra gets
     what is left, but never less than 45% when both are long */
  function nameAndExtra(o, meas, r, font, s, nx, right, by, pad) {
    var avail = right - nx, ex = r.extra || '', exS = s * 0.72, nameW = meas(r.name, font, s);
    var exRoom = 0;
    if (ex) { var need = meas(ex, 'Inter', exS); exRoom = Math.min(need, Math.max(avail - nameW - pad, avail * 0.45)); }
    if (ex) { var ef = fitText(meas, ex, 'Inter', exS, exRoom); o.push({ t: 'text', x: right, y: by, s: ef.s, f: 'Inter', c: MUTED, v: ef.t, a: 'right', kind: 'extra', full: ex }); }
    var t = fitText(meas, r.name, font, s, avail - (ex ? exRoom + pad : 0));
    o.push({ t: 'text', x: nx, y: by, s: t.s, f: font, c: INK, v: t.t, kind: 'name', full: r.name });
  }
  function leadTag(o, meas, x, y, h, s) {
    var tag = 'LEAD', tw = meas(tag, 'InterBold', s * 0.52) + 2.4;
    o.push({ t: 'rect', x: x, y: y + h * 0.21, w: tw, h: h * 0.58, r: 0.9, fill: NAVY });
    o.push({ t: 'text', x: x + tw / 2, y: y + h / 2 + s * 0.52 * PT * 0.36, s: s * 0.52, f: 'InterBold', c: '#ffffff', v: tag, a: 'center' });
    return tw;
  }

  function drawSection(o, b, pc) {
    var k = pc.k, s = k.s, y = pc.y + pc.h * 0.62;
    o.push({ t: 'text', x: pc.x, y: y, s: s * 1.05, f: 'InterBold', c: NAVY, v: b.section, cs: 0.8, kind: 'section' });
    o.push({ t: 'text', x: pc.x + pc.w, y: y, s: s * 0.7, f: 'InterSemi', c: MUTED, v: b.count + (b.count === 1 ? ' person' : ' people'), a: 'right' });
    o.push({ t: 'line', x1: pc.x, y1: pc.y + pc.h - 0.4, x2: pc.x + pc.w, y2: pc.y + pc.h - 0.4, c: NAVY, lw: 0.6 });
  }
  function drawPiece(o, b, pc, meas) {
    if (b.section) return drawSection(o, b, pc);
    var k = pc.k, x = pc.x, y = pc.y, w = pc.w, s = k.s, pad = k.pad, hd = pc.head;
    /* header card */
    o.push({ t: 'rect', x: x, y: y, w: w, h: hd.h, r: 1.2, fill: CARD });
    o.push({ t: 'rect', x: x, y: y, w: 1.6, h: hd.h, r: 0.8, fill: b.color });
    var ty = y + k.hh / 2 + s * 0.95 * PT * 0.36;
    if (b.hours) o.push({ t: 'text', x: x + w - pad, y: ty, s: s * 0.86, f: 'InterSemi', c: INK, v: b.hours, a: 'right' });
    var nx = x + 1.6 + pad;
    if (hd.lines.length === 1) {
      var count = pc.cont ? 'continued' : b.count + (b.count === 1 ? ' person' : ' people'), cw = meas(count, 'Inter', s * 0.68);
      var nm = fitText(meas, b.name, 'InterBold', s * 0.95, hd.room - cw - pad);
      var showCount = nm.t === b.name;
      if (!showCount) nm = fitText(meas, b.name, 'InterBold', s * 0.95, hd.room);
      o.push({ t: 'text', x: nx, y: ty, s: nm.s, f: 'InterBold', c: INK, v: nm.t });
      if (showCount) o.push({ t: 'text', x: nx + meas(nm.t, 'InterBold', nm.s) + pad * 0.8, y: ty, s: s * 0.68, f: 'Inter', c: MUTED, v: count });
    } else {
      hd.lines.forEach(function (ln, li) {
        var last = li === hd.lines.length - 1;
        var t = fitText(meas, ln + (last && pc.cont ? '  (continued)' : ''), 'InterBold', s * 0.95, li ? hd.full : hd.room);
        o.push({ t: 'text', x: nx, y: ty + li * k.line2, s: t.s, f: 'InterBold', c: INK, v: t.t });
      });
    }
    y += hd.h;
    var zebra = 0;
    for (var i = pc.from; i < pc.to; i++) {
      var r = b.rows[i], h = rowH(r, k), by = y + h / 2 + s * PT * 0.36;
      if (b.chart) drawChartRow(o, r, x, y, w, h, by, k, meas, b);
      else {
        if (zebra++ % 2 === 1) o.push({ t: 'rect', x: x, y: y, w: w, h: h, fill: ZEBRA });
        if (r.type === 'lead') {
          var tw = leadTag(o, meas, x + pad * 0.6, y, h, s);
          nameAndExtra(o, meas, r, 'InterSemi', s, x + pad * 0.6 + tw + pad * 0.8, x + w - pad, by, pad);
        } else {
          var gut = s * PT * 2.1;
          o.push({ t: 'text', x: x + gut, y: by, s: s * 0.7, f: 'Inter', c: FAINT, v: String(r.n), a: 'right' });
          nameAndExtra(o, meas, r, 'Inter', s, x + gut + pad * 0.9, x + w - pad, by, pad);
        }
      }
      y += h;
    }
    o.push({ t: 'line', x1: x, y1: y, x2: x + w, y2: y, c: LINE, lw: 0.25 });
  }

  /* the station table: ST | waiter | tables | junior waiter */
  function chartCols(x, w, k, meas, b) {
    var s = k.s, lw = 0;
    /* sized for station numbers; a post without tables (PASTRY, STBY / SET-UP) also uses the tables column */
    b.rows.forEach(function (r) { if (r.type === 'st' && r.tables) lw = Math.max(lw, meas(r.label, 'InterBold', s * 0.9)); });
    lw = Math.min(Math.max(lw + k.pad * 2, s * PT * 3), w * 0.22);
    var tw = Math.min(w * 0.24, s * PT * 9.5), nw = (w - lw - tw) / 2;
    return { l: x, lw: lw, n1: x + lw, nw: nw, t: x + lw + nw, tw: tw, n2: x + lw + nw + tw };
  }
  function drawChartRow(o, r, x, y, w, h, by, k, meas, b) {
    var s = k.s, pad = k.pad, c = chartCols(x, w, k, meas, b);
    if (r.type === 'leads') {
      /* the first two leads above the two name columns, as on the ST # line of the paper chart */
      r.people.slice(0, 2).forEach(function (p, i) {
        var px = i === 0 ? c.n1 : c.n2, tw = leadTag(o, meas, px + pad * 0.4, y, h, s);
        nameAndExtra(o, meas, p, 'InterSemi', s, px + pad * 0.4 + tw + pad * 0.7, px + c.nw - pad * 0.5, by, pad);
      });
      /* a third lead or more: in the tables column */
      if (r.people.length > 2) {
        var more = fitText(meas, r.people.slice(2).map(function (p) { return p.name; }).join(', '), 'InterSemi', s * 0.8, c.tw - pad);
        o.push({ t: 'text', x: c.t + pad * 0.6, y: by, s: more.s, f: 'InterSemi', c: INK, v: more.t, kind: 'name' });
      }
      o.push({ t: 'line', x1: x, y1: y + h, x2: x + w, y2: y + h, c: LINE, lw: 0.25 });
      return;
    }
    if (r.type === 'sthead') {
      var hs = s * 0.56, hy = y + h / 2 + hs * PT * 0.36;
      o.push({ t: 'text', x: c.l + c.lw / 2, y: hy, s: hs, f: 'InterBold', c: MUTED, v: 'ST', a: 'center', cs: 0.3 });
      o.push({ t: 'text', x: c.n1 + pad * 0.6, y: hy, s: hs, f: 'InterBold', c: MUTED, v: 'WAITER', cs: 0.3 });
      o.push({ t: 'text', x: c.t + pad * 0.6, y: hy, s: hs, f: 'InterBold', c: MUTED, v: 'TABLES', cs: 0.3 });
      o.push({ t: 'text', x: c.n2 + pad * 0.6, y: hy, s: hs, f: 'InterBold', c: MUTED, v: 'JUNIOR WAITER', cs: 0.3 });
      o.push({ t: 'line', x1: x, y1: y + h, x2: x + w, y2: y + h, c: '#b9c3cc', lw: 0.35 });
      return;
    }
    if (r.closed) o.push({ t: 'rect', x: x, y: y, w: w, h: h, fill: '#eceff2' });
    else if (r.tint) o.push({ t: 'rect', x: x, y: y, w: w, h: h, fill: '#' + r.tint });
    /* a post without tables (PASTRY, TOAST, STBY / SET-UP DR @ 8am) is named in the tables column, a little
       smaller when long rather than cut */
    var wideLabel = !r.tables && !!r.label;
    var ls = wideLabel ? Math.min(s * 0.9, Math.max(s * 0.62, s * 0.9 * (c.tw - pad) / Math.max(0.1, meas(r.label, 'InterBold', s * 0.9)))) : s * 0.9;
    var lab = fitText(meas, r.label, 'InterBold', ls, wideLabel ? c.tw - pad : c.lw - pad);
    o.push({ t: 'text', x: wideLabel ? c.t + pad * 0.6 : c.l + c.lw / 2, y: by, s: lab.s, f: 'InterBold', c: r.closed ? FAINT : INK, v: lab.t, a: wideLabel ? 'left' : 'center', kind: 'label', full: r.label });
    if (r.tables) {
      /* table numbers are never cut: the text gets smaller instead */
      var tt = r.tables.replace(/\s*-\s*/g, ' · ').replace(/\s+/g, ' ').replace(/^[ ·]+|[ ·]+$/g, '').replace(/( · )+/g, ' · ');
      var ts = Math.min(s * 0.7, s * 0.7 * (c.tw - pad) / Math.max(0.1, meas(tt, 'Inter', s * 0.7)));
      o.push({ t: 'text', x: c.t + pad * 0.6, y: by, s: ts, f: 'Inter', c: /^\d/.test(tt) ? MUTED : INK, v: tt });
    }
    o.push({ t: 'line', x1: c.n1, y1: y + h * 0.18, x2: c.n1, y2: y + h * 0.82, c: LINE, lw: 0.25 });
    o.push({ t: 'line', x1: c.t, y1: y + h * 0.18, x2: c.t, y2: y + h * 0.82, c: LINE, lw: 0.25 });
    o.push({ t: 'line', x1: c.n2, y1: y + h * 0.18, x2: c.n2, y2: y + h * 0.82, c: LINE, lw: 0.25 });
    if (r.closed) {
      [c.n1, c.n2].forEach(function (nx) { o.push({ t: 'text', x: nx + c.nw / 2, y: by, s: s * 0.74, f: 'InterSemi', c: FAINT, v: 'CLOSED', a: 'center', cs: 0.6 }); });
    } else {
      [0, 1].forEach(function (i) {
        var p = r.people && r.people[i]; if (!p) return;
        var nx = (i ? c.n2 : c.n1) + pad * 0.6;
        nameAndExtra(o, meas, p, 'Inter', s, nx, nx + c.nw - pad * 1.1, by, pad * 0.6);
      });
    }
    o.push({ t: 'line', x1: x, y1: y + h, x2: x + w, y2: y + h, c: LINE, lw: 0.25 });
  }

  /* ---- jsPDF ---- */
  function fonts() {
    if (root.RS_FONTS) return root.RS_FONTS;
    var fs = require('fs'), path = require('path'), d = path.join(__dirname, '../fonts');
    var rd = function (n) { return fs.readFileSync(path.join(d, n)).toString('base64'); };
    return { regular: rd('Inter-Regular.ttf'), semibold: rd('Inter-SemiBold.ttf'), bold: rd('Inter-Bold.ttf') };
  }
  function newDoc(jsPDF) {
    var doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    var F = fonts();
    [['Inter', F.regular], ['InterSemi', F.semibold], ['InterBold', F.bold]].forEach(function (x) {
      doc.addFileToVFS(x[0] + '.ttf', x[1]); doc.addFont(x[0] + '.ttf', x[0], 'normal');
    });
    return doc;
  }
  function build(jsPDF, S, iso, opts) {
    opts = opts || {};
    var doc = newDoc(jsPDF);
    var pages = layout(S, iso, { doc: doc, colorOf: opts.colorOf, printedAt: opts.printedAt, pages: opts.pages });
    doc.setProperties({ title: 'Crew schedule ' + iso, creator: 'ReCrew Scheduler' });
    pages.forEach(function (pg, i) {
      if (i) doc.addPage('a4', 'landscape');
      pg.ops.forEach(function (op) {
        if (op.t === 'rect') {
          doc.setFillColor(op.fill);
          if (op.r) doc.roundedRect(op.x, op.y, op.w, op.h, Math.min(op.r, op.h / 2), Math.min(op.r, op.h / 2), 'F'); else doc.rect(op.x, op.y, op.w, op.h, 'F');
        } else if (op.t === 'line') {
          doc.setDrawColor(op.c); doc.setLineWidth(op.lw); doc.line(op.x1, op.y1, op.x2, op.y2);
        } else if (op.t === 'text') {
          if (!op.v) return;
          doc.setFont(op.f, 'normal'); doc.setFontSize(op.s); doc.setTextColor(op.c);
          doc.text(String(op.v), op.x, op.y, { align: op.a || 'left', charSpace: op.cs || 0 });
        }
      });
    });
    return doc;
  }

  var api = { layout: layout, build: build, longDate: longDate, PAGE: PAGE, MIN_PT: MIN_PT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.pdf = api; }
})(typeof window !== 'undefined' ? window : this);
