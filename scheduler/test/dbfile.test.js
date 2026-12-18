/* recrew_db: the data file next to the app. Written as a script (the one way a page opened from disk can read a
   file beside it), read back, a copy kept once a day, and never overwritten when someone else saved it. */
const test = require('node:test');
const assert = require('node:assert');
const DB = require('../src/dbfile.js');
const M = require('../src/model.js');

/* a folder as the File System Access API gives it, in memory */
function folder(name) {
  const files = new Map(), dirs = new Map();
  const file = n => ({
    getFile: async () => ({ text: async () => files.get(n) }),
    createWritable: async () => { let buf = ''; return { write: async b => { buf += b; }, close: async () => { files.set(n, buf); } }; }
  });
  return {
    name, files, dirs,
    getFileHandle: async (n, o) => { if (!files.has(n)) { if (!(o && o.create)) { const e = new Error('not found'); e.name = 'NotFoundError'; throw e; } files.set(n, ''); } return file(n); },
    getDirectoryHandle: async (n, o) => { if (!dirs.has(n)) { if (!(o && o.create)) throw new Error('not found'); dirs.set(n, folder(n)); } return dirs.get(n); },
    keys: () => { const it = [...files.keys()][Symbol.iterator](); return { next: async () => it.next() }; },
    removeEntry: async n => { files.delete(n); }
  };
}
const state = (n, at) => { const S = M.empty(); S.crew.c1 = { id: 'c1', name: 'Tan, Wei Ming' }; S.note = n; S.savedAt = at; return S; };

test('the file is a script around JSON, and reads back', () => {
  const S = state('a', 1000), t = DB.text(S);
  assert.match(t, /^\/\*[\s\S]*\*\/\nwindow\.RECREW_DB = \{/);
  const o = DB.parse(t);
  assert.strictEqual(o.savedAt, 1000); assert.strictEqual(o.data.note, 'a');
  /* evaluated as the page does */
  const win = {}; new Function('window', t)(win);
  assert.deepStrictEqual(win.RECREW_DB, o);
  /* plain JSON (a backup, a history copy) reads too; anything else does not */
  assert.strictEqual(DB.parse(JSON.stringify(DB.wrap(S))).data.note, 'a');
  assert.strictEqual(DB.parse('{"x":1}'), null);
  assert.strictEqual(DB.parse('window.RECREW_DB = {broken'), null);
});

test('saving: written to recrew_db.js; the first save of a day keeps the file as it was', async () => {
  const dir = folder('ReCrew');
  const L = new DB.Link(dir);
  await L.save(state('first', 1000));
  assert.strictEqual(DB.parse(dir.files.get('recrew_db.js')).data.note, 'first');
  assert.strictEqual(dir.dirs.size, 0, 'nothing to keep the first time');
  const L2 = new DB.Link(dir); L2.known = 1000;          /* the next day: a new window opens it */
  await L2.save(state('second', 2000));
  await L2.save(state('third', 3000));
  const hist = dir.dirs.get(DB.HIST), today = DB.day(Date.now());
  assert.deepStrictEqual([...hist.files.keys()], ['recrew_db_' + today + '.json']);
  assert.strictEqual(JSON.parse(hist.files.get('recrew_db_' + today + '.json')).data.note, 'first');
  assert.strictEqual(DB.parse(dir.files.get('recrew_db.js')).data.note, 'third');
  assert.strictEqual((await DB.read(dir)).db.savedAt, 3000);
});

test('history keeps the last 30 days', async () => {
  const dir = folder('ReCrew'), h = await dir.getDirectoryHandle(DB.HIST, { create: true });
  for (let i = 1; i <= 35; i++) h.files.set('recrew_db_2026-10-' + String(i).padStart(2, '0') + '.json', '{}');
  h.files.set('notes.txt', 'mine');
  const L = new DB.Link(dir);
  await L.save(state('a', 1000));
  L.known = 1000; L.kept = '';
  await L.save(state('b', 2000));
  const names = [...h.files.keys()].filter(n => n.startsWith('recrew_db_'));
  assert.strictEqual(names.length, DB.KEEP);
  assert.ok(!h.files.has('recrew_db_2026-10-01.json') && h.files.has('notes.txt'));
});

test('a file saved elsewhere meanwhile is not overwritten, unless asked', async () => {
  const dir = folder('ReCrew');
  const A = new DB.Link(dir), B = new DB.Link(dir);
  await A.save(state('A1', 1000));
  B.known = 1000;
  await B.save(state('B1', 2000));                       /* another computer */
  await assert.rejects(A.save(state('A2', 3000)), e => e.conflict && e.conflict.data.note === 'B1');
  assert.strictEqual(DB.parse(dir.files.get('recrew_db.js')).data.note, 'B1');
  await A.save(state('A2', 3000), true);
  assert.strictEqual(DB.parse(dir.files.get('recrew_db.js')).data.note, 'A2');
  /* B, which last wrote 2000, now sees A's save as someone else's */
  await assert.rejects(B.save(state("B2", 4000)), e => !!e.conflict);
});

test('recrew_db.json is read when there is no recrew_db.js', async () => {
  const dir = folder('ReCrew');
  dir.files.set('recrew_db.json', JSON.stringify(DB.wrap(state('json', 500))));
  const r = await DB.read(dir);
  assert.strictEqual(r.name, 'recrew_db.json'); assert.strictEqual(r.db.data.note, 'json');
  assert.strictEqual(await DB.read(folder('empty')), null);
});
