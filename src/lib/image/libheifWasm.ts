/**
 * Loads libheif (LGPL-3.0, `libheif-js`), the HEIC decoder: its JavaScript glue and its `.wasm` binary, both as the
 * package ships them. Imported only by `foreignImageDecode.ts`, through `import()`, when a HEIC is opened.
 *
 * The page build emits this module and the glue as one file under `heic-lazy/`, with the binary beside it. Neither is
 * in the install precache; the service worker keeps both after the first HEIC (ADR 0011, 2026-12-15). Workers import
 * that same file by URL (`libheifFromPageChunk` in `vite.config.ts`), so it must not import any other app module.
 */
import createLibheif from 'libheif-js/libheif-wasm/libheif.js';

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
  // Offline and not cached, the service worker answers 503 rather than failing the fetch.
  const response = await fetch(url);
  if (!response.ok) throw new Error(`libheif.wasm: HTTP ${String(response.status)}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Resolves once the binary has arrived, so any rejection is a failed download; the returned call starts one decoder. */
export default async function loadLibheif(): Promise<() => unknown> {
  const wasmBinary = await readBinary();
  // "\0asm": a network sign-in page can answer 200 with HTML.
  if (wasmBinary[0] !== 0 || wasmBinary[1] !== 0x61 || wasmBinary[2] !== 0x73 || wasmBinary[3] !== 0x6d) throw new Error('libheif.wasm: not a WebAssembly file');
  return () => createLibheif({ wasmBinary });
}
