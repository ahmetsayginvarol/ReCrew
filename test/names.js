// prints sheet|name|session-ish block title for every crew entry (non-lead), one per line
const X = require('xlsx'); const P = require(process.env.PARSER || '../src/parser.js');
const wb = X.readFile(process.argv[2], { cellStyles: true, cellDates: true, cellFormula: true, bookFiles: true });
const r = P.parseWorkbook(X, wb); const bk = {}; r.blocks.forEach(b => bk[b.key] = b);
r.entries.filter(e => !e.lead).forEach(e => console.log(e.sheet + '|' + e.name.toLowerCase().replace(/[^a-z]/g, '') + '|' + bk[e.blockKey].title.replace(/\s+/g, ' ').toLowerCase().replace(/[()]/g, '').trim()));
