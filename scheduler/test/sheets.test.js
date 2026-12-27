/* Three pages (MDR, W.F.M, Others), the W.F.M and Others pages from the earliest duty to the latest;
   waiters and junior waiters on the two sides of the MDR station chart. */
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/model.js');
const L = require('../src/layout.js');
const PDF = require('../src/pdf.js');
const { jsPDF } = require('jspdf');

test('waiter or junior waiter, from the position as written', () => {
  for (const p of ['WTR', 'Waiter', 'waitress', 'Sr. Waiter']) assert.strictEqual(M.roleOf(p), 'waiter', p);
  for (const p of ['JWTR', 'Jr. Waiter', 'Junior Waiter', 'Asst Waiter', 'Assistant Waiter']) assert.strictEqual(M.roleOf(p), 'junior', p);
  for (const p of ['Head Waiter', 'Capo', 'BART', '', undefined, 'Junior Officer']) assert.strictEqual(M.roleOf(p), '', String(p));
});

test('defaults and old saves: what is not W.F.M related goes to the Others page, once', () => {
  const S = M.empty(), by = n => M.dutyList(S).find(d => d.name === n);
  assert.strictEqual(by('QUARANTINE TEAM').sheet, 'Others');
  assert.strictEqual(by('BELLBOX PANTRY WITH 1/2 BREAK').sheet, 'Others');
  assert.strictEqual(by('LUNCH W.F.M').sheet, 'WFM');
  assert.strictEqual(by('HC SERVICE').sheet, 'WFM');
  /* a save from before */
  const old = JSON.parse(JSON.stringify(S));
  delete old.othersSheet; delete old.settings.sheets.Others;
  Object.values(old.duties).forEach(d => { if (d.sheet === 'Others') d.sheet = 'WFM'; });
  M.upgrade(old);
  assert.strictEqual(old.duties[by('QUARANTINE TEAM').id].sheet, 'Others');
  assert.strictEqual(old.duties[by('BREAKFAST HC ON DUTY').id].sheet, 'WFM');
  assert.strictEqual(old.settings.sheets.Others, 'OTHER DUTIES');
  /* moved back by hand: it stays */
  old.duties[by('QUARANTINE TEAM').id].sheet = 'WFM';
  M.upgrade(old);
  assert.strictEqual(old.duties[by('QUARANTINE TEAM').id].sheet, 'WFM');
});

function day() {
  const S = M.empty(), iso = '2026-12-06';
  for (let i = 0; i < 20; i++) S.crew['c' + i] = { id: 'c' + i, name: 'Crew' + String.fromCharCode(65 + i) + ', Ann', position: i % 2 ? 'JWTR' : 'WTR', fromList: true, active: true, daysOff: [], aliases: [], notes: '' };
  M.newDay(S, iso, 'sea', '');
  let n = 0;
  M.dutyList(S).forEach(d => { if (M.hours(d, 'sea').length && d.sheet !== 'InCharge') { M.addAssign(S, iso, 'c' + n++, d.id); M.addAssign(S, iso, 'c' + n++, d.id); } });
  return { S, iso };
}

test('the W.F.M and Others pages run from the earliest duty to the latest', () => {
  const { S, iso } = day();
  const sh = L.sheets(S, iso);
  assert.deepStrictEqual(sh.map(s => s.sheet), ['MDR', 'WFM', 'Others']);
  sh.filter(s => s.sheet !== 'MDR').forEach(s => {
    const gs = s.halves[0].concat(s.halves[1]);
    const starts = gs.map(g => g.start);
    assert.deepStrictEqual(starts, starts.slice().sort((a, b) => a - b), s.sheet + ': ' + gs.map(g => g.header).join(' | '));
  });
  const wfm = sh[1].halves[0].concat(sh[1].halves[1]).map(g => g.name);
  assert.deepStrictEqual(wfm, ['BREAKFAST HC ON DUTY', 'TEA TIME HC ON DUTY', 'LUNCH W.F.M', 'HC SERVICE']);
  const oth = sh[2].halves[0].concat(sh[2].halves[1]).map(g => g.name);
  assert.deepStrictEqual(oth, ['QUARANTINE TEAM', 'BELLBOX PANTRY WITH 1/2 BREAK']);
  /* the PDF keeps that order too */
  const pg = PDF.layout(S, iso, { doc: new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }) });
  assert.deepStrictEqual(pg.map(p => p.sheet), ['MDR', 'WFM', 'Others']);
});

test('printed station chart: ST | waiter | tables | junior waiter; crew without a station are not printed', () => {
  const { S, iso } = day(), bd = M.dutyList(S).find(d => d.name === 'BREAKFAST MDR').id;
  ['c20', 'c21'].forEach((c, i) => { S.crew[c] = { id: c, name: (i ? 'Junior' : 'Senior') + ', Pat', position: i ? 'JWTR' : 'WTR', fromList: true, active: true, daysOff: [], aliases: [], notes: '' }; M.addAssign(S, iso, c, bd); });
  M.place(S, iso, bd, S.stations[1].id, 0, 'c20'); M.place(S, iso, bd, S.stations[1].id, 1, 'c21');
  const pg = PDF.layout(S, iso, { doc: new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }) })[0];
  const t = v => pg.ops.find(o => o.t === 'text' && (o.full === v || o.v === v));
  const w = t('Senior, Pat'), st = pg.ops.find(o => o.kind === 'label' && o.full === S.stations[1].label), j = t('Junior, Pat');
  assert.ok(w && st && j);
  assert.ok(st.x < w.x && w.x < j.x, [st.x, w.x, j.x].join(' < '));
  assert.ok(t('ST').x < t('WAITER').x && t('WAITER').x < t('TABLES').x && t('TABLES').x < t('JUNIOR WAITER').x);
  /* the rest of BREAKFAST MDR has no station: left off the printout, and off the head count */
  assert.ok(!pg.ops.some(o => o.t === 'text' && /^Crew[A-T], Ann$/.test(o.full || o.v) && S.days[iso].assigns.some(a => a.duty === bd && S.crew[a.crew].name === (o.full || o.v))));
  assert.ok(pg.ops.some(o => o.t === 'text' && o.v === '2 people'), 'only the placed two are counted');
});

test('the W.F.M page in two parts by each person\'s hours: breakfast, then lunch from a column of its own', () => {
  const sv = rs => Object.keys(L.services(rs)).sort().join('+');
  assert.strictEqual(sv([[570, 660], [690, 900]]), 'breakfast+lunch', '09:30-11:00 & 11:30-15:00');
  assert.strictEqual(sv([[330, 690]]), 'breakfast', '05:30-11:30');
  assert.strictEqual(sv([[390, 660], [900, 960]]), 'breakfast', 'tea time 06:30-11:00 & 15:00-16:00');
  assert.strictEqual(sv([[690, 810]]), 'lunch', '11:30-13:30');
  assert.strictEqual(sv([[960, 1020]]), 'lunch', 'nothing in either: by its start');
  const { S, iso } = day();
  /* one LUNCH W.F.M person works lunch only */
  const lw = M.dutyList(S).find(d => d.name === 'LUNCH W.F.M').id;
  const late = S.days[iso].assigns.find(a => a.duty === lw); late.ranges = [[720, 900]];
  const pg = PDF.layout(S, iso, { doc: new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }) }).find(p => p.sheet === 'WFM');
  const sec = pg.ops.filter(o => o.kind === 'section');
  assert.deepStrictEqual(sec.map(o => o.v), ['BREAKFAST', 'LUNCH']);
  assert.ok(sec[1].x > sec[0].x, 'lunch in a column of its own');
  const side = o => (o.x < sec[1].x ? 'B' : 'L');
  const heads = n => pg.ops.filter(o => o.t === 'text' && (o.full === n || o.v === n)).map(side).sort().join('');
  assert.strictEqual(heads('BREAKFAST HC ON DUTY'), 'B');
  assert.strictEqual(heads('TEA TIME HC ON DUTY'), 'B');
  assert.strictEqual(heads('LUNCH W.F.M'), 'BL', 'in both parts');
  assert.strictEqual(heads('HC SERVICE'), 'L');
  /* each part shows the hours of its own service */
  assert.ok(pg.ops.some(o => o.v === '09:30-11:00' && side(o) === 'B'));
  assert.ok(pg.ops.some(o => o.v === '11:30-16:00' && side(o) === 'L'));
  assert.ok(pg.ops.some(o => o.v === '06:30-11:00 & 15:00-16:00' && side(o) === 'B'), 'hours in neither service stay');
  const names = n => pg.ops.filter(o => o.kind === 'name' && o.full === n).map(side).sort().join('');
  const other = S.days[iso].assigns.find(a => a.duty === lw && a !== late);
  assert.strictEqual(names(S.crew[other.crew].name), 'BL');
  assert.strictEqual(names(S.crew[late.crew].name), 'L', 'lunch hours only: lunch only');
  /* the other pages have no such parts */
  assert.ok(!PDF.layout(S, iso, { doc: new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }) }).filter(p => p.sheet !== 'WFM').some(p => p.ops.some(o => o.kind === 'section')));
});
