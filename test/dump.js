const X = require('xlsx');
const P = require('../src/parser.js');
const file = process.argv[2] || '/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx';
const wb = X.readFile(file, { cellStyles: true, cellDates: true, cellFormula: true, bookFiles: true });
const res = P.parseWorkbook(X, wb);
console.log('META', JSON.stringify(res.meta));
console.log('WARN', res.warnings);
res.blocks.forEach(b => {
  const es = res.entries.filter(e => e.blockKey === b.key);
  console.log('\n## [' + b.sheet + ' | band ' + b.band + ' | row ' + (b.row + 1) + '] ' + b.title + (b.subs.length ? '  SUB:' + b.subs.join(' // ') : '') + (b.leads.length ? '  LEADS:' + b.leads.join(' / ') : ''));
  es.forEach(e => console.log('   ' + (e.lead ? '[LEAD] ' : '') + e.name + (e.tags.length ? ' {' + e.tags.join(',') + '}' : '') + (e.hours ? ' @' + e.hours : '') + (e.note ? ' note:' + e.note : '') + (e.role ? ' role:' + e.role : '') + (e.paper ? ' paper:' + e.paper : '') + '  (r' + e.row + 'c' + e.col + ')'));
});
console.log('\nTOTAL entries', res.entries.length, 'non-lead', res.entries.filter(e => !e.lead).length, 'blocks', res.blocks.length);
