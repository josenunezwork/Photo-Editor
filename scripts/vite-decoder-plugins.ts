import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const REPO_ROOT = resolve(import.meta.dirname, '..');

export const exportJpegEncoderSpecifier = 'jpeg-js/lib/encoder.js';
const require = createRequire(import.meta.url);
export const exportJpegEncoderPath = require.resolve(exportJpegEncoderSpecifier);

/** Expose the pinned JPEG encoder as ESM and keep its file identity for the shipped-source audit. */
export function exportJpegEncoderPlugin(): Plugin {
  return {
    name: 'export-jpeg-encoder',
    enforce: 'pre',
    resolveId(id) {
      return id === exportJpegEncoderSpecifier ? exportJpegEncoderPath : null;
    },
    load(id) {
      if (id !== exportJpegEncoderPath) return null;
      this.addWatchFile(id);
      const source = readFileSync(id, 'utf8');
      return `const module = {};
const Buffer = { from: bytes => Uint8Array.from(bytes) };
${source}
export default module.exports;
`;
    },
  };
}

export const LIBHEIF_GLUE_SPECIFIER = 'libheif-js/libheif-wasm/libheif.js';
export const LIBHEIF_GLUE_SOURCE = resolve(REPO_ROOT, 'node_modules', LIBHEIF_GLUE_SPECIFIER);
const LIBHEIF_BINARY_SOURCE = resolve(REPO_ROOT, 'node_modules/libheif-js/libheif-wasm/libheif.wasm');
export const LIBHEIF_LOADER_SOURCE = resolve(REPO_ROOT, 'src/lib/image/libheifWasm.ts');
/** First-use root of the HEIC decoder: its loader file and `libheif.wasm`, neither of them install-precached (ADR 0011). */
export const HEIC_DECODER_ROOT = 'heic-lazy';

/**
 * The HEIC decoder loader's page-build file, named from the bytes that go into it rather than Rollup's output hash
 * because the separate worker build runs before page chunks are named and must know this URL. A worker imports this
 * one file at run time, so there is one copy of the decoder, not one in each worker.
 */
let libheifPageChunkFile: string | null = null;
/** Read on first use, not at config load: tools that only load this config (vite-node eval scripts, vitest) must not need the decoder package installed. */
export function libheifPageChunkFileName(): string {
  if (libheifPageChunkFile === null) {
    const hash = createHash('sha256');
    for (const source of [LIBHEIF_LOADER_SOURCE, LIBHEIF_GLUE_SOURCE, LIBHEIF_BINARY_SOURCE]) hash.update(readFileSync(source));
    libheifPageChunkFile = `${HEIC_DECODER_ROOT}/libheif-${hash.digest('hex').slice(0, 8)}.js`;
  }
  return libheifPageChunkFile;
}

/** `libheif.wasm`, `icc_transform.wasm` and the sample photos (not Start's two small tiles) sit in on-demand roots, never install-precached; every other page asset keeps Vite's default. */
export function pageAssetFileName(asset: { readonly names: readonly string[] }): string {
  if (asset.names.some(name => /^sample-(?!tile-)/.test(name))) return 'menu-rare-lazy/[name]-[hash][extname]';
  // Ask's learned words load when Ask opens and are stored with it, not with the install.
  if (asset.names.includes('commandReader.bin')) return 'agent-lazy/[name]-[hash][extname]';
  const heicLazy = asset.names.includes('libheif.wasm') || asset.names.includes('icc_transform.wasm') || asset.names.includes('mozjpeg_enc.wasm');
  return `${heicLazy ? HEIC_DECODER_ROOT : 'assets'}/[name]-[hash][extname]`;
}

/**
 * Exposes libheif's CommonJS glue as ESM, so its chunk needs no shared interop helper, and keeps that chunk free of
 * imports: its name is not Rollup's hash, so a stale copy could otherwise ask for a chunk that no longer exists.
 */
export function libheifGluePlugin(): Plugin {
  return {
    name: 'libheif-glue',
    enforce: 'pre',
    resolveId(id) {
      return id === LIBHEIF_GLUE_SPECIFIER ? LIBHEIF_GLUE_SOURCE : null;
    },
    load(id) {
      if (id !== LIBHEIF_GLUE_SOURCE) return null;
      this.addWatchFile(id);
      // `process` is undefined so the glue never takes its Node branch, which needs `require`.
      return `const module = { exports: {} };\nconst exports = module.exports;\nconst process = undefined;\n${readFileSync(id, 'utf8')}\nexport default module.exports;\n`;
    },
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || chunk.facadeModuleId !== LIBHEIF_LOADER_SOURCE) continue;
        const imports = [...chunk.imports, ...chunk.dynamicImports];
        if (imports.length > 0) this.error(`The HEIC decoder file must import no other chunk; it imports ${imports.join(', ')}.`);
      }
    },
  };
}

/** Worker-build rewrite of `foreignImageDecode.ts`'s decoder import to the page file; any other libheif import in a worker fails the build. */
export function libheifFromPageChunk(): Plugin {
  const literal = "import('./libheifWasm')";
  return {
    name: 'libheif-from-page-chunk:worker-pass',
    apply: 'build',
    enforce: 'pre',
    transform(source, id) {
      if (!id.endsWith('/src/lib/image/foreignImageDecode.ts')) return null;
      if (!source.includes(literal)) this.error(`foreignImageDecode.ts no longer contains ${literal}; update the worker-build rewrite with it.`);
      // Every worker-build output root is one directory below the app root (`workerOutputFileName`, `workerEntryFileName`).
      // A Chromium worker remembers a failed import by its full URL, so each attempt has its own fragment. Neither the
      // server nor the service worker sees a fragment, and a decoder that loaded is not imported again.
      const pageFile = `import(/* @vite-ignore */ new URL('../${libheifPageChunkFileName()}#' + performance.now(), self.location.href).href)`;
      return { code: source.replace(literal, pageFile), map: null };
    },
    resolveId(source, importer) {
      if (source.includes('libheif-js') || source.endsWith('/libheifWasm')) this.error(`${importer ?? 'A worker module'} imports ${source}; a worker must load the HEIC decoder through foreignImageDecode.ts.`);
      return null;
    },
  };
}
