// FreshStart customer app service worker (scope /app/).
// - Never touches /api/*, /admin*, /booking/ or map tiles: always live from the network.
// - App pages: network first, cached copy only when offline.
// - Fingerprinted files (/_astro/*), icons and fonts: cached copy first.
// Bump VERSION to drop old caches.
const VERSION = 'fs-app-v10'; // v10: every service in the app, junk removal prices (Dec 2026)
const SHELL = ['/app/', '/app/prices/', '/app/activity/', '/app/account/', '/app/manifest.webmanifest', '/icons/icon-192.png?v=2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('fs-app-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const isFont = (u) => u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin && !isFont(url)) return; // map tiles and everything else: network
  if (url.origin === location.origin && /^\/(api|admin|booking|book)(\/|$)/.test(url.pathname)) return;

  if (isFont(url) || url.pathname.startsWith('/_astro/') || url.pathname.startsWith('/icons/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => put(req, res))));
    return;
  }
  if (req.mode === 'navigate' && url.pathname.startsWith('/app/')) {
    e.respondWith(fetch(req).then((res) => put(req, res)).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('/app/'))));
  }
});

function put(req, res) {
  if (res && (res.ok || res.type === 'opaque') && !res.redirected) {
    const copy = res.clone();
    caches.open(VERSION).then((c) => c.put(req, copy));
  }
  return res;
}
