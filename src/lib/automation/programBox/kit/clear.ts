/** Takes a thing off an even ground: the light and the grain of the ground beside it go on where it was. It draws nothing, so where the ground is not even, or the thing hangs together with something outside of the box, it refuses. */
import { clearPart, hasClear, offClear } from './clearGround';
import { cellsOf, edgesIn, hardPatches, type Stay } from './clearKept';
import { alongLine, crossingOf, type Cells } from './crossed';
import { withoutShade } from './lightBack';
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
/** The light is run through the place in so many cells at the long side. */
const COARSE = 75;
/** So wide a ring around it, in shares of the place, tells the curve of the light. */
const NEAR = 0.05;
/** Of the pieces with grain so many are asked. */
const PIECES = 160;
/** The rim around a box that has to be without any edge: so wide, in shares of the box; from a cell to one so many farther on the light may change by no more of 255, but for so few that are grain. */
const RIM = 0.015, STEP = 3, SOFT = 9, STRAY = 0.004, LOOSE = 80;
/** Ends what is said where the ground is not even. */
export const NO_WAY = '`imagine` is the way here.';

interface Small extends Cells { readonly by: number }

/** The mean of each square of `by` pixels. */
function smaller({ data, width }: Picture, { bottom, left, right, top }: Box, by: number): Small {
  const wide = Math.floor((right - left) / by), high = Math.floor((bottom - top) / by), out = new Float32Array(wide * high * 3);
  // Each value counts for one pixel of the square, and all are added up one by one, as so small numbers are rounded.
  const share = Float64Array.from({ length: 256 }, (_, value) => value / (by * by));
  for (let y = 0; y < high * by; y += 1) for (let x = 0, from = ((y + top) * width + left) * 4, to = Math.floor(y / by) * wide * 3; x < wide; x += 1, to += 3) {
    let r = out[to]!, g = out[to + 1]!, b = out[to + 2]!;
    for (const end = from + by * 4; from < end; from += 4) { r = Math.fround(r + share[data[from]!]!); g = Math.fround(g + share[data[from + 1]!]!); b = Math.fround(b + share[data[from + 2]!]!); }
    out[to] = r; out[to + 1] = g; out[to + 2] = b;
  }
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

/** The photo with the thing in the outlines gone, and its shadow, where they stand on an even ground; what else stands there has to stay whole, so it refuses where that hangs together with them. */
export function clearDrawn(photo: Picture, outlines: readonly (readonly number[])[], stays: readonly Stay[] = []): Picture {
  try { return drawnOff(photo, outlines, stays); } catch (fault) { const along = clearAlong(photo, outlines, stays); if (along) return along; throw fault; }
}
function drawnOff(photo: Picture, outlines: readonly (readonly number[])[], stays: readonly Stay[]): Picture {
  const { height, width } = checkedPicture(photo), off = Math.max(width, height) * DRAWN, xs = outlines.flatMap((one) => one.filter((_, n) => n % 2 === 0)), ys = outlines.flatMap((one) => one.filter((_, n) => n % 2 === 1));
  return clear(photo, [Math.max(0, Math.min(...xs) - off), Math.max(0, Math.min(...ys) - off), Math.min(width, Math.max(...xs) + off), Math.min(height, Math.max(...ys) + off)], outlines, stays);
}

/** So much of the ground around a box is looked at, in shares of the usual; the second only where the first shows more than one ground. */
const AROUND = [1, 0.25];
/** The photo with the thing in the box gone, its shadow too; of what was drawn, only what stands in the outlines. Nothing in `stays` changes. */
export function clear(photo: Picture, box: readonly number[], drawn: readonly (readonly number[])[] = [], stays: readonly Stay[] = []): Picture {
  if (!Array.isArray(box) || box.length !== 4 || !hasClear(photo)) return clearSolid(photo, box, drawn, stays);
  // What stands by itself on clear ground leaves clear ground; on a thing, only the thing is ground.
  const { left, picture } = offClear(photo, drawn.length ? drawn : [box], stays);
  return left.length ? clearSolid(picture, box, drawn.length ? left as (readonly number[])[] : [], [...stays, clearPart(picture)]) : picture;
}
function clearSolid(photo: Picture, box: readonly number[], drawn: readonly (readonly number[])[], stays: readonly Stay[]): Picture {
  try { return clearSeen(photo, box, AROUND[0]!, drawn, stays); } catch (fault) {
    // Words on a mug: farther out the mug ends, but right around them lies one even ground.
    if (drawn.length || !(fault instanceof Error) || !fault.message.includes(NO_WAY)) throw fault;
    // At the photo's own edge there is no ground on that side to go by.
    const rim = rimOf(photo, box);
    if (box[0]! < rim || box[1]! < rim || box[2]! > photo.width - rim || box[3]! > photo.height - rim) throw fault;
    try { return clearSeen(photo, box, AROUND[1]!, drawn, stays); } catch { /* The last way is below. */ }
    const through = clearThrough(photo, box, stays);
    if (!through) throw fault;
    return through;
  }
}
/** On the calm grounds of both sides of a line the light around the place lies so near to what is carried along it: mostly, and nearly everywhere. */
const CALM_LINE = [2.5, 8] as const;
/** So many times that far off on the small copy it is so at full size, too. */
const SURELY = 1.5;
/** What was drawn stands before a line, like the back edge of a table, and there is even ground on both sides of that: it is carried on behind the thing. Null where it is not so. */
function clearAlong(photo: Picture, outlines: readonly (readonly number[])[], stays: readonly Stay[]): Picture | null {
  const { height, width } = photo, most = Math.max(width, height), xs = outlines.flatMap((one) => one.filter((_, n) => n % 2 === 0)), ys = outlines.flatMap((one) => one.filter((_, n) => n % 2 === 1)), [l, t, r, b] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], more = Math.max(r - l, b - t) * 0.3 + most * 0.03;
  const place: Box = { left: Math.max(0, Math.round(l - more)), top: Math.max(0, Math.round(t - more)), right: Math.min(width, Math.round(r + more)), bottom: Math.min(height, Math.round(b + more)) }, by = Math.max(1, Math.ceil(Math.max(place.right - place.left, place.bottom - place.top) / EDGE)), wide = Math.floor((place.right - place.left) / by), high = Math.floor((place.bottom - place.top) / by);
  if (wide < 40 || high < 40) return null;
  const kept = cellsOf(stays, photo, place, by), gone = wider(cellsOf(outlines, photo, place, by), wide, high, Math.ceil(most * DRAWN / 2 / by)).map((is, at) => Number(is && !kept[at])), small = smaller(photo, place, by);
  /** How far the ground right around the place lies off what is carried along the line in this copy: mostly, and nearly everywhere. Null where no line runs. */
  const offLine = (lit: Small): readonly [number, number] | null => {
    const line = crossingOf(lit, gone, kept);
    if (!line) return null;
    const curve = alongLine(lit, line), round = wider(gone, wide, high, Math.max(4, Math.round(Math.max(wide, high) * NEAR))), offs = [...round.keys()].filter((at) => round[at] && !gone[at] && !kept[at]).map((at) => Math.max(...[0, 1, 2].map((c) => Math.abs(lit.data[at * 3 + c]! - curve[at * 3 + c]!)))).sort((one, other) => one - other);
    return offs.length < 40 ? null : [offs[offs.length >> 1]!, offs[Math.floor(offs.length * 0.9)]!];
  }, isCalm = (off: readonly [number, number] | null, times: number): boolean => off !== null && off[0] <= CALM_LINE[0] * times && off[1] <= CALM_LINE[1] * times;
  // The small copy shows whether it can be so at all: only then the light round the thing is given back at full size, which takes long.
  if (by > 1 && !isCalm(offLine(litSmall(small, gone, kept)) ?? offLine(small), SURELY)) return null;
  const cellOf = cellIn(photo, place, { by, height: high, width: wide }), lit = smaller(withoutShade(photo, place, (p) => gone[cellOf(p)] === 1, (p) => kept[cellOf(p)] === 1), place, by);
  if (!isCalm(offLine(lit), 1)) return null;
  return runInto(photo, place, small, (at) => !gone[at] && !kept[at], gone, kept);
}
/** The small copy with the light given back there. */
function litSmall({ by, data, height, width }: Small, gone: Uint8Array, kept: Uint8Array): Small {
  const own = Uint8ClampedArray.from({ length: width * height * 4 }, (_, n) => (n % 4 === 3 ? 255 : data[(n >> 2) * 3 + n % 4]!)), lit = withoutShade({ width, height, left: 0, top: 0, data: own }, { left: 0, top: 0, right: width, bottom: height }, (at) => gone[at] === 1, (at) => kept[at] === 1).data;
  return { by, width, height, data: lit === own ? data : Float32Array.from({ length: data.length }, (_, n) => lit[Math.floor(n / 3) * 4 + n % 3]!) };
}
const rimOf = ({ height, width }: Picture, [l, t, r, b]: readonly number[]): number => Math.max(r! - l!, b! - t!) * RIM + Math.max(width, height) * RIM / 4;
/** The light on a wall may change in ways that no smooth curve follows. Where nothing runs over the edge of the box, or of one a little larger, all in it goes, and the light runs through. Null where something does. */
function clearThrough(photo: Picture, [l, t, r, b]: readonly number[], stays: readonly Stay[]): Picture | null {
  const { height, width } = photo, long = Math.max(width, height), most = long * DRAWN, rim = rimOf(photo, [l!, t!, r!, b!]), more = most + rim;
  const place: Box = { left: Math.max(0, Math.round(l! - more)), top: Math.max(0, Math.round(t! - more)), right: Math.min(width, Math.round(r! + more)), bottom: Math.min(height, Math.round(b! + more)) };
  const by = Math.max(1, Math.ceil(Math.max(place.right - place.left, place.bottom - place.top) / EDGE)), small = smaller(photo, place, by), { data, height: high, width: wide } = small;
  // So far out of the box, in pixels, and whether the light jumps there.
  const out = Float32Array.from({ length: wide * high }, (_, at) => { const x = place.left + (at % wide + 0.5) * by, y = place.top + (Math.floor(at / wide) + 0.5) * by; return Math.max(l! - x, x - r!, t! - y, y - b!); });
  const jumps = Uint8Array.from(out, (_, at) => Number([at % wide < wide - STEP ? at + STEP : -1, at + STEP * wide].some((to) => to >= 0 && to < out.length && [0, 1, 2].some((c) => Math.abs(data[at * 3 + c]! - data[to * 3 + c]!) > SOFT))));
  let best: Uint8Array | null = null;
  for (const grown of [0, 1 / 3, 2 / 3, 1].map((share) => share * most)) {
    let all = 0, hard = 0;
    out.forEach((far, at) => { if (far > grown + STEP * by && far <= grown + rim) { all += 1; hard += jumps[at]!; } });
    if (all < 200 || hard > all * STRAY) { if (best) break; continue; }
    // What lies in the strip by itself is another thing: only what hangs on the box goes along.
    const held = wider(Uint8Array.from(out, (far) => Number(far <= 0)), wide, high, STEP), own = patches(wider(Uint8Array.from(jumps, (is, at) => Number((is && out[at]! <= grown + STEP * by) || held[at])), wide, high, 2), wide, high, true), ofBox = own.map[Math.min(high - 1, Math.max(0, Math.floor(((t! + b!) / 2 - place.top) / by))) * wide + Math.min(wide - 1, Math.max(0, Math.floor(((l! + r!) / 2 - place.left) / by)))]!;
    if (own.sizes.some((size, label) => label > 0 && label !== ofBox && size > LOOSE)) break;
    // A shadow fades out farther on: as far as nothing else begins, the larger one is taken.
    best = Uint8Array.from(out, (far) => Number(far <= grown + STEP * by));
  }
  const gone = best, kept = cellsOf(stays, photo, place, by);
  // Here no thing is told from another: with one that stays among them, none goes.
  return gone && !kept.some((is, at) => is && gone[at]) ? runInto(photo, place, small, (at) => !gone[at], gone, kept) : null;
}
function clearSeen(photo: Picture, box: readonly number[], around: number, drawn: readonly (readonly number[])[], stays: readonly Stay[]): Picture {
  const { height, width } = checkedPicture(photo);
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) throw new Error('clear(photo, box) needs a place: clear(photo, seen(photo, [left, top, right, bottom])).');
  // Like `seen` and `cutOut`, in the photo's own pixels, wherever a piece of a photo lay before.
  const left = Math.max(0, Math.round(box[0]!)), top = Math.max(0, Math.round(box[1]!)), right = Math.min(width, Math.round(box[2]!)), bottom = Math.min(height, Math.round(box[3]!));
  if (right - left < 8 || bottom - top < 8) throw new Error('clear: this box is empty or lies outside of the photo.');
  const more = Math.round((Math.max(right - left, bottom - top) * 0.3 + Math.max(width, height) * 0.03) * around);
  const place: Box = { left: Math.max(0, left - more), top: Math.max(0, top - more), right: Math.min(width, right + more), bottom: Math.min(height, bottom + more) };
  const by = Math.max(1, Math.ceil(Math.max(place.right - place.left, place.bottom - place.top) / EDGE)), small = smaller(photo, place, by), { height: high, width: wide } = small;
  const inBox = (x: number, y: number): boolean => { const px = place.left + (x + 0.5) * by, py = place.top + (y + 0.5) * by; return px >= left && px < right && py >= top && py < bottom; };
  const kept = cellsOf(stays, photo, place, by), { at: light, usual } = lightOf(small, (x, y) => !inBox(x, y) && !kept[y * wide + x]), limit = Math.max(OFF, usual * 4);
  if (limit > UNEVEN) throw new Error(`clear: the ground here is not even, it has a pattern, a line or a strong change of light. ${NO_WAY}`);

  const offs = Float32Array.from({ length: wide * high }, (_, at) => { const x = at % wide, y = Math.floor(at / wide); return Math.max(...[0, 1, 2].map((c) => Math.abs(small.data[at * 3 + c]! - light(x, y, c)))); });
  const least = wide * high * 0.0002, edge = (x: number, y: number): boolean => (x === 0 && place.left > 0) || (x === wide - 1 && place.right < width) || (y === 0 && place.top > 0) || (y === high - 1 && place.bottom < height);
  const slack = Math.ceil(Math.max(width, height) * DRAWN / by), marked = cellsOf(drawn, photo, place, by), beyond = wider(kept, wide, high, slack).map((is, at) => Number(!is || (marked[at] && !kept[at]))), edges = edgesIn(offs, wide, UNEVEN);
  /** The ground's own colors with less light. */
  const isShade = (at: number): boolean => { const x = at % wide, y = Math.floor(at / wide), left = [0, 1, 2].map((c) => small.data[at * 3 + c]! / Math.max(1, light(x, y, c))), share = (left[0]! + left[1]! + left[2]!) / 3; return share >= SHADE && share <= 1 && left.every((one, c) => Math.abs(one - share) * light(x, y, c) <= ALIKE); };
  /** Things and shadows at this limit, and which of them go; a word instead when that cannot be said. */
  const sorted = (limit: number): { readonly map: Int32Array; readonly isGoing: readonly boolean[] } | 'torn' | 'empty' => {
    const { map, sizes } = patches(wider(Uint8Array.from(offs, (off) => (off > limit ? 1 : 0)), wide, high, 1), wide, high, true), inside = sizes.map(() => 0), isFar = sizes.map(() => false);
    for (let at = 0; at < map.length; at += 1) if (map[at]) { const x = at % wide, y = Math.floor(at / wide); if (inBox(x, y)) inside[map[at]!]! += 1; else if (edge(x, y)) isFar[map[at]!] = true; }
    // What stays may stand out of its outline a little and has a soft shadow of its own. What else hangs on it would stay with it, or it would go with that.
    const own = sizes.map(() => 0), more = sizes.map(() => 0), hard = sizes.map(() => 0);
    if (stays.length) for (let at = 0; at < map.length; at += 1) if (map[at] && offs[at]! > limit) { if (kept[at]) own[map[at]!]! += 1; else if (beyond[at] && offs[at]! > UNEVEN && inBox(at % wide, Math.floor(at / wide))) { if (marked[at] || !isShade(at)) more[map[at]!]! += 1; else if (edges[at]) hard[map[at]!]! += 1; } }
    if (own.some((one, label) => one > 0 && sizes[label]! >= least && (more[label]! > THING || hard[label]! > least || one < inside[label]! * STAYS))) return 'torn';
    const isGoing = sizes.map((size, label) => label > 0 && !own[label] && inside[label]! > 0 && (size < least || (inside[label]! >= size * GOES && !isFar[label])));
    const most = Math.max(0, ...inside.filter((_, label) => isGoing[label])), others = inside.filter((_, label) => label > 0 && !isGoing[label] && !own[label]);
    if (others.some((one) => one >= least && one > most * STAYS) || sizes.some((size, label) => label > 0 && !isGoing[label] && !own[label] && inside[label]! >= least && inside[label]! > size * STAYS)) return 'torn';
    return most >= least ? { map, isGoing } : own.some((one) => one >= least) ? 'torn' : 'empty';
  };
  // Where soft shadows or the light itself hang things together, only what stands out more counts.
  const tries = [1, 1.6, 2.5].map((times) => Math.min(UNEVEN, limit * times)).map(sorted), found = tries.find((one) => typeof one !== 'string');
  if (typeof found !== 'object') throw new Error(tries.includes('torn')
    ? `clear: what is in the box goes on past it, or its shadow does, or it touches something else. Make the box so large that all of the thing and its shadow are inside. If it touches something that stays, or the ground is not even there, ${NO_WAY}`
    : 'clear: there is nothing in this box that stands out from its ground. Read the place again off the small picture.');
  const { isGoing, map } = found;
  if (drawn.length) {
    const near = wider(marked, wide, high, slack), isHard = hardPatches(map, isGoing.length, offs, edges, limit);
    // By itself and outside of the outlines a few cells of color are a thing; at the rim of what goes they are the eye that drew it.
    const alone = isGoing.map(() => 0), touched = isGoing.map(() => false);
    let all = 0, others = 0;
    marked.forEach((is, at) => { if (is) touched[map[at]!] = true; });
    for (let at = 0; at < map.length; at += 1) if (isGoing[map[at]!] && offs[at]! > UNEVEN) {
      all += 1;
      const isBeside = !touched[map[at]!];
      if (!isBeside && near[at]) continue;
      // Silver on white paper is the paper's color with less light, as a shadow is. But a shadow by itself, away from all that was drawn, has no hard edge.
      if (isBeside && isHard[map[at]!]) { others += 1; alone[map[at]!]! += 1; } else if (!isShade(at)) { others += 1; if (isBeside && offs[at]! > UNEVEN * 2) alone[map[at]!]! += 1; }
    }
    // What runs from one side of the place to the other, where nothing was drawn, is a line of the ground, like the back edge of a table; soft light that falls off to both sides is less.
    const ends = [0, 1, 2, 3].map(() => new Set<number>());
    map.forEach((label, at) => { const x = at % wide, y = Math.floor(at / wide); if (isGoing[label] && !near[at] && offs[at]! > UNEVEN * 2) [x === 0, x === wide - 1, y === 0, y === high - 1].forEach((is, side) => { if (is) ends[side]!.add(label); }); });
    if ([0, 2].some((side) => [...ends[side]!].some((label) => ends[side + 1]!.has(label)))) throw new Error(`clear: a line of the ground runs behind it. ${NO_WAY}`);
    if (others > Math.max(least, all * OTHERS) || alone.some((one) => one > THING)) throw new Error(`clear: something else stands beside what was drawn. ${NO_WAY}`);
  }

  // What goes, and the rest of the box with it, for a shadow fades out slowly; but not what stays, nor the ground right beside it, nor what is named as staying: a white label on white paper stands out from nothing.
  const going = wider(Uint8Array.from(map, (label) => (isGoing[label] ? 1 : 0)), wide, high, 3), staying = wider(Uint8Array.from(map, (label) => (label && !isGoing[label] ? 1 : 0)), wide, high, 2), held = wider(kept, wide, high, 1);
  const gone = Uint8Array.from(map, (label, at) => (!kept[at] && (label ? isGoing[label] : !staying[at] && !held[at] && (going[at] || inBox(at % wide, Math.floor(at / wide)))) ? 1 : 0));
  const rim = wider(gone, wide, high, 1), samples: number[] = [];
  let whole = 0;
  for (let at = 0; at < gone.length; at += 1) if (rim[at] && !gone[at]) { whole += 1; if (!map[at]) samples.push(at); }
  if (samples.length < Math.max(24, whole * 0.5)) throw new Error(`clear: too little bare ground lies around this box. ${NO_WAY}`);

  return runInto(photo, place, small, (at) => !map[at] && !gone[at], gone, kept);
}

/** In which cell of the place a pixel of the photo lies; -1 outside. */
const cellIn = ({ width }: Picture, { left, top }: Box, { by, height: high, width: wide }: { readonly by: number; readonly height: number; readonly width: number }) => (p: number): number => { const x = Math.floor((p % width - left) / by), y = Math.floor((Math.floor(p / width) - top) / by); return x < 0 || y < 0 || x >= wide || y >= high ? -1 : y * wide + x; };

/** The photo with new ground in `gone`: the light of what is bare around it, and its grain, but no grain of what is kept: that may be a thing as pale as the ground. */
function runInto(given: Picture, place: Box, dim: Small, isBare: (at: number) => boolean, gone: Uint8Array, kept: Uint8Array): Picture {
  // What is left of the shadow around it is too faint to be told from the ground cell by cell; along the whole rim it is not.
  const cellOf = cellIn(given, place, dim);
  const photo = withoutShade(given, place, (p) => gone[cellOf(p)] === 1, (p) => kept[cellOf(p)] === 1), small = photo === given ? dim : smaller(photo, place, dim.by);
  const { data, height, left: atX = 0, top: atY = 0, width } = photo, { by, height: high, width: wide } = small;
  // The light right around it has its own curve, on a mug or a ball: that one goes through, and what it leaves over at the edges runs out from edge to edge.
  const round = wider(gone, wide, high, Math.max(4, Math.round(Math.max(wide, high) * NEAR))), near = [...round.keys()].filter((at) => round[at] && isBare(at)), few = near.filter((_, n) => n % Math.max(1, Math.ceil(near.length / 3000)) === 0), rows = few.map((at) => termsAt(at % wide / wide, Math.floor(at / wide) / high)), curves = [0, 1, 2].map((c) => solve(rows, few.map((at) => small.data[at * 3 + c]!)));
  const line = crossingOf(small, gone, kept), carried = line && alongLine(small, line), curve = carried && !carried.some(Number.isNaN) ? carried : Float32Array.from({ length: wide * high * 3 }, (_, n) => { const at = Math.floor(n / 3), terms = termsAt(at % wide / wide, Math.floor(at / wide) / high), by = curves[n % 3]!; return terms.reduce((sum, one, i) => sum + one * by[i]!, 0); }), run = runThrough({ ...small, data: small.data.map((one, n) => one - curve[n]!) }, isBare, (at) => Boolean(gone[at])).map((one, n) => one + curve[n]!);
  const mixed = (of: ArrayLike<number>, long: number, many: number, stride: number, offset: number, u: number, v: number): number => {
    const i = Math.min(long - 1, Math.max(0, Math.floor(u))), j = Math.min(many - 1, Math.max(0, Math.floor(v))), i2 = Math.min(long - 1, i + 1), j2 = Math.min(many - 1, j + 1), a = Math.min(1, Math.max(0, u - i)), b = Math.min(1, Math.max(0, v - j)), get = (x: number, y: number): number => of[(y * long + x) * stride + offset]!;
    return (get(i, j) * (1 - a) + get(i2, j) * a) * (1 - b) + (get(i, j2) * (1 - a) + get(i2, j2) * a) * b;
  };
  const out = new Uint8ClampedArray(data), grain = grainFrom(photo, place, by, (x, y) => { const at = Math.min(high - 1, Math.floor(y / by)) * wide + Math.min(wide - 1, Math.floor(x / by)); return isBare(at) && !kept[at]; }), across1 = place.right - place.left;
  for (let y = place.top; y < place.bottom; y += 1) for (let x = place.left; x < place.right; x += 1) {
    const u = (x - place.left + 0.5) / by - 0.5, v = (y - place.top + 0.5) / by - 0.5, share1 = mixed(gone, wide, high, 1, 0, u, v);
    if (share1 <= 0) continue;
    const to = (y * width + x) * 4;
    for (let c = 0; c < 3; c += 1) {
      const now = mixed(run, wide, high, 3, c, u, v) + grain[((y - place.top) * across1 + x - place.left) * 3 + c]!;
      out[to + c] = now * share1 + data[to + c]! * (1 - share1);
    }
  }
  return { width, height, left: atX, top: atY, data: out };
}

/** The light in a piece: the mean of each of its cells, so large that grain is none of it. */
const CELLS = 4;
function meansOf(data: Picture['data'], width: number, [left, top]: readonly [number, number], long: number): Float32Array {
  const means = new Float32Array(CELLS * CELLS * 3), many = new Uint32Array(CELLS * CELLS);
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

/** The light of the bare places around, run through all that is open from edge to edge: on a round mug as on a table. First in large cells, then in these, for the edge itself. */
function runThrough({ data, height, width }: Small, isBare: (at: number) => boolean, isOpen: (at: number) => boolean): Float32Array {
  const out = data.slice(), by = Math.max(1, Math.ceil(Math.max(width, height) / COARSE)), wide = Math.ceil(width / by), high = Math.ceil(height / by), cells = new Float32Array(wide * high * 3), bare = new Uint32Array(wide * high), open = new Uint8Array(wide * high), usual = [0, 0, 0];
  let all = 0;
  for (let at = 0; at < width * height; at += 1) { const cell = Math.floor(Math.floor(at / width) / by) * wide + Math.floor(at % width / by); if (isBare(at)) { bare[cell]! += 1; all += 1; for (let c = 0; c < 3; c += 1) { cells[cell * 3 + c]! += data[at * 3 + c]!; usual[c]! += data[at * 3 + c]!; } } else if (isOpen(at)) open[cell] = 1; }
  for (let cell = 0; cell < bare.length; cell += 1) for (let c = 0; c < 3; c += 1) cells[cell * 3 + c] = bare[cell] ? cells[cell * 3 + c]! / bare[cell]! : usual[c]! / Math.max(1, all);
  const settle = (of: Float32Array, long: number, places: readonly number[], isAny: (at: number) => boolean, rounds: number, faster: number): void => {
    const beside = places.map((at) => [at % long ? at - 1 : -1, at % long < long - 1 ? at + 1 : -1, at - long, at + long].filter((to) => to >= 0 && to * 3 < of.length && isAny(to)));
    for (let round = 0; round < rounds; round += 1) places.forEach((at, n) => { const near = beside[n]!; if (near.length) for (let c = 0; c < 3; c += 1) { let sum = 0; for (const to of near) sum += of[to * 3 + c]!; of[at * 3 + c]! += faster * (sum / near.length - of[at * 3 + c]!); } });
  };
  settle(cells, wide, [...open.keys()].filter((cell) => open[cell] && !bare[cell]), (cell) => Boolean(bare[cell]! || open[cell]), 400, 1.85);
  const places: number[] = [];
  for (let at = 0; at < width * height; at += 1) if (isOpen(at)) {
    places.push(at);
    const u = Math.max(0, Math.min(wide - 1, (at % width + 0.5) / by - 0.5)), v = Math.max(0, Math.min(high - 1, (Math.floor(at / width) + 0.5) / by - 0.5)), l = Math.floor(u), t = Math.floor(v);
    let share = 0; const sum = [0, 0, 0];
    for (const [x, y, part] of [[l, t, (1 - u + l) * (1 - v + t)], [l + 1, t, (u - l) * (1 - v + t)], [l, t + 1, (1 - u + l) * (v - t)], [l + 1, t + 1, (u - l) * (v - t)]] as const) { const cell = y * wide + x; if (part > 0 && (bare[cell] || open[cell])) { share += part; for (let c = 0; c < 3; c += 1) sum[c]! += part * cells[cell * 3 + c]!; } }
    for (let c = 0; c < 3; c += 1) out[at * 3 + c] = share ? sum[c]! / share : usual[c]! / Math.max(1, all);
  }
  settle(out, width, places, (at) => isBare(at) || isOpen(at), by * 6, 1);
  return out;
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
  const some = places.filter((_, n) => n % Math.max(1, Math.ceil(places.length / PIECES)) === 0);
  const wild = some.map((place) => ({ place, by: unrest(data, width, place, long) })).sort((a, b) => a.by - b.by), from = Math.floor(wild.length * CALM[0]), calm = wild.slice(from, Math.max(from + 1, Math.ceil(wild.length * CALM[1]))).map(({ place }) => place);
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
