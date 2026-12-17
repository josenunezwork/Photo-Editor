// pf-webpavif round 1: the export encoders (WebP/AVIF glue + wasm, MozJPEG glue + wasm) are used by a minority of
// browsers or only on an explicit choice, so they must live in their own first-use root that the service worker
// neither install-precaches nor background-warms. `heic-lazy/` is background-warmed (HEIC decode), so they must not sit there.
import { describe, expect, it } from 'vitest';
import { emittedChunkFileName, pageAssetFileName, sharedLazyWasmFileName, SHARED_LAZY_WASM_SPECS } from '../vite.config';
import { offlineDecision } from './offline-plan';
import { buildPrecacheManifest, describeBuildFiles } from './sw-build';

const ENCODER_WASM_SOURCES = [
  'node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm',
  'node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm',
];

function emittedEncoderFiles(): string[] {
  const chunks = ['export-webp-avif', 'export-mozjpeg'].map((name) => emittedChunkFileName(name).replace('[name]-[hash]', `${name}-AbCd1234`));
  const wasm = ['webp_enc_simd', 'mozjpeg_enc'].map((stem) => pageAssetFileName({ names: [`${stem}.wasm`] }).replace('[name]-[hash][extname]', `${stem}-AbCd1234.wasm`));
  const specWasm = ENCODER_WASM_SOURCES.map((source) => sharedLazyWasmFileName(source));
  return [...chunks, ...wasm, ...specWasm];
}

describe('export encoders sit in a root nothing warms ahead of use', () => {
  it('every encoder chunk and wasm is outside the heic-lazy background root', () => {
    for (const file of emittedEncoderFiles()) expect(file, file).not.toMatch(/^heic-lazy\//u);
  });

  it('is neither install-precached nor background-warmed', () => {
    for (const file of emittedEncoderFiles()) {
      expect(offlineDecision(file)?.tier, file).toBe('online-once');
      expect(JSON.parse(buildPrecacheManifest([file])) as string[], file).not.toContain(`./${file}`);
    }
  });

  it('BUILD_FILES.background lists none of them, while HEIC files stay background', () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    const files = new Map<string, Uint8Array>([
      ['index.html', bytes('<script src="./assets/app.js"></script>')], ['assets/app.js', bytes('app')],
      ['heic-lazy/libheif-AbCd1234.wasm', bytes('heic')],
      ...emittedEncoderFiles().map((file): [string, Uint8Array] => [file, bytes(file)]),
    ]);
    const build = describeBuildFiles(files, ['./index.html', './assets/app.js']);
    expect(build.background).toEqual(['./heic-lazy/libheif-AbCd1234.wasm']);
  });

  it('the shared-wasm table routes both encoder binaries out of heic-lazy', () => {
    for (const source of ENCODER_WASM_SOURCES) {
      expect(SHARED_LAZY_WASM_SPECS.find((spec) => spec.sourcePath === source)?.outputRoot).not.toBe('heic-lazy');
    }
  });
});
