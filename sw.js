// Offline shell. The DWG reader is a 7.9 MB WebAssembly file, so it is cached
// once on first use and then served from the cache; everything else is
// network-first so a new deploy is picked up immediately when online.

const VERSION = 'vectorcad-1fc8c596';
const CORE = [
  './',
  './index.html',
  './css/app.css',
  './manifest.json',
  './js/app.js',
  './js/aci.js',
  './js/blocks.js',
  './js/camera.js',
  './js/dwg.js',
  './js/dxf.js',
  './js/entities.js',
  './js/geometry.js',
  './js/i18n.js',
  './js/measure.js',
  './js/render.js',
  './js/scene.js',
  './js/svgplot.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './samples/MEP_FloorPlan_Sample.dxf',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Text assets are revalidated with the server instead of trusting the browser's
// ten-minute HTTP cache, so a deploy lands on the next load. Images and the
// WebAssembly reader keep the plain cache: they are large and rarely change.
const REVALIDATE = /\.(?:js|css|html|json|dxf)$/;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const fresh = REVALIDATE.test(url.pathname) ? new Request(req, { cache: 'no-cache' }) : req;

  if (url.pathname.includes('/vendor/libredwg/')) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      }))
    );
    return;
  }

  event.respondWith(
    fetch(fresh)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
  );
});
