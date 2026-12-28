import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import type { Point } from '@/model/types';
import { findFold } from '@/tools/paint/healShade';

import { bridgeLine, calmBeside, nearestOf, type LineHole } from './bridgeLine';
import { boxOf, coalescePatches, findCrossingSet, prepareCrossingLines, sampleWay } from './crossingRims';
import { evenFold } from './evenFold';
import { evenPieces } from './evenPieces';
import { faintEnd, wideEnd } from './faintEnd';
import { SURROUND, fillPieces } from './fillPieces';
import type { FoundLine } from './findLines';
import { liftRim } from './liftRim';
import { holeAlong, holeShapeAlong, paintLineHole } from './lineHole';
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
/** How far a chip of paper breaks out of the crack of a fold, as part of the ring. */
const CHIP = 0.6;
/** The soft edge of a line is one pixel wide on a print so long. */
const SOFT = 1500;
/** The share of a line's own light from which on a pixel belongs to it. */
const AS_LIGHT = 0.7;
/** The length of one filled piece of a fold, in pixels. */
const PIECE = 200;

/**
 * Mends each line as a stroke of the Healing Brush along it does: the shade beside a fold is evened out, and only the line
 * itself is filled. `photo` is changed in place; what changed comes back as patches.
 */
export function mendLines(photo: RestoreImage, lines: readonly FoundLine[], native: TextureFillNative | null, onProgress?: (share: number) => void): Patch[] {
  const radius = Math.max(LEAST_RING, Math.max(photo.width, photo.height) * RING), room = Math.ceil(radius * 2 + SURROUND), longEdge = Math.max(photo.width, photo.height);
  const waiting = damageOf(photo, lines), mendedAlready = new Uint8Array(waiting.length);
  const measure = (line: FoundLine, isOtherFor?: (rect: Rect) => (u: number, v: number) => boolean) => {
    const rect = boxOf(photo, line.points, room), { x, y } = rect;
    const before = cutOut(photo, rect), points = line.points.map((p) => ({ x: p.x - x, y: p.y - y })), own = line.halfWidth + radius / 16;
    let ground = before;
    if (line.isFold) {
      // The brush reads the shade place by place, the other from what the whole way has in common. They are wrong in different places, so that the mean of both is nearer to the photo.
      const brushed = findFold(before, points, radius)?.evened?.data, shared = evenFold(before, points, radius, own);
      const evened = brushed && shared ? shared.map((value, i) => Math.round((value + brushed[i]!) / 2)) : brushed ?? shared;
      if (evened) ground = { ...before, data: flatAtEnds(before, evened, points, radius, ({ x: u, y: v }) => Math.min(x + u, y + v, photo.width - x - u, photo.height - y - v) > radius) };
    }
    const beside = line.isFold ? radius * CHIP : reachBeside(before, points, own, radius);
    // The dark rim of a scratch belongs to it, a thing in the photo that lies along it does not.
    const isDeep = !line.isFold && beside > own && (line.halfWidth >= radius * WIDE || (beside <= radius * MOST_RIM && hasRim(before, points, own, beside, PLAIN_RIM, NEARLY_ALL)));
    const whole = isDeep ? [...wideEnd(before, points.slice().reverse(), line.halfWidth, radius).reverse(), ...points, ...wideEnd(before, points, line.halfWidth, radius)] : points;
    const size = { most: line.isFold ? beside : isDeep ? Math.max(beside, own * SWELLS) : own, hasRim: isDeep || Boolean(line.isFold), isFold: Boolean(line.isFold), least: line.isFold ? own : 0 };
    return { rect, before, ground, points, own, whole, shape: holeShapeAlong(ground, whole, line.halfWidth, longEdge, size, isOtherFor?.(rect)) };
  };
  const crossing = findCrossingSet(lines, radius * 2, radius * 3);
  const prepared = crossing.size ? prepareCrossingLines(photo, lines, crossing, waiting, room, measure, visitWhitePixels, onProgress) : null;
  const baseProgress = prepared ? 0.4 : crossing.size ? 0.25 : 0;
  const linePatches = lines.flatMap((line, index) => {
    const ready = prepared?.lines.get(index), item = ready ? null : measure(line);
    const { rect, own, whole, shape } = ready ?? item!, { x, y } = rect, before = item ? item.before : cutOut(photo, rect);
    const hole = paintLineHole(shape), isDamage = (u: number, v: number): boolean => waiting[(y + v) * photo.width + x + u]! > index + 1;
    const mended = line.isFold
      ? fillPieces(item!.ground, { rect: { x: 0, y: 0, w: rect.width, h: rect.height }, cover: hole.cover }, piecesAlong(hole, item!.points, PIECE), native)
      : evenPieces(acrossRim(ready ? before : item!.ground, hole, isDamage, ready ? ready.isRimLifted : (u, v) => isDamage(u, v) || mendedAlready[(y + v) * photo.width + x + u] === 1), hole, isDamage);
    // Under what is filled there is no rim of a later scratch any more.
    hole.cover.forEach((share, p) => { if (share > 0) mendedAlready[(y + Math.floor(p / rect.width)) * photo.width + x + (p % rect.width)] = 1; });
    const after = [whole, whole.slice().reverse()].map((way) => faintEnd(before, way, radius)).filter((end) => end.length)
      .reduce((picture, end) => bridgeLine(picture, holeAlong(before, end, line.halfWidth, longEdge, { most: own, hasRim: false, isFold: false, least: 0 }), isDamage), mended);
    const patches = patchesWhereChanged(before, after, x, y);
    layPatches(photo, patches);
    onProgress?.(baseProgress + (1 - baseProgress) * ((index + 1) / lines.length));
    return patches;
  });
  return prepared?.rimPatches.length ? coalescePatches(photo, [...prepared.rimPatches, ...linePatches]) : linePatches;
}

/** The photo with a fold's shade evened out, less and less towards an end that lies in the photo: there the paper flattens out. */
function flatAtEnds({ width, height, data }: RestoreImage, evened: Uint8Array, points: readonly Point[], radius: number, isInside: (end: Point) => boolean): Uint8Array {
  const out = new Uint8Array(evened), wide = Math.ceil(radius * 4);
  for (const way of [points, points.slice().reverse()]) {
    const end = way[0]!, on = way.find((p) => Math.hypot(p.x - end.x, p.y - end.y) >= radius) ?? way.at(-1)!, far = Math.hypot(on.x - end.x, on.y - end.y);
    if (!far || !isInside(end)) continue;
    for (let y = Math.max(0, Math.floor(end.y) - wide); y < Math.min(height, end.y + wide); y += 1) for (let x = Math.max(0, Math.floor(end.x) - wide); x < Math.min(width, end.x + wide); x += 1) {
      const share = Math.max(0, ((x + 0.5 - end.x) * (on.x - end.x) + (y + 0.5 - end.y) * (on.y - end.y)) / far / radius);
      if (share >= 1) continue;
      const at = (y * width + x) * 4;
      for (let c = at; c < at + 3; c += 1) out[c] = Math.round(data[c]! + (out[c]! - data[c]!) * share);
    }
  }
  return out;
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

/** Visits pixels within `reach` of `line` whose weakest channel is at least `AS_LIGHT` of the line's median white. */
function visitWhitePixels({ width, height, data }: RestoreImage, { points }: FoundLine, reach: number, round: boolean, visit: (x: number, y: number) => void): void {
  const whiteAt = (at: number): number => Math.min(data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!);
  const way = sampleWay(points, Math.max(1, reach / 2)).map(({ x, y }) => ({ x: Math.max(0, Math.min(width - 1, Math.floor(x))), y: Math.max(0, Math.min(height - 1, Math.floor(y))) }));
  const own = way.map(({ x, y }) => whiteAt(y * width + x)).sort((a, b) => a - b)[way.length >> 1]! * AS_LIGHT, r2 = reach * reach;
  for (const p of way) for (let y = Math.max(0, Math.floor(p.y - reach)); y <= Math.min(height - 1, p.y + reach); y += 1) {
    for (let x = Math.max(0, Math.floor(p.x - reach)); x <= Math.min(width - 1, p.x + reach); x += 1) {
      if ((!round || (x - p.x) ** 2 + (y - p.y) ** 2 <= r2) && whiteAt(y * width + x) >= own) visit(x, y);
    }
  }
}

/**
 * For each pixel the number of the last line whose light lies on it, counted from 1: what is mended later is not to be carried into what
 * is mended before, nor is its soft edge. What is darker than the line belongs to the photo, also right beside it.
 */
function damageOf(photo: RestoreImage, lines: readonly FoundLine[]): Uint16Array {
  const { width, height } = photo, damage = new Uint16Array(width * height), edge = Math.ceil(Math.max(1, Math.max(width, height) / SOFT));
  lines.forEach((line, index) => {
    visitWhitePixels(photo, line, line.halfWidth * 1.6 + 1, false, (x, y) => {
      for (let v = Math.max(0, y - edge); v <= Math.min(height - 1, y + edge); v += 1) damage.fill(index + 1, v * width + Math.max(0, x - edge), v * width + Math.min(width, x + edge + 1));
    });
  });
  return damage;
}

/** Which piece of the way each covered pixel is nearest to, -1 where nothing is covered. */
function piecesAlong({ width, cover }: LineHole, way: readonly Point[], length: number): Int16Array {
  const pieces = new Int16Array(cover.length).fill(-1), along: { x: number; y: number; at: number }[] = [];
  let sum = 0;
  way.forEach((p, i) => {
    const q = way[i + 1] ?? p, far = Math.hypot(q.x - p.x, q.y - p.y), steps = Math.max(1, Math.ceil(far / 8));
    for (let k = 0; k < steps; k += 1) along.push({ x: p.x + ((q.x - p.x) * k) / steps, y: p.y + ((q.y - p.y) * k) / steps, at: sum + (far * k) / steps });
    sum += far;
  });
  const count = Math.max(1, Math.round(sum / length));
  for (let i = 0; i < cover.length; i += 1) if (cover[i]! > 0) {
    const x = i % width, y = Math.floor(i / width);
    let nearest = Infinity;
    for (const p of along) { const far = (p.x - x) ** 2 + (p.y - y) ** 2; if (far < nearest) { nearest = far; pieces[i] = Math.min(count - 1, Math.floor((p.at / (sum || 1)) * count)); } }
  }
  return pieces;
}
