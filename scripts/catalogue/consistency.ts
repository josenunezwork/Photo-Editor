import { alignApprovedBaseline, measureProductContactY, type BaselineEvidence } from '@/lib/automation/generalImage/methodLocalFraming';
import { frameSubjectOnBackground, parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import { alphaBoundingBox, planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { cleanProductComponents, preserveProductInteriors, productBackground, separatePlainProduct } from '@/lib/marketplace/productSeparation';
import { cutoutBorderStatistics, removeEnclosedBackground, preserveAttachedCutoutParts } from '@/lib/marketplace/cutoutDetails';
import { TIER_THRESHOLDS } from '@/lib/marketplace/qualification';
import { resampleComposite } from '@/lib/marketplace/resample';
import { maskSanity } from '@/lib/marketplace/subject';
import type { Rect } from '@/lib/marketplace/types';
import { measureToneQuantiles, toneLuminanceDiffers } from '@/lib/marketplace/toneSampling';
import { TONE_KEPT_FOLDER_UNVERIFIED } from '@/lib/marketplace/toneMatch';
import type { DecodedSource } from '../marketplaceBatch/decode';
import { mayHaveMovedProduct, productPixels } from './keepTone';
import type { PresentationSpec } from './spec';
import { detachedPartsBeyond, erasedDetachedPixels, mendBackdropPatches, DETACHED_PART_PIXELS, type BackdropMend } from './backdropPatches';
import { checkConsistencyFrame, MARK_FRAME_REASON, excludeMarkBoxes, paddedMarkBox, pasteConsistencyMarks, planConsistencyMarks, prepareConsistencyMarks, type ConsistencyMark } from './consistencyMarks';
import { CLIPPED_BACKDROP, TONE_KEPT_NO_PEERS, backdropToneTarget, planBackdropToneCorrection, type ToneScope, type ToneTarget } from './toneMatch';

export const WB_KEPT_NO_REFERENCE = 'White balance unchanged: no neutral source or set reference';
export const CONSISTENCY_ENLARGEMENT_MAX = TIER_THRESHOLDS.marketplaceCard.enlargementMax;
/** Raise when `cutout`, `measure` or `correct` gives different pixels or numbers for the same photo, or a rerun keeps files made by the old rules. */
export const CONSISTENCY_PHOTO_RULES = 'backdrop-patches-and-keep-tone-1';
export const CONSISTENCY_CLEAN_SOURCE_SUFFIX = '(needs-clean-source)';
/** --keep-tone promises that no product pixel moves. Where whitening the backdrop may have reached one, a person looks. */
export const KEEP_TONE_UNSURE_REASON = 'Pale or gray parts of the product may have been lightened with the backdrop';
/** --keep-tone: the person asked for no change to light or color, so no tone target exists and nothing is missing. */
export const KEEP_TONE_REASON = 'Light and color kept as asked';
export const keepToneTarget = (target: SetTarget): SetTarget => ({
  ...target, exposure: null, whiteBalance: null, frameExposure: null, exposureReason: KEEP_TONE_REASON,
});
export const EVIDENCE_ONLY_TONE_REASONS: ReadonlySet<string> = new Set([
  CLIPPED_BACKDROP,
  WB_KEPT_NO_REFERENCE,
  TONE_KEPT_NO_PEERS,
  TONE_KEPT_FOLDER_UNVERIFIED,
  KEEP_TONE_REASON,
]);

export interface ConsistencyPolicy { width: number; height: number; margin: number }
export interface Measurement {
  width: number; height: number; aspect: number; megapixels: number;
  background: { rgb: number[]; rms: number; uniformFraction: number; samples: number };
  subject: { box: { x: number; y: number; width: number; height: number }; fill: number; centre: number[]; margins: number[]; groundline?: number | null } | null;
  neutralReference: boolean; whiteBalance: number[] | null; exposure: number | null;
  separation: string; reasons: string[];
  exposureBasis?: 'subject' | 'frame';
  clippedBackdrop?: boolean;
}
export interface SetTarget {
  exposure: number | null;
  whiteBalance: number[] | null;
  images: number;
  frameExposure?: number | null;
  frameImages?: number;
  scope?: ToneScope;
  exposureReason?: string;
}
export interface Finding { metric: string; measured: number | number[] | null; target: number | number[] | null; tolerance: number; reason?: string }
export interface CorrectionGrade {
  confidence: 'high' | 'medium' | 'low' | 'unavailable';
  applied: boolean;
  reason: string;
}
export interface PlainSweepAnalysis {
  readonly borderRgb: [number, number, number];
  readonly fieldRms: number;
  readonly noiseSigma: number;
  readonly sweepThreshold: number;
  readonly gw: number;
  readonly gh: number;
  readonly grid: Float64Array;
  readonly x0T: Int32Array;
  readonly x1T: Int32Array;
  readonly fxT: Float64Array;
  readonly y0T: Int32Array;
  readonly y1T: Int32Array;
  readonly fyT: Float64Array;
  readonly cleanSweep: Uint8Array;
  readonly sweepShadow: Uint8Array;
  readonly dist3: Uint8Array;
  readonly analysisAlpha: Uint8Array;
  readonly closedSubject?: Uint8Array;
  readonly rawSubject?: Uint8Array;
  readonly subjectBox: { x: number; y: number; width: number; height: number };
  readonly touchesBorder: boolean;
  readonly retainedComponents: number;
}
export interface CutoutCandidate {
  alpha: Uint8Array;
  foreground: Uint8Array;
  reasons: string[];
  route: string;
  usable: boolean;
  boundsUsable?: boolean;
  sweep?: PlainSweepAnalysis | null;
  /** The frame was planned again without a backdrop patch once taken for product. */
  reframed?: true;
}

const linear = Float64Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));
const exposureQuantiles = [{ minimum: 16, max: 1, differs: toneLuminanceDiffers, checkCoverage: true }];
const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.max(0, Math.min(1, (value - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
};
export const median = (values: number[]): number => { const s = [...values].sort((a, b) => a - b); return s.length ? (s[Math.floor((s.length - 1) / 2)]! + s[Math.floor(s.length / 2)]!) / 2 : 0; };
export function validatePolicy(policy: ConsistencyPolicy, hasHero = false): void {
  if (!Number.isSafeInteger(policy.width) || !Number.isSafeInteger(policy.height) || policy.width < 16 || policy.height < 16 || policy.width > 4000 || policy.height > 4000 || policy.width * policy.height > 8_000_000 || !Number.isFinite(policy.margin) || policy.margin < (hasHero ? 0 : 0.025) || policy.margin > (hasHero ? 0.475 : 0.4)) {
    throw new Error('Target must be 16–4000 px, at most 8 MP, with margin ' + (hasHero ? '0–0.475' : '0.025–0.4'));
  }
}

/**
 * Estimates a smooth low-frequency illumination field over a pale plain studio sweep, including
 * sweeps with gentle lighting falloff whose corner-to-corner drift exceeds global border thresholds.
 */
export function analyzePlainSweep(source: DecodedSource): PlainSweepAnalysis | null {
  if (source.alphaInput || source.width < 8 || source.height < 8) return null;
  const { width, height, rgba } = source, n = width * height;
  const ring: number[] = [];
  for (let x = 0; x < width; x++) ring.push(x);
  for (let y = 1; y < height - 1; y++) ring.push(y * width + width - 1);
  for (let x = width - 1; x >= 0; x--) ring.push((height - 1) * width + x);
  for (let y = height - 2; y >= 1; y--) ring.push(y * width);
  const m = ring.length;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let k = 0; k < m; k++) {
    const p = ring[k]! * 4;
    hist[0]![rgba[p]!]++; hist[1]![rgba[p + 1]!]++; hist[2]![rgba[p + 2]!]++;
  }
  const borderRgb = hist.map(ch => {
    let sum = 0;
    for (let v = 0; v < 256; v++) { sum += ch[v]!; if (sum >= m / 2) return v; }
    return 255;
  }) as [number, number, number];
  const borderChroma = Math.max(...borderRgb) - Math.min(...borderRgb);
  if (Math.min(...borderRgb) < 160 || borderChroma > 32) return null;

  const win = Math.max(4, Math.min(32, Math.round(m / 160)));
  const pref = [new Float64Array(2 * m + 1), new Float64Array(2 * m + 1), new Float64Array(2 * m + 1)];
  for (let k = 0; k < 2 * m; k++) {
    const p = ring[k % m]! * 4;
    for (let c = 0; c < 3; c++) pref[c]![k + 1] = pref[c]![k]! + rgba[p + c]!;
  }
  const borderClean = new Uint8Array(m);
  const cleanDevs: number[] = [];
  let cleanBorderCount = 0;
  for (let k = 0; k < m; k++) {
    const p = ring[k]! * 4, center = k + m, span = 2 * win + 1;
    let localDiff = 0, globalDiff = 0;
    const pixMax = Math.max(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!), pixMin = Math.min(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!);
    for (let c = 0; c < 3; c++) {
      const mean = (pref[c]![center + win + 1]! - pref[c]![center - win]!) / span;
      localDiff = Math.max(localDiff, Math.abs(rgba[p + c]! - mean));
      globalDiff = Math.max(globalDiff, Math.abs(rgba[p + c]! - borderRgb[c]!));
    }
    if (localDiff <= 8 && globalDiff <= 28 && Math.abs((pixMax - pixMin) - borderChroma) <= 12) {
      borderClean[k] = 1;
      cleanBorderCount++;
      cleanDevs.push(localDiff);
    }
  }
  if (cleanBorderCount / m < 0.72) return null;
  cleanDevs.sort((a, b) => a - b);
  const localP90 = cleanDevs[Math.floor(cleanDevs.length * 0.9)]!;
  if (localP90 > 6) return null;
  const sweepThreshold = Math.max(10, Math.min(22, Math.round(localP90 * 2 + 8)));

  const gw = Math.min(24, Math.max(4, Math.round(width / 16)));
  const gh = Math.min(24, Math.max(4, Math.round(height / 16)));
  const grid = new Float64Array(gw * gh * 3);
  const fixed = new Uint8Array(gw * gh);
  const cellSamples: number[][][] = Array.from({ length: gw * gh }, () => [[], [], []]);
  const cellTotal = new Uint32Array(gw * gh);
  for (let k = 0; k < m; k++) {
    const idx = ring[k]!, x = idx % width, y = (idx - x) / width;
    const cx = Math.min(gw - 1, Math.floor(x * gw / width)), cy = Math.min(gh - 1, Math.floor(y * gh / height));
    const cell = cy * gw + cx;
    cellTotal[cell]++;
    if (borderClean[k]) {
      const p = idx * 4;
      cellSamples[cell]![0]!.push(rgba[p]!);
      cellSamples[cell]![1]!.push(rgba[p + 1]!);
      cellSamples[cell]![2]!.push(rgba[p + 2]!);
    }
  }
  // Border cells crossed by a subject remain unfixed so harmonic relaxation bridges across them from clean sweep neighbours.
  for (let cell = 0; cell < gw * gh; cell++) {
    const chs = cellSamples[cell]!;
    if (cellTotal[cell]! > 0 && chs[0]!.length >= cellTotal[cell]! * 0.5) {
      for (let c = 0; c < 3; c++) {
        chs[c]!.sort((a, b) => a - b);
        grid[cell * 3 + c] = chs[c]![chs[c]!.length >> 1]!;
      }
      fixed[cell] = 1;
    } else {
      for (let c = 0; c < 3; c++) grid[cell * 3 + c] = borderRgb[c]!;
    }
  }
  const relax = (iters: number) => {
    for (let it = 0; it < iters; it++) {
      for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
        const cell = cy * gw + cx;
        if (fixed[cell]) continue;
        for (let c = 0; c < 3; c++) {
          let sum = 0, cnt = 0;
          if (cx > 0) { sum += grid[(cell - 1) * 3 + c]!; cnt++; }
          if (cx < gw - 1) { sum += grid[(cell + 1) * 3 + c]!; cnt++; }
          if (cy > 0) { sum += grid[(cell - gw) * 3 + c]!; cnt++; }
          if (cy < gh - 1) { sum += grid[(cell + gw) * 3 + c]!; cnt++; }
          if (cnt) grid[cell * 3 + c] = sum / cnt;
        }
      }
    }
  };
  const smoothGrid = () => {
    const tmp = grid.slice();
    for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
      const cell = cy * gw + cx;
      const l = cy * gw + Math.max(0, cx - 1), r = cy * gw + Math.min(gw - 1, cx + 1);
      for (let c = 0; c < 3; c++) tmp[cell * 3 + c] = 0.25 * grid[l * 3 + c]! + 0.5 * grid[cell * 3 + c]! + 0.25 * grid[r * 3 + c]!;
    }
    for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
      const cell = cy * gw + cx;
      const u = Math.max(0, cy - 1) * gw + cx, d = Math.min(gh - 1, cy + 1) * gw + cx;
      for (let c = 0; c < 3; c++) grid[cell * 3 + c] = 0.25 * tmp[u * 3 + c]! + 0.5 * tmp[cell * 3 + c]! + 0.25 * tmp[d * 3 + c]!;
    }
  };
  relax(80);
  smoothGrid();

  const x0T = new Int32Array(width), x1T = new Int32Array(width), fxT = new Float64Array(width);
  const y0T = new Int32Array(height), y1T = new Int32Array(height), fyT = new Float64Array(height);
  for (let x = 0; x < width; x++) {
    const gx = Math.max(0, Math.min(gw - 1, (x + 0.5) * gw / width - 0.5));
    x0T[x] = Math.floor(gx); x1T[x] = Math.min(gw - 1, x0T[x]! + 1); fxT[x] = gx - x0T[x]!;
  }
  for (let y = 0; y < height; y++) {
    const gy = Math.max(0, Math.min(gh - 1, (y + 0.5) * gh / height - 0.5));
    y0T[y] = Math.floor(gy); y1T[y] = Math.min(gh - 1, y0T[y]! + 1); fyT[y] = gy - y0T[y]!;
  }
  const sampleField = (x: number, y: number, out: Float64Array) => {
    const x0 = x0T[x]!, x1 = x1T[x]!, fx = fxT[x]!, y0 = y0T[y]!, y1 = y1T[y]!, fy = fyT[y]!;
    const i00 = (y0 * gw + x0) * 3, i01 = (y0 * gw + x1) * 3, i10 = (y1 * gw + x0) * 3, i11 = (y1 * gw + x1) * 3;
    for (let c = 0; c < 3; c++) {
      out[c] = (grid[i00 + c]! * (1 - fx) + grid[i01 + c]! * fx) * (1 - fy) + (grid[i10 + c]! * (1 - fx) + grid[i11 + c]! * fx) * fy;
    }
  };

  const bPix = new Float64Array(3);
  const sweepCand = new Uint8Array(n);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    sampleField(x, y, bPix);
    const i = y * width + x, p = i * 4;
    const diff = Math.max(Math.abs(rgba[p]! - bPix[0]!), Math.abs(rgba[p + 1]! - bPix[1]!), Math.abs(rgba[p + 2]! - bPix[2]!));
    if (diff <= sweepThreshold) sweepCand[i] = 1;
  }
  const extSweep = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seedSweep = (i: number) => { if (sweepCand[i] && !extSweep[i]) { extSweep[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x++) { seedSweep(x); seedSweep((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { seedSweep(y * width); seedSweep(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) seedSweep(i - 1); if (x < width - 1) seedSweep(i + 1);
    if (i >= width) seedSweep(i - width); if (i < n - width) seedSweep(i + width);
  }
  if (tail < n * 0.12) return null;

  fixed.fill(0);
  const cellStride = Math.max(1, Math.floor(Math.max(width / gw, height / gh) / 16));
  const minCellSamples = Math.max(4, Math.min(12, Math.floor((width / gw) * (height / gh) * 0.1)));
  for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
    const x0 = Math.floor(cx * width / gw), x1 = Math.floor((cx + 1) * width / gw);
    const y0 = Math.floor(cy * height / gh), y1 = Math.floor((cy + 1) * height / gh);
    const rs: number[] = [], gs: number[] = [], bs: number[] = [];
    for (let y = y0; y < y1; y += cellStride) for (let x = x0; x < x1; x += cellStride) {
      const i = y * width + x;
      if (!extSweep[i]) continue;
      if (x >= 2 && !extSweep[i - 2]) continue;
      if (x < width - 2 && !extSweep[i + 2]) continue;
      if (y >= 2 && !extSweep[i - 2 * width]) continue;
      if (y < height - 2 && !extSweep[i + 2 * width]) continue;
      const p = i * 4;
      rs.push(rgba[p]!); gs.push(rgba[p + 1]!); bs.push(rgba[p + 2]!);
    }
    if (rs.length >= minCellSamples) {
      rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
      const q = Math.min(rs.length - 1, Math.floor(rs.length * 0.6)), cell = cy * gw + cx;
      grid[cell * 3] = rs[q]!; grid[cell * 3 + 1] = gs[q]!; grid[cell * 3 + 2] = bs[q]!;
      fixed[cell] = 1;
    }
  }
  if (!fixed.some(v => v === 1)) return null;
  relax(80);
  smoothGrid();
  smoothGrid();

  let sqSum = 0, sCount = 0;
  const devs: number[] = [];
  const checkStride = Math.max(1, Math.floor(n / 32768));
  for (let i = 0; i < n; i += checkStride) {
    if (!extSweep[i]) continue;
    const x = i % width, y = (i - x) / width, p = i * 4;
    sampleField(x, y, bPix);
    let maxD = 0;
    for (let c = 0; c < 3; c++) {
      const d = rgba[p + c]! - bPix[c]!;
      sqSum += d * d;
      maxD = Math.max(maxD, Math.abs(d));
    }
    devs.push(maxD);
    sCount++;
  }
  if (sCount < 16) return null;
  const fieldRms = Math.sqrt(sqSum / (sCount * 3));
  if (fieldRms > 4.5) return null;
  devs.sort((a, b) => a - b);
  const noiseSigma = devs[Math.floor(devs.length * 0.85)]!;

  const matchSweep = new Uint8Array(n);
  const boxPossible = new Uint8Array(n);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    sampleField(x, y, bPix);
    const i = y * width + x, p = i * 4;
    let diff = 0, rMin = Infinity, rMax = -Infinity, maxDrop = -Infinity, minDrop = Infinity;
    for (let c = 0; c < 3; c++) {
      const drop = bPix[c]! - rgba[p + c]!;
      diff = Math.max(diff, Math.abs(drop));
      minDrop = Math.min(minDrop, drop); maxDrop = Math.max(maxDrop, drop);
      const ratio = rgba[p + c]! / Math.max(1, bPix[c]!);
      rMin = Math.min(rMin, ratio); rMax = Math.max(rMax, ratio);
    }
    if (diff <= sweepThreshold) matchSweep[i] = 1;
    // Ambient floor falloff is ignored when measuring product bounds, while dark cast shadows remain inside the framed box.
    const softFloorShadow = minDrop >= -2 && maxDrop <= 28 && (rMax - rMin) <= 0.055;
    if (diff <= sweepThreshold || softFloorShadow) boxPossible[i] = 1;
  }

  const boxExterior = new Uint8Array(n);
  head = 0; tail = 0;
  const seedBox = (i: number) => { if (boxPossible[i] && !boxExterior[i]) { boxExterior[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x++) { seedBox(x); seedBox((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { seedBox(y * width); seedBox(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) seedBox(i - 1); if (x < width - 1) seedBox(i + 1);
    if (i >= width) seedBox(i - width); if (i < n - width) seedBox(i + width);
  }
  const rawSubject = Uint8Array.from(boxExterior, v => v ? 0 : 255);
  const cleaned = cleanProductComponents(rawSubject, width, height);
  const closedSubject = preserveProductInteriors(cleaned.mask, width, height).mask;
  const sanity = maskSanity(closedSubject, { width, height });
  if (!sanity.sane) return null;
  const subjectBox = alphaBoundingBox(closedSubject, { width, height }, 128);
  if (!subjectBox) return null;
  const touchesBorder = sanity.borderContact > 0 || subjectBox.x === 0 || subjectBox.y === 0
    || subjectBox.x + subjectBox.width >= width || subjectBox.y + subjectBox.height >= height;

  const cleanSweep = new Uint8Array(n);
  head = 0; tail = 0;
  const seedClean = (i: number) => { if (matchSweep[i] && !cleanSweep[i]) { cleanSweep[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x++) { seedClean(x); seedClean((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { seedClean(y * width); seedClean(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) seedClean(i - 1); if (x < width - 1) seedClean(i + 1);
    if (i >= width) seedClean(i - width); if (i < n - width) seedClean(i + width);
  }
  // Non-rectangular enclosed openings with sharp surrounding contrast (such as ring and bracelet loops) normalize with the sweep, while rectangular pale labels stay protected (ADR 0133).
  const visitedHole = new Uint8Array(n);
  for (let start = 0; start < n; start++) {
    if (!matchSweep[start] || cleanSweep[start] || visitedHole[start]) continue;
    let h = 0, t = 0, perim = 0, sharp = 0, minX = width, maxX = 0, minY = height, maxY = 0;
    queue[t++] = start; visitedHole[start] = 1;
    while (h < t) {
      const i = queue[h++]!, x = i % width, y = (i - x) / width;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      sampleField(x, y, bPix);
      for (let d = 0; d < 4; d++) {
        const dx = d === 0 ? -1 : d === 1 ? 1 : 0, dy = d === 2 ? -1 : d === 3 ? 1 : 0;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const j = ny * width + nx;
        if (matchSweep[j] && !cleanSweep[j]) {
          if (!visitedHole[j]) { visitedHole[j] = 1; queue[t++] = j; }
        } else if (!cleanSweep[j]) {
          perim++;
          for (let step = 1; step <= 5; step++) {
            const sx = x + dx * step, sy = y + dy * step;
            if (sx < 0 || sx >= width || sy < 0 || sy >= height) break;
            const q = (sy * width + sx) * 4;
            const contrast = Math.max(Math.abs(rgba[q]! - bPix[0]!), Math.abs(rgba[q + 1]! - bPix[1]!), Math.abs(rgba[q + 2]! - bPix[2]!));
            if (contrast >= 24) { sharp++; break; }
          }
        }
      }
    }
    const boxArea = (maxX - minX + 1) * (maxY - minY + 1);
    if (t >= 16 && t <= n * 0.25 && t / boxArea <= 0.88 && perim > 0 && sharp / perim >= 0.8) {
      for (let k = 0; k < t; k++) cleanSweep[queue[k]!] = 1;
    }
  }

  const sweepShadow = cleanSweep.slice();
  head = 0; tail = 0;
  for (let i = 0; i < n; i++) if (cleanSweep[i]) queue[tail++] = i;
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    for (let d = 0; d < 4; d++) {
      const nx = x + (d === 0 ? -1 : d === 1 ? 1 : 0);
      if (nx < 0 || nx >= width) continue;
      const j = i + (d === 0 ? -1 : d === 1 ? 1 : d === 2 ? -width : width);
      if (j < 0 || j >= n || sweepShadow[j]) continue;
      const jy = (j - nx) / width, p = j * 4;
      sampleField(nx, jy, bPix);
      let rMin = Infinity, rMax = -Infinity;
      for (let c = 0; c < 3; c++) {
        const r = linear[rgba[p + c]!]! / Math.max(0.05, linear[Math.round(bPix[c]!)]!);
        rMin = Math.min(rMin, r); rMax = Math.max(rMax, r);
      }
      if (rMax <= 1.03 && rMin >= 0.2 && rMax - rMin <= 0.065) {
        sweepShadow[j] = 1;
        queue[tail++] = j;
      }
    }
  }

  const dist3 = new Uint8Array(n);
  for (let i = 0; i < n; i++) dist3[i] = cleanSweep[i] ? 0 : 15;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    let best = dist3[i]!;
    if (!best) continue;
    if (x > 0) best = Math.min(best, dist3[i - 1]! + 3);
    if (y > 0) {
      best = Math.min(best, dist3[i - width]! + 3);
      if (x > 0) best = Math.min(best, dist3[i - width - 1]! + 4);
      if (x < width - 1) best = Math.min(best, dist3[i - width + 1]! + 4);
    }
    dist3[i] = best;
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    let best = dist3[i]!;
    if (!best) continue;
    if (x < width - 1) best = Math.min(best, dist3[i + 1]! + 3);
    if (y < height - 1) {
      best = Math.min(best, dist3[i + width]! + 3);
      if (x < width - 1) best = Math.min(best, dist3[i + width + 1]! + 4);
      if (x > 0) best = Math.min(best, dist3[i + width - 1]! + 4);
    }
    dist3[i] = best;
  }

  // Three-band analysis matte: 0 = unshadowed sweep (< 8), 64 = preserved shadow (< 128), 255 = confident product (>= 250).
  const analysisAlpha = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (cleanSweep[i]) analysisAlpha[i] = 0;
    else if (closedSubject[i]! >= 128 && (!sweepShadow[i] || !boxExterior[i])) analysisAlpha[i] = 255;
    else analysisAlpha[i] = 64;
  }

  return {
    borderRgb, fieldRms, noiseSigma, sweepThreshold, gw, gh, grid, x0T, x1T, fxT, y0T, y1T, fyT,
    cleanSweep, sweepShadow, dist3, analysisAlpha, closedSubject, rawSubject, subjectBox, touchesBorder, retainedComponents: cleaned.retained,
  };
}

export function cutout(source: DecodedSource): CutoutCandidate {
  if (source.alphaInput) return { alpha: Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!), foreground: source.rgba, reasons: [] as string[], route: 'source-alpha', usable: true, sweep: null };
  const separated = separatePlainProduct(source, 'auto', 'preserve');
  let touchesFrame = false;
  if (separated && !separated.evidence.framePreserved) {
    const { width, height } = source;
    for (let x = 0; x < width && !touchesFrame; x++) if (separated.alpha[x]! >= 128 || separated.alpha[(height - 1) * width + x]! >= 128) touchesFrame = true;
    for (let y = 1; y < height - 1 && !touchesFrame; y++) if (separated.alpha[y * width]! >= 128 || separated.alpha[y * width + width - 1]! >= 128) touchesFrame = true;
  }
  const usable = Boolean(separated && !separated.evidence.framePreserved && !touchesFrame && separated.evidence.retainedComponents === 1
    && separated.evidence.shadowPixels === 0 && separated.evidence.edgeConfidence >= 0.95 && separated.evidence.boundarySharpFraction >= 0.9
    && !separated.evidence.reasons.some(reason => ['thin-parts', 'shadow-or-reflective-subject', 'edge-colour-not-a-background-mixture', 'low-contrast-subject-boundary'].includes(reason)));
  if (separated && usable && (separated.evidence.removedPixels < DETACHED_PART_PIXELS || erasedDetachedPixels(source, separated.alpha, productBackground(source).rgb) < DETACHED_PART_PIXELS)) {
    let alpha = separated.alpha;
    const raster = { width: source.width, height: source.height, data: source.rgba };
    alpha = preserveAttachedCutoutParts(raster, alpha);
    const statistics = cutoutBorderStatistics(raster);
    if (statistics) {
      const detailed = Float32Array.from(alpha, value => value / 255);
      removeEnclosedBackground(raster, detailed, statistics);
      alpha = Uint8Array.from(detailed, value => Math.round(value * 255));
    }
    return { ...separated, alpha, reasons: [...separated.evidence.reasons], route: 'marketplace-plain-background-details', usable: true, boundsUsable: true, sweep: null };
  }
  const sweep = analyzePlainSweep(source);
  if (sweep) {
    const reasons = separated ? [...separated.evidence.reasons] : ['smooth-gradient-sweep'];
    return { alpha: sweep.analysisAlpha, foreground: source.rgba, reasons, route: 'plain-background-field', usable: false, boundsUsable: true, sweep };
  }
  if (!separated) return { alpha: new Uint8Array(source.width * source.height).fill(255), foreground: source.rgba, reasons: ['textured-background'], route: 'unavailable', usable: false, boundsUsable: false, sweep: null };
  return { ...separated, alpha: separated.alpha, reasons: [...separated.evidence.reasons], route: 'marketplace-plain-background-details', usable: false, boundsUsable: !separated.evidence.framePreserved, sweep: null };
}

function clippedBox(box: Rect, source: Pick<DecodedSource, 'width' | 'height'>): boolean {
  return box.x === 0 || box.y === 0 || box.x + box.width >= source.width || box.y + box.height >= source.height;
}

function subjectGeometry(box: Rect, source: Pick<DecodedSource, 'width' | 'height'>) {
  return { box, fill: Math.max(box.width / source.width, box.height / source.height),
    centre: [(box.x + box.width / 2) / source.width, (box.y + box.height / 2) / source.height],
    margins: [box.x / source.width, box.y / source.height, (source.width - box.x - box.width) / source.width, (source.height - box.y - box.height) / source.height] };
}

export function measure(source: DecodedSource, matte: CutoutCandidate = cutout(source), includeGroundline = false, markBoxes: readonly Rect[] = []): Measurement {
  const bg = productBackground(source);
  const boundsAllowed = matte.usable || Boolean(matte.boundsUsable);
  const toneBox = boundsAllowed ? (matte.sweep ? matte.sweep.subjectBox : alphaBoundingBox(matte.alpha, source, 128)) : null;
  const geometryAlpha = markBoxes.length ? excludeMarkBoxes(matte.sweep?.closedSubject ?? matte.alpha, source, markBoxes) : matte.alpha;
  const box = markBoxes.length && boundsAllowed ? alphaBoundingBox(geometryAlpha, source, 128) : toneBox;
  const excluded = markBoxes.map(box => paddedMarkBox(box, source));
  const isMarkPixel = (i: number) => {
    const x = i % source.width, y = Math.floor(i / source.width);
    return excluded.some(box => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height);
  };
  const hasPlainNeutral = Boolean(matte.sweep) || (bg.plain && Math.min(...bg.rgb) >= 160 && Math.max(...bg.rgb) - Math.min(...bg.rgb) <= 30);
  const clippedBackdrop = !source.alphaInput && hasPlainNeutral && Math.min(...bg.rgb) >= 252;
  const neutralReference = !source.alphaInput && hasPlainNeutral;
  const neutral = bg.rgb.map(v => linear[v]!);
  const grey = neutral.reduce((s, v) => s + v, 0) / 3;
  const gains = neutral.map(v => grey / Math.max(v, 0.001));
  let squared = 0, count = 0;
  const stride = Math.max(1, Math.ceil(source.width * source.height / 65536));
  for (let i = 0; i < source.width * source.height; i += stride) {
    if (excluded.length && isMarkPixel(i)) continue;
    if (!source.alphaInput && (toneBox ? matte.alpha[i]! < 8 : (i < source.width || i >= source.width * (source.height - 1) || i % source.width === 0 || i % source.width === source.width - 1))) {
      for (let c = 0; c < 3; c++) squared += (source.rgba[i * 4 + c]! - bg.rgb[c]!) ** 2;
      count++;
    }
  }
  const { values: [luminance] } = measureToneQuantiles(source.width, source.height, stride, exposureQuantiles, (i, values) => {
    if (excluded.length && isMarkPixel(i)) return false;
    if ((toneBox ? matte.alpha[i]! : source.rgba[i * 4 + 3]!) < 250) return false;
    const p = i * 4;
    const l = 0.2126 * linear[source.rgba[p]!]! * (neutralReference ? gains[0]! : 1)
      + 0.7152 * linear[source.rgba[p + 1]!]! * (neutralReference ? gains[1]! : 1)
      + 0.0722 * linear[source.rgba[p + 2]!]! * (neutralReference ? gains[2]! : 1);
    values[0] = l;
    return l > 0.001 && l < 0.98;
  });
  const contactY = includeGroundline && box && matte.usable && !clippedBox(box, source)
    ? measureProductContactY(geometryAlpha, source, box) : null;
  const separation = (matte.usable && box) || (matte.route === 'plain-background-field' && box) ? matte.route : 'review-required';
  return { width: source.width, height: source.height, aspect: source.width / source.height, megapixels: source.width * source.height / 1e6,
    background: { rgb: bg.rgb, rms: count ? Math.sqrt(squared / (count * 3)) : 0, uniformFraction: bg.uniformFraction, samples: count },
    subject: box ? { ...subjectGeometry(box, source),
      ...(includeGroundline ? { groundline: contactY === null ? null : contactY / source.height } : {}) } : null,
    neutralReference, whiteBalance: neutralReference ? [Math.log2(neutral[0]! / neutral[1]!), Math.log2(neutral[2]! / neutral[1]!)] : null,
    exposure: luminance == null ? null : Math.log2(luminance),
    exposureBasis: toneBox ? 'subject' : 'frame',
    clippedBackdrop,
    separation, reasons: matte.reasons };
}
/** Receives one product's views, or every image when the caller explicitly requests whole-set matching. */
export function setTarget(
  items: Measurement[],
  scope: ToneScope = 'product-groups',
  options?: { exposureEvidence?: 'required' },
): SetTarget {
  const exposures = items.flatMap(m => m.exposure === null || m.exposureBasis === 'frame' ? [] : [m.exposure]);
  const frame = items.flatMap(m => m.exposureBasis === 'frame' && m.exposure !== null ? [m.exposure] : []);
  const wb = items.flatMap(m => m.whiteBalance && (scope === 'whole-set' || !m.clippedBackdrop) ? [m.whiteBalance] : []);
  const minPeers = scope === 'whole-set' ? 1 : 2;
  // Match foldersWithEvidence in src/lib/marketplace/toneMatch.ts: a textured frame alone supplies no reference.
  const unverifiedClipped = scope === 'product-groups' && options?.exposureEvidence === 'required'
    && exposures.length >= minPeers && !items.some(item => item.clippedBackdrop !== true
      && (item.neutralReference || (item.exposure !== null && item.exposureBasis === 'subject')));
  return {
    exposure: exposures.length >= minPeers && !unverifiedClipped ? median(exposures) : null,
    whiteBalance: wb.length >= minPeers ? [median(wb.map(v => v[0]!)), median(wb.map(v => v[1]!))] : null,
    images: exposures.length,
    frameExposure: scope === 'whole-set' && frame.length ? median(frame) : null,
    frameImages: frame.length,
    scope,
    ...(unverifiedClipped ? { exposureReason: TONE_KEPT_FOLDER_UNVERIFIED } : {}),
  };
}

function measurableBackdrop(measurement: Measurement): [number, number, number] | null {
  if (!measurement.neutralReference || measurement.clippedBackdrop || measurement.background.samples < 32) return null;
  const rgb = measurement.background.rgb;
  if (Math.min(...rgb) < 155 || Math.max(...rgb) > 250 || Math.max(...rgb) - Math.min(...rgb) > 30) return null;
  return [linear[rgb[0]!]!, linear[rgb[1]!]!, linear[rgb[2]!]!];
}

export function consistencyBackdropTarget(items: readonly Measurement[]): ToneTarget | null {
  return backdropToneTarget(items.flatMap(measurement => {
    const rgb = measurableBackdrop(measurement);
    return rgb ? [rgb] : [];
  }));
}
export function findings(m: Measurement, target: SetTarget, policy: ConsistencyPolicy, spec?: PresentationSpec): Finding[] {
  const flags: Finding[] = [];
  const add = (metric: string, measured: Finding['measured'], desired: Finding['target'], tolerance: number, bad: boolean) => { if (bad) flags.push({ metric, measured, target: desired, tolerance }); };
  const desiredBackground = spec ? parseHexBackgroundColor(spec.background) : [255, 255, 255];
  add('background-colour', m.background.rgb, desiredBackground, 3, m.background.samples > 0
    && m.background.rgb.some((v, c) => Math.abs(v - desiredBackground[c]!) > 3));
  add('background-evenness', m.background.rms, 0, 4, m.background.samples > 0 && m.background.rms > 4);
  add('aspect', m.aspect, policy.width / policy.height, 0.01, Math.abs(m.aspect / (policy.width / policy.height) - 1) > 0.01);
  add('pixel-size', [m.width, m.height], [policy.width, policy.height], 0, m.width !== policy.width || m.height !== policy.height);
  if (m.subject) {
    add('subject-fill', m.subject.fill, 1 - 2 * policy.margin, 0.04, Math.abs(m.subject.fill - (1 - 2 * policy.margin)) > 0.04);
    const baseline = spec?.framing.baseline;
    const centre = baseline ? [m.subject.centre[0]!] : m.subject.centre;
    add('subject-position', centre, baseline ? [0.5] : [0.5, 0.5], 0.025, centre.some(v => Math.abs(v - 0.5) > 0.025));
    if (baseline) {
      const contact = m.subject.groundline ?? null;
      add('groundline', contact, baseline.fraction, 0.025, contact === null || Math.abs(contact - baseline.fraction) > 0.025);
    }
  } else flags.push({ metric: 'subject-unmeasurable', measured: null, target: null, tolerance: 0, reason: m.reasons.join('; ') });
  if (m.clippedBackdrop && target.scope === 'product-groups') flags.push({ metric: 'white-balance-unmeasurable', measured: null, target: null, tolerance: 0, reason: CLIPPED_BACKDROP });
  else if (m.whiteBalance && target.whiteBalance) add('white-balance-against-set', m.whiteBalance, target.whiteBalance, 0.04, m.whiteBalance.some((v, i) => Math.abs(v - target.whiteBalance![i]!) > 0.04));
  else flags.push({ metric: 'white-balance-unmeasurable', measured: null, target: null, tolerance: 0, reason: 'No near-neutral pale background reference; product colour is not a grey card' });
  if (m.whiteBalance) add('neutral-cast', m.whiteBalance, [0, 0], 0.04, m.whiteBalance.some(v => Math.abs(v) > 0.04));
  const exposureTarget = m.exposureBasis === 'frame' ? target.frameExposure ?? null : target.exposure;
  if (m.exposure !== null && exposureTarget !== null) add('exposure-against-set', m.exposure, exposureTarget, 0.2, Math.abs(m.exposure - exposureTarget) > 0.2);
  else flags.push({ metric: 'exposure-unmeasurable', measured: null, target: null, tolerance: 0,
    reason: target.scope === 'product-groups' ? (m.exposureBasis === 'frame' ? TONE_KEPT_NO_PEERS : target.exposureReason ?? TONE_KEPT_NO_PEERS) : undefined });
  return flags;
}

function planConsistencyFrame(source: DecodedSource, policy: ConsistencyPolicy, matte: CutoutCandidate,
  measurement: Measurement, spec?: PresentationSpec, productAlpha = matte.alpha, markFramed = false) {
  const full = matte.usable && measurement.subject !== null;
  const sweep = !full && measurement.subject !== null && (matte.boundsUsable ?? true) ? matte.sweep ?? null : null;
  const plainField = sweep !== null;
  let box = measurement.subject?.box ?? { x: 0, y: 0, width: source.width, height: source.height };

  let transform = planLayout(box, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: measurement.subject ? 1 - 2 * policy.margin : 1 }, exportCanvas: { width: policy.width, height: policy.height } });
  let cropped = full;
  if (plainField) {
    cropped = !sweep.touchesBorder;
    // Bounds ignore specks, and small lettering counts as specks: a line of text must not fall off the canvas.
    // A frame planned around a vendor mark is refused for review instead (MARK_FRAME_REASON).
    const lettering = cropped && !markFramed ? detachedPartsBeyond(source, sweep, transform) : null;
    if (lettering) {
      const x = Math.min(box.x, lettering.x), y = Math.min(box.y, lettering.y);
      box = { x, y, width: Math.max(box.x + box.width, lettering.x + lettering.width) - x, height: Math.max(box.y + box.height, lettering.y + lettering.height) - y };
      transform = planLayout(box, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 - 2 * policy.margin }, exportCanvas: { width: policy.width, height: policy.height } });
    }
    if (!cropped) {
      transform = planLayout({ x: 0, y: 0, width: source.width, height: source.height }, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 }, exportCanvas: { width: policy.width, height: policy.height } });
    }
  } else if (!full) {
    // A retained non-normalized photograph can crop only when the entire measured box and margin fit inside its frame.
    const cover = Math.max(policy.width / source.width, policy.height / source.height);
    cropped = measurement.subject !== null && transform.scale >= cover;
    if (cropped) {
      const translateX = Math.max(policy.width - source.width * transform.scale, Math.min(0, transform.translateX));
      const translateY = Math.max(policy.height - source.height * transform.scale, Math.min(0, transform.translateY));
      transform = { ...transform, translateX, translateY, placedBox: { left: box.x * transform.scale + translateX, top: box.y * transform.scale + translateY, right: (box.x + box.width) * transform.scale + translateX, bottom: (box.y + box.height) * transform.scale + translateY } };
    } else transform = planLayout({ x: 0, y: 0, width: source.width, height: source.height }, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 }, exportCanvas: { width: policy.width, height: policy.height } });
  }

  const fraction = spec?.framing.baseline?.fraction;
  let baseline: BaselineEvidence | undefined;
  if (fraction !== undefined) {
    const clipped = clippedBox(box, source);
    const contactY = full && !clipped ? measureProductContactY(productAlpha, source, box) : null;
    const placement = alignApprovedBaseline(transform, fraction, contactY, policy.margin, null, clipped);
    transform = placement.transform;
    baseline = placement.evidence;
  }
  return { full, sweep, plainField, box, transform, cropped, baseline };
}

/** The sweep around the product alone, when that moves the frame by a hundredth of the photo or more. */
function reframeMendedSubject(source: DecodedSource, sweep: PlainSweepAnalysis, mendedSubject: Uint8Array): PlainSweepAnalysis | null {
  const { width, height } = source;
  const closedSubject = preserveProductInteriors(cleanProductComponents(mendedSubject, width, height).mask, width, height).mask;
  const sanity = maskSanity(closedSubject, { width, height }), was = sweep.subjectBox;
  const box = sanity.sane ? alphaBoundingBox(closedSubject, { width, height }, 128) : null;
  if (!box) return null;
  const moved = Math.max(Math.abs(box.x - was.x), Math.abs(box.y - was.y), Math.abs(box.x + box.width - was.x - was.width), Math.abs(box.y + box.height - was.y - was.height));
  if (moved < Math.min(width, height) * 0.01) return null;
  return { ...sweep, rawSubject: mendedSubject, closedSubject, subjectBox: box, touchesBorder: sanity.borderContact > 0 || clippedBox(box, source) };
}

export function correct(source: DecodedSource, target: SetTarget, policy: ConsistencyPolicy, matte: CutoutCandidate = cutout(source), measurement = measure(source, matte), backdropTarget?: ToneTarget | null, spec?: PresentationSpec, marks: readonly ConsistencyMark[] = [], keepTone = false) {
  validatePolicy(policy, !!spec);
  if (keepTone) { target = keepToneTarget(target); backdropTarget = null; }
  const originalMeasurement = measurement;
  const prepared = marks.length ? prepareConsistencyMarks(source, matte.alpha, marks, matte.sweep?.closedSubject, matte.usable, matte.sweep?.rawSubject) : null;
  if (prepared?.admitted) {
    const product = matte.usable || matte.boundsUsable ? alphaBoundingBox(prepared.productAlpha, source, 128) : null;
    measurement = { ...measurement, subject: product ? { ...measurement.subject, ...subjectGeometry(product, source) } : null };
  }
  let framing = planConsistencyFrame(source, policy, matte, measurement, spec, prepared?.admitted ? prepared.productAlpha : matte.alpha, prepared?.admitted);
  if (prepared?.admitted) {
    const originalFrame = planConsistencyFrame(source, policy, matte, originalMeasurement, spec);
    const check = checkConsistencyFrame(source, matte, prepared, originalFrame.transform, framing.transform, originalMeasurement.background.rgb);
    for (const item of prepared.evidence) item.frameCheck = check;
    if (check.newlyClippedPixels > 0) {
      framing = originalFrame;
      measurement = originalMeasurement;
      prepared.admitted = false;
      for (const item of prepared.evidence) {
        item.outcome = 'clips-content'; item.applied = false; item.reason = MARK_FRAME_REASON;
      }
    }
  }
  const { full, sweep, plainField, box, transform, cropped, baseline } = framing;
  const backgroundApplied = full || plainField;
  const frame = measurement.exposureBasis === 'frame';
  const exposureTarget = frame ? target.frameExposure ?? null : target.exposure;
  const exposureImages = frame ? target.frameImages ?? 0 : target.images;
  const balance = measurement.neutralReference && target.whiteBalance !== null
    && !(target.scope === 'product-groups' && measurement.clippedBackdrop);
  const bg = measurement.background.rgb.map(v => linear[v]!);
  const desired = balance ? [2 ** target.whiteBalance![0]!, 1, 2 ** target.whiteBalance![1]!] : [1, 1, 1];
  const normalizer = bg.reduce((sum, v) => sum + v, 0) / desired.reduce((sum, v) => sum + v, 0);
  const gains = balance ? bg.map((v, c) => desired[c]! * normalizer / v) : [1, 1, 1];
  const exposureAvailable = exposureImages >= 2 && measurement.exposure !== null && exposureTarget !== null;
  const requestedEv = exposureAvailable ? exposureTarget - measurement.exposure! : 0;
  const limit = frame ? 0.25 : 0.5;
  const exposureEv = Math.max(-limit, Math.min(limit, requestedEv));
  const exposureFactor = 2 ** exposureEv;
  const placeMarks = prepared ? planConsistencyMarks(prepared, transform, !cropped) : false;
  const heroBackground = full && spec ? parseHexBackgroundColor(spec.background) : null;
  const alpha = full ? (placeMarks ? matte.alpha.slice() : matte.alpha) : Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!);
  const foreground = (full ? matte.foreground : source.rgba).slice();
  const protectBackground = !backgroundApplied && measurement.neutralReference;
  const backdrop = protectBackground ? measurableBackdrop(measurement) : null;
  const backdropTone = backdrop && backdropTarget ? planBackdropToneCorrection(backdrop, backdropTarget) : undefined;
  const backdropScale = 2 ** (backdropTone?.exposureEv ?? 0);
  let clippedChannels = 0;
  let mended: BackdropMend | null = null;

  if (sweep) {
    const { width, height, rgba } = source;
    const { noiseSigma, sweepThreshold, touchesBorder } = sweep;
    const deadband = Math.max(2.5, Math.min(5, noiseSigma * 1.5));
    const padL = !touchesBorder && transform.translateX > 0.5;
    const padR = !touchesBorder && width * transform.scale + transform.translateX < policy.width - 0.5;
    const padT = !touchesBorder && transform.translateY > 0.5;
    const padB = !touchesBorder && height * transform.scale + transform.translateY < policy.height - 0.5;
    const edgeFade = Math.max(4, Math.round(Math.min(width, height) * 0.02));
    const kept = keepTone ? productPixels(source, sweep) : null;
    let clipped = 0;
    const paint = ({ gw, grid, x0T, x1T, fxT, y0T, y1T, fyT, cleanSweep, sweepShadow, dist3 }: PlainSweepAnalysis, foreground: Uint8Array, skipWhite = false) => {
    clipped = 0;
    for (let y = 0; y < height; y++) {
      const y0 = y0T[y]!, y1 = y1T[y]!, fy = fyT[y]!;
      for (let x = 0; x < width; x++) {
        if (skipWhite && (foreground[(y * width + x) * 4]! & foreground[(y * width + x) * 4 + 1]! & foreground[(y * width + x) * 4 + 2]!) === 255) continue;
        const i = y * width + x, p = i * 4;
        if (!alpha[i]) continue;
        const x0 = x0T[x]!, x1 = x1T[x]!, fx = fxT[x]!;
        const i00 = (y0 * gw + x0) * 3, i01 = (y0 * gw + x1) * 3, i10 = (y1 * gw + x0) * 3, i11 = (y1 * gw + x1) * 3;
        let srgbDiff = 0, rMax = 0, rMin = Infinity, brightAboveSweep = 0;
        const bLin = [0, 0, 0], lPix = [0, 0, 0];
        for (let c = 0; c < 3; c++) {
          const bSrgb = (grid[i00 + c]! * (1 - fx) + grid[i01 + c]! * fx) * (1 - fy) + (grid[i10 + c]! * (1 - fx) + grid[i11 + c]! * fx) * fy;
          const bClamped = Math.max(1, Math.min(255, bSrgb));
          const bi = Math.floor(bClamped), bf = bClamped - bi;
          const bl = linear[bi]! * (1 - bf) + linear[Math.min(255, bi + 1)]! * bf;
          bLin[c] = Math.max(0.05, bl);
          lPix[c] = linear[rgba[p + c]!]!;
          srgbDiff = Math.max(srgbDiff, Math.abs(rgba[p + c]! - bClamped));
          const ratio = lPix[c]! / bLin[c]!;
          rMax = Math.max(rMax, ratio);
          rMin = Math.min(rMin, ratio);
          brightAboveSweep = Math.max(brightAboveSweep, lPix[c]! - bLin[c]!);
        }
        if (cleanSweep[i]) {
          const keepShadow = smoothstep(deadband, deadband * 2.5, srgbDiff);
          for (let c = 0; c < 3; c++) {
            const norm = Math.min(1, lPix[c]! / bLin[c]!);
            const v = 1 + (norm - 1) * keepShadow;
            foreground[p + c] = Math.round(linearToSrgbChannel(v) * 255);
          }
          continue;
        }
        // Blend from shadow-preserving field normalization to subject tone across both edge distance and colour separation so soft shadows never form an isophote seam.
        const edgeWeight = smoothstep(0.5, 3.5, dist3[i]! / 3);
        const colourWeight = smoothstep(sweepThreshold, sweepThreshold + 44, srgbDiff);
        let wSubj = edgeWeight * colourWeight;
        const relChroma = rMax - rMin;
        if (sweepShadow[i] || (rMax <= 1.02 && relChroma <= 0.16)) {
          const shadowHold = smoothstep(0.35, 0.8, rMax) * (1 - smoothstep(0.07, 0.16, relChroma));
          wSubj *= 1 - shadowHold;
        }
        // Dividing by the backdrop field lightens whatever is taken for shadow. With --keep-tone nothing inside the
        // product may be lightened, so only the 3.5 px edge band still blends.
        const keepPixel = kept?.[i] === 1;
        if (keepPixel) wSubj = Math.max(wSubj, edgeWeight);
        if (brightAboveSweep > 0) {
          wSubj = Math.max(wSubj, smoothstep(0.005, 0.04, brightAboveSweep));
        }
        const protectWeight = exposureFactor < 1 ? smoothstep(12, 48, srgbDiff) : 1;
        const effExp = 1 + (exposureFactor - 1) * protectWeight;

        let borderWhite = 0;
        if (padL && x < edgeFade) borderWhite = Math.max(borderWhite, 1 - x / edgeFade);
        if (padR && width - 1 - x < edgeFade) borderWhite = Math.max(borderWhite, 1 - (width - 1 - x) / edgeFade);
        if (padT && y < edgeFade) borderWhite = Math.max(borderWhite, 1 - y / edgeFade);
        if (padB && height - 1 - y < edgeFade) borderWhite = Math.max(borderWhite, 1 - (height - 1 - y) / edgeFade);
        borderWhite = borderWhite * borderWhite * (3 - 2 * borderWhite);

        for (let c = 0; c < 3; c++) {
          const norm = Math.min(1, lPix[c]! / bLin[c]!);
          const subj = lPix[c]! * gains[c]! * effExp;
          let val = norm * (1 - wSubj) + subj * wSubj;
          if (borderWhite > 0 && sweepShadow[i] && !keepPixel) val = val * (1 - borderWhite) + borderWhite;
          if (val > 1) clipped++;
          foreground[p + c] = Math.round(linearToSrgbChannel(Math.min(1, Math.max(0, val))) * 255);
        }
      }
    }
    };
    paint(sweep, foreground);
    clippedChannels += clipped;
    const mend = mendBackdropPatches(source, sweep, foreground, paint);
    if (mend) {
      mended = mend;
      // A patch once taken for the product had pushed the frame off centre.
      const reframed = marks.length || !mend.rawSubject ? null : reframeMendedSubject(source, sweep, mend.rawSubject);
      if (reframed) {
        return correct(source, target, policy, { ...matte, sweep: reframed, reframed: true },
          { ...measurement, subject: { ...measurement.subject, ...subjectGeometry(reframed.subjectBox, source) } }, backdropTarget, spec, marks, keepTone);
      }
    }
  } else {
    for (let i = 0; i < source.width * source.height; i++) {
      if (!alpha[i]) continue;
      // Partial tone matching preserves the measured backdrop without depending on an uncertain edge mask.
      let distance = 0;
      if (protectBackground) for (let c = 0; c < 3; c++) distance = Math.max(distance, Math.abs(source.rgba[i * 4 + c]! - measurement.background.rgb[c]!));
      const weight = protectBackground ? Math.max(0, Math.min(1, (distance - 12) / 36)) : 1;
      let smoothWeight = weight * weight * (3 - 2 * weight);
      if (!full) {
        // Even a textured frame can contain a white sweep; preserve neutral highlights when no backdrop is admitted.
        const minimum = Math.min(linear[source.rgba[i * 4]!]!, linear[source.rgba[i * 4 + 1]!]!, linear[source.rgba[i * 4 + 2]!]!);
        const highlight = Math.max(0, Math.min(1, (minimum - 0.75) / 0.25));
        smoothWeight *= 1 - highlight * highlight * (3 - 2 * highlight);
      }
      const factor = 1 + (exposureFactor - 1) * smoothWeight;
      const backdropWeight = backdropTone && measurement.subject ? (1 - weight) ** 2 * (1 - matte.alpha[i]! / 255) : 0;
      for (let c = 0; c < 3; c++) {
        const gain = backdropTone
          ? gains[c]! * (1 - backdropWeight) + backdropTone.wbGains[c]! * backdropScale * backdropWeight
          : gains[c]!;
        const value = linear[foreground[i * 4 + c]!]! * gain * factor;
        if (value > 1) clippedChannels++;
        foreground[i * 4 + c] = Math.round(linearToSrgbChannel(Math.min(1, value)) * 255);
      }
    }
  }

  const markBackground = heroBackground ? heroBackground : backgroundApplied ? [255, 255, 255]
    : bg.map((value, c) => Math.round(linearToSrgbChannel(Math.min(1, value * (backdropTone ? backdropTone.wbGains[c]! * backdropScale : gains[c]!))) * 255));
  if (placeMarks && prepared) for (const { paddedBox: b } of prepared.evidence) {
    for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) {
      const i = y * source.width + x;
      alpha[i] = full ? 0 : 255;
      for (let c = 0; c < 3; c++) foreground[i * 4 + c] = markBackground[c]!;
      foreground[i * 4 + 3] = full ? 0 : 255;
    }
  }
  const enlargement = transform.scale;
  const grades: Record<'background' | 'framing' | 'whiteBalance' | 'exposure' | 'size', CorrectionGrade> = {
    background: full
      ? { confidence: 'high', applied: true, reason: 'Admitted source alpha or high-confidence plain-background cutout with local detail recovery' }
      : plainField
        ? { confidence: 'medium', applied: true, reason: 'Plain background field flattened to white with contact shadows and original edges preserved' }
        : { confidence: 'unavailable', applied: false, reason: 'Original background retained: ' + (measurement.reasons.join('; ') || 'cutout not admitted') },
    framing: full
      ? { confidence: 'high', applied: true, reason: 'Centred cutout at target margin' }
      : plainField
        ? (cropped
          ? { confidence: 'high', applied: true, reason: 'Centred subject at target margin on normalized white field' }
          : { confidence: 'low', applied: false, reason: 'Full frame retained on normalized white background: subject touches source border' })
        : { confidence: measurement.subject ? 'medium' : 'unavailable', applied: cropped, reason: cropped ? 'Subject bounds support a crop; original edges and background retained' : 'Full frame fitted without cropping; subject bounds or safe crop unavailable' },
    whiteBalance: { confidence: balance ? 'medium' : 'unavailable', applied: balance, reason: keepTone ? KEEP_TONE_REASON : balance ? 'Pale neutral reference matched to product-set median in linear light' : measurement.clippedBackdrop && target.scope === 'product-groups' ? CLIPPED_BACKDROP : WB_KEPT_NO_REFERENCE },
    exposure: { confidence: exposureAvailable ? frame ? 'low' : backgroundApplied ? 'medium' : 'low' : 'unavailable', applied: exposureAvailable,
      reason: exposureAvailable
        ? (frame ? 'Full-frame luminance matched only to other full frames; bounded to 0.25 EV with neutral highlights protected' : 'Subject luminance matched to product-set median; bounded to 0.5 EV' + (protectBackground ? '; pixels near the measured neutral backdrop protected' : ''))
        : keepTone ? KEEP_TONE_REASON : (frame ? TONE_KEPT_NO_PEERS : target.exposureReason ?? TONE_KEPT_NO_PEERS) },
    size: enlargement > CONSISTENCY_ENLARGEMENT_MAX
      ? { confidence: 'high', applied: false, reason: `Source too small: ${enlargement.toFixed(2)}x enlargement exceeds ${CONSISTENCY_ENLARGEMENT_MAX.toFixed(2)}x ${CONSISTENCY_CLEAN_SOURCE_SUFFIX}` }
      : { confidence: 'high', applied: true, reason: backgroundApplied ? 'Exact target dimensions on white background' : 'Exact target dimensions; aspect preserved with measured plain-background padding, otherwise white padding' },
  };
  const withheld = Object.values(grades).filter(grade => !grade.applied && grade.reason !== KEEP_TONE_REASON).map(grade => grade.reason);
  for (const item of prepared?.evidence ?? []) if (item.reason && !withheld.includes(item.reason)) withheld.push(item.reason);
  if (spec && !full) withheld.push('Hero backdrop and shadow withheld: product cutout requires review');
  if (baseline && baseline.status !== 'aligned') withheld.push('Hero baseline ' + baseline.status);
  if (keepTone && sweep && (mended || matte.reframed || mayHaveMovedProduct(source, foreground, sweep))) withheld.push(KEEP_TONE_UNSURE_REASON);
  if (Math.abs(requestedEv) > limit) withheld.push('Exposure match limited to ' + limit + ' EV');
  const empty = !alpha.some(value => value > 0);
  const status = empty ? 'skipped' : backgroundApplied && withheld.length === 0 ? 'corrected-fully' : 'corrected-partly';
  if (empty) {
    withheld.push('No visible pixels in source alpha');
    for (const grade of Object.values(grades)) { grade.applied = false; grade.confidence = 'unavailable'; grade.reason = 'Skipped: no visible pixels in source alpha'; }
  }
  const renderedHero = !empty && heroBackground && spec ? frameSubjectOnBackground({
    ...source, rgba: foreground, subjectAlpha: alpha,
    targetSize: transform.canvas, background: heroBackground, shadow: spec.shadow,
    sourceAlphaCutout: true, allowNearBottomShadow: true, transform,
  }, false) : null;
  const image = renderedHero ? { rgba: renderedHero.rgba, alpha: renderedHero.alpha, size: transform.canvas }
    : empty ? null : resampleComposite({ foreground: { ...source, data: foreground }, alpha: Float32Array.from(alpha, v => v / 255), transform });
  const analysisSource = sweep ? mended?.analysisAlpha ?? sweep.analysisAlpha : placeMarks && prepared ? prepared.productAlpha : null;
  const analysisAlpha = empty || !analysisSource ? null
    : Uint8Array.from(resampleComposite({ foreground: { ...source, data: foreground }, alpha: Float32Array.from(placeMarks ? excludeMarkBoxes(analysisSource, source, marks.map(mark => mark.box)) : analysisSource, v => v / 255), transform }).alpha, v => Math.round(v * 255));
  const padding = !backgroundApplied && measurement.background.uniformFraction >= 0.85
    ? bg.map((value, c) => Math.round(linearToSrgbChannel(Math.min(1, value * (backdropTone ? backdropTone.wbGains[c]! * backdropScale : gains[c]!))) * 255)) : [255, 255, 255];
  if (image && !backgroundApplied) {
    for (let i = 0; i < image.alpha.length; i++) if (image.alpha[i] === 0) {
      for (let c = 0; c < 3; c++) image.rgba[i * 4 + c] = padding[c]!;
    }
  }
  if (image && placeMarks && prepared) pasteConsistencyMarks(image.rgba, image.size.width, prepared);
  const mode = full ? 'cutout' : plainField ? 'plain-background' : measurement.subject ? 'bounds-and-tone' : 'tone-and-size-only';
  return {
    image,
    analysisAlpha,
    marks: prepared?.evidence,
    status,
    grades,
    operations: {
      background: renderedHero && spec ? spec.background : full || plainField ? '#ffffff' : 'source-preserved',
      ...(spec ? { shadow: renderedHero ? spec.shadow : null, ...(baseline ? { baseline } : {}) } : {}),
      backgroundMethod: full ? 'cutout' : plainField ? 'shadow-preserving-field' : 'source-preserved',
      paddingRgb: padding,
      whiteBalanceLinearGains: gains,
      requestedExposureEv: requestedEv,
      exposureEv,
      exposureHighlightProtection: backgroundApplied ? null : { fromLinear: 0.75, toLinear: 1, criterion: 'minimum-channel', interpolation: 'smoothstep' },
      exposureBackgroundProtection: protectBackground ? { unchangedDistance: 12, fullCorrectionDistance: 48, interpolation: 'smoothstep' } : null,
      clippedChannels,
      ...(mended ? { mendedBackdrop: { patches: mended.patches, pixels: mended.pixels } } : {}),
      transform,
      enlargement,
      sourceBox: box,
      separation: measurement.separation,
      mode,
    },
    withheld,
  };
}
export function thumbnail(source: { width: number; height: number; rgba: Uint8Array }): Uint8Array {
  const scale = Math.min(240 / source.width, 180 / source.height, 1);
  const canvas = { width: Math.max(1, Math.round(source.width * scale)), height: Math.max(1, Math.round(source.height * scale)) };
  const transform: LayoutTransform = { scale, translateX: 0, translateY: 0, canvas, mode: 'centre', placedBox: { left: 0, top: 0, right: canvas.width, bottom: canvas.height } };
  return resampleComposite({ foreground: { ...source, data: source.rgba }, alpha: Float32Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]! / 255), transform }).rgba;
}

export function summarizeMeasurements(items: Measurement[]) {
  const background = items.filter(m => m.background.samples > 0), subject = items.flatMap(m => m.subject ? [m.subject] : []);
  const range = (values: number[]) => values.length ? [Math.min(...values), Math.max(...values)] : null;
  const vector = (values: number[][], count: number) => values.length ? Array.from({ length: count }, (_, c) => median(values.map(v => v[c]!))) : null;
  return {
    measuredImages: items.length,
    backgroundRgbMedian: vector(background.map(m => m.background.rgb), 3),
    backgroundRmsMedian: background.length ? median(background.map(m => m.background.rms)) : null,
    backgroundRmsRange: range(background.map(m => m.background.rms)),
    subjectFillMedian: subject.length ? median(subject.map(s => s.fill)) : null,
    subjectFillRange: range(subject.map(s => s.fill)),
    subjectCentreMedian: vector(subject.map(s => s.centre), 2),
    subjectMarginsMedian: vector(subject.map(s => s.margins), 4),
    aspectMedian: items.length ? median(items.map(m => m.aspect)) : null,
    aspectRange: range(items.map(m => m.aspect)),
    pixelSizes: [...new Set(items.map(m => m.width + 'x' + m.height))].sort(),
    exposureRange: range(items.flatMap(m => m.exposure === null ? [] : [m.exposure])),
    whiteBalanceMedian: setTarget(items).whiteBalance,
  };
}
