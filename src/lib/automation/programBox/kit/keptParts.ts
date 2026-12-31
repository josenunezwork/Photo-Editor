/** What lies on a thing and is to stay as it is while the thing gets a new color: a patch, a label, a cord; or a print, by its color. */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { FinishOf } from './finish';
import { HALF, nearestSet, withoutThin } from './maskPixels';
import { change, checkedPicture, readColor, type Picture } from './pictures';
import type { Named } from './setting';
import { besideOf, RIM } from './beside';
import { isByHand } from './traced';
import { apart, MIXED, SHADE, shareOf, toShaded, type Tone } from './tones';

type Kept = Named | string;
export interface RecolorOptions { readonly keep?: Kept | readonly (Kept | readonly Kept[])[]; /** Only with a place: where the ground shows through a thing. */ readonly gaps?: unknown; /** Its surface: the shine weaker and wider, or stronger and narrower. */ readonly finish?: FinishOf }

/** A print is told by its color where that is so much nearer than the color of the thing, in all its light and shade. */
const FROM = 0.42, OVER = 0.2;
const EACH = 7, LEAST = 20, TURNS = 3;
/** Nearer than this to the color of the thing nobody can tell its pixels from the thing. */
const TOLD_APART = 26;

/** The gleams of a knit and the light on a lace go toward white and never reach it: to keep a white sole is not to keep them. What is nowhere so much of the print is one of them. */
const GLEAMS = [0.75, 0.88] as const;

/** Pink on red is halfway from the thing to white, as each gleam on it is: on the rim of the thing it counts for a gleam. A print that is nearly white itself is none, and on black or gray cloth a gray print stands out from the few gleams. */
const PALE = [0.15, 0.75] as const, STRONG = 60;
function isGleam(print: Tone, main: Tone): boolean {
  const way = main.map((value) => 255 - value), by = way.reduce((sum, value, c) => sum + value * (print[c]! - main[c]!), 0) / Math.max(1, way.reduce((sum, value) => sum + value * value, 0));
  return Math.max(...main) - Math.min(...main) > STRONG && by > PALE[0] && by < PALE[1] && apart(print, [main[0] + way[0]! * by, main[1] + way[1]! * by, main[2] + way[2]! * by]) < TOLD_APART;
}

/** The thing without the print of that color: a pixel that both share keeps the thing's part of it, in the thing's own color. */
function withoutPrint(thing: Named, color: string): Named {
  const { data } = checkedPicture(thing), said = readColor(color), some: Tone[] = [];
  for (let at = 0; at < data.length; at += EACH * 4) if (data[at + 3]! > 250) some.push([data[at]!, data[at + 1]!, data[at + 2]!]);
  const middle = (all: readonly Tone[]): Tone => { const [r, g, b] = [0, 1, 2].map((c) => all.map((one) => one[c]!).sort((a, b) => a - b)[all.length >> 1] ?? 0); return [r!, g!, b!]; };
  // The named color was read off a small picture: the pixels near it say what it really is.
  const first = middle(some), near = some.filter((one) => apart(one, said) < toShaded(one, first) * 0.7), own = near.length >= LEAST && toShaded(said, first) >= TOLD_APART ? middle(near) : said;
  if (toShaded(own, first) < TOLD_APART) throw new Error(`recolor(…, {keep: ['${color}']}): that is nearly the color of the thing itself, so its pixels cannot be told apart. Cut out what carries it, a patch or a label, with \`cutOut\` or \`traced\`, and keep that.`);
  // Where the print is fine, the middle of all is a mixture already: the thing's own color is that of the pixels without print.
  let main = first;
  for (let turn = 0; turn < TURNS; turn += 1) { const bare = some.filter((one) => shareOf(one, own, main).share === 0); if (bare.length < LEAST) break; main = middle(bare); }
  const nearerOf = (one: Tone): number => { const to = toShaded(one, main), from = apart(one, own); return Math.min(1, Math.max(0, (to / Math.max(1e-6, to + from) - FROM) / OVER)); };
  const toneAt = (p: number): Tone => [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!], { height, width } = thing, isSure = new Uint8Array(width * height);
  for (let at = 0; at < isSure.length; at += 1) isSure[at] = data[at * 4 + 3]! > 128 && nearerOf(toneAt(at)) === 1 ? 1 : 0;
  const { labels } = labelComponents(isSure, width, height, 8), prints = new Set<number>();
  for (let p = 0; p < isSure.length; p += 1) if (isSure[p] && !prints.has(labels[p]!) && shareOf(toneAt(p), own, main).share > GLEAMS[1]) prints.add(labels[p]!);
  for (let p = 0; p < isSure.length; p += 1) if (isSure[p] && !prints.has(labels[p]!)) isSure[p] = 0;
  const beside = besideOf(isSure, width, height), rim = isGleam(said, first) ? besideOf(Uint8Array.from(isSure, (_, at) => { const x = at % width; return x === 0 || x === width - 1 || at < width || at >= isSure.length - width || data[at * 4 + 3]! < 128 ? 1 : 0; }), width, height, RIM) : null;
  return { ...thing, ...change(thing, (r, g, b, a, x, y) => {
    const one: Tone = [r, g, b], { light, off, share } = shareOf(one, own, main), close = beside[(y - thing.top) * width + x - thing.left]!, nearer = nearerOf(one) * Math.max(close, Math.min(1, Math.max(0, (share - GLEAMS[0]) / (GLEAMS[1] - GLEAMS[0]))));
    const sure = light < SHADE[0] ? 0 : Math.min(1, Math.max(0, (MIXED[1] - off) / (MIXED[1] - MIXED[0]))) * close, print = (nearer + (share - nearer) * sure) * (1 - (rim?.[(y - thing.top) * width + x - thing.left] ?? 0)), rest = (value: number, c: number): number => (print < 1 ? value + (Math.min(255, Math.max(0, (value - print * light * own[c]!) / (1 - print))) - value) * sure : value);
    return [rest(r, 0), rest(g, 1), rest(b, 2), a * (1 - print)];
  }), left: thing.left, top: thing.top };
}

/** The things that lie on it and stay, and what is left of the thing to get the new color. `isColor`: it is what partOf gave, all of one color. */
export function keptParts({ keep }: RecolorOptions, thing: Named, isColor = false): { readonly parts: readonly Named[]; readonly rest: Named } {
  const all = (keep === undefined || keep === null ? [] : Array.isArray(keep) ? keep.flat() : [keep]) as readonly Kept[];
  if (all.some((one) => typeof one !== 'string' && (typeof one !== 'object' || one === null || !('data' in one)))) throw new Error('recolor(photo, thing, color, {keep: [patch, \'#2b3f8c\']}): `keep` takes what cutOut or traced gave of that photo, and the color of a print.');
  // `[cap, '#ffffff']` is meant as “the white on the cap”: the thing itself is no part that lies on it.
  const others = all.filter((one) => typeof one === 'string' || isColor || !isAllOf(one, thing));
  if (!others.length && all.length) throw new Error("recolor(photo, thing, color, {keep}): `keep` holds the thing itself, so nothing would get the new color. Name only what stays on it: a print by its color, {keep: ['#ffffff']}, or a patch that was cut out by itself.");
  const said = others.filter((one): one is Named => typeof one !== 'string'), parts = isColor ? said.map((one) => withoutRunning(one, thing)) : said;
  return { parts, rest: others.reduce<Named>((left, one) => (typeof one === 'string' ? withoutPrint(left, one) : left), parts.length ? withoutParts(thing, parts) : thing) };
}
const NEARLY_ALL = 0.97;
function isAllOf(part: Named, thing: Named): boolean {
  let all = 0, left = 0;
  const rest = withoutParts(thing, [part]).data;
  for (let at = 3; at < rest.length; at += 4) { all += thing.data[at]!; left += rest[at]!; }
  return left < all * (1 - NEARLY_ALL);
}

/** An outline by hand is too wide here and there, and a cut-out can carry a strip of the ground. What has the color of the ground and runs on from it, so far into the kept thing as this part of the longer side, is ground; a yellow flower in the middle of a towel is not. */
const RUNS_IN = 0.015, BY_HAND = 0.1, /** So many pixels more for the soft end of such a strip. */ ENDS = 3;
function withoutRunning(kept: Named, ground: Named): Named {
  const own = checkedPicture(kept), { data, height, left, top, width } = ground, cover = new Uint8Array(width * height), isIn = new Uint8Array(width * height), out = own.data.slice(), share = (p: number): number => data[p * 4 + 3]!;
  eachKept(ground, [own], (at, much) => { cover[at / 4] = Math.ceil(much * 255); });
  let edge: number[] = [];
  const all: number[] = [], goOn = (from: readonly number[], least: number): number[] => {
    const found: number[] = [], take = (p: number): void => { if (!isIn[p] && cover[p]! > 0 && share(p) > least) { isIn[p] = 1; found.push(p); all.push(p); } };
    for (const p of from) { const x = p % width; if (x > 0) take(p - 1); if (x < width - 1) take(p + 1); if (p >= width) take(p - width); if (p + width < cover.length) take(p + width); }
    return found;
  };
  for (let p = 0; p < cover.length; p += 1) if (cover[p] === 0 && share(p) > HALF) edge.push(p);
  for (let step = Math.max(2, Math.round(Math.max(width, height) * (isByHand(kept) ? BY_HAND : RUNS_IN))); step > 0 && edge.length; step -= 1) edge = goOn(edge, HALF);
  edge = [...all];
  for (let step = 0; step < ENDS; step += 1) edge = goOn(edge, 0);
  for (const p of all) { const at = ((Math.floor(p / width) + top - own.top) * own.width + p % width + left - own.left) * 4 + 3; out[at] = Math.min(out[at]!, 255 - share(p)); }
  return { ...kept, data: out };
}
/** Calls `at` with each pixel of `of` on which a kept part lies, and how much of it that covers, 0 to 1. */
function eachKept(of: Picture, parts: readonly Named[], at: (index: number, cover: number) => void): void {
  for (const { data, height, left, top, width } of parts.map((one) => checkedPicture(one))) for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = x + left - of.left, v = y + top - of.top, cover = data[(y * width + x) * 4 + 3]! / 255;
    if (cover > 0 && u >= 0 && v >= 0 && u < of.width && v < of.height) at((v * of.width + u) * 4, cover);
  }
}
/** Two cuts of one photo end a little apart, up to this share of its longer side and 3 pixels at least. */
const APART = 0.003, SOFT = 3;
/** The thing without them: their color does not count for its own. Where both end at the ground, a half-covered pixel is theirs and not the thing's other half; where a part lies against the thing, each has its own share. A strip along a kept part that is too thin to be a piece of the thing is theirs, too: colored, it would be a line around what stays. */
function withoutParts(thing: Named, parts: readonly Named[]): Named {
  const { height, width } = thing, data = thing.data.slice(), kept = new Uint8Array(width * height), own = new Uint8Array(width * height);
  eachKept(thing, parts, (at, cover) => { kept[at >> 2] = Math.max(kept[at >> 2]!, Math.round(cover * 255)); });
  let left = width, top = height, right = 0, bottom = 0;
  for (let p = 0; p < own.length; p += 1) { own[p] = data[p * 4 + 3]!; if (kept[p]) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = y + 1; } }
  if (!right) return { ...thing, data };
  const slope = (of: Uint8Array, p: number, x: number): readonly [number, number] => [(x < width - 1 ? of[p + 1]! : of[p]!) - (x ? of[p - 1]! : of[p]!), (of[p + width] ?? of[p]!) - (of[p - width] ?? of[p]!)];
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
    const p = y * width + x, a = own[p]!, k = kept[p]!;
    if (!a || !k) continue;
    const [u, v] = slope(own, p, x), [s, t] = slope(kept, p, x);
    data[p * 4 + 3] = a < 255 && k < 255 && u * s + v * t < 0 ? Math.min(a, 255 - k) : Math.max(0, a - k);
  }
  const px = Math.max(SOFT, Math.round(Math.max(width, height) * APART)), room = px * 3, box = { left: Math.max(0, left - room), top: Math.max(0, top - room), right: Math.min(width, right + room), bottom: Math.min(height, bottom + room) };
  for (const p of stripsAlong(data, kept, width, box, px)) data[p * 4 + 3] = 0;
  return { ...thing, data };
}
/** The pixels of what is left that lie in thin strips along a kept part; a cord that runs on from it is none. */
function stripsAlong(data: Uint8ClampedArray, kept: Uint8Array, wide: number, { bottom, left, right, top }: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }, px: number): number[] {
  const size = { width: right - left, height: bottom - top }, rest = new Uint8Array(size.width * size.height), stays = new Uint8Array(rest.length), at = (p: number): number => (Math.floor(p / size.width) + top) * wide + p % size.width + left;
  for (let p = 0; p < rest.length; p += 1) { const q = at(p); rest[p] = data[q * 4 + 3]!; stays[p] = kept[q]! > 0 ? 1 : 0; }
  const thick = withoutThin(rest, size, px + 1), solid = thick.map((much) => (much >= HALF ? 1 : 0)), toSolid = nearestSet(solid, size, SOFT + 1), toKept = nearestSet(stays, size, px + 1), isThin = new Uint8Array(rest.length), isBeside = new Uint8Array(rest.length);
  for (let p = 0; p < rest.length; p += 1) if (rest[p] && toSolid.far(p) > SOFT * SOFT) { isThin[p] = 1; isBeside[p] = toKept.far(p) <= px * px ? 1 : 0; }
  const all = labelComponents(isThin, size.width, size.height, 8), near = labelComponents(isBeside, size.width, size.height, 8), many = new Map<number, number>();
  for (let p = 0; p < rest.length; p += 1) if (isBeside[p]) many.set(all.labels[p]!, (many.get(all.labels[p]!) ?? 0) + 1);
  const mostly = new Set(all.components.filter(({ id, pixels }) => (many.get(id) ?? 0) > pixels / 2).map(({ id }) => id)), long = new Set(near.components.filter(({ pixels }) => pixels > px * px * 2).map(({ id }) => id)), found: number[] = [];
  for (let p = 0; p < rest.length; p += 1) if (isBeside[p] && (mostly.has(all.labels[p]!) || long.has(near.labels[p]!))) found.push(at(p));
  return found;
}
/** They lie there again as they were in `before`. A pixel that such a part only shares got its share of the new color already, and none of the old one comes back. */
const WHOLLY = 0.95;
export function partsBack(made: Named, before: Picture, parts: readonly Named[]): Named {
  if (!parts.length) return made;
  const data = made.data.slice();
  eachKept(made, parts, (at, cover) => { if (cover > WHOLLY) for (let c = 0; c < 4; c += 1) data[at + c] = data[at + c]! + (before.data[at + c]! - data[at + c]!) * cover; });
  return { ...made, data };
}
