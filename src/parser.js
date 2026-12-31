/* Crew schedule parser.
 * Reads the Restaurant Ops "dining crew" Excel printout layout (two side-by-side bands per sheet,
 * header bars with hours, numbered crew rows) and returns a flat list of crew entries, each tagged
 * with the header (service/shift) it sits under. Header text is read from the file, never hard-coded.
 */
(function (root) {
  'use strict';

  var NAME_TOKEN = /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’.\-]*,?$/;
  var UPPER_START = /^[A-ZÀ-ÖØ-Þ]/;
  var PARTICLES = { de: 1, da: 1, del: 1, della: 1, dela: 1, delos: 1, dos: 1, das: 1, do: 1, van: 1, von: 1,
    bin: 1, binti: 1, bte: 1, al: 1, el: 1, la: 1, le: 1, di: 1, du: 1, ni: 1, y: 1, e: 1, mc: 1, mac: 1 };
  var HOURS_ONLY = /^[\d\s:.]+\s*(?:am|pm)?\s*(?:-|–|—|to|till|until)\s*[\d\s:.]+\s*(?:am|pm)?$/i;
  /* 06:30, 6.30, 6am, 6 pm, 6h30, and 24-hour ranges written without a colon: 0630-1100, 0630 hrs */
  var TIME_RE = /\b\d{1,2}\s*[:.]\s*\d{2}\b|\b\d{1,2}\s*(?:am|pm|a\.m\.|p\.m\.)(?![a-z])|\b\d{1,2}h\d{2}\b|\b(?:[01]\d|2[0-3])[0-5]\d\s*(?:h|hrs?)?\s*(?:-|–|to|till|until)\s*(?:[01]\d|2[0-3])[0-5]\d\b|\b(?:[01]\d|2[0-3])[0-5]\d\s*(?:h|hrs|am|pm)\b/i;
  var HEADER_KW = /\b(on duty|service|team|pantry|break|lunch|breakfast|dinner|buffet|w\.?f\.?m|tea ?time|casual|cleaning|dine ?line|reservation|voucher|duty|standby|stby|set-?up|quarantine|hoover|shift)\b/i;
  var ROLE_WORD = /^(jr\.?\s+|junior\s+|assistant\s+|asst\.?\s+|head\s+)?(waiter|waitress|runner|captain|capo|host|hostess|bartender|steward|supervisor|manager|lead|buffet)\b/i;
  var IDX_RE = /^\d{1,3}(\s*\/\s*\d{1,3})?\s*[.)]?$/;   /* 7, 7/8, 7. or 7) */
  var SEA_RE = /^(at sea|in port|port( day)?|sea day|tender( port)?|turn ?-?around( day)?)\b/i;
  var FOOTER_RE = /subject to change|discrepanc/i;

  var MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
  /* "25-Nov-26", "25 Nov 2026", "Wed, 25 November 2026", "Nov 25, 2026" typed as text */
  function textDate(t) {
    t = String(t || '').trim(); var m, d, mo, y;
    if ((m = t.match(/^(?:[A-Za-z]{3,9},?\s+)?(\d{1,2})(?:st|nd|rd|th)?[-\/ .]+([A-Za-z]{3,9})\.?[-\/ .,]+(\d{2,4})$/))) { d = +m[1]; mo = monthOf(m[2]); y = +m[3]; }
    else if ((m = t.match(/^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/))) { mo = monthOf(m[1]); d = +m[2]; y = +m[3]; }
    else if ((m = t.match(/^(?:[A-Za-z]{3,9},?\s+)?(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4}|\d{2})$/))) {
      /* 06/12/2026: day first (as on board), unless the first number cannot be a month day pair that way */
      var p1 = +m[1], p2 = +m[2]; y = +m[3];
      if (p2 > 12 && p1 <= 12) { d = p2; mo = p1 - 1; } else { d = p1; mo = p2 - 1; }
      if (mo < 0 || mo > 11) return null;
    }
    else return null;
    if (mo === undefined || d < 1 || d > 31) return null;
    if (y < 100) y += 2000;
    return new Date(y, mo, d, 12);
  }
  /* "Dec", "Dec.", "December", "Sept" */
  function monthOf(w) {
    w = String(w || '').toLowerCase().replace(/\.$/, '');
    if (MON[w] !== undefined) return MON[w];
    var full = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
    for (var i = 0; i < 12; i++) if (w.length >= 3 && full[i].indexOf(w) === 0) return i;
    return undefined;
  }
  /* cells that hold no person: a closed station or an empty slot ("CLOSED", "closed.", "N/A", "-", "TBA", "Vacant") */
  var PLACEHOLDER = /^[\s\-–—_.*\/?x]*$|^\W*(closed?|n\s*\/\s*a|na|tb[acd]|vacant|none|nil|nobody|empty|free|off|day\s*off|open)\W*$/i;
  function clean(s) {
    return String(s == null ? '' : s).replace(/[   ]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function norm(s) { return clean(s).toLowerCase().replace(/[^a-z0-9]+/g, ''); }
  function stripParens(s) { return s.replace(/\([^)]*\)/g, ' '); }
  function timeOutside(s) { return TIME_RE.test(stripParens(s)); }
  /* a header typed entirely in brackets, e.g. "(BREAKFAST HC ON DUTY @ 5:30 TILL 11:30) & (BBX Pantry …)" */
  function wrappedHeader(s) { return /^\s*\(/.test(s) && TIME_RE.test(s) && !/[A-Za-z]{2}/.test(stripParens(s).replace(/\b(and|&)\b/gi, '')); }

  /* "Doe, John Jr. De Leon (RC)" -> {base, tags:['RC']}; returns null when text is not name-shaped */
  function splitName(raw) {
    /* a bracket typed on one side only: "Doe John Paul HC)" or cut short "Roe, Jane (D-LINEN-3" */
    var op = (raw.match(/\(/g) || []).length, cp = (raw.match(/\)/g) || []).length;
    if (cp > op) raw = raw.replace(/\s([A-Za-z][^()\s]{0,14})\)\s*$/, ' ($1)');
    else if (op > cp) raw = raw.replace(/\(([^()]*)$/, '($1)');
    var s = ' ' + raw + ' ', tags = [], hours = '', notes = [];
    s = s.replace(/\(([^)]*)\)/g, function (m, inner) {
      var t = inner.trim();
      if (!t) return ' ';
      if (HOURS_ONLY.test(t)) { hours = hours ? hours + ' & ' + t : t; return ' '; }
      if (t.length <= 28 && !/\d/.test(t)) { tags.push(t); return ' '; }
      notes.push(t); return ' ';      /* e.g. "(11pm to 11:30pm Check Dining Room)": a note, not part of the name */
    });
    s = s.replace(/^\s*(mr|mrs|ms|miss|mx)\.?\s+/i, ' ');   /* "Mr. Juan Cruz" */
    var am = s.match(/\s&\s+(.+)$/);
    if (am) { notes.unshift(am[1].trim()); s = s.slice(0, am.index); }
    s = s.replace(/\s+/g, ' ').trim().replace(/^[\s\-–—:;,\/*•·#_+.]+/, '').replace(/(?:\s\.+|[\s\-–—:;,\/*•·#_+])+$/, '').trim();   /* "Name (HC) - (note)" leaves a dangling dash */
    var note = notes.join(' · ');
    var toks = s.split(' ');
    if (toks.length < 2 || toks.length > 10) return null;   /* long family names are common: up to 10 words */
    for (var i = 0; i < toks.length; i++) {
      var t0 = toks[i];
      if (!NAME_TOKEN.test(t0)) return null;
      if (!UPPER_START.test(t0) && !PARTICLES[t0.toLowerCase().replace(/[.,]/g, '')]) return null;
    }
    return { base: s, tags: tags, hours: hours, note: note, caps: s === s.toUpperCase() };
  }

  function twoNames(raw) {
    var s = String(raw || ''), parts = null;
    var lines = s.split(/\r?\n/).map(clean).filter(Boolean);
    if (lines.length === 2) parts = lines;
    else { var m = clean(s).match(/^(.+?)\s+(?:\/|&|and)\s+(.+)$/i); if (m) parts = [m[1], m[2]]; }
    if (!parts) return null;
    var a = splitName(parts[0]), b = splitName(parts[1]);
    if (!a || !b || a.base.split(' ').length < 2 || b.base.split(' ').length < 2) return null;
    if (TIME_RE.test(parts[1]) || HEADER_KW.test(parts[0]) || HEADER_KW.test(parts[1]) || ROLE_WORD.test(b.base) || ROLE_WORD.test(a.base)) return null;
    return [a, b];
  }

  /* ---- fill colour -> kind (only used when the file carries styles; .xlsx does, old .xls may not) ---- */
  function fillKind(s) {
    if (!s || !s.fgColor) return 'none';
    var f = s.fgColor;
    if (f.theme !== undefined) {
      var t = f.tint || 0;
      if (f.theme === 0) return t <= -0.04 ? 'gray' : 'white';
      if (f.theme === 1) return 'dark';
      if (f.theme === 3 && t >= 0.4) return 'gray';
      return t <= -0.15 ? 'dark' : 'light';
    }
    if (f.rgb) {
      var h = String(f.rgb).slice(-6), r = parseInt(h.substr(0, 2), 16), g = parseInt(h.substr(2, 2), 16), b = parseInt(h.substr(4, 2), 16);
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b), lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lum < 0.45) return 'dark';
      if ((mx - mn) / 255 < 0.08 && lum < 0.95) return 'gray';
      return 'light';
    }
    return 'none';
  }

  function colRange(a, b) { var o = []; for (var i = a; i <= b; i++) o.push(i); return o; }

  function parseSheet(XLSX, ws, sheetName, sheetIdx, out) {
    if (!ws || !ws['!ref']) return;
    var R = XLSX.utils.decode_range(ws['!ref']);
    var rows = R.e.r + 1, cols = R.e.c + 1, r, c;

    /* ---- grid ---- */
    var cell = [], styled = 0;
    for (r = 0; r < rows; r++) {
      cell.push([]);
      for (c = 0; c < cols; c++) {
        var x = ws[XLSX.utils.encode_cell({ r: r, c: c })], v = null;
        if (x && x.v !== undefined && x.v !== null && clean(x.v) !== '') {
          var isDate = x.t === 'd' || (x.v instanceof Date);
          var txt = isDate ? (x.w || String(x.v)) : (typeof x.v === 'number' ? String(x.v) : clean(x.v));
          v = { t: clean(txt), raw: isDate ? '' : String(x.v), isDate: isDate, date: isDate ? x.v : null, num: typeof x.v === 'number', s: x.s };
          if (x.s && x.s.fgColor) styled++;
        }
        cell[r].push(v);
      }
    }
    var styleKnown = styled > 10;
    var merges = (ws['!merges'] || []).map(function (m) { return { r0: m.s.r, c0: m.s.c, r1: m.e.r, c1: m.e.c }; });
    var mergeOf = {};
    merges.forEach(function (m) { for (var rr = m.r0; rr <= m.r1; rr++) for (var cc = m.c0; cc <= m.c1; cc++) mergeOf[rr * cols + cc] = m; });
    function ext(rr, cc) { return mergeOf[rr * cols + cc] || { r0: rr, c0: cc, r1: rr, c1: cc }; }

    /* ---- bands (the page title row is merged once per half of the sheet) ---- */
    /* the title rows are the first merged rows near the top (blank rows above them are allowed) */
    var top0 = merges.filter(function (m) { return m.c1 > m.c0 && m.r0 <= 8; }).reduce(function (a, m) { return Math.min(a, m.r0); }, 99);
    var wide = merges.filter(function (m) { return m.r0 <= top0 + 1 && m.c1 > m.c0; });
    wide = wide.filter(function (m) { return !wide.some(function (o) { return o !== m && o.c0 <= m.c0 && o.c1 >= m.c1 && (o.c1 - o.c0) > (m.c1 - m.c0); }); });
    var seen = {}, bands = [];
    wide.sort(function (a, b) { return a.c0 - b.c0; }).forEach(function (m) { var k = m.c0 + '-' + m.c1; if (!seen[k]) { seen[k] = 1; bands.push({ c0: m.c0, c1: m.c1 }); } });
    var okBands = bands.length >= 2 && bands.every(function (b, i) { return i === 0 || b.c0 > bands[i - 1].c1; });
    if (!okBands) {
      /* no merged title row: each half starts at its own column of 1, 2, 3 … numbers */
      var numCols = [];
      for (c = 0; c < cols; c++) { var nn2 = 0; for (r = 0; r < rows; r++) { var q2 = cell[r][c]; if (q2 && IDX_RE.test(q2.t) && +String(q2.t).replace(/\D.*$/, '') <= 60) nn2++; } if (nn2 >= 3) numCols.push(c); }
      numCols = numCols.filter(function (c2, i) { return i === 0 || c2 - numCols[i - 1] >= 2; });
      if (numCols.length >= 2) {
        bands = numCols.map(function (c2, i) { return { c0: i === 0 ? 0 : c2, c1: i + 1 < numCols.length ? numCols[i + 1] - 1 : cols - 1 }; });
      } else {
        bands = cols >= 6 ? [{ c0: 0, c1: Math.floor(cols / 2) - 1 }, { c0: Math.floor(cols / 2), c1: cols - 1 }] : [{ c0: 0, c1: cols - 1 }];
        out.warnings.push('Sheet "' + sheetName + '": could not find the two page halves from the title row, split the sheet in the middle instead.');
      }
    } else {
      bands[0].c0 = 0; bands[bands.length - 1].c1 = Math.max(bands[bands.length - 1].c1, cols - 1);
      /* a half reaches up to the next one: the merge found may be narrower than the half (a date merged over A:B
         when the half is A:C), and the columns in between must not be lost */
      for (var bj = 0; bj + 1 < bands.length; bj++) bands[bj].c1 = bands[bj + 1].c0 - 1;
      /* a half starts at its own number column, even when the title above it is narrower (PDF printouts) */
      for (var bi = 1; bi < bands.length; bi++) {
        var cc = bands[bi].c0 - 1, nn = 0;
        if (cc <= bands[bi - 1].c0) continue;
        for (r = 0; r < rows; r++) { var q0 = cell[r][cc]; if (q0 && (q0.num || /^\d{1,3}(\s*\/\s*\d{1,3})?$/.test(q0.t))) nn++; }
        if (nn >= 3) { bands[bi].c0 = cc; bands[bi - 1].c1 = cc - 1; }
      }
    }

    /* ---- title zone: everything above the first row that carries a time header ---- */
    var zoneEnd = rows;
    for (r = 0; r < rows && zoneEnd === rows; r++) for (c = 0; c < cols; c++) {
      var q = cell[r][c];
      if (q && !q.isDate && !q.num && (timeOutside(q.t) || wrappedHeader(q.t)) && !splitName(q.t)) { zoneEnd = r; break; }
    }
    if (zoneEnd === rows) zoneEnd = 0;

    var meta = { title: '', date: null, sea: '', leads: [], dates: [] }, dateRow = {};
    for (r = 0; r < Math.min(rows, Math.max(zoneEnd + 3, 8)); r++) for (c = 0; c < cols; c++) {
      var m0 = cell[r][c]; if (!m0) continue;
      var td = m0.isDate ? m0.date : (r < 8 ? textDate(m0.t) : null);
      /* a date whose cell format was lost shows as an Excel day number (e.g. 46302 = 7 Oct 2026) */
      if (!td && m0.num && r < 8 && +m0.t >= 43000 && +m0.t <= 55000 && Math.floor(+m0.t) === +m0.t) { var ex = new Date(Math.round((+m0.t - 25569) * 86400000)); td = new Date(ex.getUTCFullYear(), ex.getUTCMonth(), ex.getUTCDate(), 12); }
      if (td) { meta.dates.push(td); if (!meta.date) meta.date = td; dateRow[r] = 1; }
      if (m0.isDate || td) continue;
      else if (SEA_RE.test(m0.t) && m0.t.length < 24 && !meta.sea) meta.sea = m0.t.toUpperCase();
      else if (r === 0 && !meta.title && !m0.isDate) meta.title = m0.t;
    }

    var sheetDisp = clean(sheetName);
    var blocks = out.blocks, entries = out.entries;
    var counters = {};

    bands.forEach(function (band, bandIdx) {
      var bc = colRange(band.c0, band.c1);

      /* index column: first column when it is mostly small numbers */
      var idxCol = -1, tried = 0;
      for (var ic = band.c0; ic <= band.c1 && idxCol < 0 && tried < 2; ic++) {
        var nNum = 0, nAll = 0;
        for (r = 0; r < rows; r++) {
          var a = cell[r][ic]; if (!a) continue;
          var e0 = ext(r, ic); if (e0.c1 > e0.c0 && e0.r1 === e0.r0) continue;
          nAll++; if (a.num || IDX_RE.test(a.t)) nNum++;
        }
        if (!nAll) continue;          /* an empty column (blank column on the left of the sheet) */
        tried++;
        if (nNum >= 3 && nNum >= 0.5 * nAll) idxCol = ic;
      }
      var stationCol = false;
      if (idxCol >= 0) for (r = 0; r < rows; r++) { var z = cell[r][idxCol]; if (z && /^(st\b|station|table)/i.test(z.t)) { stationCol = true; break; } }

      /* name columns: columns that mostly hold name-shaped text */
      var nameCols = [];
      bc.forEach(function (cc) {
        if (cc === idxCol) return;
        var n = 0;
        for (var rr = 0; rr < rows; rr++) { var y = cell[rr][cc]; if (y && !y.isDate && !y.num && splitName(y.t) && ext(rr, cc).c1 === cc) n++; }
        if (n >= 2) nameCols.push(cc);
      });
      if (!nameCols.length) nameCols = bc.filter(function (cc) { return cc !== idxCol; });

      /* per-row index/station labels (merged cells cover several rows) */
      var idxNum = [], rowLabel = [];
      for (r = 0; r < rows; r++) { idxNum.push(null); rowLabel.push(null); }
      for (r = 0; r < rows; r++) {
        if (idxCol < 0) break;
        var iv = cell[r][idxCol]; if (!iv) continue;
        var ie = ext(r, idxCol);
        for (var rr2 = ie.r0; rr2 <= ie.r1; rr2++) {
          if (iv.num || IDX_RE.test(iv.t)) idxNum[rr2] = iv.t;
          else if (stationCol && !/^(st\b|station|table)/i.test(iv.t)) rowLabel[rr2] = iv.t;
        }
      }
      function hasIdx(r0, r1) { for (var i = r0; i <= r1; i++) if (idxNum[i]) return true; return false; }

      /* ---- pass 1: classify every cell of this band ---- */
      var items = [], hdrAt = {};
      for (r = 0; r < rows; r++) for (c = band.c0; c <= band.c1; c++) {
        var cv = cell[r][c]; if (!cv) continue;
        var e = ext(r, c); if (e.r0 !== r || e.c0 !== c) continue;
        var it = { r0: r, r1: e.r1, c0: c, c1: Math.min(e.c1, band.c1), text: cv.t, type: 'skip', band: bandIdx };
        var text = cv.t, rowIdx = hasIdx(e.r0, e.r1);
        if (cv.isDate || SEA_RE.test(text) && text.length < 24 || FOOTER_RE.test(text) || PLACEHOLDER.test(text) || textDate(text)) { it.type = 'skip'; items.push(it); continue; }
        if (c === idxCol && (cv.num || IDX_RE.test(text))) { items.push(it); continue; }
        if (cv.num || (IDX_RE.test(text) && c !== idxCol)) { items.push(it); continue; }
        /* a person typed into the number column (no numbers on that sheet's row) is still a person */
        var nameInIdx = c === idxCol && !stationCol && !cv.num && !IDX_RE.test(text) && splitName(text) && !timeOutside(text) && !HEADER_KW.test(text) && r >= zoneEnd;
        if (c === idxCol && e.c1 === e.c0 && !nameInIdx) {
          /* a label in the number column is a station/row label, unless it is a real header (times or a
             service word) sitting alone on its row, e.g. "BREAKFAST 06:30 - 11:00" typed in one cell */
          var lone = true;
          for (var cc4 = band.c0; cc4 <= band.c1; cc4++) if (cc4 !== c && cell[r][cc4]) { lone = false; break; }
          if (lone && r >= zoneEnd && (timeOutside(text) || HEADER_KW.test(text))) { it.type = 'header'; items.push(it); for (var hc2 = it.c0; hc2 <= it.c1; hc2++) hdrAt[r * cols + hc2] = it; continue; }
          items.push(it); continue;
        }              /* plain label in the index column */
        /* the port name typed next to the date at the top ("St Lucia") is page information, not a heading */
        if (dateRow[r] && !timeOutside(text) && !HEADER_KW.test(text) && text.split(' ').length <= 3) { if (!meta.port && /[A-Za-z]{3}/.test(text)) meta.port = text; items.push(it); continue; }
        var nm = splitName(text), fk = styleKnown ? fillKind(cv.s) : 'none';
        if (nm && ROLE_WORD.test(nm.base) && nm.base.split(' ').length <= 3) nm = null;   /* "Jr. Waiter (Report to …)" is a role heading */
        /* two people in one cell: on two lines, or "Name One / Name Two", "Name One & Name Two" */
        var pair = twoNames(cv.raw);
        if (pair) { nm = pair[0]; it.nm2 = pair[1]; }
        var multiCol = e.c1 > e.c0, singleRow = e.r1 === e.r0;
        if (nm) {
          it.nm = nm;
          if (r < zoneEnd) it.type = 'pagelead';
          else if (fk === 'dark' && !(nm.caps && multiCol && nm.base.split(' ').length >= 3)) { it.type = 'lead'; it.dark = true; }   /* a dark capitals line across the columns is a heading */
          else if (timeOutside(nm.base) || HEADER_KW.test(nm.base)) it.type = 'header';
          else if (nm.caps && !rowIdx && !rowLabel[r]) { it.type = 'header'; it.capsHdr = true; }   /* may still turn out to be a name typed in capitals */
          else if (styleKnown ? (fk === 'gray' && !rowIdx && !idxNum[r]) : (multiCol && singleRow && !rowIdx)) { it.type = 'header'; it.weakHdr = !styleKnown; }
          else it.type = 'name';
        } else {
          var one = /^[A-Za-zÀ-ÖØ-öø-ÿ'’.\-]+$/.test(text);
          if (r < zoneEnd) it.type = 'skip';
          else if (one && (rowIdx || rowLabel[r]) && nameCols.indexOf(c) >= 0 && !ROLE_WORD.test(text) && !HEADER_KW.test(text)) { it.type = 'name'; it.nm = { base: text, tags: [], hours: '', note: '', caps: false }; it.review = 'single word'; }
          /* anything else typed on a numbered crew row, in a name column, is a person (a header never sits on a numbered row) */
          else if ((rowIdx || rowLabel[r]) && nameCols.indexOf(c) >= 0 && e.c1 === e.c0 && /[A-Za-zÀ-ÿ]{2}/.test(stripParens(text)) && text.length <= 80 && !timeOutside(text) && !HEADER_KW.test(stripParens(text)) && !ROLE_WORD.test(text)) {
            /* a name typed in small letters ("roe jane marie (wine team)") is still a person: shown with capitals */
            var lc = splitName(text.replace(/(^|[\s,(])([a-zà-ÿ])/g, function (z, p, ch) { return p + ch.toUpperCase(); }));
            it.type = 'name'; it.nm = lc && text === text.toLowerCase() ? lc : { base: clean(text.replace(/\([^)]*\)/g, ' ')), tags: [], hours: '', note: '', caps: false }; it.review = 'unusual name';
          }
          else {
            it.type = 'header';
            /* small letters on a row without a number: a name when it continues a list (decided below, like capitals) */
            if (r >= zoneEnd && text === text.toLowerCase() && !timeOutside(text) && !HEADER_KW.test(stripParens(text)) && !ROLE_WORD.test(text)) {
              var lc2 = splitName(text.replace(/(^|[\s,(])([a-zà-ÿ])/g, function (z, p, ch) { return p + ch.toUpperCase(); }));
              if (lc2) { it.nm = lc2; it.capsHdr = true; it.review = 'unusual name'; }
            }
          }
        }
        items.push(it);
        if (it.type === 'header') for (var hr = it.r0; hr <= it.r1; hr++) for (var hc = it.c0; hc <= it.c1; hc++) hdrAt[hr * cols + hc] = it;
      }

      /* names typed in CAPITALS on rows without numbers look like headings. They are names when another name
         sits on the same row, or when they continue a list of names straight above them. */
      var at = {};
      items.forEach(function (it) { at[it.r0 * cols + it.c0] = it; });
      items.slice().sort(function (a, b) { return a.r0 - b.r0 || a.c0 - b.c0; }).forEach(function (it) {
        if (!it.capsHdr || it.type !== 'header') return;
        var row = items.filter(function (o) { return o !== it && o.r0 === it.r0; });
        var timeHdr = row.some(function (o) { return o.type === 'header' && !o.capsHdr; });
        var side = row.some(function (o) { return o.type === 'name' || o.capsHdr; });
        var above = at[(it.r0 - 1) * cols + it.c0];
        var leftLabel = row.some(function (o) { return o.type === 'header' && !o.capsHdr && o.c1 === it.c0 - 1 && o.r0 === o.r1 && timeOutside(o.text); });   /* "Buffet WFM @ 05:30 | DOE JANE" */
        if ((side && !timeHdr) || leftLabel || (above && above.type === 'name')) {
          it.type = 'name';
          for (var hr1 = it.r0; hr1 <= it.r1; hr1++) for (var hc1 = it.c0; hc1 <= it.c1; hc1++) if (hdrAt[hr1 * cols + hc1] === it) delete hdrAt[hr1 * cols + hc1];
        }
      });
      /* with no fill colours to go by, a name written across two columns right under a list of names
         ("Roe Jane Ann Smith (W/Inc)" merged over E:F) continues that list */
      items.forEach(function (it) {
        if (!it.weakHdr || it.type !== 'header') return;
        var above = at[(it.r0 - 1) * cols + it.c0] || at[(it.r0 - 1) * cols + it.c1];
        if (above && above.type === 'name') {
          it.type = 'name';
          for (var hr0 = it.r0; hr0 <= it.r1; hr0++) for (var hc0 = it.c0; hc0 <= it.c1; hc0++) if (hdrAt[hr0 * cols + hc0] === it) delete hdrAt[hr0 * cols + hc0];
        }
      });

      /* text-based lead detection (name rows without numbering that sit right above a header / the numbered rows) */
      items.forEach(function (it) {
        if (it.type !== 'name' || it.review) return;
        if (hasIdx(it.r0, it.r1)) return;
        var nr = it.r1 + 1;
        var below = hdrAt[nr * cols + it.c0];
        if (below) it.type = 'lead';
        else if (idxCol >= 0 && (idxNum[nr] || (idxNum[nr + 1] && !cell[nr].some(function (z, i) { return i >= band.c0 && i <= band.c1 && z; })))) it.type = 'lead';
      });

      /* ---- pass 2: walk top to bottom keeping the active header for each column ---- */
      var st = {};
      nameCols.forEach(function (cc) { st[cc] = { primary: null, role: null, bottom: -9, namesSince: false }; });
      var hdrBlock = new Map(), leads = [];
      function getBlock(key, title, row) {
        var b = blocks.find(function (z) { return z.key === key; });
        if (!b) { b = { key: key, sheet: sheetDisp, sheetIdx: sheetIdx, band: bandIdx, row: row, title: title, subs: [], leads: [], n: 0 }; blocks.push(b); }
        return b;
      }
      function ungrouped() { return getBlock(sheetIdx + '|' + bandIdx + '|ungrouped', '(no header found above these names)', -1); }
      function addEntry(it, block, role, kind) {
        var nmv = it.nm, tag = nmv.tags.slice();
        var k = sheetIdx + '|' + norm(block.title) + '|' + norm(nmv.base);
        counters[k] = (counters[k] || 0) + 1;
        var paper = '', tables = '';
        if (stationCol) {
          if (idxNum[it.r0]) paper = 'ST ' + idxNum[it.r0];
          else if (rowLabel[it.r0]) paper = rowLabel[it.r0];
          /* the tables column: right of the number column first (left of it can be a title or margin), never empty */
          var tcand = bc.filter(function (z) { return z !== idxCol && nameCols.indexOf(z) < 0 && cell.some(function (rw) { return rw[z]; }); });
          var tcol = tcand.filter(function (z) { return z > idxCol; })[0]; if (tcol === undefined) tcol = tcand[0];
          var tv = tcol !== undefined ? cell[it.r0][tcol] : null;
          if (!tv) { var te = null; for (var cc2 = band.c0; cc2 <= band.c1; cc2++) { var mm = ext(it.r0, cc2); if (mergeOf[it.r0 * cols + cc2] && cell[mm.r0][mm.c0] && nameCols.indexOf(cc2) < 0 && cc2 !== idxCol) te = cell[mm.r0][mm.c0]; } tv = te; }
          if (tv && !IDX_RE.test(tv.t) && tv.t !== paper) tables = tv.t;
        }
        /* the same person typed twice under one header at the same place (copy-paste slip) is one person;
           on a station sheet, two stations (ST 15 and PASTRY) are two jobs and both stay */
        var dk0 = block.key + '|' + norm(nmv.base) + '|' + paper;
        if (kind !== 'lead') {
          if (out.seenIn[dk0]) { counters[k]--; out.warnings.push('"' + nmv.base + '" is listed twice under "' + block.title + '" (' + sheetDisp + ' rows ' + out.seenIn[dk0] + ' and ' + (it.r0 + 1) + '); counted once.'); return; }
          out.seenIn[dk0] = it.r0 + 1;
        }
        entries.push({
          id: k + '|' + counters[k], name: nmv.base, tags: tag, hours: nmv.hours, note: nmv.note,
          blockKey: block.key, role: role ? role.text : '', roleNote: role ? role.note : '', lead: kind === 'lead',
          paper: paper, tables: tables, review: it.review || '', sheet: sheetDisp, row: it.r0 + 1, col: it.c0 + 1
        });
        block.n++;
      }

      function scopeOf(it) {
        var sc = nameCols.filter(function (z) { return z >= it.c0 && z <= it.c1; });
        if (sc.length && idxCol >= 0 && it.c0 <= idxCol && sc.length < nameCols.length) {
          nameCols.forEach(function (nc) {
            if (sc.indexOf(nc) >= 0) return;
            var claimed = items.some(function (o) { return o !== it && o.type === 'header' && o.r0 <= it.r1 && o.r1 >= it.r0 && o.c0 <= nc && o.c1 >= nc; });
            if (!claimed && !cell[it.r0][nc]) sc.push(nc);
          });
        }
        if (!sc.length) {
          /* a header typed in one cell (not merged across the name columns) on an otherwise empty row
             still heads the names below it */
          var alone = true;
          for (var cc3 = band.c0; cc3 <= band.c1; cc3++) if (cc3 < it.c0 || cc3 > it.c1) { var e3 = ext(it.r0, cc3); if (cell[e3.r0][e3.c0]) { alone = false; break; } }
          if (alone && (timeOutside(it.text) || HEADER_KW.test(it.text))) sc = nameCols.filter(function (nc) { return nc > it.c1; });
        }
        return sc;
      }

      var byRow = {};
      items.forEach(function (it) { (byRow[it.r0] = byRow[it.r0] || []).push(it); });
      for (r = 0; r < rows; r++) {
        var rowItems = (byRow[r] || []).sort(function (a, b) { return a.c0 - b.c0; });
        for (var ii = 0; ii < rowItems.length; ii++) {
          var it2 = rowItems[ii];
          if (it2.type === 'pagelead') { if (meta.leads.indexOf(it2.nm.base) < 0) meta.leads.push(it2.nm.base); continue; }
          if (it2.type === 'header') {
            out.headerTexts.push({ text: clean(it2.text), sheet: sheetDisp });
            var sc = scopeOf(it2), text2 = it2.text, bare = clean(stripParens(text2));
            var strong = timeOutside(text2), next = rowItems[ii + 1];
            if (!sc.length && !(strong && !stationCol && it2.c0 !== idxCol && next && next.type === 'name' && next.r0 === it2.r0)) continue;   /* row label (e.g. PASTRY / TOAST) */
            var ref = (sc.length ? st[sc[0]] : null) || { primary: null, namesSince: false, bottom: -9 };
            var isSub = ref.primary && !ref.namesSince && (it2.r0 - ref.bottom) <= 3 && !strong;
            var gapFree = next && next.type === 'name' && next.r0 === it2.r0 && next.c0 > it2.c1 && (function () {
              for (var gc = it2.c1 + 1; gc < next.c0; gc++) if (cell[it2.r0][gc]) return false; return true; })();
            if (!isSub && it2.r0 === it2.r1 && gapFree && (strong || HEADER_KW.test(text2) || it2.c0 === it2.c1)) {
              /* shift label on the left of the name, e.g. "Buffet WFM @ 05:30 TILL 11:30 | Doe Jane Ann (HC)".
                 Names on the rows right below with no label of their own belong to the same shift. */
              var pb = getBlock(sheetIdx + '|' + bandIdx + '|' + it2.r0 + '|' + it2.c0, clean(text2), it2.r0);
              hdrBlock.set(it2, pb.key);
              for (var q = ii + 1; q < rowItems.length; q++) {
                var nx = rowItems[q]; if (nx.type !== 'name') break;
                addEntry(nx, pb, null, 'name'); nx.type = 'done';
                if (nx.nm2) addEntry({ nm: nx.nm2, r0: nx.r0, c0: nx.c0 }, pb, null, 'name');
                var nc0 = st[nx.c0] ? nx.c0 : (nameCols.filter(function (z) { return z >= nx.c0 && z <= nx.c1; })[0]);
                if (nc0 !== undefined) st[nc0] = { primary: pb, role: null, bottom: it2.r1, namesSince: true };
              }
              st[it2.c0] = { primary: pb, role: null, bottom: it2.r1, namesSince: true };
              continue;
            }
            if (isSub) {
              var words = bare.split(' ').filter(Boolean).length;
              if (words <= 5 && !/\d/.test(bare)) {
                var rn = (text2.match(/\(([^)]*)\)/) || [])[1] || '';
                sc.forEach(function (z) { st[z].role = { text: bare, note: clean(rn) }; });
              } else { ref.primary.subs.push(clean(text2)); }
              sc.forEach(function (z) { st[z].bottom = it2.r1; });
              hdrBlock.set(it2, ref.primary.key);
            } else {
              /* a header that is only hours ("10:30 AM - 12:00 PM") under a duty name with no names in between
                 ("SHORESIDE WATER STATION") is that duty at those hours */
              var title2 = clean(text2);
              if (ref.primary && !ref.namesSince && (it2.r0 - ref.bottom) <= 3 && ref.primary.n === 0 && !TIME_RE.test(ref.primary.title)
                  && !/[A-Za-z]{3}/.test(title2.replace(/\b(am|pm|a\.m\.|p\.m\.|till|until|to|from|and|hrs?)\b/gi, ''))) title2 = ref.primary.title + ' ' + title2;
              var blk = getBlock(sheetIdx + '|' + bandIdx + '|' + it2.r0 + '|' + sc.join(','), title2, it2.r0);
              /* a shift header right under a bigger header with no names in between belongs to it too:
                 "TEA TIME HC 06:30 TILL 11:00" over "WAITERS 15:00 - 16:00" means both duties */
              if (ref.primary && ref.primary !== blk && !ref.namesSince && (it2.r0 - ref.bottom) <= 3 && ref.primary.n === 0 && TIME_RE.test(ref.primary.title) && norm(ref.primary.title) !== norm(blk.title) && blk.subs.indexOf(ref.primary.title) < 0) { blk.subs.push(ref.primary.title); blk.parentTitle = ref.primary.title; }
              sc.forEach(function (z) { st[z] = { primary: blk, role: null, bottom: it2.r1, namesSince: false }; });
              hdrBlock.set(it2, blk.key);
            }
            continue;
          }
          if (it2.type === 'lead' && !it2.dark && st[it2.c0] && st[it2.c0].primary && st[it2.c0].namesSince) it2.type = 'name';   /* a name under a list that has already started is crew, even without a number */
          if (it2.type === 'lead') {
            var cs = st[it2.c0];
            leads.push({ it: it2, cur: cs && cs.primary ? cs.primary.key : null, bind: (function () {
              var h = hdrAt[(it2.r1 + 1) * cols + it2.c0] || hdrAt[(it2.r1 + 2) * cols + it2.c0] || hdrAt[(it2.r1 + 3) * cols + it2.c0];
              return h || null; })() });
            continue;
          }
          if (it2.type === 'name') {
            var ncol = st[it2.c0] ? it2.c0 : (nameCols.filter(function (z) { return z >= it2.c0 && z <= it2.c1; })[0]);
            if (ncol === undefined) ncol = it2.c0;
            var s1 = st[ncol];
            if (!s1) { s1 = st[ncol] = { primary: null, role: null, bottom: -9, namesSince: false }; }
            var blk2 = s1.primary || ungrouped();
            if (!s1.primary) out.warnings.push('"' + it2.nm.base + '" (' + sheetDisp + ' row ' + (it2.r0 + 1) + ') has no header above it.');
            s1.namesSince = true;
            addEntry(it2, blk2, s1.role, 'name');
            if (it2.nm2) addEntry({ nm: it2.nm2, r0: it2.r0, c0: it2.c0, review: it2.review }, blk2, s1.role, 'name');
          }
        }
      }
      /* leads: attach to the header right below them (or the block they sit in) */
      leads.forEach(function (L) {
        var key = L.bind && hdrBlock.get(L.bind) ? hdrBlock.get(L.bind) : L.cur;
        var b = key ? blocks.find(function (z) { return z.key === key; }) : ungrouped();
        if (b.leads.indexOf(L.it.nm.base) < 0) b.leads.push(L.it.nm.base);
        addEntry(L.it, b, null, 'lead'); b.n--;
      });
    });

    if (meta.title && !out.meta.title) out.meta.title = meta.title;
    meta.dates.forEach(function (d) { out.meta.dates.push({ sheet: clean(sheetName), date: d }); });
    if (meta.sea && !out.meta.sea) out.meta.sea = meta.sea;
    if (meta.port && !out.meta.port) out.meta.port = meta.port;
    meta.leads.forEach(function (n) { if (out.meta.leads.indexOf(n) < 0) out.meta.leads.push(n); });
  }

  /* ---- formulas: never trust the result Excel stored in the file.
     A cell like =C40 is given the current value of C40 (a file saved without recalculating keeps old names).
     A link to another workbook ('[1]DR SEADAY 7 OCT'!C40) shows that other file's old content: when the column
     copies a column of this sheet (G = C), this sheet's cell is used instead; otherwise it is reported. */
  var REF_LOCAL = /^\$?([A-Z]{1,3})\$?(\d+)$/;
  var REF_SHEET = /^(?:'((?:[^']|'')+)'|([A-Za-z0-9_.]+))!\$?([A-Z]{1,3})\$?(\d+)$/;
  function resolveFormulas(XLSX, wb, out) {
    var resolved = {};
    function sheetOf(n) { return wb.Sheets[n]; }
    function get(sn, addr, depth) {
      var key = sn + '!' + addr;
      if (key in resolved) return resolved[key];
      var ws = sheetOf(sn), c = ws && ws[addr];
      resolved[key] = c || null;          /* guards loops */
      if (!c || !c.f || depth > 12) return c || null;
      var f = String(c.f).trim(), m, t = undefined;
      if ((m = f.match(REF_LOCAL))) t = get(sn, m[1] + m[2], depth + 1);
      else if ((m = f.match(REF_SHEET))) {
        var other = (m[1] || m[2]).replace(/''/g, "'");
        if (/^\[\d+\]/.test(other)) return c;        /* another workbook: handled below */
        if (!sheetOf(other)) return c;
        t = get(other, m[3] + m[4], depth + 1);
      } else return c;                                 /* other formulas (functions, joins): keep Excel's result */
      var nc = { f: c.f, s: c.s };
      if (t && t.v !== undefined && t.v !== null && t.v !== '') { nc.t = t.t; nc.v = t.v; if (t.w !== undefined) nc.w = t.w; }
      else { nc.t = 'z'; }
      var oldTxt = c.v === undefined || c.v === null ? '' : String(c.w !== undefined ? c.w : c.v), newTxt = nc.v === undefined ? '' : String(nc.w !== undefined ? nc.w : nc.v);
      if (oldTxt !== newTxt && !(oldTxt === '0' && newTxt === '') && /[A-Za-z]{2}/.test(oldTxt + newTxt)) out.stale.push(clean(sn) + ' ' + addr + ': file still showed "' + oldTxt + '", now "' + (newTxt || 'empty') + '" (Excel had not recalculated)');
      resolved[key] = nc; ws[addr] = nc;
      return nc;
    }
    wb.SheetNames.forEach(function (sn) {
      var ws = wb.Sheets[sn]; if (!ws) return;
      var addrs = Object.keys(ws).filter(function (k) { return k[0] !== '!' && ws[k] && ws[k].f; });
      addrs.forEach(function (a) { get(sn, a, 0); });
      /* links to other workbooks */
      var colMap = {};
      addrs.forEach(function (a) {
        var c = ws[a]; if (!c || !c.f) return; var m = String(c.f).trim().match(REF_LOCAL); if (!m) return;
        var col = a.replace(/\d+$/, ''), row = +a.replace(/^[A-Z]+/, '');
        if (+m[2] !== row) return;
        var k = col + '>' + m[1]; colMap[k] = (colMap[k] || 0) + 1;
      });
      addrs.forEach(function (a) {
        var c = ws[a]; if (!c || !c.f) return; var m = String(c.f).trim().match(REF_SHEET); if (!m) return;
        var other = (m[1] || m[2]).replace(/''/g, "'"); if (!/^\[\d+\]/.test(other)) return;
        var cached = c.v === undefined || c.v === null ? '' : String(c.w !== undefined ? c.w : c.v);
        if (!splitName(clean(cached)) && !/[A-Za-z]{3}/.test(cached)) return;   /* titles and numbers: leave alone */
        var col = a.replace(/\d+$/, ''), row = +a.replace(/^[A-Z]+/, ''), from = other.replace(/^\[\d+\]/, '');
        if (+m[4] === row && (colMap[col + '>' + m[3]] || 0) >= 3) {
          var t = get(sn, m[3] + m[4], 0), nc = { f: c.f, s: c.s };
          if (t && t.v !== undefined && t.v !== null && t.v !== '') { nc.t = t.t; nc.v = t.v; if (t.w !== undefined) nc.w = t.w; } else nc.t = 'z';
          ws[a] = nc;
          var nv = nc.v === undefined ? 'empty' : String(nc.v);
          out.warnings.push(clean(sn) + ' ' + a + ' is linked to another file ("' + from + '"), which can hold an old day. Used ' + m[3] + m[4] + ' on this sheet instead: "' + nv + '"' + (nv !== cached ? ' (the link showed "' + cached + '")' : '') + '.');
        } else if (splitName(clean(cached))) {
          out.warnings.push(clean(sn) + ' ' + a + ': "' + cached + '" comes from a link to another file ("' + from + '") and may be out of date.');
        }
      });
    });
  }
  /* rows and columns hidden in Excel are not printed, so they are not read either */
  function dropHidden(XLSX, wb, out) {
    wb.SheetNames.forEach(function (sn) {
      var ws = wb.Sheets[sn]; if (!ws) return;
      var hr = {}, hc = {}, n = 0;
      (ws['!rows'] || []).forEach(function (r, i) { if (r && r.hidden) hr[i] = 1; });
      (ws['!cols'] || []).forEach(function (c, i) { if (c && c.hidden) hc[i] = 1; });
      if (!Object.keys(hr).length && !Object.keys(hc).length) return;
      Object.keys(ws).forEach(function (k) { if (k[0] === '!') return; var a = XLSX.utils.decode_cell(k); if (hr[a.r] || hc[a.c]) { delete ws[k]; n++; } });
      if (ws['!merges']) ws['!merges'] = ws['!merges'].filter(function (m) { return !(hr[m.s.r] && hr[m.e.r]) && !(hc[m.s.c] && hc[m.e.c]); });
      if (n) out.warnings.push(clean(sn) + ': hidden rows/columns skipped (' + n + ' cells).');
    });
  }
  /* names crossed out in Excel (strikethrough) mean "not working today". The reader does not give the
     font of a cell, so it is looked up in the sheet's own file (only .xlsx files opened with bookFiles). */
  function struckCells(XLSX, wb) {
    var out = {};
    try {
      var fonts = (wb.Styles && wb.Styles.Fonts) || [], xf = (wb.Styles && wb.Styles.CellXf) || [];
      var strikeXf = {};
      xf.forEach(function (x, i) { var f = fonts[x.fontId]; if (f && f.strike) strikeXf[i] = 1; });
      if (!Object.keys(strikeXf).length || !wb.files || !wb.Directory || !wb.Directory.sheets) return out;
      wb.SheetNames.forEach(function (sn, i) {
        var path = (wb.Directory.sheets[i] || '').replace(/^\//, ''), f = wb.files[path] || wb.files['/' + path];
        if (!f) return;
        var data = f.content || f._data || f;
        var xml = typeof data === 'string' ? data : (typeof TextDecoder !== 'undefined' ? new TextDecoder().decode(data) : Buffer.from(data).toString('utf8'));
        var re = /<c\b[^>]*?\br="([A-Z]+\d+)"[^>]*?\bs="(\d+)"/g, m;
        while ((m = re.exec(xml))) if (strikeXf[m[2]]) (out[sn] = out[sn] || {})[m[1]] = 1;
      });
    } catch (e) { /* no font information: nothing is treated as crossed out */ }
    return out;
  }
  function dropStruck(XLSX, wb, out) {
    var s = struckCells(XLSX, wb), names = [];
    Object.keys(s).forEach(function (sn) {
      var ws = wb.Sheets[sn];
      Object.keys(s[sn]).forEach(function (a) {
        var c = ws[a]; if (!c || typeof c.v !== 'string' || !splitName(c.v)) return;
        names.push(clean(c.v) + ' (' + clean(sn) + ' ' + a + ')'); delete ws[a];
      });
    });
    if (names.length) out.warnings.push('Crossed-out names not read: ' + names.slice(0, 8).join(', ') + (names.length > 8 ? ', …' : '') + '.');
  }
  function parseWorkbook(XLSX, wb, opts) {
    opts = opts || {};
    var out = { meta: { title: '', date: null, sea: '', leads: [], dates: [] }, blocks: [], entries: [], warnings: [], sheets: [], hiddenSheets: [] };
    var info = (wb.Workbook && wb.Workbook.Sheets) || [];
    out.stale = []; out.seenIn = {}; out.headerTexts = [];
    resolveFormulas(XLSX, wb, out);
    dropHidden(XLSX, wb, out);
    dropStruck(XLSX, wb, out);
    if (out.stale.length) out.warnings.unshift(out.stale.length + ' cell' + (out.stale.length > 1 ? 's' : '') + ' showed old values because Excel had not recalculated the file; the current values were used. ' + out.stale.slice(0, 6).join('; ') + (out.stale.length > 6 ? '; …' : ''));
    wb.SheetNames.forEach(function (n, i) {
      if (info[i] && info[i].Hidden) { out.hiddenSheets.push(clean(n)); return; }   /* hidden sheets (old days kept in the file) are not read */
      out.sheets.push(clean(n)); parseSheet(XLSX, wb.Sheets[n], n, i, out);
    });
    /* An old day's sheet left visible in the workbook ("dec 5" next to "dec 6", "dec 5 wfm" next to "dec 6 wfm")
       is not read: when two sheets have the same name apart from the date, only the newest one counts. */
    (function () {
      var MONS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec';
      function nameDay(n) {
        var m = n.match(new RegExp('\\b(' + MONS + ')[a-z]*\\.?\\s*-?\\s*(\\d{1,2})\\b', 'i')) || n.match(new RegExp('\\b(\\d{1,2})\\s*-?\\s*(' + MONS + ')', 'i'));
        if (!m) return null;
        var mon = isNaN(+m[1]) ? m[1] : m[2], day = isNaN(+m[1]) ? +m[2] : +m[1];
        return MON[mon.toLowerCase().slice(0, mon.toLowerCase() === 'sept' ? 4 : 3)] * 100 + day;
      }
      function nameKey(n) { return clean(n).toLowerCase().replace(new RegExp('\\b(' + MONS + ')[a-z]*\\.?', 'gi'), ' ').replace(/\d+/g, ' ').replace(/[^a-z]+/g, ' ').trim(); }
      var dayOf = {};
      out.meta.dates.forEach(function (x) { var d = new Date(x.date), k = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); if (!dayOf[x.sheet] || k > dayOf[x.sheet]) dayOf[x.sheet] = k; });
      var groups = {};
      out.sheets.forEach(function (s) {
        var nd = nameDay(s), d = nd !== null ? nd : (dayOf[s] ? dayOf[s] % 10000 : null);
        if (d === null) return;
        (groups[nameKey(s)] = groups[nameKey(s)] || []).push({ s: s, d: d, y: dayOf[s] ? Math.floor(dayOf[s] / 10000) : 0 });
      });
      var drop = {};
      Object.keys(groups).forEach(function (k) {
        var g = groups[k]; if (g.length < 2) return;
        /* December next to January: the January sheet is the newer one */
        var hasDec = g.some(function (x) { return x.d >= 1200; }), hasJan = g.some(function (x) { return x.d < 200; });
        var v = function (x) { return (x.y || 0) * 10000 + (hasDec && hasJan && x.d < 200 ? x.d + 1300 : x.d); };
        var best = g.reduce(function (a, b) { return v(b) > v(a) ? b : a; });
        g.forEach(function (x) { if (x !== best && v(x) < v(best)) drop[x.s] = 1; });
      });
      var dropped = Object.keys(drop);
      if (!dropped.length) return;
      out.entries = out.entries.filter(function (e) { return !drop[e.sheet]; });
      out.blocks = out.blocks.filter(function (b) { return !drop[b.sheet]; });
      out.meta.dates = out.meta.dates.filter(function (x) { return !drop[x.sheet]; });
      out.warnings = out.warnings.filter(function (w) { return !dropped.some(function (s) { return w.indexOf('(' + s + ' row') >= 0; }); });
      var st0 = (out.stale || []).filter(function (s) { return !dropped.some(function (d) { return s.indexOf(d + ' ') === 0; }); });
      out.warnings = out.warnings.filter(function (w) { return w.indexOf('showed old values because Excel') < 0; });
      if (st0.length) out.warnings.unshift(st0.length + ' cell' + (st0.length > 1 ? 's' : '') + ' showed old values because Excel had not recalculated the file; the current values were used. ' + st0.slice(0, 6).join('; ') + (st0.length > 6 ? '; …' : ''));
      out.stale = st0;
      out.oldSheets = dropped;
      out.sheets = out.sheets.filter(function (s) { return !drop[s]; });
      out.warnings.push('Older day sheets not read: ' + dropped.join(', ') + '.');
    })();
    /* the schedule date: the latest date written at the top of any sheet; say so when the sheets disagree */
    function dk(d) { d = new Date(d); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
    var seen = {};
    out.meta.dates.forEach(function (x) { var k = dk(x.date); (seen[k] = seen[k] || { date: x.date, sheets: [] }).sheets.indexOf(x.sheet) < 0 && seen[k].sheets.push(x.sheet); });
    var keys = Object.keys(seen).map(Number).sort(function (a, b) { return b - a; });
    if (keys.length) out.meta.date = seen[keys[0]].date;
    if (keys.length > 1) {
      var f = function (d) { return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
      out.meta.dateConflict = keys.map(function (k) { return f(seen[k].date) + ' (' + seen[k].sheets.join(', ') + ')'; }).join(' vs ');
      out.warnings.unshift('The sheets show different dates: ' + out.meta.dateConflict + '. Using the latest, ' + f(seen[keys[0]].date) + '.');
    }
    if (out.hiddenSheets.length) out.warnings.push('Hidden sheets not read: ' + out.hiddenSheets.join(', ') + '.');
    /* a service whose crew already have their stations and table numbers on the schedule ("Breakfast Service
       Bordeaux": ST # 1, 2, 3 … with tables 3 - 4 - 5 - 6 - 7 in the next column) is run in another dining room:
       it is not read */
    var TABLES = /^\d{1,3}(\s*[-–,\/]+\s*\d{1,3}){1,}\s*[-–]?\s*$/;
    var stationed = {};
    out.blocks.forEach(function (b) {
      var es = out.entries.filter(function (e) { return e.blockKey === b.key && !e.lead; });
      var withTables = es.filter(function (e) { return /^ST\b/.test(e.paper) && TABLES.test(String(e.tables || '').replace(/\s+/g, ' ')); }).length;
      if (withTables >= 3 && withTables >= 0.4 * es.length) stationed[b.key] = es.length;
    });
    /* the other dining room's name is in that header ("Breakfast Service Bordeaux 06:30 AM"): any other duty
       that names it ("REPORT @ 10:00 AM in Bordeaux") is that room's too */
    var rooms = {};
    Object.keys(stationed).forEach(function (k) {
      var b = out.blocks.find(function (z) { return z.key === k; });
      stripParens(b.title).replace(TIME_RE, ' ').split(/[^A-Za-zÀ-ÿ']+/).forEach(function (w) {
        if (w.length >= 4 && !/^(breakfast|lunch|dinner|brunch|service|services|from|till|until|only|station|stations|crew|team|duty|shift|main|dining|room|restaurant)$/i.test(w)) rooms[w.toLowerCase()] = w;
      });
    });
    var roomNames = Object.keys(rooms), roomRe = null;
    if (roomNames.length) {
      roomRe = new RegExp('\\b(' + roomNames.join('|') + ')\\b', 'i');
      out.blocks.forEach(function (b) {
        if (stationed[b.key] || !roomRe.test(b.title)) return;
        /* "TEA TIME HC … 07:00 TILL 11:30 / TEA TIME in Bordeaux @ 14:30": the first duty is not in that room, so the group stays */
        var parts = b.title.split(/\s\/\s|\s&\s|\)\s*&\s*\(/);
        if (parts.length > 1 && parts.some(function (x) { return !roomRe.test(x) && TIME_RE.test(x); })) return;
        stationed[b.key] = out.entries.filter(function (e) { return e.blockKey === b.key && !e.lead; }).length;
      });
    }
    /* the other half of the other room's sheet (no stations: "HC Service from 11:30 TILL 1:30", "BellBox Support",
       "Alcohol Collection", "Report to Officer's Mess" ...) is crew lent to us: it is read. Only groups with stations
       assigned, or that name the other room, belong to that room. */
    var sheetSkip = {}, tableSheets = {};
    Object.keys(stationed).forEach(function (k) {
      var b = out.blocks.find(function (z) { return z.key === k; });
      var es = out.entries.filter(function (e) { return e.blockKey === k && !e.lead; });
      if (b && es.some(function (e) { return /^ST\b/.test(e.paper); })) tableSheets[b.sheet] = (b.title.match(roomRe || /$^/) || [''])[0] || 'other dining room';
    });
    /* on that sheet, a group without hours of its own ("FRESCOBALDI SALES OFF ONLY.", notes such as "OBE OFF")
       is that room's own business: only duties with a time range are crew lent to us */
    var RANGE = /\d{1,2}\s*[:.]?\s*\d{0,2}\s*(?:am|pm)?\s*(?:-|–|till|to|until)\s*\d{1,2}\s*[:.]?\s*\d{0,2}/i;
    Object.keys(tableSheets).forEach(function (sh) {
      var elsewhere = out.entries.some(function (e) { return !e.lead && e.sheet !== sh && !stationed[e.blockKey] && !tableSheets[e.sheet]; });
      if (!elsewhere) return;
      out.blocks.forEach(function (b) {
        if (b.sheet !== sh || (b.key in stationed) || RANGE.test(b.title)) return;
        stationed[b.key] = out.entries.filter(function (e) { return e.blockKey === b.key && !e.lead; }).length; sheetSkip[b.key] = sh;
      });
    });
    /* the manager can choose to read the other dining room as well */
    if (opts.allRooms && Object.keys(stationed).length) { out.otherRoomsRead = Object.keys(stationed).length; stationed = {}; }
    var skippedKeys = Object.keys(stationed).filter(function (k) { return stationed[k] || sheetSkip[k]; });
    if (skippedKeys.length) {
      out.skippedServices = skippedKeys.map(function (k) { var b = out.blocks.find(function (z) { return z.key === k; }); var own = out.entries.some(function (e) { return e.blockKey === k && /^ST\b/.test(e.paper); }); var rm = (b.title.match(roomRe || /$^/) || [''])[0]; return { title: b.title, sheet: b.sheet, crew: stationed[k], stations: own, room: rm }; });
      out.entries = out.entries.filter(function (e) { return !(e.blockKey in stationed); });
      out.blocks = out.blocks.filter(function (b) { return !(b.key in stationed); });
      out.warnings = out.warnings.filter(function (w) { return !out.skippedServices.some(function (x) { return w.indexOf('under "' + x.title + '"') >= 0; }); });
      var bySheet = {};
      out.skippedServices = out.skippedServices.filter(function (x, i) {
        var k = skippedKeys[i]; if (!sheetSkip[k]) return true;
        var g = bySheet[sheetSkip[k]] = bySheet[sheetSkip[k]] || { groups: 0, crew: 0 }; g.groups++; g.crew += x.crew; return false;
      });
      Object.keys(bySheet).forEach(function (sh) { if (bySheet[sh].crew) out.warnings.push('Not read on sheet "' + sh + '": ' + bySheet[sh].groups + ' groups without hours of their own (' + bySheet[sh].crew + ' crew), kept with the ' + tableSheets[sh] + '. Its duties with hours are read.'); });
      out.skippedServices.forEach(function (x) { out.warnings.push('Not read: "' + x.title + '" (' + x.sheet + ', ' + x.crew + ' crew) ' + (x.stations ? 'already has stations assigned on the schedule, so it belongs to another dining room.' : 'names the other dining room (' + x.room + ').')); });
    }
    /* a role heading under a shift heading: "TEA TIME HC ON DUTY @ 06:30 TILL 11:00" over "WAITERS 15:00 - 16:00
       (WFM BUFFET)" and "JR.WAITERS 15:30 - 16:30 (WFM BUFFET)". The crew are the tea time crew; the headings
       below say who is a waiter and add their afternoon duty. One group under the shift heading, the role and
       the extra duty on each person. (Shift variants such as "LUNCH W.F.M ..." under "WFM SERVICE ..." stay apart.) */
    (function () {
      var ROLE = /^\s*(jr\.?\s*|junior\s*|asst\.?\s*|assistant\s*)?(waiters?|waitress(es)?|bussers?|captains?|stewards?)\b/i;
      var groups = {};
      out.blocks.forEach(function (b) {
        if (!b.parentTitle || !ROLE.test(b.title)) return;
        var k = b.sheet + '|' + norm(b.parentTitle) + '|' + b.row;
        (groups[k] = groups[k] || []).push(b);
      });
      Object.keys(groups).forEach(function (k) {
        var bs = groups[k], target = bs[0], parent = target.parentTitle, extra = [];
        bs.forEach(function (b) {
          var m = ROLE.exec(b.title), jr = m[1] && /jr|junior/i.test(m[1]);
          var role = (jr ? 'Jr. ' : (m[1] && /asst|assistant/i.test(m[1]) ? 'Asst. ' : '')) + m[2].toLowerCase().replace(/(ss)es$/, '$1').replace(/([^s])s$/, '$1').replace(/^./, function (c) { return c.toUpperCase(); });
          var duty = clean(b.title.replace(ROLE, '')).replace(/^[\s:-]+/, '');
          extra.push('Also: ' + clean(b.title));
          out.entries.forEach(function (e) {
            if (e.blockKey !== b.key) return;
            if (!e.role) e.role = role;
            if (duty) { e.also = duty; e.note = e.note ? e.note + ' · ' + duty : duty; }
            e.blockKey = target.key;
          });
        });
        target.title = parent;
        target.subs = (target.subs || []).filter(function (s) { return norm(s) !== norm(parent); }).concat(extra);
        var gone = {}; bs.slice(1).forEach(function (b) { gone[b.key] = 1; });
        out.blocks = out.blocks.filter(function (b) { return !gone[b.key]; });
      });
    })();
    /* a copy of the names far to the right of the page (past three or more empty columns: someone's working
       copy, off the printout) is not more crew: without this, a section heading such as "WFM SERVICE ON DUTY
       11:00 - 16:00" collects the copy and mixes two shifts into one group */
    (function () {
      function nk(n) { return String(n).toLowerCase().replace(/[^a-zà-ÿ ]+/g, ' ').split(' ').filter(Boolean).sort().join(' '); }
      var sheets = {}; out.entries.forEach(function (e) { if (e.col != null) (sheets[e.sheet] = sheets[e.sheet] || []).push(e); });
      Object.keys(sheets).forEach(function (sh) {
        var es = sheets[sh], used = {};
        es.forEach(function (e) { used[e.col] = 1; });
        var cols = Object.keys(used).map(Number).sort(function (a, b) { return a - b; }), cut = null;
        for (var i = 1; i < cols.length; i++) if (cols[i] - cols[i - 1] - 1 >= 3) { cut = cols[i]; break; }
        if (cut == null) return;
        var inside = {}, far = es.filter(function (e) { return e.col >= cut; });
        es.forEach(function (e) { if (e.col < cut) inside[nk(e.name)] = 1; });
        var dup = far.filter(function (e) { return inside[nk(e.name)]; });
        if (!far.length || dup.length < 0.8 * far.length) return;
        var drop = {}; far.forEach(function (e) { drop[e.id] = 1; });
        out.entries = out.entries.filter(function (e) { return !drop[e.id]; });
        out.blocks = out.blocks.filter(function (b) { return b.sheet !== sh || out.entries.some(function (e) { return e.blockKey === b.key && !e.lead; }) || !out.entries.some(function (e) { return e.blockKey === b.key; }) && !far.some(function (e) { return e.blockKey === b.key; }); });
        out.entries = out.entries.filter(function (e) { return out.blocks.some(function (b) { return b.key === e.blockKey; }) || /ungrouped/.test(e.blockKey); });
        var L = function (c) { var s = ''; while (c > 0) { var m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = (c - m - 1) / 26; } return s; };
        out.warnings.push('Not read: ' + far.length + ' names in column ' + L(cut) + ' and further right on "' + sh + '": a copy of crew already listed on the page.');
      });
    })();
    /* the same crew listed a second time under a duty with no hours of its own ("BBX Pantry Cleaning 1/2 hour
       Check off with BBOX manager" under the breakfast crew) is a side duty, not another shift: they stay in
       their own group, and that group is told about the duty */
    (function () {
      function nk(n) { return String(n).toLowerCase().replace(/[^a-zà-ÿ ]+/g, ' ').split(' ').filter(Boolean).sort().join(' '); }
      out.blocks.slice().forEach(function (b) {
        /* the list's own heading: the group's title, or a heading under it with no hours ("DRO OFFICE @ 07:30"
           with nobody under it, then "BBX Pantry Cleaning ..." over the list) */
        var listTitle = b.title;
        if (TIME_RE.test(stripParens(b.title)) || TIME_RE.test(b.title)) {
          /* a range of hours ("11:00 TILL 14:15") is a shift of its own: only a bare start time can be a note */
          if (/\d{1,2}\s*[:.]\s*\d{2}\s*(?:am|pm)?\s*(?:-|–|till|to|until)\s*\d/i.test(b.title)) return;
          var sub = (b.subs || []).filter(function (s) { return !/^Also:/.test(s) && !TIME_RE.test(s) && /[A-Za-z]{4}/.test(s); })[0];
          if (!sub) return;
          listTitle = sub;
        }
        var es = out.entries.filter(function (e) { return e.blockKey === b.key && !e.lead; });
        if (es.length < 4) return;
        var other = {}, owners = {};
        out.entries.forEach(function (e) { if (e.lead || e.blockKey === b.key || e.sheet !== b.sheet) return; var k = nk(e.name); other[k] = 1; (owners[k] = owners[k] || {})[e.blockKey] = 1; });
        var dup = es.filter(function (e) { return other[nk(e.name)]; });
        if (dup.length < 0.8 * es.length) return;
        var title = clean(stripParens(listTitle)) || clean(listTitle), told = {};
        dup.forEach(function (e) { Object.keys(owners[nk(e.name)]).forEach(function (bk) { told[bk] = 1; }); });
        Object.keys(told).forEach(function (bk) { var ob = out.blocks.find(function (z) { return z.key === bk; }); if (ob && ob.subs.indexOf('Also: ' + title) < 0 && ob.title.toLowerCase().indexOf(title.toLowerCase().slice(0, 18)) < 0) ob.subs.push('Also: ' + title); });
        var drop = {}; dup.forEach(function (e) { drop[e.id] = 1; });
        out.entries = out.entries.filter(function (e) { return !drop[e.id]; });
        var left = out.entries.some(function (e) { return e.blockKey === b.key && !e.lead; });
        if (!left) { out.entries = out.entries.filter(function (e) { return e.blockKey !== b.key; }); out.blocks = out.blocks.filter(function (z) { return z.key !== b.key; }); }
        out.warnings.push('"' + title + '" (' + b.sheet + ') lists ' + dup.length + ' crew who already have a shift: read as their side duty' + (left ? '' : '') + '.');
      });
    })();
    /* sea day or port day: picks the right hours from "(SEA DAY 09:00-15:00) (PORT DAY 06:00-12:00)" */
    var dayWord = (out.meta.sea || '') + ' ' + (out.meta.port || '');
    out.meta.dayKind = /\b(at sea|sea ?days?|cruising)\b/i.test(dayWord) ? 'sea' : /[A-Za-z]{3}/.test(dayWord) ? 'port' : '';
    /* a duty written without hours ("FRESCOBALDI SALES OFF ONLY.") takes the hours written for the same duty
       elsewhere in the file ("FRESCOBALDI SALES OFF ONLY. 06:30 TILL 9:30", "(BREAKFAST HC …) & (BBX Pantry Cleaning …)") */
    var oldS = out.oldSheets || [];
    var timed = out.headerTexts.filter(function (h) { return oldS.indexOf(h.sheet) < 0 && TIME_RE.test(h.text); });
    out.blocks.forEach(function (b) {
      var own = [b.title].concat(b.subs || []).join(' ');
      if (b.row < 0 || TIME_RE.test(own) || /break\s*-?\s*fast|\bb\/?fast\b|\blunch\b/i.test(own)) return;
      var key = norm(b.title); if (key.length < 10) return;
      var best = null;
      timed.forEach(function (h) { var hk = norm(h.text); if (hk !== key && hk.indexOf(key) >= 0 && (!best || h.text.length < best.text.length)) best = h; });
      if (best) b.timeFrom = best.text;
    });
    delete out.headerTexts; delete out.seenIn;
    out.blocks = out.blocks.filter(function (b) { return b.n > 0 || out.entries.some(function (e) { return e.blockKey === b.key; }); });
    out.blocks.forEach(function (b, i) { b.color = i % 10; delete b.n; });
    out.entries.forEach(function (e) { if (e.review) out.warnings.push('"' + e.name + '" ' + (e.review === 'single word' ? 'is a single word' : 'looks unusual') + ' - check it is a person (' + e.sheet + ' row ' + e.row + ').'); });
    return out;
  }

  var api = { parseWorkbook: parseWorkbook, splitName: splitName, clean: clean };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CrewParser = api;
})(typeof window !== 'undefined' ? window : this);
