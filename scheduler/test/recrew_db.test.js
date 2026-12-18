/* recrew_db end to end, in Chromium, on the built file copied into a folder of its own:
 *   no file → asked to create or locate → created in the app's folder, saved on every change;
 *   another computer (a fresh browser) opens the app → the data is read from recrew_db with no question;
 *   someone else saves recrew_db meanwhile → this window asks before overwriting.
 * Folder pickers cannot be driven by a test, so showDirectoryPicker gives a stand-in folder whose files are the
 * real files of that folder on disk. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium } = require('playwright');
const DB = require('../src/dbfile.js');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'recrew-'));
const APP = path.join(DIR, 'ReCrewScheduler.html'), URL_ = 'file://' + APP, DBJS = path.join(DIR, 'recrew_db.js');
let browser;
test.before(async () => {
  fs.copyFileSync(path.join(__dirname, '../../dist/ReCrewScheduler.html'), APP);
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); fs.rmSync(DIR, { recursive: true, force: true }); });

const inDir = p => { const f = path.resolve(DIR, p); if (!f.startsWith(DIR)) throw new Error('outside'); return f; };
async function linkedPage() {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.exposeFunction('fsExists', p => fs.existsSync(inDir(p)));
  await ctx.exposeFunction('fsRead', p => fs.readFileSync(inDir(p), 'utf8'));
  await ctx.exposeFunction('fsWrite', (p, t) => { fs.writeFileSync(inDir(p), t); });
  await ctx.exposeFunction('fsMkdir', p => { fs.mkdirSync(inDir(p), { recursive: true }); });
  await ctx.exposeFunction('fsList', p => fs.readdirSync(inDir(p || '.')));
  await ctx.exposeFunction('fsRemove', p => { fs.rmSync(inDir(p)); });
  await ctx.addInitScript(name => {
    const nf = () => new DOMException('not found', 'NotFoundError');
    const file = (p, n) => ({ kind: 'file', name: n, getFile: async () => ({ text: async () => window.fsRead(p) }),
      createWritable: async () => { let b = ''; return { write: async x => { b += x; }, close: async () => window.fsWrite(p, b) }; } });
    const dir = (rel, n) => ({ kind: 'directory', name: n,
      queryPermission: async () => 'granted', requestPermission: async () => 'granted',
      getFileHandle: async (f, o) => { const p = rel + f; if (!(await window.fsExists(p))) { if (!(o && o.create)) throw nf(); await window.fsWrite(p, ''); } return file(p, f); },
      getDirectoryHandle: async (d, o) => { const p = rel + d + '/'; if (!(await window.fsExists(p))) { if (!(o && o.create)) throw nf(); await window.fsMkdir(p); } return dir(p, d); },
      keys: () => { let a = null, i = 0; return { next: async () => { if (!a) a = await window.fsList(rel); return i < a.length ? { done: false, value: a[i++] } : { done: true }; } }; },
      removeEntry: async f => window.fsRemove(rel + f) });
    window.showDirectoryPicker = async () => dir('', name);
  }, path.basename(DIR));
  const page = await ctx.newPage();
  await page.goto(URL_);
  await page.waitForFunction(() => window.__rs && window.__rs());
  return page;
}
const onDisk = () => DB.parse(fs.readFileSync(DBJS, 'utf8'));
async function waitDisk(fn) { for (let i = 0; i < 50; i++) { try { if (fs.existsSync(DBJS) && fn(onDisk())) return; } catch (e) { } await new Promise(r => setTimeout(r, 100)); } assert.fail('recrew_db.js did not get there'); }
const btn = (page, label) => page.locator('#dlg .df button', { hasText: label }).click();

let A;
test('no recrew_db: asked to create or locate; created beside the app, saved on every change', async () => {
  A = await linkedPage();
  await A.waitForSelector('#dlg[open] .dh:text("recrew_db not found")');
  assert.ok((await A.locator('#dlg .db').innerText()).includes(DIR), 'shows the app folder');
  assert.ok(await A.locator('#dlg .df button', { hasText: 'Locate recrew_db' }).count());
  await A.screenshot({ path: path.join(__dirname, 'shots', 'recrew-db-setup.png') });
  await btn(A, 'Create new recrew_db');
  await waitDisk(d => d.app === 'ReCrewScheduler');
  assert.strictEqual(await A.locator('#dbChip').innerText(), '● recrew_db');
  /* a change goes to the file */
  await A.click('[data-act="makeday"]');
  const iso = await A.evaluate(() => Object.keys(window.__rs().days)[0]);
  assert.ok(iso);
  await waitDisk(d => d.data.days[iso]);
  /* the next save of the day keeps the file as it was */
  await A.click('[data-act="dayinfo"]'); await A.fill('#dlg input[type="text"]', 'Cozumel'); await btn(A, 'Save');
  await waitDisk(d => d.data.days[iso].port === 'Cozumel');
  const hist = path.join(DIR, DB.HIST, 'recrew_db_' + DB.day(Date.now()) + '.json');
  assert.ok(fs.existsSync(hist), 'history copy');
  const before = JSON.parse(fs.readFileSync(hist, 'utf8')).data.days[iso];
  assert.ok(!before || before.port !== 'Cozumel', 'the copy is the file before today\'s changes');
});

test('another computer: the app reads recrew_db beside it, no question asked', async () => {
  const ctx = await browser.newContext();                  /* a fresh browser: nothing stored */
  const B = await ctx.newPage();
  const errs = []; B.on('pageerror', e => errs.push(e.message));
  await B.goto(URL_);
  await B.waitForFunction(() => window.__rs && Object.keys(window.__rs().days).length);
  const S = await B.evaluate(() => window.__rs());
  assert.strictEqual(Object.values(S.days)[0].port, 'Cozumel');
  assert.ok(!(await B.locator('#dlg[open]').count()), 'no dialog');
  /* reading needs no folder; saving does, once on this computer */
  assert.match(await B.locator('#dbChip').innerText(), /not saving/);
  assert.deepStrictEqual(errs, []);
  await ctx.close();
});

test('saved elsewhere meanwhile: this window asks before overwriting', async () => {
  const other = onDisk(); other.data.days[Object.keys(other.data.days)[0]].port = 'Roatan'; other.savedAt = Date.now() + 1000;
  fs.writeFileSync(DBJS, DB.text(Object.assign(other.data, { savedAt: other.savedAt })));
  await A.click('[data-act="dayinfo"]'); await A.fill('#dlg input[type="text"]', 'Belize'); await btn(A, 'Save');
  await A.waitForSelector('#dlg[open] .dh:text("recrew_db was changed elsewhere")');
  assert.strictEqual(Object.values(onDisk().data.days)[0].port, 'Roatan', 'not overwritten');
  assert.match(await A.locator('#dbChip').innerText(), /changed/);
  await btn(A, 'Open their recrew_db');
  const S = await A.evaluate(() => window.__rs());
  assert.strictEqual(Object.values(S.days)[0].port, 'Roatan');
  /* and saving goes on */
  await A.click('[data-act="dayinfo"]'); await A.fill('#dlg input[type="text"]', 'Belize'); await btn(A, 'Save');
  await waitDisk(d => Object.values(d.data.days)[0].port === 'Belize');
  assert.strictEqual(await A.locator('#dbChip').innerText(), '● recrew_db');
});

test('a reload in the same browser opens the newest data', async () => {
  await A.reload();
  await A.waitForFunction(() => window.__rs && Object.keys(window.__rs().days).length);
  assert.strictEqual(Object.values(await A.evaluate(() => window.__rs().days))[0].port, 'Belize');
  assert.ok(!(await A.locator('#dlg[open]').count()));
});
