import { measureGenerativeHallucination } from '@/lib/automation/generalImage/generativeHallucination';
import type { PixelRect, Raster, ResolvedMatte, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { measureOutsideMatteViolation } from '@/lib/automation/generalImage/measuredVerification';
import { isLocalLearnedInpaintEnabled } from '@/lib/shell/localInpaintPreference';
import { MARK_CONTOUR_LIMIT, measureRetainedMarkContour } from './generatedDraftSelection';
import { runDeviceDonorInpaint } from './inpaintSource';
import { clampCropToMatte, SourceUnavailableError, type SourceExecutionContext } from './types';

/**
 * UI-neutral port implemented by the lazy browser MI-GAN runtime (`miganRuntime.ts`).
 * Keeping this seam here ensures `miganSource.ts` has zero static imports of LiteRT,
 * workers, or model code; nothing model-related loads while the setting is off.
 */
export interface MiganInpaintPort {
  inpaint(crop: RgbCrop, hole: Uint8Array, signal?: AbortSignal): Promise<RgbCrop>;
}

/** Lazy loader invoked ONLY when the opt-in setting is enabled. */
export type LoadMiganRuntime = () => Promise<MiganInpaintPort>;

export type MiganFallbackReason =
  | 'setting-off'
  | 'runtime-unavailable'
  | 'model-unpinned'
  | 'hash-mismatch'
  | 'webgpu-unavailable'
  | 'runtime-error'
  | 'print-guard-rejected';

export type MiganPrintGuardRejectReason =
  | 'outside-matte-violation'
  | 'hallucination-flagged'
  | 'landmark-corrupted'
  | 'untargeted-print-rewritten'
  | 'retained-mark-contour';

export interface MiganPrintGuardInput {
  readonly before: RgbCrop;
  readonly candidate: RgbCrop;
  readonly alpha: Uint8Array;
  readonly ring?: Uint8Array;
  /** Optional mark-core mask on the `before` grid for retained-contour & landmark exclusion. */
  readonly markCore?: Uint8Array;
  /** Optional product print / hardware landmark boxes whose gradients must stay intact. */
  readonly landmarks?: readonly PixelRect[];
  /** Optional untargeted native print pixel mask (nonzero = protected print) on the `before` grid. */
  readonly protectedPrintMask?: Uint8Array;
}

export interface MiganPrintGuardDecision {
  readonly accepted: boolean;
  readonly reason: MiganPrintGuardRejectReason | null;
  readonly outsideViolatedPixels: number;
  readonly landmarksCorrupted: number;
  readonly hallucinationFlagged: boolean;
  readonly protectedPrintChangedPixels: number;
  readonly retainedContour: number | null;
}

export interface MiganDraftOptions {
  /** Overrides the preference read, for deterministic tests. Defaults to `isLocalLearnedInpaintEnabled`. */
  readonly isEnabled?: () => boolean;
  /** Lazy runtime loader; never called when the setting is off. */
  readonly loadRuntime?: LoadMiganRuntime | null;
  /** Classical fallback override (defaults to `runDeviceDonorInpaint`). */
  readonly runClassicalFallback?: (
    rgbCrop: RgbCrop,
    alpha: Uint8Array,
    ring: Uint8Array,
    ctx: SourceExecutionContext,
  ) => RgbCrop;
  readonly markCore?: Uint8Array;
  readonly landmarks?: readonly PixelRect[];
  readonly protectedPrintMask?: Uint8Array;
}

export interface MiganDraftResult {
  readonly crop: RgbCrop;
  readonly usedModel: boolean;
  readonly fallbackReason: MiganFallbackReason | null;
  readonly guard: MiganPrintGuardDecision | null;
  readonly errorMessage: string | null;
}

/** Max per-channel RGB drift tolerated on an untargeted protected-print pixel before the guard rejects. */
const PROTECTED_PRINT_CHANNEL_TOLERANCE = 6;
/** Even a small contiguous rewrite of untargeted product print (e.g. lettering strokes) rejects the learned draft. */
const MAX_PROTECTED_PRINT_CHANGED_PIXELS = 8;

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (error instanceof DOMException && error.name === 'AbortError');
}

function classifyRuntimeError(error: unknown): Exclude<MiganFallbackReason, 'setting-off' | 'runtime-unavailable' | 'print-guard-rejected'> {
  if (error instanceof Error) {
    if (error.name === 'MiganModelUnpinnedError') return 'model-unpinned';
    if (error.name === 'MiganModelCorruptError') return 'hash-mismatch';
    if (error.name === 'MiganWebGpuUnavailableError') return 'webgpu-unavailable';
    if (/unpinned/i.test(error.message)) return 'model-unpinned';
    if (/integrity|sha-?256|hash/i.test(error.message)) return 'hash-mismatch';
    if (/webgpu/i.test(error.message)) return 'webgpu-unavailable';
  }
  return 'runtime-error';
}

/**
 * Returns true only when the opt-in local learned inpainting setting is explicitly enabled.
 * Always false by default so MI-GAN is never offered on the default removal route.
 */
export function isMiganDraftSourceOffered(options: { readonly isEnabled?: () => boolean } = {}): boolean {
  const check = options.isEnabled ?? isLocalLearnedInpaintEnabled;
  try {
    return check() === true;
  } catch {
    return false;
  }
}

/**
 * Evaluates the removal print and safety guards against a MI-GAN candidate crop before it may be shown:
 *  1. Zero outside-matte collateral writes (`measureOutsideMatteViolation`)
 *  2. Hallucination and product landmark preservation (`measureGenerativeHallucination`)
 *  3. Untargeted native print protection (`protectedPrintMask`)
 *  4. Retained mark contour check (`measureRetainedMarkContour`)
 */
export function evaluateMiganPrintGuards(input: MiganPrintGuardInput): MiganPrintGuardDecision {
  const { before, candidate, alpha, markCore, landmarks, protectedPrintMask } = input;
  const { width, height } = before;
  const localRoi: PixelRect = { x: 0, y: 0, width, height };
  const band = input.ring ?? computeRing(alpha, width, height, DEFAULT_MATTE_BAND_PX);
  let mattePixels = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]! > 0) mattePixels += 1;
  }
  const matte: ResolvedMatte = {
    roi: localRoi,
    alpha,
    band,
    reliable: true,
    pixels: mattePixels,
  };
  const beforeRaster: Raster = { width, height, data: before.data };
  const afterRaster: Raster = { width, height, data: candidate.data };

  const outside = measureOutsideMatteViolation(beforeRaster, afterRaster, [matte], 0);
  const hallucination = measureGenerativeHallucination(beforeRaster, afterRaster, alpha, landmarks, markCore);
  const retainedContour = markCore
    ? measureRetainedMarkContour(beforeRaster, afterRaster, markCore, true)
    : null;

  let protectedPrintChangedPixels = 0;
  if (protectedPrintMask && protectedPrintMask.length === width * height) {
    for (let i = 0; i < protectedPrintMask.length; i += 1) {
      if (!protectedPrintMask[i]) continue;
      const o = i * 4;
      const delta = Math.max(
        Math.abs(candidate.data[o]! - before.data[o]!),
        Math.abs(candidate.data[o + 1]! - before.data[o + 1]!),
        Math.abs(candidate.data[o + 2]! - before.data[o + 2]!),
      );
      if (delta > PROTECTED_PRINT_CHANNEL_TOLERANCE) {
        protectedPrintChangedPixels += 1;
      }
    }
  }

  let reason: MiganPrintGuardRejectReason | null = null;
  if (outside.violatedPixels > 0) {
    reason = 'outside-matte-violation';
  } else if (hallucination.landmarksCorrupted > 0) {
    reason = 'landmark-corrupted';
  } else if (protectedPrintChangedPixels > MAX_PROTECTED_PRINT_CHANGED_PIXELS) {
    reason = 'untargeted-print-rewritten';
  } else if (hallucination.hallucinationFlagged) {
    reason = 'hallucination-flagged';
  } else if (retainedContour !== null && retainedContour > MARK_CONTOUR_LIMIT) {
    reason = 'retained-mark-contour';
  }

  return {
    accepted: reason === null,
    reason,
    outsideViolatedPixels: outside.violatedPixels,
    landmarksCorrupted: hallucination.landmarksCorrupted,
    hallucinationFlagged: hallucination.hallucinationFlagged,
    protectedPrintChangedPixels,
    retainedContour,
  };
}

function runClassical(
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  ring: Uint8Array,
  ctx: SourceExecutionContext,
  override?: MiganDraftOptions['runClassicalFallback'],
): RgbCrop {
  const produced = override
    ? override(rgbCrop, alpha, ring, ctx)
    : runDeviceDonorInpaint(rgbCrop, alpha, ring, ctx.fullPhoto);
  return clampCropToMatte(rgbCrop, produced, alpha, { fullReplace: true });
}

/**
 * Runs the opt-in browser MI-GAN draft source with automatic classical fill fallback.
 *
 * Guarantees:
 *  - When the opt-in setting is off, `loadRuntime` is NEVER called and classical fill runs directly.
 *  - When the model is unpinned, fails its SHA-256 check, WebGPU is missing, or inference fails,
 *    classical fill runs as the fallback.
 *  - Every MI-GAN candidate is locked to `alpha` and gated by the print/hallucination/landmark guards;
 *    rejected drafts fall back to classical fill.
 */
export async function runMiganDraftSource(
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  ring: Uint8Array,
  ctx: SourceExecutionContext = {},
  options: MiganDraftOptions = {},
): Promise<MiganDraftResult> {
  const pixelCount = rgbCrop.width * rgbCrop.height;
  if (rgbCrop.data.length !== pixelCount * 4) {
    throw new RangeError('rgbCrop.data byte length does not match rgbCrop dimensions.');
  }
  if (alpha.length !== pixelCount || ring.length !== pixelCount) {
    throw new RangeError('alpha and ring lengths must match rgbCrop dimensions.');
  }

  // Gate 1: Setting off — return classical fill immediately without touching any lazy model loader.
  if (!isMiganDraftSourceOffered(options)) {
    return {
      crop: runClassical(rgbCrop, alpha, ring, ctx, options.runClassicalFallback),
      usedModel: false,
      fallbackReason: 'setting-off',
      guard: null,
      errorMessage: null,
    };
  }

  ctx.signal?.throwIfAborted();

  if (!options.loadRuntime) {
    return {
      crop: runClassical(rgbCrop, alpha, ring, ctx, options.runClassicalFallback),
      usedModel: false,
      fallbackReason: 'runtime-unavailable',
      guard: null,
      errorMessage: 'No MI-GAN browser runtime loader is attached.',
    };
  }

  // Gate 2: Lazy load + WebGPU inference; any unpinned/hash-mismatch/WebGPU/runtime error falls back cleanly.
  let rawOutput: RgbCrop;
  try {
    const runtime = await options.loadRuntime();
    ctx.signal?.throwIfAborted();
    rawOutput = await runtime.inpaint(rgbCrop, alpha, ctx.signal);
  } catch (error: unknown) {
    if (isAbortError(error, ctx.signal)) throw error;
    return {
      crop: runClassical(rgbCrop, alpha, ring, ctx, options.runClassicalFallback),
      usedModel: false,
      fallbackReason: classifyRuntimeError(error),
      guard: null,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }

  // Gate 3: Arithmetic matte lock + print/hallucination/landmark guards.
  let locked: RgbCrop;
  try {
    locked = clampCropToMatte(rgbCrop, rawOutput, alpha, { fullReplace: true });
  } catch (error: unknown) {
    return {
      crop: runClassical(rgbCrop, alpha, ring, ctx, options.runClassicalFallback),
      usedModel: false,
      fallbackReason: 'runtime-error',
      guard: null,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }

  const guard = evaluateMiganPrintGuards({
    before: rgbCrop,
    candidate: locked,
    alpha,
    ring,
    markCore: options.markCore,
    landmarks: options.landmarks,
    protectedPrintMask: options.protectedPrintMask,
  });

  if (!guard.accepted) {
    return {
      crop: runClassical(rgbCrop, alpha, ring, ctx, options.runClassicalFallback),
      usedModel: false,
      fallbackReason: 'print-guard-rejected',
      guard,
      errorMessage: `MI-GAN draft rejected by print guard (${guard.reason}).`,
    };
  }

  return {
    crop: locked,
    usedModel: true,
    fallbackReason: null,
    guard,
    errorMessage: null,
  };
}

/**
 * Strict entry point for callers that want to know whether MI-GAN itself ran (rather than silently
 * falling back to classical fill): throws `SourceUnavailableError('inpaint:migan', ...)` when the
 * setting is off, ensuring a disabled setting can never execute model code.
 */
export async function executeOfferedMiganDraft(
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  ring: Uint8Array,
  ctx: SourceExecutionContext = {},
  options: MiganDraftOptions = {},
): Promise<MiganDraftResult> {
  if (!isMiganDraftSourceOffered(options)) {
    throw new SourceUnavailableError(
      'inpaint:migan',
      'Local learned inpainting (MI-GAN) is turned off in settings.',
    );
  }
  return runMiganDraftSource(rgbCrop, alpha, ring, ctx, options);
}
