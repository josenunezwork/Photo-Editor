// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
// 1. Job Input — settings, halos, selection coverage and the payload of one run.
// 2. Rows and Bands — how a photo is cut for several workers, and how large the pool may be.
// 3. Answers and Pending Jobs — what a worker may answer and what waits for it.
// 4. The Host — noise measuring, band runs, idle workers, cancel and failure.
// Search for "── N." to jump. Readers that parse this file as text: none.

import { PHOTO_MEND_METHOD, photoMendHalo } from '@/lib/photoBlurShape';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import type { SelectionEditCoverage } from './coverage';
import { enforceLockedTransparency } from './lockedTransparency';
import type { WholeLayerFilterCoverage } from './wholeLayerFilterSelection';
import {
  BM3D_BAND_HALO_PX,
  isGrainyNoiseParam,
  isJpegRepairParamActive,
  jpegPlanNeedsOrigin,
  JPEG_REPAIR_HALO_PX,
  NEWER_KERNELS,
  NOISE_GUIDED_METHODS,
  PHOTO_NOISE_METHOD,
  workerKindForFilterMethod,
  type WholeLayerFilterWorkerKind,
} from './wholeLayerFilterWorkerProtocol';
import type {
  WholeLayerFilterBandRequest,
  WholeLayerFilterBandSuccess,
  WholeLayerFilterJobIdentity,
  WholeLayerFilterMeasureNoiseRequest,
  WholeLayerFilterMeasureNoiseSuccess,
  WholeLayerFilterNoOpReason,
  WholeLayerFilterResampleBandRequest,
  WholeLayerFilterRunRequest,
  WholeLayerFilterWorkerCoverage,
  WholeLayerFilterWorkerResponse,
} from './wholeLayerFilterWorkerProtocol';

// ── 1. Job Input ─────────────────────────────────────────────────────────────────────────────────

/**
 * The main thread's half of the whole-layer CPU filter boundary (GR1 Lane H).
 *
 * ── WHY CANCELLATION IS `terminate()`, NOT A MESSAGE ──────────────────────────────────────────
 *
 * A whole-layer kernel is a single synchronous loop, budgeted at roughly 2e8 iterations. While it
 * runs, the worker's event loop is occupied: a `postMessage({kind:'cancel'})` would be *delivered*
 * immediately and *read* only after the work it was supposed to interrupt had already completed.
 * The only cancellation a browser actually offers against an occupied worker is destroying the
 * thread. So `cancel()` terminates, and the next job constructs a fresh Worker.
 *
 * ── WHY EVERY JOB CARRIES A GENERATION ────────────────────────────────────────────────────────
 *
 * `terminate()` is synchronous about the thread but not about the message queue: a reply posted
 * microseconds before termination can still be sitting in the host's task queue. Every cancel
 * bumps `#generation`, and a reply whose echoed identity does not match the *currently pending*
 * job — same generation, same request id, same document, layer and revision — is dropped without
 * a word. That is also what defeats the A→B→A document switch: the revived job's identity carries
 * the generation it was admitted under, which the cancel on the way out of A already invalidated.
 *
 * ── WHAT THIS CLASS DOES NOT DO ───────────────────────────────────────────────────────────────
 *
 * It does not decide whether a result may be published. It validates *shape* — identity echo,
 * dimensions, byte length — and hands the caller bytes. Whether the document, layer, compositor,
 * bridge, authority and GL health still permit an upload is re-established by the caller
 * immediately before the transaction, against live object identities this class never holds.
 *
 * There is deliberately **no main-thread fallback kernel**. Shipping one would mean shipping the
 * 22 CPU filters twice — Vite builds workers in a separate Rollup pass that shares no chunk with
 * the main graph — which measured at +13.80 kB gzip against 1.12 kB of non-Agent on-demand
 * headroom. A browser without `Worker` gets an honest refusal, not a frozen tab.
 */

export interface WholeLayerFilterWorkerRunInput {
  readonly identity: WholeLayerFilterJobIdentity;
  readonly method: string;
  readonly params: Readonly<Record<string, boolean | number | string>>;
  readonly width: number;
  readonly height: number;
  /** A dedicated copy. Its buffer may be transferred and detached when this returns. */
  readonly pixels: Uint8ClampedArray;
  /** The part of the layer to change; absent or `whole` for all of it. */
  readonly coverage?: WholeLayerFilterCoverage;
  /** Lock Transparent Pixels: preserve every pixel's alpha byte and leave alpha-0 pixels untouched. */
  readonly preserveAlpha?: boolean;
  /** Optional post-filter bilinear downsample target for multi-band worker runs (e.g. native-grid JPEG preview). */
  readonly resampleTo?: Readonly<{ readonly width: number; readonly height: number }>;
}

export type WholeLayerFilterWorkerOutcome =
  | {
    readonly kind: 'ok';
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
    readonly noOpReason?: WholeLayerFilterNoOpReason;
  }
  | { readonly kind: 'cancelled'; readonly reason: string }
  | { readonly kind: 'failed'; readonly reason: string };

/** The one place a worker is constructed, injected so tests never touch a real thread. */
export type WholeLayerFilterWorkerFactory = (kind?: WholeLayerFilterWorkerKind) => Worker;

export interface WholeLayerFilterWorkerHostOptions {
  /** Override detected hardware concurrency (primarily for deterministic tests). */
  readonly hardwareConcurrency?: number;
  /** Most workers a job in bands may take (default `WHOLE_LAYER_BAND_MAX_WORKERS`). */
  readonly maxBandWorkers?: number;
  /** Minimum pixel count above which strictly local filters split into haloed row bands. */
  readonly minBandPixels?: number;
  /** Milliseconds an idle primary worker stays warm before retiring (default `WHOLE_LAYER_WORKER_IDLE_MS`). */
  readonly idleTimeoutMs?: number;
}

/** Pixel threshold above which strictly local filters dispatch across haloed row-band workers. */
export const WHOLE_LAYER_BAND_MIN_PIXELS = 500_000;
/** Hard cap on the row-band worker pool size. */
export const WHOLE_LAYER_BAND_MAX_WORKERS = 8;
/** Milliseconds the primary filter worker remains warm after a job settles before retiring. */
export const WHOLE_LAYER_WORKER_IDLE_MS = 15_000;
/** Smallest working edge matching `wholeLayerFilterRun.ts`. */
const MIN_WORKING_EDGE = 16;

export interface LocalBandFilterSpec {
  readonly workingEdge?: number;
  readonly halo: (params: Readonly<Record<string, boolean | number | string>>) => number;
  /** When > 1, each band's `srcRowStart` rounds down to a multiple of this (8 for JPEG's 8×8 grid). */
  readonly rowAlign?: number;
  /** Optional higher worker cap for compute-heavy full-size filters when the caller did not set one. */
  readonly maxWorkers?: number;
}

function finiteNumberParam(
  params: Readonly<Record<string, boolean | number | string>>,
  name: string,
  fallback: number,
): number {
  const value = params[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function matchWindowHalo(params: Readonly<Record<string, boolean | number | string>>): number {
  const patchRadius = Math.max(1, Math.floor(finiteNumberParam(params, 'patchRadius', 2)));
  const searchRadius = Math.max(1, Math.floor(finiteNumberParam(params, 'searchRadius', 5)));
  return patchRadius + searchRadius;
}

/**
 * The worker's name for the kernel this request should run. A saved recipe carries `savedKernel` (see `savedDefaults`
 * in `wholeLayerFilterParams.ts`) and keeps the kernel it was saved with.
 */
function workerMethod(input: WholeLayerFilterWorkerRunInput): string {
  const newer = input.params.savedKernel === undefined && input.pixels.byteLength === input.width * input.height * 4;
  return (newer ? NEWER_KERNELS[input.method] : undefined) ?? input.method;
}

function isValidCoverageForSize(
  coverage: SelectionEditCoverage,
  width: number,
  height: number,
): boolean {
  const { rect, bytes } = coverage;
  if (!Number.isInteger(rect.x) || !Number.isInteger(rect.y)
    || !Number.isInteger(rect.w) || !Number.isInteger(rect.h)) return false;
  if (rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0) return false;
  if (rect.x + rect.w > width || rect.y + rect.h > height) return false;
  return bytes === null || bytes.byteLength === rect.w * rect.h;
}

/** Copies mask bytes so transferring to a worker never detaches a caller-reused coverage mask. */
function serializeCoverage(coverage: SelectionEditCoverage): WholeLayerFilterWorkerCoverage {
  return {
    rect: { x: coverage.rect.x, y: coverage.rect.y, w: coverage.rect.w, h: coverage.rect.h },
    bytes: coverage.bytes ? (coverage.bytes.slice().buffer as ArrayBuffer) : null,
  };
}

/** Clips full-layer selection coverage to a band's output row span (`[rowStart, rowStart + rowCount)`). */
function sliceCoverageForBand(
  coverage: SelectionEditCoverage,
  rowStart: number,
  rowCount: number,
): WholeLayerFilterWorkerCoverage | null {
  const { rect, bytes } = coverage;
  const y0 = Math.max(rowStart, rect.y);
  const y1 = Math.min(rowStart + rowCount, rect.y + rect.h);
  if (y1 <= y0) return null;
  const h = y1 - y0;
  let slicedBytes: ArrayBuffer | null = null;
  if (bytes) {
    const start = (y0 - rect.y) * rect.w;
    const end = start + h * rect.w;
    slicedBytes = bytes.slice(start, end).buffer as ArrayBuffer;
  }
  return {
    rect: { x: rect.x, y: y0 - rowStart, w: rect.w, h },
    bytes: slicedBytes,
  };
}

function buildSingleRunPayload(
  identity: WholeLayerFilterJobIdentity,
  method: string,
  params: Readonly<Record<string, boolean | number | string>>,
  width: number,
  height: number,
  pixels: ArrayBuffer,
  coverage: SelectionEditCoverage | null,
  preserveAlpha?: boolean,
): { readonly payload: WholeLayerFilterRunRequest; readonly transfer: Transferable[] } {
  const transfer: Transferable[] = [pixels];
  const lock = preserveAlpha ? { preserveAlpha: true } : {};
  if (!coverage) {
    return {
      payload: { kind: 'run', identity, method, params, width, height, pixels, ...lock },
      transfer,
    };
  }
  const workerCoverage = serializeCoverage(coverage);
  if (workerCoverage.bytes) transfer.push(workerCoverage.bytes);
  return {
    payload: { kind: 'run', identity, method, params, width, height, pixels, coverage: workerCoverage, ...lock },
    transfer,
  };
}

/**
 * Closed allowlist of strictly local whole-layer filters whose output at row `y` depends only on
 * input rows `[y - halo, y + halo]` (after optional `workingEdge` downsampling).
 *
 * Global-statistics filters (`retinexImage`, `superpixelMosaic`, `tvDenoise`, `anisotropicSmooth`,
 * `equalizeImage`, `adaptiveEqualize`, `dehazeImage`, `cannyEdges`, etc.) are deliberately excluded and
 * always run on the single primary worker.
 */
export const LOCAL_BAND_FILTERS: Readonly<Record<string, LocalBandFilterSpec>> = Object.freeze({
  surfaceBlur: {
    workingEdge: 1600,
    halo: (params) => Math.max(1, Math.floor(finiteNumberParam(params, 'radius', 4))),
  },
  oilPaintImage: {
    workingEdge: 1200,
    halo: (params) => {
      const radius = Math.max(2, Math.floor(finiteNumberParam(params, 'radius', 6)));
      const tensorRadius = Math.max(1, Math.floor(finiteNumberParam(params, 'tensorRadius', 2)));
      return Math.max(radius, tensorRadius + 1);
    },
  },
  denoiseImage: {
    workingEdge: 1024,
    halo: matchWindowHalo,
  },
  [PHOTO_NOISE_METHOD]: {
    // Color is cleaned in two passes (photoDenoise.ts), the second from the first one's rows;
    // when JPEG block repair runs in series before it, their support radii add on the 8×8 grid.
    halo: (params) => {
      const jpegActive = isJpegRepairParamActive(params.jpegRepair);
      if (params.jpegOnly === 1 || params.jpegOnly === true) {
        return jpegActive ? JPEG_REPAIR_HALO_PX : 0;
      }
      const denoiseHalo = Math.max(
        2 * matchWindowHalo(params),
        isGrainyNoiseParam(params.noise) ? BM3D_BAND_HALO_PX : 0,
      );
      return jpegActive ? denoiseHalo + JPEG_REPAIR_HALO_PX : denoiseHalo;
    },
    rowAlign: 8,
    maxWorkers: 16,
  },
  // BM3D aligns its 2-px vertical reference grid to even local rows, so bands must start on even rows.
  [PHOTO_MEND_METHOD]: { halo: photoMendHalo, rowAlign: 2 },
  inkSketch: {
    halo: (params) => {
      const sigma = Math.max(0.3, finiteNumberParam(params, 'sigma', 1.2));
      const k = Math.max(1.0001, finiteNumberParam(params, 'k', 1.6));
      return Math.max(1, Math.ceil(sigma * k * 3));
    },
  },
  medianDenoise: {
    halo: (params) => Math.max(1, Math.floor(finiteNumberParam(params, 'radius', 1))),
  },
  generateNormalMap: {
    halo: () => 1,
  },
});

// ── 2. Rows and Bands ────────────────────────────────────────────────────────────────────────────

/** Pool size: `min(most, hardwareConcurrency - 2)`, clamped to at least 1. */
export function resolveBandPoolSize(hardwareConcurrency?: number, most = WHOLE_LAYER_BAND_MAX_WORKERS): number {
  const detected = hardwareConcurrency
    ?? (typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : 0);
  if (!Number.isFinite(detected)) return 1;
  return Math.max(1, Math.min(most, Math.floor(detected) - 2));
}

export interface RowBandSlice {
  readonly bandIndex: number;
  readonly rowStart: number;
  readonly rowCount: number;
  readonly srcRowStart: number;
  readonly srcRowCount: number;
  readonly trimTop: number;
}

export function planFilterBands(height: number, bandCount: number, halo: number, rowAlign = 1): RowBandSlice[] {
  const align = Math.max(1, Math.floor(rowAlign));
  const bands: RowBandSlice[] = [];
  const base = Math.floor(height / bandCount);
  const rem = height % bandCount;
  let y0 = 0;
  for (let i = 0; i < bandCount; i += 1) {
    const rowCount = base + (i < rem ? 1 : 0);
    const y1 = y0 + rowCount;
    const rawStart = Math.max(0, y0 - halo);
    const srcRowStart = align > 1 ? Math.floor(rawStart / align) * align : rawStart;
    const srcRowEnd = Math.min(height, y1 + halo);
    bands.push({
      bandIndex: i,
      rowStart: y0,
      rowCount,
      srcRowStart,
      srcRowCount: srcRowEnd - srcRowStart,
      trimTop: y0 - srcRowStart,
    });
    y0 = y1;
  }
  return bands;
}

export interface ResampleBandSlice {
  readonly bandIndex: number;
  readonly dstRowStart: number;
  readonly dstRowCount: number;
  readonly srcRowStart: number;
  readonly srcRowCount: number;
}

export function planResampleBands(
  srcHeight: number,
  dstHeight: number,
  bandCount: number,
): ResampleBandSlice[] {
  const count = Math.min(bandCount, dstHeight);
  const bands: ResampleBandSlice[] = [];
  const scaleY = srcHeight / dstHeight;
  const base = Math.floor(dstHeight / count);
  const rem = dstHeight % count;
  let y0 = 0;
  for (let i = 0; i < count; i += 1) {
    const dstRowCount = base + (i < rem ? 1 : 0);
    const yLast = y0 + dstRowCount - 1;
    const syFirst = Math.min(srcHeight - 1, Math.max(0, (y0 + 0.5) * scaleY - 0.5));
    const syLast = Math.min(srcHeight - 1, Math.max(0, (yLast + 0.5) * scaleY - 0.5));
    const srcRowStart = Math.floor(syFirst);
    const srcRowEnd = Math.min(srcHeight - 1, Math.floor(syLast) + 1) + 1;
    bands.push({
      bandIndex: i,
      dstRowStart: y0,
      dstRowCount,
      srcRowStart,
      srcRowCount: srcRowEnd - srcRowStart,
    });
    y0 += dstRowCount;
  }
  return bands;
}

function computeWorkingDimensions(
  width: number,
  height: number,
  workingEdge: number | undefined,
): { readonly workWidth: number; readonly workHeight: number; readonly resampled: boolean } {
  if (workingEdge === undefined) {
    return { workWidth: width, workHeight: height, resampled: false };
  }
  const longEdge = Math.max(width, height);
  const cap = Math.max(MIN_WORKING_EDGE, Math.floor(workingEdge));
  if (longEdge <= cap) {
    return { workWidth: width, workHeight: height, resampled: false };
  }
  const scale = cap / longEdge;
  return {
    workWidth: Math.max(1, Math.round(width * scale)),
    workHeight: Math.max(1, Math.round(height * scale)),
    resampled: true,
  };
}

function sliceRowBand(
  source: Uint8ClampedArray,
  width: number,
  srcRowStart: number,
  srcRowCount: number,
): ArrayBuffer {
  const rowBytes = width * 4;
  const startByte = srcRowStart * rowBytes;
  const endByte = startByte + srcRowCount * rowBytes;
  return source.slice(startByte, endByte).buffer as ArrayBuffer;
}

const FAILURE_REASONS: Readonly<Record<string, string>> = Object.freeze({
  'unknown-operation': PIXEL_EDIT_FAILURE_COPY.failed,
  'bad-request': PIXEL_EDIT_FAILURE_COPY.failed,
  'kernel-threw': PIXEL_EDIT_FAILURE_COPY.failed,
  'bad-output': PIXEL_EDIT_FAILURE_COPY.failed,
});

// ── 3. Answers and Pending Jobs ──────────────────────────────────────────────────────────────────

function identityMatches(
  expected: WholeLayerFilterJobIdentity,
  actual: WholeLayerFilterJobIdentity,
): boolean {
  return actual.requestId === expected.requestId
    && actual.generation === expected.generation
    && actual.documentId === expected.documentId
    && actual.layerId === expected.layerId
    && actual.revision === expected.revision;
}

function isWorkerResponse(value: unknown): value is WholeLayerFilterWorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WholeLayerFilterWorkerResponse>;
  const identity = candidate.identity as Partial<WholeLayerFilterJobIdentity> | undefined;
  if (typeof identity !== 'object' || identity === null) return false;
  if (typeof identity.requestId !== 'number' || typeof identity.generation !== 'number') return false;
  if (typeof identity.documentId !== 'string' || typeof identity.layerId !== 'string') return false;
  if (typeof identity.revision !== 'number') return false;
  if (candidate.kind === 'failed') return typeof candidate.reason === 'string';
  if (candidate.kind === 'noise-ok') {
    const noiseOk = candidate as Partial<WholeLayerFilterMeasureNoiseSuccess>;
    return typeof noiseOk.noise === 'string'
      && (noiseOk.jpegRepair === undefined || typeof noiseOk.jpegRepair === 'string')
      && noiseOk.pixels instanceof ArrayBuffer;
  }
  if (candidate.kind === 'band-ok') {
    const band = candidate as Partial<WholeLayerFilterBandSuccess>;
    return Number.isInteger(band.stage) && (band.stage ?? -1) >= 0
      && Number.isInteger(band.bandIndex) && (band.bandIndex ?? -1) >= 0
      && Number.isInteger(band.width) && Number.isInteger(band.height)
      && band.pixels instanceof ArrayBuffer;
  }
  if (candidate.kind !== 'ok') return false;
  const ok = candidate as Partial<Extract<WholeLayerFilterWorkerResponse, { kind: 'ok' }>>;
  return Number.isInteger(ok.width)
    && Number.isInteger(ok.height)
    && ok.pixels instanceof ArrayBuffer
    && (ok.noOpReason === undefined || ok.noOpReason === 'no-haze' || ok.noOpReason === 'zero-strength');
}

interface PendingSingleJob {
  readonly kind: 'single';
  readonly identity: WholeLayerFilterJobIdentity;
  readonly width: number;
  readonly height: number;
  readonly settle: (outcome: WholeLayerFilterWorkerOutcome) => void;
  readonly detach: () => void;
  settled: boolean;
}

interface ExpectedBandSlot {
  readonly dstRowStart: number;
  readonly dstRowCount: number;
}

interface BandStageState {
  readonly stage: number;
  readonly expectedWidth: number;
  readonly slots: readonly ExpectedBandSlot[];
  readonly received: Uint8Array;
  remaining: number;
  readonly destination: Uint8ClampedArray;
  readonly restoreAlphaFrom: Uint8ClampedArray | null;
  readonly preserveAlpha: boolean;
  readonly onComplete: () => void;
}

interface PendingBandJob {
  readonly kind: 'band';
  readonly identity: WholeLayerFilterJobIdentity;
  readonly width: number;
  readonly height: number;
  readonly settle: (outcome: WholeLayerFilterWorkerOutcome) => void;
  detach: () => void;
  settled: boolean;
  awaitingNoise: ((noise: string, jpegRepair: string, pixels: ArrayBuffer) => void) | null;
  stage: BandStageState;
}

type PendingJob = PendingSingleJob | PendingBandJob;

/** The stage of a band job that has posted no bands yet. Never written: a job replaces its whole stage. */
const IDLE_STAGE: BandStageState = {
  stage: -1,
  expectedWidth: 0,
  slots: [],
  received: new Uint8Array(0),
  remaining: 0,
  destination: new Uint8ClampedArray(0),
  restoreAlphaFrom: null,
  preserveAlpha: false,
  onComplete: () => undefined,
};

// ── 4. The Host ──────────────────────────────────────────────────────────────────────────────────

export class WholeLayerFilterWorkerHost {
  readonly #createWorker: WholeLayerFilterWorkerFactory;

  readonly #maxBandWorkers: number;

  readonly #hardwareConcurrency: number | undefined;

  readonly #explicitMaxBandWorkers: boolean;

  readonly #minBandPixels: number;

  readonly #idleTimeoutMs: number;

  /** Lazily grown worker pool. Index 0 is the primary worker used by single-worker jobs. */
  #workers: Worker[] = [];

  /** Which filter worker script the live `#workers` pool is running, or null when empty. */
  #workerKind: WholeLayerFilterWorkerKind | null = null;

  #generation = 0;

  #requestId = 0;

  #pending = null as PendingJob | null;

  #idleTimer: ReturnType<typeof setTimeout> | null = null;

  #visibilityAttached = false;

  readonly #onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      this.#retireIdleWorkers();
    }
  };

  constructor(
    createWorker: WholeLayerFilterWorkerFactory,
    options?: WholeLayerFilterWorkerHostOptions,
  ) {
    this.#createWorker = createWorker;
    this.#hardwareConcurrency = options?.hardwareConcurrency;
    this.#explicitMaxBandWorkers = options?.maxBandWorkers !== undefined;
    this.#maxBandWorkers = resolveBandPoolSize(options?.hardwareConcurrency, options?.maxBandWorkers);
    this.#minBandPixels = options?.minBandPixels ?? WHOLE_LAYER_BAND_MIN_PIXELS;
    this.#idleTimeoutMs = Math.max(0, options?.idleTimeoutMs ?? WHOLE_LAYER_WORKER_IDLE_MS);
  }

  /** The generation the next admitted job will run under. Identity is minted from it. */
  get generation(): number {
    return this.#generation;
  }

  get busy(): boolean {
    return this.#pending !== null;
  }

  /** Maximum band workers this host may lazily spawn for eligible local filters. */
  get maxBandWorkers(): number {
    return this.#maxBandWorkers;
  }

  /** Number of live workers currently held by this host (0 when idle after retirement). */
  get liveWorkerCount(): number {
    return this.#workers.length;
  }

  /**
   * Mints the scalar identity for a job about to be admitted. Separate from `run` so the caller
   * can capture the identity, its document/layer/revision and its live object references in one
   * breath, before anything is posted.
   */
  nextIdentity(documentId: string, layerId: string, revision: number): WholeLayerFilterJobIdentity {
    this.#requestId += 1;
    return {
      requestId: this.#requestId,
      generation: this.#generation,
      documentId,
      layerId,
      revision,
    };
  }

  /**
   * Admits exactly one job. A second concurrent call is refused rather than queued: the caller's
   * fences are written against one in-flight readback, and a queue would mean a job admitted
   * against document state that had already moved.
   */
  run(
    request: WholeLayerFilterWorkerRunInput,
    signal?: AbortSignal,
  ): Promise<WholeLayerFilterWorkerOutcome> {
    const { coverage } = request;
    if (coverage === 'none') {
      return Promise.resolve({ kind: 'failed', reason: 'The selection does not overlap the active layer.' });
    }
    const activeCoverage: SelectionEditCoverage | null = !coverage || coverage === 'whole' ? null : coverage;
    if (activeCoverage !== null && !isValidCoverageForSize(activeCoverage, request.width, request.height)) {
      return Promise.resolve({ kind: 'failed', reason: PIXEL_EDIT_FAILURE_COPY.failed });
    }
    const refusal = this.#checkAdmission(request.identity, signal);
    if (refusal) return Promise.resolve(refusal);

    const input = { ...request, method: workerMethod(request) };
    const workerKind = workerKindForFilterMethod(input.method);
    const bandPlan = this.#planBandDispatch(input);
    if (bandPlan) {
      return this.#admitAndPostBands(
        input,
        workerKind,
        bandPlan,
        activeCoverage,
        (NOISE_GUIDED_METHODS.has(input.method) && typeof input.params.noise !== 'string')
          || (input.method === PHOTO_NOISE_METHOD && input.params.jpegRepair === undefined),
        signal,
      );
    }
    const buffer = input.pixels.buffer as ArrayBuffer;
    const { payload, transfer } = buildSingleRunPayload(
      input.identity,
      input.method,
      input.params,
      input.width,
      input.height,
      buffer,
      activeCoverage,
      input.preserveAlpha,
    );
    return this.#admitAndPostSingle(
      input.identity,
      input.width,
      input.height,
      workerKind,
      payload,
      transfer,
      signal,
    );
  }

  /**
   * Whole-photo noise profile and JPEG repair plan, returning the transferred-back pixel buffer
   * without copying. Null when the host is busy or stopped, or the worker failed.
   */
  measurePhotoDenoise(
    input: {
      readonly identity: WholeLayerFilterJobIdentity;
      readonly width: number;
      readonly height: number;
      readonly pixels: Uint8ClampedArray;
    },
    signal?: AbortSignal,
  ): Promise<{ readonly noise: string; readonly jpegRepair: string; readonly pixels: Uint8ClampedArray } | null> {
    if (this.#checkAdmission(input.identity, signal)) return Promise.resolve(null);
    this.#clearIdleTimer();
    const worker = this.#ensureWorkers(1, 'noise')?.[0];
    if (!worker) return Promise.resolve(null);
    return new Promise((resolve) => {
      const onMessage = (event: MessageEvent): void => { this.#onMessage(event); };
      const onError = (): void => { this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed); };
      const onAbort = (): void => { this.cancel(PIXEL_EDIT_FAILURE_COPY.cancelled); };
      const pending: PendingBandJob = {
        kind: 'band',
        identity: input.identity,
        width: input.width,
        height: input.height,
        settled: false,
        settle: () => { resolve(null); },
        detach: () => {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          worker.removeEventListener('messageerror', onError);
          signal?.removeEventListener('abort', onAbort);
        },
        awaitingNoise: (noise, jpegRepair, returnedPixels) => {
          pending.settled = true;
          pending.detach();
          this.#pending = null;
          this.#scheduleIdleRetirement();
          resolve({ noise, jpegRepair, pixels: new Uint8ClampedArray(returnedPixels) });
        },
        stage: IDLE_STAGE,
      };
      this.#pending = pending;
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.addEventListener('messageerror', onError);
      signal?.addEventListener('abort', onAbort, { once: true });
      const buffer = input.pixels.buffer as ArrayBuffer;
      const message: WholeLayerFilterMeasureNoiseRequest = {
        kind: 'measure-noise', identity: input.identity, width: input.width, height: input.height, pixels: buffer,
      };
      try {
        worker.postMessage(message, [buffer]);
      } catch {
        this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed);
      }
    });
  }

  /**
   * The encoded noise of a whole photo, for `params.noise` when only a crop of it is then denoised. Transfers
   * `pixels`. Null when the host is busy or stopped, or the worker failed.
   */
  measureNoise(input: {
    readonly identity: WholeLayerFilterJobIdentity;
    readonly width: number;
    readonly height: number;
    readonly pixels: Uint8ClampedArray;
  }): Promise<string | null> {
    return this.measurePhotoDenoise(input).then((result) => (result ? result.noise : null));
  }

  #planBandDispatch(input: WholeLayerFilterWorkerRunInput): {
    readonly workWidth: number;
    readonly workHeight: number;
    readonly resampled: boolean;
    readonly halo: number;
    readonly bandCount: number;
    readonly rowAlign: number;
  } | null {
    const localSpec = LOCAL_BAND_FILTERS[input.method];
    if (!localSpec) return null;
    const maxWorkers = !this.#explicitMaxBandWorkers && localSpec.maxWorkers
      ? resolveBandPoolSize(this.#hardwareConcurrency, localSpec.maxWorkers)
      : this.#maxBandWorkers;
    if (maxWorkers < 2) return null;
    if (!Number.isInteger(input.width) || !Number.isInteger(input.height)) return null;
    if (input.width < 2 || input.height < 2) return null;
    if (input.pixels.byteLength !== input.width * input.height * 4) return null;
    if (input.width * input.height <= this.#minBandPixels) return null;

    const { workWidth, workHeight, resampled } = computeWorkingDimensions(
      input.width,
      input.height,
      localSpec.workingEdge,
    );
    if (workWidth < 2 || workHeight < 2) return null;

    const halo = localSpec.halo(input.params);
    const maxUsefulBands = Math.floor(workHeight / Math.max(2, halo * 2));
    const bandCount = Math.min(maxWorkers, maxUsefulBands);
    if (bandCount < 2) return null;

    return { workWidth, workHeight, resampled, halo, bandCount, rowAlign: localSpec.rowAlign ?? 1 };
  }

  #checkAdmission(
    identity: WholeLayerFilterJobIdentity,
    signal?: AbortSignal,
  ): WholeLayerFilterWorkerOutcome | null {
    if (this.#pending) {
      return { kind: 'failed', reason: PIXEL_EDIT_FAILURE_COPY.busy };
    }
    if (identity.generation !== this.#generation) {
      return { kind: 'cancelled', reason: PIXEL_EDIT_FAILURE_COPY.cancelled };
    }
    if (signal?.aborted) {
      return { kind: 'cancelled', reason: PIXEL_EDIT_FAILURE_COPY.cancelled };
    }
    return null;
  }

  #ensureWorkers(desiredCount: number, kind: WholeLayerFilterWorkerKind): Worker[] | null {
    if (this.#workers.length > 0 && this.#workerKind !== kind) {
      const previous = this.#workers;
      this.#workers = [];
      this.#workerKind = null;
      for (const worker of previous) {
        try { worker.terminate(); } catch { /* a worker that cannot be terminated is already gone */ }
      }
    }
    if (this.#workers.length === 0) {
      try {
        this.#workers.push(this.#createWorker(kind));
        this.#workerKind = kind;
      } catch {
        return null;
      }
    }
    while (this.#workers.length < desiredCount) {
      try {
        this.#workers.push(this.#createWorker(kind));
      } catch {
        // Primary worker succeeded, so cap to the workers that actually started instead of failing.
        break;
      }
    }
    if (this.#workers.length > 0) {
      this.#attachVisibilityListener();
    }
    return this.#workers.slice(0, Math.min(desiredCount, this.#workers.length));
  }

  #attachVisibilityListener(): void {
    if (this.#visibilityAttached) return;
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    document.addEventListener('visibilitychange', this.#onVisibilityChange);
    this.#visibilityAttached = true;
  }

  #detachVisibilityListener(): void {
    if (!this.#visibilityAttached) return;
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.#onVisibilityChange);
    }
    this.#visibilityAttached = false;
  }

  #clearIdleTimer(): void {
    if (this.#idleTimer !== null) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = null;
    }
  }

  #retireExtraWorkers(): void {
    if (this.#workers.length <= 1) return;
    const extras = this.#workers.splice(1);
    for (const worker of extras) {
      try { worker.terminate(); } catch { /* a worker that cannot be terminated is already gone */ }
    }
  }

  #retireIdleWorkers(): void {
    // Active jobs keep their workers until they settle or are explicitly cancelled.
    if (this.#pending !== null) return;
    this.#terminate();
  }

  #scheduleIdleRetirement(): void {
    // Extra band workers hold large WASM memories and are released as soon as the banded job ends.
    this.#retireExtraWorkers();
    if (this.#workers.length === 0) {
      this.#clearIdleTimer();
      this.#detachVisibilityListener();
      return;
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      this.#retireIdleWorkers();
      return;
    }
    this.#clearIdleTimer();
    const timer = setTimeout(() => {
      this.#idleTimer = null;
      this.#retireIdleWorkers();
    }, this.#idleTimeoutMs);
    if (typeof timer === 'object' && timer !== null && 'unref' in timer && typeof timer.unref === 'function') {
      timer.unref();
    }
    this.#idleTimer = timer;
  }

  #admitAndPostSingle(
    identity: WholeLayerFilterJobIdentity,
    width: number,
    height: number,
    workerKind: WholeLayerFilterWorkerKind,
    payload: unknown,
    transfer: Transferable[],
    signal?: AbortSignal,
  ): Promise<WholeLayerFilterWorkerOutcome> {
    const refusal = this.#checkAdmission(identity, signal);
    if (refusal) return Promise.resolve(refusal);

    this.#clearIdleTimer();
    const workers = this.#ensureWorkers(1, workerKind);
    if (!workers || workers.length === 0) {
      return Promise.resolve({
        kind: 'failed',
        reason: PIXEL_EDIT_FAILURE_COPY.couldNotStart,
      });
    }
    const worker = workers[0]!;

    return new Promise<WholeLayerFilterWorkerOutcome>((resolve) => {
      this.#postSingleOnWorker(worker, identity, width, height, payload, transfer, resolve, signal);
    });
  }

  #postSingleOnWorker(
    worker: Worker,
    identity: WholeLayerFilterJobIdentity,
    width: number,
    height: number,
    payload: unknown,
    transfer: Transferable[],
    resolve: (outcome: WholeLayerFilterWorkerOutcome) => void,
    signal?: AbortSignal,
  ): void {
    const onMessage = (event: MessageEvent): void => { this.#onMessage(event); };
    const onError = (): void => { this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed); };
    const onAbort = (): void => { this.cancel(PIXEL_EDIT_FAILURE_COPY.cancelled); };

    const pending: PendingSingleJob = {
      kind: 'single',
      identity,
      width,
      height,
      settled: false,
      settle: resolve,
      detach: () => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        worker.removeEventListener('messageerror', onError);
        signal?.removeEventListener('abort', onAbort);
      },
    };
    this.#pending = pending;

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.addEventListener('messageerror', onError);
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      worker.postMessage(payload, transfer);
    } catch {
      this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed);
    }
  }

  #admitAndPostBands(
    input: WholeLayerFilterWorkerRunInput,
    workerKind: WholeLayerFilterWorkerKind,
    plan: {
      readonly workWidth: number;
      readonly workHeight: number;
      readonly resampled: boolean;
      readonly halo: number;
      readonly bandCount: number;
      readonly rowAlign: number;
    },
    coverage: SelectionEditCoverage | null,
    needsMeasureNoise: boolean,
    signal?: AbortSignal,
  ): Promise<WholeLayerFilterWorkerOutcome> {
    const refusal = this.#checkAdmission(input.identity, signal);
    if (refusal) return Promise.resolve(refusal);

    this.#clearIdleTimer();

    const desiredBandWorkerCount = (bandCount = plan.bandCount, halo = plan.halo): number => {
      if (plan.resampled || !coverage) return bandCount;
      const planned = planFilterBands(input.height, bandCount, halo, plan.rowAlign);
      let intersecting = 0;
      for (const band of planned) {
        if (sliceCoverageForBand(coverage, band.rowStart, band.rowCount) !== null) intersecting += 1;
      }
      return Math.max(1, intersecting);
    };

    const initialNeeded = needsMeasureNoise ? 1 : desiredBandWorkerCount();
    const initialWorkers = this.#ensureWorkers(initialNeeded, workerKind);
    if (!initialWorkers || initialWorkers.length === 0) {
      return Promise.resolve({
        kind: 'failed',
        reason: PIXEL_EDIT_FAILURE_COPY.couldNotStart,
      });
    }
    if (!needsMeasureNoise && initialNeeded >= 2 && initialWorkers.length < 2) {
      const buffer = input.pixels.buffer as ArrayBuffer;
      const { payload, transfer } = buildSingleRunPayload(
        input.identity,
        input.method,
        input.params,
        input.width,
        input.height,
        buffer,
        coverage,
        input.preserveAlpha,
      );
      return this.#admitAndPostSingle(
        input.identity,
        input.width,
        input.height,
        workerKind,
        payload,
        transfer,
        signal,
      );
    }

    return new Promise<WholeLayerFilterWorkerOutcome>((resolve) => {
      const attachedWorkers = new Set<Worker>();
      const onMessage = (event: MessageEvent): void => { this.#onMessage(event); };
      const onError = (): void => { this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed); };
      const onAbort = (): void => { this.cancel(PIXEL_EDIT_FAILURE_COPY.cancelled); };

      const attachWorkers = (list: readonly Worker[]): void => {
        for (const worker of list) {
          if (attachedWorkers.has(worker)) continue;
          attachedWorkers.add(worker);
          worker.addEventListener('message', onMessage);
          worker.addEventListener('error', onError);
          worker.addEventListener('messageerror', onError);
        }
      };

      const detach = (): void => {
        for (const worker of attachedWorkers) {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          worker.removeEventListener('messageerror', onError);
        }
        attachedWorkers.clear();
        signal?.removeEventListener('abort', onAbort);
      };

      const finishOk = (data: Uint8ClampedArray, outWidth = input.width, outHeight = input.height): void => {
        if (pending.settled) return;
        pending.settled = true;
        pending.detach();
        this.#pending = null;
        this.#scheduleIdleRetirement();
        pending.settle({ kind: 'ok', width: outWidth, height: outHeight, data });
      };

      const postFilterStage = (
        stageIndex: number,
        source: Uint8ClampedArray,
        width: number,
        height: number,
        params: Readonly<Record<string, boolean | number | string>>,
        workers: readonly Worker[],
        stageCoverage: SelectionEditCoverage | null,
        onComplete: (filtered: Uint8ClampedArray) => void,
        stageHalo = plan.halo,
        stageBandCount = plan.bandCount,
      ): void => {
        type PlannedBandEntry = {
          readonly band: RowBandSlice;
          readonly bandCoverage: WholeLayerFilterWorkerCoverage | null;
        };
        const collectBandEntries = (bandCount: number): PlannedBandEntry[] => {
          const entries: PlannedBandEntry[] = [];
          for (const band of planFilterBands(height, bandCount, stageHalo, plan.rowAlign)) {
            if (!stageCoverage) {
              entries.push({ band, bandCoverage: null });
            } else {
              const bandCov = sliceCoverageForBand(stageCoverage, band.rowStart, band.rowCount);
              if (bandCov) entries.push({ band, bandCoverage: bandCov });
            }
          }
          return entries;
        };
        const activeEntries = collectBandEntries(stageBandCount);
        // When `workers` has fewer threads than planned bands (e.g. a capped pool), re-plan directly
        // against `workers.length` so every active entry gets its own worker.
        const plannedEntries = activeEntries.length <= workers.length
          ? activeEntries
          : collectBandEntries(workers.length);

        // Pre-slice every band BEFORE posting so reusing `source` as `destination` on selection-clipped
        // non-resampled runs can never race with a reply writing back into `source`.
        const prepared: {
          readonly worker: Worker;
          readonly message: WholeLayerFilterBandRequest;
          readonly transfer: Transferable[];
        }[] = [];
        const slots: ExpectedBandSlot[] = [];
        const localizedJpeg = input.method === PHOTO_NOISE_METHOD && jpegPlanNeedsOrigin(params.jpegRepair);
        for (let i = 0; i < plannedEntries.length; i += 1) {
          const { band, bandCoverage } = plannedEntries[i]!;
          const pixels = sliceRowBand(source, width, band.srcRowStart, band.srcRowCount);
          const transfer: Transferable[] = [pixels];
          if (bandCoverage?.bytes) transfer.push(bandCoverage.bytes);
          const lock = input.preserveAlpha ? { preserveAlpha: true } : {};
          const bandParams = localizedJpeg ? { ...params, jpegOriginY: band.srcRowStart } : params;
          const message: WholeLayerFilterBandRequest = bandCoverage
            ? {
                kind: 'run-band',
                identity: input.identity,
                stage: stageIndex,
                bandIndex: i,
                method: input.method,
                params: bandParams,
                width,
                height: band.srcRowCount,
                trimTop: band.trimTop,
                keepHeight: band.rowCount,
                pixels,
                coverage: bandCoverage,
                ...lock,
              }
            : {
                kind: 'run-band',
                identity: input.identity,
                stage: stageIndex,
                bandIndex: i,
                method: input.method,
                params: bandParams,
                width,
                height: band.srcRowCount,
                trimTop: band.trimTop,
                keepHeight: band.rowCount,
                pixels,
                ...lock,
              };
          prepared.push({ worker: workers[i]!, message, transfer });
          slots.push({ dstRowStart: band.rowStart, dstRowCount: band.rowCount });
        }

        // For selection-clipped final-resolution runs, write merged bands straight into `source` so
        // non-intersecting rows keep their original pixels without allocating a second 96 MB buffer.
        const destination = stageCoverage ? source : new Uint8ClampedArray(width * height * 4);
        pending.stage = {
          stage: stageIndex,
          expectedWidth: width,
          slots,
          received: new Uint8Array(slots.length),
          remaining: slots.length,
          destination,
          restoreAlphaFrom: null,
          preserveAlpha: false,
          onComplete: () => { onComplete(destination); },
        };
        try {
          for (const item of prepared) {
            if (pending.settled) return;
            item.worker.postMessage(item.message, item.transfer);
          }
        } catch {
          this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed);
        }
      };

      const postResampleStage = (
        stageIndex: number,
        source: Uint8ClampedArray,
        srcWidth: number,
        srcHeight: number,
        dstWidth: number,
        dstHeight: number,
        workers: readonly Worker[],
        restoreAlphaFrom: Uint8ClampedArray | null,
        stageCoverage: SelectionEditCoverage | null,
        onComplete: (resampledPixels: Uint8ClampedArray) => void,
      ): void => {
        const allBands = planResampleBands(srcHeight, dstHeight, workers.length);
        const prepared: {
          readonly worker: Worker;
          readonly message: WholeLayerFilterResampleBandRequest;
          readonly transfer: Transferable[];
        }[] = [];
        const slots: ExpectedBandSlot[] = [];

        for (let i = 0; i < allBands.length; i += 1) {
          const band = allBands[i]!;
          const bandCoverage = stageCoverage
            ? sliceCoverageForBand(stageCoverage, band.dstRowStart, band.dstRowCount)
            : null;
          if (stageCoverage && !bandCoverage) continue;
          const slotIndex = slots.length;
          const pixels = sliceRowBand(source, srcWidth, band.srcRowStart, band.srcRowCount);
          const transfer: Transferable[] = [pixels];
          let message: WholeLayerFilterResampleBandRequest;
          if (stageCoverage && bandCoverage && restoreAlphaFrom) {
            const originalPixels = sliceRowBand(
              restoreAlphaFrom,
              dstWidth,
              band.dstRowStart,
              band.dstRowCount,
            );
            transfer.push(originalPixels);
            if (bandCoverage.bytes) transfer.push(bandCoverage.bytes);
            message = {
              kind: 'resample-band',
              identity: input.identity,
              stage: stageIndex,
              bandIndex: slotIndex,
              srcWidth,
              srcHeight,
              srcRowStart: band.srcRowStart,
              srcRowCount: band.srcRowCount,
              dstWidth,
              dstHeight,
              dstRowStart: band.dstRowStart,
              dstRowCount: band.dstRowCount,
              pixels,
              originalPixels,
              coverage: bandCoverage,
              ...(input.preserveAlpha ? { preserveAlpha: true } : {}),
            };
          } else {
            message = {
              kind: 'resample-band',
              identity: input.identity,
              stage: stageIndex,
              bandIndex: slotIndex,
              srcWidth,
              srcHeight,
              srcRowStart: band.srcRowStart,
              srcRowCount: band.srcRowCount,
              dstWidth,
              dstHeight,
              dstRowStart: band.dstRowStart,
              dstRowCount: band.dstRowCount,
              pixels,
            };
          }
          prepared.push({ worker: workers[slotIndex]!, message, transfer });
          slots.push({ dstRowStart: band.dstRowStart, dstRowCount: band.dstRowCount });
        }

        const mergeInWorker = stageCoverage !== null && restoreAlphaFrom !== null;
        const destination = mergeInWorker
          ? restoreAlphaFrom
          : new Uint8ClampedArray(dstWidth * dstHeight * 4);
        pending.stage = {
          stage: stageIndex,
          expectedWidth: dstWidth,
          slots,
          received: new Uint8Array(slots.length),
          remaining: slots.length,
          destination,
          restoreAlphaFrom: mergeInWorker ? null : restoreAlphaFrom,
          preserveAlpha: input.preserveAlpha === true,
          onComplete: () => { onComplete(destination); },
        };
        try {
          for (const item of prepared) {
            if (pending.settled) return;
            item.worker.postMessage(item.message, item.transfer);
          }
        } catch {
          this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed);
        }
      };

      const pending: PendingBandJob = {
        kind: 'band',
        identity: input.identity,
        width: input.width,
        height: input.height,
        settled: false,
        settle: resolve,
        detach,
        awaitingNoise: null,
        stage: IDLE_STAGE,
      };
      this.#pending = pending;

      attachWorkers(initialWorkers);
      signal?.addEventListener('abort', onAbort, { once: true });

      const completeOrResample = (workers: readonly Worker[]) => (filtered: Uint8ClampedArray): void => {
        const target = input.resampleTo;
        if (!target || coverage || (target.width === input.width && target.height === input.height)) {
          finishOk(filtered);
          return;
        }
        postResampleStage(
          1,
          filtered,
          input.width,
          input.height,
          target.width,
          target.height,
          workers,
          null,
          null,
          (resized) => finishOk(resized, target.width, target.height),
        );
      };

      if (needsMeasureNoise) {
        pending.awaitingNoise = (noise, jpegRepair, returnedPixels) => {
          if (pending.settled) return;
          const measuredPixels = new Uint8ClampedArray(returnedPixels);
          const measuredParams = {
            ...input.params,
            noise: typeof input.params.noise === 'string' ? input.params.noise : noise,
            jpegRepair: input.params.jpegRepair === undefined ? jpegRepair : input.params.jpegRepair,
          };
          const effectiveHalo = LOCAL_BAND_FILTERS[input.method]?.halo(measuredParams) ?? plan.halo;
          const effectiveBandCount = Math.min(
            plan.bandCount,
            Math.floor(input.height / Math.max(2, effectiveHalo * 2)),
          );
          const needed = effectiveBandCount >= 2 ? desiredBandWorkerCount(effectiveBandCount, effectiveHalo) : 1;
          const pool = this.#ensureWorkers(needed, workerKind);
          if (!pool || pool.length === 0) {
            this.#failPending(PIXEL_EDIT_FAILURE_COPY.couldNotStart);
            return;
          }
          if (effectiveBandCount < 2 || (needed >= 2 && pool.length < 2)) {
            // Extra workers could not start (or the wider repair halo leaves one band); run on Worker 0.
            pending.settled = true;
            pending.detach();
            this.#pending = null;
            const { payload, transfer } = buildSingleRunPayload(
              input.identity,
              input.method,
              measuredParams,
              input.width,
              input.height,
              returnedPixels,
              coverage,
              input.preserveAlpha,
            );
            this.#postSingleOnWorker(
              pool[0]!,
              input.identity,
              input.width,
              input.height,
              payload,
              transfer,
              resolve,
              signal,
            );
            return;
          }
          attachWorkers(pool);
          postFilterStage(0, measuredPixels, input.width, input.height, measuredParams, pool, coverage, completeOrResample(pool), effectiveHalo, effectiveBandCount);
        };
        const buffer = input.pixels.buffer as ArrayBuffer;
        const measureMsg: WholeLayerFilterMeasureNoiseRequest = {
          kind: 'measure-noise',
          identity: input.identity,
          width: input.width,
          height: input.height,
          pixels: buffer,
        };
        try {
          initialWorkers[0]!.postMessage(measureMsg, [buffer]);
        } catch {
          this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed);
        }
        return;
      }

      if (!plan.resampled) {
        postFilterStage(0, input.pixels, input.width, input.height, input.params, initialWorkers, coverage, completeOrResample(initialWorkers));
      } else {
        postResampleStage(
          0,
          input.pixels,
          input.width,
          input.height,
          plan.workWidth,
          plan.workHeight,
          initialWorkers,
          null,
          null,
          (downsampled) => {
            postFilterStage(
              1,
              downsampled,
              plan.workWidth,
              plan.workHeight,
              input.params,
              initialWorkers,
              null,
              (filtered) => {
                postResampleStage(
                  2,
                  filtered,
                  plan.workWidth,
                  plan.workHeight,
                  input.width,
                  input.height,
                  initialWorkers,
                  input.pixels,
                  coverage,
                  finishOk,
                );
              },
            );
          },
        );
      }
    });
  }

  /**
   * Aborts the in-flight job, if any, and invalidates every identity minted so far.
   *
   * Safe to call when idle and safe to call twice: the generation bump is unconditional (so a job
   * admitted-but-not-yet-posted is invalidated too), and the pending job settles at most once.
   */
  cancel(reason: string): void {
    this.#generation += 1;
    const pending = this.#pending;
    this.#terminate();
    if (pending && !pending.settled) {
      pending.settled = true;
      pending.detach();
      this.#pending = null;
      pending.settle({ kind: 'cancelled', reason });
    }
    this.#pending = null;
  }

  /** Teardown. Identical to `cancel` plus the promise that no further job will be admitted here. */
  dispose(): void {
    this.cancel('The whole-layer operation was canceled because the editor view closed.');
  }

  #terminate(): void {
    this.#clearIdleTimer();
    this.#detachVisibilityListener();
    const workers = this.#workers;
    this.#workers = [];
    this.#workerKind = null;
    for (const worker of workers) {
      try { worker.terminate(); } catch { /* a worker that cannot be terminated is already gone */ }
    }
  }

  #failPending(reason: string): void {
    const pending = this.#pending;
    if (!pending || pending.settled) return;
    pending.settled = true;
    pending.detach();
    this.#pending = null;
    // A worker that errored or refused a post is not trustworthy for the next job either.
    this.#generation += 1;
    this.#terminate();
    pending.settle({ kind: 'failed', reason });
  }

  #onMessage(event: MessageEvent): void {
    const pending = this.#pending;
    if (!pending || pending.settled) return;

    const response: unknown = event.data;
    // A malformed or stale reply is not an error to report — it is a message for a job that no
    // longer exists. Drop it and keep waiting for the one this host is actually pending on.
    if (!isWorkerResponse(response)) return;
    // Deliberately redundant with `identityMatches`'s own generation arm below, and proven so:
    // mutating this line alone leaves `wholeLayerFilterWorkerHost.test.ts` green, because a
    // pending job's generation is always the current one (every path that bumps the generation
    // also settles and clears the pending job). It is kept as an explicit statement of the rule —
    // a reply from a superseded worker is not this host's business — so a later edit to
    // `identityMatches` cannot silently take the rule with it. Neutralising BOTH arms goes red.
    if (response.identity.generation !== this.#generation) return;
    if (!identityMatches(pending.identity, response.identity)) return;

    if (pending.kind === 'band') {
      this.#onBandMessage(pending, response);
      return;
    }

    if (response.kind === 'band-ok' || response.kind === 'noise-ok') return;

    pending.settled = true;
    pending.detach();
    this.#pending = null;
    this.#scheduleIdleRetirement();

    if (response.kind === 'failed') {
      pending.settle({
        kind: 'failed',
        reason: FAILURE_REASONS[response.reason] ?? PIXEL_EDIT_FAILURE_COPY.failed,
      });
      return;
    }

    const expectedBytes = pending.width * pending.height * 4;
    if (response.width !== pending.width
      || response.height !== pending.height
      || response.pixels.byteLength !== expectedBytes) {
      pending.settle({ kind: 'failed', reason: PIXEL_EDIT_FAILURE_COPY.failed });
      return;
    }

    pending.settle({
      kind: 'ok',
      width: response.width,
      height: response.height,
      data: new Uint8ClampedArray(response.pixels),
      ...(response.noOpReason ? { noOpReason: response.noOpReason } : {}),
    });
  }

  #onBandMessage(pending: PendingBandJob, response: WholeLayerFilterWorkerResponse): void {
    if (response.kind === 'failed') {
      // Terminate sibling workers that may still be burning CPU on the remaining bands.
      this.#failPending(FAILURE_REASONS[response.reason] ?? PIXEL_EDIT_FAILURE_COPY.failed);
      return;
    }
    if (pending.awaitingNoise !== null) {
      if (response.kind !== 'noise-ok') return;
      const expectedBytes = pending.width * pending.height * 4;
      if (response.pixels.byteLength !== expectedBytes) {
        this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed);
        return;
      }
      const resume = pending.awaitingNoise;
      pending.awaitingNoise = null;
      resume(response.noise, typeof response.jpegRepair === 'string' ? response.jpegRepair : '', response.pixels);
      return;
    }
    if (response.kind !== 'band-ok') return;

    const stage = pending.stage;
    if (response.stage !== stage.stage) return;
    if (response.bandIndex < 0 || response.bandIndex >= stage.slots.length) return;
    if (stage.received[response.bandIndex] !== 0) return;

    const slot = stage.slots[response.bandIndex]!;
    const expectedBytes = stage.expectedWidth * slot.dstRowCount * 4;
    if (response.width !== stage.expectedWidth
      || response.height !== slot.dstRowCount
      || response.pixels.byteLength !== expectedBytes) {
      this.#failPending(PIXEL_EDIT_FAILURE_COPY.failed);
      return;
    }

    stage.received[response.bandIndex] = 1;
    stage.remaining -= 1;

    const bandBytes = new Uint8ClampedArray(response.pixels);
    const dstOffset = slot.dstRowStart * stage.expectedWidth * 4;
    stage.destination.set(bandBytes, dstOffset);
    if (stage.restoreAlphaFrom !== null) {
      const endOffset = dstOffset + bandBytes.length;
      if (stage.preserveAlpha) {
        enforceLockedTransparency(stage.restoreAlphaFrom, stage.destination, dstOffset, endOffset);
      } else {
        for (let a = dstOffset + 3; a < endOffset; a += 4) {
          stage.destination[a] = stage.restoreAlphaFrom[a]!;
        }
      }
    }

    if (stage.remaining === 0) {
      stage.onComplete();
    }
  }
}
