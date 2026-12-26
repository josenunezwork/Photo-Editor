/**
 * Multi-cue sky segmentation and full-RGB Fast Guided Filter alpha matting.
 *
 * Pure, deterministic, dependency-free so it runs identically in a Web Worker,
 * on the main thread, and in Node tests.
 */
import {
  bilinearUpsample,
  boxBlur,
  buildGrainSmoothedLab,
  computeEdgeAwareBorderSoftening,
  computeNightLampFade,
  distanceFromMask,
  downsampleRgb,
  guidedFilterRgbCoefficients,
  oklabDist,
  oklabDistTo,
  rgbToOklab,
} from './skyGuidedFilter';

export interface SkyPreprocessGrid {
  readonly resizedWidth: number;
  readonly resizedHeight: number;
  readonly padLeft: number;
  readonly padTop: number;
}

export interface SkyMaskOptions {
  /** 0.35..0.80, default 0.55. Higher selects less (tighter at ambiguous edges). */
  readonly strictness?: number;
  /** Optional 256×256 background probability (1 = background, 0 = person). */
  readonly backgroundConfidence?: Float32Array;
  /** Optional 256×256 hair probability (class 1 of the local selfie model). */
  readonly hairConfidence?: Float32Array;
  /** Optional 256×256 solid-person probability (skin + face + clothes + other). */
  readonly solidPersonConfidence?: Float32Array;
  /** Aspect-fit preprocess geometry for the 256×256 confidence maps. */
  readonly preprocess?: SkyPreprocessGrid;
  /** Optional progress callback in [0, 1]. */
  readonly onProgress?: (progress: number) => void;
  /** Optional abort signal for cancellation. */
  readonly signal?: AbortSignal;
}

export interface SkyMaskResult {
  readonly hasSky: boolean;
  /** Full-resolution soft alpha matte (0..255). All zeros when `hasSky` is false. */
  readonly alpha8: Uint8Array;
  /** Mean sRGB color (0..255) of the detected sky. */
  readonly skyMeanRgb: readonly [number, number, number];
  /** Fraction of total pixels covered by the sky (0..1). */
  readonly coverage: number;
  /** Normalized median horizon row (0..1, 0 = top, 1 = bottom). */
  readonly horizonY: number;
  /** Normalized top sky row (0..1). */
  readonly skyTopY: number;
  /** Smoothed per-column normalized horizon row (length = min(width, 256)) for horizon-hugging gradients. */
  readonly horizonProfile: Float32Array;
  /** Diagnostic reason when `hasSky` is false. */
  readonly reason?: string;
}

export class SkyMaskCancelledError extends Error {
  constructor() {
    super('Sky detection was cancelled.');
    this.name = 'SkyMaskCancelledError';
  }
}

const WORK_MAX_SIDE = 560;
const GUIDE_MAX_SIDE = 1024;
const PROFILE_SAMPLES = 256;

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new SkyMaskCancelledError();
}

function sampleModelGrid(
  map: Float32Array | undefined,
  preprocess: SkyPreprocessGrid | undefined,
  w: number,
  h: number,
): Float32Array | null {
  if (!map || !preprocess || map.length !== 256 * 256) return null;
  const out = new Float32Array(w * h);
  const cols = new Uint8Array(w);
  for (let x = 0; x < w; x += 1) {
    cols[x] = Math.min(255, Math.max(0, Math.floor(preprocess.padLeft + ((x + 0.5) * preprocess.resizedWidth) / w)));
  }
  for (let y = 0; y < h; y += 1) {
    const mr = Math.min(255, Math.max(0, Math.floor(preprocess.padTop + ((y + 0.5) * preprocess.resizedHeight) / h))) * 256;
    const dst = y * w;
    for (let x = 0; x < w; x += 1) out[dst + x] = map[mr + cols[x]!]!;
  }
  return out;
}

function noSkyResult(width: number, height: number, reason: string): SkyMaskResult {
  return {
    hasSky: false,
    alpha8: new Uint8Array(width * height),
    skyMeanRgb: [0, 0, 0],
    coverage: 0,
    horizonY: 0,
    skyTopY: 0,
    horizonProfile: new Float32Array(PROFILE_SAMPLES),
    reason,
  };
}

/**
 * Computes a soft, fringe-free full-resolution sky alpha mask (0..255), or
 * reports `hasSky: false` when the photo has no real sky.
 */
export function computeSkyMask(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options: SkyMaskOptions = {},
): SkyMaskResult {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 4 || height < 4 || rgba.length !== width * height * 4) {
    return noSkyResult(Math.max(0, width | 0), Math.max(0, height | 0), 'invalid-dimensions');
  }
  checkAbort(options.signal);
  const strictness = Math.min(0.85, Math.max(0.25, options.strictness ?? 0.55));
  const report = (p: number) => { options.onProgress?.(p); };
  report(0.03);

  // ── 1. Working grid ────────────────────────────────────────────────────────
  const workScale = Math.min(1, WORK_MAX_SIDE / Math.max(width, height));
  const w = Math.max(4, Math.round(width * workScale));
  const h = Math.max(4, Math.round(height * workScale));
  const n = w * h;
  const { r: wr, g: wg, b: wb } = downsampleRgb(rgba, width, height, w, h);

  const lab = new Float32Array(n * 3);
  const chanL = new Float32Array(n);
  const chanA = new Float32Array(n);
  const chanB = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    rgbToOklab(wr[i]!, wg[i]!, wb[i]!, lab, i * 3);
    chanL[i] = lab[i * 3]!;
    chanA[i] = lab[i * 3 + 1]!;
    chanB[i] = lab[i * 3 + 2]!;
  }

  const bgConf = sampleModelGrid(options.backgroundConfidence, options.preprocess, w, h);
  const hairConf = sampleModelGrid(options.hairConfidence, options.preprocess, w, h);
  const solidPersonConf = sampleModelGrid(options.solidPersonConfidence, options.preprocess, w, h);
  const isSolidPerson = (idx: number): boolean => {
    if (solidPersonConf && solidPersonConf[idx]! >= 0.45) return true;
    if (bgConf && !solidPersonConf && bgConf[idx]! < 0.42) return true;
    return false;
  };
  const isHairZone = (idx: number): boolean => Boolean(hairConf && hairConf[idx]! >= 0.30);

  checkAbort(options.signal);
  report(0.10);

  // ── 2. Gradients and second-derivative micro-texture ───────────────────────
  const smoothL = boxBlur(chanL, w, h, 2);
  const smoothA = boxBlur(chanA, w, h, 2);
  const smoothB = boxBlur(chanB, w, h, 2);
  const smoothLab = new Float32Array(n * 3);
  const highPass = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const o = i * 3;
    smoothLab[o] = smoothL[i]!;
    smoothLab[o + 1] = smoothA[i]!;
    smoothLab[o + 2] = smoothB[i]!;
    highPass[i] = Math.hypot(
      chanL[i]! - smoothL[i]!,
      (chanA[i]! - smoothA[i]!) * 1.45,
      (chanB[i]! - smoothB[i]!) * 1.45,
    );
  }
  const tex = boxBlur(highPass, w, h, 3);

  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const grad = new Float32Array(n);
  const sGrad = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    const yPrev = y > 0 ? (y - 1) * w : row;
    const yNext = y + 1 < h ? (y + 1) * w : row;
    for (let x = 0; x < w; x += 1) {
      const idx = row + x;
      const xL = x > 0 ? idx - 1 : idx;
      const xR = x + 1 < w ? idx + 1 : idx;
      const dx = 0.5 * oklabDist(lab, xL, xR);
      const dy = 0.5 * oklabDist(lab, yPrev + x, yNext + x);
      gx[idx] = dx;
      gy[idx] = dy;
      grad[idx] = Math.hypot(dx, dy);
      const sdx = 0.5 * oklabDist(smoothLab, xL, xR);
      const sdy = 0.5 * oklabDist(smoothLab, yPrev + x, yNext + x);
      sGrad[idx] = Math.hypot(sdx, sdy);
    }
  }

  // Edge-preserving local texture using minimum 1-px neighbor difference:
  // On any smooth sky pixel even 1 px away from a dark mountain, tree, roof, or
  // hair edge, its sky-side neighbor has ~0 step diff, so localTex stays ~0 and
  // the sky reaches the exact 1-px boundary with zero halo.
  const localTex = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const idx = row + x;
      let minStep = Infinity;
      if (x > 0) { const d = oklabDist(lab, idx, idx - 1); if (d < minStep) minStep = d; }
      if (x + 1 < w) { const d = oklabDist(lab, idx, idx + 1); if (d < minStep) minStep = d; }
      if (y > 0) { const d = oklabDist(lab, idx, idx - w); if (d < minStep) minStep = d; }
      if (y + 1 < h) { const d = oklabDist(lab, idx, idx + w); if (d < minStep) minStep = d; }
      const own = minStep * 2.6;
      localTex[idx] = tex[idx]! < own ? tex[idx]! : own;
    }
  }

  checkAbort(options.signal);
  report(0.18);

  // ── 3. Top-edge sky seed discovery ─────────────────────────────────────────
  const seedRows = Math.max(2, Math.min(h - 1, Math.round(h * 0.035)));
  type SeedRegime = 'none' | 'blue' | 'warm' | 'overcast' | 'night';
  const colSeedRegime: SeedRegime[] = new Array<SeedRegime>(w).fill('none');
  const colSeedY = new Int32Array(w).fill(-1);
  const colSeedLab = new Float32Array(w * 3);
  const colSeedRgb = new Float32Array(w * 3);

  const classifySeed = (idx: number): SeedRegime => {
    if (isSolidPerson(idx) || isHairZone(idx)) return 'none';
    if (localTex[idx]! > 0.026 || grad[idx]! > 0.062) return 'none';
    const r = wr[idx]!;
    const g = wg[idx]!;
    const b = wb[idx]!;
    const L = chanL[idx]!;
    const chroma = Math.hypot(chanA[idx]!, chanB[idx]!);

    // Clear / blue / twilight sky: blue channel dominant or cool-leaning with daylight/twilight luma.
    if (b >= r - 0.035 && b >= g - 0.065 && L >= 0.28 && (b - r >= 0.025 || L >= 0.72)) {
      return b - r >= 0.025 ? 'blue' : 'overcast';
    }
    // Bright golden / sunset / sunrise / hazy warm sky.
    if (L >= 0.75 && g >= r * 0.72 && b >= r * 0.45 && chroma <= 0.14) {
      return 'warm';
    }
    // Smooth low-gradient golden-hour / sunset sky (including photos already graded with Sky — Golden).
    if (L >= 0.58 && r > g && g > b && chroma <= 0.18 && localTex[idx]! <= 0.016 && grad[idx]! <= 0.042) {
      return 'warm';
    }
    // Bright or smooth mid-tone neutral overcast sky.
    if ((L >= 0.78 && chroma <= 0.06) || (L >= 0.55 && chroma <= 0.045 && localTex[idx]! <= 0.015 && grad[idx]! <= 0.036)) {
      return 'overcast';
    }
    // Dark night / rainy / stormy sky (neutral to cool charcoal, very smooth, low chroma).
    if (L >= 0.12 && L <= 0.34 && chroma <= 0.032 && r - b <= 0.038 && localTex[idx]! <= 0.015 && grad[idx]! <= 0.028) {
      return 'night';
    }
    return 'none';
  };

  for (let x = 0; x < w; x += 1) {
    let bestY = -1;
    let bestScore = Infinity;
    let bestRegime: SeedRegime = 'none';
    for (let y = 0; y < seedRows; y += 1) {
      const idx = y * w + x;
      const reg = classifySeed(idx);
      if (reg === 'none') continue;
      const score = tex[idx]! * 2 + grad[idx]!;
      if (score < bestScore) {
        bestScore = score;
        bestY = y;
        bestRegime = reg;
      }
    }
    if (bestY >= 0) {
      const idx = bestY * w + x;
      colSeedRegime[x] = bestRegime;
      colSeedY[x] = bestY;
      colSeedLab[x * 3] = chanL[idx]!;
      colSeedLab[x * 3 + 1] = chanA[idx]!;
      colSeedLab[x * 3 + 2] = chanB[idx]!;
      colSeedRgb[x * 3] = wr[idx]!;
      colSeedRgb[x * 3 + 1] = wg[idx]!;
      colSeedRgb[x * 3 + 2] = wb[idx]!;
    }
  }

  // Group compatible top-edge columns into color clusters so a dark building
  // corner never contaminates a bright sky cluster (or vice versa).
  interface SeedCluster {
    cols: number[];
    sumL: number;
    sumA: number;
    sumB: number;
    nightCount: number;
    blueCount: number;
    warmCount: number;
    overcastCount: number;
  }
  const clusters: SeedCluster[] = [];
  for (let x = 0; x < w; x += 1) {
    const reg = colSeedRegime[x]!;
    if (reg === 'none') continue;
    const L = colSeedLab[x * 3]!;
    const a = colSeedLab[x * 3 + 1]!;
    const b = colSeedLab[x * 3 + 2]!;
    const isNight = reg === 'night';

    let matched: SeedCluster | null = null;
    let bestD = 0.16;
    for (const c of clusters) {
      const cNight = c.nightCount > c.cols.length * 0.5;
      if (cNight !== isNight) continue;
      const cnt = c.cols.length;
      const d = Math.hypot(L - c.sumL / cnt, (a - c.sumA / cnt) * 1.45, (b - c.sumB / cnt) * 1.45);
      if (d < bestD) {
        bestD = d;
        matched = c;
      }
    }
    if (!matched) {
      matched = { cols: [], sumL: 0, sumA: 0, sumB: 0, nightCount: 0, blueCount: 0, warmCount: 0, overcastCount: 0 };
      clusters.push(matched);
    }
    matched.cols.push(x);
    matched.sumL += L;
    matched.sumA += a;
    matched.sumB += b;
    if (reg === 'night') matched.nightCount += 1;
    else if (reg === 'blue') matched.blueCount += 1;
    else if (reg === 'warm') matched.warmCount += 1;
    else matched.overcastCount += 1;
  }

  const minSeedCols = Math.max(3, Math.floor(w * 0.08));
  let chosen: SeedCluster | null = null;
  let chosenScore = -Infinity;
  for (const c of clusters) {
    if (c.cols.length < minSeedCols) continue;
    const cnt = c.cols.length;
    const meanL = c.sumL / cnt;
    const isBlue = c.blueCount >= cnt * 0.4;
    const isNight = c.nightCount >= cnt * 0.5;
    // Prefer wider, brighter/bluer clusters over small dark corners.
    const score = (cnt / w) * (isBlue ? 1.5 : isNight ? 0.85 : 1.0 + meanL * 0.4);
    if (score > chosenScore) {
      chosenScore = score;
      chosen = c;
    }
  }
  if (!chosen) return noSkyResult(width, height, 'no-top-sky-seeds');

  const seedCount = chosen.cols.length;
  const seedMeanL = chosen.sumL / seedCount;
  const seedMeanA = chosen.sumA / seedCount;
  const seedMeanB = chosen.sumB / seedCount;
  const isNightSky = chosen.nightCount > seedCount * 0.5;
  const isBlueSky = chosen.blueCount > seedCount * 0.4;
  const isWarmSky = chosen.warmCount > seedCount * 0.4;

  const inChosenSeed = new Uint8Array(w);
  for (const x of chosen.cols) inChosenSeed[x] = 1;

  // Build nearest-seed-column lookup so every column knows its local top sky color.
  const nearestSeedCol = new Int32Array(w).fill(-1);
  let lastSeed = -1;
  for (let x = 0; x < w; x += 1) {
    if (inChosenSeed[x]) lastSeed = x;
    nearestSeedCol[x] = lastSeed;
  }
  let nextSeed = -1;
  for (let x = w - 1; x >= 0; x -= 1) {
    if (inChosenSeed[x]) nextSeed = x;
    if (nextSeed >= 0 && (nearestSeedCol[x]! < 0 || nextSeed - x < x - nearestSeedCol[x]!)) {
      nearestSeedCol[x] = nextSeed;
    }
  }

  // ── 3b. Wide flat-horizon (sea / lake) detector ────────────────────────────
  // A real sea or flat water horizon produces a row-coherent downward luminance
  // step paired with a jump from smooth sky above to rippled/textured water below.
  // Weight by the local downward step `dLum` so the peak lands on the exact
  // sky-to-water midpoint rather than several rows early in the lookahead.
  let detectedFlatHorizonY = -1;
  if (!isNightSky && h >= 24 && w >= 24) {
    const luma = new Float32Array(n);
    for (let i = 0; i < n; i += 1) luma[i] = 0.2126 * wr[i]! + 0.7152 * wg[i]! + 0.0722 * wb[i]!;
    let bestY = -1;
    let bestScore = 0;
    const yStart = Math.max(5, Math.floor(h * 0.14));
    const yEnd = Math.min(h - 6, Math.floor(h * 0.72));
    for (let y = yStart; y < yEnd; y += 1) {
      let span = 0;
      let score = 0;
      for (let x = 2; x < w - 2; x += 1) {
        const up = (luma[(y - 2) * w + x]! + luma[(y - 1) * w + x]!) * 0.5;
        const dn = (luma[(y + 1) * w + x]! + luma[(y + 2) * w + x]!) * 0.5;
        const dLum = up - dn;
        const hGrad = Math.abs(luma[y * w + x + 1]! - luma[y * w + x - 1]!) * 0.5;
        let tUp = 0;
        let tDn = 0;
        for (let k = 1; k <= 4; k += 1) {
          tUp += Math.abs(luma[(y - k) * w + x]! - luma[(y - k - 1) * w + x]!)
            + Math.abs(luma[(y - k) * w + x + 1]! - luma[(y - k) * w + x - 1]!) * 0.5;
          tDn += Math.abs(luma[(y + k) * w + x]! - luma[(y + k + 1) * w + x]!)
            + Math.abs(luma[(y + k) * w + x + 1]! - luma[(y + k) * w + x - 1]!) * 0.5;
        }
        if (dLum > 0.015 && dLum > hGrad * 1.35 && tDn > tUp * 1.75) {
          span += 1;
          score += dLum;
        }
      }
      if (span / w >= 0.42 && score > bestScore) {
        bestScore = score;
        bestY = y;
      }
    }
    if (bestY >= 0) {
      // Snap to the exact 1-px vertical gradient peak within ±2 rows of the band.
      let peakY = bestY;
      let peakDrop = -Infinity;
      for (let y = Math.max(yStart, bestY - 2); y <= Math.min(yEnd - 1, bestY + 2); y += 1) {
        let dropSum = 0;
        for (let x = 2; x < w - 2; x += 1) {
          const d1 = luma[(y - 1) * w + x]! - luma[(y + 1) * w + x]!;
          if (d1 > 0) dropSum += d1;
        }
        if (dropSum > peakDrop) {
          peakDrop = dropSum;
          peakY = y;
        }
      }
      detectedFlatHorizonY = peakY;
    }
  }

  // ── 4. Geodesic sky propagation (bucketed Dijkstra from top seeds) ─────────
  // Cost is scaled to [0..1023] integer buckets for O(N) performance.
  const MAX_BUCKET = 1024;
  // Strictness controls how far across ambiguous transitions the sky can grow.
  // Centered at default 0.55: strictDelta ∈ [-0.8 (35% loose), 0 (55% default), +1.0 (80% tight)].
  const strictDelta = (strictness - 0.55) / 0.25;
  const looseScale = Math.max(0.45, 1 - strictDelta * 0.40);
  const costLimit = (isNightSky ? 0.24 : 0.44) * Math.max(0.32, 1 - strictDelta * 0.48);
  const flatHorizonMargin = Math.round(2 - strictDelta * 2.5);
  const maxSkyY = detectedFlatHorizonY >= 0
    ? Math.max(seedRows + 2, Math.min(h - 1, detectedFlatHorizonY + flatHorizonMargin))
    : Math.max(seedRows + 2, Math.floor(h * 0.86));

  let seedSumRB = 0;
  for (const x of chosen.cols) seedSumRB += colSeedRgb[x * 3]! - colSeedRgb[x * 3 + 2]!;
  const isNeutralOrCoolSeed = seedSumRB / seedCount < 0.05;

  const cost = new Float32Array(n).fill(Infinity);
  const settled = new Uint8Array(n);
  const buckets: number[][] = Array.from({ length: MAX_BUCKET }, () => []);

  const pushBucket = (idx: number, c: number) => {
    const b = Math.min(MAX_BUCKET - 1, Math.max(0, Math.floor((c / costLimit) * (MAX_BUCKET - 1))));
    buckets[b]!.push(idx);
  };

  for (let x = 0; x < w; x += 1) {
    if (!inChosenSeed[x]) continue;
    const sy = colSeedY[x]!;
    for (let y = 0; y <= Math.max(sy, seedRows - 1); y += 1) {
      const idx = y * w + x;
      if (isSolidPerson(idx) || isHairZone(idx)) continue;
      const d = oklabDistTo(lab, idx, colSeedLab[x * 3]!, colSeedLab[x * 3 + 1]!, colSeedLab[x * 3 + 2]!);
      if (d <= 0.06 && tex[idx]! <= 0.03) {
        cost[idx] = 0;
        pushBucket(idx, 0);
      }
    }
  }

  const texFloor = (isNightSky ? 0.010 : 0.019) * Math.max(0.50, 1 - strictDelta * 0.35);
  const smoothStep = 0.018 * Math.max(0.55, 1 - strictDelta * 0.30);
  const edgeSlope = 15.0 * Math.max(0.65, 1 + strictDelta * 0.45);
  const driftTol = 0.14 * Math.max(0.45, 1 - strictDelta * 0.42);
  const lumaDropAllowance = Math.max(0.14, 0.28 - strictDelta * 0.12);
  const warmStepCap = 0.020 * Math.max(0.60, 1 - strictDelta * 0.30);
  const warmJumpCap = 0.010 * Math.max(0.60, 1 - strictDelta * 0.30);
  const warmTexCap = 0.015 * Math.max(0.65, 1 - strictDelta * 0.25);
  const minWarmHorizonL = 0.80 + Math.max(0, strictDelta) * 0.05;
  // Night-sky glow propagation uses grain-smoothed local steps (rain and noise are not edges),
  // stopping at building walls and dark silhouettes rather than color distance from top seeds.
  const nightDownTol = 0.050 * looseScale;
  const nightStepFloor = 0.0052 * Math.max(0.55, 1 - strictDelta * 0.35);
  const nightGradFloor = 0.0072 * Math.max(0.55, 1 - strictDelta * 0.35);
  const nightEdgeSlope = 44.0 * Math.max(0.65, 1 + strictDelta * 0.40);
  const nightGradSlope = 32.0 * Math.max(0.65, 1 + strictDelta * 0.40);

  for (let b = 0; b < MAX_BUCKET; b += 1) {
    const bucket = buckets[b]!;
    for (let bi = 0; bi < bucket.length; bi += 1) {
      const cur = bucket[bi]!;
      if (settled[cur]) continue;
      settled[cur] = 1;
      const curCost = cost[cur]!;
      if (curCost > costLimit) continue;

      const cx = cur % w;
      const cy = (cur - cx) / w;
      const curL = chanL[cur]!;

      // 4-neighbors: down, left, right, up (up carries an extra directional penalty).
      for (let dir = 0; dir < 4; dir += 1) {
        const nx = dir === 1 ? cx - 1 : dir === 2 ? cx + 1 : cx;
        const ny = dir === 0 ? cy + 1 : dir === 3 ? cy - 1 : cy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= maxSkyY) continue;
        const nxt = ny * w + nx;
        if (settled[nxt] || isSolidPerson(nxt)) continue;

        let edgeCost: number;
        if (isNightSky) {
          const nSmL = smoothL[nxt]!;
          const cSmL = smoothL[cur]!;
          const nSmChroma = Math.hypot(smoothA[nxt]!, smoothB[nxt]!);
          // Block dark building silhouettes, saturated colored neon signs, and burnt-out sign cores;
          // allow slow warm or bright lamp glows to propagate smoothly without cumulative drift caps.
          if (nSmL < Math.max(0.08, seedMeanL - nightDownTol)) continue;
          if (nSmChroma > 0.12 || nSmL > 0.88) continue;

          const stepSm = oklabDist(smoothLab, cur, nxt);
          edgeCost = stepSm <= nightStepFloor
            ? stepSm * 0.2
            : nightStepFloor * 0.2 + (stepSm - nightStepFloor) * nightEdgeSlope;
          const sg = sGrad[nxt]!;
          if (sg > nightGradFloor) edgeCost += (sg - nightGradFloor) * nightGradSlope;
          // Darkening step out of sky or lamp glow onto a darker building facade/roof.
          const dropSmL = cSmL - nSmL;
          if (dropSmL > 0.0035) edgeCost += (dropSmL - 0.0035) * 28.0;
          if (dir === 3) edgeCost += 0.006;
          if (isHairZone(nxt)) edgeCost += 0.16;
          edgeCost += 0.00025;
        } else {
          const nL = chanL[nxt]!;
          const nA = chanA[nxt]!;
          const nB = chanB[nxt]!;
          const stepD = oklabDist(lab, cur, nxt);

          // Local column seed color + global seed color.
          const sc = nearestSeedCol[nx]!;
          const sL = sc >= 0 ? colSeedLab[sc * 3]! : seedMeanL;
          const sA = sc >= 0 ? colSeedLab[sc * 3 + 1]! : seedMeanA;
          const sB = sc >= 0 ? colSeedLab[sc * 3 + 2]! : seedMeanB;

          // Daylight/golden/overcast sky stays luminous; never drop into dark trees, roofs, hair, or rocks.
          const minSkyL = Math.max(0.22, Math.min(sL, seedMeanL) - lumaDropAllowance);
          if (nL < minSkyL) continue;
          // Reject strong green foliage or saturated red/orange/brown foregrounds.
          if (nA < -0.055 && wg[nxt]! > wb[nxt]! + 0.03) continue; // green foliage
          if (nA > 0.095 && nL < 0.72) continue; // red/terracotta/skin/brick
          if (!isWarmSky && wr[nxt]! - wb[nxt]! > 0.24 && nL < 0.74) continue; // warm brown/sand/wood
          if (isWarmSky && nA > 0.085 && nL < 0.55) continue; // dark terracotta/rust under sunset sky
          // Allow smooth luminous Rayleigh horizon warming (e.g. peach sunset glow above pines),
          // while rejecting abrupt warm-pink jumps or lower-luma pinker skin highlights.
          if (isNeutralOrCoolSeed && nA > Math.max(0.020, sA + 0.018) && wr[nxt]! - wb[nxt]! > 0.065) {
            const isSmoothRayleighGlow =
              stepD <= warmStepCap
              && nA - chanA[cur]! <= warmJumpCap
              && localTex[nxt]! <= warmTexCap
              && nL >= minWarmHorizonL
              && nB >= 0;
            if (!isSmoothRayleighGlow) continue;
          }

          // Edge barrier: crossing a color/luma discontinuity is expensive.
          edgeCost = stepD <= smoothStep ? stepD * 0.25 : smoothStep * 0.25 + (stepD - smoothStep) * edgeSlope;

          // Strong downward brightness drop across a horizontal seam (sky -> ocean/shore/horizon).
          if (dir === 0) {
            const dropL = curL - nL;
            if (dropL > 0.025) edgeCost += (dropL - 0.025) * 9.0;
            if (gy[nxt]! > 0.032 && gy[nxt]! > gx[nxt]! * 1.15) {
              edgeCost += (gy[nxt]! - 0.032) * 8.0;
            }
          }

          // Edge-preserving micro-texture barrier (blocks sparkling sea, leaves, sand, masonry
          // without bleeding outward into smooth sky pixels right next to a mountain/tree/hair).
          const t = localTex[nxt]!;
          if (t > texFloor) edgeCost += (t - texFloor) * 24.0;

          // Gradual appearance drift penalty (tolerant of Rayleigh horizon brightening/warming).
          let driftL = nL - sL;
          if (driftL > 0) driftL *= 0.35; // brightening toward horizon is natural
          const driftA = (nA - sA) * (isBlueSky && nL >= 0.76 ? 0.85 : 1.35);
          const driftB = (nB - sB) * (isBlueSky && nL >= 0.76 && nB > sB ? 0.65 : 1.35); // warm horizon glow
          const drift = Math.hypot(driftL, driftA, driftB);
          if (drift > driftTol) edgeCost += (drift - driftTol) * 3.5;

          // Upward movement penalty discourages sneaking beneath a horizon into reflections
          // while staying low enough to wrap naturally under a person's chin, hair curls, or tree boughs.
          if (dir === 3) edgeCost += 0.014;
          if (isHairZone(nxt)) edgeCost += 0.16;
          // Tiny distance floor to discourage meandering through huge uniform areas.
          edgeCost += 0.0003;
        }

        const nextCost = curCost + edgeCost;
        if (nextCost < cost[nxt]! && nextCost <= costLimit) {
          cost[nxt] = nextCost;
          pushBucket(nxt, nextCost);
        }
      }
    }
  }

  checkAbort(options.signal);
  report(0.32);

  // Build binary working sky mask from geodesic propagation.
  const skyWork = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (cost[i]! <= costLimit) skyWork[i] = 1;
  }

  // ── 5. Water reflection & below-horizon barrier clipping ───────────────────
  // Prevent any sky bleed below a thick horizontal shoreline / ground barrier
  // in the lower two-thirds of the frame, while allowing sky to wrap cleanly
  // under overhanging hair, tree branches, and eaves in the upper sky.
  const minBarrierH = Math.max(8, Math.round(h * 0.08));
  for (let x = 0; x < w; x += 1) {
    let seenSky = false;
    let nonSkyRun = 0;
    let barrierHit = false;
    for (let y = 0; y < h; y += 1) {
      const idx = y * w + x;
      if (barrierHit) {
        skyWork[idx] = 0;
      } else if (skyWork[idx]) {
        seenSky = true;
        nonSkyRun = 0;
      } else if (seenSky) {
        nonSkyRun += 1;
        if (nonSkyRun >= minBarrierH && y >= h * 0.40) {
          barrierHit = true;
        }
      }
    }
  }

  // Keep components connected to the top seed band (first 6% of rows).
  // For night skies (urban canyons like city-rain), dark window panes or side building
  // facades can form tiny disconnected top-edge blobs separated from the sky canyon by tall
  // lit buildings — retain only the dominant sky component(s) (>= 35% of the largest).
  const compId = new Int32Array(n).fill(-1);
  const compSizes: number[] = [];
  const bfsQueue = new Int32Array(n);
  const topBand = Math.max(2, Math.round(h * 0.06));
  for (let y = 0; y < topBand; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const start = row + x;
      if (!skyWork[start] || compId[start] !== -1) continue;
      const cid = compSizes.length;
      let qh = 0;
      let qt = 0;
      compId[start] = cid;
      bfsQueue[qt++] = start;
      while (qh < qt) {
        const cur = bfsQueue[qh++]!;
        const cx = cur % w;
        const cy = (cur - cx) / w;
        if (cx > 0 && skyWork[cur - 1] && compId[cur - 1] === -1) { compId[cur - 1] = cid; bfsQueue[qt++] = cur - 1; }
        if (cx + 1 < w && skyWork[cur + 1] && compId[cur + 1] === -1) { compId[cur + 1] = cid; bfsQueue[qt++] = cur + 1; }
        if (cy > 0 && skyWork[cur - w] && compId[cur - w] === -1) { compId[cur - w] = cid; bfsQueue[qt++] = cur - w; }
        if (cy + 1 < h && skyWork[cur + w] && compId[cur + w] === -1) { compId[cur + w] = cid; bfsQueue[qt++] = cur + w; }
      }
      compSizes.push(qt);
    }
  }
  const largestComp = compSizes.reduce((m, s) => (s > m ? s : m), 0);
  const minKeepSize = isNightSky ? Math.max(1, Math.floor(largestComp * 0.45)) : 1;
  for (let i = 0; i < n; i += 1) {
    const cid = compId[i]!;
    skyWork[i] = cid >= 0 && compSizes[cid]! >= minKeepSize ? 1 : 0;
  }

  // Detect strong global flat horizon (ocean / lake) to prevent any stray vertical leak
  // through mist or low-contrast shoreline patches into water reflections below.
  const colBotY = new Int32Array(w).fill(-1);
  const botYs: number[] = [];
  for (let x = 0; x < w; x += 1) {
    for (let y = h - 1; y >= 0; y -= 1) {
      if (skyWork[y * w + x]) {
        colBotY[x] = y;
        botYs.push(y);
        break;
      }
    }
  }
  if (botYs.length === 0) return noSkyResult(width, height, 'empty-sky-region');
  botYs.sort((a, b) => a - b);
  const medianBotY = botYs[Math.floor(botYs.length * 0.5)]!;

  // Check if there is a dominant flat horizon band (at least 45% of columns terminate
  // within ±3% of image height of a single row). If so, clip deep narrow leaks below it
  // that look like water reflections (smooth/rippled below the flat horizon).
  const flatTol = Math.max(3, Math.round(h * 0.03));
  let flatCount = 0;
  for (const y of botYs) {
    if (Math.abs(y - medianBotY) <= flatTol) flatCount += 1;
  }
  if (flatCount >= w * 0.45 && medianBotY >= h * 0.15 && medianBotY <= h * 0.72) {
    const clipRow = Math.min(h - 1, medianBotY + flatTol + 2);
    for (let y = clipRow; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        skyWork[row + x] = 0;
      }
    }
  }

  checkAbort(options.signal);
  report(0.42);

  // ── 6. Leaf / branch sky-hole recovery ─────────────────────────────────────
  // Recover small enclosed sky pockets peeking through backlit trees/branches
  // without touching mountain snow, pale shirts, or lower water reflections.
  if (!isNightSky) {
    const holeReach = Math.max(8, Math.round(h * 0.14));
    const distToSky = new Uint16Array(n).fill(65535);
    const nearestSkyIdx = new Int32Array(n).fill(-1);
    let dh = 0;
    let dt = 0;
    for (let i = 0; i < n; i += 1) {
      if (skyWork[i]) {
        distToSky[i] = 0;
        nearestSkyIdx[i] = i;
        bfsQueue[dt++] = i;
      }
    }
    while (dh < dt) {
      const cur = bfsQueue[dh++]!;
      const cd = distToSky[cur]!;
      if (cd >= holeReach) continue;
      const src = nearestSkyIdx[cur]!;
      const x = cur % w;
      const y = (cur - x) / w;
      const nd = cd + 1;
      if (x > 0 && distToSky[cur - 1]! > nd) { distToSky[cur - 1] = nd; nearestSkyIdx[cur - 1] = src; bfsQueue[dt++] = cur - 1; }
      if (x + 1 < w && distToSky[cur + 1]! > nd) { distToSky[cur + 1] = nd; nearestSkyIdx[cur + 1] = src; bfsQueue[dt++] = cur + 1; }
      if (y > 0 && distToSky[cur - w]! > nd) { distToSky[cur - w] = nd; nearestSkyIdx[cur - w] = src; bfsQueue[dt++] = cur - w; }
      if (y + 1 < h && distToSky[cur + w]! > nd) { distToSky[cur + w] = nd; nearestSkyIdx[cur + w] = src; bfsQueue[dt++] = cur + w; }
    }

    const holeCand = new Uint8Array(n);
    const maxHoleY = Math.min(h - 1, Math.round(Math.max(medianBotY, h * 0.50) + h * 0.14));
    const holeColorTol = 0.115 * (1.25 - strictness * 0.45);
    for (let y = 0; y < maxHoleY; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const idx = row + x;
        if (skyWork[idx] || isSolidPerson(idx)) continue;
        if (distToSky[idx]! > holeReach) continue;
        const ref = nearestSkyIdx[idx]!;
        if (ref < 0) continue;
        // Must match the nearby main sky color and stay luminous.
        if (chanL[idx]! < chanL[ref]! - 0.16) continue;
        if (oklabDist(lab, idx, ref) <= holeColorTol) {
          holeCand[idx] = 1;
        }
      }
    }

    // Connected components of candidate holes: keep only backlit foliage pockets
    // (small area, surrounded by significantly darker branches/leaves).
    const holeVis = new Uint8Array(n);
    const maxHoleArea = Math.max(12, Math.floor(n * 0.012));
    const compPixels: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (!holeCand[i] || holeVis[i]) continue;
      compPixels.length = 0;
      let ch = 0;
      let ct = 0;
      holeVis[i] = 1;
      bfsQueue[ct++] = i;
      let holeLSum = 0;
      let ringLSum = 0;
      let ringCount = 0;
      let touchesBottom = false;

      while (ch < ct) {
        const cur = bfsQueue[ch++]!;
        compPixels.push(cur);
        holeLSum += chanL[cur]!;
        const x = cur % w;
        const y = (cur - x) / w;
        if (y >= maxHoleY - 1) touchesBottom = true;
        const neighbors = [
          x > 0 ? cur - 1 : -1,
          x + 1 < w ? cur + 1 : -1,
          y > 0 ? cur - w : -1,
          y + 1 < h ? cur + w : -1,
        ];
        for (const nb of neighbors) {
          if (nb < 0) continue;
          if (holeCand[nb]) {
            if (!holeVis[nb]) {
              holeVis[nb] = 1;
              bfsQueue[ct++] = nb;
            }
          } else if (!skyWork[nb]) {
            ringLSum += chanL[nb]!;
            ringCount += 1;
          }
        }
      }

      if (touchesBottom || compPixels.length > maxHoleArea || ringCount === 0) continue;
      const holeMeanL = holeLSum / compPixels.length;
      const ringMeanL = ringLSum / ringCount;
      // Backlit leaf/branch silhouette: surrounding foliage is substantially darker than sky pocket.
      if (ringMeanL <= 0.56 && holeMeanL - ringMeanL >= 0.16) {
        for (const p of compPixels) skyWork[p] = 1;
      }
    }
  }

  checkAbort(options.signal);
  report(0.50);

  // ── 7. Non-sky verification (reject walls, backdrops, indoor scenes) ───────
  let skyCount = 0;
  let topSkyCount = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumL = 0;
  let skyMinY = h;
  let skyMaxY = 0;

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const idx = row + x;
      if (!skyWork[idx]) continue;
      skyCount += 1;
      if (y < seedRows) topSkyCount += 1;
      sumR += wr[idx]!;
      sumG += wg[idx]!;
      sumB += wb[idx]!;
      sumL += chanL[idx]!;
      if (y < skyMinY) skyMinY = y;
      if (y > skyMaxY) skyMaxY = y;
    }
  }

  const coverage = skyCount / n;
  const topEdgeFrac = topSkyCount / (w * seedRows);
  // Urban night canyons (e.g. narrow dark sky strip between tall lit skyscrapers) legitimately
  // cover 2.2%..4% of the frame once dark adjacent building facades are cleanly excluded.
  const minCoverage = isNightSky ? 0.015 : 0.042;
  if (coverage < minCoverage || coverage > 0.88 || topEdgeFrac < 0.07) {
    return noSkyResult(width, height, 'coverage-out-of-range');
  }

  const meanR = sumR / skyCount;
  const meanG = sumG / skyCount;
  const meanB = sumB / skyCount;
  const meanL = sumL / skyCount;
  const meanLab = new Float32Array(3);
  rgbToOklab(meanR, meanG, meanB, meanLab, 0);

  // 7a. Studio backdrop / uniform full-frame wall: bottom rows match smooth sky color
  // AND there is no separating shoreline/horizon (a lake mirroring the sky to the bottom
  // edge has horizontal ripple/shoreline structure and terminates well above the bottom).
  const botStartY = Math.max(0, Math.floor(h * 0.88));
  const botTexCap = isNightSky ? 0.010 : 0.018;
  const botFracCap = isNightSky ? 0.55 : 0.42;
  let botMatch = 0;
  let botTotal = 0;
  for (let y = botStartY; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const idx = row + x;
      botTotal += 1;
      if (
        tex[idx]! <= botTexCap &&
        gy[idx]! <= 0.024 &&
        oklabDistTo(lab, idx, meanLab[0]!, meanLab[1]!, meanLab[2]!) <= 0.13
      ) {
        botMatch += 1;
      }
    }
  }
  // Check whether a continuous horizon / shoreline band completely separates the sky from the bottom.
  let separatedCols = 0;
  for (let x = 0; x < w; x += 1) {
    const by = colBotY[x]!;
    if (by < 0 || by >= botStartY) continue;
    let maxBandDiff = 0;
    const bandEnd = Math.min(botStartY, by + Math.max(6, Math.round(h * 0.14)));
    for (let y = by + 1; y < bandEnd; y += 1) {
      const d = oklabDistTo(lab, y * w + x, meanLab[0]!, meanLab[1]!, meanLab[2]!);
      if (d > maxBandDiff) maxBandDiff = d;
    }
    if (maxBandDiff >= 0.28) separatedCols += 1;
  }
  const hasSeparatingHorizon = skyMaxY < h * 0.72 && separatedCols >= w * 0.85;
  if (!hasSeparatingHorizon && botTotal > 0 && botMatch / botTotal >= botFracCap) {
    return noSkyResult(width, height, 'uniform-backdrop');
  }

  // 7b. Large floating interior object (framed painting / shelf on a wall, e.g. green-sofa).
  {
    const nonSkyVis = new Uint8Array(n);
    const floatAreaLimit = Math.max(24, Math.floor(n * 0.02));
    for (let i = 0; i < n; i += 1) {
      if (skyWork[i] || nonSkyVis[i]) continue;
      let ch = 0;
      let ct = 0;
      nonSkyVis[i] = 1;
      bfsQueue[ct++] = i;
      let touchesBorder = false;
      while (ch < ct) {
        const cur = bfsQueue[ch++]!;
        const x = cur % w;
        const y = (cur - x) / w;
        if (x === 0 || x === w - 1 || y === h - 1 || y === 0) touchesBorder = true;
        if (x > 0 && !skyWork[cur - 1] && !nonSkyVis[cur - 1]) { nonSkyVis[cur - 1] = 1; bfsQueue[ct++] = cur - 1; }
        if (x + 1 < w && !skyWork[cur + 1] && !nonSkyVis[cur + 1]) { nonSkyVis[cur + 1] = 1; bfsQueue[ct++] = cur + 1; }
        if (y > 0 && !skyWork[cur - w] && !nonSkyVis[cur - w]) { nonSkyVis[cur - w] = 1; bfsQueue[ct++] = cur - w; }
        if (y + 1 < h && !skyWork[cur + w] && !nonSkyVis[cur + w]) { nonSkyVis[cur + w] = 1; bfsQueue[ct++] = cur + w; }
      }
      if (!touchesBorder && ct >= floatAreaLimit) {
        return noSkyResult(width, height, 'wall-interior-object');
      }
    }
  }

  // 7c/7d. Interior atmospheric gradient & baseboard analysis for non-blue candidates
  // (distinguishes overcast gray & golden-hour sunset skies from beige/white indoor walls).
  let dLDown = 0;
  let zenithBlueShift = 0;
  let anisotropy = 1;
  let isSlantedBaseboard = false;
  if (!isNightSky && meanB - meanR < 0.045) {
    const invSkyForInterior = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) invSkyForInterior[i] = skyWork[i] ? 0 : 1;
    const interiorDist = distanceFromMask(invSkyForInterior, w, h, 8);

    const skySpanY = Math.max(1, skyMaxY - skyMinY);
    const upperEnd = skyMinY + Math.max(2, Math.round(skySpanY * 0.20));
    const lowerStart = skyMinY + Math.round(skySpanY * 0.34);
    const lowerEnd = skyMinY + Math.round(skySpanY * 0.72);
    let upL = 0; let upBR = 0; let upN = 0;
    let loL = 0; let loBR = 0; let loN = 0;
    let intGx = 0; let intGy = 0; let intN = 0;
    for (let y = skyMinY; y <= skyMaxY; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const idx = row + x;
        if (!skyWork[idx] || interiorDist[idx]! < 5) continue;
        // Measure luminance-only gradient anisotropy inside interior sky.
        const lx = x > 0 && x + 1 < w ? Math.abs(chanL[idx + 1]! - chanL[idx - 1]!) * 0.5 : 0;
        const ly = y > 0 && y + 1 < h ? Math.abs(chanL[idx + w]! - chanL[idx - w]!) * 0.5 : 0;
        intGx += lx;
        intGy += ly;
        intN += 1;
        const srgbL = 0.2126 * wr[idx]! + 0.7152 * wg[idx]! + 0.0722 * wb[idx]!;
        if (y <= upperEnd) {
          upL += srgbL;
          upBR += wb[idx]! - wr[idx]!;
          upN += 1;
        } else if (y >= lowerStart && y <= lowerEnd) {
          loL += srgbL;
          loBR += wb[idx]! - wr[idx]!;
          loN += 1;
        }
      }
    }
    dLDown = upN > 0 && loN > 0 ? loL / loN - upL / upN : 0;
    zenithBlueShift = upN > 0 && loN > 0 ? upBR / upN - loBR / loN : 0;
    anisotropy = intN > 0 ? intGy / (intGx + 1e-6) : 1;

    // Check for a slanted straight indoor floor-wall baseboard across the bottom of the candidate.
    let sx = 0; let sy = 0; let sxx = 0; let sxy = 0; let pts = 0;
    const bandTol = Math.max(6, Math.round(h * 0.14));
    const regPts: Array<[number, number]> = [];
    for (let x = 0; x < w; x += 1) {
      const by = colBotY[x]!;
      if (by >= 0 && Math.abs(by - medianBotY) <= bandTol) {
        const nx = x / w;
        const ny = by / h;
        sx += nx; sy += ny; sxx += nx * nx; sxy += nx * ny; pts += 1;
        regPts.push([nx, ny]);
      }
    }
    if (pts >= w * 0.35) {
      const denom = pts * sxx - sx * sx;
      if (denom > 1e-6) {
        const slope = (pts * sxy - sx * sy) / denom;
        const intercept = (sy - slope * sx) / pts;
        const meanY = sy / pts;
        let ssTot = 0;
        let ssRes = 0;
        for (const [px, py] of regPts) {
          ssTot += (py - meanY) ** 2;
          ssRes += (py - (slope * px + intercept)) ** 2;
        }
        const r2 = ssTot > 1e-7 ? 1 - ssRes / ssTot : 0;
        if (Math.abs(slope) >= 0.04 && r2 >= 0.82) {
          isSlantedBaseboard = true;
        }
      }
    }
  }

  // 7c. Warm/neutral mid-tone indoor wall or wood/tan surface check (e.g. beige/cream/oak/tile).
  // Admit real overcast gray skies, golden-hour sunset skies, and photos after Sky — Golden
  // when a real horizon separates sky from ground (or a golden sunset shows strong upward-to-horizon
  // atmospheric brightening without leaking into the lower frame).
  if (!isNightSky && meanB - meanR < 0.025) {
    if (meanL < 0.78 || (meanR - meanB > 0.21 && meanL < 0.85)) {
      const hasRealHorizon = hasSeparatingHorizon && !isSlantedBaseboard && dLDown >= -0.008;
      const isGoldenSunsetGradient =
        meanR - meanB >= 0.12
        && !isSlantedBaseboard
        && skyMaxY < h * 0.72
        && dLDown >= 0.020
        && anisotropy >= 1.15
        && (botTotal === 0 || botMatch / botTotal < 0.25);
      if (!hasRealHorizon && !isGoldenSunsetGradient) {
        return noSkyResult(width, height, 'warm-midtone-wall');
      }
    }
  }

  // 7d. White / pale achromatic indoor wall rejection (cat-basket vs seaside-1960s).
  if (!isNightSky && meanL >= 0.76 && Math.abs(meanB - meanR) < 0.045) {
    const hasAtmosphericCue = dLDown >= 0.004 || zenithBlueShift >= 0.016 || anisotropy >= 1.12;
    if (isSlantedBaseboard || (!hasAtmosphericCue && (dLDown < -0.002 || anisotropy < 1.04))) {
      return noSkyResult(width, height, 'white-indoor-wall');
    }
  }

  // 7e. Dark night sky verification (city-rain vs dark indoor shadows/rooms/wood).
  if (isNightSky) {
    if (coverage > 0.52 || meanR - meanB > 0.036 || meanL < 0.11) {
      return noSkyResult(width, height, 'dark-indoor-wall');
    }
    // Check that the surrounding scene has real night lighting / strong skyline contrast.
    let brightPixels = 0;
    let boundaryGradSum = 0;
    let boundaryCount = 0;
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const idx = row + x;
        if (skyWork[idx]) continue;
        if (chanL[idx]! >= 0.58) brightPixels += 1;
        if (
          (x > 0 && skyWork[idx - 1]) || (x + 1 < w && skyWork[idx + 1]) ||
          (y > 0 && skyWork[idx - w]) || (y + 1 < h && skyWork[idx + w])
        ) {
          boundaryGradSum += grad[idx]!;
          boundaryCount += 1;
        }
      }
    }
    const brightFrac = brightPixels / n;
    const meanBGrad = boundaryCount > 0 ? boundaryGradSum / boundaryCount : 0;
    if (brightFrac < 0.008 && meanBGrad < 0.04) {
      return noSkyResult(width, height, 'dark-featureless-scene');
    }
  }

  checkAbort(options.signal);
  report(0.60);

  // ── 8. Horizon profile for horizon-hugging mood light ──────────────────────
  // The horizon of the sky does not jump upward over foreground people, heads,
  // or tall pine tips. Use the detected flat sea/lake horizon when present, or
  // a wide upper-percentile (lower-on-screen) skyline envelope otherwise.
  const horizonProfile = new Float32Array(PROFILE_SAMPLES);
  if (detectedFlatHorizonY >= 0) {
    horizonProfile.fill(detectedFlatHorizonY / h);
  } else {
    const rawProfile = new Float32Array(w);
    let lastValidBot = medianBotY / h;
    for (let x = 0; x < w; x += 1) {
      if (colBotY[x]! >= 0) {
        lastValidBot = colBotY[x]! / h;
        rawProfile[x] = lastValidBot;
      } else {
        rawProfile[x] = lastValidBot;
      }
    }
    const envRad = Math.max(8, Math.round(w * 0.14));
    const envelope = new Float32Array(w);
    const windowVals: number[] = [];
    for (let x = 0; x < w; x += 1) {
      windowVals.length = 0;
      const x0 = Math.max(0, x - envRad);
      const x1 = Math.min(w - 1, x + envRad);
      for (let xx = x0; xx <= x1; xx += 2) windowVals.push(rawProfile[xx]!);
      windowVals.sort((a, b) => a - b);
      // 85th percentile (deeper y) bridges cleanly across foreground heads, masts, and trees.
      envelope[x] = windowVals[Math.min(windowVals.length - 1, Math.floor(windowVals.length * 0.85))]!;
    }
    const smoothRad = Math.max(6, Math.round(w * 0.08));
    for (let i = 0; i < PROFILE_SAMPLES; i += 1) {
      const cx = Math.floor(((i + 0.5) * w) / PROFILE_SAMPLES);
      const x0 = Math.max(0, cx - smoothRad);
      const x1 = Math.min(w - 1, cx + smoothRad);
      let acc = 0;
      for (let x = x0; x <= x1; x += 1) acc += envelope[x]!;
      horizonProfile[i] = acc / (x1 - x0 + 1);
    }
  }

  // ── 9. Full-RGB Fast Guided Filter Alpha Matting at High Resolution ────────
  const initAlphaWork = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    initAlphaWork[i] = skyWork[i] ? 1 : 0;
  }

  const guideScale = Math.min(1, GUIDE_MAX_SIDE / Math.max(width, height));
  const gw = Math.max(w, Math.round(width * guideScale));
  const gh = Math.max(h, Math.round(height * guideScale));
  const gn = gw * gh;
  const { r: gr, g: gg, b: gb } = (gw === w && gh === h)
    ? { r: wr, g: wg, b: wb }
    : downsampleRgb(rgba, width, height, gw, gh);
  const initGuide = bilinearUpsample(initAlphaWork, w, h, gw, gh);

  // High-resolution edge snap on the guide grid before Guided Filter:
  // Closes only the 1-2 working-grid pixel quantization step at tree/hair/mountain/roof
  // edges, checking both the immediate step and the original anchor sky pixel so the
  // snap can never chain-drift over low-contrast building walls or sunlit skin.
  const guideFlatLimit = detectedFlatHorizonY >= 0
    ? Math.max(2, Math.min(gh - 1, Math.round(((detectedFlatHorizonY + 0.5 - Math.max(0, strictDelta) * 1.5) * gh) / h)))
    : gh - 1;
  const snapped = new Uint8Array(gn);
  for (let i = 0; i < gn; i += 1) snapped[i] = initGuide[i]! >= 0.5 ? 1 : 0;

  const snapScale = Math.max(0.45, 1 - strictDelta * 0.42);
  const snapSteps = isNightSky
    ? (strictness >= 0.70 ? 0 : 1)
    : Math.max(1, Math.min(4, Math.ceil(gw / w) + (strictness >= 0.70 ? 0 : 1)));
  const snapStepTol = (isNightSky ? 0.012 : 0.036) * snapScale;
  const snapAnchorTol = (isNightSky ? 0.020 : 0.056) * snapScale;
  const anchorIdx = new Int32Array(gn).fill(-1);
  let frontier: number[] = [];
  for (let y = 0; y <= guideFlatLimit; y += 1) {
    const row = y * gw;
    for (let x = 0; x < gw; x += 1) {
      const idx = row + x;
      if (!snapped[idx]) continue;
      anchorIdx[idx] = idx;
      if (
        (x > 0 && !snapped[idx - 1]) || (x + 1 < gw && !snapped[idx + 1]) ||
        (y > 0 && !snapped[idx - gw]) || (y + 1 <= guideFlatLimit && !snapped[idx + gw])
      ) {
        frontier.push(idx);
      }
    }
  }
  const snapSolidPerson = solidPersonConf ? bilinearUpsample(solidPersonConf, w, h, gw, gh) : null;
  for (let iter = 0; iter < snapSteps && frontier.length > 0; iter += 1) {
    const nextFrontier: number[] = [];
    for (let fi = 0; fi < frontier.length; fi += 1) {
      const cur = frontier[fi]!;
      const cx = cur % gw;
      const cy = (cur - cx) / gw;
      const cr = gr[cur]!;
      const cg = gg[cur]!;
      const cb = gb[cur]!;
      const anc = anchorIdx[cur]!;
      const ar0 = gr[anc]!;
      const ag0 = gg[anc]!;
      const ab0 = gb[anc]!;
      const neighbors = [
        cx > 0 ? cur - 1 : -1,
        cx + 1 < gw ? cur + 1 : -1,
        cy > 0 ? cur - gw : -1,
        cy + 1 <= guideFlatLimit ? cur + gw : -1,
      ];
      for (const nb of neighbors) {
        if (nb < 0 || snapped[nb]) continue;
        if (snapSolidPerson && snapSolidPerson[nb]! >= 0.50) continue;
        const nr = gr[nb]!;
        const ng = gg[nb]!;
        const nbVal = gb[nb]!;
        if (isNightSky && Math.abs((nr - nbVal) - (ar0 - ab0)) > 0.035 * snapScale) continue;
        if (!isNightSky && isNeutralOrCoolSeed && nr - nbVal > 0.062 && (nr - nbVal) - (ar0 - ab0) > 0.032) continue;
        const stepRgb = Math.hypot(nr - cr, ng - cg, nbVal - cb);
        const anchorRgb = Math.hypot(nr - ar0, ng - ag0, nbVal - ab0);
        if (stepRgb <= snapStepTol && anchorRgb <= snapAnchorTol) {
          snapped[nb] = 1;
          anchorIdx[nb] = anc;
          nextFrontier.push(nb);
        }
      }
    }
    frontier = nextFrontier;
  }

  for (let i = 0; i < gn; i += 1) initGuide[i] = snapped[i]!;

  // Build crisp guide-resolution edge band centered on the snapped 1-px boundary.
  const guideBand = isNightSky
    ? Math.max(3, Math.min(6, Math.round(Math.min(gw, gh) * 0.006)))
    : Math.max(4, Math.min(12, Math.round(Math.min(gw, gh) * 0.012)));
  const gDistOut = distanceFromMask(snapped, gw, gh, guideBand);
  const invSnapped = new Uint8Array(gn);
  for (let i = 0; i < gn; i += 1) invSnapped[i] = snapped[i] ? 0 : 1;
  const gDistIn = distanceFromMask(invSnapped, gw, gh, guideBand);
  const edgeWeightGuide = new Float32Array(gn);
  for (let i = 0; i < gn; i += 1) {
    const d = snapped[i] ? gDistIn[i]! : gDistOut[i]!;
    if (d <= guideBand) {
      const t = d / guideBand;
      edgeWeightGuide[i] = t <= 0.65 ? 1 : Math.max(0, 1 - (t - 0.65) / 0.35);
    }
  }

  checkAbort(options.signal);
  report(0.70);

  // Pass 1 (medium radius): recovers fine hair wisps, pine branches, roof edges, thin masts.
  // Night skies use a tighter radius so dark rooflines never diffuse onto adjacent concrete walls.
  const r1 = isNightSky
    ? Math.max(2, Math.min(3, Math.round(Math.min(gw, gh) * 0.003)))
    : Math.max(3, Math.min(7, Math.round(Math.min(gw, gh) * 0.007)));
  const c1 = guidedFilterRgbCoefficients(gr, gg, gb, initGuide, gw, gh, r1, isNightSky ? 0.00018 : 0.0005);
  const q1 = new Float32Array(gn);
  for (let i = 0; i < gn; i += 1) {
    const v = c1.aR[i]! * gr[i]! + c1.aG[i]! * gg[i]! + c1.aB[i]! * gb[i]! + c1.b[i]!;
    q1[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }

  checkAbort(options.signal);
  report(0.80);

  // Pass 2 (fine micro-edge radius): tightens 1-2 px boundaries to eliminate light/blue fringes.
  const r2 = Math.max(2, Math.min(3, Math.round(Math.min(gw, gh) * 0.003)));
  const c2 = guidedFilterRgbCoefficients(gr, gg, gb, q1, gw, gh, r2, 0.00015);

  // Build guide-resolution matted alpha, grain-smoothed edge map, edge-aware wide
  // border softening (for any border running through a slow gradient with no real
  // photo edge), and wide smooth lamp glow attenuation for night skies.
  const strictBias = (0.55 - strictness) * 0.34;
  const alphaGuide = new Float32Array(gn);
  for (let i = 0; i < gn; i += 1) {
    const ew = edgeWeightGuide[i]!;
    const base = initGuide[i]!;
    if (ew <= 0.001) {
      alphaGuide[i] = base >= 0.5 ? 1 : 0;
    } else {
      let guided = c2.aR[i]! * gr[i]! + c2.aG[i]! * gg[i]! + c2.aB[i]! * gb[i]! + c2.b[i]! + strictBias;
      if (guided < 0) guided = 0;
      else if (guided > 1) guided = 1;
      alphaGuide[i] = base * (1 - ew) + guided * ew;
    }
  }

  const guideSmoothed = buildGrainSmoothedLab(gr, gg, gb, gw, gh);
  const borderSoftening = computeEdgeAwareBorderSoftening({
    snapped,
    alphaGuide,
    smoothLab: guideSmoothed.smoothLab,
    gradPer1Pct: guideSmoothed.gradPer1Pct,
    w: gw,
    h: gh,
  });
  const lampFadeGuide = isNightSky
    ? computeNightLampFade({
        skyWeight: alphaGuide,
        smoothR: guideSmoothed.smoothR,
        smoothB: guideSmoothed.smoothB,
        smoothLab: guideSmoothed.smoothLab,
        w: gw,
        h: gh,
      })
    : null;

  checkAbort(options.signal);
  report(0.88);

  // Evaluate final linear model (aR*R + aG*G + aB*B + b) directly on FULL-RESOLUTION pixels!
  const alpha8 = new Uint8Array(width * height);

  // Precompute bilinear lookup tables from full-res -> guide grid & working grid.
  const gx0 = new Int32Array(width);
  const gx1 = new Int32Array(width);
  const gwx = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const fx = Math.max(0, Math.min(gw - 1, ((x + 0.5) * gw) / width - 0.5));
    const ix = Math.floor(fx);
    gx0[x] = ix;
    gx1[x] = Math.min(gw - 1, ix + 1);
    gwx[x] = fx - ix;
  }

  const wx0 = new Int32Array(width);
  const wx1 = new Int32Array(width);
  const wwx = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const fx = Math.max(0, Math.min(w - 1, ((x + 0.5) * w) / width - 0.5));
    const ix = Math.floor(fx);
    wx0[x] = ix;
    wx1[x] = Math.min(w - 1, ix + 1);
    wwx[x] = fx - ix;
  }

  const sampleBilinear = (arr: Float32Array, r0: number, r1Row: number, xA: number, xB: number, tx: number, ty: number): number => {
    const top = arr[r0 + xA]! * (1 - tx) + arr[r0 + xB]! * tx;
    const bot = arr[r1Row + xA]! * (1 - tx) + arr[r1Row + xB]! * tx;
    return top * (1 - ty) + bot * ty;
  };

  let finalSum = 0;
  for (let y = 0; y < height; y += 1) {
    if ((y & 127) === 0) checkAbort(options.signal);
    const fgy = Math.max(0, Math.min(gh - 1, ((y + 0.5) * gh) / height - 0.5));
    const igy0 = Math.floor(fgy);
    const igy1 = Math.min(gh - 1, igy0 + 1);
    const gty = fgy - igy0;
    const gr0 = igy0 * gw;
    const gr1 = igy1 * gw;

    const fwy = Math.max(0, Math.min(h - 1, ((y + 0.5) * h) / height - 0.5));
    const iwy0 = Math.floor(fwy);
    const iwy1 = Math.min(h - 1, iwy0 + 1);
    const wty = fwy - iwy0;
    const wr0 = iwy0 * w;
    const wr1 = iwy1 * w;

    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const ixA = gx0[x]!;
      const ixB = gx1[x]!;
      const gtx = gwx[x]!;
      const ew = sampleBilinear(edgeWeightGuide, gr0, gr1, ixA, ixB, gtx, gty);
      const base = sampleBilinear(initGuide, gr0, gr1, ixA, ixB, gtx, gty);

      let alpha: number;
      if (ew <= 0.001) {
        alpha = base >= 0.5 ? 1 : 0;
      } else {
        const idx = dstRow + x;
        const px = idx * 4;
        const pr = rgba[px]! / 255;
        const pg = rgba[px + 1]! / 255;
        const pb = rgba[px + 2]! / 255;

        const ar = sampleBilinear(c2.aR, gr0, gr1, ixA, ixB, gtx, gty);
        const ag = sampleBilinear(c2.aG, gr0, gr1, ixA, ixB, gtx, gty);
        const ab = sampleBilinear(c2.aB, gr0, gr1, ixA, ixB, gtx, gty);
        const bb = sampleBilinear(c2.b, gr0, gr1, ixA, ixB, gtx, gty);

        let guided = ar * pr + ag * pg + ab * pb + bb + strictBias;
        if (guided < 0) guided = 0;
        else if (guided > 1) guided = 1;

        alpha = base * (1 - ew) + guided * ew;

        // Clean sensor noise in the extreme tails without harming soft hair/foliage transitions.
        if (alpha < 0.03) alpha = 0;
        else if (alpha > 0.97) alpha = 1;
        else alpha = (alpha - 0.03) / 0.94;
      }

      // Last safety for all skies: soften borders that do not lie on a real photo edge
      // (~4.5% of long side) while leaving borders on real edges untouched.
      if (borderSoftening) {
        const sz = sampleBilinear(borderSoftening.softZone, gr0, gr1, ixA, ixB, gtx, gty);
        if (sz > 0.001) {
          const aw = sampleBilinear(borderSoftening.alphaWide, gr0, gr1, ixA, ixB, gtx, gty);
          alpha = alpha * (1 - sz) + aw * sz;
        }
      }

      // Smooth wide fade-out around lamps / bright light sources in dark skies so warm glow stays warm.
      if (lampFadeGuide) {
        alpha *= sampleBilinear(lampFadeGuide, gr0, gr1, ixA, ixB, gtx, gty);
      }

      // Hard protection against solid person body/shirt pixels leaking into the edge band.
      if (solidPersonConf && alpha > 0) {
        const sp = sampleBilinear(solidPersonConf, wr0, wr1, wx0[x]!, wx1[x]!, wwx[x]!, wty);
        if (sp >= 0.65) alpha *= Math.max(0, 1 - (sp - 0.65) / 0.2);
      }

      const v = Math.round(alpha * 255);
      alpha8[dstRow + x] = v;
      finalSum += v;
    }
  }

  const finalCoverage = finalSum / (255 * width * height);
  if (finalCoverage < 0.015) {
    return noSkyResult(width, height, 'empty-after-matting');
  }

  report(1);
  return {
    hasSky: true,
    alpha8,
    skyMeanRgb: [Math.round(meanR * 255), Math.round(meanG * 255), Math.round(meanB * 255)],
    coverage: finalCoverage,
    horizonY: medianBotY / h,
    skyTopY: skyMinY / h,
    horizonProfile,
  };
}

export interface SkyMoodMasks8 {
  readonly sky: Uint8Array;
  readonly horizon: Uint8Array;
  readonly land: Uint8Array;
}

/**
 * Pure, worker-safe builder for the three companion 8-bit masks from a detected sky mask:
 *  - sky: the clean, fringe-free sky alpha matte
 *  - horizon: sky matte modulated by a smooth skyline-hugging vertical gradient
 *  - land: exact complement (255 - sky) so sky + land sum to 1 with zero seam
 */
export function buildSkyMoodMasks8(
  sky: SkyMaskResult,
  width: number,
  height: number,
): SkyMoodMasks8 {
  const n = width * height;
  const sky8 = sky.alpha8;
  const horizon8 = new Uint8Array(n);
  const land8 = new Uint8Array(n);

  const profile = sky.horizonProfile;
  const profLen = profile.length;
  const topY = sky.skyTopY;

  const colSpan = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const pIdx = Math.min(profLen - 1, Math.floor(((x + 0.5) * profLen) / width));
    const hY = profLen > 0 ? Math.max(topY + 0.08, profile[pIdx]!) : Math.max(topY + 0.08, sky.horizonY);
    colSpan[x] = Math.max(0.08, hY - topY);
  }

  for (let y = 0; y < height; y += 1) {
    const yn = (y + 0.5) / height;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const sa = sky8[idx]!;
      land8[idx] = 255 - sa;
      if (sa === 0) continue;
      // u = 0 near zenith, 1 at the column's true horizon envelope.
      const rawU = (yn - topY) / colSpan[x]!;
      const u = rawU < 0 ? 0 : rawU > 1 ? 1 : rawU;
      // Concentrated in the lower 58% of the sky so zenith stays deep twilight and
      // horizon glow hugs the real skyline softly without washing the upper sky.
      const rawT = (u - 0.42) / 0.58;
      const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
      const w = t * t * (3 - 2 * t);
      horizon8[idx] = Math.round(sa * w);
    }
  }

  return { sky: sky8, horizon: horizon8, land: land8 };
}
