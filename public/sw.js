/*
 * GIMPshop Web service worker.
 *
 * Strategy: stale-while-revalidate for same-origin GET requests. The first
 * visit warms the cache; subsequent visits serve instantly from cache and
 * refresh in the background, so the editor keeps working fully offline.
 *
 * The cache name is versioned. The literal below is a placeholder: at build
 * time vite.config.ts rewrites it in the emitted dist/sw.js to a build-derived
 * value (`gimpshop-<git-sha>`), so every deploy ships byte-different worker
 * source and the browser's SW update algorithm actually re-installs. Pruning
 * old caches on activate then keeps storage bounded and avoids stale-shell bugs.
 * Do not hand-edit this value expecting it to reach production — it is
 * substituted per build (see scripts/sw-build.ts).
 */
const CACHE_VERSION = 'gimpshop-dev';

self.addEventListener('install', (event) => {
  // Activate this worker as soon as it finishes installing.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only handle same-origin GETs; let the browser deal with everything else
  // (cross-origin, POST, range requests, etc.).
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Authentication callbacks carry one-time PKCE codes in the query string.
  // Never copy query-bearing responses into Cache Storage.
  if (url.search) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(request);

      const network = fetch(request)
        .then((response) => {
          // Cache successful, non-opaque, basic responses for offline reuse.
          if (response && response.status === 200 && response.type === 'basic') {
            cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => undefined);

      // Serve cache immediately when present; otherwise wait on the network.
      // For navigations with no cache and no network, fall back to the shell.
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      const response = await network;
      if (response) return response;
      if (request.mode === 'navigate') {
        const shell = await cache.match('./index.html');
        if (shell) return shell;
      }
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    })(),
  );
});
