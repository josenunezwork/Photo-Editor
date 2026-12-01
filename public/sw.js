/*
 * GIMPshop Web service worker.
 *
 * Strategy: install-time precache + stale-while-revalidate for same-origin GET
 * requests. On install the worker warms Cache Storage from the build's emitted
 * ./precache-manifest.json (shell + every hashed asset) so a client that goes
 * offline right after a deploy still resolves the new chunks. Subsequent visits
 * serve instantly from cache and refresh in the background, so the editor keeps
 * working fully offline.
 *
 * The cache name includes the registration scope and a build version. At build
 * time vite.config.ts rewrites the version in the emitted dist/sw.js to a build-derived
 * value (`gimpshop-<git-sha>`), so every deploy ships byte-different worker
 * source and the browser's SW update algorithm actually re-installs. Pruning
 * old caches on activate then keeps storage bounded and avoids stale-shell bugs.
 * Do not hand-edit this value expecting it to reach production — it is
 * substituted per build (see scripts/sw-build.ts).
 */
const CACHE_VERSION = 'gimpshop-dev';
const CACHE_PREFIX = `gimpshop-shell:${encodeURIComponent(self.registration.scope)}:`;
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      // Warm the cache with the exact assets this build shipped so a client
      // that goes offline (or lazy-import()s a route chunk) right after a
      // deploy still resolves the new hashed files instead of 503-ing. The
      // manifest is emitted into dist by vite.config.ts's closeBundle. The
      // dev-served raw sw.js has no manifest, so the whole warm-up is guarded:
      // a missing/invalid manifest must not block installation.
      try {
        const res = await fetch('./precache-manifest.json', { cache: 'reload' });
        if (res && res.ok) {
          const urls = await res.json();
          if (Array.isArray(urls)) {
            const cache = await caches.open(CACHE_NAME);
            // Add each URL independently so one 404 or network blip does not
            // abort the whole precache (cache.addAll is all-or-nothing).
            await Promise.allSettled(
              urls.map((url) => cache.add(new Request(url, { cache: 'reload' }))),
            );
          }
        }
      } catch {
        // No manifest (dev) or a transient failure — install anyway; the fetch
        // handler fills the cache lazily on first use.
      }
      // Activate this worker as soon as it finishes installing.
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // Cache Storage is shared across the origin. An old unscoped cache may still serve another registration.
      await Promise.all(
        keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

// Only this worker's cache proves what its fetch handler can serve offline.
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'GIMPSHOP_PRELOAD_CACHED' || !event.ports[0]) return;
  event.waitUntil((async () => {
    try {
      const urls = event.data.urls;
      if (!Array.isArray(urls) || urls.length > 2048 || !urls.every((value) => {
        if (typeof value !== 'string') return false;
        const url = new URL(value);
        return url.origin === self.location.origin && !url.search;
      })) {
        event.ports[0].postMessage(false);
        return;
      }
      const cache = await caches.open(CACHE_NAME);
      const entries = await Promise.all(urls.map((url) => cache.match(url, { ignoreVary: true })));
      event.ports[0].postMessage(entries.every((entry) => entry?.status === 200));
    } catch {
      event.ports[0].postMessage(false);
    }
  })());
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
      const cache = await caches.open(CACHE_NAME);
      // ignoreVary: precache entries are stored from requests this worker
      // issues, which carry no Origin header, while the page's module-script
      // and stylesheet requests do. On any host that answers assets with
      // `Vary: Origin` (vite preview does; some CDNs do), strict vary-matching
      // rejects every precached entry and offline degrades to a blank page —
      // reproduced end-to-end at IMP24 integration. Hashed static assets never
      // vary by request header, so ignoring Vary cannot serve a wrong variant.
      const cached = await cache.match(request, { ignoreVary: true });

      const network = fetch(request)
        .then((response) => {
          // Cache successful, non-opaque, basic responses for offline reuse.
          if (response && response.status === 200 && response.type === 'basic') {
            cache.put(request, response.clone());
            // Also index navigations under the scope-root key `./` so the
            // offline navigation fallback below (cache.match('./')) resolves.
            // Real navigations are keyed by the directory URL (`<scope>/`),
            // not `./index.html`, so without this the fallback never fires.
            if (request.mode === 'navigate') {
              cache.put('./', response.clone());
            }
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
        // Prefer the scope-root key (how navigations are actually cached),
        // then fall back to the precached './index.html' entry.
        const shell = (await cache.match('./')) || (await cache.match('./index.html'));
        if (shell) return shell;
      }
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    })(),
  );
});
