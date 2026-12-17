/**
 * Loads libheif (LGPL-3.0, `libheif-js`), the HEIC decoder: its JavaScript glue and its `.wasm` binary, both as the
 * package ships them. Imported only by `foreignImageDecode.ts`, through `import()`, when a HEIC is opened.
 *
 * The page build emits this module and the glue as one file under `heic-lazy/`, with the binary beside it. Neither is
 * in the install precache; the service worker keeps both after the first HEIC (ADR 0011, 2026-12-15). Workers import
 * that same file by URL (`libheifFromPageChunk` in `vite.config.ts`), so it must not import any other app module.
 */
import createLibheif from 'libheif-js/libheif-wasm/libheif.js';

/** Exact size of the package's binary; a test holds it to the installed file. */
export const LIBHEIF_WASM_BYTES = 1_463_506;

const binaryUrl = () => new URL('../../../node_modules/libheif-js/libheif-wasm/libheif.wasm', import.meta.url);

async function readBinary(): Promise<Uint8Array> {
  const url = binaryUrl();
  if (url.protocol === 'file:') {
    // Node (vitest, the batch CLI): read from disk. The specifier is a variable so browser builds never resolve node:fs.
    const fsName = 'node:fs/promises', urlName = 'node:url';
    const fs = await import(/* @vite-ignore */ fsName) as { readFile(path: string): Promise<Uint8Array> };
    const nodeUrl = await import(/* @vite-ignore */ urlName) as { fileURLToPath(url: URL): string };
    return new Uint8Array(await fs.readFile(nodeUrl.fileURLToPath(url)));
  }
  for (let attempt = 1; ; attempt++) {
    // `reload` passes a bad copy the browser's own cache may hold.
    const response = await fetch(url, { cache: attempt === 1 ? 'default' : 'reload' });
    // Offline and not cached, the service worker answers 503 rather than failing the fetch.
    if (!response.ok) throw new Error(`libheif.wasm: HTTP ${String(response.status)}`);
    const binary = new Uint8Array(await response.arrayBuffer());
    if (binary.length === LIBHEIF_WASM_BYTES) return binary;
    // A download cut short, or a network sign-in page, on a page with no service worker to refuse it. Workers from
    // before they checked files kept such an answer, and one may still be in charge of this page.
    await forgetCachedBinary(url);
    if (attempt === 2) throw new Error(`libheif.wasm: ${String(binary.length)} bytes, expected ${String(LIBHEIF_WASM_BYTES)}`);
  }
}

async function forgetCachedBinary(url: URL): Promise<void> {
  if (typeof caches === 'undefined') return;
  for (const name of await caches.keys()) await (await caches.open(name)).delete(url, { ignoreVary: true });
}

/** Resolves once the binary has arrived, so any rejection is a failed download; the returned call starts one decoder. */
export default async function loadLibheif(): Promise<() => unknown> {
  const wasmBinary = await readBinary();
  return () => createLibheif({ wasmBinary });
}
