// Offline support. Serves the cached app shell immediately and refreshes it in
// the background, so a deploy shows up on the next launch. Bump VERSION to
// force-drop old caches. Photos are never cached here; they live in IndexedDB.
const VERSION = 'v1';
const CACHE = `facecards-${VERSION}`;
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/apple-touch-icon.png',
  'js/app.js',
  'js/db.js',
  'js/data.js',
  'js/fuzzy.js',
  'js/images.js',
  'js/scheduler.js',
  'js/stats.js',
  'js/ui.js',
  'js/views/home.js',
  'js/views/people.js',
  'js/views/edit.js',
  'js/views/play.js',
  'js/views/stats.js',
  'js/views/settings.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('facecards-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      if (cached) {
        e.waitUntil(fresh);
        return cached;
      }
      return fresh;
    }),
  );
});
