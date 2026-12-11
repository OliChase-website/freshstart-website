// Retired. The website is no longer an installable app (the FreshStart app lives at /app/).
// Phones that installed the old website app still check this file: it clears the old caches,
// removes itself and reloads open pages from the network. Keep this file for a few months.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('fs-v')).map((k) => caches.delete(k)));
    await self.registration.unregister();
    const wins = await self.clients.matchAll({ type: 'window' });
    wins.forEach((w) => w.navigate(w.url).catch(() => {}));
  })());
});
