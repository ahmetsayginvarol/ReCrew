process.removeAllListeners('warning'); const ow=console.warn; console.warn=(...a)=>{ if(!String(a[0]).includes('polyfill')) ow(...a); };
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js'), X = require('xlsx'), S = require('../src/pdfsheet.js'), fs = require('fs');
(async()=>{
  const wb = await S.pdfToWorkbook(pdfjs, X, new Uint8Array(fs.readFileSync(process.argv[2])));
  const ws = wb.Sheets[wb.SheetNames[+process.argv[3]||0]], R = X.utils.decode_range(ws['!ref']);
  const [r0,r1] = (process.argv[4]||'0-12').split('-').map(Number);
  for (let r=r0;r<=Math.min(r1,R.e.r);r++){const o=[];for(let c=0;c<=R.e.c;c++){const x=ws[X.utils.encode_cell({r,c})];if(x)o.push(c+(x.s?'['+x.s.fgColor.rgb+']':'')+':'+String(x.w||x.v).slice(0,22));}console.log(r,o.join(' | '));}
  console.log('merges', ws['!merges'].filter(m=>m.s.r>=r0&&m.s.r<=r1).map(m=>X.utils.encode_range(m)).join(' '));
})();
