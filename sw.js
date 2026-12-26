const CACHE_NAME = 'zenith-v7';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './assets/css/style.css',
  './assets/css/tailwind.css',
  './assets/js/app.js',
  './assets/js/ambient.js',
  './assets/js/router.js',
  './assets/js/store.js',
  './assets/js/ui.js',
  './assets/js/utils.js',
  './assets/js/views.js',
  './assets/js/credit-link.js',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/favicon.png'
];

const cacheResponse = async (request, response) => {
  const cacheControl = response.headers.get('Cache-Control') || '';
  if (!response.ok || request.headers.has('Authorization') || /private|no-store/i.test(cacheControl)) return;
  await caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone())).catch(() => {});
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Cache each asset independently so one bad/missing URL can't wipe out
      // the entire precache (cache.addAll is all-or-nothing).
      return Promise.allSettled(
        CORE_ASSETS.map((url) =>
          cache.add(url).catch((err) => console.warn('Precache miss:', url, err))
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key.startsWith('zenith-') && key !== CACHE_NAME) return caches.delete(key);
        })
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Bypass Vercel Analytics & Insights routes
  if (url.pathname.startsWith('/_vercel')) return;

  // Cross-origin (CDNs, Google Fonts, Tailwind) -> Network first with cache fallback
  if (url.origin !== location.origin) {
    event.respondWith((async () => {
      const cached = await caches.match(event.request);
      try {
        const response = await fetch(event.request);
        await cacheResponse(event.request, response);
        return response;
      } catch {
        return cached || Response.error();
      }
    })());
    return;
  }

  // Navigation requests: network-first so new deploys show up immediately,
  // falling back to the cached app shell only when offline.
  if (event.request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(event.request);
        if (response?.ok && response.type === 'basic') {
          await cacheResponse(event.request, response);
        }
        return response;
      } catch {
        return (await caches.match(event.request)) || (await caches.match(new URL('./index.html', self.registration.scope).href)) || Response.error();
      }
    })());
    return;
  }

  // Same-origin static assets: Cache first, update in background (Stale-While-Revalidate)
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fetchPromise = fetch(event.request)
        .then(async (networkResponse) => {
          if (networkResponse?.ok && networkResponse.type === 'basic') {
            await cacheResponse(event.request, networkResponse);
          }
          return networkResponse;
        })
        .catch(() => cached);

      return cached || fetchPromise;
    })
  );
});
