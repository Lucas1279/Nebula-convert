/* NebulaConvert service worker — makes the site installable & fully offline.
   Precaches the app shell; runtime-caches everything else cache-first.
   Bump the version string to invalidate all caches. */
const VERSION = 'nc-v2-20261228g';
const PRECACHE = [
  './',
  './index.html',
  './app.js',
  './engine-logic.js',
  './cover-art.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/mediabunny.js',
  './downloads/NebulaConvert-mac.zip',
  './downloads/NebulaConvert.command',
  './downloads/nebulaconvert-offline.zip',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((c) => Promise.allSettled(PRECACHE.map((u) => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
    })
  );
});
