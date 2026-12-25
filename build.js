const fs = require('fs'), path = require('path');
const rd = p => fs.readFileSync(path.join(__dirname, p), 'utf8');
const safe = s => s.replace(/<\/script/gi, '<\\/script');
let html = rd('src/app.html');
html = html.replace('/*__CSS__*/', () => rd('src/app.css'));
html = html.replace('/*__XLSX__*/', () => safe(rd('node_modules/xlsx/dist/xlsx.full.min.js')));
html = html.replace('/*__PDFJS__*/', () => safe(rd('node_modules/pdfjs-dist/build/pdf.min.js')));
html = html.replace('/*__PDFWORKER__*/', () => safe(rd('node_modules/pdfjs-dist/build/pdf.worker.min.js')));
html = html.replace('/*__FLOORMAP__*/', () => safe(rd('src/floormap.js')));
html = html.replace('/*__SYNC__*/', () => safe(rd('src/sync.js')));
html = html.replace('/*__RECREW__*/', () => safe(rd('src/recrew.js')));
html = html.replace('/*__DB__*/', () => safe(rd('src/db.js')));
html = html.replace('/*__PDFSHEET__*/', () => safe(rd('src/pdfsheet.js')));
html = html.replace('/*__PARSER__*/', () => safe(rd('src/parser.js')));
html = html.replace('/*__APP__*/', () => safe(rd('src/app.js')));
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/CrewAssigner.html'), html);
console.log('built', (html.length / 1024).toFixed(0) + ' KB');

/* the crew page and the manager page of the cloud site */
for (const page of ['crew', 'manager']) {
  if (!fs.existsSync(path.join(__dirname, 'src', page + '.html'))) continue;   /* the online pages live on the main branch */
  let h = rd('src/' + page + '.html');
  h = h.replace('/*__FLOORCSS__*/', () => rd('src/floor.css'));
  h = h.replace('/*__FLOORMAP__*/', () => safe(rd('src/floormap.js')));
  h = h.replace('/*__FLOORJS__*/', () => safe(rd('src/floor.js')));
  fs.writeFileSync('dist/' + page + '.html', h);
  console.log('built ' + page + '.html ' + Math.round(h.length / 1024) + ' KB');
}
