/* Grossi Lab: offline support for the test tool only. It keeps the tool's own files and answers only for those.
   It never touches stored test data and makes no requests to any other site. */
const BUILD = '4A.2.5';
const CACHE = 'grossi-lab-' + BUILD;
const ASSETS = ['./', 'index.html', 'lab.css', 'manifest.webmanifest', 'js/util.js', 'js/identity.js', 'js/versions.js', 'js/db.js', 'js/zip.js', 'js/archive.js', 'js/synth.js', 'js/library.js', 'js/imaging.js', 'js/importer.js', 'js/synthpkg.js', 'js/frames.js', 'js/adjust.js', 'js/app.js', 'js/worker.js',
  'icons/icon.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];
self.addEventListener('install', (event) => { event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))); });
self.addEventListener('activate', (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('grossi-lab-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('message', (event) => { if (!event.data) return; if (event.data.type === 'SKIP_WAITING') self.skipWaiting(); if (event.data.type === 'BUILD' && event.source) event.source.postMessage({ build: BUILD }); });
self.addEventListener('fetch', (event) => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope).pathname, path = url.pathname;
  const isShell = req.mode === 'navigate' && (path === scope || path === scope + 'index.html');
  event.respondWith(caches.open(CACHE).then((cache) => cache.match(isShell ? 'index.html' : req, { ignoreSearch: true }).then((hit) => hit || fetch(req))));
});
