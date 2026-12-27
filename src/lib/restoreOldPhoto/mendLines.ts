import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_HOLE, FILL_IGNORED, fillTexture } from '@/lib/fill/textureFill';
import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import type { Point } from '@/model/types';
import type { ScratchCover } from '@/tools/paint/healScratch';
import { findFold } from '@/tools/paint/healShade';

import { evenFold } from './evenFold';
import { faintEnd } from './faintEnd';
import type { FoundLine } from './findLines';
import { holeAlong } from './lineHole';
import { cutOut, layPatches, patchesWhereChanged, type Patch } from './patches';
import type { RestoreImage } from './restoreTypes';
import { hasRim, LEAST_RIM_RING as LEAST_RING, reachBeside, RIM_RING as RING, WIDE_SCRATCH as WIDE } from './scratchRim';

/** The rim of a line that looks thin: on pale ground the rim is all there is to see of a deep scratch. */
const PLAIN_RIM = 8;
const NEARLY_ALL = 0.6;
/** The rim of a scratch ends well inside the ring. One that reaches farther than this share of it belongs to a thing in the photo. */
const MOST_RIM = 0.75;
/** How far a chip of paper breaks out of the crack of a fold, as part of the ring. */
const CHIP = 0.6;
/** The length of one filled piece, and how much of the photo around it the fill may copy from, in pixels. */
const PIECE = 200;
const SURROUND = 60;

/**
 * Mends each line as a stroke of the Healing Brush along it does: the shade beside a fold is evened out, and only the line
 * itself is filled, piece by piece. `photo` is changed in place; what changed comes back as patches.
 */
export function mendLines(photo: RestoreImage, lines: readonly FoundLine[], native: TextureFillNative | null, onProgress?: (share: number) => void): Patch[] {
  const radius = Math.max(LEAST_RING, Math.max(photo.width, photo.height) * RING);
  return lines.flatMap((line, index) => {
    const room = Math.ceil(radius * 2 + SURROUND);
    const xs = line.points.map((p) => p.x), ys = line.points.map((p) => p.y);
    const x = Math.max(0, Math.floor(Math.min(...xs)) - room), y = Math.max(0, Math.floor(Math.min(...ys)) - room);
    const rect = { x, y, width: Math.min(photo.width, Math.ceil(Math.max(...xs)) + room) - x, height: Math.min(photo.height, Math.ceil(Math.max(...ys)) + room) - y };
    const before = cutOut(photo, rect), points = line.points.map((p) => ({ x: p.x - x, y: p.y - y }));
    const own = line.halfWidth + radius / 16, longEdge = Math.max(photo.width, photo.height);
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
    const mended = fillAlong(ground, holeAlong(ground, points, line.halfWidth, longEdge, { most: line.isFold || isDeep ? beside : own, hasRim: isDeep || Boolean(line.isFold), isFold: Boolean(line.isFold), least: line.isFold ? own : 0 }), points, native);
    const after = [points, points.slice().reverse()].map((way) => faintEnd(before, way, radius)).filter((end) => end.length)
      .reduce((picture, end) => fillAlong(picture, holeAlong(before, end, line.halfWidth, longEdge, { most: own, hasRim: false, isFold: false, least: 0 }), end, native), mended);
    const patches = patchesWhereChanged(before, after, x, y);
    layPatches(photo, patches);
    onProgress?.((index + 1) / lines.length);
    return patches;
  });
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

/** The picture with the covered pixels filled: every other piece of the way first, then the ones between them. */
function fillAlong(picture: RestoreImage, { rect, cover }: ScratchCover, way: readonly Point[], native: TextureFillNative | null): RestoreImage {
  const { width, height, data: ground } = picture, filled = new Uint8Array(ground), pieces = piecesAlong({ rect, cover }, way, PIECE);
  const covered = [...new Set(pieces)].filter((piece) => piece >= 0).sort((a, b) => a - b);
  for (const turn of [0, 1]) for (const piece of covered.filter((one) => one % 2 === turn)) {
    let [left, top, right, bottom] = [Infinity, Infinity, -1, -1];
    for (let i = 0; i < pieces.length; i += 1) if (pieces[i] === piece) {
      const x = rect.x + (i % rect.w), y = rect.y + Math.floor(i / rect.w);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    const x0 = Math.max(0, left - SURROUND), y0 = Math.max(0, top - SURROUND);
    const around = cutOut({ width, height, data: filled }, { x: x0, y: y0, width: Math.min(width, right + SURROUND + 1) - x0, height: Math.min(height, bottom + SURROUND + 1) - y0 });
    const roles = new Uint8Array(around.width * around.height);
    for (let i = 0; i < roles.length; i += 1) {
      const x = x0 + (i % around.width) - rect.x, y = y0 + Math.floor(i / around.width) - rect.y;
      const other = x < 0 || y < 0 || x >= rect.w || y >= rect.h ? -1 : pieces[y * rect.w + x]!;
      if (other === piece) roles[i] = FILL_HOLE;
      else if (around.data[i * 4 + 3] !== 255 || (other >= 0 && (turn === 0 || other % 2 === 1))) roles[i] = FILL_IGNORED;
    }
    const image = { ...around, data: new Uint8ClampedArray(around.data) };
    const fill = fillTexture(image, roles, { seed: 1, native }) ?? fillSmooth(image, roles, { seed: 1, native });
    if (fill) for (let i = 0; i < roles.length; i += 1) if (roles[i] === FILL_HOLE) {
      const to = ((y0 + Math.floor(i / around.width)) * width + x0 + (i % around.width)) * 4;
      for (let c = 0; c < 3; c += 1) filled[to + c] = fill[i * 4 + c]!;
    }
  }
  const out = new Uint8Array(ground);
  for (let i = 0; i < cover.length; i += 1) if (cover[i]! > 0) {
    const to = ((rect.y + Math.floor(i / rect.w)) * width + rect.x + (i % rect.w)) * 4;
    for (let c = 0; c < 3; c += 1) out[to + c] = Math.round(ground[to + c]! + (filled[to + c]! - ground[to + c]!) * cover[i]!);
  }
  return { width, height, data: out };
}

/** Which piece of the way each covered pixel is nearest to, -1 where nothing is covered. */
function piecesAlong({ rect, cover }: ScratchCover, way: readonly Point[], length: number): Int16Array {
  const pieces = new Int16Array(cover.length).fill(-1), along: { x: number; y: number; at: number }[] = [];
  let sum = 0;
  way.forEach((p, i) => {
    const q = way[i + 1] ?? p, far = Math.hypot(q.x - p.x, q.y - p.y), steps = Math.max(1, Math.ceil(far / 8));
    for (let k = 0; k < steps; k += 1) along.push({ x: p.x + ((q.x - p.x) * k) / steps - rect.x, y: p.y + ((q.y - p.y) * k) / steps - rect.y, at: sum + (far * k) / steps });
    sum += far;
  });
  const count = Math.max(1, Math.round(sum / length));
  for (let i = 0; i < cover.length; i += 1) if (cover[i]! > 0) {
    const x = i % rect.w, y = Math.floor(i / rect.w);
    let nearest = Infinity;
    for (const p of along) { const far = (p.x - x) ** 2 + (p.y - y) ** 2; if (far < nearest) { nearest = far; pieces[i] = Math.min(count - 1, Math.floor((p.at / (sum || 1)) * count)); } }
  }
  return pieces;
}
