/* Day checks (availability, two places at once, rest with dinner) and making a day from a template */
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/model.js');
const T = require('../src/time.js');

function setup() {
  const S = M.empty();
  const add = (id, name, extra) => { S.crew[id] = Object.assign({ id, name, fromList: true, active: true, daysOff: [], aliases: [], notes: '' }, extra || {}); };
  add('a', 'Cruz, Juan');
  add('b', 'Okoro, Chinedu', { signOn: '2026-12-10' });
  add('c', 'Tan, Wei', { daysOff: ['2026-12-06'] });
  add('d', 'Mensah, Kwame', { signOff: '2026-12-08' });
  const duty = n => M.dutyList(S).find(d => d.name === n).id;
  return { S, duty };
}
const rules = (S, iso, crew) => M.checkDay(S, iso).filter(p => !crew || p.crew === crew).map(p => p.rule).sort();

test('availability: not yet on board, day off, signing off soon', () => {
  const { S, duty } = setup(), iso = '2026-12-06';
  M.newDay(S, iso, 'sea', '');
  ['a', 'b', 'c', 'd'].forEach(c => M.addAssign(S, iso, c, duty('BREAKFAST MDR')));
  assert.deepStrictEqual(rules(S, iso, 'a'), []);
  assert.deepStrictEqual(rules(S, iso, 'b'), ['notyet']);
  assert.deepStrictEqual(rules(S, iso, 'c'), ['dayoff']);
  assert.deepStrictEqual(rules(S, iso, 'd'), ['leaving']);
});

test('two places at once, dinner included', () => {
  const { S, duty } = setup(), iso = '2026-12-06';
  M.newDay(S, iso, 'sea', '');
  M.addAssign(S, iso, 'a', duty('BREAKFAST MDR'));        /* 07:00-11:00 */
  M.addAssign(S, iso, 'a', duty('LUNCH W.F.M'));          /* 09:30-11:00 & 11:30-16:00 */
  assert.ok(rules(S, iso, 'a').includes('clash'));
  const { S: S2, duty: duty2 } = setup();
  M.newDay(S2, iso, 'sea', '');
  M.addAssign(S2, iso, 'a', duty2('LUNCH MDR'), [[15 * 60, 17 * 60]]);
  assert.ok(rules(S2, iso, 'a').includes('clash'), 'runs into dinner at 16:40');
});

test('breakfast + lunch + dinner breaks MLC; the same without dinner does not', () => {
  const { S, duty } = setup();
  for (let i = 0; i < 3; i++) {
    const iso = T.addDays('2026-12-05', i);
    M.newDay(S, iso, 'sea', '');
    M.addAssign(S, iso, 'a', duty('BREAKFAST HC ON DUTY'));   /* 05:30-11:30 */
    M.addAssign(S, iso, 'a', duty('HC SERVICE'), [[11 * 60 + 45, 16 * 60]]);   /* a 15 min break is not rest */
  }
  const r = rules(S, '2026-12-06', 'a');
  assert.ok(r.includes('gap14') && r.includes('rest24'), r.join());
  for (let i = 0; i < 3; i++) S.days[T.addDays('2026-12-05', i)].dinner.a = false;
  assert.deepStrictEqual(rules(S, '2026-12-06', 'a'), []);
});

test('rest is checked across the days around the one being planned', () => {
  const { S, duty } = setup();
  M.newDay(S, '2026-12-05', 'sea', '');
  M.newDay(S, '2026-12-06', 'port', '');
  S.crew.a.dinner = true;
  /* dinner till 23:00 on the 5th, then the 05:30 opening on the 6th and lunch to 16:00: 6h30 rest overnight */
  M.addAssign(S, '2026-12-06', 'a', duty('BREAKFAST MDR OPENING'));   /* port: 05:30-09:30 */
  M.addAssign(S, '2026-12-06', 'a', duty('LUNCH W.F.M'), [[11 * 60, 16 * 60]]);
  const r = M.checkDay(S, '2026-12-06').filter(p => p.crew === 'a');
  assert.ok(r.some(p => p.rule === 'rest24'), JSON.stringify(r));
});

test('a new day takes the team of another day, with the new kind of day\'s times', () => {
  const { S, duty } = setup();
  M.newDay(S, '2026-12-09', 'sea', '');
  const x = M.addAssign(S, '2026-12-09', 'a', duty('BELLBOX PANTRY WITH 1/2 BREAK'));
  x.lead = true;
  M.addAssign(S, '2026-12-09', 'd', duty('BREAKFAST MDR'));
  M.addAssign(S, '2026-12-09', 'b', duty('LUNCH MDR'), [[12 * 60, 14 * 60]]);
  const skipped = M.newDay(S, '2026-12-10', 'port', 'St Lucia', '2026-12-09');
  const day = S.days['2026-12-10'];
  const a = day.assigns.find(z => z.crew === 'a');
  assert.strictEqual(T.rangesText(a.ranges), '06:00-12:00');   /* port-day pantry hours */
  assert.strictEqual(a.lead, true);
  assert.strictEqual(T.rangesText(day.assigns.find(z => z.crew === 'b').ranges), '12:00-14:00');   /* personal hours kept */
  assert.deepStrictEqual(skipped, [{ crew: 'd', why: 'signedoff' }]);
});

test('coverage counts people per slot against the target inside the duty hours', () => {
  const { S, duty } = setup(), iso = '2026-12-06';
  M.newDay(S, iso, 'sea', '');
  const id = duty('HC SERVICE');
  S.duties[id].target.sea = 2;
  M.addAssign(S, iso, 'a', id);
  const c = M.coverage(S, iso)[id];
  const at = t => c.find(s => s.t === t);
  assert.deepStrictEqual([at(11 * 60 + 30).n, at(11 * 60 + 30).target], [1, 2]);
  assert.deepStrictEqual([at(14 * 60).n, at(14 * 60).target], [0, 0]);
});

test('duties new to the templates keep the order they have in the imported file', () => {
  const { S } = setup();
  const res = { meta: { date: new Date(2026, 11, 6, 12), sea: 'SEA DAY' }, warnings: [],
    blocks: [{ key: 'b1', title: 'EARLY TEAM 05:30-09:30', sheet: 'dec 6' }, { key: 'b2', title: 'LUNCH MDR 11:30-14:30', sheet: 'dec 6' }, { key: 'b3', title: 'LATE LUNCH 13:00-15:00', sheet: 'dec 6' }],
    entries: [{ name: 'Cruz, Juan', blockKey: 'b1' }, { name: 'Cruz, Juan', blockKey: 'b2' }, { name: 'Tan, Wei', blockKey: 'b3' }] };
  M.applyImport(S, M.planImport(S, res, {}), {});
  const names = M.dutyList(S).map(d => d.name);
  assert.ok(names.indexOf('EARLY TEAM') < names.indexOf('LUNCH MDR'), names.join());
  assert.strictEqual(names.indexOf('LATE LUNCH'), names.indexOf('LUNCH MDR') + 1, names.join());
  assert.deepStrictEqual(M.dutyList(S).map(d => d.order), names.map((n, i) => i));
});

test('a board or dinner saved as ending at 00:00 is read as ending at midnight', () => {
  const S = M.empty();
  S.settings.view.to = 0; S.settings.dinner.to = 0;
  M.upgrade(S);
  assert.strictEqual(S.settings.view.to, 1440);
  assert.strictEqual(S.settings.dinner.to, 1440);
  const S2 = M.empty(); S2.settings.view = { from: 600, to: 300 };
  M.upgrade(S2);
  assert.deepStrictEqual(S2.settings.view, { from: 300, to: 1410 }, 'back to the usual board');
});

test('crew in charge of a venue: off the schedule from a day on, their duties from then on taken off', () => {
  const S = M.empty();
  S.crew.a = { id: 'a', name: 'Lead, Ana', position: 'Head Waiter', fromList: true, active: true, daysOff: [], aliases: [], notes: '' };
  S.crew.b = { id: 'b', name: 'Other, Bo', position: 'Waiter', fromList: true, active: true, daysOff: [], aliases: [], notes: '' };
  const bd = M.dutyList(S).find(d => d.name === 'BREAKFAST MDR').id;
  for (const iso of ['2026-12-05', '2026-12-06', '2026-12-07']) { M.newDay(S, iso, 'sea', ''); M.addAssign(S, iso, 'a', bd); M.addAssign(S, iso, 'b', bd); }
  M.place(S, '2026-12-07', bd, S.stations[0].id, 0, 'a');
  const out = M.setInCharge(S, 'a', true, 'Crown Grill', '2026-12-06');
  assert.deepStrictEqual(out.days, ['2026-12-06', '2026-12-07']);
  assert.ok(S.days['2026-12-05'].assigns.some(a => a.crew === 'a'), 'days before stay as they were');
  assert.ok(!S.days['2026-12-07'].assigns.some(a => a.crew === 'a'));
  assert.ok(!(S.days['2026-12-07'].stations[bd][S.stations[0].id].crew || []).includes('a'), 'off the station too');
  assert.deepStrictEqual(M.available(S, S.crew.a, '2026-12-08'), { ok: false, why: 'incharge' });
  assert.strictEqual(S.crew.a.inChargeOf, 'Crown Grill');
  const r = M.assignMany(S, '2026-12-06', ['a', 'b'], bd);
  assert.deepStrictEqual(r.skipped.map(x => x.why), ['incharge', 'already']);
  /* their page's duty is theirs only */
  const icd = M.dutyList(S).find(d => d.sheet === 'InCharge').id;
  assert.ok(M.available(S, S.crew.a, '2026-12-06', icd).ok);
  assert.strictEqual(M.available(S, S.crew.b, '2026-12-06', icd).why, 'notincharge');
  M.addAssign(S, '2026-12-06', 'a', icd);
  assert.ok(!M.checkDay(S, '2026-12-06').some(p => p.crew === 'a' && p.sev === 'hard'), 'no problem on their own page');
  M.addAssign(S, '2026-12-06', 'b', icd);
  assert.ok(M.checkDay(S, '2026-12-06').some(p => p.crew === 'b' && p.rule === 'notincharge'));
  M.setInCharge(S, 'a', false, '', '2026-12-06');
  assert.ok(!S.days['2026-12-06'].assigns.some(x => x.crew === 'a' && x.duty === icd), 'unticked: off their page');
  assert.ok(M.available(S, S.crew.a, '2026-12-08').ok, 'back on the schedule');
  assert.strictEqual(S.crew.a.inChargeOf, 'Crown Grill', 'the venue is remembered');
});

test('medical off until a date and time: whole days off, the last day from that time, ends by itself', () => {
  const S = M.empty();
  S.crew.a = { id: 'a', name: 'Sick, Ana', position: 'Waiter', fromList: true, active: true, daysOff: [], aliases: [], notes: '' };
  const bd = M.dutyList(S).find(d => d.name === 'BREAKFAST MDR').id, lm = M.dutyList(S).find(d => d.name === 'LUNCH MDR').id;
  for (const iso of ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']) { M.newDay(S, iso, 'sea', ''); M.addAssign(S, iso, 'a', bd); M.addAssign(S, iso, 'a', lm); }
  const out = M.setMedical(S, 'a', true, '2026-12-07T11:00', '2026-12-06');
  assert.deepStrictEqual(out.days, ['2026-12-06', '2026-12-07']);
  const on = iso => S.days[iso].assigns.filter(x => x.crew === 'a').map(x => S.duties[x.duty].name);
  assert.deepStrictEqual(on('2026-12-05'), ['BREAKFAST MDR', 'LUNCH MDR'], 'before: as it was');
  assert.deepStrictEqual(on('2026-12-06'), [], 'a whole day off');
  assert.deepStrictEqual(on('2026-12-07'), ['LUNCH MDR'], 'the last day: lunch at 11:30 stays, breakfast goes');
  assert.deepStrictEqual(on('2026-12-08'), ['BREAKFAST MDR', 'LUNCH MDR'], 'after: back');
  assert.strictEqual(M.available(S, S.crew.a, '2026-12-06').why, 'medical');
  assert.ok(M.available(S, S.crew.a, '2026-12-07').ok);
  assert.ok(!M.worksDinner(S, 'a', '2026-12-06'), 'no dinner while off');
  /* on the last day, a duty before 11:00 is flagged */
  M.addAssign(S, '2026-12-07', 'a', bd);
  assert.ok(M.checkDay(S, '2026-12-07').some(p => p.crew === 'a' && p.rule === 'medical' && /until 11:00/.test(p.text)));
  assert.strictEqual(M.medicalText(S.crew.a), 'Mon 7 Dec 11:00');
  M.setMedical(S, 'a', false);
  assert.ok(M.available(S, S.crew.a, '2026-12-06').ok, 'unticked');
});
