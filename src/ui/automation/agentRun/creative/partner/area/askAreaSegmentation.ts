import type { IsolatePointedObjectOptions } from '@/ui/projects/marketplace-batch-lazy/pointObjectCutout';
import { ensureFeatheredAreaMask } from '@/lib/automation/generalImage/areaEdit';
import type { PixelBuffer } from '@/tools/select/fuzzy';

export interface AskAreaPoint {
  readonly x: number;
  readonly y: number;
}

export interface PickObjectAtPointOptions {
  readonly sample: PixelBuffer;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly documentId: string;
  readonly signal: AbortSignal;
  readonly computeCutout?: IsolatePointedObjectOptions['computeCutout'];
  /**
   * When set, a click that found no object is refused (null) instead of falling back to a rough disc,
   * and this is called so the caller can say so.
   */
  readonly onFallbackRefused?: () => void;
  readonly excludePeople?: boolean;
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
  const strokeFeather = Math.max(
    defaultFeatherRadius(width, height),
    Math.min(72, Math.round(r * 0.55)),
  );
  const feather = Math.max(2, Math.min(strokeFeather, Math.max(2, Math.floor(r * 0.75))));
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
    const firstPt = points[0]!;
    const lastPt = points[points.length - 1]!;
    if (points.length >= 6 && Math.hypot(lastPt.x - firstPt.x, lastPt.y - firstPt.y) <= r * 2.2) {
      stampSegment(lastPt.x, lastPt.y, firstPt.x, firstPt.y);
      const intersections: number[] = [];
      for (let y = minY; y <= maxY; y += 1) {
        const py = y + 0.5;
        intersections.length = 0;
        for (let i = 0; i < points.length; i += 1) {
          const a = points[i]!;
          const b = points[(i + 1) % points.length]!;
          if ((a.y <= py && b.y > py) || (b.y <= py && a.y > py)) {
            intersections.push(a.x + ((py - a.y) * (b.x - a.x)) / (b.y - a.y));
          }
        }
        intersections.sort((a, b) => a - b);
        const rowOffset = (y - minY) * boxW;
        for (let k = 0; k + 1 < intersections.length; k += 2) {
          const xStart = Math.max(minX, Math.floor(intersections[k]!));
          const xEnd = Math.min(maxX, Math.ceil(intersections[k + 1]!));
          for (let x = xStart; x <= xEnd; x += 1) {
            localRaw[rowOffset + (x - minX)] = 1;
          }
        }
      }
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

/**
 * Takes one rough brush gesture away from `baseMask`: the stroke's soft edge becomes the area's new soft edge.
 * Returns a new mask; an area brushed away entirely comes back with no editable pixel.
 */
export function eraseRoughBrushStroke(
  points: readonly AskAreaPoint[],
  radiusPx: number,
  width: number,
  height: number,
  baseMask: Float32Array,
): Float32Array {
  const output = new Float32Array(baseMask);
  if (baseMask.length !== width * height) return output;
  const stroke = rasterizeRoughBrushStroke(points, radiusPx, width, height);
  for (let i = 0; i < output.length; i += 1) {
    const s = stroke[i]!;
    if (s > 0) output[i] = output[i]! * (1 - s);
  }
  return output;
}

/**
 * Picks the object or background under `(docX, docY)` using the on-device Subject/Background
 * segmenter combined with adaptive colour-connected component isolation.
 */
export async function pickObjectAtPoint(options: PickObjectAtPointOptions): Promise<Float32Array | null> {
  const { sample, docWidth, docHeight, docX, docY, signal } = options;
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
  const { isolatePointedObjectMask } = await import('@/ui/projects/marketplace-batch-lazy/pointObjectCutout');
  if (signal.aborted) return null;
  let fellBack = false;
  const mask = await isolatePointedObjectMask({
    ...options,
    preferWholeSubject: Boolean(options.onFallbackRefused),
    defaultFeatherRadiusPx: defaultFeatherRadius(docWidth, docHeight),
    featherMask: (mask, width, height, featherRadiusPx) =>
      ensureFeatheredAreaMask(mask, width, height, { featherRadiusPx }),
    fallbackSpot: (wx, wy, radiusPx, width, height) => {
      fellBack = true;
      return rasterizeRoughBrushStroke([{ x: wx, y: wy }], radiusPx, width, height);
    },
  });
  if (fellBack && options.onFallbackRefused) {
    if (!signal.aborted) options.onFallbackRefused();
    return null;
  }
  return mask;
}
