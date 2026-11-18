import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

import { MANUAL_CHUNK_SOURCE_PINS } from '../vite.config';
import {
  WORKER_OUTPUT_FILE_KINDS,
  workerOutputFileName,
  type WorkerOutputFileKind,
} from './chunk-policy';
import { buildCspMetaValue, type CspBuildMode } from '@/lib/security/cspPolicy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Boundary Evaluator Imports       — Import markers and deferred evaluators compose the standalone artifact checks once.
//   2. Budget Rationale and Limits      — Measured policy, byte fences, approved WASM, and adjustment history stay auditable together.
//   3. Source Pins and Forbidden Graphs — Source-path pins and eager/boot exclusions define the expected bundle shape.
//   4. Chunk and Precache Routing       — Chunk-name fences, on-demand paths, roots, and extensions share install-cost policy.
//   5. Agent Artifact Fence             — Reserved roots and forbidden literals keep provider credentials and companions unshipped.
//   6. Report Contracts and Policy Evaluation — Bundle, WASM, and precache report shapes feed their pure evaluators.
//   7. JavaScript Bundle Evaluation     — Byte budgets and source-shape checks produce one ordered diagnostic list.
//   8. Distribution Readers and CLI     — Dist scanners, report readers, diagnostics, and process exit share filesystem context.
// Search for "── N." to jump. Readers that parse this file as text: src/ui/layout/MenuBar.commandPaletteBoundary.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Boundary Evaluator Imports ─────────────────────────────────────────────

// This script is also directly runnable. Mark the imported evaluator so it
// does not execute its own CLI report while the central gate is composing it.
process.env.COMMAND_PALETTE_BOUNDARY_IMPORTED = '1';
const { evaluateCommandPaletteArtifact } = await import('./check-command-palette-boundary');
process.env.SEGMENTATION_BOUNDARY_IMPORTED = '1';
const { evaluateSegmentationLazyArtifact } = await import('./check-segmentation-lazy-boundary');
process.env.PROJECT_MISSION_BOUNDARY_IMPORTED = '1';
const { evaluateProjectMissionLazyArtifact } = await import('./check-project-mission-boundary');

// ── 2. Budget Rationale and Limits ─────────────────────────────────────────────

// Bundle-size budget over the STANDALONE production build's JavaScript.
//
// vite.config.ts's `chunkSizeWarningLimit: 900` only prints a warning — the
// build still exits 0 while an overweight entry chunk sails past it. This
// script turns a size regression into a hard CI failure.
//
// Reconciled 2026-08-04 (IMP13 Lane D), after Lanes A + B split the automation
// library and the editor chrome out of the boot path. Measured on that build
// (`npm run build`, node `gzipSync`, kB = 1000 bytes, matching vite's report):
//   • entry chunk (`assets/index-*.js`):                269.05 kB gzip
//   • boot-critical set (entry + index.html preloads):  455.46 kB gzip
//   • all `dist/assets/*.js` combined:                  953.51 kB gzip across 31 chunks
//
// What each budget means — they answer different questions:
//   • ENTRY fences the hub's cold boot. The owner's 320 kB ceiling catches
//     renewed entry growth after the first-use splits. The constant below
//     records the measured baseline; the stronger boot fence also includes
//     preloaded shared chunks.
//   • BOOT fences everything index.html loads before first paint (the entry
//     `<script>` plus every `<link rel="modulepreload">`). ENTRY alone would
//     miss a regression that merely shuffles weight into a preloaded vendor
//     chunk.
//
//     WHAT BOOT DOES NOT COUNT, and it is not a small remainder: `lazy()` on an
//     unconditionally rendered root is a CHUNK BOUNDARY, NOT A DEFERRAL. Such a root is
//     absent from index.html, so BOOT reports zero for it while every cold load fetches it —
//     533.15 fenced against 804.04 kB actually fetched on the 2026-09-11 build. It is
//     therefore not a way to fit new startup work under this cap: make the render
//     conditional, or accept the work as startup cost and justify it as startup cost. The
//     roots are declared in STARTUP_RESIDENT_DYNAMIC_ROOTS and `summarizeStartupResidency`
//     re-derives the total on every run, so quote the gate and not a written number. Full
//     argument, the table, and the by-hand derivation: docs/agents/bundle-audit.md § 1.1.
//   • PRECACHED fences all JavaScript every standalone visitor downloads at
//     install — the tightest fence in this file, and the one that actually bounds the
//     startup-resident set. Its current argument is above the constant; its prior values are
//     in docs/plan/18-bundle-fence-history.md § 2.
//   • ON_DEMAND fences the separately emitted Ask and image-engine family. It is not
//     install-time cost, but lazy loading is not permission for unbounded
//     growth; it caps these first-use graphs with measured headroom. The
//     number and its argument are at ON_DEMAND_JS_GZIP_BUDGET_BYTES.
//
// IF THIS GATE JUST WENT RED: the fix order is docs/agents/bundle-audit.md § 5.7 — move the
// module behind a real first-use gesture, delete duplication, escalate with the measurement.
// Never raise the number in-lane. Why on-demand is the default for a new heavy or optional
// surface, with the evidence: docs/plan/16-agents-md-decision-history.md § 3, and the
// AGENTS.md guardrail it states. BOOT is the number to defend hardest, and defend it for what
// it measures: docs/agents/bundle-audit.md § 1.1.
//
// Raising or lowering a budget costs a measured argument, in this comment, with the
// alternatives you rejected and their numbers. That cost IS the mechanism: it is what stops a
// fence drifting upward one convenient kilobyte at a time. The argument a constant currently
// stands on lives above it; the ones it has outgrown are in
// docs/plan/18-bundle-fence-history.md.
//
// One decision is open and deliberately not taken here: the Automation panel's lazy chunk
// graph is still precached, worth roughly 27% of the precache budget. Moving it on-demand is
// not a build tweak — it decides whether that surface works offline before a user has ever
// opened it, which is a product promise for an app whose premise is running with no backend.
// That wants an ADR, not a config edit.
//
// Shape guard: byte budgets cannot see a single careless `import` that drags a
// split subsystem back into the entry chunk while staying under the cap. The
// entry chunk's sourcemap must therefore contain no sources from the
// directories Lanes A and B evicted.
const KB = 1000;
// First-use editor splits recover boot headroom; the owner requests an earlier entry fence.
// The baseline entry is 296.87 kB on Node 26.12.1 / zlib 1.2.12; 320 kB catches drift
// without raising the stronger boot or install fences.
export const ENTRY_GZIP_BUDGET_BYTES = 320 * KB;
// Owner decision, 2026-09-09: raise the boot allowance to 700 kB for development
// headroom. The largest recorded RF2 boot is 530.47 kB, which left only 0.53 kB
// under the previous 531 and leaves 169.53 kB under this cap. After considering
// 650 kB and 1000 kB, the owner explicitly chose 700 kB. This is a budget policy
// change, not a new startup-performance measurement: emitted bytes and loading
// paths do not change. Optional and dormant graphs retain their first-use
// requirements; entry, precache, on-demand, source-shape, privacy and WASM guards
// stay intact.
// Prior values (520 -> 521 -> 522 -> 524 -> 528 -> 531) and their arguments:
// docs/plan/18-bundle-fence-history.md § 1.
// The owner tightens the boot fence after deferring Projects, selection outlines,
// async readback, undo spill and feature calculations from the 694.34 kB baseline.
// Install precache still charges the offline editor splits; only agent-exclusive
// implementations join the already reviewed Agent on-demand family.
// ADR 0145: the synchronous stroke path for 24–50 MP brushing (tile commits, stroke backups,
// dab batching, the CPU dab rasteriser) must be resident before the first stroke, so the
// boot fence moves to 695 kB (measured 689.49 kB on Node 24.20.0). The GPU dab evaluator
// is first-use (`gpu-paint-lazy/`); nothing dormant joined boot.
export const BOOT_GZIP_BUDGET_BYTES = 695 * KB;
// Install cost includes all service-worker JavaScript, even deferred editor surfaces.
// Moving bytes between families does not exempt them from their source-shape, privacy or
// first-use requirements. The 1220 -> 1460 kB attribution: docs/plan/18-bundle-fence-history.md § 6.
//
// The planning session under the owner's delegation moves PSD interop to first
// use. Node 26.12.1 / zlib 1.2.12 measures 1506.08 kB install precache before
// the move; the Photoshop codec and vendor graph account for about 90 kB.
// After the move install precache measures 1416.60 kB, below the accepted
// <= 1425 kB target, with a 1460 kB ceiling.
// Entry and boot ceilings stay fixed; PSD bytes are charged to first use below.
// ADR 0145: install precache moves to 1495 kB (measured 1485.33 kB): the same stroke code,
// look photo analysis that menu looks need with Ask closed, and small first-use dialogs.
// ADR 0146: install precache moves to 1505 kB (measured 1503.5 kB). The growth is the offline save path —
// shared-picture snapshot storage, transactional tile writes, integrity scans and reclaim — which must be
// installed so saving works offline and never half-writes a project. Optional UI was checked and is under 1 kB.
// ADR 0147: install precache moves to 1515 kB (measured 1511.0 kB). The growth is project work that must run
// offline — selection-scoped recipes, recipe results kept as project versions, quick filters and rename.
// ADR 0149: 1520 kB (measured 1517.3 kB) for core project-grid interaction that must work offline:
// Shift/Cmd range selection, keyboard Quick Look browsing and the stored-original check behind Edited badges.
// ADR 0149 amendment: 1525 kB (measured 1521.4 kB) for the sticky selection bar, visible Add Photos, queued Cull keys,
// truthful job outcomes and the read-only Original in Versions.
// ADR 0153: 1535 kB (measured 1528.3 kB) for the project-thumbnail store every offline library read uses (ADR 0152).
// ADR 0153 second amendment: 1545 kB (measured 1538.2 kB) for the expected-command History Undo and the Hub's
// staged multi-photo drop (ADR 0154), both used offline.
// ADR 0153 fourth amendment: 1555 kB (measured 1547.24 kB) for the engine request's on-device quick version and Ask keys.
export const PRECACHED_JS_GZIP_BUDGET_BYTES = 1555 * KB;
// Ask is fetched on first open, so its aggregate does not add startup or
// install-precache bytes. At the planning session's measured 374.7 kB gzip,
// the 375 kB ceiling encourages shorter code instead of better on-device work.
// The owner-delegated 450 kB ceiling leaves 75.3 kB for that work while retaining
// a bounded first-open download. Entry, boot and install ceilings stay separate.
// ADR 0153: 455 kB (measured 450.03 kB) for Ask's on-device drafts of engine-only requests and the engine result fixes.
// ADR 0153 third amendment: 460 kB (measured 455.06 kB) for product-group tone in set review and Ask Keep-undo fixes.
// ADR 0153 fifth amendment: 470 kB (measured 461.90 kB) for Ask's per-photo edit memory.
export const ON_DEMAND_JS_GZIP_BUDGET_BYTES = 470 * KB;
// Repriced 2026-11-14 after the same ADR 0101 retirement. The agentic build
// retains the optional image engine and measures 652,004 bytes (652.00 kB)
// on Node 26.12.1 / zlib 1.2.12. Measured + 12%, rounded to the nearest 5 kB,
// is 730 kB: 77,996 bytes (11.96%) for the Ask work and build variation above.
// Keeping 1005 kB leaves 54.14% headroom; inheriting the standalone cap would
// reject the retained image engine. No other ceiling or authority changes.
// Prior rationale and measurements: docs/plan/18-bundle-fence-history.md § 21.
export const AGENTIC_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 730 * KB;
// Optional editor surfaces remain a finite first-use aggregate. A feature or
// new root cannot exempt itself; decoder WASM also retains its dedicated gate.
// Planning-session decision under the owner's delegation, 2026-11-14: requested
// retryable surfaces, crop presets, native Shadows-Highlights, shared subject
// cutout and canvas fit insets charge the install or first-use graphs that own
// them. The planning audit finds no unreachable code worth evicting; splitting
// within an aggregate cannot remove its bytes. Node 26.12.1 / zlib 1.2.12
// measures 536,971 standalone bytes. round(measured * 1.04 / 5000) * 5000 gives
// 560,000, leaving 23,029 bytes (4.29%); keeping 543 kB leaves only 6,029.
// A raise still requires a measured argument and per-change escalation applies.
// Measurements, alternatives and superseded rationale:
// docs/plan/18-bundle-fence-history.md § 22.
// Raised from 560 kB when export preview, crop/straighten and selection refinement grew past it: each of these
// chunks loads on the first use of its own feature, so the aggregate bounds total download, not start-up.
// The planning session under the owner's delegation reserves 780 kB for the
// non-Agent aggregate after moving the roughly 90 kB PSD codec to first use.
// It measured 616.75 -> 706.75 kB then, and 730 kB after export preview, curves and mask work landed; this bounds download on first use, not start-up.
// ADR 0147: 785 kB (measured 780.23 kB) for whole-set Ask's set pipeline in the marketplace first-use group.
// ADR 0148: 800 kB (measured 797.70 kB). Optional review and export dialogs moved out of install precache
// load on first use and are charged here; the install, boot and entry ceilings did not move. Amended to 805 kB
// (measured 800.92 kB) for the cutout's dark-background recovery, which downloads only with the cutout.
// ADR 0153: 815 kB (measured 805.08 kB) for saved-method execution, which loads on its first use (METH1).
// ADR 0153 amendment: 840 kB (measured 833.11 kB) for the project-methods flow (20 kB) and the saved-method library
// modules it moved out of the Agent Run aggregate; all of it downloads on the first "Make These Consistent".
// Second amendment: 845 kB (measured 840.37 kB).
// Third amendment: 855 kB (measured 846.26 kB) for Cull compare and zip/folder export, both first-use.
// ADR 0153 fifth amendment: 865 kB (measured 855.87 kB) for the clear-glass cutout and method escalation.
export const NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 865 * KB;
// The same rule independently prices agentic's measured 543,103 bytes at
// 565,000, leaving 21,897 (4.03%); keeping 549 kB leaves only 5,897 bytes.
// Mode selection, first-use routing, privacy and source-shape checks stay binding.
// Agentic receives the same 80 kB increase, preserving its 5 kB mode allowance.
// ADR 0148 raises it with the standalone aggregate to 810 kB, keeping that 5 kB allowance.
// ADR 0153 raises it with the standalone aggregate to 820 kB, then 845 kB, keeping the 5 kB mode allowance.
export const AGENTIC_NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 870 * KB;
// WASM is measured separately from JavaScript so a binary cannot hide outside
// every gate. The current standalone baseline is the only two LiteRT binaries
// reachable by loadLiteRt(path): 18,702,115 bytes raw / 5,677,239 bytes gzip.
// These fences leave roughly 2% / 3% routine packaging headroom.
export const TOTAL_WASM_RAW_BUDGET_BYTES = 19_100 * KB;
export const TOTAL_WASM_GZIP_BUDGET_BYTES = 5_850 * KB;
// ADR 0011's qualification candidate is not distribution-cleared. Any emitted
// decoder artifact under raw-wasm/ therefore fails closed until a separately
// reviewed, notice-corrected prebuilt artifact justifies non-zero budgets.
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
} as const satisfies Readonly<Record<string, string>>;

/** Exact same-origin LiteRT distribution; extra loader variants fail closed. */
export const APPROVED_LITERT_RUNTIME_ARTIFACTS = {
  'litert-wasm/NOTICE.txt': '204fb1354dabdb1f327868f26d6fb977c69476524de37cf82db41840f0e10ba5',
  'litert-wasm/litert_wasm_compat_internal.js': 'e8c5f6cc6e559bcf543053e906b99756d0c025bfeff68c5af933764f571f7a55',
  'litert-wasm/litert_wasm_compat_internal.wasm': '5255c8ad06eabdbd2522cdebf6b22fc10faf74625c23a49b9e072570cd1fa41c',
  'litert-wasm/litert_wasm_internal.js': '4a2f5563316d8ee156605e54aa6e0be842eef3b849a766d8df346c960d7f3c98',
  'litert-wasm/litert_wasm_internal.wasm': '7280cf4471774867e385e6c3cd53e2b45e2975b80fea338fff4ef359b0865614',
} as const satisfies Readonly<Record<string, string>>;
// NOT the whole of src/lib/automation: canvas pixel ops and the command
// manifest legitimately keep `agent/`, `core/`, `spatial/`, and the two small
// recipe plumbing files (`executionGate`, `editorCommands`) in entry — that is
// the shape Lane A shipped. The prefixes below are the graphs the lanes
// actually evicted.
// ── 3. Source Pins and Forbidden Graphs ───────────────────────────────────────

export const SHIPPED_FORBIDDEN_SOURCE_PREFIXES = [
  // Frontier M7 stage A: the task-success benchmark is test-and-harness-only.
  // Scan every emitted Rollup chunk so an accidental lazy import cannot ship
  // the benchmark while still satisfying the narrower entry/boot guards.
  'src/lib/automation/benchmark/',
] as const;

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
  // IMP13 Lane B: the panel graph loads with the lazy EditorChrome barrel.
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
  'src/ui/layout/DocumentNavigatorBody.',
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
  'src/ui/panels/layer-alignment-lazy/',
  'src/ui/panels/channel-mixer-review-lazy/',
  'src/ui/automation/jobs/start-review/',
  'src/ui/projects/version-review-lazy/',
  'src/ui/dialogs/saved-selection-management-lazy/',
  'src/ui/projects/batch-export-review-lazy/',
  'src/ui/projects/project-methods-lazy/',
  'src/lib/library/batchExportSettings.',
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
  // `lazy(() => import('@/ui/automation/projectMission/ProjectAutomationWorkspace'))`,
  // and the whole 40-module graph hangs off that one module — so banning this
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
  'src/ui/automation/projectMission/ProjectAutomationWorkspace.',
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
  'agent-lazy',
  'lut-lazy',
  'provenance-lazy',
  'performance-lazy',
  'cull-lazy',
  'history-recorder-lazy',
  'creative-studio-lazy',
  'segmentation-lazy',
  'project-mission-lazy',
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
  'layer-alignment-',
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
  'photoshop-',
  'photoshop-vendor-',
  'gpu-paint-',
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
  'project-mission-lazy/',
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
  'photoshop-lazy/',
  'photoshop-vendor-lazy/',
  // GPU brush and Clone dab evaluation, fetched when a paint tool is first chosen.
  // Strokes fall back to CPU coverage until it has arrived, so painting works
  // offline before the first fetch; it is not an install cost.
  'gpu-paint-lazy/',
  'text-format-lazy/',
  'color-comparison-lazy/',
  'library-organization-lazy/',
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
  'layer-alignment-lazy/',
  'channel-mixer-review-lazy/',
  'library-version-review-lazy/',
  'saved-selection-management-lazy/',
  'batch-export-review-lazy/',
  'project-methods-lazy/',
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
 * Every root charged to the Agent on-demand fence
 * (`ON_DEMAND_JS_GZIP_BUDGET_BYTES`), as ONE family with one budget. The number does not move when a root is added here; the set of
 * directories summed against it grows, so an AX root's growth can red-gate a
 * lane that only touched agent-lazy. That contention is by design — it is the
 * mechanism that forces the Agent Experience program to spend its measured
 * headroom deliberately instead of first-come-first-served, and the per-root
 * report below is what lets the failure name the family that spent the bytes.
 *
 * The four AX roots are reserved before the lanes emit anything (the DT0
 * precedent at PRECACHE_ON_DEMAND_PATH_SEGMENTS). Keep this exact and
 * reviewable: `findUnmeasuredJavaScriptOutputs` rejects any emitted `*-lazy/`
 * directory that is in neither this list nor the non-Agent one.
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
  'project-mission-lazy',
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
  'photoshop-lazy',
  'photoshop-vendor-lazy',
  'gpu-paint-lazy',
  'text-format-lazy',
  'color-comparison-lazy',
  'library-organization-lazy',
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
  'layer-alignment-lazy',
  'channel-mixer-review-lazy',
  'library-version-review-lazy',
  'saved-selection-management-lazy',
  'batch-export-review-lazy',
  'project-methods-lazy',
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
    chunkPathPrefix: 'assets/AutomationRoot-',
    reason:
      'AppShell.tsx:102 defines it with lazy(); AppShell.tsx:642 renders <AutomationRoot /> inside <Suspense fallback={null}> with no gate, so the first render pass fetches it and its static closure — the automation bridge and job coordinator must exist before any user interaction.',
  },
  {
    chunkPathPrefix: 'assets/EditorChrome-',
    reason:
      'AppShell.tsx:461 calls prefetchEditorChrome() from a bare useEffect(..., []), which warms the barrel through requestIdleCallback with a 2000 ms timeout fallback (AppShell.tsx:121-128). Idle is a scheduling choice, not a condition: every cold load fetches it whether or not the visitor leaves the hub.',
  },
];

/**
 * ADR 0024: the shipped Agent Run is local-planner-only. The companion's
 * route, provider endpoint, and model identity must not survive production
 * tree-shaking in any emitted JavaScript artifact — and neither may any other
 * dev-only provider endpoint the repo learns to speak.
 */
// Built from parts on purpose, exactly as scripts/gemini-model-literal.test.ts
// does: a gate that spelled the model out would itself be an offender against
// the single-source-registry invariant it exists to protect.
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

/**
 * Model files the browser fetches on first use instead of shipping them in the build, each pinned to an immutable
 * revision URL and its SHA-256. The runtime re-checks the hash before compiling; this list is the build-side half:
 * an emitted script may name only these model URLs, and only from the first-use segmentation root, so no entry, boot
 * or install-precached chunk can start a model download.
 */
export const APPROVED_REMOTE_MODEL_ARTIFACTS: Readonly<Record<string, string>> = Object.freeze({
  'https://huggingface.co/litert-community/DIS-ISNet-LiteRT/resolve/1b966dbe2f33bd5ca1299cf94fbab59265210b6b/dis.tflite':
    '0c3c93b6a2a65e7c69137ec82596944e6bfb97d982c75bab03acb0738dbaa087',
});
const REMOTE_MODEL_ROOT = 'segmentation-lazy/';
const REMOTE_MODEL_URL = /https?:\/\/[^\s"'`]+?\.(?:tflite|onnx|task|safetensors)(?![\w.])/gu;

export function evaluateRemoteModelArtifacts(artifacts: Readonly<Record<string, string>>): string[] {
  const errors: string[] = [];
  for (const [path, source] of Object.entries(artifacts)) {
    const normalizedPath = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
    for (const [url] of source.matchAll(REMOTE_MODEL_URL)) {
      if (!Object.hasOwn(APPROVED_REMOTE_MODEL_ARTIFACTS, url)) errors.push(`Production artifact ${path} names an unapproved remote model file: ${url}`);
      else if (!normalizedPath.startsWith(REMOTE_MODEL_ROOT)) errors.push(`Production artifact ${path} names the first-use model ${url} outside ${REMOTE_MODEL_ROOT}; only that root may start its download.`);
    }
  }
  return errors;
}

// ── 6. Report Contracts and Policy Evaluation ─────────────────────────────────

export interface BundleReport {
  /** File name of the entry chunk referenced by index.html's module `<script>`. */
  entryChunk: string;
  /** gzip byte size of every install-precached `dist/assets/*.js` chunk. */
  chunkGzipBytes: Record<string, number>;
  /**
   * gzip byte sizes grouped by every Agent-family on-demand root
   * (AGENT_ON_DEMAND_JS_ROOTS): `agent-lazy` plus the four reserved AX family
   * roots, keyed root → file name → bytes. The whole family is summed against
   * the one Agent fence (`ON_DEMAND_JS_GZIP_BUDGET_BYTES`); the grouping exists
   * so an over-budget failure
   * can name WHICH family spent the bytes. Empty roots are retained so a
   * missing segment is distinguishable from an unmeasured root, mirroring the
   * non-Agent field below.
   */
  onDemandChunkGzipBytes: Record<string, Record<string, number>>;
  /**
   * gzip byte sizes grouped by every reviewed non-Agent first-use root. Empty
   * roots are retained so a missing recorder segment is distinguishable from
   * an unmeasured root.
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
   * mirroring the entry behavior above (IMP19 Lane F).
   */
  bootChunkSources: Record<string, string[] | null>;
  /** Repo-relative sources for every emitted Rollup chunk in every measured JS root. */
  allChunkSources?: Record<string, string[] | null>;
}

export interface OptionalAggregateBudget {
  onDemandGzipBytes: number;
  nonAgentOnDemandGzipBytes: number;
}

/**
 * The strict artifact classifier supplies this mode; ambient build variables
 * must not change what an already-emitted artifact is allowed to contain.
 */
export function optionalAggregateBudgetForMode(mode: CspBuildMode): OptionalAggregateBudget {
  if (mode === 'agentic') {
    return {
      onDemandGzipBytes: AGENTIC_ON_DEMAND_JS_GZIP_BUDGET_BYTES,
      nonAgentOnDemandGzipBytes: AGENTIC_NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES,
    };
  }
  return {
    onDemandGzipBytes: ON_DEMAND_JS_GZIP_BUDGET_BYTES,
    nonAgentOnDemandGzipBytes: NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES,
  };
}

export function formatBundleBudgetLimits(budget: BundleBudget): string {
  return `entry <= ${kb(budget.entryGzipBytes)}, boot <= ${kb(budget.bootGzipBytes)}, install-precached <= ${kb(budget.precachedGzipBytes)}, on-demand Agent Run <= ${kb(budget.onDemandGzipBytes)}, non-Agent on-demand <= ${kb(budget.nonAgentOnDemandGzipBytes)} gzip`;
}

export interface BundleBudget {
  entryGzipBytes: number;
  bootGzipBytes: number;
  precachedGzipBytes: number;
  onDemandGzipBytes: number;
  nonAgentOnDemandGzipBytes: number;
  /** Directory prefixes that must not appear among the entry chunk's sources. */
  forbiddenEntrySourcePrefixes: readonly string[];
  /**
   * Source prefixes that must not appear in ANY boot chunk (entry included).
   * The entry list above is additionally evaluated against the preloaded
   * chunks, so an IMP13-evicted graph cannot re-enter boot through the
   * keymap → editor-core graph without touching the entry chunk.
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

/** RAW decoder artifacts use a dedicated root so precache and budget policy do not depend on hashes. */
export function isRawDecoderWasmPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '');
  return normalized.startsWith('raw-wasm/') || normalized.includes('/raw-wasm/');
}

/** Pure WASM budget evaluation, independent from the JavaScript chunk graph. */
export function evaluateWasmBudget(report: WasmReport, budget: WasmBudget): string[] {
  const entries = Object.entries(report.files);
  if (entries.length === 0) {
    return ['No WebAssembly artifacts were found in dist — did the complete production build run?'];
  }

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
    if (!precached.has(path)) continue;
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
  artifacts: Record<string, string>,
  roots: readonly StartupResidentDynamicRoot[],
): StartupResidencySummary {
  const gzipByPath = new Map<string, number>();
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

/**
 * Pure budget evaluation: given the gzip sizes of each JS chunk and which one
 * is the entry, return a list of human-readable budget violations (empty when
 * everything is within budget).
 */
// ── 7. JavaScript Bundle Evaluation ───────────────────────────────────────────

/**
 * Shared regional review remains reachable after ADR 0101 retires the
 * reviewed-run and procedure workspaces. Attribute its first-use bytes by
 * source prefix without treating the historical directory name as a surface.
 * Measurement only: no budget reads these numbers.
 */
export const AGENT_SATELLITE_SOURCE_PREFIXES = [
  'src/ui/automation/agentRun/autopilot/regions/',
] as const;

export interface AgentSatelliteAttribution {
  root: string;
  /** Gzip bytes per satellite prefix; every prefix is present, zero included. */
  gzipBytesByPrefix: Record<string, number>;
}

/**
 * Attributes each on-demand root's chunk gzip bytes — the Agent roots first,
 * then the reviewed non-Agent roots — to the satellites by source prefix. The
 * non-Agent roots matter because a satellite's files can be pinned there:
 * `regions/` lives in the `project-automation-lazy` and `segmentation-lazy` roots, so
 * an Agent-only walk reads it as 0.00. A chunk's gzip bytes are split pro rata
 * over its sourcemap `sources` (a chunk with ten sources, two under
 * `regions/`, charges a fifth of its bytes there): the sourcemap names the
 * sources but not their compressed size, so this is the attribution the
 * report can make without a second build. A chunk without a sourcemap
 * contributes nothing and is not an error here — the shape guards already
 * fail on a missing map.
 */
export function summarizeAgentSatelliteAttribution(
  report: Pick<BundleReport, 'onDemandChunkGzipBytes' | 'allChunkSources'>
    & Partial<Pick<BundleReport, 'nonAgentOnDemandChunkGzipBytes'>>,
  prefixes: readonly string[] = AGENT_SATELLITE_SOURCE_PREFIXES,
): AgentSatelliteAttribution[] {
  return [
    ...Object.entries(report.onDemandChunkGzipBytes),
    ...Object.entries(report.nonAgentOnDemandChunkGzipBytes ?? {}),
  ].map(([root, chunks]) => {
    const gzipBytesByPrefix = Object.fromEntries(prefixes.map((prefix) => [prefix, 0]));
    for (const [name, bytes] of Object.entries(chunks)) {
      const sources = report.allChunkSources?.[`${root}/${name}`];
      if (!sources || sources.length === 0) continue;
      for (const prefix of prefixes) {
        const share = sources.filter((source) => source.startsWith(prefix)).length / sources.length;
        gzipBytesByPrefix[prefix] = (gzipBytesByPrefix[prefix] ?? 0) + bytes * share;
      }
    }
    for (const prefix of prefixes) gzipBytesByPrefix[prefix] = Math.round(gzipBytesByPrefix[prefix] ?? 0);
    return { root, gzipBytesByPrefix };
  });
}

/** One sub-line per on-demand root that holds satellite bytes; the report prints them under the budget line. */
export function formatAgentSatelliteLines(attributions: readonly AgentSatelliteAttribution[]): string[] {
  const shortName = (prefix: string): string => prefix.replace(/^src\/ui\/automation\/agentRun\//u, '');
  return attributions
    .filter(({ gzipBytesByPrefix }) => Object.values(gzipBytesByPrefix).some((bytes) => bytes > 0))
    .map(({ root, gzipBytesByPrefix }) =>
      `  ${root} satellites (gzip, pro rata by sourcemap source): ${Object.entries(gzipBytesByPrefix)
        .map(([prefix, bytes]) => `${shortName(prefix)} ${kb(bytes)}`)
        .join(', ')}`);
}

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

  const entryBytes = report.chunkGzipBytes[report.entryChunk];
  if (entryBytes === undefined) {
    errors.push(
      `Entry chunk "${report.entryChunk}" (from index.html) is missing from dist/assets.`,
    );
  } else if (entryBytes > budget.entryGzipBytes) {
    errors.push(
      `Entry chunk ${report.entryChunk} is ${kb(entryBytes)} gzip, over the ${kb(
        budget.entryGzipBytes,
      )} budget by ${kb(entryBytes - budget.entryGzipBytes)}.`,
    );
  }

  const bootBytes = report.bootChunks.reduce(
    (sum, name) => sum + (report.chunkGzipBytes[name] ?? 0),
    0,
  );
  if (bootBytes > budget.bootGzipBytes) {
    errors.push(
      `Boot-critical JavaScript (entry + ${(report.bootChunks.length - 1).toString()} preloads) is ${kb(
        bootBytes,
      )} gzip, over the ${kb(budget.bootGzipBytes)} budget by ${kb(bootBytes - budget.bootGzipBytes)}.`,
    );
  }

  const precachedBytes = chunks.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (mode !== 'hosted' && precachedBytes > budget.precachedGzipBytes) {
    errors.push(
      `Install-precached JavaScript is ${kb(precachedBytes)} gzip across ${chunks.length.toString()} chunks, over the ${kb(
        budget.precachedGzipBytes,
      )} budget by ${kb(precachedBytes - budget.precachedGzipBytes)}.`,
    );
  }
  const onDemandRootEntries = Object.entries(report.onDemandChunkGzipBytes);
  const onDemandEntries = onDemandRootEntries
    .flatMap(([root, rootChunks]) => Object.entries(rootChunks).map(([name, bytes]) => [`${root}/${name}`, bytes] as const));
  const onDemandBytes = onDemandEntries.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (onDemandBytes > budget.onDemandGzipBytes) {
    // Name the per-root (per-family) breakdown so the failure answers "which
    // family spent the bytes?" without a second command.
    const onDemandBreakdown = onDemandRootEntries
      .map(([root, rootChunks]) => [root, Object.values(rootChunks).reduce((sum, bytes) => sum + bytes, 0)] as const)
      .filter(([, bytes]) => bytes > 0)
      .map(([root, bytes]) => `${root} ${kb(bytes)}`)
      .join(', ');
    errors.push(
      `On-demand Agent Run JavaScript is ${kb(onDemandBytes)} gzip across ${onDemandEntries.length.toString()} chunks (${onDemandBreakdown}), over the ${kb(
        budget.onDemandGzipBytes,
      )} budget by ${kb(onDemandBytes - budget.onDemandGzipBytes)}.`,
    );
  }
  const nonAgentOnDemandEntries = Object.entries(report.nonAgentOnDemandChunkGzipBytes)
    .flatMap(([root, chunks]) => Object.entries(chunks).map(([name, bytes]) => [`${root}/${name}`, bytes] as const));
  const nonAgentOnDemandBytes = nonAgentOnDemandEntries.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (nonAgentOnDemandBytes > budget.nonAgentOnDemandGzipBytes) {
    errors.push(
      `Non-Agent on-demand JavaScript is ${kb(nonAgentOnDemandBytes)} gzip across ${nonAgentOnDemandEntries.length.toString()} chunks, over the ${kb(
        budget.nonAgentOnDemandGzipBytes,
      )} aggregate budget by ${kb(nonAgentOnDemandBytes - budget.nonAgentOnDemandGzipBytes)}.`,
    );
  }
  if (report.unknownOnDemandRoots.length > 0) {
    errors.push(
      `Unreviewed on-demand output root(s): ${report.unknownOnDemandRoots.join(', ')}. Register each root in NON_AGENT_ON_DEMAND_JS_ROOTS and its matching precache policy before excluding it from install.`
    );
  }

  // Shape guard: byte budgets cannot see a careless import re-pinning a split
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
          `Entry chunk ${report.entryChunk} reaches ${offenders.length.toString()} source file(s) under ${prefix} (split out in IMP13 — a static import has re-pinned it). First: ${offenders[0]}.`,
        );
      }
    }
  }

  // Boot-set shape guard (IMP19 Lane F): the same idea, held against every
  // preloaded chunk. Both prefix lists are evaluated per boot chunk; the
  // entry list skips the entry chunk here because the entry guard above
  // already reports it (no double error for one offense).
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
          `Boot chunk ${name} reaches ${offenders.length.toString()} source file(s) under ${prefix} (kept out of the boot set by IMP19 Lane F — a static import has re-pinned it). First: ${offenders[0]}.`,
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
          `Boot chunk ${name} reaches ${offenders.length.toString()} source file(s) under ${prefix} (split out in IMP13 — the graph has re-entered the preloaded boot set). First: ${offenders[0]}.`,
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

/**
 * Every shipped JavaScript file must belong to a measured root. `sw.js` is a
 * reviewed worker, not a Rollup chunk; a future top-level chunk fails closed.
 */
// ── 8. Distribution Readers and CLI ───────────────────────────────────────────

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
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js') && entry.name !== 'sw.js')
    .map((entry) => entry.name);
  return [...unknownRoots, ...unknownTopLevelFiles].sort();
}

export function readBundleReport(dist: string): BundleReport {
  const indexHtml = readFileSync(resolve(dist, 'index.html'), 'utf8');
  const entryMatch = /<script\b[^>]*\bsrc=["']([^"']+\.js)["']/i.exec(indexHtml);
  if (!entryMatch) {
    throw new Error('Could not find the entry module <script> tag in dist/index.html.');
  }
  const entryChunk = basename(entryMatch[1]);

  const bootChunks = [entryChunk];
  const preloadPattern = /<link\b[^>]*\brel=["']modulepreload["'][^>]*\bhref=["']([^"']+\.js)["']/gi;
  for (let match = preloadPattern.exec(indexHtml); match; match = preloadPattern.exec(indexHtml)) {
    bootChunks.push(basename(match[1]));
  }

  const assetsDir = resolve(dist, 'assets');
  const readChunkGzipBytes = (directory: string): Record<string, number> => {
    const chunks: Record<string, number> = {};
    if (!existsSync(directory)) return chunks;
    const visit = (current: string, prefix = ''): void => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const name = `${prefix}${entry.name}`;
        if (entry.isDirectory()) visit(resolve(current, entry.name), `${name}/`);
        else if (entry.isFile() && entry.name.endsWith('.js')) chunks[name] = gzipSync(readFileSync(resolve(current, entry.name))).length;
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
  // chunk root without that suffix must fail rather than escape both the
  // install and optional budgets.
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
        .map((source) => source.replace(/^(\.\.\/)+/, ''));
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
    entrySources = (map.sources ?? []).map((source) => source.replace(/^(\.\.\/)+/, ''));
  }

  // Every boot chunk's sources, for the boot-set shape guard (IMP19 Lane F).
  // A missing map records null so the evaluator can fail loudly.
  const bootChunkSources: Record<string, string[] | null> = {};
  for (const name of bootChunks) {
    const mapPath = resolve(assetsDir, name + '.map');
    if (existsSync(mapPath)) {
      const map = JSON.parse(readFileSync(mapPath, 'utf8')) as { sources?: string[] };
      bootChunkSources[name] = (map.sources ?? []).map((source) => source.replace(/^(\.\.\/)+/, ''));
    } else {
      bootChunkSources[name] = null;
    }
  }

  return { entryChunk, chunkGzipBytes, onDemandChunkGzipBytes, nonAgentOnDemandChunkGzipBytes, unknownOnDemandRoots, bootChunks, entrySources, bootChunkSources, allChunkSources };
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
          gzipBytes: gzipSync(bytes).byteLength,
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

function run(): void {
  const repoRoot = resolve(import.meta.dirname, '..');
  const sourcePinErrors = evaluateSourcePathPinExistence(repoRoot, SOURCE_PATH_PINS);
  if (sourcePinErrors.length > 0) {
    console.error('Bundle source-path pin check failed:');
    for (const error of sourcePinErrors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }

  const dist = resolve(repoRoot, 'dist');
  if (!existsSync(dist)) {
    console.error('dist/ not found — run `npm run build` before checking the bundle budget.');
    process.exitCode = 1;
  } else {
    const artifactMode = readBundleArtifactMode(dist);
    const report = readBundleReport(dist);
    const optionalAggregateBudget = optionalAggregateBudgetForMode(artifactMode);
    const budget: BundleBudget = {
      entryGzipBytes: ENTRY_GZIP_BUDGET_BYTES,
      bootGzipBytes: BOOT_GZIP_BUDGET_BYTES,
      precachedGzipBytes: PRECACHED_JS_GZIP_BUDGET_BYTES,
      ...optionalAggregateBudget,
      forbiddenEntrySourcePrefixes: ENTRY_FORBIDDEN_SOURCE_PREFIXES,
      forbiddenBootSourcePrefixes: BOOT_FORBIDDEN_SOURCE_PREFIXES,
      forbiddenBootChunkNamePrefixes: BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES,
      forbiddenShippedSourcePrefixes: SHIPPED_FORBIDDEN_SOURCE_PREFIXES,
    };
    const wasmReport = readWasmReport(dist);
    const wasmBudget: WasmBudget = {
      totalRawBytes: TOTAL_WASM_RAW_BUDGET_BYTES,
      totalGzipBytes: TOTAL_WASM_GZIP_BUDGET_BYTES,
      rawDecoderRawBytes: RAW_WASM_RAW_BUDGET_BYTES,
      rawDecoderGzipBytes: RAW_WASM_GZIP_BUDGET_BYTES,
      approvedArtifacts: APPROVED_WASM_ARTIFACTS,
    };
    const precacheReport = readPrecacheReport(dist);
    const javaScriptArtifacts = readJavaScriptArtifacts(dist);
    const precachePolicy: PrecachePolicy = {
      onDemandPathSegments: PRECACHE_ON_DEMAND_PATH_SEGMENTS,
      onDemandExtensions: PRECACHE_ON_DEMAND_EXTENSIONS,
    };
    const startupResidency = summarizeStartupResidency(
      report,
      javaScriptArtifacts,
      STARTUP_RESIDENT_DYNAMIC_ROOTS,
    );
    const errors = [
      ...evaluateBundleBudget(report, budget, artifactMode),
      ...evaluateStartupResidency(startupResidency, STARTUP_RESIDENT_DYNAMIC_ROOTS, precachePolicy),
      ...evaluateWasmBudget(wasmReport, wasmBudget),
      ...evaluateLiteRtRuntimeArtifacts(readLiteRtRuntimeArtifacts(dist)),
      ...evaluatePrecacheManifest(precacheReport, precachePolicy),
      ...evaluatePrecacheStaticImportBoundary(javaScriptArtifacts, precacheReport, precachePolicy),
      // Vite's separate worker build: the configured routes, then the real
      // emitted references. Arm 1 holds even with no worker in the tree.
      ...evaluateWorkerOutputRouting(
        Object.fromEntries(
          WORKER_OUTPUT_FILE_KINDS.map((kind) => [kind, workerOutputFileName(kind)]),
        ) as Record<WorkerOutputFileKind, string>,
        precachePolicy,
      ),
      ...evaluateWorkerArtifactRouting(javaScriptArtifacts, precachePolicy),
      ...evaluateAgentCompanionArtifactAbsence(javaScriptArtifacts, artifactMode),
      ...evaluateRemoteModelArtifacts(javaScriptArtifacts),
      ...evaluateCommandPaletteArtifact(dist),
      ...evaluateSegmentationLazyArtifact(dist),
      ...evaluateProjectMissionLazyArtifact(dist),
    ];
    const precached = formatInstallPrecacheMeasurement(
      artifactMode,
      Object.values(report.chunkGzipBytes).reduce((sum, bytes) => sum + bytes, 0),
    );
    const onDemandRootTotals = Object.entries(report.onDemandChunkGzipBytes)
      .map(([root, chunks]) => [root, Object.values(chunks).reduce((sum, bytes) => sum + bytes, 0)] as const);
    const onDemand = onDemandRootTotals.reduce((sum, [, bytes]) => sum + bytes, 0);
    // Attribution for the Agent family: name each non-empty root so a PLAN.md
    // entry can quote one line and still say which family holds the bytes.
    // With a single non-empty root the sum IS the attribution, so the line
    // keeps its long-quoted single-figure shape.
    const nonEmptyOnDemandRoots = onDemandRootTotals.filter(([, bytes]) => bytes > 0);
    const onDemandDetail = nonEmptyOnDemandRoots.length > 1
      ? ` [${nonEmptyOnDemandRoots.map(([root, bytes]) => `${root} ${kb(bytes)}`).join(', ')}]`
      : '';
    const nonAgentOnDemand = Object.values(report.nonAgentOnDemandChunkGzipBytes)
      .flatMap((chunks) => Object.values(chunks))
      .reduce((sum, bytes) => sum + bytes, 0);
    const boot = report.bootChunks.reduce(
      (sum, name) => sum + (report.chunkGzipBytes[name] ?? 0),
      0,
    );
    const wasmEntries = Object.entries(wasmReport.files);
    const wasmRaw = wasmEntries.reduce((sum, [, size]) => sum + size.rawBytes, 0);
    const wasmGzip = wasmEntries.reduce((sum, [, size]) => sum + size.gzipBytes, 0);

    if (errors.length > 0) {
      console.error('Bundle-size budget exceeded:');
      for (const error of errors) console.error(`- ${error}`);
      console.error(
        `\nBudgets: ${formatBundleBudgetLimits(budget)}; entry must not reach ${ENTRY_FORBIDDEN_SOURCE_PREFIXES.join(
          ' or ',
        )}. Split code or, if intentional, change the constants in scripts/check-bundle-budget.ts with justification.`,
      );
      console.error(
        `Boot-set shape guard: no boot chunk (entry + modulepreloads) may reach ${BOOT_FORBIDDEN_SOURCE_PREFIXES.join(
          ' or ',
        )} (nor the entry list above), and no ${BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES.join(
          ' / ',
        )} chunk may be modulepreloaded.`,
      );
      console.error(
        `WASM budgets: total <= ${kb(TOTAL_WASM_RAW_BUDGET_BYTES)} raw / ${kb(
          TOTAL_WASM_GZIP_BUDGET_BYTES,
        )} gzip; raw-wasm <= ${kb(RAW_WASM_RAW_BUDGET_BYTES)} raw / ${kb(
          RAW_WASM_GZIP_BUDGET_BYTES,
        )} gzip; every WASM path and SHA-256 must match APPROVED_WASM_ARTIFACTS.`,
      );
      console.error(
        `Install precache: dist/precache-manifest.json must not list ${[
          ...PRECACHE_ON_DEMAND_PATH_SEGMENTS,
          ...PRECACHE_ON_DEMAND_EXTENSIONS,
        ].join(
          ' or ',
        )} assets — they are fetched on first use and runtime-cached by sw.js, and no install-precached chunk may STATICALLY import one.`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `Bundle-size budget OK: entry ${report.entryChunk} ${kb(
          report.chunkGzipBytes[report.entryChunk] ?? 0,
        )}, boot ${kb(boot)}, install-precached ${precached}, on-demand Agent Run ${kb(onDemand)}${onDemandDetail}, non-Agent on-demand ${kb(nonAgentOnDemand)} gzip (budgets: ${formatBundleBudgetLimits(budget)}); shape guard clean.`,
      );
      for (const line of formatAgentSatelliteLines(summarizeAgentSatelliteAttribution(report))) console.log(line);
      // Not a budget line: no number here is an acceptance limit. It is the
      // accounting BOOT does not do — what a cold load fetches before the
      // visitor has asked for anything, `lazy()` roots the tree mounts
      // unconditionally included.
      console.log(
        `Startup residency (inventory, not a fence): ${kb(startupResidency.residentGzipBytes)} gzip across ${startupResidency.residentChunkPaths.length.toString()} chunks — boot ${kb(
          startupResidency.bootGzipBytes,
        )} across ${startupResidency.bootChunkPaths.length.toString()}, plus ${startupResidency.roots
          .map(
            (root) =>
              `${root.chunkPathPrefix}* +${kb(root.addedGzipBytes)}/${root.addedChunkPaths.length.toString()}`,
          )
          .join(', ')}. Bounded by install-precache (every startup-resident chunk is under assets/); BOOT fences ${kb(
          startupResidency.bootGzipBytes,
        )} of it.`,
      );
      console.log(
        `WASM budget OK: ${kb(wasmRaw)} raw / ${kb(wasmGzip)} gzip across ${wasmEntries.length.toString()} files (budgets ${kb(
          TOTAL_WASM_RAW_BUDGET_BYTES,
        )} raw / ${kb(TOTAL_WASM_GZIP_BUDGET_BYTES)} gzip); approved path/hash allowlist clean; raw-wasm 0 files / 0.00 kB.`,
      );
      console.log(
        precacheReport.offlineArtifact
          ? `Install precache OK: ${(precacheReport.urls ?? []).length.toString()} URLs, no ${[
              ...PRECACHE_ON_DEMAND_PATH_SEGMENTS,
              ...PRECACHE_ON_DEMAND_EXTENSIONS,
            ].join(' / ')} assets warmed at install, no precached chunk statically importing one.`
          : 'Install precache: not applicable — hosted artifact ships the service-worker kill switch.',
      );
    }
  }
}

// CLI entrypoint (vite-node scripts/check-bundle-budget.ts). Vitest imports the
// pure evaluator without touching dist/ on disk.
if (!process.env.VITEST) run();
