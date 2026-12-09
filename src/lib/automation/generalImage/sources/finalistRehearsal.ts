import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { encodedLuma } from '@/lib/automation/generalImage/photoPhysicsProfile';

/**
 * Decoy rehearsal for two removal finalists the $0 draft signals cannot separate. The truth under the mark is unknown,
 * but its surround is not: the target's exact matte shape is cut into up to two nearby clean windows of the same
 * surface, each finalist's Source fills those holes, and each fill is scored against the pixels that were really
 * there. These are the pure parts; `compete.ts` renders the Sources.
 */

/** Largest per-channel difference (8-bit levels) between a window's ring mean RGB and the target's ring mean RGB. */
export const REHEARSAL_RING_RGB_TOLERANCE = 10;
/** A window's interior gradient median must lie in [low, high] x the target's band gradient median. */
export const REHEARSAL_GRADIENT_RATIO = Object.freeze([0.5, 2] as const);
/** Absolute slack (levels) on that gradient range, so a flat surface with a near-zero median is not refused for noise. */
export const REHEARSAL_GRADIENT_SLACK = 1;
/** Windows used per tie, and the fewest that can decide. */
export const REHEARSAL_MAX_WINDOWS = 2;
export const REHEARSAL_MIN_WINDOWS = 2;
/** The winner's mean truth error must be lower by max(levels, fraction x the loser's mean). */
export const REHEARSAL_MARGIN_LEVELS = 2;
export const REHEARSAL_MARGIN_FRACTION = 0.25;
/** Neutral grey written over every hole of the decoy raster. */
export const REHEARSAL_HOLE_GREY = 128;
/** Box radius of the low-pass in the truth error. */
export const REHEARSAL_LOWPASS_RADIUS = 3;

export type RehearsalDirection = 'n' | 's' | 'w' | 'e' | 'nw' | 'ne' | 'sw' | 'se';

const DIRECTIONS: readonly (readonly [RehearsalDirection, number, number])[] = [
  ['n', 0, -1], ['s', 0, 1], ['w', -1, 0], ['e', 1, 0], ['nw', -1, -1], ['ne', 1, -1], ['sw', -1, 1], ['se', 1, 1],
];

export interface RehearsalWindow {
  readonly direction: RehearsalDirection;
  readonly dx: number;
  readonly dy: number;
  readonly roi: PixelRect;
  readonly ringMeanRgb: readonly [number, number, number];
  readonly interiorGradMed: number;
}

export type RehearsalTryVerdict = 'chosen' | 'frame' | 'overlap' | 'ring' | 'gradient' | 'empty';

export interface RehearsalWindowSelection {
  readonly windows: readonly RehearsalWindow[];
  readonly tries: readonly Readonly<{ direction: RehearsalDirection; verdict: RehearsalTryVerdict }>[];
}

export interface SelectRehearsalWindowsInput {
  readonly raster: Raster;
  /** The finalists' matte roi, alpha (hole shape) and band, all on that roi. */
  readonly roi: PixelRect;
  readonly alpha: Uint8Array;
  readonly band: Uint8Array;
  /** Every target hole on the frame (the competition matte and the finalists' mattes), each on its own roi. */
  readonly targets: readonly Readonly<{ roi: PixelRect; alpha: Uint8Array }>[];
  readonly ringMeanRgb: readonly [number, number, number];
  readonly bandGradMed: number;
  readonly bandPx: number;
  readonly groundedBoxes?: readonly PixelRect[];
  /** Frame-sized person mask; a mask on another grid makes the selection empty (nothing can be proven clear). */
  readonly personMask?: Uint8Array | null;
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Readonly<{ width: number; height: number }> }> | null;
}

const gradientAt = (data: Uint8Array, width: number, height: number, x: number, y: number): number => {
  const at = (px: number, py: number) =>
    encodedLuma(data, (Math.min(height - 1, Math.max(0, py)) * width + Math.min(width - 1, Math.max(0, px))) * 4);
  return Math.hypot((at(x + 1, y) - at(x - 1, y)) * 0.5, (at(x, y + 1) - at(x, y - 1)) * 0.5);
};

const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[Math.floor((values.length - 1) / 2)]!;
};

/** Square dilation of a region-local mask by `radius` (separable running counts). */
function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask.slice();
  const rows = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    let count = 0;
    const base = y * width;
    for (let x = 0; x < Math.min(width, radius); x++) count += mask[base + x] ? 1 : 0;
    for (let x = 0; x < width; x++) {
      const add = x + radius, drop = x - radius - 1;
      if (add < width && mask[base + add]) count++;
      if (drop >= 0 && mask[base + drop]) count--;
      rows[base + x] = count > 0 ? 1 : 0;
    }
  }
  const out = new Uint8Array(mask.length);
  for (let x = 0; x < width; x++) {
    let count = 0;
    for (let y = 0; y < Math.min(height, radius); y++) count += rows[y * width + x] ? 1 : 0;
    for (let y = 0; y < height; y++) {
      const add = y + radius, drop = y - radius - 1;
      if (add < height && rows[add * width + x]) count++;
      if (drop >= 0 && rows[drop * width + x]) count--;
      out[y * width + x] = count > 0 ? 1 : 0;
    }
  }
  return out;
}

/**
 * Picks up to `REHEARSAL_MAX_WINDOWS` windows, deterministically: the finalists' roi translated by (roi width or height
 * + 2 x band) in the 8 compass directions, nearest first, at most 8 tries. A window qualifies when its roi plus band
 * lies inside the frame; its alpha dilated by the band misses every target hole dilated by twice the band, every
 * grounded mark box, the person mask, the outside of the user permission mask and the other chosen window; and its
 * ring is the same surface (ring mean RGB within `REHEARSAL_RING_RGB_TOLERANCE`, interior gradient median within
 * `REHEARSAL_GRADIENT_RATIO` x the target's band gradient median, plus `REHEARSAL_GRADIENT_SLACK`).
 */
export function selectRehearsalWindows(input: SelectRehearsalWindowsInput): RehearsalWindowSelection {
  const { raster, roi, alpha, band, bandPx } = input;
  const { width: W, height: H, data } = raster;
  const empty = Object.freeze({ windows: Object.freeze([]), tries: Object.freeze([]) });
  if (alpha.length !== roi.width * roi.height || band.length !== alpha.length || !alpha.some(Boolean)) return empty;
  if (input.personMask && input.personMask.length !== W * H) return empty;
  const stepX = roi.width + 2 * bandPx, stepY = roi.height + 2 * bandPx;
  // Everything a window can touch lies in this region; exclusions are rasterised there only.
  const pad = 3 * bandPx;
  const rx0 = Math.max(0, roi.x - stepX - pad), ry0 = Math.max(0, roi.y - stepY - pad);
  const rx1 = Math.min(W, roi.x + roi.width + stepX + pad), ry1 = Math.min(H, roi.y + roi.height + stepY + pad);
  const RW = rx1 - rx0, RH = ry1 - ry0;
  if (RW <= 0 || RH <= 0) return empty;
  const paint = (mask: Uint8Array, at: PixelRect, shape: Uint8Array | null) => {
    for (let y = 0; y < at.height; y++) {
      const fy = at.y + y - ry0;
      if (fy < 0 || fy >= RH) continue;
      for (let x = 0; x < at.width; x++) {
        const fx = at.x + x - rx0;
        if (fx < 0 || fx >= RW || (shape && !shape[y * at.width + x])) continue;
        mask[fy * RW + fx] = 1;
      }
    }
  };
  const targets = new Uint8Array(RW * RH);
  for (const target of input.targets) {
    if (target.alpha.length === target.roi.width * target.roi.height) paint(targets, target.roi, target.alpha);
  }
  const others = new Uint8Array(RW * RH);
  for (const box of input.groundedBoxes ?? []) paint(others, box, null);
  const region = { x: rx0, y: ry0, width: RW, height: RH };
  const permitted = input.userPermissionMask
    ? projectWriteScope(input.userPermissionMask.alpha, input.userPermissionMask.size, raster, region) : null;
  for (let i = 0; i < RW * RH; i++) {
    const fx = rx0 + i % RW, fy = ry0 + Math.floor(i / RW);
    if ((input.personMask && input.personMask[fy * W + fx]) || (permitted && permitted[i] !== 255)) others[i] = 1;
  }
  // The window alpha dilated by the band must miss the targets dilated by twice the band (3 x band in all) and the
  // other exclusions (1 x band); a chosen window is added dilated by 2 x band, so two windows stay a band apart each.
  const forbidden = dilate(targets, RW, RH, 3 * bandPx);
  const near = dilate(others, RW, RH, bandPx);
  for (let i = 0; i < forbidden.length; i++) forbidden[i] = forbidden[i]! | near[i]!;

  const order = DIRECTIONS.map(([direction, sx, sy], index) => ({ direction, dx: sx * stepX, dy: sy * stepY, index }))
    .sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy) || a.index - b.index);
  const windows: RehearsalWindow[] = [];
  const tries: { direction: RehearsalDirection; verdict: RehearsalTryVerdict }[] = [];
  const [gradLow, gradHigh] = REHEARSAL_GRADIENT_RATIO;
  for (const { direction, dx, dy } of order) {
    if (windows.length >= REHEARSAL_MAX_WINDOWS) break;
    const shifted = { x: roi.x + dx, y: roi.y + dy, width: roi.width, height: roi.height };
    if (shifted.x - bandPx < 0 || shifted.y - bandPx < 0 || shifted.x + shifted.width + bandPx > W
      || shifted.y + shifted.height + bandPx > H) {
      tries.push({ direction, verdict: 'frame' });
      continue;
    }
    let clash = false;
    for (let y = 0; y < roi.height && !clash; y++) {
      for (let x = 0; x < roi.width; x++) {
        if (!alpha[y * roi.width + x]) continue;
        const fx = shifted.x + x - rx0, fy = shifted.y + y - ry0;
        if (fx < 0 || fy < 0 || fx >= RW || fy >= RH || forbidden[fy * RW + fx]) { clash = true; break; }
      }
    }
    if (clash) {
      tries.push({ direction, verdict: 'overlap' });
      continue;
    }
    let r = 0, g = 0, b = 0, n = 0;
    const grads: number[] = [];
    for (let y = 0; y < roi.height; y++) {
      for (let x = 0; x < roi.width; x++) {
        const i = y * roi.width + x;
        const fx = shifted.x + x, fy = shifted.y + y;
        if (alpha[i]) {
          grads.push(gradientAt(data, W, H, fx, fy));
        } else if (band[i]! >= 128) {
          const o = (fy * W + fx) * 4;
          if (data[o + 3] !== 255) continue;
          r += data[o]!; g += data[o + 1]!; b += data[o + 2]!; n++;
        }
      }
    }
    if (n === 0 || grads.length === 0) {
      tries.push({ direction, verdict: 'empty' });
      continue;
    }
    const ringMeanRgb = [r / n, g / n, b / n] as const;
    if (ringMeanRgb.some((value, c) => Math.abs(value - input.ringMeanRgb[c]!) > REHEARSAL_RING_RGB_TOLERANCE)) {
      tries.push({ direction, verdict: 'ring' });
      continue;
    }
    const interiorGradMed = median(grads);
    if (interiorGradMed < gradLow * input.bandGradMed - REHEARSAL_GRADIENT_SLACK
      || interiorGradMed > gradHigh * input.bandGradMed + REHEARSAL_GRADIENT_SLACK) {
      tries.push({ direction, verdict: 'gradient' });
      continue;
    }
    tries.push({ direction, verdict: 'chosen' });
    windows.push(Object.freeze({ direction, dx, dy, roi: Object.freeze(shifted), ringMeanRgb, interiorGradMed }));
    const own = new Uint8Array(RW * RH);
    paint(own, shifted, alpha);
    const reserved = dilate(own, RW, RH, 2 * bandPx);
    for (let i = 0; i < forbidden.length; i++) forbidden[i] = forbidden[i]! | reserved[i]!;
  }
  return Object.freeze({ windows: Object.freeze(windows), tries: Object.freeze(tries) });
}

/**
 * One copy of `raster` with every hole pixel (alpha > 0) set to `REHEARSAL_HOLE_GREY`, so no Source can copy the truth
 * of a window or the mark's ink, and a Source that leaks hole content is scored on grey.
 */
export function buildRehearsalDecoy(raster: Raster, holes: readonly Readonly<{ roi: PixelRect; alpha: Uint8Array }>[]): Raster {
  const data = raster.data.slice();
  for (const { roi, alpha } of holes) {
    for (let y = 0; y < roi.height; y++) {
      const fy = roi.y + y;
      if (fy < 0 || fy >= raster.height) continue;
      for (let x = 0; x < roi.width; x++) {
        const fx = roi.x + x;
        if (fx < 0 || fx >= raster.width || !alpha[y * roi.width + x]) continue;
        data.fill(REHEARSAL_HOLE_GREY, (fy * raster.width + fx) * 4, (fy * raster.width + fx) * 4 + 3);
      }
    }
  }
  return Object.freeze({ ...raster, data });
}

/** Box low-pass of one channel (`channel` 0..2, or 3 for luma) over `roi`, clamped to the roi. */
function lowpass(raster: Raster, roi: PixelRect, channel: number, radius: number): Float64Array {
  const { width: w, height: h } = roi;
  const value = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = ((roi.y + y) * raster.width + roi.x + x) * 4;
      value[y * w + x] = channel === 3 ? encodedLuma(raster.data, o) : raster.data[o + channel]!;
    }
  }
  const rows = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let k = Math.max(0, x - radius); k <= Math.min(w - 1, x + radius); k++) { sum += value[y * w + k]!; n++; }
      rows[y * w + x] = sum / n;
    }
  }
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let k = Math.max(0, y - radius); k <= Math.min(h - 1, y + radius); k++) { sum += rows[k * w + x]!; n++; }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

/**
 * Truth error of a draft inside one window's hole, alpha-weighted, in 8-bit levels:
 *
 *   error = lowpassMAE(draft, truth) + |hpStd(draft) - hpStd(truth)|
 *
 * where lowpassMAE is the mean over RGB of |box_r(draft) - box_r(truth)| (box radius `REHEARSAL_LOWPASS_RADIUS`), and
 * hpStd is the standard deviation of luma - box_r(luma). Plain pixel MAE would reward a flat fill on texture: two
 * independent textures of std sigma differ by about sqrt(2) x sigma (RMS), while a flat fill differs by sigma, so a
 * texture with correct shading would lose to a smear. The low-pass term scores shading; the high-pass term scores
 * how much texture the fill has, not where its grains sit.
 */
export function rehearsalTruthError(draft: Raster, truth: Raster, roi: PixelRect, alpha: Uint8Array): number {
  let weight = 0;
  for (const value of alpha) weight += value;
  if (weight === 0) return 0;
  let mae = 0;
  for (let c = 0; c < 3; c++) {
    const a = lowpass(draft, roi, c, REHEARSAL_LOWPASS_RADIUS), b = lowpass(truth, roi, c, REHEARSAL_LOWPASS_RADIUS);
    for (let i = 0; i < alpha.length; i++) if (alpha[i]) mae += alpha[i]! * Math.abs(a[i]! - b[i]!);
  }
  mae /= 3 * weight;
  const hpStd = (raster: Raster) => {
    const low = lowpass(raster, roi, 3, REHEARSAL_LOWPASS_RADIUS);
    let sum = 0, sum2 = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue;
      const o = ((roi.y + Math.floor(i / roi.width)) * raster.width + roi.x + i % roi.width) * 4;
      const hp = encodedLuma(raster.data, o) - low[i]!;
      sum += alpha[i]! * hp;
      sum2 += alpha[i]! * hp * hp;
    }
    const mean = sum / weight;
    return Math.sqrt(Math.max(0, sum2 / weight - mean * mean));
  };
  return mae + Math.abs(hpStd(draft) - hpStd(truth));
}

/**
 * Decision from per-window truth errors. The challenger wins when it beats the leader on every window and its mean is
 * lower by max(`REHEARSAL_MARGIN_LEVELS`, `REHEARSAL_MARGIN_FRACTION` x the leader's mean); under the mirror rule the
 * leader is kept outright. Anything else, or fewer than `REHEARSAL_MIN_WINDOWS` windows, is undecided (`null`).
 */
export function decideRehearsal(
  leader: readonly number[], challenger: readonly number[],
): 'leader' | 'challenger' | null {
  if (leader.length !== challenger.length || leader.length < REHEARSAL_MIN_WINDOWS) return null;
  if ([...leader, ...challenger].some(value => !Number.isFinite(value))) return null;
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const beats = (winner: readonly number[], loser: readonly number[]) =>
    winner.every((value, i) => value < loser[i]!)
    && mean(loser) - mean(winner) >= Math.max(REHEARSAL_MARGIN_LEVELS, REHEARSAL_MARGIN_FRACTION * mean(loser));
  if (beats(challenger, leader)) return 'challenger';
  if (beats(leader, challenger)) return 'leader';
  return null;
}

/** What one tie's rehearsal did; only measurement code listens (`observeFinalistRehearsal`). */
export interface FinalistRehearsalEvent {
  readonly route: 'rank' | 'defer';
  readonly leaderKind: string;
  readonly challengerKind: string;
  readonly outcome: 'ineligible' | 'no-windows' | 'unavailable' | 'undecided' | 'leader' | 'challenger' | 'aborted';
  readonly native: boolean;
  readonly targetRingMeanRgb?: readonly [number, number, number];
  readonly windows?: readonly RehearsalWindow[];
  readonly errors?: readonly [readonly number[], readonly number[]];
  readonly sourceCalls: number;
  readonly ms: number;
}

let observer: ((event: FinalistRehearsalEvent) => void) | null = null;

/** Measurement hook for the synthetic suite and tests; no product code sets it. Returns the previous observer. */
export function observeFinalistRehearsal(next: ((event: FinalistRehearsalEvent) => void) | null) {
  const previous = observer;
  observer = next;
  return previous;
}

export function reportFinalistRehearsal(event: FinalistRehearsalEvent): void {
  observer?.(event);
}
