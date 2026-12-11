// Fast Capture app service worker. The app opens from the copy saved on the phone, at once, with
// or without signal. A new build is fetched in the background and used from the next launch.
// Uploads are never cached (they are POSTs to Google, handled by the page's own outbox).
const CACHE = 'jb-capture-2026.12.11-b3ebfc3';
const SHELL = ['./', 'index.html', 'pricing.html', 'shim.js', 'app.js', 'app.css', 'pricing-app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => {
  self.skipWaiting();
  // cache: 'reload' skips the browser's own cache, so a new build never saves a stale file.
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(cache =>
    cache.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok) cache.put(e.request, r.clone());
      return r;
    }).catch(() => cache.match('./')))));
});
