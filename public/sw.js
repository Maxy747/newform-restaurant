const CACHE_NAME = 'newform-v4-oms';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './assets/hero.png',
  './assets/mandhi.png',
  './assets/alfaham.png',
  './assets/beeffry.png'
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      // The modern site's worker shares this origin's caches (newform-<hash>, newform-runtime-<hash>),
      // so only clear this site's own old fixed-name caches (newform-v1, newform-v2, ...).
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME && /^newform-v\d/.test(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  // Never cache authenticated API responses or payment requests.
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('./index.html')));
    return;
  }

  e.respondWith(
    caches.match(e.request).then((res) => res || fetch(e.request))
  );
});
