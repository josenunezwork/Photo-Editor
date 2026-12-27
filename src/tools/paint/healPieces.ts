import type { HealRect } from './healRect';
import type { ScratchCover } from './healScratch';

/**
 * The pieces a long line is healed in, and how they meet.
 *
 * A piece takes its texture from all that lies beside it. One that is half on a plate and half on a berry puts plate on
 * the berry, so the line is cut where the ground beside it changes. The edge between the two gets a short piece of its own,
 * filled when both are there.
 *
 * A piece with nothing beyond its end has nothing to agree with there: its light drifts, and its texture stops at a
 * straight cut that shows as a tick across the line. So the pieces that are filled first go on a little past their ends,
 * into the pieces between them, which are then filled whole. Where both have an answer, the change from one to the other
 * follows the way on which they differ least.
 */

interface Point { readonly x: number; readonly y: number }
interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** A pixel that the piece `by` reaches past its end: how far past it, and how far beside the way. */
interface Reached { readonly by: number; readonly past: number; readonly across: number }

export interface PiecesAlong {
  /** Which piece of the way each covered pixel belongs to, -1 where nothing is covered. */
  readonly pieces: Int16Array;
  /** The pixels that one of the pieces filled first (every other one) reaches in the piece beside it. */
  readonly reached: ReadonlyMap<number, Reached>;
}

/**
 * A piece goes on past its end for about the width of the line: there the drift of its light has died away. No further
 * than this share of the next piece, or it goes over the edge that a short one holds and takes the other thing for its ground.
 */
const LEAST_REACH = 6;
const MOST_REACH = 0.15;
/** Pixels over which one piece fades into the other. */
const FADE = 3;
/** The ground beside the line is looked at every so many pixels, this far out and so deep. */
const STEP = 4;
const BESIDE = [3, 5, 7, 9];
/** The shortest and the longest piece, as shares of the usual one. */
const SHORTEST = 0.25;
const LONGEST = 1.2;
/** A piece filled second and no longer than this may hold the edge of a thing: the ground on both sides of it is there by then. */
const EDGE = 0.4;
/** So much change of the ground within a piece (squared, for one look and channel) is worth one piece more. */
const WORTH = 45_000;

/** The color of the ground on both sides of the way, one look after the other, six numbers each. */
function groundBeside({ rect, cover }: ScratchCover, way: readonly Point[], ofPoint: readonly number[], { width, height, data }: Photo): Float64Array {
  const looks = Math.max(1, Math.ceil(ofPoint.at(-1)! / STEP)), out = new Float64Array(looks * 6);
  const covered = (x: number, y: number): boolean => x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h && cover[(y - rect.y) * rect.w + x - rect.x]! > 0;
  for (let look = 0, k = 1; look < looks; look += 1) {
    const at = (look + 0.5) * STEP;
    while (k < way.length - 1 && ofPoint[k]! < at) k += 1;
    const [a, b] = [way[k - 1]!, way[k]!], long = ofPoint[k]! - ofPoint[k - 1]! || 1, share = Math.min(1, (at - ofPoint[k - 1]!) / long);
    const [x, y, nx, ny] = [a.x + (b.x - a.x) * share, a.y + (b.y - a.y) * share, -(b.y - a.y) / long, (b.x - a.x) / long];
    for (const side of [0, 1]) {
      const turn = side === 0 ? 1 : -1;
      let edge = 0;
      while (edge < rect.w + rect.h && covered(Math.round(x + turn * nx * edge), Math.round(y + turn * ny * edge))) edge += 1;
      for (const far of BESIDE) {
        const u = Math.max(0, Math.min(width - 1, Math.round(x + turn * nx * (edge + far)))), v = Math.max(0, Math.min(height - 1, Math.round(y + turn * ny * (edge + far))));
        for (let c = 0; c < 3; c += 1) out[look * 6 + side * 3 + c]! += data[(v * width + u) * 4 + c]! / BESIDE.length;
      }
    }
  }
  return out;
}

/** Cuts a way so that the ground beside each piece changes little, in no more pieces than that is worth. */
function cutWhereGroundChanges(ground: Float64Array, length: number, long: number): number[] {
  const looks = ground.length / 6, least = Math.max(1, Math.round(long * SHORTEST / STEP)), most = Math.max(least + 1, Math.round(long * LONGEST / STEP));
  const sum = new Float64Array((looks + 1) * 6), squares = new Float64Array(looks + 1);
  for (let k = 0; k < looks; k += 1) {
    squares[k + 1] = squares[k]!;
    for (let c = 0; c < 6; c += 1) { const v = ground[k * 6 + c]!; sum[(k + 1) * 6 + c] = sum[k * 6 + c]! + v; squares[k + 1]! += v * v; }
  }
  const change = (from: number, to: number): number => {
    let all = squares[to]! - squares[from]!;
    for (let c = 0; c < 6; c += 1) all -= (sum[to * 6 + c]! - sum[from * 6 + c]!) ** 2 / (to - from);
    return all;
  };
  // Two rows, for ways that end with a piece filled first (0) or with one filled second (1), which finds both its ends done.
  const cost = [0, 1].map(() => new Float64Array(looks + 1).fill(Infinity)), before = [0, 1].map(() => new Int32Array(looks + 1)), short = Math.round(long * EDGE / STEP);
  cost[1]![0] = 0;
  for (let to = least; to <= looks; to += 1) for (let from = Math.max(0, to - most); from <= to - least; from += 1) {
    const piece = WORTH * (1 + ((to - from) * STEP / long - 1) ** 2), whole = change(from, to);
    for (const turn of [0, 1]) {
      const all = cost[1 - turn]![from]! + piece + (turn === 1 && to - from <= short && to < looks ? 0 : whole);
      if (all < cost[turn]![to]!) { cost[turn]![to] = all; before[turn]![to] = from; }
    }
  }
  const ends = [length];
  for (let turn = cost[0]![looks]! <= cost[1]![looks]! ? 0 : 1, at = before[turn]![looks]!; at > 0; turn = 1 - turn, at = before[turn]![at]!) ends.unshift(at * STEP);
  return [0, ...ends];
}

/**
 * Which of every so many points of the way is nearest to a pixel, the first one where two are. The points stand in cells of
 * 64 pixels: only the cells around the pixel are looked at, and all points where those hold none within a cell's width.
 */
function nearestOf(way: readonly Point[], every: number, { x: left, y: top, w, h }: HealRect): (x: number, y: number) => number {
  const CELL = 6, across = (w >> CELL) + 1, down = (h >> CELL) + 1;
  const first = new Int32Array(across * down).fill(-1), next = new Int32Array(Math.ceil(way.length / every));
  const cellOf = (at: number, cells: number): number => Math.min(cells - 1, Math.max(0, at >> CELL));
  for (let n = next.length - 1; n >= 0; n -= 1) {
    const point = way[n * every]!, cell = cellOf(point.y - top, down) * across + cellOf(point.x - left, across);
    next[n] = first[cell]!;
    first[cell] = n;
  }
  const awayFrom = (n: number, x: number, y: number): number => (way[n * every]!.x - x) ** 2 + (way[n * every]!.y - y) ** 2;
  return (x, y) => {
    const column = (x - left) >> CELL, row = (y - top) >> CELL, lastColumn = Math.min(across - 1, column + 1), lastRow = Math.min(down - 1, row + 1);
    let nearest = Infinity, best = 0;
    for (let v = Math.max(0, row - 1); v <= lastRow; v += 1) for (let u = Math.max(0, column - 1); u <= lastColumn; u += 1) {
      for (let n = first[v * across + u]!; n >= 0; n = next[n]!) {
        const away = awayFrom(n, x, y);
        if (away < nearest || (away === nearest && n < best)) { nearest = away; best = n; }
      }
    }
    if (nearest < (1 << CELL) ** 2) return best * every;
    nearest = Infinity;
    for (let n = 0; n < next.length; n += 1) {
      const away = awayFrom(n, x, y);
      if (away < nearest) { nearest = away; best = n; }
    }
    return best * every;
  };
}

/** Where the covered pixels lie along the way, and which piece of it, about `long` each, they belong to. */
export function piecesAlong(cover: ScratchCover, way: readonly Point[], long: number, photo: Photo): PiecesAlong {
  const { rect } = cover, size = cover.cover.length;
  const pieces = new Int16Array(size).fill(-1), between: { readonly i: number; readonly along: number; readonly across: number }[] = [], reached = new Map<number, Reached>();
  let length = 0;
  const ofPoint = way.map((point, index) => {
    const before = way[index - 1];
    if (before) length += Math.hypot(point.x - before.x, point.y - before.y);
    return length;
  });
  const count = Math.max(1, Math.round(length / long));
  const ends = count === 1 ? [0, length] : cutWhereGroundChanges(groundBeside(cover, way, ofPoint, photo), length, long);
  // A point here and there is enough to tell the pieces apart.
  const every = Math.max(1, Math.floor(way.length / count / 16)), nearestPoint = nearestOf(way, every, rect);
  let covered = 0;
  for (let i = 0; i < size; i += 1) {
    if (!(cover.cover[i]! > 0)) continue;
    covered += 1;
    if (count === 1) { pieces[i] = 0; continue; }
    const x = rect.x + i % rect.w, y = rect.y + Math.floor(i / rect.w), at = nearestPoint(x, y);
    const from = way[Math.max(0, at - every)]!, to = way[Math.min(way.length - 1, at + every)]!, far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const [tx, ty, dx, dy] = [(to.x - from.x) / far, (to.y - from.y) / far, x - way[at]!.x, y - way[at]!.y];
    const along = ofPoint[at]! + dx * tx + dy * ty;
    let piece = 0;
    while (piece < ends.length - 2 && along >= ends[piece + 1]!) piece += 1;
    pieces[i] = piece;
    if (piece % 2 === 1) between.push({ i, along, across: dy * tx - dx * ty });
  }
  const wide = Math.max(LEAST_REACH, covered / Math.max(1, length));
  for (const { i, along, across } of between) {
    const piece = pieces[i]!, [start, end] = [ends[piece]!, ends[piece + 1]!], reach = Math.ceil(Math.min(wide, MOST_REACH * (end - start)));
    if (along - start < reach) reached.set(i, { by: piece - 1, past: along - start, across });
    else if (end - along < reach && piece + 2 < ends.length) reached.set(i, { by: piece + 1, past: end - along, across });
  }
  return { pieces, reached };
}

/** How much of what the pieces filled first made of the pixels they reached is to stay. `apart` is how far that is from what is there now. */
export function sharesOf({ pieces, reached }: PiecesAlong, apart: (i: number) => number): Map<number, number> {
  const zones = new Map<string, number[]>(), shares = new Map<number, number>();
  for (const [i, { by }] of reached) { const key = `${pieces[i]!} ${by}`; zones.set(key, zones.get(key) ?? []).get(key)!.push(i); }
  const rowOf = (i: number) => Math.round(reached.get(i)!.across);
  for (const zone of zones.values()) {
    let least = Infinity, most = -Infinity, reach = 1;
    for (const i of zone) {
      least = Math.min(least, rowOf(i));
      most = Math.max(most, rowOf(i));
      reach = Math.max(reach, Math.floor(reached.get(i)!.past) + 1);
    }
    const rows = most - least + 1, cost = new Float64Array(rows * reach), count = new Uint16Array(rows * reach);
    for (const i of zone) { const at = (rowOf(i) - least) * reach + Math.floor(reached.get(i)!.past); cost[at]! += apart(i); count[at]! += 1; }
    for (let at = 0; at < cost.length; at += 1) if (count[at]! > 1) cost[at]! /= count[at]!;
    // From side to side of the line, one place on or back at each step.
    const from = new Int32Array(rows * reach);
    for (let row = 1; row < rows; row += 1) for (let u = 0; u < reach; u += 1) {
      let best = u;
      for (const near of [u - 1, u + 1]) if (near >= 0 && near < reach && cost[(row - 1) * reach + near]! < cost[(row - 1) * reach + best]!) best = near;
      from[row * reach + u] = best;
      cost[row * reach + u]! += cost[(row - 1) * reach + best]!;
    }
    const cut = new Int32Array(rows);
    for (let u = 1; u < reach; u += 1) if (cost[(rows - 1) * reach + u]! < cost[(rows - 1) * reach + cut[rows - 1]!]!) cut[rows - 1] = u;
    for (let row = rows - 1; row > 0; row -= 1) cut[row - 1] = from[row * reach + cut[row]!]!;
    for (const i of zone) {
      const share = Math.min(1, (cut[rowOf(i) - least]! + 0.5 - reached.get(i)!.past) / FADE + 0.5);
      if (share > 0) shares.set(i, share);
    }
  }
  return shares;
}
