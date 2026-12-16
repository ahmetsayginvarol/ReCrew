/* Rebuild a spreadsheet-like grid from a PDF printout of the crew schedule, so the normal parser can read it.
 * Uses the text positions, the printed cell borders (vertical lines) and the coloured cell fills. */
(function (root) {
  'use strict';

  function mul(m, n) { return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]; }
  function pt(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  function hex(c) {
    if (typeof c === 'string') return c.replace('#', '').toUpperCase();
    if (c && c[0] !== undefined) return [c[0], c[1], c[2]].map(function (v) { v = Math.round(v <= 1 && c[0] <= 1 && c[1] <= 1 && c[2] <= 1 ? v * 255 : v); return ('0' + v.toString(16)).slice(-2); }).join('').toUpperCase();
    return '000000';
  }
  function cluster(vals, tol) {
    vals = vals.slice().sort(function (a, b) { return a - b; });
    var out = [];
    vals.forEach(function (v) { var l = out[out.length - 1]; if (l && v - l.max <= tol) { l.max = v; l.sum += v; l.n++; } else out.push({ min: v, max: v, sum: v, n: 1 }); });
    return out.map(function (c) { return { x: c.sum / c.n, n: c.n }; });
  }

  async function readPage(pdfjs, page) {
    var vp = page.getViewport({ scale: 1 }), V = vp.transform;
    var tc = await page.getTextContent();
    var items = [];
    tc.items.forEach(function (it) {
      if (!it.str || !it.str.trim()) return;
      var t = mul(V, it.transform), fs = Math.hypot(t[2], t[3]) || Math.hypot(t[0], t[1]);
      var sx = Math.hypot(t[0], t[1]) / (Math.hypot(it.transform[0], it.transform[1]) || 1);
      items.push({ s: it.str, x: t[4], y: t[5], fs: fs, w: it.width * sx });
    });
    /* vector graphics: border lines and coloured fills */
    var ol = await page.getOperatorList(), O = pdfjs.OPS;
    var ctm = [1, 0, 0, 1, 0, 0], stack = [], fill = 'FFFFFF', path = [], vlines = [], hlines = [], fills = [];
    function addSeg(a, b) {
      if (Math.abs(a[0] - b[0]) < 0.6 && Math.abs(a[1] - b[1]) > 2) vlines.push({ x: (a[0] + b[0]) / 2, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
      else if (Math.abs(a[1] - b[1]) < 0.6 && Math.abs(a[0] - b[0]) > 2) hlines.push({ y: (a[1] + b[1]) / 2, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]) });
    }
    for (var i = 0; i < ol.fnArray.length; i++) {
      var fn = ol.fnArray[i], a = ol.argsArray[i];
      if (fn === O.save) stack.push(ctm);
      else if (fn === O.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      else if (fn === O.transform) ctm = mul(ctm, a);
      else if (fn === O.setFillRGBColor) fill = hex(a.length === 1 ? a[0] : a);
      else if (fn === O.setFillGray) { var g = Math.round(a[0] * 255).toString(16); g = ('0' + g).slice(-2); fill = (g + g + g).toUpperCase(); }
      else if (fn === O.constructPath) {
        var ops = a[0], c = a[1], k = 0, cur = null, start = null, M = mul(V, ctm);
        path = [];
        for (var j = 0; j < ops.length; j++) {
          var op = ops[j];
          if (op === O.rectangle) {
            var p0 = pt(M, c[k], c[k + 1]), p1 = pt(M, c[k] + c[k + 2], c[k + 1] + c[k + 3]); k += 4;
            path.push({ r: [Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1]), Math.max(p0[0], p1[0]), Math.max(p0[1], p1[1])] });
          } else if (op === O.moveTo) { cur = start = pt(M, c[k], c[k + 1]); k += 2; }
          else if (op === O.lineTo) { var nx = pt(M, c[k], c[k + 1]); k += 2; if (cur) path.push({ s: [cur, nx] }); cur = nx; }
          else if (op === O.curveTo) { k += 6; cur = null; } else if (op === O.curveTo2 || op === O.curveTo3) { k += 4; cur = null; }
          else if (op === O.closePath) { if (cur && start) path.push({ s: [cur, start] }); cur = start; }
        }
      } else if (fn === O.stroke || fn === O.closeStroke || fn === O.fillStroke || fn === O.eoFillStroke || fn === O.closeFillStroke) {
        path.forEach(function (p) {
          if (p.s) addSeg(p.s[0], p.s[1]);
          else { var r = p.r; addSeg([r[0], r[1]], [r[0], r[3]]); addSeg([r[2], r[1]], [r[2], r[3]]); addSeg([r[0], r[1]], [r[2], r[1]]); addSeg([r[0], r[3]], [r[2], r[3]]); }
        });
        if (fn !== O.stroke && fn !== O.closeStroke) path.forEach(function (p) { if (p.r) fills.push({ r: p.r, c: fill }); });
        path = [];
      } else if (fn === O.fill || fn === O.eoFill) {
        path.forEach(function (p) {
          if (!p.r) return; var r = p.r, w = r[2] - r[0], h = r[3] - r[1];
          if (w < 1.6 && h > 2) vlines.push({ x: (r[0] + r[2]) / 2, y0: r[1], y1: r[3] });       /* borders drawn as thin boxes */
          else if (h < 1.6 && w > 2) hlines.push({ y: (r[1] + r[3]) / 2, x0: r[0], x1: r[2] });
          else fills.push({ r: r, c: fill });
        });
        path = [];
      } else if (fn === O.endPath) path = [];
    }
    return { w: vp.width, h: vp.height, items: items, vlines: vlines, hlines: hlines, fills: fills };
  }

  function borderAt(vlines, x, y) { return vlines.some(function (l) { return Math.abs(l.x - x) < 1.2 && y >= l.y0 - 1 && y <= l.y1 + 1; }); }
  /* a printed border between where one text starts and where the next one starts (or just after it): a text wider
     than its cell runs on past the border (Excel clips it on paper, the PDF still holds all of it; centred text spills
     out on both sides) and must not be glued to the text of the next cell */
  function borderBetween(vlines, x0, x1, y) { return vlines.some(function (l) { return l.x > x0 + 1.2 && l.x < x1 && y >= l.y0 - 1 && y <= l.y1 + 1; }); }

  function toSheet(XLSX, P) {
    var items = P.items;
    if (!items.length) return null;
    var med = items.map(function (i) { return i.fs; }).sort(function (a, b) { return a - b; })[Math.floor(items.length / 2)];
    /* 1. rows: group by baseline */
    items.sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    var lines = [];
    /* one Excel row can print its cells at slightly different heights (different font sizes, vertical centring),
       so texts whose boxes overlap vertically belong to the same row */
    function box(it) { return [it.y - it.fs * 0.78, it.y + it.fs * 0.12]; }
    items.forEach(function (it) {
      var l = lines[lines.length - 1], b = box(it);
      if (l) { var ov = Math.min(b[1], l.b[1]) - Math.max(b[0], l.b[0]), hmin = Math.min(b[1] - b[0], l.b[1] - l.b[0]); if (ov >= 0.45 * hmin) { l.items.push(it); l.b = [Math.min(l.b[0], b[0]), Math.max(l.b[1], b[1])]; return; } }
      lines.push({ y: it.y, fs: it.fs, b: b, items: [it] });
    });
    /* 2. runs: pieces of one cell that the PDF split, never across a printed border */
    lines.forEach(function (l) {
      l.items.sort(function (a, b) { return a.x - b.x; });
      var runs = [];
      l.items.forEach(function (it) {
        var r = runs[runs.length - 1], cy = it.y - it.fs * 0.35;
        if (r && it.x - (r.x + r.w) < 0.18 * it.fs && !borderAt(P.vlines, (r.x + r.w + it.x) / 2, cy) && !borderBetween(P.vlines, r.x, it.x + it.fs, cy)) { r.s += (it.x - (r.x + r.w) > 0.1 * it.fs ? ' ' : '') + it.s; r.w = it.x + it.w - r.x; }
        else runs.push({ s: it.s, x: it.x, w: it.w, y: it.y, fs: it.fs });
      });
      l.runs = runs;
    });
    /* 3. columns: the printed vertical borders are the real cell edges. A border column is only split further
          (at left edges where text lines up) when two separate texts share it on one line. */
    var bx = cluster(P.vlines.filter(function (l) { return l.y1 - l.y0 > 3; }).map(function (l) { return l.x; }), 1.2).map(function (c) { return c.x; });
    var lefts = [];
    lines.forEach(function (l) { l.runs.forEach(function (r) { lefts.push(r.x); }); });
    var anchors = cluster(lefts, 1.5).filter(function (c) { return c.n >= 3; }).map(function (c) { return c.x - 1; });
    var bounds;
    if (bx.length >= 3) {
      bounds = bx.slice();
      var edges = [-1e9].concat(bx, [1e9]);
      for (var e = 0; e < edges.length - 1; e++) {
        var lo = edges[e], hi = edges[e + 1];
        var crowded = lines.some(function (l) { return l.runs.filter(function (r) { var m = r.x + 0.5; return m > lo && m < hi; }).length > 1; });
        if (crowded) anchors.forEach(function (a) { if (a > lo + 2 && a < hi - 2) bounds.push(a); });
      }
    } else bounds = anchors;
    bounds.sort(function (a, b) { return a - b; });
    bounds = bounds.filter(function (b, i) { return i === 0 || b - bounds[i - 1] > 2; });
    function colOf(x) { var c = 0; for (var i = 0; i < bounds.length; i++) if (bounds[i] <= x + 0.5) c = i + 1; return c; }

    var gaps = [];
    for (var g = 1; g < lines.length; g++) gaps.push(lines[g].y - lines[g - 1].y);
    var pitch = gaps.filter(function (x) { return x > 0.8 * med; }).sort(function (a, b) { return a - b; })[Math.floor(gaps.length * 0.3)] || med * 1.4;
    function fillAt(x, y) { var f = null; P.fills.forEach(function (F) { if (x >= F.r[0] && x <= F.r[2] && y >= F.r[1] && y <= F.r[3]) f = F; }); return f; }
    function cellOf(r) {
      var t = r.s.replace(/\s+/g, ' ').trim(), cell;
      var d = t.match(/^(\d{1,2})[-\/ ]([A-Za-z]{3})[A-Za-z]*[-\/ ](\d{2,4})$/);
      if (d) {
        var yr = +d[3]; if (yr < 100) yr += 2000;
        var dt = new Date(d[2] + ' ' + d[1] + ' ' + yr);
        cell = isNaN(dt) ? { t: 's', v: t } : { t: 'd', v: dt, w: t };
      } else if (/^\d{1,3}$/.test(t)) cell = { t: 'n', v: +t };
      else cell = { t: 's', v: t };
      if (r.f && r.f.c !== 'FFFFFF') cell.s = { patternType: 'solid', fgColor: { rgb: r.f.c } };
      return cell;
    }
    /* cell span of every run: from its text, widened to the coloured bar behind it (a centred title is narrower
       than its merged cell) but never into a neighbour's cell */
    var firstNum = lines.findIndex(function (l) { return l.runs.some(function (r) { return /^\d{1,3}$/.test(r.s.trim()); }); });
    if (firstNum < 0) firstNum = 0;
    lines.forEach(function (l, li) {
      l.cells = []; l.title = li < firstNum;
      l.runs.forEach(function (r) {
        var c0 = colOf(r.x), c1 = Math.max(c0, colOf(r.x + r.w - 0.3 * r.fs));
        r.f = fillAt(r.x + Math.min(r.w, 6) / 2, r.y - r.fs * 0.35);
        l.cells.push({ r: r, c0: c0, c1: c1 });
      });
      l.cells.forEach(function (x, i) {
        var F = x.r.f; if (!l.title || !F || F.r[2] - F.r[0] < 4) return;   /* title area only */
        var lo = colOf(F.r[0] + 0.6), hi = colOf(F.r[2] - 0.6);
        var prev = l.cells[i - 1], next = l.cells[i + 1];
        x.c0 = Math.max(lo, prev ? prev.c1 + 1 : lo, Math.min(x.c0, lo));
        x.c1 = Math.min(hi, next ? next.c0 - 1 : hi, Math.max(x.c1, hi));
        if (x.c1 < x.c0) x.c1 = x.c0;
      });
    });
    var ws = {}, merges = [], maxC = 0, row = -1, prevUsed = {};
    lines.forEach(function (l, li) {
      var gap = li ? l.y - lines[li - 1].y : 1e9;
      /* text from a cell merged over two rows prints halfway between them: it belongs to the row above */
      var joinPrev = li && gap < 0.72 * pitch && l.cells.every(function (x) { for (var k = x.c0; k <= x.c1; k++) if (prevUsed[k]) return false; return true; });
      if (!joinPrev) {
        row++;
        if (li) { var skip = Math.round(gap / pitch) - 1; if (skip > 0) row += Math.min(skip, 4); }
        prevUsed = {};
      }
      l.cells.forEach(function (x) {
        var c0 = x.c0, c1 = x.c1;
        while (prevUsed[c0] && c0 < c1) c0++;
        if (prevUsed[c0]) return;
        ws[XLSX.utils.encode_cell({ r: row, c: c0 })] = cellOf(x.r);
        for (var k = c0; k <= c1; k++) prevUsed[k] = 1;
        if (c1 > c0) merges.push({ s: { r: row, c: c0 }, e: { r: row, c: c1 } });
        maxC = Math.max(maxC, c1);
      });
    });
    row++;
    var minC = 1e9; Object.keys(ws).forEach(function (k) { if (k[0] !== '!') minC = Math.min(minC, XLSX.utils.decode_cell(k).c); });
    if (minC > 0 && minC < 1e9) {   /* page margin left of the first border: shift everything left */
      var sh = {}; Object.keys(ws).forEach(function (k) { var a = XLSX.utils.decode_cell(k); sh[XLSX.utils.encode_cell({ r: a.r, c: a.c - minC })] = ws[k]; });
      ws = sh; merges.forEach(function (m) { m.s.c -= minC; m.e.c -= minC; }); maxC -= minC;
    }
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, row - 1), c: Math.max(maxC, bounds.length) } });
    ws['!merges'] = merges;
    return ws;
  }

  async function pdfToWorkbook(pdfjs, XLSX, data) {
    var doc = await pdfjs.getDocument({ data: data, isEvalSupported: false }).promise;
    var wb = { SheetNames: [], Sheets: {} }, chars = 0;
    for (var p = 1; p <= doc.numPages; p++) {
      var P = await readPage(pdfjs, await doc.getPage(p));
      P.items.forEach(function (i) { chars += i.s.length; });
      var ws = toSheet(XLSX, P);
      if (ws) { var n = 'Page ' + p; wb.SheetNames.push(n); wb.Sheets[n] = ws; }
    }
    wb.textChars = chars; wb.pages = doc.numPages;
    return wb;
  }

  var api = { pdfToWorkbook: pdfToWorkbook, readPage: readPage, toSheet: toSheet };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PdfSheet = api;
})(typeof window !== 'undefined' ? window : this);
