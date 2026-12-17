/* Crew names: the same person is written many ways ("CRUZ, Juan Miguel (Jr. Waiter)", "Cruz Juan", "Cruz, Juam").
 * A name's key is its words without accents, brackets, roles or punctuation, sorted, so word order and
 * "Surname, Given" commas do not matter. Anything not equal by key is only ever a suggestion to confirm.
 */
(function (root) {
  'use strict';

  var ROLE = /\b(jr|junior|asst|assistant|head|senior|sr)?\.?\s*(waiter|waitress|capo|supervisor|runner|host|hostess|sommelier|trainee|lead)\b/gi;
  var TITLE = /^\s*(mr|mrs|ms|miss|mx)\.?\s+/i;

  function plain(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function words(s) {
    return plain(String(s || '').replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(TITLE, ' ').replace(ROLE, ' '))
      .toLowerCase().replace(/[^a-z\s]+/g, ' ').split(/\s+/).filter(Boolean);
  }
  function key(s) { return words(s).sort().join(' '); }

  function lev(a, b) {
    if (a === b) return 0;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  function ratio(a, b) { var m = Math.max(a.length, b.length); return m ? 1 - lev(a, b) / m : 1; }

  /* 0..1: how well the words of two names pair up. A name that leaves out a middle name still scores high. */
  function similarity(a, b) {
    var A = words(a), B = words(b);
    if (!A.length || !B.length) return 0;
    if (A.length > B.length) { var t = A; A = B; B = t; }
    var used = {}, got = 0, lenA = 0, lenB = 0;
    A.forEach(function (w) {
      lenA += w.length;
      var best = -1, bs = 0;
      B.forEach(function (v, i) { if (used[i]) return; var r = ratio(w, v); if (r > bs) { bs = r; best = i; } });
      if (best >= 0 && bs >= 0.7) { used[best] = 1; got += bs * w.length; }
    });
    B.forEach(function (v) { lenB += v.length; });
    return 0.7 * (got / lenA) + 0.3 * (got / lenB);
  }

  /* people: [{id, name, aliases?:[key]}]. Returns { how: 'exact'|'alias'|'suggest'|'none', id, options } */
  function match(name, people) {
    var k = key(name);
    if (!k) return { how: 'none', options: [] };
    var exact = people.filter(function (p) { return key(p.name) === k; });
    if (exact.length === 1) return { how: 'exact', id: exact[0].id, options: [] };
    var alias = people.filter(function (p) { return (p.aliases || []).indexOf(k) >= 0; });
    if (alias.length === 1) return { how: 'alias', id: alias[0].id, options: [] };
    var pool = exact.length > 1 ? exact : people;   /* two people with the same name: ask which one */
    var opts = pool.map(function (p) { return { id: p.id, score: similarity(name, p.name) }; })
      .filter(function (o) { return o.score >= 0.6; })
      .sort(function (a, b) { return b.score - a.score; }).slice(0, 4);
    return { how: opts.length ? 'suggest' : 'none', id: opts.length ? opts[0].id : null, options: opts };
  }

  /* "DELA CRUZ, JUAN" -> "Dela Cruz, Juan"; names already in mixed case are kept as written */
  function display(s) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    if (s !== s.toUpperCase()) return s;
    return s.toLowerCase().replace(/(^|[\s,\-'’(])([a-zà-ÿ])/g, function (m, p, c) { return p + c.toUpperCase(); });
  }

  var api = { key: key, words: words, similarity: similarity, match: match, display: display };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RS = root.RS || {}; root.RS.names = api; }
})(typeof window !== 'undefined' ? window : this);
