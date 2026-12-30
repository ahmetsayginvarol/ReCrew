/* End-to-end, in Chromium, on the built offline file: import the master list, import a schedule,
 * build a day, break a rule, fix it, export to Excel and read that back with Crew Assigner's reader.
 * Run: npm run build:scheduler && node --test scheduler/test/e2e.test.js */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const XLSX = require('xlsx');
const M = require('../src/model.js');
const P = require('../../src/parser.js');

const FILE = 'file://' + path.join(__dirname, '../../dist/ReCrewScheduler.html');
const FIX = path.join(__dirname, 'fixtures');
const SHOTS = path.join(__dirname, 'shots');

let browser, page, errors = [];
test.before(async () => {
  require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'make-fixtures.js')]);
  fs.mkdirSync(SHOTS, { recursive: true });
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  /* the app looks for recrew_db.js beside it; there is none next to dist/ here (recrew_db.test.js covers it) */
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FILE_NOT_FOUND/.test(m.text())) errors.push(m.text()); });
  await page.goto(FILE);
  await page.waitForFunction(() => window.__rs && window.__rs());
  await notNow();
});
async function notNow() {
  await page.waitForSelector('#dlg[open] .dh:text("recrew_db not found")');
  await page.locator('#dlg .df button', { hasText: 'Not now' }).click();
  await page.waitForSelector('#dlg:not([open])', { state: 'hidden' });
}
test.after(async () => { await browser.close(); });

const state = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__rs())));
async function dlgButton(label) { await page.locator('#dlg .df button', { hasText: label }).click(); }

test('master list: columns found by name, my department chosen, review, apply', async () => {
  await page.click('[data-tab="roster"]');
  await page.setInputFiles('#fileMaster', path.join(FIX, 'demo-master-list.xlsx'));
  await page.waitForSelector('#dlg[open] >> text=Who is my crew?');
  await page.locator('#dlg input[data-f="department"][value="Restaurant"]').check();
  await dlgButton('Next');
  await page.waitForSelector('#dlg[open] >> text=Review the master list');
  assert.ok(await page.locator('#dlg >> text=New joiners (60)').count());
  await dlgButton('Apply');
  const S = await state();
  assert.strictEqual(Object.keys(S.crew).length, 60);
  assert.ok(Object.values(S.crew).some(p => p.name === 'Dela Cruz, Juan Miguel' && p.signOn === '2026-09-01' && p.empNo === '10001'));
});

test('re-import shows exactly the changes and keeps notes', async () => {
  const id = await page.evaluate(() => { const S = window.__rs(); const p = Object.values(S.crew).find(x => x.empNo === '10004'); p.notes = 'Speaks Italian'; return p.id; });
  await page.setInputFiles('#fileMaster', path.join(FIX, 'demo-master-list-2.xlsx'));
  await page.waitForSelector('#dlg[open] >> text=Who is my crew?');
  assert.ok(await page.locator('#dlg input[data-f="department"][value="Restaurant"]').isChecked(), 'filter remembered');
  await dlgButton('Next');
  await page.waitForSelector('#dlg[open] >> text=Review the master list');
  const txt = await page.locator('#dlg .db').innerText();
  assert.match(txt, /New joiners \(1\)/); assert.match(txt, /Lopez, Carmen/);
  assert.match(txt, /no longer on the list \(1\)/);
  assert.match(txt, /Changed \(1\)/); assert.match(txt, /Jr. Waiter → Waiter/);
  await dlgButton('Apply');
  const S = await state();
  assert.strictEqual(S.crew[id].notes, 'Speaks Italian');
  assert.strictEqual(S.crew[id].position, 'Waiter');
});

test('importing the Dec 6 schedule: every name matched or asked about', async () => {
  await page.setInputFiles('#fileSched', path.join(FIX, 'demo-schedule-dec6.xlsx'));
  await page.waitForSelector('#dlg[open] >> text=Import old schedules');
  const asked = await page.locator('#dlg select[data-lgnm]').count();
  const body = await page.locator('#dlg .db').innerText();
  const matched = +body.match(/(\d+) matched to the crew list/)[1];
  /* typos, a missing middle name, CAPS-only spelling handled; the made-up typos are asked about */
  assert.ok(asked >= 1 && asked <= 6, 'asked ' + asked);
  assert.ok(matched >= 45, 'matched ' + matched);
  await page.screenshot({ path: path.join(SHOTS, 'import.png') });
  await dlgButton('Import 1 day');
  const S = await state();
  const day = S.days['2026-12-06'];
  assert.ok(day && day.kind === 'port' && day.port === 'St Lucia');
  assert.ok(day.assigns.length >= 50, 'places ' + day.assigns.length);
});

test('the board shows the day, rule problems are listed and can be shown', async () => {
  await page.click('[data-tab="board"]');
  await page.waitForSelector('.grow');
  await page.screenshot({ path: path.join(SHOTS, 'board.png') });
  /* in the demo file: breakfast + lunch + dinner leaves rest in three pieces; one joiner is not on board yet */
  const issues = await page.locator('#issueList .issue').allInnerTexts();
  assert.ok(issues.some(t => /Dela Cruz, Juan Miguel: rest in the 24 h from Sun 6 Dec 05:30 is split into 3 periods/.test(t)), issues.join('\n'));
  assert.ok(issues.some(t => /not on board yet \(signs on Sat 12 Dec\)/.test(t)));
  assert.ok(issues.some(t => /signs off on Wed 9 Dec/.test(t)));
  await page.locator('#issueList .issue', { hasText: 'split into 3 periods' }).first().locator('button').click();
  await page.waitForSelector('.grow.flash');
  assert.ok(await page.locator('.band').count() >= 1);
});

test('break a rule by dragging, then fix it', async () => {
  /* someone with nothing in the afternoon gets stretched into dinner */
  const S = await state(), day = S.days['2026-12-06'];
  const a = day.assigns.find(x => S.duties[x.duty].name === 'BREAKFAST TEAM' && x.ranges.length === 1);
  const before = (await state()).days['2026-12-06'].assigns.length;
  const bar = page.locator('.bar[data-a="' + a.id + '"]');
  /* let the smooth scroll of "Show me" finish first, so the bar does not move under the mouse */
  await page.evaluate(() => new Promise(done => { const c = document.querySelector('#centre'); let last = -1, same = 0; (function tick() { if (c.scrollTop === last && ++same > 5) return done(); if (c.scrollTop !== last) same = 0; last = c.scrollTop; requestAnimationFrame(tick); })(); }));
  await bar.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const box = await bar.boundingBox();
  const track = await bar.locator('xpath=..').boundingBox();
  const perMin = track.width / (23.5 * 60 - 5 * 60);
  /* pull the right end from 09:30 to 17:00 */
  await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 3 + perMin * 450, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  let s2 = await state();
  const a2 = s2.days['2026-12-06'].assigns.find(x => x.id === a.id);
  assert.deepStrictEqual(a2.ranges, [[390, 1020]]);
  const nm = s2.crew[a.crew].name;
  let issues = await page.locator('#issueList .issue').allInnerTexts();
  assert.ok(issues.some(t => t.includes(nm) && /two places|without rest|rest in the 24/i.test(t)), issues.join('\n'));
  await page.screenshot({ path: path.join(SHOTS, 'broken.png') });
  /* fix: undo */
  await page.click('#btnUndo');
  s2 = await state();
  assert.deepStrictEqual(s2.days['2026-12-06'].assigns.find(x => x.id === a.id).ranges, [[390, 570]]);
  assert.strictEqual(s2.days['2026-12-06'].assigns.length, before);
  issues = await page.locator('#issueList .issue').allInnerTexts();
  assert.ok(!issues.some(t => t.includes(nm)), 'fixed');
});

test('drop a name on a duty, change times in the dialog', async () => {
  await page.uncheck('#onlyFree'); await page.check('#onlyFree');
  const free = page.locator('#crewList .crew:not(.na)').first();
  const cid = await free.getAttribute('data-crew');
  await free.dragTo(page.locator('.dline', { hasText: 'HC SERVICE' }).first());
  let S = await state();
  const a = S.days['2026-12-06'].assigns.find(x => x.crew === cid);
  assert.ok(a && S.duties[a.duty].name === 'HC SERVICE');
  await page.locator('.bar[data-a="' + a.id + '"]').click();
  await page.fill('#aTimes', '11:00-13:30');
  await page.check('#aLead');
  await dlgButton('Save');
  S = await state();
  const a2 = S.days['2026-12-06'].assigns.find(x => x.id === a.id);
  assert.deepStrictEqual([a2.ranges, a2.lead], [[[660, 810]], true]);
});

test('Excel export asks for a reason while problems remain, logs it, and Crew Assigner reads the file', async () => {
  await page.click('[data-act="excel"]');
  await page.waitForSelector('#dlg[open] >> text=rule problem');
  await page.fill('#ovReason', 'Demo day, fixing tomorrow');
  const [dl] = await Promise.all([page.waitForEvent('download'), dlgButton('Go ahead')]);
  const out = path.join(SHOTS, 'export.xlsx');
  await dl.saveAs(out);
  const S = await state();
  assert.strictEqual(S.log.length, 1);
  assert.strictEqual(S.days['2026-12-06'].overrides[0].reason, 'Demo day, fixing tomorrow');
  const res = P.parseWorkbook(XLSX, XLSX.readFile(out, { cellStyles: true, cellDates: true, cellFormula: true }));
  const want = S.days['2026-12-06'].assigns.length;
  assert.strictEqual(res.entries.length, want);
  assert.strictEqual(res.meta.port, 'St Lucia');
});

test('print: a designed PDF, one page per sheet, opened for printing; Save as PDF downloads it', async () => {
  await page.evaluate(() => { window.open = (url) => { window.__opened = url; return {}; }; });
  const opened = async () => { await page.waitForFunction(() => window.__opened); const r = await page.evaluate(async () => { const r = await fetch(window.__opened); const t = await (await r.blob()).text(); return { head: t.slice(0, 5), pages: (t.match(/\/Type \/Page\b/g) || []).length }; }); await page.evaluate(() => { window.__opened = null; }); return r; };
  /* Print asks which pages: both ticked at first */
  await page.click('[data-act="print"]');
  assert.ok(await page.isChecked('#pDuties')); assert.ok(await page.isChecked('#pCrew'));
  await page.locator('#dlg').screenshot({ path: path.join(SHOTS, 'print-choice.png') });
  await page.uncheck('#pCrew'); await dlgButton('Print');
  await page.fill('#ovReason', 'Demo');
  await dlgButton('Go ahead');
  let pdf = await opened();
  assert.strictEqual(pdf.head, '%PDF-');
  assert.strictEqual(pdf.pages, 3);   /* MDR, W.F.M, Others */
  /* remembered; the crew list alone */
  await page.click('[data-act="print"]');
  assert.ok(!(await page.isChecked('#pCrew')), 'remembered');
  await page.uncheck('#pDuties'); await dlgButton('Print');
  assert.ok(await page.locator('#dlg[open]').count(), 'nothing ticked is refused');
  await page.check('#pCrew'); await dlgButton('Print');
  await page.fill('#ovReason', 'Demo'); await dlgButton('Go ahead');
  pdf = await opened();
  assert.ok(pdf.pages >= 1 && pdf.pages <= 2, 'crew list: ' + pdf.pages);
  /* both for the saved PDF */
  await page.click('[data-act="print"]'); await page.check('#pDuties'); await dlgButton('Cancel');
  await page.click('[data-act="menu"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="pdf"]').then(() => page.check('#pDuties')).then(() => dlgButton('Save PDF')).then(() => page.fill('#ovReason', 'Demo')).then(() => dlgButton('Go ahead'))]);
  assert.match(dl.suggestedFilename(), /^Crew schedule 2026-12-06\.pdf$/);
  await dl.saveAs(path.join(SHOTS, 'print.pdf'));
});

test('stations: drop a name on a place, tap a name then a place, move by the list, close a station', async () => {
  await page.click('[data-act="view"]:not([data-v="timeline"])');
  await page.waitForSelector('#stations:not([hidden]) table.stc');
  let S = await state();
  const st = S.stations, bd = Object.values(S.duties).find(d => d.stations).id;
  const free = page.locator('#crewList .crew:not(.na)');
  const c1 = await free.nth(0).getAttribute('data-crew');
  await free.nth(0).dragTo(page.locator('#stations td[data-sdrop="' + st[1].id + ':0"]'));
  S = await state();
  assert.ok(S.days['2026-12-06'].assigns.some(a => a.crew === c1 && a.duty === bd), 'joined the duty');
  assert.strictEqual(S.days['2026-12-06'].stations[bd][st[1].id].crew[0], c1);
  /* tap a name, then a place */
  const c2 = await free.nth(0).getAttribute('data-crew');
  await free.nth(0).click();
  await page.locator('#stations td[data-sdrop="' + st[1].id + ':1"]').click({ position: { x: 4, y: 4 } });
  S = await state();
  assert.deepStrictEqual(S.days['2026-12-06'].stations[bd][st[1].id].crew, [c1, c2]);
  /* pick from the list: c1 moves to ST 3 */
  await page.selectOption('#stations select[data-slot="' + st[2].id + ':0"]', c1);
  S = await state();
  assert.deepStrictEqual(S.days['2026-12-06'].stations[bd][st[1].id].crew, [null, c2]);
  assert.strictEqual(S.days['2026-12-06'].stations[bd][st[2].id].crew[0], c1);
  await page.check('#stations input[data-closed="' + st[0].id + '"]');
  S = await state();
  assert.strictEqual(S.days['2026-12-06'].stations[bd][st[0].id].closed, true);
  assert.strictEqual(await page.locator('#stations tr.closed td.sl', { hasText: 'CLOSED' }).count(), 2);   /* both sides */
  const notes = await page.locator('#issueList .issue.note').allInnerTexts();
  assert.ok(notes.some(t => /open stations with nobody/.test(t)), notes.join('\n'));
  await page.screenshot({ path: path.join(SHOTS, 'stations.png') });
  await page.click('[data-act="view"][data-v="timeline"]');
  await page.waitForSelector('#gantt:not([hidden]) .grow');
});

test('station screen: waiter | station | junior waiter; the crew list in sections; picked crew go to their side', async () => {
  await page.click('[data-act="view"]:not([data-v="timeline"])');
  await page.waitForSelector('#stations:not([hidden]) table.stc');
  const heads = await page.locator('#stations table.stc thead th').allInnerTexts();
  assert.deepStrictEqual(heads.slice(0, 4).map(h => h.trim()), ['Waiter', 'ST #', 'Tables', 'Junior waiter']);
  const cells = await page.locator('#stations table.stc tbody tr:not(.closed)').first().locator('td').evaluateAll(tds => tds.map(td => td.className.split(' ')[0]));
  assert.deepStrictEqual(cells.slice(0, 4), ['sl', 'lb', 'tb', 'sl']);
  /* the crew list: waiters, junior waiters, then the rest */
  const secs = await page.locator('#crewList .crewsec').evaluateAll(els => els.map(e => e.getAttribute('data-sec')));
  assert.deepStrictEqual(secs.filter(x => x !== 'other'), ['waiter', 'junior']);
  let S = await state();
  const role = p => M.roleOf(p);
  const under = async sec => page.locator('#crewList .crewsec[data-sec="' + sec + '"] ~ .crew').evaluateAll((els, sec) => {
    const out = []; for (const el of els) { let h = el.previousElementSibling; while (h && !h.classList.contains('crewsec')) h = h.previousElementSibling; if (h.getAttribute('data-sec') === sec) out.push(el.getAttribute('data-crew')); } return out; }, sec);
  const ws = await under('waiter'), js = await under('junior');
  assert.ok(ws.length && js.length);
  assert.ok(ws.every(c => role(S.crew[c].position) === 'waiter'), 'waiters only');
  assert.ok(js.every(c => role(S.crew[c].position) === 'junior'), 'junior waiters only');
  const st = S.stations.find((x, i) => i > 3 && /^\d/.test(x.label));
  /* pick a junior waiter and a waiter, put them on a station: each goes to their own side */
  const free = c => page.locator('#crewList .crew[data-crew="' + c + '"]');
  const jw = (await under('junior')).find(c => !(S.days['2026-12-06'].assigns.some(a => a.crew === c)));
  const w = (await under('waiter')).find(c => !(S.days['2026-12-06'].assigns.some(a => a.crew === c)));
  await free(jw).click({ modifiers: ['Control'] }); await free(w).click({ modifiers: ['Control'] });
  await page.locator('#stations td[data-sdrop="' + st.id + ':0"]').click({ position: { x: 4, y: 4 } });
  S = await state();
  const bd = Object.values(S.duties).find(d => d.stations).id;
  assert.deepStrictEqual(S.days['2026-12-06'].stations[bd][st.id].crew, [w, jw]);
  /* the lists: waiters only on the left, junior waiters only on the right */
  const listed = async (i) => page.locator('#stations select[data-slot$=":' + i + '"]').evaluateAll(els => {
    const out = new Set(); els.forEach(el => [...el.options].forEach(o => { if (o.value && !o.selected) out.add(o.value.replace(/^\+/, '')); })); return [...out]; });
  const left = await listed(0), right = await listed(1);
  assert.ok(left.length && right.length, 'something to pick on each side');
  assert.ok(left.every(c => role(S.crew[c].position) === 'waiter'), 'left: waiters only ' + left.map(c => S.crew[c].position).join(','));
  assert.ok(right.every(c => role(S.crew[c].position) === 'junior'), 'right: junior waiters only ' + right.map(c => S.crew[c].position).join(','));
  await page.screenshot({ path: path.join(SHOTS, 'stations-sides.png') });
  /* Templates: a duty can go on the MDR, W.F.M or Others page */
  await page.click('[data-tab="templates"]');
  const opts = await page.locator('#tab-templates select[data-ds]').first().locator('option').allInnerTexts();
  assert.deepStrictEqual(opts, ['MDR', 'WFM', 'Others', 'Crew in charge']);
  await page.click('[data-tab="board"]');
  await page.click('[data-act="view"][data-v="timeline"]');
  await page.waitForSelector('#gantt:not([hidden]) .grow');
});

test('a new day from the template and yesterday\'s team; data survives a reload', async () => {
  await page.click('[data-act="nextday"]');
  await page.waitForSelector('#empty:not([hidden])');
  await page.selectOption('#ndKind', 'sea');
  await page.click('[data-act="makeday"]');
  let S = await state();
  const d7 = S.days['2026-12-07'];
  assert.ok(d7 && d7.kind === 'sea' && d7.assigns.length > 40);
  const bell = d7.assigns.find(x => S.duties[x.duty].name.startsWith('BELLBOX'));
  assert.deepStrictEqual(bell.ranges, [[540, 900]]);   /* sea-day pantry hours */
  assert.ok(Object.values(d7.stations || {}).some(st => Object.values(st).some(x => x.closed)), 'the station chart came along');
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForFunction(() => window.__rs && window.__rs() && window.__rs().days['2026-12-07']);
  await notNow();
  S = await state();
  assert.strictEqual(S.days['2026-12-07'].assigns.length, d7.assigns.length);
});

test('lunch stations: copy from breakfast, adding the breakfast team to lunch', async () => {
  await page.fill('#dayPick', '2026-12-07'); await page.dispatchEvent('#dayPick', 'change');
  let S = await state();
  const d7 = S.days['2026-12-07'];
  const bd = Object.values(S.duties).find(d => d.stations && d.name === 'BREAKFAST MDR').id;
  const ld = Object.values(S.duties).find(d => d.stations && d.name === 'LUNCH MDR').id;
  await page.click('[data-act="view"][data-v="' + ld + '"]');
  await page.waitForSelector('#stations:not([hidden]) table.stc');
  await page.click('[data-act="copyst"][data-from="' + bd + '"]');
  await page.waitForSelector('#dlg[open]');
  await dlgButton('Copy and add them');
  S = await state();
  const day7 = S.days['2026-12-07'];
  const sig = d => S.stations.map(x => { const c = (day7.stations[d] || {})[x.id]; return c ? (c.closed ? 'X' : c.crew.join(',')) : ''; }).join('|');
  const bdOn = new Set(day7.assigns.filter(a => a.duty === bd).map(a => a.crew));
  const ldOn = new Set(day7.assigns.filter(a => a.duty === ld).map(a => a.crew));
  for (const c of bdOn) if (Object.values(day7.stations[bd]).some(x => x.crew.includes(c))) assert.ok(ldOn.has(c), 'placed at breakfast, on lunch');
  assert.strictEqual(sig(ld), sig(bd));
  assert.ok(d7.assigns.length < day7.assigns.length);
  await page.screenshot({ path: path.join(SHOTS, 'lunch-stations.png') });
  /* undo takes the copy back */
  await page.click('[data-act="undo"]');
  S = await state();
  assert.strictEqual(S.days['2026-12-07'].assigns.length, d7.assigns.length);
  await page.click('[data-act="view"][data-v="timeline"]');
});

test('switch team: two shifts swap their people', async () => {
  let S = await state();
  const d = S.days['2026-12-07'], byName = n => Object.values(S.duties).find(x => x.name === n).id;
  const a = byName('BREAKFAST MDR OPENING'), b = byName('BREAKFAST MDR');
  const on = (X, id) => X.days['2026-12-07'].assigns.filter(x => x.duty === id).map(x => x.crew).sort();
  const both = on(S, a).filter(c => on(S, b).includes(c));
  const A0 = on(S, a), B0 = on(S, b);
  await page.click('[data-act="switchteam"]');
  await page.waitForSelector('#dlg[open] #swA');
  await page.selectOption('#swA', a); await page.selectOption('#swB', b);
  const prev = await page.locator('#swPrev').innerText();
  assert.ok(new RegExp((A0.length - both.length) + '\\s+from BREAKFAST MDR OPENING').test(prev), prev);
  await page.screenshot({ path: path.join(SHOTS, 'switch-team.png') });
  await dlgButton('Switch');
  S = await state();
  assert.deepStrictEqual(on(S, a), [...new Set(B0)].sort());
  assert.deepStrictEqual(on(S, b), [...new Set(A0)].sort());
  /* the people moved to the opening shift have its hours (personal hours are reset) */
  const moved = S.days['2026-12-07'].assigns.filter(x => x.duty === a && !both.includes(x.crew));
  assert.ok(moved.length && moved.every(x => JSON.stringify(x.ranges) === JSON.stringify(S.duties[a].ranges.sea)));
  await page.click('[data-act="undo"]');
  S = await state();
  assert.deepStrictEqual(on(S, a), A0);
});

test('right-click a person: add a second duty; an overlapping one opens its times', async () => {
  const D = '2026-12-07';
  let S = await state();
  const row = page.locator('#gantt .grow[data-row]').first();
  const cid = await row.getAttribute('data-row');
  const n0 = S.days[D].assigns.filter(a => a.crew === cid).length;
  await row.locator('.glabel').click({ button: 'right' });
  await page.waitForSelector('#ctx:not([hidden])');
  assert.match(await page.locator('#ctx .cx-t').innerText(), /add (second|another) duty/i);
  await page.screenshot({ path: path.join(SHOTS, 'second-duty-menu.png') });
  /* a duty that does not overlap */
  const clean = page.locator('#ctx button[data-cx="add"]:not(:has(.tag))').first();
  const did = await clean.getAttribute('data-did');
  await clean.click();
  assert.ok(await page.locator('#ctx').isHidden());
  S = await state();
  const mine = S.days[D].assigns.filter(a => a.crew === cid);
  assert.strictEqual(mine.length, n0 + 1);
  const added = mine.find(a => a.duty === did);
  assert.deepStrictEqual(added.ranges, S.duties[did].ranges.sea);
  /* one that overlaps: the times open to trim */
  await page.locator('#gantt .grow[data-row="' + cid + '"] .bar[data-a]').first().click({ button: 'right' });
  assert.ok(await page.locator('#ctx button[data-cx="edit"]').count(), 'a bar offers to edit its duty');
  const over = page.locator('#ctx button[data-cx="add"]:has(.tag)').first();
  if (await over.count()) {
    const did2 = await over.getAttribute('data-did');
    await over.click();
    await page.waitForSelector('#dlg[open] #aTimes');
    await page.fill('#aTimes', '20:00-21:00');
    await dlgButton('Save');
    S = await state();
    assert.deepStrictEqual(S.days[D].assigns.find(a => a.crew === cid && a.duty === did2).ranges, [[1200, 1260]]);
    await page.click('[data-act="undo"]');
    await page.click('[data-act="undo"]');
  } else { await page.keyboard.press('Escape'); assert.fail('expected a duty that overlaps on this day'); }
  await page.click('[data-act="undo"]');
  S = await state();
  assert.strictEqual(S.days[D].assigns.filter(a => a.crew === cid).length, n0);
});

test('pick several: Ctrl+click names, then a duty; or the pick bar', async () => {
  const D = '2026-12-07';
  await page.click('[data-act="view"][data-v="timeline"]').catch(() => {});
  let S = await state();
  const hc = Object.values(S.duties).find(d => d.name === 'HC SERVICE').id;
  const free = page.locator('#crewList .crew:not(.na)');
  const ids = [];
  for (let i = 0; i < 3; i++) { ids.push(await free.nth(i).getAttribute('data-crew')); }
  for (let i = 0; i < 3; i++) await page.locator('#crewList .crew[data-crew="' + ids[i] + '"]').click({ modifiers: ['Control'] });
  assert.match(await page.locator('#pickBar').innerText(), /3 picked/);
  await page.screenshot({ path: path.join(SHOTS, 'pick-several.png') });
  await page.locator('#dutyBar .dline[data-duty="' + hc + '"] .dn').click();
  S = await state();
  for (const c of ids) assert.ok(S.days[D].assigns.some(a => a.crew === c && a.duty === hc), 'on HC SERVICE');
  assert.ok(await page.locator('#pickBar').isHidden());
  await page.click('[data-act="undo"]');
  /* touch: "Pick several", then the bar's list */
  await page.check('#pickMulti');
  const a = await free.nth(0).getAttribute('data-crew'), b = await free.nth(1).getAttribute('data-crew');
  await free.nth(0).click(); await free.nth(1).click();
  await page.selectOption('#pickDuty', hc);
  S = await state();
  assert.ok([a, b].every(c => S.days[D].assigns.some(x => x.crew === c && x.duty === hc)));
  await page.click('[data-act="undo"]');
  await page.uncheck('#pickMulti');
});

test('clear the board, and undo', async () => {
  const D = '2026-12-07';
  const n = (await state()).days[D].assigns.length;
  assert.ok(n > 10);
  await page.click('[data-act="clearboard"]');
  await page.waitForSelector('#dlg[open]');
  await dlgButton('Clear the board');
  let S = await state();
  assert.strictEqual(S.days[D].assigns.length, 0);
  assert.strictEqual(S.days[D].kind, 'sea');
  await page.click('[data-act="undo"]');
  S = await state();
  assert.strictEqual(S.days[D].assigns.length, n);
});

test('crew card: this day, profile edits kept from the master list, work and hours', async () => {
  const lab = page.locator('#gantt .grow[data-row] .glabel').first();
  const cid = await lab.getAttribute('data-crewday');
  await lab.click();
  await page.waitForSelector('#dlg[open] .cardtabs');
  assert.ok(await page.locator('#dlg [data-panel="day"]').isVisible());
  await page.click('#dlg .cardtabs button:has-text("Profile")');
  await page.fill('#cp_position', 'Head Waiter');
  await page.fill('#cp_cabin', '4521');
  await dlgButton('Save');
  let S = await state();
  assert.strictEqual(S.crew[cid].position, 'Head Waiter');
  assert.deepStrictEqual(S.crew[cid].own, { position: true, cabin: true });
  /* from the roster: the name opens the card */
  await page.click('[data-tab="roster"]');
  await page.click('#tab-roster [data-card="' + cid + '"]');
  await page.waitForSelector('#dlg[open] [data-panel="profile"]:not([hidden])');
  assert.match(await page.locator('#dlg [data-panel="profile"]').innerText(), /kept/);
  await page.click('#dlg .cardtabs button:has-text("Work & hours")');
  const hist = page.locator('#dlg [data-panel="history"]');
  assert.ok(await hist.locator('svg.hchart path').count() >= 1, 'bars');
  const txt = await hist.innerText();
  assert.match(txt, /Last 7 days/);
  assert.match(txt, /7 Dec/);
  await page.screenshot({ path: path.join(SHOTS, 'crew-card.png') });
  /* a day in the record goes to that day */
  await hist.locator('button[data-dlg="go:2026-12-06"]').click();
  assert.strictEqual(await page.inputValue('#dayPick'), '2026-12-06');
  await page.click('[data-act="undo"]');
  S = await state();
  assert.ok(!S.crew[cid].own);
  await page.fill('#dayPick', '2026-12-07'); await page.dispatchEvent('#dayPick', 'change');
});

test('skills: tick presets and add one on the crew card; find people by skill; edit the list in Templates', async () => {
  await page.click('[data-tab="board"]');
  const lab = page.locator('#gantt .grow[data-row] .glabel').first();
  const cid = await lab.getAttribute('data-crewday');
  await lab.click();
  await page.click('#dlg .cardtabs button:has-text("Skills")');
  const panel = page.locator('#dlg [data-panel="skills"]');
  assert.match(await panel.innerText(), /Guest service[\s\S]*Sales[\s\S]*Pace & teamwork[\s\S]*Know-how[\s\S]*Leadership[\s\S]*Languages/i);
  await panel.locator('label.sk', { hasText: /^Upseller$/ }).click();
  await panel.locator('label.sk:has-text("Spanish")').click();
  await page.fill('#skNew', 'Storyteller'); await page.selectOption('#skGroup', 'Guest service');
  await page.click('#dlg [data-dlg="addskill"]');
  await page.screenshot({ path: path.join(SHOTS, 'crew-skills.png') });
  await dlgButton('Save');
  let S = await state();
  const names = S.crew[cid].skills.map(k => S.skills.find(x => x.id === k).name);
  assert.deepStrictEqual(names, ['Storyteller', 'Upseller', 'Spanish']);
  assert.strictEqual(S.skills.find(x => x.name === 'Storyteller').group, 'Guest service');
  /* the crew list finds people by skill */
  await page.uncheck('#onlyFree');
  await page.fill('#crewSearch', 'storyt');
  await page.waitForFunction(() => document.querySelectorAll('#crewList .crew').length === 1);
  assert.strictEqual(await page.locator('#crewList .crew').getAttribute('data-crew'), cid);
  assert.match(await page.locator('#crewList .crew').innerText(), /Storyteller/);
  await page.fill('#crewSearch', ''); await page.check('#onlyFree');
  /* Templates: rename keeps it on people; delete takes it off */
  await page.click('[data-tab="templates"]');
  const sid = S.skills.find(x => x.name === 'Storyteller').id;
  await page.fill('input[data-skname="' + sid + '"]', 'Great storyteller'); await page.press('input[data-skname="' + sid + '"]', 'Tab');
  S = await state();
  assert.strictEqual(S.skills.find(x => x.id === sid).name, 'Great storyteller');
  assert.ok(S.crew[cid].skills.includes(sid));
  page.once('dialog', d => d.accept());
  await page.click('[data-skdel="' + sid + '"]');
  S = await state();
  assert.ok(!S.skills.some(x => x.id === sid) && !S.crew[cid].skills.includes(sid));
  await page.click('[data-tab="board"]');
});

test('remove from the timeline: tick rows, then Remove selected or the Delete key; a group at once', async () => {
  const D = '2026-12-07';
  await page.click('[data-tab="board"]');
  let S = await state();
  const n0 = S.days[D].assigns.length;
  const rows = page.locator('#gantt .grow[data-row]');
  const a = await rows.nth(0).getAttribute('data-row'), b = await rows.nth(1).getAttribute('data-row');
  await page.click('#gantt input[data-rowpick="' + a + '"]');
  await page.click('#gantt input[data-rowpick="' + b + '"]');
  assert.ok(!(await page.locator('#dlg[open]').count()), 'ticking does not open the card');
  assert.match(await page.locator('#viewBar').innerText(), /2 selected/);
  await page.screenshot({ path: path.join(SHOTS, 'remove-selected.png') });
  await page.click('[data-act="removesel"]');
  S = await state();
  assert.ok(!S.days[D].assigns.some(x => x.crew === a || x.crew === b));
  assert.ok(!(await page.locator('[data-act="removesel"]').count()), 'the button goes once nobody is selected');
  await page.click('[data-act="undo"]');
  S = await state();
  assert.strictEqual(S.days[D].assigns.length, n0);
  /* a whole group by its heading, then the key */
  const sec = page.locator('#gantt .gsec').first();
  const dutyId = await sec.getAttribute('data-duty');
  await sec.locator('input[data-secpick]').click();
  const inGroup = await page.evaluate(id => {
    const out = []; let on = false;
    document.querySelectorAll('#gantt .gsec, #gantt .grow[data-row]').forEach(el => { if (el.classList.contains('gsec')) on = el.getAttribute('data-duty') === id; else if (on) out.push(el.getAttribute('data-row')); });
    return out;
  }, dutyId);
  assert.ok(inGroup.length > 1);
  assert.match(await page.locator('#viewBar').innerText(), new RegExp(inGroup.length + ' selected'));
  await page.keyboard.press('Delete');
  S = await state();
  assert.ok(!S.days[D].assigns.some(x => inGroup.includes(x.crew)));
  await page.click('[data-act="undo"]');
  S = await state();
  assert.strictEqual(S.days[D].assigns.length, n0);
});

test('master list filter: ticks are kept even when the import is cancelled', async () => {
  await page.click('[data-tab="roster"]');
  await page.evaluate(() => { document.querySelector('#fileMaster').value = ''; });
  await page.setInputFiles('#fileMaster', path.join(FIX, 'demo-master-list-2.xlsx'));
  await page.waitForSelector('#dlg[open] >> text=Who is my crew?');
  await page.locator('#dlg input[data-f="position"][value="Waiter"]').check();
  await dlgButton('Next');
  await page.waitForSelector('#dlg[open] >> text=Review the master list');
  await dlgButton('Cancel');
  assert.deepStrictEqual((await state()).master.filter.positions, ['Waiter']);
  await page.evaluate(() => { document.querySelector('#fileMaster').value = ''; });
  await page.setInputFiles('#fileMaster', path.join(FIX, 'demo-master-list-2.xlsx'));
  await page.waitForSelector('#dlg[open] >> text=Who is my crew?');
  assert.ok(await page.locator('#dlg input[data-f="position"][value="Waiter"]').isChecked());
  assert.ok(await page.locator('#dlg input[data-f="department"][value="Restaurant"]').isChecked());
  assert.ok(await page.locator('#dlg >> text=Your ticks from last time are kept').count());
  await dlgButton('Cancel');
});

test('old schedules: a planned day is kept unless replaced; a duty left out stays out after re-drawing', async () => {
  await page.setInputFiles('#fileSched', [path.join(FIX, 'demo-schedule-dec6.xlsx')]);
  await page.waitForSelector('#dlg[open] >> text=Import old schedules');
  assert.match(await page.locator('#dlg .df').innerText(), /Nothing to import/);
  await page.locator('#dlg input[data-lgrep]').check();
  await page.waitForSelector('#dlg .df button:has-text("Import 1 day")');
  const sel = page.locator('#dlg select[data-lgrow]').nth(1);
  const key = await sel.getAttribute('data-lgrow');
  await sel.selectOption('skip');
  await page.waitForSelector('#dlg tr.lgoff');
  assert.strictEqual(await page.locator('#dlg select[data-lgrow="' + key + '"]').inputValue(), 'skip');
  assert.ok(await page.locator('#dlg input[data-lgrep]').isChecked(), 'the tick survives re-drawing');
  await page.screenshot({ path: path.join(SHOTS, 'legacy.png') });
  await dlgButton('Import 1 day');
  const S = await state();
  assert.ok(S.legacy.map.some(m => m.target === 'skip'), 'the choice is remembered');
  assert.ok(S.days['2026-12-06'].assigns.length >= 40);
});

test('crew list: filter by position, remembered after a reload', async () => {
  await page.click('[data-tab="board"]');
  await page.uncheck('#onlyFree');
  const opts = await page.locator('#posFilter option').allInnerTexts();
  assert.match(opts[0], /^All positions \(\d+\)$/);
  assert.ok(opts.some(o => /^Head Waiter \(\d+\)$/.test(o)), opts.join(' | '));
  const all = await page.locator('#crewList .crew').count();
  await page.selectOption('#posFilter', 'Head Waiter');
  const S = await state();
  const heads = Object.values(S.crew).filter(p => p.active !== false && p.position === 'Head Waiter').length;
  assert.strictEqual(await page.locator('#crewList .crew').count(), heads);
  assert.ok(heads > 0 && heads < all);
  assert.strictEqual(S.settings.listPos, 'Head Waiter');
  await page.screenshot({ path: path.join(SHOTS, 'posfilter.png') });
  await page.fill('#crewSearch', 'zzzz');
  await page.locator('#crewList [data-act="allpos"]').click();
  assert.strictEqual(await page.locator('#posFilter').inputValue(), '');
  await page.fill('#crewSearch', '');
  await page.selectOption('#posFilter', 'Head Waiter');
  await page.waitForTimeout(600);   /* saving waits a moment for more changes */
  await page.reload(); await page.waitForFunction(() => window.__rs && window.__rs()); await notNow();
  assert.strictEqual(await page.locator('#posFilter').inputValue(), 'Head Waiter');
  await page.selectOption('#posFilter', '');
  await page.check('#onlyFree');
});

test('turnaround day: tick the kinds of day a duty runs on in Templates; a turnaround day leaves the others off', async () => {
  await page.click('[data-tab="templates"]');
  let S = await state();
  const water = Object.values(S.duties).find(d => d.name === 'SHORESIDE WATER STATION');
  assert.strictEqual(await page.locator('input[data-don="' + water.id + '"][data-kind="sea"]').isChecked(), false);
  assert.ok(await page.locator('input[data-tm="' + water.id + '|sea|0|0"]').isDisabled());
  /* water station: port days only */
  await page.locator('input[data-don="' + water.id + '"][data-kind="turn"]').uncheck();
  /* a duty for turnaround days only */
  await page.click('[data-act="addduty"]');
  S = await state();
  const nd = Object.values(S.duties).find(d => d.name === 'NEW DUTY');
  await page.fill('input[data-dn="' + nd.id + '"]', 'WHEELCHAIR ASSISTANCE'); await page.press('input[data-dn="' + nd.id + '"]', 'Tab');
  await page.locator('input[data-don="' + nd.id + '"][data-kind="sea"]').uncheck();
  await page.locator('input[data-don="' + nd.id + '"][data-kind="port"]').uncheck();
  /* digits only: 700 is 07:00, the cursor moves on after four digits */
  await page.click('input[data-tm="' + nd.id + '|turn|0|0"]');
  await page.keyboard.type('700');
  await page.keyboard.press('Tab');
  await page.keyboard.type('1030');
  await page.locator('#tab-templates table.grid').first().screenshot({ path: path.join(SHOTS, 'templates-kinds.png') });
  S = await state();
  const wc = S.duties[nd.id];
  assert.deepStrictEqual(wc.on, { sea: false, port: false, turn: true });
  assert.deepStrictEqual(wc.ranges.turn, [[420, 630]]);
  assert.strictEqual(S.duties[water.id].on.turn, false);
  /* a turnaround day */
  await page.click('[data-tab="board"]');
  await page.fill('#dayPick', '2026-12-28'); await page.dispatchEvent('#dayPick', 'change');
  await page.waitForSelector('#empty:not([hidden])');
  await page.selectOption('#ndKind', 'turn');
  await page.selectOption('#ndFrom', '');
  await page.click('[data-act="makeday"]');
  await page.waitForSelector('#dayPill.turn');
  assert.match(await page.locator('#dayPill').innerText(), /Turnaround/);
  const lines = await page.locator('.dline .dn .t').allInnerTexts();
  assert.ok(lines.includes('WHEELCHAIR ASSISTANCE'), lines.join(' | '));
  assert.ok(!lines.some(l => l.startsWith('SHORESIDE')), 'water station is off on turnaround days');
  await page.screenshot({ path: path.join(SHOTS, 'turnaround.png') });
  /* on a sea day the wheelchair duty is not there */
  await page.fill('#dayPick', '2026-12-07'); await page.dispatchEvent('#dayPick', 'change');
  await page.waitForSelector('#dayPill.sea');
  assert.ok(!(await page.locator('.dline .dn .t').allInnerTexts()).includes('WHEELCHAIR ASSISTANCE'));
});

test('template hours: digits only, corrected as typed, nothing wrong is saved', async () => {
  await page.click('[data-tab="templates"]');
  let S = await state();
  const lunch = Object.values(S.duties).find(d => d.name === 'LUNCH MDR');
  const f = (i, j) => page.locator('input[data-tm="' + lunch.id + '|sea|' + i + '|' + j + '"]');
  /* letters and signs do not go in; 4 digits jump to the end time, 4 more to the next field and save */
  await f(0, 0).click();
  await page.keyboard.type('ab-:1');
  assert.strictEqual(await f(0, 0).inputValue(), '1');
  await page.keyboard.type('130');
  assert.strictEqual(await f(0, 0).inputValue(), '11:30');
  await page.keyboard.type('1500');
  S = await state();
  assert.deepStrictEqual(S.duties[lunch.id].ranges.sea, [[690, 900]]);
  assert.strictEqual(await f(0, 1).inputValue(), '15:00');
  /* an end before the start is refused and shown */
  await f(0, 1).click();
  await page.keyboard.type('11');
  await page.keyboard.press('Enter');
  assert.ok(await f(0, 1).evaluate(el => el.classList.contains('bad')));
  assert.match(await page.locator('#toast').innerText(), /Ends before it starts/);
  S = await state();
  assert.deepStrictEqual(S.duties[lunch.id].ranges.sea, [[690, 900]], 'not saved');
  await f(0, 1).click(); await page.keyboard.type('1430'); 
  S = await state();
  assert.deepStrictEqual(S.duties[lunch.id].ranges.sea, [[690, 870]]);
  /* a second part; overlapping is refused; a time that can't be is refused */
  await page.click('[data-tmadd="' + lunch.id + '|sea"]');
  await page.keyboard.type('1400');
  await page.keyboard.type('1600');
  assert.match(await page.locator('#toast').innerText(), /overlap/);
  S = await state();
  assert.deepStrictEqual(S.duties[lunch.id].ranges.sea, [[690, 870]]);
  await f(1, 0).click(); await page.keyboard.type('1500');
  S = await state();
  assert.deepStrictEqual(S.duties[lunch.id].ranges.sea, [[690, 870], [900, 960]]);
  await f(1, 1).click(); await page.keyboard.type('2575');
  assert.ok(await f(1, 1).evaluate(el => el.classList.contains('bad')));
  assert.match(await page.locator('#toast').innerText(), /No such time/);
  await page.locator('#tab-templates table.grid').first().screenshot({ path: path.join(SHOTS, 'template-hours.png') });
  /* remove the second part */
  await page.click('[data-tmdel="' + lunch.id + '|sea|1"]');
  S = await state();
  assert.deepStrictEqual(S.duties[lunch.id].ranges.sea, [[690, 870]]);
});

test('dinner on the timeline: drag to move, an end to stretch, click to edit', async () => {
  await page.click('[data-tab="board"]');
  await page.fill('#dayPick', '2026-12-06'); await page.dispatchEvent('#dayPick', 'change');
  await page.waitForSelector('#gantt .bar.dinner:not(.off)');
  const bar = page.locator('#gantt .bar.dinner:not(.off)').first();
  const cid = await bar.getAttribute('data-dinner');
  const track = await bar.evaluate(el => el.parentNode.getBoundingClientRect().width);
  let S = await state();
  const mpp = (S.settings.view.to - S.settings.view.from) / track;
  /* move: +60 minutes */
  let bb = await bar.boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2 + 60 / mpp / 2, bb.y + bb.height / 2, { steps: 4 });
  await page.mouse.move(bb.x + bb.width / 2 + 60 / mpp, bb.y + bb.height / 2, { steps: 4 }); await page.mouse.up();
  S = await state();
  const moved = S.days['2026-12-06'].dinnerHours[cid];
  assert.ok(moved && moved[0] > S.settings.dinner.from, JSON.stringify(moved));
  assert.strictEqual(moved[1] - moved[0], S.settings.dinner.to - S.settings.dinner.from, 'moved, same length');
  assert.ok(!(await page.locator('#dlg').evaluate(d => d.open)), 'a drag opens no dialog');
  const b2 = page.locator('#gantt .bar.dinner[data-dinner="' + cid + '"]');
  assert.ok(await b2.evaluate(el => el.classList.contains('own')));
  /* stretch the left end back to 16:00 */
  bb = await b2.boundingBox();
  const want = 16 * 60, dx = (want - moved[0]) / mpp;
  await page.mouse.move(bb.x + 3, bb.y + bb.height / 2); await page.mouse.down();
  await page.mouse.move(bb.x + 3 + dx / 2, bb.y + bb.height / 2, { steps: 4 }); await page.mouse.move(bb.x + 3 + dx, bb.y + bb.height / 2, { steps: 4 }); await page.mouse.up();
  S = await state();
  assert.ok(Math.abs(S.days['2026-12-06'].dinnerHours[cid][0] - want) <= S.settings.snap, 'stretched to about 16:00');
  assert.strictEqual(S.days['2026-12-06'].dinnerHours[cid][1], moved[1]);
  /* click: the dinner dialog, digits only */
  await b2.click();
  await page.waitForSelector('#dlg[open] >> text=Dinner ·');
  await page.click('#dnFrom'); await page.keyboard.type('1700');
  assert.strictEqual(await page.inputValue('#dnFrom'), '17:00');
  await page.keyboard.type('2230');
  assert.strictEqual(await page.inputValue('#dnTo'), '22:30');
  await dlgButton('Save');
  S = await state();
  assert.deepStrictEqual(S.days['2026-12-06'].dinnerHours[cid], [1020, 1350]);
  /* "Usual hours" puts it back; then no dinner today */
  await b2.click(); await page.waitForSelector('#dlg[open] >> text=Dinner ·');
  await dlgButton('Usual hours');
  await page.uncheck('#dnOn');
  await dlgButton('Save');
  S = await state();
  assert.ok(!S.days['2026-12-06'].dinnerHours[cid], 'usual hours again');
  assert.strictEqual(S.days['2026-12-06'].dinner[cid], false);
  assert.ok(await page.locator('#gantt .bar.dinner.off[data-dinner="' + cid + '"]').count());
  /* and on again from the dialog */
  await page.locator('#gantt .bar.dinner.off[data-dinner="' + cid + '"]').click();
  await page.check('#dnOn'); await dlgButton('Save');
  S = await state();
  assert.ok(!(cid in S.days['2026-12-06'].dinner), 'back to the person\'s usual');
  await page.screenshot({ path: path.join(SHOTS, 'dinner.png') });
});

test('panels: drag the dividers to resize the crew list and the checks; kept after a reload; double-click resets', async () => {
  const w = sel => page.locator(sel).evaluate(el => Math.round(el.getBoundingClientRect().width));
  const side0 = await w('#side'), iss0 = await w('#issues');
  const sp = page.locator('.split[data-split="side"]'), ip = page.locator('.split[data-split="issues"]');
  let bb = await sp.boundingBox();
  await page.mouse.move(bb.x + 4, bb.y + 200); await page.mouse.down();
  await page.mouse.move(bb.x + 64, bb.y + 200, { steps: 5 }); await page.mouse.up();
  assert.ok(Math.abs(await w('#side') - (side0 + 60)) <= 2, 'side ' + await w('#side'));
  bb = await ip.boundingBox();
  await page.mouse.move(bb.x + 4, bb.y + 200); await page.mouse.down();
  await page.mouse.move(bb.x - 46, bb.y + 200, { steps: 5 }); await page.mouse.up();
  assert.ok(Math.abs(await w('#issues') - (iss0 + 50)) <= 2, 'issues ' + await w('#issues'));
  /* far too narrow is held at the smallest width */
  bb = await sp.boundingBox();
  await page.mouse.move(bb.x + 4, bb.y + 200); await page.mouse.down();
  await page.mouse.move(bb.x - 400, bb.y + 200, { steps: 5 }); await page.mouse.up();
  assert.strictEqual(await w('#side'), 170);
  await page.mouse.move(bb.x - 400 + 4, bb.y + 200);
  bb = await sp.boundingBox();
  await page.mouse.move(bb.x + 4, bb.y + 200); await page.mouse.down();
  await page.mouse.move(bb.x + 134, bb.y + 200, { steps: 5 }); await page.mouse.up();
  const side1 = await w('#side');
  await page.reload(); await page.waitForFunction(() => window.__rs && window.__rs()); await notNow();
  assert.strictEqual(await w('#side'), side1);
  assert.ok(Math.abs(await w('#issues') - (iss0 + 50)) <= 2);
  await page.screenshot({ path: path.join(SHOTS, 'panels.png') });
  await page.locator('.split[data-split="side"]').dblclick();
  await page.locator('.split[data-split="issues"]').dblclick();
  assert.strictEqual(await w('#side'), side0); assert.strictEqual(await w('#issues'), iss0);
});

test('board: a duty line jumps to its people on the timeline, or shows its card when nobody is on it', async () => {
  await page.click('[data-tab="board"]');
  await page.fill('#dayPick', '2026-12-06'); await page.dispatchEvent('#dayPick', 'change');
  await page.waitForSelector('#dutyBar .dline');
  const lines = await page.locator('#dutyBar .dline').evaluateAll(els => els.map(e => ({ id: e.dataset.duty, n: +e.querySelector('.tag').textContent.split('/')[0] })));
  const manned = lines.filter(l => l.n > 0).pop(), empty = lines.find(l => l.n === 0);
  assert.ok(manned && empty, JSON.stringify(lines));
  await page.evaluate(() => document.querySelector('#centre').scrollTo(0, 0));
  await page.click('#dutyBar .dline[data-duty="' + manned.id + '"] .dn');
  await page.waitForSelector('#gantt .gsec.flash');
  await page.waitForTimeout(700);
  /* scrolled down to its group, which is in view */
  const pos = await page.evaluate(id => { const c = document.querySelector('#centre'), r = c.getBoundingClientRect(), s = document.querySelector('#gantt .gsec[data-duty="' + id + '"]').getBoundingClientRect(); return { top: s.top - r.top, h: r.height, st: c.scrollTop }; }, manned.id);
  assert.ok(pos.st > 0 && pos.top >= 0 && pos.top < pos.h - 40, JSON.stringify(pos));
  assert.ok(await page.locator('#gantt .grow.flash').count() >= manned.n, 'its people flash');
  assert.ok(await page.locator('#ctx:not([hidden])').count() === 0, 'no card for a manned duty');
  await page.screenshot({ path: path.join(SHOTS, 'duty-jump.png') });
  /* nobody on it: the card */
  await page.click('#dutyBar .dline[data-duty="' + empty.id + '"] .dn');
  await page.waitForSelector('#ctx.dcard:not([hidden])');
  const card = await page.innerText('#ctx');
  for (const w of ['Nobody yet', 'Sea day', 'Port day', 'Turnaround', 'Edit in Templates']) assert.ok(card.includes(w), w + ' in ' + card);
  await page.screenshot({ path: path.join(SHOTS, 'duty-card.png') });
  await page.click('#ctx [data-cx="tpl"]');
  assert.strictEqual(await page.locator('.page.on [data-dn="' + empty.id + '"]').count(), 1, 'Templates open');
  await page.click('[data-tab="board"]');
});

test('crew in charge: ticked on the crew card, they leave the board and go to their own group', async () => {
  await page.click('[data-tab="board"]');
  await page.fill('#dayPick', '2026-12-06'); await page.dispatchEvent('#dayPick', 'change');
  await page.waitForSelector('#gantt .bar');
  let S = await state();
  const a0 = S.days['2026-12-06'].assigns[0], cid = a0.crew, nm = S.crew[cid].name;
  await page.click('[data-tab="roster"]'); await page.click('#tab-roster [data-card="' + cid + '"]:not([data-cardtab])');
  await page.waitForSelector('#dlg[open] #cpIc');
  assert.ok(await page.isDisabled('#cpIcOf'), 'the venue waits for the tick');
  await page.check('#cpIc');
  await page.locator('#dlg').screenshot({ path: path.join(SHOTS, 'incharge-card.png') });
  await dlgButton('Save');
  assert.ok(await page.locator('#dlg[open]').count(), 'a venue is needed');
  await page.fill('#cpIcOf', 'Crown Grill');
  await dlgButton('Save');
  S = await state();
  assert.strictEqual(S.crew[cid].inCharge, true); assert.strictEqual(S.crew[cid].inChargeOf, 'Crown Grill');
  assert.ok(!S.days['2026-12-06'].assigns.some(a => a.crew === cid), 'off the board');
  await page.click('[data-tab="board"]');
  const sec = page.locator('#crewList .crewsec[data-sec="incharge"]');
  assert.strictEqual(await sec.count(), 1);
  const row = page.locator('#crewList .crew.ic[data-crew="' + cid + '"]');
  assert.ok((await row.innerText()).includes('Crown Grill'));
  await row.scrollIntoViewIfNeeded();
  await page.locator('#side').screenshot({ path: path.join(SHOTS, 'incharge-list.png') });
  /* they can go on the CREW IN CHARGE page's duty only */
  const icd = Object.values(S.duties).find(d => d.sheet === 'InCharge').id, mdr = a0.duty;
  await row.dragTo(page.locator('#dutyBar .dline[data-duty="' + mdr + '"]'));
  S = await state();
  assert.ok(!S.days['2026-12-06'].assigns.some(a => a.crew === cid), 'not on an MDR duty');
  await row.dragTo(page.locator('#dutyBar .dline[data-duty="' + icd + '"]'));
  S = await state();
  assert.ok(S.days['2026-12-06'].assigns.some(a => a.crew === cid && a.duty === icd), 'on the CREW IN CHARGE duty');
  await page.screenshot({ path: path.join(SHOTS, 'incharge-board.png') });
  /* a regular crew member can't go on it */
  const other = S.days['2026-12-06'].assigns.find(a => S.crew[a.crew] && !S.crew[a.crew].inCharge).crew;
  await page.uncheck('#onlyFree').catch(() => {});
  await page.locator('#crewList .crew[data-crew="' + other + '"]').dragTo(page.locator('#dutyBar .dline[data-duty="' + icd + '"]'));
  S = await state();
  assert.ok(!S.days['2026-12-06'].assigns.some(a => a.crew === other && a.duty === icd), 'for the crew in charge only');
  await page.check('#onlyFree').catch(() => {});
  /* double-click opens the card; unticking puts them back */
  await page.locator('#crewList .crew.ic[data-crew="' + cid + '"], #crewList .crew[data-crew="' + cid + '"]').first().dblclick().catch(async () => { await page.click('[data-tab="roster"]'); await page.click('#tab-roster [data-card="' + cid + '"]:not([data-cardtab])'); });
  if (!(await page.locator('#dlg[open] #cpIc').count())) { await page.click('[data-tab="roster"]'); await page.click('#tab-roster [data-card="' + cid + '"]:not([data-cardtab])'); }
  await page.waitForSelector('#dlg[open] #cpIc');
  await page.click('#dlg .cardtabs button:has-text("Profile")');
  await page.uncheck('#cpIc'); await dlgButton('Save');
  S = await state();
  assert.strictEqual(S.crew[cid].inCharge, false);
  assert.ok(!S.days['2026-12-06'].assigns.some(a => a.crew === cid && a.duty === icd), 'off the CREW IN CHARGE duty');
  assert.strictEqual(await page.locator('#crewList .crew.ic').count(), 0);
  await page.click('#btnUndo'); await page.click('#btnUndo'); await page.click('#btnUndo');
  S = await state();
  assert.ok(S.days['2026-12-06'].assigns.some(a => a.crew === cid), 'undo puts them back on the board');
  assert.ok(!S.crew[cid].inCharge, nm);
});

test('medical off: ticked on the crew card with an off-until date and time, off the schedule until then', async () => {
  await page.click('[data-tab="board"]');
  await page.fill('#dayPick', '2026-12-06'); await page.dispatchEvent('#dayPick', 'change');
  await page.waitForSelector('#gantt .bar');
  let S = await state();
  const cid = S.days['2026-12-06'].assigns.find(a => S.crew[a.crew] && !S.crew[a.crew].inCharge).crew;
  await page.click('[data-tab="roster"]'); await page.click('#tab-roster [data-card="' + cid + '"]:not([data-cardtab])');
  await page.waitForSelector('#dlg[open] #cpMed');
  assert.ok(await page.locator('#dlg .medrow').isHidden(), 'the date waits for the tick');
  await page.check('#cpMed');
  assert.ok(await page.locator('#cpMedTo').isVisible());
  assert.strictEqual(await page.getAttribute('#cpMedTo', 'type'), 'datetime-local');
  await page.fill('#cpMedTo', '');
  await dlgButton('Save');
  assert.ok(await page.locator('#dlg[open]').count(), 'a date and time are needed');
  await page.fill('#cpMedTo', '2026-12-07T14:00');
  await page.locator('#dlg').screenshot({ path: path.join(SHOTS, 'medical-card.png') });
  await dlgButton('Save');
  S = await state();
  assert.deepStrictEqual(S.crew[cid].medOff, { until: '2026-12-07T14:00', from: '2026-12-06' });
  assert.ok(!S.days['2026-12-06'].assigns.some(a => a.crew === cid), 'off the board');
  await page.click('[data-tab="board"]');
  await page.uncheck('#onlyFree');
  const row = page.locator('#crewList .crew[data-crew="' + cid + '"]');
  assert.ok((await row.getAttribute('class')).includes('na'));
  assert.match(await row.innerText(), /medical off/); assert.match(await row.innerText(), /until Mon 7 Dec 14:00/);
  await row.scrollIntoViewIfNeeded();
  await page.locator('#side').screenshot({ path: path.join(SHOTS, 'medical-list.png') });
  /* the last day: available, with the time shown */
  await page.click('[data-act="nextday"]');
  assert.match(await page.locator('#crewList .crew[data-crew="' + cid + '"]').innerText(), /medical off until 14:00 today/);
  await page.click('[data-act="prevday"]');
  await page.check('#onlyFree');
  /* undo puts it all back */
  await page.click('#btnUndo');
  S = await state();
  assert.ok(!S.crew[cid].medOff);
  assert.ok(S.days['2026-12-06'].assigns.some(a => a.crew === cid));
});

test('rules: a board ending at 00:00 runs to midnight; an end before the start is refused', async () => {
  await page.click('[data-tab="rules"]');
  await page.fill('#bTo', '00:00'); await page.dispatchEvent('#bTo', 'change');
  let S = await state();
  assert.strictEqual(S.settings.view.to, 1440);
  assert.strictEqual(await page.inputValue('#bTo'), '00:00');
  await page.click('[data-tab="board"]');
  await page.fill('#dayPick', '2026-12-06'); await page.dispatchEvent('#dayPick', 'change');
  await page.waitForSelector('#gantt .bar.dinner', { state: 'attached' });
  /* every bar inside the timeline, with a width */
  const bad = await page.locator('#gantt .bar').evaluateAll(els => els.filter(b => { const t = b.parentNode.getBoundingClientRect(), r = b.getBoundingClientRect(); return r.width <= 0 || r.left < t.left - 1 || r.right > t.right + 1; }).length);
  assert.strictEqual(bad, 0);
  await page.screenshot({ path: path.join(SHOTS, 'board-midnight.png') });
  const ticks = await page.locator('#gantt .axis span, #gantt .tick').allInnerTexts();
  assert.ok(ticks.length === 0 || ticks.includes('23'), ticks.join(','));
  /* an end before the start, and a dinner ending at 00:00 */
  await page.click('[data-tab="rules"]');
  await page.fill('#bTo', '03:00'); await page.dispatchEvent('#bTo', 'change');
  S = await state();
  assert.strictEqual(S.settings.view.to, 1440, 'refused');
  assert.strictEqual(await page.inputValue('#bTo'), '00:00', 'the field shows what is kept');
  await page.fill('#dTo', '00:00'); await page.dispatchEvent('#dTo', 'change');
  S = await state();
  assert.strictEqual(S.settings.dinner.to, 1440);
  /* back to the usual */
  await page.fill('#dTo', '23:00'); await page.dispatchEvent('#dTo', 'change');
  await page.fill('#bTo', '23:30'); await page.dispatchEvent('#bTo', 'change');
  S = await state();
  assert.strictEqual(S.settings.view.to, 1410); assert.strictEqual(S.settings.dinner.to, 1380);
  await page.click('[data-tab="board"]');
});

test('no script errors', () => { assert.deepStrictEqual(errors, []); });
