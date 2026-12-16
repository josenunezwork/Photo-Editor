// ADR 0011 amendment (2026-12-11): per-feature lazy WASM modules in the bundle gate.
import { describe, expect, it } from 'vitest';
import {
  APPROVED_WASM_ARTIFACTS,
  evaluateLazyWasmModules,
  evaluateWasmBudget,
  LAZY_WASM_MODULES,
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
const jpegSize = { rawBytes: 52_889, gzipBytes: 19_700, sha256: JPEG.sha256 };
const healSize = { rawBytes: 30_137, gzipBytes: 11_282, sha256: HEAL.sha256 };
/**
 * main's browser build emits the filters module twice (main thread and filter worker), the filters2 module
 * once (main thread merge chunk), the ICC transform twice (on-demand heic-lazy/ and decode worker), the JPEG
 * export module once (the export encode worker), and the heal solver once (main thread). The HEIC decoder is
 * emitted once, for the page and workers together.
 */
const mainBuild = (): WasmReport => ({
  files: {
    ...liteRtFiles(),
    'assets/filters-BvgGWjci.wasm': { ...filtersSize },
    'worker-lazy/filters-BvgGWjci.wasm': { ...filtersSize },
    'assets/filters2-Cd4eFg_i.wasm': { ...filters2Size },
    'worker-lazy/jpeg_encoder-Ab3dEf_h.wasm': { ...jpegSize },
    'worker-lazy/png_encoder-Cd4Fg_h1.wasm': { ...pngSize },
    'assets/heal-HeAlHaSh.wasm': { ...healSize },
    'heic-lazy/libheif-BfiPCEgt.wasm': { ...heicSize },
    'heic-lazy/icc_transform-12345678.wasm': { ...iccSize },
    'worker-lazy/icc_transform-12345678.wasm': { ...iccSize },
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
  it('passes main\'s emitted filters module in both copies, and counts both as lazy (rule 12)', () => {
    const report = mainBuild();
    expect(Object.keys(matchLazyWasmModules(report, LAZY_WASM_MODULES).matched)).toEqual([
      'assets/filters-BvgGWjci.wasm',
      'worker-lazy/filters-BvgGWjci.wasm',
      'assets/filters2-Cd4eFg_i.wasm',
      'worker-lazy/jpeg_encoder-Ab3dEf_h.wasm',
      'worker-lazy/png_encoder-Cd4Fg_h1.wasm',
      'assets/heal-HeAlHaSh.wasm',
      'heic-lazy/libheif-BfiPCEgt.wasm',
      'heic-lazy/icc_transform-12345678.wasm',
      'worker-lazy/icc_transform-12345678.wasm',
    ]);
    expect(gate(report)).toEqual([]);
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
    expect(errors.filter((line) => line.includes('raw, over its 40.00 kB budget'))).toHaveLength(2);
    expect(errors.filter((line) => line.includes('gzip, over its 10.00 kB budget'))).toHaveLength(2);
    const loose = [{ ...FILTERS, rawBudgetBytes: 10 * 1024 * KB, gzipBudgetBytes: 10 * 1024 * KB }];
    const big = { files: { ...liteRtFiles(), 'assets/filters-BvgGWjci.wasm': { ...filtersSize, rawBytes: LAZY_WASM_MODULE_MAX_RAW_BYTES + 1 } } };
    expect(gate(big, loose).some((line) => line.includes('raw, over its 512.00 kB budget'))).toBe(true);
  });

  it('fails the shared cap over all feature modules together', () => {
    const modules = [0, 1, 2].map((index) => ({
      feature: `f${index.toString()}`, sourcePath: `native/f${index.toString()}-wasm/f${index.toString()}.wasm`,
      sha256: index.toString().repeat(64), rawBudgetBytes: 512 * KB, gzipBudgetBytes: 192 * KB,
    }));
    const report = { files: { ...liteRtFiles(), ...Object.fromEntries(modules.map((module, index) => [
      `assets/f${index.toString()}-12345678.wasm`, { rawBytes: 400 * KB, gzipBytes: 150 * KB, sha256: module.sha256 },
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
    expect(gate(mainBuild(), LAZY_WASM_MODULES, boot).filter((line) => line.includes('is referenced from assets/index-AAAAAAAA.js'))).toHaveLength(2);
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
    // The LiteRT total sits just under its fence; the lazy copies must not push it over.
    const nearFence = liteRtFiles();
    for (const size of Object.values(nearFence)) size.rawBytes = Math.floor(TOTAL_WASM_RAW_BUDGET_BYTES / 2) - 1_000;
    const withLazy = { files: { ...nearFence, 'assets/filters-BvgGWjci.wasm': { ...filtersSize }, 'worker-lazy/filters-BvgGWjci.wasm': { ...filtersSize } } };
    expect(evaluateWasmBudget(withLazy, budget(LAZY_WASM_MODULES))).toEqual([]);
  });

  it('admits the HEIC decoder alone as a reviewed codec, over the module ceilings and outside the shared cap', () => {
    expect(LAZY_WASM_MODULES.filter((module) => module.reviewedCodec).map((module) => module.feature)).toEqual(['heic-decode']);
    expect(heicSize.rawBytes).toBeGreaterThan(LAZY_WASM_MODULE_MAX_RAW_BYTES);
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

  it('pins the committed filters2 binary to the loader\'s digest', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const { FILTERS2_WASM_SHA256 } = await import('@/lib/pixelOps/filters2Wasm');
    const bytes = readFileSync(new URL('../native/filters2-wasm/filters2.wasm', import.meta.url));
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(digest).toBe(FILTERS2.sha256);
    expect(FILTERS2_WASM_SHA256).toBe(FILTERS2.sha256);
  });

  it('keeps the real committed modules, emitted as page and worker copies, inside the shared lazy-WASM raw and gzip caps', async () => {
    const { readFileSync } = await import('node:fs');
    const files: WasmReport['files'] = { ...liteRtFiles() };
    for (const module of LAZY_WASM_MODULES.filter((entry) => !entry.reviewedCodec)) {
      const bytes = readFileSync(new URL(`../${module.sourcePath}`, import.meta.url));
      const size = { rawBytes: bytes.byteLength, gzipBytes: measureGzipBytes(bytes), sha256: module.sha256 };
      const stem = module.sourcePath.split('/').pop()!.replace(/\.wasm$/u, '');
      files[`assets/${stem}-AAAAAAAA.wasm`] = { ...size };
      files[`worker-lazy/${stem}-AAAAAAAA.wasm`] = { ...size };
    }
    const heic = LAZY_WASM_MODULES.find((entry) => entry.reviewedCodec)!;
    files['heic-lazy/libheif-BfiPCEgt.wasm'] = { ...heicSize, sha256: heic.sha256 };
    const errors = evaluateLazyWasmModules({ files }, LAZY_WASM_MODULES, quiet);
    expect(errors.filter((line) => line.includes('shared'))).toEqual([]);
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
    const report = { files: { ...liteRtFiles(), 'assets/png_encoder-Cd4Fg_h1.wasm': { ...real }, 'worker-lazy/png_encoder-Cd4Fg_h1.wasm': { ...real } } };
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
});
