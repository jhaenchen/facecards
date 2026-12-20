// Offline support. Serves the cached app shell immediately and refreshes it in
// the background, so a deploy shows up on the next launch. Bump VERSION to
// force-drop old caches. Photos are never cached here; they live in IndexedDB.
const VERSION = 'v3';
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
  'js/facebox.js',
  'js/detect.js',
  'js/embed.js',
  'js/match.js',
  'js/fuzzy.js',
  'js/images.js',
  'js/scheduler.js',
  'js/stats.js',
  'js/ui.js',
  'js/views/home.js',
  'js/views/people.js',
  'js/views/edit.js',
  'js/views/photo.js',
  'js/views/play.js',
  'js/views/stats.js',
  'js/views/settings.js',
];
// The face detector and face recognition model for "Add from photo" (about
// 18 MB together). Precached so they work offline, but a failure here doesn't
// block install: the fetch handler below caches them the first time the
// feature is opened anyway.
const VENDOR = [
  'vendor/mediapipe/vision_bundle.mjs',
  'vendor/mediapipe/vision_wasm_internal.js',
  'vendor/mediapipe/vision_wasm_internal.wasm',
  'vendor/mediapipe/blaze_face_short_range.tflite',
  'vendor/face-api/face-api.esm.js',
  'vendor/face-api/face_recognition_model-weights_manifest.json',
  'vendor/face-api/face_recognition_model.bin',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL).then(() => c.addAll(VENDOR).catch(() => {})))
      .then(() => self.skipWaiting()),
  );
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
      // Vendored files only change along with VERSION, so skip re-downloading them.
      if (cached && new URL(req.url).pathname.includes('/vendor/')) return cached;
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
