/* Crew Assigner and ReCrew Scheduler on one recrew_db, in Chromium, with both built apps copied into one folder:
 *   Crew Assigner opens today's W.F.M crew from recrew_db by itself, and saves its work into the same file
 *   (under "assigner") without touching the Scheduler's part;
 *   the Scheduler saves and keeps Crew Assigner's part;
 *   a change in the Scheduler shows up in Crew Assigner with the placements kept;
 *   another computer reads Crew Assigner's work from recrew_db, and is given the folder once to save.
 * Folder pickers cannot be driven by a test, so the folder is a stand-in whose files are the real files on disk. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium } = require('playwright');
const M = require('../src/model.js');
const DB = require('../src/dbfile.js');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'recrew-ca-'));
const CA = 'file://' + path.join(DIR, 'CrewAssigner.html'), RS = 'file://' + path.join(DIR, 'ReCrewScheduler.html'), DBJS = path.join(DIR, 'recrew_db.js');
const SHOTS = path.join(__dirname, 'shots');
const d0 = new Date(), ISO = d0.getFullYear() + '-' + String(d0.getMonth() + 1).padStart(2, '0') + '-' + String(d0.getDate()).padStart(2, '0');
let browser;

const NAMES = ['Dela Cruz, Juan Miguel', 'Okoro, Chinedu Paul', 'Tan, Wei Ming', 'Mensah, Kwame Kofi', 'Ramos, Ana Lisa', 'Newman, Kelly Ann', 'Silva, Bruno', 'Kim, Min Jun', 'Perera, Kasun', 'Ali, Mohammed'];
function plan() {
  const S = M.empty();
  NAMES.forEach((n, i) => { S.crew['c' + i] = { id: 'c' + i, name: n, position: i % 2 ? 'JWTR' : 'WTR', fromList: true, active: true, daysOff: [], aliases: [], notes: '' }; });
  M.newDay(S, ISO, 'sea', '');
  const D = n => M.dutyList(S).find(x => x.name === n).id;
  ['c0', 'c1', 'c2'].forEach(c => M.addAssign(S, ISO, c, D('BREAKFAST HC ON DUTY')));
  S.days[ISO].assigns[0].lead = true;
  ['c3', 'c4', 'c5'].forEach(c => M.addAssign(S, ISO, c, D('LUNCH W.F.M')));
  const hc = M.addAssign(S, ISO, 'c6', D('HC SERVICE')); hc.ranges = [[12 * 60, 15 * 60]];   /* personal hours */
  M.addAssign(S, ISO, 'c7', D('BREAKFAST MDR'));     /* not W.F.M: not for Crew Assigner */
  M.addAssign(S, ISO, 'c8', D('QUARANTINE TEAM'));   /* the Others page: neither */
  S.savedAt = Date.now() - 60000;
  return S;
}
const onDisk = () => DB.parse(fs.readFileSync(DBJS, 'utf8'));
async function until(fn, what) { for (let i = 0; i < 60; i++) { try { if (await fn()) return; } catch (e) { } await new Promise(r => setTimeout(r, 100)); } assert.fail(what); }

const inDir = p => { const f = path.resolve(DIR, p); if (!f.startsWith(DIR)) throw new Error('outside'); return f; };
/* a browser of its own (another computer when fresh); known: the Scheduler was given the folder on it */
async function browserCtx(known) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.exposeFunction('fsExists', p => fs.existsSync(inDir(p)));
  await ctx.exposeFunction('fsRead', p => fs.readFileSync(inDir(p), 'utf8'));
  await ctx.exposeFunction('fsWrite', (p, t) => { fs.writeFileSync(inDir(p), t); });
  await ctx.exposeFunction('fsMkdir', p => { fs.mkdirSync(inDir(p), { recursive: true }); });
  await ctx.exposeFunction('fsList', p => fs.readdirSync(inDir(p || '.')));
  await ctx.exposeFunction('fsRemove', p => { fs.rmSync(inDir(p)); });
  await ctx.addInitScript(([name, known]) => {
    const nf = () => new DOMException('not found', 'NotFoundError');
    const file = (p, n) => ({ kind: 'file', name: n, getFile: async () => ({ text: async () => window.fsRead(p) }),
      createWritable: async () => { let b = ''; return { write: async x => { b += x; }, close: async () => window.fsWrite(p, b) }; } });
    const dir = (rel, n) => ({ kind: 'directory', name: n,
      queryPermission: async () => 'granted', requestPermission: async () => 'granted',
      getFileHandle: async (f, o) => { const p = rel + f; if (!(await window.fsExists(p))) { if (!(o && o.create)) throw nf(); await window.fsWrite(p, ''); } return file(p, f); },
      getDirectoryHandle: async (d, o) => { const p = rel + d + '/'; if (!(await window.fsExists(p))) { if (!(o && o.create)) throw nf(); await window.fsMkdir(p); } return dir(p, d); },
      keys: () => { let a = null, i = 0; return { next: async () => { if (!a) a = await window.fsList(rel); return i < a.length ? { done: false, value: a[i++] } : { done: true }; } }; },
      removeEntry: async f => window.fsRemove(rel + f) });
    window.showDirectoryPicker = async () => { window.__picked = (window.__picked || 0) + 1; return dir('', name); };
    if (known) window.__recrewTestDir = dir('', name);
  }, [path.basename(DIR), !!known]);
  return ctx;
}
async function openCA(ctx) {
  const page = await ctx.newPage();
  page.errs = []; page.on('pageerror', e => page.errs.push(e.message));
  await page.goto(CA);
  await page.waitForFunction(() => window.__crew && window.__crew.state);
  return page;
}
const caState = page => page.evaluate(() => JSON.parse(JSON.stringify(window.__crew.state)));

test.before(async () => {
  for (const f of ['CrewAssigner.html', 'ReCrewScheduler.html']) fs.copyFileSync(path.join(__dirname, '../../dist', f), path.join(DIR, f));
  fs.writeFileSync(DBJS, DB.text(plan()));
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); fs.rmSync(DIR, { recursive: true, force: true }); });

let A, ctxA, placed;
test('Crew Assigner opens today\'s W.F.M crew from recrew_db, and saves its work into the same file', async () => {
  const before = onDisk();
  ctxA = await browserCtx(true);
  A = await openCA(ctxA);
  await A.waitForSelector('#dlgSession[open]');
  let S = await caState(A);
  assert.strictEqual(S.meta.source, 'recrew');
  assert.strictEqual(S.meta.iso, ISO);
  assert.strictEqual(S.fileName, 'ReCrew Scheduler');
  /* the W.F.M duties only: not the MDR, not the Others page */
  const names = S.entries.map(e => e.name).sort();
  assert.deepStrictEqual(names, NAMES.slice(0, 7).slice().sort());
  const lead = S.entries.find(e => e.name === NAMES[0]);
  assert.strictEqual(lead.lead, true);
  assert.strictEqual(S.entries.find(e => e.name === NAMES[6]).hours, '12:00-15:00', 'personal hours');
  assert.deepStrictEqual(S.blocks.map(b => b.title), ['BREAKFAST HC ON DUTY 05:30-11:30', 'LUNCH W.F.M 09:30-11:00 & 11:30-16:00', 'HC SERVICE 11:30-13:30']);
  assert.ok(await A.locator('#rcBtn:not([hidden])').count(), 'ReCrew day button');
  /* every group has its own colour, on the group heading and the names */
  assert.deepStrictEqual(S.blocks.map(b => b.color), [0, 1, 2]);
  const cols = await A.locator('#pool .chip').evaluateAll(els => [...new Set(els.map(e => e.style.getPropertyValue('--c')))]);
  assert.ok(cols.length >= 2 && cols.every(c => /^#[0-9a-f]{6}$/i.test(c.trim())), cols.join(','));
  await A.click('#dlgSession [data-ses="lunch"]');
  /* the shared folder was taken from the Scheduler: no question, saving into recrew_db */
  assert.strictEqual(await A.evaluate(() => window.__picked || 0), 0);
  await until(async () => (await A.locator('#dbTxt').innerText()).startsWith('recrew_db'), 'db pill');
  await until(() => onDisk().assigner, 'assigner written');
  /* place someone; it goes into recrew_db */
  const chip = A.locator('#pool .chip', { hasText: NAMES[3] });
  placed = await chip.getAttribute('data-id');
  await chip.click();
  await A.locator('#board .st[data-st]').first().click();
  S = await caState(A);
  const st = S.assigns.lunch[placed];
  assert.ok(st, 'placed');
  await until(() => { const a = onDisk().assigner; return a && a.data.assigns.lunch[placed] === st; }, 'placement saved into recrew_db');
  /* the Scheduler's part is as it was, save time and all */
  const after = onDisk();
  assert.strictEqual(after.savedAt, before.savedAt);
  assert.deepStrictEqual(after.data, before.data);
  assert.strictEqual(after.assigner.app, 'CrewAssigner');
  await A.screenshot({ path: path.join(SHOTS, 'assigner-recrew.png') });
});

test('ReCrew Scheduler saves recrew_db and keeps Crew Assigner\'s part; a link opens Crew Assigner', async () => {
  const ctx = await browserCtx(false);
  const R = await ctx.newPage();
  await R.goto(RS);
  await R.waitForFunction(() => window.__rs && Object.keys(window.__rs().days).length);
  assert.match(await R.locator('#dbChip').innerText(), /not saving/);
  await R.click('#dbChip');
  await R.locator('#dlg .df button', { hasText: 'Pick the folder' }).click();
  await until(async () => (await R.locator('#dbChip').innerText()) === '● recrew_db', 'linked');
  /* a change in the Scheduler: another person on LUNCH W.F.M (as the board does it) */
  await R.evaluate(iso => { /* the same change the board makes, through the app's own state */
    const S = window.__rs(), id = Object.keys(S.duties).find(k => S.duties[k].name === 'LUNCH W.F.M');
    S.days[iso].assigns.push({ id: 'aX', crew: 'c9', duty: id, ranges: S.duties[id].ranges.sea.map(r => r.slice()), lead: false, note: '' });
  }, ISO);
  await R.click('[data-act="dayinfo"]'); await R.fill('#dlg input[type="text"]', 'Cozumel'); await R.locator('#dlg .df button', { hasText: 'Save' }).click();
  await until(() => onDisk().data.days[ISO].port === 'Cozumel', 'scheduler saved');
  const f = onDisk();
  assert.ok(f.assigner && f.assigner.data.assigns.lunch[placed], 'Crew Assigner\'s part kept');
  assert.ok(f.data.days[ISO].assigns.some(a => a.crew === 'c9'));
  /* the menu has a way to Crew Assigner */
  await R.click('[data-act="menu"]');
  const [pop] = await Promise.all([ctx.waitForEvent('page'), R.click('[data-act="assigner"]')]);
  await pop.waitForLoadState();
  assert.match(pop.url(), /CrewAssigner\.html$/);
  await ctx.close();
});

test('a change in the Scheduler shows up in Crew Assigner by itself; placements are kept', async () => {
  await A.evaluate(() => window.dispatchEvent(new Event('focus')));
  await until(async () => (await caState(A)).entries.some(e => e.name === NAMES[9]), 'new person read');
  const S = await caState(A);
  assert.strictEqual(S.meta.sea, 'SEA DAY Cozumel');
  const mens = S.entries.find(e => e.name === NAMES[3]);
  assert.ok(S.assigns.lunch[mens.id], 'placement kept');
  assert.ok(!(await A.locator('#dlgSession[open]').count()), 'no question asked');
  assert.ok(!(await A.locator('#dlgDate[open]').count()));
  await until(async () => /Updated from ReCrew Scheduler/.test(await A.locator('body').innerText()), 'toast');
  /* the days dialog */
  await A.click('#rcBtn');
  await A.waitForSelector('#dlgRecrew[open] .rc-day.cur');
  assert.match(await A.locator('#dlgRecrew .rc-day.cur').innerText(), /8 crew/);
  await A.screenshot({ path: path.join(SHOTS, 'assigner-days.png') });
  await A.locator('#dlgRecrew .dlg-f button').click();
  /* Crew Assigner saving again keeps the Scheduler's latest part */
  await A.locator('#pool .chip', { hasText: NAMES[9] }).click();
  await A.locator('#board .st[data-st]').nth(1).click();
  await until(() => { const a = onDisk().assigner; return a && Object.keys(a.data.assigns.lunch).length === 2; }, 'second placement saved');
  assert.strictEqual(onDisk().data.days[ISO].port, 'Cozumel');
  assert.deepStrictEqual(A.errs, []);
});

test('another computer: Crew Assigner\'s work is read from recrew_db; the folder is given once to save', async () => {
  const ctx = await browserCtx(false);
  const B = await openCA(ctx);
  await until(async () => { const S = await caState(B); return S.meta && S.meta.source === 'recrew' && Object.keys(S.assigns.lunch).length === 2; }, 'read from recrew_db');
  if (await B.locator('#dlgSession[open]').count()) await B.click('#dlgSession [data-ses="lunch"]');
  assert.match(await B.locator('#dbTxt').innerText(), /No database file/);
  await B.click('#dbPill');
  await B.locator('#dlgDb [data-act="dbrecrew"]').click();
  await until(async () => (await B.locator('#dbTxt').innerText()).startsWith('recrew_db'), 'saving into recrew_db');
  assert.strictEqual(await B.evaluate(() => window.__picked), 1);
  assert.deepStrictEqual(B.errs, []);
  await ctx.close();
});
