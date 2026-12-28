import { LINEAR, type HandPatch } from './patch';
import { evenPoints, normalsOf, type HandPhoto, type HandPoint } from './snapPath';

/**
 * Measures soft dark strips left running beside a healed line (typically a cable's cast shadow).
 * Straightens the band around the path, averages along it, and holds a narrow strip against the ground on BOTH sides:
 * a slope of light or a step edge cancels out, while a narrow shadow dash stands out. Strips that continue past an
 * in-bounds end of the path, sit on a surface step, match surrounding texture/grain, or have the crisp high contrast
 * of another solid object (such as a second cable) are rejected.
 */

export interface SoftRestPoint {
  readonly x: number;
  readonly y: number;
  /** Signed normal offset from the path centerline, in photo pixels. */
  readonly offset: number;
  /** Estimated half-width of the soft rest strip, in photo pixels. */
  readonly halfWidth: number;
  /** Dual-sided contrast in stops (positive = darker than both sides). */
  readonly stops: number;
}

export interface SoftRest {
  readonly sideWord: 'above' | 'below' | 'left of' | 'right of';
  /** Share of the path's length where the soft rest runs (0..1). */
  readonly share: number;
  /** 90th-percentile contrast in stops across the kept runs. */
  readonly strength: number;
  /** Combined score (`share * strength`) used to verify whether a second pass genuinely improved it. */
  readonly score: number;
  /** Median perpendicular distance from the path centerline, in photo pixels. */
  readonly distance: number;
  /** Coherent strip runs on open ground along the path. */
  readonly runs: readonly (readonly SoftRestPoint[])[];
}

export interface SoftRestOptions {
  /** Skip `continuesPastEnd` at artificial interior splits of a multi-chunk cable. */
  readonly isInteriorStart?: boolean;
  readonly isInteriorEnd?: boolean;
  /** Optional patches laid virtually over `after` so callers avoid copying a large bounding box. */
  readonly overlays?: readonly HandPatch[];
}

/** Minimum dual-sided contrast (stops) to extend a run, and 90th-percentile floor to report one. */
const RUN_STOPS = 0.042;
const REPORT_STOPS = 0.062;
/** Minimum share of path length covered by kept runs. */
const MIN_SHARE = 0.22;
/** Maximum contrast (stops) for a soft rest: a crisp opaque second cable or deep seam is deeper or sharper. */
const MAX_SOFT_STOPS = 0.85;
/** Across-strip ground step limits: a seam between two surfaces differs across its two sides. */
const MAX_STEP_L = 0.32;
const MAX_STEP_C = 0.075;
/** Maximum chromatic shift of a shadow relative to its flanking ground. */
const MAX_CHROMA_SHIFT = 0.085;
/** Alpha floor below which a pixel is treated as transparent cutout void (ignored, not read as black). */
const MIN_ALPHA = 16;

/** Converts linear-light RGB (`0..1`) into log2 luminance (`L`) and log red/blue opponent chroma (`W`, `C`). */
export function linearToLWC(r: number, g: number, b: number, out: Float32Array, at: number): void {
  const lg = Math.log(g + 0.006);
  out[at] = Math.log2(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.004);
  out[at + 1] = Math.log(r + 0.006) - lg;
  out[at + 2] = Math.log(b + 0.006) - lg;
}

/** Reads straight-alpha sRGB at integer `(ix, iy)` through optional virtual `overlays` (latest overlay wins). */
function readPhotoRGBA(
  photo: HandPhoto,
  ix: number,
  iy: number,
  overlays?: readonly HandPatch[],
): readonly [number, number, number, number] {
  const p = (iy * photo.width + ix) * 4;
  const a = photo.data[p + 3]!;
  if (a < MIN_ALPHA) return [0, 0, 0, a];
  if (overlays) {
    for (let k = overlays.length - 1; k >= 0; k -= 1) {
      const { rect, data } = overlays[k]!;
      if (ix >= rect.x && iy >= rect.y && ix < rect.x + rect.w && iy < rect.y + rect.h) {
        const q = ((iy - rect.y) * rect.w + ix - rect.x) * 4;
        if (data[q + 3]! > 0) return [data[q]!, data[q + 1]!, data[q + 2]!, a];
      }
    }
  }
  return [photo.data[p]!, photo.data[p + 1]!, photo.data[p + 2]!, a];
}

/** Bilinearly samples LWC at `(x, y)`; returns `false` outside the frame or touching transparent cutout pixels. */
export function sampleLWC(
  photo: HandPhoto,
  x: number,
  y: number,
  out: Float32Array,
  at: number,
  overlays?: readonly HandPatch[],
): boolean {
  const { width, height, data } = photo;
  if (x < 0 || y < 0 || x >= width - 1 || y >= height - 1) {
    const cx = Math.min(width - 1, Math.max(0, Math.round(x)));
    const cy = Math.min(height - 1, Math.max(0, Math.round(y)));
    const [r, g, b] = readPhotoRGBA(photo, cx, cy, overlays);
    linearToLWC(LINEAR[r]!, LINEAR[g]!, LINEAR[b]!, out, at);
    return false;
  }
  const x0 = x | 0, y0 = y | 0, tx = x - x0, ty = y - y0;
  const wa = (1 - tx) * (1 - ty), wb = tx * (1 - ty), wc = (1 - tx) * ty, wd = tx * ty;
  let r: number, g: number, bl: number;
  if (!overlays || overlays.length === 0) {
    const a = (y0 * width + x0) * 4, b = a + 4, c = a + width * 4, d = c + 4;
    if (data[a + 3]! < MIN_ALPHA || data[b + 3]! < MIN_ALPHA || data[c + 3]! < MIN_ALPHA || data[d + 3]! < MIN_ALPHA) {
      out[at] = 0; out[at + 1] = 0; out[at + 2] = 0;
      return false;
    }
    r = LINEAR[data[a]!]! * wa + LINEAR[data[b]!]! * wb + LINEAR[data[c]!]! * wc + LINEAR[data[d]!]! * wd;
    g = LINEAR[data[a + 1]!]! * wa + LINEAR[data[b + 1]!]! * wb + LINEAR[data[c + 1]!]! * wc + LINEAR[data[d + 1]!]! * wd;
    bl = LINEAR[data[a + 2]!]! * wa + LINEAR[data[b + 2]!]! * wb + LINEAR[data[c + 2]!]! * wc + LINEAR[data[d + 2]!]! * wd;
  } else {
    const pa = readPhotoRGBA(photo, x0, y0, overlays);
    const pb = readPhotoRGBA(photo, x0 + 1, y0, overlays);
    const pc = readPhotoRGBA(photo, x0, y0 + 1, overlays);
    const pd = readPhotoRGBA(photo, x0 + 1, y0 + 1, overlays);
    if (pa[3] < MIN_ALPHA || pb[3] < MIN_ALPHA || pc[3] < MIN_ALPHA || pd[3] < MIN_ALPHA) {
      out[at] = 0; out[at + 1] = 0; out[at + 2] = 0;
      return false;
    }
    r = LINEAR[pa[0]]! * wa + LINEAR[pb[0]]! * wb + LINEAR[pc[0]]! * wc + LINEAR[pd[0]]! * wd;
    g = LINEAR[pa[1]]! * wa + LINEAR[pb[1]]! * wb + LINEAR[pc[1]]! * wc + LINEAR[pd[1]]! * wd;
    bl = LINEAR[pa[2]]! * wa + LINEAR[pb[2]]! * wb + LINEAR[pc[2]]! * wc + LINEAR[pd[2]]! * wd;
  }
  linearToLWC(r, g, bl, out, at);
  return true;
}

/**
 * Checks whether a dark (positive `refStops`) or light (negative `refStops`) strip at normal offset `offset` continues
 * smoothly past an in-bounds end of `stations`. Features that go on past the healed cable (seams, table edges,
 * horizons, piping, stripes) belong to the photo.
 */
export function continuesPastEnd(
  photo: HandPhoto,
  stations: readonly HandPoint[],
  normals: readonly HandPoint[],
  atEnd: 0 | 1,
  offset: number,
  far: number,
  wide: number,
  refStops: number,
  overlays?: readonly HandPatch[],
): boolean {
  const n = stations.length;
  if (n < 4 || Math.abs(refStops) < 0.02) return false;
  const endPt = atEnd === 0 ? stations[0]! : stations[n - 1]!;
  const endNm = atEnd === 0 ? normals[0]! : normals[n - 1]!;
  // Outward unit tangent over ~2 cable widths near the end.
  const span = Math.min(n - 1, Math.max(2, Math.round(n * 0.08)));
  const innerPt = atEnd === 0 ? stations[span]! : stations[n - 1 - span]!;
  const tdx = endPt.x - innerPt.x, tdy = endPt.y - innerPt.y, tLen = Math.hypot(tdx, tdy);
  if (!(tLen > 1e-3)) return false;
  const tx = tdx / tLen, ty = tdy / tLen;

  // Probe cleanly past the endpoint (1.8w..4.0w) so a cable tip slightly past the snapped path never looks like a continuing seam.
  const startDist = Math.max(14, wide * 1.8), endDist = Math.max(startDist + 18, wide * 4.0);
  const steps = 10, sign = refStops >= 0 ? 1 : -1;
  const px = new Float32Array(3);
  const jitter = Math.max(2, Math.round(wide * 0.3));
  let valid = 0, matches = 0, sumV = 0;

  for (let s = 0; s < steps; s += 1) {
    const dist = startDist + ((endDist - startDist) * s) / (steps - 1);
    const bx = endPt.x + tx * dist, by = endPt.y + ty * dist;
    const margin = Math.max(3, wide * 0.25);
    const inside = (x: number, y: number) => x >= margin && y >= margin && x < photo.width - margin && y < photo.height - margin;
    let bestV = 0, okAny = false;
    for (const dOff of [0, -jitter, jitter]) {
      const off = offset + dOff;
      const cx = bx + endNm.x * off, cy = by + endNm.y * off;
      const ax = bx + endNm.x * (off - far), ay = by + endNm.y * (off - far);
      const dx = bx + endNm.x * (off + far), dy = by + endNm.y * (off + far);
      if (!inside(cx, cy) || !inside(ax, ay) || !inside(dx, dy)) continue;
      if (!sampleLWC(photo, cx, cy, px, 0, overlays)) continue;
      const cL = px[0]!;
      if (!sampleLWC(photo, ax, ay, px, 0, overlays)) continue;
      const aL = px[0]!;
      if (!sampleLWC(photo, dx, dy, px, 0, overlays)) continue;
      const bL = px[0]!;
      okAny = true;
      const dA = sign * (aL - cL), dB = sign * (bL - cL);
      const v = dA > 0 && dB > 0 ? Math.min(dA, dB) : 0;
      if (v > bestV) bestV = v;
    }
    if (!okAny) continue;
    valid += 1;
    sumV += bestV;
    if (bestV >= Math.max(0.028, Math.abs(refStops) * 0.4)) matches += 1;
  }
  if (valid < 4) return false;
  return matches >= Math.ceil(valid * 0.5) || sumV / valid >= Math.max(0.032, Math.abs(refStops) * 0.45);
}

/** Measures whether a soft dark strip remains beside a healed path. Null when nothing stands out. */
export function findSoftRest(
  after: HandPhoto,
  path: readonly HandPoint[],
  wide: number,
  scale: number,
  options?: SoftRestOptions,
): SoftRest | null {
  if (path.length < 2) return null;
  const overlays = options?.overlays;
  let totalLen = 0;
  for (let i = 1; i < path.length; i += 1) totalLen += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y);
  const fine = Math.max(1, scale), wEff = Math.max(4 * fine, wide);
  if (totalLen < Math.max(32, 4 * wEff)) return null;

  const every = Math.max(2, wEff / 5, totalLen / 420);
  const stations = evenPoints(path, every, false);
  const n = stations.length;
  if (n < 10) return null;
  const normals = normalsOf(stations, false, Math.min(8, Math.max(2, Math.round(14 / every))));

  const rStep = Math.max(1, Math.round(wEff / 14));
  const maxOff = Math.round(2.9 * wEff + 2 * fine);
  const far1 = Math.max(rStep * 3, Math.round((0.75 * wEff) / rStep) * rStep);
  const far2 = Math.max(far1 + rStep * 2, Math.round((1.35 * wEff) / rStep) * rStep);
  const outerExtra = far1;
  const halfRows = Math.ceil((maxOff + outerExtra + far2 + wEff * 0.5) / rStep);
  const rows = 2 * halfRows + 1;
  const coreHalf = Math.max(1, Math.round((0.18 * wEff) / rStep));
  const coreSpan = 2 * coreHalf + 1;
  const avgPx = Math.min(totalLen * 0.35, Math.max(28, Math.max(2.2 * wEff, 18 * fine)));
  const halfWin = Math.max(2, Math.round(avgPx / every / 2));

  // Sample straightened band into row-major [row][station] arrays for cache-friendly prefix sums.
  const rowL = new Float32Array(rows * n), rowW = new Float32Array(rows * n), rowC = new Float32Array(rows * n);
  const rowIn = new Uint8Array(rows * n);
  const tmp = new Float32Array(3);
  for (let r = 0; r < rows; r += 1) {
    const off = (r - halfRows) * rStep, base = r * n;
    for (let i = 0; i < n; i += 1) {
      const p = stations[i]!, nm = normals[i]!;
      const ok = sampleLWC(after, p.x + nm.x * off, p.y + nm.y * off, tmp, 0, overlays);
      if (ok) {
        rowL[base + i] = tmp[0]!; rowW[base + i] = tmp[1]!; rowC[base + i] = tmp[2]!;
        rowIn[base + i] = 1;
      }
    }
  }

  // Average along the path using O(1) valid-only prefix sums per row so transparent cutouts never pull means toward black.
  const avgL = new Float32Array(rows * n), avgW = new Float32Array(rows * n), avgC = new Float32Array(rows * n);
  const prefL = new Float64Array(n + 1), prefW = new Float64Array(n + 1), prefC = new Float64Array(n + 1);
  const prefIn = new Int32Array(n + 1);
  for (let r = 0; r < rows; r += 1) {
    const base = r * n;
    prefL[0] = 0; prefW[0] = 0; prefC[0] = 0; prefIn[0] = 0;
    for (let i = 0; i < n; i += 1) {
      const valid = rowIn[base + i]!;
      prefL[i + 1] = prefL[i]! + (valid ? rowL[base + i]! : 0);
      prefW[i + 1] = prefW[i]! + (valid ? rowW[base + i]! : 0);
      prefC[i + 1] = prefC[i]! + (valid ? rowC[base + i]! : 0);
      prefIn[i + 1] = prefIn[i]! + valid;
    }
    for (let i = 0; i < n; i += 1) {
      const a = Math.max(0, i - halfWin), b = Math.min(n, i + halfWin + 1);
      const cnt = prefIn[b]! - prefIn[a]!;
      if (cnt > 0) {
        const inv = 1 / cnt;
        avgL[base + i] = (prefL[b]! - prefL[a]!) * inv;
        avgW[base + i] = (prefW[b]! - prefW[a]!) * inv;
        avgC[base + i] = (prefC[b]! - prefC[a]!) * inv;
      }
    }
  }

  const boxIn = (r: number, i: number): boolean => {
    for (let dr = -coreHalf; dr <= coreHalf; dr += 1) if (!rowIn[(r + dr) * n + i]) return false;
    return true;
  };
  const boxAt = (arr: Float32Array, r: number, i: number): number => {
    let s = 0;
    for (let dr = -coreHalf; dr <= coreHalf; dr += 1) s += arr[(r + dr) * n + i]!;
    return s / coreSpan;
  };
  const farList = [Math.round(far1 / rStep), Math.round(far2 / rStep)] as const;
  const maxOffRows = Math.round(maxOff / rStep);
  const bgStartRows = maxOffRows + Math.round((0.25 * far1) / rStep);
  const bgEndRows = Math.min(halfRows - farList[1]! - coreHalf - 1, maxOffRows + Math.round(outerExtra / rStep));

  // Dual-sided dark-line response at (r, i).
  const responseAt = (r: number, i: number, checkSoft: boolean): { v: number; farRows: number } => {
    if (!boxIn(r, i)) return { v: 0, farRows: farList[0]! };
    const cL = boxAt(avgL, r, i), cW = boxAt(avgW, r, i), cC = boxAt(avgC, r, i);
    let bestV = 0, bestFar = farList[0]!;
    for (const fRows of farList) {
      const rA = r - fRows, rB = r + fRows;
      if (rA < coreHalf || rB >= rows - coreHalf) continue;
      if (!boxIn(rA, i) || !boxIn(rB, i)) continue;
      const gAL = boxAt(avgL, rA, i), gBL = boxAt(avgL, rB, i);
      const dA = gAL - cL, dB = gBL - cL;
      if (!(dA > 0 && dB > 0)) continue;
      const v = Math.min(dA, dB);
      if (v <= bestV) continue;
      if (checkSoft) {
        if (v > MAX_SOFT_STOPS) continue;
        const gAW = boxAt(avgW, rA, i), gBW = boxAt(avgW, rB, i);
        const gAC = boxAt(avgC, rA, i), gBC = boxAt(avgC, rB, i);
        // Reject two-surface steps (table edges, seams between different materials).
        if (Math.abs(gAL - gBL) > MAX_STEP_L || Math.hypot(gAW - gBW, gAC - gBC) > MAX_STEP_C) continue;
        // A cable shadow lies on the same open surface as the healed path itself — never across a ledge, wall-floor border,
        // or on the far side of an intervening foreground object (such as a lamp base sitting between the cable and its shadow).
        if (boxIn(halfRows, i)) {
          const pathL = boxAt(avgL, halfRows, i), pathW = boxAt(avgW, halfRows, i), pathC = boxAt(avgC, halfRows, i);
          const outerIsB = r >= halfRows;
          const gOutL = outerIsB ? gBL : gAL, gOutW = outerIsB ? gBW : gAW, gOutC = outerIsB ? gBC : gAC;
          if (Math.abs(gOutL - pathL) > 0.45 || Math.hypot(gOutW - pathW, gOutC - pathC) > 0.095) continue;
          const stepDir = outerIsB ? 1 : -1;
          const innerLim = outerIsB ? rA : rB;
          let blocked = false;
          for (let rr = halfRows + stepDir; outerIsB ? rr < innerLim : rr > innerLim; rr += stepDir) {
            if (!rowIn[rr * n + i]) { blocked = true; break; }
            const ivL = avgL[rr * n + i]!, ivW = avgW[rr * n + i]!, ivC = avgC[rr * n + i]!;
            if (Math.abs(ivL - pathL) > 0.45 || Math.hypot(ivW - pathW, ivC - pathC) > 0.095) { blocked = true; break; }
          }
          if (blocked) continue;
        }
        // Reject strongly colored objects/stripes; a soft shadow is nearly achromatic.
        const cShift = Math.hypot(cW - 0.5 * (gAW + gBW), cC - 0.5 * (gAC + gBC));
        if (cShift > MAX_CHROMA_SHIFT + 0.12 * v) continue;
        // Reject shoulders beside a deeper crevice, seam or solid object: `r` must sit at the local trough relative
        // to the linear ground trend across [rA, rB], and nothing inside the bracket may exceed the soft-rest ceiling.
        let maxSlope = 0, deeperOutsideCore = false;
        const scanLo = Math.max(1, r - fRows), scanHi = Math.min(rows - 2, r + fRows);
        const spanR = Math.max(1, rB - rA), centerDip = 0.5 * (gAL + gBL) - cL;
        for (let rr = scanLo; rr <= scanHi; rr += 1) {
          if (!rowIn[rr * n + i]) { deeperOutsideCore = true; break; }
          const val = avgL[rr * n + i]!, trend = gAL + (gBL - gAL) * ((rr - rA) / spanR);
          const depth = trend - val;
          if (depth > MAX_SOFT_STOPS + 0.1) { deeperOutsideCore = true; break; }
          if (Math.abs(rr - r) > coreHalf && depth > centerDip + 0.045) { deeperOutsideCore = true; break; }
          if (rowIn[(rr + 1) * n + i] && rowIn[(rr - 1) * n + i]) {
            const sl = Math.abs(avgL[(rr + 1) * n + i]! - avgL[(rr - 1) * n + i]!) / (2 * rStep);
            if (sl > maxSlope) maxSlope = sl;
          }
        }
        if (deeperOutsideCore) continue;
        // A Gaussian of FWHM W has max slope ~ 1.7 * peak / W; a solid cable rim or crisp crease is much steeper.
        if (v > 0.22 && maxSlope * wEff > Math.max(3.2, 4.8 * v) && maxSlope > 0.12) continue;
        // Reject alternating periodic stripes/grain: if an equally strong bright ridge sits right next to it.
        let oppPeak = 0;
        for (const nr of [rA, rB]) {
          const oA = nr - fRows, oB = nr + fRows;
          if (oA >= coreHalf && oB < rows - coreHalf && boxIn(oA, i) && boxIn(oB, i)) {
            const nL = boxAt(avgL, nr, i);
            const odA = nL - boxAt(avgL, oA, i), odB = nL - boxAt(avgL, oB, i);
            if (odA > 0 && odB > 0) oppPeak = Math.max(oppPeak, Math.min(odA, odB));
          }
        }
        if (oppPeak > v * 0.65 && oppPeak > 0.035) continue;
      }
      bestV = v; bestFar = fRows;
    }
    return { v: bestV, farRows: bestFar };
  };

  // Estimate surrounding ground's baseline ridge/grain activity on each side so wood grain never triggers.
  const bgFloorFor = (side: -1 | 1): number => {
    const vals: number[] = [];
    const stepI = Math.max(1, Math.floor(n / 40));
    for (let i = 0; i < n; i += stepI) {
      let rowMax = 0, any = false;
      for (let d = bgStartRows; d <= bgEndRows; d += 1) {
        const r = halfRows + side * d;
        if (r < farList[1]! + coreHalf || r >= rows - farList[1]! - coreHalf || !boxIn(r, i)) continue;
        any = true;
        const { v } = responseAt(r, i, false);
        if (v > rowMax) rowMax = v;
      }
      if (any) vals.push(rowMax);
    }
    if (vals.length < 6) return 0;
    vals.sort((a, b) => a - b);
    return vals[Math.floor(vals.length * 0.75)]!;
  };

  // Estimate half-width (in photo pixels) of the detected strip at (r, i).
  const halfWidthAt = (r: number, i: number, fRows: number): number => {
    const gL = 0.5 * (boxAt(avgL, r - fRows, i) + boxAt(avgL, r + fRows, i));
    const peak = gL - avgL[r * n + i]!;
    if (!(peak > 0.01)) return wEff * 0.5;
    const half = peak * 0.5;
    let lo = r, hi = r;
    const limLo = Math.max(0, r - fRows), limHi = Math.min(rows - 1, r + fRows);
    while (lo > limLo && rowIn[(lo - 1) * n + i] && gL - avgL[(lo - 1) * n + i]! >= half) lo -= 1;
    while (hi < limHi && rowIn[(hi + 1) * n + i] && gL - avgL[(hi + 1) * n + i]! >= half) hi += 1;
    return Math.max(wEff * 0.35, ((hi - lo + 1) * rStep) * 0.5);
  };

  const minRunStations = Math.max(4, Math.round((2.2 * wEff) / every));
  const endNearStations = Math.max(5, Math.round((3.2 * wEff) / every));
  const maxDriftRows = Math.max(2, Math.ceil((0.45 * every) / rStep));

  let best: SoftRest | null = null;

  for (const side of [-1, 1] as const) {
    const bgFloor = bgFloorFor(side);
    const runCut = Math.max(RUN_STOPS, bgFloor * 1.85);
    const reportCut = Math.max(REPORT_STOPS, bgFloor * 2.25);

    const bestV = new Float32Array(n);
    const bestR = new Int32Array(n).fill(halfRows);
    const bestFar = new Int32Array(n).fill(farList[0]!);
    const rFrom = side < 0 ? halfRows - maxOffRows : halfRows;
    const rTo = side < 0 ? halfRows : halfRows + maxOffRows;

    for (let i = 0; i < n; i += 1) {
      let bv = 0, br = halfRows, bf = farList[0]!;
      for (let r = rFrom; r <= rTo; r += 1) {
        const { v, farRows } = responseAt(r, i, true);
        if (v > bv) { bv = v; br = r; bf = farRows; }
      }
      bestV[i] = bv; bestR[i] = br; bestFar[i] = bf;
    }

    // Extract smooth, coherent runs (bridging 1-2 station minor dips).
    const keptRuns: SoftRestPoint[][] = [];
    const keptIdxs: number[] = [];
    let i = 0;
    while (i < n) {
      if (bestV[i]! < runCut) { i += 1; continue; }
      const idxs: number[] = [i];
      let prevR = bestR[i]!, gap = 0, j = i + 1;
      while (j < n) {
        if (bestV[j]! >= runCut && Math.abs(bestR[j]! - prevR) <= maxDriftRows * (gap + 1)) {
          idxs.push(j); prevR = bestR[j]!; gap = 0; j += 1;
        } else if (gap < 2 && j + 1 < n) {
          gap += 1; j += 1;
        } else {
          break;
        }
      }
      i = idxs.at(-1)! + 1;
      if (idxs.length < minRunStations) continue;

      // Check width sanity: reject huge broad shadows belonging to another large object.
      const hwList = idxs.map((k) => halfWidthAt(bestR[k]!, k, bestFar[k]!));
      const medHw = [...hwList].sort((a, b) => a - b)[hwList.length >> 1]!;
      if (medHw > wEff * 1.25) continue;

      // Reject runs that continue seamlessly past either in-bounds end of the path (seams, table edges, horizons).
      const firstIdx = idxs[0]!, lastIdx = idxs.at(-1)!;
      const firstOff = (bestR[firstIdx]! - halfRows) * rStep, lastOff = (bestR[lastIdx]! - halfRows) * rStep;
      if (!options?.isInteriorStart && firstIdx <= endNearStations && continuesPastEnd(after, stations, normals, 0, firstOff, bestFar[firstIdx]! * rStep, wEff, bestV[firstIdx]!, overlays)) continue;
      if (!options?.isInteriorEnd && lastIdx >= n - 1 - endNearStations && continuesPastEnd(after, stations, normals, 1, lastOff, bestFar[lastIdx]! * rStep, wEff, bestV[lastIdx]!, overlays)) continue;

      // Build smoothed strip points for this run.
      const run: SoftRestPoint[] = idxs.map((k, m) => {
        const p = stations[k]!, nm = normals[k]!, off = (bestR[k]! - halfRows) * rStep;
        return { x: p.x + nm.x * off, y: p.y + nm.y * off, offset: off, halfWidth: hwList[m]!, stops: bestV[k]! };
      });
      keptRuns.push(run);
      for (const k of idxs) keptIdxs.push(k);
    }

    if (!keptRuns.length) continue;
    const allPts = keptRuns.flat();
    const share = allPts.length / n;
    if (share < MIN_SHARE || allPts.length * every < Math.max(24, 2.5 * wEff)) continue;
    const strengths = allPts.map((pt) => pt.stops).sort((a, b) => a - b);
    const strength = strengths[Math.floor(strengths.length * 0.9)]!;
    if (strength < reportCut) continue;

    const score = share * strength;
    if (best && score <= best.score) continue;

    // Determine plain-English side direction from average offset vector along kept stations.
    let sx = 0, sy = 0;
    const dists = allPts.map((pt) => Math.abs(pt.offset)).sort((a, b) => a - b);
    for (const k of keptIdxs) {
      const nm = normals[k]!, off = (bestR[k]! - halfRows) * rStep;
      sx += nm.x * off; sy += nm.y * off;
    }
    const sideWord: SoftRest['sideWord'] = Math.abs(sy) >= Math.abs(sx)
      ? (sy >= 0 ? 'below' : 'above')
      : (sx >= 0 ? 'right of' : 'left of');

    best = {
      sideWord,
      share,
      strength,
      score,
      distance: dists[dists.length >> 1]!,
      runs: keptRuns,
    };
  }

  return best;
}

/** Plain-English description of a soft rest with coordinates for up to 3 kept runs so a program can heal every dash. */
export function describeSoftRest(rest: SoftRest, unit: number): string {
  const k = Math.max(1e-6, unit);
  const pct = Math.min(100, Math.max(10, Math.round(rest.share * 100)));
  const dist = Math.max(1, Math.round(rest.distance / k));
  const fmt = (p: SoftRestPoint) => `[${Math.round(p.x / k)}, ${Math.round(p.y / k)}]`;
  const topRuns = rest.runs
    .map((run, idx) => ({ run, idx }))
    .sort((a, b) => b.run.length - a.run.length)
    .slice(0, 3)
    .sort((a, b) => a.idx - b.idx)
    .map(({ run }) => {
      const p0 = run[0]!, pm = run[run.length >> 1]!, p1 = run.at(-1)!;
      return run.length >= 6 ? `from ${fmt(p0)} through ${fmt(pm)} to ${fmt(p1)}` : `from ${fmt(p0)} to ${fmt(p1)}`;
    });
  return `A soft dark line is left ${rest.sideWord} the path, along ${pct} percent of it, about ${dist} px away (${topRuns.join('; ')}).`;
}
