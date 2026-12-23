/* Dinner moved or stretched for one person on one day: the rest checks, a new day and Clear board follow it. */
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/model.js');
const T = require('../src/time.js');

function setup() {
  const S = M.empty();
  ['a', 'b'].forEach(c => { S.crew[c] = { id: c, name: 'Person ' + c, fromList: true, active: true, daysOff: [], aliases: [], notes: '' }; });
  M.newDay(S, '2026-12-10', 'sea', '');
  const lunch = M.dutyList(S).find(d => d.name === 'LUNCH W.F.M').id;   /* 09:30-11:00 & 11:30-16:00 */
  M.addAssign(S, '2026-12-10', 'a', lunch); M.addAssign(S, '2026-12-10', 'b', lunch);
  return { S, lunch };
}
const dinnerOf = (S, c, iso) => M.workOf(S, c, T.dayNum(iso), T.dayNum(iso)).filter(x => x.dinner).map(x => [x.a % 1440, x.b % 1440]);

test('usual dinner unless moved; usual hours are not stored', () => {
  const { S } = setup();
  assert.deepStrictEqual(M.dinnerHours(S, 'a', '2026-12-10'), [S.settings.dinner.from, S.settings.dinner.to]);
  M.setDinnerHours(S, 'a', '2026-12-10', [1020, 1350]);
  assert.deepStrictEqual(dinnerOf(S, 'a', '2026-12-10'), [[1020, 1350]]);
  assert.deepStrictEqual(dinnerOf(S, 'b', '2026-12-10'), [[S.settings.dinner.from, S.settings.dinner.to]]);
  M.setDinnerHours(S, 'a', '2026-12-10', [S.settings.dinner.from, S.settings.dinner.to]);
  assert.ok(!('a' in S.days['2026-12-10'].dinnerHours));
});

test('a dinner moved onto the lunch shift is two places at once', () => {
  const { S } = setup();
  assert.ok(!M.checkDay(S, '2026-12-10').some(x => x.rule === 'clash'));
  M.setDinnerHours(S, 'a', '2026-12-10', [15 * 60, 21 * 60]);
  const c = M.checkDay(S, '2026-12-10').filter(x => x.rule === 'clash');
  assert.strictEqual(c.length, 1); assert.strictEqual(c[0].crew, 'a');
  assert.match(c[0].text, /Dinner 15:00-16:00/);
  /* the minutes of the day follow it too */
  const usual = M.minutesOn(S, 'b', '2026-12-10'), moved = M.minutesOn(S, 'a', '2026-12-10');
  assert.strictEqual(usual - moved, (S.settings.dinner.to - S.settings.dinner.from) - (21 * 60 - 15 * 60));
});

test('a new day from this team keeps moved dinners; Clear board forgets them', () => {
  const { S } = setup();
  M.setDinnerHours(S, 'a', '2026-12-10', [1020, 1350]);
  M.newDay(S, '2026-12-11', 'sea', '', '2026-12-10');
  assert.deepStrictEqual(M.dinnerHours(S, 'a', '2026-12-11'), [1020, 1350]);
  M.clearDay(S, '2026-12-11');
  assert.deepStrictEqual(M.dinnerHours(S, 'a', '2026-12-11'), [S.settings.dinner.from, S.settings.dinner.to]);
});
