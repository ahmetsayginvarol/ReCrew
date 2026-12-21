/* Times and dates for the Scheduler.
 * Every time is stored as minutes of the day (0..1439) in ship local time and shown as "13:30".
 * Header text on board is written many ways ("@ 5:30 TILL 11:30", "11:30 TILL 1:30", "12:00 AM - 2:30 PM");
 * the reader here turns all of them into [start, end] minute pairs.
 */
(function (root) {
  'use strict';

  var EARLIEST = 5 * 60;   /* no duty starts before 05:00, so a bare "1:30" can only mean 13:30 */

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmt(m) { m = ((Math.round(m) % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  function rangesText(rs) { return (rs || []).map(function (r) { return fmt(r[0]) + '-' + fmt(r[1]); }).join(' & '); }
  function total(rs) { return (rs || []).reduce(function (a, r) { return a + (r[1] - r[0]); }, 0); }
  function hoursText(m) { var h = Math.floor(m / 60), mm = m % 60; return h + 'h' + (mm ? pad(mm) : ''); }

  function clock(h, m, ap) {
    h = +h; m = +(m || 0);
    ap = (ap || '').toLowerCase().replace(/\./g, '');
    /* "12:00 AM" is left at 12:00 on purpose: on these schedules it means noon (there are no night duties) */
    if (ap === 'pm' && h < 12) h += 12;
    if (!ap && h * 60 + m < EARLIEST) h += 12;
    return h * 60 + m;
  }

  /* the part of a header that applies to this kind of day: "(SEA DAY 09:00-15:00) (PORT DAY 06:00-12:00)" */
  function forDay(text, kind) {
    var t = String(text || '');
    var kinds = (/\bsea\s*days?\b/i.test(t) ? 1 : 0) + (/\bport\s*days?\b/i.test(t) ? 1 : 0) + (/\bturn\s*-?\s*around\s*days?\b/i.test(t) ? 1 : 0);
    if (kinds < 2) return t;
    var re = /\b(sea|port|turn\s*-?\s*around)\s*days?\b([^()]*)/gi, m, got = {};
    while ((m = re.exec(t))) { var k = /^turn/i.test(m[1]) ? 'turn' : m[1].toLowerCase(); got[k] = (got[k] || '') + ' ' + m[2]; }
    /* a turnaround day is in port: the port day's hours, unless the header names turnaround days */
    var want = kind || 'sea';
    return got[want] || (want === 'turn' && got.port) || t;
  }

  var T = '(\\d{1,2})(?:\\s*[:.h]\\s*(\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?';
  var SEP = '\\s*(?:-|–|—|to|till|until)\\s*';
  var RANGE_RE = new RegExp('(?:^|[^\\d/])' + T + SEP + T + '(?![\\d/])', 'gi');
  var COMPACT_RE = /\b([01]\d|2[0-3])([0-5]\d)\s*(?:h|hrs?)?\s*(?:-|–|to|till|until)\s*([01]\d|2[0-3])([0-5]\d)\b/gi;

  /* all time ranges written in a text, for a sea or port day; [] when there are none */
  function parseRanges(text, kind) {
    var t = forDay(text, kind).replace(/\bnoon\b/gi, '12:00').replace(/\bmidday\b/gi, '12:00'), out = [], m;
    COMPACT_RE.lastIndex = 0;
    while ((m = COMPACT_RE.exec(t))) out.push([+m[1] * 60 + +m[2], +m[3] * 60 + +m[4]]);
    if (!out.length) {
      RANGE_RE.lastIndex = 0;
      while ((m = RANGE_RE.exec(t))) {
        /* a bare number on both sides ("1 - 2") is not a time; one side needs minutes or am/pm */
        if (m[2] === undefined && !m[3] && m[5] === undefined && !m[6]) continue;
        var apA = m[3] || (m[6] && !m[3] && +m[1] <= +m[4] ? m[6] : '');
        var a = clock(m[1], m[2], apA), b = clock(m[4], m[5], m[6]);
        if (b <= a && b < 720) b += 720;
        if (b > a && b <= 24 * 60) out.push([a, b]);
        RANGE_RE.lastIndex = m.index + m[0].length;
      }
    }
    out.sort(function (x, y) { return x[0] - y[0]; });
    return out;
  }
  /* header text without its times, so the same duty is recognised whatever hours it shows */
  function stripTimes(text) {
    var s = String(text || '')
      .replace(/\(\s*(sea|port|turn\s*-?\s*around)\s*days?[^)]*\)/gi, ' ')
      .replace(COMPACT_RE, ' ')
      .replace(new RegExp(T + SEP + T, 'gi'), ' ')
      .replace(/\b(from|at|till|until)\b\s*(?=[)&@]|$)/gi, ' ')
      .replace(/[@&]\s*(?=[)&@]|$)/g, ' ')
      .replace(/\(\s*\)/g, ' ');
    /* "(BREAKFAST HC ON DUTY @ 5:30 TILL 11:30)": the whole header was in brackets */
    if ((s.match(/\(/g) || []).length !== (s.match(/\)/g) || []).length) s = s.replace(/[()]/g, ' ');
    s = s.replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/^[\s&@,\-–]+|[\s&@,\-–]+$/g, '').trim();
    return /^\([^()]*\)$/.test(s) ? s.slice(1, -1).trim() : s;
  }

  /* ---- dates as ISO text (YYYY-MM-DD); day numbers count days since 1970 for window maths ---- */
  function dayNum(iso) { var p = String(iso).split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); }
  function isoOf(n) { var d = new Date(n * 86400000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function addDays(iso, n) { return isoOf(dayNum(iso) + n); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dateText(iso, withYear) {
    var n = dayNum(iso), d = new Date(n * 86400000);
    return WD[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MO[d.getUTCMonth()] + (withYear ? ' ' + d.getUTCFullYear() : '');
  }
  function isIso(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }

  /* a time typed as digits only: "6" 06:00, "11" 11:00, "930" 09:30, "1100" 11:00. Like on the schedules,
     no duty starts before 05:00, so "130" or "0130" is 13:30. Returns minutes, or null when it is no time. */
  function fromDigits(s) {
    var d = String(s == null ? '' : s).replace(/\D/g, '');
    if (!d || d.length > 4) return null;
    var h, m;
    if (d.length <= 2) { h = +d; m = 0; } else { h = +d.slice(0, d.length - 2); m = +d.slice(-2); }
    if (h > 23 || m > 59) return null;
    if (h * 60 + m < EARLIEST) h += 12;
    return h * 60 + m;
  }

  var api = { fromDigits: fromDigits, fmt: fmt, rangesText: rangesText, total: total, hoursText: hoursText, parseRanges: parseRanges, stripTimes: stripTimes, forDay: forDay,
    dayNum: dayNum, isoOf: isoOf, addDays: addDays, today: today, dateText: dateText, isIso: isIso, MONTHS: MO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.time = api; }
})(typeof window !== 'undefined' ? window : this);
