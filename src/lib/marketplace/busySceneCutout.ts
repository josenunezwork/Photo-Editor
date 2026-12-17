import { srgbToLinearChannel } from '@/lib/color/color';
import { refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { allPixelsOpaque, contrastSubjectCutout, type ContrastSubjectCutout } from './contrastSubjectCutout';
import { cutoutBorderStatistics } from './cutoutDetails';
import { dilate, erode, labelComponents, squaredDistanceTransform } from './morphology';
import { joinObjectParts } from './pointObjectParts';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Public Types                                — Hints, refusal reasons and the busy-scene result union callers branch on.
//   2. Colour Distance and Background Models       — Lab conversion, minimum-barrier distance and the border background model.
//   3. Mask Shaping and Component Analysis         — Interior fill, pinch splitting, container expansion, solidity and thresholds.
//   4. Product Routing and Busy-Scene Segmentation — Matched-pair test, busy-scene routing and single-subject segmentation.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Public Types ────────────────────────────────────────────────────────────────────────────────────────────────

export interface SubjectCutoutHint {
  readonly point?: { readonly x: number; readonly y: number } | null;
  readonly regionMask?: Uint8Array | null;
  readonly regionWidth?: number;
  readonly regionHeight?: number;
}

export type SubjectCutoutRefusalReason = 'more-than-one-product';

export type BusySceneCutoutResult =
  | {
      readonly status: 'cutout';
      readonly guidedByRegion?: boolean;
      readonly alpha: Uint8Array;
      readonly width: number;
      readonly height: number;
      readonly coverage: number;
      readonly borderContact: number;
      readonly candidateCount: number;
      readonly runnerUpRatio: number;
    }
  | {
      readonly status: 'ambiguous';
      readonly reason: SubjectCutoutRefusalReason;
      readonly candidateCount: number;
      readonly runnerUpRatio: number;
    }
  | null;

// ── 2. Colour Distance and Background Models ───────────────────────────────────────────────────────────────────────

const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, index) => srgbToLinearChannel(index / 255));

// Plain-loop mask copies: Uint8Array.from with a map callback costs several times a loop on these grids.
function maskOfLabel(labels: Int32Array, id: number): Uint8Array {
  const out = new Uint8Array(labels.length);
  for (let i = 0; i < labels.length; i += 1) out[i] = labels[i] === id ? 1 : 0;
  return out;
}

function maskAtLeast(values: Uint8Array, threshold: number): Uint8Array {
  const out = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i += 1) out[i] = values[i]! >= threshold ? 1 : 0;
  return out;
}

function invertedMask(mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) out[i] = mask[i] ? 0 : 1;
  return out;
}

function maskTo255(mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) out[i] = mask[i]! * 255;
  return out;
}

function srgbToLab(r: number, g: number, b: number, out: Float32Array, offset: number): void {
  const rl = SRGB_TO_LINEAR[r]!;
  const gl = SRGB_TO_LINEAR[g]!;
  const bl = SRGB_TO_LINEAR[b]!;
  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
  const z = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883;
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  out[offset] = 116 * fy - 16;
  out[offset + 1] = 500 * (fx - fy);
  out[offset + 2] = 200 * (fy - fz);
}

/** Exact 1-pixel raster Minimum Barrier Distance in CIE Lab space so thin container rims are not jumped. */
function computeLabMbd(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  width: number,
  height: number,
  seeds: Uint8Array,
  edgePenalty?: Float32Array | null,
): Float32Array {
  const n = width * height;
  const inf = 1e6;
  const maxL = new Float32Array(n);
  const minL = new Float32Array(n);
  const maxA = new Float32Array(n);
  const minA = new Float32Array(n);
  const maxB = new Float32Array(n);
  const minB = new Float32Array(n);
  const edgeAcc = edgePenalty ? new Float32Array(n) : null;
  const cost = new Float32Array(n);

  let anySeed = false;
  for (let i = 0; i < n; i += 1) {
    if (seeds[i]) {
      anySeed = true;
      maxL[i] = minL[i] = L[i]!;
      maxA[i] = minA[i] = A[i]!;
      maxB[i] = minB[i] = B[i]!;
      cost[i] = 0;
    } else {
      maxL[i] = maxA[i] = maxB[i] = inf;
      minL[i] = minA[i] = minB[i] = -inf;
      cost[i] = inf;
    }
  }
  if (!anySeed) return cost;

  const step = (i: number, j: number): void => {
    if (cost[j]! >= inf) return;
    const l = L[i]!;
    const a = A[i]!;
    const b = B[i]!;
    const uL = l > maxL[j]! ? l : maxL[j]!;
    const lL = l < minL[j]! ? l : minL[j]!;
    const uA = a > maxA[j]! ? a : maxA[j]!;
    const lA = a < minA[j]! ? a : minA[j]!;
    const uB = b > maxB[j]! ? b : maxB[j]!;
    const lB = b < minB[j]! ? b : minB[j]!;
    const dL = uL - lL;
    const dA = uA - lA;
    const dB = uB - lB;
    const nextEdge = edgeAcc && edgePenalty ? edgeAcc[j]! + edgePenalty[i]! : 0;
    const candidateCost = Math.sqrt(dL * dL + dA * dA + dB * dB) + nextEdge;
    if (candidateCost < cost[i]!) {
      cost[i] = candidateCost;
      maxL[i] = uL;
      minL[i] = lL;
      maxA[i] = uA;
      minA[i] = lA;
      maxB[i] = uB;
      minB[i] = lB;
      if (edgeAcc) edgeAcc[i] = nextEdge;
    }
  };

  for (let iter = 0; iter < 3; iter += 1) {
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const i = row + x;
        if (seeds[i]) continue;
        if (y > 0) step(i, i - width);
        if (x > 0) step(i, i - 1);
      }
    }
    for (let y = height - 1; y >= 0; y -= 1) {
      const row = y * width;
      for (let x = width - 1; x >= 0; x -= 1) {
        const i = row + x;
        if (seeds[i]) continue;
        if (y + 1 < height) step(i, i + width);
        if (x + 1 < width) step(i, i + 1);
      }
    }
  }
  return cost;
}

interface BorderBackgroundModel {
  readonly seedAll: Uint8Array;
  readonly seedT: Uint8Array;
  readonly seedB: Uint8Array;
  readonly seedL: Uint8Array;
  readonly seedR: Uint8Array;
  readonly bgPaletteDist: Float32Array;
  readonly multiSideSuppression: Float32Array;
}

/**
 * Corner-verified border seeds prevent a round plate, bowl or subject that clips edge midpoints from
 * seeding its own rim as background, while suppressing repeating tablecloth and shelf colours shared
 * across multiple frame borders.
 */
function buildBorderBackgroundModel(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  width: number,
  height: number,
): BorderBackgroundModel {
  const n = width * height;
  const cw = Math.max(3, Math.round(width * 0.055));
  const ch = Math.max(3, Math.round(height * 0.055));
  const band = Math.max(2, Math.round(Math.min(width, height) * 0.025));

  const cornerRects = [
    { x0: 0, x1: cw, y0: 0, y1: ch },
    { x0: width - cw, x1: width, y0: 0, y1: ch },
    { x0: 0, x1: cw, y0: height - ch, y1: height },
    { x0: width - cw, x1: width, y0: height - ch, y1: height },
  ];
  const cornerMeans = cornerRects.map(rect => {
    let sumL = 0;
    let sumA = 0;
    let sumB = 0;
    let count = 0;
    for (let y = rect.y0; y < rect.y1; y += 1) {
      for (let x = rect.x0; x < rect.x1; x += 1) {
        if (x >= band && x < width - band && y >= band && y < height - band) continue;
        const i = y * width + x;
        sumL += L[i]!;
        sumA += A[i]!;
        sumB += B[i]!;
        count += 1;
      }
    }
    const denom = Math.max(1, count);
    return [sumL / denom, sumA / denom, sumB / denom] as const;
  });

  let outlierCorner = -1;
  for (let c = 0; c < 4; c += 1) {
    const others = [0, 1, 2, 3].filter(index => index !== c);
    let maxOtherPair = 0;
    let minToCandidate = Infinity;
    for (let i = 0; i < others.length; i += 1) {
      const oi = cornerMeans[others[i]!]!;
      const dc = Math.hypot(oi[0] - cornerMeans[c]![0], oi[1] - cornerMeans[c]![1], oi[2] - cornerMeans[c]![2]);
      if (dc < minToCandidate) minToCandidate = dc;
      for (let j = i + 1; j < others.length; j += 1) {
        const oj = cornerMeans[others[j]!]!;
        const dij = Math.hypot(oi[0] - oj[0], oi[1] - oj[1], oi[2] - oj[2]);
        if (dij > maxOtherPair) maxOtherPair = dij;
      }
    }
    if (maxOtherPair <= 26 && minToCandidate >= 42) {
      outlierCorner = c;
      break;
    }
  }

  const bins = 10;
  const binOf = (l: number, a: number, b: number): number => {
    const ql = Math.max(0, Math.min(bins - 1, Math.floor((l / 100) * bins)));
    const qa = Math.max(0, Math.min(bins - 1, Math.floor(((a + 88) / 176) * bins)));
    const qb = Math.max(0, Math.min(bins - 1, Math.floor(((b + 88) / 176) * bins)));
    return (ql * bins + qa) * bins + qb;
  };

  const cornerBinHit = new Uint8Array(bins ** 3);
  for (let c = 0; c < 4; c += 1) {
    if (c === outlierCorner) continue;
    const rect = cornerRects[c]!;
    for (let y = rect.y0; y < rect.y1; y += 1) {
      for (let x = rect.x0; x < rect.x1; x += 1) {
        if (x >= band && x < width - band && y >= band && y < height - band) continue;
        const i = y * width + x;
        cornerBinHit[binOf(L[i]!, A[i]!, B[i]!)] = 1;
      }
    }
  }

  const sideCounts = [
    new Uint16Array(bins ** 3),
    new Uint16Array(bins ** 3),
    new Uint16Array(bins ** 3),
    new Uint16Array(bins ** 3),
  ];
  const binCount = new Uint32Array(bins ** 3);
  const binSum = new Float64Array(bins ** 3 * 3);
  let borderTotal = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x >= band && x < width - band && y >= band && y < height - band) continue;
      borderTotal += 1;
      const i = y * width + x;
      const b = binOf(L[i]!, A[i]!, B[i]!);
      if (y < band) sideCounts[0]![b] += 1;
      if (y >= height - band) sideCounts[1]![b] += 1;
      if (x < band) sideCounts[2]![b] += 1;
      if (x >= width - band) sideCounts[3]![b] += 1;
      binCount[b] += 1;
      binSum[b * 3] += L[i]!;
      binSum[b * 3 + 1] += A[i]!;
      binSum[b * 3 + 2] += B[i]!;
    }
  }

  const minSideHits = Math.max(3, Math.round(Math.min(width, height) * 0.015));
  const verifiedBgBin = new Uint8Array(bins ** 3);
  const multiSideWeight = new Float32Array(bins ** 3);
  multiSideWeight.fill(1.0);

  for (let b = 0; b < verifiedBgBin.length; b += 1) {
    let sides = 0;
    for (let s = 0; s < 4; s += 1) {
      if (sideCounts[s]![b]! >= minSideHits) sides += 1;
    }
    if (cornerBinHit[b] || sides === 4) verifiedBgBin[b] = 1;
    if (sides >= 3 && cornerBinHit[b]) {
      multiSideWeight[b] = 0.28;
    } else if (sides >= 2 && cornerBinHit[b] && binCount[b]! >= borderTotal * 0.025) {
      multiSideWeight[b] = 0.48;
    }
  }

  const paletteBins = Array.from(binCount.keys())
    .filter(b => verifiedBgBin[b] && binCount[b]! >= Math.max(3, borderTotal * 0.004))
    .sort((a, b) => binCount[b]! - binCount[a]!)
    .slice(0, 28);
  const palette = paletteBins.map(b => [
    binSum[b * 3]! / binCount[b]!,
    binSum[b * 3 + 1]! / binCount[b]!,
    binSum[b * 3 + 2]! / binCount[b]!,
  ] as const);

  const isPixelBgSeed = (i: number): boolean => {
    const l = L[i]!;
    const a = A[i]!;
    const b = B[i]!;
    if (verifiedBgBin[binOf(l, a, b)]) return true;
    for (let k = 0; k < palette.length; k += 1) {
      const c = palette[k]!;
      const dl = l - c[0];
      const da = a - c[1];
      const db = b - c[2];
      if (dl * dl + da * da + db * db <= 20 * 20) return true;
    }
    return false;
  };

  const seedAll = new Uint8Array(n);
  const seedT = new Uint8Array(n);
  const seedB = new Uint8Array(n);
  const seedL = new Uint8Array(n);
  const seedR = new Uint8Array(n);
  let countT = 0;
  let countB = 0;
  let countL = 0;
  let countR = 0;

  for (let x = 0; x < width; x += 1) {
    const iT = x;
    const iB = (height - 1) * width + x;
    if (isPixelBgSeed(iT)) {
      seedT[iT] = 1;
      seedAll[iT] = 1;
      countT += 1;
    }
    if (isPixelBgSeed(iB)) {
      seedB[iB] = 1;
      seedAll[iB] = 1;
      countB += 1;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const iL = y * width;
    const iR = y * width + width - 1;
    if (isPixelBgSeed(iL)) {
      seedL[iL] = 1;
      seedAll[iL] = 1;
      countL += 1;
    }
    if (isPixelBgSeed(iR)) {
      seedR[iR] = 1;
      seedAll[iR] = 1;
      countR += 1;
    }
  }

  if (countT < 4) for (let x = 0; x < width; x += 1) { seedT[x] = 1; seedAll[x] = 1; }
  if (countB < 4) for (let x = 0; x < width; x += 1) { const i = (height - 1) * width + x; seedB[i] = 1; seedAll[i] = 1; }
  if (countL < 4) for (let y = 0; y < height; y += 1) { const i = y * width; seedL[i] = 1; seedAll[i] = 1; }
  if (countR < 4) for (let y = 0; y < height; y += 1) { const i = y * width + width - 1; seedR[i] = 1; seedAll[i] = 1; }

  const bgPaletteDist = new Float32Array(n);
  const multiSideSuppression = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const l = L[i]!;
    const a = A[i]!;
    const b = B[i]!;
    multiSideSuppression[i] = multiSideWeight[binOf(l, a, b)]!;
    let minD2 = 1e6;
    for (let k = 0; k < palette.length; k += 1) {
      const c = palette[k]!;
      const dl = l - c[0];
      const da = a - c[1];
      const db = b - c[2];
      const d2 = dl * dl + da * da + db * db;
      if (d2 < minD2) minD2 = d2;
    }
    bgPaletteDist[i] = palette.length > 0 ? Math.sqrt(minD2) : 50;
  }

  return { seedAll, seedT, seedB, seedL, seedR, bgPaletteDist, multiSideSuppression };
}

// ── 3. Mask Shaping and Component Analysis ─────────────────────────────────────────────────────────────────────────

function fillEnclosedInterior(mask: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  const outside = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  const push = (i: number): void => {
    if (!mask[i] && !outside[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < width; x += 1) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (head < tail) {
    const i = queue[head++]!;
    const x = i % width;
    if (x > 0) push(i - 1);
    if (x + 1 < width) push(i + 1);
    if (i >= width) push(i - width);
    if (i + width < n) push(i + width);
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) out[i] = outside[i] ? 0 : 1;
  return out;
}

/**
 * Separates distinct objects that touch across a narrow silhouette neck and colour/edge boundary
 * (such as a side dish touching a bowl) without splitting internal texture inside one convex plate.
 */
function splitPinchedComponents(
  mask: Uint8Array,
  sL: Float32Array,
  sA: Float32Array,
  sB: Float32Array,
  grad: Float32Array,
  width: number,
  height: number,
): Uint8Array {
  const n = width * height;
  const filled = fillEnclosedInterior(mask, width, height);
  const bg = invertedMask(filled);
  const dist2 = squaredDistanceTransform(bg, width, height);

  const coreRadius = Math.max(4, Math.round(Math.min(width, height) * 0.026));
  const coreR2 = coreRadius * coreRadius;
  const win = Math.max(3, Math.round(coreRadius * 0.85));
  const peakPixels = new Uint8Array(n);
  for (let y = win; y < height - win; y += 1) {
    for (let x = win; x < width - win; x += 1) {
      const i = y * width + x;
      const d = dist2[i]!;
      if (!filled[i] || d < coreR2) continue;
      let isMax = true;
      for (let dy = -win; dy <= win && isMax; dy += 2) {
        for (let dx = -win; dx <= win; dx += 2) {
          if (dist2[(y + dy) * width + (x + dx)]! > d) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) peakPixels[i] = 1;
    }
  }
  const cores = dilate(peakPixels, width, height, Math.max(2, Math.round(coreRadius * 0.4)));
  for (let i = 0; i < n; i += 1) {
    if (!filled[i]) cores[i] = 0;
  }
  const coreLabeled = labelComponents(cores, width, height, 8);
  if (coreLabeled.components.length <= 1) return mask;

  const coreCount = coreLabeled.components.length;
  const coreLab = new Float64Array((coreCount + 1) * 3);
  const coreMaxR = new Float64Array(coreCount + 1);
  for (let i = 0; i < n; i += 1) {
    const id = coreLabeled.labels[i]!;
    if (!id) continue;
    coreLab[id * 3] += sL[i]!;
    coreLab[id * 3 + 1] += sA[i]!;
    coreLab[id * 3 + 2] += sB[i]!;
    const r = Math.sqrt(dist2[i]!);
    if (r > coreMaxR[id]!) coreMaxR[id] = r;
  }
  for (const part of coreLabeled.components) {
    coreLab[part.id * 3] /= part.pixels;
    coreLab[part.id * 3 + 1] /= part.pixels;
    coreLab[part.id * 3 + 2] /= part.pixels;
  }

  const order = new Int32Array(n);
  let activeCount = 0;
  const assign = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (!filled[i]) continue;
    assign[i] = coreLabeled.labels[i]!;
    if (!assign[i]) order[activeCount++] = i;
  }
  const sub = Array.from(order.subarray(0, activeCount));
  sub.sort((a, b) => dist2[b]! - dist2[a]!);

  let changed = true;
  for (let pass = 0; pass < 24 && changed; pass += 1) {
    changed = false;
    for (let k = 0; k < sub.length; k += 1) {
      const i = sub[k]!;
      if (assign[i]) continue;
      const x = i % width;
      const y = (i - x) / width;
      let bestLabel = 0;
      let bestScore = -Infinity;
      for (let d = 0; d < 4; d += 1) {
        const nx = x + (d === 0 ? -1 : d === 1 ? 1 : 0);
        const ny = y + (d === 2 ? -1 : d === 3 ? 1 : 0);
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const j = ny * width + nx;
        const nl = assign[j]!;
        if (!nl) continue;
        const de = Math.hypot(sL[i]! - coreLab[nl * 3]!, sA[i]! - coreLab[nl * 3 + 1]!, sB[i]! - coreLab[nl * 3 + 2]!);
        const score = Math.sqrt(dist2[j]!) - de * 0.15;
        if (score > bestScore) {
          bestScore = score;
          bestLabel = nl;
        }
      }
      if (bestLabel) {
        assign[i] = bestLabel;
        changed = true;
      }
    }
  }

  const pairContacts = new Map<number, { count: number; maxSaddleR: number; gradSum: number }>();
  const keyOf = (a: number, b: number): number => (a < b ? a * 4096 + b : b * 4096 + a);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const la = assign[i]!;
      if (!la) continue;
      for (const j of [i + 1, i + width]) {
        const lb = assign[j]!;
        if (!lb || lb === la) continue;
        const k = keyOf(la, lb);
        let rec = pairContacts.get(k);
        if (!rec) {
          rec = { count: 0, maxSaddleR: 0, gradSum: 0 };
          pairContacts.set(k, rec);
        }
        rec.count += 1;
        const r = Math.sqrt(Math.min(dist2[i]!, dist2[j]!));
        if (r > rec.maxSaddleR) rec.maxSaddleR = r;
        rec.gradSum += 0.5 * (grad[i]! + grad[j]!);
      }
    }
  }

  const parent = Int32Array.from({ length: coreCount + 1 }, (_, index) => index);
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]!]!;
      cur = parent[cur]!;
    }
    return cur;
  };
  for (const [k, rec] of pairContacts) {
    const a = Math.floor(k / 4096);
    const b = k % 4096;
    const minR = Math.min(coreMaxR[a]!, coreMaxR[b]!);
    const pinchRatio = rec.maxSaddleR / Math.max(1, minR);
    const meanSeamGrad = rec.gradSum / Math.max(1, rec.count);
    const coreDe = Math.hypot(
      coreLab[a * 3]! - coreLab[b * 3]!,
      coreLab[a * 3 + 1]! - coreLab[b * 3 + 1]!,
      coreLab[a * 3 + 2]! - coreLab[b * 3 + 2]!,
    );
    const isSeparateObject = pinchRatio < 0.45 || (pinchRatio < 0.62 && (coreDe >= 18 || meanSeamGrad >= 16));
    if (!isSeparateObject) {
      parent[find(a)] = find(b);
    }
  }

  const out = mask.slice();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const la = assign[i]!;
      if (!la) continue;
      const ra = find(la);
      if (
        (x + 1 < width && assign[i + 1]! > 0 && find(assign[i + 1]!) !== ra)
        || (y + 1 < height && assign[i + width]! > 0 && find(assign[i + width]!) !== ra)
        || (x + 1 < width && y + 1 < height && assign[i + width + 1]! > 0 && find(assign[i + width + 1]!) !== ra)
        || (x > 0 && y + 1 < height && assign[i + width - 1]! > 0 && find(assign[i + width - 1]!) !== ra)
      ) {
        out[i] = 0;
      }
    }
  }
  return out;
}

/** Grows a foreground core into an attached smooth plate or container rim bounded by a crisp outer step edge. */
function expandAttachedContainer(
  coreMask: Uint8Array,
  sL: Float32Array,
  sA: Float32Array,
  sB: Float32Array,
  grad: Float32Array,
  multiSideSuppression: Float32Array,
  width: number,
  height: number,
): Uint8Array {
  const n = width * height;
  let result: Uint8Array = coreMask.slice();
  let coreCount = 0;
  for (let i = 0; i < n; i += 1) {
    if (result[i]) coreCount += 1;
  }
  if (coreCount < 16) return result;

  for (let pass = 0; pass < 2; pass += 1) {
    const visited = new Uint8Array(n);
    const queue = new Int32Array(n);
    let addedAny = false;

    for (let y = 2; y < height - 2; y += 1) {
      for (let x = 2; x < width - 2; x += 1) {
        const start = y * width + x;
        const startChroma = Math.hypot(sA[start]!, sB[start]!);
        if (result[start] || visited[start] || grad[start]! > 13 || (startChroma > 22 && multiSideSuppression[start]! < 0.45)) {
          continue;
        }
        if (!result[start - 1] && !result[start + 1] && !result[start - width] && !result[start + width]) continue;

        let head = 0;
        let tail = 0;
        let borderPx = 0;
        let coreContacts = 0;
        let outerEdgeSum = 0;
        let outerEdgeCount = 0;
        let minX = width;
        let maxX = 0;
        const seedA = sA[start]!;
        const seedB = sB[start]!;
        visited[start] = 1;
        queue[tail++] = start;

        while (head < tail) {
          const cur = queue[head++]!;
          const cx = cur % width;
          const cy = (cur - cx) / width;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cx === 0 || cx === width - 1 || cy === 0 || cy === height - 1) borderPx += 1;

          for (let d = 0; d < 4; d += 1) {
            const nx = cx + (d === 0 ? -1 : d === 1 ? 1 : 0);
            const ny = cy + (d === 2 ? -1 : d === 3 ? 1 : 0);
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            const j = ny * width + nx;
            if (result[j]) {
              coreContacts += 1;
              continue;
            }
            if (visited[j]) continue;
            const stepDe = Math.hypot(sL[j]! - sL[cur]!, sA[j]! - sA[cur]!, sB[j]! - sB[cur]!);
            const chromaDrift = Math.hypot(sA[j]! - seedA, sB[j]! - seedB);
            const jChroma = Math.hypot(sA[j]!, sB[j]!);
            if (stepDe <= 5.5 && chromaDrift <= 15 && grad[j]! <= 15 && !(jChroma > 22 && multiSideSuppression[j]! < 0.45)) {
              visited[j] = 1;
              queue[tail++] = j;
            } else {
              outerEdgeSum += grad[j]!;
              outerEdgeCount += 1;
            }
          }
        }

        const maxBorderAllowed = Math.round(Math.min(width, height) * 0.22);
        const meanOuterGrad = outerEdgeCount > 0 ? outerEdgeSum / outerEdgeCount : 0;
        const spanW = (maxX - minX + 1) / width;
        if (
          tail >= 16
          && tail <= coreCount * 3.6
          && tail <= n * 0.46
          && borderPx <= maxBorderAllowed
          && spanW < 0.94
          && coreContacts >= Math.max(12, Math.sqrt(tail) * 0.85)
          && meanOuterGrad >= 12.2
        ) {
          for (let k = 0; k < tail; k += 1) result[queue[k]!] = 1;
          addedAny = true;
        }
      }
    }
    if (!addedAny) break;
    result = fillEnclosedInterior(result, width, height);
    coreCount = 0;
    for (let i = 0; i < n; i += 1) {
      if (result[i]) coreCount += 1;
    }
  }
  return result;
}

function computeConvexSolidity(mask: Uint8Array, width: number, height: number, area: number): number {
  if (area < 8) return 0;
  const pts: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < height; y += 1) {
    let left = -1;
    let right = -1;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]) {
        if (left < 0) left = x;
        right = x;
      }
    }
    if (left >= 0) {
      pts.push({ x: left, y });
      if (right !== left) pts.push({ x: right, y });
    }
  }
  if (pts.length < 3) return 1;
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof pts = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: typeof pts = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  let twiceArea = 0;
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    twiceArea += a.x * b.y - b.x * a.y;
  }
  const hullArea = Math.max(area, Math.abs(twiceArea) * 0.5 + hull.length * 0.5);
  return area / hullArea;
}

function otsuThreshold(values: Float64Array): number {
  if (values.length === 0) return 20;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const v of values) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  if (maxV - minV < 1e-3) return minV;
  const bins = 64;
  const hist = new Uint32Array(bins);
  const scale = (bins - 1) / (maxV - minV);
  for (const v of values) hist[Math.floor((v - minV) * scale)] += 1;
  const total = values.length;
  let sumAll = 0;
  for (let t = 0; t < bins; t += 1) sumAll += t * hist[t]!;
  let sumB = 0;
  let wB = 0;
  let bestVar = -1;
  let bestBin = 32;
  for (let t = 0; t < bins; t += 1) {
    wB += hist[t]!;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t]!;
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      bestBin = t;
    }
  }
  return minV + (bestBin + 0.5) / scale;
}

/** A matching two-piece set stays together even when a smooth backdrop changes colour across the frame. */
// ── 4. Product Routing and Busy-Scene Segmentation ─────────────────────────────────────────────────────────────────

interface WorkingLabGrid {
  readonly w: number;
  readonly h: number;
  readonly n: number;
  readonly L: Float32Array;
  readonly A: Float32Array;
  readonly B: Float32Array;
  readonly sL: Float32Array;
  readonly sA: Float32Array;
  readonly sB: Float32Array;
  readonly grad: Float32Array;
  readonly sharp: Float32Array;
  readonly p95Grad: number;
  readonly meanSharp: number;
}

function buildWorkingLabGrid(rgba: Uint8Array, srcW: number, srcH: number, maxWork = 320): WorkingLabGrid {
  const scale = Math.min(1, maxWork / Math.max(srcW, srcH));
  const w = Math.max(16, Math.round(srcW * scale));
  const h = Math.max(16, Math.round(srcH * scale));
  const n = w * h;

  const labBuf = new Float32Array(n * 3);
  const L = new Float32Array(n);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const sx = Math.min(srcW - 1, Math.floor(((x + 0.25 + dx * 0.5) * srcW) / w));
          const sy = Math.min(srcH - 1, Math.floor(((y + 0.25 + dy * 0.5) * srcH) / h));
          const p = (sy * srcW + sx) * 4;
          r += rgba[p]!;
          g += rgba[p + 1]!;
          b += rgba[p + 2]!;
        }
      }
      const i = y * w + x;
      srgbToLab(r >> 2, g >> 2, b >> 2, labBuf, i * 3);
      L[i] = labBuf[i * 3]!;
      A[i] = labBuf[i * 3 + 1]!;
      B[i] = labBuf[i * 3 + 2]!;
    }
  }

  const sL = new Float32Array(n);
  const sA = new Float32Array(n);
  const sB = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let l = 0;
      let a = 0;
      let b = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const j = ny * w + nx;
          l += L[j]!;
          a += A[j]!;
          b += B[j]!;
          cnt += 1;
        }
      }
      const i = y * w + x;
      sL[i] = l / cnt;
      sA[i] = a / cnt;
      sB[i] = b / cnt;
    }
  }

  const grad = new Float32Array(n);
  const sharp = new Float32Array(n);
  let totalSharp = 0;
  // Numeric typed sort orders non-negative, non-NaN values exactly as the (a, b) => a - b comparator did.
  const gradSorted = new Float64Array(n);
  for (let y = 0; y < h; y += 1) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x += 1) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      const i = y * w + x;
      const gxL = sL[y * w + xp]! - sL[y * w + xm]!;
      const gyL = sL[yp * w + x]! - sL[ym * w + x]!;
      const gxA = sA[y * w + xp]! - sA[y * w + xm]!;
      const gyA = sA[yp * w + x]! - sA[ym * w + x]!;
      const gxB = sB[y * w + xp]! - sB[y * w + xm]!;
      const gyB = sB[yp * w + x]! - sB[ym * w + x]!;
      const g = Math.sqrt(gxL * gxL + gyL * gyL + 0.65 * (gxA * gxA + gyA * gyA + gxB * gxB + gyB * gyB));
      grad[i] = g;
      gradSorted[i] = g;
      const lap = Math.abs(4 * L[i]! - L[ym * w + x]! - L[yp * w + x]! - L[y * w + xm]! - L[y * w + xp]!);
      sharp[i] = lap;
      totalSharp += lap;
    }
  }
  gradSorted.sort();
  const p95Grad = gradSorted[Math.floor(gradSorted.length * 0.95)]!;
  const meanSharp = Math.max(1, totalSharp / n);
  return { w, h, n, L, A, B, sL, sA, sB, grad, sharp, p95Grad, meanSharp };
}

function hasSecondLateralObjectInMask(
  targetMask: Uint8Array,
  targetPixels: number,
  px: number,
  py: number,
  grid: Pick<WorkingLabGrid, 'w' | 'h' | 'n' | 'sL' | 'sA' | 'sB' | 'grad'>,
): boolean {
  const { w, h, n, sL, sA, sB, grad } = grid;
  const fgSeeds = new Uint8Array(n);
  const seedIdx = py * w + px;
  const seedL = sL[seedIdx]!;
  const seedA = sA[seedIdx]!;
  const seedB = sB[seedIdx]!;
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const nx = px + dx;
      const ny = py + dy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const j = ny * w + nx;
      if (!targetMask[j]) continue;
      if ((dx === 0 && dy === 0) || Math.hypot(sL[j]! - seedL, sA[j]! - seedA, sB[j]! - seedB) <= 12) {
        fgSeeds[j] = 1;
      }
    }
  }
  fgSeeds[seedIdx] = 1;

  // Confine barrier paths strictly inside `targetMask` so background shortcuts cannot bridge two products.
  const mL = new Float32Array(n);
  const mA = new Float32Array(n);
  const mB = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (targetMask[i]) {
      mL[i] = sL[i]!;
      mA[i] = sA[i]!;
      mB[i] = sB[i]!;
    } else {
      mL[i] = 1e4;
      mA[i] = 1e4;
      mB[i] = 1e4;
    }
  }
  const dFg = computeLabMbd(mL, mA, mB, w, h, fgSeeds);

  for (const barrier of [38, 26]) {
    const coreRaw = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (targetMask[i] && dFg[i]! < barrier) coreRaw[i] = 1;
    }
    const coreLabeled = labelComponents(coreRaw, w, h, 8);
    const coreId = coreLabeled.labels[seedIdx]!;
    if (!coreId) continue;
    const corePart = coreLabeled.components.find(c => c.id === coreId)!;
    if (corePart.pixels < targetPixels * 0.15) continue;

    let coreSumL = 0;
    const inCore = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (coreLabeled.labels[i] === coreId) {
        inCore[i] = 1;
        coreSumL += sL[i]!;
      }
    }
    const coreMeanL = coreSumL / corePart.pixels;

    const rem = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (targetMask[i] && !inCore[i]) rem[i] = 1;
    }
    const remLabeled = labelComponents(rem, w, h, 8);
    const minObjPixels = Math.max(12, Math.round(n * 0.005));

    for (const rPart of remLabeled.components) {
      if (rPart.pixels < minObjPixels || rPart.pixels < targetPixels * 0.18) continue;
      const rFill = rPart.pixels / Math.max(1, rPart.box.width * rPart.box.height);
      if (rFill < 0.45) continue;

      let rSumL = 0;
      let outerPerim = 0;
      let totalPerim = 0;
      let seamGradSum = 0;
      let seamCount = 0;
      let seamMinL = Infinity;

      for (let y = rPart.box.y; y < rPart.box.y + rPart.box.height; y += 1) {
        const row = y * w;
        for (let x = rPart.box.x; x < rPart.box.x + rPart.box.width; x += 1) {
          const i = row + x;
          if (remLabeled.labels[i] !== rPart.id) continue;
          rSumL += sL[i]!;
          let touchesOut = false;
          let touchesCore = false;
          for (let d = 0; d < 4; d += 1) {
            const nx = x + (d === 0 ? -1 : d === 1 ? 1 : 0);
            const ny = y + (d === 2 ? -1 : d === 3 ? 1 : 0);
            if (nx < 0 || nx >= w || ny < 0 || ny >= h) {
              touchesOut = true;
              continue;
            }
            const j = ny * w + nx;
            if (!targetMask[j]) touchesOut = true;
            else if (inCore[j]) {
              touchesCore = true;
              if (sL[j]! < seamMinL) seamMinL = sL[j]!;
            }
          }
          if (touchesOut || touchesCore) totalPerim += 1;
          if (touchesOut) outerPerim += 1;
          if (touchesCore) {
            seamCount += 1;
            seamGradSum += grad[i]!;
            if (sL[i]! < seamMinL) seamMinL = sL[i]!;
          }
        }
      }

      if (totalPerim === 0 || outerPerim / totalPerim < 0.25) continue;
      const meanSeamGrad = seamCount > 0 ? seamGradSum / seamCount : 0;
      if (meanSeamGrad < 12) continue;
      const rMeanL = rSumL / rPart.pixels;
      const hasShadowCrevice = seamMinL <= Math.min(coreMeanL, rMeanL) - 12;
      if (barrier < 38 && !hasShadowCrevice) continue;

      const overlapX = Math.max(
        0,
        Math.min(corePart.box.x + corePart.box.width, rPart.box.x + rPart.box.width)
          - Math.max(corePart.box.x, rPart.box.x),
      );
      const xOverlapRatio = overlapX / Math.max(1, Math.min(corePart.box.width, rPart.box.width));
      const overlapY = Math.max(
        0,
        Math.min(corePart.box.y + corePart.box.height, rPart.box.y + rPart.box.height)
          - Math.max(corePart.box.y, rPart.box.y),
      );
      const yOverlapRatio = overlapY / Math.max(1, Math.min(corePart.box.height, rPart.box.height));

      // Vertically aligned caps, lids, labels and shoe soles share horizontal span; side-by-side products do not.
      if (xOverlapRatio < 0.45 || (yOverlapRatio < 0.25 && hasShadowCrevice)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Verifies that a point-guided mask covers the clicked point and isolates a single product rather
 * than keeping disconnected bystanders, pinched multi-object blobs, or two flush touching products.
 */
export function guidedMaskIsolatesSingleProduct(
  source: PixelBuffer,
  alpha: Uint8Array,
  point: { readonly x: number; readonly y: number },
): boolean {
  const srcW = source.width;
  const srcH = source.height;
  const rgba = source.data instanceof Uint8Array
    ? source.data
    : new Uint8Array(source.data.buffer, source.data.byteOffset, source.data.byteLength);
  if (
    !Number.isSafeInteger(srcW)
    || !Number.isSafeInteger(srcH)
    || srcW < 16
    || srcH < 16
    || rgba.length !== srcW * srcH * 4
    || alpha.length !== srcW * srcH
    || !Number.isFinite(point.x)
    || !Number.isFinite(point.y)
  ) {
    return false;
  }

  const srcPx = Math.max(0, Math.min(srcW - 1, Math.round(point.x * (srcW - 1))));
  const srcPy = Math.max(0, Math.min(srcH - 1, Math.round(point.y * (srcH - 1))));
  if (alpha[srcPy * srcW + srcPx]! < 96) return false;

  const grid = buildWorkingLabGrid(rgba, srcW, srcH);
  const { w, h, n, sL, sA, sB, grad } = grid;
  const px = Math.max(0, Math.min(w - 1, Math.round(point.x * (w - 1))));
  const py = Math.max(0, Math.min(h - 1, Math.round(point.y * (h - 1))));

  const mask = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / h));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / w));
      if (alpha[sy * srcW + sx]! >= 96) mask[y * w + x] = 1;
    }
  }
  mask[py * w + px] = 1;

  const { labels, components } = labelComponents(mask, w, h, 8);
  const targetId = labels[py * w + px]!;
  if (!targetId) return false;
  const targetPart = components.find(c => c.id === targetId)!;
  const targetMask = maskOfLabel(labels, targetId);

  if (components.length > 1) {
    const nearTarget = dilate(targetMask, w, h, 2);
    let outsidePixels = 0;
    for (const part of components) {
      if (part.id === targetId) continue;
      let detached = 0;
      for (let y = part.box.y; y < part.box.y + part.box.height; y += 1) {
        const row = y * w;
        for (let x = part.box.x; x < part.box.x + part.box.width; x += 1) {
          const i = row + x;
          if (labels[i] === part.id && !nearTarget[i]) detached += 1;
        }
      }
      outsidePixels += detached;
      if (detached >= Math.max(8, Math.round(n * 0.0025))) return false;
    }
    if (outsidePixels >= Math.max(12, Math.round(targetPart.pixels * 0.05))) return false;
  }

  if (targetPart.box.width >= w * 0.65 && computeConvexSolidity(targetMask, w, h, targetPart.pixels) < 0.78) {
    return false;
  }

  const unpinched = splitPinchedComponents(targetMask, sL, sA, sB, grad, w, h);
  const pinchLabeled = labelComponents(unpinched, w, h, 8);
  if (pinchLabeled.components.length > 1) {
    let pointedPinchId = pinchLabeled.labels[py * w + px]!;
    if (!pointedPinchId) {
      for (let dy = -2; dy <= 2 && !pointedPinchId; dy += 1) {
        for (let dx = -2; dx <= 2 && !pointedPinchId; dx += 1) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
            pointedPinchId = pinchLabeled.labels[ny * w + nx]!;
          }
        }
      }
    }
    for (const part of pinchLabeled.components) {
      if (part.id === pointedPinchId) continue;
      if (part.pixels >= Math.max(12, Math.round(n * 0.003)) && part.pixels >= targetPart.pixels * 0.10) {
        return false;
      }
    }
  }

  if (hasSecondLateralObjectInMask(targetMask, targetPart.pixels, px, py, grid)) {
    return false;
  }

  return true;
}

function isMatchedProductPair(source: PixelBuffer, candidate: ContrastSubjectCutout): boolean {
  const { width, height, alpha } = candidate;
  const binary = maskAtLeast(alpha, 128);
  const { labels, components } = labelComponents(binary, width, height, 8);
  const parts = components.filter(part => part.pixels >= Math.max(16, alpha.length * 0.005));
  if (parts.length !== 2 || parts.some(part => part.touchesFrame)) return false;
  const [a, b] = parts;
  if (!a || !b || Math.min(a.pixels, b.pixels) / Math.max(a.pixels, b.pixels) < 0.5) return false;
  const aspectA = a.box.width / a.box.height, aspectB = b.box.width / b.box.height;
  if (Math.min(aspectA, aspectB) / Math.max(aspectA, aspectB) < 0.6) return false;
  const lab = new Float32Array(3);
  const means = parts.map(part => {
    const sums = [0, 0, 0];
    let count = 0;
    const step = Math.max(1, Math.floor(Math.sqrt(part.pixels / 200)));
    for (let y = part.box.y; y < part.box.y + part.box.height; y += step) {
      for (let x = part.box.x; x < part.box.x + part.box.width; x += step) {
        if (labels[y * width + x] !== part.id) continue;
        const sx = Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width));
        const sy = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height));
        const p = (sy * source.width + sx) * 4;
        srgbToLab(source.data[p]!, source.data[p + 1]!, source.data[p + 2]!, lab, 0);
        for (let c = 0; c < 3; c += 1) sums[c] = sums[c]! + lab[c]!;
        count += 1;
      }
    }
    return sums.map(sum => sum / Math.max(1, count));
  });
  return Math.hypot(...means[0]!.map((v, c) => v - means[1]![c]!)) < 18;
}

/**
 * Determines whether a scene requires busy-scene single-object extraction rather than uniform-backdrop
 * multi-piece contrast recovery. Matched pairs on a uniform studio sweep stay on `contrastSubjectCutout`;
 * multi-chromatic borders, wall-spanning masks, or multi-product arrangements route here.
 */
type BusySubjectScene = 'varied-backdrop' | 'frame-spanning' | 'competing-shapes' | 'no-contrast-candidate';

function classifyBusySubjectScene(
  source: PixelBuffer,
  contrastCandidate: ContrastSubjectCutout | null,
): BusySubjectScene | null {
  if (!contrastCandidate) return 'no-contrast-candidate';
  const cw = contrastCandidate.width;
  const ch = contrastCandidate.height;
  const cn = cw * ch;
  if (cn < 64) return null;
  if (isMatchedProductPair(source, contrastCandidate)) return null;

  // Measure whether the outer border is a single uniform studio surface in CIE Lab (tolerating dark reflections).
  const band = Math.max(1, Math.round(Math.min(source.width, source.height) * 0.02));
  const bins = 8;
  const binCounts = new Uint32Array(bins ** 3);
  const binSum = new Float64Array(bins ** 3 * 3);
  const labTmp = new Float32Array(3);
  const borderLabs: number[] = [];
  const borderUnmasked: number[] = [];
  let borderCount = 0;
  let unmaskedBorderCount = 0;
  const step = Math.max(1, Math.floor(Math.min(source.width, source.height) / 240));
  for (let y = 0; y < source.height; y += step) {
    for (let x = 0; x < source.width; x += step) {
      if (x >= band && x < source.width - band && y >= band && y < source.height - band) continue;
      const p = (y * source.width + x) * 4;
      srgbToLab(source.data[p]!, source.data[p + 1]!, source.data[p + 2]!, labTmp, 0);
      const l = labTmp[0]!;
      const a = labTmp[1]!;
      const b = labTmp[2]!;
      const cx = Math.min(cw - 1, Math.floor(((x + 0.5) * cw) / source.width));
      const cy = Math.min(ch - 1, Math.floor(((y + 0.5) * ch) / source.height));
      const unmasked = contrastCandidate.alpha[cy * cw + cx]! < 128 ? 1 : 0;
      borderLabs.push(l, a, b);
      borderUnmasked.push(unmasked);
      unmaskedBorderCount += unmasked;
      if (unmasked) {
        const ql = Math.max(0, Math.min(bins - 1, Math.floor((l / 100) * bins)));
        const qa = Math.max(0, Math.min(bins - 1, Math.floor(((a + 88) / 176) * bins)));
        const qb = Math.max(0, Math.min(bins - 1, Math.floor(((b + 88) / 176) * bins)));
        const bin = (ql * bins + qa) * bins + qb;
        binCounts[bin] += 1;
        binSum[bin * 3] += l;
        binSum[bin * 3 + 1] += a;
        binSum[bin * 3 + 2] += b;
      }
      borderCount += 1;
    }
  }
  let domBin = 0;
  for (let b = 1; b < binCounts.length; b += 1) {
    if (binCounts[b]! > binCounts[domBin]!) domBin = b;
  }
  const domCount = Math.max(1, binCounts[domBin]!);
  const domL = binSum[domBin * 3]! / domCount;
  const domA = binSum[domBin * 3 + 1]! / domCount;
  const domB = binSum[domBin * 3 + 2]! / domCount;
  let nearDom = 0;
  let nearDomUnmasked = 0;
  for (let i = 0, idx = 0; i < borderLabs.length; i += 3, idx += 1) {
    const dl = borderLabs[i]! - domL;
    const da = borderLabs[i + 1]! - domA;
    const db = borderLabs[i + 2]! - domB;
    if (dl * dl + da * da + db * db <= 22 * 22) {
      nearDom += 1;
      if (borderUnmasked[idx]) nearDomUnmasked += 1;
    }
  }
  const uniformLabBorderShare = unmaskedBorderCount >= 16
    ? nearDomUnmasked / unmaskedBorderCount
    : nearDom / Math.max(1, borderCount);

  if (uniformLabBorderShare < 0.72) {
    return 'varied-backdrop';
  }

  // Inspect the candidate mask's own components and border span even when the outer rim happens to be dark/uniform.
  const binary = maskAtLeast(contrastCandidate.alpha, 128);
  let topT = 0;
  let botT = 0;
  let leftT = 0;
  let rightT = 0;
  let totalOn = 0;
  for (let x = 0; x < cw; x += 1) {
    if (binary[x]) topT += 1;
    if (binary[(ch - 1) * cw + x]) botT += 1;
  }
  for (let y = 0; y < ch; y += 1) {
    if (binary[y * cw]) leftT += 1;
    if (binary[y * cw + cw - 1]) rightT += 1;
  }
  for (let i = 0; i < cn; i += 1) totalOn += binary[i]!;
  const maxSide = Math.max(topT / cw, botT / cw, leftT / ch, rightT / ch);
  const touchedSides = (topT > 2 ? 1 : 0) + (botT > 2 ? 1 : 0) + (leftT > 2 ? 1 : 0) + (rightT > 2 ? 1 : 0);

  const { components } = labelComponents(binary, cw, ch, 8);
  const significant = components.filter(part => part.pixels >= Math.max(16, cn * 0.005));
  if (significant.length === 1 && touchedSides <= 1 && maxSide <= 0.55) {
    const only = significant[0]!;
    const fillRatio = only.pixels / Math.max(1, only.box.width * only.box.height);
    if (fillRatio >= 0.78 && computeConvexSolidity(binary, cw, ch, totalOn) >= 0.90) {
      return null;
    }
  }

  if (contrastCandidate.paletteShare < 0.82 && uniformLabBorderShare < 0.86) {
    return 'varied-backdrop';
  }
  if (maxSide > (uniformLabBorderShare >= 0.88 ? 0.62 : 0.36)) return 'frame-spanning';
  if (significant.length >= 3) return 'competing-shapes';
  if (significant.length === 2 && !isMatchedProductPair(source, contrastCandidate)) return 'competing-shapes';

  if (significant.length === 1 && significant[0]!.box.width >= cw * 0.65) {
    if (computeConvexSolidity(binary, cw, ch, totalOn) < 0.78) return 'competing-shapes';
  }

  if (contrastCandidate.paletteShare < 0.86 && uniformLabBorderShare < 0.90) {
    const solidity = computeConvexSolidity(binary, cw, ch, totalOn);
    if (solidity < 0.65) return 'varied-backdrop';
  }

  return null;
}

export interface BusySubjectSceneEvidence {
  readonly variedBackdrop: boolean;
  readonly contrastFrameContact: number | null;
  readonly studioBorder: boolean;
}

export function isBusySceneOrMultiObject(source: PixelBuffer, contrastCandidate: ContrastSubjectCutout | null,
  report?: (scene: BusySubjectSceneEvidence) => void): boolean {
  const scene = classifyBusySubjectScene(source, contrastCandidate);
  if (scene && report) {
    // Use the inner edge of the sampled border band so a thin printed frame cannot disguise a studio backdrop.
    const inset = Math.max(1, Math.round(Math.min(source.width, source.height) * 0.02));
    report({
      variedBackdrop: scene === 'varied-backdrop',
      contrastFrameContact: contrastCandidate?.borderContact ?? null,
      studioBorder: cutoutBorderStatistics(source, inset) !== null,
    });
  }
  return scene !== null;
}

/**
 * Extracts the single most salient connected object near the centre/focus of a busy scene, honours an
 * explicit point click or region mask when supplied, and refuses with `'more-than-one-product'` when
 * competing objects are equally plausible rather than cutting out a pile.
 */
export interface PointCandidate {
  readonly mask: Uint8Array;
  readonly pixels: number;
  readonly score: number;
}

/** A smaller candidate this close in score to the winner is a fair alternative outline of the clicked object. */
const ATTACHED_SURFACE_SCORE_SLACK = 6;
/** The extra region must be at least this share of the winner to count as a separate attached surface. */
const ATTACHED_SURFACE_MIN_SHARE = 0.25;
/** The seam is a real outline when its edge strength is at least this share of the smaller outline's outer edge. */
const ATTACHED_SURFACE_SEAM_EDGE = 0.85;

/**
 * Widening the background search can let a point-prompted outline run past the clicked object onto a surface it
 * merely touches: a lamp shade takes a patch of the wall behind it, because the patch fills the shade's bounding box
 * and so scores better. When a smaller candidate inside the winner scores nearly as well, the seam between them
 * decides: if the smaller outline's edge facing the extra region is about as strong as its edge facing the
 * background, the extra region is a separate surface and the smaller outline wins. A tall object cut short by a small
 * search radius continues across a weak seam (the same surface), so it keeps the larger outline.
 */
export function withoutAttachedSurface(
  winner: Uint8Array, winnerScore: number, candidates: readonly PointCandidate[], grad: Float32Array, w: number, h: number,
): Uint8Array {
  let winnerPixels = 0;
  for (let i = 0; i < winner.length; i += 1) winnerPixels += winner[i]!;
  let best: PointCandidate | null = null;
  for (const candidate of candidates) {
    if (candidate.mask === winner || candidate.score < winnerScore - ATTACHED_SURFACE_SCORE_SLACK) continue;
    if (candidate.pixels > winnerPixels * (1 - ATTACHED_SURFACE_MIN_SHARE)) continue;
    let inside = 0;
    for (let i = 0; i < winner.length; i += 1) if (candidate.mask[i] && winner[i]) inside += 1;
    if (inside < candidate.pixels * 0.95) continue;
    let seamSum = 0, seamCount = 0, outerSum = 0, outerCount = 0;
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x;
        if (!candidate.mask[i]) continue;
        let seam = false, outer = false;
        for (const j of [i - 1, i + 1, i - w, i + w]) {
          if (candidate.mask[j]) continue;
          if (winner[j]) seam = true;
          else outer = true;
        }
        if (seam) { seamSum += grad[i]!; seamCount += 1; }
        else if (outer) { outerSum += grad[i]!; outerCount += 1; }
      }
    }
    if (seamCount < 4 || outerCount < 4) continue;
    if (seamSum / seamCount < (outerSum / outerCount) * ATTACHED_SURFACE_SEAM_EDGE) continue;
    if (!best || candidate.score > best.score) best = candidate;
  }
  return best ? best.mask : winner;
}

/**
 * A `contrastSubjectCutout(source)` result the caller already measured. It stands in for the recomputation only
 * when it was measured on this very raster object and the call passes no model alpha; anything else recomputes.
 */
export interface MeasuredContrastCandidate {
  readonly source: PixelBuffer;
  readonly cutout: ContrastSubjectCutout | null;
}

export function segmentBusySceneSubject(
  source: PixelBuffer,
  modelAlpha: Uint8Array | null = null,
  hint?: SubjectCutoutHint,
  measured?: MeasuredContrastCandidate,
): BusySceneCutoutResult {
  const srcW = source.width;
  const srcH = source.height;
  const rgba = source.data instanceof Uint8Array
    ? source.data
    : new Uint8Array(source.data.buffer, source.data.byteOffset, source.data.byteLength);
  if (
    !Number.isSafeInteger(srcW)
    || !Number.isSafeInteger(srcH)
    || srcW < 16
    || srcH < 16
    || rgba.length !== srcW * srcH * 4
    || (modelAlpha !== null && modelAlpha.length !== srcW * srcH)
  ) {
    return null;
  }
  if (!allPixelsOpaque(rgba)) return null;

  if (!hint?.point && !hint?.regionMask) {
    const pair = measured && measured.source === source && modelAlpha === null
      ? measured.cutout : contrastSubjectCutout(source, modelAlpha);
    if (pair && isMatchedProductPair(source, pair)) {
      const alpha = refineSubjectCutout({ width: srcW, height: srcH, rgba }, pair.alpha, pair);
      return { status: 'cutout', alpha, width: srcW, height: srcH, coverage: pair.coverage,
        borderContact: pair.borderContact, candidateCount: 2, runnerUpRatio: 1 };
    }
  }

  const grid = buildWorkingLabGrid(rgba, srcW, srcH);
  const { w, h, n, sL, sA, sB, grad, sharp, p95Grad, meanSharp } = grid;

  let regionOn: Uint8Array | null = null;
  if (hint?.regionMask && hint.regionMask.length > 0) {
    const rw = hint.regionWidth ?? srcW;
    const rh = hint.regionHeight ?? srcH;
    if (rw > 0 && rh > 0 && hint.regionMask.length === rw * rh) {
      let maxVal = 0;
      for (let i = 0; i < hint.regionMask.length; i += 1) {
        if (hint.regionMask[i]! > maxVal) maxVal = hint.regionMask[i]!;
      }
      const thr = maxVal > 1 ? 32 : 1;
      regionOn = new Uint8Array(n);
      let anyOn = false;
      let anyOff = false;
      for (let y = 0; y < h; y += 1) {
        const sy = Math.min(rh - 1, Math.floor(((y + 0.5) * rh) / h));
        for (let x = 0; x < w; x += 1) {
          const sx = Math.min(rw - 1, Math.floor(((x + 0.5) * rw) / w));
          const on = hint.regionMask[sy * rw + sx]! >= thr ? 1 : 0;
          regionOn[y * w + x] = on;
          if (on) anyOn = true;
          else anyOff = true;
        }
      }
      if (!anyOn || !anyOff) regionOn = null;
    }
  }

  // Point-click guided single-object isolation.
  if (hint?.point && Number.isFinite(hint.point.x) && Number.isFinite(hint.point.y)) {
    const px = Math.max(0, Math.min(w - 1, Math.round(hint.point.x * (w - 1))));
    const py = Math.max(0, Math.min(h - 1, Math.round(hint.point.y * (h - 1))));
    const fgSeeds = new Uint8Array(n);
    const seedL = sL[py * w + px]!;
    const seedA = sA[py * w + px]!;
    const seedB = sB[py * w + px]!;
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const nx = px + dx;
        const ny = py + dy;
        if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
          const j = ny * w + nx;
          if ((dx === 0 && dy === 0) || Math.hypot(sL[j]! - seedL, sA[j]! - seedA, sB[j]! - seedB) <= 9) {
            fgSeeds[j] = 1;
          }
        }
      }
    }
    const edgePen = new Float32Array(n);
    for (let i = 0; i < n; i += 1) edgePen[i] = grad[i]! > 14 ? (grad[i]! - 14) * 0.42 : 0;
    const dFg = computeLabMbd(sL, sA, sB, w, h, fgSeeds, edgePen);

    let bestMask: Uint8Array | null = null;
    let bestScore = -Infinity;
    const pointCandidates: PointCandidate[] = [];
    for (const radFrac of [0.09, 0.16, 0.30, 0.52, 0.78]) {
      const bgSeeds = new Uint8Array(n);
      const maxR = Math.round(Math.max(w, h) * radFrac);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const i = y * w + x;
          const onFrame = x === 0 || x === w - 1 || y === 0 || y === h - 1;
          const outsideRegion = Boolean(regionOn && !regionOn[i]);
          if (onFrame || outsideRegion) {
            bgSeeds[i] = 1;
          } else if (Math.hypot(x - px, y - py) >= maxR) {
            // Do not seed the product's own body as background when a tall object extends past the trial radius.
            if (Math.hypot(sL[i]! - seedL, sA[i]! - seedA, sB[i]! - seedB) > 16) {
              bgSeeds[i] = 1;
            }
          }
        }
      }
      bgSeeds[py * w + px] = 0;
      const dBg = computeLabMbd(sL, sA, sB, w, h, bgSeeds, edgePen);

      for (const bias of [0.9, 1.08]) {
        const raw = new Uint8Array(n);
        for (let i = 0; i < n; i += 1) {
          if (!bgSeeds[i] && dFg[i]! * bias < dBg[i]! + 2.0) raw[i] = 1;
        }
        const closed = splitPinchedComponents(erode(dilate(raw, w, h, 1), w, h, 1), sL, sA, sB, grad, w, h);
        const { labels, components } = labelComponents(closed, w, h, 8);
        const targetId = labels[py * w + px]!;
        if (!targetId) continue;
        const single = maskOfLabel(labels, targetId);
        const filled = fillEnclosedInterior(single, w, h);
        const comp = components.find(c => c.id === targetId)!;
        let filledPixels = 0;
        for (let i = 0; i < n; i += 1) {
          if (filled[i]) filledPixels += 1;
        }
        const cov = filledPixels / n;
        if (cov < 0.0015 || cov > 0.72) continue;
        if (hasSecondLateralObjectInMask(filled, filledPixels, px, py, grid)) continue;

        let edgeSum = 0;
        let edgeCnt = 0;
        for (let y = 1; y < h - 1; y += 1) {
          for (let x = 1; x < w - 1; x += 1) {
            const i = y * w + x;
            if (!filled[i]) continue;
            if (!filled[i - 1] || !filled[i + 1] || !filled[i - w] || !filled[i + w]) {
              edgeSum += grad[i]!;
              edgeCnt += 1;
            }
          }
        }
        const meanEdge = edgeCnt > 0 ? edgeSum / edgeCnt : 0;
        const compactness = edgeCnt / Math.sqrt(Math.max(1, filledPixels));
        const fillRatio = filledPixels / Math.max(1, comp.box.width * comp.box.height);
        if (compactness > 12 || fillRatio < 0.30) continue;
        const score = meanEdge * 1.1 + fillRatio * 14 - compactness * 1.4;
        pointCandidates.push({ mask: filled, pixels: filledPixels, score });
        if (score > bestScore) {
          bestScore = score;
          bestMask = filled;
        }
      }
    }
    if (bestMask) bestMask = withoutAttachedSurface(bestMask, bestScore, pointCandidates, grad, w, h);
    // The outline grows from the clicked colour; parts of the same object in other colours join here.
    if (bestMask) bestMask = joinObjectParts(bestMask, grid);
    if (bestMask) {
      let count = 0;
      let ring = 0;
      let touch = 0;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const on = bestMask[y * w + x]!;
          count += on;
          if (x === 0 || x === w - 1 || y === 0 || y === h - 1) {
            ring += 1;
            touch += on;
          }
        }
      }
      const coarseAlpha = maskTo255(bestMask);
      const refined = refineSubjectCutout({ width: srcW, height: srcH, rgba }, coarseAlpha, { width: w, height: h });
      return {
        status: 'cutout',
        guidedByRegion: regionOn !== null,
        alpha: refined,
        width: srcW,
        height: srcH,
        coverage: count / n,
        borderContact: touch / Math.max(1, ring),
        candidateCount: 1,
        runnerUpRatio: 0,
      };
    }
    return null;
  }

  const mbd = new Float32Array(n);
  let multiSideSuppression: Float32Array = new Float32Array(n);
  multiSideSuppression.fill(1.0);

  if (regionOn) {
    const dilated = dilate(regionOn, w, h, 5);
    const bgSeeds = new Uint8Array(n);
    let collarCount = 0;
    for (let i = 0; i < n; i += 1) {
      if (dilated[i] && !regionOn[i]) {
        bgSeeds[i] = 1;
        collarCount += 1;
      }
    }
    if (collarCount < 8) {
      for (let i = 0; i < n; i += 1) {
        if (!regionOn[i]) bgSeeds[i] = 1;
      }
    }
    const rawMbd = computeLabMbd(sL, sA, sB, w, h, bgSeeds);
    for (let i = 0; i < n; i += 1) mbd[i] = regionOn[i] ? rawMbd[i]! : 0;
  } else {
    const bgModel = buildBorderBackgroundModel(sL, sA, sB, w, h);
    multiSideSuppression = bgModel.multiSideSuppression;
    const dAll = computeLabMbd(sL, sA, sB, w, h, bgModel.seedAll);
    const dT = computeLabMbd(sL, sA, sB, w, h, bgModel.seedT);
    const dB = computeLabMbd(sL, sA, sB, w, h, bgModel.seedB);
    const dL = computeLabMbd(sL, sA, sB, w, h, bgModel.seedL);
    const dR = computeLabMbd(sL, sA, sB, w, h, bgModel.seedR);
    for (let i = 0; i < n; i += 1) {
      // Second smallest of the four side distances (was a per-pixel sort of four values; same value picked).
      const t = dT[i]!;
      const b = dB[i]!;
      const l = dL[i]!;
      const r = dR[i]!;
      const lo1 = t < b ? t : b;
      const hi1 = t < b ? b : t;
      const lo2 = l < r ? l : r;
      const hi2 = l < r ? r : l;
      const maxLo = lo1 > lo2 ? lo1 : lo2;
      const minHi = hi1 < hi2 ? hi1 : hi2;
      const secondSide = maxLo < minHi ? maxLo : minHi;
      const barrier = 0.52 * dAll[i]! + 0.48 * secondSide;
      const supp = multiSideSuppression[i]!;
      const chroma = Math.hypot(sA[i]!, sB[i]!);
      if (supp < 0.5 && chroma > 20) {
        mbd[i] = Math.min(barrier * supp, bgModel.bgPaletteDist[i]! * 0.85);
      } else if (supp < 0.5) {
        mbd[i] = barrier * 0.72;
      } else {
        mbd[i] = 0.75 * barrier + 0.25 * bgModel.bgPaletteDist[i]!;
      }
    }
  }

  if (modelAlpha && modelAlpha.length === srcW * srcH) {
    let mCount = 0;
    for (let i = 0; i < modelAlpha.length; i += 16) {
      if (modelAlpha[i]! >= 128) mCount += 1;
    }
    const mFrac = (mCount * 16) / modelAlpha.length;
    if (mFrac >= 0.008 && mFrac <= 0.55) {
      for (let y = 0; y < h; y += 1) {
        const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / h));
        for (let x = 0; x < w; x += 1) {
          const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / w));
          if (modelAlpha[sy * srcW + sx]! >= 128) mbd[y * w + x] += 10;
        }
      }
    }
  }

  let activeCount = 0;
  for (let i = 0; i < n; i += 1) {
    if (!regionOn || regionOn[i]) activeCount += 1;
  }
  if (activeCount < 16) return null;
  const activeVals = new Float64Array(activeCount);
  for (let i = 0, k = 0; i < n; i += 1) {
    if (!regionOn || regionOn[i]) activeVals[k++] = mbd[i]!;
  }
  activeVals.sort();
  const p98 = activeVals[Math.floor(activeVals.length * 0.98)]!;
  if (p98 < (regionOn ? 10 : 14)) return null;

  let focusCx = 0.5;
  let focusCy = 0.5;
  if (regionOn) {
    let sx = 0;
    let sy = 0;
    let sc = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (regionOn[y * w + x]) {
          sx += (x + 0.5) / w;
          sy += (y + 0.5) / h;
          sc += 1;
        }
      }
    }
    if (sc > 0) {
      focusCx = sx / sc;
      focusCy = sy / sc;
    }
  }

  let thresholds: number[];
  if (regionOn) {
    const otsu = otsuThreshold(activeVals);
    thresholds = [Math.max(9, otsu * 0.72), Math.max(12, otsu), Math.max(16, otsu * 1.22)];
  } else {
    const p68 = activeVals[Math.floor(activeVals.length * 0.68)]!;
    const p78 = activeVals[Math.floor(activeVals.length * 0.78)]!;
    const p86 = activeVals[Math.floor(activeVals.length * 0.86)]!;
    thresholds = [Math.max(18, p68), Math.max(22, p78), Math.max(26, p86 * 0.94)];
  }

  let peakCoreCount = 0;
  let peakRunnerUp = 0;
  const peakCenters: Array<{ cx: number; cy: number; salience: number; sharpRatio: number }> = [];
  if (!regionOn) {
    const p86 = activeVals[Math.floor(activeVals.length * 0.86)]!;
    const peakRaw = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (mbd[i]! >= Math.max(22, p86)) peakRaw[i] = 1;
    }
    const peakOpen = splitPinchedComponents(dilate(erode(peakRaw, w, h, 1), w, h, 1), sL, sA, sB, grad, w, h);
    const peakLabeled = labelComponents(peakOpen, w, h, 8);
    const minPeakArea = Math.max(12, Math.round(n * 0.002));
    for (const part of peakLabeled.components) {
      if (part.pixels < minPeakArea) continue;
      let topT = 0;
      let botT = 0;
      let leftT = 0;
      let rightT = 0;
      let sSum = 0;
      for (let y = part.box.y; y < part.box.y + part.box.height; y += 1) {
        for (let x = part.box.x; x < part.box.x + part.box.width; x += 1) {
          const i = y * w + x;
          if (peakLabeled.labels[i] !== part.id) continue;
          sSum += sharp[i]!;
          if (y === 0) topT += 1;
          if (y === h - 1) botT += 1;
          if (x === 0) leftT += 1;
          if (x === w - 1) rightT += 1;
        }
      }
      const maxSide = Math.max(topT / w, botT / w, leftT / h, rightT / h);
      if (maxSide > 0.30) continue;
      const cx = (part.box.x + part.box.width * 0.5) / w;
      const cy = (part.box.y + part.box.height * 0.5) / h;
      const sharpRatio = sSum / part.pixels / meanSharp;
      const centrality = Math.exp(-0.5 * (((cx - 0.5) / 0.30) ** 2 + ((cy - 0.5) / 0.32) ** 2));
      const focusBoost = Math.max(0.55, Math.min(2.2, sharpRatio));
      peakCenters.push({
        cx,
        cy,
        sharpRatio,
        salience: Math.pow(part.pixels / n, 0.52) * (0.25 + 0.75 * centrality) * focusBoost,
      });
    }
    peakCenters.sort((a, b) => b.salience - a.salience);
    peakCoreCount = peakCenters.length;
    if (peakCenters.length >= 2) {
      peakRunnerUp = peakCenters[1]!.salience / Math.max(1e-6, peakCenters[0]!.salience);
    }
  }

  interface EvaluatedThreshold {
    mask: Uint8Array;
    qualityScore: number;
    candidateCount: number;
    runnerUpRatio: number;
    coverage: number;
    borderContact: number;
    solidity: number;
    sharpRatio: number;
    box: { x: number; y: number; w: number; h: number };
  }

  let bestEval: EvaluatedThreshold | null = null;
  let sawAmbiguous = false;
  let maxAmbCandidates = peakCoreCount;
  let maxAmbRatio = peakRunnerUp;

  for (const thr of thresholds) {
    const raw = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (mbd[i]! >= thr && (!regionOn || regionOn[i])) raw[i] = 1;
    }
    const opened = dilate(erode(raw, w, h, 1), w, h, 1);
    for (let x = 0; x < w; x += 1) {
      if (raw[x] && opened[w + x]) opened[x] = 1;
      if (raw[(h - 1) * w + x] && opened[(h - 2) * w + x]) opened[(h - 1) * w + x] = 1;
    }
    for (let y = 0; y < h; y += 1) {
      if (raw[y * w] && opened[y * w + 1]) opened[y * w] = 1;
      if (raw[y * w + w - 1] && opened[y * w + w - 2]) opened[y * w + w - 1] = 1;
    }
    const separated = regionOn ? opened : splitPinchedComponents(opened, sL, sA, sB, grad, w, h);
    const { labels, components } = labelComponents(separated, w, h, 8);
    const minPixels = regionOn ? Math.max(12, Math.round(n * 0.0015)) : Math.max(24, Math.round(n * 0.004));

    interface ScoredCandidate {
      id: number;
      pixels: number;
      salience: number;
      sharpRatio: number;
    }

    const candidates: ScoredCandidate[] = [];
    for (const part of components) {
      if (part.pixels < minPixels || part.pixels > n * 0.84) continue;
      let sumX = 0;
      let sumY = 0;
      let sharpSum = 0;
      let edgeSum = 0;
      let perim = 0;
      let topTouch = 0;
      let botTouch = 0;
      let leftTouch = 0;
      let rightTouch = 0;
      for (let y = part.box.y; y < part.box.y + part.box.height; y += 1) {
        const row = y * w;
        for (let x = part.box.x; x < part.box.x + part.box.width; x += 1) {
          const i = row + x;
          if (labels[i] !== part.id) continue;
          sumX += x;
          sumY += y;
          sharpSum += sharp[i]!;
          if (y === 0) topTouch += 1;
          if (y === h - 1) botTouch += 1;
          if (x === 0) leftTouch += 1;
          if (x === w - 1) rightTouch += 1;
          if (
            x === 0
            || x === w - 1
            || y === 0
            || y === h - 1
            || labels[i - 1] !== part.id
            || labels[i + 1] !== part.id
            || labels[i - w] !== part.id
            || labels[i + w] !== part.id
          ) {
            perim += 1;
            edgeSum += grad[i]!;
          }
        }
      }
      const maxSideFrac = Math.max(topTouch / w, botTouch / w, leftTouch / h, rightTouch / h);
      const borderFrac = (topTouch + botTouch + leftTouch + rightTouch) / (2 * (w + h));
      const touchedSides = (topTouch > 2 ? 1 : 0) + (botTouch > 2 ? 1 : 0) + (leftTouch > 2 ? 1 : 0) + (rightTouch > 2 ? 1 : 0);
      if (!regionOn && (maxSideFrac > 0.48 || borderFrac > 0.19 || touchedSides >= 3 || (part.box.width >= w * 0.96 && leftTouch > 0 && rightTouch > 0))) {
        continue;
      }

      const cx = sumX / part.pixels / w;
      const cy = sumY / part.pixels / h;
      const dist2 = ((cx - focusCx) / 0.28) ** 2 + ((cy - focusCy) / 0.30) ** 2;
      const centrality = regionOn ? 0.55 + 0.45 * Math.exp(-0.5 * dist2) : Math.exp(-0.5 * dist2);
      const sharpRatio = sharpSum / part.pixels / meanSharp;
      const meanEdge = perim > 0 ? edgeSum / perim : 0;
      const bokehPenalty = !regionOn && p95Grad > 32 && meanEdge < 16.5 && sharpRatio < 0.85 ? 0.32 : 1.0;
      const focusFactor = Math.max(0.55, Math.min(2.1, sharpRatio)) * bokehPenalty;
      const edgeFactor = Math.max(0.4, Math.min(1.85, meanEdge / 19));
      const compactness = perim / Math.sqrt(part.pixels);
      const shapeFactor = compactness <= 7.2 ? 1 : Math.max(0.25, 7.2 / compactness);
      const areaWeight = Math.pow(Math.min(0.48, part.pixels / n), 0.56);
      const clipPenalty = 1 - Math.min(0.55, maxSideFrac * 1.2);
      const salience = areaWeight * (0.16 + 0.84 * centrality) * focusFactor * edgeFactor * shapeFactor * clipPenalty;

      candidates.push({ id: part.id, pixels: part.pixels, salience, sharpRatio });
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.salience - a.salience);
    const best = candidates[0]!;
    const second = candidates[1] ?? null;
    const runnerUpRatio = second ? second.salience / Math.max(1e-6, best.salience) : 0;
    const crowdedCount = candidates.filter(c => c.salience >= best.salience * 0.26).length;

    if (!regionOn && (runnerUpRatio >= 0.55 || crowdedCount >= 4)) {
      sawAmbiguous = true;
      maxAmbCandidates = Math.max(maxAmbCandidates, candidates.length);
      maxAmbRatio = Math.max(maxAmbRatio, runnerUpRatio);
      continue;
    }

    const core = maskOfLabel(labels, best.id);
    const coreSmooth = erode(dilate(core, w, h, 1), w, h, 1);
    const coreFilled = fillEnclosedInterior(coreSmooth, w, h);
    const expanded = regionOn
      ? coreFilled
      : expandAttachedContainer(coreFilled, sL, sA, sB, grad, multiSideSuppression, w, h);

    let count = 0;
    let centerCount = 0;
    let ring = 0;
    let touch = 0;
    let outerEdge = 0;
    let outerPerim = 0;
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        const on = expanded[i]!;
        if (on) {
          count += 1;
          if (x >= w * 0.25 && x < w * 0.75 && y >= h * 0.2 && y < h * 0.8) centerCount += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        if (x === 0 || x === w - 1 || y === 0 || y === h - 1) {
          ring += 1;
          touch += on;
        } else if (on && (!expanded[i - 1] || !expanded[i + 1] || !expanded[i - w] || !expanded[i + w])) {
          outerPerim += 1;
          outerEdge += grad[i]!;
        }
      }
    }
    const coverage = count / n;
    const borderContact = touch / Math.max(1, ring);
    const minCov = regionOn ? 0.002 : 0.01;
    if (coverage < minCov || coverage > 0.84 || (!regionOn && (borderContact > 0.20 || centerCount < n * 0.015))) {
      continue;
    }
    const compactness = outerPerim / Math.sqrt(Math.max(1, count));
    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    const fillRatio = count / Math.max(1, boxW * boxH);
    const meanOuterEdge = outerPerim > 0 ? outerEdge / outerPerim : 0;
    const solidity = computeConvexSolidity(expanded, w, h, count);

    if (
      !regionOn
      && (compactness > 9.4 || fillRatio < 0.38 || solidity < 0.65 || (p95Grad > 32 && meanOuterEdge < 16.0 && best.sharpRatio < 0.85))
    ) {
      if (peakCoreCount >= 2 || candidates.length >= 2) {
        sawAmbiguous = true;
        maxAmbCandidates = Math.max(maxAmbCandidates, peakCoreCount, candidates.length);
        maxAmbRatio = Math.max(maxAmbRatio, peakRunnerUp, runnerUpRatio);
      }
      continue;
    }

    const qualityScore = meanOuterEdge * 1.15 + fillRatio * 18 + best.salience * 35 - compactness * 1.6 - borderContact * 40 - runnerUpRatio * 14;
    if (!bestEval || qualityScore > bestEval.qualityScore) {
      bestEval = {
        mask: expanded,
        qualityScore,
        candidateCount: candidates.length,
        runnerUpRatio,
        coverage,
        borderContact,
        solidity,
        sharpRatio: best.sharpRatio,
        box: { x: minX / w, y: minY / h, w: boxW / w, h: boxH / h },
      };
    }
  }

  if (!bestEval) {
    if (sawAmbiguous || (!regionOn && peakCoreCount >= 2 && peakRunnerUp >= 0.45)) {
      return {
        status: 'ambiguous',
        reason: 'more-than-one-product',
        candidateCount: Math.max(2, maxAmbCandidates),
        runnerUpRatio: Number(maxAmbRatio.toFixed(3)),
      };
    }
    return null;
  }

  // If tighter thresholds separated multiple competing items and the looser threshold only survived by
  // merging them into a non-convex sprawl, refuse rather than cutting out the merged pile.
  if (!regionOn && sawAmbiguous && bestEval.solidity < 0.80) {
    return {
      status: 'ambiguous',
      reason: 'more-than-one-product',
      candidateCount: Math.max(2, maxAmbCandidates),
      runnerUpRatio: Number(Math.max(maxAmbRatio, bestEval.runnerUpRatio).toFixed(3)),
    };
  }

  if (!regionOn && peakCenters.length >= 2) {
    const bx0 = bestEval.box.x - 0.04;
    const bx1 = bestEval.box.x + bestEval.box.w + 0.04;
    const by0 = bestEval.box.y - 0.04;
    const by1 = bestEval.box.y + bestEval.box.h + 0.04;
    const insidePeak = peakCenters.find(p => p.cx >= bx0 && p.cx <= bx1 && p.cy >= by0 && p.cy <= by1);
    const outsidePeaks = peakCenters.filter(p => p.cx < bx0 || p.cx > bx1 || p.cy < by0 || p.cy > by1);
    const refSal = insidePeak ? insidePeak.salience : peakCenters[0]!.salience;
    if (
      (outsidePeaks.length >= 1 && outsidePeaks[0]!.salience >= refSal * 0.56)
      || outsidePeaks.filter(p => p.salience >= refSal * 0.25).length >= 3
      || outsidePeaks.some(p => p.sharpRatio > 1.35 && p.sharpRatio > bestEval.sharpRatio * 1.8 && p.salience >= refSal * 0.28)
    ) {
      return {
        status: 'ambiguous',
        reason: 'more-than-one-product',
        candidateCount: outsidePeaks.length + 1,
        runnerUpRatio: Number((outsidePeaks[0]!.salience / Math.max(1e-6, refSal)).toFixed(3)),
      };
    }
  }

  const coarseAlpha = maskTo255(bestEval.mask);
  const refined = refineSubjectCutout({ width: srcW, height: srcH, rgba }, coarseAlpha, { width: w, height: h });
  return {
    status: 'cutout',
    guidedByRegion: regionOn !== null,
    alpha: refined,
    width: srcW,
    height: srcH,
    coverage: bestEval.coverage,
    borderContact: bestEval.borderContact,
    candidateCount: bestEval.candidateCount,
    runnerUpRatio: Number(bestEval.runnerUpRatio.toFixed(3)),
  };
}
