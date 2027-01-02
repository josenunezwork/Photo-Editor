/**
 * Words of a text layer drawn anew after they changed, in all their styles and lines. Only when the old words, drawn the same way, look
 * like the picture the file holds: then the font, the size and the place are known, not guessed.
 */
import type { KitFolder, Lettering } from './folder';
import { piecesOf } from './lineBreaks';
import { blankPicture, cut, inkBox, readColor, type Box, type Picture } from './pictures';

export interface WordStyle { readonly font: string; /** In pixels on the canvas. */ readonly size: number; readonly color: string; /** Pixels from one line to the next. */ readonly leading: number; /** Thousandths of the size. */ readonly tracking: number; readonly isCaps: boolean; readonly isStruck: boolean; readonly isUnderlined: boolean; readonly bold: boolean; readonly italic: boolean; readonly raised: number }
export interface Styled { readonly text: string; /** For each letter the number of its style. */ readonly of: readonly number[] }
export interface Wording {
  readonly styles: readonly WordStyle[]; readonly old: Styled; readonly now: Styled; readonly align: 'left' | 'center' | 'right';
  /** Lines break by themselves at this width, and Photoshop shows only those that stand over the lower edge of the box, a place on the canvas. */ readonly boxWidth: number | null; readonly boxBottom?: number;
  /** Where the new words may stand. Without it they take the room they need. */ readonly room?: Box; readonly mostLines?: number;
  /** When a font is missing on this Mac, draw the changed words with the nearest installed font instead of leaving them undrawn. */ readonly allowSubstitute?: boolean;
}
export interface Drawn { readonly picture: Picture; /** The size of the letters, as a share of what it was. */ readonly scale: number; /** The words, with the breaks that were put in. */ readonly text: string; /** What the fonts have no letters for: another font drew it. */ readonly lacking: readonly { readonly font: string; readonly letters: string }[]; /** Missing fonts for which an installed font stood in when drawing the picture. */ readonly stoodIn?: readonly { readonly missing: string; readonly used: string }[] }

const SANS_FONTS: readonly string[] = [
  'Helvetica Neue', 'Helvetica', 'Arial', 'Avenir Next', 'PingFang SC', 'Hiragino Sans',
  'Trebuchet MS', 'Verdana', 'Tahoma', 'Gill Sans', 'Futura', 'Optima',
];
const SERIF_FONTS: readonly string[] = ['Georgia', 'Times New Roman', 'Baskerville', 'Palatino', 'Hiragino Mincho ProN'];
const MONO_FONTS: readonly string[] = ['Menlo', 'Courier New'];
const SUBSTITUTE_FONTS: readonly string[] = [...SANS_FONTS, ...SERIF_FONTS, ...MONO_FONTS];

function candidatesFor(missingFonts: readonly string[]): readonly string[] {
  const joined = missingFonts.join(' ');
  if (/mono|courier|consolas|menlo|code|fixed|typewriter|inconsolata/iu.test(joined)) return [...MONO_FONTS, ...SANS_FONTS];
  if (/serif|times|georgia|garamond|baskerville|palatino|didot|bodoni|caslon|cambria|mincho|song|ming|simsun|fangsong|kaiti|playfair|merriweather|lora/iu.test(joined) && !/sans/iu.test(joined)) {
    return [...SERIF_FONTS, ...SANS_FONTS];
  }
  if (/yahei|hei|gothic|sans|grotesk|grotesque|segoe|calibri|tahoma|verdana|roboto|inter|lato|montserrat|poppins|proxima|gotham|avenir|futura|arial|helvetica|ubuntu|meiryo|malgun|pingfang/iu.test(joined)) {
    return SANS_FONTS;
  }
  return SUBSTITUTE_FONTS;
}

const WEIGHTS: Readonly<Record<string, number>> = { thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, roman: 400, book: 400, normal: 400, medium: 500, semibold: 600, demibold: 600, demi: 600, bold: 700, extrabold: 800, ultrabold: 800, heavy: 800, black: 900 };
/** How this Mac's Japanese fonts are called in a file, and as a family. */
const FAMILIES: Readonly<Record<string, string>> = { HiraKakuPro: 'Hiragino Kaku Gothic Pro', HiraKakuProN: 'Hiragino Kaku Gothic ProN', HiraMaruPro: 'Hiragino Maru Gothic Pro', HiraMaruProN: 'Hiragino Maru Gothic ProN', HiraMinPro: 'Hiragino Mincho Pro', HiraMinProN: 'Hiragino Mincho ProN' };
/** 'TimesNewRomanPS-BoldItalicMT' → Times New Roman, 700, slanted. Null for cuts that a family and a weight do not name. */
export function familyOf(font: string): { family: string; weight: number; italic: boolean } | null {
  const [name = '', cutName = ''] = font.replace(/(?:PS)?MT$/u, '').split('-'), italic = /(?:italic|oblique|it)$/iu.test(cutName), own = /^W(\d)$/u.exec(cutName)?.[1], weight = own === undefined ? WEIGHTS[cutName.replace(/(?:italic|oblique|it)$/iu, '').toLowerCase() || 'regular'] : Math.max(100, Number(own) * 100);
  return weight === undefined ? null : { family: FAMILIES[name] ?? name.replace(/PS$/u, '').replace(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/gu, ' '), weight, italic };
}

/** How much is painted around each pixel, three by three: letters set half a pixel further on look alike in it. */
function softened({ data, height, width }: Picture): { width: number; height: number; cover: Float32Array } {
  const wide = width + 2, high = height + 2, cover = new Float32Array(wide * high);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const a = data[(y * width + x) * 4 + 3]! / 9;
    if (a) for (let v = 0; v < 3; v += 1) for (let u = 0; u < 3; u += 1) cover[(y + v) * wide + x + u]! += a;
  }
  return { width: wide, height: high, cover };
}
/** 1 when both are painted in the same places, whatever their color. */
export function likeness(first: Picture, second: Picture): number {
  const one = softened(first), other = softened(second), width = Math.max(one.width, other.width), height = Math.max(one.height, other.height);
  const at = (from: typeof one, x: number, y: number): number => (x < 0 || y < 0 || x >= from.width || y >= from.height ? 0 : from.cover[y * from.width + x]!);
  let best = 0;
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    let both = 0, all = 0;
    for (let y = -1; y <= height; y += 1) for (let x = -1; x <= width; x += 1) { const a = at(one, x, y), b = at(other, x + dx, y + dy); both += Math.min(a, b); all += Math.max(a, b); }
    best = Math.max(best, all ? both / all : 0);
  }
  return best;
}

interface Piece { readonly text: string; readonly style: WordStyle; readonly x: number; readonly wide: number }
interface Line { readonly pieces: readonly Piece[]; readonly width: number; readonly down: number }

class Setter {
  /** The first font that is not on this Mac, or has no name we know. */
  missing: string | null = null;
  constructor(private readonly folder: Pick<KitFolder, 'letters' | 'advance'>, private readonly styles: readonly WordStyle[], private readonly align: Wording['align'], private readonly boxWidth: number | null, private readonly unkerned: boolean, private readonly substitutes?: ReadonlyMap<string, string>) {}
  private how({ bold, color, font, italic, size, tracking }: WordStyle, scale: number): Lettering | null {
    const known = familyOf(font), sub = this.substitutes?.get(font);
    if (!known && !sub) return null;
    const family = sub ?? known!.family;
    const weight = known ? known.weight : /bold|heavy|black|demi|semi/iu.test(font) ? 700 : /light|thin/iu.test(font) ? 300 : /medium/iu.test(font) ? 500 : 400;
    const slant = known ? known.italic : /italic|oblique|it$/iu.test(font);
    return { font: family, size: size * scale, color, bold: weight >= 600, weight: bold ? Math.max(700, weight) : weight, italic: slant || italic, spacing: tracking / 1000 * size * scale, ...(this.unkerned ? { unkerned: true } : {}) };
  }
  private wide(text: string, style: WordStyle, scale: number): number {
    const how = this.how(style, scale), said = style.isCaps ? text.toUpperCase() : text;
    if (!text) return 0;
    const wide = how && (this.folder.advance?.(said, how) ?? this.inkWide(said, how));
    if (wide === null) { this.missing ??= style.font; return 0; }
    return wide;
  }
  private inkWide(text: string, how: Lettering): number | null {
    const made = this.folder.letters(text, how), ink = made && inkBox(made);
    return made && (ink ? ink.right - how.size : how.size * 0.3 * text.length);
  }
  private piecesOf(text: string, of: readonly number[], scale: number): { pieces: Piece[]; width: number } {
    const pieces: Piece[] = [];
    let x = 0;
    for (let from = 0; from < text.length;) {
      let to = from + 1;
      while (to < text.length && of[to] === of[from]) to += 1;
      const style = this.styles[of[from]!]!, part = text.slice(from, to), wide = this.wide(part, style, scale);
      pieces.push({ text: part, style, x, wide }); x += wide; from = to;
    }
    // Room behind the last letter belongs to no line.
    return { pieces, width: x - (pieces.length ? pieces.at(-1)!.style.tracking / 1000 * pieces.at(-1)!.style.size * scale : 0) };
  }
  lines({ of, text }: Styled, scale: number): Line[] {
    const out: Line[] = [];
    let start = 0, down = 0;
    const add = (from: number, to: number): void => {
      const end = from + text.slice(from, to).trimEnd().length, set = this.piecesOf(text.slice(from, end), of.slice(from, end), scale), high = Math.max(0, ...(set.pieces.length ? set.pieces.map(({ style }) => style.leading) : [this.styles[of[from] ?? of.at(-1) ?? 0]!.leading]));
      down += out.length ? high * scale : 0;
      out.push({ ...set, down });
    };
    for (const part of text.split('\n')) {
      if (this.boxWidth === null) add(start, start + part.length);
      else {
        let from = 0, last = 0;
        let index = 0;
        for (const piece of piecesOf(part, true)) {
          const end = index + piece.trimEnd().length;
          if (last > from && this.piecesOf(part.slice(from, end), of.slice(start + from, start + end), scale).width > this.boxWidth + 0.5) { add(start + from, start + last); from = index; }
          last = end; index += piece.length;
        }
        add(start + from, start + part.length);
      }
      start += part.length + 1;
    }
    return out;
  }
  /** From the first line's beginning, middle or end on its baseline: 0 by 0. */
  draw(lines: readonly Line[], scale: number): Picture | null {
    const made: Picture[] = [];
    for (const { down, pieces, width } of lines) for (const { style, text, wide, x } of pieces) {
      const how = this.how(style, scale), size = style.size * scale;
      if (!how || !text.trim()) continue;
      const left = x - (this.align === 'left' ? 0 : this.align === 'right' ? width : width / 2), base = down - style.raised * scale, picture = this.folder.letters(style.isCaps ? text.toUpperCase() : text, how), ink = picture && inkBox(picture);
      if (!picture) { this.missing ??= style.font; return null; }
      if (ink) { const shape = cut(picture, ink); made.push({ ...shape, left: Math.round(ink.left - size + left), top: Math.round(ink.top - size * 1.25 + base) }); }
      const [r, g, b] = readColor(style.color), thick = Math.max(1, Math.round(size * 0.05));
      for (const at of [...(style.isStruck ? [-size * 0.28] : []), ...(style.isUnderlined ? [size * 0.1] : [])]) {
        const bar = blankPicture(Math.max(1, Math.round(wide)), thick, Math.round(left), Math.round(base + at));
        for (let n = 0; n < bar.data.length; n += 4) bar.data.set([r, g, b, 255], n);
        made.push(bar);
      }
    }
    if (!made.length) return null;
    const box = { left: Math.min(...made.map(({ left }) => left)), top: Math.min(...made.map(({ top }) => top)), right: Math.max(...made.map(({ left, width }) => left + width)), bottom: Math.max(...made.map(({ height, top }) => top + height)) };
    const out = blankPicture(box.right - box.left, box.bottom - box.top, box.left, box.top);
    for (const one of made) for (let y = 0; y < one.height; y += 1) for (let x = 0; x < one.width; x += 1) {
      const from = (y * one.width + x) * 4, to = ((y + one.top - out.top) * out.width + x + one.left - out.left) * 4, a = one.data[from + 3]!;
      if (a > out.data[to + 3]!) out.data.set(one.data.subarray(from, from + 4), to);
    }
    return out;
  }
}

/** The evenest places for one break. */
function broken({ of, text }: Styled, wide: (one: Styled) => number): Styled | null {
  let best: Styled | null = null, least = Infinity;
  let index = 0;
  for (const piece of piecesOf(text).slice(0, -1)) {
    index += piece.length;
    // The break takes the place of a space, or one of its own.
    const isSpace = /\s$/u.test(piece), one = isSpace ? { of, text: `${text.slice(0, index - 1)}\n${text.slice(index)}` } : { of: [...of.slice(0, index), of[index - 1]!, ...of.slice(index)], text: `${text.slice(0, index)}\n${text.slice(index)}` }, width = wide(one);
    if (width < least) { least = width; best = one; }
  }
  return best;
}

/** The same words in so many lines at most, each as short as can be; `long` says how long words are. Null where they cannot be parted so often. `room`: as long as a line may be, and of two ways that are nearly as short and fit, the one with more words above reads better: “Table lamp,” over “linen”. */
export function inLines(text: string, lines: number, long: (text: string) => number = (part) => part.length, room = 0): string | null {
  const pieces = piecesOf(text), part = (from: number, to: number): string => pieces.slice(from, to).join('').trimEnd();
  if (lines < 2 || pieces.length < lines) return lines < 2 ? text : null;
  /** By their letters first: to set each of some hundred ways would take long. */
  const letters = (from: number, to: number): number => pieces.slice(from, to).join('').length, known = new Map<number, number>(), size = (from: number, to: number): number => { const key = from * 1000 + to, own = known.get(key) ?? long(part(from, to)); known.set(key, own); return own; };
  const cuts: { readonly at: readonly number[]; readonly most: number }[] = [];
  for (let one = 1; one < pieces.length; one += 1) for (let two = lines > 2 ? one + 1 : pieces.length; two <= (lines > 2 ? pieces.length - 1 : pieces.length); two += 1) cuts.push({ at: [0, one, two, pieces.length], most: Math.max(letters(0, one), letters(one, two), letters(two, pieces.length)) });
  const ways = cuts.sort((a, b) => a.most - b.most).slice(0, 12).map(({ at: [, one, two] }) => { const all = [size(0, one!), size(one!, two!), ...(two! < pieces.length ? [size(two!, pieces.length)] : [])]; return { at: [0, one!, two!, pieces.length], most: Math.max(...all), least: Math.min(...all) }; });
  const least = Math.min(...ways.map(({ most }) => most)), near = ways.filter(({ most }) => most <= Math.max(least, Math.min(room, least * 1.1))), /** No line of one short word, where that can be. */ even = near.filter((one) => one.least > one.most * 0.5), best = (even.length ? even : near).sort((a, b) => b.at[1]! - a.at[1]! || a.most - b.most)[0]!.at;
  return best.slice(1).flatMap((to, n) => (to > best[n]! ? [part(best[n]!, to)] : [])).join('\n');
}

/** A picture with colors of its own. Signs like © and ✓ are letters. */
const EMOJI = /\p{Regional_Indicator}{2}|\p{Emoji_Presentation}|\p{Emoji}\ufe0f\u20e3?/u;
/** Letters of the words that their own font does not have, for each font. */
function lackingIn(folder: Pick<KitFolder, 'lacking'>, styles: readonly WordStyle[], { of, text }: Styled, substitutes?: ReadonlyMap<string, string>): Drawn['lacking'] {
  const said = new Map<string, string>();
  for (let at = 0; at < text.length; at += 1) { const { font, isCaps } = styles[of[at]!]!; said.set(font, (said.get(font) ?? '') + (isCaps ? text[at]!.toUpperCase() : text[at]!)); }
  return [...said].flatMap(([name, own]) => { const font = substitutes?.get(name) ?? familyOf(name)?.family, letters = font && folder.lacking?.(own, font); return font && letters ? [{ font, letters }] : []; });
}

/** `likeness`, or 0 for two of clearly different sizes. */
const likeTo = (made: Picture, shown: Picture): number => {
  const slack = 2 + Math.max(made.height, shown.height) * 0.05;
  return Math.abs(made.width - shown.width) > slack || Math.abs(made.height - shown.height) > slack ? 0 : likeness(made, shown);
};

/** Centered/aligned likeness for comparing a candidate font whose bounding box may differ by a few pixels. */
function alignedLikeness(made: Picture, shown: Picture, align: Wording['align']): number {
  const one = softened(shown), other = softened(made);
  const baseDx = align === 'center' ? Math.round((other.width - one.width) / 2) : align === 'right' ? other.width - one.width : 0;
  const baseDy = Math.round((other.height - one.height) / 2);
  const width = Math.max(one.width, other.width), height = Math.max(one.height, other.height);
  const at = (from: typeof one, x: number, y: number): number => (x < 0 || y < 0 || x >= from.width || y >= from.height ? 0 : from.cover[y * from.width + x]!);
  let best = 0;
  for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
    let both = 0, all = 0;
    for (let y = -2; y <= height + 1; y += 1) for (let x = -2; x <= width + 1; x += 1) {
      const a = at(one, x, y), b = at(other, x + baseDx + dx, y + baseDy + dy);
      both += Math.min(a, b); all += Math.max(a, b);
    }
    best = Math.max(best, all ? both / all : 0);
  }
  return best;
}

/** Finds the nearest installed font for missing fonts by comparing how each draws the old words against the stored ink. */
function nearestSubstitute(
  folder: Pick<KitFolder, 'letters' | 'advance' | 'lacking'>,
  styles: readonly WordStyle[],
  align: Wording['align'],
  boxWidth: number | null,
  old: Styled,
  now: Styled,
  storedInk: Picture,
): { readonly setter: Setter; readonly before: Picture; readonly substitutes: ReadonlyMap<string, string>; readonly stoodIn: readonly { readonly missing: string; readonly used: string }[] } | null {
  const missingFonts = [...new Set(styles.map(({ font }) => font))].filter((font) => {
    const known = familyOf(font);
    return !known || folder.letters('a', { font: known.family, size: 20, color: '#000000', bold: false }) === null;
  });
  if (!missingFonts.length) return null;
  const preferred = candidatesFor(missingFonts);
  const installed = preferred.filter((family) => folder.letters('a', { font: family, size: 20, color: '#000000', bold: false }) !== null);
  const fallbackInstalled = installed.length ? installed : SUBSTITUTE_FONTS.filter((family) => folder.letters('a', { font: family, size: 20, color: '#000000', bold: false }) !== null);
  if (!fallbackInstalled.length) return null;
  const covering = fallbackInstalled.filter((family) => !folder.lacking?.(now.text, family));
  const pool = covering.length ? covering : fallbackInstalled;
  const scoreOf = (made: Picture): number => alignedLikeness(made, storedInk, align)
    - 0.25 * Math.abs(made.width - storedInk.width) / Math.max(1, storedInk.width)
    - 0.25 * Math.abs(made.height - storedInk.height) / Math.max(1, storedInk.height);
  let best: { readonly family: string; readonly setter: Setter; readonly before: Picture; readonly score: number; readonly substitutes: ReadonlyMap<string, string> } | null = null;
  for (const family of pool) {
    const substitutes = new Map(missingFonts.map((missing) => [missing, family]));
    const own = new Setter(folder, styles, align, boxWidth, false, substitutes);
    const made = own.draw(own.lines(old, 1), 1);
    if (own.missing || !made) continue;
    const score = scoreOf(made);
    if (!best || score > best.score) best = { family, setter: own, before: made, score, substitutes };
  }
  if (!best) return null;
  const unkerned = new Setter(folder, styles, align, boxWidth, true, best.substitutes);
  const madeUnkerned = unkerned.draw(unkerned.lines(old, 1), 1);
  if (!unkerned.missing && madeUnkerned) {
    const scoreU = scoreOf(madeUnkerned);
    if (scoreU > best.score) best = { ...best, setter: unkerned, before: madeUnkerned, score: scoreU };
  }
  return {
    setter: best.setter,
    before: best.before,
    substitutes: best.substitutes,
    stoodIn: missingFonts.map((missing) => ({ missing, used: best.family })),
  };
}

/** The smallest share of its size that a line of words may shrink to; below 0.86 two lines are better, where they may be. */
export const SMALLEST = 0.6;
/** In three lines letters begin larger, so that one endless word may shrink further before it gets no card at all. */
const SMALLEST_ALONE = 0.3;

export function wordsDrawnAnew(folder: Pick<KitFolder, 'letters' | 'advance' | 'lacking'>, stored: Picture, { align, allowSubstitute = false, boxBottom = Infinity, boxWidth, mostLines = 2, now, old, room, styles }: Wording): Drawn | { readonly why: string; /** Not even Photoshop could set them there. */ readonly noRoom?: true } {
  const was = inkBox(stored), tries = [false, true].map((unkerned) => { const own = new Setter(folder, styles, align, boxWidth, unkerned), made = own.draw(own.lines(old, 1), 1); return { setter: own, before: made, like: made && was ? likeTo(made, cut(stored, was)) : 0 }; });
  // Files made elsewhere set pairs of letters without the font's own distances: the way that looks like the file is taken.
  const bestTry = tries[1]!.like > tries[0]!.like ? tries[1]! : tries[0]!, { like } = bestTry;
  let { before, setter } = bestTry;
  let substitutes: ReadonlyMap<string, string> | undefined;
  let stoodIn: Drawn['stoodIn'];
  if (setter.missing && allowSubstitute && was) {
    const found = nearestSubstitute(folder, styles, align, boxWidth, old, now, cut(stored, was));
    if (found) {
      ({ before, setter, stoodIn, substitutes } = found);
    }
  }
  if (setter.missing) return { why: familyOf(setter.missing) ? `its font ${setter.missing} is not on this Mac` : `its font ${setter.missing} is of a cut this kit cannot name` };
  if (!before || !was) return { why: 'the file holds no picture of its old words' };
  const biggest = Math.max(...styles.map(({ size }) => size));
  if (!stoodIn?.length && like < (biggest < 32 ? 0.62 : biggest < 48 ? 0.7 : 0.75)) return { why: `this Mac draws its old words in ${styles[0]!.font} unlike the file shows them` };
  const emoji = EMOJI.exec(now.text);
  if (emoji) return { why: `“${emoji[0]}” in its words is a picture in colors of its own, which cannot be drawn here` };
  // The point all lines are set from, on the canvas.
  const x = stoodIn?.length
    ? align === 'center'
      ? Math.round((was.left + was.right) / 2 - (before.left + before.width / 2))
      : align === 'right'
        ? was.right - (before.left + before.width)
        : was.left - before.left
    : was.left - before.left;
  const y = stoodIn?.length
    ? Math.round((was.top + was.bottom) / 2 - (before.top + before.height / 2))
    : was.top - before.top;
  const wide = (one: Styled): number => Math.max(...setter.lines(one, 1).map(({ width }) => width));
  let scale = 1, said = now, picture = setter.draw(setter.lines(now, 1), 1);
  // A box that is smaller than its old words says nothing of the room for new ones.
  const deepest = Math.max(boxBottom - y + 1, setter.lines(old, 1).at(-1)!.down), widest = boxWidth === null ? Infinity : Math.max(boxWidth, wide(old)) + 2;
  const fitsBox = (by: number): boolean => { const lines = setter.lines(now, by); return lines.at(-1)!.down <= deepest && lines.every(({ width }) => width <= widest); };
  if (boxWidth !== null && !room && !fitsBox(1)) return { why: 'its new words do not fit into its text box, where Photoshop would cut them off', noRoom: true };
  if (picture && room) {
    const roomWide = align === 'left' ? room.right - x : align === 'right' ? x - room.left : 2 * Math.min(room.right - x, x - room.left), roomHigh = room.bottom - room.top;
    if (boxWidth === null) {
      const fitsBy = (one: Styled, high: number): number => Math.min(1, roomWide / Math.max(1, wide(one)), roomHigh / high), one = fitsBy(now, now.text.includes('\n') ? picture.height : 1), two = one < 0.86 && mostLines > 1 && !now.text.includes('\n') ? broken(now, wide) : null;
      const twoHigh = two && setter.draw(setter.lines(two, 1), 1)?.height, byTwo = two && twoHigh ? fitsBy(two, twoHigh) : 0;
      scale = one;
      if (two && byTwo > one * 1.25) { scale = byTwo; said = two; }
      // Where three are allowed, a line more comes before smaller letters.
      if (mostLines > 2 && one < 1 && !now.text.includes('\n') && new Set(now.of).size < 2) for (const lines of [1, 2, 3]) {
        const text = inLines(now.text, lines, (part) => wide({ text: part, of: Array.from({ length: part.length }, () => now.of[0]!) }), roomWide), styled = text === null ? null : { text, of: Array.from({ length: text.length }, () => now.of[0]!) }, tall = styled && setter.draw(setter.lines(styled, 1), 1)?.height, by = styled && tall ? fitsBy(styled, lines === 1 ? 1 : tall) : 0;
        if (styled && (lines === 1 || by > scale)) { scale = by; said = styled; }
        if (scale === 1) break;
      }
    } else for (; scale > SMALLEST && (picture === null || picture.height > roomHigh || !fitsBox(scale)); scale -= 0.04) picture = setter.draw(setter.lines(now, scale - 0.04), scale - 0.04);
    const smallest = mostLines > 2 && boxWidth === null ? SMALLEST_ALONE : SMALLEST;
    if (scale < smallest) return { why: `“${now.text}” is too long for its place, even at ${Math.round(smallest * 100).toString()} % of the size`, noRoom: true };
    // Bounds of letters are a little wider than their steps: a hair smaller is on the safe side.
    if (scale < 1) scale = Math.floor(scale * 0.99 * 1000) / 1000;
    picture = setter.draw(setter.lines(said, scale), scale);
  }
  if (setter.missing) return { why: `its font ${setter.missing} is not on this Mac` };
  return picture ? { picture: { ...picture, left: picture.left + x, top: picture.top + y }, scale, text: said.text, lacking: lackingIn(folder, styles, now, substitutes), ...(stoodIn?.length ? { stoodIn } : {}) } : { why: 'there is nothing to draw in its new words' };
}
