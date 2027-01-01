import { fork } from 'node:child_process';
import { availableParallelism, freemem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { INTERNAL_METHOD_ERROR, type LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';
import { buildLocalMethodMarkEvidence, downscaleForBrandMarkLearning, type BrandMarkRaster, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { downsampleCapabilitySetTile, openMethodCapabilitySessions } from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { LocalMethodCandidate, LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import { validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { MethodRunAnswers, StandsSmaller } from '@/lib/automation/generalImage/methodRunAnswers';
import { lookFill, type SmallPhotoFraming } from '@/lib/automation/generalImage/methodSmallPhoto';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import type { CataloguePlacedMarkMeasurement } from '@/lib/automation/generalImage/catalogueSetSummary';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeLocalMethodOutputs } from '@/lib/automation/generalImage/methodOutputs';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { openNodeCapabilitySandbox } from './capabilityNodeSandbox';
import { loadPngWasmEncoder, PngWasmEncodeError, wasmLocalMethodPngEncoders } from './pngWasmEncoder';
import {
  decodeSourceSrgbCached, decodedSourceCacheForkEnv, openCatalogueSubjectSupport, prepareCatalogueMethod, reportMethodExecutionError,
  type CatalogueSubjectSupport,
} from './localMethod';
import { assertMethodSubjectAdmission, methodSubjectAdmission, MethodSubjectAdmissionError, type MethodSubjectAdmission } from './methodSubjectAdmission';
import { startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { openLocalObjectModel, type LocalModelName } from '../marketplaceBatch/localObjectModel';
import { workerProgram } from '../batchBuild/built';
import { OWN_PROCESS_GROUP, SHARED_OBJECT_MODEL_UNAVAILABLE, type SharedObjectModelPort } from './sharedObjectModel';
import { measureCaptionPhoto, type CaptionPhoto, type CaptionPhotoMeasure } from './methodRecurringCaptions';
import { METHOD_SAM_PHOTO_BUDGET_MS, type MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import type { MethodSamRequest, MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import type { ReleasePersonReader, ReleasePersonReading } from './releasePersonCheck';

interface MethodWorkContext {
  readonly catalogueRelease?: boolean;
  readonly method: unknown;
  readonly captionMethod?: unknown;
  readonly roleProgram?: RoleProgram;
  readonly captureProgram?: boolean;
  readonly parameters: LocalMethodParameters;
  readonly baseline?: number;
  readonly allowSmaller?: boolean;
  readonly answers?: MethodRunAnswers;
  readonly standSmaller?: boolean;
  readonly matteDirectory?: string;
  readonly markSet?: BrandMarkSet;
  readonly capabilitySetSummaries?: Readonly<Record<string, Uint8Array>>;
}
export interface MethodPhoto {
  readonly bytes: Uint8Array;
  readonly subjectOverride?: string;
}
export interface MethodWork extends MethodWorkContext, MethodPhoto {}

export interface CatalogueLogoReceipt {
  readonly status: 'kept-unsafe' | 'kept-no-mark' | 'kept-not-native' | 'retry-held';
  readonly refusal: string;
  /** What the refused look saw where it could not take a logo off. */
  readonly logoSeen?: string;
  readonly removalCornerResidual?: number;
  readonly scale?: number;
  readonly sameCornerAndInset?: boolean;
  readonly inkMismatches?: number;
}

async function catalogueLogoReceipt(candidate: LocalMethodCandidate, markSet: BrandMarkSet | undefined,
  refusal: string): Promise<CatalogueLogoReceipt> {
  const { source, logo, preview } = candidate;
  const digest = await sha256Bytes(source.rgba);
  const evidence = await buildLocalMethodMarkEvidence(source, markSet, digest);
  const validated = validateLocalMethodMarkEvidence(source, digest, evidence);
  const mark = validated.ok ? validated.mark : null;
  if (!mark) return { status: 'kept-no-mark', refusal };
  const scale = logo ? logo.width / mark.box.width : 0;
  const expectedX = mark.corner.endsWith('right') ? candidate.width - source.width + mark.box.x : mark.box.x;
  const expectedY = mark.corner.startsWith('bottom') ? candidate.height - source.height + mark.box.y : mark.box.y;
  const sameCornerAndInset = !!logo && logo.box.x === expectedX && logo.box.y === expectedY;
  let inkMismatches = 0;
  for (let y = 0; y < mark.box.height; y++) for (let x = 0; x < mark.box.width; x++) {
    if (!mark.ink[y * mark.box.width + x]) continue;
    const sx = mark.box.x + x, sy = mark.box.y + y;
    const dx = expectedX + x, dy = expectedY + y;
    if (dx < 0 || dy < 0 || dx >= preview.width || dy >= preview.height) { inkMismatches++; continue; }
    const before = (sy * source.width + sx) * 4, after = (dy * preview.width + dx) * 4;
    if ([0, 1, 2, 3].some(c => source.rgba[before + c] !== preview.rgba[after + c])) inkMismatches++;
  }
  const native = !!logo && scale === 1 && logo.height === mark.box.height && sameCornerAndInset && inkMismatches === 0;
  return { status: native ? 'kept-unsafe' : 'kept-not-native', refusal, scale, sameCornerAndInset, inkMismatches };
}

/**
 * The Method save's PNG encoder on the CLI: `GIMPSHOP_PNG_ENCODER=js` keeps the JS encoders (the browser's bytes);
 * anything else uses the pinned wasm encoder when it loads. Decoded pixels are identical either way; only the PNG
 * bytes (and so the output sha256) differ.
 */
async function encodeMethodOutputs(...args: Parameters<typeof encodeLocalMethodOutputs>) {
  const encoder = process.env.GIMPSHOP_PNG_ENCODER === 'js' ? null : loadPngWasmEncoder();
  if (!encoder) return encodeLocalMethodOutputs(...args);
  try {
    return await encodeLocalMethodOutputs(args[0], args[1], args[2], wasmLocalMethodPngEncoders(encoder));
  } catch (error) {
    if (!(error instanceof PngWasmEncodeError)) throw error;
    if (!wasmEncodeFailureLogged) console.error(`${error.message}; saving this photo with the JS PNG encoder`);
    wasmEncodeFailureLogged = true;
    return encodeLocalMethodOutputs(...args);
  }
}
let wasmEncodeFailureLogged = false;

const rounded = (value: number) => Math.round(value * 10_000) / 10_000;
const percent = (share: number) => Math.round(share * 100);

/** A small photo that a run without a person finished. It is never a pass: the picture waits for somebody to take it. */
function standsSmaller(work: MethodWork, kind: SmallPhotoFraming | undefined, scale: number, fills: number): StandsSmaller | undefined {
  const look = parseStoredGeneralImageMethodDefinition(work.method);
  if (!work.standSmaller || !kind || look?.schema !== 'general-image-method-v6') return undefined;
  const others = lookFill(look, work.parameters) ?? 1;
  return { why: percent(fills) < percent(others) ? 'stands-smaller' : 'enlarged', scale: rounded(scale), fills: rounded(fills), others: rounded(others),
    ...(look.artifact.whenTooSmall === 'keep-size' ? { othersVary: true as const } : {}) };
}

async function executeMethodWorkInner(work: MethodWork, colorDecoder?: () => Promise<BrowserColorDecoder>,
  subjectSupport?: () => Promise<CatalogueSubjectSupport>,
  capabilitySessions?: () => Promise<ReadonlyMap<string, LocalMethodCapabilitySessionHandle> | undefined>,
  logoRetry?: { readonly refusal: string; readonly logoSeen?: string; readonly removalCornerResidual?: number }) {
  const { matteDirectory: _matteDirectory, ...input } = work;
  const subject = subjectSupport ? await subjectSupport() : undefined;
  const sessions = capabilitySessions ? await capabilitySessions() : undefined;
  let capturedProgram = null as { program: LayerProgram; placement?: CataloguePlacedMarkMeasurement } | null;
  const result = await prepareCatalogueMethod({
    ...input,
    colorDecoder,
    ...(logoRetry ? { releaseRetryOfRemoveLook: true } : {}),
    ...(work.captureProgram ? { onProgramRendered: (program: LayerProgram, placement?: CataloguePlacedMarkMeasurement) => { capturedProgram = { program, placement }; } } : {}),
    ...(subject ? { subject } : {}),
    ...(sessions ? { capabilitySessions: sessions } : {}),
  });
  const candidate = result.status === 'checks-passed' ? result.candidate : 'draft' in result ? result.draft : undefined;
  const catalogueLogo: CatalogueLogoReceipt | undefined = logoRetry
    ? { ...logoRetry, ...(candidate && result.status === 'checks-passed'
      ? await catalogueLogoReceipt(candidate, work.markSet, logoRetry.refusal) : { status: 'retry-held' as const }) }
    : undefined;
  const heldLogo = catalogueLogo?.status === 'kept-not-native';
  const { framingFallback } = result;
  const box = candidate?.transform.placedBox;
  const fill = candidate && box ? Math.max((box.right - box.left) / candidate.width, (box.bottom - box.top) / candidate.height) : undefined;
  const smaller = result.status === 'checks-passed' && candidate && fill !== undefined
    ? standsSmaller(work, framingFallback?.kind, candidate.transform.scale, fill) : undefined;
  const receipt = { ...result.receipt, ...(catalogueLogo ? { catalogueLogo } : {}),
    ...(smaller ? { failures: [smaller.why] } : {}), ...(heldLogo ? { failures: ['logo-kept-not-native'] } : {}) };
  const method = framingFallback?.method ?? work.method as Parameters<typeof encodeLocalMethodOutputs>[1];
  const keptOwnSize = !!candidate && 'derived' in result.receipt && result.receipt.derived?.marginAdjusted === true;
  const outputFill = keptOwnSize || framingFallback?.kind === 'keep-size' || framingFallback?.kind === 'limited-enlargement' ? fill : undefined;
  return { status: heldLogo || smaller ? 'needs-check' as const : result.status, receipt,
    ...(result.holdReason ? { holdReason: result.holdReason } : {}),
    outputs: candidate && 'methodDigest' in receipt ? await encodeMethodOutputs(candidate, method, receipt) : [],
    ...(work.captureProgram && candidate && capturedProgram ? { captured: { ...capturedProgram, source: candidate.source, subjectMask: candidate.mask,
      raster: { width: candidate.preview.width, height: candidate.preview.height, data: candidate.preview.rgba },
      scale: candidate.transform.scale } } : {}),
    ...(framingFallback && candidate ? { fallback: framingFallback.kind, outputWidth: candidate.width, outputHeight: candidate.height } : {}),
    ...(outputFill !== undefined ? { outputFill } : {}),
    ...(work.answers?.smallPhotos && framingFallback && candidate && fill !== undefined
      ? { smallPhoto: { scale: rounded(candidate.transform.scale), margin: rounded((1 - fill) / 2) } } : {}),
    ...(smaller ? { standsSmaller: smaller } : {}),
    ...(keptOwnSize ? { keptOwnSize: true as const } : {}) };
}
export async function executeMethodWork(work: MethodWork, colorDecoder?: () => Promise<BrowserColorDecoder>,
  subjectSupport?: () => Promise<CatalogueSubjectSupport>,
  capabilitySessions?: () => Promise<ReadonlyMap<string, LocalMethodCapabilitySessionHandle> | undefined>) {
  let result = await executeMethodWorkInner(work, colorDecoder, subjectSupport, capabilitySessions);
  const requested = parseStoredGeneralImageMethodDefinition(work.method);
  const releaseEnabled = work.catalogueRelease && requested?.schema === 'general-image-method-v6'
    && requested.artifact.logos?.policy === 'remove';
  let effectiveWork = work;
  if (work.captionMethod && result.status === 'needs-check' && result.receipt.failures.length === 1
    && result.receipt.failures[0] === 'margin-text') {
    const { captionMethod, roleProgram: _roleProgram, ...original } = work;
    // Recompile the caption Look so the exported editable method and its pixel operations agree.
    const retry = await executeMethodWorkInner({ ...original, method: captionMethod }, colorDecoder, subjectSupport, capabilitySessions);
    const leftOut = 'derived' in retry.receipt && !!retry.receipt.derived?.marginTextLeftOut;
    if (retry.status === 'checks-passed' && leftOut) return retry;
    // Once the caption Look clears the margin text, its own hold is the photo's real reason. Returning the first
    // pass would report margin-text and hide it (for example a source needing more enlargement than the Look allows).
    if (retry.status === 'needs-check' && retry.receipt.failures.length > 0 && !retry.receipt.failures.includes('margin-text') && (!retry.standsSmaller || leftOut)) {
      effectiveWork = { ...original, method: captionMethod };
      result = retry;
    }
  }
  const method = parseStoredGeneralImageMethodDefinition(effectiveWork.method);
  const refusal = result.receipt.failures.length === 1 ? result.receipt.failures[0]! : '';
  if (releaseEnabled && result.status === 'needs-check' && LOGO_RELEASE_REFUSALS.has(refusal)
    && method?.schema === 'general-image-method-v6' && method.artifact.logos?.policy === 'remove') {
    // What reaches the product stays in the picture when the ground goes, so keeping it would release half a badge.
    const logoSeen = 'logoSeen' in result.receipt ? result.receipt.logoSeen : undefined;
    if (logoSeen === 'across-the-product' || logoSeen === 'unsure') return result;
    // Recompile from original bytes; a failed removal or caption attempt is never an input image.
    const { roleProgram: _roleProgram, ...original } = effectiveWork;
    return executeMethodWorkInner({ ...original, method: { ...method,
      artifact: { ...method.artifact, logos: { policy: 'keep' } } } }, colorDecoder, subjectSupport, capabilitySessions,
    { refusal, ...(logoSeen ? { logoSeen } : {}), ...('logoRemoval' in result.receipt && result.receipt.logoRemoval
      ? { removalCornerResidual: result.receipt.logoRemoval.cornerResidual } : {}) });
  }
  return result;
}
const LOGO_RELEASE_REFUSALS = new Set(['mark-overlap', 'mark-not-on-plain-background', 'logo-uncertain', 'logo-residual']);
export type MethodWorkResult = Awaited<ReturnType<typeof executeMethodWork>>;

export interface MethodSetPhoto {
  readonly bytes: Uint8Array;
  readonly brandMarks: boolean;
  readonly capabilityTiles: boolean;
}
export interface PreparedMethodSetPhoto {
  readonly markRaster?: BrandMarkRaster;
  readonly tile?: Uint8Array;
}

export async function prepareMethodSetPhoto(
  photo: MethodSetPhoto,
  colorDecoder: () => Promise<BrowserColorDecoder>,
): Promise<PreparedMethodSetPhoto | null> {
  const decoded = await decodeSourceSrgbCached(photo.bytes, colorDecoder).catch(() => null);
  if (!decoded?.ok) return null;
  const { width, height, rgba } = decoded.source;
  return {
    ...(photo.brandMarks ? { markRaster: downscaleForBrandMarkLearning({ width, height, rgba }) } : {}),
    ...(photo.capabilityTiles ? { tile: downsampleCapabilitySetTile(width, height, rgba) } : {}),
  };
}

const GIB = 1024 ** 3;
const MAX_JOBS = 32;
/**
 * What one worker holds apart from the photo in flight: the vite-node runtime and module graph, its decoder, and
 * the optional local model session.
 */
const WORKER_BASE_BYTES = 1.5 * GIB;
/**
 * Working memory per source pixel for the one photo a worker holds: the decoded RGBA8 source and its cleaned copies
 * (12), two linear-light float rasters for the source and the framed result (32), the RGBA8 preview (4), masks and
 * distance fields (8), and the encoded PNG and project archive being verified (8).
 */
const WORKER_BYTES_PER_PIXEL = 64;
/** A worker is never budgeted below the base plus an 8-megapixel photo, so tiny sources cannot oversubscribe memory. */
const WORKER_MIN_BYTES = 2 * GIB;
/** The estimate reaches this at about 58 megapixels, just under the decoder's 64-megapixel ceiling. */
const WORKER_MAX_BYTES = 5 * GIB;

/**
 * The one SAM 3.1 child a run shares across its workers, set aside once from free memory. Measured 2026-12-10 with
 * `top` footprint (MPS memory included, which RSS misses) on 12 synthetic textured 1000x1000 photos that all needed
 * SAM 3.1: the shared child peaked at 6.68 GiB at 4 and at 8 jobs. Rounded up to a quarter GiB.
 */
export const SHARED_SAM_RESERVE_BYTES = 6.75 * GIB;
/**
 * The most workers a default count gives a run that shares one SAM 3.1 child. Measured on the same 12 photos: main
 * (a child per worker) 134 s at 4 jobs; shared 148 s at 4 jobs and 165 s at 8, because the one child answers one
 * request at a time. Four is the fastest shared count measured. An explicit job count is not capped; a run with more
 * workers than this starts a further shared child per group of this many (`shareMethodSegmenters`).
 */
export const SHARED_SAM_MAX_WORKERS = 4;

/** Memory to set aside for one worker; an unknown largest source takes the most. */
export function methodWorkerMemoryEstimate(largestSourcePixels?: number) {
  if (largestSourcePixels === undefined || !Number.isFinite(largestSourcePixels) || largestSourcePixels <= 0) return WORKER_MAX_BYTES;
  return Math.min(WORKER_MAX_BYTES, Math.max(WORKER_MIN_BYTES, WORKER_BASE_BYTES + largestSourcePixels * WORKER_BYTES_PER_PIXEL));
}

/**
 * An explicit request is the person's decision and is returned as given. Otherwise the count fits the cores and the
 * memory left after 1 GiB of headroom and any shared reserve (the run's one SAM 3.1 child), at one estimate per worker
 * for the largest source in the set.
 */
export function methodWorkerCount(
  requested: number | undefined,
  available = process.availableMemory?.() ?? freemem(),
  cores = availableParallelism(),
  largestSourcePixels?: number,
  reserve = 0,
) {
  if (requested !== undefined) {
    if (!Number.isSafeInteger(requested) || requested < 1 || requested > MAX_JOBS) throw new Error('Jobs must be an integer from 1 to 32.');
    return requested;
  }
  return Math.max(1, Math.min(MAX_JOBS, cores, Math.floor((available - GIB - reserve) / methodWorkerMemoryEstimate(largestSourcePixels))));
}

interface WorkerContext {
  readonly run: MethodWorkContext;
  readonly subjectAdmission: MethodSubjectAdmission;
  /** The parent answers this worker's SAM 3.1 requests from the run's one child; the worker starts none of its own. */
  readonly sharedSegmenter?: boolean;
  /** The parent runs this worker's object- and person-model inputs on its group's shared child; the worker compiles none. */
  readonly sharedObjectModel?: boolean;
}
type Request =
  | { readonly type: 'prepare'; readonly photo: MethodSetPhoto }
  | { readonly type: 'caption'; readonly photo: CaptionPhoto }
  | { readonly type: 'execute'; readonly photo: MethodPhoto; readonly context?: WorkerContext }
  /** The release's person check of one original, on the models this worker already uses. */
  | ({ readonly type: 'person'; readonly input: string; readonly method: unknown; readonly source: string } & Pick<WorkerContext, 'sharedSegmenter' | 'sharedObjectModel'>);
type Reply =
  | { readonly type: 'prepared'; readonly photo: PreparedMethodSetPhoto | null }
  | { readonly type: 'captioned'; readonly photo: CaptionPhotoMeasure }
  | { readonly type: 'executed'; readonly result: MethodWorkResult }
  | { readonly type: 'person'; readonly reading: ReleasePersonReading }
  | { readonly type: 'admission-error'; readonly changes: readonly string[] }
  | { readonly type: 'error'; readonly reason: string };
/**
 * Every message names its kind and an id. A photo request and its reply share one id; a SAM 3.1 exchange the worker
 * starts while it executes that photo has ids of its own, so the two never answer each other.
 */
type ToWorker =
  | { readonly kind: 'request'; readonly id: number; readonly request: Request }
  | { readonly kind: 'segmented'; readonly id: number; readonly response: MethodSamResponse }
  | { readonly kind: 'segment-failed'; readonly id: number; readonly reason: string }
  | { readonly kind: 'object-ran'; readonly id: number; readonly output: Float32Array }
  | { readonly kind: 'object-failed'; readonly id: number; readonly reason: string };
type FromWorker =
  | { readonly kind: 'reply'; readonly id: number; readonly reply: Reply }
  | { readonly kind: 'object'; readonly id: number; readonly model: LocalModelName; readonly input: Float32Array }
  | { readonly kind: 'segment'; readonly id: number; readonly request: MethodSamRequest }
  | { readonly kind: 'segment-cancel'; readonly id: number };

/** How many shared SAM 3.1 requests run at once. The runner answers one at a time and refuses a second. */
const SHARED_SEGMENTER_CONCURRENCY = 1;
/**
 * How long the child is kept for the photo it has just answered. A photo asks SAM 3.1 several times in a row (each
 * excluded noun, then the product), and the child keeps one encoded photo: if another worker's photo ran in between,
 * every request would encode again. The worker's next request follows its answer within milliseconds of IPC and
 * mask decoding.
 */
const SHARED_SEGMENTER_PHOTO_HOLD_MS = 250;
/**
 * One SAM 3.1 port for every worker of a run: requests reach the port one at a time, first in first out by photo. A
 * request for the photo the child has just answered goes first, and the child waits briefly for it, so one photo's
 * requests run together. An aborted request leaves the queue (or is cancelled in the runner, which drains the stale
 * answer itself).
 *
 * The port times each job's SAM budget (`timesBudget`): the clock starts when the job's first request reaches the
 * child, so time spent queued behind other workers' photos is not counted, and the job's later requests run against
 * what is left of it. A job is one photo's execution: the `job` the caller names (the parent names one per photo
 * request it sends a worker), else the caller's signal, which methodLocalSam shares across one photo's requests. It is
 * never the photo's bytes, so two jobs on byte-identical photos each keep their own budget.
 */
export function shareMethodSegmenter(port: MethodSamPort, holdMs = SHARED_SEGMENTER_PHOTO_HOLD_MS,
  budgetMs = METHOD_SAM_PHOTO_BUDGET_MS): SharedMethodSamPort {
  let active = 0;
  const budgets = new Map<object, AbortSignal>();
  const budgetFor = (job: object) => {
    let budget = budgets.get(job);
    if (!budget) {
      budgets.set(job, budget = AbortSignal.timeout(budgetMs));
      budget.addEventListener('abort', () => { if (budgets.get(job) === budget) budgets.delete(job); }, { once: true });
    }
    return budget;
  };
  let lastPhoto: string | null = null;
  let hold: NodeJS.Timeout | null = null;
  const waiting: { readonly photo: string; readonly go: () => void }[] = [];
  const next = () => {
    const index = waiting.findIndex(entry => entry.photo === lastPhoto);
    const entry = waiting.splice(index >= 0 ? index : 0, 1)[0];
    if (entry) entry.go(); else active--;
  };
  const release = () => {
    if (waiting.some(entry => entry.photo === lastPhoto) || holdMs <= 0) { next(); return; }
    hold = setTimeout(() => { hold = null; next(); }, holdMs);
  };
  return {
    timesBudget: true,
    async segment(request, signal, job: object = signal) {
      if (signal.aborted) throw new Error('sam31-cancelled');
      const photo = `${request.source.sha256}:${request.source.width}x${request.source.height}`;
      if (hold && photo === lastPhoto) { clearTimeout(hold); hold = null; }
      else if (active < SHARED_SEGMENTER_CONCURRENCY) active++;
      else {
        await new Promise<void>((resolve, reject) => {
          const entry = { photo, go: () => { signal.removeEventListener('abort', drop); resolve(); } };
          const drop = () => { waiting.splice(waiting.indexOf(entry), 1); reject(new Error('sam31-cancelled')); };
          waiting.push(entry);
          signal.addEventListener('abort', drop, { once: true });
        });
      }
      lastPhoto = photo;
      try {
        const budget = budgetFor(job);
        if (budget.aborted) throw new Error('sam31-cancelled');
        return await port.segment(request, AbortSignal.any([signal, budget]));
      } finally { release(); }
    },
  };
}

/** A shared SAM 3.1 port; `job` names the photo execution whose budget a request spends (`shareMethodSegmenter`). */
export interface SharedMethodSamPort extends MethodSamPort {
  segment(request: MethodSamRequest, signal: AbortSignal, job?: object): Promise<MethodSamResponse>;
}

/**
 * The SAM 3.1 ports for a run's workers. One child is shared by at most `perChild` workers, so a photo never queues
 * behind more photos than the default count measured, and an explicit job count is not capped. Workers past the first group share a
 * further child each, opened with `open` on their first request and closed by `close`.
 */
export function shareMethodSegmenters(first: MethodSamPort,
  open: () => Promise<{ readonly support: { readonly segmenter?: MethodSamPort }; close(): Promise<void> }>,
  perChild = SHARED_SAM_MAX_WORKERS) {
  const ports: SharedMethodSamPort[] = [];
  const opened: Promise<{ readonly support: { readonly segmenter?: MethodSamPort }; close(): Promise<void> }>[] = [];
  const later = (): MethodSamPort => {
    let support: (typeof opened)[number] | undefined;
    return {
      async segment(request, signal) {
        if (!support) opened.push(support = open());
        const port = (await support).support.segmenter;
        if (!port) throw new Error('sam31-unavailable');
        return port.segment(request, signal);
      },
    };
  };
  return {
    forWorker(index: number): SharedMethodSamPort {
      const group = Math.floor(index / Math.max(1, perChild));
      return ports[group] ??= shareMethodSegmenter(group === 0 ? first : later());
    },
    async close() { await Promise.allSettled(opened.map(support => support.then(done => done.close()))); },
  };
}

/** The parent's end of one worker process; tests substitute an in-process pair. */
export interface MethodWorkerChild {
  readonly connected: boolean;
  readonly pid?: number;
  send(message: ToWorker, callback: (error: Error | null) => void): unknown;
  disconnect(): void;
  on(event: 'message', listener: (message: FromWorker) => void): unknown;
  once(event: 'exit' | 'disconnect', listener: () => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
}
export interface MethodWorkerOptions {
  /** The run's shared SAM 3.1 port; without it each worker starts its own child when a photo needs one. */
  readonly segmenter?: SharedMethodSamPort;
  /** The run's shared object model for this worker's group; without it the worker compiles its own when needed. */
  readonly objectModel?: SharedObjectModelPort;
  readonly fork?: () => MethodWorkerChild;
}

function forkMethodWorker(): MethodWorkerChild {
  const [program, ...args] = workerProgram(fileURLToPath(import.meta.url));
  return fork(program,
    [...args, '--method-worker'], { ...OWN_PROCESS_GROUP, serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [],
      // Workers share the parent's decoded-source cache, so a photo decoded in one pass is read back in the next.
      env: { ...process.env, ...decodedSourceCacheForkEnv() } }) as MethodWorkerChild;
}

function launchMethodWorker(options: MethodWorkerOptions) {
  const child = (options.fork ?? forkMethodWorker)();
  let gone = false;
  let nextId = 0;
  /**
   * The photo request in flight, as the shared port's budget key: a worker runs one photo at a time, so its SAM 3.1
   * requests belong to the latest photo request sent. A fresh object per request, never the photo's bytes.
   */
  let job: object = {};
  const pending = new Map<number, { resolve(reply: Reply): void; reject(error: Error): void }>();
  /** This worker's SAM 3.1 requests still queued or running in the parent; dropped when the worker goes. */
  const segments = new Map<number, AbortController>();
  const send = (message: ToWorker) => {
    if (!gone && child.connected) child.send(message, cause => { if (cause) leave(cause); });
  };
  const leave = (cause: Error) => {
    if (gone) return;
    gone = true;
    for (const controller of segments.values()) controller.abort();
    segments.clear();
    for (const waiter of pending.values()) waiter.reject(cause);
    pending.clear();
  };
  const exited = new Promise<void>(resolve => {
    // Explicitly disconnecting this IPC-only child can leave Node without a close event.
    child.once('exit', () => { leave(new Error('method-worker-exited')); resolve(); });
    if (child.pid === undefined) child.once('error', () => resolve());
  });
  child.once('disconnect', () => leave(new Error('method-worker-exited')));
  child.once('error', cause => leave(cause));
  child.on('message', message => {
    if (message.kind === 'reply') {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      waiter?.resolve(message.reply);
      return;
    }
    if (message.kind === 'segment-cancel') {
      const controller = segments.get(message.id);
      segments.delete(message.id);
      controller?.abort();
      return;
    }
    if (message.kind === 'object') {
      const { id, model, input } = message;
      if (gone) return;
      if (!options.objectModel) { send({ kind: 'object-failed', id, reason: SHARED_OBJECT_MODEL_UNAVAILABLE }); return; }
      void options.objectModel.run(model, input).then(
        output => send({ kind: 'object-ran', id, output }),
        (error: unknown) => send({ kind: 'object-failed', id, reason: error instanceof Error ? error.message : SHARED_OBJECT_MODEL_UNAVAILABLE }),
      );
      return;
    }
    const { id, request } = message;
    const segmenter = options.segmenter;
    if (gone || segments.has(id)) return;
    if (!segmenter) { send({ kind: 'segment-failed', id, reason: 'sam31-unavailable' }); return; }
    const controller = new AbortController();
    segments.set(id, controller);
    void segmenter.segment(request, controller.signal, job).then(
      response => ({ kind: 'segmented', id, response }) as const,
      (error: unknown) => ({ kind: 'segment-failed', id, reason: error instanceof Error ? error.message : 'sam31-failed' }) as const,
    ).then(answer => {
      // An answer is only ever sent back to the worker that asked, and never once it has gone or cancelled.
      if (segments.get(id) !== controller || controller.signal.aborted) return;
      segments.delete(id);
      send(answer);
    });
  });
  return {
    get connected() { return !gone && child.connected; },
    request(request: Request): Promise<Reply> {
      return new Promise((resolve, reject) => {
        if (gone) { reject(new Error('method-worker-exited')); return; }
        const id = ++nextId;
        job = {};
        pending.set(id, { resolve, reject });
        child.send({ kind: 'request', id, request }, cause => { if (cause) leave(cause); });
      });
    },
    async close() { if (child.connected) child.disconnect(); await exited; },
  };
}

export function createMethodWorker(options: MethodWorkerOptions = {}) {
  let child: ReturnType<typeof launchMethodWorker> | undefined;
  let configured = false;
  const sharing = { ...(options.segmenter ? { sharedSegmenter: true } : {}), ...(options.objectModel ? { sharedObjectModel: true } : {}) };
  const request = async (makeRequest: () => Request) => {
    if (!child?.connected) {
      await child?.close();
      child = launchMethodWorker(options);
      configured = false;
    }
    const reply = await child.request(makeRequest());
    if (reply.type === 'admission-error') throw new MethodSubjectAdmissionError(reply.changes);
    if (reply.type === 'error') throw new Error(reply.reason);
    return reply;
  };
  return {
    async prepare(photo: MethodSetPhoto) {
      const reply = await request(() => ({ type: 'prepare', photo }));
      if (reply.type !== 'prepared') throw new Error('Unexpected method worker reply.');
      return reply.photo;
    },
    async caption(photo: CaptionPhoto) {
      const reply = await request(() => ({ type: 'caption', photo }));
      if (reply.type !== 'captioned') throw new Error('Unexpected method worker reply.');
      return reply.photo;
    },
    async execute(photo: MethodPhoto, context: WorkerContext) {
      const shared = { ...context, ...sharing };
      const reply = await request(() => ({ type: 'execute', photo, ...(configured ? {} : { context: shared }) }));
      if (reply.type !== 'executed') throw new Error('Unexpected method worker reply.');
      configured = true;
      return reply.result;
    },
    async person(input: string, method: unknown, source: string) {
      const reply = await request(() => ({ type: 'person', input, method, source, ...sharing }));
      if (reply.type !== 'person') throw new Error('Unexpected method worker reply.');
      return reply.reading;
    },
    async close() { await child?.close(); },
  };
}

/** The worker's end of its parent; `process` in a real worker. */
export interface MethodWorkerParent {
  readonly connected: boolean;
  send?(message: FromWorker, callback: (error: Error | null) => void): unknown;
  disconnect?(): void;
  on(event: 'message', listener: (message: ToWorker) => void): unknown;
  once(event: 'disconnect', listener: () => void): unknown;
}

/** A SAM 3.1 port that asks the parent over IPC and waits for its answer. */
function parentSegmenter(send: (message: FromWorker) => void,
  waiting: Map<number, { resolve(response: MethodSamResponse): void; reject(error: Error): void }>): MethodSamPort {
  let nextId = 0;
  return {
    // The parent's shared port times each photo's budget, so the queue there does not spend it.
    timesBudget: true,
    segment(request, signal) {
      return new Promise((resolve, reject) => {
        if (signal.aborted) { reject(new Error('sam31-cancelled')); return; }
        const id = ++nextId;
        const cancel = () => { waiting.delete(id); send({ kind: 'segment-cancel', id }); reject(new Error('sam31-cancelled')); };
        signal.addEventListener('abort', cancel, { once: true });
        waiting.set(id, {
          resolve: response => { signal.removeEventListener('abort', cancel); resolve(response); },
          reject: error => { signal.removeEventListener('abort', cancel); reject(error); },
        });
        send({ kind: 'segment', id, request });
      });
    },
  };
}

/** A local-model runner that sends each preprocessed input to the parent's shared models and waits for the output. */
function parentObjectRunner(send: (message: FromWorker) => void,
  waiting: Map<number, { resolve(output: Float32Array): void; reject(error: Error): void }>) {
  let nextId = 0;
  return (model: LocalModelName, input: Float32Array) => new Promise<Float32Array>((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    send({ kind: 'object', id, model, input });
  });
}

/**
 * The worker side: answers photo requests and, when the run shares SAM 3.1 or the object model, asks the parent for
 * every segmentation or object-model inference.
 */
export function serveMethodWorker(parent: MethodWorkerParent, options: {
  readonly execute?: typeof executeMethodWork;
  readonly exit?: () => void;
} = {}) {
  const execute = options.execute ?? executeMethodWork;
  let decoder: Promise<BrowserColorDecoder> | undefined;
  const getDecoder = () => decoder ??= startBrowserColorDecoder();
  let context: WorkerContext | undefined;
  let subject: ReturnType<typeof openCatalogueSubjectSupport> | undefined;
  let people: Promise<ReleasePersonReader> | undefined;
  let capabilityHandles: ReturnType<typeof openMethodCapabilitySessions> | undefined;
  const segments = new Map<number, { resolve(response: MethodSamResponse): void; reject(error: Error): void }>();
  const objects = new Map<number, { resolve(output: Float32Array): void; reject(error: Error): void }>();
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    for (const waiter of segments.values()) waiter.reject(new Error('sam31-closed'));
    segments.clear();
    for (const waiter of objects.values()) waiter.reject(new Error(SHARED_OBJECT_MODEL_UNAVAILABLE));
    objects.clear();
    await Promise.allSettled([
      people?.then(reader => reader.close()),
      capabilityHandles?.then(handles => handles.close()),
      subject?.then(opened => opened.close()),
      decoder?.then(opened => opened.close()),
    ]);
    (options.exit ?? (() => process.exit()))();
  };
  parent.once('disconnect', () => { void close(); });
  const send = (message: FromWorker) => {
    if (parent.connected) parent.send?.(message, error => {
      if (error && parent.connected) parent.disconnect?.();
    });
  };
  const segmenter = parentSegmenter(send, segments);
  const runModel = parentObjectRunner(send, objects);

  const openSubject = (run: Pick<MethodWorkContext, 'method' | 'matteDirectory'>, sharedSegmenter: boolean, sharedObjectModel: boolean | undefined) =>
    subject ??= openCatalogueSubjectSupport({ method: run.method,
      ...(run.matteDirectory ? { matteDirectory: run.matteDirectory } : {}), ...(sharedSegmenter ? { segmenter } : {}) }).then(opened => {
      // The support's own models are lazy and never compiled here: both run on the parent's shared child.
      if (!sharedObjectModel || !opened.support.objectModel) return opened;
      const objectModel = openLocalObjectModel({ runModel });
      return { support: { ...opened.support, objectModel }, close: async () => { objectModel.close(); await opened.close(); } };
    });

  async function respond(request: Request): Promise<Reply> {
    if (request.type === 'prepare') {
      return { type: 'prepared', photo: await prepareMethodSetPhoto(request.photo, getDecoder) };
    }
    if (request.type === 'caption') {
      return { type: 'captioned', photo: await measureCaptionPhoto(request.photo, getDecoder) };
    }
    if (request.type === 'person') {
      const { input, method, source, sharedSegmenter, sharedObjectModel } = request;
      const reader = await (people ??= import('./releasePersonCheck').then(({ openReleasePersonReader }) => openReleasePersonReader(input, method, undefined, {
        // Closed with the worker: Method's photos use the same ones.
        support: async () => (await openSubject({ method }, Boolean(sharedSegmenter), sharedObjectModel)).support,
        decoder: getDecoder, ...(sharedObjectModel ? { runModel } : {}),
      })));
      return { type: 'person', reading: await reader.read(source) };
    }
    context ??= request.context;
    if (!context) throw new Error('Method worker context is missing.');
    const { run, subjectAdmission, sharedSegmenter, sharedObjectModel } = context;
    const result = await execute({ ...run, ...request.photo }, getDecoder,
      async () => {
        // A shared run asks the parent only when the parent admitted SAM 3.1, so the two admissions stay equal.
        const { support } = await openSubject(run, Boolean(sharedSegmenter && subjectAdmission.sam31.enabled), sharedObjectModel);
        assertMethodSubjectAdmission(subjectAdmission, methodSubjectAdmission(support));
        return support;
      },
      async () => {
        if (!capabilityHandles) {
          const parsed = parseStoredGeneralImageMethodDefinition(run.method);
          const bindings = parsed?.schema === 'general-image-method-v6' ? (parsed.artifact.capabilities ?? []) : [];
          if (bindings.length === 0) return undefined;
          capabilityHandles = openMethodCapabilitySessions(bindings, {
            openSandbox: def => openNodeCapabilitySandbox(def),
            precomputedSummaries: run.capabilitySetSummaries,
          });
        }
        return (await capabilityHandles).sessions;
      });
    return { type: 'executed', result };
  }

  parent.on('message', message => {
    if (message.kind === 'segmented' || message.kind === 'segment-failed') {
      const waiter = segments.get(message.id);
      segments.delete(message.id);
      if (message.kind === 'segmented') waiter?.resolve(message.response);
      else waiter?.reject(new Error(message.reason));
      return;
    }
    if (message.kind === 'object-ran' || message.kind === 'object-failed') {
      const waiter = objects.get(message.id);
      objects.delete(message.id);
      if (message.kind === 'object-ran') waiter?.resolve(message.output);
      else waiter?.reject(new Error(message.reason));
      return;
    }
    const { id, request } = message;
    void respond(request).then(reply => send({ kind: 'reply', id, reply }), (error: unknown) => {
      if (error instanceof MethodSubjectAdmissionError) {
        send({ kind: 'reply', id, reply: { type: 'admission-error', changes: error.changes } });
      } else {
        reportMethodExecutionError(error);
        send({ kind: 'reply', id, reply: { type: 'error', reason: INTERNAL_METHOD_ERROR } });
      }
    });
  });
  return { close };
}

if (process.argv.includes('--method-worker')) {
  const served = serveMethodWorker(process as MethodWorkerParent);
  process.once('SIGTERM', () => { void served.close(); });
  process.once('SIGINT', () => { void served.close(); });
}
