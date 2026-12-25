/** The modules whose `new URL('….wasm', import.meta.url)` the shared lazy WASM plugins in vite.config.ts rewrite: ours, and jSquash's two encoder glues. */
const JSQUASH_GLUE_RELATIVE_PATHS = ['node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.js', 'node_modules/@jsquash/webp/codec/enc/webp_enc_simd.js'];

/**
 * Emscripten/jSquash's CJS/CF-Worker fallback writes to `import.meta.url`, which Rollup turns into an invalid
 * assignment target when bundling an IIFE worker. Our loaders pass `instantiateWasm` and never use it.
 */
export const JSQUASH_IMPORT_META_URL_POLYFILL = 'if(import.meta.url===undefined){import.meta.url="https://localhost"}';

export function isSharedLazyWasmSource(id: string, rootDir: string): boolean {
  const cleanRoot = rootDir.replace(/\\/g, '/').replace(/\/$/, '');
  const cleanId = id.split('?', 1)[0]!.replace(/\\/g, '/');
  return cleanId.startsWith(`${cleanRoot}/src/`) || JSQUASH_GLUE_RELATIVE_PATHS.some((path) => cleanId === `${cleanRoot}/${path}`);
}
