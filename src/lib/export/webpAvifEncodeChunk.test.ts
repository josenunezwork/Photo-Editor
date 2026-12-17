// pf-webpavif: the libwebp glue and its WASM never ride in a chunk the service worker installs up front or the export
// worker loads eagerly, and the AVIF encoder is never part of the web build.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SHARED_LAZY_WASM_SPECS, emittedChunkFileName, manualChunkForPinnedSource, pageAssetFileName } from '../../../vite.config';
import { LAZY_WASM_MODULES } from '../../../scripts/check-bundle-budget';
import { offlineTier } from '../../../scripts/offline-plan';
import { buildPrecacheManifest } from '../../../scripts/sw-build';
import { WEBP_ENC_WASM_SHA256 } from './webpAvifEncode';

const root = resolve(import.meta.dirname, '../../..');

describe('WebP/AVIF encoder chunk placement', () => {
  it('webpAvifEncode.ts is pinned to its own on-demand chunk, outside the install precache', () => {
    const chunk = manualChunkForPinnedSource(`${root}/src/lib/export/webpAvifEncode.ts`, 'standalone');
    expect(chunk).toBe('export-webp-avif');
    const emitted = emittedChunkFileName(chunk!).replace('[name]-[hash]', `${chunk}-AbCd1234`);
    expect(offlineTier(emitted)).not.toBe('install');
    expect(JSON.parse(buildPrecacheManifest([emitted])) as string[]).not.toContain(`./${emitted}`);
  });

  it('the WebP WASM is emitted once beside it, pinned to the same digest the loader checks', () => {
    const asset = pageAssetFileName({ names: ['webp_enc_simd.wasm'] }).replace('[name]-[hash][extname]', 'webp_enc_simd-AbCd1234.wasm');
    expect(offlineTier(asset)).not.toBe('install');
    expect(SHARED_LAZY_WASM_SPECS.filter((spec) => spec.sourcePath.includes('@jsquash/webp/'))).toHaveLength(1);
    expect(LAZY_WASM_MODULES.find((module) => module.feature === 'webp-encode')?.sha256).toBe(WEBP_ENC_WASM_SHA256);
  });

  it('no src/ module names the AVIF encoder files statically, and the worker imports the WebP module only dynamically', () => {
    const encoder = readFileSync(resolve(root, 'src/lib/export/webpAvifEncode.ts'), 'utf8');
    expect(encoder).not.toMatch(/from '@jsquash\/avif/u);
    expect(encoder).not.toMatch(/avif_enc\.wasm['"],\s*import\.meta\.url/u);
    expect(SHARED_LAZY_WASM_SPECS.some((spec) => spec.sourcePath.includes('@jsquash/avif/'))).toBe(false);
    const worker = readFileSync(resolve(root, 'src/lib/export/exportEncode.worker.ts'), 'utf8');
    expect(worker).not.toMatch(/^import[^\n]*'\.\/webpAvifEncode'/mu);
    expect(worker).toMatch(/await import\('\.\/webpAvifEncode'\)/u);
  });
});
