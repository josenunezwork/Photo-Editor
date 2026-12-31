/**
 * Lettering on a photo that looks set by hand: a program says the words and what has to stay free, and size, place, color and
 * contrast come from the photo. Each command gives the whole picture back, and remembers what is taken, so that the next one keeps off it.
 */
import type { Lettering } from '@/lib/automation/programBox/kit/folder';
import { blankPicture, checkedPicture, inRange, readColor, type Box, type Picture, type Rgb } from '@/lib/automation/programBox/kit/pictures';
import { apartOf, clamp, disc, letter, line, paint, rounded, shape, sided, softShadow, wider, without, type Apart, type Shape } from './paint';
import { around, Calm, findPlace, marginOf, meet, type Face, type Found, type Near, type Wanted } from './place';
import { between, fromHsl, lightOf, mean, readable, reads, samples, toHsl, tonesOf, type Tones } from './tones';
import { breaksOf, looseOf, Type, typeset, type Align, type Block, type Cell, type Look, type Row } from './type';

/** `misfits`: what may not be good, in words; not there when nothing is to be said. It does not go along into a copy. */
export type Lettered = Picture & { readonly misfits?: readonly string[] };
export type Letters = (text: string, how: Lettering) => Picture | null;
type Outline = readonly (readonly number[])[];
export type Kept = Box | readonly number[] | Outline | Picture;
export interface Free { /** What stays free of lettering: the goods, faces, print. */ readonly keep?: Kept | readonly Kept[]; readonly look?: Look; readonly at?: string; readonly color?: string; /** Against a place of the photo instead of `at`. */ readonly near?: Near; /** Takes what is painted by itself, too. */ readonly apart?: (made: Apart) => void }

const taken = new WeakMap<object, readonly Box[]>();
const isFour = (value: readonly unknown[]): boolean => value.length === 4 && value.every((one) => typeof one === 'number' && Number.isFinite(one));
/** An outline as flat boxes one below the other, so that the empty corners beside a slanting thing stay free for words. */
function slices(outline: Outline): Box[] {
  const ys = outline.map(([, y]) => y!), top = Math.min(...ys), tall = (Math.max(...ys) - top) / 12 || 1;
  return [...Array(12).keys()].flatMap((n) => {
    const from = top + n * tall, to = from + tall, xs = outline.flatMap(([x1, y1], at) => {
      const [x2, y2] = outline[(at + 1) % outline.length]!, low = Math.max(from, Math.min(y1!, y2!)), high = Math.min(to, Math.max(y1!, y2!));
      if (low > high) return [];
      return y1 === y2 ? [x1!, x2!] : [low, high].map((y) => x1! + (x2! - x1!) * (y - y1!) / (y2! - y1!));
    });
    return xs.length ? [{ left: Math.min(...xs), right: Math.max(...xs), top: from, bottom: to }] : [];
  });
}
/** The same for what was cut out: it knows its outline itself. All of it where nothing of it is clear. For a badge, which fits into a corner beside it; whoever points at a thing or measures it asks for all of it. */
function covered({ data, height, left, top, width }: Picture): Box[] {
  const tall = Math.max(1, Math.ceil(height / 12)), all = Array.from({ length: Math.ceil(height / tall) }, (_, n) => {
    const from = n * tall, to = Math.min(height, from + tall);
    let first = width, last = -1;
    for (let y = from; y < to; y += 1) {
      for (let x = 0; x < first; x += 1) if (data[(y * width + x) * 4 + 3]! > 32) first = x;
      for (let x = width - 1; x > last; x -= 1) if (data[(y * width + x) * 4 + 3]! > 32) last = x;
    }
    return last < first ? [] : [{ left: left + first, right: left + last + 1, top: top + from, bottom: top + to }];
  }).flat();
  return all.length ? all : [{ left, top, right: left + width, bottom: top + height }];
}
function boxesOf(value: unknown): Box[] {
  if (Array.isArray(value)) {
    const list = value as readonly unknown[];
    if (isFour(list)) { const [left, top, right, bottom] = list as [number, number, number, number]; return [{ left, top, right, bottom }]; }
    if (list.length > 2 && list.every((one): one is readonly [number, number] => Array.isArray(one) && one.length === 2 && one.every((n) => typeof n === 'number'))) return slices(list as Outline);
    return list.flatMap(boxesOf);
  }
  const { bottom, data, height, left, right, top, width } = (value ?? {}) as Record<string, number>;
  if (data !== undefined) return [{ left: left!, top: top!, right: left! + width!, bottom: top! + height! }];
  if (![left, top, right, bottom].every((one) => typeof one === 'number' && Number.isFinite(one))) throw new Error('keep takes places of that photo: seen(photo, [left, top, right, bottom]), what cutOut gave, or a list of these.');
  return [{ left: left!, top: top!, right: right!, bottom: bottom! }];
}

export interface Desk { readonly out: Picture; readonly keep: readonly Box[]; readonly things: readonly Box[]; readonly calm: Calm; readonly tones: Tones; readonly type: Type; readonly size: number; readonly isFace: boolean; readonly near?: Near }
/** A copy to paint on, and what the photo itself says. */
export function deskOf(letters: Letters, photo: Picture, { apart, keep, look = 'modern', near }: Free, called: string): Desk {
  const { data, height, width } = checkedPicture(photo), before = taken.get(photo) ?? [];
  if (look !== 'modern' && look !== 'classic') throw new Error(`look is 'modern' or 'classic', not ${String(look)}.`);
  if (keep === undefined && !before.length) throw new Error(`${called} needs keep: the places nothing may lie on, the goods, faces and print: { keep: seen(photo, [left, top, right, bottom]) } or a list of these; [] when the photo is only ground.`);
  const things = keep === undefined ? before : [...before, ...boxesOf(keep)];
  const isFace = (photo as Face).isFace === true, out = { width, height, left: photo.left, top: photo.top, data: data.slice(), ...(isFace ? { isFace } : {}) };
  if (apart) { const two = { over: blankPicture(width, height), under: { ...photo, data: data.slice() } }; apartOf.set(out, two); apart(two); }
  return { out, ...(near ? { near } : {}), keep: things, things, calm: new Calm(photo), tones: tonesOf(photo, things), type: new Type(letters, look), size: Math.sqrt(width * height), isFace };
}
export function done({ keep, out }: Desk, used: readonly Box[], misfits: readonly string[] = []): Lettered { taken.set(out, [...keep, ...used]); return misfits.length ? Object.defineProperty(out, 'misfits', { value: misfits }) : out; }
/** The smallest letters that are still easy to read where the whole picture is seen, as a share of its size. */
const FINE = 0.026, TOO_SMALL = 0.02, /** Of what `Calm` finds to be seen in a place. */ ACROSS = 0.04;
/** Of `reads`, on the worst tenth of the ground. */
const CLEAR = 0.4;
const saidOf = (text: string): string => (text.length > 40 ? `${text.slice(0, 38).trimEnd()}…` : text);
function misfitsOf({ calm, isFace, size }: Desk, found: Found, isClear = true): string[] {
  const { block, isBeside, isMiddle, unit } = found, isAcross = isMiddle && !isFace && calm.at(found).over > ACROSS, small = block.pieces.filter((one) => one.size * unit < size * TOO_SMALL);
  return [...(small.length ? [`“${saidOf(small.map(({ text }) => text).join(' '))}” is very small and hard to read: shorten the words, or set them with {as: 'strip'} under the photo`] : []), ...(isBeside ? ['The middle is taken by what has to stay free, so the words do not stand in the middle: leave that out of keep to have them on it, or name another place with at'] : []), ...(isAcross ? ['The words lie across something that is to be seen there: look whether they read, and hide nothing that counts'] : []), ...(isClear ? [] : ['The ground behind the words is restless or as dark as they are, and they may be hard to read there: another place, a color of their own, or {as: \'strip\'} is clearer'])];
}
export const wordsOf = (value: unknown, called: string): string => { if (typeof value !== 'string' && typeof value !== 'number' || !String(value).trim()) throw new Error(`${called} needs its words.`); return typeset(String(value).trim()); };
const MONEY = /\p{Sc}|(?<!\p{L})(?:EUR|USD|GBP|CHF|kr|Rs)(?!\p{L})/u, MONEY_ALONE = /^(?:\p{L}{0,2}\p{Sc}|EUR|USD|GBP|CHF|kr\.?|Rs\.?)$/u;
export const isAmount = (word: string): boolean => /\d/u.test(word) && !/\p{L}{3,}/u.test(word.replace(MONEY, ''));
/** Its words, a currency in front of its number as one with it. */
const wordsIn = (text: string): string[] => text.split(/\s+/u).reduce<string[]>((all, one) => (/^\d/u.test(one) && MONEY_ALONE.test(all.at(-1) ?? '') ? [...all.slice(0, -1), `${all.at(-1)!} ${one}`] : [...all, one]), []);
/** Not every number is a price: “100 % cotton” and “Since 1974” are words. */
const hasPrice = (words: readonly string[]): boolean => words.every(isAmount) || words.some(isAmount) && words.some((one) => MONEY.test(one) || /\d[.,]\d{2}(?!\d)/u.test(one));

/** The ground's darkest and brightest part below lettering, of which only a tenth is worse, or less. */
function groundsOf(photo: Picture, box: Box, worse = 0.1): { readonly low: number; readonly high: number } {
  const all = samples(photo, box).map(lightOf).sort((one, other) => one - other);
  return { low: all[Math.floor(all.length * worse)] ?? 0, high: all[Math.floor(all.length * (1 - worse))] ?? 1 };
}
interface Ink { readonly ink: Rgb; readonly isDark: boolean; /** How well it reads where it reads worst. */ readonly worst: number }
/** The light of a face comes back over what is set on it, and where it is brightest it swallows light letters. */
const FADES = 0.06;
/** Dark or light letters, whichever reads better at all these places. */
function inkOn({ isFace, out, tones: { dark, light } }: Desk, boxes: readonly Box[], own?: Rgb, worse?: number): Ink {
  const grounds = boxes.map((box) => groundsOf(out, box, worse)), low = Math.min(...grounds.map((one) => one.low)), high = Math.max(...grounds.map((one) => one.high));
  const asDark = reads(lightOf(own ?? dark), low), asLight = reads(lightOf(own ?? light), high), isDark = own ? lightOf(own) < 0.35 : asDark > asLight - (isFace ? FADES : 0);
  return { isDark, ink: own ?? (isDark ? dark : light), worst: Math.max(0, isDark ? asDark : asLight) };
}
/** For words that lie on the photo. A ground they would not read on goes evenly darker or lighter toward the nearest edge of the photo, as light falls off, and never over what stays free. */
export function inkFor(desk: Desk, box: Found, own?: Rgb): { readonly ink: Rgb; readonly isClear: boolean } {
  const { calm, keep, out } = desk, { isMiddle = false, unit } = box, { ink, isDark, worst } = inkOn(desk, [box], own), rough = calm.at(box).rough, isPool = isMiddle || desk.isFace, need = isPool ? CLEAR : unit > desk.size * 0.05 ? 0.48 : 0.52, isRough = rough > 0.09;
  if (worst >= need && (!isRough || isPool)) return { ink, isClear: true };
  const [h, s] = toHsl(mean(samples(out, box))), veil = fromHsl(h, Math.min(s, 0.5), isDark ? 0.95 : 0.07), over = lightOf(veil), { high, low } = groundsOf(out, box), ground = isDark ? low : high;
  let share = isRough && !isPool ? 0.35 : 0.1;
  while (share < 0.65 && reads(lightOf(ink), ground + (over - ground) * share) < need + 0.04) share += 0.04;
  const soft = Math.max((box.bottom - box.top) * 0.9, marginOf(out) * 3);
  const isClear = (): boolean => inkOn(desk, [box], ink).worst >= CLEAR;
  if (isPool) {
    // No light falls off toward the middle, or toward the edge of a face: there it is a soft pool around the words, gone before any edge.
    const wide = Math.min(soft, box.left, box.top, out.width - box.right, out.height - box.bottom), pool = rounded(box, (box.bottom - box.top) / 2);
    paint(out, wider(box, wide), veil, (x, y) => { const off = 1 - clamp(pool(x, y) / wide); return off * off * (3 - 2 * off) * share; }, true);
    return { ink, isClear: isClear() };
  }
  // How far a place lies past the words, seen from each edge of the photo.
  const ways: readonly { readonly past: Shape; readonly zone: Box }[] = [
    { past: (_, y) => y - box.bottom, zone: { left: 0, right: out.width, top: 0, bottom: box.bottom + soft } }, { past: (_, y) => box.top - y, zone: { left: 0, right: out.width, top: box.top - soft, bottom: out.height } },
    { past: (x) => x - box.right, zone: { left: 0, right: box.right + soft, top: 0, bottom: out.height } }, { past: (x) => box.left - x, zone: { left: box.left - soft, right: out.width, top: 0, bottom: out.height } }];
  const area = ({ bottom, left, right, top }: Box): number => Math.max(0, right - left) * Math.max(0, bottom - top), cost = (zone: Box): number => area(zone) + 3 * keep.reduce((sum, one) => sum + area({ left: Math.max(one.left, zone.left), right: Math.min(one.right, zone.right), top: Math.max(one.top, zone.top), bottom: Math.min(one.bottom, zone.bottom) }), 0);
  // From the side only beside a tall block: behind one line it would look like a curtain.
  const { past, zone } = ways.slice(0, box.bottom - box.top > out.height * 0.3 ? 4 : 2).reduce((one, other) => (cost(other.zone) < cost(one.zone) ? other : one)), edge = marginOf(out) * 2.5;
  paint(out, zone, veil, (x, y) => {
    const off = 1 - clamp(past(x, y) / soft);
    let most = off * off * (3 - 2 * off);
    for (const { bottom, left, right, top } of most ? keep : []) { const far = clamp(Math.hypot(Math.max(left - x, x - right, 0), Math.max(top - y, y - bottom, 0)) / edge); most *= 0.3 + 0.7 * far * far * (3 - 2 * far); }
    return most * share;
  }, true);
  return { ink, isClear: isClear() };
}
/** For small names and sizes: the color of their lines, and small paper labels below the words where the ground is too restless for them. */
export function smallInk(desk: Desk, labels: readonly Box[], strips: readonly Box[], unit: number, own?: Rgb): { readonly ink: Rgb; readonly words: Rgb } {
  const { ink, worst } = inkOn(desk, labels, own), { dark, light } = desk.tones;
  if (worst >= 0.45 && !labels.some((box) => desk.calm.at(box).rough > 0.12)) return { ink, words: ink };
  for (const label of labels) { const box = wider(label, unit * 0.42, unit * 0.3); shape(desk.out, box, light, rounded(box, Math.min(unit * 0.42, (box.bottom - box.top) / 2)), 0.95); }
  return { ink: own ?? (strips.length ? inkOn(desk, strips).ink : light), words: own && reads(lightOf(own), lightOf(light)) > 0.5 ? own : dark };
}

export function setBlock(desk: Desk, { block, unit }: Pick<Found, 'block' | 'unit'>, left: number, top: number, color: Rgb, accent: Rgb = color): void {
  for (const { cell, left: x, picture, top: y } of desk.type.draw(block, unit, left, top)) letter(desk.out, picture, x, y, cell.role === 'accent' ? accent : color);
  for (const { base, ink, isStruck, size, x } of block.pieces) if (isStruck) {
    const y = top + (base - size * 0.34) * unit, from = left + (x + (ink.left - 0.06) * size) * unit, to = left + (x + (ink.right + 0.06) * size) * unit, thick = Math.max(1.5, size * unit * 0.055);
    shape(desk.out, { left: from, right: to, top: y - thick, bottom: y + thick }, color, line(from, y, to, y, thick));
  }
}
const noRoom = (called: string): Error => new Error(`${called}: there is no free place for these words beside what has to stay free. Give keep only what must not be covered, shorten the words, or take write(photo, lines, {as: 'strip', keep}), which puts them on a strip under the photo.`);
function find(desk: Desk, called: string, wanted: Wanted): Found {
  const found = findPlace(desk.out, desk.calm, desk.keep, { ...wanted, near: desk.near, at: wanted.at ?? (desk.isFace && !desk.keep.length ? 'middle' : undefined) });
  if (!found) throw noRoom(called);
  return found;
}

/** Large is large, also where no part of the photo is calm. Where there is only room for small words, the program hears of it. */
function findLarge(desk: Desk, called: string, wanted: Wanted): Found {
  const found = [0.08, 0.055].reduce<Found | null>((one, least) => one ?? findPlace(desk.out, desk.calm, desk.keep, { ...wanted, near: desk.near, least: desk.size * least }), null);
  if (!found) throw new Error(`${called}: no free place here is large enough for big words. Give a slanting or round thing in keep as an outline, seen(photo, [[x, y], …]), so that its empty corners are free, and leave out at; or take write(photo, lines, {as: 'strip', keep}), which sets them large on a strip under the photo.`);
  return found;
}

export interface Write extends Free { /** As a poster has it: as large as there is room. */ readonly big?: boolean; /** As a caption has it: one small line. */ readonly small?: boolean; /** Every line counts the same: two languages, a verse. */ readonly even?: boolean; /** Its letters bold. */ readonly bold?: boolean }
/** What stands below a title, in heights of its letters: larger where the title itself is small. */
const SECOND = [0.44, 0.6, 0.8];
type Entry = string | readonly string[];
/** A title with what belongs below it, or a list whose second words stand in a column. */
export function write(letters: Letters, photo: Picture, text: Entry | readonly Entry[], how: Write = {}): Lettered {
  const called = 'write(photo, [title, line], {keep})', desk = deskOf(letters, photo, how, called), entries = (Array.isArray(text) ? text : [text]) as readonly Entry[];
  if (!entries.length) throw new Error(`${called} needs its words.`);
  const isList = (entry: Entry): entry is readonly string[] => Array.isArray(entry), hasTitle = !isList(entries[0]!), only = entries.every(isList), { big = false, bold = false, color, even = false, small = false } = how;
  const rowsOf = (title: readonly string[], lines: number, second: number): Row[] => [
    ...title.map((one): Row => ({ cells: [{ text: one, size: 1, weight: bold ? 700 : big || how.look === 'classic' ? 600 : 500 }] })),
    ...entries.slice(hasTitle ? 1 : 0).flatMap((entry, n): Row[] => {
      const size = only || even ? 1 : Math.max(second, isList(entry) ? 0.6 : 0), gap = even ? 0.22 : n || !hasTitle ? size * (isList(entry) ? 0.5 : 0.18) : 0.34;
      if (isList(entry)) return [{ isList: true, gap, cells: entry.slice(0, 2).map((one, at) => ({ text: wordsOf(one, called), size, weight: bold ? 700 : at ? 600 : 500 })) }];
      const line = wordsOf(entry, called), broken = breaksOf(line, line.length > 22 ? 3 : 1);
      return broken[Math.min(lines, broken.length) - 1]!.map((one, at) => ({ gap: at ? 0.04 : gap, cells: [{ text: one, size, weight: bold ? 700 : big && even ? 600 : 500 }] }));
    })];
  const titles = hasTitle ? breaksOf(wordsOf(entries[0], called)) : [[]], aligns: readonly Align[] = how.at?.includes('left') ? ['left'] : only ? ['left'] : desk.isFace ? ['center'] : ['left', 'center'];
  const blocks = titles.flatMap((title) => (entries.length > 1 && !only ? [1, 2] : [1]).flatMap((lines) => (entries.length > 1 && !only && !even ? SECOND : SECOND.slice(0, 1)).flatMap((second) => aligns.map((align) => desk.type.block(rowsOf(title, lines, second), align)))));
  const most = desk.size * (only ? 0.05 : small ? 0.036 : big ? 0.15 : even ? 0.06 : desk.isFace ? 0.2 : 0.09), least = Math.max(12, desk.size * (only || small || even ? 0.024 : 0.032)), wanted: Wanted = { blocks, most, least, wide: big || small || even ? 0.88 : 0.6, large: big ? 2 : 1, perLine: small || even ? 0.5 : big ? 0.16 : 0.07, calm: big ? 1.2 : 1, at: how.at, fine: [desk.size * FINE, desk.size * TOO_SMALL] };
  const found = big ? findLarge(desk, called, wanted) : find(desk, called, wanted);
  const { ink, isClear } = inkFor(desk, found, color ? readColor(color) : undefined);
  setBlock(desk, found, found.left, found.top, ink);
  return done(desk, [found], misfitsOf(desk, found, isClear));
}

/** Words of a price or an offer, its number large. Small words before it stand above, the ones after it below. */
function offerRows(text: string, isRound: boolean): Row[] {
  const words = wordsIn(text), at = words.findIndex(isAmount), small = (some: readonly string[]): Row[] => (some.length ? [{ gap: 0.02, cells: [{ text: some.join(' '), size: isRound ? 0.5 : 0.42, weight: 600 }] }] : []);
  return at < 0 ? [] : [...small(words.slice(0, at)), { gap: 0.02, cells: [{ text: words[at]!, size: 1, weight: 700 }] }, ...small(words.slice(at + 1))];
}
/** A color for a patch that lies on the photo, and one for the letters on it. */
function patchTones({ out, tones }: Desk, box: Box, color: string | undefined): readonly [Rgb, Rgb] {
  const ground = lightOf(mean(samples(out, box))), own = color ? readColor(color) : tones.accent, base = own ?? (ground > 0.18 ? tones.dark : tones.light);
  const seen = color || between(lightOf(base), ground) > 1.6 ? base : ground > 0.18 ? tones.dark : tones.light, bright = lightOf(seen);
  if (between(bright, 1) >= 4) return [seen, [255, 255, 255]];
  if (between(bright, lightOf(tones.dark)) >= 6) return [seen, tones.dark];
  return [readable(seen, 1, 4) ?? tones.dark, [255, 255, 255]];
}

export interface Badge extends Free { readonly shape?: 'round' | 'label'; /** Small on purpose, and so nearly always the same size: for a whole set. */ readonly small?: boolean }
/** Of the usual largest size: about a ninth of the photo wide. A larger one had no room on two of eight photos and came out in three sizes. */
const SMALL_BADGE = 0.5;
/** One badge for a whole set: its size and its corner as on the others, else smaller there, else as large in another corner. Few photos of a set need more than the first. */
const SMALL_FIRST = (at?: string): readonly (readonly [least: number, at: string | undefined])[] => [[0.9, at], [0.55, at], [0.9, undefined], [0.55, undefined]];
const isCut = (one: unknown): one is Picture => typeof one === 'object' && one !== null && 'data' in one;
export function badge(letters: Letters, photo: Picture, text: string, given: Badge = {}): Lettered {
  const { keep } = given, how: Badge = isCut(keep) ? { ...given, keep: covered(keep) } : Array.isArray(keep) && (keep as readonly unknown[]).some(isCut) ? { ...given, keep: (keep as readonly Kept[]).flatMap((one) => (isCut(one) ? covered(one) : [one])) } : given;
  const called = "write(photo, words, {as: 'badge', keep})", desk = deskOf(letters, photo, how, called), words = wordsOf(text, called), offer = offerRows(words, true), isRound = how.shape ? how.shape === 'round' : offer.length > 0;
  if (how.shape !== undefined && how.shape !== 'round' && how.shape !== 'label') throw new Error(`shape is 'round' or 'label', not ${String(how.shape)}.`);
  const plain = (lines: readonly string[]): Row[] => lines.map((one) => ({ cells: [{ text: one, size: 1, weight: 600 }] }));
  // In a circle the corners of the words count, in a label their sides.
  const blocks = (isRound ? offer.length ? [offer] : breaksOf(words).map(plain) : [plain([words])]).map((rows) => desk.type.block(rows, 'center'));
  if (isRound) {
    const radius = (block: Block): number => Math.hypot(block.width * 0.92, block.height) / 2 * 1.32, [block] = blocks.sort((one, other) => radius(one) - radius(other)), r = radius(block!), most = desk.size * 0.105 * (how.small ? SMALL_BADGE : 1);
    const box: Block = { ...block!, width: 2, height: 2 }, inCorner = (least: number, at = how.at): Wanted => ({ blocks: [box], most, least: most * least, at, isCorner: true, calm: 0.4 }), found = (how.small ? SMALL_FIRST(how.at) : []).reduce<Found | null>((one, [least, at]) => one ?? findPlace(desk.out, desk.calm, desk.keep, { ...inCorner(least), at }), null) ?? find(desk, called, inCorner(0.55)), unit = found.unit / r, cx = (found.left + found.right) / 2, cy = (found.top + found.bottom) / 2;
    const [ground, ink] = patchTones(desk, found, how.color);
    shape(desk.out, found, ground, disc(cx, cy, found.unit));
    setBlock(desk, { block: block!, unit }, cx - block!.width * unit / 2, cy - block!.height * unit / 2, ink);
    return done(desk, [found], misfitsOf(desk, { ...found, block: block!, unit }));
  }
  const pad = [0.95, 0.72] as const, found = find(desk, called, { blocks, most: desk.size * 0.05 * (how.small ? SMALL_BADGE : 1), least: desk.size * 0.026, at: how.at, isCorner: true, calm: 0.4, pad }), [ground, ink] = patchTones(desk, found, how.color);
  shape(desk.out, found, ground, rounded(found, (found.bottom - found.top) / 2));
  setBlock(desk, found, found.left + pad[0] * found.unit, found.top + pad[1] * found.unit, ink);
  return done(desk, [found], misfitsOf(desk, found));
}

export interface Price extends Free { /** The price before, struck through. */ readonly was?: string; /** On a paper tag. */ readonly tag?: boolean; readonly big?: boolean }
export function price(letters: Letters, photo: Picture, text: string, how: Price = {}): Lettered {
  const called = "write(photo, '$24.00', {as: 'price', keep})", desk = deskOf(letters, photo, how, called), words = wordsIn(wordsOf(text, called)), main = words.findIndex(isAmount), { big = false, tag = false, was } = how, isWords = main < 0 || tag && was === undefined && !hasPrice(words);
  const now = words.map((one, n): Cell => (n === main ? { text: one, size: 1, weight: 600, role: 'accent' } : { text: one, size: 0.46, weight: 500 })), before = was === undefined ? [] : wordsIn(wordsOf(was, called)).map((one): Cell => ({ text: one, size: 0.46, weight: 500, isStruck: isAmount(one) }));
  // Without an amount no word is the main one: all of them are as large.
  const said: readonly Row[][] = isWords ? breaksOf(words.join(' '), 2).map((some) => some.map((one, n): Row => ({ cells: [{ text: one, size: 1, weight: 600, role: 'accent' }], gap: n ? 0.04 : 0.12 }))) : [[{ cells: now, gap: 0.12 }]];
  const lines = said.map((some): Row[] => [...(before.length ? [{ cells: before }] : []), ...some]), own = how.color ? readColor(how.color) : null;
  if (tag) {
    const pad = [0.62, 0.52] as const, noseOf = ({ height }: Block): number => (height + pad[1] * 2) * 0.42, blocks = lines.map((some) => desk.type.block(some, 'left')).map((block): Block => ({ ...block, width: block.width + noseOf(block) + looseOf(block) }));
    const found = find(desk, called, { blocks, most: desk.size * (isWords ? 0.05 : 0.062), least: desk.size * 0.03, at: how.at, isCorner: true, calm: 0.4, perLine: 0.3, pad }), { bottom, left, right, top, unit } = found, nose = noseOf(found.block), r = unit * 0.16, tall = bottom - top, tip = nose * unit * 0.72, cy = (top + bottom) / 2;
    const ground = lightOf(mean(samples(desk.out, found))), paper = own ?? desk.tones.light, ink = lightOf(paper) > 0.35 ? desk.tones.dark : ([255, 255, 255] as const), end = tall * 0.2;
    const paperShape: Shape = without(sided([[left + tip + r, top + r], [right - r, top + r], [right - r, bottom - r], [left + tip + r, bottom - r], [left + r, cy + end], [left + r, cy - end]], r), disc(left + tip * 0.95, cy, unit * 0.13));
    softShadow(desk.out, found, paperShape, unit * 0.22, ground > 0.5 ? 0.34 : 0.4);
    shape(desk.out, found, paper, paperShape);
    setBlock(desk, found, left + (pad[0] + nose) * unit, top + pad[1] * unit, ink, own ? ink : readable(desk.tones.accent ?? ink, lightOf(paper), 4.5) ?? ink);
    return done(desk, [found], misfitsOf(desk, found));
  }
  const blocks = lines.flatMap((some) => (['left', 'center'] as const).map((align) => desk.type.block(some, align))), wanted: Wanted = { blocks, most: desk.size * (big ? 0.16 : 0.09), least: desk.size * 0.034, at: how.at, large: big ? 2 : 0.9 }, found = big ? findLarge(desk, called, wanted) : find(desk, called, wanted);
  const { ink, isClear } = inkFor(desk, found, own ?? undefined), { high, low } = groundsOf(desk.out, found), accent = was !== undefined && desk.tones.accent ? readable(desk.tones.accent, lightOf(ink) < 0.4 ? low : high, 4.5) : null;
  setBlock(desk, found, found.left, found.top, ink, own ?? accent ?? ink);
  return done(desk, [found], misfitsOf(desk, found, isClear));
}

/** A box read off a small picture is a few pixels off: each side goes to where the thing begins, when its ground tells. */
function atEdges({ data, height, width }: Picture, box: Box): Box {
  const one = (side: 'left' | 'top' | 'right' | 'bottom'): number => {
    const isX = side === 'left' || side === 'right', way = side === 'left' || side === 'top' ? 1 : -1, reach = Math.round((isX ? box.right - box.left : box.bottom - box.top) * 0.05) + 3, from = Math.round(box[side]) - way * reach, most = isX ? width : height;
    const [low, high] = isX ? [box.top, box.bottom] : [box.left, box.right], inset = (high - low) * 0.06, step = Math.max(1, (high - low) / 160);
    const color = (at: number, across: number): number => ((isX ? Math.round(across) * width + at : at * width + Math.round(across)) * 4);
    if (from < 0 || from >= most) return box[side];
    for (let n = 1; n <= reach * 2; n += 1) {
      const at = from + way * n; let differ = 0, count = 0;
      if (at < 0 || at >= most) break;
      for (let across = low + inset; across < high - inset; across += step) { const a = color(at, across), b = color(from, across); count += 1; if (Math.abs(data[a]! - data[b]!) + Math.abs(data[a + 1]! - data[b + 1]!) + Math.abs(data[a + 2]! - data[b + 2]!) > (side === 'bottom' ? 110 : 66)) differ += 1; }
      if (differ >= count * 0.035) return n < 2 ? box[side] : way > 0 ? at : at + 1;
    }
    return box[side];
  };
  return { left: one('left'), top: one('top'), right: one('right'), bottom: one('bottom') };
}

export interface Sizes extends Omit<Free, 'keep' | 'at'> { readonly height?: string; readonly width?: string; readonly keep?: Free['keep'] }
export function measured(letters: Letters, photo: Picture, thing: Kept, { height, width, ...how }: Sizes): Picture {
  const called = "point(photo, [{to: thing, height: '28 cm', width: '12 cm'}], {as: 'sizes'})";
  if (height === undefined && width === undefined) throw new Error(`${called} needs one of the two sizes.`);
  const all = boxesOf(thing), [given] = all.length === 12 ? [around(all)] : all;
  if (!given || all.length > 1 && all.length !== 12) throw new Error(`${called} takes one thing: what cutOut gave of it, or seen(photo, [left, top, right, bottom]).`);
  const desk = deskOf(letters, photo, { ...how, keep: [given, ...(how.keep === undefined ? [] : boxesOf(how.keep))] }, called), box = thing !== null && typeof thing === 'object' && 'data' in thing ? given : atEdges(photo, given), { out, type } = desk, gap = desk.size * 0.028, edge = marginOf(out) * 0.4;
  const cell = (text: string): Block => type.block([{ cells: [{ text: wordsOf(text, called), size: 1, weight: 600 }] }], 'center');
  const wide = width === undefined ? null : cell(width), high = height === undefined ? null : cell(height), beside = Math.max(box.left, out.width - box.right), below = Math.max(box.top, out.height - box.bottom);
  // Beside a thing with little room its height is written along the line, as on a plan.
  const isAlong = high !== null && high.width * desk.size * 0.036 + gap + edge > beside, across = high === null ? 0 : isAlong ? high.height : high.width;
  let unit = desk.size * 0.042;
  const besideNeed = (): number => across * unit + gap * 0.6 + edge, belowNeed = (): number => gap * 0.6 + (wide?.height ?? 0) * unit + edge * 0.6;
  while (unit > desk.size * 0.026 && (high && besideNeed() > beside || wide && belowNeed() > below)) unit *= 0.95;
  if (high && besideNeed() > beside || wide && belowNeed() > below) throw new Error(`${called}: there is no room beside the thing for its ${high && besideNeed() > beside ? 'height' : 'width'}. Give the photo more ground first, with widen, and measure in the picture it gives.`);
  const lines: { readonly isUp: boolean; readonly isAlong: boolean; readonly at: number; readonly block: Block; readonly label: Box }[] = [];
  if (wide) {
    const isBelow = out.height - box.bottom >= belowNeed(), half = wide.height * unit / 2, at = isBelow ? Math.min(box.bottom + Math.max(gap, half + gap * 0.6), out.height - edge * 0.6 - half) : Math.max(box.top - Math.max(gap, half + gap * 0.6), edge * 0.6 + half), middle = (box.left + box.right) / 2;
    lines.push({ isUp: false, isAlong: false, at, block: wide, label: { left: middle - wide.width * unit / 2, right: middle + wide.width * unit / 2, top: at - half, bottom: at + half } });
  }
  if (high) {
    const need = besideNeed(), roughness = (side: 'left' | 'right'): number => { const at = side === 'left' ? { left: box.left - need, right: box.left - gap * 0.4 } : { left: box.right + gap * 0.4, right: box.right + need }; return desk.calm.at({ ...at, top: box.top, bottom: box.bottom }).rough; };
    const fits = (['left', 'right'] as const).filter((side) => (side === 'left' ? box.left : out.width - box.right) >= need), side = fits.length > 1 && roughness('right') < roughness('left') - 0.01 ? 'right' : fits[0]!, half = across * unit / 2, off = Math.max(gap, half + gap * 0.6), at = side === 'left' ? box.left - off : box.right + off, middle = (box.top + box.bottom) / 2, tall = (isAlong ? high.width : high.height) * unit / 2;
    lines.push({ isUp: true, isAlong, at, block: high, label: { left: at - half, right: at + half, top: middle - tall, bottom: middle + tall } });
  }
  const strips = lines.map(({ at, isUp, label }) => around([label, isUp ? { left: at - 2, right: at + 2, top: box.top, bottom: box.bottom } : { left: box.left, right: box.right, top: at - 2, bottom: at + 2 }]));
  const { ink, words } = smallInk(desk, lines.map(({ label }) => label), strips, unit, how.color ? readColor(how.color) : undefined), thick = Math.max(1.5, desk.size * 0.0028), tip = unit * 0.46;
  for (const { at, block, isAlong: isTurned, isUp, label } of lines) {
    const [low, high] = isUp ? [box.top, box.bottom] : [box.left, box.right], [from, to] = isUp ? [label.top, label.bottom] : [label.left, label.right], free = unit * (words === ink ? 0.36 : 0.62);
    const put = (a: number, b: number): readonly [number, number] => (isUp ? [b, a] : [a, b]), reach = Math.sign(at - (isUp ? box.left : box.top)) || 1, near = isUp ? (reach > 0 ? box.right : box.left) : reach > 0 ? box.bottom : box.top;
    for (const [end, way, inner] of [[low, 1, from - free], [high, -1, to + free]] as const) {
      // Short between its arrows, the line gives way to the words, which then stand on it alone.
      const [x1, y1] = put(end + way * tip * 0.8, at), [x2, y2] = put((inner - end) * way > tip ? inner : end + way * tip, at), all = around([{ left: x1, right: x1, top: y1, bottom: y1 }, { left: x2, right: x2, top: y2, bottom: y2 }]);
      shape(out, wider(all, thick), ink, line(x1, y1, x2, y2, thick));
      const head = [put(end, at), put(end + way * tip, at - tip * 0.34), put(end + way * tip, at + tip * 0.34)], [ex1, ey1] = put(end, near + reach * gap * 0.35), [ex2, ey2] = put(end, at + reach * tip * 0.7);
      shape(out, around(head.map(([x, y]) => ({ left: x, right: x, top: y, bottom: y }))), ink, sided(head));
      shape(out, wider(around([{ left: ex1, right: ex1, top: ey1, bottom: ey1 }, { left: ex2, right: ex2, top: ey2, bottom: ey2 }]), thick), ink, line(ex1, ey1, ex2, ey2, thick * 0.7), 0.5);
    }
    if (!isTurned) { setBlock(desk, { block, unit }, label.left, label.top, words); continue; }
    for (const { left, picture, top } of type.draw(block, unit, 0, 0)) {
      const { data, height: h, width: w } = picture, turned = blankPicture(h, w);
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) turned.data[((w - 1 - x) * h + y) * 4 + 3] = data[(y * w + x) * 4 + 3]!;
      letter(out, turned, Math.round(label.left + top), Math.round(label.bottom - left - w), words);
    }
  }
  return done(desk, strips);
}

interface Point { readonly x: number; readonly y: number; readonly say: string }
/** The fine line from a name to its part, and the dot at its end. */
export function lead({ out, size }: Desk, corners: readonly (readonly [number, number])[], unit: number, ink: Rgb): void {
  const thick = Math.max(1.5, size * 0.0026), r = unit * 0.2, [x, y] = corners.at(-1)!, parts = corners.slice(1).map(([bx, by], n) => line(corners[n]![0], corners[n]![1], bx, by, thick)), edge: Rgb = lightOf(ink) > 0.4 ? [0, 0, 0] : [255, 255, 255];
  const all: Shape = (px, py) => parts.reduce((least, part) => Math.min(least, part(px, py)), Math.hypot(px - x, py - y) - r), box = wider(around(corners.map(([left, top]) => ({ left, right: left, top, bottom: top }))), r + thick * 2);
  // On a part as dark or as light as the line, a hair of the other tone keeps it visible.
  shape(out, box, edge, (px, py) => all(px, py) - thick * 0.6, 0.28);
  shape(out, box, ink, all);
}
/** A point read off a small picture can lie just beside a thin thing, on its ground: then it goes to the nearest place that is not ground. */
function onThing(photo: Picture, keep: readonly Box[], point: Point, reach: number): Point {
  const box = keep.find((one) => point.x >= one.left && point.x <= one.right && point.y >= one.top && point.y <= one.bottom);
  if (!box) return point;
  const at = (x: number, y: number): Rgb => mean(samples(photo, { left: x - 2, right: x + 3, top: y - 2, bottom: y + 3 })), apart = (one: Rgb, other: Rgb): number => Math.abs(one[0] - other[0]) + Math.abs(one[1] - other[1]) + Math.abs(one[2] - other[2]);
  const here = at(point.x, point.y), rim = [[box.left, box.top], [box.right, box.top], [(box.left + box.right) / 2, box.top], [box.left, (box.top + box.bottom) / 2], [box.right, (box.top + box.bottom) / 2]].map(([x, y]) => at(x!, y!));
  if (rim.filter((one) => apart(one, here) < 60).length < 2) return point;
  for (let r = 3; r <= reach; r += 2) for (let n = 0; n < 32; n += 1) {
    const x = point.x + Math.cos(n * Math.PI / 16) * r, y = point.y + Math.sin(n * Math.PI / 16) * r;
    if (x > box.left && x < box.right && y > box.top && y < box.bottom && apart(at(x, y), here) > 150) return { ...point, x: x + Math.cos(n * Math.PI / 16) * 3, y: y + Math.sin(n * Math.PI / 16) * 3 };
  }
  return point;
}
/** Things that stand apart get their names close by, each on the calmest free ground around it. Null when one finds none. */
function besideEach(desk: Desk, given: readonly Point[], own?: Rgb): Box[] | null {
  const { calm, keep, out, size, type } = desk, margin = marginOf(out), points = given.map((point) => onThing(out, keep, point, size * 0.05));
  for (let unit = size * 0.036; unit >= size * 0.02; unit *= 0.9) {
    const placed: { readonly block: Block; readonly box: Box; readonly point: Point; readonly from: readonly [number, number]; readonly to: readonly [number, number] }[] = [];
    for (const point of points) {
      const own = keep.filter((one) => point.x >= one.left && point.x <= one.right && point.y >= one.top && point.y <= one.bottom), others = keep.filter((one) => !own.includes(one));
      let best: (typeof placed)[number] | null = null, least = 0.75;
      for (const lines of breaksOf(point.say, 2)) {
        const block = type.block(lines.map((text) => ({ cells: [{ text, size: 1, weight: 600 }] })), 'left'), w = block.width * unit, h = block.height * unit;
        const xs = [point.x - w / 2, ...[...Array(41).keys()].map((n) => margin + (out.width - margin * 2 - w) * n / 40)], ys = [point.y - h / 2, ...[...Array(41).keys()].map((n) => margin + (out.height - margin * 2 - h) * n / 40)];
        for (const left of xs) for (const top of ys) {
          const box = { left, top, right: left + w, bottom: top + h }, dx = Math.max(left - point.x, point.x - box.right, 0), dy = Math.max(top - point.y, point.y - box.bottom, 0), off = Math.hypot(dx, dy) / size, near = off * 2.2 + Math.min(dx, dy) / size * 1.2 + (lines.length - 1) * 0.03;
          if (near >= least || left < margin || top < margin || box.right > out.width - margin || box.bottom > out.height - margin) continue;
          const wide = wider(box, unit * 0.55), isDown = dy > dx, from: readonly [number, number] = isDown ? [clamp(point.x, left + unit * 0.4, box.right - unit * 0.4), point.y > top ? box.bottom + unit * 0.45 : top - unit * 0.45] : [point.x > left ? box.right + unit * 0.5 : left - unit * 0.5, top + h / 2];
          if (keep.some((one) => meet(one, wide)) || placed.some((one) => meet(one.box, wide))) continue;
          // The line ends well inside the thing, not always in its middle: the shorter it is, the calmer the picture.
          const steps = [...Array(24).keys()].map((n) => [point.x + (from[0] - point.x) * n / 24, point.y + (from[1] - point.y) * n / 24] as const), inside = steps.filter(([x, y]) => own.some((one) => x >= one.left && x <= one.right && y >= one.top && y <= one.bottom)), to = own.some((one) => Math.min(one.right - one.left, one.bottom - one.top) < size * 0.16) ? steps[0]! : inside[Math.floor(inside.length * 0.5)] ?? steps[0]!, way = steps.map(([x, y]): Box => ({ left: x - 1, right: x + 1, top: y - 1, bottom: y + 1 }));
          const cost = near + calm.at(wider(box, unit)).rough * 7 + way.filter((step) => others.some((one) => meet(one, step)) || placed.some((one) => meet(one.box, step))).length * 0.05;
          if (cost < least) { least = cost; best = { block, box, point, from, to }; }
        }
      }
      if (best) placed.push(best);
    }
    if (placed.length < points.length) continue;
    const { ink, words } = smallInk(desk, placed.map(({ box }) => box), [], unit, own);
    for (const { block, box, from, to } of placed) { lead(desk, [from, to], unit, ink); setBlock(desk, { block, unit }, box.left, box.top, words); }
    return placed.map(({ box }) => box);
  }
  return null;
}

export interface Pointer { readonly to: readonly number[]; readonly say: string }
/** Names with a fine line to the part they name, in columns beside the thing; bare numbers lie on the parts themselves. */
export function pointed(letters: Letters, photo: Picture, list: readonly Pointer[], how: Omit<Free, 'at'> = {}): Picture {
  const called = "point(photo, [{to: seen(photo, [x, y]), say: 'Brass arm'}], {keep})";
  if (!Array.isArray(list) || !list.length || !(list as readonly Pointer[]).every(({ to }) => Array.isArray(to) && to.length === 2 && to.every((one) => Number.isFinite(one)))) throw new Error(`${called}: every entry needs its point.`);
  const points = (list as readonly Pointer[]).map(({ say, to: [x, y] }) => ({ x: inRange(x, 0, photo.width, 'x of a point'), y: inRange(y, 0, photo.height, 'y of a point'), say: wordsOf(say, called) })), isNumbers = points.every(({ say }) => /^\d{1,3}$/u.test(say));
  const desk = deskOf(letters, photo, isNumbers ? { ...how, keep: how.keep ?? [] } : how, called), { out, type } = desk, margin = marginOf(out), own = how.color ? readColor(how.color) : undefined;
  if (isNumbers) {
    const unit = desk.size * 0.034, r = unit * 1.02, boxAt = (x: number, y: number): Box => { const cx = clamp(x, r + 4, out.width - r - 4), cy = clamp(y, r + 4, out.height - r - 4); return { left: cx - r, right: cx + r, top: cy - r, bottom: cy + r }; };
    // On a large thing the number lies on it; a small one, like the head of a lamp, it would hide: there it lies close beside, where least is to be seen.
    const boxes = points.map(({ x, y }, at): Box => {
      const on = boxAt(x, y), others = points.filter((_, n) => n !== at).map((one) => wider(boxAt(one.x, one.y), r * 0.3)), most = desk.calm.at(on).over;
      const ways = [...Array(16).keys()].map((n) => boxAt(x + Math.cos(n * Math.PI / 8) * r * 1.9, y + Math.sin(n * Math.PI / 8) * r * 1.9)).filter((box) => !others.some((one) => meet(one, box))).map((box) => ({ box, over: desk.calm.at(box).over })).sort((one, other) => one.over - other.over);
      return most > 0.05 && ways.filter(({ over }) => over < most * 0.3).length >= 6 ? ways[0]!.box : on;
    });
    const ground = own ?? desk.tones.dark, ink: Rgb = lightOf(ground) > 0.35 ? desk.tones.dark : [255, 255, 255];
    for (const [n, box] of boxes.entries()) {
      const block = type.block([{ cells: [{ text: points[n]!.say, size: 1, weight: 600 }] }], 'center'), cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2, one = disc(cx, cy, r);
      softShadow(out, box, one, r * 0.22);
      shape(out, wider(box, r * 0.1), ink, disc(cx, cy, r * 1.09));
      shape(out, box, ground, one);
      setBlock(desk, { block, unit }, cx - block.width * unit / 2, cy - block.height * unit / 2, ink);
    }
    return done(desk, boxes);
  }
  const isApart = desk.keep.length > 1 && !desk.keep.some((box) => points.every(({ x, y }) => x > box.left && x < box.right && y > box.top && y < box.bottom)) && points.every(({ x, y }) => desk.keep.some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom));
  if (isApart) { const boxes = besideEach(desk, points, own); if (boxes) return done(desk, boxes); }
  const thing = around([...desk.keep, ...points.map(({ x, y }) => ({ left: x, right: x, top: y, bottom: y }))]), room = { left: thing.left - margin * 1.6, right: out.width - thing.right - margin * 1.6 }, cell = (lines: readonly string[], align: Align): Block => type.block(lines.map((text) => ({ cells: [{ text, size: 1, weight: 600 }] })), align);
  type Side = 'left' | 'right';
  const blockAt = (say: string, side: Side, unit: number): Block | undefined => breaksOf(say).map((lines) => cell(lines, side === 'left' ? 'left' : 'right')).map((block) => ({ ...block, align: side === 'left' ? 'left' as const : 'right' as const })).find((block) => block.width * unit <= room[side]);
  const middle = (thing.left + thing.right) / 2, gap = 0.95;
  for (let unit = desk.size * 0.042; unit >= desk.size * 0.017; unit *= 0.93) {
    const sides: Record<Side, { readonly block: Block; readonly point: (typeof points)[number] }[]> = { left: [], right: [] };
    const isAll = [...points].sort((one, other) => Math.abs(other.x - middle) - Math.abs(one.x - middle)).every((point) => {
      const near: Side = point.x < middle ? 'left' : 'right', far: Side = near === 'left' ? 'right' : 'left', first = sides[near].length > sides[far].length + 2 ? far : near;
      return [first, first === near ? far : near].some((side) => { const block = blockAt(point.say, side, unit); if (block) sides[side].push({ block, point }); return block !== undefined; });
    });
    const tall = (some: readonly { readonly block: Block }[]): number => some.reduce((sum, { block }) => sum + (block.height + gap) * unit, -gap * unit);
    if (!isAll || Math.max(tall(sides.left), tall(sides.right)) > out.height - margin * 2) continue;
    const set = (['left', 'right'] as const).flatMap((side) => {
      const some = sides[side].sort((one, other) => one.point.y - other.point.y), tops = some.map(({ block, point }) => clamp(point.y - block.height * unit / 2, margin, out.height - margin - block.height * unit));
      for (let n = 1; n < some.length; n += 1) tops[n] = Math.max(tops[n]!, tops[n - 1]! + (some[n - 1]!.block.height + gap) * unit);
      for (let n = some.length - 1, floor = out.height - margin; n >= 0; n -= 1) { tops[n] = Math.min(tops[n]!, floor - some[n]!.block.height * unit); floor = tops[n]! - gap * unit; }
      // The column stands near the thing, its words even on the side of the photo's edge.
      const wide = Math.max(0, ...some.map(({ block }) => block.width)) * unit, off = Math.min(room[side] - wide, margin * 1.2), from = side === 'left' ? thing.left - margin * 0.6 - off - wide : thing.right + margin * 0.6 + off;
      return some.map(({ block, point }, n) => ({ block, point, side, box: { left: side === 'left' ? from : from + wide - block.width * unit, top: tops[n]!, right: (side === 'left' ? from : from + wide - block.width * unit) + block.width * unit, bottom: tops[n]! + block.height * unit } }));
    });
    const { ink, words } = smallInk(desk, set.map(({ box }) => box), [], unit, own);
    for (const { block, box, point, side } of set) {
      const y = (box.top + box.bottom) / 2, x = side === 'left' ? box.right + unit * 0.5 : box.left - unit * 0.5, knee = side === 'left' ? Math.max(x + unit * 0.5, Math.min(point.x - Math.abs(point.y - y) * 0.6, thing.left - margin * 0.2)) : Math.min(x - unit * 0.5, Math.max(point.x + Math.abs(point.y - y) * 0.6, thing.right + margin * 0.2)), bent = Math.abs(point.y - y) < unit * 0.12 ? point.x : knee;
      lead(desk, [[x, y], [bent, y], [point.x, point.y]], unit, ink);
      setBlock(desk, { block, unit }, box.left, box.top, words);
    }
    return done(desk, set.map(({ box }) => box));
  }
  throw new Error(`${called}: there is not enough free ground beside the thing for these names. Give the photo more ground first, with widen, or shorten them.`);
}
