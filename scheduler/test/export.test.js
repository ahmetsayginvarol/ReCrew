/* The exported Excel file must be read by Crew Assigner's reader with every name in the right group,
   and imported back into the Scheduler as the same day. */
const test = require('node:test');
const assert = require('node:assert');
const XS = require('xlsx-js-style');
const XLSX = require('xlsx');
const P = require('../../src/parser.js');
const T = require('../src/time.js');
const M = require('../src/model.js');
const L = require('../src/layout.js');
const N = require('../src/names.js');

const NAMES = ['Dela Cruz, Juan Miguel', 'Okoro, Chinedu Paul', 'Tan, Wei Ming', 'Mensah, Kwame Kofi', 'Biscocho, Apolinario',
  'Liberona Lorca, Jorge Eduardo', 'Ramos, Ana Lisa', 'Newman, Kelly Ann', 'Malto, Alex Molina', 'Dias, Anthony', 'Muñoz, José Luis',
  "O'Brien, Patrick", 'Van Der Berg, Pieter', 'Nguyen, Thi Hoa', 'Kowalski, Anna Maria', 'Fernandes, Rui', 'Santos, Maria Clara',
  'Abalos, Ner Magnolia Zarah', 'Silva, Bruno', 'Ali, Mohammed', 'Kim, Min Jun', 'Perera, Kasun', 'Garcia, Lucia', 'Smith, John'];

function build() {
  const S = M.empty();
  NAMES.forEach((n, i) => { S.crew['c' + i] = { id: 'c' + i, name: n, fromList: true, active: true, daysOff: [], aliases: [], notes: '' }; });
  M.newDay(S, '2026-12-06', 'port', 'St Lucia');
  const ds = M.dutyList(S);
  let i = 0;
  ds.forEach(d => {
    if (!d.ranges.port.length || d.sheet === 'InCharge') return;
    for (let k = 0; k < 2 && i < NAMES.length; k++, i++) M.addAssign(S, '2026-12-06', 'c' + i, d.id);
  });
  const day = S.days['2026-12-06'];
  day.assigns[0].lead = true;
  day.assigns[3].ranges = [[6 * 60 + 30, 10 * 60 + 30]];   /* personal hours */
  day.assigns[4].note = 'Trainee';
  /* someone on two duties */
  M.addAssign(S, '2026-12-06', 'c0', ds.find(d => d.name === 'LUNCH MDR').id);
  return S;
}

function roundTrip(S, iso) {
  const buf = XS.write(L.toWorkbook(XS, S, iso), { type: 'buffer', bookType: 'xlsx' });
  const wb = XLSX.read(buf, { type: 'buffer', cellStyles: true, cellDates: true, cellFormula: true, bookFiles: true });
  return { res: P.parseWorkbook(XLSX, wb), buf };
}

test('Crew Assigner reads every name under the right header, leads as leads', () => {
  const S = build(), iso = '2026-12-06', day = S.days[iso];
  const { res } = roundTrip(S, iso);
  assert.deepStrictEqual(res.warnings, []);
  const title = {}; res.blocks.forEach(b => { title[b.key] = b.title; });
  const got = res.entries.map(e => [N.key(e.name), T.stripTimes(title[e.blockKey]), !!e.lead]).sort().map(x => x.join('|'));
  const want = day.assigns.map(a => [N.key(S.crew[a.crew].name), S.duties[a.duty].name, !!a.lead]).sort().map(x => x.join('|'));
  assert.deepStrictEqual(got, want);
  /* date, port and kind of day */
  assert.strictEqual(new Date(res.meta.date).getDate(), 6);
  assert.strictEqual(res.meta.port, 'St Lucia');
  assert.match(res.meta.sea, /PORT/);
  /* personal hours come through as the person's own hours */
  const own = res.entries.find(e => N.key(e.name) === N.key(S.crew[day.assigns[3].crew].name));
  assert.strictEqual(T.rangesText(T.parseRanges(own.hours)), '06:30-10:30');
});

test('headers are written in one consistent 24-hour form', () => {
  const S = build();
  const { res } = roundTrip(S, '2026-12-06');
  res.blocks.forEach(b => assert.match(b.title, /^[A-Z0-9 ./]+ \d{2}:\d{2}-\d{2}:\d{2}( & \d{2}:\d{2}-\d{2}:\d{2})*$/, b.title));
  assert.ok(res.blocks.some(b => b.title === 'LUNCH W.F.M 09:30-11:00 & 11:30-16:00'));
});

test('the exported file imports back into the Scheduler as the same day', () => {
  const S = build(), iso = '2026-12-06';
  const { res } = roundTrip(S, iso);
  const S2 = JSON.parse(JSON.stringify(S));
  delete S2.days[iso];
  const plan = M.planImport(S2, res, {});
  assert.strictEqual(plan.iso, iso);
  assert.strictEqual(plan.kind, 'port');
  assert.deepStrictEqual(plan.newDuties, []);
  assert.ok(Object.values(plan.names).every(x => x.match.how === 'exact'));
  M.applyImport(S2, plan, {});
  const sig = s => s.days[iso].assigns.map(a => [a.crew, a.duty, T.rangesText(a.ranges), a.lead, a.note].join('|')).sort();
  assert.deepStrictEqual(sig(S2), sig(S));
});

test('one page per sheet: MDR, WFM, Others, halves balanced', () => {
  const S = build();
  const sh = L.sheets(S, '2026-12-06');
  assert.deepStrictEqual(sh.map(s => s.sheet), ['MDR', 'WFM', 'Others']);
  sh.forEach(s => {
    const a = s.halves[0].reduce((n, g) => n + g.lines, 0), b = s.halves[1].reduce((n, g) => n + g.lines, 0);
    assert.ok(Math.abs(a - b) <= Math.max(...s.halves.flat().map(g => g.lines)), s.sheet + ' halves ' + a + '/' + b);
  });
  const { res } = roundTrip(S, '2026-12-06');
  assert.deepStrictEqual(res.sheets, ['6 Dec', '6 Dec WFM', '6 Dec Others']);
});

test('leads of the first group in each half stay with their group', () => {
  const S = build(), iso = '2026-12-06', day = S.days[iso];
  /* every group gets a lead, and one group has a single member */
  const byDuty = {};
  day.assigns.forEach(a => { (byDuty[a.duty] = byDuty[a.duty] || []).push(a); });
  Object.values(byDuty).forEach(as => { as[0].lead = true; });
  const lone = M.dutyList(S).find(d => d.name === 'HC SERVICE').id;
  day.assigns = day.assigns.filter(a => a.duty !== lone || a.lead);
  M.addAssign(S, iso, 'c23', lone);
  const { res } = roundTrip(S, iso);
  assert.deepStrictEqual(res.meta.leads.filter(n => !Object.values(S.settings.sheets).includes(n)), []);
  const title = {}; res.blocks.forEach(b => { title[b.key] = b.title; });
  const got = res.entries.map(e => [N.key(e.name), T.stripTimes(title[e.blockKey]), !!e.lead].join('|')).sort();
  const want = day.assigns.map(a => [N.key(S.crew[a.crew].name), S.duties[a.duty].name, !!a.lead].join('|')).sort();
  assert.deepStrictEqual(got, want);
});
