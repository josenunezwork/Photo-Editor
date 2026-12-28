import { linearLuma709 } from '@/lib/color/color';
import { solveLinearSystem } from '@/lib/linearSystem';
import type { HandLightFrom } from './contract';
import { LINEAR, shrunk } from './patch';
import { gauss } from './shadowRim';
import type { HandRect } from './shape';
import { eyeColor, type HandPhoto, type HandPoint } from './snapPath';

/**
 * Reads whether a thing standing along `foot` already has a cast shadow on the ground, how strong it is, where the
 * light comes from, and the smooth ground + shadow fields on a local grid. Uses the same log-linear ground-surface
 * model (cubic polynomial plus horizontal bands, and nearer room fallback) as `groundAndShade.ts`, without touching it:
 * smooth vignettes and horizontal wall/plank seams are absorbed into the surface, while uneven patterns, dark soles and
 * other things' shadows are rejected.
 */

const CELLS = 160;
const ROOMS = [1.5, 0.95, 0.65] as const;
const DEGREE3 = 10, HEIGHTS = 10, TERMS = DEGREE3 + 2 * HEIGHTS, NEAR = DEGREE3 + 4;
const ROUNDS = 4, STEPS = 6;
/** Local roughness stays strict (rejects wood grain/marble patterns); slow global curvature allows studio vignettes. */
const EVEN_HALF = 0.032, EVEN_MOST = 0.082, EVEN_WIDE = 2.6, OFF_HALF = 0.068, OFF_MOST = 0.145;
const LEAST_GROUND = 0.42;
/** How dark (in natural-log linear luma) a cell must be to start or continue a shadow, and how neutral its tint. */
const DARK = 0.04, DARK_TIMES = 3.2, FAINT = 0.015, FAINT_TIMES = 1.6;
const DARKER_AGAIN = 0.12, CORE = 0.1, FAINT_REACH = 0.09;
const TINT = 0.78, TINT_FREE = 0.07;
const OTHER = 0.28, THEIR_FOOT = 3, THEIR_STEP = 0.012, NO_SHADE = 2.35;
/** Minimum shadow signal to declare "already has a shadow" (faint shadows pass; noise & traps do not). */
const MIN_PEAK_STOPS = 0.095, MIN_SNR = 4.2, MIN_AREA = 0.04, MIN_REACH = 0.09, MAX_SHADE_RATIO = 2.8;
/** How far from the foot's ends a real shadow must have ground samples beyond a 2-cell fringe (rejects dark soles). */
const MIN_FAR_SHARE = 0.25;
/** How steeply a floor shadow may climb beside the foot ends (`castShadow.ts` `STEEPEST`). */
const FLOOR_CLIMB = 0.85;
/** Flood tolerances to build the thing silhouette from the ROI border, matching `placesFoot.ts`. */
const FLOOD_NEXT = [0.045, 0.03, 0.02, 0.014, 0.01, 0.007, 0.005] as const;
const FLOOD_AWAY = 0.22;

type Planes = [Float32Array, Float32Array, Float32Array];

export interface FootShadowGrid {
  readonly roi: HandRect;
  readonly w: number;
  readonly h: number;
  readonly kx: number;
  readonly ky: number;
  readonly foot: readonly HandPoint[];
  readonly footAt: Float32Array;
  readonly footLeft: number;
  readonly footRight: number;
  readonly footWidth: number;
  /** Row in the grid where the floor begins (below any wall/table horizon). */
  readonly floorTop: number;
  /** Unshadowed linear ground RGB on the grid (`0..1`). */
  readonly groundRgb: Planes;
  /** Shadow depth in stops (`>= 0`) on the grid, 0 outside this thing's connected shadow. */
  readonly depthStops: Float32Array;
  /** Connected shade mask (`1` where this thing's shadow lies). */
  readonly shadeMask: Uint8Array;
  /** Thing body mask (`1` on thing). */
  readonly thingMask: Uint8Array;
  /** Dilated exclusion mask (`1` where ground/depth were not measured directly around the thing). */
  readonly coveredMask: Uint8Array;
  /** Estimated ground noise floor in stops. */
  readonly noiseStops: number;
}

export interface FootShadowReading {
  readonly hasShadow: boolean;
  readonly strength: number;
  readonly area: number;
  readonly lightFrom: HandLightFrom | null;
  readonly grid: FootShadowGrid | null;
  readonly why: string;
}

const planes = (n: number): Planes => [new Float32Array(n), new Float32Array(n), new Float32Array(n)];

/** Exact Euclidean disk dilation/erosion (`want = 1` dilates, `want = 0` erodes) on the small `<= 160px` grid; local because `edges/structure` keeps `src/lib/hand` below `src/lib/marketplace/morphology.ts`. */
function morph(mask: Uint8Array, w: number, h: number, r: number, want: 0 | 1): Uint8Array {
  if (r <= 0) return mask.slice();
  const ri = Math.floor(r), r2 = r * r;
  const spans: [number, number][] = [];
  for (let dy = -ri; dy <= ri; dy += 1) spans.push([dy, Math.floor(Math.sqrt(r2 - dy * dy))]);
  const out = new Uint8Array(w * h).fill(1 - want);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (mask[y * w + x] !== want) continue;
    for (const [dy, dxMax] of spans) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      const row = ny * w, x0 = Math.max(0, x - dxMax), x1 = Math.min(w - 1, x + dxMax);
      for (let nx = x0; nx <= x1; nx += 1) out[row + nx] = want;
    }
  }
  return out;
}
const dilate = (mask: Uint8Array, w: number, h: number, r: number): Uint8Array => morph(mask, w, h, r, 1);
const erode = (mask: Uint8Array, w: number, h: number, r: number): Uint8Array => morph(mask, w, h, r, 0);

function quantile(values: number[], share: number): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor(values.length * share))]!;
}

/** Two passes of weighted box-mean over `2r + 1` cells each way. */
function evened(plane: Float32Array, weight: Float32Array, w: number, h: number, r: number): Float32Array {
  let sum = plane.map((v, i) => v * weight[i]!), count = weight.slice();
  const pass = (from: Float32Array, step: number, length: number, lines: number, next: number) => {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line += 1) {
      let run = 0;
      for (let k = 0; k < Math.min(length, r); k += 1) run += from[line * next + k * step]!;
      for (let k = 0; k < length; k += 1) {
        if (k + r < length) run += from[line * next + (k + r) * step]!;
        if (k - r - 1 >= 0) run -= from[line * next + (k - r - 1) * step]!;
        to[line * next + k * step] = run;
      }
    }
    return to;
  };
  for (let twice = 0; twice < 2; twice += 1) {
    sum = pass(pass(sum, 1, w, h, w), w, h, w, 1);
    count = pass(pass(count, 1, w, h, w), w, h, w, 1);
  }
  return sum.map((v, i) => (count[i]! > 1e-3 ? v / count[i]! : plane[i]!));
}

/** Smooth cubic polynomial + horizontal level/leaning bands through weighted cells (`groundAndShade.ts` model). */
function surfaceThrough(from: Planes, weight: Float32Array, w: number, h: number): Planes | null {
  const A = new Float64Array(TERMS * TERMS);
  const B = [0, 1, 2].map(() => new Float64Array(TERMS));
  const t = new Float64Array(NEAR);
  const term = Uint8Array.from({ length: NEAR }, (_, k) => k);
  const terms = (i: number) => {
    const x = ((i % w) / w) * 2 - 1, y = (Math.floor(i / w) / h) * 2 - 1;
    t[0] = 1; t[1] = x; t[2] = y; t[3] = x * x; t[4] = x * y; t[5] = y * y;
    t[6] = x * x * x; t[7] = x * x * y; t[8] = x * y * y; t[9] = y * y * y;
    const height = ((y + 1) / 2) * (HEIGHTS - 1), low = Math.min(HEIGHTS - 2, Math.floor(height)), up = height - low, first = DEGREE3 + low;
    t[10] = 1 - up; t[11] = up; t[12] = (1 - up) * x; t[13] = up * x;
    term[10] = first; term[11] = first + 1; term[12] = first + HEIGHTS; term[13] = first + HEIGHTS + 1;
  };
  let all = 0;
  for (let i = 0; i < weight.length; i += 1) if (weight[i]! > 0) {
    terms(i); all += weight[i]!;
    for (let r = 0; r < NEAR; r += 1) {
      const part = t[r]! * weight[i]!, row = term[r]! * TERMS;
      for (let c = 0; c < NEAR; c += 1) A[row + term[c]!]! += part * t[c]!;
      for (let c = 0; c < 3; c += 1) B[c]![term[r]!]! += part * from[c]![i]!;
    }
  }
  if (all < 20) return null;
  for (let r = 1; r < TERMS; r += 1) A[r * TERMS + r]! += all * (r < 3 ? 1e-5 : r < 6 ? 1e-4 : r < DEGREE3 + HEIGHTS ? 1e-3 : 4e-3);
  const solved = B.map((b) => solveLinearSystem(A, b, TERMS));
  if (solved.some((s) => !s)) return null;
  const out = planes(weight.length);
  for (let i = 0; i < weight.length; i += 1) {
    terms(i);
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (let r = 0; r < NEAR; r += 1) sum += t[r]! * solved[c]![term[r]!]!;
      out[c]![i] = sum;
    }
  }
  return out;
}

/** Smoothly carries known values across unknown holes (coarse-to-fine pyramid + relaxation). */
export function carriedOn(plane: Float32Array, weight: Float32Array, w: number, h: number): Float32Array {
  if (w <= 2 && h <= 2) {
    let sum = 0, all = 0;
    for (let i = 0; i < plane.length; i += 1) { sum += plane[i]! * weight[i]!; all += weight[i]!; }
    return new Float32Array(plane.length).fill(all > 0 ? sum / all : 0);
  }
  const cw = (w + 1) >> 1, ch = (h + 1) >> 1, coarse = new Float32Array(cw * ch), known = new Float32Array(cw * ch);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x, to = (y >> 1) * cw + (x >> 1);
    coarse[to]! += plane[i]! * weight[i]!; known[to]! += weight[i]!;
  }
  for (let i = 0; i < coarse.length; i += 1) { if (known[i]! > 0) coarse[i]! /= known[i]!; known[i] = Math.min(1, known[i]!); }
  const below = carriedOn(coarse, known, cw, ch);
  let from = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x, share = weight[i]!;
    if (share >= 1) { from[i] = plane[i]!; continue; }
    const fx = Math.min(cw - 1, Math.max(0, (x + 0.5) * cw / w - 0.5)), fy = Math.min(ch - 1, Math.max(0, (y + 0.5) * ch / h - 0.5));
    const x0 = Math.min(cw - 1, fx | 0), y0 = Math.min(ch - 1, fy | 0), x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1);
    const s = fx - x0, tt = fy - y0;
    const up = (below[y0 * cw + x0]! * (1 - s) + below[y0 * cw + x1]! * s) * (1 - tt) + (below[y1 * cw + x0]! * (1 - s) + below[y1 * cw + x1]! * s) * tt;
    from[i] = plane[i]! * share + up * (1 - share);
  }
  for (let round = 0; round < 6; round += 1) {
    const last = from;
    from = last.map((v, i) => {
      if (weight[i]! >= 1) return v;
      const x = i % w, y = (i - x) / w;
      const mean = (last[x > 0 ? i - 1 : i]! + last[x + 1 < w ? i + 1 : i]! + last[y > 0 ? i - w : i]! + last[y + 1 < h ? i + w : i]!) / 4;
      return plane[i]! * weight[i]! + mean * (1 - weight[i]!);
    });
  }
  return from;
}

/** Finds the thing's body mask in the local ROI above/at `footAt` by border-seeded background flooding. */
function findThingMask(small: { width: number; height: number; data: Uint8ClampedArray }, footAt: Float32Array, footLeft: number, footRight: number): Uint8Array {
  const { width: w, height: h } = small, n = w * h;
  const eye = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) eyeColor(small, (i % w) + 0.5, ((i / w) | 0) + 0.5, eye, i * 3);
  const apart = (a: number, b: number) => Math.hypot(eye[a * 3]! - eye[b * 3]!, eye[a * 3 + 1]! - eye[b * 3 + 1]!, eye[a * 3 + 2]! - eye[b * 3 + 2]!);
  // A soft shadow on the ground is darker than the border with nearly the same chroma and smooth transitions: let the
  // background flood walk through the shadow right up to the thing's true rim (never across a sharp edge like a dark sole).
  const isShadowGround = (next: number, cur: number, orig: number, stepTol: number): boolean => {
    if (apart(next, cur) >= stepTol * 1.35) return false;
    const dL = eye[next * 3]! - eye[orig * 3]!;
    if (dL > 0.02 || dL < -0.45) return false;
    return Math.hypot(eye[next * 3 + 1]! - eye[orig * 3 + 1]!, eye[next * 3 + 2]! - eye[orig * 3 + 2]!) < 0.045;
  };
  const footW = Math.max(4, footRight - footLeft);
  const midX = Math.round((footLeft + footRight) / 2);
  const midY = Math.round(footAt[Math.min(w - 1, Math.max(0, midX))]!);
  const probeY = Math.max(2, midY - Math.max(3, Math.round(footW * 0.25)));
  const probeIdx = probeY * w + Math.min(w - 1, Math.max(0, midX));

  let bestMask: Uint8Array | null = null;
  let bestScore = -1;
  for (const stepTol of FLOOD_NEXT) {
    const bg = new Uint8Array(n), from = new Int32Array(n), stack: number[] = [];
    const seed = (i: number) => { if (!bg[i]) { bg[i] = 1; from[i] = i; stack.push(i); } };
    for (let x = 0; x < w; x += 1) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y += 1) { seed(y * w); seed(y * w + w - 1); }
    for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
      const x = i % w, y = (i - x) / w;
      for (const next of [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, y > 0 ? i - w : -1, y + 1 < h ? i + w : -1]) {
        if (next >= 0 && !bg[next] && ((apart(next, i) < stepTol && apart(next, from[i]!) < FLOOD_AWAY) || isShadowGround(next, i, from[i]!, stepTol))) {
          bg[next] = 1; from[next] = from[i]!; stack.push(next);
        }
      }
    }
    const thing = new Uint8Array(n);
    const grow: number[] = [];
    for (let x = Math.max(0, Math.floor(footLeft + footW * 0.1)); x <= Math.min(w - 1, Math.ceil(footRight - footW * 0.1)); x += 1) {
      const fy = footAt[x]!;
      if (fy < 2) continue;
      for (const dy of [2, Math.max(4, Math.round(footW * 0.12)), Math.max(6, Math.round(footW * 0.25))]) {
        const py = Math.max(0, Math.round(fy - dy));
        const idx = py * w + x;
        if (!bg[idx] && !thing[idx]) { thing[idx] = 1; grow.push(idx); }
      }
    }
    if (!thing[probeIdx] && !bg[probeIdx]) { thing[probeIdx] = 1; grow.push(probeIdx); }
    let count = 0, belowLeak = 0;
    for (let i = grow.pop(); i !== undefined; i = grow.pop()) {
      count += 1;
      const x = i % w, y = (i - x) / w;
      if (footAt[x]! >= 0 && y > footAt[x]! + Math.max(2, footW * 0.06)) belowLeak += 1;
      for (const next of [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, y > 0 ? i - w : -1, y + 1 < h ? i + w : -1]) {
        if (next >= 0 && !bg[next] && !thing[next]) { thing[next] = 1; grow.push(next); }
      }
    }
    const share = count / n;
    if (share < 0.015 || share > 0.65) continue;
    const leakRatio = belowLeak / Math.max(1, count);
    const score = (1 - leakRatio * 2.5) * Math.min(1, count / (footW * footW * 0.4));
    if (score > bestScore && leakRatio < 0.25) { bestScore = score; bestMask = thing; }
  }
  if (!bestMask) {
    bestMask = new Uint8Array(n);
    const topY = Math.max(0, Math.round(midY - footW * 1.1));
    for (let x = Math.max(0, Math.floor(footLeft)); x <= Math.min(w - 1, Math.ceil(footRight)); x += 1) {
      const fy = footAt[x]!;
      if (fy < 0) continue;
      for (let y = topY; y <= Math.min(h - 1, Math.round(fy)); y += 1) bestMask[y * w + x] = 1;
    }
  }
  const maxBelow = Math.max(2, Math.round(footW * 0.04));
  for (let x = 0; x < w; x += 1) {
    const fy = footAt[x]!;
    if (fy >= 0) {
      const limit = Math.min(h - 1, Math.round(fy + maxBelow));
      for (let y = limit + 1; y < h; y += 1) bestMask[y * w + x] = 0;
    }
  }
  return bestMask;
}

/**
 * Finds the row where a wall, baseboard or table back edge meets the floor behind the thing, by looking for a sharp
 * horizontal step across the outer columns on both sides of the thing. Returns `defaultTop` when none lies below it.
 */
function findFloorTop(
  small: { width: number; height: number; data: Uint8ClampedArray },
  covered: Uint8Array,
  footLeft: number,
  footRight: number,
  minFootY: number,
  defaultTop: number,
): number {
  const { width: w, height: h } = small;
  const maxY = Math.min(h - 4, Math.floor(minFootY - 2));
  if (maxY <= defaultTop + 4) return defaultTop;
  const leftEnd = Math.max(0, Math.floor(footLeft - 3));
  const rightStart = Math.min(w, Math.ceil(footRight + 3));
  const rowColor = (y: number, x0: number, x1: number): [number, number, number] | null => {
    const rs: number[] = [], gs: number[] = [], bs: number[] = [];
    const c = new Float32Array(3);
    for (let x = x0; x < x1; x += 1) {
      if (covered[y * w + x]) continue;
      eyeColor(small, x + 0.5, y + 0.5, c, 0);
      rs.push(c[0]!); gs.push(c[1]!); bs.push(c[2]!);
    }
    return rs.length >= 4 ? [quantile(rs, 0.5), quantile(gs, 0.5), quantile(bs, 0.5)] : null;
  };
  let horizon = defaultTop;
  const stepDist = (a: [number, number, number] | null, b: [number, number, number] | null) =>
    a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) : 0;
  for (let y = Math.max(3, defaultTop); y <= maxY - 2; y += 1) {
    const lJump = stepDist(rowColor(y - 3, 0, leftEnd), rowColor(y + 3, 0, leftEnd));
    const rJump = stepDist(rowColor(y - 3, rightStart, w), rowColor(y + 3, rightStart, w));
    const hasLeft = leftEnd >= 8, hasRight = w - rightStart >= 8;
    const bothStep = hasLeft && hasRight && lJump > 0.055 && rJump > 0.055;
    const oneSideStrong = (!hasLeft || !hasRight) && Math.max(lJump, rJump) > 0.09;
    if (bothStep || oneSideStrong) horizon = y + 3;
  }
  return Math.min(maxY, Math.max(defaultTop, horizon));
}

/** Estimates light direction from the shaded side of the thing itself when no ground shadow tells it. */
function lightFromThingShading(small: { width: number; height: number; data: Uint8ClampedArray }, thingMask: Uint8Array): HandLightFrom | null {
  const { width: w, height: h } = small;
  let minX = w, maxX = -1, minY = h, maxY = -1;
  for (let i = 0; i < thingMask.length; i += 1) if (thingMask[i]) {
    const x = i % w, y = (i - x) / w;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const tw = maxX - minX + 1, th = maxY - minY + 1;
  if (tw < 10 || th < 10) return null;
  const inner = erode(thingMask, w, h, Math.max(1, Math.min(4, Math.round(tw * 0.05))));
  const midX = (minX + maxX) / 2;
  const y0 = Math.round(minY + th * 0.18), y1 = Math.round(minY + th * 0.84);
  const leftL: number[] = [], leftA: number[] = [], leftB: number[] = [];
  const rightL: number[] = [], rightA: number[] = [], rightB: number[] = [];
  const c = new Float32Array(3);
  for (let y = y0; y <= y1; y += 1) for (let x = minX; x <= maxX; x += 1) {
    if (!inner[y * w + x]) continue;
    const dx = x - midX;
    if (Math.abs(dx) < tw * 0.08) continue;
    eyeColor(small, x + 0.5, y + 0.5, c, 0);
    if (dx < 0) { leftL.push(c[0]!); leftA.push(c[1]!); leftB.push(c[2]!); }
    else { rightL.push(c[0]!); rightA.push(c[1]!); rightB.push(c[2]!); }
  }
  if (leftL.length < 25 || rightL.length < 25) return null;
  const lL = quantile(leftL, 0.5), rL = quantile(rightL, 0.5);
  const lA = quantile(leftA, 0.5), rA = quantile(rightA, 0.5);
  const lB = quantile(leftB, 0.5), rB = quantile(rightB, 0.5);
  if (Math.hypot(lA - rA, lB - rB) > 0.075) return null;
  const diff = lL - rL;
  if (diff > 0.055) return 'left';
  if (diff < -0.055) return 'right';
  return null;
}

/** Estimates light direction from the shadow's throw relative to the foot, falling back to object shading if nearly symmetric. */
function lightFromShadowMap(
  depthStops: Float32Array,
  w: number,
  h: number,
  footLeft: number,
  footRight: number,
  footMidY: number,
  shadingLight: HandLightFrom | null,
): HandLightFrom {
  const midX = (footLeft + footRight) / 2, footW = Math.max(4, footRight - footLeft);
  let sumW = 0, sumX = 0, sumY = 0, leftW = 0, rightW = 0, outLeft = 0, outRight = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const d = depthStops[y * w + x]!;
    if (d <= 0.02) continue;
    sumW += d; sumX += x * d; sumY += y * d;
    if (x < midX) leftW += d; else rightW += d;
    if (x < footLeft) outLeft += d * (footLeft - x);
    else if (x > footRight) outRight += d * (x - footRight);
  }
  if (sumW <= 0) return shadingLight ?? 'above';
  const asym = (rightW - leftW) / sumW;
  const cx = sumX / sumW, cy = sumY / sumW;
  const dx = (cx - midX) / footW, dy = (cy - footMidY) / footW;
  const outTotal = outLeft + outRight;
  const outAsym = outTotal > 0 ? (outRight - outLeft) / outTotal : 0;
  // A cast shadow that throws far past one end of the foot decides the light side even when a slanted base has a deeper
  // contact crease under the opposite front corner; otherwise overall asymmetry or the thing's own shading decides.
  if (outTotal > sumW * 0.5 && outAsym > 0.45 && shadingLight !== 'right') return 'left';
  if (outTotal > sumW * 0.5 && outAsym < -0.45 && shadingLight !== 'left') return 'right';
  if (asym > 0.25 || dx > 0.16) return 'left';
  if (asym < -0.25 || dx < -0.16) return 'right';
  if (shadingLight) return shadingLight;
  if (asym > 0.16 || (outTotal > sumW * 0.5 && outAsym > 0.35)) return 'left';
  if (asym < -0.16 || (outTotal > sumW * 0.5 && outAsym < -0.35)) return 'right';
  if (dy > 0.24) return 'behind';
  return 'above';
}

interface ShrunkBase {
  readonly rect: HandRect;
  readonly photo: HandPhoto;
  readonly kx: number;
  readonly ky: number;
}

function roiForRoom(photo: { readonly width: number; readonly height: number }, minX: number, maxX: number, minY: number, maxY: number, roomShare: number): HandRect {
  const wide = maxX - minX;
  const x0 = Math.max(0, Math.floor(minX - wide * roomShare));
  const x1 = Math.min(photo.width, Math.ceil(maxX + wide * roomShare));
  const y0 = Math.max(0, Math.floor(minY - wide * Math.min(1.35, roomShare)));
  const y1 = Math.min(photo.height, Math.ceil(maxY + wide * Math.min(1.0, roomShare * 0.85)));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function readAtRoom(photo: HandPhoto, sorted: readonly HandPoint[], roomShare: number, base: ShrunkBase | null): FootShadowReading {
  const none = (why: string, lightFrom: HandLightFrom | null = null): FootShadowReading =>
    ({ hasShadow: false, strength: 0, area: 0, lightFrom, grid: null, why });
  const xs = sorted.map((p) => p.x), ys = sorted.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);

  const roi = roiForRoom(photo, minX, maxX, minY, maxY, roomShare);
  if (roi.w < 16 || roi.h < 16) return none('tiny roi');

  let small: { width: number; height: number; data: Uint8ClampedArray };
  if (base) {
    const bx0 = Math.max(0, Math.floor((roi.x - base.rect.x) / base.kx));
    const by0 = Math.max(0, Math.floor((roi.y - base.rect.y) / base.ky));
    const bx1 = Math.min(base.photo.width, Math.ceil((roi.x + roi.w - base.rect.x) / base.kx));
    const by1 = Math.min(base.photo.height, Math.ceil((roi.y + roi.h - base.rect.y) / base.ky));
    const sub: HandRect = { x: bx0, y: by0, w: Math.max(1, bx1 - bx0), h: Math.max(1, by1 - by0) };
    small = shrunk(base.photo, sub, Math.max(1, Math.max(sub.w, sub.h) / CELLS));
  } else {
    small = shrunk(photo, roi, Math.max(1, Math.max(roi.w, roi.h) / CELLS));
  }
  const { width: w, height: h } = small, n = w * h;
  const kx = roi.w / w, ky = roi.h / h;

  const foot = sorted.map((p) => ({ x: (p.x - roi.x) / kx, y: (p.y - roi.y) / ky }));
  const footAt = new Float32Array(w).fill(-1);
  for (let i = 0; i + 1 < foot.length; i += 1) {
    const p = foot[i]!, q = foot[i + 1]!, [l, r] = p.x <= q.x ? [p, q] : [q, p];
    for (let x = Math.max(0, Math.floor(l.x)); x <= Math.min(w - 1, Math.ceil(r.x)); x += 1) {
      const y = l.y + (r.x === l.x ? 0 : (r.y - l.y) * Math.min(1, Math.max(0, (x + 0.5 - l.x) / (r.x - l.x))));
      footAt[x] = Math.max(footAt[x]!, y);
    }
  }
  const footLeft = Math.max(0, Math.min(...foot.map((p) => p.x)));
  const footRight = Math.min(w - 1, Math.max(...foot.map((p) => p.x)));
  const footWidth = Math.max(4, footRight - footLeft);
  const footMinY = Math.min(...foot.map((p) => p.y));
  const footMidY = foot.reduce((s, p) => s + p.y, 0) / foot.length;
  const footBottom = Math.max(...foot.map((p) => p.y));
  const footEndLeftY = foot[0]!.y, footEndRightY = foot.at(-1)!.y;

  const thingMask = findThingMask(small, footAt, footLeft, footRight);
  const shadingLight = lightFromThingShading(small, thingMask);
  // Radius 2 keeps object rim pixels out of the ground fit without eating narrow kept shadows on white;
  // `strengthenShadow` carries depth smoothly back across `coveredMask`.
  const coveredFull = dilate(thingMask, w, h, 2);

  // A floor shadow lies at/below the foot line inside the foot's span and climbs no steeper than FLOOR_CLIMB beside its ends.
  const inFloorCone = (x: number, y: number): boolean => {
    if (x >= footLeft && x <= footRight) {
      const fy = footAt[Math.min(w - 1, Math.max(0, Math.round(x)))]!;
      return fy < 0 || y >= fy - 2;
    }
    const [out, up] = x > footRight ? [x - footRight, footEndRightY - y] : [footLeft - x, footEndLeftY - y];
    return up <= out * FLOOR_CLIMB + Math.max(3, footWidth * 0.18);
  };

  // Restrict the ground surface fit to the floor strip below any wall/table horizon behind the thing.
  const defaultFloorTop = Math.max(0, Math.round(footMinY - footWidth * 0.5));
  const floorTop = findFloorTop(small, coveredFull, footLeft, footRight, footMinY, defaultFloorTop);
  const fh = h - floorTop;
  if (fh < 12) return none('no floor room', shadingLight);
  const fn = w * fh;

  const light = planes(fn);
  const free = new Float32Array(fn);
  for (let fy = 0; fy < fh; fy += 1) {
    const y = fy + floorTop;
    for (let x = 0; x < w; x += 1) {
      const gi = y * w + x, fi = fy * w + x, p = gi * 4;
      for (let c = 0; c < 3; c += 1) light[c]![fi] = Math.log(Math.max(0.0008, LINEAR[small.data[p + c]!]!));
      free[fi] = coveredFull[gi] ? 0 : 1;
    }
  }

  // Foot-adjacent seed zone inside the floor cone, including the curved lower ends of round bases.
  const footSeed = new Uint8Array(fn);
  for (let x = Math.max(0, Math.floor(footLeft - 3)); x <= Math.min(w - 1, Math.ceil(footRight + 3)); x += 1) {
    const fyFoot = footAt[Math.min(w - 1, Math.max(0, x))]!;
    if (fyFoot >= 0) {
      for (let dy = -2; dy <= 3; dy += 1) {
        const fy = Math.round(fyFoot + dy) - floorTop;
        if (fy >= 0 && fy < fh) footSeed[fy * w + x] = 1;
      }
    }
  }
  const sideStart = Math.max(0, Math.round(footMinY - footWidth * 0.22) - floorTop);
  for (let fy = sideStart; fy < fh; fy += 1) for (let x = 0; x < w; x += 1) {
    if (coveredFull[(fy + floorTop) * w + x]) footSeed[fy * w + x] = 1;
  }
  const beside = dilate(footSeed, w, fh, 3);
  const close = dilate(beside, w, fh, 4);

  let shade = new Uint8Array(fn);
  let theirShade: number[] = [];
  let weight = free.slice();
  let fit: Planes | null = null;
  const off = planes(fn), dark = new Float32Array(fn);
  const measure = () => {
    for (let i = 0; i < fn; i += 1) {
      for (let c = 0; c < 3; c += 1) off[c]![i] = light[c]![i]! - fit![c]![i]!;
      dark[i] = linearLuma709(off[0][i]!, off[1][i]!, off[2][i]!);
    }
  };
  const unrest = () => {
    const all: number[] = [];
    for (let i = 0; i < fn; i += 1) if (weight[i]! > 0.5) all.push(Math.abs(dark[i]!));
    return Math.max(0.004, 1.48 * quantile(all, 0.5));
  };
  const around = (i: number) => {
    const x = i % w, res: number[] = [];
    if (x > 0) res.push(i - 1);
    if (x + 1 < w) res.push(i + 1);
    if (i >= w) res.push(i - w);
    if (i + w < fn) res.push(i + w);
    return res;
  };

  let loose = 0.01;
  let coreShade = new Uint8Array(fn);
  for (let round = 0; round < ROUNDS; round += 1) {
    for (let step = 0; step < STEPS; step += 1) {
      fit = surfaceThrough(light, weight, w, fh);
      if (!fit) return none('no surface fit', shadingLight);
      measure();
      loose = unrest();
      const dim = round ? 3 : 1.5;
      for (let i = 0; i < fn; i += 1) {
        const by = dark[i]! / loose;
        weight[i] = !free[i] || shade[i] ? 0 : by < -dim ? Math.exp(-((-by - dim) ** 2)) : by > 3 ? Math.exp(-((by - 3) ** 2)) : 1;
      }
    }
    loose = unrest();
    if (loose > 1.48 * EVEN_WIDE * EVEN_HALF) {
      const smoothRef = evened(dark, weight, w, fh, 2);
      const localDiffs: number[] = [];
      for (let i = 0; i < fn; i += 1) if (weight[i]! > 0.5) localDiffs.push(Math.abs(dark[i]! - smoothRef[i]!));
      const localLoose = 1.48 * quantile(localDiffs, 0.5);
      if (localLoose > EVEN_HALF * 1.4 || loose > 0.24) return none(`restless(loose=${loose.toFixed(3)},loc=${localLoose.toFixed(3)})`, shadingLight);
    }
    const calm = evened(dark, free, w, fh, 1);
    const least = Math.max(DARK, DARK_TIMES * loose);
    const faint = Math.max(FAINT, FAINT_TIMES * loose);
    const tintOf = (i: number) => Math.max(off[0][i]!, off[1][i]!, off[2][i]!) - Math.min(off[0][i]!, off[1][i]!, off[2][i]!);
    const isShade = (i: number, from: number) => {
      const x = i % w, y = ((i - x) / w) + floorTop;
      return free[i]! > 0 && inFloorCone(x, y) && calm[i]! < -from && calm[i]! > -NO_SHADE && tintOf(i) <= TINT_FREE - TINT * calm[i]!;
    };
    const next = new Uint8Array(fn), queue: number[] = [];
    for (let i = 0; i < fn; i += 1) if (beside[i] && isShade(i, least)) { next[i] = 1; queue.push(i); }
    const lightest = calm.slice(), far = new Uint8Array(fn), most = Math.min(250, Math.round(Math.max(w, fh) * FAINT_REACH));
    for (let head = 0; head < queue.length; head += 1) {
      const i = queue[head]!;
      for (const j of around(i)) {
        const dist = calm[j]! < -CORE ? 0 : far[i]! + 1;
        if (next[j] || dist > most || !isShade(j, faint) || (!beside[j] && calm[j]! < lightest[i]! - DARKER_AGAIN)) continue;
        next[j] = 1; far[j] = dist; lightest[j] = beside[j] ? calm[j]! : Math.max(lightest[i]!, calm[j]!); queue.push(j);
      }
    }
    const theirs = new Uint8Array(fn);
    for (let i = 0; i < fn; i += 1) {
      if (free[i] && !close[i] && (calm[i]! > OTHER || calm[i]! < -NO_SHADE || (tintOf(i) > OTHER && !isShade(i, 0)))) theirs[i] = 1;
    }
    theirs.set(dilate(erode(theirs, w, fh, 1), w, fh, 1 + THEIR_FOOT));
    const others: number[] = [];
    for (let i = 0; i < fn; i += 1) if (theirs[i]) others.push(i);
    const thingsCount = others.length, theirLightest = calm.slice();
    for (let head = 0; head < others.length; head += 1) {
      const i = others[head]!;
      next[i] = 0;
      for (const j of around(i)) if (!theirs[j] && free[j] && calm[j]! < -faint && calm[j]! >= theirLightest[i]! - THEIR_STEP) {
        theirs[j] = 1; theirLightest[j] = Math.max(theirLightest[i]!, calm[j]!); others.push(j);
      }
    }
    theirShade = others.slice(thingsCount);
    // Close small interior pinholes in the shadow mask so a soft reflection speck inside a shadow never pulls the ground fit down.
    const closedNext = erode(dilate(next, w, fh, 3), w, fh, 3);
    for (let i = 0; i < fn; i += 1) if (closedNext[i] && free[i] && !theirs[i] && calm[i]! < 0) next[i] = 1;
    coreShade = next;
    const wider = dilate(next, w, fh, 2 + Math.round(Math.max(w, fh) * 0.015)).map((on, i) => (theirs[i] ? 0 : on));
    weight = free.map((on, i) => (on && !wider[i] && !theirs[i] ? 1 : 0));
    shade = wider;
  }
  if (!fit) return none('no surface fit', shadingLight);

  let wideCells = 0, thingCells = 0, groundCells = 0;
  const miss: number[] = [], rough: number[] = [];
  const groundWeight = Float32Array.from(weight, (v, i) => (v > 0.5 && Math.abs(dark[i]!) <= EVEN_MOST * EVEN_WIDE ? 1 : 0));
  const around3 = evened(dark, groundWeight, w, fh, 2);
  for (let i = 0; i < fn; i += 1) {
    if (!free[i]) { thingCells += 1; continue; }
    if (shade[i]) { wideCells += 1; continue; }
    if (Math.abs(dark[i]!) > EVEN_MOST * EVEN_WIDE) continue;
    groundCells += 1;
    miss.push(Math.abs(dark[i]!));
    rough.push(Math.abs(dark[i]! - around3[i]!));
  }
  const half = quantile(miss, 0.5), most = quantile(miss, 0.9), roughHalf = quantile(rough, 0.5), roughMost = quantile(rough, 0.9);
  const freeShare = groundCells / Math.max(1, fn - thingCells - wideCells);
  const coreCells = coreShade.reduce((s, on) => s + on, 0);
  const shadeRatio = coreCells / Math.max(1, footWidth * footWidth);

  if (roughHalf > EVEN_HALF || roughMost > EVEN_MOST || half > OFF_HALF || most > OFF_MOST) {
    return none(`uneven(r=${roughHalf.toFixed(3)}/${roughMost.toFixed(3)},m=${half.toFixed(3)}/${most.toFixed(3)})`, shadingLight);
  }
  if (freeShare < LEAST_GROUND) return none(`no ground(${freeShare.toFixed(2)})`, shadingLight);
  if (shadeRatio > MAX_SHADE_RATIO) return none(`shade too large(${shadeRatio.toFixed(2)})`, shadingLight);

  let touchesLeft = 0, touchesRight = 0;
  for (let fy = 0; fy < fh; fy += 1) {
    if (coreShade[fy * w]) touchesLeft += 1;
    if (coreShade[fy * w + w - 1]) touchesRight += 1;
  }
  if (touchesLeft >= 3 && touchesRight >= 3) return none('horizontal band', shadingLight);

  const known = groundWeight.slice();
  for (const i of theirShade) if (!shade[i]) known[i] = 1;
  const floorGround = planes(fn);
  const residual = planes(fn);
  for (let c = 0; c < 3; c += 1) {
    const rest = carriedOn(evened(off[c]!, known, w, fh, 1), known, w, fh);
    for (let i = 0; i < fn; i += 1) {
      const logG = fit[c]![i]! + rest[i]!;
      floorGround[c]![i] = Math.min(1, Math.max(0, Math.exp(logG)));
      residual[c]![i] = light[c]![i]! - logG;
    }
  }
  const refinedDark = Float32Array.from({ length: fn }, (_, i) => linearLuma709(residual[0][i]!, residual[1][i]!, residual[2][i]!));
  const calmRefined = evened(refinedDark, free, w, fh, 1);

  const groundRgb = planes(n);
  const shadeMaskFull = new Uint8Array(n);
  const depthStops = new Float32Array(n);
  // Widen and softly feather the support region so the photo's own shadow fade—never a binary threshold edge—forms the soft end.
  const softMaskFloor = gauss(Float32Array.from(dilate(coreShade, w, fh, 4)), w, fh, 4.2);
  const closeToThing = dilate(coveredFull, w, h, 2);
  const depths: number[] = [];
  let farCount = 0, lowCount = 0, maxReach = 0;

  for (let y = 0; y < h; y += 1) {
    const fy = Math.max(0, y - floorTop);
    for (let x = 0; x < w; x += 1) {
      const gi = y * w + x, fi = fy * w + x;
      for (let c = 0; c < 3; c += 1) groundRgb[c]![gi] = floorGround[c]![fi]!;
      if (y < floorTop || !free[fi]) continue;
      const stop = Math.max(0, -calmRefined[fi]! / Math.LN2);
      if (coreShade[fi]) {
        shadeMaskFull[gi] = 1;
        depths.push(stop);
        if (!closeToThing[gi]) farCount += 1;
        if (y >= footMinY - Math.max(3, footWidth * 0.14)) lowCount += 1;
        const distX = x < footLeft ? footLeft - x : x > footRight ? x - footRight : 0;
        const fAt = footAt[Math.min(w - 1, Math.max(0, x))]!;
        const distY = fAt >= 0 ? Math.max(0, y - fAt) : Math.max(0, y - footBottom);
        const dist = Math.hypot(distX, distY);
        if (stop >= MIN_PEAK_STOPS * 0.5 && dist > maxReach) maxReach = dist;
      }
      depthStops[gi] = stop * softMaskFloor[fi]!;
    }
  }

  const noiseStops = Math.max(0.006, loose / Math.LN2);
  const peakStops = quantile(depths, 0.9);
  const snr = peakStops / noiseStops;
  const area = depths.length / Math.max(1, footWidth * footWidth);
  const farShare = farCount / Math.max(1, depths.length);
  const lowShare = lowCount / Math.max(1, depths.length);
  const reachRatio = maxReach / footWidth;

  const hasShadow = depths.length >= 12
    && peakStops >= MIN_PEAK_STOPS
    && snr >= MIN_SNR
    && area >= MIN_AREA
    && farShare >= MIN_FAR_SHARE
    && lowShare >= 0.12
    && reachRatio >= MIN_REACH;

  const lightFrom = hasShadow
    ? lightFromShadowMap(depthStops, w, h, footLeft, footRight, footMidY, shadingLight)
    : shadingLight;

  const grid: FootShadowGrid = {
    roi, w, h, kx, ky, foot, footAt, footLeft, footRight, footWidth, floorTop,
    groundRgb, depthStops, shadeMask: shadeMaskFull, thingMask, coveredMask: coveredFull, noiseStops,
  };

  return {
    hasShadow,
    strength: peakStops,
    area,
    lightFrom,
    grid,
    why: hasShadow
      ? `ok(peak=${peakStops.toFixed(2)}st,snr=${snr.toFixed(1)},area=${area.toFixed(2)},reach=${reachRatio.toFixed(2)},r=${roomShare},light=${lightFrom})`
      : `weak(n=${depths.length},peak=${peakStops.toFixed(2)}st,snr=${snr.toFixed(1)},area=${area.toFixed(2)},far=${farShare.toFixed(2)},reach=${reachRatio.toFixed(2)})`,
  };
}

export function readFootShadow(photo: HandPhoto, rawFoot: readonly HandPoint[]): FootShadowReading {
  if (rawFoot.length < 2) return { hasShadow: false, strength: 0, area: 0, lightFrom: null, grid: null, why: 'short foot' };
  const sorted = rawFoot[0]!.x <= rawFoot.at(-1)!.x ? [...rawFoot] : [...rawFoot].reverse();
  const xs = sorted.map((p) => p.x), ys = sorted.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  if (maxX - minX < 8) return { hasShadow: false, strength: 0, area: 0, lightFrom: null, grid: null, why: 'tiny foot' };
  // Shrink the widest ROI once for large (megapixel+) photos so fallback rooms reuse the downsampled buffer without double-shrinking small photos.
  const maxRoi = roiForRoom(photo, minX, maxX, minY, maxY, ROOMS[0]);
  const maxDim = Math.max(maxRoi.w, maxRoi.h);
  const baseK = Math.max(1, maxDim / (CELLS * 2));
  const base: ShrunkBase | null = maxDim > 1200 && maxRoi.w >= 16 && maxRoi.h >= 16
    ? (() => {
      const small = shrunk(photo, maxRoi, baseK);
      return { rect: maxRoi, photo: small, kx: maxRoi.w / small.width, ky: maxRoi.h / small.height };
    })()
    : null;
  let best: FootShadowReading | null = null;
  for (const room of ROOMS) {
    const res = readAtRoom(photo, sorted, room, base);
    if (res.hasShadow) return res;
    if (!best || (!best.lightFrom && res.lightFrom)) best = res;
  }
  return best!;
}
