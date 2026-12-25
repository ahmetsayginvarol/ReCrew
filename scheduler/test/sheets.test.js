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
  M.dutyList(S).forEach(d => { if (M.hours(d, 'sea').length) { M.addAssign(S, iso, 'c' + n++, d.id); M.addAssign(S, iso, 'c' + n++, d.id); } });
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

test('the W.F.M page in two parts: breakfast, then lunch from a column of its own', () => {
  assert.strictEqual(L.serviceOf('LUNCH W.F.M', [[570, 660], [690, 960]]), 'lunch');
  assert.strictEqual(L.serviceOf('BREAKFAST HC ON DUTY', [[330, 690]]), 'breakfast');
  assert.strictEqual(L.serviceOf('TEA TIME HC ON DUTY', [[390, 660], [900, 960]]), 'breakfast', 'by its start');
  assert.strictEqual(L.serviceOf('HC SERVICE', [[690, 810]]), 'lunch');
  const { S, iso } = day();
  const pg = PDF.layout(S, iso, { doc: new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }) }).find(p => p.sheet === 'WFM');
  const sec = pg.ops.filter(o => o.kind === 'section');
  assert.deepStrictEqual(sec.map(o => o.v), ['BREAKFAST', 'LUNCH']);
  assert.ok(sec[1].x > sec[0].x, 'lunch in a column of its own');
  const card = n => pg.ops.find(o => o.t === 'text' && (o.full === n || o.v === n));
  for (const n of ['BREAKFAST HC ON DUTY', 'TEA TIME HC ON DUTY']) assert.ok(card(n).x < sec[1].x, n + ' under breakfast');
  for (const n of ['LUNCH W.F.M', 'HC SERVICE']) assert.ok(card(n).x >= sec[1].x, n + ' under lunch');
  /* the other pages have no such parts */
  assert.ok(!PDF.layout(S, iso, { doc: new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }) }).filter(p => p.sheet !== 'WFM').some(p => p.ops.some(o => o.kind === 'section')));
});
