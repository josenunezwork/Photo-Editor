import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import { assertSourceFrame } from './paidCarrierFrameCheck';
import { measureGenerativeHallucination } from '@/lib/automation/generalImage/generativeHallucination';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { computePhotoPhysicsProfile, type PhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { alignCandidateToSourceOutsideMask, compositeWithInwardMaskLock, detectBoundarySpillDiscontinuity, inwardFeatherWeights, REGISTRATION_MAX_TEXTURED_RESIDUAL, verifyCandidatePixelLock } from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { screenedPoissonBlend, type SeamRefinement } from '@/lib/automation/generalImage/screenedPoissonBlend';
import type { GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import type { PaidPatchKind } from './paidPatchPrompt';
import { isRecord } from '@/lib/guards';
import { GEMINI_PASTE_FEATHER_PIXELS, pasteGeminiFocusWindow, pasteGeminiFullFrame, registerGeminiCarrierFrame, type GeminiCarrierRegistrationResult, type GeminiFocusWindow } from './geminiFrameMapping';
import { correctGenerativeDrift, DRIFT_SKIP_CODE, GENERATIVE_DRIFT_RING_LIMITS } from './generativeDriftCorrection';
import { applyGenerativeRingGrain, classifyDetailRestorationIntent, generativePreservationMode, isContourColourSeamIntent, restoreGenerativeDetail } from './generativeDetailRestoration';
import { parsePromptTargetBoxes, selectiveTargetBoxes } from './targetBoxes';
import { allowedFromBoxes, buildCollateralRegions, collateralGateFact, evaluateCollateralGate, type CollateralGateReport, type CollateralRegions } from './collateralGate';
import { guardGenerativeDetail } from './localDetailGuard';
import { ImageServiceFailure } from './imageServiceFailure';

/** Per-task object masks, one byte (or RGBA alpha) per native pixel, nonzero = inside. */
export interface GeminiTaskRegions {
  readonly width: number;
  readonly height: number;
  readonly products: readonly Uint8Array[];
  readonly people: readonly Uint8Array[];
  readonly props: readonly Uint8Array[];
  readonly recolor: boolean;
  /** Recolor targets and background-person targets: allowed area for the gate only, never protected. */
  readonly targets?: readonly Uint8Array[];
  readonly backgroundTargets?: readonly Uint8Array[];
  /**
   * True for hand-prompted calibration masks a live task would not have (measurement taskRegionsOracle=1), so a wave run
   * with them is identifiable as an upper bound.
   */
  readonly oracle: boolean;
}
function taskRegionsFit(regions: GeminiTaskRegions, width: number, height: number): boolean {
  const pixels = width * height, fits = (masks: unknown) => masks === undefined || Array.isArray(masks) && masks.every(mask => mask instanceof Uint8Array && (mask.length === pixels || mask.length === pixels * 4));
  return isRecord(regions) && regions.width === width && regions.height === height && [regions.products, regions.people, regions.props].every(masks => Array.isArray(masks) && fits(masks)) && fits(regions.targets) && fits(regions.backgroundTargets);
}

const MAX_MEASUREMENTS = 32;
/**
 * Measurements a capped record always keeps when present: the oracle-region provenance and the gate's verdict and strong
 * tier. Base, frame-mapping, drift and detail keys alone reach about 30 on real calls, so an end slice dropped every
 * collateral_* metric. The smear lens's collateral_s_smear and collateral_g_edge_shift are reserved too, so a new key is
 * never silently cut.
 */
const RESERVED_MEASUREMENTS: readonly string[] = Object.freeze(['taskRegionsOracle', 'taskRegionsMismatch', 'collateralFlagged', 'collateralGateSkipped', 'collateralAllowedRegionsOnly', 'collateral_d_meanshift_max', 'collateral_a_task_comparea', 'collateral_c_halo_dL_max', 'collateral_s_smear', 'collateral_g_edge_shift', 'registrationShiftX', 'registrationShiftY', 'registrationScale', 'registrationScaleX', 'registrationScaleY', 'carrierRegistrationChecked', 'boundarySpillChecked', 'outsideFeatherMaxDelta', 'providerImageBytes', 'providerPayloadBytes', 'cropWidth', 'cropHeight', 'carrierSourceX', 'carrierSourceY', 'hallucinationChecksRun', 'isolatedEdgeComponents', 'seamBlendDrivenSamples', 'seamBlendContourApplied', 'grainAppliedSigma']);

/** At most `max` measurements in their original order: the reserved keys present, then the others first come first kept. */
export function capPaidCarrierMeasurements(measurements: Readonly<Record<string, number>>, max = MAX_MEASUREMENTS): Record<string, number> {
  const entries = Object.entries(measurements);
  if (entries.length <= max) return Object.fromEntries(entries);
  const reserved = new Set(RESERVED_MEASUREMENTS.filter(key => key in measurements).slice(0, max));
  let room = max - reserved.size;
  return Object.fromEntries(entries.filter(([key]) => reserved.has(key) || room-- > 0));
}

export interface PaidCarrierComposition {
  /** The decoded carrier already mapped back to target geometry (the focus window, or the native frame); zeroed here. */
  readonly frame: Uint8Array;
  readonly source: Uint8Array;
  readonly mask: Uint8Array | null;
  readonly width: number;
  readonly height: number;
  readonly target: { readonly source: Uint8Array; readonly mask: Uint8Array | null; readonly width: number; readonly height: number };
  readonly focus: GeminiFocusWindow | null;
  /** True for the full-frame mapping; false for the padded carrier, with no full-frame collateral report. */
  readonly fullFrame: boolean;
  readonly gateMode: 'off' | 'report';
  readonly regionalPatch?: true;
  readonly targetRects: readonly GeneralImageInspectionRect[] | null;
  /** Native-frame task masks (see GeminiImageServiceOptions.taskRegions); offline replay passes the region pack. */
  readonly taskRegions?: GeminiTaskRegions | null;
  /** The request prompt: without targetRects, boxes cited in it become the gate's allowed area. */
  readonly prompt?: string;
  /** Optional explicit task-typed patch kind so positive templates never rely on removal-word regexes. */
  readonly patchKind?: PaidPatchKind;
  /** Low-frequency ring-referenced drift mode ('apply' default; 'measure' reports without altering pixels). */
  readonly driftMode?: 'apply' | 'measure';
  /** Optional transport-roundtripped target reference when carrier resampling softened crisp exterior edges. */
  readonly registrationReference?: Uint8Array | null;
  /** Optional global translation/scale registration already applied during carrier-to-target resampling. */
  readonly carrierRegistration?: Omit<GeminiCarrierRegistrationResult, 'pixels' | 'lossBefore'> | null;
  /** Optional foreground layer raster for contour-colour harmonization of feathered pastes. */
  readonly seamForeground?: Raster | null;
  /** Optional native photo physics profile; computed from `target.source` when omitted on masked edits. */
  readonly physics?: Pick<PhotoPhysicsProfile, 'sigmaFlat'> | null;
  /** Called after the detail guard, before the native paste (abort and binding checks). */
  readonly checkpoint?: () => void;
}
/** Crops native person masks (1 byte/px or 4 bytes/px RGBA) to the active focus window so drift correction never touches people. */
function cropPersonMasksForWindow(people: readonly Uint8Array[], sourceWidth: number, sourceHeight: number, focus: GeminiFocusWindow | null): readonly Uint8Array[] {
  if (!focus) return people;
  const pixels = sourceWidth * sourceHeight;
  return people.map(person => {
    const stride = person.length === pixels * 4 ? 4 : 1;
    const cropped = new Uint8Array(focus.width * focus.height * stride);
    for (let row = 0; row < focus.height; row++) {
      const from = ((row + focus.y) * sourceWidth + focus.x) * stride;
      cropped.set(person.subarray(from, from + focus.width * stride), row * focus.width * stride);
    }
    return cropped;
  });
}
function exteriorResidual(reference: Uint8Array, candidate: Uint8Array, mask: Uint8Array, width: number, height: number): number {
  const rgbaMask = mask.length === width * height * 4;
  const band = dilateSquare(rgbaMask ? Uint8Array.from({ length: width * height }, (_, i) => mask[i * 4 + 3]!) : mask, width, height, 4);
  const zones = Array.from({ length: 4 }, () => ({ pixels: 0, error: 0 }));
  const step = Math.max(1, Math.floor(Math.sqrt(width * height / 16_384)));
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = y * width + x, at = i * 4;
    if (band[i] || reference[at + 3] === 0) continue;
    const zone = zones[Number(x * 2 >= width) + 2 * Number(y * 2 >= height)]!;
    zone.pixels++;
    for (let c = 0; c < 3; c++) zone.error += Math.abs(reference[at + c]! - candidate[at + c]!) / 3;
  }
  return Math.max(...zones.map(zone => zone.pixels >= 32 ? zone.error / zone.pixels : 0));
}

function rgbStepAt(data: Uint8Array, first: number, second: number): number {
  return Math.max(
    Math.abs(data[first]! - data[second]!),
    Math.abs(data[first + 1]! - data[second + 1]!),
    Math.abs(data[first + 2]! - data[second + 2]!),
  );
}

/**
 * Measures the mean RGB seam jump across smooth exterior edges (`exterior gradient <= 4`).
 * Used to avoid re-blending a mismatched `target.source` border over an already-integrated Poisson seam.
 */
function smoothBoundaryStepMean(data: Uint8Array, mask: Uint8Array, width: number, height: number): number {
  let sum = 0, count = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const pixel = y * width + x;
    if (!mask[pixel] || data[4 * pixel + 3] !== 255) continue;
    const p = 4 * pixel;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = x + dx, ny = y + dy, nx2 = x + 2 * dx, ny2 = y + 2 * dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || nx2 < 0 || ny2 < 0 || nx2 >= width || ny2 >= height) continue;
      const q = ny * width + nx, q2 = ny2 * width + nx2;
      if (mask[q] || mask[q2] || data[4 * q + 3] !== 255 || data[4 * q2 + 3] !== 255) continue;
      let extGrad = rgbStepAt(data, 4 * q, 4 * q2);
      const bx = nx - dy, by = ny - dx, ax = nx + dy, ay = ny + dx;
      if (bx >= 0 && by >= 0 && bx < width && by < height && !mask[by * width + bx] && data[4 * (by * width + bx) + 3] === 255) {
        extGrad = Math.max(extGrad, rgbStepAt(data, 4 * q, 4 * (by * width + bx)));
      }
      if (ax >= 0 && ay >= 0 && ax < width && ay < height && !mask[ay * width + ax] && data[4 * (ay * width + ax) + 3] === 255) {
        extGrad = Math.max(extGrad, rgbStepAt(data, 4 * q, 4 * (ay * width + ax)));
      }
      if (extGrad <= 4) {
        sum += rgbStepAt(data, p, 4 * q);
        count++;
      }
    }
  }
  return count > 0 ? sum / count : 0;
}

/**
 * The post-decode pipeline: drift measurement, the mask paste-back, screened-Poisson seam integration,
 * detail and spectral grain restoration, the detail guard, the focus-window paste and the optional gate.
 */
export function composePaidCarrierResult(input: PaidCarrierComposition): { pixels: Uint8Array; measurements: Record<string, number>; facts: string; gate: CollateralGateReport | null } {
  const { frame, source, mask, width, height, target, focus, fullFrame, gateMode } = input;
  const regions = fullFrame && input.taskRegions && taskRegionsFit(input.taskRegions, width, height) ? input.taskRegions : null;
  const regionMeasurement: Record<string, number> = input.taskRegions ? (regions ? { taskRegionsOracle: regions.oracle ? 1 : 0 } : { taskRegionsMismatch: 1 }) : {};
  // Without cited rects, boxes the prompt names (accepted only as a bounded set) stand in as the target.
  let targetRects = input.targetRects;
  if (!targetRects?.length && fullFrame && gateMode === 'report' && typeof input.prompt === 'string') {
    const parsed = parsePromptTargetBoxes(input.prompt, width, height);
    regionMeasurement.promptTargetBoxes = parsed.length;
    if (parsed.length) targetRects = parsed;
  }
  let drift: ReturnType<typeof correctGenerativeDrift> | null = null, restored: ReturnType<typeof restoreGenerativeDetail>;
  let preRegisteredPixels: Uint8Array | null = null;
  let alignedPixels: Uint8Array | null = null;
  let guarded: ReturnType<typeof guardGenerativeDetail>;
  let output: Uint8Array;
  const lockMeasurements: Record<string, number> = {};
  try {
    const registrationRef = input.registrationReference ?? target.source;
    // Register pure global translation/scale before drift calibration and the strict alignment check (ADR 0163: never warps).
    let appliedGlobal = input.carrierRegistration ?? null;
    let candidateForDrift = frame;
    if (input.regionalPatch && !appliedGlobal) assertSourceFrame(frame, registrationRef, target.width, target.height, { width: target.width, x: 0, y: 0 });
    if (target.mask !== null) lockMeasurements.carrierRegistrationChecked = 1;
    if (target.mask !== null && !appliedGlobal) {
      const preReg = registerGeminiCarrierFrame({
        candidate: frame,
        candidateWidth: target.width,
        candidateHeight: target.height,
        reference: registrationRef,
        mask: target.mask,
        targetWidth: target.width,
        targetHeight: target.height,
        mapping: null,
        requireFarAgreement: input.regionalPatch,
      });
      appliedGlobal = preReg;
      if (preReg.reRegistered) {
        preRegisteredPixels = preReg.pixels;
        candidateForDrift = preReg.pixels;
      } else {
        preReg.pixels.fill(0);
      }
    }
    // Apply low-frequency exposure/white-balance carrier drift measured strictly on the boundary ring, never inside people.
    const personMasks = regions?.people.length ? cropPersonMasksForWindow(regions.people, width, height, focus) : undefined;
    drift = correctGenerativeDrift(target.source, candidateForDrift, target.mask, target.width, target.height, {
      apply: input.driftMode !== 'measure',
      ringOnly: true,
      maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
      maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
      maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE,
      ...(personMasks ? { personMasks } : {}),
    });
    if (input.regionalPatch && (drift.measurements.driftSkipCode === DRIFT_SKIP_CODE.uniformBoundaryRefused
      || drift.measurements.driftDeltaEOutsideAfter > 6)) {
      throw new ImageServiceFailure('invalid', 'sent', 'The result could not match the surrounding tone.', undefined, 'misaligned-candidate');
    }
    // After a spatially witnessed regional correction, the boundary check may refuse but cannot apply another shift.
    const registration = target.mask !== null
      ? alignCandidateToSourceOutsideMask(registrationRef, drift.pixels, target.mask, target.width, target.height,
        input.regionalPatch && appliedGlobal?.reRegistered ? 0 : undefined)
      : { ok: true as const, pixels: drift.pixels, shiftX: 0, shiftY: 0, reRegistered: false, flatBand: false, bandMeanResidual: 0, texturedMeanResidual: 0, reason: null, message: null };
    if (!registration.ok) {
      throw new ImageServiceFailure('invalid', 'sent', registration.message ?? PIXEL_LOCK_COPY.misalignedCandidate, undefined, 'misaligned-candidate');
    }
    // Also reject when the full clean exterior (d >= 3 across the active frame/window) still exceeds the
    // textured residual tolerance after bounded global registration (catches rotation/zoom near window edges).
    if (
      target.mask !== null
      && !registration.reRegistered
      && appliedGlobal
      && appliedGlobal.anchorCount >= 64
      && appliedGlobal.lossAfter > REGISTRATION_MAX_TEXTURED_RESIDUAL
    ) {
      throw new ImageServiceFailure('invalid', 'sent', PIXEL_LOCK_COPY.misalignedCandidate, undefined, 'misaligned-candidate');
    }
    alignedPixels = registration.reRegistered ? registration.pixels : null;
    if (input.regionalPatch && target.mask !== null) {
      const residual = exteriorResidual(registrationRef, registration.pixels, target.mask, target.width, target.height);
      lockMeasurements.registrationExteriorResidual = residual;
      if (residual > 10) throw new ImageServiceFailure('invalid', 'sent', PIXEL_LOCK_COPY.misalignedCandidate, undefined, 'misaligned-candidate');
    }

    if (appliedGlobal?.reRegistered || registration.reRegistered) {
      lockMeasurements.registrationShiftX = Math.round(((appliedGlobal?.shiftX ?? 0) + registration.shiftX) * 100) / 100;
      lockMeasurements.registrationShiftY = Math.round(((appliedGlobal?.shiftY ?? 0) + registration.shiftY) * 100) / 100;
      lockMeasurements.registrationScale = appliedGlobal?.reRegistered ? appliedGlobal.scale : 1;
      if (appliedGlobal?.reRegistered && appliedGlobal.scaleX !== appliedGlobal.scaleY) {
        lockMeasurements.registrationScaleX = appliedGlobal.scaleX;
        lockMeasurements.registrationScaleY = appliedGlobal.scaleY;
      }
    }
    // Integrate seams in linear light and restore detail/grain before the single inward lock.
    const pasted = pasteGeminiFullFrame(registration.pixels, target.source, target.mask, target.width, target.height, 0);
    const prompt = input.prompt ?? '';
    const isRelight = input.patchKind === 'composite-relight' || input.patchKind === 'paste-harmonize';
    const isRemovalPatch = input.patchKind === 'remove' || input.patchKind === 'clean-plate';
    const intent = isRemovalPatch
      ? 'removal'
      : isRelight
        ? 'relight'
        : input.patchKind === 'surgical-repair' || input.patchKind === 'add-integrate' || input.patchKind === 'outpaint-frame'
          ? 'structural'
          : classifyDetailRestorationIntent(prompt);
    const useContourSeam = input.patchKind !== undefined
      ? isRelight || input.patchKind === 'surgical-repair'
      : isContourColourSeamIntent(prompt, intent);
    const preservationMode = input.patchKind !== undefined
      ? (input.patchKind === 'remove' || input.patchKind === 'clean-plate' || input.patchKind === 'surgical-repair' ? 'local' : 'structural')
      : generativePreservationMode(prompt);
    let seamBlended = pasted;
    let authorizedMask: Uint8Array | null = null;
    let physics: Pick<PhotoPhysicsProfile, 'sigmaFlat'> | null = null;
    let poissonApplied = false;
    // Skip boundary-level matching on recolor/uniform-fill/tone where the step across the mask is the requested colour change.
    const runSeamPoisson = intent !== 'recolor' && intent !== 'uniform-fill' && intent !== 'tone';
    if (target.mask !== null) {
      authorizedMask = new Uint8Array(target.width * target.height);
      for (let i = 0; i < authorizedMask.length; i++) {
        if (target.mask[i * 4 + 3]! > 0) authorizedMask[i] = 255;
      }
      physics = input.physics ?? computePhotoPhysicsProfile({ width: target.width, height: target.height, data: target.source });
      if (runSeamPoisson) {
        const refinement: SeamRefinement | undefined = useContourSeam
          ? (input.seamForeground ? { kind: 'contour-colour', foreground: input.seamForeground } : { kind: 'contour-colour' })
          : undefined;
        const poisson = screenedPoissonBlend(
          { width: target.width, height: target.height, data: pasted },
          authorizedMask,
          physics.sigmaFlat !== null ? { sigmaFlat: physics.sigmaFlat } : undefined,
          refinement,
        );
        seamBlended = poisson.raster.data;
        poissonApplied = poisson.drivenSamples > 0 || Boolean(poisson.contourApplied);
        if (poissonApplied) {
          lockMeasurements.seamBlendBoundarySamples = poisson.boundarySamples;
          lockMeasurements.seamBlendDrivenSamples = poisson.drivenSamples;
          if (poisson.contourApplied) lockMeasurements.seamBlendContourApplied = 1;
        }
      }
    }
    restored = restoreGenerativeDetail(
      target.source,
      seamBlended,
      target.mask,
      target.width,
      target.height,
      preservationMode,
      { prompt, ...(input.patchKind !== undefined ? { intent } : {}), ...(physics ? { physics } : {}), skipGrain: target.mask !== null },
    );
    guarded = guardGenerativeDetail(target.source, restored.pixels, target.width, target.height, { prompt, ...(input.patchKind !== undefined ? { intent } : {}), mask: target.mask });
    input.checkpoint?.();
    output = guarded.pixels;
    if (target.mask !== null) {
      // Skip re-blending `target.source` across the inner 2 px for `remove` and `clean-plate` patches (where
      // `target.source` carries the erased mark right to the mask edge and feathering re-stamps a rim whether or not
      // Poisson ran) or when `target.source` itself carried a larger seam discontinuity than the Poisson-blended
      // result. Keep the spill check band at `GEMINI_PASTE_FEATHER_PIXELS` on regional patches so spill verdicts do
      // not shift when `inwardFeatherPx` is 0.
      const sourceHasBoundaryStep = poissonApplied && authorizedMask !== null
        && smoothBoundaryStepMean(target.source, authorizedMask, target.width, target.height)
          > smoothBoundaryStepMean(seamBlended, authorizedMask, target.width, target.height) + 1;
      const inwardFeatherPx = isRemovalPatch || sourceHasBoundaryStep ? 0 : GEMINI_PASTE_FEATHER_PIXELS;
      const locked = compositeWithInwardMaskLock(target.source, guarded.pixels, target.mask, target.width, target.height, inwardFeatherPx);
      const spill = detectBoundarySpillDiscontinuity(target.source, registration.pixels, target.mask, target.width, target.height, locked.pixels, input.regionalPatch ? GEMINI_PASTE_FEATHER_PIXELS : 0);
      lockMeasurements.boundarySpillChecked = 1;
      if (spill.rejected) {
        throw new ImageServiceFailure('invalid', 'sent', spill.message ?? 'Candidate spilled across the locked region boundary.', undefined, 'boundary-spill-rejected');
      }
      // Run exterior-ring spectral grain after the single inward feather with `inwardFeatherPx: 0` so feathering
      // neither re-blends erased pigment nor variance-damps boundary grain along thin masks.
      if (restored.grainEligible) {
        const grain = applyGenerativeRingGrain(target.source, locked.pixels, target.mask, target.width, target.height, {
          generatedWeight: restored.generatedWeight,
          physics: physics ?? undefined,
          exposureShift: intent === 'relight' || restored.generatedWeight !== undefined,
        });
        if (grain.addedSigma > 0) {
          lockMeasurements.grainAppliedSigma = Math.round(grain.addedSigma * 1e6) / 1e6;
        }
      }
      if (input.regionalPatch && intent === 'removal') {
        const { width, height } = target;
        const report = measureGenerativeHallucination(
          { width, height, data: target.source },
          { width, height, data: locked.pixels },
          target.mask,
        );
        lockMeasurements.hallucinationChecksRun = 1;
        lockMeasurements.isolatedEdgeComponents = report.isolatedEdgeComponents;
        if (report.hallucinationFlagged) {
          throw new ImageServiceFailure('invalid', 'sent', 'The result adds unsupported detail in the marked area.', undefined, 'protected-product-check-failed');
        }
      }
      output = focus ? pasteGeminiFocusWindow(locked.pixels, source, mask!, focus, 0) : locked.pixels;
    }
  } finally { frame.fill(0); preRegisteredPixels?.fill(0); drift?.pixels.fill(0); alignedPixels?.fill(0); }
  if (mask !== null) {
    lockMeasurements.outsideFeatherMaxDelta = verifyCandidatePixelLock(source, output, inwardFeatherWeights(mask, width, height, GEMINI_PASTE_FEATHER_PIXELS));
  }
  // The gate never uses the paste mask as its allowed region: the paste already restored everything outside it, so change
  // outside it is zero by construction. Allowed = the cited (or prompt) boxes padded, joined with the task regions' edge
  // band when they are present; with neither there is nothing to compare against and the gate is skipped.
  let gate: CollateralGateReport | null = null;
  const gateMeasurement: Record<string, number> = {};
  if (gateMode === 'report') {
    const boxes = selectiveTargetBoxes(targetRects ?? null, width, height);
    let gateRegions: CollateralRegions | null = null;
    if (regions) {
      gateRegions = buildCollateralRegions({ width, height, people: regions.people, products: regions.products, props: regions.props, targets: regions.targets, backgroundTargets: regions.backgroundTargets, recolor: regions.recolor, extraAllowed: boxes.length ? allowedFromBoxes(boxes, width, height) : null, targetBoxes: boxes });
      if (!boxes.length) gateMeasurement.collateralAllowedRegionsOnly = 1;
    } else if (boxes.length) gateRegions = { width, height, allowed: allowedFromBoxes(boxes, width, height), protected: [], faces: [], subjects: null, band: 0 };
    else gateMeasurement.collateralGateSkipped = 1;
    if (gateRegions) {
      gate = evaluateCollateralGate(source, output, gateRegions);
      gateMeasurement.collateralFlagged = gate.flagged ? 1 : 0;
      // Every metric the report exposes, strong tier first so the 32-key cap trims evidence-tier metrics before them.
      const order = ['d_meanshift_max', 'a_task_comparea', 'c_halo_dL_max', ...Object.keys(gate.metrics)];
      for (const metric of new Set(order)) if (metric in gate.metrics) gateMeasurement[`collateral_${metric}`] = Math.round(gate.metrics[metric as keyof typeof gate.metrics] * 1e6) / 1e6;
    }
  }
  if (input.regionalPatch && gate?.flagged) {
    throw new ImageServiceFailure('invalid', 'sent', 'The result changed details outside the target.', undefined, 'protected-product-check-failed');
  }
  const facts = [guarded.fact, gate ? collateralGateFact(gate) : ''].filter(Boolean).join(' ');
  return { pixels: output, measurements: { ...drift.measurements, ...lockMeasurements, ...restored.measurements, ...guarded.measurements, ...regionMeasurement, ...gateMeasurement }, facts, gate };
}
