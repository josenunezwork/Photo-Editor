import {
  oklabDistSq,
  paletteColorFromOklab,
  type OklabImage,
  type PaletteColorLab,
} from './coloringPageColor';
import {
  ColoringPageCancelledError,
  PAINT_COLORS_MIN,
  type ColoringPageKind,
  type ColoringPagePaperSize,
  type ColoringPageQuality,
  type FieldNumberPlacement,
} from './coloringPageTypes';

export interface RegionInfo {
  readonly id: number;
  colorIndex: number;
  readonly thingId: number;
  pixels: number;
  sumL: number;
  sumA: number;
  sumB: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  touchesFrame: boolean;
  /** Center of maximum inscribed circle (Pole of Inaccessibility). */
  poleX: number;
  poleY: number;
  /** Exact Euclidean distance to nearest region boundary at (poleX, poleY). */
  inscribedRadius: number;
  /** True for compact high-contrast dark features inside subject/face (eyes, dog nose, mug opening). */
  isKeyFeature: boolean;
}

export interface SegmentedPage {
  readonly width: number;
  readonly height: number;
  /** Per-pixel connected region id (`-1` = clean white paper outside subject in subject-only mode). */
  readonly regionMap: Int32Array;
  /** Per-pixel palette color index (`-1` = paper outside subject). */
  readonly colorMap: Int32Array;
  /** Per-pixel thing id (`0` = background/paper, `1..N` = distinct foreground things). */
  readonly thingMap: Uint8Array;
  readonly palette: readonly PaletteColorLab[];
  readonly regions: readonly RegionInfo[];
  readonly numbers: readonly FieldNumberPlacement[];
  readonly quality: ColoringPageQuality;
}

/**
 * Computes per-pixel edge magnitude in OKLab space using a 3x3 Sobel operator so smooth gradients
 * measure low while true object boundaries and furniture/rim/sole edges measure sharp and strong.
 */
export function computeOklabGradient(img: OklabImage): Float32Array {
  const { width, height, L, a, b } = img;
  const grad = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    const rm = (y - 1) * width;
    const r0 = y * width;
    const rp = (y + 1) * width;
    for (let x = 1; x < width - 1; x += 1) {
      const sobel = (p: Float32Array): [number, number] => {
        const gx =
          -p[rm + x - 1]! + p[rm + x + 1]!
          - 2 * p[r0 + x - 1]! + 2 * p[r0 + x + 1]!
          - p[rp + x - 1]! + p[rp + x + 1]!;
        const gy =
          -p[rm + x - 1]! - 2 * p[rm + x]! - p[rm + x + 1]!
          + p[rp + x - 1]! + 2 * p[rp + x]! + p[rp + x + 1]!;
        return [gx * 0.25, gy * 0.25];
      };
      const [gLx, gLy] = sobel(L);
      const [gAx, gAy] = sobel(a);
      const [gBx, gBy] = sobel(b);
      const magSq =
        gLx * gLx + gLy * gLy
        + (gAx * gAx + gAy * gAy) * 5.8
        + (gBx * gBx + gBy * gBy) * 5.8;
      grad[r0 + x] = Math.sqrt(magSq);
    }
  }
  return grad;
}

/**
 * Majority-vote boundary smoothing on the label map. Eliminates 1-2 px staircases, tiny peninsulas,
 * and jagged noise while strictly respecting thing boundaries (`thingMap`) and active mask.
 */
export function smoothLabelMap(
  labels: Int32Array,
  width: number,
  height: number,
  thingMap: Uint8Array,
  activeMask: Uint8Array | null,
  passes: number,
  radius = 1,
): Int32Array {
  let cur = labels.slice();
  let next = new Int32Array(labels.length);
  const counts = new Map<number, number>();

  for (let pass = 0; pass < passes; pass += 1) {
    next.set(cur);
    for (let y = radius; y < height - radius; y += 1) {
      const row = y * width;
      for (let x = radius; x < width - radius; x += 1) {
        const idx = row + x;
        if (activeMask && !activeMask[idx]) continue;
        const selfLabel = cur[idx]!;
        if (selfLabel < 0) continue;
        const wall = thingMap[idx]!;

        if (
          cur[idx - 1] === selfLabel
          && cur[idx + 1] === selfLabel
          && cur[idx - width] === selfLabel
          && cur[idx + width] === selfLabel
        ) {
          continue;
        }

        counts.clear();
        let bestLabel = selfLabel;
        let bestCount = 0;
        let total = 0;
        for (let dy = -radius; dy <= radius; dy += 1) {
          const nrow = (y + dy) * width;
          for (let dx = -radius; dx <= radius; dx += 1) {
            const nIdx = nrow + x + dx;
            if (thingMap[nIdx] !== wall) continue;
            const nl = cur[nIdx]!;
            if (nl < 0) continue;
            const c = (counts.get(nl) ?? 0) + 1;
            counts.set(nl, c);
            total += 1;
            if (c > bestCount) {
              bestCount = c;
              bestLabel = nl;
            }
          }
        }
        if (bestLabel !== selfLabel && bestCount * 2 > total) {
          next[idx] = bestLabel;
        }
      }
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  return cur;
}

/**
 * Connected-component labeling of a `(labelMap, thingId)` partition.
 */
function labelConnectedRegions(
  labelMap: Int32Array,
  thingMap: Uint8Array,
  smoothed: OklabImage,
): { readonly regionMap: Int32Array; readonly regions: RegionInfo[] } {
  const { width, height, L, a, b } = smoothed;
  const n = width * height;
  const regionMap = new Int32Array(n).fill(-1);
  const regions: RegionInfo[] = [];
  const queue = new Int32Array(n);

  for (let start = 0; start < n; start += 1) {
    if (regionMap[start] !== -1) continue;
    const col = labelMap[start]!;
    if (col < 0) continue;
    const tid = thingMap[start]!;
    const id = regions.length;

    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    regionMap[start] = id;

    let pixels = 0;
    let sumL = 0;
    let sumA = 0;
    let sumB = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    let touchesFrame = false;

    while (head < tail) {
      const p = queue[head++]!;
      const x = p % width;
      const y = (p - x) / width;
      pixels += 1;
      sumL += L[p]!;
      sumA += a[p]!;
      sumB += b[p]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesFrame = true;

      if (x > 0) {
        const q = p - 1;
        if (regionMap[q] === -1 && labelMap[q] === col && thingMap[q] === tid) { regionMap[q] = id; queue[tail++] = q; }
      }
      if (x + 1 < width) {
        const q = p + 1;
        if (regionMap[q] === -1 && labelMap[q] === col && thingMap[q] === tid) { regionMap[q] = id; queue[tail++] = q; }
      }
      if (y > 0) {
        const q = p - width;
        if (regionMap[q] === -1 && labelMap[q] === col && thingMap[q] === tid) { regionMap[q] = id; queue[tail++] = q; }
      }
      if (y + 1 < height) {
        const q = p + width;
        if (regionMap[q] === -1 && labelMap[q] === col && thingMap[q] === tid) { regionMap[q] = id; queue[tail++] = q; }
      }
    }

    const meanL = sumL / Math.max(1, pixels);
    const bboxW = maxX - minX + 1;
    const bboxH = maxY - minY + 1;
    const compactness = pixels / Math.max(1, bboxW * bboxH);
    const isKeyFeature =
      !touchesFrame
      && meanL < 0.31
      && compactness > 0.24
      && pixels >= Math.max(10, Math.round(n * 0.00004))
      && pixels <= Math.round(n * 0.025);

    regions.push({
      id,
      colorIndex: col,
      thingId: tid,
      pixels,
      sumL,
      sumA,
      sumB,
      minX,
      maxX,
      minY,
      maxY,
      touchesFrame,
      poleX: (minX + maxX) * 0.5,
      poleY: (minY + maxY) * 0.5,
      inscribedRadius: 0,
      isKeyFeature,
    });
  }

  return { regionMap, regions };
}

/** Fast exact 1D squared Euclidean Distance Transform (Felzenszwalb & Huttenlocher, 2012). */
function edt1d(f: Float32Array, d: Float32Array, v: Int32Array, z: Float32Array, n: number): void {
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;
  for (let q = 1; q < n; q += 1) {
    let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (k > 0 && s <= z[k]!) {
      k -= 1;
      s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k += 1;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q += 1) {
    while (z[k + 1]! < q) k += 1;
    const dx = q - v[k]!;
    d[q] = dx * dx + f[v[k]!]!;
  }
}

/**
 * Computes exact Euclidean distance from every pixel to its region's nearest boundary,
 * and fills each region's Pole of Inaccessibility `(poleX, poleY, inscribedRadius)`.
 */
export function computeRegionPoles(
  regionMap: Int32Array,
  width: number,
  height: number,
  regions: readonly RegionInfo[],
): Float32Array {
  const n = width * height;
  const INF = 1e12;
  const distSq = new Float32Array(n);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const r = regionMap[i]!;
      if (r < 0) {
        distSq[i] = 0;
        continue;
      }
      const isEdge =
        x === 0
        || y === 0
        || x === width - 1
        || y === height - 1
        || regionMap[i - 1] !== r
        || regionMap[i + 1] !== r
        || regionMap[i - width] !== r
        || regionMap[i + width] !== r;
      distSq[i] = isEdge ? 0 : INF;
    }
  }

  const maxDim = Math.max(width, height);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) f[y] = distSq[y * width + x]!;
    edt1d(f, d, v, z, height);
    for (let y = 0; y < height; y += 1) distSq[y * width + x] = d[y]!;
  }
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) f[x] = distSq[row + x]!;
    edt1d(f, d, v, z, width);
    for (let x = 0; x < width; x += 1) distSq[row + x] = d[x]!;
  }

  for (const reg of regions) reg.inscribedRadius = -1;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const rid = regionMap[i]!;
      if (rid < 0) continue;
      const reg = regions[rid]!;
      const rad = Math.sqrt(distSq[i]!) + 0.5;
      if (rad > reg.inscribedRadius + 0.01) {
        reg.inscribedRadius = rad;
        reg.poleX = x + 0.5;
        reg.poleY = y + 0.5;
      } else if (Math.abs(rad - reg.inscribedRadius) <= 0.01) {
        const cx = (reg.minX + reg.maxX) * 0.5;
        const cy = (reg.minY + reg.maxY) * 0.5;
        const curDist = (reg.poleX - cx) ** 2 + (reg.poleY - cy) ** 2;
        const newDist = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2;
        if (newDist < curDist) {
          reg.poleX = x + 0.5;
          reg.poleY = y + 0.5;
        }
      }
    }
  }

  for (const reg of regions) {
    if (reg.inscribedRadius < 0) reg.inscribedRadius = 0.5;
  }

  return distSq;
}

/** Points per working pixel on the target print paper (matching `computeColoringPagePdfLayout`). */
export function printPointsPerWorkPx(
  width: number,
  height: number,
  paperSize: ColoringPagePaperSize,
): number {
  const pageShort = paperSize === 'a4' ? 595.28 : 612;
  const pageLong = paperSize === 'a4' ? 841.89 : 792;
  const isLandscape = width > height;
  const pageW = isLandscape ? pageLong : pageShort;
  const pageH = isLandscape ? pageShort : pageLong;
  const margin = 36;
  const usableW = pageW - margin * 2;
  const usableH = pageH - margin * 2;
  const legendH = isLandscape ? Math.min(138, usableH * 0.25) : Math.min(182, usableH * 0.24);
  const artH = Math.max(120, usableH - legendH - 14);
  return Math.min(usableW / Math.max(1, width), artH / Math.max(1, height));
}

/**
 * Strict floor radius (in working px) required so a readable 7.2 pt 2-digit Paint-by-Numbers numeral
 * sits cleanly inside the region without touching its stroked boundary.
 */
export function strictMinNumberRadiusPx(
  width: number,
  height: number,
  paperSize: ColoringPagePaperSize,
  detail: number,
): number {
  const ptPerPx = printPointsPerWorkPx(width, height, paperSize);
  const t = Math.max(0, Math.min(1, detail / 100));
  const outerStrokePx = Math.max(1.0, Math.max(width, height) * (0.0032 - t * 0.0010));
  const outerStrokePt = Math.max(0.95, Math.min(3.4, outerStrokePx * ptPerPx));
  // 7.2 pt 2-digit glyph needs ~5.3 pt half-diagonal + half stroke width + 1.5 pt breathing room.
  const neededRadiusPt = 7.2 * 0.74 + outerStrokePt * 0.55 + 1.5;
  return Math.max(6.8, neededRadiusPt / Math.max(1e-4, ptPerPx));
}

/**
 * Target minimum inscribed radius (in working px) for Paint by Numbers, strictly monotonic:
 * Small children (detail=0) produces much larger fields than Grown-ups (detail=100),
 * and every field always stays >= `strictMinNumberRadiusPx`.
 */
export function minReadableNumberRadiusPx(
  width: number,
  height: number,
  paperSize: ColoringPagePaperSize,
  detail: number,
): number {
  const ptPerPx = printPointsPerWorkPx(width, height, paperSize);
  const t = Math.max(0, Math.min(1, detail / 100));
  const neededRadiusPt = 11.8 - t * 5.2;
  const strict = strictMinNumberRadiusPx(width, height, paperSize, detail);
  return Math.max(strict, neededRadiusPt / Math.max(1e-4, ptPerPx));
}

interface AdjEdge {
  len: number;
  gradSum: number;
  strongCount: number;
}

function buildAdjacency(
  regionMap: Int32Array,
  grad: Float32Array,
  width: number,
  height: number,
  strongEdgeThresh: number,
): Map<number, Map<number, AdjEdge>> {
  const adj = new Map<number, Map<number, AdjEdge>>();
  const addEdge = (u: number, v: number, g: number) => {
    if (u === v || u < 0 || v < 0) return;
    let mu = adj.get(u);
    if (!mu) { mu = new Map(); adj.set(u, mu); }
    let e = mu.get(v);
    if (!e) { e = { len: 0, gradSum: 0, strongCount: 0 }; mu.set(v, e); }
    e.len += 1;
    e.gradSum += g;
    if (g >= strongEdgeThresh) e.strongCount += 1;
  };

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const r = regionMap[i]!;
      if (r < 0) continue;
      if (x + 1 < width) {
        const r2 = regionMap[i + 1]!;
        if (r2 >= 0 && r2 !== r) {
          const g = Math.max(grad[i]!, grad[i + 1]!);
          addEdge(r, r2, g);
          addEdge(r2, r, g);
        }
      }
      if (y + 1 < height) {
        const r2 = regionMap[i + width]!;
        if (r2 >= 0 && r2 !== r) {
          const g = Math.max(grad[i]!, grad[i + width]!);
          addEdge(r, r2, g);
          addEdge(r2, r, g);
        }
      }
    }
  }
  return adj;
}

/**
 * Splits a single large Paint-by-Numbers region along its internal OKLab luminance (or chroma) median
 * when aggressive merging would otherwise drop the palette below the 8-color minimum.
 */
function trySplitLargestRegionForColorFloor(
  labelMap: Int32Array,
  regionMap: Int32Array,
  regions: readonly RegionInfo[],
  smoothed: OklabImage,
  thingMap: Uint8Array,
  activeMask: Uint8Array | null,
  newColorIndex: number,
  minStrictRad: number,
): PaletteColorLab | null {
  const { width, height, L, a, b } = smoothed;
  const candidates = [...regions]
    .filter((r) => r.inscribedRadius >= minStrictRad * 1.95 && r.pixels >= 400)
    .sort((u, v) => v.pixels - u.pixels);

  for (const reg of candidates) {
    const pxIndices: number[] = [];
    let meanL = 0;
    let meanA = 0;
    let meanB = 0;
    for (let y = reg.minY; y <= reg.maxY; y += 1) {
      const row = y * width;
      for (let x = reg.minX; x <= reg.maxX; x += 1) {
        const idx = row + x;
        if (regionMap[idx] === reg.id) {
          pxIndices.push(idx);
          meanL += L[idx]!;
          meanA += a[idx]!;
          meanB += b[idx]!;
        }
      }
    }
    if (pxIndices.length < 400) continue;
    meanL /= pxIndices.length;
    meanA /= pxIndices.length;
    meanB /= pxIndices.length;

    let varL = 0;
    let varA = 0;
    let varB = 0;
    for (const idx of pxIndices) {
      varL += (L[idx]! - meanL) ** 2;
      varA += (a[idx]! - meanA) ** 2;
      varB += (b[idx]! - meanB) ** 2;
    }
    varL /= pxIndices.length;
    varA = (varA / pxIndices.length) * 4;
    varB = (varB / pxIndices.length) * 4;
    const maxVar = Math.max(varL, varA, varB);
    if (maxVar < 0.00004) continue;

    // Project onto the highest-variance OKLab axis and split cleanly at its mean.
    const axis: 'L' | 'a' | 'b' = varL >= varA && varL >= varB ? 'L' : varA >= varB ? 'a' : 'b';
    const thresh = axis === 'L' ? meanL : axis === 'a' ? meanA : meanB;
    const plane = axis === 'L' ? L : axis === 'a' ? a : b;

    const trial = labelMap.slice();
    let splitCount = 0;
    for (const idx of pxIndices) {
      if (plane[idx]! > thresh) {
        trial[idx] = newColorIndex;
        splitCount += 1;
      }
    }
    if (splitCount < 140 || pxIndices.length - splitCount < 140) continue;

    // Smooth the newly introduced split gently inside `reg` so the cut follows natural smooth contours.
    const smoothedTrial = smoothLabelMap(trial, width, height, thingMap, activeMask, 2, 1);
    const checkLabeled = labelConnectedRegions(smoothedTrial, thingMap, smoothed);
    computeRegionPoles(checkLabeled.regionMap, width, height, checkLabeled.regions);

    // Keep only if the new color forms at least one clean readable region >= minStrictRad,
    // and any tiny splinter of the new color gets re-absorbed into the old color.
    let bestNewReg: RegionInfo | null = null;
    for (const cr of checkLabeled.regions) {
      if (cr.colorIndex === newColorIndex) {
        if (!bestNewReg || cr.inscribedRadius > bestNewReg.inscribedRadius) bestNewReg = cr;
      }
    }
    if (!bestNewReg || bestNewReg.inscribedRadius < minStrictRad * 1.05) continue;

    // Also confirm the original color retained at least one readable half inside `reg`.
    let keptOldReadable = false;
    for (const cr of checkLabeled.regions) {
      if (cr.colorIndex === reg.colorIndex && cr.inscribedRadius >= minStrictRad * 1.05) {
        keptOldReadable = true;
        break;
      }
    }
    if (!keptOldReadable) continue;

    // Commit only the clean readable components of `newColorIndex` back to `labelMap`.
    let nSumL = 0;
    let nSumA = 0;
    let nSumB = 0;
    let nCnt = 0;
    for (const idx of pxIndices) {
      const crId = checkLabeled.regionMap[idx]!;
      if (crId < 0) continue;
      const cr = checkLabeled.regions[crId]!;
      if (cr.colorIndex === newColorIndex && cr.inscribedRadius >= minStrictRad * 1.02) {
        labelMap[idx] = newColorIndex;
        nSumL += L[idx]!;
        nSumA += a[idx]!;
        nSumB += b[idx]!;
        nCnt += 1;
      }
    }
    if (nCnt >= 120) {
      return paletteColorFromOklab(nSumL / nCnt, nSumA / nCnt, nSumB / nCnt);
    }
  }
  return null;
}

/**
 * Places Paint-by-Numbers field numbers so EVERY visually enclosed lobe gets a centered, readable number:
 * 1. Erodes each region at `neckHalfWidth` (`max(2.6, outerStrokePx * 1.25)`) to detect lobes connected only
 *    by pinched necks (like wall-to-sofa-cushion or snaking sand bands) and numbers EVERY substantial lobe!
 * 2. Within any huge spanning lobe, iteratively places additional numbers well separated from all existing ones.
 * 3. Strictly caps `fontSize` inside `(radius - strokeHalf - padding)` so a number NEVER touches a line.
 */
function placePaintByNumbersFieldNumbers(
  regionMap: Int32Array,
  distSq: Float32Array,
  regions: readonly RegionInfo[],
  width: number,
  height: number,
  paperSize: ColoringPagePaperSize,
  detail: number,
  minAreaPx: number,
): FieldNumberPlacement[] {
  const n = width * height;
  const t = Math.max(0, Math.min(1, detail / 100));
  const minRad = minReadableNumberRadiusPx(width, height, paperSize, detail);
  const strictRad = strictMinNumberRadiusPx(width, height, paperSize, detail);
  const ptPerPx = printPointsPerWorkPx(width, height, paperSize);
  const outerStrokePx = Math.max(1.0, Math.max(width, height) * (0.0032 - t * 0.0010));
  // Taubin smoothing + stroke width can visually pinch necks narrower than ~3.2x stroke width.
  const neckHalfWidth = Math.max(3.6, outerStrokePx * 1.65);
  const neckSq = (neckHalfWidth - 0.5) * (neckHalfWidth - 0.5);

  const makeFontSize = (colorNumber: number, rad: number): number => {
    const twoDigit = colorNumber >= 10;
    const clearRad = Math.max(1.8, rad - outerStrokePx * 0.55 - 1.2 / Math.max(1e-4, ptPerPx));
    const maxFitFont = clearRad / (twoDigit ? 0.76 : 0.54);
    const targetFont = minRad * (twoDigit ? 1.02 : 1.18);
    return Math.min(maxFitFont, Math.max(5.5 / Math.max(1e-4, ptPerPx), Math.min(targetFont * 1.35, maxFitFont)));
  };

  // Scratch buffers for finding visually separated core lobes inside each region.
  const coreVisited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const numbers: FieldNumberPlacement[] = [];

  for (const reg of regions) {
    if (reg.pixels <= 0) continue;
    const colorNumber = reg.colorIndex + 1;
    const placedInRegion: FieldNumberPlacement[] = [];

    // 1. Find all 4-connected core lobes (pixels with distance to border >= neckHalfWidth).
    const lobes: Array<{ x: number; y: number; radius: number; pixels: number }> = [];
    for (let y = reg.minY; y <= reg.maxY; y += 1) {
      const row = y * width;
      for (let x = reg.minX; x <= reg.maxX; x += 1) {
        const start = row + x;
        if (regionMap[start] !== reg.id || coreVisited[start] || distSq[start]! < neckSq) continue;

        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        coreVisited[start] = 1;

        let bestRad = -1;
        let bestX = x + 0.5;
        let bestY = y + 0.5;
        let sumX = 0;
        let sumY = 0;
        while (head < tail) {
          const p = queue[head++]!;
          const px = p % width;
          const py = (p - px) / width;
          sumX += px;
          sumY += py;
          const rad = Math.sqrt(distSq[p]!) + 0.5;
          if (rad > bestRad + 0.01) {
            bestRad = rad;
            bestX = px + 0.5;
            bestY = py + 0.5;
          }
          if (px > reg.minX) {
            const q = p - 1;
            if (!coreVisited[q] && regionMap[q] === reg.id && distSq[q]! >= neckSq) { coreVisited[q] = 1; queue[tail++] = q; }
          }
          if (px < reg.maxX) {
            const q = p + 1;
            if (!coreVisited[q] && regionMap[q] === reg.id && distSq[q]! >= neckSq) { coreVisited[q] = 1; queue[tail++] = q; }
          }
          if (py > reg.minY) {
            const q = p - width;
            if (!coreVisited[q] && regionMap[q] === reg.id && distSq[q]! >= neckSq) { coreVisited[q] = 1; queue[tail++] = q; }
          }
          if (py < reg.maxY) {
            const q = p + width;
            if (!coreVisited[q] && regionMap[q] === reg.id && distSq[q]! >= neckSq) { coreVisited[q] = 1; queue[tail++] = q; }
          }
        }
        // Re-center tie-breaking around lobe centroid for visual poise.
        const cx = sumX / Math.max(1, tail);
        const cy = sumY / Math.max(1, tail);
        let bestCenterDist = (bestX - cx) ** 2 + (bestY - cy) ** 2;
        for (let k = 0; k < tail; k += 1) {
          const p = queue[k]!;
          const rad = Math.sqrt(distSq[p]!) + 0.5;
          if (Math.abs(rad - bestRad) <= 0.15) {
            const px = (p % width) + 0.5;
            const py = ((p - (p % width)) / width) + 0.5;
            const cd = (px - cx) ** 2 + (py - cy) ** 2;
            if (cd < bestCenterDist) {
              bestCenterDist = cd;
              bestX = px;
              bestY = py;
            }
          }
        }
        lobes.push({ x: bestX, y: bestY, radius: bestRad, pixels: tail });
      }
    }

    lobes.sort((u, v) => v.radius - u.radius);
    // Distinct pinched lobes are already separated by a visual wall, so only prevent overlap right across the pinch.
    const lobeSepMin = Math.max(strictRad * 2.0, 14);

    for (const lobe of lobes) {
      // Every visually enclosed pinched lobe that can fit a readable print numeral gets numbered;
      // never sprinkle microscopic digits into tiny corner slivers.
      if (placedInRegion.length > 0 && (lobe.radius < strictRad * 0.96 || lobe.pixels < 36)) continue;
      const tooClose = placedInRegion.some((p) => Math.hypot(p.x - lobe.x, p.y - lobe.y) < lobeSepMin);
      if (tooClose) continue;
      placedInRegion.push({
        colorNumber,
        x: lobe.x,
        y: lobe.y,
        radius: lobe.radius,
        fontSize: makeFontSize(colorNumber, lobe.radius),
      });
    }

    // Fallback: guarantee EVERY surviving region receives at least its primary Pole of Inaccessibility number.
    if (placedInRegion.length === 0) {
      placedInRegion.push({
        colorNumber,
        x: reg.poleX,
        y: reg.poleY,
        radius: reg.inscribedRadius,
        fontSize: makeFontSize(colorNumber, reg.inscribedRadius),
      });
    }

    // 2. Iteratively add helpful extra numbers across huge wide spanning regions (sky, walls, broad sand)
    // so long arms never look empty, without crowding or sprinkling too many repeats.
    const span = Math.hypot(reg.maxX - reg.minX, reg.maxY - reg.minY);
    const minSep = Math.max(minRad * 6.8, Math.min(width, height) * 0.23);
    if (span >= minSep * 1.2 && reg.pixels >= minAreaPx * 3.5) {
      for (let extra = 0; extra < 2; extra += 1) {
        let bestRad2 = Math.max(strictRad * 1.05, minRad * 0.92);
        let bestX2 = -1;
        let bestY2 = -1;
        for (let y = reg.minY; y <= reg.maxY; y += 3) {
          const row = y * width;
          for (let x = reg.minX; x <= reg.maxX; x += 3) {
            const idx = row + x;
            if (regionMap[idx] !== reg.id) continue;
            const rad = Math.sqrt(distSq[idx]!) + 0.5;
            if (rad <= bestRad2) continue;
            const px = x + 0.5;
            const py = y + 0.5;
            let farEnough = true;
            for (const existing of placedInRegion) {
              if (Math.hypot(px - existing.x, py - existing.y) < minSep) {
                farEnough = false;
                break;
              }
            }
            if (!farEnough) continue;
            bestRad2 = rad;
            bestX2 = px;
            bestY2 = py;
          }
        }
        if (bestX2 < 0 || bestY2 < 0) break;
        placedInRegion.push({
          colorNumber,
          x: bestX2,
          y: bestY2,
          radius: bestRad2,
          fontSize: makeFontSize(colorNumber, bestRad2),
        });
      }
    }

    for (const item of placedInRegion) numbers.push(item);
  }

  return numbers;
}

/**
 * Builds a leak-free Marker-Controlled Watershed partition directly on the RGF edge gradient `grad`.
 * Seeds sit strictly inside low-gradient interiors split by `(initialColorMap, thingMap)`, then flood
 * in O(N) via a 256-bucket priority queue so every boundary lands cleanly on the 1-pixel gradient ridge
 * (100% closed regions, zero double lines, zero artificial cuts across smooth gradients).
 */
function buildGradientWatershedLabels(
  initialColorMap: Int32Array,
  grad: Float32Array,
  width: number,
  height: number,
  thingMap: Uint8Array,
  activeMask: Uint8Array | null,
  seedFloor = 0.024,
): Int32Array {
  const n = width * height;
  const isSeed = new Uint8Array(n);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (activeMask && !activeMask[i]) continue;
      if (initialColorMap[i]! < 0) continue;
      const g = grad[i]!;
      if (g < seedFloor) {
        isSeed[i] = 1;
      } else if (
        x > 0 && y > 0 && x + 1 < width && y + 1 < height && g < 0.065
        && g <= grad[i - 1]! && g <= grad[i + 1]! && g <= grad[i - width]! && g <= grad[i + width]!
        && g <= grad[i - width - 1]! && g <= grad[i - width + 1]! && g <= grad[i + width - 1]! && g <= grad[i + width + 1]!
      ) {
        isSeed[i] = 1;
      }
    }
  }

  const labels = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let nextBasin = 0;

  for (let start = 0; start < n; start += 1) {
    if (!isSeed[start] || labels[start] !== -1) continue;
    const col = initialColorMap[start]!;
    const tid = thingMap[start]!;
    const bid = nextBasin++;
    let head = 0;
    let tail = 0;
    labels[start] = bid;
    queue[tail++] = start;
    while (head < tail) {
      const p = queue[head++]!;
      const x = p % width;
      const y = (p - x) / width;
      if (x > 0) {
        const q = p - 1;
        if (isSeed[q] && labels[q] === -1 && initialColorMap[q] === col && thingMap[q] === tid) {
          labels[q] = bid; queue[tail++] = q;
        }
      }
      if (x + 1 < width) {
        const q = p + 1;
        if (isSeed[q] && labels[q] === -1 && initialColorMap[q] === col && thingMap[q] === tid) {
          labels[q] = bid; queue[tail++] = q;
        }
      }
      if (y > 0) {
        const q = p - width;
        if (isSeed[q] && labels[q] === -1 && initialColorMap[q] === col && thingMap[q] === tid) {
          labels[q] = bid; queue[tail++] = q;
        }
      }
      if (y + 1 < height) {
        const q = p + width;
        if (isSeed[q] && labels[q] === -1 && initialColorMap[q] === col && thingMap[q] === tid) {
          labels[q] = bid; queue[tail++] = q;
        }
      }
    }
  }

  if (nextBasin === 0) return initialColorMap.slice();

  // O(N) 256-bucket watershed flood respecting activeMask and thingMap walls.
  const headB = new Int32Array(256).fill(-1);
  const tailB = new Int32Array(256).fill(-1);
  const nextN = new Int32Array(n).fill(-1);
  const inQ = new Uint8Array(n);
  const bucketOf = (g: number) => Math.max(0, Math.min(255, Math.round(g * 900)));
  const push = (idx: number): number => {
    inQ[idx] = 1;
    const b = bucketOf(grad[idx]!);
    if (headB[b] === -1) {
      headB[b] = idx;
      tailB[b] = idx;
    } else {
      nextN[tailB[b]!] = idx;
      tailB[b] = idx;
    }
    return b;
  };

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (labels[i] !== -1 || (activeMask && !activeMask[i]) || initialColorMap[i]! < 0) continue;
      const tid = thingMap[i]!;
      const hasSeedNb =
        (x > 0 && labels[i - 1]! !== -1 && thingMap[i - 1] === tid)
        || (x + 1 < width && labels[i + 1]! !== -1 && thingMap[i + 1] === tid)
        || (y > 0 && labels[i - width]! !== -1 && thingMap[i - width] === tid)
        || (y + 1 < height && labels[i + width]! !== -1 && thingMap[i + width] === tid);
      if (hasSeedNb) push(i);
    }
  }

  let curB = 0;
  while (curB < 256) {
    if (headB[curB] === -1) {
      curB += 1;
      continue;
    }
    const p = headB[curB]!;
    headB[curB] = nextN[p]!;
    if (headB[curB] === -1) tailB[curB] = -1;

    const x = p % width;
    const y = (p - x) / width;
    const tid = thingMap[p]!;
    let chosen = -1;
    let bestG = Infinity;
    const consider = (q: number) => {
      if (labels[q]! !== -1 && thingMap[q] === tid && grad[q]! < bestG) {
        bestG = grad[q]!;
        chosen = labels[q]!;
      }
    };
    if (x > 0) consider(p - 1);
    if (x + 1 < width) consider(p + 1);
    if (y > 0) consider(p - width);
    if (y + 1 < height) consider(p + width);
    if (chosen === -1) continue;

    labels[p] = chosen;
    const tryPush = (q: number) => {
      if (labels[q] === -1 && !inQ[q] && (!activeMask || activeMask[q]) && initialColorMap[q]! >= 0 && thingMap[q] === tid) {
        const b = push(q);
        if (b < curB) curB = b;
      }
    };
    if (x > 0) tryPush(p - 1);
    if (x + 1 < width) tryPush(p + 1);
    if (y > 0) tryPush(p - width);
    if (y + 1 < height) tryPush(p + width);
  }

  // Fallback for any isolated unseeded active pixel (e.g. an active component with no flat seed).
  for (let i = 0; i < n; i += 1) {
    if (labels[i] === -1 && (!activeMask || activeMask[i]) && initialColorMap[i]! >= 0) {
      labels[i] = nextBasin + initialColorMap[i]!;
    }
  }
  return labels;
}

export interface CleanRegionPartitionInput {
  readonly smoothed: OklabImage;
  readonly original: OklabImage;
  readonly initialColorMap: Int32Array;
  readonly palette: readonly PaletteColorLab[];
  readonly thingMap: Uint8Array;
  readonly activeMask: Uint8Array | null;
  readonly protectMask: Uint8Array | null;
  readonly kind: ColoringPageKind;
  readonly detail: number;
  readonly requestedColors: number;
  readonly paperSize: ColoringPagePaperSize;
  readonly hasSubject: boolean;
  readonly signal?: AbortSignal;
}

/**
 * Generator stepper building the clean planar region partition:
 * - **Coloring page**: starts from RGF-smoothed OKLab quantization (zero watershed leakage!) and applies
 *   non-cascading smooth-ramp suppression so curved shading bands on walls/mugs/cheeks disappear while real
 *   object/part edges (mug top rim, sneaker sole, sofa cushions, dog eyes/nose/mouth, horizon) stay closed
 *   and bold; then absorbs small enclosed degree-1 floating specks.
 * - **Paint by Numbers**: starts from the 8..24 OKLab palette partition, merges every field below the strict
 *   readable number radius (zero skipped blank fields), enforces the 8-color floor, and numbers every pinched lobe!
 */
export function* buildCleanRegionPartitionSteps(
  input: CleanRegionPartitionInput,
): Generator<number, SegmentedPage, void> {
  const {
    smoothed,
    original,
    initialColorMap,
    thingMap,
    activeMask,
    protectMask,
    kind,
    detail,
    requestedColors,
    paperSize,
    hasSubject,
    signal,
  } = input;
  const palette: PaletteColorLab[] = [...input.palette];
  const { width, height } = smoothed;
  const n = width * height;
  const t = Math.max(0, Math.min(1, detail / 100));

  const grad = computeOklabGradient(smoothed);
  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.08;

  // Coloring Page starts from Marker-Controlled Watershed directly on the RGF edge gradient so every
  // boundary lands on the exact 1-pixel object edge ridge (100% closed, zero wall lines, crisp dog/mug/sofa/sneaker).
  // Paint by Numbers starts from smoothed OKLab palette labels so every field maps to its exact named color.
  let labelMap = kind === 'paint-by-numbers'
    ? smoothLabelMap(
      smoothLabelMap(initialColorMap, width, height, thingMap, activeMask, t < 0.35 ? 2 : 1, 2),
      width,
      height,
      thingMap,
      activeMask,
      2,
      1,
    )
    : smoothLabelMap(
      buildGradientWatershedLabels(initialColorMap, grad, width, height, thingMap, activeMask, 0.018),
      width,
      height,
      thingMap,
      activeMask,
      1,
      1,
    );

  // Coloring page prunes specks by area & thin slivers (preserving mug rims, shoe soles, table legs, dog eyes);
  // Paint by Numbers enforces the exact physical print radius so every field comfortably holds its number.
  const minAreaShare = kind === 'coloring'
    ? 0.0018 * Math.pow(0.20, t) // 0.18% kids -> 0.036% grown-ups
    : 0.0046 * Math.pow(0.095, t); // 0.46% kids -> 0.044% grown-ups
  const minAreaPx = Math.max(22, Math.round(n * minAreaShare));

  const strictPbnRad = strictMinNumberRadiusPx(width, height, paperSize, detail);
  const minRadiusPx = kind === 'paint-by-numbers'
    ? minReadableNumberRadiusPx(width, height, paperSize, detail)
    : 1.5 + (1 - t) * 1.6;

  const strongEdgeThresh = kind === 'coloring' ? (0.068 - t * 0.018) : (0.032 - t * 0.010);
  // Edge-guided smooth-ramp thresholds for Coloring Page: dissolve flat lighting gradients on walls,
  // skies, and smooth cylinders (where local border gradient is near zero) while strictly preserving
  // real object edges (portrait face oval, sofa cushions, window, painting frame, mug rim, sneaker sole).
  const smoothRampGradMax = kind === 'coloring' ? (0.043 - t * 0.013) : (0.014 - t * 0.005);
  const smoothRampStrongMax = kind === 'coloring' ? (0.18 - t * 0.04) : 0.14;
  const smoothRampChromaMax = kind === 'coloring' ? (0.028 - t * 0.006) : 0.022;
  const smoothRampLumaMax = kind === 'coloring' ? (0.15 - t * 0.03) : 0.08;

  const regionFaceShare = (reg: RegionInfo, rMap: Int32Array): number => {
    if (!protectMask) return 0;
    let hits = 0;
    for (let y = reg.minY; y <= reg.maxY; y += 1) {
      const row = y * width;
      for (let x = reg.minX; x <= reg.maxX; x += 1) {
        const idx = row + x;
        if (rMap[idx] === reg.id && protectMask[idx]) hits += 1;
      }
    }
    return hits / Math.max(1, reg.pixels);
  };

  let regionMap: Int32Array = new Int32Array(n).fill(-1);
  let regions: RegionInfo[] = [];

  const maxRounds = kind === 'paint-by-numbers' ? 10 : 6;
  const colorFloorTarget = Math.max(PAINT_COLORS_MIN, Math.round(requestedColors * 0.85));

  for (let round = 0; round < maxRounds; round += 1) {
    if (signal?.aborted) throw new ColoringPageCancelledError();

    const labeled = labelConnectedRegions(labelMap, thingMap, smoothed);
    regionMap = labeled.regionMap;
    regions = labeled.regions;
    if (regions.length <= 1) break;

    computeRegionPoles(regionMap, width, height, regions);
    const adj = buildAdjacency(regionMap, grad, width, height, strongEdgeThresh);

    // Refine `isKeyFeature`: require dark subject features (dog eyes/nose/mouth, mug interior rim)
    // to actually contrast with their neighbors, and disable region-blob key features inside verified
    // human faces where clean 1-px facial expression strokes (`extractFacialFeatureLines`) draw eyes/smile.
    const faceShares = kind === 'coloring' && protectMask
      ? regions.map((r) => regionFaceShare(r, regionMap))
      : null;

    if (kind === 'coloring') {
      for (const reg of regions) {
        if (!reg.isKeyFeature) continue;
        if ((faceShares?.[reg.id] ?? 0) >= 0.4) {
          reg.isKeyFeature = false;
          continue;
        }
        const rL = reg.sumL / Math.max(1, reg.pixels);
        const nb = adj.get(reg.id);
        let maxNbL = 0;
        if (nb) {
          for (const [nid] of nb) {
            const nr = regions[nid]!;
            if (nr.thingId === reg.thingId) {
              const nl = nr.sumL / Math.max(1, nr.pixels);
              if (nl > maxNbL) maxNbL = nl;
            }
          }
        }
        if (maxNbL - rL < 0.18) reg.isKeyFeature = false;
      }
    }

    const parent = new Int32Array(regions.length);
    const cPixels = new Float64Array(regions.length);
    const cSumL = new Float64Array(regions.length);
    const cSumA = new Float64Array(regions.length);
    const cSumB = new Float64Array(regions.length);
    for (let i = 0; i < regions.length; i += 1) {
      parent[i] = i;
      cPixels[i] = regions[i]!.pixels;
      cSumL[i] = regions[i]!.sumL;
      cSumA[i] = regions[i]!.sumA;
      cSumB[i] = regions[i]!.sumB;
    }
    const find = (x: number): number => {
      let cur = x;
      while (parent[cur] !== cur) cur = parent[cur]!;
      let p = x;
      while (p !== cur) { const nxt = parent[p]!; parent[p] = cur; p = nxt; }
      return cur;
    };
    const mergeInto = (child: number, target: number) => {
      parent[child] = target;
      cPixels[target] = cPixels[target]! + cPixels[child]!;
      cSumL[target] = cSumL[target]! + cSumL[child]!;
      cSumA[target] = cSumA[target]! + cSumA[child]!;
      cSumB[target] = cSumB[target]! + cSumB[child]!;
    };

    const colorRegionCounts = kind === 'paint-by-numbers' ? new Int32Array(Math.max(1, palette.length)) : null;
    let survivingColorCount = 0;
    if (colorRegionCounts) {
      for (const r of regions) {
        if (r.colorIndex >= 0 && r.colorIndex < colorRegionCounts.length) {
          if (colorRegionCounts[r.colorIndex] === 0) survivingColorCount += 1;
          colorRegionCounts[r.colorIndex] = colorRegionCounts[r.colorIndex]! + 1;
        }
      }
    }

    let merges = 0;

    // Pass A: merge tiny specks and too-narrow regions (smallest first).
    const order = regions.map((_, i) => i).sort((u, v) => regions[u]!.pixels - regions[v]!.pixels);
    for (const rid of order) {
      const reg = regions[rid]!;
      if (find(rid) !== rid) continue;
      const neighbors = adj.get(rid);
      if (!neighbors || neighbors.size === 0) continue;

      const isKey = kind === 'coloring' && reg.isKeyFeature;
      const reqArea = isKey ? Math.max(10, Math.round(minAreaPx * 0.08)) : minAreaPx;
      const reqRadius = isKey ? 1.15 : minRadiusPx;

      const tooSmall = reg.pixels < reqArea;
      const tooNarrow = reg.inscribedRadius < reqRadius;
      if (!tooSmall && !tooNarrow) continue;

      // Protect the last readable region of a Paint-by-Numbers color to avoid dropping below 8 colors
      // (or unnecessarily collapsing higher requested counts), while NEVER keeping an unreadable tiny sliver.
      const isProtectedLastColor =
        colorRegionCounts !== null
        && survivingColorCount <= colorFloorTarget
        && reg.colorIndex >= 0
        && colorRegionCounts[reg.colorIndex] === 1
        && reg.inscribedRadius >= strictPbnRad
        && reg.pixels >= 48;
      if (isProtectedLastColor) continue;

      const rL = cSumL[rid]! / Math.max(1, cPixels[rid]!);
      const rA = cSumA[rid]! / Math.max(1, cPixels[rid]!);
      const rB = cSumB[rid]! / Math.max(1, cPixels[rid]!);

      let bestTarget = -1;
      let bestScore = Infinity;
      for (const [nid, edge] of neighbors) {
        const rootN = find(nid);
        if (rootN === rid) continue;
        const nReg = regions[rootN]!;
        const sameThing = nReg.thingId === reg.thingId;
        const allowCrossThing = kind === 'paint-by-numbers'
          ? reg.inscribedRadius < strictPbnRad * 0.92 && reg.pixels < reqArea * 0.85
          : reg.pixels < Math.max(16, minAreaPx * 0.14);
        if (!sameThing && !allowCrossThing) continue;
        const nL = cSumL[rootN]! / Math.max(1, cPixels[rootN]!);
        const nA = cSumA[rootN]! / Math.max(1, cPixels[rootN]!);
        const nB = cSumB[rootN]! / Math.max(1, cPixels[rootN]!);
        const cDist = oklabDistSq(rL, rA, rB, nL, nA, nB);
        const meanGrad = edge.gradSum / Math.max(1, edge.len);
        const borderBias = 1 / (1 + edge.len * 0.04);
        const score = (cDist * (kind === 'paint-by-numbers' ? 1.5 : 1.0) + meanGrad * 0.55) * borderBias + (sameThing ? 0 : 0.85);
        if (score < bestScore) {
          bestScore = score;
          bestTarget = rootN;
        }
      }
      if (bestTarget >= 0) {
        mergeInto(rid, bestTarget);
        if (colorRegionCounts && reg.colorIndex >= 0) {
          colorRegionCounts[reg.colorIndex] = colorRegionCounts[reg.colorIndex]! - 1;
          if (colorRegionCounts[reg.colorIndex] === 0) survivingColorCount -= 1;
        }
        merges += 1;
      }
    }

    // Pass B (Coloring Page): Edge-guided smooth-ramp & shading-band dissolution.
    // Merges adjacent lighting bands along boundaries with weak local edge gradient (wiping blank wall
    // vignettes, curved mug shading, and sky bands) while keeping crisp real object edges intact.
    if (kind === 'coloring' && round <= 4) {
      const pairs: Array<{
        u: number; v: number; edge: AdjEdge; score: number;
        inFace: boolean; isFlatRamp: boolean;
      }> = [];
      for (const [u, nb] of adj) {
        for (const [v, edge] of nb) {
          if (u >= v) continue;
          const ru = regions[u]!;
          const rv = regions[v]!;
          if (ru.thingId !== rv.thingId) continue;
          if (ru.isKeyFeature || rv.isKeyFeature) continue;
          const meanGrad = edge.gradSum / Math.max(1, edge.len);
          const strongShare = edge.strongCount / Math.max(1, edge.len);
          const uL = ru.sumL / ru.pixels;
          const uA = ru.sumA / ru.pixels;
          const uB = ru.sumB / ru.pixels;
          const vL = rv.sumL / rv.pixels;
          const vA = rv.sumA / rv.pixels;
          const vB = rv.sumB / rv.pixels;
          const chromaJump = Math.hypot(uA - vA, uB - vB);
          const lumaJump = Math.abs(uL - vL);

          // Inside a verified portrait face, merge warm skin-tone shading bands cleanly into one open face
          // while NEVER merging dark hair (L < 0.34) or collar into skin.
          const uFace = (faceShares?.[u] ?? 0) >= 0.45;
          const vFace = (faceShares?.[v] ?? 0) >= 0.45;
          const bothWarmSkin =
            uFace && vFace
            && uL > 0.36 && vL > 0.36
            && chromaJump < 0.052
            && lumaJump < 0.28
            && meanGrad < 0.095;

          // Truly zero-edge lighting/vignette gradient (blank studio walls, smooth skies):
          // local border gradient is flat (`meanGrad < 0.022`, almost zero strong edge pixels) — merge
          // flat walls cleanly while keeping transitive live-color guards so hair/objects never fuse!
          const isZeroEdgeWall =
            meanGrad < 0.022
            && strongShare <= 0.06
            && chromaJump < 0.026
            && lumaJump < 0.30;

          // Gentle wall shadow / curved surface gradient (e.g. soft sunlit wall arch behind a painting).
          const isSoftWallShadow =
            meanGrad < 0.032
            && strongShare <= 0.14
            && chromaJump < 0.016
            && lumaJump < 0.11;

          // Gentle shading band between tones of the same surface/object.
          const longEdgeScale = edge.len >= 56 ? 0.82 : 1.0;
          const isSmoothRamp =
            meanGrad < smoothRampGradMax * longEdgeScale
            && strongShare < smoothRampStrongMax
            && chromaJump < smoothRampChromaMax
            && lumaJump < smoothRampLumaMax;

          if (!bothWarmSkin && !isZeroEdgeWall && !isSoftWallShadow && !isSmoothRamp) continue;
          pairs.push({
            u,
            v,
            edge,
            inFace: bothWarmSkin,
            isFlatRamp: isZeroEdgeWall || isSoftWallShadow,
            score: (bothWarmSkin ? -3 : isZeroEdgeWall ? -2 : isSoftWallShadow ? -1 : 0) + meanGrad + chromaJump * 1.4 + lumaJump * 0.22,
          });
        }
      }
      pairs.sort((a, b) => a.score - b.score);

      for (const pair of pairs) {
        const ru = find(pair.u);
        const rv = find(pair.v);
        if (ru === rv) continue;
        // Re-check live merged cluster color jump so transitive chains stop before crossing distinct objects.
        const uL = cSumL[ru]! / Math.max(1, cPixels[ru]!);
        const uA = cSumA[ru]! / Math.max(1, cPixels[ru]!);
        const uB = cSumB[ru]! / Math.max(1, cPixels[ru]!);
        const vL = cSumL[rv]! / Math.max(1, cPixels[rv]!);
        const vA = cSumA[rv]! / Math.max(1, cPixels[rv]!);
        const vB = cSumB[rv]! / Math.max(1, cPixels[rv]!);
        const liveChroma = Math.hypot(uA - vA, uB - vB);
        const liveLuma = Math.abs(uL - vL);
        const maxLiveChroma = pair.isFlatRamp ? 0.038 : smoothRampChromaMax * 1.25;
        const maxLiveLuma = pair.isFlatRamp ? 0.34 : smoothRampLumaMax * 1.25;
        if (!pair.inFace && (liveChroma >= maxLiveChroma || liveLuma >= maxLiveLuma)) continue;

        if (cPixels[ru]! >= cPixels[rv]!) mergeInto(rv, ru);
        else mergeInto(ru, rv);
        merges += 1;
      }
    }

    // Pass B2 (Coloring Page): Eliminate bokeh / anti-aliasing double-line halo ribbons!
    // A thin elongated region sandwiched between a dark neighbor A and bright neighbor B whose
    // lightness lies strictly between L_A and L_B is a transition blur halo (e.g. hair vs wall,
    // mug edge, shoulder outline), never a real dark/bright object feature.
    if (kind === 'coloring' && round <= 4) {
      const haloMaxRad = 7.8 - t * 1.4;
      for (const rid of order) {
        const reg = regions[rid]!;
        if (find(rid) !== rid || reg.isKeyFeature || reg.inscribedRadius > haloMaxRad || reg.pixels > n * 0.032) continue;
        const nb = adj.get(rid);
        if (!nb || nb.size < 2) continue;

        let totalPerim = 0;
        for (const [, edge] of nb) totalPerim += edge.len;
        // Only elongated thin ribbons (`perimeter / sqrt(area) > 4.6`), never compact circles/eyes/rims.
        if (totalPerim / Math.sqrt(Math.max(1, reg.pixels)) < 4.6) continue;

        const rL = cSumL[rid]! / Math.max(1, cPixels[rid]!);
        const rA = cSumA[rid]! / Math.max(1, cPixels[rid]!);
        const rB = cSumB[rid]! / Math.max(1, cPixels[rid]!);

        // Find the two longest-border same-thing neighbors larger than this ribbon.
        const largeNbs: Array<{ root: number; len: number; L: number; A: number; B: number }> = [];
        const seenRoots = new Set<number>();
        for (const [nid, edge] of nb) {
          const rootN = find(nid);
          if (rootN === rid || seenRoots.has(rootN)) continue;
          const nReg = regions[rootN]!;
          if (nReg.thingId !== reg.thingId || cPixels[rootN]! <= cPixels[rid]! * 1.35) continue;
          seenRoots.add(rootN);
          largeNbs.push({
            root: rootN,
            len: edge.len,
            L: cSumL[rootN]! / cPixels[rootN]!,
            A: cSumA[rootN]! / cPixels[rootN]!,
            B: cSumB[rootN]! / cPixels[rootN]!,
          });
        }
        if (largeNbs.length < 2) continue;
        largeNbs.sort((x, y) => y.len - x.len);
        const na = largeNbs[0]!;
        const nb2 = largeNbs[1]!;
        const loL = Math.min(na.L, nb2.L);
        const hiL = Math.max(na.L, nb2.L);
        if (hiL - loL < 0.14) continue;
        // Strictly intermediate lightness between the two flanking surfaces (transition/blur halo).
        if (rL > loL + 0.02 && rL < hiL - 0.02) {
          const dA = oklabDistSq(rL, rA, rB, na.L, na.A, na.B);
          const dB = oklabDistSq(rL, rA, rB, nb2.L, nb2.A, nb2.B);
          mergeInto(rid, dA <= dB ? na.root : nb2.root);
          merges += 1;
        }
      }
    }

    // Pass C (Coloring Page): Prune small isolated islands and tiny boundary flecks (stray beach ovals,
    // shirt wrinkle spots, hair edge flecks), preserving mug handle holes & dark eyes/nose.
    if (kind === 'coloring' && round >= 1) {
      for (const rid of order) {
        const reg = regions[rid]!;
        if (find(rid) !== rid || reg.touchesFrame || reg.isKeyFeature) continue;
        const neighbors = adj.get(rid);
        if (!neighbors || neighbors.size === 0 || neighbors.size > 2) continue;

        const rL = cSumL[rid]! / Math.max(1, cPixels[rid]!);
        const rA = cSumA[rid]! / Math.max(1, cPixels[rid]!);
        const rB = cSumB[rid]! / Math.max(1, cPixels[rid]!);

        if (neighbors.size === 1) {
          const [[nid, edge]] = [...neighbors.entries()] as [[number, AdjEdge]];
          const rootN = find(nid);
          if (rootN === rid) continue;
          const nReg = regions[rootN]!;
          if (nReg.thingId !== reg.thingId) continue;

          const meanGrad = edge.gradSum / Math.max(1, edge.len);
          const nL = cSumL[rootN]! / Math.max(1, cPixels[rootN]!);
          const nA = cSumA[rootN]! / Math.max(1, cPixels[rootN]!);
          const nB = cSumB[rootN]! / Math.max(1, cPixels[rootN]!);
          const cDist = oklabDistSq(rL, rA, rB, nL, nA, nB);

          const maxIslandPx = minAreaPx * (reg.thingId === 0 ? 3.5 - t * 1.2 : 2.6 - t * 0.8);
          if (reg.pixels < maxIslandPx && (meanGrad < 0.11 || cDist < 0.08)) {
            mergeInto(rid, rootN);
            merges += 1;
          }
        } else if (reg.pixels < minAreaPx * 1.45 && reg.inscribedRadius < minRadiusPx * 1.65) {
          // Tiny sliver/bump wedged along an outline (e.g. bright curl fleck along outer hair silhouette).
          let bestSameTarget = -1;
          let bestSameScore = Infinity;
          for (const [nid, edge] of neighbors) {
            const rootN = find(nid);
            if (rootN === rid) continue;
            const nReg = regions[rootN]!;
            if (nReg.thingId !== reg.thingId) continue;
            const nL = cSumL[rootN]! / Math.max(1, cPixels[rootN]!);
            const nA = cSumA[rootN]! / Math.max(1, cPixels[rootN]!);
            const nB = cSumB[rootN]! / Math.max(1, cPixels[rootN]!);
            const score = oklabDistSq(rL, rA, rB, nL, nA, nB) / (1 + edge.len * 0.05);
            if (score < bestSameScore) { bestSameScore = score; bestSameTarget = rootN; }
          }
          if (bestSameTarget >= 0) {
            mergeInto(rid, bestSameTarget);
            merges += 1;
          }
        }
      }
    }

    if (merges === 0) break;

    for (let i = 0; i < n; i += 1) {
      const rid = regionMap[i]!;
      if (rid < 0) continue;
      const root = find(rid);
      if (root !== rid) {
        labelMap[i] = regions[root]!.colorIndex;
        thingMap[i] = regions[root]!.thingId;
      }
    }

    if (round < 2) {
      labelMap = smoothLabelMap(labelMap, width, height, thingMap, activeMask, 1, 1);
    }

    yield 0.12 + (0.62 * (round + 1)) / maxRounds;
  }

  // Paint by Numbers: strict final cleanup so ZERO surviving regions have `inscribedRadius < strictPbnRad`
  // (never silently leaving an unnumbered blank field!).
  const purgeUnreadablePbnRegions = () => {
    for (let cleanRound = 0; cleanRound < 14; cleanRound += 1) {
      if (signal?.aborted) throw new ColoringPageCancelledError();
      const labeled = labelConnectedRegions(labelMap, thingMap, smoothed);
      regionMap = labeled.regionMap;
      regions = labeled.regions;
      if (regions.length <= 1) break;
      computeRegionPoles(regionMap, width, height, regions);
      const tiny = regions.filter((r) => r.inscribedRadius < strictPbnRad);
      if (tiny.length === 0) break;

      const adj = buildAdjacency(regionMap, grad, width, height, strongEdgeThresh);
      const parent = new Int32Array(regions.length);
      for (let i = 0; i < regions.length; i += 1) parent[i] = i;
      const find = (x: number): number => {
        let cur = x;
        while (parent[cur] !== cur) cur = parent[cur]!;
        return cur;
      };
      let changed = 0;
      tiny.sort((u, v) => u.inscribedRadius - v.inscribedRadius || u.pixels - v.pixels);
      for (const reg of tiny) {
        const rid = reg.id;
        if (find(rid) !== rid) continue;
        const nb = adj.get(rid);
        if (!nb || nb.size === 0) continue;
        const rL = reg.sumL / reg.pixels;
        const rA = reg.sumA / reg.pixels;
        const rB = reg.sumB / reg.pixels;
        let bestTarget = -1;
        let bestScore = Infinity;
        for (const [nid, edge] of nb) {
          const rootN = find(nid);
          if (rootN === rid) continue;
          const nReg = regions[rootN]!;
          const cDist = oklabDistSq(rL, rA, rB, nReg.sumL / nReg.pixels, nReg.sumA / nReg.pixels, nReg.sumB / nReg.pixels);
          const sameThing = nReg.thingId === reg.thingId;
          const score = (cDist * 1.45) / (1 + edge.len * 0.03) + (sameThing ? 0 : 0.4);
          if (score < bestScore) { bestScore = score; bestTarget = rootN; }
        }
        if (bestTarget >= 0) {
          parent[rid] = bestTarget;
          changed += 1;
        }
      }
      if (changed === 0) break;
      for (let i = 0; i < n; i += 1) {
        const rid = regionMap[i]!;
        if (rid < 0) continue;
        const root = find(rid);
        if (root !== rid) {
          labelMap[i] = regions[root]!.colorIndex;
          thingMap[i] = regions[root]!.thingId;
        }
      }
    }
  };

  if (kind === 'paint-by-numbers') {
    purgeUnreadablePbnRegions();

    // Enforce the 8-color Paint-by-Numbers floor: if aggressive Small-children merging collapsed a photo
    // below 8 distinct colors, split the largest high-variance readable region cleanly along its own OKLab median.
    let splitAdded = false;
    for (let attempt = 0; attempt < PAINT_COLORS_MIN; attempt += 1) {
      if (signal?.aborted) throw new ColoringPageCancelledError();
      const check = labelConnectedRegions(labelMap, thingMap, smoothed);
      const usedColors = new Set<number>();
      for (const r of check.regions) if (r.colorIndex >= 0) usedColors.add(r.colorIndex);
      if (usedColors.size >= PAINT_COLORS_MIN) break;

      computeRegionPoles(check.regionMap, width, height, check.regions);
      const newColorIdx = palette.length;
      const addedColor = trySplitLargestRegionForColorFloor(
        labelMap,
        check.regionMap,
        check.regions,
        smoothed,
        thingMap,
        activeMask,
        newColorIdx,
        strictPbnRad,
      );
      if (!addedColor) break;
      palette.push(addedColor);
      splitAdded = true;
    }
    if (splitAdded) purgeUnreadablePbnRegions();
    // Final gentle boundary smoothing pass after merging eliminates tiny corner bumps & jagged teeth,
    // followed by one more unreadable-region sweep so nothing tiny survives.
    labelMap = smoothLabelMap(labelMap, width, height, thingMap, activeMask, 1, 2);
    purgeUnreadablePbnRegions();
  }

  yield 0.85;

  // Final connected-component pass & exact Poles of Inaccessibility.
  const finalLabeled = labelConnectedRegions(labelMap, thingMap, smoothed);
  regionMap = finalLabeled.regionMap;
  regions = finalLabeled.regions;
  const finalDistSq = computeRegionPoles(regionMap, width, height, regions);

  const colorMap = new Int32Array(n).fill(-1);
  if (kind === 'paint-by-numbers') {
    colorMap.set(labelMap);
  } else {
    for (let i = 0; i < n; i += 1) {
      const rid = regionMap[i]!;
      if (rid >= 0) colorMap[i] = rid % Math.max(1, palette.length);
    }
  }

  const numbers = kind === 'paint-by-numbers'
    ? placePaintByNumbersFieldNumbers(regionMap, finalDistSq, regions, width, height, paperSize, detail, minAreaPx)
    : [];

  const quality = assessPageQuality({
    original,
    smoothed,
    regions,
    activeMask,
    hasSubject,
    detail,
  });

  return {
    width,
    height,
    regionMap,
    colorMap,
    thingMap,
    palette,
    regions,
    numbers,
    quality,
  };
}

function assessPageQuality(input: Readonly<{
  original: OklabImage;
  smoothed: OklabImage;
  regions: readonly RegionInfo[];
  activeMask: Uint8Array | null;
  hasSubject: boolean;
  detail: number;
}>): ColoringPageQuality {
  const { original, smoothed, regions, activeMask, hasSubject } = input;
  const { width, height, L } = original;
  const n = width * height;

  let sumL = 0;
  let sumL2 = 0;
  let count = 0;
  let texEnergy = 0;
  let highFreqPixels = 0;

  for (let i = 0; i < n; i += 2) {
    if (activeMask && !activeMask[i]) continue;
    const lv = L[i]!;
    sumL += lv;
    sumL2 += lv * lv;
    const diff = Math.abs(lv - smoothed.L[i]!) + Math.abs(original.a[i]! - smoothed.a[i]!) + Math.abs(original.b[i]! - smoothed.b[i]!);
    texEnergy += diff;
    if (diff > 0.085) highFreqPixels += 1;
    count += 1;
  }

  const inv = 1 / Math.max(1, count);
  const meanL = sumL * inv;
  const stdL = Math.sqrt(Math.max(0, sumL2 * inv - meanL * meanL));
  const clutterRatio = Math.min(1, (highFreqPixels * inv) * 2.2 + (texEnergy * inv) * 2.5);
  const regionCount = regions.length;

  if (meanL < 0.16 && stdL < 0.09) {
    return {
      good: false,
      issue: 'too-dark',
      message: hasSubject
        ? 'This photo is too dark to draw clearly. Try the subject alone or brighten it first.'
        : 'This photo is too dark to turn into a clean coloring page. Brighten it first and try again.',
      offerSubjectAlone: hasSubject,
      regionCount,
      clutterRatio,
    };
  }

  if (stdL < 0.045 || regionCount < 2) {
    return {
      good: false,
      issue: regionCount < 2 ? 'too-few-shapes' : 'too-flat',
      message: hasSubject
        ? 'There is too little contrast across the full photo. The subject alone may draw cleaner.'
        : 'This photo has too little contrast for clear outlines. Try a photo with stronger shapes.',
      offerSubjectAlone: hasSubject,
      regionCount,
      clutterRatio,
    };
  }

  if (clutterRatio > 0.56 && regionCount > 110) {
    return {
      good: false,
      issue: 'too-cluttered',
      message: hasSubject
        ? 'The background is very busy for a coloring page. Try the subject alone for cleaner lines.'
        : 'This photo has a lot of fine clutter for a coloring page. Move the slider toward Small children for simpler shapes.',
      offerSubjectAlone: hasSubject,
      regionCount,
      clutterRatio,
    };
  }

  return {
    good: true,
    issue: null,
    message: null,
    offerSubjectAlone: false,
    regionCount,
    clutterRatio,
  };
}
