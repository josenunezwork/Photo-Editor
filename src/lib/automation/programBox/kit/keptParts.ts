/** What lies on a thing and is to stay as it is while the thing gets a new color: a patch, a label, a cord; or a print, by its color. */
import { change, checkedPicture, readColor, type Picture } from './pictures';
import type { Named } from './setting';

export interface RecolorOptions { readonly keep?: Named | string | readonly (Named | string)[] }
type Tone = readonly [number, number, number];

/** A print is told by its color where that is so much nearer than the color of the thing, in all its light and shade. */
const FROM = 0.42, OVER = 0.2, SHADE = [0.35, 1.4] as const;
const EACH = 7, LEAST = 20;
/** Nearer than this to the color of the thing nobody can tell its pixels from the thing. */
const TOLD_APART = 26;

const apart = (one: Tone, other: Tone): number => { const [r, g, b] = [one[0] - other[0], one[1] - other[1], one[2] - other[2]]; return Math.hypot((r * 0.3 + g * 0.59 + b * 0.11) * 0.7, (r - g) * 0.8, (b - g) * 0.8); };
/** To a color in the shade or light that fits best. */
const toShaded = (one: Tone, color: Tone): number => { const long = color.reduce((sum, value) => sum + value * value, 0) || 1, by = Math.min(SHADE[1], Math.max(SHADE[0], one.reduce((sum, value, c) => sum + value * color[c]!, 0) / long)); return apart(one, [color[0] * by, color[1] * by, color[2] * by]); };

/** The pixels of a thing that have the color of its print. */
function printOf(thing: Named, color: string): Named {
  const { data } = checkedPicture(thing), said = readColor(color), some: Tone[] = [];
  for (let at = 0; at < data.length; at += EACH * 4) if (data[at + 3]! > 250) some.push([data[at]!, data[at + 1]!, data[at + 2]!]);
  const middle = (all: readonly Tone[]): Tone => { const [r, g, b] = [0, 1, 2].map((c) => all.map((one) => one[c]!).sort((a, b) => a - b)[all.length >> 1] ?? 0); return [r!, g!, b!]; };
  // The named color was read off a small picture: the pixels near it say what it really is.
  const main = middle(some), near = some.filter((one) => apart(one, said) < toShaded(one, main) * 0.7), own = near.length >= LEAST && toShaded(said, main) >= TOLD_APART ? middle(near) : said;
  if (toShaded(own, main) < TOLD_APART) throw new Error(`recolor(…, {keep: ['${color}']}): that is nearly the color of the thing itself, so its pixels cannot be told apart. Cut out what carries it, a patch or a label, with \`cutOut\` or \`traced\`, and keep that.`);
  return { ...change(thing, (r, g, b, a) => { const to = toShaded([r, g, b], main), from = apart([r, g, b], own); return [r, g, b, a * Math.min(1, Math.max(0, (to / Math.max(1e-6, to + from) - FROM) / OVER))]; }), left: thing.left, top: thing.top };
}

export function keptParts({ keep }: RecolorOptions, thing: Named): readonly Named[] {
  const all = keep === undefined ? [] : Array.isArray(keep) ? keep as readonly (Named | string)[] : [keep as Named | string];
  if (all.some((one) => typeof one !== 'string' && (typeof one !== 'object' || one === null || !('data' in one)))) throw new Error('recolor(photo, thing, color, {keep: [patch, \'#2b3f8c\']}): `keep` takes what cutOut or traced gave of that photo, and the color of a print.');
  const things = all.filter((one): one is Named => typeof one !== 'string'), rest = things.length ? withoutParts(thing, things) : thing;
  return [...things, ...all.flatMap((one) => (typeof one === 'string' ? [printOf(rest, one)] : []))];
}
/** Calls `at` with each pixel of `of` on which a kept part lies, and how much of it that covers, 0 to 1. */
function eachKept(of: Picture, parts: readonly Named[], at: (index: number, cover: number) => void): void {
  for (const { data, height, left, top, width } of parts.map((one) => checkedPicture(one))) for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = x + left - of.left, v = y + top - of.top, cover = data[(y * width + x) * 4 + 3]! / 255;
    if (cover > 0 && u >= 0 && v >= 0 && u < of.width && v < of.height) at((v * of.width + u) * 4, cover);
  }
}
/** The thing without them: their color does not count for its own. */
export function withoutParts(thing: Named, parts: readonly Named[]): Named {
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
