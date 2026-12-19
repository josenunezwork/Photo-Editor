/*
 * GIMPshop Web service worker.
 *
 * One worker version serves exactly one build. The build writes the SHA-256 of every file it shipped into this
 * worker (`BUILD_FILES`, see scripts/sw-build.ts), and a response is stored or served as one of those files only
 * when its bytes match. A network sign-in page, a host's HTML fallback, another deploy's copy and a cut-off
 * download all fail that one test, whatever status or type they arrive with. The page alone is checked by the files
 * it names, because some hosts add a script of their own to it.
 *
 * A stored file is therefore never refreshed, except a page that is not exactly this build's. A new deploy ships a
 * different worker, which fills its own cache completely or does not install; until then the old worker keeps serving
 * the old build whole.
 */
// Both declarations are placeholders: the build replaces their values in the emitted worker.
const CACHE_VERSION = 'gimpshop-dev';
const BUILD_FILES = { install: {}, onDemand: {}, page: [], background: [] };

const SCOPE = self.registration.scope;
const CACHE_PREFIX = `gimpshop-shell:${encodeURIComponent(SCOPE)}:`;
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
/** Full URL -> `integrity` value. The page is listed once, as the scope root: some hosts redirect `index.html` there. */
const INTEGRITY = new Map(
  Object.entries({ ...BUILD_FILES.install, ...BUILD_FILES.onDemand }).map(([path, value]) => [new URL(path, SCOPE).href, value]),
);
/**
 * Entry written once a build's install list is all stored: a number one above every other stored build's, so the order
 * never depends on the device's clock. Caches from workers that did not check files have none.
 */
const ORDER = `${SCOPE}.build-order`;
// Entries may carry `Vary: Origin`, and page module requests send an Origin where this worker's own do not.
const MATCH = { ignoreVary: true };

const EMBEDDER = 'Cross-Origin-Embedder-Policy';
const STORED_EMBEDDER = 'X-Gimpshop-Embedder-Policy';

function withHeaders(response, change) {
  const headers = new Headers(response.headers);
  change(headers);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * An isolated page refuses a worker whose script lacks the embedder header, and a file stored before the host sent it
 * still lacks it. A page is therefore stored with its header set aside: a worker from before this rule may serve that
 * page while this one waits, beside worker scripts that have no header. This worker never puts the header back, so
 * the pages it serves are not isolated (docs/adr/0290-adr-draft-the-app-is-cross-origin-isolated-and-on-device.md); the build that turns isolation on does.
 */
function forStorage(url, response) {
  const policy = url === SCOPE && response.headers.get(EMBEDDER);
  return policy ? withHeaders(response, (headers) => { headers.delete(EMBEDDER); headers.set(STORED_EMBEDDER, policy); }) : response;
}

/**
 * A tab on a later, isolated build can still be open when this build is published again. Its workers then come from
 * here, and start only with the header. A page that is not isolated accepts them either way.
 */
function forWorker(response) {
  return !response.ok || response.headers.has(EMBEDDER) ? response
    : withHeaders(response, (headers) => { headers.set(EMBEDDER, 'require-corp'); });
}

/** The browser checks the bytes: anything but the file this build shipped rejects, as does a redirect. */
async function fetchBuildFile(url) {
  if (url === SCOPE) return fetchPage();
  const options = { integrity: INTEGRITY.get(url), redirect: 'error' };
  try {
    return await fetch(url, options);
  } catch {
    // The wrong bytes may have come from the browser's own HTTP cache.
    return fetch(url, { ...options, cache: 'reload' });
  }
}

/**
 * Digest-checking the page too would stop every later deploy from installing on a host that edits it, and leave people
 * on an old build with no sign of it. Every script and style it names carries a content hash, so a page that names all
 * of this build's and has the app's root element is this build's page.
 */
async function fetchPage() {
  const response = await fetch(SCOPE, { redirect: 'error', cache: 'reload' });
  const text = await response.clone().text();
  if (!response.ok || !BUILD_FILES.page.every((name) => text.includes(name)) || !/\bid=["']?root\b/.test(text)) {
    throw new TypeError('Not the page of this build');
  }
  return response;
}

async function otherBuildCaches() {
  return (await caches.keys()).filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME);
}

/** A stored build's place in the order; 0 while it is incomplete. */
async function buildOrder(name) {
  const entry = await (await caches.open(name)).match(ORDER);
  return entry ? Number(await entry.text()) : 0;
}

/** The most recently completed build among these caches. */
async function newestComplete(names) {
  let newest, latest = 0;
  for (const name of names) {
    const order = await buildOrder(name);
    if (order > latest) [latest, newest] = [order, name];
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

/** The `integrity` value of some bytes, as the build lists it. */
async function integrityOfBytes(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `sha256-${btoa(String.fromCharCode(...digest))}`;
}

/**
 * People's work comes first: optional files (stored in the background, or copied over on an update) take only room that
 * is clearly spare. `navigator.storage.estimate()` can report gigabytes free with megabytes left, so the proof is a
 * write of this size that the browser accepts and is then deleted. A refusal is remembered in this build's cache for a
 * day, so a nearly full device is not tested at every visit; the next version tests again.
 */
const SPARE_ROOM_BYTES = 40 * 1024 * 1024;
const ROOM_REFUSED = `${SCOPE}.room-refused`;
const ROOM_TEST_CACHE = `gimpshop-room-test:${encodeURIComponent(SCOPE)}`;

async function hasSpareRoom(cache) {
  const refused = await cache.match(ROOM_REFUSED);
  if (refused && Date.now() - Number(await refused.text()) < 24 * 60 * 60 * 1000) return false;
  try {
    await (await caches.open(ROOM_TEST_CACHE)).put(`${SCOPE}.room-test`, new Response(new Uint8Array(SPARE_ROOM_BYTES)));
    await cache.delete(ROOM_REFUSED);
    return true;
  } catch {
    await cache.put(ROOM_REFUSED, new Response(String(Date.now()))).catch(() => {});
    return false;
  } finally {
    // Chromium keeps counting an entry deleted only with its cache for about 30 s, refusing saves meanwhile.
    await caches.open(ROOM_TEST_CACHE).then((test) => test.delete(`${SCOPE}.room-test`)).catch(() => {});
    await caches.delete(ROOM_TEST_CACHE).catch(() => {});
  }
}

/** Optional files: everything this build lists beyond its install set. */
const optionalFiles = () => Object.entries(BUILD_FILES.onDemand).filter(([path]) => !(path in BUILD_FILES.install));

/**
 * A deploy changes a few files; the rest keep their names and bytes. Each of these files already stored by an earlier
 * build is copied over once its bytes prove to be this build's, so an update downloads only what changed. The page is
 * left out: its own rule decides it.
 */
async function carryOver(cache, files) {
  for (const name of await otherBuildCaches()) {
    const earlier = await caches.open(name);
    for (const [path, integrity] of files) {
      const url = new URL(path, SCOPE).href;
      const kept = await earlier.match(url, MATCH);
      if (!kept?.ok || await cache.match(url, MATCH)) continue;
      const bytes = await kept.arrayBuffer();
      if (await integrityOfBytes(bytes) !== integrity) continue;
      await cache.put(url, new Response(bytes, { status: kept.status, statusText: kept.statusText, headers: kept.headers }));
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // The files this build needs first. Whatever cannot be copied is downloaded below, as on a first install.
      await carryOver(cache, Object.entries(BUILD_FILES.install).filter(([path]) => path !== './')).catch(() => {});
      const results = await Promise.allSettled(Object.keys(BUILD_FILES.install).map(async (path) => {
        const url = new URL(path, SCOPE).href;
        // Present after a rollback to a build still kept, or an attempt the browser stopped.
        if (await cache.match(url, MATCH)) return;
        await cache.put(url, forStorage(url, await fetchBuildFile(url)));
      }));
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) {
        // Every deploy that fails would otherwise leave megabytes behind.
        await caches.delete(CACHE_NAME);
        throw failure.reason;
      }
      const newest = await newestComplete([CACHE_NAME, ...await otherBuildCaches()]);
      await cache.put(ORDER, new Response(String(1 + (newest ? await buildOrder(newest) : 0))));
      // Complete: the optional files a person had are copied only into clearly spare room, before the old cache goes.
      if ((await otherBuildCaches()).length > 0 && await hasSpareRoom(cache)) await carryOver(cache, optionalFiles()).catch(() => {});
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

/**
 * Restores any evicted `BUILD_FILES.install` entries and the `ORDER` marker on an already-active worker.
 * Never writes `ORDER` until every install entry is verified and present in `CACHE_NAME`.
 */
async function doRepairInstallFiles(cache) {
  try {
    // A newer worker is already installed and waiting to take over; never repair or outrank it.
    if (self.registration?.waiting) return false;
    const paths = Object.keys(BUILD_FILES.install);
    if (paths.length === 0) return false;
    const urls = paths.map((path) => new URL(path, SCOPE).href);
    const missing = [];
    for (const url of urls) {
      if (!await cache.match(url, MATCH)) missing.push(url);
    }
    const hasOrder = await buildOrder(CACHE_NAME) > 0;
    if (missing.length === 0 && hasOrder) return true;
    if (missing.length > 0) {
      const results = await Promise.allSettled(missing.map(async (url) => {
        await cache.put(url, forStorage(url, await fetchBuildFile(url)));
      }));
      if (results.some((result) => result.status === 'rejected')) return false;
    }
    for (const url of urls) {
      if (!await cache.match(url, MATCH)) return false;
    }
    if (!hasOrder) {
      if (self.registration?.waiting) return false;
      const others = await otherBuildCaches();
      // If another build cache exists and this repair did not just re-verify the live page,
      // confirm the host still serves this build before writing a higher build order.
      if (others.length > 0 && !missing.includes(SCOPE)) await fetchPage();
      const newest = await newestComplete([CACHE_NAME, ...others]);
      await cache.put(ORDER, new Response(String(1 + (newest ? await buildOrder(newest) : 0))));
    }
    return true;
  } catch {
    return false;
  }
}

let repairingInstall;
function repairInstallFiles(cache) {
  repairingInstall ??= doRepairInstallFiles(cache).finally(() => { repairingInstall = undefined; });
  return repairingInstall;
}

/**
 * Stores the larger everyday tools (`BUILD_FILES.background`, decided in scripts/offline-plan.ts) one at a time, under
 * the same digest test as every other file, so a cut-off or wrong download is never kept. A file that fails is tried
 * again on the next request. They start only in clearly spare room, and a full disk midway gives every one of them back.
 * The page asks only once it is idle and not saving data.
 */
async function storeBackgroundFiles() {
  const cache = await caches.open(CACHE_NAME);
  await repairInstallFiles(cache);
  const result = { stored: 0, kept: 0, failed: 0, skipped: 0 };
  const missing = [];
  for (const path of BUILD_FILES.background ?? []) {
    const url = new URL(path, SCOPE).href;
    if (await cache.match(url, MATCH)) result.kept++;
    else missing.push(url);
  }
  if (missing.length === 0) return result;
  if (!await hasSpareRoom(cache)) return { ...result, skipped: missing.length };
  for (const url of missing) {
    let response;
    try {
      response = await fetchBuildFile(url);
    } catch {
      result.failed++;
      continue;
    }
    try {
      await cache.put(url, response);
    } catch {
      // Storage filled up meanwhile: the room is the person's.
      for (const path of BUILD_FILES.background) await cache.delete(new URL(path, SCOPE).href, MATCH).catch(() => {});
      await cache.put(ROOM_REFUSED, new Response(String(Date.now()))).catch(() => {});
      return { stored: 0, kept: 0, failed: result.failed + 1, skipped: missing.length - result.stored, gaveBack: true };
    }
    result.stored++;
  }
  return result;
}

let storingBackground;
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'GIMPSHOP_WARM') return;
  storingBackground ??= storeBackgroundFiles().finally(() => { storingBackground = undefined; });
  event.waitUntil(storingBackground.then(
    (result) => event.ports[0]?.postMessage(result),
    () => event.ports[0]?.postMessage(null),
  ));
});

/** Stored files served since this worker started. A page that is loading well keeps raising it. */
let served = 0;

/**
 * Chromium stops this worker the moment a waiting one may replace it and no event is in hand. A loading page leaves such
 * moments between its requests, and those then on their way fail: reload several tabs for an update and they stay blank.
 * The page's own event therefore lasts until half a second passes with no file served. A worker that fails to serve
 * files gets no such hold, so it is replaced as soon as before. Twenty seconds limits this hold, not the whole wait: a
 * slow or hung request that began during it is an event of its own, and keeps the old worker until it ends.
 */
async function untilLoaded() {
  let seen;
  for (let turn = 0; turn < 40 && seen !== served; turn++) {
    seen = served;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

const offline = () => new Response('Offline', { status: 503, statusText: 'Offline' });

/**
 * The page rule also lets in a page the host altered for an hour, down to one that does not start. Once the host sends
 * the exact page, it takes the altered one's place in this worker's own cache, for the next visit. On a host that
 * always edits the page this costs one request a visit, and nothing is reported: the page in use is accepted.
 */
async function restorePage(cache) {
  const page = await cache.match(SCOPE, MATCH);
  if (!page) return;
  const integrity = INTEGRITY.get(SCOPE);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await page.arrayBuffer()));
  if (`sha256-${btoa(String.fromCharCode(...digest))}` === integrity) return;
  await cache.put(SCOPE, forStorage(SCOPE, await fetch(SCOPE, { integrity, redirect: 'error', cache: 'reload' })));
}

/** A file of this build: the stored copy, else a proven download, which is then kept. */
async function serveBuildFile(event, url) {
  const cache = await caches.open(CACHE_NAME).catch(() => undefined);
  const kept = await (url === SCOPE ? storedPage() : cache?.match(url, MATCH))?.catch(() => undefined);
  if (kept) {
    served++;
    if (url === SCOPE && event.request.mode === 'navigate') {
      event.waitUntil(untilLoaded());
      if (cache) event.waitUntil(restorePage(cache).catch(() => {}));
    }
    return kept;
  }
  try {
    const response = await fetchBuildFile(url);
    // A full disk must not cost the person the file that has just arrived.
    if (cache) {
      const stored = cache.put(url, forStorage(url, response.clone())).catch(() => {});
      event.waitUntil(url === SCOPE && event.request.mode === 'navigate'
        ? stored.then(async () => {
            if (await buildOrder(CACHE_NAME).catch(() => 0) === 0) await repairInstallFiles(cache);
          })
        : stored);
    }
    return response;
  } catch {
    // The host may have moved on to a deploy without this file. Looking for it now brings up the update notice.
    self.registration.update().catch(() => {});
    // A person navigating must be able to reach a network's sign-in page; code and data never receive it.
    return event.request.mode === 'navigate' ? fetch(event.request).catch(offline) : offline();
  }
}

/** Not a file of this build, so nothing can prove it and it is never stored. */
async function serveOther(request, url) {
  const navigating = request.mode === 'navigate';
  const kept = navigating ? undefined : await keptByOtherBuild(url).catch(() => undefined);
  if (kept) {
    served++;
    return kept;
  }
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

  // Authentication callbacks carry one-time PKCE codes in the query string. Leave them to the browser. The page that
  // comes back still gets its files here.
  if (url.search) {
    if (request.mode === 'navigate') event.waitUntil(untilLoaded());
    return;
  }

  url.hash = '';
  const file = url.href === `${SCOPE}index.html` ? SCOPE : url.href;
  const answer = INTEGRITY.has(file) ? serveBuildFile(event, file) : serveOther(request, file);
  event.respondWith(request.destination === 'worker' ? answer.then(forWorker) : answer);
});
