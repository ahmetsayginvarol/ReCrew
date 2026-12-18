/* Old schedules moved in: headings written many ways are recognised, a duty split in time stays two duties,
   and the hours most people worked become the template hours once the manager agrees. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const P = require('../../src/parser.js');
const M = require('../src/model.js');
const LG = require('../src/legacy.js');
const T = require('../src/time.js');

/* a parsed workbook as CrewParser gives it: blocks (headings) and entries (names under them) */
function book(date, kind, blocks) {
  const res = { meta: { date: date + 'T00:00:00.000Z', dayKind: kind, port: kind === 'port' ? 'Somewhere' : '', dates: [] }, blocks: [], entries: [], warnings: [], charts: {} };
  blocks.forEach((b, i) => {
    const key = 'k' + i;
    res.blocks.push({ key, sheet: b.sheet || 'DEC', title: b.title, subs: b.subs || [], timeFrom: b.timeFrom });
    b.names.forEach(n => res.entries.push(typeof n === 'string' ? { name: n, blockKey: key } : Object.assign({ blockKey: key }, n)));
  });
  return res;
}
const ppl = (p, n) => Array.from({ length: n }, (_, i) => p + ' Person' + String.fromCharCode(65 + i));
const dutyNamed = (S, n) => M.dutyList(S).find(d => d.name === n);

test('names: spelling variants, times and remarks do not make a new duty', () => {
  assert.strictEqual(LG.canon(LG.clean('LUNCH W.F.M 9:30 - 11:00 & 11:30 - 16:00')), LG.canon('LUNCH W.F.M'));
  assert.strictEqual(LG.canon('Buffet W.F.M'), LG.canon('BUFFET WFM'));
  assert.strictEqual(LG.canon('BBX Pantry'), LG.canon('BELLBOX PANTRY'));
  assert.strictEqual(LG.clean('REPORT @ 10:00 AM in Bordeaux'), 'REPORT in Bordeaux');
  assert.strictEqual(LG.clean('HC Service from 1:30 TILL 3:30'), 'HC Service');
  assert.strictEqual(LG.canon(LG.clean('Buffet WFM @ (FRESCO BALDI OFF)')), 'BUFFET WFM');
  assert.strictEqual(LG.startOf('Breakfast Service Bordeaux 06:30 AM'), 390);
  assert.ok(LG.similar('SHORESIDE WATER STATON', 'SHORESIDE WATER STATION') > 0.9);
});

test('a duty split in time stays two duties; the part that fits our template keeps it', () => {
  const S = M.empty();
  const res = book('2026-12-10', 'port', [
    { title: 'HC Service from 11:30 TILL 1:30', names: ppl('Hc', 3) },
    { title: 'HC Service from 1:30 TILL 3:30', names: ppl('Late', 4) }
  ]);
  const P1 = LG.plan(S, [{ file: 'a.xlsx', res }]);
  assert.strictEqual(P1.rows.length, 2);
  const hc = dutyNamed(S, 'HC SERVICE');
  assert.strictEqual(P1.rows[0].suggest, hc.id);
  assert.strictEqual(P1.rows[1].suggest, 'new');
  assert.strictEqual(P1.rows[1].name, 'HC SERVICE 13:30');
  const names = {}; Object.keys(P1.names).forEach(k => names[k] = 'new');
  const out = LG.apply(S, P1, { names });
  const late = dutyNamed(S, 'HC SERVICE 13:30');
  assert.ok(late, 'new duty made');
  assert.strictEqual(T.rangesText(late.ranges.port), '13:30-15:30');
  assert.strictEqual(out.places, 7);
  const day = S.days['2026-12-10'];
  assert.strictEqual(day.assigns.filter(a => a.duty === late.id).length, 4);
  /* people on template hours have no personal hours */
  assert.ok(day.assigns.every(a => M.sameRanges(a.ranges, S.duties[a.duty].ranges.port)));
});

test('the most common hours across files are offered; keep or update', () => {
  const mk = () => [
    book('2026-12-01', 'sea', [{ title: '(BREAKFAST HC ON DUTY @ 5:30 TILL 9:30)', names: ppl('A', 5) }]),
    book('2026-12-02', 'sea', [{ title: '(BREAKFAST HC ON DUTY @ 5:30 TILL 9:30)', names: ppl('A', 5) }]),
    book('2026-12-03', 'sea', [{ title: 'BREAKFAST HC ON DUTY 5:30 - 11:30', names: ppl('A', 3) }])
  ].map((res, i) => ({ file: 'f' + i + '.xlsx', res }));
  /* update */
  let S = M.empty();
  let P1 = LG.plan(S, mk());
  const id = dutyNamed(S, 'BREAKFAST HC ON DUTY').id;
  let H = LG.hours(S, P1, {});
  const c = H.changes.find(x => x.dutyId === id && x.kind === 'sea');
  assert.ok(c, 'a change is proposed');
  assert.strictEqual(T.rangesText(c.files), '05:30-09:30');
  assert.strictEqual(c.count, 10); assert.strictEqual(c.of, 13); assert.strictEqual(c.days, 3);
  const all = {}; Object.keys(P1.names).forEach(k => all[k] = 'new');
  LG.apply(S, P1, { names: all });
  assert.strictEqual(T.rangesText(S.duties[id].ranges.sea), '05:30-09:30');
  assert.strictEqual(T.rangesText(S.duties[id].ranges.port), '05:30-11:30', 'the other kind of day untouched');
  const d3 = S.days['2026-12-03'];
  assert.ok(d3.assigns.every(a => T.rangesText(a.ranges) === '05:30-11:30'), 'day 3 people keep what they worked');
  /* keep */
  S = M.empty();
  P1 = LG.plan(S, mk());
  LG.apply(S, P1, { names: all, keep: { [c.key]: true } });
  assert.strictEqual(T.rangesText(S.duties[id].ranges.sea), '05:30-11:30');
  assert.ok(S.days['2026-12-01'].assigns.every(a => T.rangesText(a.ranges) === '05:30-09:30'), 'their own hours as worked');
});

test('a line above the role names the duty; per-person hours; start-only headings', () => {
  const S = M.empty();
  const res = book('2026-12-05', 'sea', [
    { title: 'WAITERS 15:00 - 16:00 (WFM BUFFET)', subs: ['TEA TIME HC ON DUTY @ 06:30 TILL 11:00'], names: ppl('W', 2), sheet: 'WFM DEC' },
    { title: 'Dine Line', names: [{ name: 'Dine One', hours: '07:00 - 13:30' }, { name: 'Dine Two', hours: '07:00 - 13:30' }, { name: 'Dine Three', hours: '11:00 - 16:00' }], sheet: 'WFM DEC' },
    { title: 'REPORT @ 10:00 AM in Bordeaux', names: ppl('R', 2) },
    { title: 'Reservation / Voucher', names: ppl('V', 1), sheet: 'WFM DEC' }
  ]);
  const P1 = LG.plan(S, [{ file: 'x.xlsx', res }]);
  const tea = P1.rows.find(r => r.canon === 'TEA TIME HC DUTY');
  assert.ok(tea, 'the duty named on the line above');
  assert.strictEqual(tea.suggest, dutyNamed(S, 'TEA TIME HC ON DUTY').id);
  const H = LG.hours(S, P1, {});
  assert.ok(!H.changes.some(c => c.dutyId === tea.suggest), 'same hours as our template');
  const dine = H.fresh.find(f => f.name === 'DINE LINE');
  assert.strictEqual(T.rangesText(dine.ranges.sea), '07:00-13:30');
  const rep = H.fresh.find(f => f.name === 'REPORT IN BORDEAUX');
  assert.ok(rep.guessed); assert.strictEqual(T.rangesText(rep.ranges.sea), '10:00-14:00');
  const res2 = H.fresh.find(f => f.name === 'RESERVATION / VOUCHER');
  assert.strictEqual(res2.ranges.sea.length, 0);
  const all = {}; Object.keys(P1.names).forEach(k => all[k] = 'new');
  LG.apply(S, P1, { names: all });
  const d = S.days['2026-12-05'], dl = dutyNamed(S, 'DINE LINE');
  const three = d.assigns.find(a => S.crew[a.crew].name === 'Dine Three');
  assert.strictEqual(three.duty, dl.id); assert.strictEqual(T.rangesText(three.ranges), '11:00-16:00');
});

test('choices are remembered; planned days are kept unless replaced; one date twice uses the first file', () => {
  const S = M.empty();
  const a = book('2026-12-08', 'port', [{ title: 'Alcohol Collection 10:30 AM - 12:00 AM', names: ppl('Al', 2) }]);
  const P1 = LG.plan(S, [{ file: 'a.xlsx', res: a }]);
  assert.strictEqual(P1.rows[0].suggest, 'new');
  LG.apply(S, P1, { map: { [P1.rows[0].key]: 'skip' }, names: { 'Al PersonA': 'new', 'Al PersonB': 'new' } });
  assert.strictEqual(S.days['2026-12-08'].assigns.length, 0);
  const P2 = LG.plan(S, [{ file: 'a.xlsx', res: a }, { file: 'b.xlsx', res: a }]);
  assert.strictEqual(P2.rows[0].suggest, 'skip'); assert.strictEqual(P2.rows[0].how, 'remembered');
  assert.ok(P2.days[0].planned); assert.strictEqual(P2.days[1].twin, 'a.xlsx');
  S.days['2026-12-08'].port = 'Kept';
  const id = dutyNamed(S, 'BREAKFAST MDR').id;
  let out = LG.apply(S, P2, { map: { [P2.rows[0].key]: id } });
  assert.strictEqual(out.days.length, 0); assert.strictEqual(S.days['2026-12-08'].port, 'Kept');
  out = LG.apply(S, P2, { map: { [P2.rows[0].key]: id }, replace: { [P2.days[0].key]: true } });
  assert.deepStrictEqual(out.days, ['2026-12-08']);
  assert.strictEqual(S.days['2026-12-08'].assigns.length, 2);
  /* and the new choice is what is remembered */
  assert.strictEqual(LG.plan(S, [{ file: 'a.xlsx', res: a }]).rows[0].suggest, id);
});

/* the real files from on board, when present (they hold real names and are not in git) */
const REAL = path.join(__dirname, 'fixtures', 'real');
const files = ['schedule-2630.xlsx', 'schedule-2630-1.xlsx'].map(f => path.join(REAL, f)).filter(f => fs.existsSync(f));
test('real schedules: two days, known duties matched, split duties kept apart', { skip: files.length < 2 && 'real files not here' }, () => {
  const books = files.map(f => {
    const wb = XLSX.readFile(f, { cellStyles: true, cellDates: true });
    const res = P.parseWorkbook(XLSX, wb, { allRooms: true }); res.charts = M.readCharts(XLSX, wb, res);
    return { file: path.basename(f), res };
  });
  const S = M.empty();
  const P1 = LG.plan(S, books);
  assert.strictEqual(P1.days.length, 2);
  const to = n => P1.rows.filter(r => r.suggest === (dutyNamed(S, n) || {}).id).length;
  ['BREAKFAST MDR', 'HC SERVICE', 'BREAKFAST HC ON DUTY', 'TEA TIME HC ON DUTY', 'LUNCH W.F.M', 'QUARANTINE TEAM', 'BELLBOX PANTRY WITH 1/2 BREAK', 'SHORESIDE WATER STATION']
    .forEach(n => assert.strictEqual(to(n), 1, n));
  assert.ok(P1.rows.some(r => r.name === 'HC SERVICE 13:30' && r.suggest === 'new'));
  const all = {}; Object.keys(P1.names).forEach(k => all[k] = 'new');
  const out = LG.apply(S, P1, { names: all, useChart: true });
  assert.deepStrictEqual(out.days, ['2026-12-06', '2026-12-18']);
  assert.ok(out.places > 300, 'places ' + out.places);
  const bm = dutyNamed(S, 'BREAKFAST MDR').id;
  const st = S.days['2026-12-18'].stations[bm];
  assert.ok(Object.keys(st).length > 20, 'station chart placed');
});
