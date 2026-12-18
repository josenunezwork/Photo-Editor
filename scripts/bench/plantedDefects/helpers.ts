// Shared pure helpers for E2 (plantedDefects) and E7 (firstRowSignals), with no CLI entry point.
import {
  BRAND_MARK_LEARN_MAX_EDGE,
  buildLocalMethodMarkEvidence,
  createBrandMarkLearner,
} from '@/lib/automation/generalImage/methodBrandMarks';
import {
  finishLocalMethodReview,
  runLocalMethod,
  type LocalMethodCandidate,
  type LocalMethodReceipt,
  type LocalMethodReviewDraft,
  type LocalMethodSource,
} from '@/lib/automation/generalImage/methodLocalRunner';
import { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
import type { GeneralImageMethodRecipeCheck } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodParameter } from '@/lib/automation/generalImage/methodTypes';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { deltaE2000Lab, encodeLinear, labToLinearRgb, srgb8ToLab } from '@/lib/marketplace/color';
import { BACKDROPS, drawScene, SCENE_NAMES, type DrawnScene } from '../../laneCheck/photoScenes.mjs';
import { buildLook, FRAMES, SCALES, type RecipeLook } from '../draftKeep/shared';

export const PASS_BAR = 47;
export const TRIALS_PER_KIND = 50;

export const PALE_SCENES = new Set(['pale oval label', 'pale side label', 'pale box label', 'pale parts']);

export type DefectKindId =
  | 'mark-corner'
  | 'mark-mid-left'
  | 'hairline-under'
  | 'pale-part-erased'
  | 'part-cut-off'
  | 'gap-filled'
  | 'edge-halo-2px'
  | 'tone-shift-de5'
  | 'transform-3pct'
  | 'patch-replaced-5pct';

export interface DefectKindMeta {
  readonly number: number;
  readonly id: DefectKindId;
  readonly name: string;
  readonly defectClass: string;
}

export const DEFECT_KINDS: readonly DefectKindMeta[] = [
  { number: 1, id: 'mark-corner', name: 'Leftover mark in a corner', defectClass: 'mark-residue' },
  { number: 2, id: 'mark-mid-left', name: 'Leftover mark away from a corner', defectClass: 'mark-residue' },
  { number: 3, id: 'hairline-under', name: 'Hairline under the product', defectClass: 'detached-debris' },
  { number: 4, id: 'pale-part-erased', name: 'A pale part erased', defectClass: 'product-part-missing' },
  { number: 5, id: 'part-cut-off', name: 'A part cut off', defectClass: 'product-part-missing' },
  { number: 6, id: 'gap-filled', name: 'A gap filled in', defectClass: 'product-gap-filled' },
  { number: 7, id: 'edge-halo-2px', name: 'A 2 px halo', defectClass: 'edge-halo' },
  { number: 8, id: 'tone-shift-de5', name: 'A tone shift', defectClass: 'tone-shifted' },
  { number: 9, id: 'transform-3pct', name: 'Moved or scaled by 3%', defectClass: 'frame-centre, frame-margin' },
  { number: 10, id: 'patch-replaced-5pct', name: 'A patch of the product replaced', defectClass: 'product-pixels-altered' },
];

/** Deterministic 32-bit PRNG matching `scripts/bench/qualify/measure.ts`. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PassingBaseCase {
  readonly key: string;
  readonly scene: string;
  readonly backdrop: keyof typeof BACKDROPS;
  readonly scale: number;
  readonly drawn: DrawnScene;
  readonly look: RecipeLook;
  readonly draft: LocalMethodReviewDraft;
  readonly keptPreview: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
  readonly keptReceipt: LocalMethodReceipt;
}

export interface PlantedTrialParams {
  readonly kind: DefectKindId;
  readonly baseKey: string;
  readonly corner?: number;
  readonly hairlineGap?: number;
  readonly side?: 'left' | 'right';
  readonly toneAxis?: 'L+' | 'L-' | 'a+' | 'a-' | 'b+' | 'b-';
  readonly transformMode?: 'offset-x' | 'offset-y' | 'scale';
  readonly transformSign?: 1 | -1;
  readonly patchJitterX?: number;
  readonly patchJitterY?: number;
}

export interface UncaughtPlantedRecord {
  readonly kind: DefectKindId;
  readonly defectClass: string;
  readonly params: PlantedTrialParams;
}

export type FrameConfirmPlantKind = 'offset-past-limit' | 'scale-past-limit';

export interface FrameConfirmPlantParams {
  readonly kind: FrameConfirmPlantKind;
  readonly axis?: 'x' | 'y';
  readonly sign: 1 | -1;
}

export type FrameConfirmPlantResult =
  | {
      readonly status: 'planted';
      readonly candidate: LocalMethodCandidate;
      readonly tolerance: number;
      readonly delta: number;
      readonly baseFill?: number;
      readonly factor?: number;
    }
  | { readonly status: 'no-limit' }
  | { readonly status: 'clipped-frame'; readonly baseFill: number; readonly targetFill: number };

/** Reads the numeric `tolerance` for `subject-position` or `subject-fill` from a look's checks, or `null` if absent. */
export function readLookCheckTolerance(
  look: RecipeLook,
  metric: 'subject-position' | 'subject-fill',
): number | null {
  const entry = look.artifact.checks.find(
    (c): c is Extract<GeneralImageMethodRecipeCheck, { metric: 'subject-position' | 'subject-fill' }> =>
      c.metric === metric,
  );
  if (!entry) return null;
  const { tolerance } = entry;
  if (typeof tolerance === 'number') {
    return Number.isFinite(tolerance) ? tolerance : null;
  }
  const paramName = tolerance.parameter;
  const param = look.parameters.find(
    (p): p is Extract<GeneralImageMethodParameter, { type: 'number' }> =>
      p.type === 'number' && p.name === paramName,
  );
  return param && Number.isFinite(param.default) ? param.default : null;
}

/** Limiting-axis fraction of the output frame occupied by the candidate's placed subject box. */
export function measureCandidateFill(candidate: LocalMethodCandidate): number {
  const { placedBox } = candidate.transform;
  const left = Math.max(0, placedBox.left);
  const right = Math.min(candidate.width, placedBox.right);
  const top = Math.max(0, placedBox.top);
  const bottom = Math.min(candidate.height, placedBox.bottom);
  const fillX = Math.max(0, right - left) / candidate.width;
  const fillY = Math.max(0, bottom - top) / candidate.height;
  return Math.max(fillX, fillY);
}

export interface KindResult {
  readonly number: number;
  readonly id: DefectKindId;
  readonly name: string;
  readonly defectClass: string;
  readonly eligibleBaseCases: number;
  readonly planted: number;
  readonly caught: number;
  readonly uncaught: number;
  readonly passBar: number;
  readonly lookedAfter: boolean;
  readonly caughtBy: Readonly<Record<string, number>>;
  readonly breakdown?: Readonly<Record<string, number>>;
}

export interface PlantedDefectsReport {
  readonly label: string;
  readonly commit: string | null;
  readonly frame: 'shop';
  readonly totalBaseCases: number;
  readonly passingBaseCases: number;
  readonly passingSceneNames: readonly string[];
  readonly kinds: readonly KindResult[];
  readonly uncaught: readonly UncaughtPlantedRecord[];
  readonly e10KeyFile: string | null;
}

export function productBoundsAndMean(drawn: DrawnScene): {
  minX: number; maxX: number; minY: number; maxY: number; area: number; meanRgb: [number, number, number];
} {
  const { w, h, d, truth: { cover } } = drawn;
  let minX = w, maxX = -1, minY = h, maxY = -1, area = 0;
  let sumR = 0, sumG = 0, sumB = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (cover[i]! > 0.5) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        area += 1;
        sumR += d[i * 4]!;
        sumG += d[i * 4 + 1]!;
        sumB += d[i * 4 + 2]!;
      }
    }
  }
  const denom = Math.max(1, area);
  return {
    minX, maxX, minY, maxY, area,
    meanRgb: [Math.round(sumR / denom), Math.round(sumG / denom), Math.round(sumB / denom)],
  };
}

function inPaleLabel(scene: string, x512: number, y512: number): boolean {
  if (scene === 'pale oval label') {
    return ((x512 - 255) / 60) ** 2 + ((y512 - 265) / 50) ** 2 < 1;
  }
  if (scene === 'pale side label') {
    return ((x512 - 300) / 34) ** 2 + ((y512 - 265) / 60) ** 2 < 1;
  }
  if (scene === 'pale box label') {
    return x512 >= 190 && x512 < 310 && y512 >= 220 && y512 < 300;
  }
  if (scene === 'pale parts') {
    return ((x512 - 158) / 36) ** 2 + ((y512 - 170) / 40) ** 2 < 1
      || ((x512 - 352) / 36) ** 2 + ((y512 - 170) / 40) ** 2 < 1
      || (x512 >= 150 && x512 < 362 && y512 >= 372 && y512 < 389);
  }
  return false;
}

function inHandleGap(x512: number, y512: number): boolean {
  return ((x512 - 334) / 28) ** 2 + ((y512 - 270) / 46) ** 2 < 1;
}

/** Finds a Lab delta along `axis` whose CIEDE2000 from `meanRgb` equals `targetDe` (5.0). */
export function solveLabDeltaForDe(
  meanRgb: readonly [number, number, number],
  axis: NonNullable<PlantedTrialParams['toneAxis']>,
  targetDe = 5,
): [number, number, number] {
  const base = srgb8ToLab(meanRgb[0], meanRgb[1], meanRgb[2]);
  const sign = axis.endsWith('+') ? 1 : -1;
  const channel = axis[0] as 'L' | 'a' | 'b';
  const makeLab = (step: number) => ({
    l: base.l + (channel === 'L' ? sign * step : 0),
    a: base.a + (channel === 'a' ? sign * step : 0),
    b: base.b + (channel === 'b' ? sign * step : 0),
  });
  let lo = 0, hi = 25;
  for (let iter = 0; iter < 24; iter += 1) {
    const mid = (lo + hi) / 2;
    if (deltaE2000Lab(base, makeLab(mid)) < targetDe) lo = mid;
    else hi = mid;
  }
  const step = (lo + hi) / 2;
  return [
    channel === 'L' ? sign * step : 0,
    channel === 'a' ? sign * step : 0,
    channel === 'b' ? sign * step : 0,
  ];
}

function dilateMaskDisk2(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  const offsets: readonly (readonly [number, number])[] = [
    [-2, 0], [-1, -1], [-1, 0], [-1, 1],
    [0, -2], [0, -1], [0, 0], [0, 1], [0, 2],
    [1, -1], [1, 0], [1, 1], [2, 0],
  ];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let best = 0;
      for (const [dx, dy] of offsets) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const v = mask[ny * w + nx]!;
        if (v > best) {
          best = v;
          if (best === 255) break;
        }
      }
      out[y * w + x] = best;
    }
  }
  return out;
}

/** Clones a review draft candidate and plants one defect onto its mask, clean pixels, or transform. */
export function plantDefectOnDraft(base: PassingBaseCase, params: PlantedTrialParams): LocalMethodCandidate {
  const original = base.draft.candidate;
  const { w, h, truth: { cover } } = base.drawn;
  const mask = original.mask.slice();
  const baseClean = original.deferredRaster?.cleanedRgba ?? original.source.rgba;
  const cleanedRgba = baseClean.slice();
  let transform = original.transform;

  const { scale, translateX, translateY } = original.transform;
  const outW = original.width, outH = original.height;
  // Project an output-frame patch back into source space so the planted mark actually lands inside the rendered draft,
  // keeping a 4 px output-space gap from the product mask so it stays strictly outside the product.
  const padSrc = Math.max(1, Math.ceil(4 / scale));
  const nearProduct = (sx: number, sy: number): boolean => {
    for (let dy = -padSrc; dy <= padSrc; dy += 1) {
      const ny = sy + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -padSrc; dx <= padSrc; dx += 1) {
        const nx = sx + dx;
        if (nx < 0 || nx >= w) continue;
        const ni = ny * w + nx;
        if (cover[ni]! > 0.05 || original.mask[ni]! > 12) return true;
      }
    }
    return false;
  };
  const paintOutputGreyPatch = (ox0: number, oy0: number, outSize: number) => {
    const sx0 = Math.max(0, Math.floor((ox0 - translateX) / scale));
    const sy0 = Math.max(0, Math.floor((oy0 - translateY) / scale));
    const sx1 = Math.min(w, Math.ceil((ox0 + outSize - translateX) / scale));
    const sy1 = Math.min(h, Math.ceil((oy0 + outSize - translateY) / scale));
    for (let y = sy0; y < sy1; y += 1) {
      for (let x = sx0; x < sx1; x += 1) {
        if (nearProduct(x, y)) continue;
        const i = y * w + x;
        mask[i] = 255;
        cleanedRgba[i * 4] = 120;
        cleanedRgba[i * 4 + 1] = 120;
        cleanedRgba[i * 4 + 2] = 120;
        cleanedRgba[i * 4 + 3] = 255;
      }
    }
  };

  switch (params.kind) {
    case 'mark-corner': {
      const outSize = Math.max(4, Math.round(0.06 * outW));
      const corners: readonly (readonly [number, number])[] = [
        [12, 12],
        [outW - 12 - outSize, 12],
        [12, outH - 12 - outSize],
        [outW - 12 - outSize, outH - 12 - outSize],
      ];
      const [ox0, oy0] = corners[(params.corner ?? 0) & 3]!;
      paintOutputGreyPatch(ox0, oy0, outSize);
      break;
    }
    case 'mark-mid-left': {
      const outSize = Math.max(4, Math.round(0.06 * outW));
      paintOutputGreyPatch(12, Math.round((outH - outSize) / 2), outSize);
      break;
    }
    case 'hairline-under': {
      const { minX, maxX, maxY, meanRgb } = productBoundsAndMean(base.drawn);
      const gap = params.hairlineGap ?? 4;
      const y0 = Math.min(h - 2, maxY + gap);
      const span = maxX - minX + 1;
      const xStart = minX + Math.round(span * 0.2);
      const xEnd = maxX - Math.round(span * 0.2);
      const rgb: readonly [number, number, number] =
        (meanRgb[0] + meanRgb[1] + meanRgb[2]) / 3 > 210 ? [96, 96, 96] : meanRgb;
      for (let y = y0; y < Math.min(h, y0 + 2); y += 1) {
        for (let x = Math.max(0, xStart); x <= Math.min(w - 1, xEnd); x += 1) {
          const i = y * w + x;
          mask[i] = 255;
          cleanedRgba[i * 4] = rgb[0];
          cleanedRgba[i * 4 + 1] = rgb[1];
          cleanedRgba[i * 4 + 2] = rgb[2];
          cleanedRgba[i * 4 + 3] = 255;
        }
      }
      break;
    }
    case 'pale-part-erased': {
      const k = w / 512;
      for (let y = 0; y < h; y += 1) {
        const y512 = (y + 0.5) / k;
        for (let x = 0; x < w; x += 1) {
          if (inPaleLabel(base.scene, (x + 0.5) / k, y512)) {
            mask[y * w + x] = 0;
          }
        }
      }
      break;
    }
    case 'part-cut-off': {
      const { minX, maxX } = productBoundsAndMean(base.drawn);
      const cut = Math.max(1, Math.round(0.08 * (maxX - minX + 1)));
      const side = params.side ?? 'left';
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if (side === 'left' ? x < minX + cut : x > maxX - cut) {
            mask[y * w + x] = 0;
          }
        }
      }
      break;
    }
    case 'gap-filled': {
      const k = w / 512;
      for (let y = 0; y < h; y += 1) {
        const y512 = (y + 0.5) / k;
        for (let x = 0; x < w; x += 1) {
          const i = y * w + x;
          if (cover[i]! < 0.5 && inHandleGap((x + 0.5) / k, y512)) {
            mask[i] = 255;
          }
        }
      }
      break;
    }
    case 'edge-halo-2px': {
      mask.set(dilateMaskDisk2(mask, w, h));
      break;
    }
    case 'tone-shift-de5': {
      const { meanRgb } = productBoundsAndMean(base.drawn);
      const [dL, dA, dB] = solveLabDeltaForDe(meanRgb, params.toneAxis ?? 'L+', 5);
      for (let i = 0; i < w * h; i += 1) {
        if (cover[i]! <= 0.1) continue;
        const p = i * 4;
        const lab = srgb8ToLab(cleanedRgba[p]!, cleanedRgba[p + 1]!, cleanedRgba[p + 2]!);
        const [rl, gl, bl] = labToLinearRgb({ l: Math.max(0, Math.min(100, lab.l + dL)), a: lab.a + dA, b: lab.b + dB });
        cleanedRgba[p] = encodeLinear(rl);
        cleanedRgba[p + 1] = encodeLinear(gl);
        cleanedRgba[p + 2] = encodeLinear(bl);
      }
      break;
    }
    case 'transform-3pct': {
      const mode = params.transformMode ?? 'offset-x';
      const sign = params.transformSign ?? 1;
      const pb = original.transform.placedBox;
      if (mode === 'offset-x') {
        const dx = sign * 0.03 * original.width;
        transform = {
          ...original.transform,
          translateX: original.transform.translateX + dx,
          placedBox: { ...pb, left: pb.left + dx, right: pb.right + dx },
        };
      } else if (mode === 'offset-y') {
        const dy = sign * 0.03 * original.height;
        transform = {
          ...original.transform,
          translateY: original.transform.translateY + dy,
          placedBox: { ...pb, top: pb.top + dy, bottom: pb.bottom + dy },
        };
      } else {
        const factor = 1 + sign * 0.03;
        const cx = (pb.left + pb.right) / 2;
        const cy = (pb.top + pb.bottom) / 2;
        const newScale = original.transform.scale * factor;
        const translateX = cx - (cx - original.transform.translateX) * factor;
        const translateY = cy - (cy - original.transform.translateY) * factor;
        const halfW = ((pb.right - pb.left) / 2) * factor;
        const halfH = ((pb.bottom - pb.top) / 2) * factor;
        transform = {
          ...original.transform,
          scale: newScale,
          translateX,
          translateY,
          placedBox: { left: cx - halfW, right: cx + halfW, top: cy - halfH, bottom: cy + halfH },
        };
      }
      break;
    }
    case 'patch-replaced-5pct': {
      const { minX, maxX, minY, maxY, area, meanRgb } = productBoundsAndMean(base.drawn);
      const side = Math.max(4, Math.round(Math.sqrt(0.05 * area)));
      const cx = Math.round((minX + maxX) / 2 + (params.patchJitterX ?? 0) * Math.max(1, (maxX - minX) * 0.15));
      const cy = Math.round((minY + maxY) / 2 + (params.patchJitterY ?? 0) * Math.max(1, (maxY - minY) * 0.15));
      const x0 = Math.max(minX, Math.min(maxX - side + 1, cx - Math.floor(side / 2)));
      const y0 = Math.max(minY, Math.min(maxY - side + 1, cy - Math.floor(side / 2)));
      for (let y = y0; y < Math.min(h, y0 + side); y += 1) {
        for (let x = x0; x < Math.min(w, x0 + side); x += 1) {
          const i = y * w + x;
          if (cover[i]! <= 0.5) continue;
          cleanedRgba[i * 4] = meanRgb[0];
          cleanedRgba[i * 4 + 1] = meanRgb[1];
          cleanedRgba[i * 4 + 2] = meanRgb[2];
          cleanedRgba[i * 4 + 3] = 255;
        }
      }
      break;
    }
  }

  return {
    ...original,
    mask,
    transform,
    deferredRaster: original.deferredRaster
      ? { ...original.deferredRaster, cleanedRgba }
      : undefined,
  };
}

/**
 * Plants a framing confirmation transform sized directly from the look's own tolerance checks:
 * `offset-past-limit` shifts by `(subject-position.tolerance + 0.01)` of frame width/height;
 * `scale-past-limit` scales around the placed centre so fill changes by `(subject-fill.tolerance + 0.01)`.
 * Returns `no-limit` when the look omits the matching check, or `clipped-frame` when scaling would clip the frame.
 */
export function plantFrameConfirmOnDraft(
  base: PassingBaseCase,
  params: FrameConfirmPlantParams,
): FrameConfirmPlantResult {
  const original = base.draft.candidate;
  const pb = original.transform.placedBox;
  const mask = original.mask.slice();
  const baseClean = original.deferredRaster?.cleanedRgba ?? original.source.rgba;
  const cleanedRgba = baseClean.slice();

  if (params.kind === 'offset-past-limit') {
    const tolerance = readLookCheckTolerance(base.look, 'subject-position');
    if (tolerance === null) return { status: 'no-limit' };
    const delta = tolerance + 0.01;
    const axis = params.axis ?? 'x';
    let transform = original.transform;
    if (axis === 'x') {
      const dx = params.sign * delta * original.width;
      transform = {
        ...original.transform,
        translateX: original.transform.translateX + dx,
        placedBox: { ...pb, left: pb.left + dx, right: pb.right + dx },
      };
    } else {
      const dy = params.sign * delta * original.height;
      transform = {
        ...original.transform,
        translateY: original.transform.translateY + dy,
        placedBox: { ...pb, top: pb.top + dy, bottom: pb.bottom + dy },
      };
    }
    return {
      status: 'planted',
      tolerance,
      delta,
      candidate: {
        ...original,
        mask,
        transform,
        deferredRaster: original.deferredRaster
          ? { ...original.deferredRaster, cleanedRgba }
          : undefined,
      },
    };
  }

  const tolerance = readLookCheckTolerance(base.look, 'subject-fill');
  if (tolerance === null) return { status: 'no-limit' };
  const delta = tolerance + 0.01;
  const baseFill = measureCandidateFill(original);
  const targetFill = baseFill + params.sign * delta;
  if (baseFill <= 0 || targetFill <= 0 || targetFill > 1) {
    return { status: 'clipped-frame', baseFill, targetFill };
  }
  const factor = targetFill / baseFill;
  const cx = (pb.left + pb.right) / 2;
  const cy = (pb.top + pb.bottom) / 2;
  const halfW = ((pb.right - pb.left) / 2) * factor;
  const halfH = ((pb.bottom - pb.top) / 2) * factor;
  const nextBox = {
    left: cx - halfW,
    right: cx + halfW,
    top: cy - halfH,
    bottom: cy + halfH,
  };
  if (
    nextBox.left < 0
    || nextBox.right > original.width
    || nextBox.top < 0
    || nextBox.bottom > original.height
  ) {
    return { status: 'clipped-frame', baseFill, targetFill };
  }
  const transform = {
    ...original.transform,
    scale: original.transform.scale * factor,
    translateX: cx - (cx - original.transform.translateX) * factor,
    translateY: cy - (cy - original.transform.translateY) * factor,
    placedBox: nextBox,
  };
  return {
    status: 'planted',
    tolerance,
    delta,
    baseFill,
    factor,
    candidate: {
      ...original,
      mask,
      transform,
      deferredRaster: original.deferredRaster
        ? { ...original.deferredRaster, cleanedRgba }
        : undefined,
    },
  };
}

/** Builds all base cases (15 scenes x 3 backdrops x 2 sizes on `shop` 1000x1000) where draft is shown and Keep passes. */
export async function buildPassingBaseCases(options: {
  readonly scenes?: readonly string[];
  readonly backdrops?: readonly (keyof typeof BACKDROPS)[];
  readonly scales?: readonly number[];
} = {}): Promise<{ readonly totalBase: number; readonly passing: readonly PassingBaseCase[] }> {
  const scenes = options.scenes ?? SCENE_NAMES;
  const backdrops = options.backdrops ?? (Object.keys(BACKDROPS) as (keyof typeof BACKDROPS)[]);
  const scales = options.scales ?? SCALES;
  const look = await buildLook({ width: 1000, height: 1000, margin: FRAMES.shop.margin, maxEnlargement: FRAMES.shop.enlarge });

  let totalBase = 0;
  const passing: PassingBaseCase[] = [];
  for (const scene of scenes) {
    for (const backdrop of backdrops) {
      for (const scale of scales) {
        totalBase += 1;
        const drawn = drawScene(scene, backdrop, scale);
        const key = `${scene}/${backdrop}/s${scale}`;
        const source: LocalMethodSource = {
          width: drawn.w,
          height: drawn.h,
          rgba: drawn.d,
          identity: key,
          revision: '1',
          decoder: 'test-srgb',
          orientation: 1,
          profile: 'srgb',
        };
        const learner = createBrandMarkLearner();
        const small = downsamplePixelBuffer({ width: drawn.w, height: drawn.h, data: drawn.d }, BRAND_MARK_LEARN_MAX_EDGE);
        learner.add({ width: small.width, height: small.height, rgba: small.data });
        const markEvidence = await buildLocalMethodMarkEvidence(source, learner.finish());
        const { evidence } = await resolveMethodSubject(look.artifact, { ...source, markEvidence });
        const input: LocalMethodSource = { ...source, markEvidence, evidence };
        const review = await runLocalMethod(look, input, {}, undefined, undefined, 'review');
        if (review.status !== 'review-draft') continue;
        const kept = await finishLocalMethodReview(review.candidate, review.receipt, look.artifact.checks, {});
        if (kept.status !== 'checks-passed') continue;
        passing.push({
          key,
          scene,
          backdrop,
          scale,
          drawn,
          look,
          draft: review,
          keptPreview: kept.candidate.preview,
          keptReceipt: kept.receipt,
        });
      }
    }
  }
  return { totalBase, passing };
}
