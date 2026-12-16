const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
(async () => {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(require('fs').readFileSync(process.argv[2])) }).promise;
  const pg = await doc.getPage(2);
  const tc = await pg.getTextContent();
  console.log('items', tc.items.length); tc.items.slice(0, 25).forEach(i => console.log(JSON.stringify([i.str, i.transform.map(v => +v.toFixed(1)), +i.width.toFixed(1)])));
  const ol = await pg.getOperatorList(); const O = pdfjs.OPS, name = {}; for (const k in O) name[O[k]] = k;
  const cnt = {}; ol.fnArray.forEach(f => cnt[name[f]] = (cnt[name[f]] || 0) + 1); console.log(cnt);
  let shown = 0; ol.fnArray.forEach((f, i) => { if (shown < 12 && /constructPath|Color|transform/.test(name[f])) { shown++; console.log(name[f], JSON.stringify(ol.argsArray[i]).slice(0, 160)); } });
})();
