/**
 * How a redrawn picture lies on the photo it was made from. An image model can hand the scene back a few pixels moved or
 * a percent larger, and then every edge would count as changed. Small squares of the photo are looked for in the reply,
 * and one straight map through the squares that agree says where the photo lies. A square inside the change is found
 * nowhere, or somewhere else than the others, and has no say.
 */

import type { LaidInRect } from './laidInReply';

/** Photo pixel (x, y) lies in the reply at (mx + (x - mx) * scaleX + dx, my + (y - my) * scaleY + dy), mx = (width - 1) / 2. */
export interface ReplyPlacement {
  readonly scaleX: number;
  readonly scaleY: number;
  readonly dx: number;
  readonly dy: number;
}

const FIND = Object.freeze({
  squares: 110,
  /** Side of a square and how far it is looked for, in pixels. */
  near: Object.freeze({ side: 48, reach: 3, agree: 0.8, share: 0.55 }),
  /** The same on a picture `farStep` times smaller, for a reply that lies further off. */
  far: Object.freeze({ side: 24, reach: 14, agree: 0.9, share: 0.4 }),
  farStep: 4,
  /** A plainer square is not looked for: the smaller eigenvalue of its gradients, in squared levels. */
  texture: 12,
  /** Correlation from which a square counts as found. */
  match: 0.75,
  minSquares: 8,
  /** The squares that agree cover at least this share of the width and of the height. */
  minSpan: 0.4,
  maxSlope: 0.06,
  /** Nobody sees a corner that is off by less, in pixels. */
  corner: 0.4,
});

interface Luma {
  readonly width: number;
  readonly height: number;
  readonly at: (x: number, y: number) => number;
}
interface Found { readonly x: number; readonly y: number; readonly offX: number; readonly offY: number }

const LEFT_AS_IT_IS: ReplyPlacement = Object.freeze({ scaleX: 1, scaleY: 1, dx: 0, dy: 0 });

function fullLuma(rgba: Uint8Array, width: number, height: number): Luma {
  return { width, height, at: (x, y) => { const at = (y * width + x) * 4; return 0.299 * rgba[at]! + 0.587 * rgba[at + 1]! + 0.114 * rgba[at + 2]!; } };
}

function smallLuma(rgba: Uint8Array, fullWidth: number, fullHeight: number): Luma {
  const step = FIND.farStep, width = Math.floor(fullWidth / step), height = Math.floor(fullHeight / step), data = new Float32Array(width * height);
  for (let y = 0; y < height * step; y += 1) for (let x = 0, at = y * fullWidth * 4; x < width * step; x += 1, at += 4) {
    data[((y / step) | 0) * width + ((x / step) | 0)]! += 0.299 * rgba[at]! + 0.587 * rgba[at + 1]! + 0.114 * rgba[at + 2]!;
  }
  for (let i = 0; i < data.length; i += 1) data[i]! /= step * step;
  return { width, height, at: (x, y) => data[y * width + x]! };
}

/** Even an edge that runs one way only tells nothing along itself, so the weaker direction decides. */
function texture(luma: Luma, left: number, top: number, side: number): number {
  let xx = 0, yy = 0, xy = 0, n = 0;
  for (let y = top + 1; y < top + side - 1; y += 2) for (let x = left + 1; x < left + side - 1; x += 2) {
    const gx = (luma.at(x + 1, y) - luma.at(x - 1, y)) / 2, gy = (luma.at(x, y + 1) - luma.at(x, y - 1)) / 2;
    xx += gx * gx; yy += gy * gy; xy += gx * gy; n += 1;
  }
  return ((xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy)) / n;
}

/** The best-textured square of each cell of an even grid. */
function squaresOf(photo: Luma, side: number, margin: number): readonly (readonly [number, number])[] {
  const { width, height } = photo;
  const columns = Math.max(3, Math.min(16, Math.round(Math.sqrt(FIND.squares * width / height)))), rows = Math.max(3, Math.min(16, Math.round(FIND.squares / columns)));
  const squares: (readonly [number, number])[] = [];
  const inside = (value: number, size: number) => Math.max(margin, Math.min(size - side - margin, Math.round(value)));
  if (width < side + 2 * margin || height < side + 2 * margin) return squares;
  for (let row = 0; row < rows; row += 1) for (let column = 0; column < columns; column += 1) {
    let best: readonly [number, number] | null = null, most: number = FIND.texture;
    for (const [across, down] of [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]] as const) {
      const left = inside((column + across) * width / columns - side / 2, width), top = inside((row + down) * height / rows - side / 2, height);
      const amount = texture(photo, left, top, side);
      if (amount > most) { most = amount; best = [left, top]; }
    }
    if (best) squares.push(best);
  }
  return squares;
}

/** Where `square` fits best in `window`, which reaches `reach` further on every side; null when it fits nowhere well. */
function bestShift(square: Float32Array, side: number, window: Float32Array, reach: number): readonly [number, number] | null {
  const span = side + 2 * reach, shifts = 2 * reach + 1, count = side * side;
  let mean = 0;
  for (let i = 0; i < count; i += 1) mean += square[i]!;
  mean /= count;
  let energy = 0;
  for (let i = 0; i < count; i += 1) { square[i]! -= mean; energy += square[i]! ** 2; }
  const scores = new Float64Array(shifts * shifts);
  let top = 0;
  for (let sy = 0; sy < shifts; sy += 1) for (let sx = 0; sx < shifts; sx += 1) {
    let sum = 0, squares = 0, both = 0;
    for (let y = 0, i = 0; y < side; y += 1) for (let x = 0, at = (sy + y) * span + sx; x < side; x += 1, at += 1, i += 1) {
      const value = window[at]!;
      sum += value; squares += value * value; both += square[i]! * value;
    }
    const spread = energy * (squares - sum * sum / count);
    const at = sy * shifts + sx;
    scores[at] = spread > 0 ? both / Math.sqrt(spread) : 0;
    if (scores[at]! > scores[top]!) top = at;
  }
  const sx = top % shifts, sy = (top - sx) / shifts;
  if (scores[top]! < FIND.match || sx === 0 || sy === 0 || sx === shifts - 1 || sy === shifts - 1) return null;
  const between = (before: number, after: number) => { const bend = before - 2 * scores[top]! + after; return bend < 0 ? (before - after) / (2 * bend) : 0; };
  return [sx - reach + between(scores[top - 1]!, scores[top + 1]!), sy - reach + between(scores[top - shifts]!, scores[top + shifts]!)];
}

/** Looks each square up in the reply around where `expected` puts it; offsets are in photo pixels, on top of `expected`. */
function find(photo: Luma, reply: Luma, { side, reach }: Readonly<{ side: number; reach: number }>, expected: ReplyPlacement): readonly Found[] {
  const { width, height } = photo, span = side + 2 * reach, mx = (width - 1) / 2, my = (height - 1) / 2;
  const square = new Float32Array(side * side), window = new Float32Array(span * span), found: Found[] = [];
  const straight = expected === LEFT_AS_IT_IS;
  squares: for (const [left, top] of squaresOf(photo, side, reach + 1)) {
    for (let y = 0, i = 0; y < side; y += 1) for (let x = 0; x < side; x += 1, i += 1) square[i] = photo.at(left + x, top + y);
    for (let y = 0, i = 0; y < span; y += 1) for (let x = 0; x < span; x += 1, i += 1) {
      const px = left - reach + x, py = top - reach + y;
      if (straight) { window[i] = reply.at(px, py); continue; }
      const fx = mx + (px - mx) * expected.scaleX + expected.dx, fy = my + (py - my) * expected.scaleY + expected.dy, x0 = Math.floor(fx), y0 = Math.floor(fy);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= width || y0 + 1 >= height) continue squares;
      const tx = fx - x0, ty = fy - y0;
      window[i] = (reply.at(x0, y0) * (1 - tx) + reply.at(x0 + 1, y0) * tx) * (1 - ty) + (reply.at(x0, y0 + 1) * (1 - tx) + reply.at(x0 + 1, y0 + 1) * tx) * ty;
    }
    const shift = bestShift(square, side, window, reach);
    if (shift) found.push({ x: left + (side - 1) / 2 - mx, y: top + (side - 1) / 2 - my, offX: shift[0], offY: shift[1] });
  }
  return found;
}

/** The straight line offset = base + slope * position that the most points lie on; position is measured from the middle. */
function commonLine(points: readonly (readonly [number, number])[], tolerance: number, span: number): readonly [number, number] {
  let best: readonly [number, number] = [0, 0], most = -1;
  const weigh = (base: number, slope: number) => {
    if (Math.abs(slope) > FIND.maxSlope) return;
    let score = 0;
    for (const [at, off] of points) { const away = Math.abs(off - base - slope * at); if (away <= tolerance) score += 1 - away / tolerance / 2; }
    if (score > most) { most = score; best = [base, slope]; }
  };
  for (let i = 0; i < points.length; i += 1) {
    const [at, off] = points[i]!;
    weigh(off, 0);
    for (let j = i + 1; j < points.length; j += 1) {
      const [other, otherOff] = points[j]!;
      if (Math.abs(other - at) < span * 0.2) continue;
      const slope = (otherOff - off) / (other - at);
      weigh(off - slope * at, slope);
    }
  }
  return best;
}

function straightThrough(points: readonly (readonly [number, number])[], span: number): readonly [number, number] {
  const n = points.length, atMean = points.reduce((sum, [at]) => sum + at, 0) / n, offMean = points.reduce((sum, [, off]) => sum + off, 0) / n;
  let across = 0, both = 0;
  for (const [at, off] of points) { across += (at - atMean) ** 2; both += (at - atMean) * (off - offMean); }
  const slope = across > 0 ? both / across : 0;
  // A slope nobody could see at the edge is measuring noise.
  return Math.abs(slope) * span / 2 < FIND.corner ? [offMean, 0] : [offMean - slope * atMean, slope];
}

/** The one map most squares agree on, in the pixels of `luma`; null when too few do. */
function agreed(found: readonly Found[], luma: Luma, { agree, share }: Readonly<{ agree: number; share: number }>): ReplyPlacement | null {
  if (found.length < FIND.minSquares) return null;
  const [baseX, slopeX] = commonLine(found.map(({ x, offX }) => [x, offX]), agree, luma.width);
  const [baseY, slopeY] = commonLine(found.map(({ y, offY }) => [y, offY]), agree, luma.height);
  const together = found.filter(({ x, y, offX, offY }) => Math.abs(offX - baseX - slopeX * x) <= agree && Math.abs(offY - baseY - slopeY * y) <= agree);
  const spanOf = (values: readonly number[]) => Math.max(...values) - Math.min(...values);
  if (together.length < FIND.minSquares || together.length < found.length * share
    || spanOf(together.map(({ x }) => x)) < luma.width * FIND.minSpan || spanOf(together.map(({ y }) => y)) < luma.height * FIND.minSpan) return null;
  const [dx, sx] = straightThrough(together.map(({ x, offX }) => [x, offX]), luma.width), [dy, sy] = straightThrough(together.map(({ y, offY }) => [y, offY]), luma.height);
  return { scaleX: 1 + sx, scaleY: 1 + sy, dx, dy };
}

/** The part of the photo that the reply reaches; a picture that came back larger has no room for the photo's rim. */
export function coveredByReply({ scaleX, scaleY, dx, dy }: ReplyPlacement, width: number, height: number): LaidInRect {
  const mx = (width - 1) / 2, my = (height - 1) / 2;
  return {
    left: Math.max(0, Math.ceil(mx - (mx + dx) / scaleX)), right: Math.min(width, Math.floor(mx + (mx - dx) / scaleX) + 1),
    top: Math.max(0, Math.ceil(my - (my + dy) / scaleY)), bottom: Math.min(height, Math.floor(my + (my - dy) / scaleY) + 1),
  };
}

/** `photo` and `reply` are RGBA of the same size. Null when the reply lies on the photo already, or no map is sure enough. */
export function placeReply(photo: Uint8Array, reply: Uint8Array, width: number, height: number): ReplyPlacement | null {
  const own = fullLuma(photo, width, height), other = fullLuma(reply, width, height);
  let placement = agreed(find(own, other, FIND.near, LEFT_AS_IT_IS), own, FIND.near);
  if (!placement) {
    const small = smallLuma(photo, width, height);
    const rough = agreed(find(small, smallLuma(reply, width, height), FIND.far, LEFT_AS_IT_IS), small, FIND.far);
    if (!rough) return null;
    const expected = { scaleX: rough.scaleX, scaleY: rough.scaleY, dx: rough.dx * FIND.farStep, dy: rough.dy * FIND.farStep };
    const rest = agreed(find(own, other, FIND.near, expected), own, FIND.near);
    if (!rest) return null;
    placement = {
      scaleX: expected.scaleX * rest.scaleX, scaleY: expected.scaleY * rest.scaleY,
      dx: expected.dx + expected.scaleX * rest.dx, dy: expected.dy + expected.scaleY * rest.dy,
    };
  }
  const corner = Math.max(Math.abs(placement.dx) + Math.abs(placement.scaleX - 1) * width / 2, Math.abs(placement.dy) + Math.abs(placement.scaleY - 1) * height / 2);
  return corner < FIND.corner ? null : Object.freeze(placement);
}
