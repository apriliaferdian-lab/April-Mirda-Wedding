/* App-shell cache so the camera opens instantly and survives weak venue signal.
   Bump VERSION whenever you change any file. */
const VERSION = 'dc-v10';
const SHELL = [
  './', 'index.html', 'gallery.html', 'manifest.webmanifest',
  'assets/styles.css', 'assets/config.js', 'assets/common.js', 'assets/camera.js', 'assets/gallery.js', 'assets/qrcode.js',
  'assets/icon-192.png', 'assets/icon-512.png', 'assets/monogram.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Never cache the API or photos.
  if (/script\.google(usercontent)?\.com|googleusercontent\.com|drive\.google\.com/.test(url.host)) return;

  // Pages: network first so updates show up, cache as fallback.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); return res; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
    return;
  }

  // Static assets + fonts: stale-while-revalidate.
  if (url.origin === location.origin || /fonts\.(googleapis|gstatic)\.com/.test(url.host)) {
    e.respondWith(caches.open(VERSION).then(async (c) => {
      const hit = await c.match(req, { ignoreSearch: url.origin === location.origin });
      const net = fetch(req).then((res) => { if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    }));
  }
});
