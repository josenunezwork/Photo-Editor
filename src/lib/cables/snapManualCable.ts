/**
 * Snaps a person's hand-drawn stroke onto a missed cable or wire at full resolution
 * using `snapToLine` without copying the full bounding box (works at any diagonal length on 24 MP).
 */
import { calmLine, evenPoints, snapToLine } from '@/lib/hand/snapPath';
import type { HealRect } from '@/tools/paint/healRect';
import type { CableFind, CableImage, CablePoint } from './types';

function polylineLength(pts: readonly CablePoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i += 1) {
    len += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  }
  return len;
}

function finalizeManual(
  points: readonly CablePoint[],
  rawWidths: readonly number[],
  id: string,
  rawLen: number,
  widthLimit: number,
  heightLimit: number,
): CableFind | null {
  const clamped = points.map((p) => ({
    x: Math.max(0, Math.min(widthLimit - 1, p.x)),
    y: Math.max(0, Math.min(heightLimit - 1, p.y)),
  }));
  const outSpacing = Math.max(5, Math.min(20, rawLen / 80));
  const outPts = calmLine(evenPoints(clamped, outSpacing, false), false, 2);
  if (outPts.length < 2) return null;
  const sortedW = [...rawWidths].sort((a, b) => a - b);
  const medW = sortedW.length > 0 ? Math.max(2, Math.min(24, sortedW[sortedW.length >> 1]!)) : 5;
  const width = Math.round(medW * 10) / 10;
  return {
    id,
    points: outPts,
    widths: outPts.map(() => width),
    width,
    length: Math.round(polylineLength(outPts)),
    score: 1,
    manual: true,
  };
}

/**
 * Turns a hand-drawn stroke in layer coordinates into a `CableFind` by running `snapToLine`
 * directly over the narrow band around `rough` (no bounding-box copy or diagonal area limit).
 */
export function snapManualCable(
  image: CableImage,
  rough: readonly CablePoint[],
  id: string,
  reachPx = 14,
): CableFind | null {
  if (rough.length < 2) return null;
  const rawLen = polylineLength(rough);
  if (rawLen < 8) return null;

  const reach = Math.max(6, Math.min(28, Math.round(reachPx)));
  const station = Math.max(2, Math.ceil(rawLen / 400));
  const snapped = snapToLine(image, rough, { reach, widest: 24, station });
  if (snapped.sure >= 0.28 && snapped.points.length >= 2) {
    return finalizeManual(snapped.points, snapped.widths, id, rawLen, image.width, image.height);
  }
  return finalizeManual(rough, [5], id, rawLen, image.width, image.height);
}

export interface ManualCableChunkInput {
  readonly rect: HealRect;
  readonly data: Uint8Array;
  /** Stroke points in layer coordinates for this chunk. */
  readonly points: readonly CablePoint[];
  /** Number of leading points that overlap the previous chunk (trimmed after snapping). */
  readonly trimStartPx: number;
  /** Number of trailing pixels that overlap the next chunk (trimmed after snapping). */
  readonly trimEndPx: number;
}

/**
 * Snaps a long hand-drawn stroke from pre-read chunk crops (used inside the worker so 24 MP
 * corner-to-corner diagonals snap cleanly with tiny async readbacks and zero main-thread stalls).
 */
export function snapManualCableChunks(
  chunks: readonly ManualCableChunkInput[],
  layerSize: { readonly width: number; readonly height: number },
  roughFallback: readonly CablePoint[],
  id: string,
  reachPx = 14,
): CableFind | null {
  const rawLen = polylineLength(roughFallback);
  if (rawLen < 8) return null;
  const reach = Math.max(6, Math.min(28, Math.round(reachPx)));

  const stitchedPoints: CablePoint[] = [];
  const collectedWidths: number[] = [];

  for (const chunk of chunks) {
    if (chunk.points.length < 2 || chunk.rect.w < 4 || chunk.rect.h < 4) continue;
    const local = chunk.points.map((p) => ({ x: p.x - chunk.rect.x, y: p.y - chunk.rect.y }));
    const chunkLen = polylineLength(local);
    if (chunkLen < 4) continue;
    const station = Math.max(2, Math.ceil(chunkLen / 220));
    const snapped = snapToLine(
      { width: chunk.rect.w, height: chunk.rect.h, data: chunk.data },
      local,
      { reach, widest: 24, station },
    );
    const useSnapped = snapped.sure >= 0.28 && snapped.points.length >= 2;
    const fullPts = (useSnapped ? snapped.points : local).map((p) => ({
      x: p.x + chunk.rect.x,
      y: p.y + chunk.rect.y,
    }));

    // Trim half of the overlap at chunk joins so adjacent chunks connect smoothly without doubling back.
    const dists = new Float64Array(fullPts.length);
    for (let i = 1; i < fullPts.length; i += 1) {
      dists[i] = dists[i - 1]! + Math.hypot(fullPts[i]!.x - fullPts[i - 1]!.x, fullPts[i]!.y - fullPts[i - 1]!.y);
    }
    const total = dists[fullPts.length - 1]!;
    const minD = chunk.trimStartPx > 0 ? Math.min(total * 0.4, chunk.trimStartPx * 0.5) : 0;
    const maxD = chunk.trimEndPx > 0 ? Math.max(minD, total - Math.min(total * 0.4, chunk.trimEndPx * 0.5)) : total;

    for (let i = 0; i < fullPts.length; i += 1) {
      if (dists[i]! < minD || dists[i]! > maxD) continue;
      stitchedPoints.push(fullPts[i]!);
      if (useSnapped && i < snapped.widths.length) collectedWidths.push(snapped.widths[i]!);
    }
  }

  if (stitchedPoints.length >= 2) {
    return finalizeManual(stitchedPoints, collectedWidths.length > 0 ? collectedWidths : [5], id, rawLen, layerSize.width, layerSize.height);
  }
  return finalizeManual(roughFallback, [5], id, rawLen, layerSize.width, layerSize.height);
}
