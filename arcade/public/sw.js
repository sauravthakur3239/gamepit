// Service worker: lets the installed app open (with the last-seen game list) even when offline.
// Network first, so a new deploy shows up on the next launch; the cache is only the fallback.
// Only this site's own page files are handled: games, fonts, screenshots and /api/live always go to the network.
const CACHE = 'arcade-v3';
const SHELL = [
  '/',
  '/style.css',
  '/app.js',
  '/games.json',
  '/play',
  '/play.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // live data and screenshots go straight to the network: a failed image here would show as broken
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/img/')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(
        async () =>
          (await caches.match(e.request, { ignoreSearch: true })) ||
          (e.request.mode === 'navigate' ? caches.match('/') : Response.error()),
      ),
  );
});
