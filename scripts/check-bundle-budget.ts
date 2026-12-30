import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import {
  WORKER_OUTPUT_FILE_KINDS,
  workerOutputFileName,
  type WorkerOutputFileKind,
} from './chunk-policy';
import { evaluateRemoteModelArtifacts } from './remote-model-artifacts';
import { checkStampedServiceWorker, isInstallPrecachedImageDecodeAssetPath } from './sw-build';
import { HEAD_SCRIPTS, offlineDecisionErrors } from './offline-plan';
import { evaluateOfflineDeadCode, findOfflineDeadCode, type OfflineDeadCode } from './offline-dead-code';
import {
  computeWorkerEvaluatedClosures,
  evaluateWorkerEvaluatedClosures,
  formatWorkerEvaluatedClosuresSummary,
  type WorkerEvaluatedClosureMetric,
} from './worker-closure-guard';
import { buildCspMetaValue, type CspBuildMode } from '@/lib/security/cspPolicy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Boundary Evaluator Imports              — Import markers and deferred evaluators compose the standalone artifact checks once.
//   2. Budget Rationale and Limits             — First-load ceilings and approved WASM allowlists stay auditable together.
//   3. Chunk and Precache Routing              — Chunk-name fences, on-demand paths, roots, and extensions share install-cost policy.
//   4. Agent Artifact Fence                    — Reserved roots and forbidden literals keep provider credentials and companions unshipped.
//   5. Report Contracts and Policy Evaluation  — Bundle, WASM, precache, and first-use closure shapes feed their pure evaluators.
//   6. JavaScript Bundle Evaluation            — First-load ceilings and structural fences produce one ordered diagnostic list.
//   7. Distribution Readers and CLI            — Dist scanners, structured reports, and process exit share filesystem context.
// Search for "── N." to jump.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Boundary Evaluator Imports ─────────────────────────────────────────────

// This script is also directly runnable. Mark the imported evaluator so it
// does not execute its own CLI report while the central gate is composing it.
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

// ADR 0162: hard ceiling for the entry chunk (`assets/index-*.js`).
export const ENTRY_HARD_CEILING_GZIP_BYTES = 450 * KB;

// Hard ceiling for the first-load boot set (entry + index.html modulepreloads).
// Everything loaded after first page load (precache JS, first-use chunks and closures) only informs.
export const BOOT_HARD_CEILING_GZIP_BYTES = 850 * KB;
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
// ── 3. Chunk and Precache Routing ─────────────────────────────────────────────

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

// ── 4. Agent Artifact Fence ───────────────────────────────────────────────────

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

// ── 5. Report Contracts and Policy Evaluation ─────────────────────────────────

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
  /** gzip byte sizes grouped by Agent-family on-demand root. */
  onDemandChunkGzipBytes: Record<string, Record<string, number>>;
  /** gzip byte sizes grouped by reviewed non-Agent first-use root. */
  nonAgentOnDemandChunkGzipBytes: Record<string, Record<string, number>>;
  /** First-use-looking output roots not admitted by the reviewed registry. */
  unknownOnDemandRoots: string[];
  /** Entry chunk plus every JS chunk index.html eagerly references via `<link rel="modulepreload">`. */
  bootChunks: string[];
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
  /** Per-chunk own gzip and unprecached static-import closure metrics for first-use chunks (informational). */
  firstUseChunks?: readonly FirstUseChunkMetric[];
}

export function defaultBundleBudgetForMode(_mode: CspBuildMode = 'standalone'): BundleBudget {
  return {
    entryGzipBytes: ENTRY_HARD_CEILING_GZIP_BYTES,
    bootGzipBytes: BOOT_HARD_CEILING_GZIP_BYTES,
    forbiddenBootChunkNamePrefixes: BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES,
  };
}

/** The table a run checks: entry and boot keep firm limits; `--desktop` still requires an agentic dist. */
export function bundleBudgetForRun(mode: CspBuildMode, desktop: boolean): BundleBudget {
  if (desktop && mode !== 'agentic') {
    throw new Error(`--desktop checks the desktop renderer, which is the agentic build; this dist is ${mode}.`);
  }
  return defaultBundleBudgetForMode(mode);
}

export function formatBundleBudgetLimits(budget: BundleBudget): string {
  return `entry <= ${kb(budget.entryGzipBytes)}, boot <= ${kb(budget.bootGzipBytes)} gzip (precache and first-use are informational)`;
}

export interface BundleBudget {
  entryGzipBytes: number;
  bootGzipBytes: number;
  /** Chunk-name prefixes that must never appear in the modulepreload list. */
  forbiddenBootChunkNamePrefixes: readonly string[];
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

export interface FirstUseClosureOptions {
  /**
   * True when the artifact ships an install precache (standalone/agentic), so
   * `assets/` chunks are already cached before any click. False for hosted
   * builds (no precache manifest), where only boot chunks are already loaded.
   */
  readonly hasInstallPrecache?: boolean;
  /** Dist-relative chunk paths already loaded before a person opens a first-use surface. */
  readonly alreadyLoadedChunkPaths?: ReadonlySet<string> | readonly string[];
}

/**
 * Computes every first-use chunk's own gzip size and its static-import closure (informational).
 */
export function computeFirstUseStaticClosures(
  report: BundleReport,
  artifacts: Readonly<Record<string, string>>,
  options: FirstUseClosureOptions = {},
): FirstUseChunkMetric[] {
  const hasInstallPrecache = options.hasInstallPrecache ?? true;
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

  let alreadyLoadedPaths: Set<string> | null = null;
  if (!hasInstallPrecache) {
    if (options.alreadyLoadedChunkPaths !== undefined) {
      alreadyLoadedPaths = new Set(options.alreadyLoadedChunkPaths);
    } else {
      alreadyLoadedPaths = new Set<string>();
      const stack = report.bootChunks.map((name) => `assets/${name}`);
      while (stack.length > 0) {
        const current = stack.pop();
        if (current === undefined || alreadyLoadedPaths.has(current)) continue;
        alreadyLoadedPaths.add(current);
        for (const next of staticEdges.get(current) ?? []) {
          if (!alreadyLoadedPaths.has(next)) stack.push(next);
        }
      }
    }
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

/** Strips Rollup's 8-character content hash and `.js` suffix while preserving directory roots. */
export function logicalChunkStem(distRelativePath: string): string {
  const normalized = distRelativePath.replace(/\\/g, '/').replace(/^\.?\/+/u, '');
  const slashIndex = normalized.lastIndexOf('/');
  const directory = slashIndex >= 0 ? normalized.slice(0, slashIndex) : '';
  const fileName = slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
  const stem = fileName.replace(/-[A-Za-z0-9_-]{8}\.js$/u, '').replace(/\.js$/u, '');
  return directory ? `${directory}/${stem}` : stem;
}

export interface BundleTotals {
  readonly entryGzipBytes: number;
  readonly bootGzipBytes: number;
  readonly precacheJsGzipBytes: number;
  readonly precacheTotalRawBytes: number;
  readonly precacheTotalGzipBytes: number;
  readonly agentOnDemandGzipBytes: number;
  readonly nonAgentOnDemandGzipBytes: number;
}

// ── 6. JavaScript Bundle Evaluation ───────────────────────────────────────────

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

/** First-use chunk metrics are informational only; they never fail a build. */
export function evaluateFirstUseChunks(report: BundleReport): FirstUseEvaluation {
  return { chunks: firstUseMetricsFromReport(report), errors: [], warnings: [] };
}

const headScriptBytes = (report: BundleReport): number =>
  Object.values(report.headScriptGzipBytes ?? {}).reduce((sum, bytes) => sum + bytes, 0);

/**
 * Pure budget evaluation: enforces firm entry and boot limits, registered
 * on-demand roots, and the lazy-chunk modulepreload ban. Everything loaded
 * after first page load only informs.
 */
export function evaluateBundleBudget(
  report: BundleReport,
  budget: BundleBudget,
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

  if (report.unknownOnDemandRoots.length > 0) {
    errors.push(
      `Unreviewed on-demand output root(s): ${report.unknownOnDemandRoots.join(', ')}. Register each root in NON_AGENT_ON_DEMAND_JS_ROOTS and its matching precache policy before excluding it from install.`,
    );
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

// ── 7. Distribution Readers and CLI ───────────────────────────────────────────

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
    allChunkSources,
    precacheTotalRawBytes: precacheStorage.totalRawBytes,
    precacheTotalGzipBytes: precacheStorage.totalGzipBytes,
    precacheUrlCountsByExt: precacheStorage.countsByExt,
    precacheStorageErrors: precacheStorage.errors,
  };
  const firstUseChunks = computeFirstUseStaticClosures(baseReport, javaScriptArtifacts, {
    hasInstallPrecache: precacheReport.offlineArtifact && precacheReport.urls !== null,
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

export interface BundleGuardCliOptions {
  readonly distDir: string | null;
  /** `--desktop`: check against the desktop renderer table (agentic dist only). Default false: today's tables. */
  readonly desktop: boolean;
}

export function parseBundleGuardCliArgs(argv: readonly string[]): BundleGuardCliOptions {
  let distDir: string | null = null;
  let desktop = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--desktop') {
      desktop = true;
    } else if (arg === '--verify-baseline-pin') {
      // Accepted for older landing callers; the baseline pin is gone.
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown CLI flag: ${arg}`);
    } else if (distDir === null) {
      distDir = arg;
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }

  return { distDir, desktop };
}

function formatPrecacheExtBreakdown(countsByExt: Readonly<Record<string, number>>): string {
  const entries = Object.entries(countsByExt).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  if (entries.length === 0) return '';
  return `: ${entries.map(([ext, count]) => `${count.toString()} ${ext.replace(/^\./u, '').toUpperCase()}`).join(', ')}`;
}

export function formatBundleGuardReport(params: {
  readonly mode: CspBuildMode;
  readonly distDisplay: string;
  readonly report: BundleReport;
  readonly budget: BundleBudget;
  readonly totals: BundleTotals;
  readonly precacheReport: PrecacheReport;
  readonly wasmReport: WasmReport;
  readonly firstUseEvaluation: FirstUseEvaluation;
  readonly workerEvaluatedClosures?: readonly WorkerEvaluatedClosureMetric[];
  readonly structuralStatus: {
    readonly precacheImportClean: boolean;
    readonly shapeClean: boolean;
    readonly wasmClean: boolean;
    readonly provenanceAndRoutingClean: boolean;
    readonly workerClosureClean?: boolean;
  };
}): string {
  const lines: string[] = [];

  lines.push(`Bundle guard report — mode: ${params.mode} | dist: ${params.distDisplay}`);
  lines.push(`Runtime: Node ${process.version} / gzip ${GZIP_MEASURER_ID}`);
  lines.push('');

  lines.push('1. Start-up Ceilings & Offline Totals');
  const entryOk = params.totals.entryGzipBytes <= params.budget.entryGzipBytes;
  lines.push(`  Entry JS (assets/${params.report.entryChunk})`);
  lines.push(
    `    size:    ${kb(params.totals.entryGzipBytes).padStart(10)} gzip  (ceiling ${kb(params.budget.entryGzipBytes)}, ${pct(params.totals.entryGzipBytes, params.budget.entryGzipBytes)} used)  [${entryOk ? 'PASS' : 'FAIL'}]`,
  );

  const bootOk = params.totals.bootGzipBytes <= params.budget.bootGzipBytes;
  lines.push(`  Boot JS (entry + ${Math.max(0, params.report.bootChunks.length - 1).toString()} modulepreloads)`);
  lines.push(
    `    size:    ${kb(params.totals.bootGzipBytes).padStart(10)} gzip  (ceiling ${kb(params.budget.bootGzipBytes)}, ${pct(params.totals.bootGzipBytes, params.budget.bootGzipBytes)} used)  [${bootOk ? 'PASS' : 'FAIL'}]`,
  );

  if (params.precacheReport.offlineArtifact && params.precacheReport.urls !== null) {
    const extBreakdown = formatPrecacheExtBreakdown(params.report.precacheUrlCountsByExt ?? {});
    lines.push(`  Install precache (${params.precacheReport.urls.length.toString()} URLs${extBreakdown}) [INFO]`);
    lines.push(
      `    storage: ${mb(params.totals.precacheTotalRawBytes).padStart(10)} raw   (${kb(params.totals.precacheTotalGzipBytes)} total gz)`,
    );
    lines.push(
      `    js size: ${kb(params.totals.precacheJsGzipBytes).padStart(10)} gzip`,
    );
  } else {
    lines.push('  Hosted assets/ JS (no install precache manifest — service-worker kill switch) [INFO]');
    lines.push(
      `    js size: ${kb(params.totals.precacheJsGzipBytes).padStart(10)} gzip`,
    );
  }
  lines.push('');

  const allFirstUse = params.firstUseEvaluation.chunks;
  const totalFirstUseBytes = params.totals.agentOnDemandGzipBytes + params.totals.nonAgentOnDemandGzipBytes;
  const largestClosure = [...allFirstUse].sort((a, b) => b.closureGzipBytes - a.closureGzipBytes)[0] ?? null;
  lines.push(`2. First-Use Chunks (${allFirstUse.length.toString()} chunks; informational)`);
  lines.push(
    `  Informational totals: ${kb(totalFirstUseBytes)} gzip — Agent roots ${kb(params.totals.agentOnDemandGzipBytes)}, non-Agent roots ${kb(params.totals.nonAgentOnDemandGzipBytes)}`,
  );
  if (largestClosure !== null) {
    lines.push(
      `  Largest unprecached static closure: ${kb(largestClosure.closureGzipBytes)} gzip (${largestClosure.closureChunkPaths.length.toString()} chunks) via ${largestClosure.path}`,
    );
  }
  lines.push('  Largest first-use chunks (own gzip | unprecached static closure):');
  for (const chunk of allFirstUse.slice(0, 8)) {
    const chunkLabel = chunk.closureChunkPaths.length === 1 ? '1 chunk ' : `${chunk.closureChunkPaths.length.toString().padStart(2)} chunks`;
    lines.push(
      `    [INFO] ${kb(chunk.ownGzipBytes).padStart(9)} gz | closure ${kb(chunk.closureGzipBytes).padStart(9)} (${chunkLabel}) | ${chunk.path}`,
    );
  }
  lines.push('');

  const wasmEntries = Object.entries(params.wasmReport.files);
  const wasmRaw = wasmEntries.reduce((sum, [, size]) => sum + size.rawBytes, 0);
  const wasmGzip = wasmEntries.reduce((sum, [, size]) => sum + size.gzipBytes, 0);
  const lazyPaths = Object.keys(matchLazyWasmModules(params.wasmReport, LAZY_WASM_MODULES).matched);
  const lazyRaw = lazyPaths.reduce((sum, path) => sum + params.wasmReport.files[path]!.rawBytes, 0);
  const lazyGzip = lazyPaths.reduce((sum, path) => sum + params.wasmReport.files[path]!.gzipBytes, 0);
  lines.push('3. Structural, Provenance & Offline Boundaries');
  lines.push(
    params.precacheReport.offlineArtifact
      ? `  Precache -> first-use static import fence: ${params.structuralStatus.precacheImportClean ? 'PASS' : 'FAIL'} (${Object.keys(params.report.chunkGzipBytes).length.toString()} assets JS chunks checked)`
      : '  Precache -> first-use static import fence: N/A (hosted kill-switch service worker)',
  );
  lines.push(`  Modulepreload & on-demand root fences: ${params.structuralStatus.shapeClean ? 'PASS' : 'FAIL'}`);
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

  const totals: BundleTotals = {
    entryGzipBytes,
    bootGzipBytes,
    precacheJsGzipBytes,
    precacheTotalRawBytes: report.precacheTotalRawBytes ?? 0,
    precacheTotalGzipBytes: report.precacheTotalGzipBytes ?? 0,
    agentOnDemandGzipBytes,
    nonAgentOnDemandGzipBytes,
  };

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
  const firstUseEvaluation = evaluateFirstUseChunks(report);

  const bundleErrors = evaluateBundleBudget(report, budget);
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
  const segmentationErrors = evaluateSegmentationLazyArtifact(dist);

  const allErrors = [
    ...bundleErrors,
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
    ...segmentationErrors,
  ];

  const shapeErrors = bundleErrors.filter(
    (msg) => msg.includes('modulepreload') || msg.includes('Unreviewed on-demand'),
  );
  const formattedReport = formatBundleGuardReport({
    mode: artifactMode,
    distDisplay,
    report,
    budget,
    totals,
    precacheReport,
    wasmReport,
    firstUseEvaluation,
    workerEvaluatedClosures,
    structuralStatus: {
      precacheImportClean:
        precacheManifestErrors.length === 0
        && precacheStorageErrors.length === 0
        && precacheStaticImportErrors.length === 0,
      shapeClean: shapeErrors.length === 0,
      wasmClean: wasmErrors.length === 0,
      provenanceAndRoutingClean:
        liteRtErrors.length === 0
        && workerOutputErrors.length === 0
        && workerArtifactErrors.length === 0
        && companionErrors.length === 0
        && remoteModelErrors.length === 0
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
