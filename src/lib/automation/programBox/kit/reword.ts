/** Puts other words in the place of printed ones: in the type that comes nearest to the old one, as large, in the same ink and light. It reads nothing; its writer says what stands there. */
import { encodeLinear, median, SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';
import type { Lettering } from './folder';
import { checkedPicture, cut, inkBox, readColor, resize, type Box, type Picture } from './pictures';
import { offPlain, onPlain } from './clearGround';
import { bendOf, leanOf, slopeOf } from './leanOf';
import { linesIn, type Run } from './lineNear';
import type { Corner } from './straight';
import { patches, solve, termsAt } from './things';
import { shadowOf, wider } from './shadowOf';
import { openForm, type Opened } from './through';

export interface RewordOptions {
  readonly font?: string; readonly bold?: boolean; readonly italic?: boolean; readonly color?: string;
  /** Where the old and the new line begin alike; else found out. */
  readonly align?: 'left' | 'center' | 'right';
}
type Letters = (text: string, how: Lettering) => Picture | null;

const CALL = "reword(photo, place, 'old words', 'new words')";
/** All of them come with a Mac. One that is not there is passed over. */
const FONTS = ['Helvetica Neue', 'Avenir Next', 'Futura', 'Gill Sans', 'Optima', 'Arial Narrow', 'DIN Alternate', 'DIN Condensed', 'Avenir Next Condensed', 'Georgia', 'Times New Roman', 'Baskerville', 'Palatino', 'Charter', 'Superclarendon', 'Didot', 'Bodoni 72', 'Rockwell', 'American Typewriter', 'Courier New', 'Copperplate'], SCRIPTS = ['Snell Roundhand', 'Savoye LET', 'Bradley Hand', 'Zapfino'];
const PROBE = 120, GRID = { width: 420, height: 56 };
/** The height of a small capital to its large one. */
const SMALL = 0.8;
/** Farther than this from the light of the ground, of 255, or than so many times its grain, is ink. */
const OFF = 16, GRAINS = 4, UNEVEN = 14;
const held = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Two shapes on one grid, 0 for the same. */
function unlike(one: Float32Array, other: Float32Array): number {
  let off = 0, all = 0;
  for (let p = 0; p < one.length; p += 1) { off += Math.abs(one[p]! - other[p]!); all += one[p]! + other[p]!; }
  return all ? off / all : 1;
}
/** A little soft, so that a thin stroke that lies beside its like still counts as near. */
const coverOf = (picture: Picture): Float32Array => { const small = resize(picture, { ...GRID, fit: 'stretch' }); return blurred(Float32Array.from({ length: GRID.width * GRID.height }, (_, p) => small.data[p * 4 + 3]! / 255), GRID.width, GRID.height, 4); };

/** One smooth light through the ground of a place, and how far each of its pixels lies from it. */
function groundIn({ data, width }: Picture, { bottom, left, right, top }: Box, isNear: (x: number, y: number) => boolean): { readonly value: (p: number, c: number) => number; readonly ground: (p: number, c: number) => number; readonly offOf: (p: number) => number; readonly usual: number } {
  const w = right - left, h = bottom - top, value = (p: number, c: number): number => data[((top + Math.floor(p / w)) * width + left + p % w) * 4 + c]!, step = Math.max(1, Math.round(Math.sqrt(w * h / 9000))), places: number[] = [];
  for (let y = step >> 1; y < h; y += step) for (let x = step >> 1; x < w; x += step) if (isNear(x + left, y + top)) places.push(y * w + x);
  const row = (p: number): number[] => termsAt(p % w / w, Math.floor(p / w) / h), start = [0, 1, 2].map((c) => median(places.map((p) => value(p, c))));
  let fits: Float64Array[] = start.map((one) => Float64Array.from([one, 0, 0, 0, 0, 0])), reach = 45, usual = 0;
  // Asked for every pixel, so nothing is made anew for it.
  const ground = (p: number, c: number): number => { const fit = fits[c]!, x = p % w / w, y = Math.floor(p / w) / h; return held(fit[0]! + fit[1]! * x + fit[2]! * y + fit[3]! * x * x + fit[4]! * x * y + fit[5]! * y * y, 0, 255); }, offOf = (p: number): number => Math.max(Math.abs(value(p, 0) - ground(p, 0)), Math.abs(value(p, 1) - ground(p, 1)), Math.abs(value(p, 2) - ground(p, 2)));
  for (let round = 0; round < 7; round += 1) {
    const offs = places.map(offOf), kept = places.filter((_, n) => offs[n]! <= reach);
    if (kept.length < 60) break;
    const rows = kept.map(row);
    fits = [0, 1, 2].map((c) => solve(rows, kept.map((p) => value(p, c))));
    usual = median(offs.filter((one) => one <= reach)); reach = Math.max(10, Math.min(reach * 0.75, usual * 4));
  }
  return { value, ground, offOf, usual };
}

const isAllCapitals = (words: string): boolean => /\p{Lu}{3,}/u.test(words) && !/\p{Ll}/u.test(words);
/** Three plain types are enough to tell which line is meant. */
const PLAIN = ['Helvetica Neue', 'Times New Roman', 'Arial Narrow'].flatMap((font) => [{ font, bold: false, italic: false }, { font, bold: true, italic: false }]);
interface Plain { readonly type: Type; readonly isSmall: boolean; readonly line: Picture; readonly cover: Float32Array; readonly long: number }
const plains = new WeakMap<Letters, { readonly old: string; readonly types: readonly Plain[] }>();
/** The words in the plain types; they are looked for with these several times. */
function plainOf(letters: Letters, old: string): readonly Plain[] {
  const known = plains.get(letters);
  if (known?.old === old) return known.types;
  const types = PLAIN.flatMap((look) => { const type = typeOf(letters, look); return (isAllCapitals(old) ? [false, true] : [false]).flatMap((isSmall) => { const line = type && lineOf(type, old, 0, isSmall); return type && line ? [{ type, isSmall, line, cover: coverOf(line), long: line.width / line.height }] : []; }); });
  plains.set(letters, { old, types });
  return types;
}
/** So far beside the place that was read off the words are looked for. */
const marginOf = (of: Picture, high: number): number => Math.round(Math.max(high * 1.3, Math.max(of.width, of.height) * 0.035));
/** Which way the print around this place runs. */
export function leanAt(of: Picture, [x, y]: Corner, long: number, tall: number): { readonly turn: number; readonly slant: number } {
  const reach = Math.max(12, long * 0.65, Math.min(tall * 3.2, long * 1.6)), area: Box = { left: Math.max(0, Math.round(x - reach)), top: Math.max(0, Math.round(y - reach)), right: Math.min(of.width, Math.round(x + reach)), bottom: Math.min(of.height, Math.round(y + reach)) }, w = area.right - area.left, h = area.bottom - area.top, step = Math.max(1, Math.round(reach / 200));
  if (w < 12 || h < 12) return { turn: 0, slant: 0 };
  // A round window has no direction of its own.
  const { offOf, usual } = groundIn(of, area, () => true), least = Math.max(OFF * 1.5, usual * GRAINS), isOff = new Uint8Array(w * h), points: [number, number][] = [];
  for (let p = 0; p < isOff.length; p += 1) if (offOf(p) > least) isOff[p] = 1;
  // The edge of the ground itself is no print.
  const { map, sizes } = patches(isOff, w, h, true), tops = new Int32Array(sizes.length).fill(h), feet = new Int32Array(sizes.length), lefts = new Int32Array(sizes.length).fill(w), rights = new Int32Array(sizes.length);
  for (let p = 0; p < map.length; p += 1) { const n = map[p]!, px = p % w, py = (p - px) / w; if (!n) continue; tops[n] = Math.min(tops[n]!, py); feet[n] = Math.max(feet[n]!, py); lefts[n] = Math.min(lefts[n]!, px); rights[n] = Math.max(rights[n]!, px); }
  for (let py = 0; py < h; py += step) for (let px = 0; px < w; px += step) { const n = map[py * w + px]!, dx = px + area.left - x, dy = py + area.top - y; if (n && Math.hypot(dx, dy) < reach && Math.hypot(rights[n]! - lefts[n]!, feet[n]! - tops[n]!) < Math.max(tall * 3.5, reach * 0.8)) points.push([dx, dy]); }
  return leanOf(points, reach, tall);
}
/** The words themselves near the place that was read off; the place as it was given where they are not found. */
function found(of: Picture, said: Box, old: string, letters: Letters, isGoing: boolean): Found {
  // Close by first: farther off the ground is often another one.
  const high = said.bottom - said.top, look = (more: number): ReturnType<typeof foundWithin> => { const one = foundWithin(of, said, old, letters, more), other = one && one.off < 0.4 ? null : foundWithin(of, said, old, letters, more, FAINT); return one && !(other && other.off < one.off) ? one : other; }, close = look(Math.round(high * 0.6));
  if (close && close.off < SURE) return { ...close.found, off: close.off };
  const wide = look(marginOf(of, high)), best = [close, wide].flatMap((one) => (one ? [one] : [])).sort((one, other) => one.off - other.off)[0];
  return best && best.off < (isGoing ? SURE : LIKELY) ? { ...best.found, off: best.off } : { line: said, beside: [], letters: null, off: Infinity };
}
/** How unlike the old words a line may be to be taken at once, and at all. */
const SURE = 0.5, LIKELY = 0.72;
/** A type farther than this from the old one looks like another print, not like a change of words. */
const FARTHEST = 0.5;
/** Less than this share of the farthest from the ground is the soft rim of the letters, or the grain of the ground. */
const FAINT = 0.36;
/** The light that a pixel has to be off the ground: at the least so much, and that share of what the plain ink there is off. */
function strong(offs: ArrayLike<number>, least: number, share: number): number {
  const ink = Array.from(offs).filter((off) => off > least).sort((a, b) => a - b);
  return ink.length ? Math.max(least, ink[Math.floor(ink.length * 0.85)]! * share) : least;
}
function foundWithin(of: Picture, said: Box, old: string, letters: Letters, more: number, share = 0): { readonly found: Omit<Found, 'off'>; readonly off: number } | null {
  const high = said.bottom - said.top, area: Box = { left: Math.max(0, said.left - more), top: Math.max(0, said.top - more), right: Math.min(of.width, said.right + more), bottom: Math.min(of.height, said.bottom + more) }, w = area.right - area.left, h = area.bottom - area.top;
  const { offOf, usual } = groundIn(of, area, () => true), offs = Float32Array.from({ length: w * h }, (_, p) => offOf(p)), least = strong(offs, Math.max(OFF * 1.5, usual * GRAINS), share), isOff = Uint8Array.from(offs, (off) => (off > least ? 1 : 0));
  const many = [...old].filter((one) => one.trim()).length;
  const types = plainOf(letters, old);
  if (!types.length) return null;
  const x = (said.left + said.right) / 2 - area.left, y = (said.top + said.bottom) / 2 - area.top, gaps = Math.max(1, [...old].length - 1), { lines, runs } = linesIn(isOff, w, h, high);
  const away = (line: Box): number => 0.12 * Math.hypot(((line.left + line.right) / 2 - x) / (w / 2), ((line.top + line.bottom) / 2 - y) / (h / 2)), longOf = (line: Box): number => (line.right - line.left) / (line.bottom - line.top);
  const near = runs.filter((line: Run) => line.letters.length >= many * 0.4 && line.bottom - line.top >= 5 && types.some((type) => longOf(line) > type.long * 0.6 && longOf(line) < type.long * 1.35 + gaps * 0.6)).map((line) => { const cover = coverOf(fillCover(line.right - line.left, line.bottom - line.top, (px, py) => isOff[(py + line.top) * w + px + line.left]!)); return { line, cover, off: Math.min(...types.map((type) => unlike(type.cover, cover))) + away(line) }; }).sort((one, other) => one.off - other.off).slice(0, 16);
  // The likely ones once more, with the old words spaced as those letters are.
  const sure = near.map(({ cover, line }) => ({ line, off: away(line) + Math.min(...types.map(({ isSmall, line: plain, type }) => { const space = held((longOf(line) * plain.height - plain.width) / gaps, -0.05 * PROBE, 0.7 * PROBE), set = lineOf(type, old, space, isSmall)!, shape = coverOf(set); return unlike(shape, cover) + 0.25 * Math.abs(Math.log(weightOf(shape) / weightOf(cover))) + 0.5 * Math.abs(Math.log(longOf(line) / (set.width / set.height))) + 0.08 * Math.max(0, space) / PROBE; })) })).map((one) => ({ ...one, off: one.off + 0.25 * Math.max(0, 1 - one.line.letters.length / many) })).sort((one, other) => one.off - other.off), [best] = sure;
  if (!best) return null;
  const room = Math.max(1, Math.round((best.line.bottom - best.line.top) * 0.06)), moved = ({ bottom, left, right, top }: Box, by: number): Box => ({ left: Math.max(0, left + area.left - by), top: Math.max(0, top + area.top - by), right: Math.min(of.width, right + area.left + by), bottom: Math.min(of.height, bottom + area.top + by) });
  return { off: best.off, found: { letters: best.line.letters.map((one) => moved(one, 0)), line: moved(best.line, room), beside: lines.filter((line) => line.bottom <= best.line.top || line.top >= best.line.bottom).map((line) => moved(line, 0)) } };
}

const weightOf = (cover: Float32Array): number => Math.max(0.01, cover.reduce((sum, one) => sum + one, 0) / cover.length);

/** `warn` says what its writer has to look at. */
export function reword(photo: Picture, where: readonly number[] | readonly (readonly number[])[], old: string, text: string, how: RewordOptions, letters: Letters, warn: (words: string) => void): Picture {
  const { ground, picture } = onPlain(checkedPicture(photo)), made = rewordOpaque(picture, where, old, text, how, letters, warn);
  return ground ? offPlain(photo, picture, made, ground) : made;
}
function rewordOpaque(photo: Picture, where: readonly number[] | readonly (readonly number[])[], old: string, text: string, how: RewordOptions, letters: Letters, warn: (words: string) => void): Picture {
  const photo0: Picture = { ...checkedPicture(photo), left: 0, top: 0 };
  const corners = Array.isArray(where) && Array.isArray(where[0]) ? where as readonly (readonly number[])[] : null, xs = corners?.map(([x]) => x!), ys = corners?.map(([, y]) => y!);
  const place = xs && ys ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : where as readonly number[];
  if (!Array.isArray(place) || place.length !== 4 || !place.every((one) => typeof one === 'number' && Number.isFinite(one)) || place[2]! <= place[0]! || place[3]! <= place[1]!) throw new Error(`${CALL}: place is 4 corners close around one line of the old words, seen(photo, [[x, y], …]).`);
  if (typeof old !== 'string' || !old.trim() || typeof text !== 'string' || `${old}${text}`.includes('\n')) throw new Error(`${CALL}: give the old and the new words, one line at a time; '' as the new ones takes the line off.`);
  // How long and how tall the line is, whichever way it was thought to lean.
  const sides = corners?.length === 4 ? [0, 1, 2, 3].map((n) => Math.hypot(corners[n]![0]! - corners[(n + 1) % 4]![0]!, corners[n]![1]! - corners[(n + 1) % 4]![1]!)) : [place[2]! - place[0]!, place[3]! - place[1]!, place[2]! - place[0]!, place[3]! - place[1]!];
  const length = (sides[0]! + sides[2]!) / 2, tallSaid = Math.max(4, (sides[1]! + sides[3]!) / 2), middle: Corner = [(place[0]! + place[2]!) / 2, (place[1]! + place[3]!) / 2], lean = leanAt(photo0, middle, length, tallSaid), longer = Math.max(0, text.length / Math.max(1, old.length) - 1);
  const looked = (turn: number, slant: number, bend = 0): Look => { const level = levelled(photo0, middle, length, tallSaid, turn, slant, longer, bend); return { level, slant, turn, line: found(level.picture, level.box, old.trim(), letters, !text.trim()) }; };
  let best = looked(lean.turn, lean.slant);
  const better = (turn: number, slant: number, bend = 0): void => { const other = looked(turn, slant, bend); if (other.line.off < best.line.off + (slant === best.slant ? 0.01 : -0.01)) best = other; };
  // The edge of a thing close by can look like a row of letters.
  if (best.line.off > SURE && lean.turn) better(0, 0);
  // Strokes tell less than lines: letters may as well stand upright on their line, or in the photo.
  for (const slant of [0, -lean.turn]) if (best.line.off > 0.3 && Math.abs(slant - lean.slant) > 3) better(best.turn, slant);
  // A few letters alone do not tell how they lean by their rows, but by their tops and feet, once they are found. On a jar they stand on a bow, too.
  const more = best.line.letters ? slopeOf(best.line.letters) : 0;
  if (Math.abs(more) > 0.8) better(best.turn + more, best.slant);
  const { form, picture } = best.level, bow = best.line.letters && bendOf(best.line.letters, form ? picture.width / 2 : middle[0], isAllCapitals(old));
  if (bow) better(best.turn + bow.turn, best.slant, bow.bend * (form ? picture.width / form.wide : 1));
  const { level, line } = best;
  const made = rewordLevel(level.picture, line, old.trim(), text, how, letters, warn);
  return { ...(level.form ? level.form.back(made) : made), left: photo.left || 0, top: photo.top || 0 };
}

interface Look { readonly level: ReturnType<typeof levelled>; readonly line: Found; readonly turn: number; readonly slant: number }
interface Found { readonly line: Box; readonly beside: readonly Box[]; /** Null where the words were not found and the place is only what was said. */ readonly letters: readonly Box[] | null; readonly off: number }

/** The print set level, a good piece of its ground with it; only what is new in it comes back. */
function levelled(of: Picture, middle: Corner, length: number, tall: number, turn: number, slant: number, longer: number, bend = 0): { readonly picture: Picture; readonly box: Box; readonly form: (Opened & { /** In pixels of the photo. */ readonly wide: number }) | null } {
  const boxOf = (l: number, t: number, r: number, b: number): Box => ({ left: held(Math.round(l), 0, of.width * 9), top: held(Math.round(t), 0, of.height * 9), right: Math.round(r), bottom: Math.round(b) });
  if (!bend && Math.abs(turn) < 0.6 && Math.abs(slant) < 3) return { picture: of, form: null, box: boxOf(middle[0] - length / 2, middle[1] - tall / 2, Math.min(of.width, middle[0] + length / 2), Math.min(of.height, middle[1] + tall / 2)) };
  const cos = Math.cos(turn * Math.PI / 180), sin = Math.sin(turn * Math.PI / 180), lean = Math.tan(slant * Math.PI / 180), more = marginOf(of, tall), half = length * (0.5 + longer * 0.6) + more + tall * 2, high = tall * 1.5 + more;
  const at = (u: number, v: number): Corner => { const x = u - v * lean; return [middle[0] + x * cos - v * sin, middle[1] + x * sin + v * cos]; }, form = openForm(of, { asGiven: [at(-half, -high), at(half, -high), at(half, high), at(-half, high)], bow: bend * half * half / (high * 2) }), scale = form.picture.width / (half * 2);
  return { form: { ...form, wide: half * 2 }, picture: form.picture, box: boxOf((half - length / 2) * scale, (high - tall / 2) * scale, (half + length / 2) * scale, (high + tall / 2) * scale) };
}

function rewordLevel(of: Picture, { beside, letters: pieces, line: { bottom: b, left: l, right: r, top: t }, off }: Found, old: string, text: string, how: RewordOptions, letters: Letters, warn: (words: string) => void, mayBeGrown = true): Picture {
  const { height: H, width: W } = of, high = b - t;
  // What only goes need not be a type: all that stands in the box goes, a script too.
  if (!pieces && text.trim()) throw new Error(`${CALL}: “${old}” is not found near that place. Look again and give the words exactly as printed, large and small letters too, and 4 corners close around that one line.${/\s/u.test(old) ? ' Or they stand on two lines: then one call for each line, with only the words of that line.' : ''} Hand lettering, script and very small print cannot be set by a type: then did: 'ask'.`);
  if (high < 6) throw new Error(`${CALL}: these letters are too small in this photo to be set anew.`);

  // Fewer pieces than letters: the first or last ones may have grown together with something beside them.
  const isShort = mayBeGrown && pieces !== null && pieces.filter((one) => one.bottom - one.top > high * 0.4).length < [...old].filter((one) => one.trim()).length, longer = Math.max(isShort ? high * 1.6 : 0, (r - l) * (text.length / Math.max(1, old.length) - 1)), x0 = Math.max(0, Math.round(l - high * 0.4 - longer)), y0 = Math.max(0, Math.round(t - high * 0.5)), w = Math.min(W, Math.round(r + high * 0.4 + longer)) - x0, h = Math.min(H, Math.round(b + high * 0.5)) - y0;
  let isGrown = false;
  const { ground: measured, offOf, usual, value } = groundIn(of, { left: x0, top: y0, right: x0 + w, bottom: y0 + h }, (x, y) => x > l - high * 0.4 && x < r + high * 0.4 && y > t - high * 0.2 && y < b + high * 0.2);
  if (usual > UNEVEN) throw new Error(`${CALL}: the ground under this lettering is a picture or a pattern, not one even color, so it cannot be put back. Say so with did: 'ask', or take the lettering off with imagine first.`);

  // Beside a letter that touches something else the ground is not to be seen: it goes on as it was at the last free one.
  const free = (p: number): number => { const x = p % w; return isGrown ? p - x + Math.round(held(x, l - x0, r - x0 - 1)) : p; }, ground = (p: number, c: number): number => measured(free(p), c);
  const offs = Float32Array.from({ length: w * h }, (_, p) => offOf(p)), least = strong(offs.filter((_, p) => { const x = p % w + x0, y = Math.floor(p / w) + y0; return x >= l && x < r && y >= t && y < b; }), Math.max(OFF, usual * GRAINS), FAINT), isOff = Uint8Array.from(offs, (off) => (off > least ? 1 : 0));
  const { map, sizes } = patches(isOff, w, h, true), inside = new Int32Array(sizes.length), room = high * 0.12;
  for (let p = 0; p < map.length; p += 1) if (map[p]) { const x = p % w + x0, y = Math.floor(p / w) + y0; if (x >= l - room && x < r + room && y >= t - room && y < b + room) inside[map[p]!]! += 1; }
  // The line itself crosses the middle of the box. Dots, commas and accents do not: they lie wholly in the box, and a line above or below does not.
  const crosses = new Uint8Array(sizes.length), whole = new Int32Array(sizes.length);
  for (let p = 0; p < map.length; p += 1) if (map[p]) { const x = p % w + x0, y = Math.floor(p / w) + y0; if (x >= l - room && x < r + room && y >= t + high * 0.35 && y < b - high * 0.35) crosses[map[p]!] = 1; if (x >= l && x < r && y >= t && y < b) whole[map[p]!]! += 1; }
  const isInk = Uint8Array.from(map, (one) => (one && sizes[one]! >= Math.max(3, high * high * 0.002) && (!pieces ? inside[one]! > sizes[one]! * 0.45 : crosses[one] ? inside[one]! > sizes[one]! * 0.7 : whole[one]! > sizes[one]! * 0.97) ? 1 : 0));
  if (isShort) {
    const more = grownOn({ isInk, isOff, map, sizes, w, h }, { left: l - x0, right: r - x0, top: t - y0, bottom: b - y0 }, value, ground);
    if (!more.length) return rewordLevel(of, { beside, letters: pieces, line: { bottom: b, left: l, right: r, top: t }, off }, old, text, how, letters, warn, false);
    isGrown = true;
    for (const p of more) isInk[p] = 1;
  }
  let il = w, ir = 0, it = h, ib = 0;
  // Specks do not say how tall the letters are.
  for (let p = 0; p < isInk.length; p += 1) if (isInk[p] && sizes[map[p]!]! > high * high * 0.006) { const x = p % w, y = Math.floor(p / w); il = Math.min(il, x); ir = Math.max(ir, x + 1); it = Math.min(it, y); ib = Math.max(ib, y + 1); }
  if (ir - il < 4 || ib - it < 4) throw new Error(`${CALL}: there is no lettering in this box that stands out from its ground. Look again where “${old}” stands and give a box close around that one line.`);

  // Its ink as a share of the light of the ground, so that a shadow over the words stays.
  const all = Array.from(isInk.keys()).filter((p) => isInk[p]), far = all.map(offOf), full = far.slice().sort((a, c) => a - c)[Math.floor(far.length * 0.8)]!, solid = all.filter((_, n) => far[n]! >= full * 0.92), light = (p: number, c: number): number => LINEAR[Math.round(ground(p, c))]! + 0.003;
  const own = how.color === undefined ? null : readColor(how.color), ink = [0, 1, 2].map((c) => (own ? LINEAR[own[c]!]! / median(solid.map((p) => light(p, c))) : median(solid.map((p) => LINEAR[value(p, c)]! / light(p, c))))), shine = ink.map((one, c) => one * median(solid.map((p) => light(p, c)))), bright = own || !ink.some((one) => one > 1.5) ? null : lightOf(solid, w, (p, c) => LINEAR[value(p, c)]!);
  const oldCover = fillCover(ir - il, ib - it, (x, y) => { const p = (y + it) * w + x + il; if (!isInk[p]) return 0; let much = 0, sum = 0; for (let c = 0; c < 3; c += 1) { const full = ink[c]! * light(p, c) - light(p, c), now = LINEAR[value(p, c)]! - light(p, c); much += full * now; sum += full * full; } return sum ? held(much / sum, 0, 1) : 1; });

  // The old ink goes: the light of the ground, with the grain of the ground above, below or beside it.
  const out = { ...of, data: of.data.slice() }, wideBy = Math.max(2, Math.round((ib - it) * 0.07)), goes = wider(isInk, w, h, wideBy);
  for (let p = 0; p < goes.length; p += 1) if (isOff[p] && !isInk[p]) goes[p] = 0;
  // Its printed shadow goes with it, before the ground is reckoned: else it stays as a ghost of the words, or is copied under them.
  const faint = Math.max(OFF, usual * GRAINS), shadow = least > faint ? shadowOf({ w, h, high: ib - it, isInk, goes, isFaint: (p) => offs[p]! > faint, isHint: (p) => offs[p]! > faint * 0.7, isOther: Uint8Array.from(isOff, (off, p) => (off && !isInk[p] && sizes[map[p]!]! > 6 ? 1 : 0)) }) : null;
  shadow?.forEach((is, p) => { if (is) goes[p] = 1; });
  const steps = [0.2, 0.35, 0.5, 0.7, 1, 1.4, 2, 3].flatMap((one) => [[0, -one], [0, one], [-one, 0], [one, 0]]).map(([dx, dy]) => [Math.round(dx! * high), Math.round(dy! * high)] as const);
  const now = new Float32Array(w * h * 3), rest = leftIn(w, h, Math.max(2, Math.round(high * 0.1)), (p) => !goes[p] && !isOff[p], (p, c) => value(p, c) - ground(p, c)), under = (p: number, c: number): number => ground(p, c) + rest(free(p), c);
  for (let p = 0; p < goes.length; p += 1) {
    const x = p % w, y = Math.floor(p / w), from = goes[p] ? steps.map(([dx, dy]) => (x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h ? p + dy * w + dx : -1)).find((one) => one >= 0 && !goes[one] && !isOff[one]) : undefined;
    for (let c = 0; c < 3; c += 1) now[p * 3 + c] = goes[p] ? under(p, c) + (from === undefined ? 0 : held(value(from, c) - under(from, c), -usual * 3 - 3, usual * 3 + 3)) : value(p, c);
  }
  if (!text.trim()) {
    if (!pieces) warn(`“${old}” was not recognized, so whatever stood in that place was taken off. Look whether it was the words and nothing else.`);
    for (let p = 0; p < goes.length; p += 1) if (goes[p]) { const to = ((y0 + Math.floor(p / w)) * W + x0 + p % w) * 4; for (let c = 0; c < 3; c += 1) out.data[to + c] = Math.round(held(now[p * 3 + c]!, 0, 255)); }
    return out;
  }

  if (shadow) warn(`“${old}” had a printed shadow or glow. It was taken off with the old words and not set again under the new ones. Say so in your answer.`);

  // The nearest type, by laying the old words over themselves, spaced as they are.
  const seen = coverOf(oldCover), wide = ir - il, tallOld = ib - it, styles = [false, true].flatMap((bold) => [false, true].map((italic) => ({ bold, italic }))).filter(({ bold, italic }) => (how.bold ?? bold) === bold && (how.italic ?? italic) === italic);
  // Small capitals: words all in capitals, or given as they are read, whose first letters stand out.
  const mayBeSmall = isAllCapitals(old) && !how.italic, signs = [...old].filter((one) => one.trim()), single = lettersIn(oldCover), alone = single.length === signs.length ? single.map((box) => signOf(oldCover, box)) : null;
  const looks = (how.font ? [how.font] : isAllCapitals(old) ? FONTS : [...FONTS, ...SCRIPTS]).flatMap((font) => styles.flatMap((style) => { const type = typeOf(letters, { font, ...style }); return type ? (mayBeSmall ? [false, true] : [false]).map((isSmall) => { const told = alone && signsOff(alone, signs, type, isSmall); return { type, isSmall, font, told, off: told ? told.off + (style.italic ? 0.02 : 0) : (font.startsWith('Courier') || font.startsWith('American') ? 0.06 : 0) + (style.italic ? 0.05 : 0) }; }) : []; })).sort((one, other) => one.off - other.off);
  // How much farther two words stand from each other than two letters.
  const stops = [...old.replace(/\s+/gu, ' ')].flatMap((one, n, all) => (n && one !== ' ' ? [all[n - 1] === ' '] : [])), roomOf = (isWord: boolean): number[] => stops.flatMap((is, n) => (is === isWord ? [single[n + 1]!.left - single[n]!.right] : [])), wordGap = alone && stops.includes(true) && stops.includes(false) ? median(roomOf(true)) - median(roomOf(false)) : 0;
  // Where each letter told, the nearest type is known. Else the whole line has to.
  const [best] = (alone ? looks.slice(0, 1) : looks).flatMap(({ font, isSmall, off, told, type }) => {
    const plain = lineOf(type, old, 0, isSmall);
    if (!plain) return [];
    // What the old line is wider or narrower than this type sets it lies between its letters, as far as a printer would go; the rest is the width of the letters.
    const scale = told?.scale ?? tallOld / plain.height, own = told?.wide ?? 1, gaps = Math.max(1, [...old].length - 1), between = told && wordGap ? wordGap / (scale * own) - type.advance(' ') : 0, words = told && wordGap ? old.split(/\s+/u).length - 1 : 0, space = held((wide / (scale * own) - plain.width - words * between) / Math.max(1, gaps - words), -0.05 * PROBE, 0.7 * PROBE), word = words ? held(between - space, -0.3 * PROBE, 0.6 * PROBE) : 0, line = lineOf(type, old, space, isSmall, word)!, stretch = wide / (line.width * scale), cover = alone ? null : coverOf(line);
    return [{ type, scale, space, word, stretch, line, font, isSmall, off: cover ? off + unlike(cover, seen) + 0.8 * Math.abs(Math.log(stretch)) + 0.35 * Math.abs(Math.log(weightOf(cover) / weightOf(seen))) + 0.08 * space / PROBE : off }];
  }).sort((one, other) => one.off - other.off);
  if (!best) throw new Error(`${CALL}: the font “${how.font ?? ''}” is not on this Mac. Leave it out, and the nearest one is found.`);
  if (best.off > (alone ? 0.42 : FARTHEST)) throw new Error(`${CALL}: “${old}” is not what stands in that box, or the box holds more than that one line. Look again and give the words exactly as printed, large and small letters too, with a box close around them. Hand lettering and drawn letters cannot be set by a type: then did: 'ask'.`);
  if (best.off > (alone ? 0.36 : 0.42)) warn(`“${old}” is in a type that is not on this Mac; the new words are in ${best.font}, the nearest. Say so in your answer.`);

  const { scale } = best, stretch = held(best.stretch, 0.8, 1.25), made = lineOf(best.type, text, best.space, best.isSmall, best.word);
  if (!made) throw new Error(`${CALL}: the new words have nothing to print.`);
  // Set as the line next to it is: on one middle, or from one edge.
  const middleOf = ({ bottom, top }: Box): number => (top + bottom) / 2, [next] = beside.filter((line) => line.right - line.left > high * 2).sort((one, other) => Math.abs(middleOf(one) - (t + b) / 2) - Math.abs(middleOf(other) - (t + b) / 2)), offBy = (at: (box: Box) => number, own: number): number => (next ? Math.abs(at(next) - own) : Infinity), atMiddle = offBy(({ left, right }) => (left + right) / 2, x0 + (il + ir) / 2), atLeft = offBy(({ left }) => left, x0 + il), atRight = offBy(({ right }) => right, x0 + ir);
  const align = how.align ?? (Math.min(atLeft, atRight) < high * 0.15 && atMiddle > high * 0.6 ? (atLeft <= atRight ? 'left' : 'right') : 'center');
  let shift = 0, tight = 1, tall = made.height * scale, long = made.width * scale * stretch;
  // Both lines stand on one foot line, whatever hangs below it.
  const foot = (it + ib) / 2 + (PROBE * 1.25 - best.line.top - best.line.height / 2) * scale, topOf = (): number => foot + shift * high - (PROBE * 1.25 - made.top) * scale * tight, leftOf = (): number => (align === 'center' ? (il + ir) / 2 - long / 2 : align === 'right' ? ir - long : il);
  // Never over other print, nor close at it, nor over the edge of the ground.
  const beyond = Math.max(1, Math.round(high * 0.04)), isOther = (p: number): boolean => isOff[p] === 1 && !isInk[p] && sizes[map[p]!]! > 6;
  const isFree = (): boolean => {
    const left = Math.round(leftOf()), top = Math.round(topOf()), side = high * 0.1;
    if (left - side + x0 < 0 || left + long + side + x0 > W || top + y0 < 0 || top + tall + y0 > H) return false;
    let hit = 0, full = 0;
    for (let y = 0; y < tall; y += 1) for (let x = 0; x < long; x += 1) {
      if (made.data[(Math.min(made.height - 1, Math.floor(y / tall * made.height)) * made.width + Math.min(made.width - 1, Math.floor(x / long * made.width))) * 4 + 3]! < 90) continue;
      const px = left + x, py = top + y, p = py * w + px;
      full += 1; if (px >= 0 && py >= 0 && px < w && py < h && [p, p + beyond, p - beyond, p + beyond * w, p - beyond * w].some(isOther)) hit += 1;
    }
    return hit <= full * 0.003;
  };
  // Where a long tail or a swash of the old word went, the new one may stand a little higher or lower.
  const fits = (): boolean => [0, -0.08, 0.08, -0.16, -0.24, -0.32].some((one) => { shift = one; return isFree(); });
  while (!fits() && tight > 0.7) { tight *= 0.96; tall = made.height * scale * tight; long = made.width * scale * stretch * tight; }
  const isRoom = isFree();
  if (!isRoom) throw new Error(`${CALL}: “${text}” has no room on the free ground there, even at 0.7 of the size: other print, or the edge of the ground, is in its way. Shorter words, or answer with did: 'ask'.`);
  if (tight < 0.9) warn(`“${text}” is longer than “${old}” and was set at ${tight.toFixed(2)} of its size to fit.`);

  // The new ink, as soft at its edges as the old.
  const soft = resize(made, { width: Math.max(1, Math.round(long)), height: Math.max(1, Math.round(tall)), fit: 'stretch' }), left = Math.round(leftOf()), top = Math.round(topOf()), blur = softness(oldCover);
  const cover = new Float32Array(w * h);
  for (let y = 0; y < soft.height; y += 1) for (let x = 0; x < soft.width; x += 1) { const px = left + x, py = top + y; if (px >= 0 && py >= 0 && px < w && py < h) cover[py * w + px] = soft.data[(y * soft.width + x) * 4 + 3]! / 255; }
  const laid = blurred(cover, w, h, blur);
  for (let p = 0; p < laid.length; p += 1) {
    if (!goes[p] && laid[p]! < 0.004) continue;
    const to = ((y0 + Math.floor(p / w)) * W + x0 + p % w) * 4;
    for (let c = 0; c < 3; c += 1) {
      const bare = LINEAR[Math.round(held(now[p * 3 + c]!, 0, 255))]!, rough = (bare + 0.01) / (light(p, c) + 0.01), grain = bright ? held(rough, 0.85, 1.15) : rough, print = bright ? bright(p, c) : own ? shine[c]! * light(p, c) / median3(light, solid, c) : ink[c]! * light(p, c);
      out.data[to + c] = laid[p]! < 0.004 ? Math.round(held(now[p * 3 + c]!, 0, 255)) : encodeLinear(held(bare + (print * (1 + (grain - 1) * 0.6) - bare) * laid[p]!, 0, 1));
    }
  }
  return out;
}

/** The pixels of letters at either end of a line that touch something else, as hair or an edge, and so were taken for a part of it: as tall as the line, in its ink, and close by. */
function grownOn({ h, isInk, isOff, map, sizes, w }: { readonly isInk: Uint8Array; readonly isOff: Uint8Array; readonly map: ArrayLike<number>; readonly sizes: ArrayLike<number>; readonly w: number; readonly h: number }, line: Box, value: (p: number, c: number) => number, ground: (p: number, c: number) => number): number[] {
  const all = Array.from(isInk.keys()).filter((p) => isInk[p]);
  if (!all.length) return [];
  const high = line.bottom - line.top, ink = [0, 1, 2].map((c) => median(all.map((p) => value(p, c)))), far = Math.max(...ink.map((one, c) => Math.abs(one - median(all.map((p) => ground(p, c)))))), isLike = (p: number): boolean => ink.every((one, c) => Math.abs(value(p, c) - one) < far * 0.35);
  const own = patches(Uint8Array.from(isOff, (off, p) => (off && !isInk[p] && isLike(p) ? 1 : 0)), w, h, true), boxes = Array.from(own.sizes, () => ({ left: w, top: h, right: 0, bottom: 0, of: 0 })), out: number[] = [];
  for (let p = 0; p < own.map.length; p += 1) if (own.map[p]) { const box = boxes[own.map[p]!]!, x = p % w, y = (p - x) / w; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); box.of = map[p]!; }
  let { left, right } = line;
  // The nearest first, so that a second one may follow it.
  const isLetter = boxes.map((box, n) => ({ box, n })).filter(({ box, n }) => n && box.bottom - box.top > high * 0.65 && box.bottom - box.top < high * 1.2 && box.right - box.left < high * 1.5 && Math.min(box.bottom, line.bottom) - Math.max(box.top, line.top) > (box.bottom - box.top) * 0.85 && sizes[box.of]! > own.sizes[n]! * 1.3)
    .sort((one, other) => Math.max(left - one.box.right, one.box.left - right) - Math.max(left - other.box.right, other.box.left - right)).filter(({ box }) => { if (Math.max(left - box.right, box.left - right) > high * 0.3) return false; left = Math.min(left, box.left); right = Math.max(right, box.right); return true; }).map(({ n }) => n);
  if (!isLetter.length) return [];
  // Its soft rim, half letter and half what it touches, goes with it.
  const rim = Math.max(2, Math.round(high * 0.06)), isTaken = new Uint8Array(w * h);
  for (let p = 0; p < own.map.length; p += 1) if (isLetter.includes(own.map[p]!)) for (let dy = -rim; dy <= rim; dy += 1) for (let dx = -rim; dx <= rim; dx += 1) { const x = p % w + dx, y = Math.floor(p / w) + dy, q = y * w + x; if (x >= 0 && y >= 0 && x < w && y < h && isOff[q] && !isInk[q] && !isTaken[q]) { isTaken[q] = 1; out.push(q); } }
  return out;
}

interface Type { readonly glyph: (letter: string) => Picture | null; readonly advance: (letter: string) => number }
/** Each letter of a type alone, black, and how far the next one stands from it. */
function typeOf(letters: Letters, look: { readonly font: string; readonly bold: boolean; readonly italic: boolean }): Type | null {
  const how = { ...look, size: PROBE, color: '#000000' }, glyphs = new Map<string, Picture | null>(), advances = new Map<string, number>(), MANY = 48, SMALLER = 20;
  if (!letters('n', how)) return null;
  return {
    glyph: (letter) => { let one = glyphs.get(letter); if (one === undefined) { const made = letters(letter, how); one = made && inkBox(made) ? cut(made) : null; glyphs.set(letter, one); } return one; },
    advance: (letter) => { let one = advances.get(letter); if (one === undefined) { one = ((letters((letter === ' ' ? '\u00a0' : letter).repeat(MANY), { ...how, size: SMALLER })?.width ?? SMALLER * 2) - SMALLER * 2) / MANY * PROBE / SMALLER; advances.set(letter, one); } return one; },
  };
}
/** One line, `space` more between its letters and `word` more between its words, cut to its ink; `top` is where that lies when the foot line is at 1.25 of the size. */
function lineOf({ advance, glyph }: Type, text: string, space: number, isSmall: boolean, word = 0): Picture | null {
  let pen = PROBE;
  const all = [...text], laid = all.flatMap((given, n) => { const small = isSmall && /\p{L}/u.test(given) && n > 0 && /\p{L}/u.test(all[n - 1]!) ? SMALL : 1, letter = isSmall ? given.toUpperCase() : given, full = glyph(letter), one = full && small < 1 ? { ...resize(full, { width: Math.max(1, Math.round(full.width * small)), height: Math.max(1, Math.round(full.height * small)), fit: 'stretch' }), left: PROBE + (full.left - PROBE) * small, top: Math.round(PROBE * 1.25 - (PROBE * 1.25 - full.top) * small) } : full, left = one ? one.left + pen - PROBE : 0; pen += advance(letter) * small + space + (letter === ' ' ? word : 0); return one ? [{ one, left: Math.round(left) }] : []; });
  if (!laid.length) return null;
  const left = Math.min(...laid.map((each) => each.left)), top = Math.min(...laid.map(({ one }) => one.top)), width = Math.max(...laid.map((each) => each.left + each.one.width)) - left, height = Math.max(...laid.map(({ one }) => one.top + one.height)) - top, data = new Uint8ClampedArray(width * height * 4);
  for (const { left: at, one } of laid) for (let y = 0; y < one.height; y += 1) for (let x = 0; x < one.width; x += 1) { const to = ((y + one.top - top) * width + x + at - left) * 4 + 3; data[to] = Math.max(data[to]!, one.data[(y * one.width + x) * 4 + 3]!); }
  return { width, height, left, top, data };
}

/** One letter alone, whatever its size: its shape, how wide it is to its height, and how high it is. */
interface Sign { readonly cover: Float32Array; readonly wide: number; readonly high: number }
const SIGN = { width: 40, height: 56 };
function signOf(of: Picture, box: Box): Sign {
  const small = resize(cut({ ...of, left: 0, top: 0 }, box), { ...SIGN, fit: 'stretch' });
  return { cover: blurred(Float32Array.from({ length: SIGN.width * SIGN.height }, (_, p) => small.data[p * 4 + 3]! / 255), SIGN.width, SIGN.height, 4), wide: (box.right - box.left) / (box.bottom - box.top), high: box.bottom - box.top };
}
/** The letters of a line from left to right; a dot belongs to the letter under it. */
function lettersIn(of: Picture): Box[] {
  const { height, width } = of, { map, sizes } = patches(Uint8Array.from({ length: width * height }, (_, p) => (of.data[p * 4 + 3]! > 110 ? 1 : 0)), width, height, true), boxes = sizes.map(() => ({ left: width, top: height, right: 0, bottom: 0 }));
  for (let p = 0; p < map.length; p += 1) if (map[p]) { const box = boxes[map[p]!]!, x = p % width, y = (p - x) / width; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); }
  const out: Box[] = [];
  for (const box of boxes.filter((_, n) => n && sizes[n]! > height * height * 0.003).sort((a, b) => a.left - b.left)) {
    const last = out.at(-1);
    if (last && Math.min(last.right, box.right) - box.left > Math.min(last.right - last.left, box.right - box.left) * 0.6) out[out.length - 1] = { left: Math.min(last.left, box.left), top: Math.min(last.top, box.top), right: Math.max(last.right, box.right), bottom: Math.max(last.bottom, box.bottom) }; else out.push(box);
  }
  return out;
}
/** How unlike the letters of a type are to the old ones, each against its own: neither a bow nor the room between them counts. `wide`: how much wider the old ones are; `scale`: how tall, to the type at its probe size. */
function signsOff(old: readonly Sign[], signs: readonly string[], { glyph }: Type, isSmall: boolean): { readonly off: number; readonly wide: number; readonly scale: number } {
  const found = signs.map((sign) => glyph(isSmall ? sign.toUpperCase() : sign)), tall = Math.max(...found.map((one) => one?.height ?? 0)), tallest = Math.max(...old.map(({ high }) => high));
  if (found.some((one) => !one)) return { off: 1, wide: 1, scale: 1 };
  const all = found.map((one, n) => { const sign = signOf(one!, { left: 0, top: 0, right: one!.width, bottom: one!.height }), mine = old[n]!; return { off: unlike(sign.cover, mine.cover), wide: Math.log(mine.wide / sign.wide), high: Math.abs(mine.high / tallest - (isSmall && n ? SMALL : 1) * sign.high / tall) }; }), usual = median(all.map(({ wide }) => wide));
  return { wide: Math.exp(usual), scale: median(found.map((one, n) => old[n]!.high / (one!.height * (isSmall && n ? SMALL : 1)))), off: all.reduce((sum, { high, off, wide }) => sum + off + 0.4 * Math.min(0.5, Math.abs(wide - usual)) + 0.6 * high, 0) / all.length + 0.4 * Math.abs(usual) };
}

const usualLight = new WeakMap<readonly number[], number[]>();
function median3(light: (p: number, c: number) => number, solid: readonly number[], c: number): number {
  let known = usualLight.get(solid);
  if (!known) { known = [0, 1, 2].map((one) => median(solid.map((p) => light(p, one)))); usualLight.set(solid, known); }
  return known[c]!;
}
function fillCover(width: number, height: number, at: (x: number, y: number) => number): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data[(y * width + x) * 4 + 3] = at(x, y) * 255;
  return { width, height, left: 0, top: 0, data };
}
/** The color of ink that is lighter than its ground, where its own light falls off evenly: the color of the ground says nothing about it. Beyond the old words it stays as it was at their end. */
function lightOf(solid: readonly number[], w: number, value: (p: number, c: number) => number): (p: number, c: number) => number {
  const from = solid.reduce((least, p) => Math.min(least, p % w), w), to = solid.reduce((most, p) => Math.max(most, p % w), from + 1), at = (x: number): number => held((x - from) / (to - from), 0, 1), some = solid.filter((_, n) => n % Math.ceil(solid.length / 4000) === 0);
  const fits = [0, 1, 2].map((c) => { const middles = [0, 1].map((half) => some.filter((p) => (at(p % w) > 0.5 ? 1 : 0) === half)).map((part) => (part.length > 20 ? { x: median(part.map((p) => at(p % w))), y: median(part.map((p) => value(p, c))) } : null)), [a, b] = middles; return a && b ? { a: a.y - (b.y - a.y) / (b.x - a.x) * a.x, b: (b.y - a.y) / (b.x - a.x) } : { a: median(some.map((p) => value(p, c))), b: 0 }; });
  return (p, c) => Math.max(0, fits[c]!.a + fits[c]!.b * at(p % w));
}
/** What one smooth light leaves of the slow change of a ground, carried in under what stands on it. */
function leftIn(w: number, h: number, cell: number, isBare: (p: number) => boolean, off: (p: number, c: number) => number): (p: number, c: number) => number {
  const wide = Math.ceil(w / cell) + 1, tall = Math.ceil(h / cell) + 1, many = new Float32Array(wide * tall), sums = [0, 1, 2].map(() => new Float32Array(wide * tall));
  for (let p = 0; p < w * h; p += 1) if (isBare(p)) { const at = Math.round(Math.floor(p / w) / cell) * wide + Math.round(p % w / cell); many[at]! += 1; for (let c = 0; c < 3; c += 1) sums[c]![at]! += off(p, c); }
  const isKnown = Array.from(many, (one) => one >= cell * cell * 0.2), fields = sums.map((sum) => sum.map((one, n) => (isKnown[n] ? one / many[n]! : 0)));
  for (const field of fields) for (let round = 0; round < 120; round += 1) for (let n = 0; n < field.length; n += 1) if (!isKnown[n]) { const x = n % wide, near = [x ? n - 1 : -1, x < wide - 1 ? n + 1 : -1, n - wide, n + wide].filter((one) => one >= 0 && one < field.length); field[n] = near.reduce((sum, one) => sum + field[one]!, 0) / near.length; }
  return (p, c) => { const x = p % w / cell, y = Math.floor(p / w) / cell, x0 = Math.min(wide - 2, Math.floor(x)), y0 = Math.min(tall - 2, Math.floor(y)), fx = x - x0, fy = y - y0, at = y0 * wide + x0, field = fields[c]!; return (field[at]! * (1 - fx) + field[at + 1]! * fx) * (1 - fy) + (field[at + wide]! * (1 - fx) + field[at + wide + 1]! * fx) * fy; };
}
/** Over how many pixels an edge of this print goes from nothing to full. */
function softness({ data, height, width }: Picture): number {
  let half = 0, rim = 0;
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const p = (y * width + x) * 4 + 3, a = data[p]!; if (a > 38 && a < 217) half += 1; if (a >= 128 && [4, -4, width * 4, -width * 4].some((by) => data[p + by]! < 128)) rim += 1; }
  return rim ? held(half / rim, 0.6, 8) : 1;
}
function blurred(field: Float32Array, width: number, height: number, over: number): Float32Array {
  const sigma = Math.max(0.35, over * 0.32), radius = Math.max(1, Math.ceil(sigma * 2.5)), weights = Array.from({ length: radius * 2 + 1 }, (_, n) => Math.exp(-(((n - radius) / sigma) ** 2) / 2)), sum = weights.reduce((a, b) => a + b, 0);
  let now = field;
  for (const stride of [1, width]) {
    const next = new Float32Array(now.length);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x, at = stride === 1 ? x : y, long = stride === 1 ? width : height; let total = 0; for (let n = -radius; n <= radius; n += 1) { const q = held(at + n, 0, long - 1); total += now[p + (q - at) * stride]! * weights[n + radius]!; } next[p] = total / sum; }
    now = next;
  }
  return now;
}
