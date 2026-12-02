import type { PixelRect, Raster, Rgb } from './layerProgramTypes';
import type { SceneModel, ScenePart } from './sceneModelTypes';

type RegionKind = 'text-plate' | 'lock-or-keypad' | 'face' | 'complex-product';
type Ink = Readonly<{ rgb: Rgb; opacity: number }>;
type FeasibilityClass = 'plausible-surface' | 'evidence-recoverable' | 'needs-clean-source';
type ReasonCode = 'surface' | 'through-ink' | 'registered-donor' | 'hardware-lattice'
  | 'occluded-text-plate' | 'occluded-lock-or-keypad' | 'occluded-face' | 'occluded-complex-product'
  | 'source-too-small';

export interface PatchFeasibilityInput {
  readonly sourceLongest: number;
  readonly enlargement?: number;
  readonly patch?: Readonly<{
    source: Raster;
    roi: PixelRect;
    matte: Uint8Array;
    /** The grounded ink support, before the write matte adds a repair collar. */
    core?: Uint8Array;
    sceneModel?: SceneModel | null;
    ink?: Ink;
    hasRegisteredSiblingDonor?: boolean;
    hasValidPeriodicHardwareLattice?: boolean;
  }>;
}

export interface PatchFeasibility {
  readonly feasibilityClass: FeasibilityClass;
  readonly reasonCode: ReasonCode;
  readonly metrics: Readonly<{
    transmittance: number | null;
    inkNullspaceSnr: number | null;
    boundaryPairs: number;
    occludedFraction: number | null;
  }>;
}

export function countPatchFeasibility(
  counters: { reached: number; classP: number; classE: number; classH: number },
  result: PatchFeasibility,
): void {
  counters.reached++;
  if (result.feasibilityClass === 'needs-clean-source') counters.classH++;
  else if (result.feasibilityClass === 'evidence-recoverable') counters.classE++;
  else counters.classP++;
}

const OPAQUE_TRANSMITTANCE = 0.12;
const MIN_SNR = 2.5;
const MIN_CORE = 224;

// An adjacent exterior sample predicts the substrate at the inside edge. Fit
// C = T * B + intercept with one T across channels and a separate intercept per channel.
function fitBoundary(source: Raster, roi: PixelRect, core: Uint8Array, ink: Ink | undefined) {
  const { width, height } = roi;
  const { data } = source;
  const background = [0, 0, 0];
  const observed = [0, 0, 0];
  const backgroundSquared = [0, 0, 0];
  const observedSquared = [0, 0, 0];
  const cross = [0, 0, 0];
  let pairs = 0;
  const addPair = (inside: number, outside: number) => {
    if (data[inside + 3] !== 255 || data[outside + 3] !== 255) return;
    pairs++;
    for (let channel = 0; channel < 3; channel++) {
      const b = data[outside + channel]!;
      const c = data[inside + channel]!;
      background[channel]! += b;
      observed[channel]! += c;
      backgroundSquared[channel]! += b * b;
      observedSquared[channel]! += c * c;
      cross[channel]! += b * c;
    }
  };
  // Scan a bounded number of rows and columns at full resolution so the sampling
  // grid never skips a thin or off-grid boundary on both sides of a transition.
  const rowStep = Math.ceil(height / 64);
  const columnStep = Math.ceil(width / 64);
  for (let y = 0; y < height; y += rowStep) {
    const row = y * width;
    const rgbaRow = ((roi.y + y) * source.width + roi.x) * 4;
    for (let x = 0; x < width; x++) {
      if (core[row + x]! < MIN_CORE) continue;
      const p = rgbaRow + x * 4;
      if (roi.x + x > 0 && (!x || !core[row + x - 1])) addPair(p, p - 4);
      if (roi.x + x + 1 < source.width && (x + 1 === width || !core[row + x + 1])) addPair(p, p + 4);
    }
  }
  for (let x = 0; x < width; x += columnStep) {
    const rgbaColumn = (roi.y * source.width + roi.x + x) * 4;
    for (let y = 0; y < height; y++) {
      const i = y * width + x;
      if (core[i]! < MIN_CORE) continue;
      const p = rgbaColumn + y * source.width * 4;
      if (roi.y + y > 0 && (!y || !core[i - width])) addPair(p, p - source.width * 4);
      if (roi.y + y + 1 < source.height && (y + 1 === height || !core[i + width])) addPair(p, p + source.width * 4);
    }
  }
  const mean = background.map(value => pairs ? value / pairs : 0);
  if (ink) return { pairs, mean, rgb: ink.rgb, transmittance: 1 - ink.opacity };
  if (pairs < 24) return { pairs, mean, rgb: null, transmittance: null };
  const inkAlongBoundary = observed.map(value => value / pairs);
  const uncertain = { pairs, mean, rgb: inkAlongBoundary, transmittance: null };

  let variance = 0, covariance = 0, residual = 0;
  for (let channel = 0; channel < 3; channel++) {
    variance += backgroundSquared[channel]! - background[channel]! * mean[channel]!;
    covariance += cross[channel]! - observed[channel]! * mean[channel]!;
    residual += observedSquared[channel]! - observed[channel]! ** 2 / pairs;
  }
  if (variance < pairs * 3 * 12 ** 2) return uncertain;
  const transmission = Math.min(1, Math.max(0, covariance / variance));
  const fitError = Math.sqrt(Math.max(0, residual - 2 * transmission * covariance + transmission ** 2 * variance) / (3 * pairs));
  if (fitError > 6 || transmission >= 0.98) return uncertain;
  const rgb = inkAlongBoundary.map((value, c) => (value - transmission * mean[c]!) / (1 - transmission));
  if (rgb.some(value => value < -2 || value > 257)) return uncertain;
  return { pairs, mean, rgb, transmittance: transmission };
}

function inkNullspaceSnr(
  source: Raster, roi: PixelRect, core: Uint8Array, step: number, rgb: readonly number[], mean: readonly number[],
): number | null {
  const dr = rgb[0]! - mean[0]!, dg = rgb[1]! - mean[1]!, db = rgb[2]! - mean[2]!;
  const normSquared = dr * dr + dg * dg + db * db;
  if (normSquared < 16 ** 2) return null;
  let pairs = 0, energy = 0;
  const addGradient = (p: number, q: number) => {
    const { data } = source;
    if (data[p + 3] !== 255 || data[q + 3] !== 255) return;
    const r = data[p]! - data[q]!, g = data[p + 1]! - data[q + 1]!, b = data[p + 2]! - data[q + 2]!;
    energy += Math.max(0, r * r + g * g + b * b - (r * dr + g * dg + b * db) ** 2 / normSquared);
    pairs++;
  };
  const { width, height } = roi;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = y * width + x;
      if (core[i]! < MIN_CORE) continue;
      const p = ((roi.y + y) * source.width + roi.x + x) * 4;
      if (x + 1 < width && core[i + 1]! >= MIN_CORE) addGradient(p, p + 4);
      if (y + 1 < height && core[i + width]! >= MIN_CORE) addGradient(p, p + source.width * 4);
    }
  }
  // A one-code-step gradient floor is conservative in the presence of sensor or codec noise.
  return pairs >= 24 ? Math.sqrt(energy / (2 * pairs)) : null;
}

function regionKind(part: ScenePart): RegionKind | null {
  if (part.unreliable || part.markCore || part.markTargets || part.provenance === 'tier1-mark-stroke') return null;
  if (part.kind === 'person' && /\bface\b/iu.test(part.label)) return 'face';
  if ((part.kind === 'hardware' || part.kind === 'product-subpart') && /\b(?:locks?|keypads?|cylinders?)\b/iu.test(part.label)) return 'lock-or-keypad';
  if (part.kind === 'label' || part.kind === 'text' && /\b(?:plate|nameplate|serial|stamp)\b/iu.test(part.label)) return 'text-plate';
  if (part.kind === 'product' && part.surface.kind === 'textured') return 'complex-product';
  return null;
}

function occludedFraction(part: ScenePart, kind: RegionKind, patch: NonNullable<PatchFeasibilityInput['patch']>,
  core: Uint8Array, ink: readonly number[]): number {
  const { source, roi, matte } = patch;
  const box = part.bounds.working;
  const left = Math.max(box.x, roi.x), right = Math.min(box.x + box.width, roi.x + roi.width);
  const top = Math.max(box.y, roi.y), bottom = Math.min(box.y + box.height, roi.y + roi.height);
  if (left >= right || top >= bottom) return 0;
  if (kind !== 'complex-product' && (left !== box.x || top !== box.y || right !== box.x + box.width || bottom !== box.y + box.height)) return 0;
  const partMask = part.mask.resolveWorkingMask();
  if (partMask.length !== source.width * source.height) return 0;
  const step = Math.max(1, Math.ceil(Math.max(box.width, box.height) / 64));
  let total = 0, covered = 0;
  for (let y = box.y; y < box.y + box.height; y += step) {
    for (let x = box.x; x < box.x + box.width; x += step) {
      const p = y * source.width + x;
      if (partMask[p]! < 128) continue;
      total++;
      if (x < left || x >= right || y < top || y >= bottom) continue;
      const i = (y - roi.y) * roi.width + x - roi.x;
      if (matte[i]! < MIN_CORE || core[i]! < MIN_CORE || source.data[p * 4 + 3] !== 255) continue;
      // A calibrated opacity by itself cannot turn gaps, glossy highlights, or protected cutouts into ink.
      if (Math.max(Math.abs(source.data[p * 4]! - ink[0]!), Math.abs(source.data[p * 4 + 1]! - ink[1]!),
        Math.abs(source.data[p * 4 + 2]! - ink[2]!)) <= 32) covered++;
    }
  }
  return total ? covered / total : 0;
}

function hasHardwareLattice(scene: SceneModel, part: ScenePart): boolean {
  const grid = part.grid;
  if (!grid || grid.rows * grid.cols < 3) return false;
  const cells = scene.getPartsByKind('hardware').filter(cell => !cell.unreliable && cell.grid?.gridId === grid.gridId);
  return new Set(cells.map(cell => `${cell.grid!.row}:${cell.grid!.col}`)).size >= 3;
}

/** Classifies admission evidence. Indeterminate photo optics leave the normal checked route available. */
export function classifyPatchFeasibility({ sourceLongest, enlargement = 1, patch }: PatchFeasibilityInput): PatchFeasibility {
  let transmittance: number | null = null;
  let inkNullspaceSnrValue: number | null = null;
  let boundaryPairs = 0;
  let fraction: number | null = null;
  const result = (feasibilityClass: FeasibilityClass, reasonCode: ReasonCode): PatchFeasibility => ({
    feasibilityClass, reasonCode,
    metrics: { transmittance, inkNullspaceSnr: inkNullspaceSnrValue, boundaryPairs, occludedFraction: fraction },
  });
  if (sourceLongest > 0 && sourceLongest < 400 && enlargement > 2.5) return result('needs-clean-source', 'source-too-small');
  if (!patch) return result('plausible-surface', 'surface');
  const { source, roi, matte, core = matte, sceneModel } = patch;
  if (roi.x < 0 || roi.y < 0 || roi.width <= 0 || roi.height <= 0
    || roi.x + roi.width > source.width || roi.y + roi.height > source.height
    || matte.length !== roi.width * roi.height || core.length !== matte.length || source.data.length !== source.width * source.height * 4) {
    return result('plausible-surface', 'surface');
  }
  const ink = patch.ink && patch.ink.opacity > 0 && patch.ink.opacity <= 1 ? patch.ink : undefined;
  const step = Math.max(1, Math.ceil(Math.sqrt(matte.length / 16_384)));
  const fit = fitBoundary(source, roi, core, ink);
  transmittance = fit.transmittance;
  boundaryPairs = fit.pairs;
  if (fit.rgb && fit.pairs >= 24) inkNullspaceSnrValue = inkNullspaceSnr(source, roi, core, step, fit.rgb, fit.mean);
  if (patch.hasRegisteredSiblingDonor) return result('evidence-recoverable', 'registered-donor');
  const scene = sceneModel?.source.width === source.width && sceneModel.source.height === source.height ? sceneModel : null;
  if (patch.hasValidPeriodicHardwareLattice) return result('evidence-recoverable', 'hardware-lattice');
  if (transmittance !== null && transmittance >= OPAQUE_TRANSMITTANCE
    || inkNullspaceSnrValue !== null && inkNullspaceSnrValue >= MIN_SNR) return result('evidence-recoverable', 'through-ink');
  if (scene && fit.rgb && transmittance !== null && transmittance < OPAQUE_TRANSMITTANCE
    && inkNullspaceSnrValue !== null && inkNullspaceSnrValue < MIN_SNR) {
    let recoverableByLattice = false;
    for (const part of scene.listParts()) {
      const kind = regionKind(part);
      if (!kind) continue;
      const covered = occludedFraction(part, kind, patch, core, fit.rgb);
      fraction = Math.max(fraction ?? 0, covered);
      if (kind === 'complex-product' ? covered <= 0.4 : covered !== 1) continue;
      if (kind === 'lock-or-keypad' && hasHardwareLattice(scene, part)) recoverableByLattice = true;
      else if (kind !== 'complex-product' || !part.surface.periodicity.isPeriodic) {
        return result('needs-clean-source', `occluded-${kind}`);
      }
    }
    if (recoverableByLattice) return result('evidence-recoverable', 'hardware-lattice');
  }
  return result('plausible-surface', 'surface');
}
