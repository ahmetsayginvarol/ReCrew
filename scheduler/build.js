/* Builds dist/ReCrewScheduler.html: one file with every library inlined, which opens from disk with no internet. */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const rd = p => fs.readFileSync(path.join(root, p), 'utf8');
const safe = s => s.replace(/<\/script/gi, '<\\/script');
const parts = {
  CSS: 'scheduler/src/app.css',
  XLSX: 'node_modules/xlsx-js-style/dist/xlsx.bundle.js',   /* SheetJS with cell styles: reads schedules, writes the styled Excel */
  PARSER: 'src/parser.js',                                     /* Crew Assigner's schedule reader, shared */
  TIME: 'scheduler/src/time.js', REST: 'scheduler/src/rest.js', NAMES: 'scheduler/src/names.js', MASTER: 'scheduler/src/master.js',
  MODEL: 'scheduler/src/model.js', LAYOUT: 'scheduler/src/layout.js', STORE: 'scheduler/src/store.js', APP: 'scheduler/src/app.js'
};
let html = rd('scheduler/src/app.html');
for (const [k, p] of Object.entries(parts)) {
  const mark = '/*__' + k + '__*/';
  if (!html.includes(mark)) throw new Error('missing ' + mark);
  html = html.replace(mark, () => k === 'CSS' ? rd(p) : safe(rd(p)));
}
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/ReCrewScheduler.html'), html);
console.log('built dist/ReCrewScheduler.html', (html.length / 1024).toFixed(0) + ' KB');
