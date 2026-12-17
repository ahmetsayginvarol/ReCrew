/* Rules engine: MLC hours of rest. Run: node --test scheduler/test */
const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/rest.js');

const H = h => Math.round(h * 60);
const D = 1440;
/* work on day d from "hh:mm" to "hh:mm" (end may be past midnight as > 24:00) */
const w = (d, a, b) => { const m = s => { const [h, mm] = s.split(':').map(Number); return h * 60 + mm; }; return [d * D + m(a), d * D + m(b)]; };
const rules = r => [...new Set(r.problems.map(p => p.rule))].sort();

test('exactly 10 h of rest in 24 h passes; 9h59 fails', () => {
  /* 6 h rest at night and 4 h in the day */
  const ok = [], bad = [];
  for (let d = 0; d < 5; d++) {
    ok.push(w(d, '06:00', '12:00'), w(d, '16:00', '24:00'));          /* rest 00-06 (6h) + 12-16 (4h) = 10h */
    bad.push(w(d, '06:00', '12:00'), w(d, '15:59', '24:00'));
  }
  assert.deepStrictEqual(R.check(ok, 0, 5 * D).problems, []);   /* 5 days: too short to judge the 7-day rule */
  const r = R.check(bad, 0, 5 * D);
  assert.ok(rules(r).includes('rest24'));
});

test('6 h + 4 h split is allowed', () => {
  const iv = [];
  for (let d = 0; d < 3; d++) iv.push(w(d, '06:00', '12:00'), w(d, '16:00', '24:00'));
  const r = R.check(iv, 0, 3 * D, { weekly: 0 });
  assert.deepStrictEqual(r.problems, []);
});

test('three rest periods of 4 h each break the two-period rule', () => {
  /* work 00-04, rest 4-8, work 8-12... a strict 4 on / 4 off pattern */
  const iv = [];
  for (let d = 0; d < 3; d++) iv.push(w(d, '00:00', '04:00'), w(d, '08:00', '12:00'), w(d, '16:00', '20:00'));
  const r = R.check(iv, 0, 3 * D, { weekly: 0 });
  assert.deepStrictEqual(rules(r), ['split']);
  assert.ok(r.problems[0].longest < 360);
});

test('one rest period under 6 h fails even with 10 h in total', () => {
  /* rest 5h + 5h */
  const iv = [];
  for (let d = 0; d < 3; d++) iv.push(w(d, '05:00', '12:00'), w(d, '17:00', '24:00'));
  assert.deepStrictEqual(rules(R.check(iv, 0, 3 * D, { weekly: 0 })), ['split']);
});

test('14 h between rest periods is the limit', () => {
  const ok = [w(1, '06:00', '20:00')], bad = [w(1, '06:00', '20:01')];
  assert.deepStrictEqual(R.check(ok, 0, 3 * D).problems, []);
  /* more than 14 h of work always leaves less than 10 h in some 24 h too */
  assert.deepStrictEqual(rules(R.check(bad, 0, 3 * D)), ['gap14', 'rest24']);
});

test('a 30-minute break is not rest: 06:00-11:00 + 11:30-20:30 is 14h30 of work', () => {
  const r = R.check([w(1, '06:00', '11:00'), w(1, '11:30', '20:30')], 0, 3 * D);
  assert.deepStrictEqual(rules(r), ['gap14', 'rest24']);
  /* with a 1 h break the same day is fine */
  assert.deepStrictEqual(R.check([w(1, '06:00', '11:00'), w(1, '12:00', '20:00')], 0, 3 * D).problems, []);
});

test('rolling 24 h window across midnight catches what calendar days miss', () => {
  /* each calendar day alone has >= 10 h rest, but 12:00 day 1 to 12:00 day 2 has only 8 h */
  const iv = [w(1, '12:00', '24:00'), w(2, '04:00', '07:00')];
  /* day 1 alone: 12 h rest. day 2 alone: 21 h. 12:00 day 1 to 12:00 day 2: 4 h + 5 h = 9 h */
  const r = R.check(iv, 0, 4 * D);
  const p = r.problems.find(x => x.rule === 'rest24');
  assert.ok(p, 'rolling window problem found');
  assert.strictEqual(p.value, 540);
});

test('typical day: breakfast + lunch + dinner is caught, breakfast + dinner is fine', () => {
  const D1 = [], D2 = [];
  for (let d = 0; d < 7; d++) {
    D1.push(w(d, '06:30', '10:30'), w(d, '16:40', '23:00'));                              /* fine */
    D2.push(w(d, '05:30', '11:00'), w(d, '11:30', '16:00'), w(d, '16:40', '23:00'));     /* 17h30 with short breaks */
  }
  assert.deepStrictEqual(R.check(D1, 0, 7 * D).problems, []);
  const r = rules(R.check(D2, 0, 7 * D));
  assert.ok(r.includes('gap14') && r.includes('rest24') && r.includes('rest7d'));
});

test('77 h in 7 days: 11 h rest every day passes, 10 h every day fails', () => {
  const ok = [], bad = [];
  for (let d = 0; d < 7; d++) { ok.push(w(d, '07:00', '13:00'), w(d, '17:00', '24:00')); bad.push(w(d, '06:00', '12:00'), w(d, '16:00', '24:00')); }
  /* ok: rest 7 + 4 = 11 h/day = 77 h. bad: 10 h/day = 70 h */
  assert.deepStrictEqual(R.check(ok, 0, 7 * D).problems, []);
  assert.deepStrictEqual(rules(R.check(bad, 0, 7 * D)), ['rest7d']);
});

test('nothing outside the horizon is judged', () => {
  /* a long day right at the edge is not cut into a false 14 h problem */
  assert.deepStrictEqual(R.check([w(0, '00:00', '15:00')], 2 * 60, 3 * D).problems, []);
});

/* brute force: every window start, minute by minute, with the same definitions */
function brute(iv, from, to, o) {
  const blocks = R.workBlocks(iv, o.minRest), work = new Uint8Array(to - from);
  blocks.forEach(([a, b]) => { for (let t = Math.max(a, from); t < Math.min(b, to); t++) work[t - from] = 1; });
  let min24 = Infinity, minSplit = Infinity, min7 = Infinity;
  for (let t = from; t + D <= to; t++) {
    let tot = 0; for (let x = t; x < t + D; x++) if (!work[x - from]) tot++;
    if (tot < o.daily) min24 = Math.min(min24, tot);
  }
  /* split: windows that start when work starts; pieces counted minute by minute */
  blocks.forEach(([t]) => {
    if (t < from || t + D > to) return;
    const parts = []; let run = 0, tot = 0, full = 0;
    for (let x = t; x < t + D; x++) { if (!work[x - from]) { run++; tot++; } else if (run) { parts.push({ c: run, f: run }); run = 0; } }
    if (run) { let y = t + D; while (y < to && !work[y - from]) y++; parts.push({ c: run, f: run + (y - t - D) }); }
    parts.sort((a, b) => b.c - a.c);
    const a = parts[0] || { c: 0, f: 0 }, b = parts[1] || { c: 0, f: 0 };
    if (tot >= o.daily && (a.c + b.c < o.daily || Math.max(a.f, b.f) < o.longPart)) minSplit = Math.min(minSplit, a.c + b.c);
  });
  for (let t = from; t + 7 * D <= to; t += 1) {
    let tot = 0; for (let x = t; x < t + 7 * D; x++) if (!work[x - from]) tot++;
    if (tot < o.weekly) min7 = Math.min(min7, tot);
  }
  return { min24, minSplit, min7 };
}

test('matches a minute-by-minute brute force on random schedules', () => {
  let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const o = { minRest: 60, daily: 600, weekly: 4620, longPart: 360 };
  for (let run = 0; run < 25; run++) {
    const iv = [];
    for (let d = 0; d < 8; d++) {
      let t = d * D + 300 + Math.floor(rnd() * 120);
      const n = 1 + Math.floor(rnd() * 3);
      for (let i = 0; i < n && t < (d + 1) * D - 60; i++) {
        const len = 60 + Math.floor(rnd() * (run % 2 ? 400 : 650)), gap = 20 + Math.floor(rnd() * (run % 2 ? 300 : 120));
        iv.push([t, Math.min(t + len, (d + 1) * D + 60)]); t += len + gap;
      }
    }
    const from = 0, to = 8 * D;
    const b = brute(iv, from, to, o), r = R.check(iv, from, to, o);
    const got = rule => { const ps = r.problems.filter(p => p.rule === rule); return ps.length ? Math.min(...ps.map(p => p.value)) : Infinity; };
    assert.strictEqual(got('rest24'), b.min24, 'rest24 run ' + run);
    assert.strictEqual(got('rest7d'), b.min7, 'rest7d run ' + run);
    /* the split check is reported per incident; a brute force window that fails split must be inside one */
    assert.strictEqual(got('split'), b.minSplit, 'split run ' + run);
  }
});
