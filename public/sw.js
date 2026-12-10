// FreshStart service worker: fast repeat visits, nothing clever.
// - Never touches /api/*, /admin*, /book/ or /booking/ (always live from the network).
// - Fingerprinted files (/_astro/*) and icons: cache first.
// - Other pages: network first, cached copy only when offline.
// - Images and fonts: cached copy first, refreshed in the background.
// Bump VERSION to drop every old cache.
const VERSION = 'fs-v1';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const bypass = (url) => /^\/(api|admin)(\/|$)/.test(url.pathname) || /^\/book(ing)?(\/|$)/.test(url.pathname);
const isFont = (url) => url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin && !isFont(url)) return;
  if (url.origin === location.origin && bypass(url)) return;

  if (url.pathname.startsWith('/_astro/') || url.pathname.startsWith('/icons/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => put(req, res))));
    return;
  }
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => put(req, res)).catch(() => caches.match(req).then((hit) => hit || caches.match('/'))));
    return;
  }
  if (isFont(url) || req.destination === 'image' || req.destination === 'font' || req.destination === 'style') {
    e.respondWith(caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => put(req, res)).catch(() => hit);
      return hit || net;
    }));
  }
});

function put(req, res) {
  if (res && (res.ok || res.type === 'opaque') && !res.redirected) {
    const copy = res.clone();
    caches.open(VERSION).then((c) => c.put(req, copy));
  }
  return res;
}
