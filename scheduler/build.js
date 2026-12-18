/* Builds dist/ReCrewScheduler.html: one file with every library inlined, which opens from disk with no internet. */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const rd = p => fs.readFileSync(path.join(root, p), 'utf8');
const safe = s => s.replace(/<\/script/gi, '<\\/script');
const parts = {
  CSS: 'scheduler/src/app.css',
  XLSX: 'node_modules/xlsx-js-style/dist/xlsx.bundle.js',   /* SheetJS with cell styles: reads schedules, writes the styled Excel */
  JSPDF: 'node_modules/jspdf/dist/jspdf.umd.min.js',          /* the printed schedule as a PDF */
  PARSER: 'src/parser.js',                                     /* Crew Assigner's schedule reader, shared */
  TIME: 'scheduler/src/time.js', REST: 'scheduler/src/rest.js', NAMES: 'scheduler/src/names.js', MASTER: 'scheduler/src/master.js',
  MODEL: 'scheduler/src/model.js', LAYOUT: 'scheduler/src/layout.js', PDF: 'scheduler/src/pdf.js', STORE: 'scheduler/src/store.js', DBFILE: 'scheduler/src/dbfile.js', LEGACY: 'scheduler/src/legacy.js', APP: 'scheduler/src/app.js'
};
/* the Inter font (SIL Open Font License, scheduler/fonts/OFL.txt), cut down to Latin letters, for the PDF */
const font = n => fs.readFileSync(path.join(root, 'scheduler/fonts', n)).toString('base64');
const FONTS = 'window.RS_FONTS=' + JSON.stringify({ regular: font('Inter-Regular.ttf'), semibold: font('Inter-SemiBold.ttf'), bold: font('Inter-Bold.ttf') }) + ';';
let html = rd('scheduler/src/app.html');
html = html.replace('/*__FONTS__*/', () => FONTS);
for (const [k, p] of Object.entries(parts)) {
  const mark = '/*__' + k + '__*/';
  if (!html.includes(mark)) throw new Error('missing ' + mark);
  html = html.replace(mark, () => k === 'CSS' ? rd(p) : safe(rd(p)));
}
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/ReCrewScheduler.html'), html);
console.log('built dist/ReCrewScheduler.html', (html.length / 1024).toFixed(0) + ' KB');
