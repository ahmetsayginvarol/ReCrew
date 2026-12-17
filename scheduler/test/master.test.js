/* Master list import and name matching */
const test = require('node:test');
const assert = require('node:assert');
const N = require('../src/names.js');
const M = require('../src/master.js');

const list1 = [
  ['CREW LIST', null, null],
  ['Printed 01/12/2026'],
  [],
  ['Crew No.', 'LAST NAME', 'FIRST NAME', 'Rank', 'Dept.', 'Embarkation Date', 'Sign Off', 'Nationality', 'Cabin', 'Shoe size'],
  [10001, 'DELA CRUZ', 'JUAN MIGUEL', 'Waiter', 'Dining', '15/09/2026', '15/03/2027', 'PHL', 4123, 42],
  [10002, 'Okoro', 'Chinedu Paul', 'Jr. Waiter', 'Dining', '01/10/2026', '01/04/2027', 'NGA', 4124, 43],
  [10003, 'Tan', 'Wei Ming', 'Head Waiter', 'Dining', '20/08/2026', '20/02/2027', 'MYS', 4125, 41],
  [10004, 'Ramos', 'Ana Lisa', 'Bartender', 'Bar', '01/11/2026', '01/05/2027', 'PHL', 4126, 38],
  [10005, 'Mensah', 'Kwame Kofi', 'Asst. Waiter', 'Dining', '05/11/2026', '05/05/2027', 'GHA', 4127, 44],
  [null, null, null]
];

test('finds the header row and maps the columns by name', () => {
  const d = M.detect(list1, {});
  assert.strictEqual(d.row, 3);
  assert.deepStrictEqual(d.map.slice(0, 10), ['empNo', 'surname', 'given', 'position', 'department', 'signOn', 'signOff', 'nationality', 'cabin', null]);
  assert.ok(d.ok);
});

test('learns a correction and uses it next time', () => {
  const rows = [['Ref', 'Seaman', 'Post', 'Unit']];
  const d0 = M.detect(rows, {});
  assert.strictEqual(d0.ok, false);
  const learned = M.learn({}, rows[0], ['empNo', 'name', 'position', 'department']);
  const d1 = M.detect(rows, learned);
  assert.deepStrictEqual(d1.map, ['empNo', 'name', 'position', 'department']);
  assert.ok(d1.ok);
});

test('records: names as "Surname, Given", capitals tidied, dates day first', () => {
  const d = M.detect(list1, {});
  const r = M.records(list1, d.row, d.map);
  assert.strictEqual(r.length, 5);
  assert.deepStrictEqual(r[0], { row: 5, empNo: '10001', name: 'Dela Cruz, Juan Miguel', position: 'Waiter', department: 'Dining', signOn: '2026-09-15', signOff: '2027-03-15', cabin: '4123', nationality: 'PHL' });
});

test('dates in every common form', () => {
  assert.strictEqual(M.dateOf('2026-12-06'), '2026-12-06');
  assert.strictEqual(M.dateOf('06-Dec-26'), '2026-12-06');
  assert.strictEqual(M.dateOf('6 December 2026'), '2026-12-06');
  assert.strictEqual(M.dateOf('06.12.2026'), '2026-12-06');
  assert.strictEqual(M.dateOf('12/25/2026'), '2026-12-25');
  assert.strictEqual(M.dateOf(46362), '2026-12-06');
  assert.strictEqual(M.dateOf(new Date(2026, 11, 6)), '2026-12-06');
});

test('filter keeps my department', () => {
  const d = M.detect(list1, {});
  const r = M.records(list1, d.row, d.map).filter(x => M.inFilter(x, { departments: ['Dining'] }));
  assert.deepStrictEqual(r.map(x => x.empNo), ['10001', '10002', '10003', '10005']);
});

test('re-import shows exactly the changes and keeps notes, days off and aliases', () => {
  const d = M.detect(list1, {});
  const r1 = M.records(list1, d.row, d.map).filter(x => M.inFilter(x, { departments: ['Dining'] }));
  let n = 0; const newId = () => 'c' + (++n);
  let crew = M.apply({}, r1, M.diff({}, r1), {}, 1, newId);
  assert.strictEqual(Object.keys(crew).length, 4);
  const okoro = Object.values(crew).find(p => p.empNo === '10002');
  okoro.notes = 'Allergic to shellfish'; okoro.daysOff = ['2026-12-20']; okoro.aliases = ['okoro paul'];

  const list2 = JSON.parse(JSON.stringify(list1));
  list2[5][3] = 'Waiter';                          /* Okoro promoted */
  list2.splice(6, 1);                               /* Tan signed off */
  list2.push([10009, 'Biscocho', 'Apolinario', 'Waiter', 'Dining', '10/12/2026', '10/06/2027', 'PHL', 4130]);   /* joiner */
  list2[7] = [20005, 'Mensah', 'Kwame Kofi', 'Asst. Waiter', 'Dining', '05/11/2026', '05/05/2027', 'GHA', 4127];   /* new number */
  const r2 = M.records(list2, d.row, d.map).filter(x => M.inFilter(x, { departments: ['Dining'] }));
  const df = M.diff(crew, r2);
  assert.deepStrictEqual(df.added.map(i => r2[i].name), ['Biscocho, Apolinario']);
  assert.deepStrictEqual(df.gone.map(id => crew[id].name), ['Tan, Wei Ming']);
  assert.deepStrictEqual(df.changed.map(c => [crew[c.id].name, c.fields.map(f => f.f + ':' + f.to).join()]), [['Okoro, Chinedu Paul', 'position:Waiter']]);
  assert.deepStrictEqual(df.dups.map(x => [r2[x.i].empNo, crew[x.id].empNo]), [['20005', '10005']]);
  assert.strictEqual(df.same, 1);

  const mensahId = Object.values(crew).find(p => p.empNo === '10005').id;
  const crew2 = M.apply(crew, r2, df, { [df.dups[0].i + ':' + mensahId]: 'same' }, 2, newId);
  const ok2 = crew2[okoro.id];
  assert.strictEqual(ok2.position, 'Waiter');
  assert.strictEqual(ok2.notes, 'Allergic to shellfish');
  assert.deepStrictEqual(ok2.daysOff, ['2026-12-20']);
  assert.deepStrictEqual(ok2.aliases, ['okoro paul']);
  assert.strictEqual(crew2[mensahId].empNo, '20005');
  const tan = Object.values(crew2).find(p => p.name === 'Tan, Wei Ming');
  assert.strictEqual(tan.active, false);
  assert.strictEqual(Object.keys(crew2).length, 5);
  /* importing the same list again changes nothing */
  const again = M.diff(crew2, r2);
  assert.deepStrictEqual([again.added.length, again.gone.length, again.changed.length, again.dups.length, again.same], [0, 0, 0, 0, 4]);
});

test('name keys ignore order, commas, capitals, accents, brackets and roles', () => {
  assert.strictEqual(N.key('CRUZ, Juan Miguel (Jr. Waiter)'), N.key('Juan Miguel Cruz'));
  assert.strictEqual(N.key('Muñoz, José'), N.key('MUNOZ JOSE'));
  assert.notStrictEqual(N.key('Cruz, Juan'), N.key('Cruz, Juana'));
});

test('matching: exact, alias, suggestion for typos or a missing middle name, none for strangers', () => {
  const people = [
    { id: 'a', name: 'Dela Cruz, Juan Miguel' },
    { id: 'b', name: 'Okoro, Chinedu Paul', aliases: [N.key('Okoro Chinedu P')] },
    { id: 'c', name: 'Tan, Wei Ming' }
  ];
  assert.deepStrictEqual([N.match('DELA CRUZ, JUAN MIGUEL', people).how, N.match('DELA CRUZ, JUAN MIGUEL', people).id], ['exact', 'a']);
  assert.strictEqual(N.match('Okoro, Chinedu P.', people).how, 'alias');
  const t = N.match('Dela Cruz, Juan Migel', people);
  assert.deepStrictEqual([t.how, t.id], ['suggest', 'a']);
  const m = N.match('Dela Cruz, Juan', people);
  assert.deepStrictEqual([m.how, m.id], ['suggest', 'a']);
  assert.strictEqual(N.match('Smith, John', people).how, 'none');
});

test('a list headed like the ship\'s crew list: Dept4, Job4, Rank4, Date On, Date Leave', () => {
  const D = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
  const rows = [['No', 'StaffNo', 'Surname', 'Forenames', 'Dept4', 'Job4', 'Rank4', 'Date On', 'Join_Port', 'Gender', 'Cabin', 'Date Leave', 'Leave_port'],
    [1, '100001', 'Cruz', 'Juan Miguel', 'REST', 'RMGR', 'WTR', D(2026, 9, 24), 'Malta', 'Male', '4515', D(2027, 6, 30), 'Malta'],
    [2, '100002', 'Tan', 'Wei', 'GALL', '1CBT', '1CBU', D(2026, 11, 10), 'Malta', 'Male', '4612', null, null]];
  const d = M.detect(rows, {});
  const at = f => d.headers[d.map.indexOf(f)];
  assert.deepStrictEqual([at('empNo'), at('department'), at('position'), at('signOn'), at('signOff')], ['StaffNo', 'Dept4', 'Job4', 'Date On', 'Date Leave']);
  const r = M.records(rows, d.row, d.map);
  assert.deepStrictEqual([r[0].name, r[0].signOn, r[0].signOff, r[0].position], ['Cruz, Juan Miguel', '2026-09-24', '2027-06-30', 'RMGR']);
  assert.strictEqual(r[1].signOff, '');
});

test('headings the app did not know are not remembered as "not used" unless the manager said so', () => {
  const hdr = ['Surname', 'Forenames', 'Date On', 'Gender'];
  const auto = M.learn({ dateon: '' }, hdr, ['surname', 'given', null, null]);
  assert.strictEqual(auto.dateon, undefined);
  assert.strictEqual(auto.gender, undefined);
  const taught = M.learn({}, hdr, ['surname', 'given', null, null], true);
  assert.strictEqual(taught.dateon, '');
});

const REAL = require('path').join(__dirname, 'fixtures/real/master-dec16.xls');
test('the real crew list: every sign-on and sign-off date read', { skip: !require('fs').existsSync(REAL) && 'real file not here' }, () => {
  const X = require('xlsx');
  const rows = X.utils.sheet_to_json(X.readFile(REAL, { cellDates: true }).Sheets['All Crew'], { header: 1, raw: true, defval: null });
  const d = M.detect(rows, {});
  const r = M.records(rows, d.row, d.map);
  assert.ok(r.length > 800);
  assert.ok(r.every(x => /^\d{4}-\d\d-\d\d$/.test(x.signOn) && /^\d{4}-\d\d-\d\d$/.test(x.signOff)));
  assert.ok(r.every(x => x.signOn <= x.signOff));
});
