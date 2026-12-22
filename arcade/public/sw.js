// Service worker: lets the installed app open (with the last-seen game list) even when offline.
// Network first, so a new deploy shows up on the next launch; the cache is only the fallback.
// Only this site's own page files are handled: games, fonts, screenshots and /api/live always go to the network.
const CACHE = 'arcade-v6';
const SLOW_MS = 4000; // on a connection this slow, show the saved page instead of waiting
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
  const saved = () => caches.match(e.request, { ignoreSearch: true });
  const fresh = fetch(e.request);
  const store = async (res) => {
    if (!res.ok || res.type !== 'basic') return;
    const copy = res.clone(); // before anything awaits: the page starts reading the original straight away
    // one copy per page, whatever ?g= or ?room= it was opened with
    await (await caches.open(CACHE)).put(url.origin + url.pathname, copy);
  };
  e.waitUntil(fresh.then(store).catch(() => {}));
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS)).then(saved);
  e.respondWith(
    Promise.race([fresh, slow.then((res) => res || fresh)]).catch(
      async () => (await saved()) || (e.request.mode === 'navigate' ? caches.match('/') : Response.error()),
    ),
  );
});
