/* The printed schedule as a PDF: everyone on it, nothing outside the page, one page per sheet when it fits,
   letters as big as fit, the station chart as a table. */
const test = require('node:test');
const assert = require('node:assert');
const { jsPDF } = require('jspdf');
const M = require('../src/model.js');
const PDF = require('../src/pdf.js');

const ISO = '2026-12-06';
const FIRST = ['Juan Miguel', 'Chinedu Paul', 'Wei Ming', 'Kwame Kofi', 'Ana Lisa', 'Kelly Ann', 'Alex Molina', 'José Luis', 'Thi Hoa', 'Anna Maria'];
const LAST = ['Dela Cruz', 'Okoro', 'Tan', 'Mensah', 'Ramos', 'Newman', 'Malto', 'Muñoz', 'Nguyen', 'Kowalski', 'Fernandes', 'Santos'];
function day(n, stations) {
  const S = M.empty();
  for (let i = 0; i < n; i++) S.crew['c' + i] = { id: 'c' + i, name: LAST[i % LAST.length] + (i >= LAST.length ? ' ' + LAST[(i * 7) % LAST.length] : '') + ', ' + FIRST[i % FIRST.length], fromList: true, active: true, daysOff: [], aliases: [], notes: '' };
  M.newDay(S, ISO, 'port', 'St Lucia');
  const ds = M.dutyList(S).filter(d => d.ranges.port.length && d.sheet !== 'InCharge');
  for (let i = 0; i < n; i++) {
    const d = stations && i < 40 ? ds.find(x => x.name === 'BREAKFAST MDR') : ds[i % ds.length];
    const a = M.addAssign(S, ISO, 'c' + i, d.id);
    if (i === 3) a.ranges = [[390, 600]];
    if (i === 5) a.note = 'Trainee';
  }
  if (stations) {
    const bd = M.dutyList(S).find(x => x.name === 'BREAKFAST MDR').id;
    S.days[ISO].assigns.filter(a => a.duty === bd).slice(0, 2).forEach(a => { a.lead = true; });
    let k = 2;
    S.stations.forEach((st, i) => {
      if (i % 5 === 0) { M.setClosed(S, ISO, bd, st.id, true); return; }
      for (let j = 0; j < 2 && k < 40; j++, k++) M.place(S, ISO, bd, st.id, j, 'c' + k);
    });
  }
  return S;
}
function doc() { return new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }); }
function pages(S) {
  const d = doc();
  ['Inter', 'InterSemi', 'InterBold'].forEach((n, i) => { const f = ['Regular', 'SemiBold', 'Bold'][i]; d.addFileToVFS(n + '.ttf', require('fs').readFileSync(__dirname + '/../fonts/Inter-' + f + '.ttf').toString('base64')); d.addFont(n + '.ttf', n, 'normal'); });
  return PDF.layout(S, ISO, { doc: d });
}

for (const [label, n, st] of [['a small day', 12, false], ['a full day', 90, false], ['a day with the station chart', 75, true]]) {
  test(label + ': everyone printed in full, inside the page, one page per sheet', () => {
    const S = day(n, st), pg = pages(S);
    assert.deepStrictEqual(pg.map(p => p.sheet), ['MDR', 'WFM', 'Others']);
    const names = pg.flatMap(p => p.ops.filter(o => o.kind === 'name'));
    /* everyone but the station chart's crew without a station yet (not printed) */
    const free = new Set();
    M.dutyList(S).filter(d => d.stations).forEach(d => { const c = M.chart(S, ISO, d.id); if (c.rows.some(r => r.crew[0] || r.crew[1])) c.free.forEach(k => free.add(k)); });
    if (st) assert.ok(free.size, 'some without a station in this day');
    const want = [...new Set(S.days[ISO].assigns.filter(a => !free.has(a.crew)).map(a => S.crew[a.crew].name))].sort();
    assert.deepStrictEqual([...new Set(names.map(o => o.full))].sort(), want);
    assert.deepStrictEqual(names.filter(o => o.v !== o.full).map(o => o.full), [], 'no name cut short');
    pg.forEach(p => {
      assert.ok(p.size >= PDF.MIN_PT, 'size ' + p.size);
      p.ops.forEach(o => {
        const xs = o.t === 'line' ? [o.x1, o.x2] : [o.x, o.x + (o.w || 0)], ys = o.t === 'line' ? [o.y1, o.y2] : [o.y, o.y + (o.h || 0)];
        xs.concat(ys).forEach(v => assert.ok(v >= 0 && v <= 297 + 0.01, JSON.stringify(o)));
        ys.forEach(v => assert.ok(v <= 210 + 0.01, JSON.stringify(o)));
      });
    });
  });
}

test('small days get big letters', () => {
  assert.ok(pages(day(12))[0].size >= 14);
});

test('the chart: closed stations, leads, personal hours and notes', () => {
  const S = day(75, true), ops = pages(S)[0].ops, txt = ops.filter(o => o.t === 'text').map(o => o.v);
  assert.ok(txt.filter(v => v === 'CLOSED').length >= 5);
  assert.strictEqual(txt.filter(v => v === 'LEAD').length, 2);
  assert.ok(txt.includes('06:30-10:00'), 'personal hours');
  assert.ok(txt.includes('Trainee'));
  assert.ok(txt.includes('3 · 4 · 5 · 6 · 7'), 'tables of ST 1');
});

test('the PDF itself: Inter embedded, one page per sheet', () => {
  const d = PDF.build(jsPDF, day(75, true), ISO, { printedAt: '6 Dec 09:00' }), out = d.output();
  assert.ok(out.startsWith('%PDF-'));
  assert.strictEqual(d.getNumberOfPages(), 3);
  assert.match(out, /Inter/);
});

test('the crew list: one line a person A-Z with duties, station, hours, a timeline and the day off', () => {
  const S = day(70, true);
  const lm = M.dutyList(S).find(x => x.name === 'LUNCH MDR').id;
  M.addAssign(S, ISO, 'c2', lm);                         /* a second duty */
  S.crew.med = { id: 'med', name: 'Bed, Medical', position: 'Waiter', medOff: { until: '2026-12-08T09:00', from: '2026-12-01' }, fromList: true, active: true, daysOff: [], aliases: [], notes: '' };
  S.crew.ic = { id: 'ic', name: 'Zed, In Charge', position: 'Head Waiter', inCharge: true, inChargeOf: 'Crown Grill', fromList: true, active: true, daysOff: [], aliases: [], notes: '' };
  S.crew.off = { id: 'off', name: 'Aaron, Day Off', position: 'WTR', fromList: true, active: true, daysOff: [ISO], aliases: [], notes: '' };
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const all = PDF.layout(S, ISO, { doc, pages: { duties: true, crew: true } });
  const crew = all.filter(p => p.sheet === 'Crew');
  assert.ok(crew.length >= 1 && crew.length <= 3, crew.length + ' pages');
  assert.strictEqual(PDF.layout(S, ISO, { doc }).filter(p => p.sheet === 'Crew').length, 0, 'only when asked');
  assert.strictEqual(PDF.layout(S, ISO, { doc, pages: { duties: false, crew: true } }).length, crew.length);
  const ops = crew.flatMap(p => p.ops);
  const names = ops.filter(o => o.kind === 'cname').map(o => o.full);
  assert.strictEqual(names.length, 73, 'everyone once, the day off, medical off and in charge too');
  const az = names.slice(0, -1);
  assert.deepStrictEqual(az, az.slice().sort((a, b) => a.localeCompare(b)), 'A-Z');
  assert.ok(ops.some(o => o.kind === 'off' && o.full === 'Aaron, Day Off' && o.v === 'DAY OFF'));
  assert.ok(ops.some(o => o.kind === 'med' && o.full === 'Bed, Medical' && /MEDICAL OFF\s+·\s+UNTIL TUE 8 DEC 09:00/.test(o.v)), 'medical off');
  /* crew in charge: under their own heading, at the very end */
  assert.strictEqual(ops.filter(o => o.kind === 'ichead').length, 1);
  assert.ok(ops.some(o => o.kind === 'ic' && o.full === 'Zed, In Charge' && /IN CHARGE\s+·\s+CROWN GRILL/.test(o.v)));
  assert.strictEqual(ops.filter(o => o.kind === 'cname').pop().full, 'Zed, In Charge');
  /* c2: two duties with a station, and bars for both and dinner */
  const n2 = S.crew.c2.name, i2 = ops.findIndex(o => o.kind === 'cname' && o.full === n2);
  const row = ops.slice(i2, ops.findIndex((o, i) => i > i2 && o.kind === 'cname'));
  const dt = row.filter(o => o.kind === 'duties').map(o => o.full).join(' / ');
  assert.match(dt, /BREAKFAST MDR \d\d:\d\d-\d\d:\d\d · ST \S+/);
  assert.match(dt, /LUNCH MDR/);
  const bars = row.filter(o => o.kind === 'bar');
  assert.strictEqual(bars.length, 2, 'a bar for each duty, no dinner');
  assert.ok(row.some(o => o.kind === 'blabel' && o.full === 'LUNCH MDR'), 'the shift name on its bar');
  /* the total: the duties' hours only */
  const bm = M.dutyList(S).find(x => x.name === 'BREAKFAST MDR');
  const mins = S.days[ISO].assigns.filter(a => a.crew === 'c2').reduce((n, a) => n + a.ranges.reduce((m, r) => m + r[1] - r[0], 0), 0);
  assert.strictEqual(row.find(o => o.kind === 'total').v, require('../src/time.js').hoursText(mins));
  assert.ok(bm);
  assert.ok(row.some(o => o.kind === 'total' && /^\d+h/.test(o.v)));
  /* nothing outside the page, no text cut short */
  for (const o of ops) if (o.t === 'text' || o.t === 'rect') { assert.ok(o.x >= 0 && o.x <= 297 && o.y >= 0 && o.y <= 210, JSON.stringify(o)); }
  assert.ok(ops.filter(o => o.kind === 'cname' && o.v !== o.full).length === 0, 'names whole');
});
