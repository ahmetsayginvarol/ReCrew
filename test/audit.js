// Lists cells that look like a person's name but were not read, and entries that don't look like people.
const X = require('xlsx'); const P = require(process.env.PARSER || '../src/parser.js');
const file = process.argv[2];
const wb = X.readFile(file, { cellStyles: true, cellDates: true, cellFormula: true, bookFiles: true });
const res = P.parseWorkbook(X, wb);
const wb2 = X.readFile(file, { cellDates: true });
const got = {}; res.entries.forEach(e => { got[e.sheet + '!' + e.row + ':' + e.col] = e; });
const metaLeads = new Set(res.meta.leads.map(n => n.toLowerCase()));
let miss = [];
wb2.SheetNames.forEach(sn => {
  const ws = wb2.Sheets[sn]; if (!ws['!ref'] || (wb2.Workbook && wb2.Workbook.Sheets && (wb2.Workbook.Sheets.find(s => s.name === sn) || {}).Hidden)) return;
  Object.keys(ws).filter(k => k[0] !== '!').forEach(k => {
    const c = ws[k]; if (c.v == null || typeof c.v !== 'string') return;
    const a = X.utils.decode_cell(k);
    const nm = P.splitName(c.v); if (!nm) return;
    const key = P.clean(sn) + '!' + (a.r + 1) + ':' + (a.c + 1);
    if (got[key]) return;
    if (metaLeads.has(nm.base.toLowerCase())) return;
    miss.push(key + '  ' + JSON.stringify(P.clean(c.v)));
  });
});
console.log('ENTRIES', res.entries.filter(e => !e.lead).length, 'LEADS', res.entries.filter(e => e.lead).length, 'BLOCKS', res.blocks.length);
console.log('--- name-shaped cells NOT read (' + miss.length + '):'); miss.forEach(m => console.log('  ' + m));
const odd = res.entries.filter(e => /\d|\b(service|duty|station|team|buffet|support|report|waiter|closed|mess)\b/i.test(e.name) || e.name.split(' ').length > 6 || e.review);
console.log('--- suspicious entries (' + odd.length + '):'); odd.forEach(e => console.log('  ' + e.sheet + '!' + e.row + ':' + e.col + ' ' + JSON.stringify(e.name) + (e.review ? ' [' + e.review + ']' : '')));
console.log('--- blocks:'); res.blocks.forEach(b => console.log('  ' + b.sheet + ' | ' + b.title + (b.subs.length ? '  ‹' + b.subs.join(' / ') + '›' : '') + '  n=' + res.entries.filter(e => e.blockKey === b.key && !e.lead).length));
console.log('WARN', res.warnings.length, res.warnings.slice(0, 6));
