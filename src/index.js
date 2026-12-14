/* Crew Assigner sync server (Cloudflare Worker + D1).
   The app (offline HTML file or hosted page) sends the items it changed and receives what others changed.
   Every item is decided on its own: a newer rank wins, then the newer time. Nothing else is merged here. */

const CORS = {
  'Access-Control-Allow-Origin': '*',               // the offline HTML file has no web address ("null" origin)
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Crew-Code',
  'Access-Control-Max-Age': '86400'
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });
const MAX_PULL = 400;          // items per answer; the app asks again while "more" is true
const MAX_PUSH = 2000;         // items per request

function newToken() {
  const a = new Uint8Array(18); crypto.getRandomValues(a);
  return 'ca_' + Array.from(a, b => b.toString(36).padStart(2, '0')).join('').slice(0, 28);
}
function eq(a, b) {           // compare secrets without leaking timing
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0;
}
async function who(req, env) {
  const h = req.headers.get('Authorization') || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!tok) return null;
  if (env.ADMIN_KEY && eq(tok, env.ADMIN_KEY)) return { name: 'admin', admin: true };
  const row = await env.DB.prepare('SELECT name, revoked FROM keys WHERE token = ?').bind(tok).first();
  if (!row || row.revoked) return null;
  return { name: row.name, admin: false };
}
function wins(n, o) {          // does the new change beat the stored one?
  if (!o) return true;
  if ((n.r || '') !== (o.r || '')) return (n.r || '') > (o.r || '');
  if (n.t !== o.t) return n.t > o.t;
  return (n.d || '') > (o.d || '');
}

async function sync(req, env, user) {
  let body; try { body = await req.json(); } catch (e) { return json({ error: 'bad request' }, 400); }
  const changes = Array.isArray(body.changes) ? body.changes.slice(0, MAX_PUSH) : [];
  const since = Math.max(0, +body.since || 0);
  const now = Date.now();
  const lost = [];
  if (changes.length) {
    // current rows for the pushed keys
    const keys = [...new Set(changes.map(c => String(c.k)))];
    const cur = {};
    for (let i = 0; i < keys.length; i += 90) {
      const part = keys.slice(i, i + 90);
      const rs = await env.DB.prepare('SELECT k, v, r, t, d FROM kv WHERE k IN (' + part.map(() => '?').join(',') + ')').bind(...part).all();
      rs.results.forEach(x => { cur[x.k] = x; });
    }
    const stmts = [];
    const bump = env.DB.prepare("UPDATE meta SET n = n + 1 WHERE k = 'seq'");
    // the winner rule is also written into the SQL, so two pushes at the same moment cannot undo each other
    const put = env.DB.prepare(`INSERT INTO kv (k, v, r, t, d, who, seq) VALUES (?, ?, ?, ?, ?, ?, (SELECT n FROM meta WHERE k = 'seq'))
      ON CONFLICT(k) DO UPDATE SET v = excluded.v, r = excluded.r, t = excluded.t, d = excluded.d, who = excluded.who, seq = excluded.seq
      WHERE excluded.r > kv.r OR (excluded.r = kv.r AND (excluded.t > kv.t OR (excluded.t = kv.t AND excluded.d > kv.d)))`);
    for (const c of changes) {
      const n = { k: String(c.k), v: c.v === null || c.v === undefined ? null : JSON.stringify(c.v), r: String(c.r || ''), t: Math.min(+c.t || 0, now + 60000), d: String(c.d || '') };
      if (!n.k || n.k.length > 300) continue;
      if (!wins(n, cur[n.k])) { lost.push(n.k); continue; }
      cur[n.k] = n;
      stmts.push(bump, put.bind(n.k, n.v, n.r, n.t, n.d, user.name));
    }
    if (stmts.length) await env.DB.batch(stmts);   // one transaction: every accepted change gets its own number, in order
  }
  // what changed since the app last asked (its own accepted changes included: harmless, it already has them)
  const rs = await env.DB.prepare('SELECT k, v, r, t, d, who, seq FROM kv WHERE seq > ? ORDER BY seq LIMIT ?').bind(since, MAX_PULL + 1).all();
  const rows = rs.results.slice(0, MAX_PULL);
  // keys whose push lost: send the winning value too, even if it is older than "since"
  let lostRows = [];
  if (lost.length) {
    for (let i = 0; i < lost.length; i += 90) {
      const part = lost.slice(i, i + 90);
      const r2 = await env.DB.prepare('SELECT k, v, r, t, d, who, seq FROM kv WHERE k IN (' + part.map(() => '?').join(',') + ')').bind(...part).all();
      lostRows = lostRows.concat(r2.results);
    }
  }
  const pack = x => ({ k: x.k, v: x.v === null ? null : JSON.parse(x.v), r: x.r, t: x.t, d: x.d, who: x.who });
  return json({
    now,
    user: user.name, admin: user.admin,
    cursor: rows.length ? rows[rows.length - 1].seq : since,
    more: rs.results.length > MAX_PULL,
    changes: rows.map(pack),
    lost: lostRows.map(pack)
  });
}

async function admin(req, env, user, path) {
  if (!user.admin) return json({ error: 'admin key needed' }, 403);
  if (path === '/api/keys' && req.method === 'GET') {
    const rs = await env.DB.prepare('SELECT token, name, created, revoked FROM keys ORDER BY created').all();
    return json({ keys: rs.results.map(k => ({ id: k.token.slice(0, 8), name: k.name, created: k.created, revoked: k.revoked })) });
  }
  if (path === '/api/keys' && req.method === 'POST') {
    let b = {}; try { b = await req.json(); } catch (e) { }
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) return json({ error: 'name needed' }, 400);
    const token = newToken();
    await env.DB.prepare('INSERT INTO keys (token, name, created) VALUES (?, ?, ?)').bind(token, name, Date.now()).run();
    return json({ token, name });
  }
  if (path === '/api/keys/revoke' && req.method === 'POST') {
    let b = {}; try { b = await req.json(); } catch (e) { }
    const id = String(b.id || '');
    if (id.length < 6) return json({ error: 'id needed' }, 400);
    const r = await env.DB.prepare('UPDATE keys SET revoked = ? WHERE substr(token, 1, ?) = ? AND revoked IS NULL').bind(Date.now(), id.length, id).run();
    return json({ revoked: r.meta.changes || 0 });
  }
  return json({ error: 'not found' }, 404);
}

/* ---- manager page: today's board (as the app keeps it), check-ins and what is published */
async function floor(req, env) {
  const day = await env.DB.prepare("SELECT r FROM kv WHERE k = 'day'").first();
  const iso = day && day.r;
  if (!iso) return json({ now: Date.now(), iso: '', live: {}, ci: {}, pub: {} });
  const rs = await env.DB.prepare("SELECT k, v, t FROM kv WHERE (k LIKE ? OR k LIKE ? OR k LIKE ?) AND v IS NOT NULL")
    .bind('live:' + iso + ':%', 'ci:' + iso + ':%', 'pub:' + iso + ':%').all();
  const out = { now: Date.now(), iso, live: {}, ci: { breakfast: {}, lunch: {} }, pub: {} };
  for (const x of rs.results) {
    const p = x.k.split(':');
    if (p[0] === 'live') out.live[p[2]] = JSON.parse(x.v);
    else if (p[0] === 'pub') { const v = JSON.parse(x.v); out.pub[p[2]] = { at: v.at, by: v.by }; }
    else if (p[0] === 'ci') { const id = x.k.slice(p.slice(0, 3).join(':').length + 1); (out.ci[p[2]] = out.ci[p[2]] || {})[id] = JSON.parse(x.v); }
  }
  return json(out);
}
/* ---- crew page: only what a manager published, behind the crew code */
async function crew(req, env) {
  const url = new URL(req.url);
  const code = String(req.headers.get('X-Crew-Code') || url.searchParams.get('code') || '').trim().toLowerCase();
  const cfg = await env.DB.prepare("SELECT v FROM kv WHERE k = 'cfg:crew'").first();
  const want = cfg && cfg.v ? String(JSON.parse(cfg.v).code || '').trim().toLowerCase() : '';
  if (!want) return json({ error: 'The crew page is not set up yet.' }, 403);
  if (!code || !eq(code, want)) { await new Promise(r => setTimeout(r, 400)); return json({ error: 'Wrong crew code.' }, 401); }
  const rs = await env.DB.prepare("SELECT k, v FROM kv WHERE k LIKE 'pub:%' AND v IS NOT NULL ORDER BY k DESC LIMIT 6").all();
  let iso = '';
  const out = { now: Date.now(), services: [] };
  for (const x of rs.results) {
    const p = x.k.split(':');
    if (!iso) iso = p[1];
    if (p[1] !== iso) continue;
    out.services.push(JSON.parse(x.v));
  }
  out.iso = iso;
  out.services.sort((a, b) => (a.sv === 'breakfast' ? 0 : 1) - (b.sv === 'breakfast' ? 0 : 1));
  return json(out);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      if (url.pathname === '/api/crew') return await crew(req, env);
      const user = await who(req, env);
      if (!user) return json({ error: 'key not accepted' }, 401);
      if (url.pathname === '/api/ping') return json({ ok: true, now: Date.now(), user: user.name, admin: user.admin });
      if (url.pathname === '/api/sync' && req.method === 'POST') return await sync(req, env, user);
      if (url.pathname === '/api/floor') return await floor(req, env);
      if (url.pathname.startsWith('/api/keys')) return await admin(req, env, user, url.pathname);
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'server error: ' + (e && e.message || e) }, 500);
    }
  }
};
