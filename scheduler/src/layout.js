/* The printed schedule and its Excel twin, in the layout used on board: one page per sheet (MDR, WFM, Others),
 * each printed as two halves side by side; groups under a header that carries the duty and its 24-hour
 * times; leads without numbers on top; numbered names below. Header wording is kept machine-readable
 * ("LUNCH W.F.M 09:30-11:00 & 11:30-16:00") so Crew Assigner's reader takes the file as it is.
 */
(function (root) {
  'use strict';
  var RS = root.RS || {};
  var T = RS.time || require('./time.js'), M = RS.model || require('./model.js');

  /* the name, and what goes after it in brackets: personal hours, then the note */
  function parts(S, a, dutyRanges) {
    var p = S.crew[a.crew], extra = [];
    if (!M.sameRanges(a.ranges, dutyRanges)) extra.push(T.rangesText(a.ranges));
    if (a.note) extra.push(a.note.replace(/[()]/g, ''));
    return { name: p ? p.name : '?', extra: extra.join(' · ') };
  }
  function entryText(S, a, dutyRanges) {
    var p = S.crew[a.crew], t = p ? p.name : '?';
    if (!M.sameRanges(a.ranges, dutyRanges)) t += ' (' + T.rangesText(a.ranges) + ')';
    if (a.note) t += ' (' + a.note.replace(/[()]/g, '') + ')';
    return t;
  }

  /* groups per sheet, split into two halves with the fewest lines on the longer side */
  function sheets(S, iso) {
    var day = S.days[iso]; if (!day) return [];
    var bySheet = {}, order = [];
    M.dutyList(S).forEach(function (d) {
      var as = day.assigns.filter(function (a) { return a.duty === d.id && S.crew[a.crew]; });
      if (!as.length) return;
      var dr = M.hours(d, day.kind);
      /* the header shows the duty's own hours; when nobody keeps them, the hours most people have */
      var hdr = dr.length ? dr : as[0].ranges;
      var leads = as.filter(function (a) { return a.lead; }), crew = as.filter(function (a) { return !a.lead; });
      crew.sort(function (x, y) { return (x.ranges[0] ? x.ranges[0][0] : 0) - (y.ranges[0] ? y.ranges[0][0] : 0) || S.crew[x.crew].name.localeCompare(S.crew[y.crew].name); });
      var g = { start: hdr.length ? hdr[0][0] : 1e9, ranges: hdr, order: d.order || 0, duty: d.id, header: d.name + ' ' + T.rangesText(hdr), name: d.name, hours: T.rangesText(hdr), count: as.length, half: d.half || 0,
        leads: leads.map(function (a) { var x = parts(S, a, hdr); return { text: entryText(S, a, hdr), assign: a.id, name: x.name, extra: x.extra, sv: services(a.ranges) }; }),
        rows: crew.map(function (a, i) { var x = parts(S, a, hdr); return { n: i + 1, text: entryText(S, a, hdr), assign: a.id, name: x.name, extra: x.extra, sv: services(a.ranges) }; }) };
      g.lines = 1 + g.leads.length + g.rows.length + 1;
      var ch = d.stations && (S.stations || []).length ? M.chart(S, iso, d.id) : null;
      /* the chart is used once someone has a station; until then the duty prints as a plain group */
      if (ch && ch.rows.some(function (r) { return r.crew[0] || r.crew[1]; })) {
        /* the station chart: ST # | tables | two names; leads on the ST # line; anyone without a station after it */
        var c = ch, txt = function (cid) { return cid ? entryText(S, c.on[cid], hdr) : ''; }, pt = function (cid) { return cid ? parts(S, c.on[cid], hdr) : null; };
        g.chart = true; g.half = 1;
        g.leadPair = c.leads.map(txt);
        g.leadParts = c.leads.map(pt);
        g.stations = c.rows.map(function (r) { return { label: r.station.label, tables: r.station.tables, tint: r.station.tint, closed: r.closed, names: r.crew.map(txt), parts: r.crew.map(pt) }; });
        /* anyone without a station yet goes on rows with no label under the chart, two a row, as on board */
        /* (they go after the numbered stations, before posts like PASTRY or HOST) */
        var at = 0; g.stations.forEach(function (x, k) { if (/^\d/.test(x.label)) at = k + 1; });
        var extra = [];
        for (var i = 0; i < c.free.length; i += 2) extra.push({ label: '', tables: '', tint: '', closed: false, names: [txt(c.free[i]), txt(c.free[i + 1])], parts: [pt(c.free[i]), pt(c.free[i + 1])], free: true });
        g.stations.splice.apply(g.stations, [at, 0].concat(extra));
        g.rows = [];
        g.lines = 2 + Math.max(0, Math.ceil(g.leadPair.length / 2) - 1) + g.stations.length + 1;
      }
      if (!bySheet[d.sheet]) { bySheet[d.sheet] = []; order.push(d.sheet); }
      bySheet[d.sheet].push(g);
    });
    var rank = function (sh) { var i = M.SHEETS.indexOf(sh); return i < 0 ? 99 : i; };
    order.sort(function (a, b) { return rank(a) - rank(b) || a.localeCompare(b); });
    return order.map(function (sh) {
      var gs = bySheet[sh];
      /* the W.F.M and Others pages run from the earliest duty to the latest; the MDR keeps the Templates order */
      if (sh !== 'MDR') gs.sort(byStart);
      var halves = split(gs);
      return { sheet: sh, title: (S.settings.sheets && S.settings.sheets[sh]) || sh, date: T.dateText(iso, true), kind: { port: 'PORT DAY', turn: 'TURNAROUND DAY' }[day.kind] || 'SEA DAY', port: day.port || '',
        halves: halves, lines: Math.max(lines(halves[0]), lines(halves[1])) };
    });
  }
  /* the services a stretch of work covers, by its hours alone (the same rule as Crew Assigner): breakfast when at
     least 30 minutes fall in 06:00-10:30, lunch when more than an hour falls in 11:30-15:00. "09:30-11:00 & 11:30-15:00"
     is both. Hours that touch neither go by their start (before 11:00 is breakfast). */
  var BREAKFAST = [6 * 60, 10 * 60 + 30], LUNCH = [11 * 60 + 30, 15 * 60];
  function hits(r, sv) {
    var w = sv === 'breakfast' ? BREAKFAST : LUNCH, o = Math.min(r[1], w[1]) - Math.max(r[0], w[0]);
    return sv === 'breakfast' ? o >= 30 : o > 60;
  }
  function services(rs) {
    var o = {};
    (rs || []).forEach(function (r) { if (hits(r, 'breakfast')) o.breakfast = true; if (hits(r, 'lunch')) o.lunch = true; });
    if (!o.breakfast && !o.lunch) o[rs && rs.length && rs[0][0] < 11 * 60 ? 'breakfast' : 'lunch'] = true;
    return o;
  }
  function byStart(a, b) { return a.start - b.start || a.order - b.order; }
  function lines(gs) { return gs.reduce(function (s, g) { return s + g.lines; }, 0); }
  function split(gs) {
    var fixed = gs.some(function (g) { return g.half; }), chart = gs.some(function (g) { return g.chart; });
    if (fixed) {
      var h = [[], []];
      /* the station chart takes the left half; the other groups go right unless pinned */
      gs.forEach(function (g) { var i = g.half ? g.half - 1 : chart ? 1 : (lines(h[0]) <= lines(h[1]) ? 0 : 1); h[i].push(g); });
      return h;
    }
    var best = 0, bestMax = Infinity;
    /* on a tie the left half takes it (a lone group starts on the left, as on paper) */
    for (var i = gs.length; i >= 0; i--) { var m = Math.max(lines(gs.slice(0, i)), lines(gs.slice(i))); if (m < bestMax) { bestMax = m; best = i; } }
    return [gs.slice(0, best), gs.slice(best)];
  }

  function sheetName(iso, sh) { var p = iso.split('-'); return +p[2] + ' ' + T.MONTHS[+p[1] - 1] + (sh === 'MDR' ? '' : ' ' + sh); }

  /* ---- Excel (xlsx-js-style). Each half is 4 columns: number (or ST #), name (or tables), and two more that
     hold the station chart's names, or the port on the right; one blank column sits between the halves. ---- */
  var thin = { style: 'thin', color: { rgb: '999999' } };
  var BOX = { top: thin, bottom: thin, left: thin, right: thin };
  /* every cell gets a fill, so Crew Assigner's reader trusts the colours: grey = header, dark = lead */
  var WHITE = { patternType: 'solid', fgColor: { rgb: 'FFFFFF' } };
  var ST = {
    title: { font: { bold: true, sz: 16 }, fill: WHITE, alignment: { horizontal: 'center', vertical: 'center' } },
    date: { font: { bold: true, sz: 13 }, fill: WHITE },
    port: { font: { bold: true, sz: 13 }, fill: WHITE, alignment: { horizontal: 'right' } },
    head: { font: { bold: true, sz: 12 }, fill: { patternType: 'solid', fgColor: { rgb: 'D9D9D9' } }, border: BOX, alignment: { vertical: 'center', wrapText: true } },
    lead: { font: { bold: true, sz: 12, color: { rgb: 'FFFFFF' } }, fill: { patternType: 'solid', fgColor: { rgb: '1F3864' } }, border: BOX },
    num: { font: { sz: 12 }, fill: WHITE, alignment: { horizontal: 'center' }, border: BOX },
    name: { font: { sz: 12 }, fill: WHITE, border: BOX },
    foot: { font: { sz: 9, italic: true, color: { rgb: '666666' } }, fill: WHITE },
    closed: { font: { sz: 12, color: { rgb: '595959' } }, fill: { patternType: 'solid', fgColor: { rgb: 'BFBFBF' } }, border: BOX, alignment: { horizontal: 'center' } }
  };
  function tinted(st, rgb) { if (!rgb) return st; var o = JSON.parse(JSON.stringify(st)); o.fill = { patternType: 'solid', fgColor: { rgb: rgb } }; return o; }
  function toWorkbook(XLSX, S, iso) {
    var wb = XLSX.utils.book_new();
    sheets(S, iso).forEach(function (sh) {
      var ws = {}, merges = [], maxR = 3;
      function put(r, c, v, s) { ws[XLSX.utils.encode_cell({ r: r, c: c })] = { v: v, t: typeof v === 'number' ? 'n' : 's', s: s }; }
      var cols = [];
      sh.halves.forEach(function (gs, h) {
        var c0 = h * 5, W = 3, hasChart = gs.some(function (g) { return g.chart; });
        cols = cols.concat(hasChart ? [{ wch: 8 }, { wch: 34 }, { wch: 30 }, { wch: 30 }] : [{ wch: 5 }, { wch: 42 }, { wch: 14 }, { wch: 3 }], h ? [] : [{ wch: 3 }]);
        put(0, c0, sh.title, ST.title); for (var k = 1; k <= W; k++) put(0, c0 + k, '', ST.title);
        merges.push({ s: { r: 0, c: c0 }, e: { r: 0, c: c0 + W } });
        put(1, c0 + 1, sh.date, ST.date);
        if (sh.port) put(1, c0 + W, sh.port, ST.port);
        put(2, c0 + W, sh.kind, ST.port);
        var r = 4;
        gs.forEach(function (g, gi) {
          if (g.chart) {
            put(r, c0, g.header, ST.head); for (var k2 = 1; k2 <= W; k2++) put(r, c0 + k2, '', ST.head);
            merges.push({ s: { r: r, c: c0 }, e: { r: r, c: c0 + W } }); r++;
            /* leads on the ST # line, two a line, as on board */
            put(r, c0, 'ST #', ST.num); put(r, c0 + 1, '', ST.name);
            put(r, c0 + 2, g.leadPair[0] || '', g.leadPair[0] ? ST.lead : ST.name); put(r, c0 + 3, g.leadPair[1] || '', g.leadPair[1] ? ST.lead : ST.name); r++;
            for (var li = 2; li < g.leadPair.length; li += 2) { put(r, c0, '', ST.name); put(r, c0 + 1, '', ST.name); put(r, c0 + 2, g.leadPair[li], ST.lead); put(r, c0 + 3, g.leadPair[li + 1] || '', g.leadPair[li + 1] ? ST.lead : ST.name); r++; }
            g.stations.forEach(function (x) {
              var num = tinted(ST.num, x.tint), nm = tinted(ST.name, x.tint);
              put(r, c0, x.label, num); put(r, c0 + 1, x.tables, nm);
              if (x.closed) { put(r, c0 + 2, 'CLOSED', ST.closed); put(r, c0 + 3, 'CLOSED', ST.closed); }
              else {
                /* a post whose name carries a time ("STBY / SET-UP DR @ 8am") would be read as a header when
                   nobody is on it: a dash keeps it a row */
                var dash = !x.names[0] && !x.names[1] && /\d\s*(am|pm|:\d\d)|@/i.test(x.label);
                put(r, c0 + 2, x.names[0] || (dash ? '-' : ''), nm); put(r, c0 + 3, x.names[1], nm);
              }
              r++;
            });
            r++;
            return;
          }
          /* Leads sit right above their group's header, as on board. Names above a half's first header are
             read as the page's own leads, so the first group's leads go just under its header instead, and
             the next header is kept far enough below that they cannot be taken for its leads. */
          var under = gi === 0 && g.leads.length;
          if (!under) g.leads.forEach(function (l) { put(r, c0 + 1, l.text, ST.lead); r++; });
          put(r, c0, g.header, ST.head); for (var k3 = 1; k3 <= W; k3++) put(r, c0 + k3, '', ST.head);
          merges.push({ s: { r: r, c: c0 }, e: { r: r, c: c0 + W } }); r++;
          var lastLead = -9;
          if (under) g.leads.forEach(function (l) { put(r, c0 + 1, l.text, ST.lead); lastLead = r; r++; });
          g.rows.forEach(function (x) { put(r, c0, x.n, ST.num); put(r, c0 + 1, x.text, ST.name); r++; });
          r = Math.max(r + 1, lastLead + 4);
        });
        put(r, c0 + 1, 'Subject to change · 24-hour ship time', ST.foot); r++;
        maxR = Math.max(maxR, r);
      });
      ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: 8 } });
      ws['!merges'] = merges;
      ws['!cols'] = cols;
      ws['!pageSetup'] = { orientation: 'landscape', paperSize: 9, fitToWidth: 1, fitToHeight: 1 };
      ws['!margins'] = { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 };
      XLSX.utils.book_append_sheet(wb, ws, sheetName(iso, sh.sheet));
    });
    return wb;
  }

  var api = { services: services, hits: hits, byStart: byStart, sheets: sheets, toWorkbook: toWorkbook, sheetName: sheetName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.layout = api; }
})(typeof window !== 'undefined' ? window : this);
