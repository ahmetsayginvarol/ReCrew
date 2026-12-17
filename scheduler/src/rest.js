/* MLC 2006, Standard A2.3: hours of rest.
 *  - at least 10 h of rest in ANY 24-hour period (a rolling window, not a calendar day)
 *  - at least 77 h of rest in ANY 7-day period
 *  - rest in a 24-hour period may be split into no more than two periods, one of them at least 6 h
 *  - the interval between consecutive periods of rest must not exceed 14 h
 * A gap shorter than `minRest` (a meal break) is not rest: it counts as work.
 *
 * Times are absolute minutes (day number * 1440 + minute of day), so windows cross midnight freely.
 * The checks only look inside the horizon [from, to): what lies outside it is unknown, not rest.
 * This is a planning pre-check. The ship's official hours-of-rest system stays the record.
 */
(function (root) {
  'use strict';

  var DEFAULTS = { minRest: 60, daily: 600, weekly: 4620, longPart: 360, maxWork: 840, day: 1440, week: 10080 };

  function opts(o) { var r = {}; Object.keys(DEFAULTS).forEach(function (k) { r[k] = o && o[k] != null ? o[k] : DEFAULTS[k]; }); return r; }

  /* work as merged blocks; short breaks are folded into the work around them */
  function workBlocks(intervals, minRest) {
    var s = intervals.filter(function (x) { return x[1] > x[0]; }).map(function (x) { return [x[0], x[1]]; }).sort(function (a, b) { return a[0] - b[0]; });
    var out = [];
    s.forEach(function (x) {
      var last = out[out.length - 1];
      if (last && x[0] - last[1] < minRest) last[1] = Math.max(last[1], x[1]);
      else out.push(x);
    });
    return out;
  }
  function restPeriods(blocks, from, to) {
    var out = [], t = from;
    blocks.forEach(function (b) {
      var a = Math.max(b[0], from), z = Math.min(b[1], to);
      if (z <= from || a >= to) return;
      if (a > t) out.push([t, a]);
      t = Math.max(t, z);
    });
    if (to > t) out.push([t, to]);
    return out;
  }

  /* rest in the window [t, t+len) */
  function windowRest(rest, t, len) {
    var e = t + len, tot = 0;
    for (var i = 0; i < rest.length; i++) { var l = Math.min(rest[i][1], e) - Math.max(rest[i][0], t); if (l > 0) tot += l; }
    return tot;
  }

  /* rest pieces in [t, t+len): how much the two longest give, and whether one of those two periods is
     at least the long part (a period running on past the window end counts at its full length) */
  function splitIn(rest, t, len) {
    var e = t + len, ps = [];
    rest.forEach(function (p) {
      var c = Math.min(p[1], e) - Math.max(p[0], t);
      if (c > 0) ps.push({ c: c, full: p[1] - Math.max(p[0], t) });
    });
    ps.sort(function (a, b) { return b.c - a.c; });
    var a = ps[0] || { c: 0, full: 0 }, b = ps[1] || { c: 0, full: 0 };
    return { total: ps.reduce(function (s, p) { return s + p.c; }, 0), sum2: a.c + b.c, longest: Math.max(a.full, b.full), parts: ps.length };
  }

  /* window starts where the least rest can sit: rest in a window is piecewise linear in its start time,
     and its pieces change only where a window edge meets a rest edge */
  function candidates(rest, from, to, len) {
    var last = to - len, set = {};
    if (last < from) return [];
    function add(t) { if (t >= from && t <= last) set[t] = 1; }
    add(from); add(last);
    rest.forEach(function (p) { add(p[0]); add(p[1]); add(p[0] - len); add(p[1] - len); });
    return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
  }

  /* group failing windows that overlap into one problem, keeping the worst window */
  function cluster(fails, len) {
    var out = [];
    fails.forEach(function (f) {
      var c = out[out.length - 1];
      /* one problem covers at most one window length, so a bad week shows on each day it touches */
      if (c && f.t < c.firstT + len) { if (f.value < c.value) { c.value = f.value; c.from = f.t; c.to = f.t + len; } }
      else out.push({ rule: f.rule, value: f.value, from: f.t, to: f.t + len, firstT: f.t });
    });
    out.forEach(function (c) { delete c.firstT; });
    return out;
  }

  /* intervals: [[start, end], ...] work in absolute minutes; returns { problems, blocks, rest }.
     focus [a, b): only windows that touch it are judged (the day on screen); the rest of the horizon is context. */
  function check(intervals, from, to, o, focus) {
    o = opts(o);
    var fa = focus ? focus[0] : from, fb = focus ? focus[1] : to;
    function touches(t, len) { return t + len > fa && t < fb; }
    var blocks = workBlocks(intervals, o.minRest);
    var rest = restPeriods(blocks, from, to);
    var problems = [];

    var f24 = [], fSplit = [];
    candidates(rest, from, to, o.day).forEach(function (t) {
      if (!touches(t, o.day)) return;
      var r = windowRest(rest, t, o.day);
      if (r < o.daily) f24.push({ rule: 'rest24', t: t, value: r });
    });
    /* The two-period rule is judged on the 24 h that start when work starts. A window starting in the
       middle of the night would cut the night's rest in two and flag the legal 6 h + 4 h day. */
    blocks.forEach(function (b) {
      var t = b[0];
      if (t < from || t + o.day > to || !touches(t, o.day)) return;
      var s = splitIn(rest, t, o.day);
      if (s.total >= o.daily && (s.sum2 < o.daily || s.longest < o.longPart)) fSplit.push({ rule: 'split', t: t, value: s.sum2, longest: s.longest, parts: s.parts });
    });
    problems = problems.concat(cluster(f24, o.day), cluster(fSplit, o.day).map(function (p) {
      var s = splitIn(rest, p.from, o.day); p.longest = s.longest; p.parts = s.parts; return p;
    }));

    var f7 = [];
    candidates(rest, from, to, o.week).forEach(function (t) {
      if (!touches(t, o.week)) return;
      var r = windowRest(rest, t, o.week);
      if (r < o.weekly) f7.push({ rule: 'rest7d', t: t, value: r });
    });
    problems = problems.concat(cluster(f7, o.week));

    blocks.forEach(function (b) {
      if (b[0] < from || b[1] > to || !touches(b[0], b[1] - b[0])) return;
      if (b[1] - b[0] > o.maxWork) problems.push({ rule: 'gap14', value: b[1] - b[0], from: b[0], to: b[1] });
    });
    return { problems: problems, blocks: blocks, rest: rest };
  }

  /* least rest in any 24 h window that touches [a, b) (for the crew view) */
  function minRest24(intervals, from, to, a, b, o) {
    o = opts(o);
    var rest = restPeriods(workBlocks(intervals, o.minRest), from, to), best = null;
    candidates(rest, Math.max(from, a - o.day + 1), Math.min(to, b + o.day - 1), o.day).forEach(function (t) {
      var w = windowRest(rest, t, o.day); if (best === null || w < best) best = w;
    });
    return best;
  }

  var api = { check: check, minRest24: minRest24, workBlocks: workBlocks, restPeriods: restPeriods, windowRest: windowRest, DEFAULTS: DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.rest = api; }
})(typeof window !== 'undefined' ? window : this);
