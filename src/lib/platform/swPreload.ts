const importedUrls = new Set<string>();

/** Per lazy file of this page, the files it imports itself. */
const importsOf = new Map<string, readonly string[]>();
let tableArrived: () => void;
const table = new Promise<void>((resolve) => { tableArrived = resolve; });

/**
 * The first line of the page's own file hands over the table `lazyFileTable` in scripts/sw-build.ts wrote: before any
 * other line of it, but after the start-up files it imports have run. A lazy part one of those asks for waits for it.
 */
export function takeLazyFileTable(text: string, root: string): void {
  const rows = text.split(';').map((row) => row.split(','));
  const urls = rows.map(([name]) => new URL(`${name}.js`, root).href);
  rows.forEach(([, ...places], index) => importsOf.set(urls[index], places.map((place) => urls[Number(place)])));
  tableArrived();
}
(globalThis as { gimpshopLazyFiles?: typeof takeLazyFileTable }).gimpshopLazyFiles = takeLazyFileTable;

/** The files named, and all that they import in turn. */
async function withTheirImports(urls: readonly string[]): Promise<readonly string[]> {
  if (urls.length === 0) return urls;
  await table;
  const all = new Set(urls);
  for (const url of all) for (const next of importsOf.get(url) ?? []) all.add(next);
  return [...all];
}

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
async function fetchPreloadFile(url: string): Promise<ArrayBuffer> {
  try {
    const response = await fetch(url, { cache: 'force-cache', mode: 'cors', credentials: 'same-origin' });
    if (!response.ok || !hasExpectedPreloadMime(url, response.headers?.get?.('content-type') ?? null)) {
      throw new Error('Unavailable preload');
    }
    // A successful header is insufficient: a disconnected body must not start an import.
    return await response.arrayBuffer();
  } catch {
    throw new TypeError(`Failed to fetch dynamically imported module: ${url}`);
  }
}

/** A worker has no table: it reads what each file imports in the file itself. */
async function fetchWithTheirImports(urls: readonly string[], importLine: RegExp): Promise<readonly string[]> {
  const all = new Set(urls);
  for (let next = [...all]; next.length > 0;) {
    const files = await Promise.all(next.map(fetchPreloadFile));
    const found = files.flatMap((file, index) => [...new TextDecoder().decode(file).matchAll(importLine)].map((match) => new URL(match[1], next[index]).href));
    next = [...new Set(found)].filter((url) => !all.has(url) && !importedUrls.has(url));
    next.forEach((url) => all.add(url));
  }
  return [...all];
}

/** The page's module map survives worker updates; only fulfilled imports establish that proof. */
export async function loadWithCachedPreload<T>(
  load: (files: readonly string[]) => Promise<T>,
  named: readonly string[],
  unavailable: (error: unknown) => Promise<T>,
  importLine: RegExp,
): Promise<T> {
  // Module workers resolve through the controlling page's fetch cache; they have no document/controller query.
  const inWorker = typeof document === 'undefined';
  let urls = inWorker ? named : await withTheirImports(named);
  const pending = urls.filter((url) => !importedUrls.has(url));
  try {
    if (inWorker) urls = await fetchWithTheirImports(pending, importLine);
    else if (navigator.onLine === false) await requireCachedPreload(pending);
    else await Promise.all(pending.map(fetchPreloadFile));
  } catch (error) {
    return unavailable(error);
  }
  const result = await load(urls);
  // Vite returns undefined when a preload-error listener cancels the failure.
  if (result !== undefined) urls.forEach((url) => importedUrls.add(url));
  return result;
}
