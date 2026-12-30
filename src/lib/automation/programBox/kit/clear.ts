/** Takes a thing off an even ground: the light and the grain of the ground beside it go on where it was. It draws nothing, so where the ground is not even, or the thing hangs together with something outside of the box, it refuses. */
import { checkedPicture, type Box, type Picture } from './pictures';
import { patches, solve, termsAt } from './things';

/** The place is searched at this size at most. */
const EDGE = 600;
/** So far from the smooth light of the ground, of 255, begins a thing or a shadow; more where the ground is rough, and past the second it is no even ground. */
const OFF = 4, UNEVEN = 10;
/** Of a thing that goes this much lies in the box; of one that stays no more than that, and no more than that beside what goes. */
const GOES = 0.7, STAYS = 0.25;
/** An outline drawn by eye is off by so much of the photo's long side. What stands out farther from it, and is no shadow, is another thing: no more of it than this share goes along. */
const DRAWN = 0.018, OTHERS = 0.02, THING = 5;
/** A shadow leaves at least so much of the light, and of each color alike, within so much of 255. */
const SHADE = 0.45, ALIKE = 12;
/** Of the pieces that grain is taken from the calm ones count, without the very calmest, which a gloss has wiped clean: the busy ones hold the edge of a shade, and that would stand as a block in the place. */
const CALM = [0.1, 0.5] as const;
/** Ends what is said where the ground is not even. */
export const NO_WAY = '`imagine` is the way here.';

interface Small { readonly width: number; readonly height: number; readonly by: number; readonly data: Float32Array }

/** The mean of each square of `by` pixels. */
function smaller({ data, width }: Picture, { bottom, left, right, top }: Box, by: number): Small {
  const wide = Math.floor((right - left) / by), high = Math.floor((bottom - top) / by), out = new Float32Array(wide * high * 3);
  for (let y = 0; y < high * by; y += 1) for (let x = 0; x < wide * by; x += 1) { const from = ((y + top) * width + x + left) * 4, to = (Math.floor(y / by) * wide + Math.floor(x / by)) * 3; for (let c = 0; c < 3; c += 1) out[to + c]! += data[from + c]! / (by * by); }
  return { width: wide, height: high, by, data: out };
}

/** All within `by` steps of what is marked. */
function wider(marked: Uint8Array, width: number, height: number, by: number): Uint8Array {
  let now = marked;
  for (const stride of [1, width]) {
    const next = new Uint8Array(now.length), long = stride === 1 ? width : height, lines = stride === 1 ? height : width;
    for (let line = 0; line < lines; line += 1) { const start = line * (stride === 1 ? width : 1); let last = -Infinity; for (let i = 0; i < long; i += 1) { if (now[start + i * stride]) last = i; if (i - last <= by) next[start + i * stride] = 1; } last = Infinity; for (let i = long - 1; i >= 0; i -= 1) { if (now[start + i * stride]) last = i; if (last - i <= by) next[start + i * stride] = 1; } }
    now = next;
  }
  return now;
}

/** One smooth light through all that is ground, as far as `isBeside` says where to look; what lies far off it is left out, and it is laid again. */
function lightOf({ data, height, width }: Small, isBeside: (x: number, y: number) => boolean): { at: (x: number, y: number, c: number) => number; usual: number } {
  const places: number[] = [], step = Math.max(1, Math.round(Math.sqrt(width * height / 8000)));
  for (let y = step >> 1; y < height; y += step) for (let x = step >> 1; x < width; x += step) if (isBeside(x, y)) places.push(y * width + x);
  if (places.length < 40) throw new Error(`clear: the box leaves too little of the photo to see the ground by. ${NO_WAY}`);
  const row = (at: number): number[] => termsAt(at % width / width, Math.floor(at / width) / height);
  // The ground is what most of the place shows: the usual color is the start, and nothing far from it bends the light.
  const middle = [0, 1, 2].map((c) => { const all = places.map((at) => data[at * 3 + c]!).sort((a, b) => a - b); return all[all.length >> 1]!; });
  let fits: Float64Array[] = middle.map((one) => Float64Array.from([one, 0, 0, 0, 0, 0])), reach = 40, usual = 0;
  const at = (x: number, y: number, c: number): number => { const terms = termsAt(x / width, y / height); let sum = 0; for (let i = 0; i < 6; i += 1) sum += terms[i]! * fits[c]![i]!; return sum; };
  for (let round = 0; round < 8; round += 1) {
    const offs = places.map((one) => Math.max(...[0, 1, 2].map((c) => Math.abs(data[one * 3 + c]! - at(one % width, Math.floor(one / width), c))))), kept = places.filter((_, n) => offs[n]! <= reach);
    if (kept.length < 40) break;
    const rows = kept.map(row);
    fits = [0, 1, 2].map((c) => solve(rows, kept.map((one) => data[one * 3 + c]!)));
    usual = offs.filter((one) => one <= reach).sort((a, b) => a - b)[kept.length >> 1]!;
    reach = Math.max(OFF, Math.min(reach * 0.7, usual * 4));
  }
  return { at, usual };
}

/** Whether a point lies in one of these outlines, each a list of x, y, x, y. */
const isWithin = (outlines: readonly (readonly number[])[], x: number, y: number): boolean => outlines.some((one) => {
  let isIn = false;
  for (let i = 0, j = one.length - 2; i < one.length; j = i, i += 2) { const ay = one[i + 1]!, by = one[j + 1]!; if ((ay > y) !== (by > y) && x < one[i]! + (y - ay) / (by - ay) * (one[j]! - one[i]!)) isIn = !isIn; }
  return isIn;
});

/** The photo with the thing in the outlines gone, and its shadow, where they stand on an even ground; what else stands there has to stay whole, so it refuses where that hangs together with them. */
export function clearDrawn(photo: Picture, outlines: readonly (readonly number[])[], stays: readonly (readonly number[])[] = []): Picture {
  const { height, width } = checkedPicture(photo), off = Math.max(width, height) * DRAWN, xs = outlines.flatMap((one) => one.filter((_, n) => n % 2 === 0)), ys = outlines.flatMap((one) => one.filter((_, n) => n % 2 === 1));
  return clear(photo, [Math.max(0, Math.min(...xs) - off), Math.max(0, Math.min(...ys) - off), Math.min(width, Math.max(...xs) + off), Math.min(height, Math.max(...ys) + off)], outlines, stays);
}

/** The photo with the thing in the box gone, its shadow too; of what was drawn, only what stands in the outlines. */
export function clear(photo: Picture, box: readonly number[], drawn: readonly (readonly number[])[] = [], stays: readonly (readonly number[])[] = []): Picture {
  const { data, height, left: atX = 0, top: atY = 0, width } = checkedPicture(photo);
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) throw new Error('clear(photo, box) needs a place: clear(photo, seen(photo, [left, top, right, bottom])).');
  // Like `seen` and `cutOut`, in the photo's own pixels, wherever a piece of a photo lay before.
  const left = Math.max(0, Math.round(box[0]!)), top = Math.max(0, Math.round(box[1]!)), right = Math.min(width, Math.round(box[2]!)), bottom = Math.min(height, Math.round(box[3]!));
  if (right - left < 8 || bottom - top < 8) throw new Error('clear: this box is empty or lies outside of the photo.');
  const more = Math.round(Math.max(right - left, bottom - top) * 0.3 + Math.max(width, height) * 0.03);
  const place: Box = { left: Math.max(0, left - more), top: Math.max(0, top - more), right: Math.min(width, right + more), bottom: Math.min(height, bottom + more) };
  const by = Math.max(1, Math.ceil(Math.max(place.right - place.left, place.bottom - place.top) / EDGE)), small = smaller(photo, place, by), { height: high, width: wide } = small;
  const inBox = (x: number, y: number): boolean => { const px = place.left + (x + 0.5) * by, py = place.top + (y + 0.5) * by; return px >= left && px < right && py >= top && py < bottom; };
  const { at: light, usual } = lightOf(small, (x, y) => !inBox(x, y)), limit = Math.max(OFF, usual * 4);
  if (limit > UNEVEN) throw new Error(`clear: the ground here is not even, it has a pattern, a line or a strong change of light. ${NO_WAY}`);

  const offs = Float32Array.from({ length: wide * high }, (_, at) => { const x = at % wide, y = Math.floor(at / wide); return Math.max(...[0, 1, 2].map((c) => Math.abs(small.data[at * 3 + c]! - light(x, y, c)))); });
  const least = wide * high * 0.0002, edge = (x: number, y: number): boolean => (x === 0 && place.left > 0) || (x === wide - 1 && place.right < width) || (y === 0 && place.top > 0) || (y === high - 1 && place.bottom < height);
  /** Things and shadows at this limit, and which of them go; a word instead when that cannot be said. */
  const sorted = (limit: number): { readonly map: Int32Array; readonly isGoing: readonly boolean[] } | 'torn' | 'empty' => {
    const { map, sizes } = patches(wider(Uint8Array.from(offs, (off) => (off > limit ? 1 : 0)), wide, high, 1), wide, high, true), inside = sizes.map(() => 0), isFar = sizes.map(() => false);
    for (let at = 0; at < map.length; at += 1) if (map[at]) { const x = at % wide, y = Math.floor(at / wide); if (inBox(x, y)) inside[map[at]!]! += 1; else if (edge(x, y)) isFar[map[at]!] = true; }
    const isGoing = sizes.map((size, label) => label > 0 && inside[label]! > 0 && (size < least || (inside[label]! >= size * GOES && !isFar[label])));
    const most = Math.max(0, ...inside.filter((_, label) => isGoing[label])), stays = inside.filter((_, label) => label > 0 && !isGoing[label]);
    if (stays.some((one) => one >= least && one > most * STAYS) || sizes.some((size, label) => label > 0 && !isGoing[label] && inside[label]! >= least && inside[label]! > size * STAYS)) return 'torn';
    return most < least ? 'empty' : { map, isGoing };
  };
  // Where soft shadows or the light itself hang things together, only what stands out more counts.
  const tries = [1, 1.6, 2.5].map((times) => Math.min(UNEVEN, limit * times)).map(sorted), found = tries.find((one) => typeof one !== 'string');
  if (typeof found !== 'object') throw new Error(tries.includes('torn')
    ? `clear: what is in the box goes on past it, or its shadow does, or it touches something else. Make the box so large that all of the thing and its shadow are inside. If it touches something that stays, or the ground is not even there, ${NO_WAY}`
    : 'clear: there is nothing in this box that stands out from its ground. Read the place again off the small picture.');
  const { isGoing, map } = found;
  if (drawn.length) {
    const within = (outlines: readonly (readonly number[])[]): Uint8Array => Uint8Array.from(map, (_, at) => Number(isWithin(outlines, place.left + (at % wide + 0.5) * by, place.top + (Math.floor(at / wide) + 0.5) * by))), marked = within(drawn), kept = within(stays), near = wider(marked, wide, high, Math.ceil(Math.max(width, height) * DRAWN / by));
    // By itself and outside of the outlines a few cells of color are a thing; at the rim of what goes they are the eye that drew it.
    const alone = isGoing.map(() => 0), touched = isGoing.map(() => false);
    let all = 0, others = 0;
    marked.forEach((is, at) => { if (is) touched[map[at]!] = true; });
    for (let at = 0; at < map.length; at += 1) if (isGoing[map[at]!] && offs[at]! > UNEVEN) {
      all += 1;
      const isBeside = !touched[map[at]!];
      if (!isBeside && near[at] && (marked[at] || !kept[at])) continue;
      const x = at % wide, y = Math.floor(at / wide), left = [0, 1, 2].map((c) => small.data[at * 3 + c]! / Math.max(1, light(x, y, c))), share = (left[0]! + left[1]! + left[2]!) / 3;
      if (share < SHADE || share > 1 || left.some((one, c) => Math.abs(one - share) * light(x, y, c) > ALIKE)) { others += 1; if (isBeside && offs[at]! > UNEVEN * 2) alone[map[at]!]! += 1; }
    }
    // What runs from one side of the place to the other, where nothing was drawn, is a line of the ground, like the back edge of a table; soft light that falls off to both sides is less.
    const ends = [0, 1, 2, 3].map(() => new Set<number>());
    map.forEach((label, at) => { const x = at % wide, y = Math.floor(at / wide); if (isGoing[label] && !near[at] && offs[at]! > UNEVEN * 2) [x === 0, x === wide - 1, y === 0, y === high - 1].forEach((is, side) => { if (is) ends[side]!.add(label); }); });
    if ([0, 2].some((side) => [...ends[side]!].some((label) => ends[side + 1]!.has(label)))) throw new Error(`clear: a line of the ground runs behind it. ${NO_WAY}`);
    if (others > Math.max(least, all * OTHERS) || alone.some((one) => one > THING)) throw new Error(`clear: something else stands beside what was drawn. ${NO_WAY}`);
  }

  // What goes, and the rest of the box with it, for a shadow fades out slowly; but not what stays, nor the ground right beside it.
  const going = wider(Uint8Array.from(map, (label) => (isGoing[label] ? 1 : 0)), wide, high, 3), staying = wider(Uint8Array.from(map, (label) => (label && !isGoing[label] ? 1 : 0)), wide, high, 2);
  const gone = Uint8Array.from(map, (label, at) => ((label ? isGoing[label] : !staying[at] && (going[at] || inBox(at % wide, Math.floor(at / wide)))) ? 1 : 0));
  const rim = wider(gone, wide, high, 1), samples: number[] = [];
  let whole = 0;
  for (let at = 0; at < gone.length; at += 1) if (rim[at] && !gone[at]) { whole += 1; if (!map[at]) samples.push(at); }
  if (samples.length < Math.max(24, whole * 0.5)) throw new Error(`clear: too little bare ground lies around this box. ${NO_WAY}`);

  // What the smooth light leaves over along the rim fades toward the middle.
  const cell = Math.max(1, Math.ceil(Math.max(wide, high) / 60)), across = Math.ceil(wide / cell) + 1, down = Math.ceil(high / cell) + 1, rest = new Float32Array(across * down * 3);
  const beside = samples.map((at) => { const x = at % wide, y = Math.floor(at / wide); return { x, y, by: [0, 1, 2].map((c) => small.data[at * 3 + c]! - light(x, y, c)) }; });
  for (let j = 0; j < down; j += 1) for (let i = 0; i < across; i += 1) {
    let all = 0;
    const sum = [0, 0, 0];
    for (const one of beside) { const near = 1 / ((one.x - i * cell) ** 2 + (one.y - j * cell) ** 2 + 2); all += near; for (let c = 0; c < 3; c += 1) sum[c]! += one.by[c]! * near; }
    for (let c = 0; c < 3; c += 1) rest[(j * across + i) * 3 + c] = sum[c]! / all;
  }
  const mixed = (of: ArrayLike<number>, long: number, many: number, stride: number, offset: number, u: number, v: number): number => {
    const i = Math.min(long - 1, Math.max(0, Math.floor(u))), j = Math.min(many - 1, Math.max(0, Math.floor(v))), i2 = Math.min(long - 1, i + 1), j2 = Math.min(many - 1, j + 1), a = Math.min(1, Math.max(0, u - i)), b = Math.min(1, Math.max(0, v - j)), get = (x: number, y: number): number => of[(y * long + x) * stride + offset]!;
    return (get(i, j) * (1 - a) + get(i2, j) * a) * (1 - b) + (get(i, j2) * (1 - a) + get(i2, j2) * a) * b;
  };
  const out = new Uint8ClampedArray(data), grain = grainFrom(photo, place, by, (x, y) => { const at = Math.min(high - 1, Math.floor(y / by)) * wide + Math.min(wide - 1, Math.floor(x / by)); return !map[at] && !gone[at]; }), across1 = place.right - place.left;
  for (let y = place.top; y < place.bottom; y += 1) for (let x = place.left; x < place.right; x += 1) {
    const u = (x - place.left + 0.5) / by - 0.5, v = (y - place.top + 0.5) / by - 0.5, share1 = mixed(gone, wide, high, 1, 0, u, v);
    if (share1 <= 0) continue;
    const to = (y * width + x) * 4;
    for (let c = 0; c < 3; c += 1) {
      const now = light(u, v, c) + mixed(rest, across, down, 3, c, u / cell, v / cell) + grain[((y - place.top) * across1 + x - place.left) * 3 + c]!;
      out[to + c] = now * share1 + data[to + c]! * (1 - share1);
    }
  }
  return { width, height, left: atX, top: atY, data: out };
}

/** The light in a piece: the mean of each of its cells, so large that grain is none of it. */
const CELLS = 4;
function meansOf(data: Picture['data'], width: number, [left, top]: readonly [number, number], long: number): Float32Array {
  const means = new Float32Array(CELLS * CELLS * 3), many = new Uint16Array(CELLS * CELLS);
  for (let v = 0; v < long; v += 1) for (let u = 0; u < long; u += 1) { const cell = Math.floor(v / long * CELLS) * CELLS + Math.floor(u / long * CELLS), at = ((top + v) * width + left + u) * 4; many[cell]! += 1; for (let c = 0; c < 3; c += 1) means[cell * 3 + c]! += data[at + c]!; }
  return means.map((sum, n) => sum / Math.max(1, many[Math.floor(n / 3)]!));
}
/** Between the middles of the cells, and on past the last ones as it goes there. */
function between(means: Float32Array, u: number, v: number, c: number): number {
  const i = Math.min(CELLS - 2, Math.max(0, Math.floor(u))), j = Math.min(CELLS - 2, Math.max(0, Math.floor(v))), a = u - i, b = v - j, get = (x: number, y: number): number => means[(y * CELLS + x) * 3 + c]!;
  return (get(i, j) * (1 - a) + get(i + 1, j) * a) * (1 - b) + (get(i, j + 1) * (1 - a) + get(i + 1, j + 1) * a) * b;
}
/** How far the light in a piece goes up and down, slopes and all. */
function unrest(data: Picture['data'], width: number, place: readonly [number, number], long: number): number {
  const means = meansOf(data, width, place, long), all = [0, 1, 2].map((c) => means.filter((_, n) => n % 3 === c));
  return Math.max(...all.map((one) => Math.max(...one) - Math.min(...one)));
}

/** The grain of bare places, in pieces laid over each other so that it stays as strong as it was. */
function grainFrom({ data, width }: Picture, { bottom, left, right, top }: Box, by: number, isBare: (x: number, y: number) => boolean): Float32Array {
  const wide = right - left, high = bottom - top, out = new Float32Array(wide * high * 3), places: (readonly [number, number])[] = [];
  let long = Math.max(16, Math.round(Math.min(wide, high) / 6));
  for (; long >= 8; long = Math.floor(long / 1.5)) {
    const step = Math.max(2, long >> 2);
    for (let y = 0; y + long <= high; y += step) for (let x = 0; x + long <= wide; x += step) {
      let isAll = true;
      for (let v = 0; isAll && v <= long; v += by) for (let u = 0; isAll && u <= long; u += by) isAll = isBare(x + Math.min(u, long - 1), y + Math.min(v, long - 1));
      if (isAll) places.push([x + left, y + top]);
    }
    if (places.length >= 8 || long < 12) break;
    places.length = 0;
  }
  if (!places.length) return out;
  const wild = places.map((place) => ({ place, by: unrest(data, width, place, long) })).sort((a, b) => a.by - b.by), from = Math.floor(wild.length * CALM[0]), calm = wild.slice(from, Math.max(from + 1, Math.ceil(wild.length * CALM[1]))).map(({ place }) => place);
  const lap = Math.floor(long / 3), step = long - lap, up = (at: number): number => (at < lap ? (at + 0.5) / lap : at >= step ? (long - at - 0.5) / lap : 1);
  let seed = 7;
  const next = (): number => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0; return ((seed ^ (seed >>> 13)) >>> 0) / 0x1_0000_0000; };
  for (let y = -lap; y < high; y += step) for (let x = -lap; x < wide; x += step) {
    const [fromX, fromY] = calm[Math.floor(next() * calm.length)]!, isTurned = next() < 0.5, means = meansOf(data, width, [fromX, fromY], long);
    // The light in the piece is taken out of it, also where it bends: what is left is grain.
    for (let v = 0; v < long; v += 1) for (let u = 0; u < long; u += 1) {
      const toX = x + u, toY = y + v;
      if (toX < 0 || toY < 0 || toX >= wide || toY >= high) continue;
      const share = Math.sqrt(up(u) * up(v)), fromU = isTurned ? long - 1 - u : u;
      for (let c = 0; c < 3; c += 1) out[(toY * wide + toX) * 3 + c]! += share * (data[((fromY + v) * width + fromX + fromU) * 4 + c]! - between(means, (fromU + 0.5) / long * CELLS - 0.5, (v + 0.5) / long * CELLS - 0.5, c));
    }
  }
  return out;
}
