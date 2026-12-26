/**
 * How the pieces of a healed line meet. A piece with nothing beyond its end has nothing to agree with there: its light
 * drifts, and its texture stops at a straight cut that shows as a tick across the line. So the pieces that are filled
 * first go on a little past their ends, into the pieces between them, which are then filled whole. Where both have an
 * answer, the change from one to the other follows the way on which they differ least.
 */

/** The covered pixels of a line: the piece each belongs to (-1: not covered) and its place along and across the way. */
export interface AlongLine {
  readonly pieces: Int16Array;
  readonly along: Float32Array;
  readonly across: Float32Array;
  /** Length of one piece. */
  readonly long: number;
}

/** A piece goes on past its end for about the width of the line: there the drift of its light has died away. */
const LEAST_REACH = 10;
const MOST_REACH = 0.2;
/** Pixels over which one piece fades into the other. */
const FADE = 3;

export function reachOf({ pieces, long }: AlongLine): number {
  let covered = 0, last = 0;
  for (const piece of pieces) if (piece >= 0) { covered += 1; if (piece > last) last = piece; }
  return last === 0 ? 0 : Math.ceil(Math.min(MOST_REACH * long, Math.max(LEAST_REACH, covered / long / (last + 1))));
}

/** How far a pixel lies past the end of a piece beside its own; Infinity for the pixels of all other pieces. */
export function pastEnd({ pieces, along, long }: AlongLine, i: number, piece: number): number {
  const own = pieces[i]!;
  return own < 0 ? Infinity : own === piece + 1 ? along[i]! - own * long : own === piece - 1 ? piece * long - along[i]! : Infinity;
}

/** For the pixels of `piece` that its neighbor `other` reached too: how much of what the neighbor made of them is to stay. */
export function sharesOf(line: AlongLine, piece: number, other: number, reach: number, apart: (i: number) => number): Map<number, number> {
  const zone: number[] = [], shares = new Map<number, number>();
  let least = Infinity, most = -Infinity;
  for (let i = 0; i < line.pieces.length; i += 1) if (line.pieces[i] === piece && pastEnd(line, i, other) < reach) {
    zone.push(i);
    least = Math.min(least, Math.round(line.across[i]!));
    most = Math.max(most, Math.round(line.across[i]!));
  }
  if (zone.length === 0) return shares;
  const rows = most - least + 1, cost = new Float64Array(rows * reach), count = new Uint16Array(rows * reach);
  const rowOf = (i: number) => Math.round(line.across[i]!) - least, placeOf = (i: number) => Math.max(0, Math.min(reach - 1, Math.floor(pastEnd(line, i, other))));
  for (const i of zone) { const at = rowOf(i) * reach + placeOf(i); cost[at]! += apart(i); count[at]! += 1; }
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
    const share = Math.min(1, (cut[rowOf(i)]! + 0.5 - pastEnd(line, i, other)) / FADE + 0.5);
    if (share > 0) shares.set(i, share);
  }
  return shares;
}
