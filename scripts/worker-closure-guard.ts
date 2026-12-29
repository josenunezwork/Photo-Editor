/**
 * Build-time guard over every emitted Web Worker's full transitive static-import
 * closure.
 *
 * `computeFirstUseStaticClosures` in `check-bundle-budget.ts` strips `assets/`
 * chunks when an install precache exists because the page has already warmed
 * them. A Web Worker runs in a separate JavaScript realm, so it parses and
 * evaluates every static import from scratch even when the file came from the
 * HTTP or service-worker cache. Without this guard, sharing a worker through
 * the page pass can silently pull `AutomationRoot`, `editor-core`, React,
 * Radix, or icon chunks into worker startup while every transfer-oriented
 * budget stays green.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const KB = 1000;

/**
 * Minimal slice of `BundleReport` needed to measure emitted worker closures.
 * Defined structurally so this module stays free of circular imports with
 * `scripts/check-bundle-budget.ts`.
 */
export interface WorkerClosureBundleReport {
  readonly chunkGzipBytes: Readonly<Record<string, number>>;
  readonly precachedImageDecodeChunkGzipBytes?: Readonly<Record<string, number>>;
  readonly onDemandChunkGzipBytes: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly nonAgentOnDemandChunkGzipBytes: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly allChunkSources?: Readonly<Record<string, readonly string[] | null>>;
}

export interface WorkerClosureOptions {
  /**
   * True when the artifact ships an install precache (standalone/agentic), so
   * `assets/` and precached image-decode chunks are already cached before the
   * worker starts (`unprecachedTransferGzipBytes` excludes them). Even when
   * true, `evaluatedClosureGzipBytes` always sums every chunk in the worker's
   * static closure because the worker realm must parse and evaluate all of them.
   * Defaults to true.
   */
  readonly hasInstallPrecache?: boolean;
}

export interface WorkerEvaluatedClosureMetric {
  /** Dist-relative path of the worker entry chunk (e.g. `worker-lazy/projectThumbnail.worker-ABCD1234.js`). */
  readonly path: string;
  /** Hash-free logical chunk stem (e.g. `worker-lazy/projectThumbnail.worker`). */
  readonly stem: string;
  /** Own gzip size of the worker entry chunk. */
  readonly ownGzipBytes: number;
  /** Sum of gzip bytes across every chunk in the worker's full static closure, including `assets/`. */
  readonly evaluatedClosureGzipBytes: number;
  /** Sum of gzip bytes across non-precached chunks in the worker's static closure. */
  readonly unprecachedTransferGzipBytes: number;
  /** Sorted dist-relative paths of every chunk in the worker's static closure. */
  readonly closureChunkPaths: readonly string[];
  /** Sorted logical chunk stems of every chunk in the worker's static closure. */
  readonly closureChunkStems: readonly string[];
}

export interface WorkerClosureEvaluationOptions {
  readonly allChunkSources?: Readonly<Record<string, readonly string[] | null>>;
  readonly ceilingsGzipBytes?: Readonly<Record<string, number>>;
  readonly defaultCeilingGzipBytes?: number;
  readonly forbiddenChunkStems?: readonly string[];
  readonly forbiddenSourcePrefixes?: readonly string[];
}

/**
 * Helper chunks under `worker-lazy/` that are imported by workers rather than
 * spawned as standalone Worker entries.
 */
export const EXCLUDED_WORKER_HELPER_CHUNK_STEMS: readonly string[] = Object.freeze([
  'worker-lazy/codec-worker-pack',
]);

/**
 * Page and UI chunk stems that must never appear in any Web Worker's static
 * import closure. A worker that reaches one of these pulls DOM/React/shell
 * code into every worker startup.
 */
export const FORBIDDEN_WORKER_CLOSURE_CHUNK_STEMS: readonly string[] = Object.freeze([
  'assets/index',
  'assets/vendor',
  'assets/editor-core',
  'assets/AutomationRoot',
  'assets/lazyEditorSurfaces',
  'assets/radix',
  'assets/radix-lazy',
  'assets/icons',
  'assets/icons-lazy',
  'assets/clipboardCopy',
  'assets/ProjectDetail',
  'assets/ProjectsSection',
  'agent-lazy/agent-run',
  'agent-lazy/agent-leaf',
  'project-methods-lazy/project-methods',
]);

/**
 * Source path prefixes forbidden inside any chunk in a Web Worker's static
 * closure, catching UI/React libraries even if Rollup places them in a renamed
 * or newly split chunk. Any `.tsx` module under `src/ui/` is also forbidden.
 */
export const FORBIDDEN_WORKER_CLOSURE_SOURCE_PREFIXES: readonly string[] = Object.freeze([
  'node_modules/react/',
  'node_modules/react-dom/',
  'node_modules/@radix-ui/',
  'node_modules/lucide-react/',
]);

/** Backstop ceiling for any newly added worker not yet given an explicit entry below. */
export const DEFAULT_WORKER_EVALUATED_CLOSURE_CEILING_GZIP_BYTES = 450 * KB;

/**
 * Per-worker evaluated static-closure ceilings (gzip bytes across every chunk
 * in the worker's static closure, including `assets/`). Each is the measured
 * standalone, agentic and hosted build plus about 4% or 3 kB, whichever is
 * larger, so a worker that gains a page chunk or a codec fails at once. Raise
 * one only for growth the worker itself needs, never to make room for a new
 * static import of shared code.
 */
export const WORKER_EVALUATED_CLOSURE_CEILINGS_GZIP_BYTES: Readonly<Record<string, number>> = Object.freeze({
  'agent-lazy/askPreparation.worker': 217 * KB,
  'agent-lazy/generalImageConnection.worker': 4 * KB,
  'agent-lazy/generalImageStatus.worker': 24 * KB,
  // 2026-12-27: raised from 333 kB; it reads a wish said in many words (plainWish.ts) with Ask's other readers (335.83 kB measured).
  'agent-lazy/pixelPreparation.worker': 338 * KB,
  'agent-lazy/subjectCutoutFull.worker': 7 * KB,
  // 2026-12-27: runs the large fill model with shaders of its own; the download comes with the other models' (not measured in a build yet).
  'segmentation-lazy/largeFill.worker': 215 * KB,
  'segmentation-lazy/objectSegmentation.worker': 208 * KB,
  'segmentation-lazy/promptSegmentation.worker': 208 * KB,
  'worker-lazy/areaMask.worker': 5 * KB,
  'worker-lazy/askStarterThumbnailEncode.worker': 4 * KB,
  'worker-lazy/autoLensCorrection.worker': 8 * KB,
  'worker-lazy/backgroundBlur.worker': 8 * KB,
  // 2026-12-27: raised from 49 kB; the document model it shares turns a selection around without reading every pixel and crops along a tilted frame (49.3 kB measured).
  'worker-lazy/codec-worker-decode': 50 * KB,
  'worker-lazy/codec-worker-export': 104 * KB,
  'worker-lazy/codec-worker-recovery': 55 * KB,
  // 2026-12-26: dedicated worker for Clean Up a Page (~15.11 kB esbuild gzip-9 with multigrid lighting, 100% crops and JPEG PDF encoding).
  // 2026-12-28: raised from 19 kB; it keeps a printed photo with its border whole and cleans folded pages (21.04 kB measured on the joined build).
  'worker-lazy/cleanPage.worker': 23 * KB,
  // 2026-12-27: raised from 22 kB; it finds the faces in the photo and keeps their small areas (23.5 kB measured).
  'worker-lazy/paintByNumbers.worker': 24 * KB,
  'worker-lazy/combineGroupPhotos.worker': 19 * KB,
  'worker-lazy/convertPhotos.worker': 62 * KB,
  'worker-lazy/photoMosaic.worker': 18 * KB,
  'worker-lazy/detailUpscale.worker': 8 * KB,
  // 2026-12-25: raised from 21 kB; telling scan dust from stars, lamps and freckles, and following hairs, adds 3.4 kB.
  'worker-lazy/findSpecks.worker': 25 * KB,
  // 2026-12-27: raised from 45 kB; a removed cable takes its soft shadow along (53.64 kB measured).
  'worker-lazy/findCables.worker': 56 * KB,
  // 2026-12-26: raised from 38 kB; Ask's strokes also write, draw signs, move an edge and follow a thing's outline and hair (51.4 kB measured).
  // 2026-12-26: raised from 52 kB; the same strokes also run on a photo file from the command line, with its own size and camera data (52.5 kB measured).
  // 2026-12-26: raised from 54 kB; the pieces of a healed line are cut where the ground changes and meet without a tick here too (55.31 kB measured).
  // 2026-12-27: raised from 57 kB; a stroke is looked at again and taken back where it spoiled its place, glare and thin lines are found, color comes back (66.30 kB measured).
  // 2026-12-27: raised from 67 kB; a shadow that is already there is read and made stronger, a careless mark takes the whole thing, stains, the soft shadow beside a healed line (82.53 kB measured).
  'worker-lazy/hand.worker': 86 * KB,
  // 2026-12-27: dedicated worker that looks through a photo for a stain, a dark face or a thing without a shadow, loaded with the first such wish.
  // 2026-12-27: raised from 12 kB; it also says whether a thing has a shadow already, and numbers stains (18.23 kB measured).
  'worker-lazy/handFind.worker': 20 * KB,
  // 2026-12-28: dedicated worker for the paper fold along a healed line; the worker of Restore Old Photo no longer carries that search (6.6 kB esbuild gzip-9).
  'worker-lazy/handFold.worker': 8 * KB,
  // 2026-12-26: dedicated worker for the shape of a shadow or a stain, loaded with the first such stroke; taken out of hand.worker (9.4 kB esbuild gzip-9).
  'worker-lazy/handLight.worker': 12 * KB,
  // 2026-12-26: dedicated worker for close-ups and for how much a healed line still shows; taken out of hand.worker.
  'worker-lazy/handLook.worker': 7 * KB,
  // 2026-12-26: dedicated worker for push strokes (`playPush` and `straightLines`); taken out of hand.worker.
  'worker-lazy/handPush.worker': 16 * KB,
  'worker-lazy/hidePrivateDetails.worker': 15 * KB,
  // 2026-12-27: dedicated worker for finding number plates and writing (with covered-picture self-attack), split out of hidePrivateDetails.worker so it loads only on Find.
  'worker-lazy/hidePrivateFind.worker': 18 * KB,
  'worker-lazy/changeWords.worker': 18 * KB,
  // 2026-12-28: dedicated worker for the files of large Undo steps, loaded with the first of them.
  'worker-lazy/regionTileSpillFile.worker': 1 * KB,
  'worker-lazy/lightField.worker': 6 * KB,
  // 2026-12-27: the numbered map of a photo and what a sum over it selects (15.4 kB esbuild gzip-9).
  'worker-lazy/photoMap.worker': 20 * KB,
  'worker-lazy/skyMask.worker': 25 * KB,
  'worker-lazy/quietThingMask.worker': 5 * KB,
  // 2026-12-27: dedicated worker for quick photo edit statistics and white-backdrop product masks (13.70 kB esbuild gzip-9).
  'worker-lazy/quickPhotoEdit.worker': 18 * KB,
  // 2026-12-27: Learn From a Pair lays two photos on each other and tries the adjustments' own functions here (37.21 kB esbuild gzip-9).
  'worker-lazy/learnFromPair.worker': 40 * KB,
  'worker-lazy/livewire.worker': 6 * KB,
  'worker-lazy/lookFromPhotos.worker': 7 * KB,
  'worker-lazy/maskSelection.worker': 8 * KB,
  // 2026-12-28: dedicated worker for Match Color to Reference Oklab 3D LUT computation (3.16 kB esbuild gzip-9).
  'worker-lazy/matchColorCube.worker': 6 * KB,
  'worker-lazy/movingPictureEncode.worker': 20 * KB,
  // 2026-12-26: raised from 9 kB; it lines the shots up before it merges them (21.55 kB measured). It loads only when someone merges or lines up shots.
  // 2026-12-27: raised from 22 kB; Exposure Fusion keeps skies free of halos and Less Noise leaves shaken shots out (26.79 kB measured).
  // 2026-12-27: raised from 28 kB; Focus Stack tells which shot is sharp where, also at crossing edges (33.54 kB measured on the joined build).
  'worker-lazy/multiLayerMerge.worker': 34 * KB,
  // 2026-12-26: raised from 12 kB; Move a Thing takes the thing off its photo here instead of on the page (20.69 kB esbuild gzip-9).
  // 2026-12-26: raised from 22 kB; the edge of a thing between leaves, curls and fur is worked out here (23.00 kB measured).
  // 2026-12-27: 25 kB for a day, back to 24 kB; Move a Thing compares two looks of the finder and closes its holes here (23.62 kB measured on the joined build).
  // 2026-12-27: raised from 24 kB; Move a Thing takes a photo with even ground apart into ground, shade and thing here (7.7 kB more by esbuild gzip-9).
  // 2026-12-27: raised from 33 kB; a moved thing keeps its loose hair and its soft shadow (39.23 kB measured on the joined build). It loads with the first such move, never at the start.
  'worker-lazy/otherPhoto.worker': 41 * KB,
  'worker-lazy/openRasterLooksDifferent.worker': 5 * KB,
  'worker-lazy/panorama.worker': 30 * KB,
  // 2026-12-25: dedicated worker for light-repair, local-contrast and surface-blur filters (~17.57 kB esbuild gzip-9).
  // 2026-12-27: raised from 19 kB; it undoes a photo's own blur and cleans its grain first (22.50 kB measured). It loads with the first such filter, never at the start.
  // 2026-12-27: raised from 24 kB; heavy grain in dark photos is cleaned in groups of like patches (25.87 kB measured).
  'worker-lazy/photoLayerFilter.worker': 27 * KB,
  // 2026-12-27: dedicated worker for full-size photo noise reduction and JPEG square repair (~10.36 kB esbuild gzip-9).
  // 2026-12-27: raised from 14 kB; the same cleaning in groups of like patches (16.43 kB measured).
  'worker-lazy/photoNoiseFilter.worker': 18 * KB,
  // 2026-12-26: print cell resample, mirrored 3 mm bleed, shadow lift and multi-page print PDF assembly (~6.65 kB esbuild gzip-9).
  'worker-lazy/printRender.worker': 10 * KB,
  // 2026-12-25: raised from 390 kB; a product's outline is mended from the photo itself here (390.88 kB measured).
  // 2026-12-27: raised from 406 kB; products on colored paper get a second look close up, and a shadow stays with its product (407.08 kB measured).
  // 2026-12-28: raised from 410 kB; each outline is asked whether its edge is ragged or torn (411.08 kB measured on the joined build).
  // 2026-12-29: 412.04 kB measured with the turned WebP and the outlines; 0.04 kB is not worth taking a feature apart.
  'worker-lazy/projectMethodBatch.worker': 416 * KB,
  'worker-lazy/projectMethodBrandMarks.worker': 38 * KB,
  // 2026-12-20: raised from 435 kB; engine shader correctness fixes add about 1 kB each.
  'worker-lazy/projectMethodKeep.worker': 450 * KB,
  'worker-lazy/projectMethodResultMeasure.worker': 6 * KB,
  // 2026-12-27: raised from 105 kB; the same readers of a wish (106.36 kB measured).
  'worker-lazy/projectMethodSampleSubject.worker': 108 * KB,
  // 2026-12-27: dedicated worker for the outline a person shows of a held photo's product, and for the last edge check it
  // makes there at full size (30.80 kB esbuild gzip-9).
  'worker-lazy/showProduct.worker': 34 * KB,
  // 2026-12-25: raised from 340 kB; Shadows-Highlights finds the light of the area round a pixel here (341.04 kB measured).
  'worker-lazy/projectMethodSampleTrial.worker': 354 * KB,
  'worker-lazy/projectPhotoPrep.worker': 129 * KB,
  'worker-lazy/projectThumbnail.worker': 58 * KB,
  'worker-lazy/quickSelect.worker': 12 * KB,
  // 2026-12-25: raised from 10 kB; Refine Edge's hair brush does its arithmetic here (10.40 kB measured).
  'worker-lazy/refinement.worker': 13 * KB,
  // 2026-12-26: raised from 47 kB; Restore Old Photo follows a stain's true outline here (52.8 kB esbuild minified gzip-6).
  // 2026-12-27: raised from 54 kB; the same worker now also mends torn edges, evens out folds and finds faint lines (54.6 kB measured).
  // 2026-12-27: raised from 56 kB; the finder of faint lines weighs several scratches together and mends their rims (56.51 kB measured).
  // 2026-12-27: raised from 58 kB; it evens out stains and folds of badly worn prints as well (62.78 kB measured). It loads only with that window.
  // 2026-12-27: raised from 64 kB; it follows long scratches across a face and cleans the dust beside them (72.44 kB measured on the joined build).
  // 2026-12-28: raised from 74 kB; it mends a fold from both of its sides and scratches that cross (76.53 kB measured on the joined build).
  'worker-lazy/restoreOldPhoto.worker': 79 * KB,
  'worker-lazy/resourcePageFile.worker': 2 * KB,
  'worker-lazy/colorOldPhoto.worker': 38 * KB,
  // 2026-12-25: raised from 15 kB; Content-Aware Fill finds and carries on the lines at the hole here (26.3 kB measured).
  // 2026-12-26: raised from 29 kB; it carries the round rims of plates and cups on as well (31.19 kB measured).
  // 2026-12-27: 33 to 37 KB. The large fill looks for what a careless mark left beside the hole (leftOver.ts); it loads with the first fill, never at the start.
  // 2026-12-27: raised from 37 kB; it weighs the two fills against each other and takes the better one (38.56 kB measured).
  // 2026-12-29: moves saved selections with the photo off the main thread (6.85 kB esbuild gzip-9).
  'worker-lazy/savedSelectionMove.worker': 8 * KB,
  'worker-lazy/selectionFill.worker': 40 * KB,
  // 2026-12-26: dedicated worker for Group similar shots (~9.16 kB esbuild minified pako-gzip-6).
  'worker-lazy/similarShots.worker': 13 * KB,
  'worker-lazy/steady.worker': 16 * KB,
  'worker-lazy/subjectCutout.worker': 209 * KB,
  'worker-lazy/surface.worker': 20 * KB,
  'worker-lazy/tileEncode.worker': 8 * KB,
  // 2026-12-26: Touch Up Portrait looks at the skin here (4.4 kB measured).
  'worker-lazy/touchUpPortrait.worker': 8 * KB,
  // 2026-12-26: Turn into Shapes follows the outlines here (19.45 kB measured).
  'worker-lazy/traceShapes.worker': 24 * KB,
  'worker-lazy/upscale.worker': 23 * KB,
  // 2026-12-28: finishes the results of a run one by one for the look-through, as Keep does (141.31 kB measured).
  'worker-lazy/walkView.worker': 147 * KB,
  'worker-lazy/wandSelect.worker': 12 * KB,
  'worker-lazy/wholeLayerFilter.worker': 29 * KB,
});

function logicalStem(distRelativePath: string): string {
  const normalized = distRelativePath.replace(/\\/gu, '/').replace(/^\.?\/+/u, '');
  const slashIndex = normalized.lastIndexOf('/');
  const directory = slashIndex >= 0 ? normalized.slice(0, slashIndex) : '';
  const fileName = slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
  const stem = fileName.replace(/-[A-Za-z0-9_-]{8}\.js$/u, '').replace(/\.js$/u, '');
  return directory ? `${directory}/${stem}` : stem;
}

function parseStaticImportSpecifiersLocal(source: string): string[] {
  const specifiers: string[] = [];
  // Matches `import ... from "x"`, `export ... from "x"`, and side-effect `import "x"`.
  // Does not match dynamic `import("x")`, which has a parenthesis before the quote.
  for (const match of source.matchAll(/\bfrom\s*["']([^"']+)["']/gu)) specifiers.push(match[1]!);
  for (const match of source.matchAll(/\bimport\s*["']([^"']+)["']/gu)) specifiers.push(match[1]!);
  return specifiers;
}

function resolveEmittedReferenceLocal(directory: string, specifier: string): string {
  const segments = specifier.startsWith('/') || directory === '' ? [] : directory.split('/');
  for (const part of specifier.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return segments.join('/');
}

/**
 * Identifies emitted Web Worker entry chunks across `dist/`: every `.js` file
 * under `worker-lazy/` (excluding pure helper packs) plus any `*.worker-*.js`
 * under non-`assets/` roots (e.g. `agent-lazy/`, `segmentation-lazy/`).
 * Non-worker URL-holder chunks emitted under `assets/` (such as the tiny
 * `assets/upscale.worker-*.js` URL constant wrapper) are skipped here;
 * `evaluateWorkerArtifactRouting` independently guarantees no `new Worker(...)`
 * points into `assets/`.
 */
export function isEmittedWorkerEntryPath(distRelativePath: string): boolean {
  const normalized = distRelativePath.replace(/\\/gu, '/').replace(/^\.?\/+/u, '');
  if (!normalized.endsWith('.js')) return false;
  const stem = logicalStem(normalized);
  if (EXCLUDED_WORKER_HELPER_CHUNK_STEMS.includes(stem)) return false;
  if (normalized.startsWith('worker-lazy/')) return true;
  if (normalized.startsWith('assets/')) return false;
  return /\.worker(?:-[A-Za-z0-9_-]{8})?\.js$/u.test(normalized);
}

/**
 * Walks every emitted Web Worker's complete transitive static `import` /
 * `export ... from` graph without stripping `assets/` chunks, returning both
 * full evaluated closure gzip bytes and unprecached transfer gzip bytes.
 */
export function computeWorkerEvaluatedClosures(
  report: WorkerClosureBundleReport,
  artifacts: Readonly<Record<string, string>>,
  options: WorkerClosureOptions = {},
): WorkerEvaluatedClosureMetric[] {
  const hasInstallPrecache = options.hasInstallPrecache ?? true;
  const gzipByPath = new Map<string, number>();
  for (const [name, bytes] of Object.entries(report.chunkGzipBytes)) {
    gzipByPath.set(`assets/${name}`, bytes);
  }
  const precachedImageDecodeChunks = report.precachedImageDecodeChunkGzipBytes ?? {};
  for (const [path, bytes] of Object.entries(precachedImageDecodeChunks)) {
    gzipByPath.set(path, bytes);
  }
  for (const grouped of [report.onDemandChunkGzipBytes, report.nonAgentOnDemandChunkGzipBytes]) {
    for (const [root, chunks] of Object.entries(grouped)) {
      for (const [name, bytes] of Object.entries(chunks)) {
        gzipByPath.set(`${root}/${name}`, bytes);
      }
    }
  }

  const staticEdges = new Map<string, string[]>();
  for (const [path, source] of Object.entries(artifacts)) {
    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const edges = new Set<string>();
    for (const specifier of parseStaticImportSpecifiersLocal(source)) {
      if (!specifier.startsWith('.') && !specifier.startsWith('/')) continue;
      const resolved = resolveEmittedReferenceLocal(directory, specifier);
      if (resolved in artifacts || gzipByPath.has(resolved)) edges.add(resolved);
    }
    staticEdges.set(path, [...edges]);
  }

  const candidatePaths = new Set<string>([...Object.keys(artifacts), ...gzipByPath.keys()]);
  const workerPaths = [...candidatePaths].filter(isEmittedWorkerEntryPath).sort();

  const metrics: WorkerEvaluatedClosureMetric[] = workerPaths.map((workerPath) => {
    const seen = new Set<string>();
    const stack = [workerPath];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined || seen.has(current)) continue;
      seen.add(current);
      for (const next of staticEdges.get(current) ?? []) {
        if (!seen.has(next)) stack.push(next);
      }
    }
    const closureChunkPaths = [...seen].sort();
    const closureChunkStems = closureChunkPaths.map(logicalStem);
    const evaluatedClosureGzipBytes = closureChunkPaths.reduce(
      (sum, path) => sum + (gzipByPath.get(path) ?? 0),
      0,
    );
    const unprecachedTransferGzipBytes = closureChunkPaths
      .filter((path) => (hasInstallPrecache
        ? !path.startsWith('assets/') && !Object.hasOwn(precachedImageDecodeChunks, path)
        : true))
      .reduce((sum, path) => sum + (gzipByPath.get(path) ?? 0), 0);

    return {
      path: workerPath,
      stem: logicalStem(workerPath),
      ownGzipBytes: gzipByPath.get(workerPath) ?? 0,
      evaluatedClosureGzipBytes,
      unprecachedTransferGzipBytes,
      closureChunkPaths,
      closureChunkStems,
    };
  });

  return metrics.sort((a, b) =>
    b.evaluatedClosureGzipBytes !== a.evaluatedClosureGzipBytes
      ? b.evaluatedClosureGzipBytes - a.evaluatedClosureGzipBytes
      : a.stem < b.stem ? -1 : a.stem > b.stem ? 1 : 0,
  );
}

function normalizeSourcemapSource(source: string): string {
  return source.replace(/\\/gu, '/').replace(/^(\.\.\/)+/u, '').replace(/^\0/u, '');
}

function isForbiddenWorkerSource(
  normalizedSource: string,
  forbiddenPrefixes: readonly string[],
): boolean {
  if (forbiddenPrefixes.some((prefix) => normalizedSource.startsWith(prefix))) return true;
  return normalizedSource.startsWith('src/ui/') && normalizedSource.endsWith('.tsx');
}

function formatKb(bytes: number): string {
  return `${(bytes / KB).toFixed(2)} kB`;
}

/**
 * Evaluates every emitted worker's full static closure against:
 *  1. Forbidden page/UI chunk stems (`FORBIDDEN_WORKER_CLOSURE_CHUNK_STEMS`),
 *  2. Forbidden UI/React sourcemap sources (`FORBIDDEN_WORKER_CLOSURE_SOURCE_PREFIXES`
 *     plus any `.tsx` module under `src/ui/`), and
 *  3. Per-worker `evaluatedClosureGzipBytes` ceilings.
 */
export function evaluateWorkerEvaluatedClosures(
  closures: readonly WorkerEvaluatedClosureMetric[],
  options: WorkerClosureEvaluationOptions = {},
): string[] {
  const forbiddenStemSet = new Set(options.forbiddenChunkStems ?? FORBIDDEN_WORKER_CLOSURE_CHUNK_STEMS);
  const forbiddenPrefixes = options.forbiddenSourcePrefixes ?? FORBIDDEN_WORKER_CLOSURE_SOURCE_PREFIXES;
  const ceilings = options.ceilingsGzipBytes ?? WORKER_EVALUATED_CLOSURE_CEILINGS_GZIP_BYTES;
  const defaultCeiling = options.defaultCeilingGzipBytes ?? DEFAULT_WORKER_EVALUATED_CLOSURE_CEILING_GZIP_BYTES;
  const allChunkSources = options.allChunkSources;
  const errors: string[] = [];

  for (const metric of closures) {
    const forbiddenStems = metric.closureChunkStems.filter((stem) => forbiddenStemSet.has(stem));
    if (forbiddenStems.length > 0) {
      errors.push(
        `Worker ${metric.stem} (${metric.path}) statically imports forbidden page/UI chunk(s): ${forbiddenStems.join(', ')} (full evaluated closure ${formatKb(metric.evaluatedClosureGzipBytes)} across ${metric.closureChunkPaths.length.toString()} chunk(s)). A Web Worker parses and evaluates every static import from scratch in its own JS realm — cut the static seam to page/UI modules or keep the worker standalone.`,
      );
    }

    if (allChunkSources !== undefined) {
      const forbiddenSourceHits: string[] = [];
      for (const chunkPath of metric.closureChunkPaths) {
        const sources = allChunkSources[chunkPath];
        if (!Array.isArray(sources)) continue;
        const matched = sources
          .map(normalizeSourcemapSource)
          .filter((source) => isForbiddenWorkerSource(source, forbiddenPrefixes));
        if (matched.length > 0) {
          const preview = matched.slice(0, 4).join(', ');
          const extra = matched.length > 4 ? ` (+${(matched.length - 4).toString()} more)` : '';
          forbiddenSourceHits.push(`${logicalStem(chunkPath)} -> ${preview}${extra}`);
        }
      }
      if (forbiddenSourceHits.length > 0) {
        errors.push(
          `Worker ${metric.stem} (${metric.path}) statically reaches React/DOM/UI source module(s): ${forbiddenSourceHits.join('; ')}. Extract pure worker-safe leaves instead of statically importing UI modules into a worker graph.`,
        );
      }
    }

    const ceiling = ceilings[metric.stem] ?? defaultCeiling;
    if (metric.evaluatedClosureGzipBytes > ceiling) {
      errors.push(
        `Worker ${metric.stem} (${metric.path}) evaluated static closure is ${formatKb(metric.evaluatedClosureGzipBytes)} gzip across ${metric.closureChunkPaths.length.toString()} chunk(s), exceeding its ${formatKb(ceiling)} ceiling (chunks: ${metric.closureChunkStems.join(', ')}).`,
      );
    }
  }

  return errors;
}

/** Concise per-worker table printed in section 4 of the bundle guard report. */
export function formatWorkerEvaluatedClosuresSummary(
  closures: readonly WorkerEvaluatedClosureMetric[],
  ceilings: Readonly<Record<string, number>> = WORKER_EVALUATED_CLOSURE_CEILINGS_GZIP_BYTES,
  defaultCeiling: number = DEFAULT_WORKER_EVALUATED_CLOSURE_CEILING_GZIP_BYTES,
): string[] {
  if (closures.length === 0) return [];
  const lines: string[] = [
    '  Worker static closures (evaluated closure | unprecached transfer | chunks):',
  ];
  for (const metric of closures) {
    const ceiling = ceilings[metric.stem] ?? defaultCeiling;
    const status = metric.evaluatedClosureGzipBytes > ceiling ? '[FAIL]' : '[OK]  ';
    const chunkLabel = metric.closureChunkPaths.length === 1
      ? ' 1 chunk '
      : `${metric.closureChunkPaths.length.toString().padStart(2)} chunks`;
    lines.push(
      `    ${status} eval ${formatKb(metric.evaluatedClosureGzipBytes).padStart(9)} (cap ${formatKb(ceiling).padStart(9)}) | xfer ${formatKb(metric.unprecachedTransferGzipBytes).padStart(9)} | ${chunkLabel} | ${metric.stem}`,
    );
  }
  return lines;
}

/**
 * Loads that already bring page code into a worker, `worker: importing chunk -> loaded chunk`, with the reason. The
 * list may only shrink: move what the worker needs into a chunk it already loads instead of adding an entry.
 */
export const KNOWN_WORKER_PAGE_LOADS: Readonly<Record<string, string>> = Object.freeze({
  'askPreparation.worker: agent-preparation-shared -> agent-ask-rules': 'Recolour works in the worker but its code still sits with the rest of Ask’s rules.',
  'askPreparation.worker: agent-preparation-shared -> project-method': 'Mark removal works; its patch code sits with the saved methods.',
  'pixelPreparation.worker: agent-pixel-math -> agent-image-core': 'Never runs in the worker: the call is behind a window check.',
  'pixelPreparation.worker: agent-pixel-math -> project-method-contracts': 'Never runs in the worker: the call is behind a window check.',
  'projectThumbnail.worker: projectThumbnail.worker -> gimpshop': 'Thumbnails of .gimpshop files use the editor document reader.',
  'projectThumbnail.worker: projectThumbnail.worker -> menu-rare-openraster': 'Thumbnails of .ora files use the editor document reader.',
  'projectThumbnail.worker: projectThumbnail.worker -> photoshopLoader': 'Thumbnails of .psd files use the editor document reader.',
});

/**
 * Follows every emitted worker's static and first-use imports and names each one that reaches page code: Ask
 * (`agent-run`), `editor-core`, or a chunk with the React runtime, known by the marker React leaves in its own code.
 * Also names known loads that are gone, so their entries are removed. The walk does not go past a page load.
 */
export function workerPageLoadErrors(dist: string, known: Readonly<Record<string, string>> = KNOWN_WORKER_PAGE_LOADS): string[] {
  const code = new Map(readdirSync(dist, { recursive: true, encoding: 'utf8' }).map(path => path.replace(/\\/gu, '/'))
    .filter(path => path.endsWith('.js')).map(path => [path, readFileSync(join(dist, path), 'utf8')]));
  const name = (path: string): string => posix.basename(logicalStem(path));
  const isPage = (path: string): boolean => /^(?:agent-run|editor-core)$/u.test(name(path)) || /Symbol\.for\(["'`]react\./u.test(code.get(path)!);
  const emitted = (from: string, specifiers: readonly string[]): string[] =>
    specifiers.map(specifier => posix.join(posix.dirname(from), specifier)).filter(path => code.has(path));
  const closure = (entry: string): Set<string> => {
    const seen = new Set([entry]);
    for (const path of seen) for (const next of emitted(path, parseStaticImportSpecifiersLocal(code.get(path)!))) seen.add(next);
    return seen;
  };
  const found = new Set<string>();
  const workers = [...code.keys()].filter(isEmittedWorkerEntryPath);
  for (const worker of workers) {
    const reached = closure(worker);
    for (const path of reached) if (isPage(path)) found.add(`${name(worker)}: at start -> ${name(path)}`);
    for (const path of reached) {
      if (isPage(path)) continue;
      const firstUse = [...code.get(path)!.matchAll(/\bimport\(\s*["'`]([^"'`]+)["'`]\s*\)/gu)].map(match => match[1]!);
      for (const loaded of emitted(path, firstUse)) {
        const members = [...closure(loaded)];
        if (members.some(isPage)) found.add(`${name(worker)}: ${name(path)} -> ${name(loaded)}`);
        else for (const member of members) reached.add(member);
      }
    }
  }
  const present = new Set(workers.map(name));
  return [
    ...[...found].filter(load => !Object.hasOwn(known, load)).map(load => `Worker loads page code: ${load}. Move what it needs into a chunk the worker already loads.`),
    ...Object.keys(known).filter(load => present.has(load.split(':')[0]!) && !found.has(load)).map(load => `Known worker load is gone: ${load}. Remove it from KNOWN_WORKER_PAGE_LOADS.`),
  ].sort();
}
