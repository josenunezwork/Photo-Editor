import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import { assertSourceFrame, isBlankReply } from './paidCarrierFrameCheck';
import { measureGenerativeHallucination } from '@/lib/automation/generalImage/generativeHallucination';
import { auditHardwareInventory } from '@/lib/automation/generalImage/throughInkHardware';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { computePhotoPhysicsProfile, type PhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { alignCandidateToSourceOutsideMask, compositeWithInwardMaskLock, detectBoundarySpillDiscontinuity, inwardFeatherWeights, REGISTRATION_MAX_TEXTURED_RESIDUAL, verifyCandidatePixelLock } from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { PAID_RESULT_DOUBT_MEASUREMENT, paidResultDoubtBit, type PaidResultDoubtKind } from '@/lib/automation/generalImage/paidResultDoubt';
import { screenedPoissonBlend, type SeamRefinement } from '@/lib/automation/generalImage/screenedPoissonBlend';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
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
import { attachedCastShadow, growThinRemovalMatte } from './layerSourceExecutor';
import { FOLLOW_STOP, followLiftedShadow } from './followShadow';
import { COLLATERAL_OBJECT_ERASED, measureRemovalCollateralDraft } from './removalCollateralDraft';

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
 * Measurements a capped record always keeps when present: what the checks doubt, the oracle-region provenance and the
 * gate's verdict and strong tier. Base, frame-mapping, drift and detail keys alone reach about 30 on real calls, so an
 * end slice dropped every collateral_* metric. The smear lens's collateral_s_smear and collateral_g_edge_shift are
 * reserved too, so a new key is never silently cut.
 */
const RESERVED_MEASUREMENTS: readonly string[] = Object.freeze([PAID_RESULT_DOUBT_MEASUREMENT, 'hardMaskTight', 'taskRegionsOracle', 'taskRegionsMismatch', 'collateralFlagged', 'collateralGateSkipped', 'collateralAllowedRegionsOnly', 'collateral_d_meanshift_max', 'collateral_a_task_comparea', 'collateral_c_halo_dL_max', 'collateral_s_smear', 'collateral_g_edge_shift', 'pasteZoneTooComplex', 'followedShadowPixels', 'followedShadowStop', 'followedShadowDropped', 'followedShadowOff', 'registrationShiftX', 'registrationShiftY', 'registrationScale', 'registrationScaleX', 'registrationScaleY', 'carrierRegistrationChecked', 'boundarySpillChecked', 'outsideFeatherMaxDelta', 'providerImageBytes', 'providerPayloadBytes', 'cropWidth', 'cropHeight', 'carrierSourceX', 'carrierSourceY', 'hallucinationChecksRun', 'isolatedEdgeComponents', 'seamBlendDrivenSamples', 'seamBlendContourApplied', 'grainAppliedSigma']);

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
  /**
   * Optional soft zone on the target grid: `target.mask` is then the whole authorised zone, `core` is always taken,
   * zone minus core fades from source to generated over 2 to 4 sigma of ring noise (see `weightGenerativeSoftZone`),
   * and protected pixels are never written. Omitted (or null) leaves the composition byte-identical to before.
   */
  readonly softZone?: GenerativeSoftZone | null;
  /**
   * Regional removals: where the zone may follow a shadow the reply lifted (followShadow.ts), on the target grid: 0 =
   * never, 255 = fully, between = fading to the source. Omitted, the zone stays exactly as given.
   */
  readonly follow?: Uint8Array | null;
  /** Follows lifted shadows although `FOLLOW_LIFTED_SHADOWS` is off; only the tests of following pass it. */
  readonly followShadows?: boolean;
  /**
   * The caller shows a doubted picture beside what the check found (`paidResultDoubt.ts`): a check that finds the picture
   * out of place, off in tone, or changed where it should not be, reports it in the measurements and composes on. An empty
   * or broken reply is refused all the same. Off, every one of these checks refuses the picture, charged or not.
   */
  readonly showDoubts?: boolean;
  /**
   * Development diagnostics only: filled with every regional check's measurement and, on a refusal, the refused check's
   * name, so a rejection can be read without the error text. Never read back by the composition.
   */
  readonly checkTrace?: Record<string, number | string>;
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

/**
 * Exterior-check mask for a regional removal: the (thin-grown) matte plus its attached cast shadow, widened by a band
 * of about 24 px at a 1024 px crop. A carrier that also cleaned the removed object's shadow or contact rim then still
 * agrees with the source outside this mask. Only the drift and alignment checks read it; writes stay inside the zone.
 */
export function removalCheckMask(source: Uint8Array, mask: Uint8Array, width: number, height: number): { mask: Uint8Array; bandPx: number; shadowPixels: number } {
  const pixels = width * height;
  const plane = mask.length === pixels * 4 ? Uint8Array.from({ length: pixels }, (_, i) => mask[i * 4 + 3]!) : mask;
  const thin = growThinRemovalMatte(source, plane, width, height);
  const base = thin ? Uint8Array.from(thin.alpha, value => (value ? 1 : 0)) : Uint8Array.from(plane, value => (value ? 1 : 0));
  const shadow = thin ? null : attachedCastShadow(source, base, width, height);
  let shadowPixels = thin?.shadowPixels ?? 0;
  if (shadow) for (let i = 0; i < pixels; i++) if (shadow[i]) { base[i] = 1; shadowPixels++; }
  const bandPx = Math.max(8, Math.min(48, Math.round(24 * Math.max(width, height) / 1024)));
  const widened = dilateSquare(base, width, height, bandPx);
  const out = new Uint8Array(pixels * 4);
  for (let i = 0; i < pixels; i++) if (widened[i]) out[i * 4 + 3] = 255;
  return { mask: out, bandPx, shadowPixels };
}

/** Chamfer (3-4) distance in pixels from every pixel to the nearest pixel where `inside` is 0. */
function insideDistance(inside: Uint8Array, width: number, height: number): Float32Array {
  const d = new Float32Array(width * height);
  for (let i = 0; i < d.length; i++) d[i] = inside[i] ? 1e9 : 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (!d[i]) continue;
    if (x > 0) d[i] = Math.min(d[i]!, d[i - 1]! + 3);
    if (y > 0) {
      d[i] = Math.min(d[i]!, d[i - width]! + 3);
      if (x > 0) d[i] = Math.min(d[i]!, d[i - width - 1]! + 4);
      if (x < width - 1) d[i] = Math.min(d[i]!, d[i - width + 1]! + 4);
    }
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (!d[i]) continue;
    if (x < width - 1) d[i] = Math.min(d[i]!, d[i + 1]! + 3);
    if (y < height - 1) {
      d[i] = Math.min(d[i]!, d[i + width]! + 3);
      if (x < width - 1) d[i] = Math.min(d[i]!, d[i + width + 1]! + 4);
      if (x > 0) d[i] = Math.min(d[i]!, d[i + width - 1]! + 4);
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = d[i]! / 3;
  return d;
}

/**
 * Same surface under different light: chromaticity within this distance and a brightness ratio within
 * MEMBRANE_MAX_LIGHT_RATIO. A light or shadow step keeps the surface colour; a real object edge does not.
 */
const MEMBRANE_SAME_CHROMA = 0.06;
const MEMBRANE_MAX_LIGHT_RATIO = 4;

function sameSurfaceUnderLight(a: Uint8Array, ai: number, b: Uint8Array, bi: number): boolean {
  const sa = a[ai]! + a[ai + 1]! + a[ai + 2]!, sb = b[bi]! + b[bi + 1]! + b[bi + 2]!;
  if (sa < 24 || sb < 24) return Math.abs(sa - sb) < 72;
  if (Math.max(sa, sb) > MEMBRANE_MAX_LIGHT_RATIO * Math.min(sa, sb)) return false;
  return Math.abs(a[ai]! / sa - b[bi]! / sb) <= MEMBRANE_SAME_CHROMA && Math.abs(a[ai + 1]! / sa - b[bi + 1]! / sb) <= MEMBRANE_SAME_CHROMA;
}

/**
 * Low-frequency membrane at every edge of a regional removal zone. A relit carrier ends in a light or shadow step
 * where the zone stops (a straight band edge, a protect cut, a crop edge). The step measured across each same-surface
 * edge pixel is smoothed along the edge and faded into the zone over `rampPx`, so the generated light meets the
 * source's light with no visible line. Pixels outside the zone are never touched; real object edges are skipped.
 * `settled` marks zone pixels whose outer edge has no step to fade: a followed shadow ends where the reply agrees with the
 * photo. Sampled there, the few scattered differences are texture, and their box mean draws faint rectangles.
 */
export function blendZoneEdgeMembrane(source: Uint8Array, generated: Uint8Array, zone: Uint8Array, width: number, height: number, rampPx: number, settled?: Uint8Array | null): { pixels: Uint8Array; edgeSamples: number } {
  const pixels = width * height;
  const inside = Uint8Array.from(zone, value => (value ? 1 : 0));
  const offset = [new Float32Array(pixels), new Float32Array(pixels), new Float32Array(pixels)] as const;
  const weight = new Float32Array(pixels);
  let edgeSamples = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (!inside[i] || settled?.[i]) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx * 2, ny = y + dy * 2;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const ox = x + dx, oy = y + dy;
      if (ox < 0 || oy < 0 || ox >= width || oy >= height || inside[oy * width + ox]) continue;
      const out = (ny * width + nx) * 4, at = i * 4;
      if (source[out + 3] === 0 || !sameSurfaceUnderLight(source, out, generated, at)) continue;
      for (let c = 0; c < 3; c++) offset[c][i] = offset[c][i]! + source[out + c]! - generated[at + c]!;
      weight[i] = weight[i]! + 1;
      edgeSamples++;
    }
  }
  if (edgeSamples === 0) return { pixels: generated, edgeSamples };
  const radius = Math.max(4, Math.round(rampPx / 2));
  const den = boxMeanPlane(weight, width, height, radius);
  const fields = offset.map(plane => boxMeanPlane(plane, width, height, radius));
  const distance = insideDistance(inside, width, height);
  const out = new Uint8Array(generated);
  for (let i = 0; i < pixels; i++) {
    if (!inside[i] || distance[i]! > rampPx || den[i]! <= 1e-3) continue;
    // Beside settled pixels an edge has few samples left: without this the last of them stops at its window in a visible line.
    const fade = (1 - (distance[i]! - 1) / rampPx) * (settled ? Math.min(1, 2 * den[i]! * (2 * radius + 1)) : 1);
    if (fade <= 0) continue;
    for (let c = 0; c < 3; c++) {
      const value = generated[i * 4 + c]! + fade * fields[c]![i]! / den[i]!;
      out[i * 4 + c] = value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
    }
  }
  return { pixels: out, edgeSamples };
}

/** Box mean of a plane, radius `r`, via an integral image. */
function boxMeanPlane(plane: Float32Array, width: number, height: number, r: number): Float32Array {
  const w1 = width + 1, integral = new Float64Array(w1 * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) { row += plane[y * width + x]!; integral[(y + 1) * w1 + x + 1] = integral[y * w1 + x + 1]! + row; }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(width, x + r + 1), y1 = Math.min(height, y + r + 1);
    out[y * width + x] = (integral[y1 * w1 + x1]! - integral[y0 * w1 + x1]! - integral[y1 * w1 + x0]! + integral[y0 * w1 + x0]!) / ((x1 - x0) * (y1 - y0));
  }
  return out;
}

function misaligned(check: string, values: Readonly<Record<string, number>>, message: string = PIXEL_LOCK_COPY.misalignedCandidate): ImageServiceFailure {
  const measured = Object.entries(values).map(([key, value]) => `${key}=${Math.round(value * 100) / 100}`).join(', ');
  return new ImageServiceFailure('invalid', 'sent', `${message} [check ${check}: ${measured}]`, undefined, 'misaligned-candidate');
}

/**
 * Hardware must never be invented or deleted by a paid removal. Audits the locked result against the target source
 * inside the write scope (auditHardwareInventory, summary mode: bounded at any size, fails closed when it cannot run)
 * and refuses with the named check `hardware-inventory`. The whole write scope is treated as occluded for the
 * through-ink and clone checks (the mark's extent is not known here), and as visible for repeated hardware unless a
 * soft-zone core names the mark. A lattice site under a cover the source never showed may still be left plain.
 */
export function refuseChangedHardware(
  targetSource: Uint8Array,
  result: Uint8Array,
  lockMask: Uint8Array,
  width: number,
  height: number,
  context: Readonly<{ frame: Uint8Array; frameWidth: number; frameHeight: number; focus: GeminiFocusWindow | null; core: Uint8Array | null }>,
): Record<string, number> {
  const pixels = width * height;
  const scope = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) if (lockMask[i * 4 + 3]! > 0) scope[i] = 255;
  const audit = auditHardwareInventory({
    source: { width, height, data: targetSource },
    draft: { width, height, data: result },
    authorizedWriteMask: scope,
    overlayMask: scope,
    markCore: context.core ?? new Uint8Array(pixels),
    retainRasters: false,
    ...(context.focus ? { fullFrameContext: { raster: { width: context.frameWidth, height: context.frameHeight, data: context.frame }, x: context.focus.x, y: context.focus.y } } : {}),
  });
  const { stats } = audit;
  const values = {
    unaudited: stats.unaudited, erased: stats.erasedCount, duplicated: stats.duplicatedCount, invented: stats.hallucinatedCount,
    latticeRemoved: stats.latticeRemoved, latticeAdded: stats.latticeAdded,
  };
  if (Object.values(values).some(value => value > 0)) {
    const measured = Object.entries(values).filter(([, value]) => value > 0).map(([key, value]) => `${key}=${value}`).join(', ');
    throw new ImageServiceFailure('invalid', 'sent', `The result changed the product's hardware in the marked area. [check hardware-inventory: ${measured}]`, undefined, 'overlay-structure-changed');
  }
  return { hardwareInventoryChecked: 1, hardwareInventoryTiles: stats.tiles, ...(stats.latticeFitted ? { hardwareLatticeFitted: 1 } : {}) };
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
  return smoothBoundarySteps(data, mask, width, height).mean;
}

/** Mean and 95th percentile of the RGB seam jumps `smoothBoundaryStepMean` averages. */
function smoothBoundarySteps(data: Uint8Array, mask: Uint8Array, width: number, height: number): { mean: number; p95: number; samples: number } {
  let sum = 0, count = 0;
  const histogram = new Uint32Array(256);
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
        const step = rgbStepAt(data, p, 4 * q);
        sum += step;
        histogram[step]!++;
        count++;
      }
    }
  }
  let p95 = 0;
  for (let seen = histogram[0]!; seen < Math.ceil(0.95 * count);) seen += histogram[++p95]!;
  return { mean: count > 0 ? sum / count : 0, p95, samples: count };
}

/** Edit-zone split for soft-zone weighting: one byte per target pixel, nonzero = inside. */
export interface GenerativeSoftZone {
  /** The tight core (the matte the model was asked to change); always taken from the generated pixels. */
  readonly core: Uint8Array;
  /** Pixels no write may touch (eroded product, on-product text, person marks), subtracted from zone and core. */
  readonly protectedPixels?: Uint8Array | null;
  /** The whole area the reply may be written over, when that is not the mask it was sent with (`pasteBackArea`). */
  readonly paste?: Uint8Array;
}

/** The blue plane of an encoded soft zone, or null when it names no paste-back area (then the mask itself is it). */
export function softZonePastePlane(rgba: Uint8Array): Uint8Array | null {
  const paste = Uint8Array.from({ length: rgba.length / 4 }, (_, i) => rgba[i * 4 + 2] ? 255 : 0);
  return paste.some(Boolean) ? paste : null;
}

/**
 * The masks a reply is composed with. A removal may be written over a wider area than the mask it was sent with, or keep
 * out of a part of it; `paste` (target grid) replaces that mask from here on. It is cropped to the window the reply
 * covers, so nothing is ever written where there is no reply. Call it only once the request is built.
 */
export function pasteBackArea<T extends Readonly<{ source: Uint8Array; mask: Uint8Array | null; width: number; height: number }>>(
  sent: Readonly<{ mask: Uint8Array | null; target: T; focus: Readonly<{ x: number; y: number }> | null; width: number }>, paste: Uint8Array | null | undefined,
): { mask: Uint8Array | null; target: T } {
  const { mask, target, focus, width } = sent;
  if (!paste || !mask || !target.mask || paste.length !== target.width * target.height) return { mask, target };
  // The area is the mask itself: keep the mask as it was sent, with any soft edge it has.
  if (paste.every((value, i) => !value === !target.mask![i * 4 + 3])) return { mask, target };
  const window = new Uint8Array(target.mask.length), full = focus ? new Uint8Array(mask.length) : window;
  for (let i = 0; i < paste.length; i++) {
    if (!paste[i]) continue;
    window.fill(255, i * 4, i * 4 + 4);
    const at = focus ? ((focus.y + Math.floor(i / target.width)) * width + focus.x + i % target.width) * 4 : i * 4;
    full.fill(255, at, at + 4);
  }
  return { mask: full, target: { ...target, mask: window } };
}

/** Levels within which a reply pixel counts as having kept the photo, when a whole-crop tone correction is judged. */
const DRIFT_MATCHED_LEVELS = 12;
/**
 * How far a tone correction may raise the mean error (levels) of the zone pixels where the reply already matched the photo.
 * The correction is fitted on the ring around the zone; where that ring is another surface (a bright wall around dark
 * wood), it lifts the zone into a grey ghost. Measured on 69 saved replies: see ADR 0228.
 */
const DRIFT_MAX_ZONE_ERROR_RISE = 1.5;

/** Mean error, in levels per channel, of `pixels` against the photo over the soft zone's pixels that `reply` kept. */
function matchedZoneError(source: Uint8Array, reply: Uint8Array, pixels: Uint8Array, mask: Uint8Array, softZone: GenerativeSoftZone): number {
  let sum = 0, count = 0;
  for (let i = 0; i < softZone.core.length; i++) {
    if (!mask[i * 4 + 3] || softZone.core[i] || softZone.protectedPixels?.[i] || maxChannelStep(source, reply, i) > DRIFT_MATCHED_LEVELS) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(pixels[i * 4 + c]! - source[i * 4 + c]!);
    count += 3;
  }
  return count ? sum / count : 0;
}

const SOFT_ZONE_RING_PX = 6;
const SOFT_ZONE_SIGMA_FLOOR = 1;
/** Soft-zone weight ramp in ring-noise sigmas: 0 at or below the low end, 1 at or above the high end, smoothstep between. */
const SOFT_ZONE_WEIGHT_LOW_SIGMA = 2;
const SOFT_ZONE_WEIGHT_HIGH_SIGMA = 4;
/** The per-pixel departure is averaged over this radius inside the soft zone so carrier noise cannot dither the ramp. */
const SOFT_ZONE_DIFF_RADIUS = 2;
/** Below this many clean ring samples the noise estimate is not trusted and no soft-zone pixel is taken. */
const SOFT_ZONE_MIN_RING_SAMPLES = 64;
const SRGB_TO_LINEAR = Float64Array.from({ length: 256 }, (_, byte) => srgbToLinearChannel(byte / 255));

function maxChannelStep(a: Uint8Array, b: Uint8Array, pixel: number): number {
  const p = pixel * 4;
  return Math.max(Math.abs(a[p]! - b[p]!), Math.abs(a[p + 1]! - b[p + 1]!), Math.abs(a[p + 2]! - b[p + 2]!));
}

/** Mean of `values` over the `radius` box, counting only pixels where `on` is set (0 where none are). */
function maskedBoxMean(values: Float32Array, on: Uint8Array, width: number, height: number, radius: number): Float32Array {
  const horizontalSum = new Float32Array(values.length), horizontalCount = new Uint16Array(values.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let sum = 0, count = 0;
      for (let dx = Math.max(0, x - radius); dx <= Math.min(width - 1, x + radius); dx++) {
        if (on[row + dx]) { sum += values[row + dx]!; count++; }
      }
      horizontalSum[row + x] = sum;
      horizontalCount[row + x] = count;
    }
  }
  const out = new Float32Array(values.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0, count = 0;
    for (let dy = Math.max(0, y - radius); dy <= Math.min(height - 1, y + radius); dy++) {
      sum += horizontalSum[dy * width + x]!;
      count += horizontalCount[dy * width + x]!;
    }
    out[y * width + x] = count ? sum / count : 0;
  }
  return out;
}

const SOFT_ZONE_RIM_FULL_PX = 2;
const SOFT_ZONE_RIM_FADE_PX = 6;
/**
 * Weight that carries the generated surface across the core's own rim: 1 within SOFT_ZONE_RIM_FULL_PX (Chebyshev) of
 * the core, smoothstep down to 0 at SOFT_ZONE_RIM_FADE_PX. The mark's anti-aliased edge and contact shadow sit there
 * below the noise ramp, and a sub-threshold carrier offset would otherwise step exactly on the mark's outline.
 */
function coreRimWeights(core: Uint8Array, inZone: Uint8Array, width: number, height: number): Float32Array {
  const weights = new Float32Array(core.length);
  let ring: Uint8Array = Uint8Array.from(core, value => value ? 1 : 0);
  for (let d = 1; d <= SOFT_ZONE_RIM_FADE_PX; d++) {
    const next = dilateSquare(ring, width, height, 1);
    const t = d <= SOFT_ZONE_RIM_FULL_PX ? 1 : 1 - (d - SOFT_ZONE_RIM_FULL_PX) / (SOFT_ZONE_RIM_FADE_PX - SOFT_ZONE_RIM_FULL_PX);
    const w = t * t * (3 - 2 * t);
    for (let i = 0; i < core.length; i++) if (next[i] && !ring[i] && inZone[i]) weights[i] = w;
    // Grow only through the zone so the rim never jumps a protected part or the zone edge.
    ring = Uint8Array.from(next, (value, i) => value && (inZone[i] || ring[i]) ? 1 : 0);
  }
  return weights;
}

/** Radius of the local carrier offset read where the generated and kept source surfaces meet. */
const SOFT_ZONE_OFFSET_PER_1024 = 32;
const SOFT_ZONE_OFFSET_MIN_PX = 12;
/** Below this share of agreeing samples in the offset window the offset fades out (a large core's interior). */
const SOFT_ZONE_OFFSET_MIN_SHARE = 0.05;

/**
 * Local carrier offset (signed, per channel, 3 values per pixel) read on the surface where the generated pixels and the
 * kept source agree within noise: kept soft-zone pixels and the agreeing part of the ring outside the zone. A global drift fitted on
 * the outer ring can lift a dark part of the crop by several levels; the kept source there is not lifted, so the
 * written path (a removed cable) read as a lighter band (live check 10). Fades out where too few samples are near.
 */
function meetingBandOffset(source: Uint8Array, generated: Uint8Array, weights: Float32Array, inZone: Uint8Array, ring: Uint8Array, width: number, height: number, radius: number): Float32Array {
  const pixels = width * height, on = new Float32Array(pixels);
  const diff = [new Float32Array(pixels), new Float32Array(pixels), new Float32Array(pixels)] as const;
  for (let i = 0; i < pixels; i++) {
    if (!(inZone[i] && weights[i]! <= 0) && !ring[i]) continue;
    on[i] = 1;
    for (let c = 0; c < 3; c++) diff[c][i] = source[i * 4 + c]! - generated[i * 4 + c]!;
  }
  const share = boxMeanPlane(on, width, height, radius);
  const fields = diff.map(plane => boxMeanPlane(plane, width, height, radius));
  const offset = new Float32Array(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    if (!inZone[i] || share[i]! <= 0) continue;
    const confidence = Math.min(1, share[i]! / SOFT_ZONE_OFFSET_MIN_SHARE);
    for (let c = 0; c < 3; c++) offset[i * 3 + c] = confidence * fields[c]![i]! / share[i]!;
  }
  return offset;
}

/**
 * Soft-zone weighting. Inside zone minus core, each pixel's departure of the generated pixel from the source (signed,
 * averaged over a 2 px radius inside the soft zone) is read against the ring noise sigma (the same averaged residual on
 * the clean ring just outside the zone, measured before any lock): the generated pixel is taken with a smoothstep weight
 * that is 0 at or below 2 sigma and 1 at or above 4 sigma, mixed with the source in linear light. So a cast shadow or halo
 * the core matte missed is removed, its faint tail fades into the source with no step, and quiet surface keeps its
 * source bytes. The core is always taken; protected pixels are never in the result. Pass the generated pixels after
 * drift correction. With fewer than 64 clean ring samples no soft-zone pixel is taken. Returns the write scope (one byte
 * per pixel) and `generated` with the partial weights already mixed in (a new array), for the later stages.
 */
export function weightGenerativeSoftZone(source: Uint8Array, generated: Uint8Array, zone: Uint8Array, softZone: GenerativeSoftZone, width: number, height: number): { write: Uint8Array; generated: Uint8Array; measurements: Record<string, number> } {
  const pixels = width * height, { core, protectedPixels } = softZone;
  if (zone.length !== pixels || core.length !== pixels || protectedPixels && protectedPixels.length !== pixels
    || source.length !== pixels * 4 || generated.length !== pixels * 4) throw new Error('Soft-zone masks must use the target grid.');
  const inZone = Uint8Array.from(zone, (value, i) => value && !protectedPixels?.[i] && source[i * 4 + 3] ? 1 : 0);
  const grownZone = dilateSquare(inZone, width, height, SOFT_ZONE_RING_PX);
  const ring = Uint8Array.from(grownZone, (value, i) => value && !zone[i] && !protectedPixels?.[i] && source[i * 4 + 3] ? 1 : 0);
  const soft = Uint8Array.from(inZone, (value, i) => value && !core[i] ? 1 : 0);
  // Signed per-channel departures, averaged over a small box separately inside the soft zone and on the clean ring: a
  // cast shadow is low-frequency and survives the average, carrier noise does not, and the ring sigma is measured on the
  // same averaged signal so the two are comparable.
  const departure = new Float32Array(pixels), ringResidual = new Float32Array(pixels);
  const signed = [0, 1, 2].map(() => new Float32Array(pixels));
  for (let i = 0; i < pixels; i++) {
    if (!soft[i] && !ring[i]) continue;
    for (let c = 0; c < 3; c++) signed[c]![i] = generated[i * 4 + c]! - source[i * 4 + c]!;
  }
  for (const channel of signed) {
    const inside = maskedBoxMean(channel, soft, width, height, SOFT_ZONE_DIFF_RADIUS);
    const outside = maskedBoxMean(channel, ring, width, height, SOFT_ZONE_DIFF_RADIUS);
    for (let i = 0; i < pixels; i++) {
      if (soft[i]) departure[i] = Math.max(departure[i]!, Math.abs(inside[i]!));
      else if (ring[i]) ringResidual[i] = Math.max(ringResidual[i]!, Math.abs(outside[i]!));
    }
  }
  const residuals: number[] = [];
  for (let i = 0; i < pixels; i++) if (ring[i]) residuals.push(ringResidual[i]!);
  const trusted = residuals.length >= SOFT_ZONE_MIN_RING_SAMPLES;
  residuals.sort((a, b) => a - b);
  const median = residuals.length ? residuals[residuals.length >> 1]! : 0;
  const sigma = Math.max(SOFT_ZONE_SIGMA_FLOOR, 1.4826 * median);
  const low = SOFT_ZONE_WEIGHT_LOW_SIGMA * sigma, high = SOFT_ZONE_WEIGHT_HIGH_SIGMA * sigma;
  const write = new Uint8Array(pixels), weighted = generated.slice();
  const rimWeight = coreRimWeights(core, inZone, width, height);
  const weights = new Float32Array(pixels);
  for (let i = 0; i < pixels; i++) {
    if (!inZone[i]) continue;
    if (core[i]) { weights[i] = 1; continue; }
    const t = Math.min(1, Math.max(0, (departure[i]! - low) / (high - low)));
    weights[i] = trusted ? Math.max(t * t * (3 - 2 * t), rimWeight[i]!) : 0;
  }
  // Only ring pixels where the carrier agrees with the source within the ramp's low end: a shadow running out of the
  // zone differs there by design and would drag the offset dark.
  const agreeingRing = Uint8Array.from(ring, (value, i) => value && ringResidual[i]! <= low ? 1 : 0);
  const offset = meetingBandOffset(source, generated, weights, inZone, agreeingRing, width, height, Math.max(SOFT_ZONE_OFFSET_MIN_PX, Math.round(SOFT_ZONE_OFFSET_PER_1024 * Math.max(width, height) / 1024)));
  let kept = 0, takenCount = 0, coreCount = 0, offsetSum = 0;
  for (let i = 0; i < pixels; i++) {
    if (!inZone[i]) continue;
    const weight = weights[i]!;
    if (weight <= 0) { kept++; continue; }
    write[i] = 255;
    if (core[i]) coreCount++; else takenCount++;
    offsetSum += Math.abs(offset[i * 3]!) + Math.abs(offset[i * 3 + 1]!) + Math.abs(offset[i * 3 + 2]!);
    for (let c = 0; c < 3; c++) {
      const p = i * 4 + c;
      const corrected = Math.min(255, Math.max(0, generated[p]! + offset[i * 3 + c]!));
      weighted[p] = weight >= 1 ? Math.round(corrected)
        : Math.round(linearToSrgbChannel((1 - weight) * SRGB_TO_LINEAR[source[p]!]! + weight * srgbToLinearChannel(corrected / 255)) * 255);
    }
  }
  const softZoneOffsetMean = Math.round(offsetSum / Math.max(1, (coreCount + takenCount) * 3) * 100) / 100;
  return { write, generated: weighted, measurements: { softZoneCore: coreCount, softZoneTaken: takenCount, softZoneKept: kept, softZoneOffsetMean, softZoneSigma: Math.round(sigma * 100) / 100, softZoneRingSamples: residuals.length } };
}

/**
 * Mask and per-pixel weight for the exterior-ring grain. Without a soft zone: the write scope and the restoration weight.
 * With one (`zone` = the whole soft zone, RGBA alpha): the ring statistics are read outside the zone, because kept source
 * inside it (shadow edges, pores) is no clean exterior, and the weight is zero wherever the scope did not write.
 */
export function ringGrainScope(lockMask: Uint8Array, zone: Uint8Array | null, generatedWeight: Float32Array | undefined): { mask: Uint8Array; generatedWeight: Float32Array | undefined } {
  if (!zone || zone.length !== lockMask.length) return { mask: lockMask, generatedWeight };
  const weight = Float32Array.from({ length: lockMask.length / 4 }, (_, i) => lockMask[i * 4 + 3]! > 0 ? generatedWeight?.[i] ?? 1 : 0);
  return { mask: zone, generatedWeight: weight };
}

function alphaMask(plane: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(plane.length * 4);
  for (let i = 0; i < plane.length; i++) if (plane[i]) rgba[i * 4 + 3] = 255;
  return rgba;
}

/** A copy of the full-frame paste mask that also admits the pixels `added` marks on the focus window. */
function widenFocusMask(mask: Uint8Array, added: Uint8Array, focus: GeminiFocusWindow, width: number): Uint8Array {
  const out = mask.slice();
  for (let y = 0; y < focus.height; y++) for (let x = 0; x < focus.width; x++) {
    if (added[y * focus.width + x]) { const at = ((y + focus.y) * width + x + focus.x) * 4; out.fill(255, at, at + 4); }
  }
  return out;
}

export interface GenerativeZoneComposition {
  /** Target-grid source (RGBA). */
  readonly source: Uint8Array;
  /** The registered generated candidate on the same grid (RGBA); never mutated. */
  readonly candidate: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Authorised write zone, one byte per pixel (nonzero = inside). */
  readonly zone: Uint8Array;
  /** Tight core; when given, zone minus core is weighted by `weightGenerativeSoftZone`. Without it the whole zone is core. */
  readonly core?: Uint8Array | null;
  readonly protectedPixels?: Uint8Array | null;
  /** Flat-area noise sigma for the seam solver and grain; computed from the source when omitted. */
  readonly sigmaFlat?: number | null;
  /** Drift reference when the model saw a transported surround rather than `source` (defaults to `source`). */
  readonly driftReference?: Uint8Array | null;
  /** Caller's drift acceptance on (uncorrected, corrected) candidates; defaults to the inner seam mean/p95 check. */
  readonly acceptDrift?: (raw: Uint8Array, corrected: Uint8Array) => boolean;
  /** Caller's seam-blend acceptance on (unblended, blended) composites; defaults to the inner seam mean/p95 check. */
  readonly acceptBlend?: (unblended: Uint8Array, blended: Uint8Array) => boolean;
}

/**
 * The one composition every paid return shares after registration: ring-only drift correction, soft-zone weighting,
 * B13 screened-Poisson seam blend, ring grain (inward feather 0), the hallucination measure, and the pixel lock that
 * restores every byte outside the write scope (outsideWrites is counted, and is 0 by construction).
 */
export function composeGenerativeZone(input: GenerativeZoneComposition): { pixels: Uint8Array; write: Uint8Array; measurements: Record<string, number> } {
  const { source, candidate, width, height, zone, protectedPixels } = input;
  const pixels = width * height;
  if (source.length !== pixels * 4 || candidate.length !== pixels * 4 || zone.length !== pixels
    || protectedPixels && protectedPixels.length !== pixels || input.core && input.core.length !== pixels) {
    throw new Error('Generative zone composition inputs must share the target grid.');
  }
  const editable = Uint8Array.from(zone, (value, i) => value && !protectedPixels?.[i] && source[i * 4 + 3] ? 255 : 0);
  const measurements: Record<string, number> = {};
  const drift = correctGenerativeDrift(input.driftReference ?? source, candidate, alphaMask(editable), width, height, {
    apply: true, ringOnly: true, ...GENERATIVE_DRIFT_RING_LIMITS,
  });
  // The ring fit cannot tell a whole-carrier shift from an exterior-only one; keep the correction only where it
  // lowers the inner seam against the source (an exterior-only shift would otherwise move a correct interior).
  let driftApplied = drift.measurements.driftSkipCode === DRIFT_SKIP_CODE.applied || drift.measurements.driftSkipCode === DRIFT_SKIP_CODE.localShift;
  if (driftApplied && input.acceptDrift) {
    driftApplied = input.acceptDrift(candidate, drift.pixels);
  } else if (driftApplied) {
    const seamOf = (pixelsIn: Uint8Array) => {
      const trial = source.slice();
      for (let i = 0; i < pixels; i++) if (editable[i]) trial.set(pixelsIn.subarray(i * 4, i * 4 + 3), i * 4);
      return smoothBoundarySteps(trial, editable, width, height);
    };
    const before = seamOf(candidate), after = seamOf(drift.pixels);
    measurements.driftSeamBefore = Math.round(before.mean * 100) / 100;
    measurements.driftSeamAfter = Math.round(after.mean * 100) / 100;
    // Both the typical and the worst seam steps must not grow (a mean-only win can hide a panel moved off tone).
    driftApplied = before.samples >= 32 && after.mean < before.mean && after.p95 <= before.p95;
  }
  Object.assign(measurements, drift.measurements, { driftApplied: driftApplied ? 1 : 0 });
  let generated = driftApplied ? drift.pixels : (drift.pixels.fill(0), candidate.slice());
  let write: Uint8Array = editable;
  if (input.core) {
    const weighted = weightGenerativeSoftZone(source, generated, editable, { core: input.core, protectedPixels }, width, height);
    generated.fill(0);
    generated = weighted.generated;
    write = weighted.write;
    Object.assign(measurements, weighted.measurements);
  }
  const composite = source.slice();
  for (let i = 0; i < pixels; i++) if (write[i]) composite.set(generated.subarray(i * 4, i * 4 + 3), i * 4);
  generated.fill(0);
  const sigmaFlat = input.sigmaFlat ?? computePhotoPhysicsProfile({ width, height, data: source }).sigmaFlat;
  const poisson = screenedPoissonBlend({ width, height, data: composite }, write, sigmaFlat !== null ? { sigmaFlat } : undefined);
  measurements.seamBlendBoundarySamples = poisson.boundarySamples;
  measurements.seamBlendDrivenSamples = poisson.drivenSamples;
  // Keep the blend only where it measurably improves the seam (an ink fringe outside the zone must not pull the plate).
  let blendApplied = poisson.raster.data !== composite;
  if (blendApplied) {
    if (input.acceptBlend) blendApplied = input.acceptBlend(composite, poisson.raster.data);
    else {
      const before = smoothBoundarySteps(composite, write, width, height), after = smoothBoundarySteps(poisson.raster.data, write, width, height);
      blendApplied = before.samples >= 32 && after.mean < before.mean && after.p95 <= before.p95;
    }
  }
  measurements.seamBlendApplied = blendApplied ? 1 : 0;
  const blended = blendApplied ? poisson.raster.data.slice() : composite;
  const writeRgba = alphaMask(write);
  const grain = applyGenerativeRingGrain(source, blended, writeRgba, width, height, sigmaFlat !== null ? { physics: { sigmaFlat } } : undefined);
  if (grain.addedSigma > 0) measurements.grainAppliedSigma = Math.round(grain.addedSigma * 1e6) / 1e6;
  const hallucination = measureGenerativeHallucination({ width, height, data: source }, { width, height, data: blended }, writeRgba);
  measurements.hallucinationChecksRun = 1;
  measurements.isolatedEdgeComponents = hallucination.isolatedEdgeComponents;
  measurements.hallucinationFlagged = hallucination.hallucinationFlagged ? 1 : 0;
  // Pixel lock: only the write scope's RGB may differ from the source; alpha is always the source's.
  const output = source.slice();
  let outsideWrites = 0;
  for (let i = 0; i < pixels; i++) if (write[i]) output.set(blended.subarray(i * 4, i * 4 + 3), i * 4);
  for (let i = 0; i < pixels; i++) if (!write[i] && maxChannelStep(source, output, i) !== 0) outsideWrites++;
  measurements.outsideWrites = outsideWrites;
  return { pixels: output, write, measurements };
}

/** Off by default; docs/adr/0322-draft-adr-fin-pasteback-a-followed-shadow-gets-its-light.md says what blocks it. */
const FOLLOW_LIFTED_SHADOWS = false;

/**
 * The post-decode pipeline: drift measurement, the mask paste-back, screened-Poisson seam integration,
 * detail and spectral grain restoration, the detail guard, the focus-window paste and the optional gate.
 */
export function composePaidCarrierResult(input: PaidCarrierComposition): PaidCarrierResult {
  if (!input.follow?.some(share => share > 0)) return composeOnce(input);
  if (!(input.followShadows ?? FOLLOW_LIFTED_SHADOWS)) {
    const plain = composeOnce({ ...input, follow: null });
    return { ...plain, measurements: { ...plain.measurements, followedShadowOff: 1 } };
  }
  // The later checks judge a followed shadow's pixels too, and may refuse a reply they accept without them. Following is
  // an extra, so it never costs the person a result. Composing wipes the reply, so the second try needs its own copy.
  const frame = input.frame.slice(), shadow = { followed: false };
  try {
    // A followed shadow is dropped before any check becomes a doubt.
    return composeOnce({ ...input, showDoubts: false }, shadow);
  } catch (error) {
    if (!(shadow.followed || input.showDoubts) || !(error instanceof ImageServiceFailure)) throw error;
    if (input.checkTrace) delete input.checkTrace.rejectedCheck;
    const plain = composeOnce({ ...input, frame, follow: null });
    return shadow.followed ? { ...plain, measurements: { ...plain.measurements, followedShadowDropped: 1, followedShadowStop: FOLLOW_STOP.refusedLater } } : plain;
  } finally {
    frame.fill(0);
  }
}

type PaidCarrierResult = { pixels: Uint8Array; measurements: Record<string, number>; facts: string; gate: CollateralGateReport | null };

function composeOnce(input: PaidCarrierComposition, followState?: { followed: boolean }): PaidCarrierResult {
  const { frame, source, width, height, focus, fullFrame, gateMode } = input;
  // Both grow together when the zone follows a lifted shadow: every later reader (soft zone, ring, locks) sees one zone.
  let { mask, target } = input;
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
  let softenedPixels: Uint8Array | null = null;
  let guarded: ReturnType<typeof guardGenerativeDetail>;
  let output: Uint8Array;
  const lockMeasurements: Record<string, number> = {};
  let doubts = 0;
  // A blank reply is no picture to show: the checks refuse it as they do for a caller that shows no doubts.
  const showDoubts = input.showDoubts === true && !isBlankReply(frame, target.source, target.mask, target.width * target.height);
  /** What a check found wrong with a whole, readable picture: told beside it when the caller shows doubts, else a refusal. */
  const doubt = (kind: PaidResultDoubtKind, failure: ImageServiceFailure): void => {
    if (!showDoubts) throw failure;
    doubts |= paidResultDoubtBit(kind);
  };
  try {
    const registrationRef = input.registrationReference ?? target.source;
    // Register pure global translation/scale before drift calibration and the strict alignment check (ADR 0163: never warps).
    let appliedGlobal = input.carrierRegistration ?? null;
    let candidateForDrift = frame;
    if (input.regionalPatch && !appliedGlobal) assertSourceFrame(frame, registrationRef, target.width, target.height, { width: target.width, x: 0, y: 0 });
    if (target.mask !== null) lockMeasurements.carrierRegistrationChecked = 1;
    // Regional removals check agreement outside a band around the matte and its shadow; the lock below still uses target.mask.
    const removalPatch = input.patchKind === 'remove' || input.patchKind === 'clean-plate';
    const checkRegion = input.regionalPatch && removalPatch && target.mask !== null
      ? removalCheckMask(target.source, target.mask, target.width, target.height) : null;
    const trace = input.checkTrace;
    if (checkRegion) {
      if (trace) Object.assign(trace, { checkBandPx: checkRegion.bandPx, checkShadowPixels: checkRegion.shadowPixels });
      lockMeasurements.removalCheckBandPx = checkRegion.bandPx;
      if (checkRegion.shadowPixels) lockMeasurements.removalCheckShadowPixels = checkRegion.shadowPixels;
    }
    const checkMask = checkRegion?.mask ?? target.mask;
    if (target.mask !== null && !appliedGlobal) {
      const preReg = registerGeminiCarrierFrame({
        candidate: frame,
        candidateWidth: target.width,
        candidateHeight: target.height,
        reference: registrationRef,
        mask: checkMask!,
        targetWidth: target.width,
        targetHeight: target.height,
        mapping: null,
        requireFarAgreement: input.regionalPatch,
      });
      appliedGlobal = preReg;
      if (trace) Object.assign(trace, { preRegReRegistered: Number(preReg.reRegistered), preRegShiftX: preReg.shiftX, preRegShiftY: preReg.shiftY, preRegScale: preReg.scale, preRegLossBefore: preReg.lossBefore, preRegLossAfter: preReg.lossAfter, preRegAnchors: preReg.anchorCount });
      if (preReg.reRegistered) {
        preRegisteredPixels = preReg.pixels;
        candidateForDrift = preReg.pixels;
      } else {
        preReg.pixels.fill(0);
      }
    }
    // Apply low-frequency exposure/white-balance carrier drift measured strictly on the boundary ring, never inside people.
    const softZone = input.softZone && target.mask !== null ? input.softZone : null;
    const croppedPeople = regions?.people.length ? cropPersonMasksForWindow(regions.people, width, height, focus) : [];
    const personMasks = softZone?.protectedPixels ? [...croppedPeople, softZone.protectedPixels] : croppedPeople.length ? croppedPeople : undefined;
    drift = correctGenerativeDrift(target.source, candidateForDrift, checkMask, target.width, target.height, {
      apply: input.driftMode !== 'measure',
      ringOnly: true,
      maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
      maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
      maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE,
      // By kind only: a request without one keeps the full correction, however it is worded.
      newContent: input.patchKind === 'add-integrate' || input.patchKind === 'outpaint-frame',
      ...(personMasks ? { personMasks } : {}),
    });
    if (softZone && removalPatch && drift.measurements.driftSkipCode === DRIFT_SKIP_CODE.applied) {
      const before = matchedZoneError(target.source, candidateForDrift, candidateForDrift, target.mask!, softZone);
      const after = matchedZoneError(target.source, candidateForDrift, drift.pixels, target.mask!, softZone);
      if (trace) Object.assign(trace, { driftZoneErrorBefore: before, driftZoneErrorAfter: after });
      // A reply that would be refused uncorrected (6 is the refusal below) keeps its correction: a tint beats losing it.
      if (after - before > DRIFT_MAX_ZONE_ERROR_RISE && drift.measurements.driftDeltaEOutsideBefore <= 6) {
        drift.pixels.set(candidateForDrift);
        drift = { pixels: drift.pixels, measurements: { ...drift.measurements,
          driftDeltaEOutsideAfter: drift.measurements.driftDeltaEOutsideBefore, driftSkipCode: DRIFT_SKIP_CODE.zoneWorse } };
      }
    }
    if (trace) Object.assign(trace, drift.measurements);
    if (input.regionalPatch && (drift.measurements.driftSkipCode === DRIFT_SKIP_CODE.uniformBoundaryRefused
      || drift.measurements.driftDeltaEOutsideAfter > 6)) {
      if (trace) trace.rejectedCheck = 'drift';
      doubt('tone', misaligned('drift', {
        driftSkipCode: drift.measurements.driftSkipCode, driftDeltaEOutsideAfter: drift.measurements.driftDeltaEOutsideAfter, limit: 6,
      }, 'The result could not match the surrounding tone.'));
    } else if (showDoubts && drift.measurements.driftSkipCode === DRIFT_SKIP_CODE.uniformBoundaryRefused) {
      // Elsewhere the worker's answer refuses this one (service.ts), unless it comes with its doubt.
      doubts |= paidResultDoubtBit('tone');
    }
    // After a spatially witnessed regional correction, the boundary check may refuse but cannot apply another shift.
    const registration = target.mask !== null
      ? alignCandidateToSourceOutsideMask(registrationRef, drift.pixels, checkMask!, target.width, target.height,
        input.regionalPatch && appliedGlobal?.reRegistered ? 0 : undefined)
      : { ok: true as const, pixels: drift.pixels, shiftX: 0, shiftY: 0, reRegistered: false, flatBand: false, bandMeanResidual: 0, texturedMeanResidual: 0, reason: null, message: null };
    if (trace) Object.assign(trace, { alignOk: Number(registration.ok), alignShiftX: registration.shiftX, alignShiftY: registration.shiftY, alignFlatBand: Number(registration.flatBand), alignBandMeanResidual: registration.bandMeanResidual, alignTexturedMeanResidual: registration.texturedMeanResidual });
    if (!registration.ok) {
      if (trace) trace.rejectedCheck = 'alignment-outside-mask';
      doubt('out-of-place', misaligned('alignment-outside-mask', {
        bandMeanResidual: registration.bandMeanResidual, texturedMeanResidual: registration.texturedMeanResidual, flatBand: Number(registration.flatBand),
      }, registration.message ?? PIXEL_LOCK_COPY.misalignedCandidate));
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
      if (trace) trace.rejectedCheck = 'textured-residual';
      doubt('out-of-place', misaligned('textured-residual', {
        lossAfter: appliedGlobal.lossAfter, anchorCount: appliedGlobal.anchorCount, limit: REGISTRATION_MAX_TEXTURED_RESIDUAL,
      }));
    }
    alignedPixels = registration.reRegistered ? registration.pixels : null;
    if (input.regionalPatch && target.mask !== null) {
      const residual = exteriorResidual(registrationRef, registration.pixels, checkMask!, target.width, target.height);
      lockMeasurements.registrationExteriorResidual = residual;
      if (trace) trace.exteriorResidual = residual;
      if (residual > 10 && trace) trace.rejectedCheck = 'exterior-residual';
      if (residual > 10) doubt('out-of-place', misaligned('exterior-residual', { residual, limit: 10 }));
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
    // People and protected pixels: the drift correction skipped them, and following never writes on them either.
    const untouched = input.follow && personMasks ? Uint8Array.from({ length: target.width * target.height }, (_, i) =>
      personMasks.some(person => person.length === target.width * target.height ? person[i] : person[i * 4 + 3]) ? 255 : 0) : null;
    // Elsewhere in the checked area the drift is already out, so the follower must not take it out a second time.
    const corrected = input.follow && drift.pixels.some((value, at) => value !== candidateForDrift[at])
      ? Uint8Array.from({ length: target.width * target.height }, (_, i) => untouched?.[i] ? 0 : checkMask![i * 4 + 3]!) : null;
    const following = checkRegion && input.follow ? followLiftedShadow({ source: target.source, generated: registration.pixels,
      zone: Uint8Array.from({ length: target.width * target.height }, (_, i) => target.mask![i * 4 + 3]!),
      follow: input.follow, protectedPixels: untouched, corrected, width: target.width, height: target.height }) : null;
    const followed = following?.followed ?? null;
    if (following) {
      // Whenever following ran the receipt says what it did, so a shadow left behind names the rule that left it.
      lockMeasurements.followedShadowPixels = following.pixels;
      if (following.stopped) lockMeasurements.followedShadowStop = following.stopped;
    }
    if (followed) {
      const zoneMask = target.mask!.slice();
      for (let i = 0; i < followed.length; i++) {
        if (!followed[i]) {
          // The rings read around the wider zone lie past the corrected area: they must see the reply without its drift too.
          if (!zoneMask[i * 4 + 3]) registration.pixels.set(following!.relit!.subarray(i * 4, i * 4 + 3), i * 4);
          continue;
        }
        zoneMask.fill(255, i * 4, i * 4 + 4);
        const share = input.follow![i]! / 255;
        for (let c = i * 4; c < i * 4 + 3; c++) registration.pixels[c] = Math.round(target.source[c]! + share * (following!.relit![c]! - target.source[c]!));
      }
      target = { ...target, mask: zoneMask };
      mask = focus && mask ? widenFocusMask(mask, followed, focus, width) : zoneMask;
      if (followState) followState.followed = true;
    }
    // Soft zone: narrow the write scope to core plus the soft-zone pixels the carrier really changed, minus protected.
    let lockMask = target.mask;
    let candidate = registration.pixels;
    if (softZone && target.mask !== null) {
      const zonePlane = Uint8Array.from({ length: target.width * target.height }, (_, i) => target.mask![i * 4 + 3]!);
      const weighted = weightGenerativeSoftZone(target.source, registration.pixels, zonePlane, softZone, target.width, target.height);
      lockMask = alphaMask(weighted.write);
      softenedPixels = candidate = weighted.generated;
      Object.assign(lockMeasurements, weighted.measurements);
    }
    // Integrate seams in linear light and restore detail/grain before the single inward lock.
    const pasted = pasteGeminiFullFrame(candidate, target.source, lockMask, target.width, target.height, 0);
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
    if (lockMask !== null) {
      authorizedMask = new Uint8Array(target.width * target.height);
      for (let i = 0; i < authorizedMask.length; i++) {
        if (lockMask[i * 4 + 3]! > 0) authorizedMask[i] = 255;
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
    // Regional removals: fade the step at every zone edge (band, protect cut, crop) into the zone.
    if (checkRegion && authorizedMask !== null) {
      const membrane = blendZoneEdgeMembrane(target.source, seamBlended, authorizedMask, target.width, target.height,
        Math.max(12, Math.round(32 * Math.max(target.width, target.height) / 1024)), followed);
      seamBlended = membrane.pixels;
      lockMeasurements.zoneEdgeMembraneSamples = membrane.edgeSamples;
    }
    restored = restoreGenerativeDetail(
      target.source,
      seamBlended,
      lockMask,
      target.width,
      target.height,
      preservationMode,
      { prompt, ...(input.patchKind !== undefined ? { intent } : {}), ...(physics ? { physics } : {}), skipGrain: lockMask !== null },
    );
    guarded = guardGenerativeDetail(target.source, restored.pixels, target.width, target.height, { prompt, ...(input.patchKind !== undefined ? { intent } : {}), mask: lockMask });
    input.checkpoint?.();
    output = guarded.pixels;
    if (lockMask !== null) {
      // Skip re-blending `target.source` across the inner 2 px for `remove` and `clean-plate` patches (where
      // `target.source` carries the erased mark right to the mask edge and feathering re-stamps a rim whether or not
      // Poisson ran) or when `target.source` itself carried a larger seam discontinuity than the Poisson-blended
      // result. Keep the spill check band at `GEMINI_PASTE_FEATHER_PIXELS` on regional patches so spill verdicts do
      // not shift when `inwardFeatherPx` is 0.
      const sourceHasBoundaryStep = poissonApplied && authorizedMask !== null
        && smoothBoundaryStepMean(target.source, authorizedMask, target.width, target.height)
          > smoothBoundaryStepMean(seamBlended, authorizedMask, target.width, target.height) + 1;
      const inwardFeatherPx = isRemovalPatch || sourceHasBoundaryStep ? 0 : GEMINI_PASTE_FEATHER_PIXELS;
      const locked = compositeWithInwardMaskLock(target.source, guarded.pixels, lockMask, target.width, target.height, inwardFeatherPx);
      const spill = detectBoundarySpillDiscontinuity(target.source, candidate, lockMask, target.width, target.height, locked.pixels, input.regionalPatch ? GEMINI_PASTE_FEATHER_PIXELS : 0);
      lockMeasurements.boundarySpillChecked = 1;
      if (spill.rejected) {
        if (trace) trace.rejectedCheck = 'boundary-spill';
        doubt('edge', new ImageServiceFailure('invalid', 'sent', spill.message ?? 'Candidate spilled across the locked region boundary.', undefined, 'boundary-spill-rejected'));
      }
      // Run exterior-ring spectral grain after the single inward feather with `inwardFeatherPx: 0` so feathering
      // neither re-blends erased pigment nor variance-damps boundary grain along thin masks.
      if (restored.grainEligible) {
        // A soft zone's write scope runs through kept source (shadow edges, grain), which is no clean exterior: the ring
        // statistics come from outside the whole zone and the grain lands only where the scope wrote (live check 10:
        // quilted shadow-edge stipple over the cable photo's dresser).
        const { mask: grainMask, generatedWeight } = ringGrainScope(lockMask, softZone ? target.mask : null, restored.generatedWeight);
        const grain = applyGenerativeRingGrain(target.source, locked.pixels, grainMask, target.width, target.height, {
          generatedWeight,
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
          lockMask,
        );
        lockMeasurements.hallucinationChecksRun = 1;
        lockMeasurements.isolatedEdgeComponents = report.isolatedEdgeComponents;
        if (trace) trace.isolatedEdgeComponents = report.isolatedEdgeComponents;
        if (report.hallucinationFlagged) {
          if (trace) trace.rejectedCheck = 'hallucination';
          doubt('something-new', new ImageServiceFailure('invalid', 'sent', 'The result adds unsupported detail in the marked area.', undefined, 'protected-product-check-failed'));
        }
        try {
          Object.assign(lockMeasurements, refuseChangedHardware(target.source, locked.pixels, lockMask, width, height,
            { frame: source, frameWidth: input.width, frameHeight: input.height, focus, core: softZone?.core ?? null }));
        } catch (error) {
          if (trace) trace.rejectedCheck = 'hardware-inventory';
          if (!(error instanceof ImageServiceFailure)) throw error;
          doubt(/\binvented=/u.test(error.message) ? 'something-new' : 'details', error);
        }
        // A neighbouring object inside the zone (a bowl beside the watch) must survive the removal: its own colour, where
        // the zone cuts it, must not be repainted as the surround. Runs only where the zone holds such a region;
        // otherwise nothing is measured and the call is unchanged.
        const objects = measureRemovalCollateralDraft(target.source, locked.pixels, target.mask!, lockMask, width, height, softZone);
        if (objects) {
          if (trace) Object.assign(trace, { collateralObjects: objects.regions.length, collateralObjectsErased: objects.erased,
            collateralObjectsDetail: objects.regions.map(r => `${r.kind[0]}${r.pixels}c${r.continuesOut}h${r.held.toFixed(2)}m${r.moved.toFixed(2)}:${r.lostShare.toFixed(2)}/${r.borderSpread.toFixed(2)}${r.erased ? '!' : ''}`).join(' ') });
          if (objects.erased > 0) {
            const worst = objects.regions.find(region => region.erased)!;
            if (trace) trace.rejectedCheck = COLLATERAL_OBJECT_ERASED;
            doubt('neighbour-gone', new ImageServiceFailure('invalid', 'sent', `The result erased a neighbouring object in the marked area. [check ${COLLATERAL_OBJECT_ERASED}: erased=${objects.erased}, kind=${worst.kind}, lostPixels=${worst.lostPixels}, lostShare=${Math.round(worst.lostShare * 100) / 100}]`, undefined, 'overlay-structure-changed'));
          }
        }
      }
      output = focus ? pasteGeminiFocusWindow(locked.pixels, source, mask!, focus, 0) : locked.pixels;
    }
  } finally { frame.fill(0); preRegisteredPixels?.fill(0); drift?.pixels.fill(0); alignedPixels?.fill(0); softenedPixels?.fill(0); }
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
    if (input.checkTrace) input.checkTrace.rejectedCheck = 'collateral-gate';
    doubt('surround', new ImageServiceFailure('invalid', 'sent', 'The result changed details outside the target.', undefined, 'protected-product-check-failed'));
  }
  const facts = [guarded.fact, gate ? collateralGateFact(gate) : ''].filter(Boolean).join(' ');
  return { pixels: output, measurements: { ...drift.measurements, ...lockMeasurements, ...restored.measurements, ...guarded.measurements, ...regionMeasurement, ...gateMeasurement, ...(doubts ? { [PAID_RESULT_DOUBT_MEASUREMENT]: doubts } : {}) }, facts, gate };
}
