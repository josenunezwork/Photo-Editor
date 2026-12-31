/**
 * A small leftover of a new color, mended where it lies: a spot of the new color on what stays, a rest of the old one on the thing. A new
 * program does the whole thing over for it, and takes a minute. All that is needed lies beside it: what is well inside each side is sure,
 * the edges and the colors in the photo say whose the unsure between them is, and what becomes the thing's gets the color that its
 * neighbors of the same light got. Where neither says it clearly nothing is touched.
 */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

import { acrossNoEdge, edgesAt } from './acrossNoEdge';
import { hueOf, LIGHT, offHue, toneOf, type Hue, type Tone } from './hues';
import { far as toneOffBy, kindsOf } from './keepOwn';
import { evened } from './maskEven';
import { HALF } from './maskPixels';
import type { Box, Picture } from './pictures';

/** From here on a pixel counts as changed. */
const CHANGED = 24;
/** So far round a named place it looks for what is sure, and so far it mends, in shares of the place and in pixels; a larger place is looked at whole by whoever made it. */
const SEEN = 0.8, LEAST_SEEN = 40, REACH = 0.15, LEAST_REACH = 8, MOST_WIDE = 700;
/** So far to both sides of the border nothing is sure, in shares of the place and in pixels. */
const BAND = 0.4, LEAST_BAND = 8, MOST_BAND = 26;
/** How much the colors weigh, the edges and the neighbors, how fast these fall over an edge, and the rounds. */
const COLORS = 6, EDGES = 3, AS_IS = 0.5, NEIGHBORS = 3.4, EDGE = 700, ROUNDS = 14;
/** The new color goes by the light: so many steps, and so far off may the changed be from its step at the mean. Else the place was filled, not colored. */
const STEPS = 48, MOST_OFF = 14;

export function mendedThere(photo: Picture, made: Picture, places: readonly Box[]): Picture | null {
  if (photo.width !== made.width || photo.height !== made.height) return null;
  const data = made.data.slice();
  let many = 0;
  for (const place of places) many += mendOne(photo, made, data, place);
  return many ? { ...made, data } : null;
}

function mendOne(photo: Picture, made: Picture, data: Picture['data'], place: Box): number {
  const side = Math.max(place.right - place.left, place.bottom - place.top), by = Math.max(LEAST_SEEN, side * SEEN), reach = Math.max(LEAST_REACH, side * REACH), band = Math.min(MOST_BAND, Math.max(LEAST_BAND, side * BAND));
  const box = { left: Math.max(0, Math.floor(place.left - by)), top: Math.max(0, Math.floor(place.top - by)), right: Math.min(photo.width, Math.ceil(place.right + by)), bottom: Math.min(photo.height, Math.ceil(place.bottom + by)) }, width = box.right - box.left, height = box.bottom - box.top, size = { width, height };
  if (width < 8 || height < 8 || Math.max(width, height) > MOST_WIDE) return 0;
  const at = (p: number): number => ((Math.floor(p / width) + box.top) * photo.width + (p % width) + box.left) * 4, isIn = (p: number): boolean => { const x = (p % width) + box.left, y = Math.floor(p / width) + box.top; return x >= place.left - reach && x < place.right + reach && y >= place.top - reach && y < place.bottom + reach; };
  const all = width * height, is = new Uint8Array(all), tones: Tone[] = [];
  for (let p = 0; p < all; p += 1) { const q = at(p); let off = 0; for (let c = 0; c < 3; c += 1) off += Math.abs(made.data[q + c]! - photo.data[q + c]!); is[p] = Number(off > CHANGED); tones.push(toneOf(photo.data[q]!, photo.data[q + 1]!, photo.data[q + 2]!)); }
  const into = stepsTo((p) => !is[p], width, height, MOST_BAND + 2), out = stepsTo((p) => is[p] === 1, width, height, MOST_BAND + 2), sides = Uint8Array.from(is, (one, p) => ((one ? into : out)[p]! <= band && isIn(p) ? 3 : one ? 1 : 2));
  const sure = [1, 2].map((one) => [...sides.keys()].filter((p) => sides[p] === one)) as [number[], number[]];
  if (Math.min(sure[0].length, sure[1].length) < band * band) return 0;
  const colorAt = newColorBy(photo, made, sure[0], tones, at);
  if (!colorAt) return 0;
  const [its, other] = sure.map((from) => kindsOf(tones, from)) as [Tone[], Tone[]], said = acrossNoEdge(photo, box, sides), near = (kinds: readonly Tone[], tone: Tone): number => Math.sqrt(Math.min(...kinds.map((one) => toneOffBy(one, tone))));
  // The colors say it, and the edges; and each place listens to those around it, the less the larger the change between them.
  const mean = meanOf(tones, size), [itsHues, theirHues] = [its, other].map((all) => all.map(hueOf)) as [Hue[], Hue[]], say = Float32Array.from(sides, (one, p) => {
    if (one !== 3) return 0;
    const hue = hueOf(mean[p]!), byColor = leaning(near(its, mean[p]!), near(other, mean[p]!), 0.05), byHue = leaning(Math.min(...itsHues.map((h) => offHue(h, hue))), Math.min(...theirHues.map((h) => offHue(h, hue))), 0.01);
    return COLORS * (byColor * byHue > 0 ? (Math.abs(byColor) < Math.abs(byHue) ? byColor : byHue) : 0) + (said[p] === 1 ? EDGES : said[p] === 2 ? -EDGES : 0) + (is[p] ? AS_IS : -AS_IS);
  }), unsure = [...sides.keys()].filter((p) => sides[p] === 3), full = Float32Array.from(sides, (one) => (one === 3 ? 0.5 : one === 1 ? 1 : 0));
  for (let round = 0; round < ROUNDS; round += 1) for (const p of round % 2 ? [...unsure].reverse() : unsure) {
    const x = p % width; let pull = 0;
    for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < all) pull += (full[q]! - 0.5) * 2 * Math.exp(-EDGE * toneOffBy(tones[p]!, tones[q]!) / 4);
    full[p] = 1 / (1 + Math.exp(-(say[p]! + NEIGHBORS * pull)));
  }
  const now = Uint8Array.from(full, (one) => Math.round(one * 255));
  return laid({ photo, made, data, now: onlyToEdges(withoutSpecks(now, sides, size), is, edgesAt(photo, box, new Uint8Array(all).fill(3), Infinity).map(Math.sqrt), size), is, sides, size, at, colorAt });
}

/** From -1, wholly the other's, to 1. */
const leaning = (mine: number, theirs: number, some: number): number => (theirs - mine) / (theirs + mine + some);

/** The new color for each light, as the changed pixels beside it have it; null when it does not go by the light. */
function newColorBy(photo: Picture, made: Picture, from: readonly number[], tones: readonly Tone[], at: (p: number) => number): ((p: number) => readonly number[]) | null {
  const sums = Array.from({ length: STEPS }, () => [0, 0, 0, 0, 0]), stepOf = (p: number): number => Math.min(STEPS - 1, Math.max(0, Math.floor(tones[p]![0] / LIGHT * STEPS)));
  for (const p of from) { const q = at(p), sum = sums[stepOf(p)]!; for (let c = 0; c < 3; c += 1) sum[c]! += made.data[q + c]!; sum[3]! += 1; sum[4]! += tones[p]![0]; }
  const filled = sums.flatMap((sum, n) => (sum[3]! >= 4 ? [{ n, light: sum[4]! / sum[3]!, color: sum.slice(0, 3).map((one) => one / sum[3]!) }] : []));
  if (!filled.length) return null;
  const colorAt = (p: number): readonly number[] => { const light = tones[p]![0], next = filled.findIndex((one) => one.light >= light), a = filled[next < 0 ? filled.length - 1 : Math.max(0, next - 1)]!, b = filled[next < 0 ? filled.length - 1 : next]!, k = b.light > a.light ? Math.min(1, Math.max(0, (light - a.light) / (b.light - a.light))) : 0, times = a === b && a.light > 0 ? Math.min(1.6, Math.max(0.4, (light / a.light) ** 1.5)) : 1; return a.color.map((one, c) => Math.min(255, (one * (1 - k) + b.color[c]! * k) * times)); };
  let off = 0, seen = 0;
  for (let n = 0; n < from.length; n += 7) { const q = at(from[n]!), color = colorAt(from[n]!); seen += 1; off += (Math.abs(color[0]! - made.data[q]!) + Math.abs(color[1]! - made.data[q + 1]!) + Math.abs(color[2]! - made.data[q + 2]!)) / 3; }
  return off / seen > MOST_OFF ? null : colorAt;
}

/** Weave and grain are taken out of a color before it is asked: the mean over so many pixels to each side. */
const WEAVE = 2;
function meanOf(tones: readonly Tone[], { height, width }: { readonly width: number; readonly height: number }): Tone[] {
  return tones.map((_, p) => { const x = p % width, y = (p - x) / width, sum: [number, number, number] = [0, 0, 0]; let many = 0; for (let v = Math.max(0, y - WEAVE); v <= Math.min(height - 1, y + WEAVE); v += 1) for (let u = Math.max(0, x - WEAVE); u <= Math.min(width - 1, x + WEAVE); u += 1) { const one = tones[v * width + u]!; sum[0] += one[0]; sum[1] += one[1]; sum[2] += one[2]; many += 1; } return [sum[0] / many, sum[1] / many, sum[2] / many]; });
}

/** What is left by itself and is no larger than a speck goes with what lies around it. */
const SPECK = 12;
function withoutSpecks(now: Uint8Array, sides: Uint8Array, { height, width }: { readonly width: number; readonly height: number }): Uint8Array {
  const out = now.slice();
  for (const value of [255, 0]) {
    const { labels, sizes } = labelled(out, value, width, height);
    for (let p = 0; p < out.length; p += 1) if (sides[p] === 3 && labels[p] && sizes[labels[p]!]! < SPECK) out[p] = 255 - value;
  }
  return out;
}
function labelled(cover: Uint8Array, value: number, width: number, height: number): { readonly labels: ArrayLike<number>; readonly sizes: readonly number[] } {
  const { labels } = labelComponents(Uint8Array.from(cover, (one) => Number(one === value)), width, height), sizes: number[] = [];
  for (let p = 0; p < labels.length; p += 1) if (labels[p]) sizes[labels[p]!] = (sizes[labels[p]!] ?? 0) + 1;
  return { labels, sizes };
}

/** A piece changes its side only when its new border lies on an edge in the photo that is clearly stronger than where the border ran before: that cut through one stuff. One that has no border any more, a spot by itself, simply goes. */
const STRONGER = 1.2, AN_EDGE = 0.5;
function onlyToEdges(now: Uint8Array, is: Uint8Array, edges: Float32Array, { height, width }: { readonly width: number; readonly height: number }): Uint8Array {
  const turned = Uint8Array.from(now, (one, p) => Number((one >= HALF) !== (is[p] === 1))), { components, labels } = labelComponents(turned, width, height, 4), sums = new Map(components.map(({ id }) => [id, { fresh: 0, freshMany: 0, old: 0, oldMany: 0 }])), out = now.slice();
  for (let p = 0; p < now.length; p += 1) {
    const sum = sums.get(labels[p]!), x = p % width;
    if (!sum) continue;
    for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
      if (q < 0 || q >= now.length || labels[q] === labels[p]) continue;
      const edge = Math.max(edges[p]!, edges[q]!);
      if (is[q] === is[p]) { sum.fresh += edge; sum.freshMany += 1; } else { sum.old += edge; sum.oldMany += 1; }
    }
  }
  const stays = new Set([...sums].flatMap(([id, { fresh, freshMany, old, oldMany }]) => (oldMany && (!freshMany || (fresh / freshMany > AN_EDGE && fresh / freshMany > STRONGER * old / oldMany)) ? [] : [id])));
  for (let p = 0; p < out.length; p += 1) if (stays.has(labels[p]!)) out[p] = is[p]! * 255;
  return out;
}

/** Laid into the picture with a soft rim, only where a side changed. */
function laid({ at, colorAt, data, is, made, now, photo, sides, size }: { readonly photo: Picture; readonly made: Picture; readonly data: Picture['data']; readonly now: Uint8Array; readonly is: Uint8Array; readonly sides: Uint8Array; readonly size: { readonly width: number; readonly height: number }; readonly at: (p: number) => number; readonly colorAt: (p: number) => readonly number[] }): number {
  const { height, width } = size, flips = stepsTo((p) => (now[p]! >= HALF) !== (is[p] === 1), width, height, 4), even = evened(now, size, 1.5);
  let many = 0;
  for (let p = 0; p < now.length; p += 1) {
    if (flips[p]! > 2 || sides[p] !== 3) continue;
    const q = at(p), full = even[p]! / 255, isKept = is[p] === 1 && now[p]! >= HALF, color = isKept ? [made.data[q]!, made.data[q + 1]!, made.data[q + 2]!] : full > 0 ? colorAt(p) : [0, 0, 0];
    for (let c = 0; c < 3; c += 1) data[q + c] = Math.round(photo.data[q + c]! * (1 - full) + color[c]! * full);
    if (!flips[p]) many += 1;
  }
  return many;
}
