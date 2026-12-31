/**
 * Takes a thing off an even ground where its shadow runs into another thing, or into the shadow of one. Each shadow is told by whose it is: it
 * grows lighter all the way from its own thing. What belongs to the thing that goes gets the light of the ground back, up to the rim of what
 * stays; the other's shadow goes on under the place as softly as it ends beside it. What stays need not be named.
 */
import { cellIn, EDGE, grainFrom, lightOf, OFF, runThrough, smaller, UNEVEN, wider, type Small } from './clearCells';
import { cellsOf, type Stay } from './clearKept';
import { nearestSet } from './maskPixels';
import type { Box, Picture } from './pictures';
import { patches } from './things';

/** So much of the ground around it is looked at, in shares of its length and of the photo's. */
const ROOM = 0.6, MORE = 0.03;
/** An outline drawn by eye is off by so much of the photo's long side, a cut-out by its soft rim. */
const DRAWN = 0.018, CUT = 0.004;
/** Of a piece that lies in the marks so much goes with them; of one that stays no more. */
const GOES = 0.7, TORN = 0.1, /** In a box, where nothing says more, only so many cells beside it. */ CLOSE = 4;
/** A shadow leaves so much of the light, and of each color alike, within so much of 255. */
const SHADE = 0.25, ALIKE = 12;
/** Away from its thing a shadow grows no darker than by that share and so much of 255; it reaches so many times as far as the thing is thick. */
const CLIMB = 1.08, GRAIN = 1.5, REACH = 2.2;
/** Where two shadows meet it is so much lighter than at the thing that the second one belongs to. */
const MEETS = 0.75;
/** A shadow is as smooth as its ground; what is so many times as rough is a thing of the ground's color. And from a cell to one so many farther on even ground changes by no more of 255. */
const ROUGH = 2.2, STEPPED = 3.5, STEP = 4, LINE = 3.5, LONG = 5, STRAY = 0.024;
/** A cut-out takes no more cells of the ground along at its rim than that, and from one to the next that changes by less than so much of 255. */
const PEEL = 8, EVEN = 5;
/** A shadow covers no more than so many times what its thing does; less where a thing of the ground's color was not named, for that looks like one. */
const LARGE = 1.3, DRAWN_LARGE = 0.8;
/** The rest of another's shadow runs out in the place within such a share of how thick the thing is. */
const FADES = 0.4;
/** So many pixels of its rim are mixed. */
const RIM = 2;
/** So much of the rim of the place has to be bare ground. */
const BARE = 0.3;
/** Even ground strays from its smooth light by no more than so many times what it changes from spot to spot: cloth and marble stray farther. */
const STRAYS = 1.5;
/** What nobody named and what touches so much of the rim is the ground's other half, a floor or a sill. */
const TOUCHES = 0.12;
/** A shadow is over before it has to end: no more cells at its end are still dark than so many times the root of all it has. */
const ENDS = 0.4;
/** What nobody named is a thing where its rim is an edge: over so many cells the color changes there by more than what tells a thing from its ground. What only runs out is a glow on the ground. */
const OVER = 4;
/** A shadow may lie at the foot of a thing only. Then the ground at one distance from it is dark at one end and bright at the other, by more than so much of 255, and only what so large a share of it shows is there all along. */
const ONE_SIDED = 50, ALL_ALONG = 0.25, /** Fewer cells than that at one distance say nothing of it. */ FEW = 20;
/** Colors nearer than that, of 255, are not told apart in one pixel. */
const APART = 24;

/** A box, by its four corners. */
const isCorners = (one: Stay): boolean => !('data' in one) && one.length === 8 && new Set(one).size <= 4 && one[0] === one[6] && one[1] === one[3];
/** 1 for each cell that goes, 2 for each of another thing. */
interface Sorted { readonly goes: Uint8Array; readonly others: Uint8Array }
/** `kept`: 1 what surely stays; `boxed`: 1 in a box drawn round something that stays, which holds ground, too. */
function sorted(offs: Float32Array, isShade: (at: number) => boolean, marked: Uint8Array, kept: Uint8Array, boxed: Uint8Array, { height, width }: Small, slack: number, limit: number, isBox: boolean): Sorted | null {
  const hard = Uint8Array.from(offs, (off, at) => Number(!kept[at] && off > Math.max(UNEVEN, limit) && !isShade(at))), { map, sizes } = patches(hard, width, height, true), inside = new Uint32Array(sizes.length), near = wider(marked, width, height, slack), goes = new Uint8Array(marked.length), others = kept.slice();
  map.forEach((label, at) => { if (label && near[at]) inside[label]! += 1; });
  let going = 0, torn = 0;
  for (let at = 0; at < map.length; at += 1) if (map[at]) { const is = inside[map[at]!]! >= GOES * sizes[map[at]!]!; if (is) goes[at] = 1; else others[at] = 1; if (marked[at] && !boxed[at]) { if (is) going += 1; else torn += 1; } }
  // Where most of what stands in the marks hangs together with something outside of them, nobody can say here what goes.
  if (torn > going * TORN) return null;
  // What hangs between the two is shared out by which of them is nearer: the dark rim of the thing that goes, the edge of the one that stays.
  const surely = Uint8Array.from(map, (label, at) => Number(kept[at] || (label > 0 && !goes[at] && !near[at]))), own = marked.map((is, at) => Number(is && !boxed[at] && (goes[at] || !map[at])));
  if (surely.includes(1) && (goes.includes(1) || own.includes(1))) { const from = nearestSet(isBox && goes.includes(1) ? goes : own, { width, height }), to = nearestSet(surely, { width, height }); for (let at = 0; at < map.length; at += 1) if (map[at] && !goes[at] && near[at] && from.far(at) < to.far(at) && (!isBox || from.far(at) <= CLOSE * CLOSE)) { goes[at] = 1; others[at] = 0; } }
  marked.forEach((is, at) => { if (is && !others[at]) goes[at] = 1; });
  return goes.includes(1) ? { goes, others } : null;
}

/** What stays without the shaded ground that was cut out along with it: from its rim inward, as long as the ground goes on there without a step. */
function peeled({ data, height, width }: Small, { goes, others }: Sorted, kept: Uint8Array, isShade: (at: number) => boolean, isDark: (at: number) => boolean): Uint8Array {
  const out = others.slice(), isNear = (a: number, b: number): boolean => [0, 1, 2].every((c) => Math.abs(data[a * 3 + c]! - data[b * 3 + c]!) < EVEN);
  for (let round = 0; round < PEEL; round += 1) {
    const off: number[] = [];
    for (let at = 0; at < out.length; at += 1) if (out[at] && kept[at] && isShade(at) && isDark(at)) { const x = at % width; if ([x ? at - 1 : at, x < width - 1 ? at + 1 : at, at >= width ? at - width : at, at + width < width * height ? at + width : at].some((to) => !out[to] && !goes[to] && isShade(to) && isNear(at, to))) off.push(at); }
    if (!off.length) break;
    for (const at of off) out[at] = 0;
  }
  return out;
}

/** Whose shadow each cell lies in: 1 that of what goes, 2 that of something else. The darkest are told first, each by a neighbor that is told already and darker. */
function shadowsOf(dark: Float32Array, { goes, others }: Sorted, { height, width }: Small, least: number, reach: number): Uint8Array {
  const whose = new Uint8Array(dark.length), top = new Float32Array(dark.length), steps = 1024, most = dark.reduce((top, one) => Math.max(top, one), least + 1), rows: number[][] = Array.from({ length: steps }, () => []), far = nearestSet(goes, { width, height });
  const beside = (at: number): number[] => { const x = at % width; return [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width].filter((to) => to >= 0 && to < dark.length); };
  const push = (from: number, by: number, dim: number): void => {
    for (const to of beside(from)) {
      if (goes[to] || others[to] || whose[to] || dark[to]! <= least || dark[to]! > dim * CLIMB + GRAIN || (by === 1 && far.far(to) > reach * reach)) continue;
      rows[Math.min(steps - 1, Math.floor(dark[to]! / most * steps))]!.push(to * 2 + by - 1); }
  };
  for (let at = 0; at < dark.length; at += 1) if (goes[at]) push(at, 1, Infinity); else if (others[at]) push(at, 2, Infinity);
  for (let row = steps - 1; row >= 0;) {
    const next = rows[row]!.pop();
    if (next === undefined) { row -= 1; continue; }
    const at = next >> 1, by = (next & 1) + 1;
    if (whose[at]) continue;
    whose[at] = by;
    top[at] = beside(at).reduce((most, to) => (whose[to] === by && to !== at ? Math.max(most, top[to]!) : most), dark[at]!);
    push(at, by, dark[at]!);
    // A little darker than the cell before it: that row is looked at once more.
    row = Math.min(steps - 1, row + Math.ceil((CLIMB - 1) * row + GRAIN / most * steps) + 1);
  }
  // A shadow of its own is darkest at its own thing. What is hardly darker there than where the two meet is the end of the one that goes.
  const met = [...whose.keys()].filter((at) => whose[at] === 1 && beside(at).some((to) => whose[to] === 2)).map((at) => [at, dark[at]!] as const);
  for (const [from, dim] of met) for (const to of beside(from)) if (whose[to] === 2 && top[to]! * MEETS <= dim && far.far(to) <= reach * reach) { whose[to] = 1; met.push([to, dim]); }
  return whose;
}

/** Left and right, or top and bottom. */
const endsOf = (one: Stay, way: 0 | 1): readonly number[] => { if (!('data' in one)) return one.filter((_, n) => n % 2 === way); const from = way ? one.top : one.left; return [from, from + (way ? one.height : one.width)]; };
/** What is looked at, and in cells of how many pixels; null where that is too little. */
function placeOf(photo: Picture, marks: readonly Stay[]): { readonly place: Box; readonly by: number; readonly long: number } | null {
  const xs = marks.flatMap((one) => endsOf(one, 0)), ys = marks.flatMap((one) => endsOf(one, 1)), [l, t, r, b] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], long = Math.max(photo.width, photo.height), more = Math.max(r - l, b - t) * ROOM + long * MORE;
  const place: Box = { left: Math.max(0, Math.round(l - more)), top: Math.max(0, Math.round(t - more)), right: Math.min(photo.width, Math.round(r + more)), bottom: Math.min(photo.height, Math.round(b + more)) }, by = Math.max(1, Math.ceil(Math.max(place.right - place.left, place.bottom - place.top) / EDGE));
  if (place.right - place.left < 24 * by || place.bottom - place.top < 24 * by) return null;
  return { place, by, long };
}
/** So far past what counts as even a ground may lie before its marks are cut exactly: a finer rim moves the light by less. */
const NEARLY = 1.5;
/** Whether this way is worth a look at all. `goes` and `stays`: masks of the photo; a rough or shiny ground is told by them without cutting along every fiber, and that is most of a second. */
export function mayBeEven(photo: Picture, goes: ArrayLike<number>, stays: ArrayLike<number> | null): boolean {
  const { width } = photo, covered = (cover: ArrayLike<number>): Picture | null => {
    let l = width, t = Infinity, r = 0, b = 0;
    for (let p = 0; p < cover.length; p += 1) if (cover[p]) { const x = p % width, y = (p - x) / width; if (x < l) l = x; if (x >= r) r = x + 1; if (y < t) t = y; b = y + 1; }
    if (!r) return null;
    const data = new Uint8ClampedArray((r - l) * (b - t) * 4);
    for (let y = t, at = 3; y < b; y += 1) for (let x = l; x < r; x += 1, at += 4) data[at] = cover[y * width + x]!;
    return { width: r - l, height: b - t, left: l, top: t, data };
  };
  const mark = covered(goes), held = stays && covered(stays), marks = mark ? [mark] : [], placed = mark && placeOf(photo, marks);
  if (!placed) return false;
  const { by, long, place } = placed, small = smaller(photo, place, by), kept = held ? cellsOf([held], photo, place, by) : null, near = wider(cellsOf(marks, photo, place, by), small.width, small.height, Math.max(2, Math.ceil(long * CUT / by)));
  try { return lightOf(small, (x, y) => !near[y * small.width + x] && !kept?.[y * small.width + x]).usual * 4 <= UNEVEN * NEARLY; } catch { return true; }
}
/** `marks`: outlines, boxes as their four corners, or cut pictures. Null where the ground is not even, or too little of it is bare; and, but for `isAny`, where nothing else is near. */
export function clearBeside(photo: Picture, marks: readonly Stay[], stays: readonly Stay[], isAny = false): Picture | null {
  const placed = placeOf(photo, marks);
  if (!placed) return null;
  const { by, long, place } = placed;
  const small = smaller(photo, place, by), { data, height, width } = small, size = width * height, kept = cellsOf(stays.filter((one) => !isCorners(one)), photo, place, by), boxed = cellsOf(stays.filter(isCorners), photo, place, by), marked = cellsOf(marks, photo, place, by), slack = Math.max(2, Math.ceil(long * (marks.every((one) => 'data' in one) ? CUT : DRAWN / 2) / by)), near = wider(marked, width, height, slack);
  let light: ReturnType<typeof lightOf>;
  try { light = lightOf(small, (x, y) => !near[y * width + x] && !kept[y * width + x] && !boxed[y * width + x]); } catch { return null; }
  const limit = Math.max(OFF, light.usual * 4);
  if (limit > UNEVEN) return null;
  const usual = light.all(), dark = new Float32Array(size), offs = new Float32Array(size), shade = new Uint8Array(size);
  for (let at = 0, n = 0; at < size; at += 1, n += 3) {
    const r = data[n]!, g = data[n + 1]!, b = data[n + 2]!, ur = usual[n]!, ug = usual[n + 1]!, ub = usual[n + 2]!, lr = r / Math.max(1, ur), lg = g / Math.max(1, ug), lb = b / Math.max(1, ub), share = (lr + lg + lb) / 3;
    dark[at] = (ur + ug + ub - r - g - b) / 3;
    offs[at] = Math.max(Math.abs(r - ur), Math.abs(g - ug), Math.abs(b - ub));
    if (share >= SHADE && share <= 1.01 && Math.abs(lr - share) * ur <= ALIKE && Math.abs(lg - share) * ug <= ALIKE && Math.abs(lb - share) * ub <= ALIKE) shade[at] = 1;
  }
  const isShade = (at: number): boolean => shade[at] === 1;
  const all = sorted(offs, isShade, marked, kept, boxed, small, slack, limit, marks.every(isCorners));
  if (!all) return null;
  const { goes } = all, others = peeled(small, all, kept, isShade, (at) => dark[at]! > light.usual), held = wider(others, width, height, 1), thing = wider(goes, width, height, 2).map((is, at) => Number(is && !held[at])), open = Uint8Array.from(thing, (_, at) => Number(!goes[at])), least = Math.max(1, light.usual), inner = nearestSet(open, { width, height });
  let thick = 0;
  for (let at = 0; at < size; at += 1) if (goes[at]) thick = Math.max(thick, Math.sqrt(inner.far(at)));
  const reach = thick * REACH + 6, soft = Float32Array.from(dark, (one, at) => { const x = at % width; let sum = one, many = 1; for (const to of [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) if (to >= 0 && to < size && !goes[to] && !others[to]) { sum += dark[to]!; many += 1; } return sum / many; }), whose = shadowsOf(soft, { goes, others }, small, least, reach);
  // A dark spot in the shadow of what goes, that hangs on nothing else, is of that shadow.
  const loose = patches(Uint8Array.from(soft, (one, at) => Number(one > least && !whose[at] && !goes[at] && !others[at] && !boxed[at])), width, height, true), beside = new Set<number>(), tied = new Set<number>();
  for (let at = 0; at < size; at += 1) { const label = loose.map[at]!; if (label) for (const to of [at % width ? at - 1 : at, at % width < width - 1 ? at + 1 : at, at >= width ? at - width : at, at + width < size ? at + width : at]) { if (whose[to] === 1 || goes[to]) beside.add(label); if (whose[to] === 2 || others[to]) tied.add(label); } }
  loose.map.forEach((label, at) => { if (label && beside.has(label) && !tied.has(label) && inner.far(at) <= reach * reach) whose[at] = 1; });
  const zone = Uint8Array.from(thing, (is, at) => Number((is || goes[at] || whose[at] === 1) && !others[at])), round = wider(zone, width, height, 1);
  let rim = 0, bare = 0, touched = false;
  for (let at = 0; at < size; at += 1) if (round[at] && !zone[at] && !others[at]) { rim += 1; if (offs[at]! <= limit) bare += 1; } else if (round[at] && !zone[at]) rim += 1;
  // Only where what stays stands in that shadow, or right beside it, is this the way.
  for (let at = 0; at < size && !touched; at += 1) touched = round[at] === 1 && (others[at] === 1 || whose[at] === 2);
  if (!(touched || isAny) || bare < 12 || bare < rim * BARE) return null;

  const strays = [...offs].filter((off, at) => off <= limit && !round[at] && !held[at]).sort((a, b) => a - b);
  if ((strays[strays.length >> 1] ?? 0) > STRAYS * light.usual || isGroundToo(goes, (at) => others[at] === 1 && !kept[at] && !boxed[at], small) || !isOver(whose, soft, small, limit / 2, (at) => inner.far(at) > reach * reach && !goes[at] && !others[at])) return null;
  const isExact = kept.includes(1) && marks.every((one) => 'data' in one);
  if (whose.reduce((sum, one) => sum + Number(one === 1), 0) > (isExact ? LARGE : DRAWN_LARGE) * thing.reduce((sum, one) => sum + one, 0) || !isSmooth(small, dark, whose, thing, (at) => !round[at] && !others[at] && !held[at] && offs[at]! <= limit) || hasLine(small, wider(zone, width, height, STEP * 2), (at) => !zone[at] && !held[at] && offs[at]! <= limit && whose[at] !== 2)) return null;

  // A glow hangs on its thing, and no line can be drawn between the two.
  if (isGlow(small, { goes: zone, others }, kept)) return null;

  // The light as it will be: what the ground beside the zone has over the smooth light, run through it. What stays tells nothing.
  const rest = Float32Array.from(data, (one, n) => one - usual[n]!), isFoot = (at: number): boolean => !zone[at] && !held[at] && offs[at]! > limit, isGround = (at: number): boolean => !zone[at] && !held[at] && !isFoot(at), even = runThrough({ ...small, data: rest }, isGround, (at) => !isGround(at));
  // The other's shadow goes on along its rim, as dark at each way from it as it is near by, and what is over of it beside the place runs out in there.
  const isBeside = (at: number): boolean => !zone[at] && !held[at], over = (at: number, c: number): number => (isFoot(at) ? rest[at * 3 + c]! - even[at * 3 + c]! : 0), foot = footOf(small, others, isBeside, over, goes, thick), under = runThrough({ ...small, data: Float32Array.from(rest, (_, n) => { const at = Math.floor(n / 3); return isBeside(at) ? over(at, n % 3) - foot[n]! : 0; }) }, isBeside, (at) => zone[at] === 1 || held[at] === 1, Math.max(3, thick * FADES)), will = even.map((one, n) => one + (zone[Math.floor(n / 3)] || held[Math.floor(n / 3)] ? Math.min(0, under[n]! + foot[n]!) : under[n]! + foot[n]!));
  // And as it was: read right up to the rim of what stays, and run on under it.
  const was = runThrough({ ...small, data: rest }, (at) => !held[at] && !goes[at], (at) => held[at] === 1);
  return laid(photo, place, small, { goes: Uint8Array.from(goes, (is, at) => Number((is || thing[at]) && !others[at])), others, zone, usual, will, was, isBare: isGround });
}

/** What the shadow of what stays takes away at each cell, told by how far that lies from it: the mean of the cells as far from it, those near the place first. */
function footOf({ height, width }: Small, others: Uint8Array, isBeside: (at: number) => boolean, over: (at: number, c: number) => number, goes: Uint8Array, thick: number): Float32Array {
  const out = new Float32Array(others.length * 3);
  if (!others.includes(1)) return out;
  const to = nearestSet(others, { width, height }), from = nearestSet(goes, { width, height }), many = Math.ceil(thick * 2) + 2, sums = new Float64Array(many * 3), weights = new Float64Array(many), row = (at: number): number => Math.floor(Math.sqrt(to.far(at))), rows: number[][] = Array.from({ length: many }, () => []);
  for (let at = 0; at < others.length; at += 1) { const n = row(at); if (n < many && isBeside(at)) rows[n]!.push(at); }
  const light = (at: number): number => over(at, 0) + over(at, 1) + over(at, 2);
  const lights = rows.map((all) => Float32Array.from(all, light).sort()), shareOf = (all: Float32Array, share: number): number => all[Math.floor(all.length * share)]!, isOneSided = lights.some((all) => all.length >= FEW && shareOf(all, 0.8) - shareOf(all, 0.2) > ONE_SIDED * 3);
  rows.forEach((all, n) => { for (const at of all) { if (isOneSided && light(at) < shareOf(lights[n]!, 1 - ALL_ALONG)) continue; const by = 1 / (1 + from.far(at) / (thick * thick / 4)) ** 2; weights[n]! += by; for (let c = 0; c < 3; c += 1) sums[n * 3 + c]! += by * over(at, c); } });
  // Right at the rim nothing is read: there it is as dark as beside it.
  for (let n = many - 2; n >= 0; n -= 1) if (weights[n]! < 1e-3) { weights[n] = weights[n + 1]!; for (let c = 0; c < 3; c += 1) sums[n * 3 + c] = sums[n * 3 + 3 + c]!; }
  for (let at = 0; at < others.length; at += 1) { const n = row(at); if (n < many && weights[n]! > 0) for (let c = 0; c < 3; c += 1) out[at * 3 + c] = sums[n * 3 + c]! / weights[n]!; }
  return out;
}
/** The cells right beside one, below 0 past the end. */
const nextTo = (at: number, { height, width }: Small): number[] => { const x = at % width; return [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width < width * height ? at + width : -1]; };
/** Whether something else, not named, lies along so much of the rim that it goes on under the thing. */
function isGroundToo(goes: Uint8Array, isOther: (at: number) => boolean, { height, width }: Small): boolean {
  let rim = 0, met = 0;
  wider(goes, width, height, 2).forEach((is, at) => { if (is && !goes[at]) { rim += 1; if (isOther(at)) met += 1; } });
  return met > rim * TOUCHES;
}
/** Whether the shadow of what goes fades out by itself, and not where it was cut off, too far out or at the end of what is looked at: then it is no shadow. */
function isOver(whose: Uint8Array, dark: Float32Array, small: Small, least: number, isPast: (at: number) => boolean): boolean {
  let all = 0, cut = 0;
  whose.forEach((is, at) => { if (is !== 1) return; all += 1; if (dark[at]! > least && nextTo(at, small).some((to) => to < 0 || (!whose[to] && isPast(to) && dark[to]! > least))) cut += 1; });
  return cut <= ENDS * Math.sqrt(all);
}
/** Whether what is held to be shadow is no rougher than the ground. */
function isSmooth({ height, width }: Small, dark: Float32Array, whose: Uint8Array, thing: Uint8Array, isBare: (at: number) => boolean): boolean {
  const own: number[] = [], usual: number[] = [], off = wider(thing, width, height, 2);
  for (let y = 1; y < height - 1; y += 1) for (let at = y * width + 1; at < y * width + width - 1; at += 1) {
    const is = whose[at] === 1 && !off[at] ? own : isBare(at) ? usual : null;
    if (is && [at - 1, at + 1, at - width, at + width].every((to) => (is === own ? whose[to] === 1 : isBare(to)))) is.push(Math.abs(4 * dark[at]! - dark[at - 1]! - dark[at + 1]! - dark[at - width]! - dark[at + width]!));
  }
  const most = (all: number[]): number => all.sort((a, b) => a - b)[Math.floor(all.length * 0.8)] ?? 0;
  return own.length < 60 || most(own) <= ROUGH * most(usual) + STEPPED;
}
/** Whether what stands there and was not named runs out into the ground without an edge. */
function isGlow({ data, height, width }: Small, { goes, others }: Sorted, kept: Uint8Array): boolean {
  const steps: number[] = [], isOpen = (at: number): boolean => !others[at] && !goes[at];
  for (let y = OVER; y < height - OVER; y += 1) for (let at = y * width + OVER; at < y * width + width - OVER; at += 1) if (others[at] && !kept[at]) for (const way of [1, -1, width, -width]) {
    const far = at + way * OVER;
    if (isOpen(at + way) && isOpen(far)) steps.push(Math.max(...[0, 1, 2].map((c) => Math.abs(data[at * 3 + c]! - data[far * 3 + c]!))));
  }
  return steps.length > 0 && steps.sort((a, b) => a - b)[steps.length >> 1]! < OFF;
}
/** Whether a line, boards or strong threads run up to the place: that is no work for one smooth light. */
function hasLine({ data, height, width }: Small, round: Uint8Array, isBare: (at: number) => boolean): boolean {
  // Across the step the light is read along so many cells: grain is lost in that, a line is not.
  const sums = [1, width].map((stride) => { const out = new Float32Array(data.length); for (let y = LONG; y < height - LONG; y += 1) for (let at = y * width + LONG; at < y * width + width - LONG; at += 1) for (let c = 0; c < 3; c += 1) { let sum = 0; for (let n = -LONG; n <= LONG; n += 1) sum += data[(at + n * stride) * 3 + c]!; out[at * 3 + c] = sum / (LONG * 2 + 1); } return out; }), far = STEP + LONG;
  let all = 0, steps = 0;
  for (let y = far; y < height - far; y += 1) for (let at = y * width + far; at < y * width + width - far; at += 1) if (round[at] && isBare(at)) sums.forEach((of, way) => {
    const to = at + (way ? STEP : STEP * width), side = way ? width : 1;
    if (!isBare(to) || ![-LONG, LONG].every((n) => isBare(at + n * side) && isBare(to + n * side))) return;
    all += 1;
    if ([0, 1, 2].some((c) => Math.abs(of[at * 3 + c]! - of[to * 3 + c]!) > LINE)) steps += 1;
  });
  return steps > all * STRAY;
}

interface Lights { readonly goes: Uint8Array; readonly others: Uint8Array; readonly zone: Uint8Array; readonly usual: Float32Array; readonly will: Float32Array; readonly was: Float32Array; readonly isBare: (at: number) => boolean }
function laid(photo: Picture, place: Box, small: Small, { goes, isBare, others, usual, was, will, zone }: Lights): Picture {
  const { by, data: means, height, width } = small, { data } = photo, out = data.slice(), wide = place.right - place.left, touched = wider(zone, width, height, 2), deep = Uint8Array.from(others, (is, at) => { const x = at % width; return Number(is && [x ? at - 1 : at, x < width - 1 ? at + 1 : at, at >= width ? at - width : at, at + width < others.length ? at + width : at].every((to) => others[to])); }), hasOther = deep.includes(1), inside = hasOther ? nearestSet(deep, { width, height }) : null;
  const grain = grainFrom(photo, place, by, (x, y) => isBare(Math.min(height - 1, Math.floor(y / by)) * width + Math.min(width - 1, Math.floor(x / by)))), cellOf = cellIn(photo, place, small);
  const mixed = (of: ArrayLike<number>, stride: number, offset: number, u: number, v: number): number => {
    const i = Math.min(width - 1, Math.max(0, Math.floor(u))), j = Math.min(height - 1, Math.max(0, Math.floor(v))), i2 = Math.min(width - 1, i + 1), j2 = Math.min(height - 1, j + 1), a = Math.min(1, Math.max(0, u - i)), b = Math.min(1, Math.max(0, v - j)), get = (x: number, y: number): number => of[(y * width + x) * stride + offset]!;
    return (get(i, j) * (1 - a) + get(i2, j) * a) * (1 - b) + (get(i, j2) * (1 - a) + get(i2, j2) * a) * b;
  };
  // Right beside what goes the rim of what stays holds some of its color: there it gets that of its own from a little farther in.
  const mixedIn = Math.max(1, Math.ceil(RIM / by)), close = nearestSet(goes, { width, height }), clean = Uint8Array.from(others, (is, at) => Number(is && close.far(at) > (mixedIn + 1) ** 2)), own = clean.includes(1) ? nearestSet(clean, { width, height }) : null;
  for (let y = place.top; y < place.bottom; y += 1) for (let x = place.left; x < place.right; x += 1) {
    const p = y * photo.width + x, cell = cellOf(p);
    if (own && cell >= 0 && others[cell] && !clean[cell] && own.far(cell) <= (mixedIn + 2) ** 2 * 2) { const from = (p + (own.dy[cell]! * photo.width + own.dx[cell]!) * by) * 4; if (from >= 0 && from < data.length) for (let c = 0; c < 3; c += 1) out[p * 4 + c] = data[from + c]!; continue; }
    if (cell < 0 || !touched[cell]) continue;
    const u = (x - place.left + 0.5) / by - 0.5, v = (y - place.top + 0.5) / by - 0.5, share = mixed(goes, 1, 0, u, v), q = ((y - place.top) * wide + x - place.left) * 3, to = p * 4, now = [0, 0, 0], had = [0, 0, 0];
    for (let c = 0; c < 3; c += 1) { const even = mixed(usual, 3, c, u, v); now[c] = even + mixed(will, 3, c, u, v); had[c] = even + mixed(was, 3, c, u, v); }
    // At the rim of what stays a pixel is part ground: only that part gets the new light.
    let its = others[cell] ? 1 : 0;
    if (inside && !deep[cell]) {
      const from = (cell + inside.dy[cell]! * width + inside.dx[cell]!) * 3, way = [0, 1, 2].map((c) => means[from + c]! - had[c]!), far = way.reduce((sum, one) => sum + one * one, 0);
      if (inside.far(cell) <= 9 && far > APART * APART) its = Math.min(1, Math.max(0, way.reduce((sum, one, c) => sum + one * (data[to + c]! - had[c]!), 0) / far));
    }
    for (let c = 0; c < 3; c += 1) {
      const lit = data[to + c]! + (1 - its) * (now[c]! - had[c]!), filled = now[c]! + grain[q + c]!;
      out[to + c] = others[cell] ? lit : filled * share + lit * (1 - share);
    }
  }
  return { ...photo, data: out };
}
