// The outline of a person, solved anew. The person model draws it coarse: a sleeve is bitten off, hair ends in blocks of
// haze. First what plainly looks like the person beside it and not like the ground is taken in, then a wide band round the
// whole outline is read strand by strand, as the hair brush does under a hand.

import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { refineHair, type HairStroke } from './hairBand';
import { evenOut } from './subjectEdge';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Long side of the grid the person is completed on, and how far a missing piece may reach, as a share of it. */
const SIDE = 240, REACH = 0.075;
/** Width of the band that is read anew, as a share of the photo's longer side: along hair, and along cloth and skin. */
const HAIR_BAND = 0.09, PLAIN_BAND = 0.03;
/** Cloth and skin end in one even line: how far it is evened out, as a share of the photo's longer side, and the share of the person it runs along. */
const EVEN = 0.0014, CLOTH = 0.36;
/** Strands stand out from the ground: how much more its light changes there than farther off, and by how many levels. */
const STRANDS = 1.6, STRANDS_LEAST = 1.5;
/** How near in colour a piece lies to the person and how far from the ground, as shares of its own brightness, how much farther than from the person, and the least of it in levels. */
const LIKE = 0.12, UNLIKE = 0.08, TIMES = 2.5, LEAST = 8;
/** Least difference between person and ground, as a share of the ground's brightness, most unrest in the ground's colour, and most change in its light inside a cell, in levels, at which the band is read. */
const APART = 0.2, RESTLESS = 0.2, GRAIN = 7;
/** Share of the outline that must have such a ground: in front of a street or a beach the model's own outline stays. */
const PLAIN = 0.75;
/** Light a colour may lose or gain and still be the same thing's. */
const DARKER = 0.62, LIGHTER = 1.25;

const LOOKS = Array.from({ length: 16 }, (_, at) => [Math.cos(at * Math.PI / 8), Math.sin(at * Math.PI / 8)] as const);

/** `mask` (0 to 255) of a person with its outline read anew from `photo`, both at one size, or null where the photo does not say more. */
export function settlePersonEdge(mask: Uint8Array, photo: Photo): Uint8Array | null {
  const { data, height, width } = photo, long = Math.max(width, height), scale = Math.min(1, SIDE / long), w = Math.max(3, Math.round(width * scale)), h = Math.max(3, Math.round(height * scale)), n = w * h;
  const rgb = new Float32Array(n * 3), count = new Uint32Array(n), share = new Float32Array(n), light = new Float32Array(n), light2 = new Float32Array(n), reach = Math.round(SIDE * REACH);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = Math.floor(y * h / height) * w + Math.floor(x * w / width), at = y * width + x;
    for (let c = 0; c < 3; c += 1) rgb[i * 3 + c]! += data[at * 4 + c]!;
    const v = (data[at * 4]! + data[at * 4 + 1]! + data[at * 4 + 2]!) / 3;
    light[i]! += v;
    light2[i]! += v * v;
    share[i]! += mask[at]!;
    count[i]! += 1;
  }
  const on = new Uint8Array(n);
  /** How much the light changes inside a cell. */
  const change = (i: number): number => Math.sqrt(Math.max(0, light2[i]! / count[i]! - (light[i]! / count[i]!) ** 2));
  for (let i = 0; i < n; i += 1) {
    for (let c = 0; c < 3; c += 1) rgb[i * 3 + c]! /= Math.max(1, count[i]!);
    on[i] = Number(share[i]! / Math.max(1, count[i]!) >= 128);
  }
  const beside = (i: number): number[] => [i % w > 0 ? i - 1 : -1, i % w < w - 1 ? i + 1 : -1, i - w, i + w < n ? i + w : -1];
  /** Steps from the other side, for every cell on `side`. */
  const steps = (side: number): Uint16Array => {
    const far = new Uint16Array(n).fill(9999), queue: number[] = [];
    for (let i = 0; i < n; i += 1) if (on[i] !== side) { far[i] = 0; queue.push(i); }
    for (let k = 0; k < queue.length; k += 1) for (const j of beside(queue[k]!)) if (j >= 0 && far[j] === 9999) { far[j] = far[queue[k]!]! + 1; queue.push(j); }
    return far;
  };
  const out = steps(0), within = steps(1), ground = (i: number): boolean => out[i]! > reach, own = (i: number): boolean => within[i]! >= 3;
  /** The cells of one side that lie round a cell, up to three in each direction. */
  const round = (i: number, side: (j: number) => boolean): number[] => {
    const x = i % w, y = (i - x) / w, found: number[] = [];
    for (const [dx, dy] of LOOKS) for (let step = 1, taken = 0; step <= reach * 2.5 && taken < 3; step += 1) {
      const nx = Math.round(x + dx * step), ny = Math.round(y + dy * step);
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) break;
      if (side(ny * w + nx)) { found.push(ny * w + nx); taken += 1; step += 1; }
    }
    return found;
  };
  /** How far two cells' colours lie apart in the same light. */
  const apart = (i: number, j: number): number => {
    const r = rgb[i * 3]!, g = rgb[i * 3 + 1]!, b = rgb[i * 3 + 2]!, br = rgb[j * 3]!, bg = rgb[j * 3 + 1]!, bb = rgb[j * 3 + 2]!;
    const level = Math.max(DARKER, Math.min(LIGHTER, (r * br + g * bg + b * bb) / Math.max(1, br * br + bg * bg + bb * bb)));
    return Math.hypot(r - br * level, g - bg * level, b - bb * level) + Math.abs(1 - level) * 20;
  };
  const brightness = (i: number): number => Math.hypot(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!);
  const mean = (cells: readonly number[], of: (i: number) => number): number => cells.reduce((sum, i) => sum + of(i), 0) / Math.max(1, cells.length);
  const nearest = (i: number, cells: readonly number[]): number => cells.reduce((least, j) => Math.min(least, apart(i, j)), Infinity);

  const whole = on.slice(), queue: number[] = [], seen = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (on[i]) queue.push(i);
  for (let k = 0; k < queue.length; k += 1) for (const j of beside(queue[k]!)) {
    if (j < 0 || on[j] || seen[j] || out[j]! > reach) continue;
    seen[j] = 1;
    const to = nearest(j, round(j, own)), from = nearest(j, round(j, ground)), bright = brightness(j);
    if (to <= bright * LIKE && from !== Infinity && from >= Math.max(LEAST, bright * UNLIKE, to * TIMES)) { whole[j] = 1; queue.push(j); }
  }

  // The new piece without its crumbs.
  for (let pass = 0; pass < 2; pass += 1) {
    const before = whole.slice();
    for (let i = w + 1; i < n - w - 1; i += 1) if (!on[i] && i % w > 0 && i % w < w - 1) {
      whole[i] = Number(before[i]! * 2 + before[i - 1]! + before[i + 1]! + before[i - w]! + before[i + w]! + before[i - w - 1]! + before[i - w + 1]! + before[i + w - 1]! + before[i + w + 1]! > 5);
    }
  }

  const strokes: HairStroke[] = [], start = new Float32Array(width * height);
  // Along cloth and skin, 1; along hair, 0; for every cell from the outline next to it.
  const kind = new Int8Array(n).fill(-1), spread: number[] = [];
  let cells = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    if (!((x < w - 1 && whole[i] !== whole[i + 1]) || (y < h - 1 && whole[i] !== whole[i + w]))) continue;
    cells += 1;
    const grounds = round(i, j => ground(j) && !whole[j]), owns = round(i, j => own(j)), at = grounds[0];
    if (at === undefined || grounds.length < 6 || !owns.length) continue;
    const bright = mean(grounds, brightness), off = (j: number): number => Math.hypot(rgb[j * 3]! - rgb[at * 3]!, rgb[j * 3 + 1]! - rgb[at * 3 + 1]!, rgb[j * 3 + 2]! - rgb[at * 3 + 2]!);
    if (mean(grounds, j => apart(j, at)) > bright * RESTLESS || mean(grounds, change) > GRAIN || mean(owns, off) < bright * APART) continue;
    const near: number[] = [];
    for (let ny = Math.max(0, y - 5); ny <= Math.min(h - 1, y + 5); ny += 1) for (let nx = Math.max(0, x - 5); nx <= Math.min(w - 1, x + 5); nx += 1) if (Math.max(Math.abs(nx - x), Math.abs(ny - y)) > 2 && !whole[ny * w + nx]) near.push(ny * w + nx);
    const hair = mean(near, change) > mean(grounds, change) * STRANDS + STRANDS_LEAST;
    kind[i] = Number(!hair);
    spread.push(i);
    strokes.push({ points: [(x + 0.5) * width / w, (y + 0.5) * height / h], size: Math.max(6, Math.round(long * (hair ? HAIR_BAND : PLAIN_BAND))), take: false });
  }
  if (!strokes.length || strokes.length < cells * PLAIN) return null;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = Math.floor(y * h / height) * w + Math.floor(x * w / width), at = y * width + x;
    start[at] = whole[i] && (!on[i] || beside(i).every(j => j < 0 || whole[j])) ? 1 : mask[at]! / 255;
  }
  const read = Uint8Array.from(refineHair(createSelectionFromNormalizedMask(width, height, start, 0), photo, strokes).data, value => Math.round(value * 255));
  if (!kind.includes(1)) return read;
  for (let k = 0; k < spread.length; k += 1) for (const j of beside(spread[k]!)) if (j >= 0 && kind[j] === -1) { kind[j] = kind[spread[k]!]!; spread.push(j); }
  // One lock on a shoulder makes no cloth of hair, nor a crease hair of cloth.
  const plain = evenOut(evenOut(Float32Array.from(kind), w, h, 3), w, h, 3);
  const soft = Math.max(1, Math.round(long * EVEN)), crisp = evenOut(evenOut(Float32Array.from(read), width, height, soft), width, height, soft);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = y * width + x, cloth = Math.max(0, Math.min(1, (plain[Math.floor(y * h / height) * w + Math.floor(x * w / width)]! - 0.5) * 4));
    if (cloth) read[at] = Math.round(read[at]! + (Math.max(0, Math.min(255, (crisp[at]! - 255 * CLOTH) * 4 + 128)) - read[at]!) * cloth);
  }
  return read;
}
