/*
 * GIMPshop Web service worker.
 *
 * One worker version serves exactly one build. The build writes the SHA-256 of every file it shipped into this
 * worker (`BUILD_FILES`, see scripts/sw-build.ts), and a response is stored or served as one of those files only
 * when its bytes match. A network sign-in page, a host's HTML fallback, another deploy's copy and a cut-off
 * download all fail that one test, whatever status or type they arrive with.
 *
 * A stored file is therefore never refreshed. A new deploy ships a different worker, which fills its own cache
 * completely or does not install; until then the old worker keeps serving the old build whole.
 */
// Both declarations are placeholders: the build replaces their values in the emitted worker.
const CACHE_VERSION = 'gimpshop-dev';
const BUILD_FILES = { install: {}, onDemand: {} };

const SCOPE = self.registration.scope;
const CACHE_PREFIX = `gimpshop-shell:${encodeURIComponent(SCOPE)}:`;
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
/** Full URL -> `integrity` value. The page is listed once, as the scope root: some hosts redirect `index.html` there. */
const INTEGRITY = new Map(
  Object.entries({ ...BUILD_FILES.install, ...BUILD_FILES.onDemand }).map(([path, value]) => [new URL(path, SCOPE).href, value]),
);
/** Entry holding the time a build's install list was all stored. Caches from workers that did not check files have none. */
const COMPLETE_AT = `${SCOPE}.complete-at`;
// Entries may carry `Vary: Origin`, and page module requests send an Origin where this worker's own do not.
const MATCH = { ignoreVary: true };

/** The browser checks the bytes: anything but the file this build shipped rejects, as does a redirect. */
async function fetchBuildFile(url) {
  const options = { integrity: INTEGRITY.get(url), redirect: 'error', credentials: 'same-origin' };
  try {
    return await fetch(url, options);
  } catch {
    // The wrong bytes may have come from the browser's own HTTP cache.
    return fetch(url, { ...options, cache: 'reload' });
  }
}

async function otherBuildCaches() {
  return (await caches.keys()).filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME);
}

/** The most recently completed build among these caches. */
async function newestComplete(names) {
  let newest, latest = 0;
  for (const name of names) {
    const stamp = await (await caches.open(name)).match(COMPLETE_AT);
    const time = stamp ? Number(await stamp.text()) : 0;
    if (time > latest) [latest, newest] = [time, name];
  }
  return newest;
}

/**
 * The page of the newest whole build. Chromium can leave a new worker waiting for a minute after `skipWaiting()`, and a
 * person who reloads for the update in that minute must get it, not the old page again.
 */
async function storedPage() {
  const name = await newestComplete([CACHE_NAME, ...await otherBuildCaches()]);
  return name && (await caches.open(name)).match(SCOPE, MATCH);
}

/** A tab on another build, opened before this worker took over or just ahead of the next one, asks for its own chunks. */
async function keptByOtherBuild(url) {
  for (const name of await otherBuildCaches()) {
    const kept = await (await caches.open(name)).match(url, MATCH);
    if (kept) return kept;
  }
  return undefined;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const results = await Promise.allSettled(Object.keys(BUILD_FILES.install).map(async (path) => {
        const url = new URL(path, SCOPE).href;
        // Present after an attempt that stopped part way, or a rollback to a build still kept.
        if (await cache.match(url, MATCH)) return;
        await cache.put(url, await fetchBuildFile(url));
      }));
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) {
        // What did arrive is proven, so the next attempt continues from it, unless it is filling a full disk.
        if (results.some((result) => result.reason?.name === 'QuotaExceededError')) await caches.delete(CACHE_NAME);
        throw failure.reason;
      }
      await cache.put(COMPLETE_AT, new Response(String(Date.now())));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Cache Storage is shared across the origin: touch only this registration's caches.
      const others = await otherBuildCaches();
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const previous = tabs.length > 0 ? await newestComplete(others) : undefined;
      await Promise.all(others.filter((name) => name !== previous).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

// Only the caches this worker serves from prove what it can serve offline.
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
      const entries = await Promise.all(urls.map(async (url) => (
        await cache.match(url, MATCH) ?? (INTEGRITY.has(url) ? undefined : keptByOtherBuild(url))
      )));
      event.ports[0].postMessage(entries.every((entry) => entry?.status === 200));
    } catch {
      event.ports[0].postMessage(false);
    }
  })());
});

const offline = () => new Response('Offline', { status: 503, statusText: 'Offline' });

/** A file of this build: the stored copy, else a proven download, which is then kept. */
async function serveBuildFile(event, url) {
  const cache = await caches.open(CACHE_NAME).catch(() => undefined);
  const kept = await (url === SCOPE ? storedPage() : cache?.match(url, MATCH))?.catch(() => undefined);
  if (kept) return kept;
  try {
    const response = await fetchBuildFile(url);
    // A full disk must not cost the person the file that has just arrived.
    if (cache) event.waitUntil(cache.put(url, response.clone()).catch(() => {}));
    return response;
  } catch {
    // A person navigating must be able to reach a network's sign-in page; code and data never receive it.
    return event.request.mode === 'navigate' ? fetch(event.request).catch(offline) : offline();
  }
}

/** Not a file of this build, so nothing can prove it and it is never stored. */
async function serveOther(request, url) {
  const navigating = request.mode === 'navigate';
  const kept = navigating ? undefined : await keptByOtherBuild(url).catch(() => undefined);
  if (kept) return kept;
  try {
    return await fetch(request);
  } catch {
    const shell = navigating && await storedPage().catch(() => undefined);
    return shell || offline();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only handle same-origin GETs; let the browser deal with everything else
  // (cross-origin, POST, etc.).
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Authentication callbacks carry one-time PKCE codes in the query string. Leave them to the browser.
  if (url.search) return;

  url.hash = '';
  const file = url.href === `${SCOPE}index.html` ? SCOPE : url.href;
  event.respondWith(INTEGRITY.has(file) ? serveBuildFile(event, file) : serveOther(request, file));
});
