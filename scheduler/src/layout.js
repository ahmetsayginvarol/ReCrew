/* The printed schedule and its Excel twin, in the layout used on board: one page per sheet (MDR, WFM),
 * each printed as two halves side by side; groups under a header that carries the duty and its 24-hour
 * times; leads without numbers on top; numbered names below. Header wording is kept machine-readable
 * ("LUNCH W.F.M 09:30-11:00 & 11:30-16:00") so Crew Assigner's reader takes the file as it is.
 */
(function (root) {
  'use strict';
  var RS = root.RS || {};
  var T = RS.time || require('./time.js'), M = RS.model || require('./model.js');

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
      var dr = d.ranges[day.kind] || [];
      /* the header shows the duty's own hours; when nobody keeps them, the hours most people have */
      var hdr = dr.length ? dr : as[0].ranges;
      var leads = as.filter(function (a) { return a.lead; }), crew = as.filter(function (a) { return !a.lead; });
      crew.sort(function (x, y) { return (x.ranges[0] ? x.ranges[0][0] : 0) - (y.ranges[0] ? y.ranges[0][0] : 0) || S.crew[x.crew].name.localeCompare(S.crew[y.crew].name); });
      var g = { duty: d.id, header: d.name + ' ' + T.rangesText(hdr), half: d.half || 0,
        leads: leads.map(function (a) { return { text: entryText(S, a, hdr), assign: a.id }; }),
        rows: crew.map(function (a, i) { return { n: i + 1, text: entryText(S, a, hdr), assign: a.id }; }) };
      g.lines = 1 + g.leads.length + g.rows.length + 1;
      if (!bySheet[d.sheet]) { bySheet[d.sheet] = []; order.push(d.sheet); }
      bySheet[d.sheet].push(g);
    });
    order.sort(function (a, b) { return (a === 'MDR' ? 0 : 1) - (b === 'MDR' ? 0 : 1) || a.localeCompare(b); });
    return order.map(function (sh) {
      var gs = bySheet[sh], halves = split(gs);
      return { sheet: sh, title: (S.settings.sheets && S.settings.sheets[sh]) || sh, date: T.dateText(iso, true), kind: day.kind === 'port' ? 'PORT DAY' : 'SEA DAY', port: day.port || '',
        halves: halves, lines: Math.max(lines(halves[0]), lines(halves[1])) };
    });
  }
  function lines(gs) { return gs.reduce(function (s, g) { return s + g.lines; }, 0); }
  function split(gs) {
    var fixed = gs.some(function (g) { return g.half; });
    if (fixed) {
      var h = [[], []];
      gs.forEach(function (g) { var i = g.half ? g.half - 1 : (lines(h[0]) <= lines(h[1]) ? 0 : 1); h[i].push(g); });
      return h;
    }
    var best = 0, bestMax = Infinity;
    for (var i = 0; i <= gs.length; i++) { var m = Math.max(lines(gs.slice(0, i)), lines(gs.slice(i))); if (m < bestMax) { bestMax = m; best = i; } }
    return [gs.slice(0, best), gs.slice(best)];
  }

  function sheetName(iso, sh) { var p = iso.split('-'); return +p[2] + ' ' + T.MONTHS[+p[1] - 1] + (sh === 'MDR' ? '' : ' ' + sh); }

  /* ---- Excel (xlsx-js-style). Each half is 3 columns: number, name, and a narrow right column for the port;
     one blank column sits between the halves. ---- */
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
    foot: { font: { sz: 9, italic: true, color: { rgb: '666666' } }, fill: WHITE }
  };
  function toWorkbook(XLSX, S, iso) {
    var wb = XLSX.utils.book_new();
    sheets(S, iso).forEach(function (sh) {
      var ws = {}, merges = [], maxR = 3;
      function put(r, c, v, s) { ws[XLSX.utils.encode_cell({ r: r, c: c })] = { v: v, t: typeof v === 'number' ? 'n' : 's', s: s }; }
      sh.halves.forEach(function (gs, h) {
        var c0 = h * 4;
        put(0, c0, sh.title, ST.title); put(0, c0 + 1, '', ST.title); put(0, c0 + 2, '', ST.title);
        merges.push({ s: { r: 0, c: c0 }, e: { r: 0, c: c0 + 2 } });
        put(1, c0 + 1, sh.date, ST.date);
        if (sh.port) put(1, c0 + 2, sh.port, ST.port);
        put(2, c0 + 2, sh.kind, ST.port);
        var r = 4;
        gs.forEach(function (g, gi) {
          /* Leads sit right above their group's header, as on board. Names above a half's first header are
             read as the page's own leads, so the first group's leads go just under its header instead, and
             the next header is kept far enough below that they cannot be taken for its leads. */
          var under = gi === 0 && g.leads.length;
          if (!under) g.leads.forEach(function (l) { put(r, c0 + 1, l.text, ST.lead); r++; });
          put(r, c0, g.header, ST.head); put(r, c0 + 1, '', ST.head); put(r, c0 + 2, '', ST.head);
          merges.push({ s: { r: r, c: c0 }, e: { r: r, c: c0 + 2 } }); r++;
          var lastLead = -9;
          if (under) g.leads.forEach(function (l) { put(r, c0 + 1, l.text, ST.lead); lastLead = r; r++; });
          g.rows.forEach(function (x) { put(r, c0, x.n, ST.num); put(r, c0 + 1, x.text, ST.name); r++; });
          r = Math.max(r + 1, lastLead + 4);
        });
        put(r, c0 + 1, 'Subject to change · 24-hour ship time', ST.foot); r++;
        maxR = Math.max(maxR, r);
      });
      ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: 6 } });
      ws['!merges'] = merges;
      ws['!cols'] = [{ wch: 5 }, { wch: 42 }, { wch: 14 }, { wch: 3 }, { wch: 5 }, { wch: 42 }, { wch: 14 }];
      ws['!pageSetup'] = { orientation: 'landscape', paperSize: 9, fitToWidth: 1, fitToHeight: 1 };
      ws['!margins'] = { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 };
      XLSX.utils.book_append_sheet(wb, ws, sheetName(iso, sh.sheet));
    });
    return wb;
  }

  var api = { sheets: sheets, toWorkbook: toWorkbook, sheetName: sheetName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.layout = api; }
})(typeof window !== 'undefined' ? window : this);
