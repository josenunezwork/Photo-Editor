// ADR 0011 amendment (2026-12-11): per-feature lazy WASM modules in the bundle gate.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  createSharedLazyWasmBuildState,
  SHARED_LAZY_WASM_SPECS,
  sharedLazyWasmFileName,
  sharedLazyWasmPagePlugin,
  sharedLazyWasmWorkerPlugin,
} from '../vite.config';
import { offlineTier } from './offline-plan';
import { buildPrecacheManifest } from './sw-build';
import {
  APPROVED_WASM_ARTIFACTS,
  evaluateLazyWasmModules,
  evaluateWasmBudget,
  LAZY_WASM_MODULES,
  LAZY_WASM_PRECACHE_MAX_GZIP_BYTES,
  LAZY_WASM_TOTAL_GZIP_BUDGET_BYTES,
  LAZY_WASM_TOTAL_RAW_BUDGET_BYTES,
  LAZY_WASM_MODULE_MAX_RAW_BYTES,
  lazyWasmAssetStem,
  matchLazyWasmModules,
  RAW_WASM_GZIP_BUDGET_BYTES,
  RAW_WASM_RAW_BUDGET_BYTES,
  TOTAL_WASM_GZIP_BUDGET_BYTES,
  TOTAL_WASM_RAW_BUDGET_BYTES,
  type LazyWasmContext,
  type LazyWasmModule,
  type WasmBudget,
  type WasmReport,
  measureGzipBytes,
} from './check-bundle-budget';

const KB = 1000; // the gate's kB
const FILTERS = LAZY_WASM_MODULES.find((module) => module.feature === 'filters')!;
const FILTERS2 = LAZY_WASM_MODULES.find((module) => module.feature === 'filters2')!;
const LITERT_SIZE = { rawBytes: 9_000 * KB, gzipBytes: 2_800 * KB } as const;
const liteRtFiles = (): WasmReport['files'] =>
  Object.fromEntries(Object.entries(APPROVED_WASM_ARTIFACTS).map(([path, sha256]) => [path, { ...LITERT_SIZE, sha256 }]));
const JPEG = LAZY_WASM_MODULES.find((module) => module.feature === 'jpeg-export')!;
const HEAL = LAZY_WASM_MODULES.find((module) => module.feature === 'heal')!;
const filtersSize = { rawBytes: 52_843, gzipBytes: 21_466, sha256: FILTERS.sha256 };
const filters2Size = { rawBytes: 33_879, gzipBytes: 14_073, sha256: FILTERS2.sha256 };
const HEIC = LAZY_WASM_MODULES.find((module) => module.feature === 'heic-decode')!;
const heicSize = { rawBytes: 1_463_506, gzipBytes: 483_700, sha256: '184d3d20f8323877f13e9f5254f9c6a0ce272c9a3a2f823b0b2bcd2ee9f73f80' };
const PNG = LAZY_WASM_MODULES.find((module) => module.feature === 'png-export')!;
const pngSize = { rawBytes: 98_337, gzipBytes: 48_536, sha256: PNG.sha256 };
const ICC = LAZY_WASM_MODULES.find((module) => module.feature === 'icc-transform')!;
const iccSize = { rawBytes: 186_016, gzipBytes: 84_401, sha256: ICC.sha256 };
const MOZJPEG = LAZY_WASM_MODULES.find((module) => module.feature === 'mozjpeg-encode')!;
const mozjpegSize = { rawBytes: 251_524, gzipBytes: 58_953, sha256: MOZJPEG.sha256 };
const WEBP = LAZY_WASM_MODULES.find((module) => module.feature === 'webp-encode')!;
const webpSize = { rawBytes: 345_584, gzipBytes: 125_642, sha256: WEBP.sha256 };
const RAW = LAZY_WASM_MODULES.find((module) => module.feature === 'raw-decode')!;
const rawSize = { rawBytes: 1_044_947, gzipBytes: 274_800, sha256: RAW.sha256 };
const jpegSize = { rawBytes: 52_889, gzipBytes: 19_700, sha256: JPEG.sha256 };
const FILL = LAZY_WASM_MODULES.find((module) => module.feature === 'fill')!;
const fillSize = { rawBytes: 56_416, gzipBytes: 22_981, sha256: FILL.sha256 };
const healSize = { rawBytes: 30_137, gzipBytes: 11_282, sha256: HEAL.sha256 };
/**
 * main's browser build emits every lazy WASM module exactly once, shared by the page and workers:
 * filters, filters2, JPEG export, PNG export and heal under `assets/`, and libheif plus ICC transform
 * under the on-demand `heic-lazy/` root.
 */
const mainBuild = (): WasmReport => ({
  files: {
    ...liteRtFiles(),
    'assets/filters-BvgGWjci.wasm': { ...filtersSize },
    'assets/filters2-Cd4eFg_i.wasm': { ...filters2Size },
    'assets/jpeg_encoder-Ab3dEf_h.wasm': { ...jpegSize },
    'assets/png_encoder-Cd4Fg_h1.wasm': { ...pngSize },
    'assets/heal-HeAlHaSh.wasm': { ...healSize },
    'assets/fill-FiLlHaSh.wasm': { ...fillSize },
    'heic-lazy/libheif-BfiPCEgt.wasm': { ...heicSize },
    'heic-lazy/icc_transform-12345678.wasm': { ...iccSize },
    'heic-lazy/raw_decoder-12345678.wasm': { ...rawSize },
    'assets/mozjpeg_enc-24d4177f.wasm': { ...mozjpegSize },
    'heic-lazy/webp_enc_simd-39c27926.wasm': { ...webpSize },
  },
});
const budget = (lazyModules?: readonly LazyWasmModule[]): WasmBudget => ({
  totalRawBytes: TOTAL_WASM_RAW_BUDGET_BYTES,
  totalGzipBytes: TOTAL_WASM_GZIP_BUDGET_BYTES,
  rawDecoderRawBytes: RAW_WASM_RAW_BUDGET_BYTES,
  rawDecoderGzipBytes: RAW_WASM_GZIP_BUDGET_BYTES,
  approvedArtifacts: APPROVED_WASM_ARTIFACTS,
  ...(lazyModules ? { lazyModules } : {}),
});
const quiet: LazyWasmContext = { bootTexts: { 'index.html': '<script src="/assets/index-AAAAAAAA.js">', 'assets/index-AAAAAAAA.js': 'boot' }, precacheUrls: [] };
const gate = (report: WasmReport, modules: readonly LazyWasmModule[] = LAZY_WASM_MODULES, context = quiet) => [
  ...evaluateWasmBudget(report, budget(modules)),
  ...evaluateLazyWasmModules(report, modules, context),
];

describe('lazy WASM feature modules (ADR 0011, 2026-12-11)', () => {
  it('passes main\'s single-copy lazy WASM modules, and counts every one as lazy (rule 12)', () => {
    const report = mainBuild();
    expect(Object.keys(matchLazyWasmModules(report, LAZY_WASM_MODULES).matched)).toEqual([
      'assets/filters-BvgGWjci.wasm',
      'assets/filters2-Cd4eFg_i.wasm',
      'assets/jpeg_encoder-Ab3dEf_h.wasm',
      'assets/png_encoder-Cd4Fg_h1.wasm',
      'assets/heal-HeAlHaSh.wasm',
      'assets/fill-FiLlHaSh.wasm',
      'heic-lazy/libheif-BfiPCEgt.wasm',
      'heic-lazy/icc_transform-12345678.wasm',
      'heic-lazy/raw_decoder-12345678.wasm',
      'assets/mozjpeg_enc-24d4177f.wasm',
      'heic-lazy/webp_enc_simd-39c27926.wasm',
    ]);
    expect(gate(report)).toEqual([]);
  });

  it('fails if any lazy WASM module is emitted twice (page + worker duplicate)', () => {
    const duplicates: readonly (readonly [string, string, WasmReport['files'][string]])[] = [
      ['filters', 'worker-lazy/filters-BvgGWjci.wasm', filtersSize],
      ['filters2', 'worker-lazy/filters2-Cd4eFg_i.wasm', filters2Size],
      ['jpeg-export', 'worker-lazy/jpeg_encoder-Ab3dEf_h.wasm', jpegSize],
      ['png-export', 'worker-lazy/png_encoder-Cd4Fg_h1.wasm', pngSize],
      ['heal', 'worker-lazy/heal-HeAlHaSh.wasm', healSize],
      ['fill', 'worker-lazy/fill-FiLlHaSh.wasm', fillSize],
      ['icc-transform', 'worker-lazy/icc_transform-12345678.wasm', iccSize],
      ['raw-decode', 'worker-lazy/raw_decoder-12345678.wasm', rawSize],
      ['mozjpeg-encode', 'worker-lazy/mozjpeg_enc-24d4177f.wasm', mozjpegSize],
      ['webp-encode', 'worker-lazy/webp_enc_simd-39c27926.wasm', webpSize],
      ['heic-decode', 'worker-lazy/libheif-BfiPCEgt.wasm', heicSize],
    ];
    for (const [feature, duplicatePath, size] of duplicates) {
      const report = mainBuild();
      report.files[duplicatePath] = { ...size };
      const errors = gate(report);
      expect(errors, feature).toContainEqual(expect.stringContaining(`${feature} is emitted more than once (${duplicatePath})`));
    }
  });

  it('accepts a module in the install precache while it is at most 64 kB gzip', () => {
    expect(gate(mainBuild(), LAZY_WASM_MODULES, { ...quiet, precacheUrls: ['assets/filters-BvgGWjci.wasm'] })).toEqual([]);
  });

  it('reads stems from hashes that contain dashes and underscores, and never from the fixed roots', () => {
    expect(lazyWasmAssetStem('assets/filters-Bv-G_jci.wasm')).toBe('filters');
    expect(lazyWasmAssetStem('worker-lazy/png_encoder-12345678.wasm')).toBe('png_encoder');
    expect(lazyWasmAssetStem('litert-wasm/litert_wasm_internal.wasm')).toBeNull();
    expect(lazyWasmAssetStem('raw-wasm/raw_decoder-12345678.wasm')).toBeNull();
    expect(lazyWasmAssetStem('assets/filters.wasm')).toBeNull();
  });

  it('fails a wrong digest under a listed stem and names the rebuild step', () => {
    const report = mainBuild();
    report.files['assets/filters-BvgGWjci.wasm'] = { ...filtersSize, sha256: 'f'.repeat(64) };
    const errors = gate(report);
    expect(errors.some((line) => line.includes('Lazy WebAssembly module assets/filters-BvgGWjci.wasm (filters) has SHA-256 ffff'))).toBe(true);
    expect(errors.some((line) => line.includes('native/filters-wasm/build.sh'))).toBe(true);
  });

  it('fails an unknown hashed .wasm', () => {
    const report = mainBuild();
    report.files['assets/mystery-12345678.wasm'] = { rawBytes: 1_000, gzipBytes: 500, sha256: 'a'.repeat(64) };
    expect(gate(report).some((line) => line.startsWith('Unlisted lazy WebAssembly asset assets/mystery-12345678.wasm'))).toBe(true);
  });

  it('fails a listed digest emitted under another stem', () => {
    const report = { files: { ...liteRtFiles(), 'assets/other-12345678.wasm': { ...filtersSize } } };
    const errors = gate(report);
    expect(errors.some((line) => line.startsWith('Unlisted lazy WebAssembly asset assets/other-12345678.wasm'))).toBe(true);
    expect(errors.some((line) => line.startsWith('Listed lazy WebAssembly module filters'))).toBe(true);
  });

  it('fails a module over its own budget and over the per-module ceiling', () => {
    const tight = [{ ...FILTERS, rawBudgetBytes: 40 * KB, gzipBudgetBytes: 10 * KB }];
    const errors = gate(mainBuild(), tight);
    expect(errors.filter((line) => line.includes('raw, over its 40.00 kB budget'))).toHaveLength(1);
    expect(errors.filter((line) => line.includes('gzip, over its 10.00 kB budget'))).toHaveLength(1);
    const loose = [{ ...FILTERS, rawBudgetBytes: 10 * 1024 * KB, gzipBudgetBytes: 10 * 1024 * KB }];
    const big = { files: { ...liteRtFiles(), 'assets/filters-BvgGWjci.wasm': { ...filtersSize, rawBytes: LAZY_WASM_MODULE_MAX_RAW_BYTES + 1 } } };
    expect(gate(big, loose).some((line) => line.includes('raw, over its 512.00 kB budget'))).toBe(true);
  });

  it('fails the shared cap over all feature modules together', () => {
    const modules = [0, 1, 2].map((index) => ({
      feature: `f${index.toString()}`, sourcePath: `native/f${index.toString()}-wasm/f${index.toString()}.wasm`,
      sha256: index.toString().repeat(64), rawBudgetBytes: 512 * KB, gzipBudgetBytes: 192 * KB,
    }));
    const underRaw = Math.floor(LAZY_WASM_TOTAL_RAW_BUDGET_BYTES / 3);
    const underGzip = Math.floor(LAZY_WASM_TOTAL_GZIP_BUDGET_BYTES / 3);
    const report = { files: { ...liteRtFiles(), ...Object.fromEntries(modules.map((module, index) => [
      `assets/f${index.toString()}-12345678.wasm`, { rawBytes: underRaw, gzipBytes: underGzip, sha256: module.sha256 },
    ])) } };
    const errors = gate(report, modules);
    const kbText = (bytes: number) => `${(bytes / 1000).toFixed(2)} kB`;
    const rawPer = Math.ceil((LAZY_WASM_TOTAL_RAW_BUDGET_BYTES + 1) / 3), gzipPer = Math.ceil((LAZY_WASM_TOTAL_GZIP_BUDGET_BYTES + 1) / 3);
    const over = { files: { ...liteRtFiles(), ...Object.fromEntries(modules.map((module, index) => [
      `assets/f${index.toString()}-12345678.wasm`, { rawBytes: rawPer, gzipBytes: gzipPer, sha256: module.sha256 },
    ])) } };
    const overModules = modules.map((module) => ({ ...module, rawBudgetBytes: rawPer, gzipBudgetBytes: gzipPer }));
    const overErrors = evaluateLazyWasmModules(over, overModules, quiet);
    expect(overErrors).toContain(`Lazy WebAssembly modules total ${kbText(rawPer * 3)} raw, over the shared ${kbText(LAZY_WASM_TOTAL_RAW_BUDGET_BYTES)} budget.`);
    expect(overErrors).toContain(`Lazy WebAssembly modules total ${kbText(gzipPer * 3)} gzip, over the shared ${kbText(LAZY_WASM_TOTAL_GZIP_BUDGET_BYTES)} budget.`);
    expect(errors.some((line) => line.includes('over the shared'))).toBe(false);
  });

  it('fails a listed module missing from dist', () => {
    const report = { files: liteRtFiles() };
    expect(gate(report)).toContain(
      `Listed lazy WebAssembly module filters (native/filters-wasm/filters.wasm, SHA-256 ${FILTERS.sha256}) is missing from dist.`,
    );
  });

  it('fails a module named by a boot chunk or preloaded by index.html', () => {
    const boot = { ...quiet, bootTexts: { ...quiet.bootTexts, 'assets/index-AAAAAAAA.js': 'new URL("filters-BvgGWjci.wasm")' } };
    expect(gate(mainBuild(), LAZY_WASM_MODULES, boot).filter((line) => line.includes('is referenced from assets/index-AAAAAAAA.js'))).toHaveLength(1);
    const preload = { ...quiet, bootTexts: { 'index.html': '<link rel="preload" href="/assets/filters-BvgGWjci.wasm">' } };
    expect(gate(mainBuild(), LAZY_WASM_MODULES, preload).some((line) => line.includes('is referenced from index.html'))).toBe(true);
  });

  it('fails a module over 64 kB gzip in the install precache', () => {
    const module = { ...FILTERS, rawBudgetBytes: 512 * KB, gzipBudgetBytes: 192 * KB };
    const report = { files: { ...liteRtFiles(), 'assets/filters-BvgGWjci.wasm': { ...filtersSize, gzipBytes: 65 * KB } } };
    const context = { ...quiet, precacheUrls: ['./assets/filters-BvgGWjci.wasm'] };
    expect(gate(report, [module], context).some((line) => line.includes('in the install precache'))).toBe(true);
    expect(gate(report, [module], { ...context, precacheUrls: null })).toEqual([]);
  });

  it('keeps main\'s verdicts for LiteRT and raw-wasm, and lazy cells never touch the LiteRT totals', () => {
    expect(gate({ files: liteRtFiles() }, [])).toEqual([]);
    const rawDecoder = { files: { ...liteRtFiles(), 'raw-wasm/raw_decoder.wasm': { rawBytes: 10, gzipBytes: 5, sha256: 'b'.repeat(64) } } };
    const rawErrors = evaluateWasmBudget(rawDecoder, budget(LAZY_WASM_MODULES));
    expect(rawErrors).toEqual(evaluateWasmBudget(rawDecoder, budget()));
    expect(rawErrors.some((line) => line.startsWith('Unapproved WebAssembly artifact raw-wasm/raw_decoder.wasm'))).toBe(true);
    expect(rawErrors.some((line) => line.startsWith('RAW decoder WebAssembly is'))).toBe(true);
    const tamperedLiteRt = liteRtFiles();
    tamperedLiteRt['litert-wasm/litert_wasm_internal.wasm'] = { ...LITERT_SIZE, sha256: 'c'.repeat(64) };
    expect(gate({ files: tamperedLiteRt }, [])).toEqual(evaluateWasmBudget({ files: tamperedLiteRt }, budget()));
    // The LiteRT total sits just under its fence, however many LiteRT builds are approved; the lazy copies must not
    // push it over.
    const nearFence = liteRtFiles();
    const liteRtCount = Object.keys(nearFence).length;
    for (const size of Object.values(nearFence)) size.rawBytes = Math.floor(TOTAL_WASM_RAW_BUDGET_BYTES / liteRtCount) - 1_000;
    const withLazy = { files: { ...nearFence, 'assets/filters-BvgGWjci.wasm': { ...filtersSize }, 'worker-lazy/filters-BvgGWjci.wasm': { ...filtersSize } } };
    expect(evaluateWasmBudget(withLazy, budget(LAZY_WASM_MODULES))).toEqual([]);
  });

  it('admits only the HEIC and camera RAW decoders as reviewed codecs, over the module ceilings and outside the shared cap', () => {
    expect(LAZY_WASM_MODULES.filter((module) => module.reviewedCodec).map((module) => module.feature)).toEqual(['heic-decode', 'raw-decode']);
    for (const size of [heicSize, rawSize]) expect(size.rawBytes).toBeGreaterThan(LAZY_WASM_MODULE_MAX_RAW_BYTES);
    const unnamed = LAZY_WASM_MODULES.map(({ reviewedCodec: _reviewedCodec, ...module }) => module);
    const errors = gate(mainBuild(), unnamed);
    expect(errors.some((line) => line.includes('heic-decode') && line.includes('raw, over its 512.00 kB budget'))).toBe(true);
    expect(errors.some((line) => line.includes('over the shared') && line.includes('raw'))).toBe(true);
  });

  it('holds the HEIC decoder to its own budget, one copy, first use only', () => {
    const path = 'heic-lazy/libheif-BfiPCEgt.wasm';
    const grown = mainBuild();
    grown.files[path] = { ...heicSize, gzipBytes: HEIC.gzipBudgetBytes + 1 };
    expect(gate(grown).some((line) => line.includes('heic-decode') && line.includes('gzip, over its 500.00 kB budget'))).toBe(true);
    const twice = mainBuild();
    twice.files['worker-lazy/libheif-BfiPCEgt.wasm'] = { ...heicSize };
    expect(gate(twice)).toEqual([expect.stringContaining('heic-decode is emitted more than once (worker-lazy/libheif-BfiPCEgt.wasm)')]);
    expect(gate(mainBuild(), LAZY_WASM_MODULES, { ...quiet, precacheUrls: [`./${path}`] }))
      .toEqual([expect.stringContaining('in the install precache')]);
    const upgraded = mainBuild();
    upgraded.files[path] = { ...heicSize, sha256: 'e'.repeat(64) };
    expect(gate(upgraded).some((line) => line.includes('review the new package version under ADR 0011'))).toBe(true);
  });

  it('pins the installed libheif binary', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const bytes = readFileSync(new URL(`../${HEIC.sourcePath}`, import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(HEIC.sha256);
    expect(bytes.length).toBe(heicSize.rawBytes);
  });

  it('pins the committed camera RAW binary to its loader, inside its own budget, fetched on first use only', async () => {
    const { RAW_WASM_SHA256 } = await import('@/lib/image/rawImageDecode');
    const { createHash } = await import('node:crypto');
    const bytes = readFileSync(new URL(`../${RAW.sourcePath}`, import.meta.url));
    expect([createHash('sha256').update(bytes).digest('hex'), RAW_WASM_SHA256]).toEqual([RAW.sha256, RAW.sha256]);
    expect(bytes.byteLength).toBeLessThanOrEqual(RAW.rawBudgetBytes);
    expect(measureGzipBytes(bytes)).toBeLessThanOrEqual(RAW.gzipBudgetBytes);
    const emitted = sharedLazyWasmFileName(RAW.sourcePath, resolve(import.meta.dirname, '..'));
    expect(buildPrecacheManifest([emitted])).not.toContain(emitted);
    expect(offlineTier(emitted)).toBe('online-once');
  });

  it('pins the committed filters binary', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const bytes = readFileSync(new URL('../native/filters-wasm/filters.wasm', import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(FILTERS.sha256);
  });

  it('pins the committed heal binary', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const bytes = readFileSync(new URL('../native/heal-wasm/heal.wasm', import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(HEAL.sha256);
    expect(bytes.length).toBe(healSize.rawBytes);
  });

  it('pins the committed fill binary', async () => {
    const { createHash } = await import('node:crypto');
    const bytes = readFileSync(new URL('../native/fill-wasm/fill.wasm', import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(FILL.sha256);
    expect(bytes.length).toBe(fillSize.rawBytes);
  });

  it('pins the committed filters2 binary to the loader\'s digest', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const { FILTERS2_WASM_SHA256 } = await import('@/lib/pixelOps/filters2Wasm');
    const bytes = readFileSync(new URL('../native/filters2-wasm/filters2.wasm', import.meta.url));
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(digest).toBe(FILTERS2.sha256);
    expect(FILTERS2_WASM_SHA256).toBe(FILTERS2.sha256);
  });

  it('keeps the real committed modules, emitted once each, inside the lowered shared lazy-WASM raw and gzip caps', () => {
    const files: WasmReport['files'] = { ...liteRtFiles() };
    let rawTotal = 0;
    let gzipTotal = 0;
    for (const module of LAZY_WASM_MODULES.filter((entry) => !entry.reviewedCodec)) {
      const bytes = readFileSync(new URL(`../${module.sourcePath}`, import.meta.url));
      const size = { rawBytes: bytes.byteLength, gzipBytes: measureGzipBytes(bytes), sha256: module.sha256 };
      rawTotal += size.rawBytes;
      gzipTotal += size.gzipBytes;
      const spec = SHARED_LAZY_WASM_SPECS.find((entry) => entry.sourcePath === module.sourcePath);
      expect(spec, module.sourcePath).toBeDefined();
      const stem = module.sourcePath.split('/').pop()!.replace(/\.wasm$/u, '');
      files[`${spec!.outputRoot}/${stem}-AAAAAAAA.wasm`] = { ...size };
    }
    files['heic-lazy/libheif-BfiPCEgt.wasm'] = { ...heicSize };
    files['heic-lazy/raw_decoder-AAAAAAAA.wasm'] = { ...rawSize };
    expect(evaluateLazyWasmModules({ files }, LAZY_WASM_MODULES, quiet)).toEqual([]);
    // Lowered shared caps stay within ~10% headroom above the measured single-copy total, so duplicating them fails.
    expect(LAZY_WASM_TOTAL_RAW_BUDGET_BYTES).toBeGreaterThanOrEqual(rawTotal);
    expect(LAZY_WASM_TOTAL_GZIP_BUDGET_BYTES).toBeGreaterThanOrEqual(gzipTotal);
    expect(LAZY_WASM_TOTAL_RAW_BUDGET_BYTES).toBeLessThanOrEqual(Math.ceil((rawTotal * 1.11) / KB) * KB);
    expect(LAZY_WASM_TOTAL_GZIP_BUDGET_BYTES).toBeLessThanOrEqual(Math.ceil((gzipTotal * 1.11) / KB) * KB);
  });

  it('pins the committed JPEG export binary to the CLI loader\'s and the browser loader\'s digest', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const { JPEG_WASM_SHA256: cli } = await import('./marketplaceBatch/jpegWasmEncoder');
    const { JPEG_WASM_SHA256: browser } = await import('@/lib/export/jpegWasmEncode');
    const bytes = readFileSync(new URL('../native/jpeg-wasm/jpeg_encoder.wasm', import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(JPEG.sha256);
    expect([cli, browser]).toEqual([JPEG.sha256, JPEG.sha256]);
  });

  it('keeps the real committed PNG export binary inside its own gzip and raw budgets (measured, not hardcoded)', async () => {
    const { readFileSync } = await import('node:fs');
    const bytes = readFileSync(new URL('../native/png-wasm/png_encoder.wasm', import.meta.url));
    const real = { rawBytes: bytes.byteLength, gzipBytes: measureGzipBytes(bytes), sha256: PNG.sha256 };
    expect(real.gzipBytes).toBeLessThanOrEqual(PNG.gzipBudgetBytes);
    expect(real.rawBytes).toBeLessThanOrEqual(PNG.rawBudgetBytes);
    const report = { files: { ...liteRtFiles(), 'assets/png_encoder-Cd4Fg_h1.wasm': { ...real } } };
    expect(evaluateLazyWasmModules(report, [PNG], quiet).filter((error) => error.includes('png-export'))).toEqual([]);
  });

  it('pins the committed PNG export binary to the CLI loader\'s and the browser loader\'s digest', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const { PNG_WASM_SHA256: cli } = await import('./catalogue/pngWasmEncoder');
    const { PNG_WASM_SHA256: browser } = await import('@/lib/export/pngWasmEncode');
    const bytes = readFileSync(new URL('../native/png-wasm/png_encoder.wasm', import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(PNG.sha256);
    expect([cli, browser]).toEqual([PNG.sha256, PNG.sha256]);
  });

  it('pins the committed ICC transform binary to the browser loader\'s digest and keeps it out of install precache', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const { ICC_TRANSFORM_WASM_SHA256: browser } = await import('@/lib/image/iccTransformWasm');
    const bytes = readFileSync(new URL('../native/colour-wasm/icc_transform.wasm', import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(ICC.sha256);
    expect(browser).toBe(ICC.sha256);
    expect(gate(mainBuild(), LAZY_WASM_MODULES, { ...quiet, precacheUrls: ['./heic-lazy/icc_transform-12345678.wasm'] }))
      .toEqual([expect.stringContaining('in the install precache')]);
  });

  it('pins the installed MozJPEG encoder binary to the loader\'s digest and budget', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const { MOZJPEG_WASM_SHA256, MOZJPEG_WASM_BYTES } = await import('@/lib/export/mozjpegEncode');
    const bytes = readFileSync(new URL(`../${MOZJPEG.sourcePath}`, import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(MOZJPEG.sha256);
    expect(MOZJPEG_WASM_SHA256).toBe(MOZJPEG.sha256);
    expect(bytes.byteLength).toBe(MOZJPEG_WASM_BYTES);
    expect(bytes.byteLength).toBeLessThanOrEqual(MOZJPEG.rawBudgetBytes);
    expect(measureGzipBytes(bytes)).toBeLessThanOrEqual(MOZJPEG.gzipBudgetBytes);
  });
});

function callPluginHook(plugin: Plugin, hook: 'buildStart' | 'transform' | 'generateBundle', ctx: unknown, ...args: unknown[]): unknown {
  const fn = plugin[hook] as unknown as (this: unknown, ...rest: unknown[]) => unknown;
  return fn.call(ctx, ...args);
}

describe('shared lazy WASM single-emission Vite plugins (pf-wasmdedupe)', () => {
  const root = resolve(import.meta.dirname, '..');
  const loaders = [
    { sourcePath: 'native/filters-wasm/filters.wasm', loaderPath: ['src', 'lib', 'pixelOps', 'filtersWasm.ts'] },
    { sourcePath: 'native/filters2-wasm/filters2.wasm', loaderPath: ['src', 'lib', 'pixelOps', 'filters2Wasm.ts'] },
    { sourcePath: 'native/jpeg-wasm/jpeg_encoder.wasm', loaderPath: ['src', 'lib', 'export', 'jpegWasmEncode.ts'] },
    { sourcePath: 'native/heal-wasm/heal.wasm', loaderPath: ['src', 'lib', 'pixelOps', 'healWasm.ts'] },
    { sourcePath: 'native/fill-wasm/fill.wasm', loaderPath: ['src', 'lib', 'fill', 'textureFillWasm.ts'] },
    { sourcePath: 'native/png-wasm/png_encoder.wasm', loaderPath: ['src', 'lib', 'export', 'pngWasmEncode.ts'] },
    { sourcePath: 'native/colour-wasm/icc_transform.wasm', loaderPath: ['src', 'lib', 'image', 'iccTransformWasm.ts'] },
    { sourcePath: 'node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm', loaderPath: ['src', 'lib', 'export', 'mozjpegEncode.ts'] },
    { sourcePath: 'node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm', loaderPath: ['src', 'lib', 'export', 'webpEncode.ts'] },
    { sourcePath: 'native/raw-wasm/raw_decoder.wasm', loaderPath: ['src', 'lib', 'image', 'rawImageDecode.ts'] },
  ] as const;

  it('registers every LAZY_WASM_MODULES entry but libheif, which has its own plugin, in SHARED_LAZY_WASM_SPECS and keeps >64 kB gzip modules out of precache', () => {
    const shared = LAZY_WASM_MODULES.filter((entry) => entry.feature !== 'heic-decode').map((entry) => entry.sourcePath).sort();
    const registered = SHARED_LAZY_WASM_SPECS.map((entry) => entry.sourcePath).sort();
    expect(registered).toEqual(shared);

    for (const spec of SHARED_LAZY_WASM_SPECS) {
      const emitted = sharedLazyWasmFileName(spec.sourcePath, root);
      expect(lazyWasmAssetStem(emitted)).toBe(spec.sourcePath.split('/').pop()!.replace(/\.wasm$/u, ''));
      const gzipBytes = measureGzipBytes(readFileSync(resolve(root, spec.sourcePath)));
      const precached = JSON.parse(buildPrecacheManifest([emitted])) as string[];
      if (gzipBytes > LAZY_WASM_PRECACHE_MAX_GZIP_BYTES) {
        expect(precached, spec.sourcePath).not.toContain(`./${emitted}`);
      }
    }
  });

  it('emits each loader binary once in the page pass and points workers at the exact same URL without emitting', () => {
    const state = createSharedLazyWasmBuildState();
    const pagePlugin = sharedLazyWasmPagePlugin(root, state);
    const workerPlugin = sharedLazyWasmWorkerPlugin(root, state);
    const pageEmitted: { fileName: string; source: Uint8Array }[] = [];
    const workerEmitted: unknown[] = [];
    const pageCtx = {
      addWatchFile: () => undefined,
      emitFile: (asset: { fileName: string; source: Uint8Array }) => {
        pageEmitted.push(asset);
        return `ref_${pageEmitted.length.toString()}`;
      },
      error: (msg: string): never => { throw new Error(msg); },
    };
    const workerCtx = {
      emitFile: (asset: unknown) => {
        workerEmitted.push(asset);
        return 'bad';
      },
      error: (msg: string): never => { throw new Error(msg); },
    };

    callPluginHook(pagePlugin, 'buildStart', pageCtx);

    for (const { sourcePath, loaderPath } of loaders) {
      const absLoader = resolve(root, ...loaderPath);
      const source = readFileSync(absLoader, 'utf8');
      const expectedFile = sharedLazyWasmFileName(sourcePath, root);

      const pageOut = callPluginHook(pagePlugin, 'transform', pageCtx, source, absLoader) as { code: string } | null;
      expect(pageOut, sourcePath).not.toBeNull();
      expect(pageOut!.code).toMatch(/new URL\(import\.meta\.ROLLUP_FILE_URL_ref_\d+, import\.meta\.url\)/);
      expect(pageOut!.code).not.toMatch(/new\s+URL\(\s*['"][^'"]+\.wasm['"]\s*,\s*import\.meta\.url\s*\)/);

      const workerOut = callPluginHook(workerPlugin, 'transform', workerCtx, source, absLoader) as { code: string } | null;
      expect(workerOut, sourcePath).not.toBeNull();
      expect(workerOut!.code).toContain(`new URL("../${expectedFile}", self.location.href)`);
      expect(workerOut!.code).not.toMatch(/new\s+URL\(\s*['"][^'"]+\.wasm['"]\s*,\s*import\.meta\.url\s*\)/);

      // Verify identical runtime URL resolution for root and subpath deploys across page and worker roots.
      for (const base of ['https://example.com/', 'https://user.github.io/gimpshop-web/']) {
        const pageResolved = new URL(`../${expectedFile}`, `${base}assets/chunk-12345678.js`).href;
        const workerResolved = new URL(`../${expectedFile}`, `${base}worker-lazy/filter.worker-12345678.js`).href;
        const agentWorkerResolved = new URL(`../${expectedFile}`, `${base}agent-lazy/prep.worker-12345678.js`).href;
        expect(workerResolved).toBe(pageResolved);
        expect(agentWorkerResolved).toBe(pageResolved);
      }
    }

    expect(pageEmitted.map((asset) => asset.fileName)).toEqual(loaders.map((item) => sharedLazyWasmFileName(item.sourcePath, root)));
    expect(workerEmitted).toEqual([]);

    // Leaves libheif.wasm untouched so libheifGluePlugin/libheifFromPageChunk keep owning it.
    const libheifLoader = resolve(root, 'src', 'lib', 'image', 'libheifWasm.ts');
    const libheifSource = readFileSync(libheifLoader, 'utf8');
    expect(callPluginHook(pagePlugin, 'transform', pageCtx, libheifSource, libheifLoader)).toBeNull();

    // Re-transforming a loader in the same build reuses the single emitted asset ref instead of emitting twice.
    const filtersLoader = resolve(root, 'src', 'lib', 'pixelOps', 'filtersWasm.ts');
    const filtersSource = readFileSync(filtersLoader, 'utf8');
    const secondPageOut = callPluginHook(pagePlugin, 'transform', pageCtx, filtersSource, filtersLoader) as { code: string } | null;
    expect(secondPageOut!.code).toContain('import.meta.ROLLUP_FILE_URL_ref_1');
    expect(pageEmitted).toHaveLength(loaders.length);

    // Transforming mozjpeg_enc.js reuses the single emitted mozjpeg_enc.wasm asset and strips the IIFE-hostile import.meta.url assignment.
    const mozGlue = resolve(root, 'node_modules', '@jsquash', 'jpeg', 'codec', 'enc', 'mozjpeg_enc.js');
    const mozGlueSource = readFileSync(mozGlue, 'utf8');
    const mozGluePage = callPluginHook(pagePlugin, 'transform', pageCtx, mozGlueSource, mozGlue) as { code: string } | null;
    const mozGlueWorker = callPluginHook(workerPlugin, 'transform', workerCtx, mozGlueSource, mozGlue) as { code: string } | null;
    expect(mozGluePage).not.toBeNull();
    expect(mozGlueWorker).not.toBeNull();
    expect(mozGluePage!.code).not.toContain('import.meta.url="https://localhost"');
    expect(mozGlueWorker!.code).not.toContain('import.meta.url="https://localhost"');
    expect(mozGlueWorker!.code).toContain(`new URL("../${sharedLazyWasmFileName('node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm', root)}", self.location.href)`);
    expect(pageEmitted).toHaveLength(loaders.length);
    expect(workerEmitted).toEqual([]);

    // Ignores modules outside src/ and non-.wasm new URL(...) expressions.
    expect(callPluginHook(pagePlugin, 'transform', pageCtx, filtersSource, resolve(root, 'scripts', 'foo.ts'))).toBeNull();
    expect(callPluginHook(workerPlugin, 'transform', workerCtx, 'new URL("./a.png", import.meta.url)', filtersLoader)).toBeNull();
  });

  it('emits a worker-only lazy WASM binary in the page pass generateBundle and rejects worker .wasm or wrong depth', () => {
    const state = createSharedLazyWasmBuildState();
    const pagePlugin = sharedLazyWasmPagePlugin(root, state);
    const workerPlugin = sharedLazyWasmWorkerPlugin(root, state);
    const pageEmitted: { fileName: string; source: Uint8Array }[] = [];
    const pageCtx = {
      addWatchFile: () => undefined,
      emitFile: (asset: { fileName: string; source: Uint8Array }) => {
        pageEmitted.push(asset);
        return `ref_${pageEmitted.length.toString()}`;
      },
      error: (msg: string): never => { throw new Error(msg); },
    };
    const workerCtx = {
      error: (msg: string): never => { throw new Error(msg); },
    };

    callPluginHook(pagePlugin, 'buildStart', pageCtx);
    const healLoader = resolve(root, 'src', 'lib', 'pixelOps', 'healWasm.ts');
    const healSource = readFileSync(healLoader, 'utf8');
    // Only the worker pass sees healWasm.ts; the page pass never transforms it.
    callPluginHook(workerPlugin, 'transform', workerCtx, healSource, healLoader);
    expect(pageEmitted).toHaveLength(0);

    callPluginHook(pagePlugin, 'generateBundle', pageCtx, {}, {});
    expect(pageEmitted.map((asset) => asset.fileName)).toEqual([sharedLazyWasmFileName('native/heal-wasm/heal.wasm', root)]);

    // Worker pass generateBundle accepts a depth-1 worker with no .wasm assets, and rejects duplicates or wrong depth.
    expect(() => callPluginHook(workerPlugin, 'generateBundle', workerCtx, {}, {
      'worker-lazy/wholeLayerFilter.worker-12345678.js': { type: 'chunk', isEntry: true, fileName: 'worker-lazy/wholeLayerFilter.worker-12345678.js' },
    })).not.toThrow();
    expect(() => callPluginHook(workerPlugin, 'generateBundle', workerCtx, {}, {
      'worker-lazy/filters-12345678.wasm': { type: 'asset', fileName: 'worker-lazy/filters-12345678.wasm' },
    })).toThrow(/emitted duplicate WebAssembly asset/);
    expect(() => callPluginHook(workerPlugin, 'generateBundle', workerCtx, {}, {
      'worker-lazy/nested/bad.worker-12345678.js': { type: 'chunk', isEntry: true, fileName: 'worker-lazy/nested/bad.worker-12345678.js' },
    })).toThrow(/not one directory below the app root/);
  });
});
