process.removeAllListeners('warning'); const ow=console.warn; console.warn=(...a)=>{ if(!String(a[0]).includes('polyfill')) ow(...a); };
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js'), X = require('xlsx'), P = require('../src/parser.js'), S = require('../src/pdfsheet.js'), fs = require('fs');
function sig(r){const m={};r.blocks.forEach(x=>m[x.key]=x.title.replace(/\s+/g,' ').trim());return r.entries.map(e=>(m[e.blockKey]||'?')+' :: '+e.name+(e.lead?' [LEAD]':''));}
(async()=>{
  const ref = P.parseWorkbook(X, X.readFile('/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx',{cellStyles:true,cellDates:true}));
  const wb = await S.pdfToWorkbook(pdfjs, X, new Uint8Array(fs.readFileSync(process.argv[2])));
  const got = P.parseWorkbook(X, wb);
  const A=sig(ref), B=sig(got), Bs=new Set(B), As=new Set(A);
  const nameOnly=r=>new Set(r.entries.map(e=>e.name+(e.lead?'*':'')));
  const an=nameOnly(ref), bn=nameOnly(got);
  console.log('xlsx entries',A.length,'pdf entries',B.length,'| same name+service',A.filter(x=>Bs.has(x)).length,'| same names',[...an].filter(x=>bn.has(x)).length,'/',an.size);
  console.log('meta',JSON.stringify(got.meta).slice(0,200));
  console.log('MISSING from pdf:\n  '+A.filter(x=>!Bs.has(x)).join('\n  '));
  console.log('EXTRA in pdf:\n  '+B.filter(x=>!As.has(x)).join('\n  '));
  console.log('warnings', got.warnings.slice(0,8));
})();
