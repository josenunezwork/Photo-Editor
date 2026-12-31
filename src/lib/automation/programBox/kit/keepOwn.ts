/**
 * What stays on a thing ends where its own color ends. An outline by eye runs some pixels over, a found one takes a sliver of the thing along,
 * and in the new color each of these is a rim of the old one. So inside and just outside of it every pixel goes to the side whose colors it
 * has, and its neighbors have a say; what lies well inside stays as it was named.
 */
import type { Box, Picture } from './pictures';
import { acrossNoEdge } from './acrossNoEdge';
import { evened } from './maskEven';
import { hueOf, LIGHT, offHue, toneOf, type Hue, type Tone } from './hues';
import { HALF } from './maskPixels';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

/** It is worked out on a copy of this size; and the band in which the border may move is this share of how thick the part is, on that copy. */
const COPY = 520, BAND = 0.3, ROUGH_BAND = 0.62, LEAST_BAND = 2, MOST_BAND = 16;
/** Kinds of color on each side, and rounds. */
const KINDS = 5, TURNS = 8, ROUNDS = 14;
/** How much the neighbors weigh, and how fast that falls over an edge. */
const NEIGHBORS = 1.7, EDGE = 700;
/** Less apart than this the two sides have the same colors, and nothing is moved. */
const APART = 0.05, /** Nor where both have one hue, as a cream wick on a cream candle: only light tells them apart there, and that falls as it likes. */ APART_IN_HUE = 0.035, SAME = 0.035;

export const far = (one: Tone, other: Tone): number => (one[0] - other[0]) ** 2 + (one[1] - other[1]) ** 2 + (one[2] - other[2]) ** 2;
/** The colors of one side. */
export function kindsOf(tones: readonly Tone[], from: readonly number[]): Tone[] {
  if (!from.length) return [];
  const some = from.filter((_, n) => n % Math.max(1, Math.floor(from.length / 2500)) === 0).map((p) => tones[p]!), kinds: Tone[] = [some[some.length >> 1]!];
  while (kinds.length < KINDS) { let best = some[0]!, most = -1; for (let n = 0; n < some.length; n += 3) { const away = Math.min(...kinds.map((one) => far(one, some[n]!))); if (away > most) { most = away; best = some[n]!; } } if (most < 1e-4) break; kinds.push(best); }
  for (let turn = 0; turn < TURNS; turn += 1) {
    const sums = kinds.map(() => [0, 0, 0, 0]);
    for (const one of some) { let at = 0; for (let k = 1; k < kinds.length; k += 1) if (far(one, kinds[k]!) < far(one, kinds[at]!)) at = k; const sum = sums[at]!; sum[0]! += one[0]; sum[1]! += one[1]; sum[2]! += one[2]; sum[3]! += 1; }
    // A kind with next to nothing in it is a speck, and would speak for whatever looks like it.
    sums.forEach((sum, k) => { if (sum[3]!) kinds[k] = [sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!]; });
    if (turn === TURNS - 1) return kinds.filter((_, k) => sums[k]![3]! > some.length * 0.02);
  }
  return kinds;
}

/** Named colors nearer to the thing's own hue than this are the same stuff to the eye; from the second on they are clearly another. */
const ONE_HUE = 0.012, CLEAR_HUE = 0.04, NIGHT = 0.4, /** A piece has to be so much nearer to a named hue than to the thing's own. */ SPOT = 0.6, /** Along its border it is settled pixel by pixel, so far to both sides, by the middle of so many around each. */ RIM = 6, AROUND = 2, /** So far off may a color be that somebody named by eye. */ MOST_OFF = 0.035;
/**
 * What stays, named by its colors alone (`[r, g, b]`), where these are too near the thing's for a border in one pixel: a beige cloth on a green
 * sofa, the wood in front of it. Its own is what lies within half the way from its hue to the nearest of these, in light and in shade, and all else stays; then keepOwn settles the border. Null when no hue tells them apart; `isSure`: when it does not do so clearly.
 */
/** The hue around a place of the thing, over five by five pixels: a weave has a thread of every hue in it. */
function hueAround({ data, width: wide }: Picture, thing: Uint8Array, box: Box): (p: number) => Hue {
  const width = box.right - box.left, height = box.bottom - box.top, line = width + 1, sums = [0, 1, 2, 3].map(() => new Float64Array(line * (height + 1)));
  for (let y = 0; y < height; y += 1) { const row = [0, 0, 0, 0]; for (let x = 0; x < width; x += 1) { const q = (y + box.top) * wide + x + box.left; if (thing[q]! >= HALF) { row[3]! += 1; for (let c = 0; c < 3; c += 1) row[c]! += data[q * 4 + c]!; } for (let c = 0; c < 4; c += 1) sums[c]![(y + 1) * line + x + 1] = sums[c]![y * line + x + 1]! + row[c]!; } }
  return (p) => {
    const x = p % width, y = (p - x) / width, x0 = Math.max(0, x - 2), x1 = Math.min(width, x + 3), y0 = Math.max(0, y - 2) * line, y1 = Math.min(height, y + 3) * line, [r, g, b, many] = sums.map((sum) => sum[y1 + x1]! - sum[y0 + x1]! - sum[y1 + x0]! + sum[y0 + x0]!) as [number, number, number, number];
    return hueOf(toneOf(Math.round(r / Math.max(1, many)), Math.round(g / Math.max(1, many)), Math.round(b / Math.max(1, many))));
  };
}
/** Of the box around the thing. */
const SPECK = 0.0008;
/** Where the hue is nearly as far from the one as from the other, the edges in the photo say it (acrossNoEdge.ts): a light cloth beside a green one is greenish, and still ends at its fold. `lean`: how much nearer a hue is to what stays; `sunlit`: known as the thing already. */
function unsureByEdge(photo: Picture, thing: Uint8Array, made: Uint8Array, box: Box, lean: (hue: Hue) => number, unsure: number, around: (p: number) => Hue, sunlit: Uint8Array): void {
  const width = box.right - box.left, height = box.bottom - box.top, at = (p: number): number => (Math.floor(p / width) + box.top) * photo.width + (p % width) + box.left;
  // A speck neither spreads nor goes here: it says too little about a stuff.
  const { components, labels } = labelComponents(Uint8Array.from({ length: width * height }, (_, p) => Number(made[at(p)]! >= HALF)), width, height, 8), specks = new Set(components.flatMap((one) => (one.pixels < SPECK * width * height ? [one.id] : [])));
  const sides = Uint8Array.from({ length: width * height }, (_, p) => { if (thing[at(p)]! < HALF || specks.has(labels[p]!)) return 0; if (sunlit[p]) return 2; const by = lean(around(p)), stays = made[at(p)]! >= HALF; return by > unsure && stays ? 1 : by < -unsure && !stays ? 2 : 3; });
  acrossNoEdge(photo, box, sides).forEach((side, p) => { if (sides[p] !== 3) return; const q = at(p), stays = made[q]! >= HALF; if (side === 1 && !stays) made[q] = 255; else if (side === 2 && stays) made[q] = 0; });
}

/** For each piece the share of its border inside the thing along which the photo changes, too: in light or in hue, whichever says more. Other stuff has one, a blanket in the shade by its hue, a brass zip by its light. Sun or the glow of a table on the thing itself fades out. */
const ACROSS = 4, CHANGES = 30, BORDERED = 0.65;
/** And the share of it that is a jump: there the photo changes more than farther off to either side. An arm in the sun fades to the paleness of the wall, which is a ramp. Asked only of a piece whose hue is hardly off the thing's own: less than so many times half the way to the nearest that was named. */
const JUMPS = 0.5, HARDLY = 2, STILL = 0.008;
function bordersOf({ data, height: tall, width: wide }: Picture, thing: Uint8Array, labels: ArrayLike<number>, many: number, first: number, half: number, { height, left, top, width }: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }): { readonly border: number; readonly jumps: number }[] {
  const all = new Float64Array(many), light = new Float64Array(many), hue = new Float64Array(many), jumps = new Float64Array(many), apart = (one: Tone, other: Tone): number => Math.sqrt(far(one, other));
  const mean = (x: number, y: number): [number, number, number] => { const sum: [number, number, number] = [0, 0, 0]; for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) { const q = (Math.min(tall - 1, Math.max(0, y + v)) * wide + Math.min(wide - 1, Math.max(0, x + u))) * 4; for (let c = 0; c < 3; c += 1) sum[c]! += data[q + c]!; } return sum.map((one) => Math.round(one / 9)) as [number, number, number]; };
  for (let p = 0; p < labels.length; p += 1) {
    const x = p % width, y = (p - x) / width, fx = x + left, fy = y + top, at = labels[p]! - first;
    if (!labels[p]) continue;
    const side = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).find(([u, v]) => x + u >= 0 && x + u < width && y + v >= 0 && y + v < height && !labels[p + u + v * width] && thing[(fy + v) * wide + fx + u]! >= HALF);
    if (!side) continue;
    const [out, own] = [ACROSS, -ACROSS].map((by) => mean(fx + side[0] * by, fy + side[1] * by)) as [[number, number, number], [number, number, number]];
    all[at]! += 1;
    if (Math.abs(out[0] - own[0]) + Math.abs(out[1] - own[1]) + Math.abs(out[2] - own[2]) > CHANGES) light[at]! += 1;
    const from = toneOf(...out), to = toneOf(...own), [beyond, within] = [ACROSS, -ACROSS].map((by) => toneOf(...mean(fx + side[0] * by * 3, fy + side[1] * by * 3))) as [Tone, Tone], isWide = labels[Math.min(labels.length - 1, Math.max(0, p - (side[0] + side[1] * width) * ACROSS * 3))] === labels[p];
    if (offHue(hueOf(from), hueOf(to)) > half) hue[at]! += 1;
    if (apart(from, to) > Math.max(STILL, apart(from, beyond), isWide ? apart(to, within) : 0)) jumps[at]! += 1;
  }
  return Array.from(all, (one, n) => (one ? { border: Math.max(light[n]!, hue[n]!) / one, jumps: jumps[n]! / one } : { border: 1, jumps: 1 }));
}
/** Wood throws its glow on the cloth beside it, which then has the hue of wood. But it has the light and the hue, both, of the cloth next to it: what stays gives back, near its border, whatever looks like the thing just beside, and more so than like what stays there. */
const GLOW = 16, BESIDE = 14, ONE_STUFF = 0.022, ONE_LIGHT = 0.12;
function withGlow({ data, width: wide }: Picture, thing: Uint8Array, made: Uint8Array, box: Box): void {
  const width = box.right - box.left, height = box.bottom - box.top, line = width + 1, at = (p: number): number => (Math.floor(p / width) + box.top) * wide + (p % width) + box.left;
  const held = Uint8Array.from({ length: width * height }, (_, p) => Number(made[at(p)]! >= HALF)), isOwn = (p: number): boolean => !held[p] && thing[at(p)]! >= HALF, toHeld = stepsTo((p) => held[p] === 1, width, height, 4), toOwn = stepsTo(isOwn, width, height, GLOW + 1);
  /** The middle color around a place of all that belongs to one side, by running sums. */
  const around = (isOf: (p: number) => boolean): ((x: number, y: number) => Tone | null) => {
    const sums = Array.from({ length: 4 }, () => new Float64Array(line * (height + 1)));
    for (let y = 0; y < height; y += 1) { const row = [0, 0, 0, 0]; for (let x = 0; x < width; x += 1) { const p = y * width + x, q = at(p) * 4; if (isOf(p)) { row[0]! += 1; for (let c = 0; c < 3; c += 1) row[c + 1]! += data[q + c]!; } for (let c = 0; c < 4; c += 1) sums[c]![(y + 1) * line + x + 1] = sums[c]![y * line + x + 1]! + row[c]!; } }
    return (x, y) => { const x0 = Math.max(0, x - BESIDE), x1 = Math.min(width, x + BESIDE + 1), y0 = Math.max(0, y - BESIDE) * line, y1 = Math.min(height, y + BESIDE + 1) * line, [many, r, g, b] = sums.map((sum) => sum[y1 + x1]! - sum[y0 + x1]! - sum[y1 + x0]! + sum[y0 + x0]!) as [number, number, number, number]; return many < BESIDE * 2 ? null : toneOf(Math.round(r / many), Math.round(g / many), Math.round(b / many)); };
  };
  const ownBeside = around((p) => toHeld[p]! > 3 && isOwn(p)), keptBeside = around((p) => held[p] === 1 && toOwn[p]! > GLOW), looksOwn = new Uint8Array(held.length);
  for (let p = 0; p < held.length; p += 1) {
    if (!held[p] || toOwn[p]! > GLOW) continue;
    const x = p % width, y = (p - x) / width, own = ownBeside(x, y), kept = keptBeside(x, y), q = at(p) * 4;
    if (!own) continue;
    const one = toneOf(data[q]!, data[q + 1]!, data[q + 2]!), hue = hueOf(one), off = offHue(hue, hueOf(own));
    if (off < ONE_STUFF && Math.abs(one[0] - own[0]) / LIGHT < ONE_LIGHT && !(kept && Math.hypot(one[0] - kept[0], one[1] - kept[1], one[2] - kept[2]) < Math.hypot(one[0] - own[0], one[1] - own[1], one[2] - own[2]))) looksOwn[p] = 1;
  }
  // Weave and grain: the pixels around have a say.
  for (let p = 0; p < held.length; p += 1) if (held[p] && toOwn[p]! <= GLOW) { const x = p % width, y = (p - x) / width; let own = 0, all = 0; for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u += 1) { const o = v * width + u; if (thing[at(o)]! < HALF) continue; all += 1; own += held[o] ? looksOwn[o]! : 1; } if (own * 2 > all) made[at(p)] = 0; }
}
export function keepHues(photo: Picture, thing: Uint8Array, box: Box, colors: readonly (readonly [number, number, number])[], isSure = false): Uint8Array | null {
  const tones = colors.map(([r, g, b]) => toneOf(r, g, b)), light = tones.filter(([one]) => one > LIGHT * NIGHT), /* A dark color has hardly a hue; what is dark stays by being none of the thing's. */ named = (light.length ? light : tones).map(hueOf), hop = Math.max(1, Math.floor(Math.sqrt(((box.right - box.left) * (box.bottom - box.top)) / 40_000))), hues: Hue[] = [];
  const hueAt = (p: number): Hue => hueOf(toneOf(photo.data[p * 4]!, photo.data[p * 4 + 1]!, photo.data[p * 4 + 2]!));
  for (let y = box.top; y < box.bottom; y += hop) for (let x = box.left; x < box.right; x += hop) { const p = y * photo.width + x; if (thing[p]! >= HALF) hues.push(hueAt(p)); }
  const middle = (some: readonly Hue[]): Hue => { const mid = (n: 0 | 1): number => some.map((one) => one[n]).sort((a, b) => a - b)[some.length >> 1]!; return [mid(0), mid(1)]; }, nearest = (hue: Hue, some: readonly Hue[]): number => Math.min(...some.map((one) => offHue(hue, one)));
  // Its own hue is the middle of all that is none of the named ones; and a color named by eye is a little off: each goes to the middle of what is nearest to it, but not far.
  let own = middle(hues), kept = named;
  for (let turn = 0; turn < 8; turn += 1) {
    const groups = kept.map((): Hue[] => []), mine: Hue[] = [];
    for (const hue of hues) { const off = kept.map((one) => offHue(hue, one)), at = off.indexOf(Math.min(...off)); if (offHue(hue, own) <= off[at]!) mine.push(hue); else groups[at]!.push(hue); }
    if (mine.length < hues.length * 0.05) return null;
    own = middle(mine);
    kept = named.map((one, n) => { if (groups[n]!.length < 20) return one; const is = middle(groups[n]!), off = offHue(is, one), by = Math.min(1, MOST_OFF / Math.max(1e-6, off)); const moved: Hue = [one[0] + (is[0] - one[0]) * by, one[1] + (is[1] - one[1]) * by]; /* Toward the thing's own hue it is the thing that pulls, where the sun lies on it. */ return offHue(moved, own) < offHue(one, own) ? one : moved; });
  }
  const all = [...named, ...kept], half = nearest(own, all) / 2;
  if (half * 2 < ONE_HUE || (isSure && nearest(own, named) < CLEAR_HUE)) return null;
  // White, gray and black have no hue: a print in them is told in each pixel by its light.
  if (isSure && tones.some((tone) => Math.hypot(...hueOf(tone)) < CLEAR_HUE)) return null;
  const out = new Uint8Array(thing.length);
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const p = y * photo.width + x; if (thing[p]!) { const hue = hueAt(p); if (offHue(hue, own) > Math.max(half, nearest(hue, all))) out[p] = 255; } }
  const made = keepOwn(photo, thing, out, box, 'all'), width = box.right - box.left, height = box.bottom - box.top, part = new Uint8Array(width * height), at = (p: number): number => (Math.floor(p / width) + box.top) * photo.width + (p % width) + box.left;
  for (let p = 0; p < part.length; p += 1) part[p] = Number(made[at(p)]! >= HALF);
  // A piece of it that is nearer to the thing's own hue, taken as a whole, is a spot of the thing in stronger light; so is one without a border.
  const { components, labels } = labelComponents(part, width, height, 8), seen = components.map((): Hue[] => []), first = components[0]?.id ?? 1;
  for (let p = 0; p < part.length; p += 1 + (hop > 1 ? hop : 0)) if (labels[p]) seen[labels[p]! - first]!.push(hueAt(at(p)));
  const borders = bordersOf(photo, thing, labels, components.length, first, half, { left: box.left, top: box.top, width, height });
  const isSpot = seen.map((some, n) => !some.length || borders[n]!.border < BORDERED || ((hue) => offHue(hue, own) * SPOT < nearest(hue, all))(middle(some))), fades = seen.map((some, n) => some.length > 0 && borders[n]!.jumps < JUMPS && offHue(middle(some), own) < half * HARDLY), near = stepsTo((p) => labels[p]! > 0 && !isSpot[labels[p]! - first]!, width, height, 9);
  for (let p = 0; p < part.length; p += 1) if (near[p]! > 4 && made[at(p)]!) made[at(p)] = 0;
  const around = hueAround(photo, thing, box), sunlit = new Uint8Array(part.length);
  // The tip of a table that hangs together with the pale arm behind it has a clear hue of its own, and stays.
  for (let p = 0; p < part.length; p += 1) if (labels[p] && fades[labels[p]! - first] && offHue(around(p), own) < half * HARDLY * 1.5) { made[at(p)] = 0; sunlit[p] = 1; }
  // Its soft rim goes with it.
  if (sunlit.includes(1)) { const toStays = stepsTo((p) => made[at(p)]! >= HALF, width, height, 5), toSun = stepsTo((p) => sunlit[p] === 1, width, height, 5); for (let p = 0; p < part.length; p += 1) if (made[at(p)]! && toSun[p]! < 5 && toStays[p]! > 4) { made[at(p)] = 0; sunlit[p] = 1; } }
  // The copy knows the border to a few pixels only.
  const isIn = Uint8Array.from(part, (_, p) => Number(made[at(p)]! >= HALF)), inward = stepsTo((p) => !isIn[p], width, height, RIM + AROUND + 1), outward = stepsTo((p) => isIn[p] === 1, width, height, RIM + AROUND + 1), rim = Uint8Array.from(isIn, (one) => one * 255);
  // Each pixel has one vote, so that a light stuff does not outshine a dark one beside it. A crease between the two is as dark as either: it goes with the thing.
  const says = new Float32Array(rim.length).fill(-1), isRim = (p: number, by: number): boolean => inward[p]! <= RIM + by && outward[p]! <= RIM + by && thing[at(p)]! >= HALF;
  for (let p = 0; p < rim.length; p += 1) if (isRim(p, AROUND)) { const q = at(p) * 4, tone = toneOf(photo.data[q]!, photo.data[q + 1]!, photo.data[q + 2]!), hue = hueOf(tone); says[p] = tone[0] < LIGHT * NIGHT * 0.75 ? 0 : Math.min(1, Math.max(0, 0.5 + (offHue(hue, own) - nearest(hue, all)) / (half * 2))); }
  for (let p = 0; p < rim.length; p += 1) {
    if (!isRim(p, 0)) continue;
    const x = p % width, y = (p - x) / width; let sum = 0, many = 0;
    for (let v = Math.max(0, y - AROUND); v <= Math.min(height - 1, y + AROUND); v += 1) for (let u = Math.max(0, x - AROUND); u <= Math.min(width - 1, x + AROUND); u += 1) { const one = says[v * width + u]!; if (one >= 0) { many += 1; sum += one; } }
    rim[p] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + (sum / many - 0.5) * 2)));
  }
  const even = evened(rim, { width, height }, 2);
  for (let p = 0; p < rim.length; p += 1) if (inward[p]! <= RIM && outward[p]! <= RIM) made[at(p)] = even[p]!;
  withGlow(photo, thing, made, box);
  // Where the hues lie clearly apart each pixel says it by itself: leather and brass on a navy bag.
  if (nearest(own, named) < CLEAR_HUE) unsureByEdge(photo, thing, made, box, (hue) => offHue(hue, own) - nearest(hue, all), half, around, sunlit);
  return made;
}

/** Coffee in a mug, wax in a jar, soil in a pot: seen flat, such a surface is short, and what it shares with the wall behind it, in the shade and in the mirror, is nearly its own color. It ends at an edge all the same. So this share of its length to both sides of the border the edges in the photo move it, where they say it clearly and the color there does not lean the other way: a pale lip beside pale foam is the mug's. */
const SURFACE = 0.03, HALF_OF_IT = 0.5, EVEN = 0.3;
function toItsEdge(photo: Picture, thing: Uint8Array, made: Uint8Array, box: Box, long: number, leans: (p: number) => number = () => 0): void {
  const { left, right, top } = box, width = right - left, height = box.bottom - top, at = (p: number): number => (Math.floor(p / width) + top) * photo.width + p % width + left;
  const into = stepsTo((p) => made[at(p)]! < HALF, width, height, 60_000), out = stepsTo((p) => made[at(p)]! >= HALF, width, height, 60_000), thick = into.reduce((most, one) => Math.max(most, one), 0);
  if (!thick || thick >= 60_000) return;
  const band = Math.max(1, Math.min(thick * HALF_OF_IT, long * SURFACE)), sides = Uint8Array.from(into, (one, p) => (thing[at(p)]! < HALF ? 0 : made[at(p)]! >= HALF ? (one > band ? 1 : 3) : out[p]! > band ? 2 : 3)), said = acrossNoEdge(photo, box, sides);
  const now = Uint8Array.from(said, (side, p) => (side === 1 && leans(p) >= 0 ? 255 : side === 2 && leans(p) <= 0 ? 0 : made[at(p)]!)), moved = stepsTo((p) => (now[p]! >= HALF) !== (made[at(p)]! >= HALF), width, height, 60_000), even = evened(now, { width, height }, Math.max(1.5, band * EVEN));
  // Laid from pixel to pixel it is ragged; what did not move stays as fine as it was.
  now.forEach((_, p) => { if (sides[p] === 3 && moved[p]! <= band) made[at(p)] = even[p]!; });
}

/** `stays`, as it was named, 0 to 255 over the whole photo; `thing`: what gets the new color. `isRough`: only its place is known, or `'all'`: every spot has to be settled. The same one when the colors do not tell the two apart. */
export function keepOwn(photo: Picture, thing: Uint8Array, stays: Uint8Array, box: Box, isRough: boolean | 'all' = false): Uint8Array {
  const long = Math.max(box.right - box.left, box.bottom - box.top);
  if (long < 4) return stays;
  const room = Math.max(6, Math.round(long * 0.35)), left = Math.max(0, box.left - room), top = Math.max(0, box.top - room), right = Math.min(photo.width, box.right + room), bottom = Math.min(photo.height, box.bottom + room);
  const step = Math.max(1, Math.max(right - left, bottom - top) / COPY), width = Math.max(1, Math.floor((right - left) / step)), height = Math.max(1, Math.floor((bottom - top) / step)), size = width * height;
  const at = (p: number): number => Math.min(photo.height - 1, top + Math.floor((Math.floor(p / width) + 0.5) * step)) * photo.width + Math.min(photo.width - 1, left + Math.floor((p % width + 0.5) * step));
  const tones: Tone[] = [], named = new Uint8Array(size), own = new Uint8Array(size), some = Math.max(1, Math.round(step));
  for (let p = 0; p < size; p += 1) {
    const q = at(p), sum = [0, 0, 0]; let many = 0;
    for (let v = 0; v < some; v += 1) for (let u = 0; u < some; u += 1) { const n = (q + v * photo.width + u) * 4; if (n + 2 < photo.data.length) { many += 1; for (let c = 0; c < 3; c += 1) sum[c]! += photo.data[n + c]!; } }
    tones.push(toneOf(Math.round(sum[0]! / many), Math.round(sum[1]! / many), Math.round(sum[2]! / many)));
    named[p] = Number(stays[q]! >= HALF); own[p] = Number(thing[q]! >= HALF);
  }
  const into = stepsTo((p) => !named[p], width, height, 60_000), out = stepsTo((p) => named[p] === 1, width, height, 60_000), thick = into.reduce((most, one) => Math.max(most, one), 0);
  if (!thick || thick >= 60_000) return stays;
  // Where the colors do not tell the two apart an edge still may, on what lies there as a surface does; a wick stands, and its foot runs out into the wax.
  const unmoved = (): Uint8Array => { if (isRough || box.right - box.left < box.bottom - box.top) return stays; const one = stays.slice(); toItsEdge(photo, thing, one, { left, top, right, bottom }, long); return one; };
  const band = Math.min(isRough ? COPY : MOST_BAND, Math.max(LEAST_BAND, Math.round(thick * (isRough ? ROUGH_BAND : BAND)))), all = [...tones.keys()], say = new Float32Array(size), leans = new Float32Array(size), is = Float32Array.from(named), moves = all.filter((p) => (isRough === 'all' ? own[p] : named[p] ? into[p]! <= band : own[p] && out[p]! <= band));
  // The colors of both sides are learned again from each better border.
  for (let turn = 0; turn < (isRough ? 6 : 2); turn += 1) {
    const core = turn ? stepsTo((p) => is[p]! < 0.5, width, height, 60_000) : into, off = turn ? stepsTo((p) => is[p]! >= 0.5, width, height, 60_000) : out, most = core.reduce((sum, one, p) => (is[p]! >= 0.5 ? Math.max(sum, one) : sum), 0);
    const beside = kindsOf(tones, all.filter((p) => own[p] && is[p]! < 0.5 && off[p]! > Math.min(3, band) && off[p]! <= Math.max(band * (isRough ? 2 : 5), 12)));
    // A sliver of the thing that was named along speaks for the thing, not for what stays.
    const inside = kindsOf(tones, all.filter((p) => is[p]! >= 0.5 && core[p]! > Math.min(turn ? 4 : band, most * 0.4))).filter((one) => Math.min(...beside.map((other) => far(one, other))) > SAME ** 2);
    // Without a color of its own there is no border to find.
    if (!inside.length || !beside.length || Math.sqrt(inside.reduce((sum, one) => sum + Math.min(...beside.map((other) => far(one, other))), 0) / inside.length) < APART) { if (turn) break; return unmoved(); }
    if (!isRough && !turn && Math.max(...inside.flatMap((one) => beside.map((other) => offHue(hueOf(one), hueOf(other))))) < APART_IN_HUE) return unmoved();
    for (const p of moves) {
      const near = Math.sqrt(Math.min(...inside.map((one) => far(one, tones[p]!)))), other = Math.sqrt(Math.min(...beside.map((one) => far(one, tones[p]!))));
      // As it was named counts as long as the colors say little.
      leans[p] = (other - near) / (other + near + 0.05);
      say[p] = 6 * leans[p]! + (isRough ? 0 : named[p] ? 0.5 : -0.5);
    }
    for (let round = 0; round < ROUNDS; round += 1) for (const p of round % 2 ? [...moves].reverse() : moves) {
      const x = p % width; let pull = 0;
      for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < size) pull += (is[q]! - 0.5) * 2 * Math.exp(-EDGE * far(tones[p]!, tones[q]!) / 4);
      is[p] = 1 / (1 + Math.exp(-(say[p]! + NEIGHBORS * pull * 2)));
    }
  }
  // Its rim belongs to what lies beside it on the thing: outward each spot takes what its neighbors have.
  if (isRough === 'all') for (let turn = 0, known = Uint8Array.from(own); turn < 4; turn += 1) { const next = known.slice(); for (const p of all) { if (known[p]) continue; const x = p % width, near = [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width].filter((q) => known[q]); if (near.length) { is[p] = near.reduce((sum, q) => sum + is[q]!, 0) / near.length; next[p] = 1; } } known = next; }
  // A border drawn from pixel to pixel is ragged: it runs evenly, as an edge in a photo does.
  const even = evened(Uint8Array.from(is, (one) => Math.round(one * 255)), { width, height }, Math.min(6, Math.max(1.5, thick * 0.12)));
  for (const p of moves) is[p] = even[p]! / 255;
  // Back to full size between the places; where nothing moved it stays as fine as it was.
  const made = stays.slice();
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
    const u = Math.min(width - 1.001, Math.max(0, (x - left + 0.5) / step - 0.5)), v = Math.min(height - 1.001, Math.max(0, (y - top + 0.5) / step - 0.5)), l = Math.floor(u), t = Math.floor(v), p = t * width + l, q = y * photo.width + x, get = (n: number): number => is[Math.min(size - 1, n)]!, now = (get(p) * (1 - u + l) + get(p + 1) * (u - l)) * (1 - v + t) + (get(p + width) * (1 - u + l) + get(p + width + 1) * (u - l)) * (v - t), was = (named[p]! * (1 - u + l) + named[Math.min(size - 1, p + 1)]! * (u - l)) * (1 - v + t) + (named[Math.min(size - 1, p + width)]! * (1 - u + l) + named[Math.min(size - 1, p + width + 1)]! * (u - l)) * (v - t);
    if (Math.abs(now - was) > 0.08 || isRough === 'all') made[q] = Math.round(255 * Math.min(1, Math.max(0, (now - 0.5) * 2 + 0.5)));
  }
  if (!isRough) toItsEdge(photo, thing, made, { left, top, right, bottom }, long, (p) => { const x = p % (right - left), y = (p - x) / (right - left); return leans[Math.min(height - 1, Math.floor(y / step)) * width + Math.min(width - 1, Math.floor(x / step))]!; });
  return made;
}
