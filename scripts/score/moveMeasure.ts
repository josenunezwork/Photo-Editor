/**
 * Pixel measurements for Move a Thing: compares the real composited result (over `union`) against Truth B, the clean ground,
 * and the exact masks of thing & shade at A and B.
 *
 * Each metric corresponds directly to one visible requirement:
 * - `oldPlace`, `oldScrap`, `oldSeam`: the old place looks as if nothing had stood there
 * - `grain`: the ground's grain is the same everywhere (doublings; negative = plastic blur, positive = noisy)
 * - `missing`: share of the thing's interior at B that was cut off or left behind
 * - `edge`: leftover background, handle-hole plug, or color fringe on the rim around thing B (levels)
 * - `shadeMiss`, `shadeErr`: the shadow went along with the thing and lies the way the light falls
 * - `pale`: pale wedge or white dots under/around the moved thing (levels brighter than unshaded ground)
 * - `outside`: unintended change outside both A and B (levels)
 */
import type { Box } from './moveScene';

export interface MoveFaults {
  /** Smooth tone/color mismatch in the old place A (excluding overlap with B), beyond the ground's own variation (levels). */
  readonly oldPlace: number;
  /** Worst small leftover piece or shadow tail in the old place A (levels). */
  readonly oldScrap: number;
  /** Step along the border of the old place A (levels). */
  readonly oldSeam: number;
  /** Fine texture/grain ratio in the old place A against true ground, in doublings (0 = exact match). */
  readonly grain: number;
  /** Share of the thing's interior at B (eroded 2 px) that is missing or wrong (0..1). */
  readonly missing: number;
  /** Halo, fringe, or carried-over background (incl. handle hole) just outside thing B where no shadow falls (levels). */
  readonly edge: number;
  /** Share of the true shadow darkening at B that is missing (0 = full shadow present, 1 = shadow gone). */
  readonly shadeMiss: number;
  /** Shadow mismatch around B (wrong side, hard cut, or wrong darkness, in levels). */
  readonly shadeErr: number;
  /** Pale wedge or white dots under/beside thing B: 99.85th-pct excess brightness above unshaded ground (levels). */
  readonly pale: number;
  /** Unintended change outside both A and B (levels). */
  readonly outside: number;
  /** Lifted and left on its own place: the furthest any channel of any pixel lies off the photo (levels). */
  readonly putBack: number;
  /** Step across the old outline or the border of the old shade, more than the ground has there itself (levels). */
  readonly oldStep: number;
}

/**
 * The right/wrong bar, calibrated by eye over the work-half results ordered from bad to good before the first full count:
 * - Clean move (#03): old 2.3, scr 4.7, sm 2.1, grn -0.03, mis 0.0%, edg 4.0, shM 0.11, shE 3.1, pale 4.0, out 1.6.
 * - First visibly complainable faults: ghostly shadow silhouette left at Old A (#09 old 8.9, #17 old 9.2, #08 old 9.6),
 *   visible bite/clipped cap (#00/#11 mis 2.8%), handle-hole plug or edge halo (#08 edg 15.2, #15 edg 35.7, pale 47),
 *   missing shade (#11 shM 0.53, #09 shM 0.61), bad/boxy shade (#11 shE 15.7), pale wedge/specks (#08 pale 19, #10 pale 39),
 *   corrupted surround outside A & B (#14 out 10.0, #01 out 13.0).
 */
export const MOVE_BAR: { readonly [K in keyof MoveFaults]: number } = {
  oldPlace: 8.5,
  oldScrap: 18,
  oldSeam: 8.5,
  grain: 0.8,
  missing: 0.02,
  edge: 15,
  shadeMiss: 0.45,
  shadeErr: 13,
  pale: 15,
  outside: 8,
  putBack: 2,
  oldStep: 3,
};

/** The two conditions that came with splitting the photo into ground and shadow; without them the counts compare with older ones. */
export const SPLIT_FAULTS: readonly (keyof MoveFaults)[] = ['putBack', 'oldStep'];

/** The furthest any channel of `now` lies off `before`. */
export function furthestOff(before: Uint8ClampedArray, now: Uint8ClampedArray): number {
  let most = 0;
  for (let i = 0; i < before.length; i += 1) if (i % 4 !== 3) most = Math.max(most, Math.abs(before[i]! - now[i]!));
  return most;
}

/** Steps of light across the border of `place` (1 inside), each the mean over a short piece of it, `was` taken off: 95th of 100. */
function stepAcross(place: Uint8Array, skip: Uint8Array, was: Plane, is: Plane): number {
  const { w, h } = was, near = 2, wide = 12, pieces = new Map<string, { off: number; n: number }>();
  for (let y = 6; y < h - 6; y += 1) for (let x = 6; x < w - 6; x += 1) {
    const p = y * w + x;
    if (!place[p]) continue;
    for (const [side, step] of [['l', -1], ['r', 1], ['t', -w], ['f', w]] as const) {
      if (place[p + step]) continue;
      const within = p - near * step, beyond = p + (near + 1) * step;
      if (skip[within] || skip[beyond] || !place[within] || place[beyond]) continue;
      const key = `${side}${Math.floor(y / wide)}|${Math.floor(x / wide)}`, piece = pieces.get(key) ?? { off: 0, n: 0 };
      piece.off += is.data[within]! - is.data[beyond]! - (was.data[within]! - was.data[beyond]!); piece.n += 1;
      pieces.set(key, piece);
    }
  }
  return quantile([...pieces.values()].filter(({ n }) => n >= 5).map(({ off, n }) => Math.abs(off / n)), 0.95);
}

export function moveComplaints(faults: MoveFaults, bar: { readonly [K in keyof MoveFaults]: number } = MOVE_BAR): (keyof MoveFaults)[] {
  return (Object.keys(bar) as (keyof MoveFaults)[]).filter((key) => Math.abs(faults[key]) > bar[key]);
}

interface Plane { readonly w: number; readonly h: number; readonly data: Float32Array }

function toPlanes(rgba: Uint8ClampedArray, w: number, h: number, f: number): [Plane, Plane, Plane] {
  const dw = Math.max(1, Math.floor(w / f)), dh = Math.max(1, Math.floor(h / f));
  const out: [Plane, Plane, Plane] = [
    { w: dw, h: dh, data: new Float32Array(dw * dh) },
    { w: dw, h: dh, data: new Float32Array(dw * dh) },
    { w: dw, h: dh, data: new Float32Array(dw * dh) },
  ];
  const n = f * f;
  for (let y = 0; y < dh; y += 1) for (let x = 0; x < dw; x += 1) {
    let r = 0, g = 0, b = 0;
    for (let v = 0; v < f; v += 1) for (let u = 0; u < f; u += 1) {
      const p = ((y * f + v) * w + (x * f + u)) * 4;
      r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!;
    }
    const light = (0.3 * r + 0.59 * g + 0.11 * b) / n, at = y * dw + x;
    out[0].data[at] = light;
    out[1].data[at] = 0.6 * (r / n - light);
    out[2].data[at] = 0.6 * (b / n - light);
  }
  return out;
}

function blurred({ w, h, data }: Plane, radius: number): Plane {
  let from = data;
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return { w, h, data };
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [n, m, step, row] of [[w, h, 1, w], [h, w, w, 1]] as const) {
      const to = new Float32Array(w * h);
      for (let j = 0; j < m; j += 1) {
        let sum = 0;
        const at = (i: number) => from[j * row + Math.min(n - 1, Math.max(0, i)) * step]!;
        for (let i = -r; i <= r; i += 1) sum += at(i);
        for (let i = 0; i < n; i += 1) { to[j * row + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
      }
      from = to;
    }
  }
  return { w, h, data: from };
}

function quantile(list: number[], share: number): number {
  if (!list.length) return 0;
  list.sort((a, b) => a - b);
  return list[Math.min(list.length - 1, Math.floor(share * list.length))]!;
}

/** City-block distance from `target` (0 or 1), capped at `cap`. */
function distTo(mask: Uint8Array, target: 0 | 1, w: number, h: number, cap: number): Uint8Array {
  const d = new Uint8Array(w * h);
  for (let i = 0; i < d.length; i += 1) d[i] = mask[i] === target ? 0 : cap;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    if (d[i] === 0) continue;
    let m = d[i]!;
    if (y > 0) m = Math.min(m, d[i - w]! + 1);
    if (x > 0) m = Math.min(m, d[i - 1]! + 1);
    d[i] = m;
  }
  for (let y = h - 1; y >= 0; y -= 1) for (let x = w - 1; x >= 0; x -= 1) {
    const i = y * w + x;
    if (d[i] === 0) continue;
    let m = d[i]!;
    if (y + 1 < h) m = Math.min(m, d[i + w]! + 1);
    if (x + 1 < w) m = Math.min(m, d[i + 1]! + 1);
    d[i] = m;
  }
  return d;
}

const lumaOf = (rgba: Uint8ClampedArray, p: number): number => 0.3 * rgba[p]! + 0.59 * rgba[p + 1]! + 0.11 * rgba[p + 2]!;
const rgbDist = (a: Uint8ClampedArray, pa: number, b: Uint8ClampedArray, pb: number): number => {
  const dr = a[pa]! - b[pb]!, dg = a[pa + 1]! - b[pb + 1]!, db = a[pa + 2]! - b[pb + 2]!;
  return Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
};

export interface MeasureInput {
  readonly union: Box;
  readonly ground: Uint8ClampedArray;
  readonly truthB: Uint8ClampedArray;
  readonly result: Uint8ClampedArray;
  readonly thingA: Float32Array;
  readonly shadowA: Float32Array;
  readonly thingB: Float32Array;
  readonly shadowB: Float32Array;
  readonly putBack: number;
}

export function measureMove({ putBack, union, ground, truthB, result, thingA, shadowA, thingB, shadowB }: MeasureInput): MoveFaults {
  const W = union.x1 - union.x0, H = union.y1 - union.y0, N = W * H;
  let thingAPixels = 0, thingBPixels = 0;
  for (let i = 0; i < N; i += 1) {
    if (thingA[i]! > 0.5) thingAPixels += 1;
    if (thingB[i]! > 0.5) thingBPixels += 1;
  }
  const thingScale = Math.sqrt(Math.max(1, thingBPixels));

  // ── 1. Old place (A minus B) & outside, measured at working analysis resolution f ──
  const f = Math.max(1, Math.round(Math.sqrt(Math.max(1, thingAPixels)) / 140), Math.ceil(Math.sqrt((W * H) / 1_200_000)));
  const was = toPlanes(truthB, W, H, f), is = toPlanes(result, W, H, f), { w, h } = was[0];
  const oldMask = new Uint8Array(w * h), anyMask = new Uint8Array(w * h);
  let oldCells = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const fi = (y * f + (f >> 1)) * W + (x * f + (f >> 1));
    const inA = thingA[fi]! > 0.04 || shadowA[fi]! > 0.06;
    const inB = thingB[fi]! > 0.04 || shadowB[fi]! > 0.06;
    if (inA && !inB) { oldMask[y * w + x] = 1; oldCells += 1; }
    if (inA || inB) anyMask[y * w + x] = 1;
  }
  const oldSize = Math.sqrt(Math.max(1, oldCells));
  const soft = Math.min(8, Math.max(2, oldSize / 14));
  const aSmooth = was.map((p) => blurred(p, soft)), bSmooth = is.map((p) => blurred(p, soft));
  const reach = Math.round(2.5 * soft);
  const oldOffs: number[] = [], ownVar: number[] = [], outOffs: number[] = [];
  const nearAny = distTo(anyMask, 1, w, h, 8);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const p = y * w + x;
    const off = Math.hypot(bSmooth[0]!.data[p]! - aSmooth[0]!.data[p]!, bSmooth[1]!.data[p]! - aSmooth[1]!.data[p]!, bSmooth[2]!.data[p]! - aSmooth[2]!.data[p]!);
    if (oldMask[p]) oldOffs.push(off);
    else if (nearAny[p]! >= 4) outOffs.push(off);
    if (!anyMask[p] && x >= reach && y >= reach && !anyMask[p - reach] && !anyMask[p - reach * w]) {
      ownVar.push(Math.max(Math.abs(aSmooth[0]!.data[p]! - aSmooth[0]!.data[p - reach]!), Math.abs(aSmooth[0]!.data[p]! - aSmooth[0]!.data[p - reach * w]!)));
    }
  }
  const varies = quantile(ownVar, 0.7);
  const oldPlace = Math.max(0, quantile(oldOffs, 0.95) - varies);
  const oldScrap = Math.max(0, quantile(oldOffs, 0.997) - 1.5 * varies);
  const outside = quantile(outOffs, 0.99);

  const outlineA = new Uint8Array(w * h), shadeA = new Uint8Array(w * h), standsB = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const p = y * w + x, fi = (y * f + (f >> 1)) * W + (x * f + (f >> 1));
    outlineA[p] = Number(thingA[fi]! > 0.5); shadeA[p] = Number(thingA[fi]! > 0.5 || shadowA[fi]! > 0.06); standsB[p] = Number(thingB[fi]! > 0.02 || shadowB[fi]! > 0.02);
  }
  const fine = [blurred(was[0], 1), blurred(is[0], 1)] as const, oldStep = Math.max(stepAcross(outlineA, standsB, ...fine), stepAcross(shadeA, standsB, ...fine));

  // Seam step along the border of oldOnly (excluding any edge that touches B).
  const bMaskSmall = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const fi = (y * f + (f >> 1)) * W + (x * f + (f >> 1));
    if (thingB[fi]! > 0.04 || shadowB[fi]! > 0.06) bMaskSmall[y * w + x] = 1;
  }
  const nearB = distTo(bMaskSmall, 1, w, h, 8);
  const seamCells = new Map<number, number[]>(), wide = 10;
  for (let y = 3; y < h - 3; y += 1) for (let x = 3; x < w - 3; x += 1) {
    const p = y * w + x;
    if (!oldMask[p] || nearB[p]! <= 3) continue;
    if (oldMask[p - 3] && oldMask[p + 3] && oldMask[p - 3 * w] && oldMask[p + 3 * w]) continue;
    const key = Math.floor(y / wide) * w + Math.floor(x / wide), cell = seamCells.get(key) ?? [0, 0, 0, 0, 0];
    for (let c = 0; c < 3; c += 1) cell[c] = cell[c]! + is[c]!.data[p]! - was[c]!.data[p]!;
    cell[3] = cell[3]! + (is[0]!.data[p]! - was[0]!.data[p]!) ** 2;
    cell[4] = cell[4]! + 1;
    seamCells.set(key, cell);
  }
  const steps: number[] = [];
  for (const cell of seamCells.values()) if (cell[4]! >= 8) {
    const n = cell[4]!;
    steps.push(Math.max(0, Math.hypot(cell[0]! / n, cell[1]! / n, cell[2]! / n) - Math.sqrt(cell[3]! / n) / Math.sqrt(n / 4)));
  }
  const oldSeam = quantile(steps, 0.85);

  // ── 2. Full-resolution grain in old place A (excluding overlap with B) ──
  let oldX0 = W, oldY0 = H, oldX1 = 0, oldY1 = 0, oldFullPixels = 0;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x;
    if ((thingA[i]! > 0.2 || shadowA[i]! > 0.15) && thingB[i]! < 0.02 && shadowB[i]! < 0.02) {
      oldFullPixels += 1;
      if (x < oldX0) oldX0 = x;
      if (x + 1 > oldX1) oldX1 = x + 1;
      if (y < oldY0) oldY0 = y;
      if (y + 1 > oldY1) oldY1 = y + 1;
    }
  }
  let grain = 0;
  if (oldFullPixels > 64) {
    const bw = oldX1 - oldX0, bh = oldY1 - oldY0;
    const fineT: Plane = { w: bw, h: bh, data: new Float32Array(bw * bh) };
    const fineR: Plane = { w: bw, h: bh, data: new Float32Array(bw * bh) };
    for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) {
      const p = ((oldY0 + y) * W + (oldX0 + x)) * 4, at = y * bw + x;
      fineT.data[at] = lumaOf(truthB, p);
      fineR.data[at] = lumaOf(result, p);
    }
    const smT = blurred(fineT, 1).data, smR = blurred(fineR, 1).data;
    const tile = Math.max(8, Math.round(Math.sqrt(oldFullPixels) / 12)), ratios: number[] = [];
    for (let y = 0; y + tile <= bh; y += tile) for (let x = 0; x + tile <= bw; x += tile) {
      let n = 0, sT = 0, sR = 0;
      for (let v = 0; v < tile; v += 1) for (let u = 0; u < tile; u += 1) {
        const fi = (oldY0 + y + v) * W + (oldX0 + x + u);
        if ((thingA[fi]! > 0.2 || shadowA[fi]! > 0.15) && thingB[fi]! < 0.02 && shadowB[fi]! < 0.02) {
          const p = (y + v) * bw + (x + u);
          sT += (fineT.data[p]! - smT[p]!) ** 2;
          sR += (fineR.data[p]! - smR[p]!) ** 2;
          n += 1;
        }
      }
      if (n > 0.6 * tile * tile) ratios.push(Math.log2((Math.sqrt(sR / n) + 0.7) / (Math.sqrt(sT / n) + 0.7)));
    }
    grain = quantile(ratios, 0.5);
  }

  // ── 3. Thing B completeness, edge cleanliness (incl. handle holes), shade, and pale wedge/dots under B ──
  // Work in the tight sub-box around B so full-res checks stay fast even at 24 MP.
  let bX0 = W, bY0 = H, bX1 = 0, bY1 = 0;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x;
    if (thingB[i]! > 0.02 || shadowB[i]! > 0.02) {
      if (x < bX0) bX0 = x;
      if (x + 1 > bX1) bX1 = x + 1;
      if (y < bY0) bY0 = y;
      if (y + 1 > bY1) bY1 = y + 1;
    }
  }
  const bPad = Math.max(16, Math.round(0.18 * thingScale));
  bX0 = Math.max(0, bX0 - bPad); bY0 = Math.max(0, bY0 - bPad);
  bX1 = Math.min(W, bX1 + bPad); bY1 = Math.min(H, bY1 + bPad);
  const bw = bX1 - bX0, bh = bY1 - bY0;
  const solidB = new Uint8Array(bw * bh), anyThingB = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) {
    const fi = (bY0 + y) * W + (bX0 + x);
    if (thingB[fi]! >= 0.92) solidB[y * bw + x] = 1;
    if (thingB[fi]! > 0.03) anyThingB[y * bw + x] = 1;
  }
  const erodePx = Math.max(2, Math.round(thingScale * 0.008));
  const rimReach = Math.min(48, Math.max(8, Math.round(thingScale * 0.06)));
  const insideDist = distTo(solidB, 0, bw, bh, erodePx + 2);
  const outDist = distTo(anyThingB, 1, bw, bh, rimReach + 2);

  // Best-of-3x3 error against Truth B (allows 1-px rounding on move/scale without hiding real faults).
  const minErr3x3 = (x: number, y: number): number => {
    const p = ((bY0 + y) * W + (bX0 + x)) * 4;
    let best = rgbDist(result, p, truthB, p);
    if (best < 8) return best;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      if (!dx && !dy) continue;
      const nx = bX0 + x + dx, ny = bY0 + y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const d = rgbDist(result, p, truthB, (ny * W + nx) * 4);
      if (d < best) best = d;
    }
    return best;
  };

  let interiorTotal = 0, interiorMissing = 0;
  const edgeOffs: number[] = [];
  const paleOffs: number[] = [];
  const shadeErrs: number[] = [];
  let trueDarkSum = 0, gotDarkSum = 0, shadePixels = 0;
  const step = Math.max(1, Math.round(Math.max(bw, bh) / 600));

  for (let y = 0; y < bh; y += step) for (let x = 0; x < bw; x += step) {
    const bi = y * bw + x, fi = (bY0 + y) * W + (bX0 + x), p = fi * 4;
    const tB = thingB[fi]!, sB = shadowB[fi]!;

    // Thing B interior completeness.
    if (insideDist[bi]! > erodePx) {
      interiorTotal += 1;
      const err = minErr3x3(x, y);
      // Missing if far from Truth B AND closer to clean ground (or strongly wrong color).
      if (err > 24) {
        const toGround = rgbDist(result, p, ground, p);
        if (err > 1.3 * toGround || err > 40) interiorMissing += 1;
      }
      continue;
    }

    // Outside Thing B (at least 2 px clear of its anti-aliased silhouette):
    if (tB < 0.02 && outDist[bi]! >= 2) {
      const rL = lumaOf(result, p), gL = lumaOf(ground, p), tL = lumaOf(truthB, p);
      // 1) Clean edge & handle holes (non-shadow zone close to the thing).
      if (sB < 0.05 && outDist[bi]! <= rimReach) {
        edgeOffs.push(minErr3x3(x, y));
      }
      // 2) Shadow accuracy (where true shadow exists OR in the surround where a wrong shadow could fall).
      const trueDark = Math.max(0, 1 - tL / Math.max(8, gL));
      const gotDark = Math.max(-0.5, 1 - rL / Math.max(8, gL));
      if (sB > 0.10) {
        trueDarkSum += trueDark;
        gotDarkSum += Math.min(trueDark * 1.25, Math.max(0, gotDark));
        shadePixels += 1;
      }
      if (sB > 0.03 || outDist[bi]! <= bPad) {
        shadeErrs.push(Math.abs(rL - tL));
      }
      // 3) Pale wedge / white dots under & around thing B:
      // Any pixel outside the thing should never be noticeably brighter than the unshaded ground!
      // Ignore overlap with Place A where the filled ground might naturally vary slightly in grain.
      if ((sB > 0.06 || outDist[bi]! <= Math.max(12, Math.round(thingScale * 0.12))) && thingA[fi]! <= 0.02 && shadowA[fi]! <= 0.04) {
        const maxBrightOverGround = Math.max(0, result[p]! - ground[p]!, result[p + 1]! - ground[p + 1]!, result[p + 2]! - ground[p + 2]!);
        paleOffs.push(maxBrightOverGround);
      }
    }
  }

  const missing = interiorTotal > 0 ? interiorMissing / interiorTotal : 1;
  const edge = quantile(edgeOffs, 0.985);
  const shadeMiss = shadePixels > 0 && trueDarkSum > 0.1 ? Math.max(0, 1 - gotDarkSum / trueDarkSum) : 0;
  const shadeErr = quantile(shadeErrs, 0.95);
  const pale = quantile(paleOffs, 0.9985);

  return { oldPlace, oldScrap, oldSeam, grain, missing, edge, shadeMiss, shadeErr, pale, outside, putBack, oldStep };
}
