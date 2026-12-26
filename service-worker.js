/* SaniStock Pro — Offline-First Service Worker (Phase 4)
 * Strategy:
 *  - Static app shell (HTML, CSS, JS, Tailwind, icons, manifest): Cache-first with background refresh
 *  - Local API (/api/*) & external cloud calls (Supabase): Network-first (never serve stale mutations)
 */
const CACHE_VERSION = 'sanistock-demo-android-v1';
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './invoice_templates.html',
  './manifest.json',
  './tailwindcss.min.js',
  './css/app.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/icon.svg',
  './js/core/config.js',
  './js/core/errors.js',
  './js/core/utils.js',
  './js/core/french-words.js',
  './js/services/idb.service.js',
  './js/services/pwa.service.js',
  './js/services/tenant.service.js',
  './js/services/warehouse.service.js',
  './js/services/subscription.service.js',
  './js/services/supabase.service.js',
  './js/services/sync.service.js',
  './js/services/state.service.js',
  './js/services/storage.service.js',
  './js/services/finance.service.js',
  './js/services/inventory.service.js',
  './js/services/csv.service.js',
  './js/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('sanistock-shell-') && k !== CACHE_VERSION)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never intercept cross-origin requests (e.g. Supabase) or local API endpoints
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(req).catch(() =>
        new Response(
          JSON.stringify({ ok: false, offline: true, error: 'أنت حالياً بدون اتصال بالخادم المحلي.' }),
          { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
        )
      )
    );
    return;
  }

  // Navigation requests: network-first so updates land quickly, falling back to cached shell offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((m) => m || caches.match('./index.html')))
    );
    return;
  }

  // Static app shell assets: cache-first with safe background update
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        fetch(req)
          .then((res) => {
            if (res && res.ok) {
              caches.open(CACHE_VERSION).then((c) => c.put(req, res.clone()));
            }
          })
          .catch(() => {});
        return cached;
      }
      return fetch(req).then((res) => {
        if (res && res.ok) {
          caches.open(CACHE_VERSION).then((c) => c.put(req, res.clone()));
        }
        return res;
      });
    })
  );
});
