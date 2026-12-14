/* Keeps Crew Assigner opening without internet: the page is saved after each visit.
   With a connection the newest version is used (if it answers within 4 seconds), otherwise the saved one. */
const CACHE = 'crew-assigner-v1';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./']))); });
self.addEventListener('activate', e => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = fetch(e.request).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    const timeout = new Promise(res => setTimeout(res, 4000));
    try {
      const r = await Promise.race([net, timeout]);
      if (r) return r;
    } catch (err) { }
    const hit = await cache.match(e.request, { ignoreSearch: true }) || await cache.match('./');
    return hit || net;
  })());
});
