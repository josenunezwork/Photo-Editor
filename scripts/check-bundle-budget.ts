import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import { MANUAL_CHUNK_SOURCE_PINS } from '../vite.config';
import {
  WORKER_OUTPUT_FILE_KINDS,
  workerOutputFileName,
  type WorkerOutputFileKind,
} from './chunk-policy';
import { evaluateRemoteModelArtifacts } from './remote-model-artifacts';
import { checkStampedServiceWorker, isInstallPrecachedImageDecodeAssetPath } from './sw-build';
import { HEAD_SCRIPTS, offlineDecisionErrors } from './offline-plan';
import { evaluateOfflineDeadCode, findOfflineDeadCode, type OfflineDeadCode } from './offline-dead-code';
import { decodeVlqSegment } from './source-map-segments';
import { findRoundedBaselineDrift, parseRoundedBundleBaseline, roundBundleBaseline, type BundleGrowthTotals, type RoundedBundleBaseline } from './roundedBundleBaseline';
import {
  computeWorkerEvaluatedClosures,
  evaluateWorkerEvaluatedClosures,
  formatWorkerEvaluatedClosuresSummary,
  type WorkerEvaluatedClosureMetric,
} from './worker-closure-guard';
import { isRecord } from '@/lib/guards';
import { buildCspMetaValue, type CspBuildMode } from '@/lib/security/cspPolicy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Boundary Evaluator Imports              — Import markers and deferred evaluators compose the standalone artifact checks once.
//   2. Budget Rationale and Limits             — Experience-tied ceilings, per-change alarms, first-use caps, and approved WASM allowlists stay auditable together.
//   3. Source Pins and Forbidden Graphs        — Source-path pins and eager/boot exclusions define the expected bundle shape.
//   4. Chunk and Precache Routing              — Chunk-name fences, on-demand paths, roots, and extensions share install-cost policy.
//   5. Agent Artifact Fence                    — Reserved roots and forbidden literals keep provider credentials and companions unshipped.
//   6. Report Contracts and Policy Evaluation  — Bundle, WASM, precache, and first-use closure shapes feed their pure evaluators.
//   7. Sourcemap Attribution, Baselines and Allowances — VLQ span attribution, baseline schemas, allowance validation, and growth alarms evaluate per-change deltas.
//   8. JavaScript Bundle Evaluation            — Perceptual ceilings, per-chunk caps, closure limits, and source-shape checks produce one ordered diagnostic list.
//   9. Distribution Readers and CLI            — Dist scanners, git merge-base comparison, structured reports, and process exit share filesystem context.
// Search for "── N." to jump.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Boundary Evaluator Imports ─────────────────────────────────────────────

// This script is also directly runnable. Mark the imported evaluator so it
// does not execute its own CLI report while the central gate is composing it.
process.env.COMMAND_PALETTE_BOUNDARY_IMPORTED = '1';
const { evaluateCommandPaletteArtifact } = await import('./check-command-palette-boundary');
process.env.SEGMENTATION_BOUNDARY_IMPORTED = '1';
const { evaluateSegmentationLazyArtifact } = await import('./check-segmentation-lazy-boundary');

// ── 2. Budget Rationale and Limits ─────────────────────────────────────────────

// Experience-tied bundle guards over production builds (ADR 0162).
//
// Rather than five tight constant aggregate byte caps that tripped on single-digit
// kB changes without reflecting user-visible latency, this script guards what a
// person actually feels on a mid-range laptop (Profile (b): 4x CPU, 20 Mbps down /
// 5 Mbps up / 40 ms RTT, gzip level 6 with decimal kB = 1,000 B):
//   • Start-up (`entry` and `boot`): generous hard ceilings derived from sub-second
//     cold usable Project Hub, paired with per-change growth alarms against the
//     git merge base unless justified in `scripts/bundle-growth-allowances.json`.
//   • First-use chunks (`*-lazy/`): no aggregate cap. Each chunk is checked on its
//     own gzip size (soft warning and hard fail) and its unprecached static-import
//     closure (soft warning and hard fail backstop against chains of chunks).
//   • Install precache: generous storage (raw MB across all precached URLs) and
//     offline-ready JS transfer ceilings, paired with a per-change growth alarm.
//   • Structural, provenance, WASM, offline static-import, and source-shape fences:
//     unchanged and fail-closed; no growth allowance can ever waive them.
//
// Full measurement method, derivation, and baseline workflow:
// docs/adr/0162-experience-tied-bundle-guards.md.
const KB = 1000;
const MB = 1_000_000;

export const BUNDLE_BASELINE_PATH = 'scripts/bundle-baseline.json';
export const BUNDLE_GROWTH_ALLOWANCES_PATH = 'scripts/bundle-growth-allowances.json';
export const DEFAULT_SOURCE_DIFF_TOP_N = 15;
// Every gzip figure in this file comes from measureGzipBytes: pako 2.1.0, a
// pure-JS port of stock zlib, at level 6 (zlib's default), so one dist measures
// the same bytes on every Node. node:zlib differed by Node build (Node 24 ships
// Chromium's zlib 1.3.2.1 fork, Node 26 stock zlib 1.2.12: precache 2,500.05 vs
// 2,502.20 kB on one dist), so a branch could be green on one Node and red on
// the other. pako matches stock zlib byte for byte; fflate was 2-3% larger on
// JS text. Baselines record GZIP_MEASURER_ID in runtime.zlib; older pins hold a
// real zlib version string and still load.
export const GZIP_MEASURER_ID = 'pako-2.1.0/level-6';
export const gzipMeasureStats = { calls: 0 };
// pako comes from ag-psd's exact `"pako": "2.1.0"` dependency, resolved through
// ag-psd so hoisting cannot swap the version. Declaring it at the root would
// change package-lock.json, whose hash pins the qualified test runtime.
const requireFromAgPsd = createRequire(createRequire(import.meta.url).resolve('ag-psd/package.json'));
const pakoGzip = (requireFromAgPsd('pako') as {
  readonly gzip: (data: Uint8Array, options: { readonly level: number }) => Uint8Array;
}).gzip;

/** Gzip byte size of `bytes` at level 6, identical on every Node runtime. */
export function measureGzipBytes(bytes: Uint8Array): number {
  gzipMeasureStats.calls += 1;
  return pakoGzip(bytes, { level: 6 }).byteLength;
}

// Vite embeds `git rev-parse --short HEAD` (`__BUILD_SHA__`), which perturbs
// content-hash strings across chunks by ~1-15 B gzip per chunk (~120 B total)
// after a commit lands even with identical `src/`. Keep 0 B exact matching on
// the same revision and bound post-commit / cross-runtime hash entropy tightly.
export const BASELINE_PIN_REVISION_HASH_TOTAL_TOLERANCE_BYTES = 512;
export const BASELINE_PIN_REVISION_HASH_CHUNK_TOLERANCE_BYTES = 64;
export const BASELINE_PIN_CROSS_RUNTIME_TOTAL_TOLERANCE_BYTES = 1_024;
export const BASELINE_PIN_CROSS_RUNTIME_CHUNK_TOLERANCE_BYTES = 128;

// ADR 0162: hard ceiling for the entry chunk (`assets/index-*.js`).
// Measured basis: on Profile (b) (4x CPU, 20 Mbps / 40 ms RTT), entry evaluates at
// 13.86 ms / 100 kB gzip (39.58 ms for 285.63 kB standalone; combined wire+eval
// 53.86 ms / 100 kB gzip). 450 kB bounds synchronous entry evaluation to ~62.4 ms.
export const ENTRY_HARD_CEILING_GZIP_BYTES = 450 * KB;

// ADR 0162: hard ceiling for the boot-critical set (entry + index.html modulepreloads).
// Measured basis: target cold usable Project Hub <= 950 ms (FCP <= 850 ms) on
// Profile (b) (4x CPU, 20 Mbps / 40 ms RTT). Standalone boots at 765.3 ms Hub /
// 672.0 ms FCP for 653.15 kB gzip with a marginal slope of 50.71 ms / 100 kB gzip
// (40.00 ms wire + 10.71 ms V8 eval). The canvas left the start on 2026-12-28 (docs/adr/draft-u5-bootsplit.md);
// 655 kB is what was left, 644.58 kB, and 10 kB, so the room it made stays won.
export const BOOT_HARD_CEILING_GZIP_BYTES = 655 * KB;

// ADR 0162: hard ceiling for install-precached (`assets/`) JavaScript.
// Measured basis: target cold time-to-offline-ready <= 2.0 s median on Profile (b)
// (4x CPU, 20 Mbps / 40 ms RTT) and <= 8.5 s on slow 5 Mbps / 6x CPU. Standalone
// (1,546.97 kB gzip JS) completes offline install in 1.13 s on Profile (b) (238.7 ms
// desktop, 5.46 s slow) at ~460 ms / MB gzip (400 ms wire + ~60 ms Cache Storage);
// Measured again on 2026-12-23, that slope no longer holds: 2,497 kB misses the slow target and very likely the other.
// 2,680 kB is a decision, not a pass: the slower install is still unexplained (ADR 0162, amendment 2026-12-23, and
// ADR 2103). 2026-12-28: raised from 2,650 kB for the rest of the round (2,657.20 kB measured).
export const PRECACHE_JS_HARD_CEILING_GZIP_BYTES = 2_680 * KB;

// ADR 0162: hard storage ceiling across all URLs listed in `precache-manifest.json`
// (JS, HTML, CSS, images; skipped in hosted mode where no precache manifest ships).
// Measured basis: standalone precache is 5.50 MB raw across 142 URLs (5.61 MB Cache
// Storage); 10.0 MB raw caps offline browser storage with ~82% headroom.
export const PRECACHE_TOTAL_RAW_CEILING_BYTES = 10_000 * KB;

// ADR 0162: per-change growth alarm for entry JS vs git merge base (~5.4 ms on
// Profile (b) at 53.86 ms / 100 kB gzip). Catches accidental eager imports into
// shell/canvas modules unless covered by a single-base growth allowance.
export const ENTRY_ALARM_DELTA_GZIP_BYTES = 10 * KB;

// ADR 0162: per-change growth alarm for boot JS vs git merge base (~7.6 ms on
// Profile (b) at 50.71 ms / 100 kB gzip). Absorbs routine feature edits while
// failing unplanned boot regressions without a single-base growth allowance.
export const BOOT_ALARM_DELTA_GZIP_BYTES = 15 * KB;

// ADR 0162: per-change growth alarm for install-precached JS vs git merge base
// (~16 ms offline install transfer on Profile (b) at ~460 ms / MB gzip). Stops
// single-digit-kB churn while catching accidental precaching of first-use code.
export const PRECACHE_ALARM_DELTA_GZIP_BYTES = 35 * KB;

// ADR 0162: soft warning (exit 0) for any single first-use chunk's own gzip size
// (~76 ms isolated wire+eval on Profile (b) at 50.71 ms / 100 kB gzip). Flags
// growing monoliths early while leaving every ordinary lazy dialog silent.
export const FIRST_USE_CHUNK_WARN_GZIP_BYTES = 150 * KB;

// ADR 0162: hard fail (exit 1) for any single first-use chunk's own gzip size.
// Measured basis: target <= 400 ms Doherty interactive threshold on Profile (b)
// (4x CPU, 20 Mbps / 40 ms RTT, 50.71 ms / 100 kB gzip). Ask (`agent-run`,
// 352.34 kB standalone / 364.99 kB agentic) opens cold in 104.9 ms desktop and
// 370.1 ms Profile (b). Owner decision 2026-12-17 raised the ceiling 425 -> 500 kB
// (docs/adr/0293-draft-raise-the-first-use-bundle-ceilings.md): derived, not measured, first-open pause at
// 500 kB is 370.1 ms + (500 - 352.34) kB x 50.71 ms / 100 kB = ~445 ms, above the
// 400 ms reference.
export const FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES = 500 * KB;

// ADR 0162: soft warning (exit 0) for a first-use chunk's unprecached static-import
// closure in standalone and hosted builds (what one click downloads). Measured max
// standalone closure is 687.20 kB across 22 chunks (`agent-run` / `project-methods`).
export const FIRST_USE_CLOSURE_WARN_GZIP_BYTES = 750 * KB;

// ADR 0162: soft warning (exit 0) for a first-use chunk's unprecached static-import
// closure in the agentic build, which retains the optional image-engine UI
// (`agent-image-task`, ~362 kB) inside the shared static closure (~1,060 kB).
export const AGENTIC_FIRST_USE_CLOSURE_WARN_GZIP_BYTES = 1_150 * KB;

// ADR 0162: hard fail (exit 1) backstop for any first-use chunk's unprecached
// static-import closure in any build mode (derived ~890 ms wire+eval on Profile (b)
// at 50.71 ms / 100 kB gzip; owner decision 2026-12-17 raised it 1,500 -> 1,750 kB).
// 2026-12-27: 1,750 -> 1,830 kB. Every menu command that asks Ask's readers loads them whole, and they now read a wish
// said in many words and several sentences (1,811 kB measured; Make Photos Shop Ready is the largest).
// Prevents chains of chunks that each stay under the 500 kB per-chunk cap from
// creating multi-megabyte single-click downloads.
export const FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES = 1_830 * KB;
// WASM is measured separately from JavaScript so a binary cannot hide outside
// every gate. The current standalone baseline is the three LiteRT binaries this
// app can load: 28,147,949 bytes raw / 8,541,329 bytes gzip. A browser downloads
// one of them. The threaded one (docs/adr/0290-adr-draft-the-app-is-cross-origin-isolated-and-on-device.md) raised the fences
// by its own size, so the headroom is the same 398 kB / 173 kB as before it.
export const TOTAL_WASM_RAW_BUDGET_BYTES = 28_546 * KB;
export const TOTAL_WASM_GZIP_BUDGET_BYTES = 8_714 * KB;
// ADR 0011's LibRaw candidate was never distribution-cleared, so anything emitted
// under its raw-wasm/ root still fails closed. The decoder that ships is another
// one, listed in LAZY_WASM_MODULES as `raw-decode`.
export const RAW_WASM_RAW_BUDGET_BYTES = 0;
export const RAW_WASM_GZIP_BUDGET_BYTES = 0;
// Path + digest allowlist for every WASM binary the product is permitted to
// distribute today. Size budgets catch growth; this manifest catches a small,
// renamed, or path-unclassified binary that would otherwise fit beneath them.
// Update only with the licence/provenance review for that exact prebuilt file.
export const APPROVED_WASM_ARTIFACTS = {
  'litert-wasm/litert_wasm_compat_internal.wasm':
    '5255c8ad06eabdbd2522cdebf6b22fc10faf74625c23a49b9e072570cd1fa41c',
  'litert-wasm/litert_wasm_internal.wasm':
    '7280cf4471774867e385e6c3cd53e2b45e2975b80fea338fff4ef359b0865614',
  'litert-wasm/litert_wasm_threaded_internal.wasm':
    'b5e54eca10f043497edf9a02186332707cae260c550d7ea22b2cae55669596cf',
} as const satisfies Readonly<Record<string, string>>;

/**
 * ADR 0011 amendment (2026-12-11): per-feature lazy WASM modules. Each is a compute kernel with a JavaScript
 * reference path, fetched on the feature's first use, built outside `npm run build` from `native/<feature>-wasm/`
 * and pinned here by SHA-256 with its own byte budget. Vite emits it once as `<dir>/<stem>-<hash>.wasm` (shared
 * by the page build and separate worker builds via `sharedLazyWasmPagePlugin` / `sharedLazyWasmWorkerPlugin`), so
 * the gate matches by digest and refuses duplicate copies. Rebuilding a module means changing its entry in the
 * same commit.
 */
export interface LazyWasmModule {
  /** Feature name used in gate messages. */
  readonly feature: string;
  /** Repo-relative path of the committed binary; its file stem must start the emitted asset's name. */
  readonly sourcePath: string;
  readonly sha256: string;
  readonly rawBudgetBytes: number;
  readonly gzipBudgetBytes: number;
  /**
   * ADR 0011 amendment (2026-12-15): a photo codec with no JavaScript reference path, named in an ADR with its licence
   * and origin. Its own budget replaces the per-module ceilings and the shared cap, and it ships exactly once.
   */
  readonly reviewedCodec?: true;
}
/** Ceiling for any single feature module; an entry's own budget may be tighter, never looser. */
export const LAZY_WASM_MODULE_MAX_RAW_BYTES = 512 * KB;
export const LAZY_WASM_MODULE_MAX_GZIP_BYTES = 192 * KB;
/** Shared cap over every feature module together, separate from the LiteRT TOTAL_WASM_* fences. */
// Measured 2026-12-25 with the WebP encoder: 1,279.57 kB raw / 470.14 kB gzip across all nine non-reviewed modules
// (filters, filters2, JPEG export, heal, fill, PNG export, ICC transform, MozJPEG encode, WebP encode); the total rose
// by that encoder's own budget. Each module is emitted once and shared by the page and workers; lazy WASM is
// fetched only on first use, so this total does not affect startup and entry/boot budgets are untouched.
export const LAZY_WASM_TOTAL_RAW_BUDGET_BYTES = 1_342 * KB;
export const LAZY_WASM_TOTAL_GZIP_BUDGET_BYTES = 492 * KB;
/** A module at or under this gzip size may stay in the install precache (offline use); larger ones may not. */
export const LAZY_WASM_PRECACHE_MAX_GZIP_BYTES = 64 * KB;
export const LAZY_WASM_MODULES: readonly LazyWasmModule[] = [
  {
    // Median radius 1 and 2 (r=2 SIMD by pf-median), multi-scale retinex (rewritten by w-retinexfast), export
    // resize (w-wasmfilters), Non-Local Means denoise (w-nlmwasm), anisotropic Kuwahara oil paint (w-oilpaintwasm),
    // TV denoise and Perona-Malik anisotropic smooth (w-tvaniwasm), XDoG ink sketch and bilateral surface blur
    // (w-sketchblurwasm), SLIC superpixel mosaic (w-slicmatchwasm), one-pass-per-row anisotropic smooth
    // (w-anisof32), banded export resize (pf-wasmresize), Adaptive Equalize / CLAHE (pf-clahe), Catmull-Rom resample
    // and detail-transfer compositing (pf-detailxfer), harmonic SOR and exemplar patch SSD inpainting (pf-inpaint):
    // 149,522 B raw / 58,145 B gzip, under the 64 kB precache ceiling.
    feature: 'filters',
    sourcePath: 'native/filters-wasm/filters.wasm',
    sha256: '55ad01cd2abffb680db140aafdbec97b31e76e6087dce54daf295c9c635820bd',
    rawBudgetBytes: 168 * KB,
    gzipBudgetBytes: 64 * KB,
  },
  {
    // Image pyramid, focus stack, exposure fusion (pf-pyramid), Dark Channel Prior dehaze (pf-dehaze),
    // Canny Edges (pf-canny) and photo noise reduction (NLM + collaborative BM3D on heavy grain):
    // 125,320 B raw / 47,654 B gzip, under the 128 kB raw and 64 kB precache ceilings.
    feature: 'filters2',
    sourcePath: 'native/filters2-wasm/filters2.wasm',
    sha256: '865010658ee286d99ec3913def2c8c8bea477449c6724653d1e1e8ca19a7748f',
    rawBudgetBytes: 128 * KB,
    gzipBudgetBytes: 64 * KB,
  },
  {
    // JPEG export, the same binary the CLI exports use: native/jpeg-wasm/src/small.rs for the browser and
    // jpeg-encoder 0.7.1 for the CLI, 79647 B raw / ~30.0 kB gzip. Under the precache ceiling, so offline export keeps it.
    feature: 'jpeg-export',
    sourcePath: 'native/jpeg-wasm/jpeg_encoder.wasm',
    sha256: '604027375dc7514c5089276ff5828a1693595eb28055183b230d69a7680e54ed',
    rawBudgetBytes: 80 * KB,
    gzipBudgetBytes: 32 * KB,
  },
  {
    // Linear-light red-black multigrid healing membrane solver (pf-healwasm):
    // 30,137 B raw / 11,282 B gzip, under the precache ceiling.
    feature: 'heal',
    sourcePath: 'native/heal-wasm/heal.wasm',
    sha256: 'ded9b09c70f4a1f9d5f91eeb16f50a5a11aae03cb971bf68c8926c54c0fa8dcf',
    rawBudgetBytes: 64 * KB,
    gzipBudgetBytes: 32 * KB,
  },
  {
    // Content-Aware Fill's search, copy and seam loops, loaded by the fill's worker: 56,416 B raw / 22,981 B gzip,
    // under the precache ceiling, so an offline fill is as fast.
    feature: 'fill',
    sourcePath: 'native/fill-wasm/fill.wasm',
    sha256: '345e0034d9418b36c9fba164a7c5b1b98997de771d62ac6c7b45ba11c30c9391',
    rawBudgetBytes: 64 * KB,
    gzipBudgetBytes: 32 * KB,
  },
  {
    // PNG export and PNG Size Pack (pf-pngwasm), the same binary the CLI Method save uses: png crate + fdeflate,
    // ~98 KB raw / ~48.5 kB gzip (measured with measureGzipBytes). Under the precache ceiling, so offline export keeps it.
    feature: 'png-export',
    sourcePath: 'native/png-wasm/png_encoder.wasm',
    sha256: '6aa2d8e3ecf764b3b52959350525f983bf1a28f3578fc15e1c46c49fe3663705',
    rawBudgetBytes: 128 * KB,
    gzipBudgetBytes: 56 * KB,
  },
  {
    // libheif 1.23.5 (LGPL-3.0), unmodified from the `libheif-js` package: 1,463,506 B raw / ~484 kB gzip. Fetched when
    // the first HEIC opens. It was base64 inside a precached JavaScript file, where this gate could not see it.
    feature: 'heic-decode',
    sourcePath: 'node_modules/libheif-js/libheif-wasm/libheif.wasm',
    sha256: '184d3d20f8323877f13e9f5254f9c6a0ce272c9a3a2f823b0b2bcd2ee9f73f80',
    rawBudgetBytes: 1_500 * KB,
    gzipBudgetBytes: 500 * KB,
    reviewedCodec: true,
  },
  {
    // In-place HEIC ICC colour conversion (pf-iccwasm): moxcms (BSD-3-Clause OR Apache-2.0) without WebP/CMYK/LUT
    // codecs, built with +simd128 -C opt-level=z: 186,162 B raw / 84,455 B gzip. Emitted once in heic-lazy/ (shared
    // by page and workers; never install-precached, over the 64 kB gzip precache ceiling); offline fallback uses the
    // stand-in PNG + browser decode route.
    feature: 'icc-transform',
    sourcePath: 'native/colour-wasm/icc_transform.wasm',
    sha256: 'a98b9c2ff23d49ac541a13c7b7669302c85d6fcdf05dec318a101e5448c98bc0',
    rawBudgetBytes: 220 * KB,
    gzipBudgetBytes: 100 * KB,
  },
  {
    // Camera RAW (docs/adr/0323-camera-raw-opens-in-the-editor-dng-nef-arw.md): native/raw-wasm, this repo's DNG reader and develop step plus
    // rawloader 0.37.2 (LGPL-2.1, see its NOTICE), built from source here. 1,044,947 B raw / ~275 kB gzip, in heic-lazy/,
    // fetched when the first RAW opens and never before (`online-once` in offline-plan.ts).
    feature: 'raw-decode',
    sourcePath: 'native/raw-wasm/raw_decoder.wasm',
    sha256: '6839f9888b941b77dc84878d5ce9fdf0cd53bec650dd5720bc8e95ad9332b0b0',
    rawBudgetBytes: 1_100 * KB,
    gzipBudgetBytes: 290 * KB,
    reviewedCodec: true,
  },
  {
    // High-compression MozJPEG encoder (pf-mozjpeg): @jsquash/jpeg 1.6.0 (Apache-2.0 wrapper around MozJPEG,
    // BSD-3-Clause / IJG / zlib), unmodified from node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm.
    // 251,524 B raw / 58,953 B gzip, under the 64 kB precache ceiling; loaded only when high-compression JPEG
    // export is explicitly chosen, never in boot bytes.
    feature: 'mozjpeg-encode',
    sourcePath: 'node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm',
    sha256: '24d4177f1c4963e2058b107189249651c61fdef125570e79b1dfb63c8bb49326',
    rawBudgetBytes: 280 * KB,
    gzipBudgetBytes: 64 * KB,
  },
  {
    // Lossy WebP for a browser whose canvas cannot write it (Safari): libwebp (BSD-3-Clause) with SIMD, unmodified from
    // `@jsquash/webp` 1.5.0 (Apache-2.0). 345,584 B raw / ~126 kB gzip, in heic-lazy/, fetched when such a browser first
    // needs a WebP and by no other (`online-once` in offline-plan.ts).
    feature: 'webp-encode',
    sourcePath: 'node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm',
    sha256: '39c279269ec1163b987b6d69749458e3d5b03b9585f58b6ca5455b76b504a305',
    rawBudgetBytes: 360 * KB,
    gzipBudgetBytes: 132 * KB,
  },
];

/** Exact same-origin LiteRT distribution; extra loader variants fail closed. */
export const APPROVED_LITERT_RUNTIME_ARTIFACTS = {
  'litert-wasm/NOTICE.txt': '54302d7cc4d2e51b9a30e8bc6b14921a1ba02735a65c8cadfb09b15da70ecf3b',
  'litert-wasm/litert_wasm_compat_internal.js': 'e8c5f6cc6e559bcf543053e906b99756d0c025bfeff68c5af933764f571f7a55',
  'litert-wasm/litert_wasm_compat_internal.wasm': '5255c8ad06eabdbd2522cdebf6b22fc10faf74625c23a49b9e072570cd1fa41c',
  'litert-wasm/litert_wasm_internal.js': '4a2f5563316d8ee156605e54aa6e0be842eef3b849a766d8df346c960d7f3c98',
  'litert-wasm/litert_wasm_internal.wasm': '7280cf4471774867e385e6c3cd53e2b45e2975b80fea338fff4ef359b0865614',
  'litert-wasm/litert_wasm_threaded_internal.js': '231ed1bd2dcac328d9944e43f0f8776dce31ceb3602a0ca336b78661f87c5aba',
  'litert-wasm/litert_wasm_threaded_internal.wasm': 'b5e54eca10f043497edf9a02186332707cae260c550d7ea22b2cae55669596cf',
} as const satisfies Readonly<Record<string, string>>;
// NOT the whole of src/lib/automation: canvas pixel ops and the command
// manifest legitimately keep `agent/`, `core/`, `spatial/`, and the two small
// recipe plumbing files (`executionGate`, `editorCommands`) in entry — that is
// the shape Lane A shipped. The prefixes below are the graphs the lanes
// actually evicted.
// ── 3. Source Pins and Forbidden Graphs ───────────────────────────────────────

/**
 * Sources no emitted chunk may hold, lazy or not, scanned over every Rollup chunk. Empty since the task-success
 * benchmark, a test-and-harness-only tree, was deleted; list a new harness-only tree here.
 */
export const SHIPPED_FORBIDDEN_SOURCE_PREFIXES: readonly `src/${string}`[] = [];

export const ENTRY_FORBIDDEN_SOURCE_PREFIXES = [
  // IMP13 Lane A: LLM provider protocols load with the lazy AutomationRoot.
  'src/lib/automation/provider/',
  // IMP13 Lane A: procedure/project graphs live in the automation chunks.
  'src/lib/automation/procedure/',
  'src/lib/automation/project/',
  ...SHIPPED_FORBIDDEN_SOURCE_PREFIXES,
  // IMP13 Lane B: the 105 kB recipe catalog is menu-action data, fenced out of
  // the entry chunk and out of the whole boot set.
  //
  // What these prefixes do NOT do, stated because it is easy to read into them:
  // the catalog is not "loaded on demand inside MenuBar's callbacks", so a
  // visitor who never opens that menu still fetches it.
  // `assets/AutomationRoot-*.js` carries a top-level
  // `import{…}from"./recipe-catalog-*.js"` — a real static edge, not a callback
  // — and `AutomationRoot` is rendered unconditionally by the first render pass,
  // so the catalog's 20.08 kB gzip is startup-resident on every cold load,
  // through the one door a source prefix cannot watch. The prefixes below are
  // still load-bearing: they keep the catalog out of ENTRY and out of BOOT,
  // which is what a source prefix can do. Moving it off the cold load is a fix
  // at the mount site, not here. See STARTUP_RESIDENT_DYNAMIC_ROOTS.
  //
  // The catalog is fenced module by module rather than by one file-level prefix,
  // because it is thirteen modules named for what they hold and not the single
  // `recipes.ts` a file prefix could fence whole. Adding a module to the catalog
  // means adding it here too — deliberately: a new catalog module is exactly the
  // thing that should have to justify itself. Miss one and the catalog walks into
  // the entry chunk through the new name while this rule guards an orphan barrel.
  'src/lib/automation/recipe/recipes.',
  'src/lib/automation/recipe/agentCapabilities.',
  'src/lib/automation/recipe/agentCommandSchema.',
  'src/lib/automation/recipe/agentPlaybook.',
  'src/lib/automation/recipe/builtInRecipes.',
  'src/lib/automation/recipe/designerLoopTaskPacks.',
  'src/lib/automation/recipe/llmToolManifest.',
  'src/lib/automation/recipe/recipeMarkdown.',
  'src/lib/automation/recipe/recipeSchemas.',
  'src/lib/automation/recipe/recipeStats.',
  'src/lib/automation/recipe/recipeStorage.',
  'src/lib/automation/recipe/recipeTypes.',
  'src/lib/automation/recipe/recipeValidation.',
  'src/lib/automation/recipe/recipeVariables.',
  // IMP13 Lane B: the panel graph loads with the lazyEditorChrome barrel.
  'src/ui/panels/',
  // IMP16 Lane F: the photographic merges (Exposure Fusion / Focus Stacking) are
  // hundreds of lines of float-pyramid math behind two Layer-menu commands. They live
  // under src/lib, which CanvasView makes reachable from the eager entry path, so only
  // the `await import()` at the call site keeps them out of the hub cold boot. Without
  // a shape guard, one absent-minded static import silently undoes that for every user
  // who never runs a merge.
  'src/lib/pixelOps/exposureFusion.',
  'src/lib/pixelOps/focusStack.',
  'src/lib/pixelOps/imagePyramid.',
  // IMP17 Lane I: the EXIF capture-metadata parser rides the lazy bulkIngest chunk
  // (its only import site). The entry-reachable libraryDb.ts deliberately declares its
  // own string cap locally instead of importing this module — a static edge from
  // libraryDb would re-pin the parser into the entry chunk.
  'src/lib/library/captureMetadata.',
  // IMP19 Lane B (2026-08-07): the 16-bit deep-color TIFF codec (ADR 0017) is
  // reached only through `await import()` inside encode.ts's deep dispatch. A
  // static edge would drag the deep writer into every boot that never exports
  // 16-bit, so the module is fenced out of the entry chunk by prefix, following
  // the exposureFusion/captureMetadata precedent.
  'src/lib/export/tiff16.',
  // CS3a-1 bundle repair: the 22 whole-layer CPU filters (CLAHE, non-local
  // means, SLIC, low-poly, anisotropic Kuwahara, …) moved behind the first-use
  // `await import()` in wholeLayerFilterActions.ts. The registry is the single
  // door to all 21 exclusively-owned filter modules, so banning it here is what
  // keeps the eviction from being silently undone: CanvasView still imports the
  // module for `WholeLayerFilterSpec`, and turning that `import type` into a
  // value import would put 11.99 kB gzip of pixel math back into every cold
  // boot while staying well under the byte fences.
  'src/ui/canvas/pixelOps/wholeLayerFilterRegistry.',
  // A cold shell with no notifications must not fetch the notification UI.
  // Its first-use gate is the active/history predicate in CanvasView.
  'src/ui/canvas/overlay/NotificationCenter.',
] as const;

// IMP19 Lane F — the BOOT-set shape guard. The byte budgets cannot see a
// static import quietly re-pinning a lazily-loaded graph into a PRELOADED
// vendor/core chunk (the entry guard above only reads the entry chunk's
// sourcemap), so these prefixes are checked against the union of boot-chunk
// sources: the entry chunk plus every `<link rel="modulepreload">` chunk.
// Boot-level is strictly stronger than entry-level. Ban the evicted graphs,
// not directories (bundle-audit playbook §4).
export const BOOT_FORBIDDEN_SOURCE_PREFIXES = [
  'src/engine/Compositor.',
  // Feature implementations may not return through a preloaded shared chunk.
  'src/lib/medianCut.',
  'src/lib/matchColor.',
  'src/tools/paint/redEye.',
  'src/ui/layout/OpenDocumentsDialog.',
  'src/ui/hub/ProjectsSection.',
  'src/ui/canvas/overlay/selectionOutline.',
  'src/engine/layerThumbnailRetention.',
  'src/engine/asyncTextureReadback.',
  'src/engine/TextureUploadVerifier.',
  'src/ui/canvas/pixelOps/regionTileSpillStorage.',
  'src/ui/canvas/pixelOps/regionTileSpillSerialization.',
  'src/tools/select/fuzzy.',
  'src/tools/select/wandReducedPreview.',
  'src/ui/dialogs/colorRangeSelection.',
  'src/ui/canvas/overlay/RecoveryReviewDialog.',
  'src/lib/automation/agent/agentImageInspection.',
  'src/lib/automation/agent/execution/agentExactResourceCommand.',
  'src/lib/image/open.',
  'src/lib/image/colorProfile.',
  'src/lib/image/fastHeaderProbe.',
  'src/lib/seamCarving.',
  'src/ui/canvas/hooks/compositeExportActions.',
  'src/ui/canvas/overlay/CropActionStrip.',
  'src/ui/canvas/SelectionRefinementMount.',
  'src/ui/dialogs/ExportDialog.',
  // Optional subset UI and planning stay behind their explicit Library launcher.
  'src/ui/projects/organization-lazy/',
  'src/lib/library/organization-lazy/',
  'src/ui/projects/ProjectDocumentSelectionInspector.',
  'src/ui/projects/projectDocumentSelectionInspectorModel.',
  'src/ui/projects/ProjectDocumentSelectionResults.',
  // Only the optional refinement panel leaves the installed native selection graph.
  'src/ui/canvas/selection-refinement-lazy/',
  'src/ui/panels/history-recorder-lazy/',
  'src/ui/panels/mask-reuse-lazy/',
  'src/ui/panels/gradient-ramp-lazy/',
  'src/ui/projects/source-recovery-lazy/',
  'src/ui/dialogs/export-comparison-lazy/',
  'src/ui/automation/jobs/target-review-lazy/',
  'src/ui/canvas/guide-workflow-lazy/',
  'src/ui/panels/layer-clipping-lazy/',
  'src/ui/panels/blend-if-review-lazy/',
  'src/ui/projects/snapshot-open-lazy/',
  'src/ui/dialogs/export-size-set-lazy/',
  'src/ui/automation/jobs/job-history-lazy/',
  'src/ui/panels/AutomationPanel.tsx',
  'src/ui/dialogs/ClearHistoryDialog.tsx',
  'src/ui/projects/ProjectPhotoConflictNotice.tsx',
  'src/ui/dialogs/saved-selection-reuse-lazy/',
  'src/ui/panels/layer-grouping-lazy/',
  'src/ui/panels/layer-naming-lazy/',
  'src/ui/panels/effect-color-review-lazy/',
  'src/ui/layout/vector-anchor-geometry-lazy/',
  'src/ui/layout/shape-selection-lazy/',
  'src/ui/panels/layer-style-selection-lazy/',
  'src/ui/panels/palette-extraction-lazy/',
  'src/lib/library/cull-preview-lazy/',
  'src/ui/projects/image-size-pack-lazy/',
  'src/lib/export/pngSizePack/',
  'src/ui/projects/marketplace-batch-lazy/',
  'src/lib/marketplace/',
  'src/ui/canvas/document-close-review-lazy/',
  'src/ui/panels/layer-photographic-merge-lazy/',
  'src/ui/panels/effect-settings-reuse-lazy/',
  'src/ui/dialogs/export-delivery-review-lazy/',
  'src/ui/panels/history-return-lazy/',
  'src/ui/panels/channel-mixer-review-lazy/',
  'src/ui/automation/jobs/start-review/',
  'src/ui/projects/version-review-lazy/',
  'src/ui/dialogs/saved-selection-management-lazy/',
  'src/ui/projects/batch-export-review-lazy/',
  'src/ui/projects/project-methods-lazy/',
  'src/ui/projects/duplicates-lazy/',
  'src/ui/projects/destinations/',
  'src/ui/projects/home-lazy/',
  'src/ui/projects/families-lazy/',
  'src/ui/projects/overview-lazy/',
  'src/ui/projects/products-lazy/',
  'src/lib/library/products-lazy/',
  'src/ui/projects/consistency/',
  'src/lib/library/batchExportSettings.',
  'src/lib/library/batchExportNamePlanner.',
  // Install-precached, but parsed only when actual Library maintenance is due.
  'src/lib/library/libraryMaintenance.',
  // Install-precached project tiles parse only through the fixed first-use facade.
  'src/lib/library/projectDocuments.',
  // Pure version planners load before their Library transaction begins.
  'src/lib/library/libraryVersionActions.',
  // Compatibility accounting and destructive cleanup load through the fixed
  // Library database facade before their fresh companion-store transaction.
  'src/lib/library/creativeCompanionActions.',
  // Install-precached Cloud-sidecar policy is first-use Library work, not boot work.
  'src/lib/library/projectSyncSidecars.',
  // Hold the same first-use notification contract against modulepreloads.
  'src/ui/canvas/overlay/NotificationCenter.',
  // IMP17 A-8a, landable now that IMP19 Lane F made the dialog lazy: Color
  // Range rides the menuBarDialogs chunk; a static MenuBar import would put
  // its preview pipeline back into every cold boot.
  'src/ui/dialogs/ColorRangeDialog.',
  // IMP19 Lane F (F2) — the rest of the twelve-dialog menuBarDialogs group.
  'src/ui/dialogs/DocumentSizeDialog.',
  'src/ui/dialogs/DuplicateLayerDialog.',
  'src/ui/dialogs/NewGroupDialog.',
  'src/ui/dialogs/NewGuideDialog.',
  'src/ui/dialogs/NewLayerDialog.',
  'src/ui/dialogs/RecentFilesDialog.',
  'src/ui/dialogs/RenameLayerDialog.',
  'src/ui/dialogs/SavedSelectionDialog.',
  'src/ui/dialogs/SelectionAdjustDialog.',
  'src/ui/dialogs/SizeOnlyDialog.',
  'src/ui/dialogs/TextLayerDialog.',
  // IMP19 Lane F (F3) — the export codecs load on demand inside encode.ts;
  // Lane B's 16-bit TIFF module adds its own `src/lib/export/tiff16.` entry
  // when it lands. `tiff.` deliberately does not match `tiff16.`.
  'src/lib/export/bmp.',
  'src/lib/export/tiff.',
  // IMP19 Lane B (orchestrator graft at merge, per Lane F's reserved slot
  // above): the 16-bit TIFF module is lazy-only in the boot set too.
  'src/lib/export/tiff16.',
  // Canvas Reply byte-runway lane (2026-09-03, north star §14 B1): the
  // GIMPshop and OpenRaster project codecs were reached by static imports in
  // `useDocumentIO.ts` and became `await import()` at their five call sites,
  // on the pattern the PSD path already used. That eviction — ~11.9 kB gzip —
  // IS the boot headroom the whole Canvas Reply program spends, and boot is
  // this program's binding fence (entry and precache are not; no precache
  // eviction helps boot). The boot set sits only ~14 kB under its cap, so one
  // re-added static edge would swallow the runway while every byte fence
  // stayed green — precisely the regression a byte budget cannot see and a
  // shape guard can. Prefix-matched, not directory-banned (playbook §4).
  //
  // `src/lib/project/projectFileKinds.ts` is deliberately NOT listed: it is
  // the synchronous predicate/MIME module the codecs re-export from, it is
  // tiny, and the boot graph keeps it on purpose so a file can be classified
  // before deciding whether to fetch a codec at all.
  'src/lib/project/gimpshop.',
  'src/lib/project/openRaster.',
  // The whole-layer CPU filter registry, for the same reason as the ENTRY list
  // above — and boot-level is strictly stronger, so the entry ban alone would
  // not hold it.
  'src/ui/canvas/pixelOps/wholeLayerFilterRegistry.',
  // cr-precache-evict (2026-09-05, north-star §11.38): the project automation
  // workspace moved out of install precache into `project-automation-lazy/`.
  // Its single door is `AutomationWorkspaceHost`'s
  // `lazy(() => import('@/ui/automation/applyRecordedSteps/ProjectAutomationWorkspace'))`,
  // and the recipe workspace hangs off that one module — so banning this
  // one source prefix from the boot set is what keeps the eviction from being
  // silently undone. This is the SECOND, independent arm; the first is the
  // chunk-name ban on `project-automation-lazy` below. A static value import
  // from any boot chunk would put the workspace back on the cold path while
  // every byte fence stayed green, which is exactly the regression a byte
  // budget cannot see and a shape guard can.
  //
  // The provider seat gets no source prefix here on purpose: its modules live
  // under `src/lib/automation/provider/`, which the ENTRY list already bans
  // wholesale, and their remaining static consumers are on-demand chunks that
  // are allowed to reach them. The chunk-name ban on `agent-provider-lazy` is
  // its arm.
  'src/ui/automation/applyRecordedSteps/ProjectAutomationWorkspace.',
] as const;

export interface SourcePathPin {
  readonly configuredAt: 'scripts/check-bundle-budget.ts' | 'vite.config.ts';
  readonly label: string;
  readonly match: 'exact' | 'prefix';
  readonly path: `src/${string}`;
}

export const SOURCE_PATH_PINS = [
  ...ENTRY_FORBIDDEN_SOURCE_PREFIXES.map((path) => ({
    configuredAt: 'scripts/check-bundle-budget.ts' as const,
    label: 'ENTRY_FORBIDDEN_SOURCE_PREFIXES',
    match: 'prefix' as const,
    path,
  })),
  ...BOOT_FORBIDDEN_SOURCE_PREFIXES.map((path) => ({
    configuredAt: 'scripts/check-bundle-budget.ts' as const,
    label: 'BOOT_FORBIDDEN_SOURCE_PREFIXES',
    match: 'prefix' as const,
    path,
  })),
  ...MANUAL_CHUNK_SOURCE_PINS.map((pin) => ({
    configuredAt: 'vite.config.ts' as const,
    label: `manualChunks “${pin.chunk}”`,
    match: pin.match,
    path: pin.path,
  })),
] satisfies readonly SourcePathPin[];

function sourceFilesUnder(repoRoot: string): string[] {
  const srcRoot = resolve(repoRoot, 'src');
  const files: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        const sourcePath = relative(repoRoot, absolute).replace(/\\/g, '/');
        const isJavaScriptSource = /\.[cm]?[jt]sx?$/.test(sourcePath);
        const isTestSource = sourcePath.includes('.test.') || sourcePath.includes('.spec.');
        if (isJavaScriptSource && !isTestSource) files.push(sourcePath);
      }
    }
  };
  if (existsSync(srcRoot)) visit(srcRoot);
  return files;
}

export function evaluateSourcePathPinExistence(
  repoRoot: string,
  pins: readonly SourcePathPin[],
): string[] {
  const sourceFiles = sourceFilesUnder(repoRoot);
  const sourceFileSet = new Set(sourceFiles);
  const errors: string[] = [];
  for (const pin of pins) {
    const found = pin.match === 'exact'
      ? sourceFileSet.has(pin.path)
      : sourceFiles.some((sourcePath) => sourcePath.startsWith(pin.path));
    if (!found) {
      errors.push(
        `${pin.label} has a dead ${pin.match} source pin: ${pin.path} matches nothing. `
        + `Restore the source or update/remove the pin in ${pin.configuredAt}.`,
      );
    }
  }
  return errors;
}

// IMP19 Lane F (F4) — the mechanical form of the reachability policy's
// promise: the `-lazy` cache chunks exist precisely because nothing on the
// eager path imports them, so they must never appear in the modulepreload
// (boot) list. If one does, the predicate in scripts/chunk-policy.ts has
// regressed; fix it rather than accepting the preload.
// ── 4. Chunk and Precache Routing ─────────────────────────────────────────────

export const BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES = [
  'icons-lazy',
  'radix-lazy',
  'raw-wasm',
  'litert-wasm',
  'heic-lazy',
  'agent-lazy',
  'lut-lazy',
  'provenance-lazy',
  'performance-lazy',
  'cull-lazy',
  'history-recorder-lazy',
  'creative-studio-lazy',
  'segmentation-lazy',
  'design-grammar-lazy',
  'design-council-lazy',
  'design-evaluators-lazy',
  'design-substrate-lazy',
  'design-delivery-lazy',
  'agent-brief-lazy',
  'agent-review-lazy',
  'agent-project-lazy',
  'agent-learn-lazy',
  // Canvas Reply (north star §11 item 8): registry hygiene, so a reserved root
  // can never be modulepreloaded even before a lane emits into it.
  'agent-look-lazy',
  'editor-coach-lazy',
  'text-format-',
  'color-comparison-',
  'library-organization-',
  'project-duplicates-',
  'project-deliverables-',
  'project-deliverables-window-',
  'project-home-',
  'project-files-',
  'project-families-',
  'project-overview-',
  'project-products-',
  'selection-refinement-',
  'mask-reuse-',
  'gradient-ramp-',
  'library-source-recovery-',
  'export-comparison-',
  'target-review-',
  'guide-workflow-',
  'layer-clipping-',
  'blend-if-review-',
  'library-snapshot-open-',
  'export-size-set-',
  'job-history-',
  'saved-selection-reuse-',
  'layer-grouping-',
  'layer-naming-',
  'effect-color-review-',
  'vector-anchor-geometry-',
  'shape-selection-',
  'layer-style-selection-',
  'palette-extraction-',
  'cull-preview-',
  'image-size-pack-',
  'marketplace-batch-',
  'marketplace-color-difference-',
  'document-close-review-',
  'layer-photographic-merge-',
  'effect-settings-reuse-',
  'export-delivery-review-',
  'history-return-',
  'channel-mixer-review-',
  'library-version-review-',
  'saved-selection-management-',
  'batch-export-review-',
  'project-methods-',
  // The whole-layer CPU filters. This one is not hygiene: the registry is
  // ALREADY banned from the boot set by source prefix
  // (BOOT_FORBIDDEN_SOURCE_PREFIXES, below), and this chunk-name ban is the
  // second, independent arm — a preload of the emitted directory would put the
  // graph back on the cold path without any source moving.
  'whole-layer-filters-lazy',
  // The project automation workspace and the provider seat, evicted from
  // install precache 2026-09-05 (north-star §11.38). Registry hygiene here, as
  // for `whole-layer-filters-lazy` above: both roots are already banned from
  // the boot set by source prefix, and this chunk-name ban is the second,
  // independent arm — a preload of either emitted directory would put the graph
  // back on the cold path without any source moving.
  'project-automation-lazy',
  'project-method-',
  'canvas-extension-',
  'agent-provider-lazy',
  // Vite's separate worker build. Registry hygiene, reserved before any worker
  // exists: worker output is fetched by `new Worker(url)` and can never
  // legitimately appear as a `<link rel=modulepreload>` in index.html.
  'worker-lazy',
  'image-open-',
  'composite-export-',
  'crop-controls-',
  'content-aware-scale-',
  'image-codecs-',
  'export-dialog-',
  'wand-select-host-',
  'desktop-host-',
  'photoshop-',
  'photoshop-vendor-',
  'gpu-paint-',
  'automation-panel-',
  'automation-jobs-dialog-',
  'clear-history-',
  'project-photo-conflict-',
  'menu-rare-',
] as const;

// Install-precache membership guard for the standalone/PWA artifact.
//
// Byte budgets above measure what the build *emits*; they cannot see what the
// service worker warms into Cache Storage at install time, which is a separate
// and much larger cost. `CACHE_VERSION` is per-deploy and sw.js requests every
// manifest URL with `{cache:'reload'}`, so anything listed in
// dist/precache-manifest.json is re-downloaded by every client on every deploy
// whether or not that client ever uses the feature.
//
// Every segment below is on-demand by decision, not by accident. What each root
// holds, and why it earned an exemption, is the JSDoc on its own predicate in
// `scripts/sw-build.ts`; this list is only the set of segments the gate expects
// to find missing from the manifest. The worker's stale-while-revalidate fetch
// handler still caches each root after its first real use, so
// offline-after-first-use is preserved.
// `scripts/sw-build.ts` does the filtering; this gate proves it stayed done.
export const PRECACHE_ON_DEMAND_PATH_SEGMENTS = [
  'raw-wasm/',
  'litert-wasm/',
  'agent-lazy/',
  'lut-lazy/',
  'provenance-lazy/',
  'performance-lazy/',
  'cull-lazy/',
  'history-recorder-lazy/',
  // Reserved rather than inferred: Creative Studio must opt into this root
  // before it can avoid the offline install surface.
  'creative-studio-lazy/',
  'segmentation-lazy/',
  // Designer Team (DT0). Reserved before the lanes emit anything, so a
  // lane's first heavy module cannot reach install precache by default.
  'design-grammar-lazy/',
  'design-council-lazy/',
  'design-evaluators-lazy/',
  'design-substrate-lazy/',
  'design-delivery-lazy/',
  // Agent Experience (AX3). Reserved before the lanes emit anything, so a
  // lane's first heavy module cannot reach install precache by default.
  // Unlike the Designer Team roots these are charged to the Agent on-demand
  // fence, not the non-Agent aggregate — see AGENT_ON_DEMAND_JS_ROOTS below.
  'agent-brief-lazy/',
  'agent-review-lazy/',
  'agent-project-lazy/',
  'agent-learn-lazy/',
  // Canvas Reply (north star §11 item 8). Reserved before CR6 and CR8 emit
  // anything, on the same reasoning: `agent-look-lazy/` is fetched by a human
  // Look gesture inside an already-open Agent Run workspace and is charged to
  // the Agent family below; `editor-coach-lazy/` is reached from an ordinary
  // editor commit with no workspace open, so it joins the non-Agent aggregate.
  'agent-look-lazy/',
  'editor-coach-lazy/',
  'content-aware-scale-lazy/',
  'native-selection-lazy/', 'photo-action-preview-lazy/', 'image-codecs-lazy/',
  'export-dialog-lazy/',
  'wand-select-host-lazy/',
  'desktop-host-lazy/',
  'photoshop-lazy/',
  'photoshop-vendor-lazy/',
  // GPU brush and Clone dab evaluation, fetched when a paint tool is first chosen.
  // Strokes fall back to CPU coverage until it has arrived, so painting works
  // offline before the first fetch; it is not an install cost.
  'gpu-paint-lazy/',
  'automation-panel-lazy/',
  'automation-jobs-dialog-lazy/',
  'clear-history-lazy/',
  'project-photo-conflict-lazy/',
  'blob-ai-mark-lazy/',
  'text-format-lazy/',
  'color-comparison-lazy/',
  'library-organization-lazy/',
  'project-duplicates-lazy/',
  'project-deliverables-lazy/',
  'project-home-lazy/',
  'project-families-lazy/',
  'project-overview-lazy/',
  'project-products-lazy/',
  'selection-refinement-lazy/',
  'mask-reuse-lazy/',
  'gradient-ramp-lazy/',
  'library-source-recovery-lazy/',
  'export-comparison-lazy/',
  'target-review-lazy/',
  'guide-workflow-lazy/',
  'layer-clipping-lazy/',
  'blend-if-review-lazy/',
  'library-snapshot-open-lazy/',
  'export-size-set-lazy/',
  'job-history-lazy/',
  'saved-selection-reuse-lazy/',
  'layer-grouping-lazy/',
  'layer-naming-lazy/',
  'effect-color-review-lazy/',
  'vector-anchor-geometry-lazy/',
  'shape-selection-lazy/',
  'layer-style-selection-lazy/',
  'palette-extraction-lazy/',
  'cull-preview-lazy/',
  'image-size-pack-lazy/',
  'marketplace-batch-lazy/',
  'document-close-review-lazy/',
  'layer-photographic-merge-lazy/',
  'effect-settings-reuse-lazy/',
  'export-delivery-review-lazy/',
  'history-return-lazy/',
  'channel-mixer-review-lazy/',
  'library-version-review-lazy/',
  'saved-selection-management-lazy/',
  'batch-export-review-lazy/',
  'project-methods-lazy/',
  'catalogue-check-lazy/',
  // The 22 whole-layer CPU filters (Image > Filters), reserved 2026-09-03 with
  // the non-Agent reprice below. The one root here whose bytes already shipped:
  // CS3a-1's first-use `await import()` moved parse time, and with no on-demand
  // route the chunk still landed in `assets/` and was warmed into every
  // install. Charged to NON_AGENT_ON_DEMAND_JS_ROOTS — the fetcher is a person
  // picking a filter from the editor menu, not an Agent Run workspace.
  'whole-layer-filters-lazy/',
  // The project automation workspace (AI Treatment, Full Project Request,
  // Local Region Cleanup) and the OpenAI-shaped provider seat, evicted
  // 2026-09-05 with the non-Agent reprice below. Both are the
  // `whole-layer-filters-lazy/` shape: code already behind an `await import()`
  // that still emitted into `assets/` for want of a route, so every install
  // warmed it. Charged to NON_AGENT_ON_DEMAND_JS_ROOTS — the fetchers are the
  // editor's own Jobs launcher and the Automation panel's provider harness,
  // not an open Agent Run workspace.
  'project-automation-lazy/',
  'project-method-lazy/',
  'canvas-extension-lazy/',
  'agent-provider-lazy/',
  // The HEIC decoder's loader and `libheif.wasm` (ADR 0011, 2026-12-15).
  'heic-lazy/',
  // u-raredialogs: MenuBar's About, Preferences and editor-handoff fallback, which no offline path needs.
  'menu-rare-lazy/',
  // Everything Vite's SEPARATE worker build emits, reserved 2026-09-11 ahead
  // of the CPU-kernel Worker migration. Unlike every root above it, this one
  // is not reached by an `await import()` at all: a worker entry is fetched by
  // `new Worker(url)`, and Vite bundles it through
  // `config.worker.rollupOptions.output` — a second, independent output config
  // that none of the main build's chunk routing governs, whose default is
  // `assets/`. Before this reservation a worker's bytes were mandatory install
  // cost by construction. Charged to NON_AGENT_ON_DEMAND_JS_ROOTS: the planned
  // fetcher is a person picking a filter from the editor's own menu.
  'worker-lazy/',
] as const;

/**
 * Every reviewed Agent-family first-use root (`agent-lazy` plus the reserved
 * Agent family roots). ADR 0162 retired the aggregate byte gate over these
 * roots in favor of per-chunk and static-closure limits; this registry stays
 * exact and reviewable because `findUnmeasuredJavaScriptOutputs` rejects any
 * emitted `*-lazy/` directory absent from both lists and the report still
 * prints Agent vs non-Agent totals for visibility.
 */
export const AGENT_ON_DEMAND_JS_ROOTS = [
  'agent-lazy',
  'agent-brief-lazy',
  'agent-review-lazy',
  'agent-project-lazy',
  'agent-learn-lazy',
  // Canvas Reply CR6's Look surface. It is Agent-family because only an
  // already-open Agent Run workspace fetches it, so its bytes are part of
  // "what a visitor downloads because they opened Agent Run" — the sentence
  // this fence has always meant. The fence number does not move.
  'agent-look-lazy',
] as const;

/**
 * Every non-Agent first-use root that may emit JavaScript. Keep this exact and
 * reviewable: `readBundleReport` rejects an unknown `*-lazy/` directory so a
 * manual-chunk typo cannot quietly create an unmeasured exemption.
 */
export const NON_AGENT_ON_DEMAND_JS_ROOTS = [
  'raw-wasm',
  'litert-wasm',
  'lut-lazy',
  'provenance-lazy',
  'performance-lazy',
  'cull-lazy',
  'history-recorder-lazy',
  'creative-studio-lazy',
  'segmentation-lazy',
  'design-grammar-lazy',
  'design-council-lazy',
  'design-evaluators-lazy',
  'design-substrate-lazy',
  'design-delivery-lazy',
  // Canvas Reply CR8's Guard coach: reached from a committed editor edit or an
  // explicit Guard interaction, with no Agent Run workspace involved, so it is
  // charged here rather than to the Agent family. The fence number does not
  // move; the set of directories summed against it grows by one.
  'editor-coach-lazy',
  'content-aware-scale-lazy',
  'native-selection-lazy', 'photo-action-preview-lazy', 'image-codecs-lazy',
  'export-dialog-lazy',
  'wand-select-host-lazy',
  'desktop-host-lazy',
  'photoshop-lazy',
  'photoshop-vendor-lazy',
  'gpu-paint-lazy',
  'automation-panel-lazy',
  'automation-jobs-dialog-lazy',
  'clear-history-lazy',
  'project-photo-conflict-lazy',
  'blob-ai-mark-lazy',
  'text-format-lazy',
  'color-comparison-lazy',
  'library-organization-lazy',
  'project-duplicates-lazy',
  'project-deliverables-lazy',
  'project-home-lazy',
  'project-families-lazy',
  'project-overview-lazy',
  'project-products-lazy',
  'selection-refinement-lazy',
  'mask-reuse-lazy',
  'gradient-ramp-lazy',
  'library-source-recovery-lazy',
  'export-comparison-lazy',
  'target-review-lazy',
  'guide-workflow-lazy',
  'layer-clipping-lazy',
  'blend-if-review-lazy',
  'library-snapshot-open-lazy',
  'export-size-set-lazy',
  'job-history-lazy',
  'saved-selection-reuse-lazy',
  'layer-grouping-lazy',
  'layer-naming-lazy',
  'effect-color-review-lazy',
  'vector-anchor-geometry-lazy',
  'shape-selection-lazy',
  'layer-style-selection-lazy',
  'palette-extraction-lazy',
  'cull-preview-lazy',
  'image-size-pack-lazy',
  'marketplace-batch-lazy',
  'document-close-review-lazy',
  'layer-photographic-merge-lazy',
  'effect-settings-reuse-lazy',
  'export-delivery-review-lazy',
  'history-return-lazy',
  'channel-mixer-review-lazy',
  'library-version-review-lazy',
  'saved-selection-management-lazy',
  'batch-export-review-lazy',
  'project-methods-lazy',
  'catalogue-check-lazy',
  // The 22 whole-layer CPU filters. Unlike every root above, this one arrives
  // carrying weight rather than reserving space for it: ~12 kB gzip moves OUT
  // of install-precache and INTO this aggregate on the day it is pinned, which
  // is why NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES is repriced alongside it.
  // A relocation from install cost to first-use cost, not a size win.
  //
  // FIX1 lane BUNDLE, 2026-09-16: this root currently emits NOTHING. The registry's only
  // remaining value importer is wholeLayerFilter.worker.ts, and Vite's Worker build is a
  // separate rollup pass that the main graph's manual chunks do not reach, so the 22 kernels
  // ship in worker-lazy/ and the whole-layer-filters pin in vite.config.ts is inert. Charged
  // to the same aggregate either way, so no byte moved; kept registered because the pin's
  // source still exists and a future main-thread importer must land here, not in assets/.
  'whole-layer-filters-lazy',
  // The two 2026-09-05 evictions, both arriving carrying weight rather than
  // reserving space for it, exactly like the filters above.
  //
  // `project-automation-lazy` is the workspace `AutomationWorkspaceHost` has
  // always fetched with `await import()`; `agent-provider-lazy` is the
  // OpenAI-shaped protocol and mock harness the Automation panel and the
  // automation bridge now reach the same way. Neither belongs to the Agent
  // family: the fetcher is an editor user opening Jobs or the panel's harness.
  // `agentProviderTurn.ts` under `agent-lazy/` is a second, stated fetcher of
  // the provider seat — see the reprice comment on
  // NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES.
  'project-automation-lazy',
  'project-method-lazy',
  'canvas-extension-lazy',
  'agent-provider-lazy',
  'heic-lazy',
  'menu-rare-lazy',
  // Vite's separate worker build (see PRECACHE_ON_DEMAND_PATH_SEGMENTS above).
  // Reserved empty: no worker ships yet. Charged here rather than to the Agent
  // family because the only planned worker is the whole-layer CPU kernel
  // worker behind Image > Filters. An Agent-Run-only worker would need its own
  // reserved root — the worker build's file names are ONE policy for every
  // worker in the repo, so a second family cannot be expressed by adding a
  // chunk name the way every other root here can.
  //
  // Note for whoever lands the first worker: a worker bundle is a separate
  // Rollup pass that shares no chunk with the main graph, so a kernel reached
  // from BOTH the worker and a main-thread fallback ships TWICE. That is the
  // one case where this root's growth is not matched by a fall in
  // 'whole-layer-filters-lazy', and with the aggregate's measured headroom it
  // is the difference between neutral and red.
  'worker-lazy',
] as const;
export const PRECACHE_ON_DEMAND_EXTENSIONS = ['.tflite'] as const;

/**
 * A dynamic-import root the FIRST RENDER PASS reaches unconditionally.
 *
 * `lazy()` plus an unconditional render is a chunk boundary, not a deferral.
 * The chunk leaves the entry graph and leaves index.html's modulepreload list,
 * so it leaves ENTRY and it leaves BOOT — but the browser still fetches it on
 * every cold load, because the tree that mounts it has no condition to fail.
 * The source says so itself at `src/ui/layout/AppShell.tsx:94-101`: "They mount
 * unconditionally and immediately … the deferral is a chunk boundary, not a
 * behaviour change." That is a true statement about behaviour and a silent one
 * about accounting: BOOT stops counting bytes the user still waits for.
 *
 * These entries are what closes that gap. They are an INVENTORY, not a fence —
 * `summarizeStartupResidency` walks each root's transitive static-import
 * closure and the gate reports the total on every run, so the difference
 * between "what index.html preloads" and "what a cold load actually fetches"
 * is a printed number instead of an exercise for the reader.
 *
 * Why this list is hand-declared and cannot be derived. Nothing in dist can
 * tell a `lazy()` root the tree always mounts from one it mounts behind a
 * predicate; both emit the same `import("./X-hash.js")`. The classification is
 * a source fact, so it is written down here with the file:line that makes it
 * true, and `evaluateStartupResidency` holds the declaration itself to account:
 * a root that stops matching an emitted chunk, or that has become a static
 * import, fails rather than quietly dropping out of the total.
 *
 * The limit of that, stated because a declaration-driven inventory must state
 * one: a NEW unconditionally-mounted root that nobody declares is invisible
 * here, exactly as it is invisible to BOOT today. This list does not detect
 * that; it makes the omission a reviewable, documented one instead of an
 * unstated one, and it makes the honest figure available the moment someone
 * does declare it.
 */
export interface StartupResidentDynamicRoot {
  /**
   * Dist-relative chunk-path prefix, hash excluded (`assets/AutomationRoot-`).
   * Rollup names these chunks after the module, so the prefix survives content
   * changes; a source rename breaks it, which is what the staleness arm is for.
   */
  readonly chunkPathPrefix: string;
  /** The unconditional mount site, with the file:line that proves it. */
  readonly reason: string;
}

export const STARTUP_RESIDENT_DYNAMIC_ROOTS: readonly StartupResidentDynamicRoot[] = [
  {
    chunkPathPrefix: 'assets/canvas-core-',
    reason: 'EditorStage.tsx imports CanvasView on every visit right after the first frame (useCanvasMounts), so the canvas is no longer in the boot figure but still in every cold start.',
  },
  {
    chunkPathPrefix: 'assets/AutomationRoot-',
    reason:
      'AppShell.tsx:142 defines it with retryableSurface(); AppShell.tsx:1279 renders <AutomationRoot /> on every visit as soon as the first screen is painted (useAfterFirstScreen), so each cold start fetches it and its static closure — the automation bridge and job coordinator must exist without any user interaction. AutomationRoot.tsx then loads both from their own background chunks, menu-rare-lazy/menu-rare-job-runner and menu-rare-lazy/menu-rare-automation-bridge, which this figure leaves out.',
  },
];

/**
 * ADR 0024: the shipped Agent Run is local-planner-only. The companion's
 * route, provider endpoint, and model identity must not survive production
 * tree-shaking in any emitted JavaScript artifact — and neither may any other
 * dev-only provider endpoint the repo learns to speak.
 */
// Built from parts on purpose: a gate that spelled the model out would itself
// break the single-source registry it protects.
// ── 5. Agent Artifact Fence ───────────────────────────────────────────────────

const AGENT_RUN_MODEL_LITERAL = ['gemini', '3.6', 'flash'].join('-');

export const AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS = [
  '/__gimpshop/local-ai/agent',
  'generativelanguage.googleapis.com',
  AGENT_RUN_MODEL_LITERAL,
  // DT5: the Anthropic Messages transport is a Node/loopback concern like the
  // Gemini one, so its endpoint must not survive tree-shaking either. Listing
  // it here makes "the council transport is not reachable from the shipped
  // build" a build failure rather than a claim someone has to re-verify by
  // reading imports.
  'api.anthropic.com',
] as const;

// ADR 0046 admits only the two browser provider origins named by the agentic
// CSP. The OpenAI origin is not currently one of this evaluator's literals;
// retain the separate list so adding it cannot accidentally broaden this
// exception to a companion route, model, or another provider.
const AGENTIC_ALLOWED_PROVIDER_ENDPOINT_LITERALS = [
  'generativelanguage.googleapis.com',
] as const;

// The four reserved AX family roots (AGENT_ON_DEMAND_JS_ROOTS minus
// agent-lazy itself), as path prefixes, for the model-literal fence below. A
// chunk emitted at agent-brief-lazy/agent-brief-*.js matches no /AgentRun/i
// pattern, so without this the reserved roots would sit outside that fence.
// Derived from the registry rather than re-typed so the spellings cannot
// drift. agent-lazy/ keeps its existing /AgentRun/i-scoped behaviour: the
// model identifier is also data for the separate project planning contract,
// and this tightening must not re-fence that reviewed carve-out.
const AGENT_EXPERIENCE_RESERVED_ROOT_PREFIXES = AGENT_ON_DEMAND_JS_ROOTS
  .filter((root) => root !== 'agent-lazy')
  .map((root) => `${root}/`);

export function evaluateAgentCompanionArtifactAbsence(
  artifacts: Readonly<Record<string, string>>,
  mode: CspBuildMode = 'standalone',
): string[] {
  const errors: string[] = [];
  for (const [path, source] of Object.entries(artifacts)) {
    const normalizedPath = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
    const inReservedAgentFamilyRoot = AGENT_EXPERIENCE_RESERVED_ROOT_PREFIXES
      .some((prefix) => normalizedPath.startsWith(prefix));
    for (const literal of AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS) {
      if (mode === 'agentic' && (AGENTIC_ALLOWED_PROVIDER_ENDPOINT_LITERALS as readonly string[]).includes(literal)) continue;
      // The model identifier is also data for the separate, existing project
      // planning contract. It is not a companion route. Fence it where this
      // lane adds reachability: Agent Run's own lazy artifact — and, since
      // AX3, every reserved Agent Experience family root.
      if (literal === AGENT_RUN_MODEL_LITERAL && !/AgentRun/i.test(path) && !inReservedAgentFamilyRoot) continue;
      if (source.includes(literal)) {
        errors.push(
          `Production artifact ${path} contains the dev-only Agent Run companion literal "${literal}". Gate the companion import with __LOCAL_AI_COMPANION__ instead of shipping its provider path.`,
        );
      }
    }
  }
  return errors;
}

// ── 6. Report Contracts and Policy Evaluation ─────────────────────────────────

export interface FirstUseChunkMetric {
  readonly path: string;
  readonly root: string;
  readonly family: 'agent' | 'non-agent';
  readonly ownGzipBytes: number;
  readonly closureGzipBytes: number;
  readonly closureChunkPaths: readonly string[];
}

export interface BundleReport {
  /** File name of the entry chunk referenced by index.html's module `<script>`. */
  entryChunk: string;
  /** gzip byte size of every install-precached `dist/assets/*.js` chunk. */
  chunkGzipBytes: Record<string, number>;
  /** The blocking scripts index.html names in its head (`HEAD_SCRIPTS`); they count as entry, boot and precached bytes. */
  headScriptGzipBytes?: Record<string, number>;
  /** Install-precached image decoder chunks outside `dist/assets/`, keyed by emitted path. */
  precachedImageDecodeChunkGzipBytes?: Record<string, number>;
  /**
   * gzip byte sizes grouped by every Agent-family on-demand root
   * (`AGENT_ON_DEMAND_JS_ROOTS`), keyed root → file name → bytes. Retained as
   * an explicit reviewed classification and informational report grouping
   * (ADR 0162); empty roots distinguish a missing segment from an unmeasured
   * root.
   */
  onDemandChunkGzipBytes: Record<string, Record<string, number>>;
  /**
   * gzip byte sizes grouped by every reviewed non-Agent first-use root. Empty
   * roots are retained so a missing segment is distinguishable from an
   * unmeasured root.
   */
  nonAgentOnDemandChunkGzipBytes: Record<string, Record<string, number>>;
  /** First-use-looking output roots not admitted by the reviewed registry. */
  unknownOnDemandRoots: string[];
  /**
   * The boot-critical chunk set: the entry chunk plus every JS chunk
   * index.html eagerly references via `<link rel="modulepreload">`.
   */
  bootChunks: string[];
  /**
   * Repo-relative source paths from the entry chunk's sourcemap, for the
   * shape guard. Empty when the sourcemap is missing (which is itself an
   * error — the guard must not silently stop guarding).
   */
  entrySources: string[];
  /**
   * Repo-relative source paths from EVERY boot chunk's sourcemap, keyed by
   * chunk file name (the entry chunk included), for the boot-set shape
   * guard. `null` records a missing sourcemap, which is itself an error —
   * mirroring the entry behavior above.
   */
  bootChunkSources: Record<string, string[] | null>;
  /** Repo-relative sources for every emitted Rollup chunk in every measured JS root. */
  allChunkSources?: Record<string, string[] | null>;
  /** Total raw bytes across all URLs listed in `precache-manifest.json` (offline artifacts). */
  precacheTotalRawBytes?: number;
  /** Total gzip bytes across all URLs listed in `precache-manifest.json` (offline artifacts). */
  precacheTotalGzipBytes?: number;
  /** Count of precached URLs grouped by lowercase extension (e.g. `.js`, `.html`). */
  precacheUrlCountsByExt?: Record<string, number>;
  /** Diagnostics for manifest entries that are directories, missing, or outside `dist/`. */
  precacheStorageErrors?: readonly string[];
  /** Per-chunk own gzip and unprecached static-import closure metrics for first-use chunks. */
  firstUseChunks?: readonly FirstUseChunkMetric[];
}

/**
 * Mode-specific soft warning ceiling for a first-use chunk's unprecached
 * static-import closure (ADR 0162). The strict artifact classifier supplies
 * `mode`; ambient build variables never override what an emitted artifact is
 * checked against.
 */
export function firstUseClosureWarnCeilingForMode(mode: CspBuildMode): number {
  return mode === 'agentic'
    ? AGENTIC_FIRST_USE_CLOSURE_WARN_GZIP_BYTES
    : FIRST_USE_CLOSURE_WARN_GZIP_BYTES;
}

export function defaultBundleBudgetForMode(mode: CspBuildMode): BundleBudget {
  return {
    entryGzipBytes: ENTRY_HARD_CEILING_GZIP_BYTES,
    bootGzipBytes: BOOT_HARD_CEILING_GZIP_BYTES,
    precachedGzipBytes: PRECACHE_JS_HARD_CEILING_GZIP_BYTES,
    precacheTotalRawBytes: PRECACHE_TOTAL_RAW_CEILING_BYTES,
    firstUseChunkWarnGzipBytes: FIRST_USE_CHUNK_WARN_GZIP_BYTES,
    firstUseChunkHardCeilingGzipBytes: FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES,
    firstUseClosureWarnGzipBytes: firstUseClosureWarnCeilingForMode(mode),
    firstUseClosureHardCeilingGzipBytes: FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES,
    forbiddenEntrySourcePrefixes: ENTRY_FORBIDDEN_SOURCE_PREFIXES,
    forbiddenBootSourcePrefixes: BOOT_FORBIDDEN_SOURCE_PREFIXES,
    forbiddenBootChunkNamePrefixes: BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES,
    forbiddenShippedSourcePrefixes: SHIPPED_FORBIDDEN_SOURCE_PREFIXES,
  };
}

// ── Desktop renderer table (`--desktop`) ─────────────────────────────────────
// The desktop app renders the agentic build (desktop/scripts/packagePlan.mjs WEB_ENV) from its own `app://` scheme
// on local disk, and it registers no service worker (desktop/src/main.ts omits `allowServiceWorkers`; the smoke
// check `service-worker-rejects` proves `register()` fails). So the two costs ADR 0162's web ceilings price are absent:
// no wire time (its 40 ms / 100 kB gzip term) and no install precache. What is left is V8 parse/eval, 10.71 ms /
// 100 kB gzip on Profile (b) (4x CPU throttle), and the size of the app package. The web tables, and the agentic web
// artifact checked without `--desktop` (nightly `Agentic bundle guard`), are unchanged.
// Measured on the desktop build of 63d0840bb0 (u-desktopbundle): entry 324.57 kB, boot 752.33 kB, install-precached
// JS 2,503.23 kB / 8.42 MB raw, largest first-use chunk 784.12 kB (agent-image-task), largest closure 2,137.19 kB
// (project-methods).

/** Desktop first-use chunk warn: ~64 ms eval on Profile (b); flags a chunk growing toward the hard cap. */
export const DESKTOP_FIRST_USE_CHUNK_WARN_GZIP_BYTES = 600 * KB;
/** Desktop first-use chunk hard cap: ~129 ms eval on Profile (b), a third of the 400 ms Doherty budget with no wire. */
export const DESKTOP_FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES = 1_200 * KB;
/** Desktop first-use closure warn: ~257 ms eval on Profile (b). */
export const DESKTOP_FIRST_USE_CLOSURE_WARN_GZIP_BYTES = 2_400 * KB;
/** Desktop first-use closure hard cap: ~321 ms eval on Profile (b), inside the 400 ms Doherty budget with no wire. */
export const DESKTOP_FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES = 3_000 * KB;
/** Desktop `assets/` JS: no install precache exists, so this only backstops app-package growth (~40% over today). */
export const DESKTOP_ASSETS_JS_BACKSTOP_GZIP_BYTES = 3_500 * KB;
/** Desktop precache-manifest URLs, raw: app-package backstop only (~66% over today's 8.42 MB). */
export const DESKTOP_PRECACHE_LIST_RAW_BACKSTOP_BYTES = 14_000 * KB;

/**
 * The desktop renderer's budget table: the agentic table with the wire- and install-priced ceilings replaced. Entry
 * and boot keep the web ceilings (start-up eval is paid on desktop too); every structural fence is unchanged.
 */
export function desktopBundleBudget(): BundleBudget {
  return {
    ...defaultBundleBudgetForMode('agentic'),
    precachedGzipBytes: DESKTOP_ASSETS_JS_BACKSTOP_GZIP_BYTES,
    precacheTotalRawBytes: DESKTOP_PRECACHE_LIST_RAW_BACKSTOP_BYTES,
    firstUseChunkWarnGzipBytes: DESKTOP_FIRST_USE_CHUNK_WARN_GZIP_BYTES,
    firstUseChunkHardCeilingGzipBytes: DESKTOP_FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES,
    firstUseClosureWarnGzipBytes: DESKTOP_FIRST_USE_CLOSURE_WARN_GZIP_BYTES,
    firstUseClosureHardCeilingGzipBytes: DESKTOP_FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES,
  };
}

/** The table a run checks: the mode's own, or with `--desktop` the desktop table, which only an agentic dist may use. */
export function bundleBudgetForRun(mode: CspBuildMode, desktop: boolean): BundleBudget {
  if (!desktop) return defaultBundleBudgetForMode(mode);
  if (mode !== 'agentic') {
    throw new Error(`--desktop checks the desktop renderer, which is the agentic build; this dist is ${mode}.`);
  }
  return desktopBundleBudget();
}

export function formatBundleBudgetLimits(budget: BundleBudget): string {
  return `entry <= ${kb(budget.entryGzipBytes)}, boot <= ${kb(budget.bootGzipBytes)}, precache JS <= ${kb(budget.precachedGzipBytes)} (storage <= ${mb(budget.precacheTotalRawBytes)} raw), first-use chunk warn > ${kb(budget.firstUseChunkWarnGzipBytes)} / fail > ${kb(budget.firstUseChunkHardCeilingGzipBytes)}, first-use closure warn > ${kb(budget.firstUseClosureWarnGzipBytes)} / fail > ${kb(budget.firstUseClosureHardCeilingGzipBytes)} gzip`;
}

export interface BundleBudget {
  entryGzipBytes: number;
  bootGzipBytes: number;
  precachedGzipBytes: number;
  precacheTotalRawBytes: number;
  firstUseChunkWarnGzipBytes: number;
  firstUseChunkHardCeilingGzipBytes: number;
  firstUseClosureWarnGzipBytes: number;
  firstUseClosureHardCeilingGzipBytes: number;
  /** Directory prefixes that must not appear among the entry chunk's sources. */
  forbiddenEntrySourcePrefixes: readonly string[];
  /**
   * Source prefixes that must not appear in ANY boot chunk (entry included).
   * The entry list above is additionally evaluated against the preloaded
   * chunks, so evicted graphs cannot re-enter boot through shared preloaded
   * chunks without touching the entry chunk.
   */
  forbiddenBootSourcePrefixes: readonly string[];
  /** Chunk-name prefixes that must never appear in the modulepreload list. */
  forbiddenBootChunkNamePrefixes: readonly string[];
  /** Test-and-harness-only source prefixes forbidden from every emitted chunk. */
  forbiddenShippedSourcePrefixes?: readonly string[];
}

export interface WasmArtifactSize {
  rawBytes: number;
  gzipBytes: number;
  sha256: string;
}

export interface WasmReport {
  /** Paths relative to dist/, using forward slashes. */
  files: Record<string, WasmArtifactSize>;
}

export interface WasmBudget {
  totalRawBytes: number;
  totalGzipBytes: number;
  rawDecoderRawBytes: number;
  rawDecoderGzipBytes: number;
  approvedArtifacts: Readonly<Record<string, string>>;
  /**
   * Feature modules checked by {@link evaluateLazyWasmModules}. When set, every hashed `<stem>-<hash>.wasm` asset is
   * left out of the LiteRT allowlist and totals here (that evaluator accepts or rejects it), so feature modules cannot
   * spend LiteRT's headroom. Absent = the pre-amendment rule (every file must be on the allowlist).
   */
  lazyModules?: readonly LazyWasmModule[];
}

/** SHA-256 values keyed by paths relative to dist/. */
export type HashedArtifactReport = Readonly<Record<string, string>>;

export interface PrecacheReport {
  /**
   * True when this dist is the standalone/PWA artifact. The hosted build
   * deletes `manifest.webmanifest` and replaces sw.js with a self-unregistering
   * kill switch, so it has no install precache to guard.
   */
  offlineArtifact: boolean;
  /**
   * Scope-relative URLs parsed from dist/precache-manifest.json, or null when
   * the file is absent or unreadable.
   */
  urls: string[] | null;
}

export interface PrecachePolicy {
  /** Path segments whose assets must be fetched on first use, never warmed. */
  onDemandPathSegments: readonly string[];
  /** File extensions (lower-case, dot-prefixed) held to the same rule. */
  onDemandExtensions: readonly string[];
}

const kb = (bytes: number): string => `${(bytes / KB).toFixed(2)} kB`;
const mb = (bytes: number): string => `${(bytes / MB).toFixed(2)} MB`;
const signedKb = (bytes: number): string => `${bytes >= 0 ? '+' : ''}${(bytes / KB).toFixed(2)} kB`;
const pct = (value: number, ceiling: number): string =>
  ceiling > 0 ? `${((value / ceiling) * 100).toFixed(1)}%` : '0.0%';

/** RAW decoder artifacts use a dedicated root so precache and budget policy do not depend on hashes. */
export function isRawDecoderWasmPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '');
  return normalized.startsWith('raw-wasm/') || normalized.includes('/raw-wasm/');
}

/** Pure WASM budget evaluation, independent from the JavaScript chunk graph. */
export function evaluateWasmBudget(report: WasmReport, budget: WasmBudget): string[] {
  const allEntries = Object.entries(report.files);
  if (allEntries.length === 0) {
    return ['No WebAssembly artifacts were found in dist — did the complete production build run?'];
  }
  // With feature modules declared, every hashed asset is judged (once) by evaluateLazyWasmModules instead.
  const entries = budget.lazyModules === undefined
    ? allEntries
    : allEntries.filter(([path]) => lazyWasmAssetStem(path) === null);

  const totalRaw = entries.reduce((sum, [, size]) => sum + size.rawBytes, 0);
  const totalGzip = entries.reduce((sum, [, size]) => sum + size.gzipBytes, 0);
  const rawDecoderEntries = entries.filter(([path]) => isRawDecoderWasmPath(path));
  const rawDecoderRaw = rawDecoderEntries.reduce((sum, [, size]) => sum + size.rawBytes, 0);
  const rawDecoderGzip = rawDecoderEntries.reduce((sum, [, size]) => sum + size.gzipBytes, 0);
  const errors: string[] = [];

  for (const [path, size] of entries) {
    const expectedDigest = budget.approvedArtifacts[path];
    if (expectedDigest === undefined) {
      errors.push(
        `Unapproved WebAssembly artifact ${path} (${kb(size.rawBytes)} raw, SHA-256 ${size.sha256}).`,
      );
    } else if (size.sha256 !== expectedDigest) {
      errors.push(
        `Approved WebAssembly path ${path} has SHA-256 ${size.sha256}, expected ${expectedDigest}.`,
      );
    }
  }
  for (const path of Object.keys(budget.approvedArtifacts)) {
    if (report.files[path] === undefined) {
      errors.push(`Approved WebAssembly artifact ${path} is missing from dist.`);
    }
  }

  if (totalRaw > budget.totalRawBytes) {
    errors.push(
      `Total WebAssembly is ${kb(totalRaw)} raw across ${entries.length.toString()} files, over the ${kb(
        budget.totalRawBytes,
      )} budget by ${kb(totalRaw - budget.totalRawBytes)}.`,
    );
  }
  if (totalGzip > budget.totalGzipBytes) {
    errors.push(
      `Total WebAssembly is ${kb(totalGzip)} gzip across ${entries.length.toString()} files, over the ${kb(
        budget.totalGzipBytes,
      )} budget by ${kb(totalGzip - budget.totalGzipBytes)}.`,
    );
  }
  if (rawDecoderRaw > budget.rawDecoderRawBytes) {
    errors.push(
      `RAW decoder WebAssembly is ${kb(rawDecoderRaw)} raw across ${rawDecoderEntries.length.toString()} files, over the ${kb(
        budget.rawDecoderRawBytes,
      )} budget. First: ${rawDecoderEntries[0]?.[0] ?? 'unknown'}.`,
    );
  }
  if (rawDecoderGzip > budget.rawDecoderGzipBytes) {
    errors.push(
      `RAW decoder WebAssembly is ${kb(rawDecoderGzip)} gzip across ${rawDecoderEntries.length.toString()} files, over the ${kb(
        budget.rawDecoderGzipBytes,
      )} budget.`,
    );
  }

  return errors;
}

/**
 * Stem of a hashed, lazily fetched WASM asset: `<dir>/<stem>-<8-char hash>.wasm`, as Vite emits it under `assets/`
 * (main thread) or the worker asset root (`workerOutputFileName('asset')`). The fixed-name `litert-wasm/` and
 * `raw-wasm/` roots are never feature modules; they stay with {@link evaluateWasmBudget}.
 */
export function lazyWasmAssetStem(path: string): string | null {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '');
  if (isRawDecoderWasmPath(normalized) || normalized.startsWith('litert-wasm/')) return null;
  const match = /(?:^|\/)([^/]+?)-[A-Za-z0-9_-]{8}\.wasm$/u.exec(normalized);
  return match ? match[1]! : null;
}

const sourceStem = (sourcePath: string): string => basename(sourcePath).replace(/\.wasm$/u, '');

/** Emitted hashed `.wasm` files whose digest and stem match a listed feature module. */
export function matchLazyWasmModules(
  report: WasmReport,
  modules: readonly LazyWasmModule[],
): { matched: Record<string, LazyWasmModule> } {
  const matched: Record<string, LazyWasmModule> = {};
  for (const [path, size] of Object.entries(report.files)) {
    const stem = lazyWasmAssetStem(path);
    if (stem === null) continue;
    const module = modules.find((candidate) => candidate.sha256 === size.sha256);
    if (module && stem === sourceStem(module.sourcePath)) matched[path] = module;
  }
  return { matched };
}

export interface LazyWasmContext {
  /** Text of every entry/boot chunk (and index.html), keyed by dist-relative path; a module named in one fails. */
  readonly bootTexts: Readonly<Record<string, string>>;
  /** Install-precache URLs, or null for a build with no install precache (hosted kill switch). */
  readonly precacheUrls: readonly string[] | null;
}

/**
 * ADR 0011 (2026-12-11) feature-module rule. Every hashed `.wasm` asset must be a listed module (digest + stem),
 * emitted at most once (shared by the page and workers), within its own budget and the per-module ceiling, the
 * modules together within the shared caps (a `reviewedCodec` answers to its own budget alone), never named by a boot
 * chunk or index.html, and out of the install precache above {@link LAZY_WASM_PRECACHE_MAX_GZIP_BYTES}. Every listed
 * module must be emitted. The fixed-name LiteRT and raw-wasm roots are left to {@link evaluateWasmBudget}.
 */
export function evaluateLazyWasmModules(
  report: WasmReport,
  modules: readonly LazyWasmModule[],
  context: LazyWasmContext,
): string[] {
  const errors: string[] = [];
  const { matched } = matchLazyWasmModules(report, modules);
  for (const [path, size] of Object.entries(report.files)) {
    const stem = lazyWasmAssetStem(path);
    if (stem === null || matched[path] !== undefined) continue;
    const sameStem = modules.find((module) => sourceStem(module.sourcePath) === stem);
    errors.push(
      sameStem
        ? `Lazy WebAssembly module ${path} (${sameStem.feature}) has SHA-256 ${size.sha256}, expected ${sameStem.sha256}; ${sameStem.reviewedCodec ? 'review the new package version under ADR 0011' : `rebuild with ${dirname(sameStem.sourcePath)}/build.sh`} and update LAZY_WASM_MODULES in the same commit.`
        : `Unlisted lazy WebAssembly asset ${path} (${kb(size.rawBytes)} raw, SHA-256 ${size.sha256}); add it to LAZY_WASM_MODULES under ADR 0011's 2026-12-11 rule.`,
    );
  }
  let totalRaw = 0;
  let totalGzip = 0;
  const emitted = new Set<LazyWasmModule>();
  for (const [path, module] of Object.entries(matched)) {
    const size = report.files[path]!;
    if (emitted.has(module)) {
      errors.push(`Lazy WebAssembly module ${module.feature} is emitted more than once (${path}); every lazy module ships one copy that the page and workers share.`);
    }
    emitted.add(module);
    if (!module.reviewedCodec) {
      totalRaw += size.rawBytes;
      totalGzip += size.gzipBytes;
    }
    const rawCap = module.reviewedCodec ? module.rawBudgetBytes : Math.min(module.rawBudgetBytes, LAZY_WASM_MODULE_MAX_RAW_BYTES);
    const gzipCap = module.reviewedCodec ? module.gzipBudgetBytes : Math.min(module.gzipBudgetBytes, LAZY_WASM_MODULE_MAX_GZIP_BYTES);
    if (size.rawBytes > rawCap) {
      errors.push(`Lazy WebAssembly module ${module.feature} (${path}) is ${kb(size.rawBytes)} raw, over its ${kb(rawCap)} budget.`);
    }
    if (size.gzipBytes > gzipCap) {
      errors.push(`Lazy WebAssembly module ${module.feature} (${path}) is ${kb(size.gzipBytes)} gzip, over its ${kb(gzipCap)} budget.`);
    }
    const file = basename(path);
    for (const [bootPath, text] of Object.entries(context.bootTexts)) {
      if (text.includes(file)) {
        errors.push(`Lazy WebAssembly module ${module.feature} (${path}) is referenced from ${bootPath}; it must load on first use, not at startup.`);
      }
    }
    if (
      size.gzipBytes > LAZY_WASM_PRECACHE_MAX_GZIP_BYTES &&
      context.precacheUrls?.some((url) => url.replace(/^\.?\/+/u, '') === path)
    ) {
      errors.push(
        `Lazy WebAssembly module ${module.feature} (${path}) is ${kb(size.gzipBytes)} gzip and in the install precache; modules over ${kb(LAZY_WASM_PRECACHE_MAX_GZIP_BYTES)} gzip load on first use only.`,
      );
    }
  }
  for (const module of modules) {
    if (!emitted.has(module)) {
      errors.push(`Listed lazy WebAssembly module ${module.feature} (${module.sourcePath}, SHA-256 ${module.sha256}) is missing from dist.`);
    }
  }
  if (totalRaw > LAZY_WASM_TOTAL_RAW_BUDGET_BYTES) {
    errors.push(`Lazy WebAssembly modules total ${kb(totalRaw)} raw, over the shared ${kb(LAZY_WASM_TOTAL_RAW_BUDGET_BYTES)} budget.`);
  }
  if (totalGzip > LAZY_WASM_TOTAL_GZIP_BUDGET_BYTES) {
    errors.push(`Lazy WebAssembly modules total ${kb(totalGzip)} gzip, over the shared ${kb(LAZY_WASM_TOTAL_GZIP_BUDGET_BYTES)} budget.`);
  }
  return errors;
}

/** The LiteRT directory is an exact reviewed set, including the minified loader JavaScript. */
export function evaluateLiteRtRuntimeArtifacts(
  report: HashedArtifactReport,
  approved: Readonly<Record<string, string>> = APPROVED_LITERT_RUNTIME_ARTIFACTS,
): string[] {
  const errors: string[] = [];
  for (const [path, digest] of Object.entries(report)) {
    const expected = approved[path];
    if (expected === undefined) errors.push(`Unapproved LiteRT runtime artifact ${path}.`);
    else if (digest !== expected) errors.push(`LiteRT runtime artifact ${path} has SHA-256 ${digest}, expected ${expected}.`);
  }
  for (const path of Object.keys(approved)) {
    if (report[path] === undefined) errors.push(`Approved LiteRT runtime artifact ${path} is missing from dist.`);
  }
  return errors;
}

/**
 * Pure install-precache membership evaluation. Returns human-readable
 * violations (empty when the manifest is clean, or when this artifact has no
 * offline worker at all).
 */
export function evaluatePrecacheManifest(
  report: PrecacheReport,
  policy: PrecachePolicy,
): string[] {
  // Hosted artifacts ship the cache-clearing kill switch instead of the offline
  // worker; there is no install precache to police.
  if (!report.offlineArtifact) return [];

  if (report.urls === null) {
    return [
      'The standalone build emitted no readable dist/precache-manifest.json — the install-precache guard cannot run. Did vite.config.ts stop writing it?',
    ];
  }
  if (report.urls.length === 0) {
    return ['dist/precache-manifest.json is empty — the offline shell would not be cached at all.'];
  }

  const errors: string[] = [];
  for (const shell of ['./', './index.html']) {
    if (!report.urls.includes(shell)) {
      errors.push(`dist/precache-manifest.json is missing the shell entry "${shell}".`);
    }
  }

  for (const url of report.urls) {
    const normalized = url.replace(/\\/g, '/').replace(/^\.?\/+/, '');
    if (isInstallPrecachedImageDecodeAssetPath(normalized)) continue;
    const segment = policy.onDemandPathSegments.find((candidate) => normalized.startsWith(candidate));
    if (segment !== undefined) {
      errors.push(
        `Install precache lists ${url}, but ${segment} is fetched on first use (every client re-downloads the whole manifest on every deploy). Filter it in scripts/sw-build.ts.`,
      );
      continue;
    }
    const extension = policy.onDemandExtensions.find((candidate) =>
      normalized.toLowerCase().endsWith(candidate),
    );
    if (extension !== undefined) {
      errors.push(
        `Install precache lists ${url}, but ${extension} assets are fetched on first use (every client re-downloads the whole manifest on every deploy). Filter it in scripts/sw-build.ts.`,
      );
    }
  }

  return errors;
}

/**
 * STATIC import specifiers only — `import ... from "x"`, bare `import "x"`, and
 * `export ... from "x"`. Deliberately NOT `import("x")`: a dynamic import of a
 * first-use root is the whole point of that root existing.
 */
export function parseStaticImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  // `from"x"` / `from 'x'` covers `import{a}from"x"`, `import*as n from"x"`,
  // and `export{a}from"x"`. `import"x"` covers the side-effect-only form.
  // Neither can match `import("x")`, which has a parenthesis where these
  // patterns require a quote.
  for (const match of source.matchAll(/\bfrom\s*["']([^"']+)["']/g)) specifiers.push(match[1]);
  for (const match of source.matchAll(/\bimport\s*["']([^"']+)["']/g)) specifiers.push(match[1]);
  return specifiers;
}

/**
 * The install-precache DEPENDENCY guard.
 *
 * `evaluatePrecacheManifest` above proves no first-use root is *listed* in the
 * manifest. That is necessary but not sufficient: it cannot see a precached
 * chunk that hard-depends on one. If an install-precached chunk STATICALLY
 * imports `agent-lazy/…` (or any other on-demand root), the service worker
 * warms the importer but deliberately never warms the import — so the first
 * offline use of that surface fails to resolve its own module graph and the
 * whole precached chunk fails to evaluate. The visitor does not lose one
 * optional row; they lose the feature that chunk implements.
 *
 * Every byte fence stays green through that regression, and so does the
 * boot-set shape guard, which reads only the entry chunk and the modulepreload
 * list — a dynamically-imported precached chunk such as CommandPalette-*.js is
 * in neither set. This guard is the one that sees it. It was written after
 * turning `commandPaletteAgentOffer.ts`'s debounced `await import()` into a
 * static import produced exactly this shape with a fully green gate.
 *
 * The rule is one-directional and matches how these roots are built: precached
 * → on-demand static edges are banned; dynamic edges are the intended
 * mechanism, and on-demand → precached edges are fine (the importer is only
 * ever fetched after the shell it depends on is already cached).
 */
export function evaluatePrecacheStaticImportBoundary(
  artifacts: Record<string, string>,
  report: PrecacheReport,
  policy: PrecachePolicy,
): string[] {
  if (!report.offlineArtifact || report.urls === null) return [];

  const normalize = (url: string): string => url.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  const precached = new Set(report.urls.map(normalize));
  const errors: string[] = [];

  for (const [path, source] of Object.entries(artifacts)) {
    if (!precached.has(path)) {
      if (isInstallPrecachedImageDecodeAssetPath(path)) {
        errors.push(`Install precache is missing ${path}, which is required for the first offline Open File.`);
      }
      continue;
    }
    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    for (const specifier of parseStaticImportSpecifiers(source)) {
      if (!specifier.startsWith('.')) continue;
      // Resolve the relative specifier against the importer's directory.
      const segments = directory === '' ? [] : directory.split('/');
      for (const part of specifier.split('/')) {
        if (part === '.' || part === '') continue;
        if (part === '..') segments.pop();
        else segments.push(part);
      }
      const resolved = segments.join('/');
      if (isInstallPrecachedImageDecodeAssetPath(resolved) && precached.has(resolved)) continue;
      const root = policy.onDemandPathSegments.find((candidate) => resolved.startsWith(candidate));
      if (root !== undefined) {
        errors.push(
          `Install-precached ${path} STATICALLY imports ${resolved}, but ${root} is never warmed at install — the first offline use of that surface would fail to resolve this chunk's module graph. Reach it with await import() instead, or the root has stopped being first-use.`,
        );
      }
    }
  }

  return errors;
}


// ── Precache orphans ──────────────────────────────────────────────────────────

/** One reviewed install-precached chunk that no precached code reaches, and why it stays precached. */
export interface PrecacheOrphanAllowance {
  /** Hash-free dist path, as `logicalChunkStem` prints it (e.g. `worker-lazy/codec-worker-export`). */
  readonly stem: string;
  readonly reason: string;
}

/**
 * Reviewed precache orphans. Add an entry only when the chunk must stay precached for a reason the chunk graph cannot
 * show; otherwise pin its modules into a first-use chunk their importers already load.
 */
export const PRECACHE_ORPHAN_ALLOWANCES: readonly PrecacheOrphanAllowance[] = Object.freeze([]);

/**
 * Orphans below this size each are tolerated without an allowance, up to the total below: Rollup names these tiny
 * cross-root leaves after whichever module it likes, so an allowance by name would break on unrelated edits, and each
 * would cost every importer an extra request on its own.
 */
export const PRECACHE_ORPHAN_SMALL_CHUNK_GZIP_BYTES = 1 * KB;
export const PRECACHE_ORPHAN_SMALL_TOTAL_GZIP_BYTES = 5 * KB;

export interface PrecacheOrphanChunk {
  readonly path: string;
  readonly stem: string;
  readonly gzipBytes: number;
  /** Every emitted JS file that names this chunk (all unprecached, or themselves unreachable offline). */
  readonly referencedBy: readonly string[];
}

const EMITTED_JS_BASENAME = /[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.js/g;

/**
 * Basenames an emitted file references. Vite's `__vite__mapDeps` preload list is dropped first: it names every chunk a
 * dynamic import will need, so it would make each dependency of a first-use chunk look reached by its precached caller.
 */
function referencedJsBasenames(source: string): Set<string> {
  const withoutPreloadLists = source.replace(/\bm\.f=\[[^\]]*\]/g, '');
  return new Set(withoutPreloadLists.match(EMITTED_JS_BASENAME) ?? []);
}

/**
 * Install-precached JS chunks that offline code can never run: not reachable from index.html through precached files.
 * Reachability counts every way an emitted file names another (static import, `import()`, worker `new URL`), so a
 * chunk is an orphan only when every file that names it is itself unprecached or unreachable. Such a chunk costs every
 * install its bytes and buys nothing offline, because whatever imports it must be fetched online first.
 */
export function findPrecacheOrphanChunks(
  artifacts: Readonly<Record<string, string>>,
  report: PrecacheReport,
  indexHtml: string,
): PrecacheOrphanChunk[] {
  if (!report.offlineArtifact || report.urls === null) return [];
  const normalize = (url: string): string => url.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  const precached = new Set(report.urls.map(normalize).filter((url) => url.endsWith('.js') && url in artifacts && !HEAD_SCRIPTS.includes(url)));
  const pathsByBasename = new Map<string, string[]>();
  for (const path of Object.keys(artifacts)) {
    const basename = path.slice(path.lastIndexOf('/') + 1);
    pathsByBasename.set(basename, [...(pathsByBasename.get(basename) ?? []), path]);
  }
  const targetsOf = (source: string): string[] =>
    [...referencedJsBasenames(source)].flatMap((basename) => pathsByBasename.get(basename) ?? []);

  const reachable = new Set<string>();
  const queue = targetsOf(indexHtml).filter((path) => precached.has(path));
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (reachable.has(current)) continue;
    reachable.add(current);
    for (const next of targetsOf(artifacts[current] ?? '')) {
      if (precached.has(next) && !reachable.has(next)) queue.push(next);
    }
  }

  const orphans = [...precached].filter((path) => !reachable.has(path)).sort();
  if (orphans.length === 0) return [];
  const orphanSet = new Set(orphans);
  const referencedBy = new Map<string, Set<string>>(orphans.map((path) => [path, new Set<string>()]));
  for (const [path, source] of Object.entries(artifacts)) {
    for (const target of targetsOf(source)) {
      if (target !== path && orphanSet.has(target)) referencedBy.get(target)!.add(path);
    }
  }
  return orphans.map((path) => ({
    path,
    stem: logicalChunkStem(path),
    gzipBytes: measureGzipBytes(new TextEncoder().encode(artifacts[path] ?? '')),
    referencedBy: [...referencedBy.get(path)!].sort(),
  }));
}

/**
 * The precache-orphan guard. Fails on an orphan of PRECACHE_ORPHAN_SMALL_CHUNK_GZIP_BYTES or more that is not on the
 * allowance list, and when the unallowed small ones together reach PRECACHE_ORPHAN_SMALL_TOTAL_GZIP_BYTES. Written
 * after Rollup parked a 10 kB shared chunk of Ask and Jobs-dialog modules in `assets/`, where it was precached while
 * only first-use chunks imported it, with every other fence green.
 */
export function evaluatePrecacheOrphanChunks(
  orphans: readonly PrecacheOrphanChunk[],
  allowances: readonly PrecacheOrphanAllowance[] = PRECACHE_ORPHAN_ALLOWANCES,
): string[] {
  const allowed = new Set(allowances.map((allowance) => allowance.stem));
  const errors: string[] = [];
  let smallTotal = 0;
  const small: string[] = [];
  for (const orphan of orphans) {
    if (allowed.has(orphan.stem)) continue;
    const importers = orphan.referencedBy.length > 0 ? orphan.referencedBy.join(', ') : 'nothing';
    if (orphan.gzipBytes >= PRECACHE_ORPHAN_SMALL_CHUNK_GZIP_BYTES) {
      errors.push(
        `Install-precached ${orphan.path} (${kb(orphan.gzipBytes)} gzip) is reached only from unprecached chunks (${importers}): every install pays for it and offline code can never run it. Pin its modules into a first-use chunk its importers already load, or add a reviewed entry to PRECACHE_ORPHAN_ALLOWANCES.`,
      );
    } else {
      smallTotal += orphan.gzipBytes;
      small.push(orphan.path);
    }
  }
  if (smallTotal >= PRECACHE_ORPHAN_SMALL_TOTAL_GZIP_BYTES) {
    errors.push(
      `Small install-precached orphans total ${kb(smallTotal)} gzip (limit ${kb(PRECACHE_ORPHAN_SMALL_TOTAL_GZIP_BYTES)}): ${small.join(', ')}. Each is reached only from unprecached chunks; pin the largest into first-use chunks their importers already load.`,
    );
  }
  return errors;
}

/**
 * Resolve one emitted-artifact reference against the directory of the file that
 * contains it, producing a dist-relative path.
 *
 * Extracted unchanged from `evaluatePrecacheStaticImportBoundary` so the worker
 * routing guard below resolves references exactly the way the static-import
 * boundary does. A leading slash is an absolute reference from the dist root —
 * a form Rollup never emits under a relative base, but one a hand-written
 * worker URL can use, and resolving it relatively would classify it into
 * whatever directory happened to contain the reference.
 */
function resolveEmittedReference(directory: string, specifier: string): string {
  const segments = specifier.startsWith('/') || directory === '' ? [] : directory.split('/');
  for (const part of specifier.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return segments.join('/');
}

/**
 * The worker-output routing guard, arm 1: the configured file-name patterns.
 *
 * Vite builds Workers in a SEPARATE Rollup pass whose output file names come
 * from `config.worker.rollupOptions.output` and never from
 * `build.rollupOptions` — `bundleWorkerEntry` in the installed Vite 6.4.3
 * (`node_modules/vite/dist/node/chunks/dep-Dm0c1Wj2.js`) calls
 * `bundle.generate()` with its own assets-rooted defaults for all three kinds
 * and spreads the repo's output config over them. So a kind that is dropped,
 * renamed, or misspelled does not fail loudly; it silently reverts to the
 * install-precached root, and every byte fence here stays green while the
 * install cost of an optional heavy graph becomes mandatory. Measured with a
 * throwaway probe on 2026-09-11, before this guard existed: a Worker importing
 * the whole-layer CPU kernels added 14.30 kB gzip to install precache
 * (1108.70 to 1123.01 kB) and one precache URL, and the gate printed OK.
 *
 * This arm re-derives the three patterns `vite.config.ts` builds its worker
 * output from and fails if any stops resolving under a reviewed on-demand root.
 * It is deliberately independent of whether a worker exists — arm 2 below reads
 * real artifacts and is therefore vacuous until the first worker ships, while
 * this arm holds the policy from the day it is written. That the config
 * actually USES these patterns is the fourth registration test's job
 * (`scripts/vite.config.chunk-policy.test.ts`).
 */
export function evaluateWorkerOutputRouting(
  fileNames: Readonly<Record<WorkerOutputFileKind, string>>,
  policy: PrecachePolicy,
): string[] {
  const errors: string[] = [];
  for (const kind of WORKER_OUTPUT_FILE_KINDS) {
    const pattern = (fileNames[kind] ?? '').replace(/\\/g, '/').replace(/^\.?\/+/, '');
    if (pattern === '') {
      errors.push(
        `Worker ${kind} output has no configured file name, so Vite's own install-precached assets/ default applies. Route it through workerOutputFileName('${kind}') in scripts/chunk-policy.ts.`,
      );
      continue;
    }
    if (!policy.onDemandPathSegments.some((segment) => pattern.startsWith(segment))) {
      errors.push(
        `Worker ${kind} output is routed to "${pattern}", which is under no PRECACHE_ON_DEMAND_PATH_SEGMENTS root — the service worker would warm it into every install. A Worker is the heavy, optional, off-main-thread half of a feature; route it to a reserved first-use root instead (AGENTS.md, the heavy-optional-code guardrail).`,
      );
    }
  }
  return errors;
}

/**
 * The worker-output routing guard, arm 2: real emitted artifacts.
 *
 * Config that looks right and emits wrong is the entire failure mode here, so
 * this arm never reads the config. It walks every emitted JavaScript file for
 * `new Worker(...)` and `new SharedWorker(...)`, resolves the URL literal each
 * construction is handed against the EMITTING chunk's own directory, and fails
 * if the result is not under a reviewed on-demand root. Resolving relatively is
 * not optional: Vite writes worker URLs relative to the chunk that constructs
 * them, so a worker sitting beside its importer in `assets/` is referenced by
 * bare file name, with no directory in the literal at all.
 *
 * Scope, stated because a scan must state one. It classifies a construction
 * whose URL is a literal — Vite's own `new URL(..., import.meta.url)` form and
 * a hand-written string both qualify. A construction handed a blob:, data:, or
 * computed URL carries no emitted path to classify and is skipped; it also
 * cannot put bytes in a precached root, because it emits no separate file.
 */
export function evaluateWorkerArtifactRouting(
  artifacts: Record<string, string>,
  policy: PrecachePolicy,
): string[] {
  const errors: string[] = [];
  for (const [path, source] of Object.entries(artifacts)) {
    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const constructions = /\bnew\s+(?:Shared)?Worker\s*\(/g;
    for (let match = constructions.exec(source); match; match = constructions.exec(source)) {
      // The URL is the first argument, so the first path-shaped literal after
      // the opening parenthesis is it. The window is wide enough for Vite's
      // `"" + new URL(..., import.meta.url).href` wrapper and narrow enough
      // that a later, unrelated literal cannot be mistaken for one.
      const reference = /["'`]([^"'`]*\.js)["'`]/.exec(source.slice(match.index, match.index + 240));
      if (!reference) continue;
      const resolved = resolveEmittedReference(directory, reference[1]);
      if (policy.onDemandPathSegments.some((segment) => resolved.startsWith(segment))) continue;
      errors.push(
        `${path} constructs a Worker from "${reference[1]}" (dist/${resolved}), which is under no PRECACHE_ON_DEMAND_PATH_SEGMENTS root — the service worker warms it into every install, making an optional off-main-thread graph a mandatory download for everyone. Vite routes worker output through config.worker.rollupOptions.output, whose default is the install-precached assets/ root; see workerOutputFileName in scripts/chunk-policy.ts.`,
      );
    }
  }
  return errors;
}

/** One declared root's contribution to the startup-residency inventory. */
export interface StartupResidentRootMeasurement {
  chunkPathPrefix: string;
  /** Emitted chunks the prefix matched. Empty means the declaration is stale. */
  matchedChunkPaths: string[];
  /** Chunks this root adds that nothing measured before it already pulled. */
  addedChunkPaths: string[];
  addedGzipBytes: number;
}

/**
 * What a cold load actually fetches, measured rather than assumed.
 *
 * Three sets, each strictly containing the last:
 *   bootChunkPaths   — what index.html lists (the figure BOOT fences).
 *   bootClosurePaths — plus anything those chunks statically import.
 *   residentChunkPaths — plus every declared startup-resident root's closure.
 */
export interface StartupResidencySummary {
  bootChunkPaths: string[];
  bootGzipBytes: number;
  bootClosurePaths: string[];
  bootClosureGzipBytes: number;
  roots: StartupResidentRootMeasurement[];
  residentChunkPaths: string[];
  residentGzipBytes: number;
}

/**
 * The startup-residency inventory.
 *
 * Walks the emitted chunk graph the same way `evaluatePrecacheStaticImportBoundary`
 * does — `parseStaticImportSpecifiers` (static edges only; a dynamic import is
 * the thing a first-use root exists for) resolved with `resolveEmittedReference`
 * against the importing chunk's own directory — and takes the transitive closure
 * from two seeds: the boot set index.html names, and every declared
 * unconditionally-mounted dynamic root.
 *
 * Bytes come from the report's own per-chunk gzip figures rather than being
 * recomputed, so the total is summed from exactly the numbers ENTRY, BOOT,
 * PRECACHED and the on-demand aggregates are summed from. An unmeasured chunk
 * contributes zero and is listed, never silently skipped.
 */
export function summarizeStartupResidency(
  report: BundleReport,
  artifacts: Readonly<Record<string, string>>,
  roots: readonly StartupResidentDynamicRoot[],
): StartupResidencySummary {
  const gzipByPath = new Map(Object.entries(report.precachedImageDecodeChunkGzipBytes ?? {}));
  for (const [name, bytes] of Object.entries(report.chunkGzipBytes)) {
    gzipByPath.set(`assets/${name}`, bytes);
  }
  for (const grouped of [report.onDemandChunkGzipBytes, report.nonAgentOnDemandChunkGzipBytes]) {
    for (const [root, chunks] of Object.entries(grouped)) {
      for (const [name, bytes] of Object.entries(chunks)) gzipByPath.set(`${root}/${name}`, bytes);
    }
  }

  const staticEdges = new Map<string, string[]>();
  for (const [path, source] of Object.entries(artifacts)) {
    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const edges = new Set<string>();
    for (const specifier of parseStaticImportSpecifiers(source)) {
      if (!specifier.startsWith('.') && !specifier.startsWith('/')) continue;
      const resolved = resolveEmittedReference(directory, specifier);
      if (resolved in artifacts) edges.add(resolved);
    }
    staticEdges.set(path, [...edges]);
  }

  const closure = (seeds: readonly string[], seen: Set<string>): Set<string> => {
    const pending = [...seeds];
    while (pending.length > 0) {
      const next = pending.pop();
      if (next === undefined || seen.has(next)) continue;
      seen.add(next);
      for (const edge of staticEdges.get(next) ?? []) if (!seen.has(edge)) pending.push(edge);
    }
    return seen;
  };
  const bytesOf = (paths: Iterable<string>): number => {
    let sum = 0;
    for (const path of paths) sum += gzipByPath.get(path) ?? 0;
    return sum;
  };

  const bootChunkPaths = report.bootChunks.map((name) => `assets/${name}`);
  const resident = closure(bootChunkPaths, new Set<string>());
  const bootClosurePaths = [...resident].sort();

  const measurements: StartupResidentRootMeasurement[] = [];
  for (const root of roots) {
    const matchedChunkPaths = Object.keys(artifacts)
      .filter((path) => path.startsWith(root.chunkPathPrefix))
      .sort();
    const before = new Set(resident);
    closure(matchedChunkPaths, resident);
    const addedChunkPaths = [...resident].filter((path) => !before.has(path)).sort();
    measurements.push({
      chunkPathPrefix: root.chunkPathPrefix,
      matchedChunkPaths,
      addedChunkPaths,
      addedGzipBytes: bytesOf(addedChunkPaths),
    });
  }

  const residentChunkPaths = [...resident].sort();
  return {
    bootChunkPaths,
    bootGzipBytes: bytesOf(bootChunkPaths),
    bootClosurePaths,
    bootClosureGzipBytes: bytesOf(bootClosurePaths),
    roots: measurements,
    residentChunkPaths,
    residentGzipBytes: bytesOf(residentChunkPaths),
  };
}

/**
 * Four arms that keep the inventory above honest. None of them is a byte fence
 * and none of them can be satisfied by raising a number.
 *
 * NO STARTUP BYTE BUDGET IS DEFINED, deliberately. Every startup-resident chunk
 * today is under `assets/`, so startup residency is a subset of install
 * precache, and PRECACHED bounds it with far less headroom than any startup
 * fence would have. A fence that can never fire before an existing one is
 * decoration that still demands a reprice argument on every merge. Arm 2 is
 * what makes that containment a proven invariant instead of a lucky fact, and
 * it is the arm that matters: it is the one hole neither BOOT nor PRECACHED nor
 * the on-demand aggregates can see.
 *
 *   1. STALE DECLARATION — a declared root matching no emitted chunk. The
 *      failure mode this catches is a rename: the mount site is unchanged, the
 *      bytes are unchanged, and the reported total silently improves.
 *   2. RESIDENCY ESCAPE — a startup-resident chunk under a first-use root.
 *      Those roots are excluded from install precache and charged to an
 *      on-demand aggregate documented as "a visitor who never opens it pays
 *      zero". A chunk the first render pass fetches unconditionally makes that
 *      sentence false. BOOT cannot see it (not preloaded), PRECACHED cannot see
 *      it (not precached), and the on-demand aggregate counts it while
 *      mis-describing who pays. `evaluatePrecacheStaticImportBoundary` does not
 *      reach it either: that guard bans a precached chunk STATICALLY importing
 *      a first-use root, and this shape is a dynamic import, which is exactly
 *      what it deliberately permits.
 *   3. DECLARATION OBSOLETE — a declared root all of whose chunks are already
 *      in the boot closure. It is a static import now, BOOT already counts it,
 *      and the declaration describes a boundary that no longer exists.
 *   4. BOOT SET INCOMPLETE — a chunk the boot set statically imports that
 *      index.html does not preload. The browser must fetch it before the boot
 *      graph can evaluate, so BOOT would be under-reporting its own figure.
 *      Zero on every build measured so far; it holds the property that makes
 *      the reported BOOT number complete for static edges.
 */
export function evaluateStartupResidency(
  summary: StartupResidencySummary,
  roots: readonly StartupResidentDynamicRoot[],
  policy: PrecachePolicy,
): string[] {
  const errors: string[] = [];
  const bootClosure = new Set(summary.bootClosurePaths);

  for (const root of roots) {
    const measured = summary.roots.find(
      (candidate) => candidate.chunkPathPrefix === root.chunkPathPrefix,
    );
    if (!measured || measured.matchedChunkPaths.length === 0) {
      errors.push(
        `Startup-resident root "${root.chunkPathPrefix}" matched no emitted chunk, so its bytes have dropped out of the startup-residency inventory while nothing proved they stopped being fetched. Re-point the prefix at the chunk Rollup now emits, or delete the entry if the mount really did become conditional. Declared because: ${root.reason}`,
      );
      continue;
    }
    if (measured.matchedChunkPaths.every((path) => bootClosure.has(path))) {
      errors.push(
        `Startup-resident root "${root.chunkPathPrefix}" resolves entirely inside the boot closure (${measured.matchedChunkPaths.join(', ')}), so it is a static import now and BOOT already counts it. Remove the entry — a declaration describing a chunk boundary that no longer exists makes the inventory harder to trust, not easier.`,
      );
    }
  }

  for (const path of summary.residentChunkPaths) {
    if (isInstallPrecachedImageDecodeAssetPath(path)) continue;
    const root = policy.onDemandPathSegments.find((segment) => path.startsWith(segment));
    if (root === undefined) continue;
    errors.push(
      `${path} is fetched on every cold load (the first render pass reaches it unconditionally) but lives under the first-use root ${root}, which is excluded from install precache and charged to an on-demand aggregate that prices it as a surface the visitor chose to open. Those two things cannot both be true. Make the mount conditional, or move the chunk back to assets/ and pay for it where the install and boot fences can see it.`,
    );
  }

  const listed = new Set(summary.bootChunkPaths);
  const unlisted = summary.bootClosurePaths.filter((path) => !listed.has(path));
  if (unlisted.length > 0) {
    errors.push(
      `The boot set statically imports ${unlisted.length.toString()} chunk(s) index.html does not modulepreload (${unlisted.join(', ')}). The browser must fetch them before the boot graph evaluates, so the BOOT figure is under-reporting the bytes it exists to fence.`,
    );
  }

  return errors;
}

export interface FirstUseClosureOptions {
  /**
   * True when the artifact ships an install precache (standalone/agentic), so
   * `assets/` chunks are already cached before any click. False for hosted
   * builds (no precache manifest), where only boot and startup-resident chunks
   * are already loaded before the person clicks. Defaults to true.
   */
  readonly hasInstallPrecache?: boolean;
  /**
   * Dist-relative chunk paths already loaded before a person can click a
   * first-use surface in builds without an install precache. When omitted with
   * `hasInstallPrecache: false`, derived from `summarizeStartupResidency`
   * (boot set + declared startup-resident dynamic roots).
   */
  readonly alreadyLoadedChunkPaths?: ReadonlySet<string> | readonly string[];
}

/**
 * Computes every first-use chunk's own gzip size and its static-import closure
 * (what one click downloads across transitive static `import`/`export ... from`
 * edges that are not already loaded before the click: excluding install-
 * precached chunks when `hasInstallPrecache` is true, or excluding
 * only boot + startup-resident chunks in hosted builds with no precache).
 */
export function computeFirstUseStaticClosures(
  report: BundleReport,
  artifacts: Readonly<Record<string, string>>,
  options: FirstUseClosureOptions = {},
): FirstUseChunkMetric[] {
  const hasInstallPrecache = options.hasInstallPrecache ?? true;
  const alreadyLoadedPaths = hasInstallPrecache
    ? null
    : options.alreadyLoadedChunkPaths !== undefined
      ? new Set(options.alreadyLoadedChunkPaths)
      : new Set(
          summarizeStartupResidency(report, artifacts, STARTUP_RESIDENT_DYNAMIC_ROOTS).residentChunkPaths,
        );
  const gzipByPath = new Map<string, number>();
  for (const [name, bytes] of Object.entries(report.chunkGzipBytes)) {
    gzipByPath.set(`assets/${name}`, bytes);
  }
  const precachedImageDecodeChunks = report.precachedImageDecodeChunkGzipBytes ?? {};
  for (const [path, bytes] of Object.entries(precachedImageDecodeChunks)) {
    gzipByPath.set(path, bytes);
  }
  const firstUseEntries: { path: string; root: string; family: 'agent' | 'non-agent'; ownGzipBytes: number }[] = [];
  for (const [root, chunks] of Object.entries(report.onDemandChunkGzipBytes)) {
    for (const [name, bytes] of Object.entries(chunks)) {
      const path = `${root}/${name}`;
      gzipByPath.set(path, bytes);
      firstUseEntries.push({ path, root, family: 'agent', ownGzipBytes: bytes });
    }
  }
  for (const [root, chunks] of Object.entries(report.nonAgentOnDemandChunkGzipBytes)) {
    for (const [name, bytes] of Object.entries(chunks)) {
      const path = `${root}/${name}`;
      gzipByPath.set(path, bytes);
      firstUseEntries.push({ path, root, family: 'non-agent', ownGzipBytes: bytes });
    }
  }

  const staticEdges = new Map<string, string[]>();
  for (const [path, source] of Object.entries(artifacts)) {
    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const edges = new Set<string>();
    for (const specifier of parseStaticImportSpecifiers(source)) {
      if (!specifier.startsWith('.') && !specifier.startsWith('/')) continue;
      const resolved = resolveEmittedReference(directory, specifier);
      if (resolved in artifacts || gzipByPath.has(resolved)) edges.add(resolved);
    }
    staticEdges.set(path, [...edges]);
  }

  const metrics: FirstUseChunkMetric[] = firstUseEntries.map((entry) => {
    const seen = new Set<string>();
    const stack = [entry.path];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined || seen.has(current)) continue;
      seen.add(current);
      for (const next of staticEdges.get(current) ?? []) {
        if (!seen.has(next)) stack.push(next);
      }
    }
    const closureChunkPaths = [...seen]
      .filter((path) => (hasInstallPrecache
        ? !path.startsWith('assets/') && !Object.hasOwn(precachedImageDecodeChunks, path)
        : !alreadyLoadedPaths!.has(path)))
      .sort();
    const closureGzipBytes = closureChunkPaths.reduce(
      (sum, path) => sum + (gzipByPath.get(path) ?? 0),
      0,
    );
    return {
      path: entry.path,
      root: entry.root,
      family: entry.family,
      ownGzipBytes: entry.ownGzipBytes,
      closureGzipBytes,
      closureChunkPaths,
    };
  });

  return metrics.sort((a, b) =>
    b.ownGzipBytes !== a.ownGzipBytes
      ? b.ownGzipBytes - a.ownGzipBytes
      : a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
}

// ── 7. Sourcemap Attribution, Baselines and Allowances ────────────────────────

/**
 * Apportions a chunk's measured `gzipBytes` across its sourcemap `sources[]` in
 * proportion to generated column spans. Needs no `sourcesContent` and zero
 * external dependencies.
 */
export function attributeChunkSourcesGzip(
  jsCode: string,
  mapJson: { sources?: unknown; mappings?: unknown },
  chunkGzipBytes: number,
): Record<string, number> {
  if (!Array.isArray(mapJson.sources) || mapJson.sources.length === 0) return {};
  const sources = mapJson.sources
    .filter((entry): entry is string => typeof entry === 'string')
    .map((source) => source.replace(/^(\.\.\/)+/u, '').replace(/^\0/u, ''));
  if (sources.length === 0) return {};
  if (sources.length === 1) return { [sources[0]!]: chunkGzipBytes };

  const jsLines = jsCode.split('\n');
  const mapLines = typeof mapJson.mappings === 'string' ? mapJson.mappings.split(';') : [];
  const spansBySource = new Float64Array(sources.length);

  let sourceIndex = 0;
  for (let lineIndex = 0; lineIndex < mapLines.length; lineIndex += 1) {
    const lineMappings = mapLines[lineIndex];
    if (!lineMappings) continue;
    const lineLength = (jsLines[lineIndex] ?? '').length;
    const rawSegments = lineMappings.split(',');
    let generatedColumn = 0;
    const decoded: { generatedColumn: number; sourceIndex: number }[] = [];
    for (const rawSegment of rawSegments) {
      if (!rawSegment) continue;
      const fields = decodeVlqSegment(rawSegment);
      generatedColumn += fields[0] ?? 0;
      let segmentSource = -1;
      if (fields.length >= 4) {
        sourceIndex += fields[1] ?? 0;
        segmentSource = sourceIndex;
      }
      decoded.push({ generatedColumn, sourceIndex: segmentSource });
    }
    for (let i = 0; i < decoded.length; i += 1) {
      const current = decoded[i]!;
      if (current.sourceIndex < 0 || current.sourceIndex >= sources.length) continue;
      const next = decoded[i + 1];
      const nextColumn = next ? next.generatedColumn : Math.max(current.generatedColumn, lineLength);
      const span = Math.max(0, nextColumn - current.generatedColumn);
      spansBySource[current.sourceIndex] = (spansBySource[current.sourceIndex] ?? 0) + span;
    }
  }

  let totalSpan = 0;
  for (let i = 0; i < spansBySource.length; i += 1) {
    totalSpan += spansBySource[i] ?? 0;
  }

  const out: Record<string, number> = {};
  if (totalSpan <= 0) {
    const share = chunkGzipBytes / sources.length;
    for (const source of sources) out[source] = (out[source] ?? 0) + share;
    return out;
  }
  for (let i = 0; i < sources.length; i += 1) {
    const span = spansBySource[i] ?? 0;
    if (span > 0) {
      const source = sources[i]!;
      out[source] = (out[source] ?? 0) + (chunkGzipBytes * span) / totalSpan;
    }
  }
  return out;
}

/** Strips Rollup's 8-character content hash and `.js` suffix while preserving directory roots. */
export function logicalChunkStem(distRelativePath: string): string {
  const normalized = distRelativePath.replace(/\\/g, '/').replace(/^\.?\/+/u, '');
  const slashIndex = normalized.lastIndexOf('/');
  const directory = slashIndex >= 0 ? normalized.slice(0, slashIndex) : '';
  const fileName = slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
  const stem = fileName.replace(/-[A-Za-z0-9_-]{8}\.js$/u, '').replace(/\.js$/u, '');
  return directory ? `${directory}/${stem}` : stem;
}

export interface BundleBaselineTotals {
  readonly entryGzipBytes: number;
  readonly bootGzipBytes: number;
  readonly precacheJsGzipBytes: number;
  readonly precacheTotalRawBytes: number;
  readonly precacheTotalGzipBytes: number;
  readonly agentOnDemandGzipBytes: number;
  readonly nonAgentOnDemandGzipBytes: number;
}

export interface BundleBaselineSources {
  readonly entry: Readonly<Record<string, number>>;
  readonly boot: Readonly<Record<string, number>>;
  readonly precache: Readonly<Record<string, number>>;
  readonly firstUse: Readonly<Record<string, number>>;
}

export interface BundleBaseline {
  readonly schemaVersion: 1;
  readonly mode: CspBuildMode;
  readonly editorRevision: string;
  readonly runtime: {
    readonly node: string;
    readonly zlib: string;
  };
  readonly totals: BundleBaselineTotals;
  readonly chunks: Readonly<Record<string, number>>;
  readonly sources: BundleBaselineSources;
}

export type CommittedBundleBaseline = BundleBaseline | RoundedBundleBaseline;

function parseNonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer.`);
  }
  return value;
}

function parseByteMap(value: unknown, label: string): Record<string, number> {
  if (!isRecord(value)) throw new Error(`${label} must be an object map.`);
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (key.trim() === '') throw new Error(`${label} contains an empty key.`);
    out[key] = parseNonNegativeInteger(raw, `${label}["${key}"]`);
  }
  return out;
}

/** Validates and parses `scripts/bundle-baseline.json` strictly, failing closed on corruption. */
export function parseBundleBaseline(raw: unknown, sourceLabel = BUNDLE_BASELINE_PATH): CommittedBundleBaseline {
  if (!isRecord(raw)) throw new Error(`${sourceLabel}: expected a JSON object.`);
  if (raw.schemaVersion !== 1 && raw.schemaVersion !== 2) {
    throw new Error(`${sourceLabel}: unsupported schemaVersion "${String(raw.schemaVersion)}" (expected 1 or 2).`);
  }
  const mode = raw.mode;
  if (mode !== 'standalone' && mode !== 'hosted' && mode !== 'agentic') {
    throw new Error(`${sourceLabel}: invalid mode "${String(mode)}".`);
  }
  if (raw.schemaVersion === 2) return parseRoundedBundleBaseline(raw.totals, mode, sourceLabel);
  if (typeof raw.editorRevision !== 'string' || !/^[0-9a-f]{40}$/u.test(raw.editorRevision)) {
    throw new Error(`${sourceLabel}: editorRevision must be a 40-character lowercase hex SHA.`);
  }
  if (!isRecord(raw.runtime) || typeof raw.runtime.node !== 'string' || typeof raw.runtime.zlib !== 'string') {
    throw new Error(`${sourceLabel}: runtime must declare string node and zlib versions.`);
  }
  if (!isRecord(raw.totals)) throw new Error(`${sourceLabel}: totals must be an object.`);
  const totals: BundleBaselineTotals = {
    entryGzipBytes: parseNonNegativeInteger(raw.totals.entryGzipBytes, `${sourceLabel}.totals.entryGzipBytes`),
    bootGzipBytes: parseNonNegativeInteger(raw.totals.bootGzipBytes, `${sourceLabel}.totals.bootGzipBytes`),
    precacheJsGzipBytes: parseNonNegativeInteger(raw.totals.precacheJsGzipBytes, `${sourceLabel}.totals.precacheJsGzipBytes`),
    precacheTotalRawBytes: parseNonNegativeInteger(raw.totals.precacheTotalRawBytes, `${sourceLabel}.totals.precacheTotalRawBytes`),
    precacheTotalGzipBytes: parseNonNegativeInteger(raw.totals.precacheTotalGzipBytes, `${sourceLabel}.totals.precacheTotalGzipBytes`),
    agentOnDemandGzipBytes: parseNonNegativeInteger(raw.totals.agentOnDemandGzipBytes, `${sourceLabel}.totals.agentOnDemandGzipBytes`),
    nonAgentOnDemandGzipBytes: parseNonNegativeInteger(raw.totals.nonAgentOnDemandGzipBytes, `${sourceLabel}.totals.nonAgentOnDemandGzipBytes`),
  };
  const chunks = parseByteMap(raw.chunks, `${sourceLabel}.chunks`);
  if (!isRecord(raw.sources)) throw new Error(`${sourceLabel}: sources must be an object.`);
  const sources: BundleBaselineSources = {
    entry: parseByteMap(raw.sources.entry, `${sourceLabel}.sources.entry`),
    boot: parseByteMap(raw.sources.boot, `${sourceLabel}.sources.boot`),
    precache: parseByteMap(raw.sources.precache, `${sourceLabel}.sources.precache`),
    firstUse: parseByteMap(raw.sources.firstUse, `${sourceLabel}.sources.firstUse`),
  };
  return {
    schemaVersion: 1,
    mode,
    editorRevision: raw.editorRevision,
    runtime: { node: raw.runtime.node, zlib: raw.runtime.zlib },
    totals,
    chunks,
    sources,
  };
}

function sortedIntegerMap(map: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(map)
      .map(([key, value]) => [key, Math.round(value)] as const)
      .filter(([, value]) => value > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

export function buildBundleBaseline(params: {
  readonly mode: CspBuildMode;
  readonly editorRevision: string;
  readonly nodeVersion: string;
  readonly zlibVersion: string;
  readonly totals: BundleBaselineTotals;
  readonly chunksByStem: Readonly<Record<string, number>>;
  readonly sourcesByGroup: {
    readonly entry: Readonly<Record<string, number>>;
    readonly boot: Readonly<Record<string, number>>;
    readonly precache: Readonly<Record<string, number>>;
    readonly firstUse: Readonly<Record<string, number>>;
  };
}): BundleBaseline {
  return {
    schemaVersion: 1,
    mode: params.mode,
    editorRevision: params.editorRevision,
    runtime: {
      node: params.nodeVersion,
      zlib: params.zlibVersion,
    },
    totals: {
      entryGzipBytes: Math.round(params.totals.entryGzipBytes),
      bootGzipBytes: Math.round(params.totals.bootGzipBytes),
      precacheJsGzipBytes: Math.round(params.totals.precacheJsGzipBytes),
      precacheTotalRawBytes: Math.round(params.totals.precacheTotalRawBytes),
      precacheTotalGzipBytes: Math.round(params.totals.precacheTotalGzipBytes),
      agentOnDemandGzipBytes: Math.round(params.totals.agentOnDemandGzipBytes),
      nonAgentOnDemandGzipBytes: Math.round(params.totals.nonAgentOnDemandGzipBytes),
    },
    chunks: Object.fromEntries(
      Object.entries(params.chunksByStem)
        .map(([key, value]) => [key, Math.round(value)] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    sources: {
      entry: sortedIntegerMap(params.sourcesByGroup.entry),
      boot: sortedIntegerMap(params.sourcesByGroup.boot),
      precache: sortedIntegerMap(params.sourcesByGroup.precache),
      firstUse: sortedIntegerMap(params.sourcesByGroup.firstUse),
    },
  };
}

/**
 * Verifies that the committed `scripts/bundle-baseline.json` pin matches the
 * current build output:
 * - Same revision & same gzip measurer (GZIP_MEASURER_ID on any Node, or
 *   the same Node+zlib for older node:zlib pins): 0 B exact match.
 * - Different commit revision (e.g., after committing the pin itself, which
 *   rotates Vite's embedded `__BUILD_SHA__` and shifts gzip entropy of chunk
 *   hash strings by a few bytes): exact chunk set, <= 64 B per chunk, <= 512 B
 *   per group total.
 * - Different measurer (or Node+zlib runtime): exact chunk set, <= 128 B per chunk,
 *   <= 1,024 B per group total.
 * - A schema 2 pin holds only the three rounded growth totals: <= 1,512 B each.
 */
export function verifyBundleBaselinePin(
  current: BundleBaseline,
  pinned: CommittedBundleBaseline,
): string[] {
  if (current.mode !== pinned.mode) {
    return [
      `Bundle baseline pin is for mode "${pinned.mode}", cannot verify against "${current.mode}" build.`,
    ];
  }
  const totalDrift = (key: keyof BundleBaselineTotals, pinnedBytes: number): string =>
    `totals.${key} pinned ${pinnedBytes.toString()} B vs built ${current.totals[key].toString()} B (delta ${signedKb(current.totals[key] - pinnedBytes)})`;
  const stalePin = (drifts: readonly string[]): string[] =>
    drifts.length === 0 ? [] : [`Bundle baseline pin is stale; run npm run pins. (${drifts.join('; ')})`];
  if (pinned.schemaVersion === 2) {
    return stalePin(findRoundedBaselineDrift(current.totals, pinned.totals).map((key) => totalDrift(key, pinned.totals[key])));
  }
  // Pure-JS measuring (GZIP_MEASURER_ID) gives the same bytes on every Node,
  // so the Node version only matters for pins measured with node:zlib.
  const sameRuntime = current.runtime.zlib === pinned.runtime.zlib
    && (current.runtime.zlib === GZIP_MEASURER_ID || current.runtime.node === pinned.runtime.node);
  const sameRevision = current.editorRevision === pinned.editorRevision;
  const totalTolerance = !sameRuntime
    ? BASELINE_PIN_CROSS_RUNTIME_TOTAL_TOLERANCE_BYTES
    : sameRevision
      ? 0
      : BASELINE_PIN_REVISION_HASH_TOTAL_TOLERANCE_BYTES;
  const chunkTolerance = !sameRuntime
    ? BASELINE_PIN_CROSS_RUNTIME_CHUNK_TOLERANCE_BYTES
    : sameRevision
      ? 0
      : BASELINE_PIN_REVISION_HASH_CHUNK_TOLERANCE_BYTES;
  const drifts: string[] = [];

  const totalKeys: readonly (keyof BundleBaselineTotals)[] = [
    'entryGzipBytes',
    'bootGzipBytes',
    'precacheJsGzipBytes',
    'precacheTotalRawBytes',
    'precacheTotalGzipBytes',
    'agentOnDemandGzipBytes',
    'nonAgentOnDemandGzipBytes',
  ];
  for (const key of totalKeys) {
    const diff = Math.abs(current.totals[key] - pinned.totals[key]);
    if (diff > totalTolerance) {
      drifts.push(totalDrift(key, pinned.totals[key]));
    }
  }

  const chunkKeys = new Set([...Object.keys(pinned.chunks), ...Object.keys(current.chunks)]);
  const chunkDrifts: string[] = [];
  for (const key of [...chunkKeys].sort()) {
    const pinnedBytes = pinned.chunks[key];
    const builtBytes = current.chunks[key];
    if (pinnedBytes === undefined) {
      chunkDrifts.push(`${key} (added: ${kb(builtBytes ?? 0)})`);
    } else if (builtBytes === undefined) {
      chunkDrifts.push(`${key} (removed: was ${kb(pinnedBytes)})`);
    } else if (Math.abs(builtBytes - pinnedBytes) > chunkTolerance) {
      chunkDrifts.push(`${key} (${kb(pinnedBytes)} -> ${kb(builtBytes)})`);
    }
  }
  if (chunkDrifts.length > 0) {
    const preview = chunkDrifts.slice(0, 5).join(', ');
    const more = chunkDrifts.length > 5 ? `, +${(chunkDrifts.length - 5).toString()} more` : '';
    drifts.push(`chunks drifted (${chunkDrifts.length.toString()}): ${preview}${more}`);
  }

  return stalePin(drifts);
}

export type BundleGrowthGroup = 'entry' | 'boot' | 'precache';

export const BUNDLE_GROWTH_GROUPS: readonly BundleGrowthGroup[] = ['entry', 'boot', 'precache'];

const BUNDLE_GROWTH_GROUP_CEILINGS: Readonly<Record<BundleGrowthGroup, number>> = {
  entry: ENTRY_HARD_CEILING_GZIP_BYTES,
  boot: BOOT_HARD_CEILING_GZIP_BYTES,
  precache: PRECACHE_JS_HARD_CEILING_GZIP_BYTES,
};

export interface BundleGrowthAllowance {
  readonly baseCommit: string;
  readonly date: string;
  readonly group: BundleGrowthGroup;
  readonly maxGrowthGzipBytes: number;
  readonly reason: string;
}

export interface BundleGrowthAllowancesFile {
  readonly schemaVersion: 1;
  readonly allowances: readonly BundleGrowthAllowance[];
}

const PLACEHOLDER_REASON_PHRASES = new Set([
  'n a',
  'na',
  'none',
  'todo',
  'wip',
  'tbd',
  'fixme',
  'xxx',
  'temp',
  'temporary',
  'test',
  'testing',
  'placeholder',
  'needed',
  'because',
  'growth',
  'bundle growth',
  'fix later',
  'will fix',
  'not applicable',
  'work in progress',
]);

const PLACEHOLDER_REASON_WORDS = new Set([
  'todo',
  'wip',
  'tbd',
  'fixme',
  'na',
  'none',
  'temp',
  'temporary',
  'placeholder',
  'xxx',
  'test',
  'testing',
  'later',
  'soon',
  'bump',
  'growth',
  'needed',
  'because',
]);

/**
 * Rejects empty, repetitive, or placeholder allowance reasons (`n/a`, `todo`,
 * `wip`, `tbd`, `fixme`, etc.) so every growth allowance carries a real
 * engineering explanation.
 */
export function isPlaceholderAllowanceReason(reason: string): boolean {
  const trimmed = reason.trim();
  if (trimmed.length < 12) return true;
  if (/[\r\n]/u.test(trimmed)) return true;
  if (/^(?:todo|wip|tbd|fixme|n\/a|na|placeholder)\b(?:\s*[:\-–—]|\s|$)/iu.test(trimmed)) {
    return true;
  }
  const normalized = trimmed.toLowerCase().replace(/[^a-z0-9\s]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (PLACEHOLDER_REASON_PHRASES.has(normalized)) return true;
  const words = normalized.split(' ').filter((word) => word.length >= 2 && /[a-z]/u.test(word));
  const uniqueWords = new Set(words);
  if (uniqueWords.size < 2) return true;
  const substantiveWords = [...uniqueWords].filter((word) => !PLACEHOLDER_REASON_WORDS.has(word));
  return substantiveWords.length === 0;
}

function isValidIsoDate(dateString: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(dateString);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

const ALLOWED_ALLOWANCE_ENTRY_KEYS = new Set([
  'baseCommit',
  'date',
  'group',
  'maxGrowthGzipBytes',
  'reason',
]);

/**
 * Validates `scripts/bundle-growth-allowances.json` fail-closed.
 * Refuses wildcard groups, structural-guard exemptions, non-40-hex commits,
 * placeholder reasons, duplicate `(baseCommit, group)` pairs, and invalid bytes.
 */
export function parseBundleGrowthAllowances(
  raw: unknown,
  sourceLabel = BUNDLE_GROWTH_ALLOWANCES_PATH,
): BundleGrowthAllowancesFile {
  if (!isRecord(raw)) throw new Error(`${sourceLabel}: expected a JSON object.`);
  for (const key of Object.keys(raw)) {
    if (key !== 'schemaVersion' && key !== 'allowances') {
      throw new Error(`${sourceLabel}: unexpected top-level property "${key}".`);
    }
  }
  if (raw.schemaVersion !== 1) {
    throw new Error(`${sourceLabel}: unsupported schemaVersion "${String(raw.schemaVersion)}" (expected 1).`);
  }
  if (!Array.isArray(raw.allowances)) {
    throw new Error(`${sourceLabel}: allowances must be an array.`);
  }

  const seen = new Set<string>();
  const allowances: BundleGrowthAllowance[] = [];
  for (let i = 0; i < raw.allowances.length; i += 1) {
    const entry = raw.allowances[i];
    const prefix = `${sourceLabel}.allowances[${i.toString()}]`;
    if (!isRecord(entry)) throw new Error(`${prefix}: expected an object.`);
    for (const key of Object.keys(entry)) {
      if (!ALLOWED_ALLOWANCE_ENTRY_KEYS.has(key)) {
        throw new Error(
          `${prefix}: unexpected property "${key}" (no structural guard or wildcard exemptions are permitted).`,
        );
      }
    }
    if (typeof entry.baseCommit !== 'string' || !/^[0-9a-f]{40}$/u.test(entry.baseCommit)) {
      throw new Error(
        `${prefix}.baseCommit must be a 40-character lowercase hex commit SHA (got "${String(entry.baseCommit)}").`,
      );
    }
    if (typeof entry.date !== 'string' || !isValidIsoDate(entry.date)) {
      throw new Error(`${prefix}.date must be a valid YYYY-MM-DD date (got "${String(entry.date)}").`);
    }
    const group = entry.group;
    if (group !== 'entry' && group !== 'boot' && group !== 'precache') {
      throw new Error(
        `${prefix}.group "${String(group)}" is invalid: must be "entry", "boot", or "precache" (no wildcard groups and no structural-guard allowances).`,
      );
    }
    const maxGrowth = entry.maxGrowthGzipBytes;
    if (typeof maxGrowth !== 'number' || !Number.isInteger(maxGrowth) || maxGrowth < 1) {
      throw new Error(`${prefix}.maxGrowthGzipBytes must be a positive integer.`);
    }
    const groupCeiling = BUNDLE_GROWTH_GROUP_CEILINGS[group];
    if (maxGrowth > groupCeiling) {
      throw new Error(
        `${prefix}.maxGrowthGzipBytes (${kb(maxGrowth)}) cannot exceed the ${group} hard ceiling (${kb(groupCeiling)}).`,
      );
    }
    if (typeof entry.reason !== 'string' || isPlaceholderAllowanceReason(entry.reason)) {
      throw new Error(
        `${prefix}.reason must be a single-line explanatory sentence (at least 12 chars, not a placeholder like "n/a", "todo", or "wip").`,
      );
    }
    const pairKey = `${entry.baseCommit}:${group}`;
    if (seen.has(pairKey)) {
      throw new Error(`${prefix}: duplicate allowance for (${entry.baseCommit}, ${group}).`);
    }
    seen.add(pairKey);
    allowances.push({
      baseCommit: entry.baseCommit,
      date: entry.date,
      group,
      maxGrowthGzipBytes: maxGrowth,
      reason: entry.reason.trim(),
    });
  }

  return { schemaVersion: 1, allowances };
}

export interface GrowthAlarmConfig {
  readonly entryAlarmDeltaGzipBytes: number;
  readonly bootAlarmDeltaGzipBytes: number;
  readonly precacheAlarmDeltaGzipBytes: number;
  readonly entryHardCeilingGzipBytes: number;
  readonly bootHardCeilingGzipBytes: number;
  readonly precacheJsHardCeilingGzipBytes: number;
}

export const DEFAULT_GROWTH_ALARM_CONFIG: GrowthAlarmConfig = {
  entryAlarmDeltaGzipBytes: ENTRY_ALARM_DELTA_GZIP_BYTES,
  bootAlarmDeltaGzipBytes: BOOT_ALARM_DELTA_GZIP_BYTES,
  precacheAlarmDeltaGzipBytes: PRECACHE_ALARM_DELTA_GZIP_BYTES,
  entryHardCeilingGzipBytes: ENTRY_HARD_CEILING_GZIP_BYTES,
  bootHardCeilingGzipBytes: BOOT_HARD_CEILING_GZIP_BYTES,
  precacheJsHardCeilingGzipBytes: PRECACHE_JS_HARD_CEILING_GZIP_BYTES,
};

export interface GrowthAlarmGroupResult {
  readonly group: BundleGrowthGroup;
  readonly label: string;
  readonly baselineBytes: number;
  readonly currentBytes: number;
  readonly deltaBytes: number;
  readonly alarmDeltaBytes: number;
  readonly hardCeilingBytes: number;
  readonly activeAllowance: BundleGrowthAllowance | null;
  readonly status: 'pass' | 'covered-by-allowance' | 'fail';
  readonly error: string | null;
}

export interface GrowthAlarmEvaluation {
  readonly results: readonly GrowthAlarmGroupResult[];
  readonly errors: readonly string[];
  readonly staleAllowances: readonly BundleGrowthAllowance[];
}

/**
 * Evaluates per-change growth alarms against the resolved merge-base baseline.
 * An allowance matches ONLY when `entry.baseCommit === mergeBase`, and is
 * rejected if its `maxGrowthGzipBytes` exceeds the remaining distance from the
 * baseline to the group's hard ceiling.
 */
export function evaluateGrowthAlarms(
  currentTotals: BundleGrowthTotals,
  baselineTotals: BundleGrowthTotals,
  mergeBase: string,
  allowances: readonly BundleGrowthAllowance[],
  config: GrowthAlarmConfig = DEFAULT_GROWTH_ALARM_CONFIG,
): GrowthAlarmEvaluation {
  const shortBase = mergeBase.slice(0, 9);
  const specs: readonly {
    group: BundleGrowthGroup;
    label: string;
    currentBytes: number;
    baselineBytes: number;
    alarmDeltaBytes: number;
    hardCeilingBytes: number;
  }[] = [
    {
      group: 'entry',
      label: 'Entry JS',
      currentBytes: currentTotals.entryGzipBytes,
      baselineBytes: baselineTotals.entryGzipBytes,
      alarmDeltaBytes: config.entryAlarmDeltaGzipBytes,
      hardCeilingBytes: config.entryHardCeilingGzipBytes,
    },
    {
      group: 'boot',
      label: 'Boot JS',
      currentBytes: currentTotals.bootGzipBytes,
      baselineBytes: baselineTotals.bootGzipBytes,
      alarmDeltaBytes: config.bootAlarmDeltaGzipBytes,
      hardCeilingBytes: config.bootHardCeilingGzipBytes,
    },
    {
      group: 'precache',
      label: 'Install precache JS',
      currentBytes: currentTotals.precacheJsGzipBytes,
      baselineBytes: baselineTotals.precacheJsGzipBytes,
      alarmDeltaBytes: config.precacheAlarmDeltaGzipBytes,
      hardCeilingBytes: config.precacheJsHardCeilingGzipBytes,
    },
  ];

  const results: GrowthAlarmGroupResult[] = [];
  const errors: string[] = [];

  for (const spec of specs) {
    const deltaBytes = spec.currentBytes - spec.baselineBytes;
    const activeAllowance = allowances.find(
      (entry) => entry.baseCommit === mergeBase && entry.group === spec.group,
    ) ?? null;
    const remainingToCeiling = Math.max(0, spec.hardCeilingBytes - spec.baselineBytes);

    if (activeAllowance !== null && activeAllowance.maxGrowthGzipBytes > remainingToCeiling) {
      const error = `${spec.label} allowance at ${shortBase} requests +${kb(activeAllowance.maxGrowthGzipBytes)}, exceeding the remaining distance to the ${kb(spec.hardCeilingBytes)} hard ceiling (${kb(remainingToCeiling)}).`;
      errors.push(error);
      results.push({
        group: spec.group,
        label: spec.label,
        baselineBytes: spec.baselineBytes,
        currentBytes: spec.currentBytes,
        deltaBytes,
        alarmDeltaBytes: spec.alarmDeltaBytes,
        hardCeilingBytes: spec.hardCeilingBytes,
        activeAllowance,
        status: 'fail',
        error,
      });
      continue;
    }

    if (deltaBytes <= spec.alarmDeltaBytes) {
      results.push({
        group: spec.group,
        label: spec.label,
        baselineBytes: spec.baselineBytes,
        currentBytes: spec.currentBytes,
        deltaBytes,
        alarmDeltaBytes: spec.alarmDeltaBytes,
        hardCeilingBytes: spec.hardCeilingBytes,
        activeAllowance,
        status: 'pass',
        error: null,
      });
      continue;
    }

    if (activeAllowance !== null && deltaBytes <= activeAllowance.maxGrowthGzipBytes) {
      results.push({
        group: spec.group,
        label: spec.label,
        baselineBytes: spec.baselineBytes,
        currentBytes: spec.currentBytes,
        deltaBytes,
        alarmDeltaBytes: spec.alarmDeltaBytes,
        hardCeilingBytes: spec.hardCeilingBytes,
        activeAllowance,
        status: 'covered-by-allowance',
        error: null,
      });
      continue;
    }

    const error = activeAllowance !== null
      ? `${spec.label} grew by ${signedKb(deltaBytes)} vs ${shortBase} (${kb(spec.baselineBytes)} -> ${kb(spec.currentBytes)}), exceeding active allowance +${kb(activeAllowance.maxGrowthGzipBytes)} ("${activeAllowance.reason}") by ${kb(deltaBytes - activeAllowance.maxGrowthGzipBytes)}.`
      : `${spec.label} grew by ${signedKb(deltaBytes)} vs ${shortBase} (${kb(spec.baselineBytes)} -> ${kb(spec.currentBytes)}; alarm +${kb(spec.alarmDeltaBytes)}) without an active entry in ${BUNDLE_GROWTH_ALLOWANCES_PATH} for baseCommit ${mergeBase}.`;
    errors.push(error);
    results.push({
      group: spec.group,
      label: spec.label,
      baselineBytes: spec.baselineBytes,
      currentBytes: spec.currentBytes,
      deltaBytes,
      alarmDeltaBytes: spec.alarmDeltaBytes,
      hardCeilingBytes: spec.hardCeilingBytes,
      activeAllowance,
      status: 'fail',
      error,
    });
  }

  const staleAllowances = allowances.filter((entry) => entry.baseCommit !== mergeBase);
  return { results, errors, staleAllowances };
}

/**
 * Separates allowances that are still active for `mergeBase` from consumed
 * entries whose `baseCommit` is strictly behind `mergeBase` (pruned by `pins`).
 */
export function pruneConsumedAllowances(
  allowances: readonly BundleGrowthAllowance[],
  mergeBase: string,
  isAncestorOfMergeBase: (commit: string) => boolean,
): { kept: BundleGrowthAllowance[]; pruned: BundleGrowthAllowance[] } {
  const kept: BundleGrowthAllowance[] = [];
  const pruned: BundleGrowthAllowance[] = [];
  for (const entry of allowances) {
    if (entry.baseCommit !== mergeBase && isAncestorOfMergeBase(entry.baseCommit)) {
      pruned.push(entry);
    } else {
      kept.push(entry);
    }
  }
  return { kept, pruned };
}

export interface ContributorDiffRow {
  readonly key: string;
  readonly beforeBytes: number;
  readonly afterBytes: number;
  readonly deltaBytes: number;
  readonly status: 'added' | 'removed' | 'changed';
}

export interface GroupDiffSummary {
  readonly attributionMode: 'sourcemap' | 'chunk';
  readonly degradedReason: string | null;
  readonly totalChangedCount: number;
  readonly netDeltaBytes: number;
  readonly rows: readonly ContributorDiffRow[];
}

/**
 * Computes the top-N signed byte contributors for one bundle group. Uses VLQ
 * sourcemap attribution when complete; degrades cleanly to chunk-level
 * attribution with an explicit note whenever sourcemaps are absent.
 */
export function computeGroupDiffs(params: {
  readonly beforeSources: Readonly<Record<string, number>>;
  readonly afterSources: Readonly<Record<string, number>>;
  readonly beforeChunks: Readonly<Record<string, number>>;
  readonly afterChunks: Readonly<Record<string, number>>;
  readonly missingSourcemaps: readonly string[];
  readonly topN?: number;
}): GroupDiffSummary {
  const topN = params.topN ?? DEFAULT_SOURCE_DIFF_TOP_N;
  const hasBeforeSources = Object.keys(params.beforeSources).length > 0;
  const hasAfterSources = Object.keys(params.afterSources).length > 0;
  const hasAnyChunks = Object.keys(params.beforeChunks).length > 0 || Object.keys(params.afterChunks).length > 0;

  let degradedReason: string | null = null;
  if (params.missingSourcemaps.length > 0) {
    const sample = params.missingSourcemaps.slice(0, 3).join(', ');
    const extra = params.missingSourcemaps.length > 3
      ? `, +${(params.missingSourcemaps.length - 3).toString()} more`
      : '';
    degradedReason = `sourcemaps absent for ${params.missingSourcemaps.length.toString()} chunk(s) (${sample}${extra}); degraded to chunk-level attribution`;
  } else if (hasAnyChunks && (!hasAfterSources || (!hasBeforeSources && Object.keys(params.beforeChunks).length > 0))) {
    degradedReason = 'sourcemap attribution unavailable in current or baseline report; degraded to chunk-level attribution';
  }

  const attributionMode: 'sourcemap' | 'chunk' = degradedReason === null ? 'sourcemap' : 'chunk';
  const beforeMap = attributionMode === 'sourcemap' ? params.beforeSources : params.beforeChunks;
  const afterMap = attributionMode === 'sourcemap' ? params.afterSources : params.afterChunks;

  const keys = new Set([...Object.keys(beforeMap), ...Object.keys(afterMap)]);
  const diffs: ContributorDiffRow[] = [];
  let netDeltaBytes = 0;
  for (const key of keys) {
    const beforeBytes = beforeMap[key] ?? 0;
    const afterBytes = afterMap[key] ?? 0;
    const deltaBytes = afterBytes - beforeBytes;
    if (deltaBytes === 0) continue;
    netDeltaBytes += deltaBytes;
    diffs.push({
      key,
      beforeBytes,
      afterBytes,
      deltaBytes,
      status: beforeBytes === 0 ? 'added' : afterBytes === 0 ? 'removed' : 'changed',
    });
  }

  diffs.sort((a, b) => {
    const absDiff = Math.abs(b.deltaBytes) - Math.abs(a.deltaBytes);
    if (absDiff !== 0) return absDiff;
    if (b.deltaBytes !== a.deltaBytes) return b.deltaBytes - a.deltaBytes;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  return {
    attributionMode,
    degradedReason,
    totalChangedCount: diffs.length,
    netDeltaBytes,
    rows: diffs.slice(0, topN),
  };
}

// ── 8. JavaScript Bundle Evaluation ───────────────────────────────────────────

export interface FirstUseEvaluation {
  readonly chunks: readonly FirstUseChunkMetric[];
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

function firstUseMetricsFromReport(report: BundleReport): readonly FirstUseChunkMetric[] {
  if (report.firstUseChunks !== undefined) return report.firstUseChunks;
  const derived: FirstUseChunkMetric[] = [];
  for (const [root, chunks] of Object.entries(report.onDemandChunkGzipBytes)) {
    for (const [name, ownGzipBytes] of Object.entries(chunks)) {
      const path = `${root}/${name}`;
      derived.push({
        path,
        root,
        family: 'agent',
        ownGzipBytes,
        closureGzipBytes: ownGzipBytes,
        closureChunkPaths: [path],
      });
    }
  }
  for (const [root, chunks] of Object.entries(report.nonAgentOnDemandChunkGzipBytes)) {
    for (const [name, ownGzipBytes] of Object.entries(chunks)) {
      const path = `${root}/${name}`;
      derived.push({
        path,
        root,
        family: 'non-agent',
        ownGzipBytes,
        closureGzipBytes: ownGzipBytes,
        closureChunkPaths: [path],
      });
    }
  }
  return derived.sort((a, b) =>
    b.ownGzipBytes !== a.ownGzipBytes
      ? b.ownGzipBytes - a.ownGzipBytes
      : a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
}

/**
 * Evaluates per-chunk own gzip caps and unprecached static-import closure caps
 * over all first-use chunks (ADR 0162). Soft warnings never fail the build.
 */
export function evaluateFirstUseChunks(
  report: BundleReport,
  budget: Pick<
    BundleBudget,
    | 'firstUseChunkWarnGzipBytes'
    | 'firstUseChunkHardCeilingGzipBytes'
    | 'firstUseClosureWarnGzipBytes'
    | 'firstUseClosureHardCeilingGzipBytes'
  >,
): FirstUseEvaluation {
  const chunks = firstUseMetricsFromReport(report);
  const errors: string[] = [];
  const warnings: string[] = [];

  for (const chunk of chunks) {
    if (chunk.ownGzipBytes > budget.firstUseChunkHardCeilingGzipBytes) {
      errors.push(
        `First-use chunk ${chunk.path} is ${kb(chunk.ownGzipBytes)} gzip, over the ${kb(
          budget.firstUseChunkHardCeilingGzipBytes,
        )} per-chunk ceiling by ${kb(chunk.ownGzipBytes - budget.firstUseChunkHardCeilingGzipBytes)}.`,
      );
    } else if (chunk.ownGzipBytes > budget.firstUseChunkWarnGzipBytes) {
      warnings.push(
        `First-use chunk ${chunk.path} is ${kb(chunk.ownGzipBytes)} gzip (over ${kb(
          budget.firstUseChunkWarnGzipBytes,
        )} soft warning; ceiling ${kb(budget.firstUseChunkHardCeilingGzipBytes)}).`,
      );
    }

    if (chunk.closureGzipBytes > budget.firstUseClosureHardCeilingGzipBytes) {
      errors.push(
        `First-use chunk ${chunk.path} unprecached static closure is ${kb(chunk.closureGzipBytes)} gzip across ${chunk.closureChunkPaths.length.toString()} chunk(s), over the ${kb(
          budget.firstUseClosureHardCeilingGzipBytes,
        )} closure ceiling by ${kb(chunk.closureGzipBytes - budget.firstUseClosureHardCeilingGzipBytes)}.`,
      );
    } else if (chunk.closureGzipBytes > budget.firstUseClosureWarnGzipBytes) {
      warnings.push(
        `First-use chunk ${chunk.path} unprecached static closure is ${kb(chunk.closureGzipBytes)} gzip across ${chunk.closureChunkPaths.length.toString()} chunk(s) (over ${kb(
          budget.firstUseClosureWarnGzipBytes,
        )} soft warning; ceiling ${kb(budget.firstUseClosureHardCeilingGzipBytes)}).`,
      );
    }
  }

  return { chunks, errors, warnings };
}

const headScriptBytes = (report: BundleReport): number =>
  Object.values(report.headScriptGzipBytes ?? {}).reduce((sum, bytes) => sum + bytes, 0);

/**
 * Pure budget evaluation: given the gzip sizes of each JS chunk and which one
 * is the entry, return a list of human-readable hard violations (empty when
 * every ceiling, per-chunk cap, closure cap, and shape fence passes).
 */
export function evaluateBundleBudget(
  report: BundleReport,
  budget: BundleBudget,
  mode: CspBuildMode = 'standalone',
): string[] {
  const errors: string[] = [];
  const chunks = Object.entries(report.chunkGzipBytes);

  if (chunks.length === 0) {
    errors.push('No JavaScript chunks were found in dist/assets — did the build run?');
    return errors;
  }

  const headBytes = headScriptBytes(report);
  const entryChunkBytes = report.chunkGzipBytes[report.entryChunk];
  const entryBytes = (entryChunkBytes ?? 0) + headBytes;
  if (entryChunkBytes === undefined) {
    errors.push(
      `Entry chunk "${report.entryChunk}" (from index.html) is missing from dist/assets.`,
    );
  } else if (entryBytes > budget.entryGzipBytes) {
    errors.push(
      `Entry chunk ${report.entryChunk} is ${kb(entryBytes)} gzip, over the ${kb(
        budget.entryGzipBytes,
      )} hard ceiling by ${kb(entryBytes - budget.entryGzipBytes)}.`,
    );
  }

  const bootBytes = report.bootChunks.reduce(
    (sum, name) => sum + (report.chunkGzipBytes[name] ?? 0),
    headBytes,
  );
  if (bootBytes > budget.bootGzipBytes) {
    errors.push(
      `Boot-critical JavaScript (entry + ${(report.bootChunks.length - 1).toString()} preloads) is ${kb(
        bootBytes,
      )} gzip, over the ${kb(budget.bootGzipBytes)} hard ceiling by ${kb(bootBytes - budget.bootGzipBytes)}.`,
    );
  }

  const additionalPrecached = Object.values(report.precachedImageDecodeChunkGzipBytes ?? {});
  const precachedBytes = chunks.reduce((sum, [, bytes]) => sum + bytes, headBytes)
    + additionalPrecached.reduce((sum, bytes) => sum + bytes, 0);
  if (precachedBytes > budget.precachedGzipBytes) {
    const label = mode === 'hosted' ? 'Hosted assets/ JavaScript' : 'Install-precached JavaScript';
    errors.push(
      `${label} is ${kb(precachedBytes)} gzip across ${(chunks.length + additionalPrecached.length).toString()} chunks, over the ${kb(
        budget.precachedGzipBytes,
      )} hard ceiling by ${kb(precachedBytes - budget.precachedGzipBytes)}.`,
    );
  }

  if (
    mode !== 'hosted'
    && report.precacheTotalRawBytes !== undefined
    && report.precacheTotalRawBytes > budget.precacheTotalRawBytes
  ) {
    errors.push(
      `Install precache storage is ${mb(report.precacheTotalRawBytes)} raw across precached URLs, over the ${mb(
        budget.precacheTotalRawBytes,
      )} hard ceiling by ${kb(report.precacheTotalRawBytes - budget.precacheTotalRawBytes)}.`,
    );
  }

  const firstUseEvaluation = evaluateFirstUseChunks(report, budget);
  errors.push(...firstUseEvaluation.errors);

  if (report.unknownOnDemandRoots.length > 0) {
    errors.push(
      `Unreviewed on-demand output root(s): ${report.unknownOnDemandRoots.join(', ')}. Register each root in NON_AGENT_ON_DEMAND_JS_ROOTS and its matching precache policy before excluding it from install.`,
    );
  }

  // Shape guard: byte ceilings cannot see a careless import re-pinning a split
  // subsystem into entry while staying under the cap.
  if (report.entrySources.length === 0) {
    errors.push(
      `Entry chunk ${report.entryChunk} has no sourcemap sources — the shape guard cannot run. Is the .js.map missing?`,
    );
  } else {
    for (const prefix of budget.forbiddenEntrySourcePrefixes) {
      const offenders = report.entrySources.filter((source) => source.startsWith(prefix));
      if (offenders.length > 0) {
        errors.push(
          `Entry chunk ${report.entryChunk} reaches ${offenders.length.toString()} source file(s) under ${prefix} (a static import has re-pinned it). First: ${offenders[0]}.`,
        );
      }
    }
  }

  // Boot-set shape guard: held against every preloaded chunk. Both prefix lists
  // are evaluated per boot chunk; the entry list skips the entry chunk here
  // because the entry guard above already reports it (no double error).
  for (const name of report.bootChunks) {
    const sources = report.bootChunkSources[name];
    if (sources === null || sources === undefined) {
      errors.push(
        `Boot chunk ${name} has no sourcemap sources — the boot-set shape guard cannot run. Is the .js.map missing?`,
      );
      continue;
    }
    for (const prefix of budget.forbiddenBootSourcePrefixes) {
      const offenders = sources.filter((source) => source.startsWith(prefix));
      if (offenders.length > 0) {
        errors.push(
          `Boot chunk ${name} reaches ${offenders.length.toString()} source file(s) under ${prefix} (a static import has re-pinned it into the boot set). First: ${offenders[0]}.`,
        );
      }
    }
    if (name === report.entryChunk) {
      continue;
    }
    for (const prefix of budget.forbiddenEntrySourcePrefixes) {
      const offenders = sources.filter((source) => source.startsWith(prefix));
      if (offenders.length > 0) {
        errors.push(
          `Boot chunk ${name} reaches ${offenders.length.toString()} source file(s) under ${prefix} (the graph has re-entered the preloaded boot set). First: ${offenders[0]}.`,
        );
      }
    }
  }

  if (budget.forbiddenShippedSourcePrefixes?.length) {
    const chunksAndSources = Object.entries(report.allChunkSources ?? {});
    if (chunksAndSources.length === 0) {
      errors.push(
        'No all-chunk sourcemap inventory was supplied — the shipped-source exclusion cannot run.',
      );
    }
    for (const [name, sources] of chunksAndSources) {
      const generatedCommonJsHelper = sources?.length === 0
        && /^assets\/_commonjsHelpers-[A-Za-z0-9_-]+\.js$/u.test(name);
      if (generatedCommonJsHelper) continue;
      if (sources === null || sources.length === 0) {
        errors.push(
          `Emitted chunk ${name} has no sourcemap sources — the shipped-source exclusion cannot run. Is the .js.map missing?`,
        );
        continue;
      }
      for (const prefix of budget.forbiddenShippedSourcePrefixes) {
        const offenders = sources.filter((source) => source.startsWith(prefix));
        if (offenders.length > 0) {
          errors.push(
            `Emitted chunk ${name} reaches ${offenders.length.toString()} test-and-harness-only source file(s) under ${prefix}. First: ${offenders[0]}.`,
          );
        }
      }
    }
  }

  // The -lazy cache chunks exist precisely because nothing eager imports
  // them; a preload for one means the reachability policy regressed.
  for (const name of report.bootChunks) {
    const banned = budget.forbiddenBootChunkNamePrefixes.find((prefix) => name.startsWith(prefix));
    if (banned !== undefined) {
      errors.push(
        `Preloaded chunk ${name} matches the lazy-only chunk-name prefix "${banned}" — scripts/chunk-policy.ts must keep -lazy chunks out of the modulepreload list.`,
      );
    }
  }

  return errors;
}

/**
 * Classifies a built artifact from the exact mode markers Vite emits. The
 * checker must inspect the artifact rather than trust the current shell
 * environment: a caller can point it at a previously built dist directory.
 */
export function classifyBundleArtifactMode(indexHtml: string): CspBuildMode {
  const hostedMarker = '<meta name="gimpshop-hosted-build" content="true">';
  const modes = (['standalone', 'hosted', 'agentic'] as const).flatMap((mode) => {
    const cspMarker = `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue(mode)}" />`;
    const count = indexHtml.split(cspMarker).length - 1;
    return Array.from({ length: count }, () => mode);
  });
  const hostedMarkerCount = indexHtml.split(hostedMarker).length - 1;
  if (modes.length !== 1 || (modes[0] === 'hosted' ? hostedMarkerCount !== 1 : hostedMarkerCount !== 0)) {
    throw new Error(
      'Could not classify dist/index.html as exactly one standalone, hosted, or agentic artifact from its CSP and hosted-build markers.',
    );
  }
  return modes[0];
}

/** Formats the install-time measurement only where the artifact has a precache. */
export function formatInstallPrecacheMeasurement(mode: CspBuildMode, bytes: number): string {
  return mode === 'hosted' ? 'N/A' : kb(bytes);
}

// ── 9. Distribution Readers and CLI ───────────────────────────────────────────

/**
 * Every shipped JavaScript file must belong to a measured root. `sw.js` is a
 * reviewed worker, not a Rollup chunk, and `HEAD_SCRIPTS` count with the entry; a future top-level chunk fails closed.
 */
export function findUnmeasuredJavaScriptOutputs(dist: string): string[] {
  const rootEntries = readdirSync(dist, { withFileTypes: true });
  const rootsWithJavaScript = rootEntries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((root) => {
      const visit = (directory: string): boolean => readdirSync(directory, { withFileTypes: true })
        .some((child) => child.isDirectory() ? visit(resolve(directory, child.name)) : child.isFile() && child.name.endsWith('.js'));
      return visit(resolve(dist, root));
    });
  const measuredRoots = new Set([
    'assets',
    ...(AGENT_ON_DEMAND_JS_ROOTS as readonly string[]),
    ...(NON_AGENT_ON_DEMAND_JS_ROOTS as readonly string[]),
  ]);
  const unknownRoots = rootsWithJavaScript.filter((root) => !measuredRoots.has(root));
  const unknownTopLevelFiles = rootEntries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js') && entry.name !== 'sw.js' && !HEAD_SCRIPTS.includes(entry.name))
    .map((entry) => entry.name);
  return [...unknownRoots, ...unknownTopLevelFiles].sort();
}

export function readBundleReport(dist: string): BundleReport {
  const indexHtml = readFileSync(resolve(dist, 'index.html'), 'utf8');
  const entryMatch = /<script\b(?=[^>]*\btype=["']module["'])[^>]*\bsrc=["']([^"']+\.js)["']/i.exec(indexHtml);
  if (!entryMatch) {
    throw new Error('Could not find the entry module <script> tag in dist/index.html.');
  }
  const entryChunk = basename(entryMatch[1]!);
  const headScriptGzipBytes = Object.fromEntries(HEAD_SCRIPTS.filter((name) => existsSync(resolve(dist, name)))
    .map((name) => [name, measureGzipBytes(readFileSync(resolve(dist, name)))]));

  const bootChunks = [entryChunk];
  const preloadPattern = /<link\b[^>]*\brel=["']modulepreload["'][^>]*\bhref=["']([^"']+\.js)["']/gi;
  for (let match = preloadPattern.exec(indexHtml); match; match = preloadPattern.exec(indexHtml)) {
    bootChunks.push(basename(match[1]!));
  }

  const assetsDir = resolve(dist, 'assets');
  const readChunkGzipBytes = (directory: string): Record<string, number> => {
    const chunks: Record<string, number> = {};
    if (!existsSync(directory)) return chunks;
    const visit = (current: string, prefix = ''): void => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const name = `${prefix}${entry.name}`;
        if (entry.isDirectory()) visit(resolve(current, entry.name), `${name}/`);
        else if (entry.isFile() && entry.name.endsWith('.js')) chunks[name] = measureGzipBytes(readFileSync(resolve(current, entry.name)));
      }
    };
    visit(directory);
    return chunks;
  };
  const chunkGzipBytes = readChunkGzipBytes(assetsDir);
  const onDemandChunkGzipBytes = Object.fromEntries(
    AGENT_ON_DEMAND_JS_ROOTS.map((root) => [root, readChunkGzipBytes(resolve(dist, root))]),
  );
  const nonAgentOnDemandChunkGzipBytes = Object.fromEntries(
    NON_AGENT_ON_DEMAND_JS_ROOTS.map((root) => [root, readChunkGzipBytes(resolve(dist, root))]),
  );
  // Every emitted JavaScript directory belongs to exactly one measured class.
  // Do not rely on a `-lazy` spelling convention here: an accidental manual
  // chunk root without that suffix must fail rather than escape the check.
  const unknownOnDemandRoots = findUnmeasuredJavaScriptOutputs(dist);

  const allChunkSources: Record<string, string[] | null> = {};
  const readSources = (root: string, chunks: Record<string, number>): void => {
    for (const name of Object.keys(chunks)) {
      const mapPath = resolve(dist, root, name + '.map');
      const outputPath = `${root}/${name}`;
      if (!existsSync(mapPath)) {
        allChunkSources[outputPath] = null;
        continue;
      }
      const map = JSON.parse(readFileSync(mapPath, 'utf8')) as {
        file?: unknown;
        mappings?: unknown;
        names?: unknown;
        sources?: unknown;
        version?: unknown;
      };
      const generatedCommonJsHelper = root === 'assets'
        && /^_commonjsHelpers-[A-Za-z0-9_-]+\.js$/u.test(name)
        && map.version === 3
        && map.file === name
        && map.mappings === ''
        && Array.isArray(map.names)
        && map.names.length === 0
        && Array.isArray(map.sources)
        && map.sources.length === 0;
      if (generatedCommonJsHelper) {
        // Rollup synthesizes this 116-byte interop helper without a source
        // module. Its exact empty-map shape is the only source-less exception.
        allChunkSources[outputPath] = [];
        continue;
      }
      if (!Array.isArray(map.sources) || map.sources.length === 0
        || map.sources.some((source) => typeof source !== 'string')) {
        allChunkSources[outputPath] = null;
        continue;
      }
      allChunkSources[outputPath] = map.sources
        .map((source) => source.replace(/^(\.\.\/)+/u, ''));
    }
  };
  readSources('assets', chunkGzipBytes);
  for (const root of AGENT_ON_DEMAND_JS_ROOTS) {
    readSources(root, onDemandChunkGzipBytes[root] ?? {});
  }
  for (const root of NON_AGENT_ON_DEMAND_JS_ROOTS) {
    // These roots contain reviewed prebuilt runtime/decoder scripts, not
    // Rollup chunks; their exact artifacts are guarded by the WASM allowlists.
    if (root === 'raw-wasm' || root === 'litert-wasm') continue;
    readSources(root, nonAgentOnDemandChunkGzipBytes[root] ?? {});
  }

  let entrySources: string[] = [];
  const entryMapPath = resolve(assetsDir, entryChunk + '.map');
  if (existsSync(entryMapPath)) {
    const map = JSON.parse(readFileSync(entryMapPath, 'utf8')) as { sources?: string[] };
    entrySources = (map.sources ?? []).map((source) => source.replace(/^(\.\.\/)+/u, ''));
  }

  // Every boot chunk's sources, for the boot-set shape guard.
  // A missing map records null so the evaluator can fail loudly.
  const bootChunkSources: Record<string, string[] | null> = {};
  for (const name of bootChunks) {
    const mapPath = resolve(assetsDir, name + '.map');
    if (existsSync(mapPath)) {
      const map = JSON.parse(readFileSync(mapPath, 'utf8')) as { sources?: string[] };
      bootChunkSources[name] = (map.sources ?? []).map((source) => source.replace(/^(\.\.\/)+/u, ''));
    } else {
      bootChunkSources[name] = null;
    }
  }

  const precachePolicy: PrecachePolicy = {
    onDemandPathSegments: PRECACHE_ON_DEMAND_PATH_SEGMENTS,
    onDemandExtensions: PRECACHE_ON_DEMAND_EXTENSIONS,
  };
  const precacheReport = readPrecacheReport(dist);
  const precachedImageDecodeChunkGzipBytes: Record<string, number> = {};
  if (precacheReport.offlineArtifact) {
    for (const url of precacheReport.urls ?? []) {
      const path = url.replace(/^\.\//u, '');
      if (!isInstallPrecachedImageDecodeAssetPath(path)) continue;
      const [root, name] = path.split('/');
      if (!root || !name) continue;
      const chunks = nonAgentOnDemandChunkGzipBytes[root];
      const bytes = chunks?.[name];
      if (bytes === undefined) continue;
      precachedImageDecodeChunkGzipBytes[path] = bytes;
      delete chunks[name];
    }
  }
  const precacheStorage = readPrecacheStorageTotals(dist, precacheReport, precachePolicy);
  const javaScriptArtifacts = readJavaScriptArtifacts(dist);
  const baseReport: BundleReport = {
    entryChunk,
    chunkGzipBytes,
    headScriptGzipBytes,
    precachedImageDecodeChunkGzipBytes,
    onDemandChunkGzipBytes,
    nonAgentOnDemandChunkGzipBytes,
    unknownOnDemandRoots,
    bootChunks,
    entrySources,
    bootChunkSources,
    allChunkSources,
    precacheTotalRawBytes: precacheStorage.totalRawBytes,
    precacheTotalGzipBytes: precacheStorage.totalGzipBytes,
    precacheUrlCountsByExt: precacheStorage.countsByExt,
    precacheStorageErrors: precacheStorage.errors,
  };
  const startupResidency = summarizeStartupResidency(
    baseReport,
    javaScriptArtifacts,
    STARTUP_RESIDENT_DYNAMIC_ROOTS,
  );
  const firstUseChunks = computeFirstUseStaticClosures(baseReport, javaScriptArtifacts, {
    hasInstallPrecache: precacheReport.offlineArtifact && precacheReport.urls !== null,
    alreadyLoadedChunkPaths: startupResidency.residentChunkPaths,
  });
  return { ...baseReport, firstUseChunks };
}

export interface PrecacheStorageSummary {
  readonly totalRawBytes: number;
  readonly totalGzipBytes: number;
  readonly countsByExt: Record<string, number>;
  readonly errors: readonly string[];
}

function isOutsideRoot(rootPath: string, candidatePath: string): boolean {
  const rel = relative(rootPath, candidatePath);
  return rel === '..'
    || rel.startsWith(`..${sep}`)
    || rel.startsWith('../')
    || isAbsolute(rel);
}

/**
 * Measures raw and gzip storage across `precache-manifest.json` without ever
 * throwing `EISDIR` or reading outside `dist/`. Manifest path exclusions are
 * checked before any file bytes are read, and directory entries, missing files,
 * and paths escaping `dist/` each return the guard's own diagnostic.
 */
export function readPrecacheStorageTotals(
  dist: string,
  precacheReport: PrecacheReport,
  policy: PrecachePolicy = {
    onDemandPathSegments: PRECACHE_ON_DEMAND_PATH_SEGMENTS,
    onDemandExtensions: PRECACHE_ON_DEMAND_EXTENSIONS,
  },
): PrecacheStorageSummary {
  if (!precacheReport.offlineArtifact || precacheReport.urls === null) {
    return { totalRawBytes: 0, totalGzipBytes: 0, countsByExt: {}, errors: [] };
  }
  const distRoot = resolve(dist);
  const distRealRoot = existsSync(distRoot) ? realpathSync(distRoot) : distRoot;
  let totalRawBytes = 0;
  let totalGzipBytes = 0;
  const countsByExt: Record<string, number> = {};
  const errors: string[] = [];

  for (const url of precacheReport.urls) {
    const slashNormalized = url.replace(/\\/g, '/');
    const isRootAbsolute = (slashNormalized.startsWith('/') && slashNormalized !== '/')
      || /^[A-Za-z]:\//u.test(slashNormalized);
    const normalized = slashNormalized.replace(/^\.?\/+/u, '');
    const relativePath = normalized === '' ? 'index.html' : normalized;
    const absolute = resolve(distRoot, relativePath);

    if (isRootAbsolute || isOutsideRoot(distRoot, absolute)) {
      errors.push(
        `Install precache lists "${url}", which resolves outside dist/. Every precache manifest entry must be a file inside dist/.`,
      );
      continue;
    }

    const isExcluded = (!isInstallPrecachedImageDecodeAssetPath(normalized)
      && policy.onDemandPathSegments.some((segment) => normalized.startsWith(segment)))
      || policy.onDemandExtensions.some((extension) => normalized.toLowerCase().endsWith(extension));

    if (!existsSync(absolute)) {
      errors.push(
        `Install precache lists "${url}", which is missing from dist/.`,
      );
      continue;
    }

    const realAbsolute = realpathSync(absolute);
    if (isOutsideRoot(distRealRoot, realAbsolute)) {
      errors.push(
        `Install precache lists "${url}", which resolves outside dist/. Every precache manifest entry must be a file inside dist/.`,
      );
      continue;
    }

    const stats = statSync(realAbsolute);
    if (stats.isDirectory()) {
      errors.push(
        `Install precache lists "${url}", which is a directory, not a file. List individual emitted files in dist/precache-manifest.json.`,
      );
      continue;
    }
    if (!stats.isFile()) {
      errors.push(
        `Install precache lists "${url}", which is not a regular file in dist/.`,
      );
      continue;
    }
    if (isExcluded) {
      // Excluded paths are already rejected by `evaluatePrecacheManifest`; do
      // not read their bytes into precache storage totals.
      continue;
    }

    const buffer = readFileSync(realAbsolute);
    totalRawBytes += buffer.byteLength;
    totalGzipBytes += measureGzipBytes(buffer);
    const dotIndex = relativePath.lastIndexOf('.');
    const ext = dotIndex >= 0 ? relativePath.slice(dotIndex).toLowerCase() : '(other)';
    countsByExt[ext] = (countsByExt[ext] ?? 0) + 1;
  }
  return { totalRawBytes, totalGzipBytes, countsByExt, errors };
}

interface DistAttributionSummary {
  readonly chunksByStem: Record<string, number>;
  readonly chunksByGroup: {
    readonly entry: Record<string, number>;
    readonly boot: Record<string, number>;
    readonly precache: Record<string, number>;
    readonly firstUse: Record<string, number>;
  };
  readonly sourcesByGroup: {
    readonly entry: Record<string, number>;
    readonly boot: Record<string, number>;
    readonly precache: Record<string, number>;
    readonly firstUse: Record<string, number>;
  };
  readonly missingSourcemapsByGroup: {
    readonly entry: string[];
    readonly boot: string[];
    readonly precache: string[];
    readonly firstUse: string[];
  };
}

function readDistAttribution(
  dist: string,
  report: BundleReport,
  javaScriptArtifacts: Readonly<Record<string, string>>,
): DistAttributionSummary {
  const chunksByStem: Record<string, number> = {};
  const chunksByGroup = {
    entry: {} as Record<string, number>,
    boot: {} as Record<string, number>,
    precache: {} as Record<string, number>,
    firstUse: {} as Record<string, number>,
  };
  const sourcesByGroup = {
    entry: {} as Record<string, number>,
    boot: {} as Record<string, number>,
    precache: {} as Record<string, number>,
    firstUse: {} as Record<string, number>,
  };
  const missingSourcemapsByGroup = {
    entry: [] as string[],
    boot: [] as string[],
    precache: [] as string[],
    firstUse: [] as string[],
  };

  const bootSet = new Set(report.bootChunks);
  const addAttribution = (target: Record<string, number>, attribution: Readonly<Record<string, number>>): void => {
    for (const [source, bytes] of Object.entries(attribution)) {
      target[source] = (target[source] ?? 0) + bytes;
    }
  };

  const processChunk = (
    outputPath: string,
    gzipBytes: number,
    groups: readonly ('entry' | 'boot' | 'precache' | 'firstUse')[],
    expectSourcemap: boolean,
  ): void => {
    const stem = logicalChunkStem(outputPath);
    chunksByStem[stem] = (chunksByStem[stem] ?? 0) + gzipBytes;
    for (const group of groups) {
      chunksByGroup[group][stem] = (chunksByGroup[group][stem] ?? 0) + gzipBytes;
    }
    if (!expectSourcemap) return;

    const mapPath = resolve(dist, `${outputPath}.map`);
    const jsCode = javaScriptArtifacts[outputPath] ?? '';
    const isCommonJsHelper = /^assets\/_commonjsHelpers-[A-Za-z0-9_-]+\.js$/u.test(outputPath);
    if (!existsSync(mapPath)) {
      if (!isCommonJsHelper) {
        for (const group of groups) missingSourcemapsByGroup[group].push(outputPath);
      }
      return;
    }
    let mapJson: { sources?: unknown; mappings?: unknown } | null = null;
    try {
      const parsed: unknown = JSON.parse(readFileSync(mapPath, 'utf8'));
      if (isRecord(parsed)) mapJson = parsed;
    } catch {
      mapJson = null;
    }
    if (!mapJson || !Array.isArray(mapJson.sources) || mapJson.sources.length === 0) {
      if (!isCommonJsHelper) {
        for (const group of groups) missingSourcemapsByGroup[group].push(outputPath);
      }
      return;
    }
    const attributed = attributeChunkSourcesGzip(jsCode, mapJson, gzipBytes);
    for (const group of groups) addAttribution(sourcesByGroup[group], attributed);
  };

  for (const [name, gzipBytes] of Object.entries(report.chunkGzipBytes)) {
    const groups: ('entry' | 'boot' | 'precache')[] = ['precache'];
    if (bootSet.has(name)) groups.push('boot');
    if (name === report.entryChunk) groups.push('entry');
    processChunk(`assets/${name}`, gzipBytes, groups, true);
  }
  for (const [name, gzipBytes] of Object.entries(report.headScriptGzipBytes ?? {})) {
    processChunk(name, gzipBytes, ['entry', 'boot', 'precache'], false);
  }
  for (const [path, gzipBytes] of Object.entries(report.precachedImageDecodeChunkGzipBytes ?? {})) {
    processChunk(path, gzipBytes, ['precache'], true);
  }
  for (const [root, chunks] of Object.entries(report.onDemandChunkGzipBytes)) {
    for (const [name, gzipBytes] of Object.entries(chunks)) {
      processChunk(`${root}/${name}`, gzipBytes, ['firstUse'], true);
    }
  }
  for (const [root, chunks] of Object.entries(report.nonAgentOnDemandChunkGzipBytes)) {
    const expectSourcemap = root !== 'raw-wasm' && root !== 'litert-wasm';
    for (const [name, gzipBytes] of Object.entries(chunks)) {
      processChunk(`${root}/${name}`, gzipBytes, ['firstUse'], expectSourcemap);
    }
  }

  return {
    chunksByStem,
    chunksByGroup,
    sourcesByGroup: {
      entry: sortedIntegerMap(sourcesByGroup.entry),
      boot: sortedIntegerMap(sourcesByGroup.boot),
      precache: sortedIntegerMap(sourcesByGroup.precache),
      firstUse: sortedIntegerMap(sourcesByGroup.firstUse),
    },
    missingSourcemapsByGroup,
  };
}

function readBundleArtifactMode(dist: string): CspBuildMode {
  return classifyBundleArtifactMode(readFileSync(resolve(dist, 'index.html'), 'utf8'));
}

function readPrecacheReport(dist: string): PrecacheReport {
  // The hosted build deletes the web manifest and overwrites sw.js with the
  // kill switch, so its presence is the artifact-kind discriminator.
  const offlineArtifact = existsSync(resolve(dist, 'manifest.webmanifest'));
  let urls: string[] | null = null;
  const manifestPath = resolve(dist, 'precache-manifest.json');
  if (existsSync(manifestPath)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (Array.isArray(parsed)) {
        urls = parsed.filter((entry): entry is string => typeof entry === 'string');
      }
    } catch {
      urls = null;
    }
  }
  return { offlineArtifact, urls };
}

/**
 * Holds the offline worker to the files it ships with; the other artifacts carry no such worker. Also fails any shipped
 * file with no offline decision in scripts/offline-plan.ts, so a new worker or lazy part cannot leave a person offline
 * without anyone having chosen that.
 */
export function readServiceWorkerStampErrors(dist: string, precache: PrecacheReport): string[] {
  if (!precache.offlineArtifact || !precache.urls) return [];
  const files = new Map<string, Uint8Array>();
  for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const absolute = resolve(entry.parentPath, entry.name);
    files.set(relative(dist, absolute).replace(/\\/g, '/'), readFileSync(absolute));
  }
  const workerPath = resolve(dist, 'sw.js');
  if (!existsSync(workerPath)) return ['sw.js is missing from the offline build.'];
  return [...checkStampedServiceWorker(readFileSync(workerPath, 'utf8'), files, precache.urls), ...offlineDecisionErrors(files, precache.urls)];
}

function readJavaScriptArtifacts(dist: string): Record<string, string> {
  const artifacts: Record<string, string> = {};
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && entry.name.endsWith('.js')) {
        artifacts[relative(dist, absolute).replace(/\\/g, '/')] = readFileSync(absolute, 'utf8');
      }
    }
  };
  if (existsSync(dist)) visit(dist);
  return artifacts;
}

function readWasmReport(dist: string): WasmReport {
  const files: Record<string, WasmArtifactSize> = {};
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
      } else if (entry.isFile() && entry.name.endsWith('.wasm')) {
        const bytes = readFileSync(absolute);
        files[relative(dist, absolute).replace(/\\/g, '/')] = {
          rawBytes: bytes.byteLength,
          gzipBytes: measureGzipBytes(bytes),
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
      }
    }
  };
  visit(dist);
  return { files };
}

function readLiteRtRuntimeArtifacts(dist: string): HashedArtifactReport {
  const root = resolve(dist, 'litert-wasm');
  const files: Record<string, string> = {};
  if (!existsSync(root)) return files;
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        const path = relative(dist, absolute).replace(/\\/g, '/');
        files[path] = createHash('sha256').update(readFileSync(absolute)).digest('hex');
      }
    }
  };
  visit(root);
  return files;
}

export type ComparisonBaselineResolution =
  | {
      readonly status: 'resolved';
      readonly baseRef: string;
      readonly mergeBase: string;
      readonly baseline: CommittedBundleBaseline;
    }
  | {
      readonly status: 'missing-at-base';
      readonly baseRef: string;
      readonly mergeBase: string;
      readonly baseline: null;
    }
  | {
      readonly status: 'base-unresolvable';
      readonly baseRef: string;
      readonly mergeBase: null;
      readonly baseline: null;
    };

function gitOutputOrNull(repoRoot: string, args: readonly string[]): string | null {
  try {
    return execFileSync('git', [...args], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    }).trim();
  } catch {
    return null;
  }
}

function gitIsAncestor(repoRoot: string, ancestor: string, descendant: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
      cwd: repoRoot,
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the merge base against `baseRef` (`BUNDLE_BASE || GATE_BASE || 'origin/main'`)
 * and loads `scripts/bundle-baseline.json` at that exact commit via `git show`.
 */
export function resolveComparisonBaseline(
  repoRoot: string,
  baseRef: string,
  baselineRepoPath = BUNDLE_BASELINE_PATH,
): ComparisonBaselineResolution {
  const mergeBase = gitOutputOrNull(repoRoot, ['merge-base', 'HEAD', baseRef]);
  if (!mergeBase || !/^[0-9a-f]{40}$/u.test(mergeBase)) {
    return { status: 'base-unresolvable', baseRef, mergeBase: null, baseline: null };
  }
  const rawJson = gitOutputOrNull(repoRoot, ['show', `${mergeBase}:${baselineRepoPath}`]);
  if (rawJson === null) {
    return { status: 'missing-at-base', baseRef, mergeBase, baseline: null };
  }
  const parsed: unknown = JSON.parse(rawJson);
  const baseline = parseBundleBaseline(parsed, `${mergeBase.slice(0, 9)}:${baselineRepoPath}`);
  return { status: 'resolved', baseRef, mergeBase, baseline };
}

export interface BundleGuardCliOptions {
  readonly distDir: string | null;
  readonly writeBaselinePath: string | null;
  readonly verifyBaselinePin: boolean;
  readonly baseRef: string | null;
  readonly allowancesPath: string | null;
  readonly baselinePinPath: string | null;
  /** `--desktop`: check against the desktop renderer table (agentic dist only). Default false: today's tables. */
  readonly desktop: boolean;
}

export function parseBundleGuardCliArgs(argv: readonly string[]): BundleGuardCliOptions {
  let distDir: string | null = null;
  let writeBaselinePath: string | null = null;
  let verifyBaselinePin = false;
  let baseRef: string | null = null;
  let allowancesPath: string | null = null;
  let baselinePinPath: string | null = null;
  let desktop = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--desktop') {
      desktop = true;
    } else if (arg === '--verify-baseline-pin') {
      verifyBaselinePin = true;
    } else if (arg === '--write-baseline') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error('--write-baseline requires a file path.');
      writeBaselinePath = next;
      i += 1;
    } else if (arg === '--base') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error('--base requires a git ref.');
      baseRef = next;
      i += 1;
    } else if (arg === '--allowances') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error('--allowances requires a file path.');
      allowancesPath = next;
      i += 1;
    } else if (arg === '--baseline-pin') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error('--baseline-pin requires a file path.');
      baselinePinPath = next;
      i += 1;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown CLI flag: ${arg}`);
    } else if (distDir === null) {
      distDir = arg;
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }

  return {
    distDir,
    writeBaselinePath,
    verifyBaselinePin,
    baseRef,
    allowancesPath,
    baselinePinPath,
    desktop,
  };
}

function baselineChunksForGroup(
  baselineChunks: Readonly<Record<string, number>>,
  group: 'entry' | 'boot' | 'precache' | 'firstUse',
  currentGroupChunks: Readonly<Record<string, number>>,
): Record<string, number> {
  if (group === 'entry') {
    const out: Record<string, number> = {};
    for (const key of Object.keys(currentGroupChunks)) {
      if (baselineChunks[key] !== undefined) out[key] = baselineChunks[key]!;
    }
    return out;
  }
  if (group === 'boot') {
    const out: Record<string, number> = {};
    for (const key of Object.keys(currentGroupChunks)) {
      if (baselineChunks[key] !== undefined) out[key] = baselineChunks[key]!;
    }
    return out;
  }
  if (group === 'precache') {
    return Object.fromEntries(
      Object.entries(baselineChunks).filter(([key]) => key.startsWith('assets/')),
    );
  }
  return Object.fromEntries(
    Object.entries(baselineChunks).filter(([key]) => !key.startsWith('assets/')),
  );
}

function formatPrecacheExtBreakdown(countsByExt: Readonly<Record<string, number>>): string {
  const entries = Object.entries(countsByExt).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  if (entries.length === 0) return '';
  return `: ${entries.map(([ext, count]) => `${count.toString()} ${ext.replace(/^\./u, '').toUpperCase()}`).join(', ')}`;
}

export interface WorkingTreeBaselineLoadResult {
  readonly path: string;
  readonly baseline: CommittedBundleBaseline | null;
  readonly error: string | null;
}

/**
 * Loads the committed working-tree `scripts/bundle-baseline.json` (or explicit
 * `--baseline-pin` override) without throwing, so callers can both verify the
 * pin and use it as the fallback attribution baseline on first landings.
 */
export function loadWorkingTreeBaseline(
  repoRoot: string,
  baselineRelPath: string = BUNDLE_BASELINE_PATH,
): WorkingTreeBaselineLoadResult {
  const pinFilePath = resolve(repoRoot, baselineRelPath);
  if (!existsSync(pinFilePath)) {
    return {
      path: baselineRelPath,
      baseline: null,
      error: `Missing ${baselineRelPath}; run npm run pins.`,
    };
  }
  try {
    const baseline = parseBundleBaseline(
      JSON.parse(readFileSync(pinFilePath, 'utf8')),
      baselineRelPath,
    );
    return { path: baselineRelPath, baseline, error: null };
  } catch (error) {
    return {
      path: baselineRelPath,
      baseline: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Returns true when the working-tree standalone baseline pin must be verified
 * against the built artifact. Always runs when `--verify-baseline-pin` is
 * passed OR when the comparison base is unresolvable (so shallow clones and
 * missing refs still verify the committed working-tree pin).
 */
export function shouldVerifyWorkingTreeBaselinePin(
  mode: CspBuildMode,
  verifyFlag: boolean,
  comparisonStatus: ComparisonBaselineResolution['status'],
): boolean {
  return mode === 'standalone' && (verifyFlag || comparisonStatus === 'base-unresolvable');
}

export function formatBundleGuardReport(params: {
  readonly mode: CspBuildMode;
  readonly distDisplay: string;
  readonly report: BundleReport;
  readonly budget: BundleBudget;
  readonly totals: BundleBaselineTotals;
  readonly startupResidency: StartupResidencySummary;
  readonly precacheReport: PrecacheReport;
  readonly wasmReport: WasmReport;
  readonly firstUseEvaluation: FirstUseEvaluation;
  readonly comparison: ComparisonBaselineResolution;
  readonly workingTreeBaseline?: WorkingTreeBaselineLoadResult | null;
  readonly growthEvaluation: GrowthAlarmEvaluation | null;
  readonly attribution: DistAttributionSummary;
  readonly crossModeNotice: string | null;
  readonly workerEvaluatedClosures?: readonly WorkerEvaluatedClosureMetric[];
  readonly structuralStatus: {
    readonly precacheImportClean: boolean;
    readonly shapeClean: boolean;
    readonly startupResidencyClean: boolean;
    readonly wasmClean: boolean;
    readonly provenanceAndRoutingClean: boolean;
    readonly workerClosureClean?: boolean;
  };
}): string {
  const lines: string[] = [];
  const baseLabel = params.comparison.mergeBase !== null
    ? `${params.comparison.mergeBase.slice(0, 9)} (merge-base with ${params.comparison.baseRef})`
    : `unresolvable (ref: ${params.comparison.baseRef})`;

  lines.push(`Bundle guard report — mode: ${params.mode} | dist: ${params.distDisplay} | base: ${baseLabel}`);
  lines.push(`Runtime: Node ${process.version} / gzip ${GZIP_MEASURER_ID}`);
  lines.push('');

  if (params.comparison.status === 'missing-at-base') {
    lines.push(
      `Baseline comparison: skipped per-change alarms — no ${BUNDLE_BASELINE_PATH} at merge base ${params.comparison.mergeBase.slice(0, 9)} (first landing); enforcing hard ceilings, per-chunk caps, closure caps, and structural guards.`,
    );
    lines.push('');
  } else if (params.comparison.status === 'base-unresolvable') {
    lines.push(
      `Baseline comparison: skipped per-change alarms — could not resolve merge base with "${params.comparison.baseRef}"; enforcing hard ceilings, per-chunk caps, closure caps, and structural guards.`,
    );
    lines.push('');
  } else if (params.crossModeNotice !== null) {
    lines.push(params.crossModeNotice);
    lines.push('');
  }

  lines.push('1. Start-up & Offline Ceilings + Per-Change Alarms');
  const entryOk = params.totals.entryGzipBytes <= params.budget.entryGzipBytes;
  lines.push(`  Entry JS (assets/${params.report.entryChunk})`);
  lines.push(
    `    size:    ${kb(params.totals.entryGzipBytes).padStart(10)} gzip  (ceiling ${kb(params.budget.entryGzipBytes)}, ${pct(params.totals.entryGzipBytes, params.budget.entryGzipBytes)} used)  [${entryOk ? 'PASS' : 'FAIL'}]`,
  );
  const entryAlarm = params.growthEvaluation?.results.find((r) => r.group === 'entry');
  if (entryAlarm && params.comparison.mergeBase) {
    const tag = entryAlarm.status === 'covered-by-allowance'
      ? `COVERED BY ALLOWANCE: "${entryAlarm.activeAllowance?.reason ?? ''}"`
      : entryAlarm.status.toUpperCase();
    lines.push(
      `    change:  ${signedKb(entryAlarm.deltaBytes).padStart(10)} vs ${params.comparison.mergeBase.slice(0, 9)} (${kb(entryAlarm.baselineBytes)} -> ${kb(entryAlarm.currentBytes)}; alarm +${kb(entryAlarm.alarmDeltaBytes)})  [${tag}]`,
    );
  }

  const bootOk = params.totals.bootGzipBytes <= params.budget.bootGzipBytes;
  lines.push(`  Boot JS (entry + ${Math.max(0, params.report.bootChunks.length - 1).toString()} modulepreloads)`);
  lines.push(
    `    size:    ${kb(params.totals.bootGzipBytes).padStart(10)} gzip  (ceiling ${kb(params.budget.bootGzipBytes)}, ${pct(params.totals.bootGzipBytes, params.budget.bootGzipBytes)} used)  [${bootOk ? 'PASS' : 'FAIL'}]`,
  );
  const bootAlarm = params.growthEvaluation?.results.find((r) => r.group === 'boot');
  if (bootAlarm && params.comparison.mergeBase) {
    const tag = bootAlarm.status === 'covered-by-allowance'
      ? `COVERED BY ALLOWANCE: "${bootAlarm.activeAllowance?.reason ?? ''}"`
      : bootAlarm.status.toUpperCase();
    lines.push(
      `    change:  ${signedKb(bootAlarm.deltaBytes).padStart(10)} vs ${params.comparison.mergeBase.slice(0, 9)} (${kb(bootAlarm.baselineBytes)} -> ${kb(bootAlarm.currentBytes)}; alarm +${kb(bootAlarm.alarmDeltaBytes)})  [${tag}]`,
    );
  }

  const residentRootsDetail = params.startupResidency.roots
    .map((root) => `+${root.chunkPathPrefix.replace(/^assets\//u, '').replace(/-$/u, '')} ${kb(root.addedGzipBytes)}`)
    .join(', ');
  lines.push(
    `  Startup-resident dynamic roots (info): ${kb(params.startupResidency.residentGzipBytes)} gzip across ${params.startupResidency.residentChunkPaths.length.toString()} chunks (${residentRootsDetail})`,
  );

  const precacheJsOk = params.totals.precacheJsGzipBytes <= params.budget.precachedGzipBytes;
  if (params.precacheReport.offlineArtifact && params.precacheReport.urls !== null) {
    const storageOk = params.totals.precacheTotalRawBytes <= params.budget.precacheTotalRawBytes;
    const extBreakdown = formatPrecacheExtBreakdown(params.report.precacheUrlCountsByExt ?? {});
    lines.push(`  Install precache (${params.precacheReport.urls.length.toString()} URLs${extBreakdown})`);
    lines.push(
      `    storage: ${mb(params.totals.precacheTotalRawBytes).padStart(10)} raw   (ceiling ${mb(params.budget.precacheTotalRawBytes)}, ${pct(params.totals.precacheTotalRawBytes, params.budget.precacheTotalRawBytes)} used; ${kb(params.totals.precacheTotalGzipBytes)} total gz)  [${storageOk ? 'PASS' : 'FAIL'}]`,
    );
    lines.push(
      `    js size: ${kb(params.totals.precacheJsGzipBytes).padStart(10)} gzip  (ceiling ${kb(params.budget.precachedGzipBytes)}, ${pct(params.totals.precacheJsGzipBytes, params.budget.precachedGzipBytes)} used)  [${precacheJsOk ? 'PASS' : 'FAIL'}]`,
    );
    const precacheAlarm = params.growthEvaluation?.results.find((r) => r.group === 'precache');
    if (precacheAlarm && params.comparison.mergeBase) {
      const tag = precacheAlarm.status === 'covered-by-allowance'
        ? `COVERED BY ALLOWANCE: "${precacheAlarm.activeAllowance?.reason ?? ''}"`
        : precacheAlarm.status.toUpperCase();
      lines.push(
        `    change:  ${signedKb(precacheAlarm.deltaBytes).padStart(10)} vs ${params.comparison.mergeBase.slice(0, 9)} (${kb(precacheAlarm.baselineBytes)} -> ${kb(precacheAlarm.currentBytes)}; alarm +${kb(precacheAlarm.alarmDeltaBytes)})  [${tag}]`,
      );
    }
  } else {
    lines.push('  Hosted assets/ JS (no install precache manifest — service-worker kill switch)');
    lines.push(
      `    js size: ${kb(params.totals.precacheJsGzipBytes).padStart(10)} gzip  (ceiling ${kb(params.budget.precachedGzipBytes)}, ${pct(params.totals.precacheJsGzipBytes, params.budget.precachedGzipBytes)} used)  [${precacheJsOk ? 'PASS' : 'FAIL'}]`,
    );
  }
  lines.push('');

  const allFirstUse = params.firstUseEvaluation.chunks;
  const totalFirstUseBytes = params.totals.agentOnDemandGzipBytes + params.totals.nonAgentOnDemandGzipBytes;
  const largestClosure = [...allFirstUse].sort((a, b) => b.closureGzipBytes - a.closureGzipBytes)[0] ?? null;
  // A schema 2 base lists no first-use total and no parts: without this every chunk below would read "(new)".
  const partsBase = params.comparison.baseline?.schemaVersion === 1 ? params.comparison.baseline : null;
  const firstUseDeltaText = partsBase !== null && params.comparison.mergeBase !== null
    ? ` (${signedKb(totalFirstUseBytes - (partsBase.totals.agentOnDemandGzipBytes + partsBase.totals.nonAgentOnDemandGzipBytes))} vs ${params.comparison.mergeBase.slice(0, 9)})`
    : '';
  lines.push(
    `2. First-Use Chunks (${allFirstUse.length.toString()} chunks; per-chunk warn > ${kb(params.budget.firstUseChunkWarnGzipBytes)}, fail > ${kb(params.budget.firstUseChunkHardCeilingGzipBytes)}; closure warn > ${kb(params.budget.firstUseClosureWarnGzipBytes)}, fail > ${kb(params.budget.firstUseClosureHardCeilingGzipBytes)}; no aggregate gate)`,
  );
  lines.push(
    `  Informational totals: ${kb(totalFirstUseBytes)} gzip${firstUseDeltaText} — Agent roots ${kb(params.totals.agentOnDemandGzipBytes)}, non-Agent roots ${kb(params.totals.nonAgentOnDemandGzipBytes)}`,
  );
  if (largestClosure !== null) {
    lines.push(
      `  Largest unprecached static closure: ${kb(largestClosure.closureGzipBytes)} gzip (${largestClosure.closureChunkPaths.length.toString()} chunks, ${pct(largestClosure.closureGzipBytes, params.budget.firstUseClosureHardCeilingGzipBytes)} of ${kb(params.budget.firstUseClosureHardCeilingGzipBytes)} ceiling) via ${largestClosure.path}`,
    );
  }
  lines.push('  Largest first-use chunks (own gzip | unprecached static closure):');
  const shownChunks = new Set<string>();
  const highlighted = [
    ...allFirstUse.filter(
      (c) =>
        c.ownGzipBytes > params.budget.firstUseChunkWarnGzipBytes
        || c.closureGzipBytes > params.budget.firstUseClosureWarnGzipBytes,
    ),
    ...allFirstUse.slice(0, 8),
  ].filter((c) => {
    if (shownChunks.has(c.path)) return false;
    shownChunks.add(c.path);
    return true;
  });
  for (const chunk of highlighted) {
    const isFail = chunk.ownGzipBytes > params.budget.firstUseChunkHardCeilingGzipBytes
      || chunk.closureGzipBytes > params.budget.firstUseClosureHardCeilingGzipBytes;
    const isWarn = !isFail && (
      chunk.ownGzipBytes > params.budget.firstUseChunkWarnGzipBytes
      || chunk.closureGzipBytes > params.budget.firstUseClosureWarnGzipBytes
    );
    const status = isFail ? '[FAIL]' : isWarn ? '[WARN]' : '[OK]  ';
    const stem = logicalChunkStem(chunk.path);
    const prevBytes = partsBase?.chunks[stem];
    const deltaNote = partsBase !== null
      ? prevBytes === undefined
        ? ' (new)'
        : ` (${signedKb(chunk.ownGzipBytes - prevBytes)})`
      : '';
    const chunkLabel = chunk.closureChunkPaths.length === 1 ? '1 chunk ' : `${chunk.closureChunkPaths.length.toString().padStart(2)} chunks`;
    lines.push(
      `    ${status} ${kb(chunk.ownGzipBytes).padStart(9)} gz | closure ${kb(chunk.closureGzipBytes).padStart(9)} (${chunkLabel}) | ${chunk.path}${deltaNote}`,
    );
  }
  lines.push('');

  const attributionBase: CommittedBundleBaseline | null = params.comparison.baseline
    ?? params.workingTreeBaseline?.baseline
    ?? null;
  if (attributionBase?.schemaVersion === 2) {
    lines.push(`3. Top Contributors Since ${params.comparison.mergeBase?.slice(0, 9) ?? 'Merge Base'}`);
    lines.push('  (no list of parts for this base)');
    lines.push('');
  } else if (attributionBase !== null) {
    const heading = params.comparison.baseline !== null && params.comparison.mergeBase !== null
      ? `3. Top Contributors Since ${params.comparison.mergeBase.slice(0, 9)} (top ${DEFAULT_SOURCE_DIFF_TOP_N.toString()} per changed group)`
      : `3. Top Contributors vs Working-Tree Baseline (${params.workingTreeBaseline?.path ?? BUNDLE_BASELINE_PATH}, rev ${attributionBase.editorRevision.slice(0, 9)}) (top ${DEFAULT_SOURCE_DIFF_TOP_N.toString()} per changed group)`;
    lines.push(heading);
    const groupSpecs: readonly {
      readonly key: 'entry' | 'boot' | 'precache' | 'firstUse';
      readonly label: string;
      readonly beforeTotal: number;
      readonly afterTotal: number;
    }[] = params.mode === attributionBase.mode
      ? [
          { key: 'entry', label: 'Entry', beforeTotal: attributionBase.totals.entryGzipBytes, afterTotal: params.totals.entryGzipBytes },
          { key: 'boot', label: 'Boot', beforeTotal: attributionBase.totals.bootGzipBytes, afterTotal: params.totals.bootGzipBytes },
          { key: 'precache', label: 'Install precache JS', beforeTotal: attributionBase.totals.precacheJsGzipBytes, afterTotal: params.totals.precacheJsGzipBytes },
          {
            key: 'firstUse',
            label: 'First-use JS',
            beforeTotal: attributionBase.totals.agentOnDemandGzipBytes + attributionBase.totals.nonAgentOnDemandGzipBytes,
            afterTotal: params.totals.agentOnDemandGzipBytes + params.totals.nonAgentOnDemandGzipBytes,
          },
        ]
      : [
          { key: 'entry', label: 'Entry (cross-mode info)', beforeTotal: attributionBase.totals.entryGzipBytes, afterTotal: params.totals.entryGzipBytes },
          { key: 'boot', label: 'Boot (cross-mode info)', beforeTotal: attributionBase.totals.bootGzipBytes, afterTotal: params.totals.bootGzipBytes },
        ];

    for (const groupSpec of groupSpecs) {
      const diff = computeGroupDiffs({
        beforeSources: attributionBase.sources[groupSpec.key],
        afterSources: params.attribution.sourcesByGroup[groupSpec.key],
        beforeChunks: baselineChunksForGroup(attributionBase.chunks, groupSpec.key, params.attribution.chunksByGroup[groupSpec.key]),
        afterChunks: params.attribution.chunksByGroup[groupSpec.key],
        missingSourcemaps: params.attribution.missingSourcemapsByGroup[groupSpec.key],
        topN: DEFAULT_SOURCE_DIFF_TOP_N,
      });
      const netGroupDelta = groupSpec.afterTotal - groupSpec.beforeTotal;
      const unitLabel = diff.attributionMode === 'sourcemap' ? 'source(s)' : 'chunk(s)';
      lines.push(
        `  [${groupSpec.label}] ${signedKb(netGroupDelta)} net (${kb(groupSpec.beforeTotal)} -> ${kb(groupSpec.afterTotal)}) across ${diff.totalChangedCount.toString()} changed ${unitLabel}:`,
      );
      if (diff.degradedReason !== null) {
        lines.push(`    Note: ${diff.degradedReason}.`);
      }
      if (diff.rows.length === 0) {
        lines.push('    (no changed contributors)');
      } else {
        for (const row of diff.rows) {
          const suffix = row.status === 'added'
            ? ' (new in group)'
            : row.status === 'removed'
              ? ' (evicted)'
              : '';
          lines.push(
            `    ${signedKb(row.deltaBytes).padStart(9)}  (${kb(row.beforeBytes)} -> ${kb(row.afterBytes)})  ${row.key}${suffix}`,
          );
        }
      }
    }
    lines.push('');
  } else {
    const workingTreePath = params.workingTreeBaseline?.path ?? BUNDLE_BASELINE_PATH;
    const skipReason = params.comparison.status === 'missing-at-base'
      ? `no ${BUNDLE_BASELINE_PATH} at merge base ${params.comparison.mergeBase.slice(0, 9)} and no working-tree ${workingTreePath} to compare`
      : `could not resolve merge base "${params.comparison.baseRef}" and no working-tree ${workingTreePath} to compare`;
    lines.push('3. Top Contributors Since Merge Base');
    lines.push(`  (skipped: ${skipReason})`);
    lines.push('');
  }

  const wasmEntries = Object.entries(params.wasmReport.files);
  const wasmRaw = wasmEntries.reduce((sum, [, size]) => sum + size.rawBytes, 0);
  const wasmGzip = wasmEntries.reduce((sum, [, size]) => sum + size.gzipBytes, 0);
  const lazyPaths = Object.keys(matchLazyWasmModules(params.wasmReport, LAZY_WASM_MODULES).matched);
  const lazyRaw = lazyPaths.reduce((sum, path) => sum + params.wasmReport.files[path]!.rawBytes, 0);
  const lazyGzip = lazyPaths.reduce((sum, path) => sum + params.wasmReport.files[path]!.gzipBytes, 0);
  lines.push('4. Structural, Provenance & Offline Boundaries');
  lines.push(
    params.precacheReport.offlineArtifact
      ? `  Precache -> first-use static import fence: ${params.structuralStatus.precacheImportClean ? 'PASS' : 'FAIL'} (${Object.keys(params.report.chunkGzipBytes).length.toString()} assets JS chunks checked)`
      : '  Precache -> first-use static import fence: N/A (hosted kill-switch service worker)',
  );
  lines.push(`  Entry / boot / shipped source-shape & preload fences: ${params.structuralStatus.shapeClean ? 'PASS' : 'FAIL'}`);
  lines.push(`  Startup-resident dynamic roots: ${params.structuralStatus.startupResidencyClean ? 'PASS' : 'FAIL'}`);
  lines.push(
    `  WASM SHA-256 + byte allowlist (${kb(wasmRaw)} raw / ${kb(wasmGzip)} gz, of which lazy feature modules ${kb(lazyRaw)} raw / ${kb(lazyGzip)} gz; raw-wasm 0 B): ${params.structuralStatus.wasmClean ? 'PASS' : 'FAIL'}`,
  );
  lines.push(
    `  LiteRT runtime, remote-model pins, worker routing & companion absence: ${params.structuralStatus.provenanceAndRoutingClean ? 'PASS' : 'FAIL'}`,
  );
  if (params.workerEvaluatedClosures !== undefined) {
    lines.push(
      `  Worker evaluated-closure & page-chunk fence: ${(params.structuralStatus.workerClosureClean ?? true) ? 'PASS' : 'FAIL'} (${params.workerEvaluatedClosures.length.toString()} workers checked)`,
    );
    lines.push(...formatWorkerEvaluatedClosuresSummary(params.workerEvaluatedClosures));
  }
  if (params.growthEvaluation && params.growthEvaluation.staleAllowances.length > 0) {
    lines.push(
      `  Note: ${params.growthEvaluation.staleAllowances.length.toString()} stale allowance entry(s) in ${BUNDLE_GROWTH_ALLOWANCES_PATH} grant 0 B and will be pruned by npm run pins.`,
    );
  }

  return lines.join('\n');
}

function run(): void {
  const repoRoot = resolve(import.meta.dirname, '..');
  let cli: BundleGuardCliOptions;
  try {
    cli = parseBundleGuardCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  const sourcePinErrors = evaluateSourcePathPinExistence(repoRoot, SOURCE_PATH_PINS);
  if (sourcePinErrors.length > 0) {
    console.error('Bundle source-path pin check failed:');
    for (const error of sourcePinErrors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }

  const distDisplay = cli.distDir ?? process.env.GIMPSHOP_BUILD_OUT_DIR ?? 'dist';
  const dist = resolve(repoRoot, distDisplay);
  if (!existsSync(dist)) {
    console.error(`${distDisplay}/ not found — run \`npm run build\` before checking the bundle guard.`);
    process.exitCode = 1;
    return;
  }

  const artifactMode = readBundleArtifactMode(dist);
  const precacheReport = readPrecacheReport(dist);
  const precachePolicy: PrecachePolicy = {
    onDemandPathSegments: PRECACHE_ON_DEMAND_PATH_SEGMENTS,
    onDemandExtensions: PRECACHE_ON_DEMAND_EXTENSIONS,
  };
  // Evaluate manifest path exclusions before reading any precached file so an
  // excluded directory or entry is always named by the exclusion guard first.
  const precacheManifestErrors = evaluatePrecacheManifest(precacheReport, precachePolicy);
  const report = readBundleReport(dist);
  const precacheStorageErrors = report.precacheStorageErrors ?? [];
  const javaScriptArtifacts = readJavaScriptArtifacts(dist);
  const attribution = readDistAttribution(dist, report, javaScriptArtifacts);

  const headBytes = headScriptBytes(report);
  const entryGzipBytes = (report.chunkGzipBytes[report.entryChunk] ?? 0) + headBytes;
  const bootGzipBytes = report.bootChunks.reduce(
    (sum, name) => sum + (report.chunkGzipBytes[name] ?? 0),
    headBytes,
  );
  const precacheJsGzipBytes = [...Object.values(report.chunkGzipBytes), ...Object.values(report.precachedImageDecodeChunkGzipBytes ?? {})]
    .reduce((sum, bytes) => sum + bytes, headBytes);
  const agentOnDemandGzipBytes = Object.values(report.onDemandChunkGzipBytes)
    .flatMap((chunks) => Object.values(chunks))
    .reduce((sum, bytes) => sum + bytes, 0);
  const nonAgentOnDemandGzipBytes = Object.values(report.nonAgentOnDemandChunkGzipBytes)
    .flatMap((chunks) => Object.values(chunks))
    .reduce((sum, bytes) => sum + bytes, 0);

  const totals: BundleBaselineTotals = {
    entryGzipBytes,
    bootGzipBytes,
    precacheJsGzipBytes,
    precacheTotalRawBytes: report.precacheTotalRawBytes ?? 0,
    precacheTotalGzipBytes: report.precacheTotalGzipBytes ?? 0,
    agentOnDemandGzipBytes,
    nonAgentOnDemandGzipBytes,
  };

  const headRevision = gitOutputOrNull(repoRoot, ['rev-parse', 'HEAD']) ?? '0'.repeat(40);
  const currentBaseline = buildBundleBaseline({
    mode: artifactMode,
    editorRevision: headRevision,
    nodeVersion: process.version,
    zlibVersion: GZIP_MEASURER_ID,
    totals,
    chunksByStem: attribution.chunksByStem,
    sourcesByGroup: attribution.sourcesByGroup,
  });

  if (cli.writeBaselinePath !== null) {
    const outPath = resolve(repoRoot, cli.writeBaselinePath);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(roundBundleBaseline(artifactMode, totals), null, 2)}\n`);
    console.log(
      `Wrote ${cli.writeBaselinePath} (${artifactMode}, rounded to 1 kB from entry ${kb(totals.entryGzipBytes)}, boot ${kb(totals.bootGzipBytes)}, precache JS ${kb(totals.precacheJsGzipBytes)}).`,
    );
    return;
  }

  let budget: BundleBudget;
  try {
    budget = bundleBudgetForRun(artifactMode, cli.desktop);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }
  const wasmReport = readWasmReport(dist);
  const wasmBudget: WasmBudget = {
    totalRawBytes: TOTAL_WASM_RAW_BUDGET_BYTES,
    totalGzipBytes: TOTAL_WASM_GZIP_BUDGET_BYTES,
    rawDecoderRawBytes: RAW_WASM_RAW_BUDGET_BYTES,
    rawDecoderGzipBytes: RAW_WASM_GZIP_BUDGET_BYTES,
    approvedArtifacts: APPROVED_WASM_ARTIFACTS,
    lazyModules: LAZY_WASM_MODULES,
  };
  const indexHtmlPath = resolve(dist, 'index.html');
  const lazyWasmContext: LazyWasmContext = {
    bootTexts: {
      ...(existsSync(indexHtmlPath) ? { 'index.html': readFileSync(indexHtmlPath, 'utf8') } : {}),
      ...Object.fromEntries(
        report.bootChunks.map((name) => [`assets/${name}`, javaScriptArtifacts[`assets/${name}`] ?? ''] as const),
      ),
    },
    precacheUrls: precacheReport.offlineArtifact ? precacheReport.urls : null,
  };
  const startupResidency = summarizeStartupResidency(
    report,
    javaScriptArtifacts,
    STARTUP_RESIDENT_DYNAMIC_ROOTS,
  );
  const firstUseEvaluation = evaluateFirstUseChunks(report, budget);

  const bundleErrors = evaluateBundleBudget(report, budget, artifactMode);
  const startupResidencyErrors = evaluateStartupResidency(
    startupResidency,
    STARTUP_RESIDENT_DYNAMIC_ROOTS,
    precachePolicy,
  );
  const wasmErrors = [
    ...evaluateWasmBudget(wasmReport, wasmBudget),
    ...evaluateLazyWasmModules(wasmReport, LAZY_WASM_MODULES, lazyWasmContext),
  ];
  const liteRtErrors = evaluateLiteRtRuntimeArtifacts(readLiteRtRuntimeArtifacts(dist));
  const precacheStaticImportErrors = evaluatePrecacheStaticImportBoundary(
    javaScriptArtifacts,
    precacheReport,
    precachePolicy,
  );
  const precacheOrphans = findPrecacheOrphanChunks(
    javaScriptArtifacts,
    precacheReport,
    existsSync(indexHtmlPath) ? readFileSync(indexHtmlPath, 'utf8') : '',
  );
  // Desktop registers no service worker, so nothing is install-precached there: orphans are reported, not failed.
  const precacheOrphanErrors = cli.desktop ? [] : evaluatePrecacheOrphanChunks(precacheOrphans);
  // Desktop and hosted builds install nothing for offline use.
  const offlineDeadCode: OfflineDeadCode[] | null = cli.desktop || !precacheReport.offlineArtifact || precacheReport.urls === null ? null : findOfflineDeadCode({
    artifacts: javaScriptArtifacts,
    precached: precacheReport.urls,
    indexHtml: existsSync(indexHtmlPath) ? readFileSync(indexHtmlPath, 'utf8') : '',
    startedByWorkerCode: PRECACHE_ORPHAN_ALLOWANCES.map((allowance) => allowance.stem),
    sourceMap: (path) => { const map = resolve(dist, `${path}.map`); return existsSync(map) ? readFileSync(map, 'utf8') : null; },
  });
  const offlineDeadCodeErrors = offlineDeadCode === null ? [] : evaluateOfflineDeadCode(offlineDeadCode);
  const workerOutputErrors = evaluateWorkerOutputRouting(
    Object.fromEntries(
      WORKER_OUTPUT_FILE_KINDS.map((kind) => [kind, workerOutputFileName(kind)]),
    ) as Record<WorkerOutputFileKind, string>,
    precachePolicy,
  );
  const workerArtifactErrors = evaluateWorkerArtifactRouting(javaScriptArtifacts, precachePolicy);
  const workerEvaluatedClosures = computeWorkerEvaluatedClosures(report, javaScriptArtifacts, {
    hasInstallPrecache: precacheReport.offlineArtifact,
  });
  const workerClosureErrors = evaluateWorkerEvaluatedClosures(workerEvaluatedClosures, {
    allChunkSources: report.allChunkSources,
  });
  const companionErrors = evaluateAgentCompanionArtifactAbsence(javaScriptArtifacts, artifactMode);
  const remoteModelErrors = evaluateRemoteModelArtifacts(javaScriptArtifacts);
  const commandPaletteErrors = evaluateCommandPaletteArtifact(dist);
  const segmentationErrors = evaluateSegmentationLazyArtifact(dist);

  const allowancesFilePath = resolve(repoRoot, cli.allowancesPath ?? BUNDLE_GROWTH_ALLOWANCES_PATH);
  let allowancesFile: BundleGrowthAllowancesFile = { schemaVersion: 1, allowances: [] };
  const allowanceValidationErrors: string[] = [];
  if (existsSync(allowancesFilePath)) {
    try {
      const parsedAllowances: unknown = JSON.parse(readFileSync(allowancesFilePath, 'utf8'));
      allowancesFile = parseBundleGrowthAllowances(
        parsedAllowances,
        cli.allowancesPath ?? BUNDLE_GROWTH_ALLOWANCES_PATH,
      );
    } catch (error) {
      allowanceValidationErrors.push(error instanceof Error ? error.message : String(error));
    }
  } else if (cli.allowancesPath !== null) {
    allowanceValidationErrors.push(`Allowances file not found: ${cli.allowancesPath}`);
  }

  const baseRef = cli.baseRef ?? process.env.BUNDLE_BASE ?? process.env.GATE_BASE ?? 'origin/main';
  let comparison: ComparisonBaselineResolution;
  const baselineErrors: string[] = [];
  try {
    comparison = resolveComparisonBaseline(repoRoot, baseRef);
  } catch (error) {
    baselineErrors.push(error instanceof Error ? error.message : String(error));
    comparison = { status: 'base-unresolvable', baseRef, mergeBase: null, baseline: null };
  }

  if (comparison.mergeBase !== null) {
    for (const entry of allowancesFile.allowances) {
      if (!gitIsAncestor(repoRoot, entry.baseCommit, 'HEAD')) {
        allowanceValidationErrors.push(
          `Allowance for ${entry.group} references baseCommit ${entry.baseCommit}, which is not an ancestor of HEAD.`,
        );
      }
    }
  }

  let growthEvaluation: GrowthAlarmEvaluation | null = null;
  let crossModeNotice: string | null = null;
  if (comparison.status === 'resolved') {
    if (comparison.baseline.mode === artifactMode) {
      growthEvaluation = evaluateGrowthAlarms(
        totals,
        comparison.baseline.totals,
        comparison.mergeBase,
        allowancesFile.allowances,
      );
    } else {
      crossModeNotice = `Cross-mode comparison: current mode is ${artifactMode} while baseline at ${comparison.mergeBase.slice(0, 9)} is ${comparison.baseline.mode}; per-change alarms apply only when modes match (enforcing hard ceilings, per-chunk caps, closure caps, and structural guards).`;
    }
  }

  const baselinePinRelPath = cli.baselinePinPath ?? BUNDLE_BASELINE_PATH;
  const verifyWorkingTreePin = shouldVerifyWorkingTreeBaselinePin(
    artifactMode,
    cli.verifyBaselinePin,
    comparison.status,
  );
  const workingTreeBaseline: WorkingTreeBaselineLoadResult | null =
    verifyWorkingTreePin || comparison.status !== 'resolved'
      ? loadWorkingTreeBaseline(repoRoot, baselinePinRelPath)
      : null;

  const baselinePinErrors: string[] = [];
  if (verifyWorkingTreePin) {
    if (workingTreeBaseline === null || workingTreeBaseline.error !== null || workingTreeBaseline.baseline === null) {
      baselinePinErrors.push(workingTreeBaseline?.error ?? `Missing ${baselinePinRelPath}; run npm run pins.`);
    } else {
      baselinePinErrors.push(...verifyBundleBaselinePin(currentBaseline, workingTreeBaseline.baseline));
    }
  }

  const allErrors = [
    ...bundleErrors,
    ...startupResidencyErrors,
    ...wasmErrors,
    ...liteRtErrors,
    ...precacheManifestErrors,
    ...precacheStorageErrors,
    ...readServiceWorkerStampErrors(dist, precacheReport),
    ...precacheStaticImportErrors,
    ...precacheOrphanErrors,
    ...offlineDeadCodeErrors,
    ...workerOutputErrors,
    ...workerArtifactErrors,
    ...workerClosureErrors,
    ...companionErrors,
    ...remoteModelErrors,
    ...commandPaletteErrors,
    ...segmentationErrors,
    ...allowanceValidationErrors,
    ...baselineErrors,
    ...(growthEvaluation?.errors ?? []),
    ...baselinePinErrors,
  ];

  const shapeErrors = bundleErrors.filter(
    (msg) =>
      msg.includes('shape guard')
      || msg.includes('source file(s)')
      || msg.includes('shipped-source')
      || msg.includes('modulepreload')
      || msg.includes('Unreviewed on-demand'),
  );
  const formattedReport = formatBundleGuardReport({
    mode: artifactMode,
    distDisplay,
    report,
    budget,
    totals,
    startupResidency,
    precacheReport,
    wasmReport,
    firstUseEvaluation,
    comparison,
    workingTreeBaseline,
    growthEvaluation,
    attribution,
    crossModeNotice,
    workerEvaluatedClosures,
    structuralStatus: {
      precacheImportClean:
        precacheManifestErrors.length === 0
        && precacheStorageErrors.length === 0
        && precacheStaticImportErrors.length === 0,
      shapeClean: shapeErrors.length === 0,
      startupResidencyClean: startupResidencyErrors.length === 0,
      wasmClean: wasmErrors.length === 0,
      provenanceAndRoutingClean:
        liteRtErrors.length === 0
        && workerOutputErrors.length === 0
        && workerArtifactErrors.length === 0
        && companionErrors.length === 0
        && remoteModelErrors.length === 0
        && commandPaletteErrors.length === 0
        && segmentationErrors.length === 0,
      workerClosureClean: workerClosureErrors.length === 0,
    },
  });

  console.log(formattedReport);
  if (cli.desktop) {
    console.log('Budget table: desktop renderer (--desktop): local app:// files, no service worker; first-use ceilings price eval only, precache ceilings are app-package backstops, precache orphans are info.');
  }
  if (precacheOrphans.length > 0) {
    console.log(`Precache orphans (precached, reached only from unprecached chunks): ${precacheOrphans
      .map((orphan) => `${orphan.stem} ${kb(orphan.gzipBytes)}`).join(', ')}`);
  }
  if (offlineDeadCode !== null && offlineDeadCode.length > 0) {
    console.log(`Installed code only on-demand chunks reach: ${kb(offlineDeadCode.reduce((sum, entry) => sum + entry.bytes, 0))} minified across ${offlineDeadCode.length.toString()} sources; largest ${offlineDeadCode
      .slice(0, 12).map((entry) => `${entry.source} ${kb(entry.bytes)}`).join(', ')}`);
  }

  if (allErrors.length > 0) {
    console.error('\nBundle guard FAILED:');
    for (const error of allErrors) console.error(`- ${error}`);
    console.error(`\nLimits: ${formatBundleBudgetLimits(budget)}`);
    process.exitCode = 1;
  }
}

// CLI entrypoint (vite-node scripts/check-bundle-budget.ts). Vitest imports the
// pure evaluator without touching dist/ on disk.
if (!process.env.VITEST) run();
