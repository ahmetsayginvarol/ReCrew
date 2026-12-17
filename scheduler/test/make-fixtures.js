/* Made-up test files in the shape of the real ones (no real names): a crew master list and a messy
 * daily schedule written the way it is on board. Writes to scheduler/test/fixtures/ (not in git).
 * Real files go in the same folder; tests that need them skip when they are missing. */
const fs = require('fs'), path = require('path');
const XS = require('xlsx-js-style');
const OUT = path.join(__dirname, 'fixtures');

const SUR = ['Dela Cruz', 'Okoro', 'Tan', 'Mensah', 'Biscocho', 'Ramos', 'Newman', 'Malto', 'Dias', 'Muñoz', "O'Brien", 'Van Der Berg', 'Nguyen', 'Kowalski', 'Fernandes',
  'Santos', 'Abalos', 'Silva', 'Ali', 'Kim', 'Perera', 'Garcia', 'Reyes', 'Bautista', 'Mendoza', 'Gonzales', 'Aquino', 'Villanueva', 'Castillo', 'Navarro'];
const GIV = ['Juan Miguel', 'Chinedu Paul', 'Wei Ming', 'Kwame Kofi', 'Apolinario', 'Ana Lisa', 'Kelly Ann', 'Alex Molina', 'Anthony', 'José Luis', 'Patrick', 'Pieter',
  'Thi Hoa', 'Anna Maria', 'Rui', 'Maria Clara', 'Ner Magnolia', 'Bruno', 'Mohammed', 'Min Jun', 'Kasun', 'Lucia', 'Ramon', 'Jerome', 'Cristina', 'Mark Anthony', 'Joy', 'Rodel', 'Marites', 'Noel'];
const POS = ['Waiter', 'Waiter', 'Waiter', 'Jr. Waiter', 'Asst. Waiter', 'Head Waiter', 'Capo', 'Waiter'];

/* 60 dining crew + some from other departments */
function crew() {
  const out = [];
  for (let i = 0; i < 60; i++) out.push({ no: 10001 + i, sur: SUR[i % 30], giv: GIV[(i * 7) % 30] + (i >= 30 ? ' ' + GIV[(i * 11) % 30].split(' ')[0] : ''), pos: POS[i % 8], dept: 'Restaurant', on: new Date(2026, 8 + (i % 3), 1 + (i % 27)), off: new Date(2027, 2 + (i % 4), 1 + (i % 27)) });
  out[58].off = new Date(2026, 11, 9);   /* signs off during the planned week */
  out[59].on = new Date(2026, 11, 12);   /* not on board yet on Dec 6 */
  for (let i = 0; i < 8; i++) out.push({ no: 20001 + i, sur: SUR[(i * 3) % 30], giv: 'Bar ' + GIV[i], pos: 'Bartender', dept: 'Beverage', on: new Date(2026, 9, 1), off: new Date(2027, 3, 1) });
  return out;
}

function masterList(list) {
  const rows = [['FLEET CREW LIST - DEMO SHIP'], ['Printed 01-Dec-2026'], [],
    ['Crew ID', 'Last Name', 'First Name', 'Position', 'Department', 'Embarkation Date', 'Sign Off Date', 'Nationality', 'Cabin No', 'Muster']];
  list.forEach(c => rows.push([c.no, c.sur.toUpperCase(), c.giv.toUpperCase(), c.pos, c.dept, c.on, c.off, ['PHL', 'IND', 'IDN', 'NGA'][c.no % 4], 4100 + c.no % 1000, 'B' + (c.no % 9)]));
  const ws = XS.utils.aoa_to_sheet(rows, { cellDates: true });
  Object.keys(ws).forEach(k => { if (ws[k] && ws[k].t === 'd') ws[k].z = 'dd/mm/yyyy'; });
  const wb = XS.utils.book_new(); XS.utils.book_append_sheet(wb, ws, 'Crew');
  return wb;
}

/* the schedule as people write it: messy headers, CAPS, typos, roles and notes in brackets */
function schedule(list) {
  const nm = i => list[i].sur + ', ' + list[i].giv;
  const mdr = [
    ['BREAKFAST OPENING TEAM @ 5:30 TILL 9:30', [0, 1, 2, 3, 4, 5, 6, 7], [40]],
    ['BREAKFAST TEAM 6:30 - 9:30', [8, 9, 10, 11, 12, 13, 14, 15, 16, 17], []],
    ['LUNCH MDR 11:30 TILL 2:00', [18, 19, 20, 21, 22, 23, 0, 1], [41]]
  ];
  const wfm = [
    ['(BREAKFAST HC ON DUTY @ 5:30 TILL 11:30)', [24, 25, 26, 27, 28], [42]],
    ['LUNCH W.F.M 9:30 - 11:00 & 11:30 - 16:00', [29, 30, 31, 32, 33, 34], []],
    ['Quarantine Team 6:00 - 9:00 & 11:30 - 14:00', [35, 36, 37], []],
    ['HC Service from 11:30 TILL 1:30', [38, 39, 43], []],
    ['SHORESIDE WATER STATION 12:00 AM - 2:30 PM', [44, 45], []],
    ['BELLBOX PANTRY WITH 1/2 BREAK (SEA DAY 09:00-15:00) (PORT DAY 06:00-12:00)', [46, 47, 58, 59], []]
  ];
  /* how the same person gets written */
  const spell = {
    3: n => n.toUpperCase(), 9: n => n + ' (Jr. Waiter)', 12: n => n.replace('a', 'e'), 20: n => n.split(' ').slice(0, 2).join(' '),
    25: n => n + ' (Trainee)', 33: n => n.replace(',', ''), 47: n => n.replace(/o/, '0').replace('0', 'o') + ' (BBX)'
  };
  const wb = XS.utils.book_new();
  [['dec 6', mdr], ['dec 6 wfm', wfm]].forEach(([sheet, groups]) => {
    const ws = {}, merges = [];
    const put = (r, c, v, s) => { ws[XS.utils.encode_cell({ r, c })] = { v, t: typeof v === 'number' ? 'n' : 's', s }; };
    const grey = { fill: { patternType: 'solid', fgColor: { rgb: 'D9D9D9' } }, font: { bold: true } };
    const dark = { fill: { patternType: 'solid', fgColor: { rgb: '1F3864' } }, font: { bold: true, color: { rgb: 'FFFFFF' } } };
    const plain = { fill: { patternType: 'solid', fgColor: { rgb: 'FFFFFF' } } };
    const half = [groups.slice(0, Math.ceil(groups.length / 2)), groups.slice(Math.ceil(groups.length / 2))];
    let maxR = 0;
    half.forEach((gs, h) => {
      const c0 = h * 4;
      put(0, c0, 'DINING CREW SCHEDULE', plain); merges.push({ s: { r: 0, c: c0 }, e: { r: 0, c: c0 + 2 } });
      put(1, c0 + 1, 'Sun 6 Dec 2026', plain); put(1, c0 + 2, 'St Lucia', plain); put(2, c0 + 2, 'PORT DAY', plain);
      let r = 4;
      gs.forEach(([hdr, ids, leads]) => {
        leads.forEach(i => { put(r, c0 + 1, nm(i), dark); r++; });
        put(r, c0, hdr, grey); merges.push({ s: { r, c: c0 }, e: { r, c: c0 + 2 } }); r++;
        ids.forEach((i, k) => { put(r, c0, k + 1, plain); put(r, c0 + 1, (spell[i] || (x => x))(nm(i)), plain); r++; });
        r++;
      });
      maxR = Math.max(maxR, r);
    });
    ws['!ref'] = XS.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: 6 } });
    ws['!merges'] = merges;
    XS.utils.book_append_sheet(wb, ws, sheet);
  });
  return wb;
}

if (require.main === module) {
  fs.mkdirSync(OUT, { recursive: true });
  const list = crew();
  XS.writeFile(masterList(list), path.join(OUT, 'demo-master-list.xlsx'));
  /* a second list a week later: one promotion, one sign-off, one joiner */
  const list2 = list.map(c => Object.assign({}, c));
  list2[3].pos = 'Waiter'; list2.splice(57, 1); list2.push({ no: 10099, sur: 'Lopez', giv: 'Carmen', pos: 'Waiter', dept: 'Restaurant', on: new Date(2026, 11, 7), off: new Date(2027, 5, 7) });
  XS.writeFile(masterList(list2), path.join(OUT, 'demo-master-list-2.xlsx'));
  XS.writeFile(schedule(list), path.join(OUT, 'demo-schedule-dec6.xlsx'));
  console.log('fixtures written to', OUT);
}
module.exports = { crew, masterList, schedule };
