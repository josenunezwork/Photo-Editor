import { ensureFeatheredAreaMask } from '@/lib/automation/generalImage/areaEdit';
import { createSelectionFromNormalizedMask, growSelection, shrinkSelection } from '@/model/Selection';
import { fuzzySelect, type PixelBuffer } from '@/tools/select/fuzzy';

export interface AskAreaPoint {
  readonly x: number;
  readonly y: number;
}

export interface CutoutResult {
  readonly alpha: Uint8Array;
  readonly method: 'portrait' | 'plain-background';
}

export interface PickObjectAtPointOptions {
  readonly sample: PixelBuffer;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly documentId: string;
  readonly signal: AbortSignal;
  readonly computeCutout?: (
    source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly documentId: string },
    signal: AbortSignal,
  ) => Promise<CutoutResult | null>;
}

const WORK_MAX_EDGE = 768;
const DIRECT_FEATHER_MAX_PIXELS = 4_000_000;

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function defaultFeatherRadius(width: number, height: number): number {
  const shortEdge = Math.min(width, height);
  return Math.max(2, Math.min(24, Math.round(shortEdge * 0.006)));
}

/**
 * Rasterizes one rough brush gesture into a full-document feathered mask (`0..1`).
 * Only the stroke's padded bounding box is blurred so brushing stays immediate on 48 MP photos.
 */
export function rasterizeRoughBrushStroke(
  points: readonly AskAreaPoint[],
  radiusPx: number,
  width: number,
  height: number,
  baseMask?: Float32Array | null,
): Float32Array {
  const total = width * height;
  const output = baseMask && baseMask.length === total ? new Float32Array(baseMask) : new Float32Array(total);
  if (points.length === 0 || width <= 0 || height <= 0) return output;

  const r = Math.max(2, radiusPx);
  const feather = defaultFeatherRadius(width, height);
  const pad = Math.ceil(r + feather * 2 + 4);

  let minX = width - 1;
  let minY = height - 1;
  let maxX = 0;
  let maxY = 0;
  for (const pt of points) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    minX = Math.min(minX, Math.floor(pt.x - pad));
    minY = Math.min(minY, Math.floor(pt.y - pad));
    maxX = Math.max(maxX, Math.ceil(pt.x + pad));
    maxY = Math.max(maxY, Math.ceil(pt.y + pad));
  }
  minX = Math.max(0, minX);
  minY = Math.max(0, minY);
  maxX = Math.min(width - 1, maxX);
  maxY = Math.min(height - 1, maxY);
  if (maxX < minX || maxY < minY) return output;

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const localRaw = new Float32Array(boxW * boxH);
  const rSq = r * r;

  const stampSegment = (ax: number, ay: number, bx: number, by: number) => {
    const segMinX = Math.max(minX, Math.floor(Math.min(ax, bx) - r - 1));
    const segMaxX = Math.min(maxX, Math.ceil(Math.max(ax, bx) + r + 1));
    const segMinY = Math.max(minY, Math.floor(Math.min(ay, by) - r - 1));
    const segMaxY = Math.min(maxY, Math.ceil(Math.max(ay, by) + r + 1));
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;

    for (let y = segMinY; y <= segMaxY; y += 1) {
      const py = y + 0.5;
      const rowOffset = (y - minY) * boxW;
      for (let x = segMinX; x <= segMaxX; x += 1) {
        const px = x + 0.5;
        let t = 0;
        if (lenSq > 1e-6) {
          t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / lenSq));
        }
        const cx = ax + t * dx;
        const cy = ay + t * dy;
        const distSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
        if (distSq <= rSq) {
          localRaw[rowOffset + (x - minX)] = 1;
        }
      }
    }
  };

  if (points.length === 1) {
    stampSegment(points[0]!.x, points[0]!.y, points[0]!.x, points[0]!.y);
  } else {
    for (let i = 1; i < points.length; i += 1) {
      stampSegment(points[i - 1]!.x, points[i - 1]!.y, points[i]!.x, points[i]!.y);
    }
  }

  const localFeathered = ensureFeatheredAreaMask(localRaw, boxW, boxH, { featherRadiusPx: feather });
  for (let ly = 0; ly < boxH; ly += 1) {
    const dstRow = (minY + ly) * width + minX;
    const srcRow = ly * boxW;
    for (let lx = 0; lx < boxW; lx += 1) {
      const v = localFeathered[srcRow + lx]!;
      if (v > output[dstRow + lx]!) {
        output[dstRow + lx] = v;
      }
    }
  }
  return output;
}

function downsamplePixelBuffer(source: PixelBuffer, maxEdge: number): {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
} {
  const { width, height, data } = source;
  const longest = Math.max(width, height);
  if (longest <= maxEdge) {
    return {
      width,
      height,
      rgba: data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    };
  }
  const scale = maxEdge / longest;
  const dstW = Math.max(1, Math.round(width * scale));
  const dstH = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / dstH));
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / dstW));
      const srcIdx = (sy * width + sx) * 4;
      const dstIdx = (y * dstW + x) * 4;
      out[dstIdx] = data[srcIdx]!;
      out[dstIdx + 1] = data[srcIdx + 1]!;
      out[dstIdx + 2] = data[srcIdx + 2]!;
      out[dstIdx + 3] = data[srcIdx + 3]!;
    }
  }
  return { width: dstW, height: dstH, rgba: out };
}

interface MaskStats {
  readonly area: number;
  readonly coverage: number;
  readonly borderTouches: number;
  readonly compactness: number;
}

function measureBinaryMask(mask: Float32Array, width: number, height: number): MaskStats {
  let area = 0;
  let perimeter = 0;
  let touchTop = false;
  let touchBottom = false;
  let touchLeft = false;
  let touchRight = false;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! < 0.5) continue;
      area += 1;
      if (y === 0) touchTop = true;
      if (y === height - 1) touchBottom = true;
      if (x === 0) touchLeft = true;
      if (x === width - 1) touchRight = true;
      if (x === 0 || mask[row + x - 1]! < 0.5) perimeter += 1;
      if (x === width - 1 || mask[row + x + 1]! < 0.5) perimeter += 1;
      if (y === 0 || mask[row - width + x]! < 0.5) perimeter += 1;
      if (y === height - 1 || mask[row + width + x]! < 0.5) perimeter += 1;
    }
  }
  const borderTouches = Number(touchTop) + Number(touchBottom) + Number(touchLeft) + Number(touchRight);
  const compactness = area > 0 ? perimeter / Math.sqrt(area) : Infinity;
  return {
    area,
    coverage: area / (width * height),
    borderTouches,
    compactness,
  };
}

/** Extracts the 4-connected component containing `(seedX, seedY)` (or nearest active pixel within 3px). */
function connectedComponentAt(
  weights: ArrayLike<number>,
  width: number,
  height: number,
  seedX: number,
  seedY: number,
  threshold = 0.5,
): Float32Array | null {
  let start = -1;
  for (let r = 0; r <= 3 && start < 0; r += 1) {
    for (let dy = -r; dy <= r && start < 0; dy += 1) {
      for (let dx = -r; dx <= r && start < 0; dx += 1) {
        const nx = seedX + dx;
        const ny = seedY + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
          const idx = ny * width + nx;
          if (weights[idx]! >= threshold) start = idx;
        }
      }
    }
  }
  if (start < 0) return null;

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  const out = new Float32Array(width * height);
  let head = 0;
  let tail = 0;
  visited[start] = 1;
  queue[tail++] = start;

  while (head < tail) {
    const idx = queue[head++]!;
    out[idx] = 1;
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0 && !visited[idx - 1] && weights[idx - 1]! >= threshold) {
      visited[idx - 1] = 1;
      queue[tail++] = idx - 1;
    }
    if (x + 1 < width && !visited[idx + 1] && weights[idx + 1]! >= threshold) {
      visited[idx + 1] = 1;
      queue[tail++] = idx + 1;
    }
    if (y > 0 && !visited[idx - width] && weights[idx - width]! >= threshold) {
      visited[idx - width] = 1;
      queue[tail++] = idx - width;
    }
    if (y + 1 < height && !visited[idx + width] && weights[idx + width]! >= threshold) {
      visited[idx + width] = 1;
      queue[tail++] = idx + width;
    }
  }
  return out;
}

function closeBinaryMask(mask: Float32Array, width: number, height: number, radius = 2): Float32Array {
  const sel = createSelectionFromNormalizedMask(width, height, mask);
  return shrinkSelection(growSelection(sel, radius), radius).data;
}

/** Fills small weave, fold, and highlight pinholes inside an isolated object mask without closing large open loops. */
function fillSmallInteriorHoles(mask: Float32Array, width: number, height: number): Float32Array {
  const total = width * height;
  const maxHolePixels = Math.max(16, Math.round(total * 0.015));
  const out = new Float32Array(mask);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);

  for (let start = 0; start < total; start += 1) {
    if (visited[start] || out[start]! >= 0.5) continue;
    let head = 0;
    let tail = 0;
    let touchesBorder = false;
    visited[start] = 1;
    queue[tail++] = start;

    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % width;
      const y = (idx - x) / width;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) touchesBorder = true;
      if (x > 0 && !visited[idx - 1] && out[idx - 1]! < 0.5) {
        visited[idx - 1] = 1;
        queue[tail++] = idx - 1;
      }
      if (x + 1 < width && !visited[idx + 1] && out[idx + 1]! < 0.5) {
        visited[idx + 1] = 1;
        queue[tail++] = idx + 1;
      }
      if (y > 0 && !visited[idx - width] && out[idx - width]! < 0.5) {
        visited[idx - width] = 1;
        queue[tail++] = idx - width;
      }
      if (y + 1 < height && !visited[idx + width] && out[idx + width]! < 0.5) {
        visited[idx + width] = 1;
        queue[tail++] = idx + width;
      }
    }

    if (!touchesBorder && tail <= maxHolePixels) {
      for (let i = 0; i < tail; i += 1) {
        out[queue[i]!] = 1;
      }
    }
  }
  return out;
}

/**
 * Measures colour contrast right across the perimeter of `insideMask` (inner 4px rim vs outer 5px collar
 * inside `domainMask`), so a distinct object (e.g. a red cap separated from a red coat by hair/face) is
 * judged by its real edge contrast rather than diluted by matching colours elsewhere on the subject.
 */
function localBoundaryRgbSeparation(
  rgba: Uint8Array,
  insideMask: Float32Array,
  domainMask: Uint8Array,
  width: number,
  height: number,
): number {
  const baseSel = createSelectionFromNormalizedMask(width, height, insideMask);
  const innerEroded = shrinkSelection(baseSel, 4).data;
  const outerDilated = growSelection(baseSel, 5).data;

  let inCount = 0;
  let outCount = 0;
  let inR = 0;
  let inG = 0;
  let inB = 0;
  let outR = 0;
  let outG = 0;
  let outB = 0;

  for (let i = 0; i < insideMask.length; i += 1) {
    if (domainMask[i]! < 48) continue;
    const p = i * 4;
    if (insideMask[i]! >= 0.5) {
      if (innerEroded[i]! < 0.5) {
        inCount += 1;
        inR += rgba[p]!;
        inG += rgba[p + 1]!;
        inB += rgba[p + 2]!;
      }
    } else if (outerDilated[i]! >= 0.5) {
      outCount += 1;
      outR += rgba[p]!;
      outG += rgba[p + 1]!;
      outB += rgba[p + 2]!;
    }
  }

  // Tiny objects eroded away completely fall back to their full interior against the outer collar.
  if (inCount === 0) {
    for (let i = 0; i < insideMask.length; i += 1) {
      if (insideMask[i]! < 0.5) continue;
      const p = i * 4;
      inCount += 1;
      inR += rgba[p]!;
      inG += rgba[p + 1]!;
      inB += rgba[p + 2]!;
    }
  }

  if (inCount === 0 || outCount === 0) return 0;
  const dr = inR / inCount - outR / outCount;
  const dg = inG / inCount - outG / outCount;
  const db = inB / inCount - outB / outCount;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function upsampleMaskBilinear(
  src: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Float32Array {
  if (srcW === dstW && srcH === dstH) return new Float32Array(src);
  const out = new Float32Array(dstW * dstH);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const gy = Math.max(0, Math.min(srcH - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = gy - y0;
    const row0 = y0 * srcW;
    const row1 = y1 * srcW;
    const dstRow = y * dstW;
    for (let x = 0; x < dstW; x += 1) {
      const gx = Math.max(0, Math.min(srcW - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const v00 = src[row0 + x0]!;
      const v01 = src[row0 + x1]!;
      const v10 = src[row1 + x0]!;
      const v11 = src[row1 + x1]!;
      if (v00 === 0 && v01 === 0 && v10 === 0 && v11 === 0) continue;
      const fx = gx - x0;
      const top = v00 + (v01 - v00) * fx;
      const bottom = v10 + (v11 - v10) * fx;
      out[dstRow + x] = top + (bottom - top) * fy;
    }
  }
  return out;
}

async function defaultComputeCutout(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly documentId: string },
  signal: AbortSignal,
): Promise<CutoutResult | null> {
  const { computeSubjectCutout } = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
  return computeSubjectCutout(source, signal);
}

/**
 * Picks the object or background under `(docX, docY)` using the on-device Subject/Background
 * segmenter combined with adaptive colour-connected component isolation.
 */
export async function pickObjectAtPoint(options: PickObjectAtPointOptions): Promise<Float32Array | null> {
  const { sample, docWidth, docHeight, docX, docY, documentId, signal } = options;
  if (
    signal.aborted
    || docWidth <= 0
    || docHeight <= 0
    || sample.width <= 0
    || sample.height <= 0
    || docX < 0
    || docY < 0
    || docX >= docWidth
    || docY >= docHeight
  ) {
    return null;
  }

  const work = downsamplePixelBuffer(sample, WORK_MAX_EDGE);
  const wx = clampInt((docX / docWidth) * work.width, 0, work.width - 1);
  const wy = clampInt((docY / docHeight) * work.height, 0, work.height - 1);
  const workBuffer: PixelBuffer = { width: work.width, height: work.height, data: work.rgba };

  let cutout: CutoutResult | null = null;
  try {
    const runner = options.computeCutout ?? defaultComputeCutout;
    cutout = await runner(
      { width: work.width, height: work.height, rgba: work.rgba, documentId },
      signal,
    );
  } catch {
    if (signal.aborted) return null;
    cutout = null;
  }
  if (signal.aborted) return null;

  const fuzzyCandidates = [14, 21, 28, 38].map((threshold) => {
    const selected = fuzzySelect(workBuffer, wx, wy, {
      threshold,
      criterion: 'composite',
      antialias: true,
      diagonal: true,
    });
    const rawComp = connectedComponentAt(selected.data, work.width, work.height, wx, wy, 0.35) ?? selected.data;
    const closed = closeBinaryMask(rawComp, work.width, work.height, 1);
    const filled = fillSmallInteriorHoles(closed, work.width, work.height);
    return { threshold, mask: filled, stats: measureBinaryMask(filled, work.width, work.height) };
  });

  let chosenWorkMask: Float32Array | null = null;

  if (cutout && cutout.alpha.length === work.width * work.height) {
    const clickedSubjectAlpha = cutout.alpha[wy * work.width + wx]!;
    if (clickedSubjectAlpha < 96) {
      // Clicked outside the primary subject: pick a bounded background prop if one was clicked,
      // otherwise select the entire background around the subject.
      const boundedProp = fuzzyCandidates.find(
        (cand) =>
          cand.stats.coverage >= 0.002
          && cand.stats.coverage <= 0.22
          && cand.stats.borderTouches <= 1
          && cand.stats.compactness <= 16,
      );
      if (boundedProp) {
        chosenWorkMask = boundedProp.mask;
      } else {
        const bgMask = new Float32Array(work.width * work.height);
        for (let i = 0; i < cutout.alpha.length; i += 1) {
          bgMask[i] = (255 - cutout.alpha[i]!) / 255;
        }
        chosenWorkMask = bgMask;
      }
    } else {
      // Clicked inside the segmented subject: isolate a distinct wearable/held object when colour
      // separates cleanly around the click, otherwise select the subject component under the pointer.
      let subjectPixels = 0;
      for (let i = 0; i < cutout.alpha.length; i += 1) {
        if (cutout.alpha[i]! >= 96) subjectPixels += 1;
      }
      let bestSubMask: Float32Array | null = null;
      let bestSubScore = -Infinity;
      for (const cand of fuzzyCandidates) {
        const selected = fuzzySelect(workBuffer, wx, wy, {
          threshold: cand.threshold,
          criterion: 'composite',
          antialias: true,
          diagonal: false,
        });
        const clipped = new Float32Array(work.width * work.height);
        for (let i = 0; i < clipped.length; i += 1) {
          if (selected.data[i]! >= 0.5 && cutout.alpha[i]! >= 48) clipped[i] = 1;
        }
        const comp = connectedComponentAt(clipped, work.width, work.height, wx, wy, 0.5);
        if (!comp) continue;
        const closedComp = fillSmallInteriorHoles(
          closeBinaryMask(comp, work.width, work.height, 1),
          work.width,
          work.height,
        );
        const stats = measureBinaryMask(closedComp, work.width, work.height);
        const subjectShare = subjectPixels > 0 ? stats.area / subjectPixels : 1;
        const sep = localBoundaryRgbSeparation(
          work.rgba,
          closedComp,
          cutout.alpha,
          work.width,
          work.height,
        );
        if (
          stats.coverage >= 0.002
          && subjectShare >= 0.008
          && subjectShare <= 0.65
          && stats.compactness <= 26
          && sep >= Math.max(26, cand.threshold * 1.15)
        ) {
          const score = sep * 1.15 - stats.compactness * 1.3;
          if (score > bestSubScore) {
            bestSubScore = score;
            bestSubMask = closedComp;
          }
        }
      }
      if (bestSubMask) {
        chosenWorkMask = bestSubMask;
      }
      if (!chosenWorkMask) {
        const normalizedSubject = Float32Array.from(cutout.alpha, (v) => v / 255);
        const subjectComp = connectedComponentAt(normalizedSubject, work.width, work.height, wx, wy, 0.35);
        chosenWorkMask = subjectComp
          ? Float32Array.from(subjectComp, (v, i) => (v > 0 ? normalizedSubject[i]! : 0))
          : normalizedSubject;
      }
    }
  }

  if (!chosenWorkMask) {
    let best: (typeof fuzzyCandidates)[number] | null = null;
    let bestScore = -Infinity;
    for (const cand of fuzzyCandidates) {
      const { coverage, compactness, borderTouches } = cand.stats;
      if (coverage < 0.001 || coverage > 0.94) continue;
      const score = -compactness - borderTouches * 2.5 - Math.abs(Math.log10(Math.max(0.001, coverage) / 0.08)) * 4;
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    if (best) {
      chosenWorkMask = best.mask;
    } else {
      const spotRadius = Math.max(4, Math.round(Math.min(work.width, work.height) * 0.08));
      chosenWorkMask = rasterizeRoughBrushStroke([{ x: wx, y: wy }], spotRadius, work.width, work.height);
    }
  }

  const totalDocPixels = docWidth * docHeight;
  if (totalDocPixels > DIRECT_FEATHER_MAX_PIXELS) {
    const workFeather = Math.max(2, Math.round((defaultFeatherRadius(docWidth, docHeight) * work.width) / docWidth));
    const featheredWork = ensureFeatheredAreaMask(chosenWorkMask, work.width, work.height, {
      featherRadiusPx: workFeather,
    });
    return upsampleMaskBilinear(featheredWork, work.width, work.height, docWidth, docHeight);
  }

  const fullRaw = upsampleMaskBilinear(chosenWorkMask, work.width, work.height, docWidth, docHeight);
  return ensureFeatheredAreaMask(fullRaw, docWidth, docHeight, {
    featherRadiusPx: defaultFeatherRadius(docWidth, docHeight),
  });
}
