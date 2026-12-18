/* The crew card's record (days, duties, hours), picking several people onto a duty, clearing the board, and
   card edits that the next master list import keeps. */
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/model.js');
const MS = require('../src/master.js');

function build() {
  const S = M.empty();
  ['Tan, Wei Ming', 'Okoro, Chinedu', 'Ramos, Ana Lisa', 'Silva, Bruno'].forEach((n, i) => {
    S.crew['c' + i] = { id: 'c' + i, name: n, fromList: true, active: true, daysOff: [], aliases: [], notes: '', position: 'Waiter', empNo: '10' + i, signOn: '2026-12-01' };
  });
  const id = n => M.dutyList(S).find(d => d.name === n).id;
  M.newDay(S, '2026-12-05', 'sea', '');
  M.addAssign(S, '2026-12-05', 'c0', id('BREAKFAST MDR'));        /* 07:00-11:00 */
  M.addAssign(S, '2026-12-05', 'c0', id('HC SERVICE'));           /* 11:30-13:30 */
  M.newDay(S, '2026-12-06', 'port', 'St Lucia');
  M.addAssign(S, '2026-12-06', 'c0', id('BREAKFAST MDR'));        /* 06:30-09:30 */
  M.newDay(S, '2026-12-07', 'sea', '');
  S.crew.c0.daysOff = ['2026-12-07'];
  return { S, id };
}

test('history: every planned day with duties and hours (dinner counts), days off too', () => {
  const { S } = build();
  const h = M.crewHistory(S, 'c0');
  assert.deepStrictEqual(h.map(x => x.iso), ['2026-12-07', '2026-12-06', '2026-12-05']);
  assert.strictEqual(h[0].off, true); assert.strictEqual(h[0].items.length, 0);
  assert.deepStrictEqual(h[2].items.map(i => i.name), ['BREAKFAST MDR', 'HC SERVICE']);
  const din = S.settings.dinner.to - S.settings.dinner.from;          /* 6h20 */
  assert.strictEqual(h[2].minutes, 240 + 120 + din);
  assert.strictEqual(h[1].minutes, 180 + din);
  assert.deepStrictEqual(M.crewHistory(S, 'c3'), []);
});

test('totals: 7 and 30 days up to a day, days worked since sign-on, duties by count', () => {
  const { S } = build();
  const din = S.settings.dinner.to - S.settings.dinner.from;
  const t = M.crewTotals(S, 'c0', '2026-12-07');
  assert.strictEqual(t.d7, 240 + 120 + 180 + 2 * din);
  assert.strictEqual(t.days, 2); assert.strictEqual(t.off, 1);
  assert.deepStrictEqual(t.byDuty, { 'BREAKFAST MDR': 2, 'HC SERVICE': 1 });
  /* only the days up to the one asked */
  assert.strictEqual(M.crewTotals(S, 'c0', '2026-12-05').days, 1);
  /* the 7 days to 12 Dec hold 6 Dec only */
  assert.strictEqual(M.crewTotals(S, 'c0', '2026-12-12').d7, 180 + din);
});

test('several onto a duty: who joined and who not, and why', () => {
  const { S, id } = build();
  S.crew.c2.daysOff = ['2026-12-05'];
  const r = M.assignMany(S, '2026-12-05', ['c0', 'c1', 'c2', 'c3'], id('BREAKFAST MDR'));
  assert.deepStrictEqual(r.added, ['c1', 'c3']);
  assert.deepStrictEqual(r.skipped, [{ crew: 'c0', why: 'already' }, { crew: 'c2', why: 'dayoff' }]);
  const r2 = M.assignMany(S, '2026-12-06', ['c1'], id('SHORESIDE WATER STATION'));
  assert.deepStrictEqual(r2.added, ['c1']);
  const r3 = M.assignMany(S, '2026-12-05', ['c1'], id('SHORESIDE WATER STATION'));   /* no sea-day times */
  assert.deepStrictEqual(r3.skipped, [{ crew: 'c1', why: 'notimes' }]);
});

test('clear the board: everyone off, charts and dinner changes too; the day stays', () => {
  const { S, id } = build();
  const d = S.days['2026-12-05'];
  M.place(S, '2026-12-05', id('BREAKFAST MDR'), S.stations[1].id, 0, 'c0');
  d.dinner.c0 = false;
  assert.strictEqual(M.clearDay(S, '2026-12-05'), 2);
  assert.deepStrictEqual([d.assigns, d.stations, d.dinner], [[], {}, {}]);
  assert.strictEqual(d.kind, 'sea');
});

test('edited on the card: the next master list import keeps those fields, updates the rest', () => {
  const { S } = build();
  S.crew.c0.position = 'Head Waiter'; S.crew.c0.own = { position: true };
  const recs = Object.values(S.crew).map((p, i) => ({ row: i + 2, name: p.name, empNo: p.empNo, position: 'Waiter', department: 'DINING', signOn: '2026-12-01', signOff: '', cabin: '', nationality: '' }));
  const d = MS.diff(S.crew, recs);
  const c0 = d.changed.find(x => x.id === 'c0');
  assert.ok(c0 && !c0.fields.some(f => f.f === 'position'), JSON.stringify(c0));
  const out = MS.apply(S.crew, recs, d, {}, 1, () => 'n');
  assert.strictEqual(out.c0.position, 'Head Waiter');
  assert.strictEqual(out.c0.department, 'DINING');
  assert.strictEqual(out.c1.department, 'DINING');
});

test('skills: presets in groups, older saves get them, added once by name, deleted off everyone', () => {
  const S = M.empty();
  assert.ok(S.skills.length >= 40);
  assert.deepStrictEqual([...new Set(S.skills.map(k => k.group))], M.SKILL_GROUPS);
  for (const n of ['Upseller', 'Welcoming', 'Fast', 'Smiley', 'Greeter', 'Knowledgeable']) assert.ok(S.skills.some(k => k.name === n), n);
  const old = JSON.parse(JSON.stringify(S)); delete old.skills;
  assert.strictEqual(M.upgrade(old).skills.length, S.skills.length);
  const k = M.addSkill(S, '  Sushi   bar ', 'Know-how');
  assert.strictEqual(k.name, 'Sushi bar');
  assert.strictEqual(M.addSkill(S, 'sushi BAR').id, k.id, 'the same name is not added twice');
  assert.strictEqual(M.addSkill(S, '   '), null);
  S.crew.a = { id: 'a', name: 'Tan, Wei', skills: [k.id, S.skills[0].id] };
  S.crew.b = { id: 'b', name: 'Kim, Min', skills: [S.skills[0].id] };
  assert.strictEqual(M.skillName(S, k.id), 'Sushi bar');
  assert.strictEqual(M.removeSkill(S, k.id), 1);
  assert.deepStrictEqual(S.crew.a.skills, [S.skills[0].id]);
  assert.ok(!S.skills.some(x => x.id === k.id));
});

test('skills: a save with the first presets gets the new ones; skills someone has, or added by hand, stay', () => {
  const O = M.empty(); delete O.skillsV;
  O.skills = [{ id: 'k1', name: 'Waiter (table service)', group: 'Service' }, { id: 'k11', name: 'Pastry', group: 'Posts & stations' },
    { id: 'k33', name: 'English', group: 'Languages' }, { id: 'kx', name: 'Sushi bar', group: 'Posts & stations' }];
  O.crew = { a: { id: 'a', name: 'Tan, Wei', skills: ['k11', 'k33'] } };
  M.upgrade(O);
  const names = O.skills.map(k => k.name);
  assert.ok(names.includes('Upseller') && names.includes('Greeter'));
  assert.ok(!names.includes('Waiter (table service)'), 'an old preset nobody has is gone');
  assert.ok(names.includes('Pastry') && names.includes('Sushi bar'));
  assert.strictEqual(O.skills.find(k => k.name === 'English').id, 'k33', 'same name, same id: people keep it');
  assert.deepStrictEqual(O.crew.a.skills, ['k11', 'k33']);
  const n = O.skills.length; M.upgrade(O); assert.strictEqual(O.skills.length, n, 'once');
});
