import type { TextureFillNative } from '@/lib/fill/textureFillWasm';

import { bridgeLine, calmBeside, nearestOf, type LineHole } from './bridgeLine';
import { boxOf, coalescePatches, findCrossingSet, prepareCrossingLines, visitWhitePixels } from './crossingRims';
import { evenPieces } from './evenPieces';
import { faintEnd, wideEnd } from './faintEnd';
import { SURROUND } from './fillPieces';
import type { FoundLine } from './findLines';
import { liftRim } from './liftRim';
import { holeAlong, holeShapeAlong, paintLineHole } from './lineHole';
import { mendFold } from './mendFold';
import { cutOut, layPatches, patchesWhereChanged, type Patch, type Rect } from './patches';
import type { RestoreImage } from './restoreTypes';
import { hasRim, LEAST_RIM_RING as LEAST_RING, reachBeside, RIM_RING as RING, WIDE_SCRATCH as WIDE } from './scratchRim';

/** The rim of a line that looks thin: on pale ground the rim is all there is to see of a deep scratch. */
const PLAIN_RIM = 8;
const NEARLY_ALL = 0.6;
/** The rim of a scratch ends well inside the ring. One that reaches farther than this share of it belongs to a thing in the photo. */
const MOST_RIM = 0.75;
/** How much wider than usual a deep scratch may be at one place. */
const SWELLS = 2;
/** The soft edge of a line is one pixel wide on a print so long. */
const SOFT = 1500;

/**
 * Mends each line: folds as one continuous rim-to-rim crease (band lifted, core filled), scratches bridged across their rims.
 * `photo` is changed in place; what changed comes back as patches.
 */
export function mendLines(
  photo: RestoreImage,
  found: readonly FoundLine[],
  _native: TextureFillNative | null,
  onProgress?: (share: number) => void,
  onManualFoldHint?: () => void,
): Patch[] {
  const longEdge = Math.max(photo.width, photo.height), radius = Math.max(LEAST_RING, longEdge * RING), room = Math.ceil(radius * 2 + SURROUND);
  // Scratches first: a fold reads the ground beside it along its whole way, and a scratch still there would count as a part of it.
  const lines = [...found].sort((a, b) => Number(Boolean(a.isFold)) - Number(Boolean(b.isFold)));
  const waiting = damageOf(photo, lines), mendedAlready = new Uint8Array(waiting.length);
  const measure = (line: FoundLine, isOtherFor?: (rect: Rect) => (u: number, v: number) => boolean) => {
    const rect = boxOf(photo, line.points, room), { x, y } = rect;
    const before = cutOut(photo, rect), points = line.points.map((p) => ({ x: p.x - x, y: p.y - y })), own = line.halfWidth + radius / 16;
    const beside = reachBeside(before, points, own, radius);
    // The dark rim of a scratch belongs to it, a thing in the photo that lies along it does not.
    const isDeep = beside > own && (line.halfWidth >= radius * WIDE || (beside <= radius * MOST_RIM && hasRim(before, points, own, beside, PLAIN_RIM, NEARLY_ALL)));
    const whole = isDeep ? [...wideEnd(before, points.slice().reverse(), line.halfWidth, radius).reverse(), ...points, ...wideEnd(before, points, line.halfWidth, radius)] : points;
    const size = { most: isDeep ? Math.max(beside, own * SWELLS) : own, hasRim: isDeep, isFold: false, least: 0 };
    return { rect, before, own, whole, shape: holeShapeAlong(before, whole, line.halfWidth, longEdge, size, isOtherFor?.(rect)) };
  };
  const crossing = findCrossingSet(lines, radius * 2, radius * 3);
  const prepared = crossing.size ? prepareCrossingLines(photo, lines, crossing, waiting, room, measure, onProgress) : null;
  const baseProgress = prepared ? 0.4 : crossing.size ? 0.25 : 0;
  const linePatches = lines.flatMap((line, index) => {
    const report = (share: number): void => onProgress?.(baseProgress + (1 - baseProgress) * ((index + share) / lines.length));
    if (line.isFold) {
      const mended = mendFold(photo, line, longEdge, report, true);
      if (mended.hasUnfilledFaceFeature) onManualFoldHint?.();
      report(1);
      return mended.patches;
    }
    const ready = prepared?.lines.get(index), item = ready ? null : measure(line);
    const { rect, own, whole, shape } = ready ?? item!, { x, y } = rect, before = item ? item.before : cutOut(photo, rect);
    const hole = paintLineHole(shape), isDamage = (u: number, v: number): boolean => waiting[(y + v) * photo.width + x + u]! > index + 1;
    const mended = evenPieces(acrossRim(before, hole, isDamage, ready ? ready.isRimLifted : (u, v) => isDamage(u, v) || mendedAlready[(y + v) * photo.width + x + u] === 1), hole, isDamage);
    // Under what is filled there is no rim of a later scratch any more.
    hole.cover.forEach((share, p) => { if (share > 0) mendedAlready[(y + Math.floor(p / rect.width)) * photo.width + x + (p % rect.width)] = 1; });
    const after = [whole, whole.slice().reverse()].map((way) => faintEnd(before, way, radius)).filter((end) => end.length)
      .reduce((picture, end) => bridgeLine(picture, holeAlong(before, end, line.halfWidth, longEdge, { most: own, hasRim: false, isFold: false, least: 0 }), isDamage), mended);
    const patches = patchesWhereChanged(before, after, x, y);
    layPatches(photo, patches);
    report(1);
    return patches;
  });
  return prepared?.rimPatches.length ? coalescePatches(photo, [...prepared.rimPatches, ...linePatches]) : linePatches;
}

/**
 * Bridges a line. Where a rim lies beside it that is lifted, and only the white is bridged where the photo beside it is lively. The whole rim is
 * where the ground is calm, where the white is not told from it, and where it cannot be lifted.
 * Pass a boolean when Pass 1 already lifted (or rejected) the rim for a crossing scratch.
 */
function acrossRim(picture: RestoreImage, hole: LineHole, isDamage: (x: number, y: number) => boolean, lift: boolean | ((x: number, y: number) => boolean)): RestoreImage {
  if (!hole.white) return bridgeLine(picture, hole, isDamage);
  const { whole, seen } = hole.white, ground = typeof lift === 'function' ? liftRim(picture, hole, lift) : lift ? picture : null;
  if (!ground) return bridgeLine(picture, { ...hole, ...whole }, isDamage);
  const calm = calmBeside(ground, hole, isDamage).map((share, i) => Math.max(share, 1 - seen[i]!)), narrow = bridgeLine(ground, hole, isDamage);
  if (!calm.some((share) => share > 0)) return narrow;
  const wide = bridgeLine(ground, { ...hole, ...whole }, isDamage), nearest = nearestOf({ width: hole.width, height: hole.height, way: hole.way }, Math.max(...whole.left, ...whole.right) + 1), out = new Uint8Array(narrow.data);
  nearest.forEach((i, p) => { if (i >= 0) for (let c = p * 4; c < p * 4 + 3; c += 1) out[c] = Math.round(out[c]! + (wide.data[c]! - out[c]!) * calm[i]!); });
  return { ...ground, data: out };
}

/**
 * For each pixel the number of the last line whose light lies on it, counted from 1: what is mended later is not to be carried into what
 * is mended before, nor is its soft edge. What is darker than the line belongs to the photo, also right beside it.
 */
function damageOf(photo: RestoreImage, lines: readonly FoundLine[]): Uint16Array {
  const { width, height } = photo, damage = new Uint16Array(width * height), edge = Math.ceil(Math.max(1, Math.max(width, height) / SOFT));
  lines.forEach((line, index) => {
    visitWhitePixels(photo, line, line.halfWidth * 1.6 + 1, (x, y) => {
      for (let v = Math.max(0, y - edge); v <= Math.min(height - 1, y + edge); v += 1) damage.fill(index + 1, v * width + Math.max(0, x - edge), v * width + Math.min(width, x + edge + 1));
    });
  });
  return damage;
}
