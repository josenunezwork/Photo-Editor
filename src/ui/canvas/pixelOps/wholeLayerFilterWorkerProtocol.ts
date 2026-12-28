import { PHOTO_MEND_METHOD } from '@/lib/photoBlurShape';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

/**
 * The message contract between `runWholeLayerPixelOp` (main thread) and
 * `wholeLayerFilter.worker.ts`.
 *
 * **Types only, deliberately.** Every declaration here is erased at build time, so importing this
 * module from the worker entry costs the worker bundle nothing. The runtime validators live in
 * `wholeLayerFilterWorkerHost.ts`, which only the main thread imports — that is also where they
 * belong, because the value that has to be distrusted is the one arriving *from* the worker.
 *
 * ── WHAT MAY CROSS, AND WHAT MAY NOT ──────────────────────────────────────────────────────────
 *
 * Crossing: a closed operation key, already-validated scalar parameters, dimensions, the scalar
 * identity below, and one transferable pixel buffer.
 *
 * NOT crossing, ever: a registry `process` function, the Zustand store or any slice of it, a
 * `Compositor`, a `resourceBridge`, a `Document`, a `CanvasMutationOptions` / mutation-authority
 * object, or an `AbortSignal`. Cancellation is not a message — see `wholeLayerFilterWorkerHost.ts`
 * for why it has to be `terminate()`.
 */

/**
 * The immutable scalar identity of one admitted job.
 *
 * Scalars, not references, precisely because this travels through `structuredClone`: a cloned
 * `Document` would compare equal on every field and still not *be* the live document object. The
 * main thread retains the real object identities locally and re-checks them at the publication
 * fence; what comes back from the worker is only ever echoed back for equality, never trusted as
 * authority.
 *
 * `generation` is the worker instance's serial number. It is what makes a late message from a
 * terminated worker unmistakable: cancellation bumps it, so a reply carrying the old generation
 * is discarded rather than published.
 */
export interface WholeLayerFilterJobIdentity {
  readonly requestId: number;
  readonly generation: number;
  readonly documentId: string;
  readonly layerId: string;
  readonly revision: number;
}

/**
 * Selection coverage serialised for off-main-thread merging inside a filter worker.
 * Coordinates are relative to the pixel buffer carried by the same request.
 */
export interface WholeLayerFilterWorkerCoverage {
  readonly rect: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
  /** One byte per pixel inside `rect` (`rect.w * rect.h` bytes), transferred, or null for solid coverage. */
  readonly bytes: ArrayBuffer | null;
}

export interface WholeLayerFilterRunRequest {
  readonly kind: 'run';
  readonly identity: WholeLayerFilterJobIdentity;
  /** A key of `WHOLE_LAYER_FILTERS`. Resolved against the registry inside the worker. */
  readonly method: string;
  readonly params: EditorCommandParameters;
  readonly width: number;
  readonly height: number;
  /** A dedicated copy's buffer, transferred. The caller retains the original readback. */
  readonly pixels: ArrayBuffer;
  /** Optional selection coverage; when present, the worker merges the filtered pixels into the original. */
  readonly coverage?: WholeLayerFilterWorkerCoverage;
  /** Lock Transparent Pixels: preserve every pixel's alpha byte and leave alpha-0 pixels untouched. */
  readonly preserveAlpha?: boolean;
}

export interface WholeLayerFilterMeasureNoiseRequest {
  readonly kind: 'measure-noise';
  readonly identity: WholeLayerFilterJobIdentity;
  readonly width: number;
  readonly height: number;
  /** Full-layer buffer, transferred out and transferred back in `noise-ok`. */
  readonly pixels: ArrayBuffer;
}

/** Full-size parts of a photo, for `readPhotoSoftness`; the answer is its `PhotoSoftness`. */
export interface PhotoSoftnessRequest {
  readonly kind: 'read-softness';
  readonly strongest: readonly RgbaImage[];
  readonly spread: readonly RgbaImage[];
}

export interface WholeLayerFilterBandRequest {
  readonly kind: 'run-band';
  readonly identity: WholeLayerFilterJobIdentity;
  readonly stage: number;
  readonly bandIndex: number;
  /** A key of `WHOLE_LAYER_FILTERS`. Resolved against the registry inside the worker. */
  readonly method: string;
  readonly params: EditorCommandParameters;
  /** Full working width of the band. */
  readonly width: number;
  /** Height of the haloed input band (including top/bottom halo rows). */
  readonly height: number;
  /** First output row inside the band to keep (0..height-1). */
  readonly trimTop: number;
  /** Number of output rows to keep (1..height-trimTop). */
  readonly keepHeight: number;
  /** Dedicated haloed band buffer, transferred. */
  readonly pixels: ArrayBuffer;
  /** Optional selection coverage clipped to the trimmed output band (`0 <= y`, `y + h <= keepHeight`). */
  readonly coverage?: WholeLayerFilterWorkerCoverage;
  /** Lock Transparent Pixels: preserve every pixel's alpha byte and leave alpha-0 pixels untouched. */
  readonly preserveAlpha?: boolean;
}

export interface WholeLayerFilterResampleBandRequest {
  readonly kind: 'resample-band';
  readonly identity: WholeLayerFilterJobIdentity;
  readonly stage: number;
  readonly bandIndex: number;
  /** Full source image width and height (sets the exact bilinear scale). */
  readonly srcWidth: number;
  readonly srcHeight: number;
  /** First full-image source row contained in `pixels`. */
  readonly srcRowStart: number;
  /** Number of source rows contained in `pixels`. */
  readonly srcRowCount: number;
  /** Full target image width and height. */
  readonly dstWidth: number;
  readonly dstHeight: number;
  /** First full-image target row to compute. */
  readonly dstRowStart: number;
  /** Number of target rows to compute. */
  readonly dstRowCount: number;
  /** Dedicated source strip buffer, transferred. */
  readonly pixels: ArrayBuffer;
  /**
   * Optional full-resolution original band rows (`dstWidth * dstRowCount * 4` bytes) for alpha
   * restoration and selection merging inside the worker on the final upsample stage.
   */
  readonly originalPixels?: ArrayBuffer;
  /** Optional selection coverage clipped to this output band (`0 <= y`, `y + h <= dstRowCount`). */
  readonly coverage?: WholeLayerFilterWorkerCoverage;
  /** Lock Transparent Pixels: preserve every pixel's alpha byte and leave alpha-0 pixels untouched. */
  readonly preserveAlpha?: boolean;
}

export type WholeLayerFilterNoOpReason = 'no-haze' | 'zero-strength';

export interface WholeLayerFilterWorkerSuccess {
  readonly kind: 'ok';
  readonly identity: WholeLayerFilterJobIdentity;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  /** Closed reason when a kernel intentionally left every pixel unchanged (e.g. Dehaze on a clear photo). */
  readonly noOpReason?: WholeLayerFilterNoOpReason;
}

export interface WholeLayerFilterMeasureNoiseSuccess {
  readonly kind: 'noise-ok';
  readonly identity: WholeLayerFilterJobIdentity;
  /** Encoded noise profile returned by `encodeNoiseProfile(measurePhotoNoise(...))`. */
  readonly noise: string;
  /** Encoded whole-photo JPEG repair plan (`""` when clean) from `encodeJpegRepairPlan(...)`. */
  readonly jpegRepair?: string;
  /** The same full-layer buffer transferred back to the host without copying. */
  readonly pixels: ArrayBuffer;
}

export interface WholeLayerFilterBandSuccess {
  readonly kind: 'band-ok';
  readonly identity: WholeLayerFilterJobIdentity;
  readonly stage: number;
  readonly bandIndex: number;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
}

export interface WholeLayerFilterWorkerFailure {
  readonly kind: 'failed';
  readonly identity: WholeLayerFilterJobIdentity;
  /** A closed, non-reflected reason string. Never an exception message or a stack. */
  readonly reason: 'unknown-operation' | 'bad-request' | 'kernel-threw' | 'bad-output';
}

export type WholeLayerFilterWorkerResponse =
  | WholeLayerFilterWorkerSuccess
  | WholeLayerFilterMeasureNoiseSuccess
  | WholeLayerFilterBandSuccess
  | WholeLayerFilterWorkerFailure;

/** The worker's own name for full-size noise reduction. Callers ask for `denoiseImage`; the host translates. */
export const PHOTO_NOISE_METHOD = 'reducePhotoNoise';

/** Kernels that go by the noise of the whole photo: it is measured once, before the photo is cut into bands. */
export const NOISE_GUIDED_METHODS: ReadonlySet<string> = new Set([PHOTO_NOISE_METHOD, PHOTO_MEND_METHOD]);

/**
 * Photo actions whose kernel was replaced, and the worker's own name for the newer one. Callers ask for the action; the
 * host translates, unless `savedKernel` says that the settings were made for the older kernel.
 */
export const NEWER_KERNELS: Readonly<Record<string, string>> = {
  dehazeImage: 'photoDehaze',
  denoiseImage: PHOTO_NOISE_METHOD,
  lowPolyImage: 'lowPolyDetail',
  retinexImage: 'evenLighting',
  stippleImage: 'stippleDots',
};

/**
 * Serial support radius (px) of the phase-locked JPEG repair passes (7 px deblock + 7 px dering +
 * 9 px debleed = 23 px, rounded up to 3 blocks = 24 px) so bands and loupe crops match whole-photo output.
 */
export const JPEG_REPAIR_HALO_PX = 24;

/** True when a `jpegRepair` parameter carries a non-empty whole-photo JPEG repair plan. */
export function isJpegRepairParamActive(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

/** Two-pass vertical (band) and horizontal (loupe/ROI) support radii (px) for BM3D on heavy-grain photos. */
export const BM3D_BAND_HALO_PX = 22;
export const BM3D_LOUPE_HALO_PX = 32;

/** True when an encoded noise profile's midtone Y variance exceeds `GRAINY` (`14^2`, `src/lib/photoNoise.ts`). */
export function isGrainyNoiseParam(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  const parts = value.split(',');
  return parts.length === 34 && Number(parts[8]) > 14 ** 2;
}

/** True when an encoded `jpegRepair` plan carries localized pasted-picture ROI bounds. */
export function hasLocalizedJpegRoi(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && (value.includes(';') || value.split(',').length === 11);
}

/** True when bands or loupe crops must forward `(jpegOriginX, jpegOriginY)` for parity (localized ROIs or 16-px grid). */
export function jpegPlanNeedsOrigin(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && (value.includes(';') || value.split(',').length >= 8);
}

/** Encoded maximum repair strength in (0, 1] from a `jpegRepair` plan string (1 for legacy 6-field plans). */
export function jpegRepairPlanStrength(value: unknown): number {
  if (typeof value !== 'string' || value.length === 0) return 0;
  let best = 0;
  for (const chunk of value.split(';')) {
    const parts = chunk.split(',');
    if (parts.length < 7) { best = 1; continue; }
    const parsed = Number(parts[6]);
    const s = Number.isFinite(parsed) && parsed > 0 ? Math.min(1, parsed) : 1;
    if (s > best) best = s;
  }
  return best;
}

/** Which filter worker script owns a method: `'noise'` for full-size photo noise/JPEG repair, `'photo'` for light/surface-blur, `'whole'` for the rest. */
export type WholeLayerFilterWorkerKind = 'whole' | 'photo' | 'noise';

/** Worker method names served by `photoNoiseFilter.worker.ts` (kept in sync with `photoNoiseFilterRegistry.ts`). */
export const PHOTO_NOISE_FILTER_METHODS: ReadonlySet<string> = new Set([
  PHOTO_NOISE_METHOD,
]);

/** Worker method names served by `photoLayerFilter.worker.ts` (kept in sync with `photoLayerFilterRegistry.ts`). */
export const PHOTO_LAYER_FILTER_METHODS: ReadonlySet<string> = new Set([
  'adaptiveEqualize',
  'dehazeImage',
  'denoiseImage',
  'retinexImage',
  'surfaceBlur',
  NEWER_KERNELS.dehazeImage!,
  NEWER_KERNELS.retinexImage!,
  PHOTO_MEND_METHOD,
]);

export function workerKindForFilterMethod(method: string): WholeLayerFilterWorkerKind {
  if (PHOTO_NOISE_FILTER_METHODS.has(method)) return 'noise';
  return PHOTO_LAYER_FILTER_METHODS.has(method) ? 'photo' : 'whole';
}
