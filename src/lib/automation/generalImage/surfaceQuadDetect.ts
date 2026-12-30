import { applyHomography, homographyFromUnitSquare, type QuadCorners } from '@/lib/homography';
import type { BrandMarkBox } from '@/lib/marketplace/brandMarks';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { Point } from '@/model/types';

interface NormalLine {
  readonly nx: number;
  readonly ny: number;
  readonly rho: number;
  readonly angleDeg: number;
  readonly weight: number;
}

interface FittedLine {
  readonly normalX: number;
  readonly normalY: number;
  readonly offset: number;
}

const RELAXED_STRONG_FLOOR = 5;
const CHROMA_EDGE_WEIGHT = 0.7;
const ANGLE_BINS = 180;
const COS_TABLE = /* @__PURE__ */ Float64Array.from({ length: ANGLE_BINS }, (_, i) => Math.cos(i * Math.PI / ANGLE_BINS));
const SIN_TABLE = /* @__PURE__ */ Float64Array.from({ length: ANGLE_BINS }, (_, i) => Math.sin(i * Math.PI / ANGLE_BINS));

function srgbLuma(data: Uint8Array, offset: number): number {
  return 0.2126 * data[offset]! + 0.7152 * data[offset + 1]! + 0.0722 * data[offset + 2]!;
}

function cross2(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function intersectNormalLines(a: NormalLine, b: NormalLine, cx: number, cy: number): Point | null {
  const det = a.nx * b.ny - b.nx * a.ny;
  if (Math.abs(det) < 0.2) return null;
  return {
    x: cx + (a.rho * b.ny - b.rho * a.ny) / det,
    y: cy + (a.nx * b.rho - b.nx * a.rho) / det,
  };
}

function intersectFittedLines(a: FittedLine, b: FittedLine): Point | null {
  const det = a.normalX * b.normalY - b.normalX * a.normalY;
  if (Math.abs(det) < 1e-4) return null;
  return {
    x: (a.offset * b.normalY - b.offset * a.normalY) / det,
    y: (a.normalX * b.offset - b.normalX * a.offset) / det,
  };
}

function isGenuinelyTiltedQuad(corners: QuadCorners, minDim: number): boolean {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of corners) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const rect: readonly Point[] = [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
  const minDev = Math.max(2.5, minDim * 0.025);
  let maxDev = 0;
  for (let i = 0; i < 4; i++) {
    const dev = Math.hypot(corners[i]!.x - rect[i]!.x, corners[i]!.y - rect[i]!.y);
    if (dev > maxDev) maxDev = dev;
  }
  if (maxDev < minDev) return false;
  // Require at least one edge to deviate from horizontal/vertical by >= ~2.6 deg.
  let maxTilt = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % 4]!;
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const major = Math.max(dx, dy);
    const minor = Math.min(dx, dy);
    if (major > 0) maxTilt = Math.max(maxTilt, minor / major);
  }
  return maxTilt >= 0.045;
}

function validateQuadGeometry(
  corners: QuadCorners,
  boundsW: number,
  boundsH: number,
  originX: number,
  originY: number,
): { readonly areaRatio: number } | null {
  const minDim = Math.min(boundsW, boundsH);
  const minEdge = Math.max(16, minDim * 0.22);
  for (const p of corners) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    if (p.x < originX + 1 || p.x > originX + boundsW - 1 || p.y < originY + 1 || p.y > originY + boundsH - 1) {
      return null;
    }
  }
  const lengths = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    const prev = corners[(i + 3) % 4]!;
    const curr = corners[i]!;
    const next = corners[(i + 1) % 4]!;
    if (cross2(prev, curr, next) <= 0) return null;
    const len = Math.hypot(next.x - curr.x, next.y - curr.y);
    if (len < minEdge) return null;
    lengths[i] = len;
  }
  // Reject extreme wedges and overly skewed non-planar silhouettes.
  for (let i = 0; i < 4; i++) {
    const prev = corners[(i + 3) % 4]!;
    const curr = corners[i]!;
    const next = corners[(i + 1) % 4]!;
    const ux = prev.x - curr.x, uy = prev.y - curr.y;
    const vx = next.x - curr.x, vy = next.y - curr.y;
    const cosAngle = (ux * vx + uy * vy) / (lengths[(i + 3) % 4]! * lengths[i]!);
    if (Math.abs(cosAngle) > 0.67) return null;
  }
  const horizRatio = Math.min(lengths[0]!, lengths[2]!) / Math.max(lengths[0]!, lengths[2]!);
  const vertRatio = Math.min(lengths[1]!, lengths[3]!) / Math.max(lengths[1]!, lengths[3]!);
  if (horizRatio < 0.52 || vertRatio < 0.52) return null;
  const area = 0.5 * (
    Math.abs(cross2(corners[0], corners[1], corners[2]))
    + Math.abs(cross2(corners[0], corners[2], corners[3]))
  );
  const areaRatio = area / (boundsW * boundsH);
  if (areaRatio < 0.10) return null;
  if (!isGenuinelyTiltedQuad(corners, minDim)) return null;
  if (!homographyFromUnitSquare(corners)) return null;
  return { areaRatio };
}

type SideName = 'top' | 'bottom' | 'left' | 'right';
const SIDE_NAMES: readonly SideName[] = ['top', 'bottom', 'left', 'right'];

function sideOfEdgePixel(x: number, y: number, gx: number, gy: number, cx: number, cy: number): SideName {
  if (Math.abs(gy) >= Math.abs(gx)) return y < cy ? 'top' : 'bottom';
  return x < cx ? 'left' : 'right';
}

function smooth3x3(src: Float32Array, gw: number, gh: number): Float32Array {
  const tmp = new Float32Array(gw * gh);
  const out = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    for (let x = 0; x < gw; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < gw ? x + 1 : gw - 1;
      tmp[row + x] = (src[row + xm]! + 2 * src[row + x]! + src[row + xp]!) * 0.25;
    }
  }
  for (let y = 0; y < gh; y++) {
    const ym = (y > 0 ? y - 1 : 0) * gw;
    const yc = y * gw;
    const yp = (y + 1 < gh ? y + 1 : gh - 1) * gw;
    for (let x = 0; x < gw; x++) {
      out[yc + x] = (tmp[ym + x]! + 2 * tmp[yc + x]! + tmp[yp + x]!) * 0.25;
    }
  }
  return out;
}

/**
 * `relaxed` is the second-chance mode: gradients come from the strongest of the luma and the
 * three colour channels (chromatic edges with no luma step register) and the strong-edge floor
 * drops so a softly shadowed side can still vote. The first pass keeps the luma-only behaviour
 * unchanged, so every panel it finds is found exactly as before.
 */
function buildAnalysisGrid(source: RgbaImage, mask: Uint8Array, box: BrandMarkBox, relaxed: boolean) {
  const maxEdge = Math.max(box.width, box.height);
  const scale = maxEdge > 192 ? 192 / maxEdge : 1;
  const gw = Math.max(24, Math.round(box.width * scale));
  const gh = Math.max(24, Math.round(box.height * scale));
  const lum = new Float32Array(gw * gh);
  const chan = relaxed ? [new Float32Array(gw * gh), new Float32Array(gw * gh), new Float32Array(gw * gh)] : null;
  const valid = new Uint8Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    const sy0 = box.y + Math.floor(gy * box.height / gh);
    const sy1 = Math.max(sy0 + 1, box.y + Math.floor((gy + 1) * box.height / gh));
    for (let gx = 0; gx < gw; gx++) {
      const sx0 = box.x + Math.floor(gx * box.width / gw);
      const sx1 = Math.max(sx0 + 1, box.x + Math.floor((gx + 1) * box.width / gw));
      let sum = 0;
      let sumR = 0, sumG = 0, sumB = 0;
      let count = 0;
      let allValid = 1;
      for (let sy = sy0; sy < sy1; sy++) {
        const row = sy * source.width;
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = row + sx;
          const off = idx * 4;
          if (mask[idx] !== 255 || source.data[off + 3] !== 255) {
            allValid = 0;
          }
          sum += srgbLuma(source.data, off);
          if (chan) {
            sumR += source.data[off]!;
            sumG += source.data[off + 1]!;
            sumB += source.data[off + 2]!;
          }
          count++;
        }
      }
      const gi = gy * gw + gx;
      lum[gi] = count > 0 ? sum / count : 0;
      if (chan) {
        chan[0]![gi] = count > 0 ? sumR / count : 0;
        chan[1]![gi] = count > 0 ? sumG / count : 0;
        chan[2]![gi] = count > 0 ? sumB / count : 0;
      }
      valid[gi] = allValid ? 255 : 0;
    }
  }

  // Erode mask/box boundaries so selection box borders and protected notches never vote as image edges.
  const margin = Math.max(3, Math.round(Math.min(gw, gh) * 0.025));
  const interior = new Uint8Array(gw * gh);
  for (let y = margin; y < gh - margin; y++) {
    for (let x = margin; x < gw - margin; x++) {
      let ok = 1;
      for (let dy = -margin; dy <= margin && ok; dy++) {
        const row = (y + dy) * gw;
        for (let dx = -margin; dx <= margin; dx++) {
          if (!valid[row + x + dx]) {
            ok = 0;
            break;
          }
        }
      }
      interior[y * gw + x] = ok;
    }
  }

  // Light 3x3 binomial smooth suppresses pixel sensor noise before Sobel edge extraction.
  const smooth = smooth3x3(lum, gw, gh);
  const smoothChan = chan ? chan.map(c => smooth3x3(c, gw, gh)) : null;

  const gxArr = new Float32Array(gw * gh);
  const gyArr = new Float32Array(gw * gh);
  const magArr = new Float32Array(gw * gh);
  const strongFloor = relaxed ? RELAXED_STRONG_FLOOR : 14;
  const strongMags: number[] = [];
  const sideMags: Record<SideName, number[]> = { top: [], bottom: [], left: [], right: [] };
  const cxGrid = gw * 0.5;
  const cyGrid = gh * 0.5;

  for (let y = 1; y < gh - 1; y++) {
    const r0 = (y - 1) * gw;
    const r1 = y * gw;
    const r2 = (y + 1) * gw;
    for (let x = 1; x < gw - 1; x++) {
      const i = r1 + x;
      if (!interior[i]) continue;
      const sobel = (plane: Float32Array): readonly [number, number] => [
        (
          -plane[r0 + x - 1]! + plane[r0 + x + 1]!
          - 2 * plane[r1 + x - 1]! + 2 * plane[r1 + x + 1]!
          - plane[r2 + x - 1]! + plane[r2 + x + 1]!
        ) * 0.25,
        (
          -plane[r0 + x - 1]! - 2 * plane[r0 + x]! - plane[r0 + x + 1]!
          + plane[r2 + x - 1]! + 2 * plane[r2 + x]! + plane[r2 + x + 1]!
        ) * 0.25,
      ];
      let [gx, gy] = sobel(smooth);
      let mag = Math.hypot(gx, gy);
      if (smoothChan) {
        // Colour-gradient mode: a channel edge counts at 0.7 weight, so grey edges stay luma-led.
        for (const plane of smoothChan) {
          const [cgx, cgy] = sobel(plane);
          const cmag = Math.hypot(cgx, cgy) * CHROMA_EDGE_WEIGHT;
          if (cmag > mag) {
            mag = cmag;
            gx = cgx * CHROMA_EDGE_WEIGHT;
            gy = cgy * CHROMA_EDGE_WEIGHT;
          }
        }
      }
      gxArr[i] = gx;
      gyArr[i] = gy;
      magArr[i] = mag;
      if (mag >= strongFloor) {
        strongMags.push(mag);
        sideMags[sideOfEdgePixel(x, y, gx, gy, cxGrid, cyGrid)].push(mag);
      }
    }
  }

  const rgbAt = smoothChan === null
    ? null
    : (x: number, y: number): readonly [number, number, number] => {
      const gi = y * gw + x;
      return [chan![0]![gi]!, chan![1]![gi]!, chan![2]![gi]!];
    };
  return { gw, gh, scale, lum, rgbAt, valid, interior, gxArr, gyArr, magArr, strongMags, sideMags };
}

interface DirectionalLineBuckets {
  readonly top: readonly NormalLine[];
  readonly bottom: readonly NormalLine[];
  readonly left: readonly NormalLine[];
  readonly right: readonly NormalLine[];
}

function extractOrientedHoughLines(
  gw: number,
  gh: number,
  interior: Uint8Array,
  gxArr: Float32Array,
  gyArr: Float32Array,
  magArr: Float32Array,
  magThresh: Readonly<Record<SideName, number>>,
): DirectionalLineBuckets {
  const cx = gw * 0.5;
  const cy = gh * 0.5;
  const maxRho = Math.ceil(Math.hypot(gw, gh) * 0.5) + 2;
  const rhoStep = 1;
  const rhoBins = Math.floor((2 * maxRho) / rhoStep) + 1;
  const acc = new Float32Array(ANGLE_BINS * rhoBins);

  for (let y = 2; y < gh - 2; y++) {
    const row = y * gw;
    for (let x = 2; x < gw - 2; x++) {
      const i = row + x;
      const mag = magArr[i]!;
      if (!interior[i]) continue;
      const gx = gxArr[i]!;
      const gy = gyArr[i]!;
      if (mag < magThresh[sideOfEdgePixel(x, y, gx, gy, cx, cy)]) continue;
      // Quantize gradient normal to 4 axial/diagonal directions for 1-pixel non-maximum suppression.
      const ax = Math.abs(gx);
      const ay = Math.abs(gy);
      let n1 = 0, n2 = 0;
      if (ax >= ay * 2.414) {
        n1 = magArr[i - 1]!;
        n2 = magArr[i + 1]!;
      } else if (ay >= ax * 2.414) {
        n1 = magArr[i - gw]!;
        n2 = magArr[i + gw]!;
      } else if (gx * gy >= 0) {
        n1 = magArr[i - gw - 1]!;
        n2 = magArr[i + gw + 1]!;
      } else {
        n1 = magArr[i - gw + 1]!;
        n2 = magArr[i + gw - 1]!;
      }
      if (mag < n1 || mag < n2) continue;

      let theta = Math.atan2(gy, gx);
      if (theta < 0) theta += Math.PI;
      if (theta >= Math.PI) theta -= Math.PI;
      const baseBin = Math.round(theta * ANGLE_BINS / Math.PI) % ANGLE_BINS;
      const w = Math.min(mag, 160);
      const px = x + 0.5 - cx;
      const py = y + 0.5 - cy;
      for (let da = -1; da <= 1; da++) {
        const aw = da === 0 ? 1 : 0.5;
        let aBin = baseBin + da;
        if (aBin < 0) aBin += ANGLE_BINS;
        else if (aBin >= ANGLE_BINS) aBin -= ANGLE_BINS;
        const rho = px * COS_TABLE[aBin]! + py * SIN_TABLE[aBin]!;
        const rPos = (rho + maxRho) / rhoStep;
        const rLow = Math.floor(rPos);
        const frac = rPos - rLow;
        const vote = w * aw;
        if (rLow >= 0 && rLow < rhoBins) {
          acc[aBin * rhoBins + rLow] += vote * (1 - frac);
        }
        if (rLow + 1 >= 0 && rLow + 1 < rhoBins) {
          acc[aBin * rhoBins + rLow + 1] += vote * frac;
        }
      }
    }
  }

  // Collect local maxima with circular wrap in angle (theta + pi flips rho sign).
  // Keeping 180-deg orientation preserves mixed-polarity edges across variegated surrounds,
  // while a 4 px minimum rho separation lets sharp panel edges survive beside outer contact shadows.
  const minPeakBySide = {
    top: Math.min(magThresh.top, 80) * 4,
    bottom: Math.min(magThresh.bottom, 80) * 4,
    left: Math.min(magThresh.left, 80) * 4,
    right: Math.min(magThresh.right, 80) * 4,
  };
  const minPeakVal = Math.min(minPeakBySide.top, minPeakBySide.bottom, minPeakBySide.left, minPeakBySide.right);
  const peaks: NormalLine[] = [];
  for (let a = 0; a < ANGLE_BINS; a++) {
    for (let r = 1; r < rhoBins - 1; r++) {
      const val = acc[a * rhoBins + r]!;
      if (val < minPeakVal) continue;
      let isMax = true;
      for (let da = -1; da <= 1 && isMax; da++) {
        let aa = a + da;
        let flip = false;
        if (aa < 0) {
          aa += ANGLE_BINS;
          flip = true;
        } else if (aa >= ANGLE_BINS) {
          aa -= ANGLE_BINS;
          flip = true;
        }
        const centerR = flip ? rhoBins - 1 - r : r;
        for (let dr = -1; dr <= 1; dr++) {
          if (da === 0 && dr === 0) continue;
          const rr = centerR + dr;
          if (rr < 0 || rr >= rhoBins) continue;
          if (acc[aa * rhoBins + rr]! > val) {
            isMax = false;
            break;
          }
        }
      }
      if (!isMax) continue;
      peaks.push({
        nx: COS_TABLE[a]!,
        ny: SIN_TABLE[a]!,
        rho: r * rhoStep - maxRho,
        angleDeg: a,
        weight: val,
      });
    }
  }
  peaks.sort((u, v) => v.weight - u.weight);

  const minRhoSep = Math.max(4, Math.min(gw, gh) * 0.03);
  const maxPerBucket = 10;
  const top: NormalLine[] = [];
  const bottom: NormalLine[] = [];
  const left: NormalLine[] = [];
  const right: NormalLine[] = [];
  // Fill each side bucket independently and cap parallel lines per orientation cluster so
  // repeating background bars (door slats, louvers, shelves) cannot starve tilted panel edges.
  const tryPush = (bucket: NormalLine[], candidate: NormalLine): void => {
    if (bucket.length >= maxPerBucket) return;
    let sameOrientCount = 0;
    for (const existing of bucket) {
      const rawDiff = Math.abs(existing.angleDeg - candidate.angleDeg);
      const wrapped = rawDiff > 90;
      const angleDiff = wrapped ? ANGLE_BINS - rawDiff : rawDiff;
      const rhoDiff = Math.abs(existing.rho - (wrapped ? -candidate.rho : candidate.rho));
      if (angleDiff < 7 && rhoDiff < minRhoSep) return;
      if (angleDiff < 4) sameOrientCount++;
    }
    if (sameOrientCount >= 4) return;
    bucket.push(candidate);
  };
  for (const candidate of peaks) {
    if (top.length >= maxPerBucket && bottom.length >= maxPerBucket
      && left.length >= maxPerBucket && right.length >= maxPerBucket) break;
    if (Math.abs(candidate.ny) >= Math.abs(candidate.nx)) {
      const yAtCenter = cy + candidate.rho / candidate.ny;
      if (yAtCenter < cy) {
        if (candidate.weight >= minPeakBySide.top) tryPush(top, candidate);
      } else if (candidate.weight >= minPeakBySide.bottom) tryPush(bottom, candidate);
    } else {
      const xAtCenter = cx + candidate.rho / candidate.nx;
      if (xAtCenter < cx) {
        if (candidate.weight >= minPeakBySide.left) tryPush(left, candidate);
      } else if (candidate.weight >= minPeakBySide.right) tryPush(right, candidate);
    }
  }
  return { top, bottom, left, right };
}

function scoreCoarseEdge(
  gw: number,
  gh: number,
  interior: Uint8Array,
  gxArr: Float32Array,
  gyArr: Float32Array,
  magArr: Float32Array,
  a: Point,
  b: Point,
  minSupportMag: number,
  minMeanContrast = 16,
): { readonly coverage: number; readonly meanContrast: number; readonly rms: number; readonly polarityCoherence: number } | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 12) return null;
  const nx = -dy / len;
  const ny = dx / len;
  const samples = 28;
  let supported = 0;
  let sumContrast = 0;
  let sumAbsD = 0;
  let sumT = 0;
  let sumD = 0;
  let sumTT = 0;
  let sumTD = 0;
  let sumDD = 0;
  let signedVotes = 0;

  for (let s = 0; s < samples; s++) {
    const t = 0.1 + (0.8 * s) / (samples - 1);
    const sx = a.x + dx * t;
    const sy = a.y + dy * t;
    let bestAligned = 0;
    let bestSigned = 0;
    let bestD = 0;
    for (let d = -3; d <= 3; d++) {
      const px = Math.floor(sx + nx * d);
      const py = Math.floor(sy + ny * d);
      if (px < 1 || px >= gw - 1 || py < 1 || py >= gh - 1) continue;
      const idx = py * gw + px;
      if (!interior[idx]) continue;
      const mag = magArr[idx]!;
      if (mag < minSupportMag) continue;
      const signed = gxArr[idx]! * nx + gyArr[idx]! * ny;
      const aligned = Math.abs(signed);
      if (aligned < mag * 0.9) continue;
      if (aligned > bestAligned) {
        bestAligned = aligned;
        bestSigned = signed;
        bestD = d;
      }
    }
    if (bestAligned >= minSupportMag) {
      supported++;
      sumContrast += bestAligned;
      sumAbsD += Math.abs(bestD);
      sumT += t;
      sumD += bestD;
      sumTT += t * t;
      sumTD += t * bestD;
      sumDD += bestD * bestD;
      signedVotes += bestSigned >= 0 ? 1 : -1;
    }
  }
  const coverage = supported / samples;
  if (coverage < 0.75) return null;
  if (sumAbsD / supported > 2.2) return null;
  // Measure linear straightness residual around d(t) = a + b*t so a 1-2 deg Hough angle
  // quantization tilt on a genuinely straight edge passes while curved contours stay rejected.
  const varT = sumTT - (sumT * sumT) / supported;
  const covTD = sumTD - (sumT * sumD) / supported;
  const slope = varT > 1e-6 ? covTD / varT : 0;
  const mse = Math.max(0, (sumDD - (sumD * sumD) / supported - slope * covTD) / supported);
  const rms = Math.sqrt(mse);
  if (rms > 0.85) return null;
  const meanContrast = sumContrast / supported;
  if (meanContrast < minMeanContrast) return null;
  const polarityCoherence = Math.abs(signedVotes) / supported;
  if (polarityCoherence < 0.5) return null;
  return { coverage, meanContrast, rms, polarityCoherence };
}

function fitNativeImageEdge(
  source: RgbaImage,
  mask: Uint8Array,
  box: BrandMarkBox,
  start: Point,
  end: Point,
  relaxed = false,
  minGrad = 12,
): FittedLine | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 16) return null;
  const nx = -dy / len;
  const ny = dx / len;
  const acrossRows = Math.abs(dx) < Math.abs(dy);
  const along0 = acrossRows ? start.y : start.x;
  const along1 = acrossRows ? end.y : end.x;
  const cross0 = acrossRows ? start.x : start.y;
  const cross1 = acrossRows ? end.x : end.y;
  const alongLength = Math.abs(along1 - along0);
  if (alongLength < 10) return null;

  const first = Math.max(box.x * Number(!acrossRows) + box.y * Number(acrossRows) + 2,
    Math.ceil(Math.min(along0, along1) + alongLength * 0.1 - 0.5));
  const lastLimit = acrossRows ? box.y + box.height - 2 : box.x + box.width - 2;
  const last = Math.min(lastLimit, Math.floor(Math.max(along0, along1) - alongLength * 0.1 - 0.5) + 1);
  if (last - first < 8) return null;

  const radius = Math.max(3, Math.min(12, Math.round(len * 0.035)));
  const crossMinBound = (acrossRows ? box.x : box.y) + 2;
  const crossMaxBound = (acrossRows ? box.x + box.width : box.y + box.height) - 3;

  const { width, height, data } = source;
  const isSafePixel = (x: number, y: number): boolean => {
    if (x < 2 || x >= width - 2 || y < 2 || y >= height - 2) return false;
    const i = y * width + x;
    return mask[i] === 255
      && mask[i - 1] === 255 && mask[i + 1] === 255
      && mask[i - width] === 255 && mask[i + width] === 255
      && mask[i - 2] === 255 && mask[i + 2] === 255
      && mask[i - 2 * width] === 255 && mask[i + 2 * width] === 255;
  };
  const alignedGradAt = (x: number, y: number): { readonly aligned: number; readonly signed: number } => {
    if (!isSafePixel(x, y)) return { aligned: 0, signed: 0 };
    const r0 = (y - 1) * width;
    const r1 = y * width;
    const r2 = (y + 1) * width;
    const sobelOf = (value: (offset: number) => number): readonly [number, number] => {
      const v00 = value((r0 + x - 1) * 4);
      const v01 = value((r0 + x) * 4);
      const v02 = value((r0 + x + 1) * 4);
      const v10 = value((r1 + x - 1) * 4);
      const v12 = value((r1 + x + 1) * 4);
      const v20 = value((r2 + x - 1) * 4);
      const v21 = value((r2 + x) * 4);
      const v22 = value((r2 + x + 1) * 4);
      return [
        (-v00 + v02 - 2 * v10 + 2 * v12 - v20 + v22) * 0.25,
        (-v00 - 2 * v01 - v02 + v20 + 2 * v21 + v22) * 0.25,
      ];
    };
    let [gx, gy] = sobelOf(offset => srgbLuma(data, offset));
    let mag = Math.hypot(gx, gy);
    if (relaxed) {
      for (let c = 0; c < 3; c++) {
        const [cgx, cgy] = sobelOf(offset => data[offset + c]!);
        const cmag = Math.hypot(cgx, cgy) * CHROMA_EDGE_WEIGHT;
        if (cmag > mag) {
          mag = cmag;
          gx = cgx * CHROMA_EDGE_WEIGHT;
          gy = cgy * CHROMA_EDGE_WEIGHT;
        }
      }
    }
    if (mag < minGrad) return { aligned: 0, signed: 0 };
    const signed = gx * nx + gy * ny;
    const aligned = Math.abs(signed);
    return aligned >= mag * 0.85 ? { aligned, signed } : { aligned: 0, signed: 0 };
  };

  const alongSamples: number[] = [];
  const crossSamples: number[] = [];
  let sumGrad = 0;
  let signedVotes = 0;
  const step = Math.max(1, Math.floor((last - first) / 160));
  let totalPositions = 0;

  for (let s = first; s < last; s += step) {
    totalPositions++;
    const alongCenter = s + 0.5;
    const predicted = cross0 + (cross1 - cross0) * (alongCenter - along0) / (along1 - along0);
    const tMin = Math.max(crossMinBound, Math.floor(predicted - radius));
    const tMax = Math.min(crossMaxBound, Math.ceil(predicted + radius));
    let bestAligned = 0;
    let bestSigned = 0;
    let bestT = -1;
    for (let t = tMin; t <= tMax; t++) {
      const px = acrossRows ? t : s;
      const py = acrossRows ? s : t;
      const g = alignedGradAt(px, py);
      if (g.aligned > bestAligned) {
        bestAligned = g.aligned;
        bestSigned = g.signed;
        bestT = t;
      }
    }
    if (bestT < 0 || bestAligned < minGrad) continue;
    // Parabolic sub-pixel peak refinement in pixel-center coordinates.
    const leftGrad = bestT > crossMinBound
      ? alignedGradAt(acrossRows ? bestT - 1 : s, acrossRows ? s : bestT - 1).aligned
      : 0;
    const rightGrad = bestT < crossMaxBound
      ? alignedGradAt(acrossRows ? bestT + 1 : s, acrossRows ? s : bestT + 1).aligned
      : 0;
    const denom = leftGrad - 2 * bestAligned + rightGrad;
    const subOffset = denom < -1e-6 ? Math.max(-0.5, Math.min(0.5, 0.5 * (leftGrad - rightGrad) / denom)) : 0;
    alongSamples.push(alongCenter - along0);
    crossSamples.push(bestT + 0.5 + subOffset - cross0);
    sumGrad += bestAligned;
    signedVotes += bestSigned >= 0 ? 1 : -1;
  }

  const count = alongSamples.length;
  if (count < Math.max(6, totalPositions * 0.70)) return null;
  if (sumGrad / count < minGrad * (14 / 12)) return null;
  if (Math.abs(signedVotes) / count < 0.5) return null;

  const fitOls = (indices: readonly number[]) => {
    const n = indices.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
    for (const idx of indices) {
      const x = alongSamples[idx]!;
      const y = crossSamples[idx]!;
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
      syy += y * y;
    }
    const varX = sxx - sx * sx / n;
    if (varX < 1e-6) return null;
    const cov = sxy - sx * sy / n;
    const slope = cov / varX;
    const meanY = sy / n;
    const meanX = sx / n;
    const interceptRel = meanY - slope * meanX;
    const mse = Math.max(0, (syy - sy * sy / n - slope * cov) / n);
    return { slope, interceptRel, mse };
  };

  const allIdx = Array.from({ length: count }, (_, i) => i);
  const initialFit = fitOls(allIdx);
  if (!initialFit) return null;

  // Trim the worst 15% of residuals to stay robust to local corner highlights or small occlusions.
  const ranked = allIdx.map(idx => ({
    idx,
    err: Math.abs(crossSamples[idx]! - (initialFit.slope * alongSamples[idx]! + initialFit.interceptRel)),
  })).sort((a, b) => a.err - b.err);
  const keepCount = Math.max(6, Math.floor(count * 0.85));
  const refined = fitOls(ranked.slice(0, keepCount).map(item => item.idx));
  if (!refined) return null;

  const maxRms = Math.max(0.85, Math.min(box.width, box.height) * 0.004);
  if (!Number.isFinite(refined.mse) || Math.sqrt(refined.mse) > maxRms) return null;

  const intercept = cross0 + refined.interceptRel - refined.slope * along0;
  return acrossRows
    ? { normalX: 1, normalY: -refined.slope, offset: intercept }
    : { normalX: -refined.slope, normalY: 1, offset: intercept };
}

/** Interior bands (in the quad's own unit coordinates) that hold exempted straight compartment seams. */
interface SeamBands {
  readonly v: readonly (readonly [number, number])[];
  readonly u: readonly (readonly [number, number])[];
}

const NO_SEAMS: SeamBands = { v: [], u: [] };

/** Groups consecutive flagged sample indices; each group is one seam candidate. */
function clusterRuns(flagged: readonly number[]): readonly (readonly [number, number])[] {
  const runs: [number, number][] = [];
  for (const index of flagged) {
    const last = runs[runs.length - 1];
    if (last && index - last[1] <= 1) last[1] = index;
    else runs.push([index, index]);
  }
  return runs;
}

/**
 * Returns `null` when the interior is not a clean planar surface. In `relaxed` mode up to two
 * thin straight rows and two thin straight columns of strong edges (door or slat seams aligned
 * with the quad's own axes) are exempted, and returned as bands so the illumination-plane
 * check can skip them as well; any denser or wider structure still rejects the quad.
 */
function interiorHasPlanarCoherence(
  corners: QuadCorners,
  gw: number,
  gh: number,
  magArr: Float32Array,
  relaxed = false,
): SeamBands | null {
  const project = homographyFromUnitSquare(corners);
  if (!project) return null;
  // Measure high-contrast interior stroke density on the smoothed grid across the panel
  // interior, staying at least 3.5 grid pixels inside the boundary to clear the panel's
  // own Sobel halo while catching swallowed panel edges from frame-line jumps.
  const [tl, tr, br, bl] = corners;
  const edgeW = Math.min(Math.hypot(tr.x - tl.x, tr.y - tl.y), Math.hypot(br.x - bl.x, br.y - bl.y));
  const edgeH = Math.min(Math.hypot(bl.x - tl.x, bl.y - tl.y), Math.hypot(br.x - tr.x, br.y - tr.y));
  const padU = Math.min(0.15, Math.max(0.08, 3.5 / Math.max(1, edgeW)));
  const padV = Math.min(0.15, Math.max(0.08, 3.5 / Math.max(1, edgeH)));
  const samplesU = 36;
  const samplesV = 24;
  const strongCell = new Uint8Array(samplesU * samplesV);
  const validCell = new Uint8Array(samplesU * samplesV);
  const colStrong = new Uint16Array(samplesU);
  const colTotal = new Uint16Array(samplesU);
  const rowStrongCount = new Uint16Array(samplesV);
  const rowTotalCount = new Uint16Array(samplesV);
  for (let iv = 0; iv < samplesV; iv++) {
    const v = padV + (1 - 2 * padV) * (iv / (samplesV - 1));
    for (let iu = 0; iu < samplesU; iu++) {
      const u = padU + (1 - 2 * padU) * (iu / (samplesU - 1));
      const p = applyHomography(project, { x: u, y: v });
      if (!p) return null;
      const x = Math.floor(p.x);
      const y = Math.floor(p.y);
      if (x < 1 || x >= gw - 1 || y < 1 || y >= gh - 1) continue;
      validCell[iv * samplesU + iu] = 1;
      rowTotalCount[iv] = rowTotalCount[iv]! + 1;
      colTotal[iu] = colTotal[iu]! + 1;
      if (magArr[y * gw + x]! >= 16) {
        strongCell[iv * samplesU + iu] = 1;
        rowStrongCount[iv] = rowStrongCount[iv]! + 1;
        colStrong[iu] = colStrong[iu]! + 1;
      }
    }
  }
  const flaggedRows: number[] = [];
  for (let iv = 0; iv < samplesV; iv++) {
    if (rowTotalCount[iv]! >= 12 && rowStrongCount[iv]! / rowTotalCount[iv]! >= 0.45) flaggedRows.push(iv);
  }
  const flaggedCols: number[] = [];
  for (let iu = 0; iu < samplesU; iu++) {
    if (colTotal[iu]! >= 10 && colStrong[iu]! / colTotal[iu]! >= 0.45) flaggedCols.push(iu);
  }
  let seams = NO_SEAMS;
  const exemptRow = new Uint8Array(samplesV);
  const exemptCol = new Uint8Array(samplesU);
  if (flaggedRows.length || flaggedCols.length) {
    if (!relaxed) return null;
    const rowRuns = clusterRuns(flaggedRows);
    const colRuns = clusterRuns(flaggedCols);
    if (rowRuns.length > 2 || colRuns.length > 2) return null;
    if (rowRuns.some(([first, last]) => last - first + 1 > 3)) return null;
    if (colRuns.some(([first, last]) => last - first + 1 > 4)) return null;
    // A seam's Sobel halo spills one sample each way; exempt it with the seam itself.
    for (const [first, last] of rowRuns) {
      for (let iv = Math.max(0, first - 1); iv <= Math.min(samplesV - 1, last + 1); iv++) exemptRow[iv] = 1;
    }
    for (const [first, last] of colRuns) {
      for (let iu = Math.max(0, first - 1); iu <= Math.min(samplesU - 1, last + 1); iu++) exemptCol[iu] = 1;
    }
    const vAt = (iv: number) => padV + (1 - 2 * padV) * (iv / (samplesV - 1));
    const uAt = (iu: number) => padU + (1 - 2 * padU) * (iu / (samplesU - 1));
    const stepV = (1 - 2 * padV) / (samplesV - 1);
    const stepU = (1 - 2 * padU) / (samplesU - 1);
    seams = {
      v: rowRuns.map(([first, last]) => [vAt(first) - stepV * 1.5, vAt(last) + stepV * 1.5] as const),
      u: colRuns.map(([first, last]) => [uAt(first) - stepU * 1.5, uAt(last) + stepU * 1.5] as const),
    };
  }
  let total = 0;
  let strong = 0;
  for (let iv = 0; iv < samplesV; iv++) {
    if (exemptRow[iv]) continue;
    for (let iu = 0; iu < samplesU; iu++) {
      if (exemptCol[iu] || !validCell[iv * samplesU + iu]) continue;
      total++;
      strong += strongCell[iv * samplesU + iu]!;
    }
  }
  return total >= 100 && strong / total <= 0.06 ? seams : null;
}

function fitLinearIlluminationPlane(
  samples: readonly { readonly u: number; readonly v: number; readonly l: number }[],
): ((u: number, v: number) => number) | null {
  if (samples.length < 16) return null;
  let s00 = 0, s01 = 0, s02 = 0, s11 = 0, s12 = 0, s22 = 0;
  let r0 = 0, r1 = 0, r2 = 0;
  for (const p of samples) {
    s00 += 1;
    s01 += p.u;
    s02 += p.v;
    s11 += p.u * p.u;
    s12 += p.u * p.v;
    s22 += p.v * p.v;
    r0 += p.l;
    r1 += p.u * p.l;
    r2 += p.v * p.l;
  }
  const det = s00 * (s11 * s22 - s12 * s12)
    - s01 * (s01 * s22 - s12 * s02)
    + s02 * (s01 * s12 - s11 * s02);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-8) return null;
  const c0 = (r0 * (s11 * s22 - s12 * s12) - s01 * (r1 * s22 - s12 * r2) + s02 * (r1 * s12 - s11 * r2)) / det;
  const c1 = (s00 * (r1 * s22 - s12 * r2) - r0 * (s01 * s22 - s12 * s02) + s02 * (s01 * r2 - r1 * s02)) / det;
  const c2 = (s00 * (s11 * r2 - r1 * s12) - s01 * (s01 * r2 - r1 * s02) + r0 * (s01 * s12 - s11 * s02)) / det;
  if (!Number.isFinite(c0) || !Number.isFinite(c1) || !Number.isFinite(c2)) return null;
  return (u: number, v: number) => c0 + c1 * (u - 0.5) + c2 * (v - 0.5);
}

/** Extra evidence the relaxed pass hands to the planar-coherence check. */
interface RelaxedSurfaceEvidence {
  readonly sampleRgb: ((x: number, y: number) => readonly [number, number, number]) | null;
  readonly seams: SeamBands;
}

function inBands(bands: readonly (readonly [number, number])[], value: number): boolean {
  return bands.some(([lo, hi]) => value >= lo && value <= hi);
}

/**
 * Truth-free photometric coherence check that rejects background frame-line locks.
 * A true planar panel follows a smooth linear illumination plane right up to all four
 * edges and exhibits a sustained luminance step across each boundary; when an edge
 * jumps onto a background frame line, its inner strip sits in the surround and deviates
 * sharply from the panel core plane (or lacks a sustained region-boundary step).
 */
function quadHasCoherentPlanarSurface(
  corners: QuadCorners,
  width: number,
  height: number,
  sampleLuma: (x: number, y: number) => number,
  relaxed: RelaxedSurfaceEvidence | null = null,
): boolean {
  const project = homographyFromUnitSquare(corners);
  if (!project) return false;
  const core: { u: number; v: number; l: number }[] = [];
  for (let iv = 0; iv < 16; iv++) {
    const v = 0.22 + 0.56 * (iv / 15);
    for (let iu = 0; iu < 16; iu++) {
      const u = 0.22 + 0.56 * (iu / 15);
      const p = applyHomography(project, { x: u, y: v });
      if (!p) return false;
      const x = Math.floor(p.x);
      const y = Math.floor(p.y);
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      core.push({ u: u - 0.5, v: v - 0.5, l: sampleLuma(x, y) });
    }
  }
  const initial = fitLinearIlluminationPlane(core);
  if (!initial) return false;
  // Trim the worst 20% residuals so a small residual donor smudge cannot skew the plane fit.
  const ranked = core
    .map(sample => ({ sample, err: Math.abs(sample.l - initial(sample.u + 0.5, sample.v + 0.5)) }))
    .sort((a, b) => a.err - b.err);
  const plane = fitLinearIlluminationPlane(ranked.slice(0, Math.floor(ranked.length * 0.8)).map(item => item.sample));
  if (!plane) return false;

  const [tl, tr, br, bl] = corners;
  const edgeW = Math.min(Math.hypot(tr.x - tl.x, tr.y - tl.y), Math.hypot(br.x - bl.x, br.y - bl.y));
  const edgeH = Math.min(Math.hypot(bl.x - tl.x, bl.y - tl.y), Math.hypot(br.x - tr.x, br.y - tr.y));
  const edgeMedResiduals: number[] = [];
  const edgeMedSteps: number[] = [];
  const sampleRgb = relaxed?.sampleRgb ?? null;

  for (let e = 0; e < 4; e++) {
    const perpLen = e === 0 || e === 2 ? edgeH : edgeW;
    const padIn = Math.min(0.10, Math.max(0.045, 3.0 / Math.max(1, perpLen)));
    // Sample just outside the 1-2 px anti-aliased boundary (~3 px) so a bright panel on a
    // bright studio backdrop with a narrow contact shadow is not compared against far surround.
    const padOut = Math.min(0.06, 3.0 / Math.max(1, perpLen));
    const residuals: number[] = [];
    const steps: number[] = [];
    const channelSteps: number[][] = [[], [], []];
    for (let s = 0; s < 20; s++) {
      const t = 0.12 + 0.76 * (s / 19);
      for (const depth of [padIn, Math.min(0.14, padIn + 0.04)]) {
        const u = e === 0 ? t : e === 1 ? 1 - depth : e === 2 ? 1 - t : depth;
        const v = e === 0 ? depth : e === 1 ? t : e === 2 ? 1 - depth : 1 - t;
        const p = applyHomography(project, { x: u, y: v });
        if (!p) return false;
        const x = Math.floor(p.x);
        const y = Math.floor(p.y);
        if (x < 0 || x >= width || y < 0 || y >= height) continue;
        residuals.push(Math.abs(sampleLuma(x, y) - plane(u, v)));
      }
      const uIn = e === 0 ? t : e === 1 ? 1 - padIn : e === 2 ? 1 - t : padIn;
      const vIn = e === 0 ? padIn : e === 1 ? t : e === 2 ? 1 - padIn : 1 - t;
      const uOut = e === 0 ? t : e === 1 ? 1 + padOut : e === 2 ? 1 - t : -padOut;
      const vOut = e === 0 ? -padOut : e === 1 ? t : e === 2 ? 1 + padOut : 1 - t;
      const pIn = applyHomography(project, { x: uIn, y: vIn });
      const pOut = applyHomography(project, { x: uOut, y: vOut });
      if (!pIn || !pOut) continue;
      const ix = Math.floor(pIn.x);
      const iy = Math.floor(pIn.y);
      const ox = Math.floor(pOut.x);
      const oy = Math.floor(pOut.y);
      if (ix >= 0 && ix < width && iy >= 0 && iy < height && ox >= 0 && ox < width && oy >= 0 && oy < height) {
        steps.push(sampleLuma(ix, iy) - sampleLuma(ox, oy));
        if (sampleRgb) {
          const inside = sampleRgb(ix, iy);
          const outside = sampleRgb(ox, oy);
          for (let c = 0; c < 3; c++) channelSteps[c]!.push(inside[c]! - outside[c]!);
        }
      }
    }
    if (residuals.length < 20 || steps.length < 12) return false;
    residuals.sort((a, b) => a - b);
    steps.sort((a, b) => a - b);
    let medStep = Math.abs(steps[steps.length >> 1]!);
    if (sampleRgb) {
      // A chromatic boundary can hide behind an equal luma: take the strongest channel step at 0.7 weight.
      for (const list of channelSteps) {
        list.sort((a, b) => a - b);
        medStep = Math.max(medStep, Math.abs(list[list.length >> 1]!) * CHROMA_EDGE_WEIGHT);
      }
    }
    if (!relaxed && medStep < 12) return false;
    edgeMedResiduals.push(residuals[residuals.length >> 1]!);
    edgeMedSteps.push(medStep);
  }

  if (relaxed) {
    // Tolerate exactly one softly shadowed side (step 4..12); the other three keep the strict >= 12 bar.
    const weak = edgeMedSteps.filter(step => step < 12);
    if (weak.length > 1 || (weak.length === 1 && weak[0]! < 4)) return false;
  }
  const meanStep = (edgeMedSteps[0]! + edgeMedSteps[1]! + edgeMedSteps[2]! + edgeMedSteps[3]!) * 0.25;
  const edgeLimit = Math.min(34, Math.max(14, meanStep * 0.35));
  if (edgeMedResiduals.some(med => med > edgeLimit)) return false;

  const padU = Math.min(0.12, Math.max(0.06, 3.0 / Math.max(1, edgeW)));
  const padV = Math.min(0.12, Math.max(0.06, 3.0 / Math.max(1, edgeH)));
  const fullResiduals: number[] = [];
  for (let iv = 0; iv < 24; iv++) {
    const v = padV + (1 - 2 * padV) * (iv / 23);
    for (let iu = 0; iu < 32; iu++) {
      const u = padU + (1 - 2 * padU) * (iu / 31);
      if (relaxed && (inBands(relaxed.seams.v, v) || inBands(relaxed.seams.u, u))) continue;
      const p = applyHomography(project, { x: u, y: v });
      if (!p) return false;
      const x = Math.floor(p.x);
      const y = Math.floor(p.y);
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      fullResiduals.push(Math.abs(sampleLuma(x, y) - plane(u, v)));
    }
  }
  if (fullResiduals.length < 100) return false;
  fullResiduals.sort((a, b) => a - b);
  const p95 = fullResiduals[Math.floor(fullResiduals.length * 0.95)]!;
  const fullLimit = Math.min(34, Math.max(16, meanStep * 0.38));
  return p95 <= fullLimit;
}

function quadClearsMask(
  corners: QuadCorners,
  mask: Uint8Array,
  size: Size,
  exact = false,
): boolean {
  const project = homographyFromUnitSquare(corners);
  if (!project) return false;
  if (exact) {
    const x0 = Math.max(0, Math.floor(Math.min(...corners.map(p => p.x))));
    const y0 = Math.max(0, Math.floor(Math.min(...corners.map(p => p.y))));
    const x1 = Math.min(size.width, Math.ceil(Math.max(...corners.map(p => p.x))));
    const y1 = Math.min(size.height, Math.ceil(Math.max(...corners.map(p => p.y))));
    if (x0 >= x1 || y0 >= y1) return false;
    // Check every pixel strictly inside the 4-edge convex polygon (inset by 1 px so edge rounding stays safe).
    const edges = [0, 1, 2, 3].map(i => {
      const a = corners[i]!;
      const b = corners[(i + 1) % 4]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      return { ax: a.x, ay: a.y, dx, dy, margin: len };
    });
    for (let y = y0; y < y1; y++) {
      const py = y + 0.5;
      const row = y * size.width;
      for (let x = x0; x < x1; x++) {
        const px = x + 0.5;
        let inside = true;
        for (let e = 0; e < 4; e++) {
          const edge = edges[e]!;
          if (edge.dx * (py - edge.ay) - edge.dy * (px - edge.ax) < edge.margin) {
            inside = false;
            break;
          }
        }
        if (inside && mask[row + x] !== 255) return false;
      }
    }
    return true;
  }
  // Fast interior + perimeter grid check for coarse Stage-1 candidates.
  for (let iv = 0; iv <= 6; iv++) {
    const v = 0.04 + 0.92 * (iv / 6);
    for (let iu = 0; iu <= 6; iu++) {
      const u = 0.04 + 0.92 * (iu / 6);
      const p = applyHomography(project, { x: u, y: v });
      if (!p) return false;
      const x = Math.floor(p.x);
      const y = Math.floor(p.y);
      if (x < 0 || x >= size.width || y < 0 || y >= size.height) return false;
      if (mask[y * size.width + x] !== 255) return false;
    }
  }
  return true;
}

/**
 * Detects a confident tilted 4-edge planar surface quad from image gradients inside an
 * axis-aligned or notched selection box. Returns `null` when no genuinely tilted planar
 * surface has strong, coherent 4-edge support inside `mask === 255`, preserving the
 * caller's flat fallback.
 *
 * Two passes: the strict luma-only pass is the original detector and decides every panel it
 * can. Only when it finds nothing does a relaxed pass run, with colour gradients, a threshold
 * per side, one softly shadowed side tolerated, and parallel compartment seams exempted.
 */
export function detectImageSurfacePanel(
  source: RgbaImage,
  mask: Uint8Array,
  box: BrandMarkBox,
): QuadCorners | null {
  if (box.width < 24 || box.height < 24) return null;
  if (mask.length !== source.width * source.height || source.data.length !== mask.length * 4) return null;
  return detectPanelPass(source, mask, box, false) ?? detectPanelPass(source, mask, box, true);
}

function sideThresholds(grid: ReturnType<typeof buildAnalysisGrid>, relaxed: boolean): Record<SideName, number> | null {
  if (!relaxed) {
    const minEdgePixels = Math.max(40, Math.round((grid.gw + grid.gh) * 0.4));
    if (grid.strongMags.length < minEdgePixels) return null;
    grid.strongMags.sort((a, b) => a - b);
    const p80 = grid.strongMags[Math.floor(grid.strongMags.length * 0.8)]!;
    const magThresh = Math.max(14, Math.min(32, p80 * 0.35));
    return { top: magThresh, bottom: magThresh, left: magThresh, right: magThresh };
  }
  // Each side sets its own bar from its own edge strength, so a bright side cannot starve a shadowed one.
  const minSidePixels = Math.max(12, Math.round((grid.gw + grid.gh) * 0.1));
  const result = { top: 0, bottom: 0, left: 0, right: 0 };
  for (const side of SIDE_NAMES) {
    const mags = grid.sideMags[side];
    if (mags.length < minSidePixels) return null;
    mags.sort((a, b) => a - b);
    const p80 = mags[Math.floor(mags.length * 0.8)]!;
    result[side] = Math.max(RELAXED_STRONG_FLOOR, Math.min(32, p80 * 0.35));
  }
  return result;
}

function detectPanelPass(
  source: RgbaImage,
  mask: Uint8Array,
  box: BrandMarkBox,
  relaxed: boolean,
): QuadCorners | null {
  const grid = buildAnalysisGrid(source, mask, box, relaxed);
  const thresholds = sideThresholds(grid, relaxed);
  if (!thresholds) return null;

  const { top: topLines, bottom: bottomLines, left: leftLines, right: rightLines } = extractOrientedHoughLines(
    grid.gw, grid.gh, grid.interior, grid.gxArr, grid.gyArr, grid.magArr, thresholds,
  );
  if (!topLines.length || !bottomLines.length || !leftLines.length || !rightLines.length) return null;

  const cx = grid.gw * 0.5;
  const cy = grid.gh * 0.5;
  const supportOf = (side: SideName) => Math.max(relaxed ? RELAXED_STRONG_FLOOR : 12, Math.min(24, thresholds[side] * 0.6));
  const minSupport = { top: supportOf('top'), bottom: supportOf('bottom'), left: supportOf('left'), right: supportOf('right') };
  const contrastFloor = (side: SideName) => (relaxed ? Math.min(16, minSupport[side] * 1.3) : 16);
  const sampleGridLuma = (x: number, y: number) => grid.lum[y * grid.gw + x]!;
  let bestScore = -1;
  let bestCoarse: QuadCorners | null = null;
  let bestSeams: SeamBands = NO_SEAMS;
  let bestEdgeContrast: readonly [number, number, number, number] = [16, 16, 16, 16];

  for (const top of topLines) {
    for (const bottom of bottomLines) {
      for (const left of leftLines) {
        const tl = intersectNormalLines(left, top, cx, cy);
        const bl = intersectNormalLines(bottom, left, cx, cy);
        if (!tl || !bl) continue;
        if (tl.x < 1 || tl.x > grid.gw - 1 || tl.y < 1 || tl.y > grid.gh - 1
          || bl.x < 1 || bl.x > grid.gw - 1 || bl.y < 1 || bl.y > grid.gh - 1) continue;
        for (const right of rightLines) {
          const tr = intersectNormalLines(top, right, cx, cy);
          const br = intersectNormalLines(right, bottom, cx, cy);
          if (!tr || !br) continue;
          const candidate: QuadCorners = [tl, tr, br, bl];
          const geom = validateQuadGeometry(candidate, grid.gw, grid.gh, 0, 0);
          if (!geom) continue;
          if (!quadClearsMask(candidate, grid.valid, { width: grid.gw, height: grid.gh })) continue;

          const scoreEdge = (a: Point, b: Point, side: SideName) => scoreCoarseEdge(
            grid.gw, grid.gh, grid.interior, grid.gxArr, grid.gyArr, grid.magArr, a, b, minSupport[side], contrastFloor(side),
          );
          const eTop = scoreEdge(tl, tr, 'top');
          if (!eTop) continue;
          const eRight = scoreEdge(tr, br, 'right');
          if (!eRight) continue;
          const eBottom = scoreEdge(br, bl, 'bottom');
          if (!eBottom) continue;
          const eLeft = scoreEdge(bl, tl, 'left');
          if (!eLeft) continue;

          const seams = interiorHasPlanarCoherence(candidate, grid.gw, grid.gh, grid.magArr, relaxed);
          if (!seams) continue;
          const evidence = relaxed ? { sampleRgb: grid.rgbAt, seams } : null;
          if (!quadHasCoherentPlanarSurface(candidate, grid.gw, grid.gh, sampleGridLuma, evidence)) continue;

          const minCov = Math.min(eTop.coverage, eRight.coverage, eBottom.coverage, eLeft.coverage);
          const meanContrast = (eTop.meanContrast + eRight.meanContrast + eBottom.meanContrast + eLeft.meanContrast) * 0.25;
          const score = minCov * meanContrast * Math.pow(geom.areaRatio, 0.25);
          if (score > bestScore) {
            bestScore = score;
            bestCoarse = candidate;
            bestSeams = seams;
            bestEdgeContrast = [eTop.meanContrast, eRight.meanContrast, eBottom.meanContrast, eLeft.meanContrast];
          }
        }
      }
    }
  }
  if (!bestCoarse) return null;

  // Map coarse quad corners to full crop coordinates and refine all four edges sub-pixel on source pixels.
  const invScaleX = box.width / grid.gw;
  const invScaleY = box.height / grid.gh;
  const mapped: QuadCorners = [
    { x: box.x + bestCoarse[0].x * invScaleX, y: box.y + bestCoarse[0].y * invScaleY },
    { x: box.x + bestCoarse[1].x * invScaleX, y: box.y + bestCoarse[1].y * invScaleY },
    { x: box.x + bestCoarse[2].x * invScaleX, y: box.y + bestCoarse[2].y * invScaleY },
    { x: box.x + bestCoarse[3].x * invScaleX, y: box.y + bestCoarse[3].y * invScaleY },
  ];

  // Relaxed refinement scales its per-pixel bar to what the coarse edge really delivered.
  const gradFloor = (i: number) => (relaxed ? Math.max(4, Math.min(12, bestEdgeContrast[i]! * 0.5)) : 12);
  const topFit = fitNativeImageEdge(source, mask, box, mapped[0], mapped[1], relaxed, gradFloor(0));
  const rightFit = fitNativeImageEdge(source, mask, box, mapped[1], mapped[2], relaxed, gradFloor(1));
  const bottomFit = fitNativeImageEdge(source, mask, box, mapped[2], mapped[3], relaxed, gradFloor(2));
  const leftFit = fitNativeImageEdge(source, mask, box, mapped[3], mapped[0], relaxed, gradFloor(3));
  if (!topFit || !rightFit || !bottomFit || !leftFit) return null;

  const tl = intersectFittedLines(leftFit, topFit);
  const tr = intersectFittedLines(topFit, rightFit);
  const br = intersectFittedLines(rightFit, bottomFit);
  const bl = intersectFittedLines(bottomFit, leftFit);
  if (!tl || !tr || !br || !bl) return null;

  const refined: QuadCorners = [tl, tr, br, bl];
  const maxDrift = Math.max(6, Math.min(box.width, box.height) * 0.08);
  for (let i = 0; i < 4; i++) {
    if (Math.hypot(refined[i]!.x - mapped[i]!.x, refined[i]!.y - mapped[i]!.y) > maxDrift) {
      return null;
    }
  }
  if (!validateQuadGeometry(refined, box.width, box.height, box.x, box.y)) return null;
  if (!quadClearsMask(refined, mask, source, true)) return null;
  const nativeRgb = (x: number, y: number): readonly [number, number, number] => {
    const o = (y * source.width + x) * 4;
    return [source.data[o]!, source.data[o + 1]!, source.data[o + 2]!];
  };
  const nativeEvidence = relaxed ? { sampleRgb: nativeRgb, seams: bestSeams } : null;
  if (!quadHasCoherentPlanarSurface(
    refined,
    source.width,
    source.height,
    (x, y) => srgbLuma(source.data, (y * source.width + x) * 4),
    nativeEvidence,
  )) {
    return null;
  }
  return refined;
}
