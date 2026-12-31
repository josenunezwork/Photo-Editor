/**
 * A flat picture, a finished ad or price card, as a file with layers: ground, shadow, product, plates and buttons, words. What the words say is told by
 * whoever can read; their place, font, size and color are found here. Words whose font is not known for sure stay a picture, and the notes say so.
 */
import type { LayerEffectsInfo, TextStyle } from 'ag-psd';
import { median } from '@/lib/marketplace/color';
import { dimensionText } from '@/lib/shell/copyFormat';

import { unlike } from './finished';
import type { KitFolder } from './folder';
import { Layer, type Doc } from './kit';
import { blankPicture, checkedPicture, colorText, cut, fill, inkBox, type Box, type Picture, type Rgb } from './pictures';
import { makeRecords } from './records';
import { familyOf, likeness, wordsDrawnAnew, type WordStyle } from './redraw';
import { isScene, patches, solve, termsAt, things } from './things';

export interface FlatWords {
  /** Exactly as printed; a line break where a new line begins. */ readonly text: string;
  /** Close around them: left, top, right, bottom in pixels of the picture. */ readonly box: readonly number[];
  /** Of the layer; a list finds it by this. */ readonly name?: string;
  readonly align?: Align;
  /** The words are set anew in this font, by its name in Photoshop, also where it is not quite the old one. */ readonly font?: string;
}
export interface LayeredHow { readonly words?: readonly FlatWords[] }
export interface LayeredTools extends Pick<KitFolder, 'letters' | 'advance' | 'print'> {
  newFile(size: { width: number; height: number }): Doc;
  /** The app's own cutter, where it can be asked: a cleaner outline of the product than the even ground gives. */
  cutOut?(photo: Picture, words: string, box: readonly number[]): Promise<Picture>;
}
type Align = 'left' | 'center' | 'right';

const CALL = "layered(photo, { words: [{ text: 'Terra Mug', box: [60, 1125, 432, 1205], name: 'name' }] })";
/** By their names in Photoshop; `familyOf` tells family and weight. One that is not on this Mac is passed over. */
const FONTS = [
  ...['Regular', 'Medium', 'DemiBold', 'Bold', 'Heavy', 'Italic', 'BoldItalic'].flatMap((cutName) => [`AvenirNext-${cutName}`, `AvenirNextCondensed-${cutName}`]), 'Avenir-Light', 'Avenir-Medium', 'Avenir-Heavy', 'Avenir-Black',
  'HelveticaNeue-Light', 'HelveticaNeue', 'HelveticaNeue-Medium', 'HelveticaNeue-Bold', 'HelveticaNeue-Italic', 'HelveticaNeue-BoldItalic', 'ArialMT', 'Arial-BoldMT', 'Arial-ItalicMT', 'ArialNarrow', 'ArialNarrow-Bold', 'Verdana', 'Verdana-Bold', 'Tahoma', 'Tahoma-Bold', 'TrebuchetMS', 'TrebuchetMS-Bold', 'Impact',
  'Futura-Medium', 'Futura-Bold', 'GillSans-Light', 'GillSans', 'GillSans-SemiBold', 'GillSans-Bold', 'Optima-Regular', 'Optima-Bold', 'DINAlternate-Bold', 'DINCondensed-Bold', 'Copperplate', 'Copperplate-Bold',
  'Georgia', 'Georgia-Bold', 'Georgia-Italic', 'TimesNewRomanPSMT', 'TimesNewRomanPS-BoldMT', 'TimesNewRomanPS-ItalicMT', 'Baskerville', 'Baskerville-SemiBold', 'Baskerville-Bold', 'Baskerville-Italic', 'Palatino-Roman', 'Palatino-Bold', 'Charter-Roman', 'Charter-Bold', 'Charter-Black', 'Didot', 'Didot-Bold', 'Didot-Italic', 'HoeflerText-Regular', 'Cochin', 'Cochin-Bold',
  'Rockwell-Regular', 'Rockwell-Bold', 'AmericanTypewriter', 'AmericanTypewriter-Semibold', 'AmericanTypewriter-Bold', 'CourierNewPSMT', 'CourierNewPS-BoldMT', ...['Montserrat', 'Poppins', 'Roboto', 'OpenSans', 'Lato', 'Inter'].flatMap((name) => ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black'].map((cutName) => `${name}-${cutName}`)),
];
/** Below the first the words are not what stands there. */
const NOT_THERE = 0.3;
/** Ground that differs this much, of 255, from one smooth light is busy. */
const BUSY = 9;
/** The noise that a .jpg leaves around a sharp edge reaches so far. */
const NOISE = 8;
/** How much of its height a soft shadow may differ from a drop shadow, of 255. */
const SAME_SHADOW = 2.6;

const wide = ({ left, right }: Box): number => right - left, high = ({ bottom, top }: Box): number => bottom - top;
const held = (value: number, low: number, most: number): number => Math.min(most, Math.max(low, value));
const grown = ({ bottom, left, right, top }: Box, by: number, { height, width }: { width: number; height: number }): Box => ({ left: Math.max(0, Math.round(left - by)), top: Math.max(0, Math.round(top - by)), right: Math.min(width, Math.round(right + by)), bottom: Math.min(height, Math.round(bottom + by)) });
const isIn = ({ bottom, left, right, top }: Box, x: number, y: number): boolean => x >= left && x < right && y >= top && y < bottom;

/** All within `by` pixels of what is marked. */
function spread(marked: Uint8Array, width: number, height: number, by: number): Uint8Array {
  let now = marked;
  for (const [stride, long, next, lines] of [[1, width, width, height], [width, height, 1, width]] as const) {
    const out = new Uint8Array(now.length);
    for (let line = 0; line < lines; line += 1) {
      for (let n = 0, last = -Infinity; n < long; n += 1) { const at = line * next + n * stride; if (now[at]) last = n; if (n - last <= by) out[at] = 1; }
      for (let n = long - 1, last = Infinity; n >= 0; n -= 1) { const at = line * next + n * stride; if (now[at]) last = n; if (last - n <= by) out[at] = 1; }
    }
    now = out;
  }
  return now;
}

interface Light { readonly at: (x: number, y: number, c: number) => number; /** How far the ground lies from it, as a rule. */ readonly usual: number }
/** One smooth light through what most of these places show. */
function lightOn({ data, width }: Picture, box: Box, isAsked: (x: number, y: number) => boolean, middle?: Rgb, isRim = false): Light {
  const w = wide(box), h = high(box), step = Math.max(1, Math.round(Math.sqrt(w * h / (isRim ? 90000 : 9000)))), places: (readonly [number, number])[] = [];
  for (let y = box.top + (step >> 1); y < box.bottom; y += step) for (let x = box.left + (step >> 1); x < box.right; x += step) if (isAsked(x, y)) places.push([x, y]);
  const value = ([x, y]: readonly [number, number], c: number): number => data[(y * width + x) * 4 + c]!, terms = ([x, y]: readonly [number, number]): number[] => termsAt((x - box.left) / w, (y - box.top) / h), start = middle ?? [0, 1, 2].map((c) => median(places.map((one) => value(one, c))));
  let fits: Float64Array[] = start.map((one) => Float64Array.from([one, 0, 0, 0, 0, 0])), reach = 36, usual = Infinity;
  const at = (x: number, y: number, c: number): number => { const fit = fits[c]!, u = (x - box.left) / w, v = (y - box.top) / h; return held(fit[0]! + fit[1]! * u + fit[2]! * v + fit[3]! * u * u + fit[4]! * u * v + fit[5]! * v * v, 0, 255); };
  for (let round = 0; round < 8; round += 1) {
    const offs = places.map((one) => Math.max(...[0, 1, 2].map((c) => Math.abs(value(one, c) - at(one[0], one[1], c))))), kept = places.filter((_, n) => offs[n]! <= reach);
    if (kept.length < 40) break;
    const rows = kept.map(terms);
    fits = [0, 1, 2].map((c) => solve(rows, kept.map((one) => value(one, c))));
    usual = median(offs.filter((one) => one <= reach)); reach = Math.max(5, Math.min(reach * 0.75, usual * 4));
  }
  return { at, usual };
}

/** What lies around a gap runs through it, from the coarse to the fine: `of` has `many` numbers for each pixel, and those of the gap are made anew. */
function runThrough(of: Float32Array, gap: Uint8Array, width: number, height: number, many: number): Float32Array {
  const isCoarsest = Math.min(width, height) <= 2, out = of.slice(), open: number[] = [];
  for (let at = 0; at < gap.length; at += 1) if (gap[at]) open.push(at);
  if (!open.length) return out;
  if (isCoarsest || open.length === gap.length) {
    const sums = new Float64Array(many); let count = 0;
    for (let at = 0; at < gap.length; at += 1) if (!gap[at]) { count += 1; for (let c = 0; c < many; c += 1) sums[c]! += of[at * many + c]!; }
    for (const at of open) for (let c = 0; c < many; c += 1) out[at * many + c] = count ? sums[c]! / count : 0;
    return out;
  }
  const w = Math.ceil(width / 2), h = Math.ceil(height / 2), half = new Float32Array(w * h * many), known = new Uint8Array(w * h), rest = new Uint8Array(w * h);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const at = y * width + x, to = (y >> 1) * w + (x >> 1); if (gap[at]) continue; known[to]! += 1; for (let c = 0; c < many; c += 1) half[to * many + c]! += of[at * many + c]!; }
  for (let at = 0; at < known.length; at += 1) if (known[at]) for (let c = 0; c < many; c += 1) half[at * many + c]! /= known[at]!; else rest[at] = 1;
  const coarse = runThrough(half, rest, w, h, many);
  for (const at of open) {
    const x = at % width, y = (at - x) / width, u = held((x + 0.5) / 2 - 0.5, 0, w - 1), v = held((y + 0.5) / 2 - 0.5, 0, h - 1), l = Math.floor(u), t = Math.floor(v), r = Math.min(w - 1, l + 1), b = Math.min(h - 1, t + 1), a = u - l, d = v - t;
    for (let c = 0; c < many; c += 1) out[at * many + c] = (coarse[(t * w + l) * many + c]! * (1 - a) + coarse[(t * w + r) * many + c]! * a) * (1 - d) + (coarse[(b * w + l) * many + c]! * (1 - a) + coarse[(b * w + r) * many + c]! * a) * d;
  }
  for (let round = 0; round < 12; round += 1) for (const at of open) {
    const x = at % width, l = x ? at - 1 : at, r = x < width - 1 ? at + 1 : at, t = at >= width ? at - width : at, b = at + width < gap.length ? at + width : at;
    for (let c = 0; c < many; c += 1) out[at * many + c] = (out[l * many + c]! + out[r * many + c]! + out[t * many + c]! + out[b * many + c]!) / 4;
  }
  return out;
}
/** The picture with these pixels made anew from what lies around them, with the grain of what lies beside them. */
function closed(picture: Picture, gap: Uint8Array, /** Only these of them. */ own = gap): Picture {
  const { data, height, width } = picture, box = { left: width, top: height, right: 0, bottom: 0 };
  own.forEach((is, at) => { if (is) { const x = at % width, y = (at - x) / width; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); } });
  if (!box.right) return picture;
  const part = grown(box, 24 + Math.max(wide(box), high(box)) * 0.1, picture), w = wide(part), h = high(part), of = new Float32Array(w * h * 3), here = new Uint8Array(w * h), out = { ...picture, data: data.slice() };
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const from = (y + part.top) * width + x + part.left, to = y * w + x; here[to] = gap[from]!; for (let c = 0; c < 3; c += 1) of[to * 3 + c] = data[from * 4 + c]!; }
  const now = runThrough(of, here, w, h, 3), smooth = runThrough(of, Uint8Array.from({ length: w * h }, (_, at) => Number((at % w + Math.floor(at / w)) % 4 !== 0 || here[at])), w, h, 3);
  // Grain: what the nearest bare place, straight above, below or beside, has over its own smooth light.
  const steps = [6, 12, 20, 32, 48, 72, 108, 160, 240, 360].flatMap((by) => [[0, -by], [0, by], [-by, 0], [by, 0]] as const);
  for (let at = 0; at < here.length; at += 1) if (own[(Math.floor(at / w) + part.top) * width + at % w + part.left]) {
    const x = at % w, y = (at - x) / w, bare = steps.find(([dx, dy]) => x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h && !here[at + dy * w + dx]), from = bare ? at + bare[1] * w + bare[0] : -1, to = ((y + part.top) * width + x + part.left) * 4;
    for (let c = 0; c < 3; c += 1) out.data[to + c] = now[at * 3 + c]! + (from < 0 ? 0 : held(of[from * 3 + c]! - smooth[from * 3 + c]!, -5, 5));
  }
  return out;
}

// ── Words ──

interface Fitted { readonly font: string; readonly size: number; /** Pixels between letters. */ readonly spacing: number; readonly like: number }
interface Seen {
  readonly said: FlatWords; readonly box: Box; /** What of each pixel is ink, on the whole of `box`; its color is that of the ink. */ readonly cover: Picture; readonly ink: Rgb; readonly light: Light;
  /** Marked on the whole picture. */ readonly mark: Uint8Array; readonly lines: readonly Box[]; readonly isStruck: boolean; readonly isMany: boolean; readonly fit: Fitted | null; readonly leading: number; /** The drop shadow of the words themselves. */ readonly shadowed: LayerEffectsInfo | null;
}

function boxOf(value: unknown, { height, width }: Picture, text: string): Box {
  const list = Array.isArray(value) ? value as unknown[] : value && typeof value === 'object' && 'left' in value ? [(value as Box).left, (value as Box).top, (value as Box).right, (value as Box).bottom] : [], [left, top, right, bottom] = list.map(Number);
  if (list.length !== 4 || ![left, top, right, bottom].every(Number.isFinite) || right! <= left! || bottom! <= top! || left! >= width || top! >= height || right! <= 0 || bottom! <= 0) throw new Error(`layered: “${text}” needs a box in the picture, [left, top, right, bottom] in its own pixels, close around the words: seen(photo, […]).`);
  return grown({ left: left!, top: top!, right: right!, bottom: bottom! }, 0, { height, width });
}
/** Where more than a quarter is ink. */
function solidBox({ data, height, width }: Picture): Box | null {
  const box = { left: width, top: height, right: 0, bottom: 0 };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! > 64) { box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); }
  return box.right ? box : null;
}

/** One line in a font, with the bar through it, cut to its ink; its left and top are counted from the beginning of its foot line. */
function lineIn({ letters, advance }: LayeredTools, text: string, font: string, size: number, spacing: number, isStruck: boolean): Picture | null {
  const known = familyOf(font), how = known && { font: known.family, size, color: '#000000', bold: known.weight >= 600, weight: known.weight, italic: known.italic, spacing }, made = how && letters(text, how), box = made && solidBox(made);
  if (!how || !made || !box) return null;
  const long = isStruck ? Math.round(advance?.(text, how) ?? box.right - size) : 0, thick = Math.max(1, Math.round(size * 0.05)), left = Math.min(box.left, isStruck ? Math.round(size) : Infinity), out = cut(made, { ...box, left, right: Math.max(box.right, Math.round(size) + long) });
  if (isStruck) for (let y = 0; y < thick; y += 1) for (let x = 0; x < long; x += 1) { const row = Math.round(size * 1.25) + Math.round(-size * 0.28) + y - box.top, column = Math.round(size) + x - left; if (row >= 0 && row < out.height && column < out.width) out.data[(row * out.width + column) * 4 + 3] = 255; }
  return { ...out, left: left - Math.round(size), top: box.top - Math.round(size * 1.25) };
}

/** Of all fonts the one in which the line, as tall and as wide as the old one, covers the same pixels. */
function fontOf(tools: LayeredTools, text: string, shape: Picture, isStruck: boolean, only?: string): Fitted | null {
  const gaps = Math.max(1, [...text].length - (isStruck ? 0 : 1)), value = ({ like, size, spacing }: Fitted): number => like - 0.12 * Math.abs(spacing / size);
  const set = (font: string, size: number): Fitted | null => {
    let spacing = 0, made = lineIn(tools, text, font, size, 0, isStruck);
    if (!made) return null;
    for (let round = 0; round < 2; round += 1) {
      const next = spacing + (shape.width - made.width) / gaps;
      if (Math.abs(next - spacing) * gaps < 0.7) break;
      spacing = next;
      if (spacing < size * -0.08 || spacing > size * 0.5) return null;
      made = lineIn(tools, text, font, size, spacing, isStruck);
      if (!made) return null;
    }
    return { font, size, spacing, like: Math.abs(made.height - shape.height) > 2 + shape.height * 0.06 ? 0 : likeness({ ...made, left: 0, top: 0 }, shape) };
  };
  const first = (only ? [only] : FONTS).flatMap((font) => { const probe = lineIn(tools, text, font, 100, 0, isStruck), one = probe && set(font, 100 * shape.height / probe.height); return one ? [one] : []; }).sort((a, b) => value(b) - value(a)).slice(0, 5);
  // The one that was asked for is set in its own width, whatever the old one had.
  if (only && !first.length) { const probe = lineIn(tools, text, only, 100, 0, isStruck); return probe && { font: only, size: Math.round(100 * Math.min(shape.height / probe.height, shape.width * 1.15 / probe.width)), spacing: 0, like: 0 }; }
  const finer = first.flatMap((one) => [-0.04, -0.03, -0.02, -0.01, 0, 0.01, 0.02, 0.03, 0.04].map((by) => one.size * (1 + by)).flatMap((size) => [size, Math.round(size)]).flatMap((size) => { const made = size >= 4 ? set(one.font, size) : null; return made ? [made] : []; }));
  // A whole number of pixels and no tracking is what people type.
  const best = [...first, ...finer].sort((a, b) => value(b) + (Number.isInteger(b.size) ? 0.004 : 0) - value(a) - (Number.isInteger(a.size) ? 0.004 : 0))[0] ?? null;
  if (!best) return null;
  const tidy = Math.abs(best.spacing / best.size) < 0.012 ? 0 : Math.round(best.spacing / best.size * 200) / 200 * best.size, made = lineIn(tools, text, best.font, best.size, tidy, isStruck), like = made ? likeness({ ...made, left: 0, top: 0 }, shape) : 0;
  return like > best.like - 0.03 ? { ...best, spacing: tidy, like } : best;
}

/** The words where they were read off, and all that can be told of them. */
function wordsAt(tools: LayeredTools, flat: Picture, said: FlatWords): Seen {
  const rows = said.text.split('\n'), given = boxOf(said.box, flat, said.text), tall = high(given) / rows.length, more = held(tall * 0.6, 8, 90), area = grown(given, more, flat), { height, width } = flat, w = wide(area), h = high(area), near = grown(given, tall * 0.12, flat);
  const light = lightOn(flat, area, (x, y) => isIn(near, x, y));
  const busy = (): Error => new Error(`layered: “${said.text}” stands on a busy photo or a pattern, and what lies under the words cannot be put back by code. Take the words off with imagine first, or make the layers by hand.`), letterCount = [...said.text].filter((one) => one.trim()).length;
  if (!(light.usual <= BUSY)) throw busy();
  const value = (x: number, y: number, c: number): number => flat.data[(y * width + x) * 4 + c]!, off = Float32Array.from({ length: w * h }, (_, at) => { const x = at % w + area.left, y = Math.floor(at / w) + area.top; return Math.max(...[0, 1, 2].map((c) => Math.abs(value(x, y, c) - light.at(x, y, c)))); });
  const strong = Array.from(off).filter((one, at) => one > 14 && isIn(near, at % w + area.left, Math.floor(at / w) + area.top)).sort((a, b) => a - b), full = strong[Math.floor(strong.length * 0.8)] ?? 0, least = Math.max(12, light.usual * 4, full * 0.22);
  const lost = (): Error => new Error(`layered: “${said.text}” is not found at ${[given.left, given.top, given.right, given.bottom].join(', ')}. Look again: the words exactly as printed, large and small letters too, and a box close around them, seen(photo, […]).`);
  const { map, sizes } = patches(Uint8Array.from(off, (one) => Number(one > least)), w, h, true), boxes = sizes.map(() => ({ left: w, top: h, right: 0, bottom: 0 }));
  map.forEach((label, at) => { if (!label) return; const box = boxes[label]!, x = at % w, y = (at - x) / w; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); });
  // A line above or below, the rim of a button and the product reach in from outside; a letter has its middle in the box.
  const isInk = boxes.map((box, label) => label > 0 && sizes[label]! > 1 && isIn(near, (box.left + box.right) / 2 + area.left, (box.top + box.bottom) / 2 + area.top) && !((box.left === 0 && area.left > 0) || (box.top === 0 && area.top > 0) || (box.right === w && area.right < width) || (box.bottom === h && area.bottom < height)));
  const own = [...map.keys()].filter((at) => isInk[map[at]!]);
  if (own.length < 12) throw lost();
  const pieces = isInk.filter(Boolean).length;
  // Specks of the ground among them: more pieces than any letters, dots and accents have.
  if (pieces > letterCount * 3 + 6) throw busy();
  const far = own.map((at) => off[at]!).sort((a, b) => a - b)[Math.floor(own.length * 0.8)]!, solid = own.filter((at) => off[at]! >= far * 0.92), ink = [0, 1, 2].map((c) => median(solid.map((at) => value(at % w + area.left, Math.floor(at / w) + area.top, c)))) as unknown as [number, number, number];
  const mark = new Uint8Array(w * h);
  for (const at of own) mark[at] = 1;
  const rim = spread(mark, w, h, 2), cover = blankPicture(w, h);
  let others = 0;
  for (let at = 0; at < rim.length; at += 1) if (rim[at] && (mark[at] || !map[at])) {
    const x = at % w + area.left, y = Math.floor(at / w) + area.top;
    let along = 0, long = 0;
    for (let c = 0; c < 3; c += 1) { const ground = light.at(x, y, c), way = ink[c]! - ground; along += (value(x, y, c) - ground) * way; long += way * way; }
    const share = held(along / Math.max(1, long), 0, 1);
    if (share > 0.9 && [0, 1, 2].some((c) => Math.abs(value(x, y, c) - ink[c]!) > 46)) others += 1;
    if (share > 0.1) { cover.data.set(ink, at * 4); cover.data[at * 4 + 3] = share > 0.94 ? 255 : share * 255; }
  }
  const box = solidBox(cover);
  if (!box) throw lost();
  // A bar from one end to the other is a price that was struck out.
  let bar = 0;
  for (let y = Math.round(box.top + high(box) * 0.25); y < box.top + high(box) * 0.8; y += 1) { let count = 0; for (let x = box.left; x < box.right; x += 1) if (cover.data[(y * w + x) * 4 + 3]! > 110) count += 1; if (count > wide(box) * 0.96) bar += 1; }
  const isStruck = rows.length === 1 && [...said.text].length > 1 && bar > 0 && bar < high(box) * 0.2, lines = linesOf(cover, box, rows.length);
  if (!lines) throw new Error(`layered: “${said.text.replaceAll('\n', ' / ')}” does not stand in ${rows.length.toString()} ${rows.length === 1 ? 'line' : 'lines'} there. Write a line break, \\n, where a new line begins, or give each line as words of its own.`);
  const longest = lines.reduce((best, line, n) => (wide(line) > wide(lines[best]!) ? n : best), 0), shape = { ...cut(cover, lines[longest]!), left: 0, top: 0 }, fit = high(shapeBox(shape)) < 7 ? null : fontOf(tools, rows[longest]!, shape, isStruck, said.font);
  if (said.font && !fit) throw new Error(`layered: the font “${said.font}” is not on this Mac, or cannot be named here. Write it as Photoshop does, like 'AvenirNext-Bold', or leave it out.`);
  // Letters that hang together are a script, which no font here need have; single ones that look like nothing are other words.
  if ((!fit || fit.like < NOT_THERE) && high(lines[longest]!) >= 7 && !said.font && pieces > letterCount * 0.6) throw lost();
  const foot = (n: number): number => { const line = fit && lineIn(tools, rows[n]!, fit.font, fit.size, fit.spacing, false); return lines[n]!.top - (line?.top ?? 0); };
  const whole = new Uint8Array(width * height);
  for (const at of own) whole[(Math.floor(at / w) + area.top) * width + at % w + area.left] = 1;
  const rimmed = spread(mark, w, h, 2), dark = Float32Array.from({ length: w * h }, (_, at) => { const x = at % w + area.left, y = Math.floor(at / w) + area.top; return held(1 - [0, 1, 2].reduce((sum, c) => sum + value(x, y, c) / Math.max(1, light.at(x, y, c)), 0) / 3, 0, 0.95); });
  const goesOn = boxes.map((one) => one.left === 0 || one.top === 0 || one.right === w || one.bottom === h), fall = fallOf(cut(cover), dark, Uint8Array.from(map, (label, at) => Number(!rimmed[at] && !(label && goesOn[label]))), w, h), shadowed = fall && fall.opacity > 0.15 && fall.opacity * light.at((box.left + box.right) / 2 + area.left, (box.top + box.bottom) / 2 + area.top, 1) > 20 && fall.off < SAME_SHADOW * 2 ? effectOf(fall) : null;
  const placed = (one: Box): Box => ({ left: one.left + area.left, top: one.top + area.top, right: one.right + area.left, bottom: one.bottom + area.top });
  return { said, box: placed(box), cover: { ...cover, left: area.left, top: area.top }, ink, light, mark: whole, lines: lines.map(placed), isStruck, isMany: others > solid.length * 0.12, fit, leading: rows.length > 1 ? (foot(rows.length - 1) - foot(0)) / (rows.length - 1) : (fit?.size ?? high(box)) * 1.2, shadowed };
}
const shapeBox = ({ height, width }: Picture): Box => ({ left: 0, top: 0, right: width, bottom: height });
/** The lines from top to bottom: the emptiest rows part them. */
function linesOf(cover: Picture, box: Box, count: number): Box[] | null {
  if (count === 1) return [box];
  const full = Array.from({ length: high(box) }, (_, n) => { let sum = 0; for (let x = box.left; x < box.right; x += 1) sum += cover.data[((n + box.top) * cover.width + x) * 4 + 3]! > 64 ? 1 : 0; return sum; }), each = high(box) / count, cuts = [0];
  for (let n = 1; n < count; n += 1) { let best = Math.round(n * each); for (let y = Math.round((n - 0.35) * each); y < (n + 0.35) * each; y += 1) if (full[y]! < full[best]!) best = y; if (full[best]! > wide(box) * 0.08) return null; cuts.push(best); }
  cuts.push(high(box));
  const lines = cuts.slice(0, -1).map((from, n) => { const line = { left: 0, right: cover.width, top: box.top + from, bottom: box.top + cuts[n + 1]! }, part = { ...cut(cover, line), left: 0, top: 0 }, ink = solidBox(part); return ink && { left: ink.left, right: ink.right, top: ink.top + line.top, bottom: ink.bottom + line.top }; });
  return lines.every((line) => line !== null) ? lines : null;
}

// ── Plates ──

interface Plate { readonly box: Box; /** Marked on the whole picture, without its soft edge. */ readonly mark: Uint8Array; readonly picture: Picture }
/** The one color around these words, when it ends all around them in a shape of its own. */
function plateUnder(clean: Picture, { box, light }: Seen): { box: Box; mark: Uint8Array } | null {
  const { data, height, width } = clean, middle = [0, 1, 2].map((c) => light.at((box.left + box.right) / 2, (box.top + box.bottom) / 2, c)), reach = Math.max(12, light.usual * 5), isLike = (at: number): boolean => Math.max(Math.abs(data[at * 4]! - middle[0]!), Math.abs(data[at * 4 + 1]! - middle[1]!), Math.abs(data[at * 4 + 2]! - middle[2]!)) <= reach;
  const mark = new Uint8Array(width * height), queue = new Int32Array(width * height), all = { left: width, top: height, right: 0, bottom: 0 };
  let tail = 0;
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const at = y * width + x; if (isLike(at)) { mark[at] = 1; queue[tail] = at; tail += 1; } }
  for (let head = 0; head < tail; head += 1) {
    const at = queue[head]!, x = at % width, y = (at - x) / width;
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1 || tail > width * height * 0.3) return null;
    all.left = Math.min(all.left, x); all.right = Math.max(all.right, x + 1); all.top = Math.min(all.top, y); all.bottom = Math.max(all.bottom, y + 1);
    for (const next of [at - 1, at + 1, at - width, at + width]) if (!mark[next] && isLike(next)) { mark[next] = 1; queue[tail] = next; tail += 1; }
  }
  // Noise in it, and whatever was left of the words, belongs to it: only what can be reached from outside does not.
  const outer = grown(all, 1, clean), w = wide(outer), h = high(outer), { map } = patches(Uint8Array.from({ length: w * h }, (_, at) => 1 - mark[(Math.floor(at / w) + outer.top) * width + at % w + outer.left]!), w, h, false), outside = map[0]!;
  let size = 0, ends = 0, sharp = 0;
  map.forEach((label, at) => { const to = (Math.floor(at / w) + outer.top) * width + at % w + outer.left; mark[to] = label === outside ? 0 : 1; size += mark[to]!; });
  if (size < wide(all) * high(all) * 0.7 || wide(all) < wide(box) || high(all) < high(box)) return null;
  // Ground that fades away slowly is no plate: all around, a few pixels on, there is another color.
  for (let y = all.top; y < all.bottom; y += 1) for (let x = all.left; x < all.right; x += 1) { const at = y * width + x; if (mark[at]) for (const step of [-1, 1, -width, width]) if (!mark[at + step]) { ends += 1; const out = at + step * 5; if (out < 0 || out >= mark.length || !isLike(out)) sharp += 1; } }
  return sharp > ends * 0.8 ? { box: all, mark } : null;
}
/** A plate alone. In its soft edge the share of the ground around it is taken out. */
function plateAlone(clean: Picture, { box, mark }: { box: Box; mark: Uint8Array }, around: Picture): Picture {
  const { height, width } = clean, all = grown(box, 3, clean), out = blankPicture(wide(all), high(all), all.left, all.top), inside: number[] = [];
  for (let y = box.top; y < box.bottom; y += 2) for (let x = box.left; x < box.right; x += 2) if (mark[y * width + x]) inside.push((y * width + x) * 4);
  const color = [0, 1, 2].map((c) => median(inside.map((at) => clean.data[at + c]!))), isEven = median(inside.map((at) => Math.max(...[0, 1, 2].map((c) => Math.abs(clean.data[at + c]! - color[c]!))))) < 2.5, rim = spread(mark, width, height, 2);
  for (let y = all.top; y < all.bottom; y += 1) for (let x = all.left; x < all.right; x += 1) {
    const from = (y * width + x) * 4, to = ((y - all.top) * out.width + x - all.left) * 4;
    if (!rim[from / 4]) continue;
    let along = 0, long = 0;
    for (let c = 0; c < 3; c += 1) { const ground = around.data[from + c]!, way = color[c]! - ground; along += (clean.data[from + c]! - ground) * way; long += way * way; }
    const share = mark[from / 4] ? 1 : held(along / Math.max(1, long), 0, 1);
    for (let c = 0; c < 3; c += 1) out.data[to + c] = isEven || share < 0.95 ? color[c]! : clean.data[from + c]!;
    out.data[to + 3] = share > 0.94 ? 255 : share < 0.08 ? 0 : share * 255;
  }
  return cut(out);
}

// ── Photos and products ──

/** The four straight edges of a photo that lies on the paper: along each of them the picture jumps from end to end. */
function framesOn({ data, height, width }: Picture, off: Uint8Array): Box[] {
  const { map, sizes } = patches(off, width, height, true), boxes = sizes.map(() => ({ left: width, top: height, right: 0, bottom: 0 }));
  map.forEach((label, at) => { if (!label) return; const box = boxes[label]!, x = at % width, y = (at - x) / width; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); });
  const jump = (one: number, other: number): boolean => [0, 1, 2].some((c) => Math.abs(data[one * 4 + c]! - data[other * 4 + c]!) > 4);
  return boxes.flatMap((box, label) => {
    if (!label || wide(box) * high(box) < width * height * 0.03 || sizes[label]! < wide(box) * high(box) * 0.6) return [];
    /** From outside in, the first line that is an edge. */
    const edge = (isAcross: boolean, from: number, step: number, most: number, low: number, end: number): number | null => {
      for (let n = 0; n < most; n += 1) { const line = from + n * step; if (line < 1 || line >= (isAcross ? height : width)) continue; let count = 0; for (let i = low; i < end; i += 1) if (isAcross ? jump(line * width + i, (line - 1) * width + i) : jump(i * width + line, i * width + line - 1)) count += 1; if (count > (end - low) * 0.6) return line; }
      return null;
    };
    const top = edge(true, box.top - 1, 1, high(box) * 0.15, box.left, box.right), bottom = edge(true, box.bottom + 1, -1, high(box) * 0.15, box.left, box.right), left = edge(false, box.left - 1, 1, wide(box) * 0.15, box.top, box.bottom), right = edge(false, box.right + 1, -1, wide(box) * 0.15, box.top, box.bottom);
    return top === null || bottom === null || left === null || right === null || right - left < 24 || bottom - top < 24 ? [] : [{ left, top, right, bottom }];
  });
}

/** Three means one after the other, along rows and columns: a soft bell. */
function softened(of: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const far = (Math.sqrt(4 * sigma * sigma + 1) - 1) / 2, radius = Math.floor(far), part = far - radius;
  let now = of;
  if (far > 0.05) for (let pass = 0; pass < 3; pass += 1) for (const [stride, long, next, lines] of [[1, width, width, height], [width, height, 1, width]] as const) {
    const out = new Float32Array(now.length);
    for (let line = 0; line < lines; line += 1) { const at = (n: number): number => (n < 0 || n >= long ? 0 : now[line * next + n * stride]!); let sum = 0; for (let n = -radius; n <= radius; n += 1) sum += at(n); for (let n = 0; n < long; n += 1) { out[line * next + n * stride] = (sum + part * (at(n + radius + 1) + at(n - radius - 1))) / (far * 2 + 1); sum += at(n + radius + 1) - at(n - radius); } }
    now = out;
  }
  return now;
}
interface Fall { readonly dx: number; readonly dy: number; readonly sigma: number; readonly opacity: number; readonly off: number }
/** The drop shadow of Photoshop that comes nearest to the dark around a thing. `dark`: how much of the light is missing, on the whole picture; `bare`: where ground is seen. Null where there is none. */
function fallOf(thing: Picture, dark: Float32Array, bare: Uint8Array, width: number, height: number): Fall | null {
  const long = Math.max(thing.width, thing.height), reach = Math.round(Math.min(long * 0.3, 160) + 24), box = { left: thing.left - reach, top: thing.top - reach, right: thing.left + thing.width + reach, bottom: thing.top + thing.height + reach }, by = Math.max(1, Math.round(Math.max(wide(box), high(box)) / 170)), w = Math.ceil(wide(box) / by), h = Math.ceil(high(box) / by);
  const shape = new Float32Array(w * h), seen = new Float32Array(w * h), many = new Float32Array(w * h);
  for (let y = 0; y < thing.height; y += 1) for (let x = 0; x < thing.width; x += 1) shape[Math.floor((y + reach) / by) * w + Math.floor((x + reach) / by)]! += thing.data[(y * thing.width + x) * 4 + 3]! / 255 / by / by;
  for (let y = Math.max(0, box.top); y < Math.min(height, box.bottom); y += 1) for (let x = Math.max(0, box.left); x < Math.min(width, box.right); x += 1) if (bare[y * width + x]) { const to = Math.floor((y - box.top) / by) * w + Math.floor((x - box.left) / by); seen[to]! += dark[y * width + x]!; many[to]! += 1; }
  const cells: number[] = [];
  many.forEach((count, at) => { if (count >= by * by * 0.6) { seen[at]! /= count; cells.push(at); } });
  if (cells.length < 30 || Math.max(...cells.map((at) => seen[at]!)) < 0.02) return null;
  let best: Fall = { dx: 0, dy: 0, sigma: 0, opacity: 0, off: Infinity };
  const softs = new Map<number, Float32Array>(), look = (dx: number, dy: number, sigma: number): void => {
    let soft = softs.get(sigma);
    if (!soft) softs.set(sigma, soft = softened(shape, w, h, sigma / by));
    const u = dx / by, v = dy / by, x0 = Math.floor(u), y0 = Math.floor(v), a = u - x0, b = v - y0, get = (at: number, ox: number, oy: number): number => { const x = at % w - x0 - ox, y = Math.floor(at / w) - y0 - oy; return x < 0 || y < 0 || x >= w || y >= h ? 0 : soft[y * w + x]!; };
    let both = 0, own = 0, all = 0;
    for (const at of cells) { const one = (get(at, 0, 0) * (1 - a) + get(at, 1, 0) * a) * (1 - b) + (get(at, 0, 1) * (1 - a) + get(at, 1, 1) * a) * b, two = seen[at]!; both += one * two; own += one * one; all += two * two; }
    const opacity = held(both / Math.max(1e-6, own), 0, 1), off = all - 2 * opacity * both + opacity * opacity * own;
    if (off < best.off) best = { dx, dy, sigma, opacity, off };
  };
  const most = Math.min(long * 0.12, 60), sigmas = [1, 2, 3.5, 6, 9, 13, 18, 25, 34, 46].filter((one) => one < Math.max(4, long * 0.12));
  for (const sigma of sigmas) for (let dy = -1; dy <= 3; dy += 1) for (let dx = -2; dx <= 2; dx += 1) look(dx * most / 3, dy * most / 3, sigma);
  for (let step = most / 6; step > 0.4; step /= 2) for (let round = 0; round < 2; round += 1) { const { dx, dy, sigma } = best; for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) look(dx + x * step, dy + y * step, sigma); for (const more of [0.8, 0.9, 1.1, 1.25]) look(best.dx, best.dy, Math.round(sigma * more * 10) / 10); }
  return { ...best, off: Math.sqrt(best.off / cells.length) * 255 };
}
const px = (value: number): { units: 'Pixels'; value: number } => ({ units: 'Pixels', value: Math.round(value * 10) / 10 });
const effectOf = ({ dx, dy, opacity, sigma }: Fall): LayerEffectsInfo => ({ dropShadow: [{ enabled: true, present: true, showInDialog: true, blendMode: 'multiply', color: { r: 0, g: 0, b: 0 }, opacity: Math.round(opacity * 100) / 100, useGlobalLight: false, angle: Math.round(Math.atan2(dy, -dx) * 180 / Math.PI), distance: px(Math.hypot(dx, dy)), size: px(sigma * 2), choke: px(0) }] });

// ── Together ──

/** Names that a list of products has, too. */
function namesOf(words: readonly Seen[]): string[] {
  const isPrice = ({ said }: Seen): boolean => /^\D{0,4}\d[\d.,\s]*\D{0,4}$/u.test(said.text) && !said.text.includes('%'), free = words.filter((one) => !one.said.name && !isPrice(one)), largest = [...free].sort((a, b) => high(b.lines[0]!) - high(a.lines[0]!))[0], used = new Set<string>();
  return words.map((one) => { const plain = one.said.name?.trim() || (isPrice(one) ? (one.isStruck ? 'Old price' : 'Price') : one === largest ? 'Name' : one.said.text.replaceAll(/\s+/gu, ' ').slice(0, 40)); let name = plain; for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${plain} ${n.toString()}`; used.add(name.toLowerCase()); return name; });
}
/** From which side a longer text grows: from the middle of its plate or of the picture, else from the edge that it shares with something else. */
function alignOf({ box, lines, said }: Seen, plate: Box | null, others: readonly Box[], width: number): Align {
  if (said.align) return said.align;
  const near = Math.max(3, high(lines[0]!) * 0.12), middle = (one: Box): number => (one.left + one.right) / 2;
  if (lines.length > 1) { const off = (of: (one: Box) => number): number => Math.max(...lines.map(of)) - Math.min(...lines.map(of)), [left, center, right] = [off(({ left }) => left), off(middle), off(({ right }) => right)]; return left! <= Math.min(center!, right!) ? 'left' : center! <= right! ? 'center' : 'right'; }
  if (plate) return Math.abs(middle(box) - middle(plate)) < Math.max(near, wide(plate) * 0.04) ? 'center' : 'left';
  const shares = (of: (one: Box) => number): boolean => others.some((one) => Math.abs(of(one) - of(box)) <= near);
  if (Math.abs(middle(box) - width / 2) < Math.max(near, width * 0.01)) return 'center';
  if (shares(({ left }) => left)) return 'left';
  return shares(({ right }) => right) || width - box.right < box.left * 0.5 ? 'right' : 'left';
}

export async function layered(photo: Picture, { words = [] }: LayeredHow = {}, tools: LayeredTools): Promise<Doc> {
  const { data: given, height, width } = checkedPicture(photo), flat: Picture = { width, height, left: 0, top: 0, data: given };
  if (!Array.isArray(words) || words.some((one: FlatWords | null) => typeof one?.text !== 'string' || !one.text.trim())) throw new Error(`layered needs the words that stand in the picture and where: ${CALL}.`);
  if (Math.min(width, height) < 64) throw new Error('layered: this picture is too small to be taken apart.');
  for (let at = 3; at < given.length; at += 4) if (given[at]! < 255) throw new Error('layered takes a finished, flat picture, and this one is clear in places: it is a cut-out already. Put it on a ground with doc.add.');
  const count = width * height, seen = (words as readonly FlatWords[]).map((one) => wordsAt(tools, flat, { ...one, text: one.text.trim().replaceAll(/\r\n?/gu, '\n') })), names = namesOf(seen);
  // The words go first, then what they lie on: under each of them its ground goes on.
  const allInk = new Uint8Array(count);
  for (const { mark } of seen) mark.forEach((is, at) => { if (is) allInk[at] = 1; });
  let clean: Picture = { ...flat, data: flat.data.slice() };
  const goes = seen.map((one) => withoutEdges(flat, one, allInk)), allGone = new Uint8Array(count);
  for (const one of goes) one.forEach((is, at) => { if (is) allGone[at] = 1; });
  for (const one of goes) clean = closed(clean, allGone, one);
  const plates: { plate: Plate; name: string; words: Seen[] }[] = [], under = new Map<Seen, Box>();
  for (const [n, one] of seen.entries()) {
    const known = plates.find(({ plate }) => plate.mark[Math.round((one.box.top + one.box.bottom) / 2) * width + Math.round((one.box.left + one.box.right) / 2)]);
    if (known) { known.words.push(one); under.set(one, known.plate.box); continue; }
    const found = plateUnder(clean, one);
    if (!found) continue;
    const around = closed(clean, spread(found.mark, width, height, 4)), picture = plateAlone(clean, found, around);
    plates.push({ plate: { ...found, picture }, name: `${names[n]!} plate`, words: [one] }); under.set(one, found.box);
  }
  const onPlates = new Uint8Array(count);
  for (const { plate } of plates) plate.mark.forEach((is, at) => { if (is) onPlates[at] = 1; });

  // What most of the rim shows is the paper that all lies on. Without one the photo itself is the ground.
  const deep = Math.max(3, Math.round(Math.min(width, height) * 0.02)), isRim = (x: number, y: number): boolean => x < deep || y < deep || x >= width - deep || y >= height - deep, rim: number[] = [];
  for (let at = 0; at < count; at += 3) if (isRim(at % width, Math.floor(at / width)) && !onPlates[at]) rim.push(at);
  const middle = [0, 1, 2].map((c) => median(rim.map((at) => clean.data[at * 4 + c]!))) as unknown as [number, number, number], paper = lightOn(clean, shapeBox(clean), (x, y) => isRim(x, y) && !onPlates[y * width + x], middle, true), limit = Math.max(4.5, paper.usual * 5);
  const offOf = (of: Picture, at: number): number => { const x = at % width, y = (at - x) / width; return Math.max(...[0, 1, 2].map((c) => Math.abs(of.data[at * 4 + c]! - paper.at(x, y, c)))); };
  const hasPaper = paper.usual < 5 && rim.filter((at) => offOf(clean, at) <= limit).length > rim.length * 0.85, isFlat = hasPaper && paper.usual <= 1.6;
  const doc = tools.newFile({ width, height }), said: string[] = [];
  const products: { picture: Picture; name: string; effects?: LayerEffectsInfo }[] = [], plateGap = spread(onPlates, width, height, 5);
  let ground = closed(clean, plateGap), shade: Picture | null = null;
  const plateFalls = new Map<Plate, LayerEffectsInfo>();
  if (hasPaper) {
    const off = Uint8Array.from({ length: count }, (_, at) => Number(offOf(clean, at) > limit)), isPlate = (box: Box): boolean => plates.some(({ plate }) => { const w = Math.min(box.right, plate.box.right) - Math.max(box.left, plate.box.left), h = Math.min(box.bottom, plate.box.bottom) - Math.max(box.top, plate.box.top); return w > 0 && h > 0 && w * h > wide(box) * high(box) * 0.6; }), frames = isFlat ? framesOn(clean, off).filter((box) => !isPlate(box)) : [], taken = plateGap.slice();
    for (const box of frames) {
      // Under a label the photo goes on with its own ground, not with the paper beside it.
      const inside = { ...cut(clean, box), left: 0, top: 0 }, gap = Uint8Array.from({ length: inside.width * inside.height }, (_, at) => plateGap[(Math.floor(at / inside.width) + box.top) * width + at % inside.width + box.left]!);
      products.push({ picture: { ...closed(inside, gap), left: box.left, top: box.top }, name: products.length ? `Product photo ${(products.length + 1).toString()}` : 'Product photo' });
      for (let y = box.top; y < box.bottom; y += 1) taken.fill(1, y * width + box.left, y * width + box.right);
    }
    const paperOf = (at: number, c: number): number => paper.at(at % width, Math.floor(at / width), c);
    const rest: Picture = { ...clean, data: clean.data.slice() };
    // What is darker than the paper around a thing is its shadow: as an effect where a drop shadow looks the same, so that it goes along with another product. It goes before the next thing is looked for.
    const shades: { readonly reach: Box; readonly of: Box }[] = [], dark = new Float32Array(count), solidNow = (): Uint8Array => spread(taken, width, height, 3), offShade = (one: Picture): LayerEffectsInfo | undefined => {
      const solid = solidNow(), bare = Uint8Array.from(solid, (is) => 1 - is), box = { left: one.left, top: one.top, right: one.left + one.width, bottom: one.top + one.height };
      for (let at = 0; at < count; at += 1) dark[at] = bare[at] ? held(1 - [0, 1, 2].reduce((sum, c) => sum + rest.data[at * 4 + c]! / Math.max(1, paperOf(at, c)), 0) / 3, 0, 0.95) : 0;
      const fall = fallOf(one, dark, bare, width, height);
      if (!fall || fall.opacity < 0.03) return undefined;
      if (fall.off > SAME_SHADOW) { shades.push({ of: box, reach: grown(box, Math.max(one.width, one.height) * 0.6, flat) }); return undefined; }
      const part = grown(box, Math.hypot(fall.dx, fall.dy) + fall.sigma * 3 + 4, flat), w = wide(part), h = high(part), shape = new Float32Array(w * h), x0 = Math.round(fall.dx), y0 = Math.round(fall.dy);
      for (let y = 0; y < one.height; y += 1) for (let x = 0; x < one.width; x += 1) { const u = x + one.left + x0 - part.left, v = y + one.top + y0 - part.top; if (u >= 0 && v >= 0 && u < w && v < h) shape[v * w + u] = one.data[(y * one.width + x) * 4 + 3]! / 255; }
      softened(shape, w, h, fall.sigma).forEach((much, n) => { const at = (Math.floor(n / w) + part.top) * width + n % w + part.left; if (much > 0.002 && !taken[at]) for (let c = 0; c < 3; c += 1) rest.data[at * 4 + c] = rest.data[at * 4 + c]! / (1 - much * fall.opacity); });
      return effectOf(fall);
    };
    for (const { plate } of plates) { const effects = offShade(plate.picture); if (effects) plateFalls.set(plate, effects); }
    for (const one of products) { const effects = offShade(one.picture); if (effects) one.effects = effects; }
    spread(taken, width, height, 2).forEach((is, at) => { if (is) for (let c = 0; c < 3; c += 1) rest.data[at * 4 + c] = paperOf(at, c); });
    const found = things(rest), large = isScene(rest, found) ? [] : found.filter((one) => one.width * one.height > count * 0.012), small = isScene(rest, found) ? [] : found.filter((one) => !large.includes(one));
    if (large.length > 6) throw new Error(`layered: ${large.length.toString()} things stand on this picture. It takes apart a card or an ad with one product, or a few.`);
    for (const one of [...large].sort((a, b) => b.width * b.height - a.width * a.height)) {
      let { picture } = one;
      if (tools.cutOut && !products.length) { try { picture = await tools.cutOut(rest, 'the product', [one.left, one.top, one.right, one.bottom]); } catch { /* The even ground gave one already. */ } }
      const bare = offFloor(picture, rest, paperOf);
      // Nothing but darker ground: a shadow that was taken for a thing.
      if (!bare) continue;
      picture = bare;
      for (let y = 0; y < picture.height; y += 1) for (let x = 0; x < picture.width; x += 1) if (picture.data[(y * picture.width + x) * 4 + 3]! > 0 && x + picture.left < width && y + picture.top < height) taken[(y + picture.top) * width + x + picture.left] = 1;
      const effects = offShade(picture);
      products.push({ picture, name: products.length ? `Product photo ${(products.length + 1).toString()}` : 'Product photo', ...(effects ? { effects } : {}) });
    }
    // Marks nobody told of stay what they are, each on a layer of its own, and never get lost in the ground.
    const near = spread(taken, width, height, NOISE + 1), isShade = (at: number): boolean => { const left = [0, 1, 2].map((c) => rest.data[at * 4 + c]! / Math.max(1, paperOf(at, c))); return Math.max(...left) < 1 && Math.max(...left) - Math.min(...left) < (shades.some(({ reach }) => isIn(reach, at % width, Math.floor(at / width))) ? 0.16 : 0.045) && Math.min(...left) > 0.3 && [2, -2, width * 2, -width * 2].every((by) => at + by < 0 || at + by >= count || Math.abs(rest.data[(at + by) * 4 + 1]! - rest.data[at * 4 + 1]!) < 14); };
    const marks = spread(Uint8Array.from({ length: count }, (_, at) => Number(!near[at] && (isFlat ? offOf(rest, at) > Math.max(14, limit) && !isShade(at) : small.some((one) => isIn(one, at % width, Math.floor(at / width)))))), width, height, Math.round(Math.min(width, height) * 0.012)), others = patches(marks, width, height, true);
    const boxes = others.sizes.map(() => ({ left: width, top: height, right: 0, bottom: 0 }));
    others.map.forEach((label, at) => { if (!label) return; const box = boxes[label]!, x = at % width, y = (at - x) / width; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); });
    const marked = boxes.map((box, label) => ({ box, label })).filter(({ label }) => label > 0);
    if (marked.length > 24) throw new Error('layered: the ground of this picture is covered with small marks or a pattern, so it cannot be taken apart by code.');
    for (const { box, label } of marked) {
      const alone = blankPicture(wide(box), high(box), box.left, box.top);
      for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const at = y * width + x; if (others.map[at] !== label || near[at]) continue; let most = 0; for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) { const by = at + v * width + u; if (by >= 0 && by < count) most = Math.max(most, offOf(rest, by)); } const own = offOf(rest, at), share = own < 5 ? 0 : held(own / Math.max(14, most), 0, 1), to = ((y - box.top) * alone.width + x - box.left) * 4; if (share > 0.05) { for (let c = 0; c < 3; c += 1) alone.data[to + c] = held((rest.data[at * 4 + c]! - paperOf(at, c) * (1 - share)) / share, 0, 255); alone.data[to + 3] = share * 255; taken[at] = 1; } }
      if (!inkBox(alone)) continue;
      const small = cut(alone);
      products.push({ picture: small, name: `Mark at ${small.left.toString()}, ${small.top.toString()}` });
      said.push(`Something nobody told of stands at ${small.left.toString()}, ${small.top.toString()} (${dimensionText(small.width, small.height, '')}): it is a picture layer of its own. If it is words, give them, too.`);
    }

    const plain = [0, 1, 2].map((c) => paper.at(width / 2, height / 2, c)), isOne = [[0, 0], [width, 0], [0, height], [width, height]].every(([x, y]) => plain.every((one, c) => Math.abs(paper.at(x!, y!, c) - one) < 1.5));
    const solid = solidNow(), full = shapeBox(flat), lit = isFlat ? paper : lightOn(rest, full, (x, y) => !solid[y * width + x]), level = (light: (at: number, c: number) => number, at: number): number => held(1 - [0, 1, 2].reduce((sum, c) => sum + rest.data[at * 4 + c]! / Math.max(1, light(at, c)), 0) / 3, 0, 0.9);
    // On a floor the shadow has a shape of its own: all that is darker and begins at the thing.
    let inShade: Uint8Array = new Uint8Array(count);
    if (shades.length) {
      const least = isFlat ? 0.012 : Math.max(0.035, lit.usual * 4 / 255), { map } = patches(Uint8Array.from({ length: count }, (_, at) => Number(solid[at] === 1 || (shades.some(({ reach }) => isIn(reach, at % width, Math.floor(at / width))) && level((one, c) => lit.at(one % width, Math.floor(one / width), c), at) > least))), width, height, true), own = new Set(map.filter((label, at) => label > 0 && taken[at] && shades.some(({ of }) => isIn(of, at % width, Math.floor(at / width)))));
      inShade = spread(Uint8Array.from(map, (label) => Number(own.has(label))), width, height, 10);
    }
    ground = isOne && isFlat ? fill(width, height, colorText(plain)) : isFlat ? { ...flat, data: Uint8ClampedArray.from({ length: count * 4 }, (_, n) => (n % 4 === 3 ? 255 : paperOf(n >> 2, n % 4))) } : closed(clean, spread(Uint8Array.from(taken, (is, at) => is | inShade[at]!), width, height, 5));
    if (shades.length) {
      // Under the thing it runs on from its edges.
      const under = ground, bareOf = spread(taken, width, height, 1), picture = blankPicture(width, height);
      // Each color by itself: a shadow is seldom gray, and takes on the color of the thing close to it.
      const lost = [0, 1, 2].map((c) => runThrough(Float32Array.from({ length: count }, (_, at) => (inShade[at] && !bareOf[at] ? held(1 - rest.data[at * 4 + c]! / Math.max(1, under.data[at * 4 + c]!), 0, 0.98) : 0)), bareOf, width, height, 1));
      for (let at = 0; at < count; at += 1) if (inShade[at]) { const most = Math.max(...lost.map((one) => one[at]!)); if (most > 0.002) { for (let c = 0; c < 3; c += 1) picture.data[at * 4 + c] = under.data[at * 4 + c]! * (1 - lost[c]![at]! / most); picture.data[at * 4 + 3] = most * 255; } }
      shade = inkBox(picture) && cut(picture);
    }
    if (shade) said.push('The shadow is a layer of its own: with another product, hide it or draw a new one with shadow().');
  } else said.push('No even ground goes round this picture, so its photo is the ground, product and all: words and plates can change, the product cannot.');

  // ── The file ──
  doc.lay(ground, 'Ground');
  if (shade) doc.lay(shade, 'Shadow');
  for (const { effects, name, picture } of products) { const layer = doc.lay(picture, name); if (effects) layer.setEffects(effects); }
  for (const { name, plate } of plates) { const layer = doc.lay(plate.picture, name), effects = plateFalls.get(plate); if (effects) layer.setEffects(effects); }
  const edges = [...seen.map(({ box }) => box), ...products.map(({ picture: { height: h, left, top, width: w } }) => ({ left, top, right: left + w, bottom: top + h })), ...plates.map(({ plate }) => plate.box)];
  for (const [n, one] of seen.entries()) said.push(layWords(tools, doc, one, names[n]!, alignOf(one, under.get(one) ?? null, edges.filter((box) => box !== one.box && box !== under.get(one)), width)));
  const drawn = doc.draw(), { boxes: apart, mean, share } = unlike(flat, drawn), tinted = otherTint(flat, drawn).filter((cell) => !seen.some(({ box }) => box.left < cell.right && box.right > cell.left && box.top < cell.bottom && box.bottom > cell.top)), boxes = [...tinted, ...apart];
  if (share > 0.004 || tinted.length) said.push(`Drawn from its layers it is not quite the old picture (${mean.toFixed(1)} of 255 on average), most of all at ${boxes.slice(0, 3).map(({ bottom, left, right, top }) => [left, top, right, bottom].map(Math.round).join(', ')).join('; ')}: look there.`);
  for (const line of said) if (line) tools.print(line);
  return doc;
}

/** A cut-out without the pieces of shaded floor that came along: all that leads in from its outside, runs smoothly and has the color of the ground, only darker. */
function offFloor(one: Picture, from: Picture, paperOf: (at: number, c: number) => number): Picture | null {
  const { height: h, left, top, width: w } = one, count = w * h, floor = new Uint8Array(count), queue: number[] = [], there = (at: number): number => (Math.floor(at / w) + top) * from.width + at % w + left, tone = (at: number, c: number): number => from.data[there(at) * 4 + c]!, clear = (at: number): boolean => one.data[at * 4 + 3]! < 8;
  // The deeper a shadow, the more color it may take on.
  const isTone = (tones: readonly number[]): boolean => { const most = Math.max(...tones), least = Math.min(...tones); return most <= 1.04 && least >= 0.1 && least >= most * (0.46 + 0.5 * Math.max(0, most - 0.3)); }, tonesAt = (at: number): number[] => [0, 1, 2].map((c) => tone(at, c) / Math.max(1, paperOf(there(at), c)));
  const isFloor = (at: number): boolean => {
    if (!isTone(tonesAt(at))) return false;
    const x = at % w, y = (at - x) / w;
    return [[2, 0], [-2, 0], [0, 2], [0, -2]].every(([u, v]) => { const a = x + u!, b = y + v!; return a < 0 || b < 0 || a >= w || b >= h || [0, 1, 2].every((c) => Math.abs(tone(b * w + a, c) - tone(at, c)) < 22); });
  };
  let solid = 0, goes = 0;
  for (let at = 0; at < count; at += 1) { if (clear(at)) { floor[at] = 1; queue.push(at); } else { solid += 1; const x = at % w; if ((x === 0 || x === w - 1 || at < w || at >= count - w) && isFloor(at)) { floor[at] = 1; goes += 1; queue.push(at); } } }
  while (queue.length) { const at = queue.pop()!, x = at % w; for (const by of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w]) if (by >= 0 && by < count && !floor[by] && isFloor(by)) { floor[by] = 1; goes += 1; queue.push(by); } }
  if (goes > solid * 0.85) return null;
  // A thing of the ground's own color, white or gray, would go with it.
  const stays: number[] = [];
  for (let at = 0; at < count; at += 7) if (!floor[at]) stays.push(at);
  if (!goes || goes > solid * 0.5 || isTone([0, 1, 2].map((c) => median(stays.map((at) => tonesAt(at)[c]!))))) return one;
  const data = one.data.slice(), cutNow = Uint8Array.from(floor, (is, at) => Number(is === 1 && !clear(at))), rim = spread(cutNow, w, h, 3), deep = spread(floor, w, h, 3);
  for (let at = 0; at < count; at += 1) {
    if (floor[at]) { data[at * 4 + 3] = 0; continue; }
    if (!rim[at]) continue;
    // Its edge is a mix of floor and thing: only the thing's share stays.
    const x = at % w, y = (at - x) / w, bare = [0, 0, 0, 0], own = [0, 0, 0, 0];
    for (let v = Math.max(0, y - 5); v <= Math.min(h - 1, y + 5); v += 1) for (let u = Math.max(0, x - 5); u <= Math.min(w - 1, x + 5); u += 1) { const by = v * w + u, to = floor[by] ? bare : deep[by] ? null : own; if (to) { for (let c = 0; c < 3; c += 1) to[c]! += tone(by, c); to[3]! += 1; } }
    if (!bare[3]) continue;
    if (!own[3]) { data[at * 4 + 3] = 0; continue; }
    const a = [0, 1, 2].map((c) => bare[c]! / bare[3]!), b = [0, 1, 2].map((c) => own[c]! / own[3]!), long = a.reduce((sum, floorOf, c) => sum + (b[c]! - floorOf) ** 2, 0), share = held(a.reduce((sum, floorOf, c) => sum + (tone(at, c) - floorOf) * (b[c]! - floorOf), 0) / Math.max(1, long), 0, 1);
    if (share < 0.97) { for (let c = 0; c < 3; c += 1) data[at * 4 + c] = b[c]!; data[at * 4 + 3] = share * 255; }
  }
  return cut({ ...one, data });
}
/** Places where the whole ground has another color, though no single pixel is far off: an eye sees those first. */
function otherTint(one: Picture, other: Picture): Box[] {
  const cell = 24, out: Box[] = [];
  for (let top = 0; top + cell <= one.height; top += cell) for (let left = 0; left + cell <= one.width; left += cell) {
    const sums = [0, 0, 0];
    for (let y = top; y < top + cell; y += 1) for (let x = left; x < left + cell; x += 1) for (let c = 0; c < 3; c += 1) { const at = (y * one.width + x) * 4 + c; sums[c]! += one.data[at]! - other.data[at]!; }
    if (sums.some((sum) => Math.abs(sum) > 4 * cell * cell)) out.push({ left, top, right: left + cell, bottom: top + cell });
  }
  return out;
}

/** What goes with the words: their ink and the noise around it, but nothing that lies beside them. */
function withoutEdges({ data, height, width }: Picture, { box, light, mark, shadowed }: Seen, allInk: Uint8Array): Uint8Array {
  const all = grown(box, NOISE * (shadowed ? 2 : 1) + 6, { height, width }), w = wide(all), h = high(all), ink = new Uint8Array(w * h), other = new Uint8Array(w * h), least = Math.max(20, light.usual * 5), out = new Uint8Array(width * height);
  for (let at = 0; at < ink.length; at += 1) { const x = at % w + all.left, y = Math.floor(at / w) + all.top, from = y * width + x; ink[at] = mark[from]!; }
  const close = spread(ink, w, h, 3);
  for (let at = 0; at < ink.length; at += 1) { const x = at % w + all.left, y = Math.floor(at / w) + all.top, from = y * width + x; if (!close[at] && !allInk[from] && [0, 1, 2].some((c) => Math.abs(data[from * 4 + c]! - light.at(x, y, c)) > least)) other[at] = 1; }
  // What lies beside them goes on past this place; what ends in it is their own shadow or rim.
  const { map, sizes } = patches(other, w, h, true), goesOn = sizes.map(() => false);
  map.forEach((label, at) => { const x = at % w, y = (at - x) / w; if (label && (x === 0 || y === 0 || x === w - 1 || y === h - 1)) goesOn[label] = true; });
  const reach = shadowed ? NOISE * 2 : NOISE, goes = spread(ink, w, h, reach), stays = spread(Uint8Array.from(map, (label) => Number(goesOn[label])), w, h, 2);
  for (let at = 0; at < goes.length; at += 1) if (close[at] || (goes[at] && !stays[at])) out[(Math.floor(at / w) + all.top) * width + at % w + all.left] = 1;
  return out;
}

/** The words as a text layer, where this Mac draws them as the picture shows them; else as the picture they are. Gives what to say of it. */
function layWords(tools: LayeredTools, doc: Doc, { cover, fit, ink, isMany, isStruck, leading, said, shadowed }: Seen, name: string, align: Align): string {
  const stay = (why: string): string => { const layer = doc.lay(cut(cover), name); if (shadowed) layer.setEffects(shadowed); doc.note(`“${layer.name}” is a picture and no text layer: ${why}.`); return `“${said.text}” stays a picture: ${why}. New words need a text layer: ${fit ? `with font: '${fit.font}', the nearest here, it is set anew and looks ${fit.like < 0.6 ? 'clearly' : 'a little'} different` : 'make one in Photoshop'}.`; };
  if (isMany && !said.font) return stay('its letters have several colors');
  if (!fit) return stay('its letters are too small, or in no font of this Mac');
  const style: WordStyle = { font: fit.font, size: Math.round(fit.size * 100) / 100, color: colorText(ink), leading, tracking: Math.round(fit.spacing / fit.size * 1000), isCaps: false, isStruck, isUnderlined: false, bold: false, italic: false, raised: 0 }, styled = { text: said.text, of: Array.from({ length: said.text.length }, () => 0) }, wording = { styles: [style], old: styled, now: styled, align, boxWidth: null };
  let shape = cut(cover), drawn = wordsDrawnAnew(tools, shape, wording);
  if ('why' in drawn && said.font) {
    // Asked for by its writer: what the file shows is the new font from the start.
    const lines = said.text.split('\n').map((line) => lineIn(tools, line, style.font, style.size, fit.spacing, isStruck)!), box = inkBox(cover)!, long = Math.max(...lines.map((line) => line.width)), first = lines[0]!.top, tall = Math.round(leading * (lines.length - 1)) + lines.at(-1)!.top + lines.at(-1)!.height - first, own = blankPicture(long, tall, align === 'left' ? box.left : align === 'right' ? box.right - long : (box.left + box.right - long) / 2, box.top);
    lines.forEach((line, n) => { const dx = align === 'left' ? 0 : align === 'right' ? long - line.width : Math.round((long - line.width) / 2), dy = Math.round(leading * n) + line.top - first; for (let y = 0; y < line.height; y += 1) for (let x = 0; x < line.width; x += 1) { const from = (y * line.width + x) * 4 + 3, to = ((y + dy) * long + x + dx) * 4; if (line.data[from] && to >= 0 && to < own.data.length) { own.data.set(ink, to); own.data[to + 3] = line.data[from]!; } } });
    shape = own; drawn = wordsDrawnAnew(tools, own, wording);
  }
  if ('why' in drawn) return stay(`no font of this Mac looks like it; the nearest is ${fit.font}, ${Math.round(fit.like * 100).toString()} % alike`);
  const picture = said.font ? drawn.picture : laidOn(drawn.picture, cover), textStyle: TextStyle = { font: { name: style.font }, fontSize: style.size, tracking: style.tracking, strikethrough: isStruck, autoLeading: false, leading, fillColor: { r: ink[0], g: ink[1], b: ink[2] } };
  // Where the foot line of the first line begins, ends or has its middle.
  const first = lineIn(tools, said.text.split('\n')[0]!, style.font, style.size, fit.spacing, isStruck), x = align === 'left' ? picture.left - (first?.left ?? 0) : align === 'right' ? picture.left + picture.width : picture.left + picture.width / 2, y = picture.top - (first?.top ?? 0);
  const [record] = makeRecords(doc.file, { name, id: doc.freshId(), text: { text: said.text, transform: [1, 0, 0, 1, x, y], antiAlias: 'smooth', style: textStyle, styleRuns: [{ length: said.text.length, style: textStyle }], paragraphStyle: { justification: align } } }, picture);
  const layer = new Layer(doc, record!, null);
  doc.inside.push(layer);
  if (shadowed) layer.setEffects(shadowed);
  return `“${said.text}” is a text layer: ${style.font}, ${style.size.toString()} px, ${style.color}, ${fit.like > 0.6 ? `${Math.round(fit.like * 100).toString()} % alike` : 'set anew as asked, and unlike the old letters'}.`;
}
/** Moved by a pixel or two to where it lies on the old letters best. */
function laidOn(made: Picture, cover: Picture): Picture {
  let best = { dx: 0, dy: 0, off: Infinity };
  for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
    let off = 0;
    for (let y = 0; y < made.height; y += 1) for (let x = 0; x < made.width; x += 1) { const u = x + made.left + dx - cover.left, v = y + made.top + dy - cover.top; off += Math.abs(made.data[(y * made.width + x) * 4 + 3]! - (u < 0 || v < 0 || u >= cover.width || v >= cover.height ? 0 : cover.data[(v * cover.width + u) * 4 + 3]!)); }
    if (off < best.off) best = { dx, dy, off };
  }
  return { ...made, left: made.left + best.dx, top: made.top + best.dy };
}
