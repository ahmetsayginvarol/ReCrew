/* The MDR station chart: ST # | tables | two names, closed stations in grey. Placing people, carrying the
   chart to a new day, the printed/Excel layout read by Crew Assigner, and importing a chart back. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const XS = require('xlsx-js-style');
const XLSX = require('xlsx');
const P = require('../../src/parser.js');
const M = require('../src/model.js');
const L = require('../src/layout.js');
const N = require('../src/names.js');

const NAMES = ['Dela Cruz, Juan Miguel', 'Okoro, Chinedu Paul', 'Tan, Wei Ming', 'Mensah, Kwame Kofi', 'Biscocho, Apolinario', 'Ramos, Ana Lisa',
  'Newman, Kelly Ann', 'Malto, Alex Molina', 'Dias, Anthony', 'Muñoz, José Luis', 'Nguyen, Thi Hoa', 'Kowalski, Anna Maria', 'Fernandes, Rui',
  'Santos, Maria Clara', 'Silva, Bruno', 'Ali, Mohammed', 'Kim, Min Jun', 'Perera, Kasun'];
const ISO = '2026-12-06';

function build() {
  const S = M.empty();
  NAMES.forEach((n, i) => { S.crew['c' + i] = { id: 'c' + i, name: n, fromList: true, active: true, daysOff: [], aliases: [], notes: '' }; });
  M.newDay(S, ISO, 'port', 'St Lucia');
  const duty = n => M.dutyList(S).find(d => d.name === n).id;
  const bd = duty('BREAKFAST MDR');
  for (let i = 0; i < 12; i++) M.addAssign(S, ISO, 'c' + i, bd);
  S.days[ISO].assigns[0].lead = true; S.days[ISO].assigns[1].lead = true;
  const st = S.stations;
  M.setClosed(S, ISO, bd, st[0].id, true);                         /* ST 1 closed */
  M.place(S, ISO, bd, st[1].id, 0, 'c2'); M.place(S, ISO, bd, st[1].id, 1, 'c3');
  M.place(S, ISO, bd, st[2].id, 0, 'c4'); M.place(S, ISO, bd, st[2].id, 1, 'c5');
  M.place(S, ISO, bd, st[6].id, 0, 'c6');                           /* 7/8 with one person */
  const pastry = st.find(x => x.label === 'PASTRY').id;
  M.place(S, ISO, bd, pastry, 0, 'c7'); M.place(S, ISO, bd, pastry, 1, 'c8');
  /* c9, c10, c11 have no station yet */
  M.addAssign(S, ISO, 'c12', duty('LUNCH MDR')); M.addAssign(S, ISO, 'c13', duty('LUNCH MDR'));
  M.addAssign(S, ISO, 'c14', duty('HC SERVICE')); M.addAssign(S, ISO, 'c15', duty('HC SERVICE'));
  return { S, bd };
}
function write(S) {
  const buf = XS.write(L.toWorkbook(XS, S, ISO), { type: 'buffer', bookType: 'xlsx' });
  return XLSX.read(buf, { type: 'buffer', cellStyles: true, cellDates: true, cellFormula: true, bookFiles: true });
}

test('placing: a swap when moving, a second place when asked, closed clears the station', () => {
  const { S, bd } = build(), st = S.stations;
  M.place(S, ISO, bd, st[2].id, 0, 'c2', true);           /* c2 moves from ST 2 to ST 3; c4 goes to ST 2 */
  let c = M.chart(S, ISO, bd);
  assert.deepStrictEqual(c.rows[1].crew, ['c4', 'c3']);
  assert.deepStrictEqual(c.rows[2].crew, ['c2', 'c5']);
  M.place(S, ISO, bd, st[8].id, 0, 'c2');                 /* and also on ST 9 */
  c = M.chart(S, ISO, bd);
  assert.deepStrictEqual(c.placed.c2.length, 2);
  assert.ok(M.checkDay(S, ISO).some(p => p.rule === 'twostations' && p.crew === 'c2'));
  M.setClosed(S, ISO, bd, st[2].id, true);
  c = M.chart(S, ISO, bd);
  assert.deepStrictEqual(c.rows[2].crew, [null, null]);
  assert.ok(c.free.includes('c5'));
  assert.deepStrictEqual(c.leads, ['c0', 'c1']);
});

test('checks: people without a station and open stations with nobody are notes, not rule problems', () => {
  const { S } = build();
  const pr = M.checkDay(S, ISO);
  const ns = pr.find(p => p.rule === 'nostation');
  assert.ok(ns && ns.sev === 'note' && /^3 on BREAKFAST MDR/.test(ns.text), JSON.stringify(ns));
  const es = pr.find(p => p.rule === 'emptystation');
  assert.ok(es && es.sev === 'note');
  assert.ok(!pr.some(p => p.sev === 'hard'), JSON.stringify(pr.filter(p => p.sev === 'hard')));
});

test('taking someone off the duty frees their place; a new day carries the chart', () => {
  const { S, bd } = build();
  const day = S.days[ISO];
  day.assigns = day.assigns.filter(a => a.crew !== 'c3');
  M.tidyStations(S, ISO);
  assert.deepStrictEqual(M.chart(S, ISO, bd).rows[1].crew, ['c2', null]);
  const skipped = M.newDay(S, '2026-12-07', 'sea', '', ISO);
  assert.deepStrictEqual(skipped, []);
  const c = M.chart(S, '2026-12-07', bd);
  assert.strictEqual(c.rows[0].closed, true);
  assert.deepStrictEqual(c.rows[2].crew, ['c4', 'c5']);
});

test('Excel: the chart is in the left half as ST # | tables | names, CLOSED in grey', () => {
  const { S } = build();
  const ws = write(S).Sheets['6 Dec'];
  const v = a => ws[a] ? ws[a].v : undefined;
  assert.match(v('A5'), /^BREAKFAST MDR \d\d:\d\d-\d\d:\d\d$/);
  assert.strictEqual(v('A6'), 'ST #');
  assert.deepStrictEqual([v('C6'), v('D6')], ['Dela Cruz, Juan Miguel', 'Okoro, Chinedu Paul']);   /* leads */
  assert.deepStrictEqual([v('A7'), v('B7'), v('C7'), v('D7')], ['1', '3 - 4 - 5 - 6 - 7', 'CLOSED', 'CLOSED']);
  assert.strictEqual(ws.C7.s.fgColor.rgb, 'BFBFBF');
  assert.deepStrictEqual([v('A8'), v('C8'), v('D8')], ['2', 'Tan, Wei Ming', 'Mensah, Kwame Kofi']);
  assert.strictEqual(ws.A9.s.fgColor.rgb, 'DEEBF7');                                                   /* ST 3 in blue */
  /* the other MDR groups are in the right half */
  const right = Object.keys(ws).filter(k => /^[F-I]\d+$/.test(k)).map(k => String(ws[k].v));
  assert.ok(right.some(t => /^LUNCH MDR/.test(t)), right.join(' / '));
});

test('Crew Assigner skips the page with the stationed chart (the other dining room), and reads the other pages', () => {
  const { S } = build();
  const res = P.parseWorkbook(XLSX, write(S));
  assert.ok(res.skippedServices && res.skippedServices.some(x => /^BREAKFAST MDR/.test(x.title) && x.stations), JSON.stringify(res.warnings));
  const read = res.entries.map(e => e.name).sort();
  /* since Crew Assigner v3.7 the whole MDR page goes with its chart when other pages hold the rest */
  const want = S.days[ISO].assigns.filter(a => S.duties[a.duty].sheet !== 'MDR').map(a => S.crew[a.crew].name).sort();
  assert.deepStrictEqual(read, want);
});

test('with every room read, each name carries its station and tables', () => {
  const { S, bd } = build();
  const res = P.parseWorkbook(XLSX, write(S), { allRooms: true });
  const by = {}; res.entries.forEach(e => { (by[N.key(e.name)] = by[N.key(e.name)] || []).push(e); });
  const k = id => N.key(S.crew[id].name);
  assert.strictEqual(by[k('c2')][0].paper, 'ST 2');
  assert.strictEqual(by[k('c2')][0].tables.replace(/\s+/g, ' '), '8 - 9 - 10 - 11 - 12 - 13 - 14');
  assert.strictEqual(by[k('c7')][0].paper, 'PASTRY');
  assert.ok(by[k('c0')][0].lead && by[k('c1')][0].lead);
  assert.ok(by[k('c9')] && by[k('c10')] && by[k('c11')], 'people without a station are still on the sheet');
  assert.ok(!res.warnings.some(w => /unusual|no header/.test(w)), res.warnings.join('\n'));
  assert.strictEqual(Object.keys(by).length, S.days[ISO].assigns.length);
  assert.ok(M.chart(S, ISO, bd));
});

test('the exported chart imports back into the Scheduler with the same places', () => {
  const { S, bd } = build();
  const wb = write(S);
  const res = P.parseWorkbook(XLSX, wb, { allRooms: true });
  res.charts = M.readCharts(XLSX, wb, res);
  const S2 = JSON.parse(JSON.stringify(S)); delete S2.days[ISO];
  const plan = M.planImport(S2, res, {});
  assert.deepStrictEqual(plan.newDuties, []);
  assert.strictEqual(plan.chartDiffers, false);
  M.applyImport(S2, plan, {});
  const sig = X => M.chart(X, ISO, bd).rows.map(r => r.station.label + ':' + (r.closed ? 'closed' : r.crew.join(','))).join(' ');
  assert.strictEqual(sig(S2), sig(S));
  assert.deepStrictEqual(M.chart(S2, ISO, bd).free, M.chart(S, ISO, bd).free);
});

test('until someone has a station the duty prints as a plain group', () => {
  const { S, bd } = build();
  S.days[ISO].stations = {};
  const g = L.sheets(S, ISO)[0].halves.flat().find(x => x.duty === bd);
  assert.ok(!g.chart);
  const res = P.parseWorkbook(XLSX, write(S));
  assert.ok(res.entries.some(e => e.name === 'Tan, Wei Ming'));
});

/* the real schedule from the ship: only on the machine that has it (never committed, it holds real names) */
const REAL = path.join(__dirname, 'fixtures/real/schedule-2630.xlsx');
test('a real schedule: the Bordeaux breakfast chart with its closed stations', { skip: !fs.existsSync(REAL) && 'real file not here' }, () => {
  const wb = XLSX.readFile(REAL, { cellStyles: true, cellDates: true });
  const res = P.parseWorkbook(XLSX, wb, { allRooms: true });
  res.charts = M.readCharts(XLSX, wb, res);
  const rows = Object.values(res.charts)[0];
  assert.strictEqual(rows.length, 35);
  assert.strictEqual(rows.filter(r => r.closed).length, 7);
  const S = M.empty();
  const plan = M.planImport(S, res, {});
  assert.strictEqual(plan.kind, 'port');
  const g = plan.groups.find(x => x.chart);
  assert.strictEqual(S.duties[g.dutyId].name, 'BREAKFAST MDR');
  assert.strictEqual(g.start, 6 * 60 + 30);
  const decide = { __useChart: true }; Object.keys(plan.names).forEach(n => { decide[n] = 'new'; });
  M.applyImport(S, plan, decide);
  const c = M.chart(S, plan.iso, g.dutyId);
  assert.strictEqual(S.stations.length, 35);
  assert.strictEqual(c.rows.filter(r => r.closed).length, 7);
  assert.strictEqual(c.free.length, 0);
  assert.strictEqual(c.leads.length, 2);
  /* and it goes out again in the same shape */
  const ws = write2(S, plan.iso);
  assert.strictEqual(ws.A6.v, 'ST #');
});
function write2(S, iso) {
  const buf = XS.write(L.toWorkbook(XS, S, iso), { type: 'buffer', bookType: 'xlsx' });
  const wb = XLSX.read(buf, { type: 'buffer', cellStyles: true });
  return wb.Sheets[wb.SheetNames[0]];
}
