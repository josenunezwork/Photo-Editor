import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';

// Whether a paid removal kept the product detail the free draft had recovered under the removed object.

export const PAID_DETAIL_RETENTION_MAX_REMOVED_FRACTION = 0.40;
/** A `before` pixel belongs to the removed object when a channel sits this many robust sigmas from the surround... */
const PAID_DETAIL_MARK_SIGMAS = 4;
/** ...and at least this far in absolute terms, so a flat surround's tiny spread cannot flag its own grain. */
const PAID_DETAIL_MARK_MIN_DISTANCE = 16;
/** Pixels along the removed object's contour that also count as the object (ghost outlines straddle it). */
const PAID_DETAIL_MARK_CONTOUR_PX = 2;
/** A colour step inside or at the edge of the removed object that its ghost can retrace. */
const PAID_DETAIL_MARK_EDGE = 24;
/** Fewest connected ridge pixels that count as a recovered stroke. */
const PAID_DETAIL_MIN_STROKE_PX = 4;
/**
 * Share of the local draft's ridge pixels that strokes must make up. A synthesized texture (a match-ring fill with
 * matched grain, an inpainter's invented grain) is dense with ridge pixels, and a few percent of them clump into short
 * streaks that pass the stroke test by chance; a recovered seam or glyph is most of the ridges there are. Measured
 * 2026-12-07 on a removed white cable: grain fill 6% of ridge pixels in streaks, a drawn seam line 100%.
 */
const PAID_DETAIL_MIN_STROKE_SHARE = 0.25;

/**
 * Per-zone-pixel flag for the removed object's structure band: pixels within a few px of an edge of the object (a
 * `before` colour far, in robust sigmas of the ring just outside the zone, from that ring's median) as it was before. Those are the pixels the removal was meant to change, so local residue there (a ghost ring,
 * a tonal outline) is not detail a paid patch can be blamed for removing.
 */
function removedObjectPixels(before: Raster, roi: PixelRect, admittedAlpha: Uint8Array): Uint8Array | null {
  const ring: number[][] = [[], [], []];
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (admittedAlpha[y * roi.width + x]) continue;
    let near = false;
    for (let dy = -4; dy <= 4 && !near; dy += 2) for (let dx = -4; dx <= 4; dx += 2) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < roi.width && ny < roi.height && admittedAlpha[ny * roi.width + nx]) { near = true; break; }
    }
    if (!near) continue;
    const at = ((y + roi.y) * before.width + x + roi.x) * 4;
    for (let c = 0; c < 3; c++) ring[c]!.push(before.data[at + c]!);
  }
  if (ring[0]!.length < 16) return null;
  const median = ring.map(values => values.sort((a, b) => a - b)[values.length >> 1]!);
  const limit = ring.map((values, c) => {
    const deviations = values.map(value => Math.abs(value - median[c]!)).sort((a, b) => a - b);
    return Math.max(PAID_DETAIL_MARK_MIN_DISTANCE, PAID_DETAIL_MARK_SIGMAS * 1.4826 * deviations[deviations.length >> 1]!);
  });
  const mark = new Uint8Array(admittedAlpha.length);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const i = y * roi.width + x;
    if (!admittedAlpha[i]) continue;
    const at = ((y + roi.y) * before.width + x + roi.x) * 4;
    for (let c = 0; c < 3; c++) if (Math.abs(before.data[at + c]! - median[c]!) > limit[c]!) { mark[i] = 1; break; }
  }
  // Residue is a ghost of the object's own structure: its outline and internal edges (a sticker's rim and lettering) as
  // they were in `before`. Structure the local draft recovered where the object was flat (a glyph or seam from under
  // it) is not near such an edge, and stays detail the paid patch must keep.
  const at = (x: number, y: number) => ((y + roi.y) * before.width + x + roi.x) * 4;
  const step = (p: number, q: number) => Math.max(Math.abs(before.data[p]! - before.data[q]!),
    Math.abs(before.data[p + 1]! - before.data[q + 1]!), Math.abs(before.data[p + 2]! - before.data[q + 2]!));
  const markEdge = new Uint8Array(mark.length);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (!mark[y * roi.width + x]) continue;
    const p = at(x, y);
    if ((x > 0 && step(p, at(x - 1, y)) >= PAID_DETAIL_MARK_EDGE) || (x + 1 < roi.width && step(p, at(x + 1, y)) >= PAID_DETAIL_MARK_EDGE)
      || (y > 0 && step(p, at(x, y - 1)) >= PAID_DETAIL_MARK_EDGE) || (y + 1 < roi.height && step(p, at(x, y + 1)) >= PAID_DETAIL_MARK_EDGE)) {
      markEdge[y * roi.width + x] = 1;
    }
  }
  const along = new Uint8Array(mark.length);
  const reach = PAID_DETAIL_MARK_CONTOUR_PX;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (!markEdge[y * roi.width + x]) continue;
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < roi.width && ny < roi.height && admittedAlpha[ny * roi.width + nx]) along[ny * roi.width + nx] = 1;
    }
  }
  return along;
}

/**
 * Evaluate recovered dark detail at its original location; added edges elsewhere cannot compensate. Pixels of the
 * removed object (see removedObjectPixels) never count: residue there is what the removal was meant to change.
 */
export function evaluatePaidDetailRetentionVeto(input: Readonly<{
  before: Raster; local: Raster; paid: Raster; roi: PixelRect; admittedAlpha: Uint8Array;
}>) {
  const { before, local, paid, roi, admittedAlpha } = input;
  const removedObject = removedObjectPixels(before, roi, admittedAlpha);
  let recoveredPixels = 0, localRecoveredEnergy = 0, paidRetainedEnergy = 0, residuePixels = 0;
  const candidates = new Map<number, readonly [number, number]>();
  const luma = (raster: Raster, x: number, y: number) => {
    const i = (y * raster.width + x) * 4;
    return 0.299 * raster.data[i]! + 0.587 * raster.data[i + 1]! + 0.114 * raster.data[i + 2]!;
  };
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const i = y * roi.width + x;
    if (!admittedAlpha[i]) continue;
    const left = x > 0 && !!admittedAlpha[i - 1], right = x + 1 < roi.width && !!admittedAlpha[i + 1];
    const up = y > 0 && !!admittedAlpha[i - roi.width], down = y + 1 < roi.height && !!admittedAlpha[i + roi.width];
    const count = Number(left) + Number(right) + Number(up) + Number(down);
    if (count < 2) continue;
    const gx = x + roi.x, gy = y + roi.y, at = (gy * local.width + gx) * 4;
    const r = local.data[at]!, g = local.data[at + 1]!, b = local.data[at + 2]!;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 45) continue;
    const center = luma(local, gx, gy);
    const sum = (left ? luma(local, gx - 1, gy) : 0) + (right ? luma(local, gx + 1, gy) : 0)
      + (up ? luma(local, gx, gy - 1) : 0) + (down ? luma(local, gx, gy + 1) : 0);
    if (sum / count <= center) continue;
    // Recovered detail is a dark ridge (a stroke, a seam line): lighter on both opposite sides. A step that is darker on
    // one side only is the edge of a flat fill against its surround (a zone wider than the fill puts it inside the zone).
    const lighter = (dx: number, dy: number) => luma(local, gx + dx, gy + dy) > center;
    if (!((left && right && lighter(-1, 0) && lighter(1, 0)) || (up && down && lighter(0, -1) && lighter(0, 1)))) continue;
    const edgeAt = (raster: Raster, cx: number, cy: number) => {
      if (cx < 1 || cy < 1 || cx >= raster.width - 1 || cy >= raster.height - 1) return 0;
      const c = luma(raster, cx, cy);
      return Math.hypot(Math.max(0, luma(raster, cx - 1, cy) - c, luma(raster, cx + 1, cy) - c),
        Math.max(0, luma(raster, cx, cy - 1) - c, luma(raster, cx, cy + 1) - c));
    };
    const edge = (raster: Raster) => {
      const c = luma(raster, gx, gy);
      return Math.hypot(Math.max(0, left ? luma(raster, gx - 1, gy) - c : 0, right ? luma(raster, gx + 1, gy) - c : 0),
        Math.max(0, up ? luma(raster, gx, gy - 1) - c : 0, down ? luma(raster, gx, gy + 1) - c : 0));
    };
    const old = edge(before), recovered = edge(local) - old;
    if (recovered < 12) continue;
    if (removedObject?.[i]) { residuePixels++; continue; }
    // A generated patch redraws a recovered line within a pixel of where the local draft put it; count it as kept there.
    let paidEdge = edge(paid);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) paidEdge = Math.max(paidEdge, edgeAt(paid, gx + dx, gy + dy));
    candidates.set(i, [recovered, Math.min(recovered, Math.max(0, paidEdge - old))]);
  }
  // Recovered structure is a connected stroke; isolated ridge pixels are fill grain or noise, not detail to keep.
  const visited = new Set<number>();
  for (const start of candidates.keys()) {
    if (visited.has(start)) continue;
    const component = [start];
    visited.add(start);
    for (let head = 0; head < component.length; head++) {
      const at = component[head]!, cx = at % roi.width, cy = (at - cx) / roi.width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy, next = ny * roi.width + nx;
        if (nx < 0 || ny < 0 || nx >= roi.width || ny >= roi.height || visited.has(next) || !candidates.has(next)) continue;
        visited.add(next);
        component.push(next);
      }
    }
    if (component.length < PAID_DETAIL_MIN_STROKE_PX) continue;
    // A stroke runs one way: its extent along one axis is at least twice the other (a clump of noise is not).
    let minX = roi.width, maxX = -1, minY = roi.height, maxY = -1;
    for (const at of component) {
      const cx = at % roi.width, cy = (at - cx) / roi.width;
      minX = Math.min(minX, cx); maxX = Math.max(maxX, cx); minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
    }
    const spanX = maxX - minX + 1, spanY = maxY - minY + 1;
    if (Math.max(spanX, spanY) < 2 * Math.min(spanX, spanY)) continue;
    for (const at of component) {
      const [recovered, kept] = candidates.get(at)!;
      recoveredPixels++;
      localRecoveredEnergy += recovered;
      paidRetainedEnergy += kept;
    }
  }
  const removedFraction = localRecoveredEnergy > 0 ? 1 - paidRetainedEnergy / localRecoveredEnergy : 0;
  const ridgePixels = candidates.size;
  return { recoveredPixels, ridgePixels, localRecoveredEnergy, paidRetainedEnergy, removedFraction, residuePixels,
    vetoed: recoveredPixels >= 12 && localRecoveredEnergy >= 240 && recoveredPixels >= PAID_DETAIL_MIN_STROKE_SHARE * ridgePixels
      && removedFraction > PAID_DETAIL_RETENTION_MAX_REMOVED_FRACTION };
}
