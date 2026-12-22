const CACHE = 'geoportal-eeq-v2';
const CORE = ['./', 'index.html', 'style.css', 'app.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'lib/leaflet.js', 'lib/leaflet.css'];
const OPCIONAL = ['calles.json'];
async function bajar(c, u, n) { for (let i = 0; i < n; i++) { try { const r = await fetch(new Request(u, { cache: 'reload' })); if (r && r.ok) { await c.put(u, r.clone()); return true; } } catch (_) {} await new Promise((r) => setTimeout(r, 700 * (i + 1))); } return false; }
self.addEventListener('install', (e) => { e.waitUntil((async () => { const c = await caches.open(CACHE); const res = await Promise.all(CORE.map((u) => bajar(c, u, 4))); if (res.includes(false)) throw new Error('faltan archivos'); await Promise.all(OPCIONAL.map((u) => bajar(c, u, 2))); await self.skipWaiting(); })()); });
self.addEventListener('activate', (e) => { e.waitUntil((async () => { const k = await caches.keys(); await Promise.all(k.filter((x) => x.startsWith('geoportal-eeq-') && x !== CACHE).map((x) => caches.delete(x))); const c = await caches.open(CACHE); for (const u of CORE.concat(OPCIONAL)) if (!(await c.match(u))) await bajar(c, u, 3); await self.clients.claim(); })()); });
self.addEventListener('fetch', (e) => {
  const rq = e.request; if (rq.method !== 'GET') return; const u = new URL(rq.url);
  if (u.origin !== location.origin) return;   // los mapas en línea no se guardan aquí
  e.respondWith((async () => { const c = await caches.open(CACHE); const hit = await c.match(rq, { ignoreSearch: true }); if (hit) { fetch(rq).then((r) => { if (r && r.ok) c.put(rq, r.clone()); }).catch(() => {}); return hit; } try { const r = await fetch(rq); if (r && r.ok) c.put(rq, r.clone()); return r; } catch (_) { return (await c.match('index.html')) || Response.error(); } })());
});
