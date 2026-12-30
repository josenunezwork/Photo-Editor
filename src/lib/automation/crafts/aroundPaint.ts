/**
 * Before and after an image model draws. Before: which part of a photo it gets for one place, close enough to be sharp and wide
 * enough to be understood, in a shape it draws in, with no thing beside the place sliced in two. After: a flat frame that it drew
 * around its picture by itself is taken off, or it would be laid in like any other change.
 */
import { PART_SHAPES, MOST_PART } from '@/lib/automation/askChain/part';
import { isEmpty, sized, whole, wider, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

/** Around the place, as a share of its long side, and in pixels: taken over as measured from the old paid patches. */
const ROOM = 0.45, LEAST_ROOM = 80, MOST_ROOM = 220;
/** Half the edge of a square canvas of 1K, and all its canvases have about as many pixels. Closer than this the part is enlarged more than twice: too few lines are left to lay the answer by, and the model sharpens what it should leave. */
const CLOSEST = 512, MOST_OF_PHOTO = 0.75;
/** So far may a part be off the shape it is sent in; squeezed more, its answer no longer lies on the photo. */
const MOST_SQUEEZED = 1.06;
/** A thing with fewer pixels does not steer the part. */
const LEAST_THING = 256;

type Span = readonly [number, number];
const held = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));
const isCut = (thing: Box, by: Box): boolean => thing.left < by.right && thing.right > by.left && thing.top < by.bottom && thing.bottom > by.top
  && (thing.left < by.left || thing.right > by.right || thing.top < by.top || thing.bottom > by.bottom);

/** The nearest start at which neither end lies within a thing, with `cover` still inside; the same start when there is none. */
function slid(start: number, long: number, limit: number, cover: Span, things: readonly Span[]): number {
  // What is longer than the part and reaches into the place can be neither taken in nor left out.
  const spans = things.filter(([from, to]) => to - from <= long || to <= cover[0] || from >= cover[1]);
  const cuts = (at: number): boolean => spans.some(([from, to]) => (from < at && to > at) || (from < at + long && to > at + long));
  if (!cuts(start)) return start;
  const [best] = spans.flatMap(([from, to]) => [from, to, to - long, from - long])
    .filter((at) => at >= 0 && at + long <= limit && at <= cover[0] && at + long >= cover[1] && !cuts(at))
    .sort((one, other) => Math.abs(one - start) - Math.abs(other - start));
  return best ?? start;
}

/** What is sent of a photo for the place `at`. `things`: boxes beside it that should be seen whole or not at all. */
export function sentWindow(at: Box, photo: Size, things: readonly Box[] = []): Box {
  const place = within(at, photo), { height, width } = photo;
  if (isEmpty(place)) return whole(photo);
  const longest = Math.max(place.right - place.left, place.bottom - place.top), least = within(wider(place, LEAST_ROOM), photo);
  const usual = within(wider(place, held(Math.round(longest * ROOM), LEAST_ROOM, MOST_ROOM)), photo), solid = things.filter(({ bottom, left, right, top }) => (right - left) * (bottom - top) >= LEAST_THING);
  for (const room of [usual, least]) {
    const found = PART_SHAPES.flatMap((shape) => {
      const [across, down] = shape.split(':').map(Number) as [number, number], ratio = across / down;
      const long = Math.max(room.right - room.left, (room.bottom - room.top) * ratio, Math.min(CLOSEST * Math.sqrt(ratio), width * MOST_OF_PHOTO, height * MOST_OF_PHOTO * ratio));
      const wide = Math.min(width, Math.round(long)), high = Math.min(height, Math.round(long / ratio)), squeezed = wide / high / ratio;
      if (Math.max(squeezed, 1 / squeezed) > MOST_SQUEEZED) return [];
      const x = held(Math.round((room.left + room.right - wide) / 2), 0, width - wide), y = held(Math.round((room.top + room.bottom - high) / 2), 0, height - high);
      const left = slid(x, wide, width, [least.left, least.right], solid.filter((one) => one.top < y + high && one.bottom > y).map((one): Span => [one.left, one.right]));
      const top = slid(y, high, height, [least.top, least.bottom], solid.filter((one) => one.left < left + wide && one.right > left).map((one): Span => [one.top, one.bottom]));
      const box: Box = { left, top, right: left + wide, bottom: top + high };
      return [{ box, isSoft: Number(Math.max(wide, high) > MOST_PART), cuts: solid.filter((one) => isCut(one, box)).length, size: wide + high }];
    });
    // Around a small place all shapes have as many pixels: both sides together then prefer the squarest.
    const [best] = found.sort((one, other) => one.isSoft - other.isSoft || one.cuts - other.cuts || one.size - other.size);
    if (best) return best.box;
  }
  return usual;
}

/** A side of a frame takes at most this share of the picture. */
const MOST_FRAME = 0.12;
/** The levels by which a frame's own pixels are apart after JPEG, and those past which a pixel is something else. */
const FLAT = 8, OTHER = 14;
/** This share of a line lies in the frame, and this share of the first line past it is something else: a plain ground ends first at the thing before it. */
const WITHIN = 0.98, PAST = 0.8;
/** It is no frame when the photo has an edge on that line: this share jumps past `OTHER`, and so many times as far as the lines beside it. */
const EDGE_SHARE = 0.5, EDGE_PEAK = 2;
/** Smaller pictures say nothing; and so far to each side it is asked whether a place still is what the photo shows. */
const LEAST_EDGE = 64, NEAR = 3;

type At = (line: number, along: number) => number;
interface Side { readonly depth: number; readonly ends: boolean; readonly stays: boolean; readonly tone: readonly number[] }

/** Whether the photo has a straight edge itself where the frame would end. */
function hasEdge(photo: Pixels['data'], reply: Pixels['data'], depth: number, tone: readonly number[], lines: number, length: number, mixed: number, at: At): boolean {
  const stride = Math.max(1, Math.floor(length / 600)), span = mixed + 1;
  const step = (first: number, second: number): { readonly mean: number; readonly sharp: number } => {
    let sum = 0, sharp = 0, looked = 0;
    for (let along = 0; along < length; along += stride) {
      const past = at(depth + mixed, along), a = at(first, along), b = at(second, along);
      // Where the photo is clear it ends, and that is no edge in it.
      if (photo[a + 3]! < 255 || photo[b + 3]! < 255 || !tone.some((level, c) => Math.abs(reply[past + c]! - level) > OTHER)) continue;
      const gap = Math.max(Math.abs(photo[a]! - photo[b]!), Math.abs(photo[a + 1]! - photo[b + 1]!), Math.abs(photo[a + 2]! - photo[b + 2]!));
      sum += gap; looked += 1;
      if (gap > OTHER) sharp += 1;
    }
    return looked ? { mean: sum / looked, sharp: sharp / looked } : { mean: 0, sharp: 0 };
  };
  let best = { mean: 0, sharp: 0 };
  for (let shift = -mixed; shift <= mixed; shift += 1) {
    const out = Math.max(0, depth - 1 + shift), inner = Math.min(lines - 1, depth + mixed + shift);
    if (inner <= out) continue;
    const here = step(out, inner);
    if (here.sharp > best.sharp || (here.sharp === best.sharp && here.mean > best.mean)) best = here;
  }
  if (best.sharp < EDGE_SHARE || best.mean < OTHER) return false;
  const from = Math.min(lines - 1, depth + mixed + 1), inside = step(from, Math.min(lines - 1, from + span)).mean, to = depth - 2, outside = to >= span ? step(to - span, to).mean : inside;
  return best.mean >= (inside + outside) / 2 * EDGE_PEAK;
}

/** How many lines from one side are of one tone all along, and whether the picture begins right after them. */
function sideOf({ data }: Pixels, photo: Pixels | null, lines: number, length: number, mixed: number, at: At): Side {
  const stride = Math.max(1, Math.floor(length / 600));
  const tone = [0, 1, 2].map((c) => {
    const levels: number[] = [];
    for (let along = 0; along < length; along += stride) levels.push(data[at(0, along) + c]!);
    return levels.sort((a, b) => a - b)[levels.length >> 1]!;
  });
  const other = (line: number, by: number): number => {
    let count = 0, looked = 0;
    for (let along = 0; along < length; along += stride, looked += 1) {
      const p = at(line, along);
      if (data[p + 3]! < 255 || tone.some((level, c) => Math.abs(data[p + c]! - level) > by)) count += 1;
    }
    return count / looked;
  };
  const most = Math.floor(lines * MOST_FRAME);
  let depth = 0;
  while (depth <= most && other(depth, FLAT) <= 1 - WITHIN) depth += 1;
  const ends = depth > 0 && depth <= most && other(depth + mixed, OTHER) >= PAST, stays = ends && photo !== null && hasEdge(photo.data, data, depth, tone, lines, length, mixed, at);
  return { depth, tone, ends: ends && !stays, stays };
}

/** What a frame leaves of the picture; null without one. It has at least two sides, or it is a stripe of the picture itself. */
function insideFrame(picture: Pixels, photo: Pixels | null): Box | null {
  const { height, width } = picture, mixed = Math.max(1, Math.round(Math.max(width, height) / 800));
  const top = sideOf(picture, photo, height, width, mixed, (line, along) => (line * width + along) * 4), bottom = sideOf(picture, photo, height, width, mixed, (line, along) => ((height - 1 - line) * width + along) * 4);
  const left = sideOf(picture, photo, width, height, mixed, (line, along) => (along * width + line) * 4), right = sideOf(picture, photo, width, height, mixed, (line, along) => (along * width + width - 1 - line) * 4);
  const ending = [top, bottom, left, right].filter(({ ends }) => ends), [first] = ending;
  if (!first || ending.length < 2 || ending.some(({ tone }) => tone.some((level, c) => Math.abs(level - first.tone[c]!) > OTHER))) return null;
  // Where a part of the picture has the tone of the frame, the frame ends there as far in as on its other sides.
  const deep = Math.max(...ending.map(({ depth }) => depth)), past = ({ depth, ends, stays }: Side): number => { const by = stays ? 0 : ends ? depth : depth >= deep ? deep : 0; return by ? by + mixed : 0; };
  return { left: past(left), top: past(top), right: width - past(right), bottom: height - past(bottom) };
}

/** Words that may want one. Better a frame too many than one that was asked for and is gone. */
const NAMES_A_FRAME = /\b(?:fram(?:e[sd]?|ing)|border(?:s|ed)?|margins?|polaroids?|instax|postcards?|cards?|posters?|prints?|stamps?|covers?|passe-?partouts?|matt?e[ds]?|letterbox(?:ed)?|bars?)\b|\b(?:outlines?|edges?|strips?|lines?)\b.* (?:around|round (?:it|this|the|my)|all round|on all sides)\b/iu;
/** Words that want another wall around the thing. A clock on the wall does not. */
const NAMES_THE_WALL = /(?<!\b(?:on|off|from|to|at|against|by|near|over|above|in) (?:\S+ ){0,2})\bwalls?\b|\bstudio\b|\bbehind (?:it|them|him|her)\b/iu;
/** Words that want a ground which may be as plain as a frame. */
const NAMES_A_GROUND = /\b(?:plain|solid|seamless|white|black|new|another|different)\b(?: [\w-]+){0,2} (?:back(?:ground|drop)|ground|surface)\b|\b(?:replace|change|swap|make|turn)\b(?: [\w-]+){0,3} back(?:ground|drop)\b/iu;

/** By how much each color of the drawing is off the photo around a place; null where it shows something else, or the photo nothing. */
function driftAt(drawn: Pixels, photo: Pixels, x: number, y: number): readonly number[] | null {
  const sum = [0, 0, 0], many = (NEAR * 2 + 1) ** 2;
  for (let v = y - NEAR; v <= y + NEAR; v += 1) for (let u = x - NEAR; u <= x + NEAR; u += 1) {
    const p = (v * drawn.width + u) * 4;
    if (photo.data[p + 3]! < 255) return null;
    for (let c = 0; c < 3; c += 1) sum[c]! += drawn.data[p + c]! - photo.data[p + c]!;
  }
  const off = sum.map((all) => all / many);
  return off.some((by) => Math.abs(by) > OTHER) ? null : off;
}

/**
 * The drawing without a frame nobody asked for, and where its own picture lies in it; null when there is none, when `words` may
 * want one, or when the photo has one. In place of the frame stands the photo, in the drawing's tone; beside what changed, or
 * where the photo is clear, the drawing runs on, mirrored. `photo`: what was sent, of any size and the same shape, clear where there is none.
 */
export function withoutFrame(drawn: Pixels, photo: Pixels, words: string): { readonly picture: Pixels; readonly inside: Box } | null {
  const { height, width } = drawn;
  if (Math.min(width, height) < LEAST_EDGE || [NAMES_A_FRAME, NAMES_THE_WALL, NAMES_A_GROUND].some((names) => names.test(words)) || !insideFrame(drawn, null)) return null;
  const before = sized(photo, { width, height }), inside = insideFrame(drawn, before);
  if (!inside || insideFrame(before, null)) return null;
  const { bottom, left, right, top } = inside, data = drawn.data.slice();
  const mirrored = (at: number, first: number, end: number): number => (at < first ? Math.min(end - 1, 2 * first - 1 - at) : at >= end ? Math.max(first, 2 * end - 1 - at) : at);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (x >= left && x < right && y >= top && y < bottom) continue;
    const u = mirrored(x, left, right), v = mirrored(y, top, bottom), from = (v * width + u) * 4, to = (y * width + x) * 4;
    const off = before.data[to + 3] === 255 ? driftAt(drawn, before, held(u, left + NEAR, right - 1 - NEAR), held(v, top + NEAR, bottom - 1 - NEAR)) : null;
    for (let c = 0; c < 3; c += 1) data[to + c] = off ? before.data[to + c]! + off[c]! : drawn.data[from + c]!;
  }
  return { picture: { width, height, data }, inside };
}
