/* Lunch in the MDR has its own station chart; it can be copied from breakfast. And "Switch team": everyone
   on one shift goes to the other and the other way round. */
const test = require('node:test');
const assert = require('node:assert');
const XS = require('xlsx-js-style');
const XLSX = require('xlsx');
const { jsPDF } = require('jspdf');
const P = require('../../src/parser.js');
const M = require('../src/model.js');
const L = require('../src/layout.js');
const PDF = require('../src/pdf.js');

const NAMES = ['Dela Cruz, Juan Miguel', 'Okoro, Chinedu Paul', 'Tan, Wei Ming', 'Mensah, Kwame Kofi', 'Biscocho, Apolinario', 'Ramos, Ana Lisa',
  'Newman, Kelly Ann', 'Malto, Alex Molina', 'Dias, Anthony', 'Muñoz, José Luis', 'Nguyen, Thi Hoa', 'Kowalski, Anna Maria', 'Fernandes, Rui',
  'Santos, Maria Clara', 'Silva, Bruno', 'Ali, Mohammed', 'Kim, Min Jun', 'Perera, Kasun'];
const ISO = '2026-12-07';

function build() {
  const S = M.empty();
  NAMES.forEach((n, i) => { S.crew['c' + i] = { id: 'c' + i, name: n, fromList: true, active: true, daysOff: [], aliases: [], notes: '' }; });
  M.newDay(S, ISO, 'sea', '');
  const duty = n => M.dutyList(S).find(d => d.name === n).id;
  const bd = duty('BREAKFAST MDR'), ld = duty('LUNCH MDR'), op = duty('BREAKFAST MDR OPENING');
  for (let i = 0; i < 10; i++) M.addAssign(S, ISO, 'c' + i, bd);
  S.days[ISO].assigns[0].lead = true;
  const st = S.stations;
  M.setClosed(S, ISO, bd, st[0].id, true);
  M.place(S, ISO, bd, st[1].id, 0, 'c1'); M.place(S, ISO, bd, st[1].id, 1, 'c2');
  M.place(S, ISO, bd, st[2].id, 0, 'c3'); M.place(S, ISO, bd, st[3].id, 0, 'c4');
  M.place(S, ISO, bd, st[4].id, 0, 'c5'); M.place(S, ISO, bd, st[4].id, 1, 'c6');
  /* lunch: c1..c4 work it, c5 and c6 do not */
  ['c1', 'c2', 'c3', 'c4', 'c12'].forEach(c => M.addAssign(S, ISO, c, ld));
  ['c13', 'c14', 'c15'].forEach(c => M.addAssign(S, ISO, c, op));
  return { S, bd, ld, op };
}
const sig = (S, d) => M.chart(S, ISO, d).rows.map(r => r.closed ? 'X' : r.crew.join(',')).join('|');

test('lunch in the MDR has a station chart when it runs', () => {
  const { S, bd, ld } = build();
  assert.deepStrictEqual(M.stationDuties(S, ISO).map(d => d.id), [bd, ld]);
  /* an older save: lunch gets the chart once */
  const old = JSON.parse(JSON.stringify(S)); delete old.lunchStations; old.duties[ld].stations = false;
  M.upgrade(old); assert.strictEqual(old.duties[ld].stations, true);
  old.duties[ld].stations = false; M.upgrade(old); assert.strictEqual(old.duties[ld].stations, false, 'a later untick is kept');
});

test('copying breakfast stations to lunch: places of the lunch team, closed stations, the rest left out or added', () => {
  let { S, bd, ld } = build();
  assert.deepStrictEqual(M.notOn(S, ISO, bd, ld).sort(), ['c0', 'c5', 'c6']);
  const r = M.copyStations(S, ISO, bd, ld, false);
  assert.deepStrictEqual(r.left.sort(), ['c0', 'c5', 'c6']);
  const c = M.chart(S, ISO, ld);
  assert.strictEqual(c.rows[0].closed, true);
  assert.deepStrictEqual(c.rows[1].crew, ['c1', 'c2']);
  assert.deepStrictEqual(c.rows[4].crew, [null, null]);
  assert.deepStrictEqual(c.free, ['c12']);
  /* breakfast is untouched */
  assert.deepStrictEqual(M.chart(S, ISO, bd).rows[4].crew, ['c5', 'c6']);

  ({ S, bd, ld } = build());
  const r2 = M.copyStations(S, ISO, bd, ld, true);
  assert.deepStrictEqual(r2.added.sort(), ['c0', 'c5', 'c6']);
  assert.strictEqual(sig(S, ld), sig(S, bd));
  const lunch = S.days[ISO].assigns.filter(a => a.duty === ld);
  assert.ok(lunch.find(a => a.crew === 'c0').lead, 'the breakfast lead leads lunch');
  assert.deepStrictEqual(lunch.find(a => a.crew === 'c5').ranges, S.duties[ld].ranges.sea);
});

test('copying replaces what lunch had', () => {
  const { S, bd, ld } = build();
  M.place(S, ISO, ld, S.stations[10].id, 0, 'c12');
  M.copyStations(S, ISO, bd, ld, false);
  assert.deepStrictEqual(M.chart(S, ISO, ld).rows[10].crew, [null, null]);
});

test('switch team: the two shifts swap people, hours follow the shift, leads and notes stay', () => {
  const { S, bd, op } = build();
  const a5 = S.days[ISO].assigns.find(a => a.crew === 'c5' && a.duty === bd);
  a5.ranges = [[7 * 60, 9 * 60]]; a5.note = 'TRAINING';
  const r = M.switchTeams(S, ISO, bd, op);
  assert.strictEqual(r.toB, 10); assert.strictEqual(r.toA, 3);
  assert.deepStrictEqual(r.hours, ['c5']);
  const on = d => S.days[ISO].assigns.filter(a => a.duty === d).map(a => a.crew).sort();
  assert.deepStrictEqual(on(bd), ['c13', 'c14', 'c15']);
  assert.strictEqual(on(op).length, 10);
  const x = S.days[ISO].assigns.find(a => a.crew === 'c5');
  assert.deepStrictEqual(x.ranges, S.duties[op].ranges.sea);
  assert.strictEqual(x.note, 'TRAINING');
  assert.ok(S.days[ISO].assigns.find(a => a.crew === 'c0' && a.duty === op).lead);
  /* the breakfast chart: its people left, so it is empty; c13.. need stations */
  assert.deepStrictEqual(M.chart(S, ISO, bd).free, ['c15', 'c14', 'c13'].sort((p, q) => S.crew[p].name.localeCompare(S.crew[q].name)));
  /* and back */
  M.switchTeams(S, ISO, bd, op);
  assert.deepStrictEqual(on(op), ['c13', 'c14', 'c15']);
});

test('switch team between two charted shifts takes the charts along', () => {
  const { S, bd, ld } = build();
  const before = sig(S, bd);
  /* c1..c4 are on both: they stay on both */
  M.switchTeams(S, ISO, bd, ld);
  const on = d => S.days[ISO].assigns.filter(a => a.duty === d).map(a => a.crew).sort();
  assert.deepStrictEqual(on(ld), ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9']);
  assert.deepStrictEqual(on(bd), ['c1', 'c12', 'c2', 'c3', 'c4']);
  assert.strictEqual(sig(S, ld), before);
});

test('Excel and import: both charts print, and come back to breakfast and lunch', () => {
  const { S, bd, ld } = build();
  M.copyStations(S, ISO, bd, ld, true);
  M.place(S, ISO, ld, S.stations[10].id, 0, 'c12');
  const buf = XS.write(L.toWorkbook(XS, S, ISO), { type: 'buffer', bookType: 'xlsx' });
  const wb = XLSX.read(buf, { type: 'buffer', cellStyles: true, cellDates: true, cellFormula: true, bookFiles: true });
  const res = P.parseWorkbook(XLSX, wb, { allRooms: true });
  res.charts = M.readCharts(XLSX, wb, res);
  assert.strictEqual(Object.keys(res.charts).length, 2, res.warnings.join('\n'));
  const S2 = JSON.parse(JSON.stringify(S)); delete S2.days[ISO];
  const plan = M.planImport(S2, res, {});
  assert.deepStrictEqual(plan.newDuties, []);
  M.applyImport(S2, plan, {});
  assert.strictEqual(sig(S2, bd), sig(S, bd));
  assert.strictEqual(sig(S2, ld), sig(S, ld));
  /* Crew Assigner, as on board, skips both stationed charts */
  const plain = P.parseWorkbook(XLSX, wb, {});
  assert.strictEqual(plain.skippedServices.filter(x => x.stations).length, 2);
});

test('PDF: the lunch chart gets its own page', () => {
  const { S, bd, ld } = build();
  M.copyStations(S, ISO, bd, ld, true);
  const pages = PDF.layout(S, ISO, {});
  const mdr = pages.filter(p => p.sheet === 'MDR');
  assert.strictEqual(mdr.length, 2);
  const names = p => p.ops.filter(o => o.kind === 'name').map(o => o.full);
  assert.ok(names(mdr[1]).includes('Ramos, Ana Lisa'));
  assert.ok(mdr[1].ops.some(o => o.v === 'LUNCH MDR'));
  assert.ok(!mdr[1].ops.some(o => o.v === 'BREAKFAST MDR OPENING'));
  assert.ok(mdr[0].ops.some(o => /MAIN DINING ROOM\s+\(1\/2\)/.test(o.v || '')));
  const doc = PDF.build(jsPDF, S, ISO, {});
  assert.ok(doc.getNumberOfPages() >= 2);
});
