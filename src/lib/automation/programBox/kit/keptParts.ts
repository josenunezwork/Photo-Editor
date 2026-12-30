/** What lies on a thing and is to stay as it is while the thing gets a new color: a patch, a label, a cord; or a print, by its color. */
import { change, checkedPicture, readColor, type Picture } from './pictures';
import type { Named } from './setting';

export interface RecolorOptions { readonly keep?: Named | string | readonly (Named | string)[]; /** Only with a place: where the ground shows through a thing. */ readonly gaps?: unknown }
type Tone = readonly [number, number, number];

/** A print is told by its color where that is so much nearer than the color of the thing, in all its light and shade. */
const FROM = 0.42, OVER = 0.2, SHADE = [0.35, 1.4] as const;
const EACH = 7, LEAST = 20;
/** Nearer than this to the color of the thing nobody can tell its pixels from the thing. */
const TOLD_APART = 26;

const apart = (one: Tone, other: Tone): number => { const [r, g, b] = [one[0] - other[0], one[1] - other[1], one[2] - other[2]]; return Math.hypot((r * 0.3 + g * 0.59 + b * 0.11) * 0.7, (r - g) * 0.8, (b - g) * 0.8); };
/** To a color in the shade or light that fits best. */
const toShaded = (one: Tone, color: Tone): number => { const long = color.reduce((sum, value) => sum + value * value, 0) || 1, by = Math.min(SHADE[1], Math.max(SHADE[0], one.reduce((sum, value, c) => sum + value * color[c]!, 0) / long)); return apart(one, [color[0] * by, color[1] * by, color[2] * by]); };

/** A fine print and its thing share most pixels. So far off a mixture of both nothing else is meant; so much of the print or of the thing is noise; and so strongly a mixture is held to the light of both, where print and thing differ in light alone. */
const MIXED = [10, 30] as const, NOISE = 0.12, HELD = 40 ** 2, TURNS = 3;
/** How much of a pixel is print, 0 to 1, in which light it lies, and how far it is off such a mixture. */
function shareOf(one: Tone, print: Tone, main: Tone): { readonly share: number; readonly light: number; readonly off: number } {
  const dot = (a: Tone, b: Tone): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], pp = dot(print, print) + HELD, mm = dot(main, main) + HELD, pm = dot(print, main) + HELD, p1 = dot(print, one) + HELD, m1 = dot(main, one) + HELD, det = pp * mm - pm * pm;
  let p = det > 1 ? (p1 * mm - m1 * pm) / det : 0, m = det > 1 ? (m1 * pp - p1 * pm) / det : m1 / mm;
  if (p < 0) { p = 0; m = m1 / mm; } else if (m < 0) { m = 0; p = p1 / pp; }
  const light = p + m;
  return { light, off: apart(one, [print[0] * p + main[0] * m, print[1] * p + main[1] * m, print[2] * p + main[2] * m]), share: Math.min(1, Math.max(0, (p / Math.max(1e-6, light) - NOISE) / (1 - 2 * NOISE))) };
}

/** Pink on red is halfway from the thing to white, as each gleam on it is: on the rim of the thing it counts for a gleam. A print that is nearly white itself is none, and on black or gray cloth a gray print stands out from the few gleams. */
const PALE = [0.15, 0.75] as const, STRONG = 60;
function isGleam(print: Tone, main: Tone): boolean {
  const way = main.map((value) => 255 - value), by = way.reduce((sum, value, c) => sum + value * (print[c]! - main[c]!), 0) / Math.max(1, way.reduce((sum, value) => sum + value * value, 0));
  return Math.max(...main) - Math.min(...main) > STRONG && by > PALE[0] && by < PALE[1] && apart(print, [main[0] + way[0]! * by, main[1] + way[1]! * by, main[2] + way[2]! * by]) < TOLD_APART;
}

/** 1 within so many pixels of a sure one, 0 from twice as far on: elsewhere it is shade or a gleam that looks like a mixture. */
const BESIDE = 250, /** The rim of a thing is wider: light runs round it. */ RIM = 90;
function besideOf(isSure: Uint8Array, width: number, height: number, part = BESIDE): Float32Array {
  const reach = Math.max(2, Math.round(Math.max(width, height) / part)), far = Float32Array.from(isSure, (one) => (one ? 0 : Infinity)), near = (p: number, q: number): void => { if (far[q]! + 1 < far[p]!) far[p] = far[q]! + 1; };
  for (let p = 0; p < far.length; p += 1) { if (p % width) near(p, p - 1); if (p >= width) near(p, p - width); }
  for (let p = far.length - 1; p >= 0; p -= 1) { if (p % width < width - 1) near(p, p + 1); if (p < far.length - width) near(p, p + width); }
  return far.map((one) => Math.min(1, Math.max(0, 2 - one / reach)));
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
  const { height, width } = thing, isSure = new Uint8Array(width * height);
  for (let at = 0; at < isSure.length; at += 1) isSure[at] = data[at * 4 + 3]! > 128 && nearerOf([data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!]) === 1 ? 1 : 0;
  const beside = besideOf(isSure, width, height), rim = isGleam(said, first) ? besideOf(Uint8Array.from(isSure, (_, at) => { const x = at % width; return x === 0 || x === width - 1 || at < width || at >= isSure.length - width || data[at * 4 + 3]! < 128 ? 1 : 0; }), width, height, RIM) : null;
  return { ...thing, ...change(thing, (r, g, b, a, x, y) => {
    const one: Tone = [r, g, b], { light, off, share } = shareOf(one, own, main), nearer = nearerOf(one);
    const sure = light < SHADE[0] ? 0 : Math.min(1, Math.max(0, (MIXED[1] - off) / (MIXED[1] - MIXED[0]))) * beside[(y - thing.top) * width + x - thing.left]!, print = (nearer + (share - nearer) * sure) * (1 - (rim?.[(y - thing.top) * width + x - thing.left] ?? 0)), rest = (value: number, c: number): number => (print < 1 ? value + (Math.min(255, Math.max(0, (value - print * light * own[c]!) / (1 - print))) - value) * sure : value);
    return [rest(r, 0), rest(g, 1), rest(b, 2), a * (1 - print)];
  }), left: thing.left, top: thing.top };
}

/** The things that lie on it and stay, and what is left of the thing to get the new color. */
export function keptParts({ keep }: RecolorOptions, thing: Named): { readonly parts: readonly Named[]; readonly rest: Named } {
  const all = keep === undefined || keep === null ? [] : [keep].flat(2) as (Named | string)[];
  if (all.some((one) => typeof one !== 'string' && (typeof one !== 'object' || one === null || !('data' in one)))) throw new Error('recolor(photo, thing, color, {keep: [patch, \'#2b3f8c\']}): `keep` takes what cutOut or traced gave of that photo, and the color of a print.');
  const parts = all.filter((one): one is Named => typeof one !== 'string');
  return { parts, rest: all.reduce<Named>((left, one) => (typeof one === 'string' ? withoutPrint(left, one) : left), parts.length ? withoutParts(thing, parts) : thing) };
}
/** Calls `at` with each pixel of `of` on which a kept part lies, and how much of it that covers, 0 to 1. */
function eachKept(of: Picture, parts: readonly Named[], at: (index: number, cover: number) => void): void {
  for (const { data, height, left, top, width } of parts.map((one) => checkedPicture(one))) for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = x + left - of.left, v = y + top - of.top, cover = data[(y * width + x) * 4 + 3]! / 255;
    if (cover > 0 && u >= 0 && v >= 0 && u < of.width && v < of.height) at((v * of.width + u) * 4, cover);
  }
}
/** The thing without them: their color does not count for its own. */
function withoutParts(thing: Named, parts: readonly Named[]): Named {
  const data = thing.data.slice();
  eachKept(thing, parts, (at, cover) => { data[at + 3] = data[at + 3]! * (1 - cover); });
  return { ...thing, data };
}
/** They lie there again as they were in `before`. */
export function partsBack(made: Named, before: Picture, parts: readonly Named[]): Named {
  const data = made.data.slice();
  eachKept(made, parts, (at, cover) => { for (let c = 0; c < 4; c += 1) data[at + c] = data[at + c]! + (before.data[at + c]! - data[at + c]!) * cover; });
  return { ...made, data };
}
