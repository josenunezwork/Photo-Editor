import {
  homographyFromRect,
  isRenderableQuad,
  type QuadCorners,
} from '@/lib/homography';

import { REC709, type RgbaImage } from './rgbaImage';
import { boxBlurSeparable, maxFilterSeparable, minFilterSeparable } from './scalarFieldFilter';

/** 2D point in image or normalized coordinates (`pixels` layer stays free of `model/` imports). */
export interface PagePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Finds a photographed page on a table, recovers its true shape from perspective, and unwarps it flat.
 *
 * Unlike a flatbed scanner (`printOnBed.ts`), a photographed page has perspective convergence, a textured or cluttered
 * table, uneven yellow light, hand shadows crossing the paper edge, and may be cut off by one or two photo borders.
 * Working in `log(RGB + c)` turns multiplicative shadows into an additive offset so the paper-to-table edge step keeps
 * its contrast right through a shadow, while morphological closing erases text and inner table borders before line
 * finding.
 */

/** Optional sub-rectangle in output-page coordinates for fast 1:1 viewport crops. */
export interface PageWarpRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Normalized corners in TL, TR, BR, BL order (`0..1` of image width/height; may slightly exceed `0..1` for a clipped corner). */
export type PageCorners = readonly [PagePoint, PagePoint, PagePoint, PagePoint];

export type PageMatchedShape = 'a4' | 'letter' | 'card' | null;

export interface PageShapeEstimate {
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
  readonly rawAspect: number;
  readonly matched: PageMatchedShape;
  readonly portrait: boolean;
}

export interface DetectedPage {
  readonly corners: PageCorners;
  readonly found: boolean;
  readonly confidence: number;
  readonly shape: PageShapeEstimate;
}

/** Standard short-over-long aspect ratios; gaps between them (>8.5%) are wider than twice `SHAPE_SNAP_TOLERANCE`. */
const STANDARD_SHAPES: readonly { readonly id: Exclude<PageMatchedShape, null>; readonly shortOverLong: number }[] = [
  { id: 'card', shortOverLong: 53.98 / 85.6 },
  { id: 'a4', shortOverLong: 210 / 297 },
  { id: 'letter', shortOverLong: 8.5 / 11 },
];

/** Maximum relative aspect difference (`|log(actual / standard)|`) that snaps to exact A4, Letter or Card. */
const SHAPE_SNAP_TOLERANCE = 0.042;
/** Longest edge of the working copy used for corner detection. */
const DETECT_MAX_EDGE = 512;
/** In pixels of the picture the corners are found in: about a millimeter of an A4 page. */
const EDGE_INSET = 1.5;
/** Minimum fraction of image area a detected page must occupy. */
const MIN_PAGE_AREA_SHARE = 0.06;
/** Maximum overhang past the photo edge for a single clipped corner intersection. */
const MAX_CORNER_OVERHANG = 0.08;
/** Minimum interior angle of a valid perspective page quad (radians). */
const MIN_QUAD_ANGLE = (36 * Math.PI) / 180;
const MAX_QUAD_ANGLE = (144 * Math.PI) / 180;

const [RED, GREEN, BLUE] = REC709;

interface LineModel {
  /** Unit normal `(nx, ny)` and signed offset `d` such that `nx * x + ny * y = d`. */
  readonly nx: number;
  readonly ny: number;
  readonly d: number;
  readonly isBorder: boolean;
  readonly votes: number;
}

export function fullFrameCorners(): PageCorners {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
}

export function denormalizeCorners(corners: PageCorners, width: number, height: number): QuadCorners {
  return [
    { x: corners[0].x * width, y: corners[0].y * height },
    { x: corners[1].x * width, y: corners[1].y * height },
    { x: corners[2].x * width, y: corners[2].y * height },
    { x: corners[3].x * width, y: corners[3].y * height },
  ];
}

export function normalizeCorners(corners: QuadCorners, width: number, height: number): PageCorners {
  const invW = width > 0 ? 1 / width : 1;
  const invH = height > 0 ? 1 / height : 1;
  return [
    { x: corners[0].x * invW, y: corners[0].y * invH },
    { x: corners[1].x * invW, y: corners[1].y * invH },
    { x: corners[2].x * invW, y: corners[2].y * invH },
    { x: corners[3].x * invW, y: corners[3].y * invH },
  ];
}

/** Orders four points clockwise in y-down image space, starting at top-left (smallest x + y). */
export function orderCornersClockwise(points: readonly [PagePoint, PagePoint, PagePoint, PagePoint]): PageCorners {
  const cx = (points[0].x + points[1].x + points[2].x + points[3].x) * 0.25;
  const cy = (points[0].y + points[1].y + points[2].y + points[3].y) * 0.25;
  const sorted = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  // Find the corner closest to top-left (minimum x + y after normalizing span) so upright pages stay upright.
  let tlIndex = 0;
  let bestScore = Infinity;
  for (let i = 0; i < 4; i += 1) {
    const p = sorted[i]!;
    const score = p.x + p.y;
    if (score < bestScore) {
      bestScore = score;
      tlIndex = i;
    }
  }
  return [
    sorted[tlIndex]!,
    sorted[(tlIndex + 1) % 4]!,
    sorted[(tlIndex + 2) % 4]!,
    sorted[(tlIndex + 3) % 4]!,
  ];
}

function intersectLines(a: LineModel, b: LineModel): PagePoint | null {
  const det = a.nx * b.ny - a.ny * b.nx;
  if (Math.abs(det) < 1e-6) return null;
  const x = (a.d * b.ny - a.ny * b.d) / det;
  const y = (a.nx * b.d - a.d * b.nx) / det;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function lineAngleDiff(a: LineModel, b: LineModel): number {
  const dot = Math.abs(a.nx * b.nx + a.ny * b.ny);
  return Math.acos(Math.min(1, dot));
}

function quadArea(corners: QuadCorners): number {
  let sum = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = corners[i]!;
    const b = corners[(i + 1) % 4]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function quadInteriorAnglesValid(corners: QuadCorners): boolean {
  for (let i = 0; i < 4; i += 1) {
    const prev = corners[(i + 3) % 4]!;
    const cur = corners[i]!;
    const next = corners[(i + 1) % 4]!;
    const ux = prev.x - cur.x;
    const uy = prev.y - cur.y;
    const vx = next.x - cur.x;
    const vy = next.y - cur.y;
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (lu < 4 || lv < 4) return false;
    const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)));
    const angle = Math.acos(cos);
    if (angle < MIN_QUAD_ANGLE || angle > MAX_QUAD_ANGLE) return false;
  }
  return true;
}

function quantileOf(values: Float32Array | readonly number[], q: number): number {
  const copy = Float32Array.from(values);
  if (copy.length === 0) return 0;
  copy.sort();
  const idx = Math.max(0, Math.min(copy.length - 1, Math.floor((copy.length - 1) * q)));
  return copy[idx]!;
}

/** Area-averages an RGBA image down to fit `maxEdge` on its longest side without upscaling smaller inputs. */
export function downsampleRgba(src: RgbaImage, maxEdge: number): RgbaImage {
  const longSide = Math.max(src.width, src.height);
  if (longSide <= maxEdge) {
    return { width: src.width, height: src.height, data: src.data.slice() };
  }
  const scale = maxEdge / longSide;
  const w = Math.max(2, Math.round(src.width * scale));
  const h = Math.max(2, Math.round(src.height * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  const { width, height, data } = src;
  const sx = width / w;
  const sy = height / h;

  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil((y + 1) * sy)));
    const yStep = Math.max(1, Math.floor((y1 - y0) / 4));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil((x + 1) * sx)));
      const xStep = Math.max(1, Math.floor((x1 - x0) / 4));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let py = y0; py < y1; py += yStep) {
        const row = py * width;
        for (let px = x0; px < x1; px += xStep) {
          const idx = (row + px) * 4;
          sr += data[idx]!;
          sg += data[idx + 1]!;
          sb += data[idx + 2]!;
          count += 1;
        }
      }
      const inv = count > 0 ? 1 / count : 0;
      const dst = (y * w + x) * 4;
      out[dst] = sr * inv + 0.5;
      out[dst + 1] = sg * inv + 0.5;
      out[dst + 2] = sb * inv + 0.5;
      out[dst + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

function bilinearSample(field: Float32Array, w: number, h: number, x: number, y: number): number {
  const cx = Math.max(0, Math.min(w - 1.0001, x));
  const cy = Math.max(0, Math.min(h - 1.0001, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = y0 * w + x0;
  const i10 = i00 + (x0 + 1 < w ? 1 : 0);
  const i01 = i00 + (y0 + 1 < h ? w : 0);
  const i11 = i01 + (x0 + 1 < w ? 1 : 0);
  return (field[i00]! * (1 - fx) + field[i10]! * fx) * (1 - fy)
    + (field[i01]! * (1 - fx) + field[i11]! * fx) * fy;
}

/** Computes Sobel gradient magnitude and unit normal on 3 log-channels. */
function computeLogGradients(
  lr: Float32Array,
  lg: Float32Array,
  lb: Float32Array,
  w: number,
  h: number,
): {
  readonly mag: Float32Array;
  readonly gxR: Float32Array;
  readonly gyR: Float32Array;
  readonly gxG: Float32Array;
  readonly gyG: Float32Array;
  readonly gxB: Float32Array;
  readonly gyB: Float32Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
} {
  const total = w * h;
  const mag = new Float32Array(total);
  const gxR = new Float32Array(total);
  const gyR = new Float32Array(total);
  const gxG = new Float32Array(total);
  const gyG = new Float32Array(total);
  const gxB = new Float32Array(total);
  const gyB = new Float32Array(total);
  const nx = new Float32Array(total);
  const ny = new Float32Array(total);

  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const i = row + x;
      const dxr = (-lr[i - w - 1]! + lr[i - w + 1]! - 2 * lr[i - 1]! + 2 * lr[i + 1]! - lr[i + w - 1]! + lr[i + w + 1]!) * 0.25;
      const dyr = (-lr[i - w - 1]! - 2 * lr[i - w]! - lr[i - w + 1]! + lr[i + w - 1]! + 2 * lr[i + w]! + lr[i + w + 1]!) * 0.25;
      const dxg = (-lg[i - w - 1]! + lg[i - w + 1]! - 2 * lg[i - 1]! + 2 * lg[i + 1]! - lg[i + w - 1]! + lg[i + w + 1]!) * 0.25;
      const dyg = (-lg[i - w - 1]! - 2 * lg[i - w]! - lg[i - w + 1]! + lg[i + w - 1]! + 2 * lg[i + w]! + lg[i + w + 1]!) * 0.25;
      const dxb = (-lb[i - w - 1]! + lb[i - w + 1]! - 2 * lb[i - 1]! + 2 * lb[i + 1]! - lb[i + w - 1]! + lb[i + w + 1]!) * 0.25;
      const dyb = (-lb[i - w - 1]! - 2 * lb[i - w]! - lb[i - w + 1]! + lb[i + w - 1]! + 2 * lb[i + w]! + lb[i + w + 1]!) * 0.25;
      gxR[i] = dxr;
      gyR[i] = dyr;
      gxG[i] = dxg;
      gyG[i] = dyg;
      gxB[i] = dxb;
      gyB[i] = dyb;

      // Dominant eigenvector of the 2x2 Di Zenzo color structure tensor gives the exact edge direction even across isoluminant color edges.
      const gxx = dxr * dxr + dxg * dxg + dxb * dxb;
      const gyy = dyr * dyr + dyg * dyg + dyb * dyb;
      const gxy = dxr * dyr + dxg * dyg + dxb * dyb;
      const trace = gxx + gyy;
      const diff = gxx - gyy;
      const disc = Math.hypot(diff, 2 * gxy);
      const lambda = 0.5 * (trace + disc);
      const m = Math.sqrt(Math.max(0, lambda));
      mag[i] = m;
      if (m > 1e-5) {
        const theta = 0.5 * Math.atan2(2 * gxy, diff);
        let vx = Math.cos(theta);
        let vy = Math.sin(theta);
        // Align normal sign with luminance increase so polarity stays consistent along the paper edge.
        const lx = dxr * RED + dxg * GREEN + dxb * BLUE;
        const ly = dyr * RED + dyg * GREEN + dyb * BLUE;
        if (vx * lx + vy * ly < 0) {
          vx = -vx;
          vy = -vy;
        }
        nx[i] = vx;
        ny[i] = vy;
      }
    }
  }
  return { mag, gxR, gyR, gxG, gyG, gxB, gyB, nx, ny };
}

/** 3x3 non-maximum suppression along the gradient normal, yielding thin 1-pixel edge points. */
function nonMaxSuppress(mag: Float32Array, nx: Float32Array, ny: Float32Array, w: number, h: number): Float32Array {
  const nms = new Float32Array(w * h);
  for (let y = 2; y < h - 2; y += 1) {
    const row = y * w;
    for (let x = 2; x < w - 2; x += 1) {
      const i = row + x;
      const m = mag[i]!;
      if (m <= 1e-4) continue;
      const dx = nx[i]!;
      const dy = ny[i]!;
      const m1 = bilinearSample(mag, w, h, x + dx, y + dy);
      const m2 = bilinearSample(mag, w, h, x - dx, y - dy);
      if (m >= m1 && m >= m2) nms[i] = m;
    }
  }
  return nms;
}

/** Extracts candidate straight lines with fast O(E) gradient-oriented Hough voting and IRLS refitting. */
function extractCandidateLines(
  nms: Float32Array,
  nxField: Float32Array,
  nyField: Float32Array,
  w: number,
  h: number,
  edgeThresh: number,
): LineModel[] {
  const nTheta = 180;
  const diag = Math.ceil(Math.hypot(w, h));
  const rhoStep = 2;
  const rhoOffset = diag;
  const nRho = Math.ceil((2 * diag) / rhoStep) + 1;
  const acc = new Float32Array(nTheta * nRho);
  const cosTable = new Float32Array(nTheta);
  const sinTable = new Float32Array(nTheta);
  for (let t = 0; t < nTheta; t += 1) {
    const ang = (t * Math.PI) / nTheta;
    cosTable[t] = Math.cos(ang);
    sinTable[t] = Math.sin(ang);
  }

  const edgeX: number[] = [];
  const edgeY: number[] = [];
  const edgeW: number[] = [];
  const edgeNx: number[] = [];
  const edgeNy: number[] = [];

  for (let y = 2; y < h - 2; y += 1) {
    const row = y * w;
    for (let x = 2; x < w - 2; x += 1) {
      const i = row + x;
      const m = nms[i]!;
      if (m < edgeThresh) continue;
      const vx = nxField[i]!;
      const vy = nyField[i]!;
      // Cap per-pixel weight so one ultra-high-contrast smudge cannot drown out a long softer paper edge.
      const weight = Math.min(m, edgeThresh * 3.5);
      edgeX.push(x);
      edgeY.push(y);
      edgeW.push(weight);
      edgeNx.push(vx);
      edgeNy.push(vy);

      let ang = Math.atan2(vy, vx);
      if (ang < 0) ang += Math.PI;
      if (ang >= Math.PI) ang -= Math.PI;
      const tCenter = Math.round((ang * nTheta) / Math.PI) % nTheta;
      for (let dt = -2; dt <= 2; dt += 1) {
        const tb = (tCenter + dt + nTheta) % nTheta;
        const rho = x * cosTable[tb]! + y * sinTable[tb]!;
        const rb = Math.round((rho + rhoOffset) / rhoStep);
        if (rb >= 1 && rb < nRho - 1) {
          const wt = dt === 0 ? weight : weight * (Math.abs(dt) === 1 ? 0.65 : 0.3);
          const base = tb * nRho + rb;
          acc[base]! += wt;
          acc[base - 1]! += wt * 0.4;
          acc[base + 1]! += wt * 0.4;
        }
      }
    }
  }

  // Collect peaks with non-maximum suppression in (theta, rho) space.
  const peaks: { readonly t: number; readonly r: number; readonly v: number }[] = [];
  for (let t = 0; t < nTheta; t += 1) {
    const row = t * nRho;
    for (let r = 1; r < nRho - 1; r += 1) {
      const v = acc[row + r]!;
      if (v <= edgeThresh * 12) continue;
      const prevT = ((t - 1 + nTheta) % nTheta) * nRho;
      const nextT = ((t + 1) % nTheta) * nRho;
      if (
        v >= acc[row + r - 1]!
        && v >= acc[row + r + 1]!
        && v >= acc[prevT + r]!
        && v >= acc[nextT + r]!
      ) {
        peaks.push({ t, r, v });
      }
    }
  }
  peaks.sort((a, b) => b.v - a.v);

  const selected: LineModel[] = [];
  const minRhoSep = Math.max(10, Math.min(w, h) * 0.035);
  const minAngSep = (9 * Math.PI) / 180;
  const maxLines = 18;
  const cosAlign = Math.cos((18 * Math.PI) / 180);

  for (const peak of peaks) {
    if (selected.length >= maxLines) break;
    let nx = cosTable[peak.t]!;
    let ny = sinTable[peak.t]!;
    let d = peak.r * rhoStep - rhoOffset;

    // Two-pass weighted orthogonal total-least-squares refit on aligned edge pixels near this Hough line.
    for (let pass = 0; pass < 2; pass += 1) {
      const distLimit = pass === 0 ? 4.0 : 2.5;
      let sw = 0;
      let mx = 0;
      let my = 0;
      for (let k = 0; k < edgeX.length; k += 1) {
        const ex = edgeX[k]!;
        const ey = edgeY[k]!;
        const dist = Math.abs(nx * ex + ny * ey - d);
        if (dist > distLimit) continue;
        if (Math.abs(nx * edgeNx[k]! + ny * edgeNy[k]!) < cosAlign) continue;
        const wt = edgeW[k]! / (1 + dist * dist);
        sw += wt;
        mx += wt * ex;
        my += wt * ey;
      }
      if (sw < edgeThresh * 10) break;
      mx /= sw;
      my /= sw;
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      for (let k = 0; k < edgeX.length; k += 1) {
        const ex = edgeX[k]!;
        const ey = edgeY[k]!;
        const dist = Math.abs(nx * ex + ny * ey - d);
        if (dist > distLimit) continue;
        if (Math.abs(nx * edgeNx[k]! + ny * edgeNy[k]!) < cosAlign) continue;
        const wt = edgeW[k]! / (1 + dist * dist);
        const dx = ex - mx;
        const dy = ey - my;
        sxx += wt * dx * dx;
        syy += wt * dy * dy;
        sxy += wt * dx * dy;
      }
      // Normal is the eigenvector of the smallest eigenvalue of the covariance matrix.
      const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy) + Math.PI * 0.5;
      nx = Math.cos(theta);
      ny = Math.sin(theta);
      if (nx < 0 || (Math.abs(nx) < 1e-6 && ny < 0)) {
        nx = -nx;
        ny = -ny;
      }
      d = nx * mx + ny * my;
    }

    const duplicate = selected.some((existing) => {
      const ang = lineAngleDiff(existing, { nx, ny, d, isBorder: false, votes: 0 });
      if (ang > minAngSep) return false;
      const sign = existing.nx * nx + existing.ny * ny >= 0 ? 1 : -1;
      const dMid = Math.abs(
        (existing.nx * (w * 0.5) + existing.ny * (h * 0.5) - existing.d)
        - sign * (nx * (w * 0.5) + ny * (h * 0.5) - d),
      );
      return dMid < minRhoSep;
    });
    if (!duplicate) selected.push({ nx, ny, d, isBorder: false, votes: peak.v });
  }

  // Add the 4 photo borders so pages cut off by 1 or 2 frame edges still form a valid quad.
  selected.push(
    { nx: 1, ny: 0, d: 0, isBorder: true, votes: 0 },
    { nx: 1, ny: 0, d: w - 1, isBorder: true, votes: 0 },
    { nx: 0, ny: 1, d: 0, isBorder: true, votes: 0 },
    { nx: 0, ny: 1, d: h - 1, isBorder: true, votes: 0 },
  );

  return selected;
}

/**
 * Refines each non-border side of a winning quad on the unclosed lightly smoothed `log(RGB)` channels
 * so corners are not shifted by the morphological closing kernel.
 */
function refineQuadEdges(
  quad: QuadCorners,
  isBorderSide: readonly [boolean, boolean, boolean, boolean],
  rawLogR: Float32Array,
  rawLogG: Float32Array,
  rawLogB: Float32Array,
  w: number,
  h: number,
): QuadCorners {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
  const refinedLines: LineModel[] = [];

  for (let side = 0; side < 4; side += 1) {
    const a = quad[side]!;
    const b = quad[(side + 1) % 4]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 8) return quad;
    let nx = -dy / len;
    let ny = dx / len;
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    // Point normal inward toward quad center.
    if (nx * (cx - midX) + ny * (cy - midY) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const baseD = nx * midX + ny * midY;
    if (isBorderSide[side]) {
      refinedLines.push({ nx, ny, d: baseD, isBorder: true, votes: 0 });
      continue;
    }

    const samples = 64;
    const searchHalf = 7;
    const step = 0.5;
    const nSteps = Math.round((searchHalf * 2) / step) + 1;
    const pts: { readonly s: number; readonly off: number; readonly strength: number }[] = [];

    for (let k = 0; k < samples; k += 1) {
      const t = 0.06 + (0.88 * k) / (samples - 1);
      const px = a.x + dx * t;
      const py = a.y + dy * t;
      if (px < searchHalf + 2 || px > w - searchHalf - 3 || py < searchHalf + 2 || py > h - searchHalf - 3) continue;

      let bestOff = 0;
      let bestGrad = 0;
      let bestSigned = 0;
      for (let j = 0; j < nSteps; j += 1) {
        const off = -searchHalf + j * step;
        const sx = px + nx * off;
        const sy = py + ny * off;
        const dr = bilinearSample(rawLogR, w, h, sx + nx * 0.75, sy + ny * 0.75)
          - bilinearSample(rawLogR, w, h, sx - nx * 0.75, sy - ny * 0.75);
        const dg = bilinearSample(rawLogG, w, h, sx + nx * 0.75, sy + ny * 0.75)
          - bilinearSample(rawLogG, w, h, sx - nx * 0.75, sy - ny * 0.75);
        const db = bilinearSample(rawLogB, w, h, sx + nx * 0.75, sy + ny * 0.75)
          - bilinearSample(rawLogB, w, h, sx - nx * 0.75, sy - ny * 0.75);
        const signed = dr * RED + dg * GREEN + db * BLUE;
        const mag = Math.hypot(dr, dg, db);
        // Prefer edges whose brightness rises into the paper, while still permitting color-only contrast.
        const score = signed >= -0.02 ? mag + Math.max(0, signed) * 0.5 : mag * 0.45;
        if (score > bestGrad) {
          bestGrad = score;
          bestOff = off;
          bestSigned = signed;
        }
      }
      if (bestGrad > 0.06 && bestSigned >= -0.05) {
        pts.push({ s: (t - 0.5) * len, off: bestOff, strength: bestGrad });
      }
    }

    if (pts.length < 14) {
      refinedLines.push({ nx, ny, d: baseD, isBorder: false, votes: 0 });
      continue;
    }

    // RANSAC fit of `off = slope * s + intercept` to ignore shadows, fingers or text near the edge.
    let bestInliers: typeof pts = [];
    const stride = Math.max(1, Math.floor(pts.length / 18));
    for (let i = 0; i < pts.length; i += stride) {
      const p1 = pts[i]!;
      for (let j = i + stride; j < pts.length; j += stride) {
        const p2 = pts[j]!;
        if (Math.abs(p2.s - p1.s) < len * 0.12) continue;
        const slope = (p2.off - p1.off) / (p2.s - p1.s);
        if (Math.abs(slope) > 0.25) continue;
        const intercept = p1.off - slope * p1.s;
        const inliers = pts.filter((p) => Math.abs(p.off - (slope * p.s + intercept)) <= 1.5);
        if (inliers.length > bestInliers.length) bestInliers = inliers;
      }
    }

    if (bestInliers.length < Math.max(10, pts.length * 0.4)) {
      refinedLines.push({ nx, ny, d: baseD, isBorder: false, votes: 0 });
      continue;
    }

    let sw = 0;
    let ms = 0;
    let mo = 0;
    for (const p of bestInliers) {
      sw += p.strength;
      ms += p.strength * p.s;
      mo += p.strength * p.off;
    }
    ms /= sw;
    mo /= sw;
    let num = 0;
    let den = 0;
    for (const p of bestInliers) {
      num += p.strength * (p.s - ms) * (p.off - mo);
      den += p.strength * (p.s - ms) * (p.s - ms);
    }
    const slope = den > 1e-6 ? num / den : 0;
    const intercept = mo - slope * ms;

    const tx = dx / len;
    const ty = dy / len;
    const pStart = { x: midX - tx * (len * 0.5) + nx * (intercept - slope * (len * 0.5)), y: midY - ty * (len * 0.5) + ny * (intercept - slope * (len * 0.5)) };
    const pEnd = { x: midX + tx * (len * 0.5) + nx * (intercept + slope * (len * 0.5)), y: midY + ty * (len * 0.5) + ny * (intercept + slope * (len * 0.5)) };
    const rdx = pEnd.x - pStart.x;
    const rdy = pEnd.y - pStart.y;
    const rlen = Math.hypot(rdx, rdy);
    if (rlen < 4) {
      refinedLines.push({ nx, ny, d: baseD, isBorder: false, votes: 0 });
      continue;
    }
    const rnx = -rdy / rlen;
    const rny = rdx / rlen;
    refinedLines.push({ nx: rnx, ny: rny, d: rnx * pStart.x + rny * pStart.y, isBorder: false, votes: 0 });
  }

  const corners: PagePoint[] = [];
  for (let i = 0; i < 4; i += 1) {
    const p = intersectLines(refinedLines[(i + 3) % 4]!, refinedLines[i]!);
    if (!p) return quad;
    corners.push(p);
  }
  const ordered = orderCornersClockwise([corners[0]!, corners[1]!, corners[2]!, corners[3]!]);
  return isRenderableQuad(ordered) && quadInteriorAnglesValid(ordered) ? ordered : quad;
}

/** `quad` with the sides that lie on the photo moved toward its middle: the paper's edge pixel is half table, and would be a dark rim. */
function insetSides(quad: QuadCorners, isBorderSide: readonly [boolean, boolean, boolean, boolean], by: number): QuadCorners {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
  const lines = quad.map((a, side): LineModel => {
    const b = quad[(side + 1) % 4]!;
    const len = Math.max(1e-6, Math.hypot(b.x - a.x, b.y - a.y));
    const nx = (a.y - b.y) / len;
    const ny = (b.x - a.x) / len;
    const inward = nx * (cx - a.x) + ny * (cy - a.y) < 0 ? -1 : 1;
    return { nx, ny, d: nx * a.x + ny * a.y + (isBorderSide[side] ? 0 : by * inward), isBorder: isBorderSide[side]!, votes: 0 };
  });
  const [p0, p1, p2, p3] = lines.map((line, side) => intersectLines(lines[(side + 3) % 4]!, line));
  return p0 && p1 && p2 && p3 ? [p0, p1, p2, p3] : quad;
}

/** True when at least one side of `corners` runs flush along a photo border (a cut-off page or full-frame selection). */
export function hasClippedBorderSide(corners: PageCorners): boolean {
  const eps = 0.003;
  for (let i = 0; i < 4; i += 1) {
    const a = corners[i]!;
    const b = corners[(i + 1) % 4]!;
    if (
      (a.x <= eps && b.x <= eps)
      || (a.x >= 1 - eps && b.x >= 1 - eps)
      || (a.y <= eps && b.y <= eps)
      || (a.y >= 1 - eps && b.y >= 1 - eps)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Estimates the true aspect ratio of a rectangle from its four projected corners (Zhang & He 2004).
 *
 * Solving `k1*m1 - k2*m2 + k3*m3 = m0` recovers the relative corner depths independently of focal length `f`, then
 * orthogonality of adjacent edges yields `f^2` in closed form whenever the page has 2-point perspective. Under pure
 * fronto-parallel or 1-point perspective where `f` is under-constrained, a typical smartphone focal length keeps the
 * aspect recovery accurate without blow-up. A page that is nearly A4, Letter or a card gets that shape, unless the photo
 * border cuts a side off: then the visible part keeps its own.
 */
export function estimatePageShape(
  corners: PageCorners,
  srcWidth: number,
  srcHeight: number,
  maxEdge = 8192,
  whole = !hasClippedBorderSide(corners),
): PageShapeEstimate {
  const quad = denormalizeCorners(corners, srcWidth, srcHeight);
  const [p0, p1, p2, p3] = quad;
  const cx = srcWidth * 0.5;
  const cy = srcHeight * 0.5;

  const u0 = p0.x - cx;
  const v0 = p0.y - cy;
  const u1 = p1.x - cx;
  const v1 = p1.y - cy;
  const u2 = p2.x - cx;
  const v2 = p2.y - cy;
  const u3 = p3.x - cx;
  const v3 = p3.y - cy;

  const topLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const bottomLen = Math.hypot(p2.x - p3.x, p2.y - p3.y);
  const leftLen = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const rightLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const fallbackAspect = Math.max(topLen, bottomLen) / Math.max(1, Math.max(leftLen, rightLen));

  // Solve M * [k1, k2, k3]^T = [u0, v0, 1]^T where columns of M are [m1, -m2, m3].
  const a00 = u1, a01 = -u2, a02 = u3;
  const a10 = v1, a11 = -v2, a12 = v3;
  const a20 = 1, a21 = -1, a22 = 1;
  const det = a00 * (a11 * a22 - a12 * a21) - a01 * (a10 * a22 - a12 * a20) + a02 * (a10 * a21 - a11 * a20);

  let rawAspect = fallbackAspect;
  if (Number.isFinite(det) && Math.abs(det) > 1e-6) {
    const k1 = (u0 * (a11 * a22 - a12 * a21) - a01 * (v0 * a22 - a12 * 1) + a02 * (v0 * a21 - a11 * 1)) / det;
    const k2 = (a00 * (v0 * a22 - a12 * 1) - u0 * (a10 * a22 - a12 * a20) + a02 * (a10 * 1 - v0 * a20)) / det;
    const k3 = (a00 * (a11 * 1 - v0 * a21) - a01 * (a10 * 1 - v0 * a20) + u0 * (a10 * a21 - a11 * a20)) / det;

    if (k1 > 0.05 && k2 > 0.05 && k3 > 0.05) {
      const tx = k1 * u1 - u0;
      const ty = k1 * v1 - v0;
      const lx = k3 * u3 - u0;
      const ly = k3 * v3 - v0;
      const kt = k1 - 1;
      const kl = k3 - 1;
      const denomF = kt * kl;
      const diag = Math.hypot(srcWidth, srcHeight);
      let f2 = (0.88 * Math.max(srcWidth, srcHeight)) ** 2;

      if (Math.abs(denomF) > 1e-4) {
        const solvedF2 = -(tx * lx + ty * ly) / denomF;
        if (Number.isFinite(solvedF2) && solvedF2 >= (0.45 * diag) ** 2 && solvedF2 <= (3.2 * diag) ** 2) {
          f2 = solvedF2;
        }
      }

      const w3d = Math.sqrt(tx * tx + ty * ty + kt * kt * f2);
      const h3d = Math.sqrt(lx * lx + ly * ly + kl * kl * f2);
      if (w3d > 1e-3 && h3d > 1e-3) {
        const computed = w3d / h3d;
        if (Number.isFinite(computed) && computed > 0.15 && computed < 6.5) {
          rawAspect = computed;
        }
      }
    }
  }

  const portrait = rawAspect <= 1;
  const rawShortOverLong = portrait ? rawAspect : 1 / rawAspect;

  let matched: PageMatchedShape = null;
  let aspect = rawAspect;

  if (whole) {
    let bestErr = SHAPE_SNAP_TOLERANCE;
    for (const std of STANDARD_SHAPES) {
      const err = Math.abs(Math.log(rawShortOverLong / std.shortOverLong));
      if (err < bestErr) {
        bestErr = err;
        matched = std.id;
        aspect = portrait ? std.shortOverLong : 1 / std.shortOverLong;
      }
    }
  }

  // Size output pixels to preserve full native detail along the nearest (longest) projected edge without inflating unnecessarily.
  const baseW = Math.max(16, Math.max(topLen, bottomLen));
  const baseH = Math.max(16, Math.max(leftLen, rightLen));
  let outW: number;
  let outH: number;
  if (baseW / aspect >= baseH) {
    outW = Math.round(baseW);
    outH = Math.round(outW / aspect);
  } else {
    outH = Math.round(baseH);
    outW = Math.round(outH * aspect);
  }

  const cap = Math.min(maxEdge, Math.max(1200, Math.round(Math.max(srcWidth, srcHeight) * 1.25)));
  const maxOut = Math.max(outW, outH);
  if (maxOut > cap) {
    const down = cap / maxOut;
    outW = Math.max(16, Math.round(outW * down));
    outH = Math.max(16, Math.round(outH * down));
  }

  return {
    width: Math.max(16, outW),
    height: Math.max(16, outH),
    aspect: outW / Math.max(1, outH),
    rawAspect,
    matched,
    portrait,
  };
}

/**
 * Automatically finds the four corners of a photographed page on a table, even under angle, hand shadows, yellow light,
 * or with one or two edges cut off by the photo border.
 */
export function detectPageCorners(img: RgbaImage): DetectedPage {
  if (img.width < 32 || img.height < 32) {
    const corners = fullFrameCorners();
    return { corners, found: false, confidence: 0, shape: estimatePageShape(corners, img.width, img.height) };
  }

  const small = downsampleRgba(img, DETECT_MAX_EDGE);
  const { width: w, height: h, data: sData } = small;
  const total = w * h;

  const logR = new Float32Array(total);
  const logG = new Float32Array(total);
  const logB = new Float32Array(total);
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    logR[i] = Math.log(sData[p]! + 8);
    logG[i] = Math.log(sData[p + 1]! + 8);
    logB[i] = Math.log(sData[p + 2]! + 8);
  }

  // Lightly smoothed unclosed channels for edge sharpness checks and final sub-pixel corner refinement.
  const smoothLogR = boxBlurSeparable(logR, w, h, 1);
  const smoothLogG = boxBlurSeparable(logG, w, h, 1);
  const smoothLogB = boxBlurSeparable(logB, w, h, 1);

  // Morphologically closed channels erase text, tables, and wood grain while keeping the outer paper boundary intact.
  const closeRadius = Math.max(4, Math.min(10, Math.round(Math.min(w, h) * 0.018)));
  const clR = boxBlurSeparable(minFilterSeparable(maxFilterSeparable(logR, w, h, closeRadius), w, h, closeRadius), w, h, 1);
  const clG = boxBlurSeparable(minFilterSeparable(maxFilterSeparable(logG, w, h, closeRadius), w, h, closeRadius), w, h, 1);
  const clB = boxBlurSeparable(minFilterSeparable(maxFilterSeparable(logB, w, h, closeRadius), w, h, closeRadius), w, h, 1);
  const clY = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    clY[i] = clR[i]! * RED + clG[i]! * GREEN + clB[i]! * BLUE;
  }

  const grad = computeLogGradients(clR, clG, clB, w, h);
  const nms = nonMaxSuppress(grad.mag, grad.nx, grad.ny, w, h);
  const edgeThresh = Math.max(0.042, Math.min(0.18, quantileOf(grad.mag, 0.85)));

  const lines = extractCandidateLines(nms, grad.nx, grad.ny, w, h, edgeThresh);

  // Build valid opposite-line pairs (normals within 42 degrees, separated across the image).
  interface LinePair {
    readonly a: LineModel;
    readonly b: LineModel;
    readonly nx: number;
    readonly ny: number;
  }
  const pairs: LinePair[] = [];
  const minSep = Math.min(w, h) * 0.1;
  const maxOppAngle = (42 * Math.PI) / 180;
  const midX = w * 0.5;
  const midY = h * 0.5;

  for (let i = 0; i < lines.length; i += 1) {
    const la = lines[i]!;
    for (let j = i + 1; j < lines.length; j += 1) {
      const lb = lines[j]!;
      if (lineAngleDiff(la, lb) > maxOppAngle) continue;
      const sign = la.nx * lb.nx + la.ny * lb.ny >= 0 ? 1 : -1;
      const sep = Math.abs(
        (la.nx * midX + la.ny * midY - la.d) - sign * (lb.nx * midX + lb.ny * midY - lb.d),
      );
      if (sep < minSep) continue;
      const mx = la.nx + sign * lb.nx;
      const my = la.ny + sign * lb.ny;
      const ml = Math.hypot(mx, my) || 1;
      pairs.push({ a: la, b: lb, nx: mx / ml, ny: my / ml });
    }
  }

  let bestScore = 0;
  let bestQuad: QuadCorners | null = null;
  let bestBorderFlags: readonly [boolean, boolean, boolean, boolean] = [false, false, false, false];
  const imgArea = w * h;
  const minX = -w * MAX_CORNER_OVERHANG;
  const maxX = w * (1 + MAX_CORNER_OVERHANG);
  const minY = -h * MAX_CORNER_OVERHANG;
  const maxY = h * (1 + MAX_CORNER_OVERHANG);

  // Evaluate candidate convex quadrilaterals formed by intersecting two roughly orthogonal pairs of opposite lines.
  const minAdjAngle = (42 * Math.PI) / 180;
  for (let i = 0; i < pairs.length; i += 1) {
    const p1 = pairs[i]!;
    for (let j = i + 1; j < pairs.length; j += 1) {
      const p2 = pairs[j]!;
      const adjCos = Math.abs(p1.nx * p2.nx + p1.ny * p2.ny);
      if (Math.acos(Math.min(1, adjCos)) < minAdjAngle) continue;

      const borderCount = Number(p1.a.isBorder) + Number(p1.b.isBorder) + Number(p2.a.isBorder) + Number(p2.b.isBorder);
      // Require at least 2 real detected page edges (so 1- or 2-edge cut-off pages work, but pure image frame never dominates).
      if (borderCount > 2) continue;
      // Never combine two opposite photo borders (e.g. left + right around a horizon or table edge in a regular photo).
      if ((p1.a.isBorder && p1.b.isBorder) || (p2.a.isBorder && p2.b.isBorder)) continue;

      const c0 = intersectLines(p1.a, p2.a);
      const c1 = intersectLines(p1.a, p2.b);
      const c2 = intersectLines(p1.b, p2.b);
      const c3 = intersectLines(p1.b, p2.a);
      if (!c0 || !c1 || !c2 || !c3) continue;

      const rawPts = [c0, c1, c2, c3] as const;
      if (rawPts.some((pt) => pt.x < minX || pt.x > maxX || pt.y < minY || pt.y > maxY)) continue;

      const quad = orderCornersClockwise(rawPts);
      if (!isRenderableQuad(quad) || !quadInteriorAnglesValid(quad)) continue;
      const area = quadArea(quad);
      const minAreaShare = borderCount === 2 ? 0.24 : MIN_PAGE_AREA_SHARE;
      if (area < imgArea * minAreaShare || area > imgArea * 1.08) continue;

      // Reject extreme panoramic slivers when synthetic photo borders are involved (a regular photo's floor/horizon strip).
      if (borderCount >= 1) {
        const topL = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y);
        const botL = Math.hypot(quad[2].x - quad[3].x, quad[2].y - quad[3].y);
        const leftL = Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y);
        const rightL = Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y);
        const quadRatio = Math.max(topL, botL) / Math.max(1, Math.max(leftL, rightL));
        if (quadRatio < 0.25 || quadRatio > 4.0) continue;
      }

      // Match each ordered side back to whether it came from a synthetic photo border.
      const sideLines = [p1.a, p1.b, p2.a, p2.b];
      const sideIsBorder: [boolean, boolean, boolean, boolean] = [false, false, false, false];
      for (let s = 0; s < 4; s += 1) {
        const a = quad[s]!;
        const b = quad[(s + 1) % 4]!;
        let matchedBorder = false;
        let bestErr = Infinity;
        for (const sl of sideLines) {
          const err = Math.abs(sl.nx * a.x + sl.ny * a.y - sl.d) + Math.abs(sl.nx * b.x + sl.ny * b.y - sl.d);
          if (err < bestErr) {
            bestErr = err;
            matchedBorder = sl.isBorder;
          }
        }
        sideIsBorder[s] = matchedBorder;
      }

      // Sample interior closed log-RGB to know what this candidate's paper looks like.
      const intY: number[] = [];
      const intRG: number[] = [];
      const intGB: number[] = [];
      for (let gy = 1; gy <= 4; gy += 1) {
        const v = gy / 5;
        for (let gx = 1; gx <= 4; gx += 1) {
          const u = gx / 5;
          const px = (1 - u) * (1 - v) * quad[0].x + u * (1 - v) * quad[1].x + u * v * quad[2].x + (1 - u) * v * quad[3].x;
          const py = (1 - u) * (1 - v) * quad[0].y + u * (1 - v) * quad[1].y + u * v * quad[2].y + (1 - u) * v * quad[3].y;
          if (px < 1 || px >= w - 1 || py < 1 || py >= h - 1) continue;
          const sr = bilinearSample(clR, w, h, px, py);
          const sg = bilinearSample(clG, w, h, px, py);
          const sb = bilinearSample(clB, w, h, px, py);
          intY.push(sr * RED + sg * GREEN + sb * BLUE);
          intRG.push(sr - sg);
          intGB.push(sg - sb);
        }
      }
      if (intY.length < 6) continue;
      const paperY = quantileOf(intY, 0.72);
      const paperRG = quantileOf(intRG, 0.5);
      const paperGB = quantileOf(intGB, 0.5);

      const qcx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
      const qcy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
      const sideScores: number[] = [];
      let realSidesSupported = 0;
      let continuingEnds = 0;

      for (let s = 0; s < 4; s += 1) {
        const a = quad[s]!;
        const b = quad[(s + 1) % 4]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 12) {
          sideScores.push(0);
          continue;
        }
        let nx = -dy / len;
        let ny = dx / len;
        if (nx * (qcx - (a.x + b.x) * 0.5) + ny * (qcy - (a.y + b.y) * 0.5) < 0) {
          nx = -nx;
          ny = -ny;
        }

        const nSamples = 32;
        if (sideIsBorder[s]) {
          // A cut-off side on the photo border is valid only when pixels right inside that edge match the page's paper
          // chromaticity and stay continuous with the page just behind the border (allowing deep hand shadows).
          let paperMatch = 0;
          let seen = 0;
          for (let k = 0; k < nSamples; k += 1) {
            const t = 0.08 + (0.84 * k) / (nSamples - 1);
            const px = a.x + dx * t + nx * 4;
            const py = a.y + dy * t + ny * 4;
            if (px < 1 || px >= w - 1 || py < 1 || py >= h - 1) continue;
            seen += 1;
            const sr = bilinearSample(clR, w, h, px, py);
            const sg = bilinearSample(clG, w, h, px, py);
            const sb = bilinearSample(clB, w, h, px, py);
            const sy = sr * RED + sg * GREEN + sb * BLUE;
            const ix = Math.max(1, Math.min(w - 2, px + nx * 16));
            const iy = Math.max(1, Math.min(h - 2, py + ny * 16));
            const innerY = bilinearSample(clY, w, h, ix, iy);
            const chromaErr = Math.hypot((sr - sg) - paperRG, (sg - sb) - paperGB);
            if (sy >= paperY - 1.25 && chromaErr < 0.22 && Math.abs(sy - innerY) < 0.38) paperMatch += 1;
          }
          const frac = seen > 0 ? paperMatch / seen : 0;
          // Strictly lower ceiling than a crisp real edge (even on an off-white desk) so a border never steals a real edge.
          sideScores.push(frac >= 0.65 ? frac * 0.46 : frac * 0.12);
          continue;
        }

        let supported = 0;
        let stepSum = 0;
        let sameOutside = 0;
        let sharpSamples = 0;
        let sharpChecked = 0;
        let shadowLikeOutside = 0;
        let seen = 0;
        const probe = Math.max(6, Math.min(11, closeRadius + 2));

        for (let k = 0; k < nSamples; k += 1) {
          const t = 0.06 + (0.88 * k) / (nSamples - 1);
          const px = a.x + dx * t;
          const py = a.y + dy * t;
          if (px < 3 || px >= w - 3 || py < 3 || py >= h - 3) continue;
          seen += 1;

          // Peak aligned gradient within ±2px perpendicular to the line.
          let peak = 0;
          for (let off = -2; off <= 2; off += 1) {
            const sx = px + nx * off;
            const sy = py + ny * off;
            if (sx < 1 || sx >= w - 1 || sy < 1 || sy >= h - 1) continue;
            const ix = Math.round(sx);
            const iy = Math.round(sy);
            const idx = iy * w + ix;
            const m = grad.mag[idx]!;
            if (m > peak) {
              const align = Math.abs(grad.nx[idx]! * nx + grad.ny[idx]! * ny);
              if (align >= 0.85) peak = m;
            }
          }
          if (peak >= edgeThresh * 0.72) supported += 1;

          const ix = px + nx * probe;
          const iy = py + ny * probe;
          const ox = px - nx * probe;
          const oy = py - ny * probe;
          if (ix >= 1 && ix < w - 1 && iy >= 1 && iy < h - 1 && ox >= 1 && ox < w - 1 && oy >= 1 && oy < h - 1) {
            const inR = bilinearSample(clR, w, h, ix, iy);
            const inG = bilinearSample(clG, w, h, ix, iy);
            const inB = bilinearSample(clB, w, h, ix, iy);
            const outR = bilinearSample(clR, w, h, ox, oy);
            const outG = bilinearSample(clG, w, h, ox, oy);
            const outB = bilinearSample(clB, w, h, ox, oy);
            const inY = inR * RED + inG * GREEN + inB * BLUE;
            const outY = outR * RED + outG * GREEN + outB * BLUE;
            const lumaStep = inY - outY;
            const dRG = (outR - outG) - (inR - inG);
            const dGB = (outG - outB) - (inG - inB);
            const chromaStep = Math.hypot(dRG, dGB);
            const warmCool = (dRG + dGB) * 0.7071;
            const ortho = (dRG - dGB) * 0.7071;

            // Illumination-invariant check: printed inner borders have matching brightness & chromaticity outside,
            // while shadows on bare paper darken with neutral or slightly cool chromaticity and a soft penumbra.
            const outPaperChroma = Math.hypot((outR - outG) - paperRG, (outG - outB) - paperGB);
            if (Math.abs(lumaStep) < 0.06 && chromaStep < 0.06) {
              sameOutside += 1;
            } else if (lumaStep > 0.14 && warmCool <= 0.015 && Math.abs(ortho) < 0.065 && outPaperChroma < 0.16) {
              shadowLikeOutside += 1;
            }

            // Sharpness on unclosed log-RGB separates razor-sharp paper boundaries from soft hand/phone shadow penumbras.
            const s2xIn = px + nx * 2;
            const s2yIn = py + ny * 2;
            const s2xOut = px - nx * 2;
            const s2yOut = py - ny * 2;
            if (s2xIn >= 1 && s2xIn < w - 1 && s2yIn >= 1 && s2yIn < h - 1 && s2xOut >= 1 && s2xOut < w - 1 && s2yOut >= 1 && s2yOut < h - 1) {
              const s2R = bilinearSample(smoothLogR, w, h, s2xIn, s2yIn) - bilinearSample(smoothLogR, w, h, s2xOut, s2yOut);
              const s2G = bilinearSample(smoothLogG, w, h, s2xIn, s2yIn) - bilinearSample(smoothLogG, w, h, s2xOut, s2yOut);
              const s2B = bilinearSample(smoothLogB, w, h, s2xIn, s2yIn) - bilinearSample(smoothLogB, w, h, s2xOut, s2yOut);
              const step2 = Math.hypot(s2R, s2G, s2B);
              const stepWide = Math.hypot(inR - outR, inG - outG, inB - outB);
              if (stepWide > 0.05) {
                sharpChecked += 1;
                if (step2 >= stepWide * 0.56) sharpSamples += 1;
              }
            }

            // Cap luma reward so a deep hand shadow on paper never outscores a clean light-desk paper boundary,
            // while rewarding warm/chromatic material boundaries (wood, oak, colored desks) that shadows cannot mimic.
            const lumaReward = Math.min(0.28, Math.max(0, lumaStep) * 1.65);
            const materialChroma = Math.max(0, warmCool) * 1.45 + Math.abs(ortho) * 1.15;
            stepSum += lumaStep >= -0.04
              ? Math.min(0.52, lumaReward + materialChroma + Math.min(0.1, chromaStep * 0.35))
              : -0.35;
          }
        }

        if (seen < 6) {
          sideScores.push(0);
          continue;
        }
        const supportFrac = supported / seen;
        const avgStep = stepSum / seen;
        const outsideSameFrac = sameOutside / seen;
        const sharpFrac = sharpChecked >= 4 ? sharpSamples / sharpChecked : 0.7;
        const shadowOutsideFrac = shadowLikeOutside / seen;
        if (supportFrac >= 0.42 && outsideSameFrac < 0.65) realSidesSupported += 1;

        // Penalize soft penumbra edges (especially when outside chromaticity matches shadowed paper).
        const sharpFactor = sharpFrac >= 0.55
          ? 1
          : Math.max(shadowOutsideFrac > 0.4 ? 0.22 : 0.42, 0.35 + sharpFrac * 1.15);
        // Strongly penalize lines whose outside matches the interior paper (printed inner tables/margins).
        const outerGuard = Math.max(0.08, 1 - outsideSameFrac * 1.15);
        const sideScore = supportFrac * Math.max(0.1, 0.52 + avgStep) * outerGuard * sharpFactor;
        sideScores.push(sideScore);

        // Outward T/X-junction check: real page edges terminate cleanly at corners, whereas a cast shadow cutting across
        // a page leaves both the shadow line itself (onto the table) and the truncated adjacent paper edges continuing
        // past the fake corners.
        const tx = dx / len;
        const ty = dy / len;
        const maxExt = Math.min(34, Math.max(18, len * 0.28));
        for (const end of [0, 1] as const) {
          const origin = end === 0 ? a : b;
          const dirX = end === 0 ? -tx : tx;
          const dirY = end === 0 ? -ty : ty;
          let extSeen = 0;
          let extHits = 0;
          for (let stepIdx = 0; stepIdx < 5; stepIdx += 1) {
            const dist = 7 + ((maxExt - 7) * stepIdx) / 4;
            const ex = origin.x + dirX * dist;
            const ey = origin.y + dirY * dist;
            if (ex < probe + 2 || ex >= w - probe - 2 || ey < probe + 2 || ey >= h - probe - 2) continue;
            extSeen += 1;
            let peak = 0;
            for (let off = -2; off <= 2; off += 1) {
              const ix = Math.round(ex + nx * off);
              const iy = Math.round(ey + ny * off);
              if (ix < 1 || ix >= w - 1 || iy < 1 || iy >= h - 1) continue;
              const idx = iy * w + ix;
              const m = grad.mag[idx]!;
              if (m > peak && Math.abs(grad.nx[idx]! * nx + grad.ny[idx]! * ny) >= 0.85) peak = m;
            }
            if (peak >= Math.max(0.048, edgeThresh * 0.8)) {
              const eInY = bilinearSample(clY, w, h, ex + nx * probe, ey + ny * probe);
              const eOutY = bilinearSample(clY, w, h, ex - nx * probe, ey - ny * probe);
              if (eInY - eOutY >= 0.05) extHits += 1;
            }
          }
          if (extSeen >= 3 && extHits / extSeen >= 0.55) {
            continuingEnds += 1;
          }
        }
      }

      const realCount = 4 - borderCount;
      if (realSidesSupported < realCount) continue;
      const minSide = Math.min(...sideScores);
      if (minSide < 0.2) continue;
      if (borderCount >= 1) {
        let minRealSide = Infinity;
        for (let s = 0; s < 4; s += 1) {
          if (!sideIsBorder[s] && sideScores[s]! < minRealSide) minRealSide = sideScores[s]!;
        }
        if (minRealSide < (borderCount === 2 ? 0.58 : 0.36)) continue;
      }
      const meanSide = (sideScores[0]! + sideScores[1]! + sideScores[2]! + sideScores[3]!) * 0.25;
      const areaBonus = 0.78 + 0.22 * Math.sqrt(Math.min(1, area / imgArea));
      const cornerClosure = Math.max(0.32, 1 - continuingEnds * 0.16);
      const score = (meanSide * 0.65 + minSide * 0.35) * areaBonus * cornerClosure;
      const minRequiredScore = borderCount === 2 ? 0.54 : borderCount === 1 ? 0.44 : 0.34;
      if (score < minRequiredScore) continue;

      if (score > bestScore) {
        bestScore = score;
        bestQuad = quad;
        bestBorderFlags = [sideIsBorder[0], sideIsBorder[1], sideIsBorder[2], sideIsBorder[3]];
      }
    }
  }

  if (!bestQuad || bestScore < 0.34) {
    const corners = fullFrameCorners();
    return {
      corners,
      found: false,
      confidence: bestScore,
      shape: estimatePageShape(corners, img.width, img.height),
    };
  }

  const refined = insetSides(refineQuadEdges(bestQuad, bestBorderFlags, smoothLogR, smoothLogG, smoothLogB, w, h), bestBorderFlags, EDGE_INSET);
  // Working-grid pixel `i` is centered at `(i + 0.5) / w`; preserve exact 0 and 1 for cut-off border edges.
  const toImgNorm = (val: number, len: number): number => {
    if (Math.abs(val) < 0.6) return 0;
    if (Math.abs(val - (len - 1)) < 0.6) return 1;
    return Math.max(-MAX_CORNER_OVERHANG, Math.min(1 + MAX_CORNER_OVERHANG, (val + 0.5) / len));
  };
  const normalized: PageCorners = [
    { x: toImgNorm(refined[0].x, w), y: toImgNorm(refined[0].y, h) },
    { x: toImgNorm(refined[1].x, w), y: toImgNorm(refined[1].y, h) },
    { x: toImgNorm(refined[2].x, w), y: toImgNorm(refined[2].y, h) },
    { x: toImgNorm(refined[3].x, w), y: toImgNorm(refined[3].y, h) },
  ];

  const hasClippedBorder = bestBorderFlags.some(Boolean);
  return {
    corners: normalized,
    found: true,
    confidence: Math.min(1, bestScore),
    shape: estimatePageShape(normalized, img.width, img.height, 8192, !hasClippedBorder),
  };
}

/**
 * Unwarps the perspective quadrilateral defined by `corners` onto an upright rectangle `(outWidth × outHeight)`
 * (or a sub-rectangle `region` of that output for fast 100% viewport previews).
 *
 * Uses exact `homographyFromRect` with incremental scanline projection and bilinear sampling: fast enough for 12 MP
 * well under a second and completely free of ringing or doubled edges around small 7-point strokes. Any source sample
 * past the photo border (from a slightly clipped corner) clamps cleanly to the nearest photo edge pixel.
 */
export function warpPagePerspective(
  src: RgbaImage,
  corners: PageCorners,
  outWidth: number,
  outHeight: number,
  onProgress?: (fraction: number) => void,
  region?: PageWarpRegion,
): RgbaImage {
  const fullW = Math.max(1, Math.round(outWidth));
  const fullH = Math.max(1, Math.round(outHeight));
  const rx = region ? Math.max(0, Math.min(fullW - 1, Math.floor(region.x))) : 0;
  const ry = region ? Math.max(0, Math.min(fullH - 1, Math.floor(region.y))) : 0;
  const w = region ? Math.max(1, Math.min(fullW - rx, Math.round(region.width))) : fullW;
  const h = region ? Math.max(1, Math.min(fullH - ry, Math.round(region.height))) : fullH;
  const out = new Uint8ClampedArray(w * h * 4);
  const quad = denormalizeCorners(corners, src.width, src.height);
  const H = homographyFromRect(fullW, fullH, quad);
  if (!H) {
    out.fill(255);
    return { width: w, height: h, data: out };
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  const sw = src.width;
  const sh = src.height;
  const maxX = sw - 1.0001;
  const maxY = sh - 1.0001;
  const sData = src.data;
  const rowStride = sw * 4;
  const progressStep = Math.max(64, Math.floor(h / 16));
  const xStart = rx + 0.5;

  for (let y = 0; y < h; y += 1) {
    if (onProgress && y % progressStep === 0) onProgress(y / h);
    const yc = ry + y + 0.5;
    let numX = h0 * xStart + h1 * yc + h2;
    let numY = h3 * xStart + h4 * yc + h5;
    let den = h6 * xStart + h7 * yc + h8;
    let dst = y * w * 4;

    for (let x = 0; x < w; x += 1, dst += 4) {
      const invW = den > 1e-6 ? 1 / den : 0;
      let sx = numX * invW - 0.5;
      let sy = numY * invW - 0.5;
      numX += h0;
      numY += h3;
      den += h6;

      if (sx < 0) sx = 0;
      else if (sx > maxX) sx = maxX;
      if (sy < 0) sy = 0;
      else if (sy > maxY) sy = maxY;

      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const ifx = 1 - fx;
      const ify = 1 - fy;

      const w00 = ifx * ify;
      const w10 = fx * ify;
      const w01 = ifx * fy;
      const w11 = fx * fy;

      const i00 = y0 * rowStride + x0 * 4;
      const i10 = x0 + 1 < sw ? i00 + 4 : i00;
      const i01 = y0 + 1 < sh ? i00 + rowStride : i00;
      const i11 = x0 + 1 < sw ? i01 + 4 : i01;

      out[dst] = sData[i00]! * w00 + sData[i10]! * w10 + sData[i01]! * w01 + sData[i11]! * w11 + 0.5;
      out[dst + 1] = sData[i00 + 1]! * w00 + sData[i10 + 1]! * w10 + sData[i01 + 1]! * w01 + sData[i11 + 1]! * w11 + 0.5;
      out[dst + 2] = sData[i00 + 2]! * w00 + sData[i10 + 2]! * w10 + sData[i01 + 2]! * w01 + sData[i11 + 2]! * w11 + 0.5;
      out[dst + 3] = 255;
    }
  }
  onProgress?.(1);
  return { width: w, height: h, data: out };
}
