import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { open, realpath, stat } from 'node:fs/promises';
import * as nodeModule from 'node:module';
import { availableParallelism, freemem } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { build as esbuildBuild, transform as esbuildTransform } from 'esbuild';
import { proposeCornerGraphics } from '@/lib/marketplace/cornerGraphic';
import {
  analyzePhotoForBrandMarks, buildLocalMethodMarkEvidence, createBrandMarkLearner, deserializeBrandMarkSet, detectOverlayText,
  downscaleForBrandMarkLearning, serializeBrandMarkSet, type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { LOCAL_METHOD_IMPLEMENTATION_DIGEST } from '@/lib/automation/generalImage/methodLocalCatalog';
import { applyCapabilityExclusionMask, validateLocalMethodMarkEvidence, type ValidatedLocalMethodMark } from '@/lib/automation/generalImage/methodLocalSubject';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { proposeDetachedCornerMarks, withBrandMarkPhotoScope, type BrandMarkBox, type BrandMarkRaster } from '@/lib/marketplace/brandMarks';
import { decodeSource, decodeSourceSrgb, startBrowserColorDecoder } from '../marketplaceBatch/decode';
import { refuseHeldOutPath } from './batchJournal';
import { superviseBatch } from './batchSupervisor';
import { hash } from './identity';
import { runOrderedMethodBatch } from './methodBatch';
import { assetPath, environmentError, message } from './storage';

// Bound into the render fingerprint of every row prepared from a cleaned source.
export const PREPARE_MARK_CLEAN_REVISION = 'prepare-mark-clean-v3';
// The mark boxes are the ink bounds; the padding takes in the antialiased edge.
const MARK_MASK_PADDING_PX = 2;

export interface PrepareMarkFinding {
  readonly stage: 'mark' | 'qc';
  readonly reason: 'vendor-mark-present' | 'vendor-mark-removed' | 'overlay-text' | 'source-mark-check-unavailable';
  readonly blocking: boolean;
  readonly evidence: unknown;
}

export interface CleanSourceResult {
  /** The cleaned PNG, or null when the source is used as it is. */
  readonly bytes: Uint8Array | null;
  readonly cleanedSha256: string | null;
  readonly toneInput?: 'original';
  /** The finding that decides the row: the removal record, or the blocking reason the row stays held. */
  readonly finding: PrepareMarkFinding | null;
  readonly findings: readonly PrepareMarkFinding[];
  /** Pixels the clean may have written, kept in memory for proof and never written to a receipt. */
  readonly grownMask?: Uint8Array;
}

const NOTHING_TO_CLEAN: CleanSourceResult = { bytes: null, cleanedSha256: null, finding: null, findings: [] };

/**
 * A resume reuses the learned set and each "nothing to clean" answer only under the same revision, set of source
 * hashes and source hash. The saved-Look digest moves whenever mark learning or detection is declared to behave
 * differently (both are covered files); bump the prefix for a change to this file's own decisions.
 */
export const PREPARE_MARK_GUARD_CACHE_REVISION = `prepare-mark-guard-cache-v1:${PREPARE_MARK_CLEAN_REVISION}:${LOCAL_METHOD_IMPLEMENTATION_DIGEST}`;

const NOTHING_TO_CLEAN_RECORD = '{"finding":null,"findings":[]}\n';

/** Resume storage for the guard; a missing or unreadable entry is a miss, never an error. */
export interface PrepareMarkGuardCache {
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
}

export function isPrepareMarkFinding(entry: { stage: string; reason: string }): boolean {
  return (entry.stage === 'mark' && (entry.reason === 'vendor-mark-present' || entry.reason === 'vendor-mark-removed'))
    || (entry.stage === 'qc' && (entry.reason === 'overlay-text' || entry.reason === 'source-mark-check-unavailable'));
}

function markMask(photo: BrandMarkRaster, boxes: readonly BrandMarkBox[]): Uint8Array {
  const mask = new Uint8Array(photo.width * photo.height);
  for (const box of boxes) {
    const x0 = Math.max(0, box.x - MARK_MASK_PADDING_PX), x1 = Math.min(photo.width, box.x + box.width + MARK_MASK_PADDING_PX);
    const y0 = Math.max(0, box.y - MARK_MASK_PADDING_PX), y1 = Math.min(photo.height, box.y + box.height + MARK_MASK_PADDING_PX);
    for (let y = y0; y < y1; y++) mask.fill(1, y * photo.width + x0, y * photo.width + x1);
  }
  return mask;
}

function boxInsidePadded(inner: BrandMarkBox, outer: BrandMarkBox): boolean {
  return inner.x >= outer.x - MARK_MASK_PADDING_PX && inner.y >= outer.y - MARK_MASK_PADDING_PX
    && inner.x + inner.width <= outer.x + outer.width + MARK_MASK_PADDING_PX
    && inner.y + inner.height <= outer.y + outer.height + MARK_MASK_PADDING_PX;
}

type TemplatePixelCheck = { readonly ok: true; readonly changedPixels: number }
  | { readonly ok: false; readonly detail: string };

// Template validation proves the ink; this independent check protects nearby product detail at native resolution.
function verifyTemplateFallbackPixels(photo: BrandMarkRaster, mark: ValidatedLocalMethodMark, mask: Uint8Array): TemplatePixelCheck {
  const { width, height, rgba } = photo;
  const { cleanedRgba, box, ink, fillRgb } = mark;
  const count = width * height;
  if (!cleanedRgba || cleanedRgba.length !== count * 4 || rgba.length !== count * 4
    || mask.length !== count || ink.length !== box.width * box.height) return { ok: false, detail: 'invalid-buffer-length' };
  const changed = new Uint8Array(count);
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (rgba[p] === cleanedRgba[p] && rgba[p + 1] === cleanedRgba[p + 1]
      && rgba[p + 2] === cleanedRgba[p + 2] && rgba[p + 3] === cleanedRgba[p + 3]) continue;
    if (!mask[i]) return { ok: false, detail: 'outside-learned-mask' };
    changed[i] = 1;
    indices.push(i);
  }
  if (!indices.length) return { ok: false, detail: 'no-changed-pixels' };
  for (const i of indices) {
    const x = i % width, y = Math.floor(i / width);
    for (let ny = Math.max(0, y - 3); ny <= Math.min(height - 1, y + 3); ny++) {
      for (let nx = Math.max(0, x - 3); nx <= Math.min(width - 1, x + 3); nx++) {
        const ni = ny * width + nx, p = ni * 4;
        if (changed[ni]) continue;
        if (nx >= box.x && nx < box.x + box.width && ny >= box.y && ny < box.y + box.height
          && ink[(ny - box.y) * box.width + nx - box.x]) continue;
        if (rgba[p + 3]! >= 250 && Math.max(Math.abs(rgba[p]! - fillRgb[0]),
          Math.abs(rgba[p + 1]! - fillRgb[1]), Math.abs(rgba[p + 2]! - fillRgb[2])) <= 14) continue;
        return { ok: false, detail: 'neighborhood-product-contact' };
      }
    }
  }
  return { ok: true, changedPixels: indices.length };
}

/** Counts of the template fallback, summed by the guard across in-process and worker cleans. */
export interface PrepareMarkFallbackTally {
  reached: number;
  applied: number;
  readonly refusals: Record<string, number>;
}

/** One clean handed to a worker process: the source bytes and the set's learned marks (null below three photos). */
export interface CleanSourceJob {
  readonly bytes: Uint8Array;
  readonly marks: BrandMarkSet | null;
}

/** A worker's answer: the result and its fallback counts, or a request that the coordinator clean it (browser decode). */
export type CleanSourceOutcome =
  | { readonly result: CleanSourceResult; readonly tally: PrepareMarkFallbackTally }
  | { readonly needsBrowserDecode: true };

/** Runs a clean somewhere else; null means it could not (the guard then cleans in-process). */
export type CleanSourceOffload = (job: CleanSourceJob) => Promise<CleanSourceOutcome | null>;

function emptyTally(): PrepareMarkFallbackTally { return { reached: 0, applied: 0, refusals: {} }; }

function needsBrowserDecode(reason: string): boolean { return /requires-browser|16-bit-unsupported/u.test(reason); }

function unavailable(reason: unknown): CleanSourceResult {
  const finding: PrepareMarkFinding = { stage: 'qc', reason: 'source-mark-check-unavailable', blocking: true, evidence: reason };
  return { bytes: null, cleanedSha256: null, finding, findings: [finding] };
}

function detect(photo: BrandMarkRaster, marks: BrandMarkSet | null) {
  const analysis = marks && analyzePhotoForBrandMarks(photo, marks);
  const overlay = analysis ? analysis.overlayText : detectOverlayText(photo);
  const learned = analysis?.mark ?? null;
  const detached = marks ? proposeDetachedCornerMarks(photo) : [];
  // A badge the product's shadow reaches is neither detached nor always a learned match; it is still a badge.
  const attached = !marks || learned || detached.length ? [] : proposeCornerGraphics(photo);
  const markEvidence = {
    ...(learned ? { learned: { box: learned.box, corner: learned.corner, templateId: learned.template } } : {}),
    ...(detached.length ? { detached } : {}),
    ...(attached.length ? { attached } : {}),
  };
  const boxes = [...(learned ? [learned.box] : []), ...detached.map(item => item.box), ...attached.map(item => item.box)];
  // Kept with its raster and set so the template-fallback evidence can reuse it on the same buffer.
  const precomputed = analysis && marks ? { image: photo, markSet: marks, analysis } : null;
  return { overlay, learned, detached, boxes, markEvidence, precomputed };
}

function findings({ overlay, boxes, markEvidence }: ReturnType<typeof detect>, extra: Record<string, unknown> = {}): PrepareMarkFinding[] {
  const found: PrepareMarkFinding[] = [];
  if (boxes.length) found.push({ stage: 'mark', reason: 'vendor-mark-present', blocking: true, evidence: { ...markEvidence, ...extra } });
  if (overlay) found.push({ stage: 'qc', reason: 'overlay-text', blocking: true, evidence: overlay });
  return found;
}

/**
 * Erases corner vendor marks only where the exclusion guard or a template with an independent neighbourhood
 * check proves they sit on plain backdrop away from the product. The cleaned raster must show no learned, detached
 * or overlay mark at all. Anything else returns the blocking findings the photo is held for.
 * Pure given the decoded photo and the learned marks, so it runs the same in the coordinator or a worker process.
 * Detection, evidence and validation all search the same photo, so they share one brand-mark photo scope (memoised
 * patches and frame labellings; nothing here writes `photo.rgba`). The cleaned copy is a different buffer and is
 * searched in its own scope.
 */
function cleanDecodedSource(photo: BrandMarkRaster, marks: BrandMarkSet | null, tally: PrepareMarkFallbackTally): Promise<CleanSourceResult> {
  return withBrandMarkPhotoScope(photo, () => cleanDecodedSourceInScope(photo, marks, tally));
}

async function cleanDecodedSourceInScope(photo: BrandMarkRaster, marks: BrandMarkSet | null, tally: PrepareMarkFallbackTally): Promise<CleanSourceResult> {
  const found = detect(photo, marks);
  if (!found.boxes.length && !found.overlay) return NOTHING_TO_CLEAN;
  // Overlay text is not a corner mark; a photo carrying it is never cleaned here.
  if (found.overlay) {
    const held = findings(found);
    return { bytes: null, cleanedSha256: null, finding: held[held.length - 1]!, findings: held };
  }
  const outcome = applyCapabilityExclusionMask(photo, markMask(photo, found.boxes));
  if (!outcome.ok || !outcome.applied) {
    const primaryReason = outcome.ok ? 'not-applied' : outcome.reason;
    const learned = found.learned;
    if (outcome.ok || (primaryReason !== 'capability-mask-touched-product' && primaryReason !== 'capability-mask-not-on-plain-background')
      || !marks || !learned || !found.detached.every(item => boxInsidePadded(item.box, learned.box))) {
      const held = findings(found, { boxes: found.boxes, guardOutcome: primaryReason });
      return { bytes: null, cleanedSha256: null, finding: held[0]!, findings: held };
    }
    tally.reached++;
    const refuse = (reason: string, guardOutcome: string = primaryReason, extra: Record<string, unknown> = {}): CleanSourceResult => {
      tally.refusals[reason] = (tally.refusals[reason] ?? 0) + 1;
      const held = findings(found, { boxes: found.boxes, guardOutcome, primaryGuardOutcome: primaryReason, templateFallbackRefusal: reason, ...extra });
      return { bytes: null, cleanedSha256: null, finding: held[0]!, findings: held };
    };
    const digest = hash(photo.rgba);
    // Same photo buffer and set as detect's analysis (nothing here writes `photo.rgba`), so it is reused, not rerun.
    const raw = await buildLocalMethodMarkEvidence(photo, marks, digest, found.precomputed);
    if (!raw?.mark) return refuse('no-mark-evidence');
    const validated = validateLocalMethodMarkEvidence(photo, digest, raw);
    if (!validated.ok) return refuse(validated.reason);
    if (validated.overlayText !== null) return refuse('overlay-text');
    if (raw.mark.touchesProduct !== false) return refuse('touches-product');
    const mark = validated.mark;
    if (!mark?.cleanedRgba) return refuse(!mark ? 'no-validated-mark' : mark.hasUnexplainedInk ? 'unexplained-ink'
      : !mark.onPlainBackground ? 'not-on-plain-background' : 'no-cleaned-rgba');
    const fallbackMask = markMask(photo, [learned.box]);
    const pixelCheck = verifyTemplateFallbackPixels(photo, mark, fallbackMask);
    if (!pixelCheck.ok) return refuse('template-fallback-product-contact', 'template-fallback-product-contact', { templateFallbackDetail: pixelCheck.detail });
    const cleaned = { width: photo.width, height: photo.height, rgba: mark.cleanedRgba };
    const residual = detect(cleaned, marks);
    if (residual.boxes.length || residual.overlay) return refuse('residual-after-clean', 'residual-after-clean', {
      maskedPixels: pixelCheck.changedPixels,
      residual: { ...residual.markEvidence, ...(residual.overlay ? { overlay: residual.overlay } : {}) },
    });
    const cleanedBytes = encodeRgba8Png({ width: cleaned.width, height: cleaned.height, data: cleaned.rgba });
    const cleanedSha256 = hash(cleanedBytes);
    tally.applied++;
    const finding: PrepareMarkFinding = {
      stage: 'mark', reason: 'vendor-mark-removed', blocking: false,
      evidence: { ...found.markEvidence, boxes: found.boxes, maskedPixels: pixelCheck.changedPixels,
        guardOutcome: 'template-fallback-applied', primaryGuardOutcome: primaryReason, cleanedSha256 },
    };
    return { bytes: cleanedBytes, cleanedSha256, finding, findings: [finding], grownMask: fallbackMask, toneInput: 'original' };
  }
  const cleaned = { width: photo.width, height: photo.height, rgba: outcome.cleanedRgba };
  const residual = detect(cleaned, marks);
  if (residual.boxes.length || residual.overlay) {
    const held = findings(found, {
      boxes: found.boxes, maskedPixels: outcome.maskedPixels, guardOutcome: 'residual-after-clean',
      residual: { ...residual.markEvidence, ...(residual.overlay ? { overlay: residual.overlay } : {}) },
    });
    return { bytes: null, cleanedSha256: null, finding: held[0]!, findings: held };
  }
  const cleanedBytes = encodeRgba8Png({ width: cleaned.width, height: cleaned.height, data: cleaned.rgba });
  const cleanedSha256 = hash(cleanedBytes);
  const finding: PrepareMarkFinding = {
    stage: 'mark', reason: 'vendor-mark-removed', blocking: false,
    evidence: { ...found.markEvidence, boxes: found.boxes, maskedPixels: outcome.maskedPixels, guardOutcome: 'applied', cleanedSha256 },
  };
  return { bytes: cleanedBytes, cleanedSha256, finding, findings: [finding], grownMask: outcome.grownMask };
}

/**
 * The worker side of cleanSource: CPU decode only. A source that needs the browser colour decoder is handed back,
 * because that decoder belongs to the coordinator's guard.
 */
export async function cleanSourceInWorker(job: CleanSourceJob): Promise<CleanSourceOutcome> {
  const decoded = decodeSource(job.bytes);
  if (!decoded.ok && needsBrowserDecode(decoded.reason)) return { needsBrowserDecode: true };
  const tally = emptyTally();
  const result = decoded.ok ? await cleanDecodedSource(decoded.source, job.marks, tally) : unavailable(decoded.reason);
  return { result, tally };
}

export interface PrepareMarkLearnStats {
  readonly cacheHit: boolean;
  readonly hashedFiles: number;
  readonly workersUsed: number;
  readonly workerDecoded: number;
  readonly browserFallback: number;
  readonly inlineFallback: number;
  readonly workerFallbackReason?: string;
}

/** Path-based source set for `markGuard.learn`: hashes once with bounded async I/O and decodes in worker threads. */
export interface PrepareMarkLearnPathSources {
  readonly paths: readonly string[];
  /** When set, each path is resolved and fenced inside `assetsRoot` via `assetPath`. */
  readonly assetsRoot?: string;
  /** Per-file byte limit (defaults to 128 MiB, matching `sourceFor`). */
  readonly maxSourceBytes?: number;
  /** Optional explicit worker-thread count (clamped to `[1, paths.length]`). */
  readonly workerCount?: number;
  /** Bounded async I/O concurrency for the single hash/validation pass (defaults to 16). */
  readonly ioConcurrency?: number;
  /** Forces in-process decode/downscale (reference path for parity checks and fallback testing). */
  readonly inline?: boolean;
  /** Optional diagnostics callback reporting cache/worker execution counts. */
  readonly onLearnStats?: (stats: PrepareMarkLearnStats) => void;
}

export type PrepareMarkLearnInput = AsyncIterable<Uint8Array> | PrepareMarkLearnPathSources;

const MARK_LEARN_MAX_WORKERS = 12;
// Each worker holds one decoded source raster (~96 MiB at 24 MP) plus runtime overhead, then transfers only the
// <=768 px downscaled BrandMarkRaster (<=2.36 MiB) back to the coordinator; 512 MiB/worker bounds peak RSS safely.
const MARK_LEARN_WORKER_MEMORY_BYTES = 512 * 1024 ** 2;
const MARK_LEARN_MEMORY_HEADROOM_BYTES = 512 * 1024 ** 2;
const DEFAULT_MARK_LEARN_IO_CONCURRENCY = 16;
const DEFAULT_MAX_SOURCE_BYTES = 128 * 1024 ** 2;
const HASH_CHUNK_BYTES = 4 * 1024 * 1024;
const ENVIRONMENT_ERROR_CODES = new Set(['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'EMFILE', 'ENFILE', 'EIO']);

/**
 * Worker-thread pool size for `markGuard.learn`: `min(12, cores - 1)` capped by available memory (`512 MiB/worker`
 * after `512 MiB` headroom) and `photoCount`.
 */
export function markLearnWorkerCount(
  photoCount: number,
  options: {
    readonly requested?: number;
    readonly cores?: number;
    readonly availableBytes?: number;
  } = {},
): number {
  if (photoCount <= 1) return Math.max(0, photoCount);
  if (options.requested !== undefined) {
    return Math.max(1, Math.min(photoCount, Math.floor(options.requested)));
  }
  const cores = Math.max(1, options.cores ?? availableParallelism());
  const cpuCap = Math.min(MARK_LEARN_MAX_WORKERS, Math.max(1, cores - 1));
  const available = options.availableBytes ?? process.availableMemory?.() ?? freemem();
  const usable = Math.max(0, available - MARK_LEARN_MEMORY_HEADROOM_BYTES);
  const memoryCap = Math.max(1, Math.floor(usable / MARK_LEARN_WORKER_MEMORY_BYTES));
  return Math.max(1, Math.min(photoCount, cpuCap, memoryCap));
}

function isPathSources(input: PrepareMarkLearnInput): input is PrepareMarkLearnPathSources {
  return typeof input === 'object' && input !== null && 'paths' in input && Array.isArray(input.paths);
}

function isHeldOutError(error: unknown): boolean {
  return error instanceof Error && /held-out/iu.test(error.message);
}

async function hashRegularFile(path: string, maxSourceBytes: number): Promise<string | null> {
  const handle = await open(path, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxSourceBytes) return null;
    const hasher = createHash('sha256');
    const chunk = Buffer.allocUnsafe(Math.min(HASH_CHUNK_BYTES, Math.max(1, info.size)));
    let total = 0;
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxSourceBytes) return null;
      hasher.update(chunk.subarray(0, bytesRead));
    }
    return hasher.digest('hex');
  } finally {
    await handle.close();
  }
}

async function readRegularSourceBytes(path: string, maxSourceBytes: number): Promise<Uint8Array | null> {
  const handle = await open(path, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxSourceBytes) return null;
    const bytes = await handle.readFile();
    return bytes.byteLength <= maxSourceBytes ? bytes : null;
  } finally {
    await handle.close();
  }
}

async function resolveMarkLearnPath(rawPath: string, assetsRoot: string | undefined): Promise<string> {
  refuseHeldOutPath(rawPath);
  return assetsRoot
    ? refuseHeldOutPath(await assetPath(assetsRoot, rawPath))
    : refuseHeldOutPath(resolve(rawPath));
}

const CATALOGUE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(CATALOGUE_DIR, '../..');
const SRC_ROOT = resolve(REPO_ROOT, 'src');
const DECODE_MODULE_PATH = resolve(REPO_ROOT, 'scripts/marketplaceBatch/decode.ts');
const BRAND_MARKS_MODULE_PATH = resolve(SRC_ROOT, 'lib/marketplace/brandMarks.ts');

let compiledLearnWorkerModules = null as Promise<ReadonlyMap<string, string>> | null;

// Pre-transforms the decode + downscale TS closure once on the main thread so every worker_threads slot loads from
// memory via registerHooks in ~100 ms while preserving exact file:// module URLs (for colour.wasm and turbo_decode.node).
function getLearnWorkerModules(): Promise<ReadonlyMap<string, string>> {
  if (!compiledLearnWorkerModules) {
    compiledLearnWorkerModules = (async () => {
      const compiled = new Map<string, string>();
      await esbuildBuild({
        entryPoints: [DECODE_MODULE_PATH, BRAND_MARKS_MODULE_PATH],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'node',
        outdir: 'out',
        packages: 'external',
        alias: { '@': SRC_ROOT },
        logLevel: 'silent',
        plugins: [{
          name: 'collect-mark-learn-ts',
          setup(builder) {
            builder.onLoad({ filter: /\.tsx?$/ }, async args => {
              const source = readFileSync(args.path, 'utf8');
              const loader = args.path.endsWith('.tsx') ? 'tsx' : 'ts';
              const out = await esbuildTransform(source, {
                loader, format: 'esm', sourcefile: args.path, target: 'node20',
              });
              compiled.set(pathToFileURL(args.path).href, out.code);
              return { contents: source, loader };
            });
          },
        }],
      });
      return compiled as ReadonlyMap<string, string>;
    })().catch(error => {
      compiledLearnWorkerModules = null;
      throw error;
    });
  }
  return compiledLearnWorkerModules;
}

const MARK_LEARN_WORKER_SOURCE = `
import { existsSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

const { srcRoot, compiled, decodePath, brandMarksPath } = workerData;
const ENV_CODES = new Set(['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'EMFILE', 'ENFILE', 'EIO']);

function tryResolveTs(basePath) {
  const candidates = [
    basePath + '.ts', basePath + '.tsx', basePath + '.mts', basePath + '.mjs', basePath + '.js',
    resolve(basePath, 'index.ts'),
  ];
  if (basePath.endsWith('.js')) candidates.unshift(basePath.slice(0, -3) + '.ts');
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) return pathToFileURL(candidate).href;
    } catch {}
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const hit = tryResolveTs(resolve(srcRoot, specifier.slice(2)));
      if (hit) return { url: hit, shortCircuit: true };
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
      const target = resolve(dirname(fileURLToPath(context.parentURL)), specifier);
      let isFile = false;
      try { isFile = existsSync(target) && statSync(target).isFile(); } catch {}
      if (!isFile) {
        const hit = tryResolveTs(target);
        if (hit) return { url: hit, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const code = compiled.get(url);
    if (code !== undefined) return { format: 'module', source: code, shortCircuit: true };
    return nextLoad(url, context);
  },
});

const [{ decodeSource }, { downscaleForBrandMarkLearning }] = await Promise.all([
  import(pathToFileURL(decodePath).href),
  import(pathToFileURL(brandMarksPath).href),
]);

function needsBrowserDecode(reason) {
  return /requires-browser|16-bit-unsupported/u.test(reason);
}

parentPort.on('message', async ({ id, path, maxSourceBytes }) => {
  try {
    if (/holdout|heldout/iu.test(path)) {
      parentPort.postMessage({ id, kind: 'heldout-error', message: 'Batch processing refuses held-out paths' });
      return;
    }
    let bytes = null;
    try {
      const handle = await open(path, 'r');
      try {
        const info = await handle.stat();
        if (info.isFile() && info.size <= maxSourceBytes) {
          const read = await handle.readFile();
          if (read.byteLength <= maxSourceBytes) bytes = read;
        }
      } finally {
        await handle.close();
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      if (ENV_CODES.has(code)) {
        parentPort.postMessage({ id, kind: 'env-error', code, message: error instanceof Error ? error.message : String(error) });
        return;
      }
      parentPort.postMessage({ id, kind: 'skip' });
      return;
    }
    if (!bytes) {
      parentPort.postMessage({ id, kind: 'skip' });
      return;
    }
    const decoded = decodeSource(bytes);
    if (!decoded.ok) {
      parentPort.postMessage({ id, kind: needsBrowserDecode(decoded.reason) ? 'needs-browser' : 'skip' });
      return;
    }
    const raster = downscaleForBrandMarkLearning(decoded.source);
    const owned = raster.rgba.buffer instanceof ArrayBuffer
      && raster.rgba.byteOffset === 0
      && raster.rgba.byteLength === raster.rgba.buffer.byteLength;
    const rgba = owned ? raster.rgba : raster.rgba.slice();
    parentPort.postMessage({ id, kind: 'raster', width: raster.width, height: raster.height, rgba }, [rgba.buffer]);
  } catch {
    parentPort.postMessage({ id, kind: 'fallback-inline' });
  }
});

parentPort.postMessage({ kind: 'ready' });
`;

type MarkLearnWorkerOutcome =
  | { readonly kind: 'raster'; readonly raster: BrandMarkRaster }
  | { readonly kind: 'needs-browser' }
  | { readonly kind: 'skip' }
  | { readonly kind: 'fallback-inline' }
  | { readonly kind: 'env-error'; readonly code: string; readonly message: string }
  | { readonly kind: 'heldout-error'; readonly message: string };

interface MarkLearnWorkerSlot {
  decode(path: string, maxSourceBytes: number): Promise<MarkLearnWorkerOutcome>;
  close(): Promise<void>;
}

/** Test hook: overrides how mark-learn worker slots are created (null restores real worker_threads). */
let learnWorkerFactoryOverride = null as ((count: number) => Promise<MarkLearnWorkerSlot[] | null>) | null;

/** For unit tests: inject a custom worker-slot factory (or null to restore the real worker_threads pool). */
export function setMarkLearnWorkerFactoryForTests(
  factory: ((count: number) => Promise<MarkLearnWorkerSlot[] | null>) | null,
): void {
  learnWorkerFactoryOverride = factory;
}

function startMarkLearnWorkerSlot(compiled: ReadonlyMap<string, string>): Promise<MarkLearnWorkerSlot> {
  return new Promise<MarkLearnWorkerSlot>((resolveSlot, rejectSlot) => {
    const worker = new Worker(MARK_LEARN_WORKER_SOURCE, {
      eval: true,
      execArgv: [],
      workerData: {
        srcRoot: SRC_ROOT,
        compiled,
        decodePath: DECODE_MODULE_PATH,
        brandMarksPath: BRAND_MARKS_MODULE_PATH,
      },
    });
    let ready = false;
    let broken = false;
    let nextId = 1;
    let pending = null as { readonly id: number; readonly resolve: (outcome: MarkLearnWorkerOutcome) => void } | null;

    const failAll = (error: unknown) => {
      broken = true;
      const inflight = pending;
      pending = null;
      if (inflight) inflight.resolve({ kind: 'fallback-inline' });
      if (!ready) rejectSlot(error instanceof Error ? error : new Error(message(error)));
    };

    const slot: MarkLearnWorkerSlot = {
      decode(path, maxSourceBytes) {
        if (broken) return Promise.resolve({ kind: 'fallback-inline' });
        const id = nextId++;
        return new Promise<MarkLearnWorkerOutcome>(resolveOutcome => {
          pending = { id, resolve: resolveOutcome };
          try {
            worker.postMessage({ id, path, maxSourceBytes });
          } catch {
            broken = true;
            pending = null;
            resolveOutcome({ kind: 'fallback-inline' });
          }
        });
      },
      async close() {
        broken = true;
        const inflight = pending;
        pending = null;
        if (inflight) inflight.resolve({ kind: 'fallback-inline' });
        await worker.terminate().catch(() => undefined);
      },
    };

    worker.on('message', (reply: Record<string, unknown>) => {
      if (reply.kind === 'ready') {
        if (!ready) { ready = true; resolveSlot(slot); }
        return;
      }
      const inflight = pending;
      if (!inflight || reply.id !== inflight.id) return;
      pending = null;
      if (reply.kind === 'raster' && typeof reply.width === 'number' && typeof reply.height === 'number'
        && reply.rgba instanceof Uint8Array) {
        inflight.resolve({ kind: 'raster', raster: { width: reply.width, height: reply.height, rgba: reply.rgba } });
      } else if (reply.kind === 'needs-browser') {
        inflight.resolve({ kind: 'needs-browser' });
      } else if (reply.kind === 'skip') {
        inflight.resolve({ kind: 'skip' });
      } else if (reply.kind === 'env-error') {
        inflight.resolve({ kind: 'env-error', code: String(reply.code ?? ''), message: String(reply.message ?? 'Environment error') });
      } else if (reply.kind === 'heldout-error') {
        inflight.resolve({ kind: 'heldout-error', message: String(reply.message ?? 'Batch processing refuses held-out paths') });
      } else {
        inflight.resolve({ kind: 'fallback-inline' });
      }
    });
    worker.once('error', error => failAll(error));
    worker.once('exit', code => failAll(new Error(`Mark-learn worker exited (${code})`)));
  });
}

async function createMarkLearnWorkerPool(
  count: number,
): Promise<{ readonly slots: MarkLearnWorkerSlot[] | null; readonly reason?: string }> {
  if (learnWorkerFactoryOverride) {
    const slots = await learnWorkerFactoryOverride(count);
    return slots ? { slots } : { slots: null, reason: 'override-unavailable' };
  }
  if (typeof (nodeModule as { registerHooks?: unknown }).registerHooks !== 'function') {
    return { slots: null, reason: 'registerHooks-unavailable' };
  }
  let compiled: ReadonlyMap<string, string>;
  try {
    compiled = await getLearnWorkerModules();
  } catch (error) {
    return { slots: null, reason: 'compile-failed: ' + message(error) };
  }
  const settled = await Promise.allSettled(Array.from({ length: count }, () => startMarkLearnWorkerSlot(compiled)));
  const slots = settled
    .filter((entry): entry is PromiseFulfilledResult<MarkLearnWorkerSlot> => entry.status === 'fulfilled')
    .map(entry => entry.value);
  if (slots.length === 0) {
    const firstRejected = settled.find((entry): entry is PromiseRejectedResult => entry.status === 'rejected');
    return { slots: null, reason: 'workers-failed: ' + (firstRejected ? message(firstRejected.reason) : 'unknown') };
  }
  return { slots };
}

function rethrowWorkerEnvironmentError(code: string, text: string): never {
  const error = new Error(text) as NodeJS.ErrnoException;
  if (ENVIRONMENT_ERROR_CODES.has(code)) error.code = code;
  throw error;
}

export function createPrepareMarkGuard(photoCount: number, cache?: PrepareMarkGuardCache) {
  const learner = photoCount >= 3 ? createBrandMarkLearner({ maxEdge: null }) : null;
  let decoder: ReturnType<typeof startBrowserColorDecoder> | undefined;
  let marks: BrandMarkSet | null = null;
  // Set when the learned set is keyed by its sources, so per-photo answers can be cached against it.
  let setKey: string | null = null;
  const tally = emptyTally();
  const addTally = (delta: PrepareMarkFallbackTally) => {
    tally.reached += delta.reached;
    tally.applied += delta.applied;
    for (const [reason, count] of Object.entries(delta.refusals)) tally.refusals[reason] = (tally.refusals[reason] ?? 0) + count;
  };
  // In-process cleans share one fallback decoder; no two photos may use it simultaneously.
  let local: Promise<unknown> = Promise.resolve();
  async function decode(bytes: Uint8Array) {
    const direct = decodeSource(bytes);
    if (direct.ok || !needsBrowserDecode(direct.reason)) return direct;
    return decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder());
  }
  async function learnInlinePath(path: string, maxSourceBytes: number): Promise<void> {
    let bytes = null as Uint8Array | null;
    try {
      bytes = await readRegularSourceBytes(path, maxSourceBytes);
    } catch (error) {
      if (isHeldOutError(error) || environmentError(error)) throw error;
      return;
    }
    if (!bytes) return;
    const result = await decode(bytes);
    if (result.ok) learner!.add(downscaleForBrandMarkLearning(result.source));
  }
  const cleanInProcess = (bytes: Uint8Array): Promise<CleanSourceResult> => {
    const next = local.then(async () => {
      const result = await decode(bytes);
      return result.ok ? cleanDecodedSource(result.source, marks, tally) : unavailable(result.reason);
    });
    local = next.catch(() => undefined);
    return next;
  };
  return {
    stats() { return { reached: tally.reached, applied: tally.applied, refusals: { ...tally.refusals } }; },
    /**
     * Learns the set's corner marks. Accepts either a streaming `AsyncIterable<Uint8Array>` or a path-based
     * `PrepareMarkLearnPathSources` descriptor (which checks the set cache first, hashes once with bounded async I/O,
     * and decodes + downscales across a `worker_threads` pool while delivering rasters to `learner.add` in planned order).
     */
    async learn(loadSources: PrepareMarkLearnInput, sourceSha256s?: readonly string[]) {
      if (!learner) return;
      if (!isPathSources(loadSources)) {
        const key = cache && sourceSha256s ? hash(PREPARE_MARK_GUARD_CACHE_REVISION + '\n' + [...sourceSha256s].sort().join('\n')) : null;
        const saved = key ? await cache!.read(`set-${key}.json`).catch(() => null) : null;
        const restored = saved ? deserializeBrandMarkSet(saved) : null;
        if (restored) { marks = restored; setKey = key; return; }
        for await (const bytes of loadSources) {
          const result = await decode(bytes);
          if (result.ok) learner.add(downscaleForBrandMarkLearning(result.source));
        }
        marks = learner.finish();
        if (key) { await cache!.write(`set-${key}.json`, serializeBrandMarkSet(marks)); setKey = key; }
        return;
      }

      const maxSourceBytes = loadSources.maxSourceBytes ?? DEFAULT_MAX_SOURCE_BYTES;
      const ioConcurrency = Math.max(1, loadSources.ioConcurrency ?? DEFAULT_MARK_LEARN_IO_CONCURRENCY);
      for (const rawPath of loadSources.paths) refuseHeldOutPath(rawPath);

      // When the caller already supplied source hashes, check the set cache before touching disk at all.
      let key = cache && sourceSha256s
        ? hash(PREPARE_MARK_GUARD_CACHE_REVISION + '\n' + [...sourceSha256s].sort().join('\n'))
        : null;
      if (key) {
        const saved = await cache!.read(`set-${key}.json`).catch(() => null);
        const restored = saved ? deserializeBrandMarkSet(saved) : null;
        if (restored) {
          marks = restored;
          setKey = key;
          loadSources.onLearnStats?.({
            cacheHit: true, hashedFiles: 0, workersUsed: 0, workerDecoded: 0, browserFallback: 0, inlineFallback: 0,
          });
          return;
        }
      }

      // Single bounded async I/O pass: resolve/fence paths and, when caching without precomputed hashes, stream-hash once.
      const canonicalAssetsRoot = loadSources.assetsRoot
        ? refuseHeldOutPath(await realpath(refuseHeldOutPath(loadSources.assetsRoot)))
        : undefined;
      const needHash = Boolean(cache && !sourceSha256s);
      let hashedFiles = 0;
      const entries = await superviseBatch(
        loadSources.paths,
        Math.min(ioConcurrency, Math.max(1, loadSources.paths.length)),
        async rawPath => {
          try {
            const resolved = await resolveMarkLearnPath(rawPath, canonicalAssetsRoot);
            if (needHash) {
              const sha256 = await hashRegularFile(resolved, maxSourceBytes);
              if (sha256 === null) return null;
              hashedFiles++;
              return { path: resolved, sha256 };
            }
            const info = await stat(resolved);
            if (!info.isFile() || info.size > maxSourceBytes) return null;
            return { path: resolved, sha256: null as string | null };
          } catch (error) {
            if (isHeldOutError(error) || environmentError(error)) throw error;
            return null;
          }
        },
      );

      const validPaths: string[] = [];
      const computedShas: string[] = [];
      for (const entry of entries) {
        if (!entry) continue;
        validPaths.push(entry.path);
        if (entry.sha256 !== null) computedShas.push(entry.sha256);
      }

      if (needHash) {
        key = hash(PREPARE_MARK_GUARD_CACHE_REVISION + '\n' + [...computedShas].sort().join('\n'));
        const saved = await cache!.read(`set-${key}.json`).catch(() => null);
        const restored = saved ? deserializeBrandMarkSet(saved) : null;
        if (restored) {
          marks = restored;
          setKey = key;
          loadSources.onLearnStats?.({
            cacheHit: true, hashedFiles, workersUsed: 0, workerDecoded: 0, browserFallback: 0, inlineFallback: 0,
          });
          return;
        }
      }

      let workersUsed = 0;
      let workerDecoded = 0;
      let browserFallback = 0;
      let inlineFallback = 0;
      const desiredWorkers = loadSources.inline
        ? 1
        : markLearnWorkerCount(validPaths.length, { requested: loadSources.workerCount });
      const createdPool = desiredWorkers > 1 ? await createMarkLearnWorkerPool(desiredWorkers) : { slots: null };
      const pool = createdPool.slots;
      const workerFallbackReason = desiredWorkers > 1 && !pool ? createdPool.reason : undefined;

      if (pool && pool.length > 0) {
        workersUsed = pool.length;
        try {
          await runOrderedMethodBatch(
            validPaths,
            pool,
            (path, slot) => slot.decode(path, maxSourceBytes),
            async (outcome, path) => {
              if (outcome.kind === 'raster') {
                workerDecoded++;
                learner.add(outcome.raster);
              } else if (outcome.kind === 'needs-browser') {
                browserFallback++;
                await learnInlinePath(path, maxSourceBytes);
              } else if (outcome.kind === 'fallback-inline') {
                inlineFallback++;
                await learnInlinePath(path, maxSourceBytes);
              } else if (outcome.kind === 'heldout-error') {
                throw new Error(outcome.message);
              } else if (outcome.kind === 'env-error') {
                rethrowWorkerEnvironmentError(outcome.code, outcome.message);
              }
            },
          );
        } finally {
          await Promise.allSettled(pool.map(slot => slot.close()));
        }
      } else {
        for (const path of validPaths) {
          inlineFallback++;
          await learnInlinePath(path, maxSourceBytes);
        }
      }

      marks = learner.finish();
      if (key) { await cache!.write(`set-${key}.json`, serializeBrandMarkSet(marks)); setKey = key; }
      loadSources.onLearnStats?.({
        cacheHit: false, hashedFiles, workersUsed, workerDecoded, browserFallback, inlineFallback,
        ...(workerFallbackReason ? { workerFallbackReason } : {}),
      });
    },
    async inspect(bytes: Uint8Array): Promise<PrepareMarkFinding[]> {
      const result = await decode(bytes);
      if (!result.ok) return [{ stage: 'qc', reason: 'source-mark-check-unavailable', blocking: true, evidence: result.reason }];
      return findings(detect(result.source, marks));
    },
    /**
     * See cleanDecodedSource. With `offload`, the clean runs there (a slot's worker process) and only falls back to
     * this process, serialized behind the shared decoder, when the worker cannot answer or needs the browser decoder.
     */
    async cleanSource(bytes: Uint8Array, offload?: CleanSourceOffload): Promise<CleanSourceResult> {
      const name = setKey && cache ? `source-${hash(setKey + '\n' + hash(bytes))}.json` : null;
      if (name && await cache!.read(name).catch(() => null) === NOTHING_TO_CLEAN_RECORD) return NOTHING_TO_CLEAN;
      const answer = await cleanSourceUncached(bytes, offload);
      // Only "nothing to clean" is kept. A held or cleaned source is checked again from the restored set, so a resume
      // after a fix can still clean it, and a cleaned source never needs its pixels stored.
      if (name && answer.bytes === null && !answer.finding && !answer.findings.length) await cache!.write(name, NOTHING_TO_CLEAN_RECORD);
      return answer;
    },
    async close() {
      await decoder?.then(value => value.close(), () => undefined);
    },
  };
  async function cleanSourceUncached(bytes: Uint8Array, offload?: CleanSourceOffload): Promise<CleanSourceResult> {
    if (offload) {
      const outcome = await offload({ bytes, marks });
      if (outcome && 'result' in outcome) {
        addTally(outcome.tally);
        return outcome.result;
      }
    }
    return cleanInProcess(bytes);
  }
}
