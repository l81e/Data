/* =============================================================================
   MedicineBank Clinical Workstation — Sovereign Service Worker (PWA)
   Strategy: Stale-While-Revalidate with Precache for 100% Offline Clinical Studying
   ============================================================================= */

const CACHE_NAME = 'medicinebank-v3.5';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './flash.html',
  './flashmake.html',
  './quiz.html',
  './imagetool.html',
  './404.html',
  './manifest.json',
  './css/theme.css',
  './js/supabaseClient.js',
  './js/i18n.js',
  './js/vault.js',
  './js/ankiParser.js',
  './fzstd.min.js',
  './favicon.png',
  './favicon.ico',
  './IMG_3083.png'
];

const RUNTIME_VENDOR_URLS = [
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.2/jszip.min.js',
  'https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/sql-wasm.js',
  'https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/sql-wasm.wasm',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(PRECACHE_ASSETS).catch((err) => {
        console.warn('Precache partial fallback:', err);
      });
      await Promise.allSettled(
        RUNTIME_VENDOR_URLS.map((url) =>
          fetch(url, { mode: 'cors' }).then((res) => (res && res.ok ? cache.put(url, res) : null)).catch(() => null)
        )
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Bypass chrome-extension and non-http(s) requests
  if (!url.protocol.startsWith('http')) return;

  // NEVER cache Supabase REST API or Storage endpoints — cloud curriculum data must always be live
  if (url.hostname.endsWith('.supabase.co') || url.hostname.endsWith('.supabase.in')) {
    return;
  }

  // Quiz content is edited independently of the shell: always try the network first so a
  // corrected question is never served stale from cache, and fall back to the cache offline.
  if (url.pathname.startsWith('/quizzes/')) {
    event.respondWith(
      fetch(req).then((networkResponse) => {
        if (networkResponse && networkResponse.ok) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return networkResponse;
      }).catch(() => caches.match(req).then((cached) => cached || Response.error()))
    );
    return;
  }

  // Network-first for HTML pages and navigations so deployments take effect immediately
  const isHtmlNav = req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html');
  if (isHtmlNav) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const networkResponse = await fetch(req);
          if (networkResponse && networkResponse.ok) {
            cache.put(req, networkResponse.clone());
          }
          return networkResponse;
        } catch (err) {
          const cachedResponse = await cache.match(req);
          if (cachedResponse) return cachedResponse;
          throw err;
        }
      })
    );
    return;
  }

  // Stale-While-Revalidate for static app assets and vendor CDNs
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cachedResponse = await cache.match(req);

      const fetchPromise = fetch(req).then((networkResponse) => {
        if (networkResponse && networkResponse.ok && (networkResponse.type === 'basic' || networkResponse.type === 'cors')) {
          cache.put(req, networkResponse.clone());
        }
        return networkResponse;
      }).catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});
