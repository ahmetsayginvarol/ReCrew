/* Turnaround days, and the kinds of day each duty runs on ("Active" ticks in Templates). */
const test = require('node:test');
const assert = require('node:assert');
const XS = require('xlsx-js-style');
const XLSX = require('xlsx');
const P = require('../../src/parser.js');
const M = require('../src/model.js');
const L = require('../src/layout.js');
const T = require('../src/time.js');
const LG = require('../src/legacy.js');

const named = (S, n) => M.dutyList(S).find(d => d.name === n);
function crew(S, n) { for (let i = 0; i < n; i++) S.crew['c' + i] = { id: 'c' + i, name: 'Person ' + String.fromCharCode(65 + i) + ' Test', fromList: true, active: true, daysOff: [], aliases: [], notes: '' }; }

test('defaults: turnaround days take the port hours; a duty with no hours on a kind of day is not active then', () => {
  const S = M.empty();
  const water = named(S, 'SHORESIDE WATER STATION');
  assert.deepStrictEqual(water.on, { sea: false, port: true, turn: true });
  assert.strictEqual(T.rangesText(water.ranges.turn), '12:00-14:30');
  assert.strictEqual(T.rangesText(M.hours(water, 'sea')), '');
  assert.strictEqual(M.KIND_NAME.turn, 'Turnaround day');
});

test('older saves get turnaround hours, targets and ticks', () => {
  const S = M.empty();
  Object.values(S.duties).forEach(d => { delete d.on; d.ranges.turn = undefined; delete d.ranges.turn; delete d.target.turn; d.target.port = 3; });
  M.upgrade(S);
  const b = named(S, 'BREAKFAST MDR');
  assert.strictEqual(T.rangesText(b.ranges.turn), T.rangesText(b.ranges.port));
  assert.strictEqual(b.target.turn, 3);
  assert.deepStrictEqual(b.on, { sea: true, port: true, turn: true });
  assert.strictEqual(named(S, 'SHORESIDE WATER STATION').on.sea, false);
  /* a second upgrade changes nothing a manager set */
  b.on.turn = false; b.ranges.turn = [];
  M.upgrade(S);
  assert.strictEqual(b.on.turn, false); assert.strictEqual(b.ranges.turn.length, 0);
});

test('a duty unticked for a kind of day does not run then, even with hours written', () => {
  const S = M.empty(); crew(S, 4);
  const id = M.dutyList(S).length;
  const wheel = M.newDuty('dw', 'WHEELCHAIR ASSISTANCE', 'MDR', id);
  wheel.ranges = { sea: [[480, 720]], port: [[480, 720]], turn: [[480, 720]] };
  wheel.on = { sea: false, port: false, turn: true };
  S.duties.dw = wheel;
  M.newDay(S, '2026-12-20', 'turn', 'Fort Lauderdale');
  M.addAssign(S, '2026-12-20', 'c0', 'dw');
  M.addAssign(S, '2026-12-20', 'c1', named(S, 'BREAKFAST MDR').id);
  assert.strictEqual(T.rangesText(S.days['2026-12-20'].assigns[0].ranges), '08:00-12:00');
  /* the next day is a sea day made from that team: wheelchair assistance does not run, the breakfast does */
  const skipped = M.newDay(S, '2026-12-21', 'sea', '', '2026-12-20');
  assert.deepStrictEqual(skipped.map(x => x.why), ['duty not on this day']);
  assert.deepStrictEqual(S.days['2026-12-21'].assigns.map(a => a.crew), ['c1']);
  assert.strictEqual(M.assignMany(S, '2026-12-21', ['c2'], 'dw').skipped[0].why, 'notimes');
  /* even someone with their own hours is not carried onto a day the duty is unticked for */
  S.days['2026-12-20'].assigns[0].ranges = [[500, 700]];
  M.newDay(S, '2026-12-22', 'port', 'Nassau', '2026-12-20');
  assert.ok(!S.days['2026-12-22'].assigns.some(a => a.duty === 'dw'));
});

test('Excel says TURNAROUND DAY; Crew Assigner reads it as a port day and the Scheduler as a turnaround', () => {
  const S = M.empty(); crew(S, 3);
  M.newDay(S, '2026-12-20', 'turn', 'Fort Lauderdale');
  ['c0', 'c1', 'c2'].forEach(c => M.addAssign(S, '2026-12-20', c, named(S, 'LUNCH W.F.M').id));
  const buf = XS.write(L.toWorkbook(XS, S, '2026-12-20'), { type: 'buffer', bookType: 'xlsx' });
  const res = P.parseWorkbook(XLSX, XLSX.read(buf, { type: 'buffer', cellStyles: true }));
  assert.match(res.meta.sea, /TURNAROUND DAY/);
  assert.strictEqual(res.meta.dayKind, 'port');
  assert.strictEqual(M.kindOf(res.meta), 'turn');
  assert.ok(!res.entries.some(e => /turnaround/i.test(e.name)), 'the day line is not read as a name');
  assert.strictEqual(res.entries.length, 3);
});

test('headers with turnaround hours; old schedules tick the kinds of day a new duty was seen on', () => {
  assert.strictEqual(T.rangesText(T.parseRanges('PANTRY (SEA DAY 09:00-15:00) (PORT DAY 06:00-12:00)', 'turn')), '06:00-12:00');
  assert.strictEqual(T.rangesText(T.parseRanges('PANTRY (SEA DAY 09:00-15:00) (TURNAROUND DAY 07:00-10:00)', 'turn')), '07:00-10:00');
  assert.strictEqual(T.stripTimes('PANTRY (SEA DAY 09:00-15:00) (TURNAROUND DAY 07:00-10:00)'), 'PANTRY');
  const book = (date, kind, sea, blocks) => {
    const res = { meta: { date: date + 'T00:00:00.000Z', sea, dayKind: kind === 'sea' ? 'sea' : 'port', port: kind === 'sea' ? '' : 'X', dates: [] }, blocks: [], entries: [], warnings: [], charts: {} };
    blocks.forEach((b, i) => { res.blocks.push({ key: 'k' + i, sheet: 'DEC', title: b[0], subs: [] }); b[1].forEach(n => res.entries.push({ name: n, blockKey: 'k' + i })); });
    return res;
  };
  const S = M.empty();
  const books = [
    { file: 'sea.xlsx', res: book('2026-12-01', 'sea', 'SEA DAY', [['TOWEL DESK 08:00 - 12:00', ['Ann One', 'Bob Two']]]) },
    { file: 'turn.xlsx', res: book('2026-12-02', 'turn', 'TURNAROUND DAY', [['TOWEL DESK 08:00 - 12:00', ['Ann One']], ['WHEELCHAIR ASSISTANCE 07:00 - 10:30', ['Bob Two', 'Cy Three']]]) }
  ];
  const plan = LG.plan(S, books);
  assert.deepStrictEqual(plan.days.map(d => d.kind), ['sea', 'turn']);
  const names = {}; Object.keys(plan.names).forEach(k => names[k] = 'new');
  LG.apply(S, plan, { names });
  const wc = named(S, 'WHEELCHAIR ASSISTANCE'), towel = named(S, 'TOWEL DESK');
  assert.deepStrictEqual(wc.on, { sea: false, port: true, turn: true }, 'no port day in the files: left on');
  assert.strictEqual(T.rangesText(wc.ranges.turn), '07:00-10:30');
  assert.deepStrictEqual(towel.on, { sea: true, port: true, turn: true });
  assert.strictEqual(S.days['2026-12-02'].kind, 'turn');
});

test('template hours typed as digits: corrected, impossible ones refused', () => {
  const t = x => { const v = T.fromDigits(x); return v === null ? null : T.fmt(v); };
  assert.strictEqual(t('6'), '06:00'); assert.strictEqual(t('11'), '11:00'); assert.strictEqual(t('930'), '09:30');
  assert.strictEqual(t('0930'), '09:30'); assert.strictEqual(t('1100'), '11:00'); assert.strictEqual(t('2359'), '23:59');
  assert.strictEqual(t('130'), '13:30', 'no duty starts before 05:00');
  [ '2400', '1260', '12345', '', 'ab' ].forEach(x => assert.strictEqual(t(x), null, x));
});
