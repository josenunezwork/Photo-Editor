const importedUrls = new Set<string>();

/** Checks the active worker's cache before Vite starts an offline import closure. */
export async function requireCachedPreload(urls: readonly string[]): Promise<void> {
  if (navigator.onLine !== false || urls.length === 0) return;
  const controller = navigator.serviceWorker?.controller;
  const available = controller && await new Promise<boolean>((resolve) => {
    const channel = new MessageChannel();
    const finish = (cached: boolean) => {
      clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      resolve(cached);
    };
    // An older worker may not understand the cache query; never hang a lazy boundary.
    const timeout = setTimeout(() => finish(false), 1500);
    channel.port1.onmessage = (event: MessageEvent<unknown>) => finish(event.data === true);
    try {
      controller.postMessage({ type: 'GIMPSHOP_PRELOAD_CACHED', urls }, [channel.port2]);
    } catch {
      finish(false);
    }
  });
  if (!available) {
    throw new TypeError('Failed to fetch dynamically imported module: unavailable offline');
  }
}

const JS_MIME = /^(?:application|text)\/(?:x-)?(?:java|ecma)script$/u;

/** Rejects SPA HTML fallbacks or captive portals before native `import()` can poison the module map. */
function hasExpectedPreloadMime(url: string, contentType: string | null): boolean {
  let pathname: string;
  try {
    pathname = new URL(url, 'https://localhost').pathname.toLowerCase();
  } catch {
    pathname = url.split(/[?#]/, 1)[0].toLowerCase();
  }
  const mime = (contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  if (pathname.endsWith('.js') || pathname.endsWith('.mjs')) return JS_MIME.test(mime);
  if (pathname.endsWith('.css')) return mime === 'text/css';
  return true;
}

/** Fetch bytes before native module loading can retain a failed dependency record. */
async function fetchPreloadClosure(urls: readonly string[]): Promise<void> {
  await Promise.all(urls.map(async (url) => {
    try {
      const response = await fetch(url, { cache: 'force-cache', mode: 'cors', credentials: 'same-origin' });
      if (!response.ok || !hasExpectedPreloadMime(url, response.headers?.get?.('content-type') ?? null)) {
        throw new Error('Unavailable preload');
      }
      // A successful header is insufficient: a disconnected body must not start an import.
      await response.arrayBuffer();
    } catch {
      throw new TypeError(`Failed to fetch dynamically imported module: ${url}`);
    }
  }));
}

/** The page's module map survives worker updates; only fulfilled imports establish that proof. */
export async function loadWithCachedPreload<T>(
  load: () => Promise<T>,
  urls: readonly string[],
  unavailable: (error: unknown) => Promise<T>,
): Promise<T> {
  const pending = urls.filter((url) => !importedUrls.has(url));
  try {
    // Module workers resolve through the controlling page's fetch cache; they have no document/controller query.
    const workerScope = typeof document === 'undefined' && typeof (globalThis as { importScripts?: unknown }).importScripts === 'function';
    if (navigator.onLine === false && !workerScope) await requireCachedPreload(pending);
    else await fetchPreloadClosure(pending);
  } catch (error) {
    return unavailable(error);
  }
  const result = await load();
  // Vite returns undefined when a preload-error listener cancels the failure.
  if (result !== undefined) urls.forEach((url) => importedUrls.add(url));
  return result;
}
