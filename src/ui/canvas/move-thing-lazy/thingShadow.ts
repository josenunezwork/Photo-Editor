import { linearLuma709 } from '@/lib/color/color';
import { solveLinearSystem } from '@/lib/linearSystem';
import { dilate, erode } from '@/lib/marketplace/morphology';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { enlargeMask, ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import { LINEAR } from '@/ui/canvas/put-behind-lazy/inFrontEdge';
import type { CutThing, PhotoPixels } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

/** Of the small picture's pixels: furthest penumbra margin round a detected shadow, and feather width of `shadePlace`. */
export const FAINT = 8;
const PLACE_FEATHER = 3, FOUND = 3, EDGE = 2;
const LEAST = 12, MIN_LEAST = 6, CAND_RATIO = 0.895, TAIL_RATIO = 0.92, PEAK_RATIO = 0.83, TINT = 0.18;
const CHROMA_TOL = 0.048, FADE_GAIN = 0.04, HARD_STEP = 0.24, INNER_D = 3, DARKEN_TOL = 0.025;
const LIT = 0.97, TEXTURED_STEP = 0.065;

/** Where a shadow may be, over a small picture of the photo. One pixel stands for `zoom` of the photo's. */
export interface MayBeShadow { readonly mask: Uint8Array; readonly width: number; readonly height: number; readonly zoom: number }

/** A part of the photo in cells, `columns` by `rows`, each as large as a pixel of that small picture. */
export interface Cells { readonly columns: number; readonly rows: number; readonly w: number; readonly h: number }

type RgbPlanes = readonly [Float32Array, Float32Array, Float32Array];

/** Visits every in-bounds 8-neighbour of cell `i`. */
function near8(i: number, w: number, h: number, fn: (j: number) => void): void {
  const x = i % w, y = (i - x) / w;
  for (let dy = -1; dy <= 1; dy += 1) {
    const ny = y + dy;
    if (ny < 0 || ny >= h) continue;
    for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx;
      if ((dx || dy) && nx >= 0 && nx < w) fn(ny * w + nx);
    }
  }
}

/**
 * Zero-padded normalized separable box blur over `exclude[i] === 0`.
 * Out-of-bounds cells are omitted rather than clamped so large windows never over-weight crop borders;
 * `wt` reports unmasked support so callers never read fallback object pixels inside `exclude`.
 */
function normBlurField(plane: Float32Array, exclude: Uint8Array, w: number, h: number, r: number): { readonly val: Float32Array; readonly wt: Float32Array } {
  const n = w * h, num = new Float32Array(n), den = new Float32Array(n);
  for (let i = 0; i < n; i += 1) if (!exclude[i]) { num[i] = plane[i]!; den[i] = 1; }
  const pass = (src: Float32Array, horiz: boolean): Float32Array => {
    const out = new Float32Array(n), outer = horiz ? h : w, inner = horiz ? w : h, step = horiz ? 1 : w, stride = horiz ? w : 1;
    const hi0 = Math.min(inner - 1, r);
    for (let j = 0; j < outer; j += 1) {
      let sum = 0;
      const base = j * stride;
      for (let k = 0; k <= hi0; k += 1) sum += src[base + k * step]!;
      for (let i = 0; i < inner; i += 1) {
        out[base + i * step] = sum;
        const add = i + r + 1, sub = i - r;
        if (add < inner) sum += src[base + add * step]!;
        if (sub >= 0) sum -= src[base + sub * step]!;
      }
    }
    return out;
  };
  const sv = pass(pass(num, true), false), sw = pass(pass(den, true), false), val = new Float32Array(n);
  for (let i = 0; i < n; i += 1) val[i] = sw[i]! > 1e-4 ? sv[i]! / sw[i]! : plane[i]!;
  return { val, wt: sw };
}

const normBlur = (plane: Float32Array, exclude: Uint8Array, w: number, h: number, r: number): Float32Array => normBlurField(plane, exclude, w, h, r).val;

/** 75th-percentile 2nd-difference curvature at stride 8 (plus fine 2-px step) over `valid` cells: near zero on smooth gradients, high on fur, wood, concrete, sand and asphalt. */
function groundRoughness(luma: Float32Array, valid: (i: number) => boolean, w: number, h: number): number {
  const vals: number[] = [];
  const k = Math.min(8, Math.max(2, Math.floor(Math.min(w, h) / 14)));
  for (let y = k; y < h - k; y += 2) for (let x = k; x < w - k; x += 2) {
    const i = y * w + x;
    if (!valid(i)) continue;
    const cx = valid(i - k) && valid(i + k) ? Math.abs(luma[i - k]! + luma[i + k]! - 2 * luma[i]!) * 0.5 : 0;
    const cy = valid(i - k * w) && valid(i + k * w) ? Math.abs(luma[i - k * w]! + luma[i + k * w]! - 2 * luma[i]!) * 0.5 : 0;
    const f2 = Math.max(valid(i - 2) ? Math.abs(luma[i]! - luma[i - 2]!) : 0, valid(i - 2 * w) ? Math.abs(luma[i]! - luma[i - 2 * w]!) : 0) * 0.7;
    const s = Math.max(cx, cy, f2) / (luma[i]! + 0.01);
    if (s > 0) vals.push(s);
  }
  if (!vals.length) return 0;
  vals.sort((a, b) => a - b);
  return vals[Math.floor(vals.length * 0.75)]!;
}

/**
 * 2-pass IRLS quadratic illumination surface over the lit surround ring `dist in (reach, reach + ringW]`.
 * Falls back to a zero-padded local surround mean when the surround spans multiple surfaces.
 */
function surroundLight(rgb: RgbPlanes, luma: Float32Array, dist: Int16Array, w: number, h: number, reach: number, ringW: number): (x: number, y: number, c: number) => number {
  const ring: number[] = [];
  for (let i = 0; i < dist.length; i += 1) if (dist[i]! > reach && dist[i]! <= reach + ringW && luma[i]! > 0.004) ring.push(i);
  const basis = (x: number, y: number) => { const u = (x / w) * 2 - 1, v = (y / h) * 2 - 1; return [1, u, v, u * u, u * v, v * v]; };
  let coeffs: Float64Array[] | null = null;
  const evalAt = (x: number, y: number, c: number) => {
    const t = basis(x, y), k = coeffs![c]!;
    let s = 0;
    for (let i = 0; i < 6; i += 1) s += t[i]! * k[i]!;
    return Math.max(0.002, s);
  };
  if (ring.length >= 48) {
    for (let pass = 0; pass < 2; pass += 1) {
      const A = new Float64Array(36), B = [new Float64Array(6), new Float64Array(6), new Float64Array(6)] as const;
      let kept = 0;
      for (const i of ring) {
        const x = i % w, y = (i - x) / w;
        if (pass === 1) {
          const py = linearLuma709(evalAt(x, y, 0), evalAt(x, y, 1), evalAt(x, y, 2));
          if (Math.abs(luma[i]! - py) / Math.max(0.01, py) > 0.28) continue;
        }
        const t = basis(x, y);
        for (let r = 0; r < 6; r += 1) {
          for (let col = 0; col < 6; col += 1) A[r * 6 + col]! += t[r]! * t[col]!;
          for (let c = 0; c < 3; c += 1) B[c]![r]! += t[r]! * rgb[c]![i]!;
        }
        kept += 1;
      }
      if (kept < 36) { coeffs = null; break; }
      for (let r = 0; r < 6; r += 1) A[r * 6 + r]! += r ? 2e-3 : 1e-5;
      const solved = B.map((b) => solveLinearSystem(A, b, 6));
      if (solved.some((s) => !s)) { coeffs = null; break; }
      coeffs = solved as Float64Array[];
    }
    if (coeffs) {
      const errs = ring.map((i) => {
        const x = i % w, y = (i - x) / w, py = linearLuma709(evalAt(x, y, 0), evalAt(x, y, 1), evalAt(x, y, 2));
        return Math.abs(luma[i]! - py) / Math.max(0.01, py);
      }).sort((a, b) => a - b);
      if (errs[errs.length >> 1]! <= 0.1) return evalAt;
    }
  }
  const outRing = Uint8Array.from(dist, (d) => Number(d <= reach || d > reach + ringW)), win = reach + ringW;
  const mean = [0, 1, 2].map((c) => normBlur(rgb[c]!, outRing, w, h, win));
  return (x, y, c) => Math.max(0.002, mean[c]![y * w + x]!);
}

/**
 * Linear-light attached shadow components within `reach`, grown strictly outward ring-by-ring from `dist = 1`
 * so a real shadow never bridges across a bright gap into a neighbor object's shadow or background vignette.
 */
function findShadowPass(
  rgb: RgbPlanes, luma: Float32Array, dist: Int16Array, w: number, h: number, reach: number, ringW: number, maxPixels: number, candRatio: number, minPixels: number, rough: number,
): { readonly ratio: Float32Array; readonly components: number[][] } {
  const n = w * h, litAt = surroundLight(rgb, luma, dist, w, h, reach, ringW);
  // On rough grounds, tighten thresholds against the surround ring's own dark-texture 10th percentile (ignoring outlier objects < 0.55 or > 1.5).
  let effCand = candRatio, effPeak = PEAK_RATIO, effMean = 1;
  const isRough = rough > TEXTURED_STEP;
  if (isRough) {
    const ringRatios: number[] = [];
    for (let i = 0; i < n; i += 1) if (dist[i]! > reach && dist[i]! <= reach + ringW) {
      const x = i % w, y = (i - x) / w;
      const ly = linearLuma709(litAt(x, y, 0), litAt(x, y, 1), litAt(x, y, 2));
      if (ly >= 0.004) {
        const rr = luma[i]! / ly;
        if (rr >= 0.55 && rr <= 1.5) ringRatios.push(rr);
      }
    }
    ringRatios.sort((a, b) => a - b);
    const p10 = ringRatios.length >= 24 ? ringRatios[Math.floor(ringRatios.length * 0.1)]! : 0.9;
    effCand = Math.min(candRatio, Math.max(0.84, p10 + 0.04));
    effPeak = Math.min(PEAK_RATIO, Math.max(0.72, p10 - 0.04));
    effMean = Math.min(0.88, Math.max(0.84, p10 + 0.04));
  }

  const ratio = new Float32Array(n).fill(Number.NaN), byDist: number[][] = Array.from({ length: reach + 1 }, () => []);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x, d = dist[i]!;
    if (d < 1 || d > reach) continue;
    const lr = litAt(x, y, 0), lg = litAt(x, y, 1), lb = litAt(x, y, 2), litSum = lr + lg + lb, litY = linearLuma709(lr, lg, lb);
    const pr = rgb[0][i]!, pg = rgb[1][i]!, pb = rgb[2][i]!, sumP = pr + pg + pb;
    if (litY < 0.004 || litSum < 0.012 || sumP < 0.002) continue;
    // Small floor (+0.002) damps 8-bit quantization chroma jitter in dark vignette corners without relaxing mid-tone chroma.
    const drift = Math.max(
      Math.abs((pr + 0.002) / (sumP + 0.006) - (lr + 0.002) / (litSum + 0.006)),
      Math.abs((pg + 0.002) / (sumP + 0.006) - (lg + 0.002) / (litSum + 0.006)),
      Math.abs((pb + 0.002) / (sumP + 0.006) - (lb + 0.002) / (litSum + 0.006)),
    );
    const r = drift <= CHROMA_TOL ? luma[i]! / litY : Number.POSITIVE_INFINITY;
    ratio[i] = r;
    if (r <= effCand) byDist[d]!.push(i);
  }
  const reached = new Uint8Array(n), minFeed = new Float32Array(n).fill(1);
  for (const i of byDist[1]!) { reached[i] = 1; minFeed[i] = ratio[i]!; }
  for (let d = 2; d <= reach; d += 1) {
    const ring = byDist[d]!, seeds: number[] = [];
    if (!ring.length) break;
    for (const i of ring) {
      let parent = Infinity;
      near8(i, w, h, (j) => { if (reached[j] && dist[j] === d - 1 && minFeed[j]! < parent) parent = minFeed[j]!; });
      if (parent < Infinity && (d <= INNER_D || ratio[i]! >= parent - DARKEN_TOL)) {
        reached[i] = 1; minFeed[i] = Math.max(parent, ratio[i]!); seeds.push(i);
      }
    }
    for (let head = 0; head < seeds.length; head += 1) {
      const i = seeds[head]!, feed = minFeed[i]!;
      near8(i, w, h, (j) => {
        if (!reached[j] && dist[j] === d && ratio[j]! <= effCand && (d <= INNER_D || ratio[j]! >= feed - DARKEN_TOL)) {
          reached[j] = 1; minFeed[j] = Math.max(feed, ratio[j]!); seeds.push(j);
        }
      });
    }
  }
  const seen = new Int32Array(n).fill(-1), components: number[][] = [];
  for (let seed = 0; seed < n; seed += 1) {
    if (dist[seed] !== 1 || !reached[seed] || seen[seed] !== -1) continue;
    const members = [seed];
    seen[seed] = seed;
    for (let head = 0; head < members.length; head += 1) near8(members[head]!, w, h, (j) => {
      if (seen[j] === -1 && reached[j]) { seen[j] = seed; members.push(j); }
    });
    if (members.length < minPixels || members.length > maxPixels) continue;
    let darkest = Infinity, maxDist = 0, ratioSum = 0;
    const ringSum = new Float64Array(reach + 1), ringCnt = new Uint32Array(reach + 1), steps: number[] = [];
    for (const i of members) {
      const r = ratio[i]!, d = dist[i]!, x = i % w, y = (i - x) / w;
      if (d > maxDist) maxDist = d;
      if (r < darkest) darkest = r;
      ratioSum += r;
      ringSum[d]! += r; ringCnt[d]! += 1;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (seen[j] !== seed && dist[j]! > d && dist[j]! <= reach) steps.push(Number.isFinite(ratio[j]!) ? ratio[j]! - r : 1);
      }
    }
    if (darkest > effPeak || ratioSum / members.length > effMean) continue;
    let bestRing = Infinity, bestRingDist = 0;
    const rings: number[] = [];
    for (let d = 1; d <= reach; d += 1) if (ringCnt[d]! >= 3) {
      const m = ringSum[d]! / ringCnt[d]!;
      rings.push(m);
      if (m < bestRing - 0.02) { bestRing = m; bestRingDist = d; }
    }
    if ((maxDist >= 8 && bestRingDist > Math.max(5, Math.round(maxDist * 0.5))) || (rings.length >= 2 && rings[rings.length - 1]! < rings[0]! - 0.01)) continue;
    steps.sort((a, b) => a - b);
    // On rough grounds `blurR = 2` softens hard texture edges artificially, so require genuine outward fading rather than accepting any soft step.
    const fades = rings.length >= 2 && rings[rings.length - 1]! - rings[0]! >= (isRough ? 0.06 : FADE_GAIN);
    if (fades || (!isRough && steps.length >= 3 && steps[steps.length >> 1]! <= HARD_STEP)) components.push(members);
  }
  return { ratio, components };
}

/** What is darker in `source`, a small copy of the photo, than the local ground round the thing and touches it: its shadow, or something else that is dark. */
export function darkBeside(source: PhotoPixels, cut: CutThing, photoWidth: number): MayBeShadow | null {
  const { data, height, width } = source, zoom = photoWidth / width;
  const maskAt = (x: number, y: number): number => {
    const px = Math.floor((x + 0.5) * zoom) - cut.at.x, py = Math.floor((y + 0.5) * zoom) - cut.at.y;
    return px >= 0 && py >= 0 && px < cut.width && py < cut.height ? cut.mask[py * cut.width + px]! : 0;
  };
  let bx0 = width, by0 = height, bx1 = -1, by1 = -1, coreCount = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (maskAt(x, y) >= 0.5) {
    coreCount += 1; bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y);
  }
  if (coreCount < 16) return null;
  const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1, maxSide = Math.max(bw, bh), minPixels = Math.max(MIN_LEAST, Math.min(LEAST, Math.round(Math.min(bw, bh) * 0.22)));
  const tightReach = Math.max(10, Math.min(36, Math.round(maxSide * 0.26)));
  const sideReach = Math.max(tightReach, Math.min(110, Math.round(Math.max(bw * 0.88, bh * 0.4))));
  const ringW = Math.max(8, Math.min(20, Math.round(maxSide * 0.14))), pad = sideReach + ringW + 4;
  const x0 = Math.max(0, bx0 - pad), y0 = Math.max(0, by0 - pad);
  const cw = Math.min(width, bx1 + pad + 1) - x0, ch = Math.min(height, by1 + pad + 1) - y0, n = cw * ch;

  const core = new Uint8Array(n), rim = new Uint8Array(n), rawY = new Float32Array(n);
  const rawRgb: [Float32Array, Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
    const i = y * cw + x, sx = x0 + x, sy = y0 + y, si = sy * width + sx, m = maskAt(sx, sy);
    if (m >= 0.5) core[i] = 1;
    if (m > 0.08) rim[i] = 1;
    const r = LINEAR[data[si * 4]!]!, g = LINEAR[data[si * 4 + 1]!]!, b = LINEAR[data[si * 4 + 2]!]!;
    rawRgb[0][i] = r; rawRgb[1][i] = g; rawRgb[2][i] = b; rawY[i] = linearLuma709(r, g, b);
  }
  const dist = new Int16Array(n).fill(-1);
  let front: number[] = [];
  for (let i = 0; i < n; i += 1) if (rim[i]) { dist[i] = 0; front.push(i); }
  for (let d = 1; d <= sideReach + ringW && front.length; d += 1) {
    const next: number[] = [];
    for (const i of front) near8(i, cw, ch, (j) => { if (dist[j] === -1) { dist[j] = d; next.push(j); } });
    front = next;
  }
  const rough = groundRoughness(rawY, (i) => dist[i]! > tightReach && dist[i]! <= sideReach + ringW, cw, ch);
  const blurR = rough > TEXTURED_STEP ? 2 : 1;
  const sRgb: RgbPlanes = [normBlur(rawRgb[0], rim, cw, ch, blurR), normBlur(rawRgb[1], rim, cw, ch, blurR), normBlur(rawRgb[2], rim, cw, ch, blurR)];
  const sY = Float32Array.from({ length: n }, (_, i) => linearLuma709(sRgb[0][i]!, sRgb[1][i]!, sRgb[2][i]!));

  const maxShadowPixels = Math.round(coreCount * 3);
  const near = findShadowPass(sRgb, sY, dist, cw, ch, tightReach, ringW, maxShadowPixels, CAND_RATIO, minPixels, rough);
  const found = new Uint8Array(n);
  let foundCount = 0, hitsOuter = 0;
  for (const members of near.components) for (const i of members) { found[i] = 1; foundCount += 1; if (dist[i] === tightReach) hitsOuter += 1; }

  // Follow long directional cast shadows past `tightReach` up to `sideReach`, ring by ring while lightening smoothly.
  if (hitsOuter >= 3 && sideReach > tightReach) {
    const wide = findShadowPass(sRgb, sY, dist, cw, ch, sideReach, ringW, maxShadowPixels, TAIL_RATIO, minPixels, rough), allowed = new Uint8Array(n);
    for (const members of wide.components) {
      const rSum = new Float64Array(sideReach + 1), rCnt = new Uint32Array(sideReach + 1);
      for (const i of members) { rSum[dist[i]!]! += wide.ratio[i]!; rCnt[dist[i]!]! += 1; }
      const rMean = Array.from({ length: sideReach + 1 }, (_, d) => (rCnt[d]! >= 3 ? rSum[d]! / rCnt[d]! : null));
      let cutAt = sideReach + 1;
      for (let d = tightReach + 1; d <= sideReach; d += 1) {
        const prev = rMean[d - 1], here = rMean[d];
        if (prev == null || here == null || here < prev - DARKEN_TOL || here - prev > HARD_STEP) { cutAt = d; break; }
      }
      for (const i of members) if (dist[i]! > tightReach && dist[i]! < cutAt && wide.ratio[i]! >= rMean[dist[i]! - 1]! - 0.06) allowed[i] = 1;
    }
    const queue: number[] = [];
    for (let i = 0; i < n; i += 1) if (found[i]) queue.push(i);
    for (let head = 0; head < queue.length; head += 1) near8(queue[head]!, cw, ch, (j) => {
      if (!found[j] && allowed[j]) { found[j] = 1; foundCount += 1; queue.push(j); }
    });
  }
  if (!foundCount) return null;

  const touchingFound = dilate(found, cw, ch, 2);
  for (let i = 0; i < n; i += 1) if (!core[i] && rim[i] && touchingFound[i]) found[i] = 1;
  // Single penumbra margin: `shadePlace` feathers this directly without dilating a second time.
  const pen = Math.max(PLACE_FEATHER, Math.min(FAINT, Math.round(maxSide * 0.045))), gap = Math.min(10, Math.round(pen * 1.5));
  const edge = dilate(found, cw, ch, pen), nearFound = dilate(found, cw, ch, gap);
  const closed = erode(dilate(found.map((on, i) => Number(on > 0 || core[i]! > 0)), cw, ch, gap), cw, ch, gap - pen);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
    const i = y * cw + x;
    if (core[i]) continue;
    const v = found[i] ? FOUND : edge[i] || (nearFound[i] && closed[i]) ? EDGE : 0;
    if (v) mask[(y0 + y) * width + (x0 + x)] = v;
  }
  return { mask, width, height, zoom };
}

/** The mean light of each cell in red, green and blue. */
function lightOf(data: Uint8Array, { columns, h, rows, w }: Cells): Float32Array {
  const sums = new Float32Array(columns * rows * 3), pixels = new Float32Array(columns * rows), column = Int32Array.from({ length: w }, (_, x) => Math.floor((x * columns) / w));
  for (let y = 0, at = 0; y < h; y += 1) for (let x = 0, row = Math.floor((y * rows) / h) * columns; x < w; x += 1, at += 4) {
    const cell = row + column[x]!;
    pixels[cell]! += 1;
    sums[cell * 3]! += LINEAR[data[at]!]!; sums[cell * 3 + 1]! += LINEAR[data[at + 1]!]!; sums[cell * 3 + 2]! += LINEAR[data[at + 2]!]!;
  }
  return sums.map((sum, i) => sum / Math.max(1, pixels[Math.floor(i / 3)]!));
}

/** How much of each pixel the place of a shadow covers: `mask` already includes the `pen >= PLACE_FEATHER` margin, so `FOUND` stays 1.0 and only the outer margin tapers. */
export function shadePlace(mask: Uint8Array, { columns, h, rows, w }: Cells): Float32Array {
  return enlargeMask(
    ensureFeatheredAreaMask(Float32Array.from(mask, (on) => Number(on > 0)), columns, rows, { featherRadiusPx: PLACE_FEATHER }),
    columns, rows, w, h,
  );
}

/**
 * The shadow in `dark`: where the photo is the ground that was drawn there, only darker. `dark`, `thing`, `mask` and `strength`
 * are in cells. `strength` is the share of the light that is taken, and `all` tells whether `dark` was all shadow.
 */
export function shadowIn(dark: Uint8Array, thing: Uint8Array, before: Uint8Array, drawn: Uint8Array, cells: Cells): { mask: Uint8Array; strength: Float32Array; all: boolean } | null {
  const { columns, rows } = cells, n = columns * rows;
  const photo = lightOf(before, cells), ground = lightOf(drawn, cells);
  const photoY = Float32Array.from({ length: n }, (_, i) => linearLuma709(photo[i * 3]!, photo[i * 3 + 1]!, photo[i * 3 + 2]!));
  const groundY = Float32Array.from({ length: n }, (_, i) => linearLuma709(ground[i * 3]!, ground[i * 3 + 1]!, ground[i * 3 + 2]!));
  // Measure ground roughness on the untouched lit photo outside `thing` and `dark` (never on the filled `groundY`, which texture fill can over-smooth).
  const rough = groundRoughness(photoY, (i) => !thing[i] && !dark[i], columns, rows), isRough = rough > TEXTURED_STEP, smoothR = isRough ? 2 : 1;
  // Normalized convolution keeps thing pixels out of the average and extrapolates shadow darkness only where unmasked ground supports it.
  const was = normBlurField(photoY, thing, columns, rows, smoothR), lit = normBlurField(groundY, thing, columns, rows, smoothR);
  const left = Float32Array.from({ length: n }, (_, i) => (lit.val[i]! > 1e-5 ? was.val[i]! / lit.val[i]! : 1));

  let tx0 = columns, ty0 = rows, tx1 = -1, ty1 = -1;
  for (let i = 0; i < n; i += 1) if (thing[i]) {
    const x = i % columns, y = (i - x) / columns;
    tx0 = Math.min(tx0, x); tx1 = Math.max(tx1, x); ty0 = Math.min(ty0, y); ty1 = Math.max(ty1, y);
  }
  const minSide = tx1 >= tx0 ? Math.min(tx1 - tx0 + 1, ty1 - ty0 + 1) : 60;
  const maxSide = tx1 >= tx0 ? Math.max(tx1 - tx0 + 1, ty1 - ty0 + 1) : 60;
  const minPixels = Math.max(MIN_LEAST, Math.min(LEAST, Math.round(minSide * 0.22)));

  // On smooth grounds, split `FOUND` by `left < LIT` so a smooth vignette touching a real shadow cannot fuse with it;
  // on rough grounds, score whole `FOUND` components so random +/- texture-fill jitter cancels out instead of cherry-picking dark troughs.
  const seedPlane = isRough
    ? Uint8Array.from(dark, (on, i) => Number(on === FOUND && !thing[i]))
    : Uint8Array.from(dark, (on, i) => Number(on === FOUND && !thing[i] && left[i]! < LIT));
  const nearThing = dilate(thing, columns, rows, 3);
  const { components, labels } = labelComponents(seedPlane, columns, rows);
  const seen = components.map(() => ({ darker: 0, darkest: Infinity, ground: [0, 0, 0], light: [] as number[], photo: [0, 0, 0], touches: false }));
  for (let i = 0; i < n; i += 1) if (labels[i]) {
    const part = seen[labels[i]! - 1]!;
    if (nearThing[i]) part.touches = true;
    part.light.push(lit.val[i]!);
    if (left[i]! < (isRough ? LIT : 0.94)) part.darker += 1;
    if (left[i]! < part.darkest) part.darkest = left[i]!;
    for (let c = 0; c < 3; c += 1) { part.photo[c]! += photo[i * 3 + c]!; part.ground[c]! += ground[i * 3 + c]!; }
  }
  // Smooth gradient walls vary widely in `lit` across the shadow (`even` ~0.35), while rough grounds need strict darkening to reject texture blotches.
  const evenReq = isRough ? 0.55 : 0.3;
  const darkerReq = isRough ? 0.78 : 0.55;
  const meanReq = isRough ? 0.85 : 0.91;
  const peakReq = isRough ? 0.76 : PEAK_RATIO;
  const sure = seen.map((part) => {
    const pixels = part.light.length;
    if (!part.touches || pixels < minPixels || part.darkest > peakReq) return false;
    const share = part.photo.map((sum, c) => sum / Math.max(1e-6, part.ground[c]!));
    const sorted = part.light.sort((a, b) => a - b);
    return sorted[Math.floor(pixels * 0.2)]! >= sorted[Math.floor(pixels * 0.8)]! * evenReq
      && part.darker >= pixels * darkerReq && Math.max(...share) <= meanReq && Math.max(...share) - Math.min(...share) <= TINT;
  });
  if (!sure.some(Boolean)) return null;
  const foundMask = Uint8Array.from(labels, (label) => Number(label > 0 && sure[label - 1]!));
  const pen = Math.max(PLACE_FEATHER, Math.min(FAINT, Math.round(maxSide * 0.045)));
  const mask = dilate(foundMask, columns, rows, pen).map((on, i) => Number(on > 0 && dark[i]! >= EDGE && !thing[i]));
  // Taper carried strength just beyond `foundMask` so dark ground patches in the outer margin never halo Place B.
  const carryReach = dilate(foundMask, columns, rows, 2);
  const edge = ensureFeatheredAreaMask(Float32Array.from(carryReach, (on, i) => Number(on > 0 || thing[i]! > 0)), columns, rows, { featherRadiusPx: 3 });
  const nearMask = dilate(mask, columns, rows, smoothR), strength = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if ((mask[i] || (thing[i] && nearMask[i])) && was.wt[i]! > 1e-4 && lit.wt[i]! > 1e-4) {
      strength[i] = Math.max(0, Math.min(0.85, 1 - left[i]!)) * edge[i]!;
    }
  }
  return { mask, strength, all: dark.every((on, i) => !on || mask[i]! > 0) };
}
