/**
 * Words as pictures for the deep floor of programs, set by the drawer of the box alone: no font file and no canvas of a browser is needed here.
 * What the drawer cannot do (a font that is not there, a sign in colors of its own) is refused in a sentence; other letters are never drawn in silence.
 */
import type { KitFolder, Lettering } from '@/lib/automation/programBox/kit/folder';
import { disc, rounded } from '@/lib/automation/programBox/kit/lettering/paint';
import { breaksOf, typeset } from '@/lib/automation/programBox/kit/lettering/type';
import { isFromRight, piecesOf } from '@/lib/automation/programBox/kit/lineBreaks';
import { blankPicture, colorText, cut, inkBox, inRange, readColor, type Box, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';

import { COLORS, readColorBytes, type ColorIn } from './pixelColors';

export type Drawer = KitFolder['letters'];
/** The drawer with what the box knows beside it: how far words reach, and which letters a font lacks. */
export type DrawerSet = Pick<KitFolder, 'letters' | 'advance' | 'lacking'>;
export type Align = 'left' | 'center' | 'right';
export type Words = string | number | readonly (string | number)[];
export interface LetterLook { readonly color?: ColorIn; readonly font?: string; readonly bold?: boolean; readonly italic?: boolean }
export interface TextHow extends LetterLook { readonly height?: number; readonly align?: Align; readonly width?: number; readonly lineGap?: number }
export interface FitHow extends LetterLook { readonly align?: Align; readonly least?: number }
export interface ArcHow extends LetterLook { readonly radius?: number; readonly height?: number; readonly upward?: boolean }
export interface BadgeHow extends LetterLook { readonly shape?: 'round' | 'pill'; readonly ink?: ColorIn; readonly height?: number }
export interface TextSize { readonly width: number; readonly height: number; readonly lines: number }
export type Room = { readonly width: number; readonly height: number; readonly left?: number; readonly top?: number } | Box | readonly number[];

interface Piece { readonly piece: string; /** How far it reaches with the room behind it, and without. */ readonly full: number; readonly bare: number }
interface Line { readonly text: string; readonly pieces: number }
/** The drawer for one look of letters: what it drew stays for the call at hand, and nothing longer. */
interface Desk { readonly size: number; draw(text: string): Picture; measure(text: string): number }

const FACE = ['color', 'font', 'bold', 'italic'] as const;
const TEXT = ['height', ...FACE, 'align', 'width', 'lineGap'] as const, FIT = [...FACE, 'align', 'least'] as const, ARC = ['radius', 'height', ...FACE, 'upward'] as const, BADGE = ['shape', 'color', 'ink', 'height', 'font', 'bold', 'italic'] as const;
const ROOM: readonly string[] = ['width', 'height', 'left', 'top', 'right', 'bottom'];
const LETTERS = 'The height of the letters is `height`, in pixels.';
const INSTEAD: Readonly<Record<string, string>> = {
  size: LETTERS, fontSize: LETTERS, colour: 'It is `color`.', fill: 'It is `color`.', textColor: 'The letters of a badge are `ink`; everywhere else they are `color`.', background: 'The fill of a badge is `color`.',
  weight: 'Heavy letters are bold: true.', fontWeight: 'Heavy letters are bold: true.', maxWidth: 'Lines break at `width`, in pixels.', lineHeight: 'More room between two lines is `lineGap`, in pixels.', family: 'It is `font`.', fontFamily: 'It is `font`.',
};
/** Letters as high as `words` of the kit takes them. */
const SIZES = [4, 4000] as const;
const HEIGHT = 48;
/** The lowest letters that the kit's own check of a layered file lets pass. */
const LEAST = 10;
/** From one line to the next, in heights of the letters: so the drawer of the box sets lines. */
const PITCH = 1.25;
/** Letters as high as this tell the drawer how far words reach, for every size. */
const RULER = 100;
/** Up to this height a letter on an arc is drawn twice as large and sampled four times, which keeps a turned letter sharp. */
const FINE_UNTIL = 400;
/** A circle of this radius fills the largest picture the box holds. */
const MOST_RADIUS = Math.floor(Math.sqrt(PROGRAM_BOX_LIMITS.pixels) / 2);
/** As the kit's badge on a photo has them (src/lib/automation/programBox/kit/lettering/lettering.ts): a round one by the corners of its words, a pill by their sides. */
/** A number and what it counts in are one word to a reader: “-20 %” is not broken between the two, unless it was written in two lines. */
const UNIT = /^(?:[%‰€$£¥°]|(?:cm|mm|m|km|g|kg|l|ml|in|ft|oz|lb|EUR|USD|x)(?![\p{L}\d]))/u;
const unitsKept = (ways: readonly string[][]): readonly string[][] => { const kept = ways.filter((lines) => !lines.some((line, n) => n > 0 && UNIT.test(line) && /\d$/u.test(lines[n - 1]!))); return kept.length ? kept : ways; };
const ROUND = [0.92, 1.32] as const, PAD = [0.95, 0.72] as const;
/** Fonts a Mac comes with, the last three for letters that the others lack. */
const USUAL_FONTS = ['Helvetica', 'Helvetica Neue', 'Arial', 'Avenir Next', 'Futura', 'Gill Sans', 'Optima', 'Verdana', 'Georgia', 'Times New Roman', 'Baskerville', 'Didot', 'Palatino', 'American Typewriter', 'Courier New', 'Menlo', 'Hiragino Sans', 'PingFang SC', 'Arial Unicode MS'] as const;
const EMOJI = /\p{Regional_Indicator}{2}|\p{Emoji_Presentation}|\p{Emoji}\ufe0f\u20e3?/u;
/** Letters that hang together or run from the right: set one by one they would be other letters. */
const JOINED = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]+/u;

function shown(value: unknown): string {
  if (typeof value === 'string') return `“${value.slice(0, 40)}”`;
  if (Array.isArray(value)) return `[${value.slice(0, 6).map((one) => (typeof one === 'object' && one !== null ? '…' : String(one))).join(', ')}]`;
  if (typeof value === 'function') return 'a function';
  if (typeof value !== 'object' || value === null) return String(value);
  return 'data' in value && 'width' in value ? 'a picture' : `{${Object.keys(value).slice(0, 6).join(', ')}}`;
}

function readOptions<Key extends string>(given: unknown, known: readonly Key[], called: string): { readonly [Name in Key]?: unknown } {
  if (given === undefined || given === null) return {};
  if (typeof given !== 'object' || Array.isArray(given)) throw new Error(`${called} takes its options as {${known.join(', ')}}, not ${shown(given)}.`);
  const wrong = Object.keys(given).find((name) => !(known as readonly string[]).includes(name));
  if (wrong !== undefined) throw new Error(`${called} takes {${known.join(', ')}}, not ${wrong}.${Object.hasOwn(INSTEAD, wrong) ? ` ${INSTEAD[wrong]!}` : ''}`);
  return given as { readonly [Name in Key]?: unknown };
}

/** A number in its range, in the words of the kit; what is no number at all is shown as it was written, so that '0.5' is not taken for 0.5. */
function readNumber(value: unknown, least: number, most: number, name: string, hint: string): number {
  if (typeof value !== 'number') throw new Error(`${name} is a number from ${least.toString()} to ${most.toString()}, not ${shown(value)}. ${hint}`);
  return inRange(value, least, most, name, hint);
}

/** A clear picture, as long as the box holds it: the drawer refuses larger words, and so does what is built from them. */
function startPicture(width: number, height: number, called: string, left = 0, top = 0): Picture {
  if (width * height > PROGRAM_BOX_LIMITS.pixels) throw new Error(`${called}: a picture of ${width.toString()} by ${height.toString()} pixels is more than the box holds. Take lower letters, a smaller radius or less room.`);
  return blankPicture(width, height, left, top);
}

function readAlign(asked: unknown, said: string, called: string, usual: Align): Align {
  if (asked === undefined) return usual === 'left' && isFromRight(said) ? 'right' : usual;
  if (asked === 'centre' || asked === 'middle') return 'center';
  if (asked !== 'left' && asked !== 'center' && asked !== 'right') throw new Error(`${called}: align is 'left', 'center' or 'right', not ${shown(asked)}.`);
  return asked;
}

/**
 * The room for words: {width, height}, a box or a picture of the kit, or either as a list. `more`: what else was written beside width and height,
 * which are options. What a box or a picture carries besides its sides says something of it, and asks for nothing: an area of the kit has a color.
 */
function readRoom(room: unknown, called: string): { readonly width: number; readonly height: number; readonly left: number; readonly top: number; readonly more: Readonly<Record<string, unknown>> | null } {
  const list = Array.isArray(room) && (room.length === 2 || room.length === 4) && room.every((one) => typeof one === 'number' && Number.isFinite(one)) ? room as readonly number[] : null;
  const own = typeof room === 'object' && room !== null && !Array.isArray(room) ? room as Readonly<Record<string, unknown>> : {}, sized = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  const [left, top, right, bottom] = list?.length === 4 ? list : [sized(own.left), sized(own.top), sized(own.right), sized(own.bottom)];
  const width = list?.length === 2 ? list[0]! : sized(own.width) ?? (left !== null && right !== null ? right! - left! : null), height = list?.length === 2 ? list[1]! : sized(own.height) ?? (top !== null && bottom !== null ? bottom! - top! : null);
  if (width === null || height === null) throw new Error(`${called} takes the room for the words as {width, height} or as a box {left, top, right, bottom}, in pixels, not ${shown(room)}.`);
  const more = 'data' in own || (right !== null && bottom !== null) ? [] : Object.entries(own).filter(([name]) => !ROOM.includes(name));
  return {
    width: inRange(Math.round(width), 1, 30_000, `${called}: the width of the room`, 'It is in pixels.'), height: inRange(Math.round(height), 1, 30_000, `${called}: the height of the room`, 'It is in pixels.'),
    left: Math.round(left ?? 0), top: Math.round(top ?? 0), more: more.length ? Object.fromEntries(more) : null,
  };
}

/** Where the last painted stroke of a line lies, to a part of a pixel: the middle of its weight. */
function lastInkAt({ data, height, width }: Picture): number {
  let sum = 0, weight = 0;
  for (let x = width - 1; x >= 0; x -= 1) {
    let column = 0;
    for (let y = 0, at = x * 4 + 3; y < height; y += 1, at += width * 4) column += data[at]!;
    if (column) { sum += column * (x + 0.5); weight += column; } else if (weight) break;
  }
  return weight ? sum / weight : 0;
}

/** The pieces of each paragraph with how far they reach, in `unit`s: a piece alone, and with the room behind it. */
function measurePieces(desk: Desk, paragraphs: readonly string[], unit = 1): Piece[][] {
  return paragraphs.map((one) => piecesOf(one).map((piece) => { const words = piece.trimEnd(), bare = desk.measure(words) / unit; return { piece, bare, full: bare + desk.measure(piece.slice(words.length)) / unit }; }));
}
/** As many pieces in each line as reach no further than `cap`; one that reaches further by itself has a line of its own. */
function filled(pieces: readonly Piece[], cap: number): Line[] {
  const lines: Line[] = [];
  let text = '', count = 0, reach = 0;
  for (const { bare, full, piece } of pieces) {
    if (count && reach + bare > cap) { lines.push({ text: text.trimEnd(), pieces: count }); text = ''; count = 0; reach = 0; }
    text += piece; count += 1; reach += full;
  }
  return [...lines, { text: text.trimEnd(), pieces: count }];
}
/** The same number of lines, as even as they get. */
function evened(pieces: readonly Piece[], cap: number): Line[] {
  const lines = filled(pieces, cap);
  let low = Math.max(0, ...pieces.map(({ bare }) => bare)), high = cap;
  if (lines.length < 2 || low >= high) return lines;
  for (let n = 0; n < 20; n += 1) { const middle = (low + high) / 2; if (filled(pieces, middle).length > lines.length) low = middle; else high = middle; }
  return filled(pieces, high);
}

/** A plate under words, its rim soft as the kit's own shapes are: `far` is how far a point lies outside of it, in pixels. */
function paintPlate({ data, height, width }: Picture, far: (x: number, y: number) => number, [r, g, b, a]: readonly number[]): void {
  const solid = (a! << 24 | b! << 16 | g! << 8 | r!) >>> 0, all = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const isWhole = (x: number, y: number): boolean => {
    const share = Math.min(1, Math.max(0, 0.5 - far(x + 0.5, y + 0.5))), at = (y * width + x) * 4;
    if (share > 0.002 && share < 1) { data[at] = r!; data[at + 1] = g!; data[at + 2] = b!; data[at + 3] = share * a!; }
    return share >= 1;
  };
  for (let y = 0; y < height; y += 1) {
    let from = 0, to = width - 1;
    while (from < width && !isWhole(from, y)) from += 1;
    if (from === width) continue;
    while (to > from && !isWhole(to, y)) to -= 1;
    all.fill(solid, y * width + from, y * width + to + 1);
  }
}
/** One picture over another, as paint lies on paint. */
function layOver(into: Picture, from: Picture, left: number, top: number, strength: number): void {
  for (let y = 0; y < from.height; y += 1) for (let x = 0, at = y * from.width * 4, to = ((top + y) * into.width + left) * 4; x < from.width; x += 1, at += 4, to += 4) {
    const share = from.data[at + 3]! / 255 * strength;
    if (share <= 0.002) continue;
    const under = into.data[to + 3]! / 255, sum = share + under * (1 - share);
    for (let c = 0; c < 3; c += 1) into.data[to + c] = (from.data[at + c]! * share + into.data[to + c]! * under * (1 - share)) / sum;
    into.data[to + 3] = sum * 255;
  }
}
function fadeTo(picture: Picture, alpha: number): Picture {
  if (alpha < 255) for (let at = 3; at < picture.data.length; at += 4) picture.data[at] = picture.data[at]! * alpha / 255;
  return picture;
}
/** How much is painted at a place between four pixels. */
function softAt(data: Uint8ClampedArray, width: number, height: number, x: number, y: number): number {
  const left = Math.floor(x), top = Math.floor(y);
  if (left < -1 || top < -1 || left >= width || top >= height) return 0;
  const u = x - left, v = y - top, at = (top * width + left) * 4 + 3, isLeft = left >= 0, isRight = left + 1 < width, isUp = top >= 0, isDown = top + 1 < height;
  return ((isUp && isLeft ? data[at]! : 0) * (1 - u) + (isUp && isRight ? data[at + 4]! : 0) * u) * (1 - v) + ((isDown && isLeft ? data[at + width * 4]! : 0) * (1 - u) + (isDown && isRight ? data[at + width * 4 + 4]! : 0) * u) * v;
}

/** The words of the deep floor, for the drawer of one box: `wordsKit(folder.letters)`, or `wordsKit(folder)` so that a letter a font lacks is told, too. */
export function wordsKit(given: Drawer | DrawerSet) {
  const { advance, lacking, letters: drawer }: Partial<DrawerSet> = typeof given === 'function' ? { letters: given } : given ?? {};
  if (typeof drawer !== 'function') throw new Error('wordsKit needs the drawer of the box: wordsKit(folder.letters).');
  const letters: Drawer = drawer;

  const fontsThere = (lacked?: string): string => {
    const all = USUAL_FONTS.filter((font) => letters('a', { size: 20, color: '#000000', font, bold: false }) !== null && !(lacked !== undefined && lacking?.(lacked, font)));
    return all.length ? `${lacked === undefined ? 'There are' : 'These have them'}: ${all.join(', ')}.` : `None of the usual fonts ${lacked === undefined ? 'is there either' : 'has them'}.`;
  };
  function deskOf(how: Lettering, called: string): Desk {
    const made = new Map<string, Picture>(), reach = new Map<string, number>(), bars = new Map<string, number>(), ruler = { ...how, size: RULER };
    const drawFresh = (text: string, look: Lettering): Picture => {
      const own = letters(text, look);
      if (!own) throw new Error(`${called}: the font “${how.font}” is not on this Mac. ${fontsThere()}`);
      return own.left || own.top ? { ...own, left: 0, top: 0 } : own;
    };
    const draw = (text: string): Picture => made.get(text) ?? made.set(text, drawFresh(text, how)).get(text)!;
    // The drawer tells no advance: a bar set behind the words shows where the next letter would begin, whatever the last one leaves free.
    const measureBar = (text: string): number => bars.get(text) ?? bars.set(text, lastInkAt(drawFresh(`${text} |`, ruler))).get(text)!;
    const measure = (text: string): number => (text ? reach.get(text) ?? reach.set(text, advance?.(text, how) ?? (measureBar(text) - measureBar('')) * how.size / RULER).get(text)! : 0);
    return { size: how.size, draw, measure };
  }
  function readLook(options: { readonly [Name in 'height' | (typeof FACE)[number]]?: unknown }, called: string, { heavy = false, named = 'color' } = {}): { readonly how: Lettering; readonly alpha: number } {
    const { bold = heavy, color = '#000000', font = 'Helvetica', height = HEIGHT, italic = false } = options, size = readNumber(height, SIZES[0], SIZES[1], `${called}: height`, 'It is the height of the letters in pixels.');
    if (typeof font !== 'string' || !font.trim()) throw new Error(`${called}: font is the name of a font, like 'Helvetica', not ${shown(font)}.`);
    if (typeof bold !== 'boolean' || typeof italic !== 'boolean') throw new Error(`${called}: ${typeof bold === 'boolean' ? 'italic' : 'bold'} is true or false, not ${shown(typeof bold === 'boolean' ? italic : bold)}.`);
    const [r, g, b, alpha] = readColorBytes(color, `${called}({${named}})`);
    return { how: { size, color: colorText([r, g, b]), font, bold, ...(italic ? { italic } : {}) }, alpha };
  }
  function readWords(words: unknown, font: string, called: string): string {
    const text = Array.isArray(words) && words.every((one) => typeof one === 'string' || typeof one === 'number') ? words.join('\n') : typeof words === 'number' ? String(words) : words;
    if (typeof text !== 'string' || !text.trim()) throw new Error(`${called} needs at least one letter, as words in quotes or as a list of lines, not ${shown(words)}.`);
    const emoji = EMOJI.exec(text);
    if (emoji) throw new Error(`${called}: “${emoji[0]}” is a picture in colors of its own, which the drawer of the box cannot draw. Leave it out, or lay a picture of it beside the words.`);
    const said = /courier|mono/iu.test(font) ? text : typeset(text), lacked = lacking?.(said, font);
    if (lacked) throw new Error(`${called}: the font “${font}” has no letters for “${lacked.slice(0, 40)}”, and another font would draw them. ${fontsThere(said)}`);
    return said;
  }

  /** Lines one below the other, each drawn by itself, cut to what is painted. */
  function stackLines(desk: Desk, lines: readonly string[], align: Align, pitch: number, called: string): Picture {
    const parts = lines.flatMap((line, at) => {
      const picture = line.trim() ? desk.draw(line) : null, ink = picture && inkBox(picture);
      return picture && ink ? [{ picture, ink, x: align === 'left' ? 0 : Math.round(align === 'right' ? -ink.right : -(ink.left + ink.right) / 2), y: Math.round(at * pitch) }] : [];
    });
    if (!parts.length) throw new Error(`${called}: these words leave nothing to see.`);
    const left = Math.min(...parts.map(({ ink, x }) => ink.left + x)), top = Math.min(...parts.map(({ ink, y }) => ink.top + y));
    const out = startPicture(Math.max(...parts.map(({ ink, x }) => ink.right + x)) - left, Math.max(...parts.map(({ ink, y }) => ink.bottom + y)) - top, called);
    let floor = 0;
    for (const { ink, picture, x, y } of parts) {
      const wide = (ink.right - ink.left) * 4, toY = ink.top + y - top;
      for (let row = 0; row < ink.bottom - ink.top; row += 1) {
        const from = ((ink.top + row) * picture.width + ink.left) * 4, to = ((toY + row) * out.width + ink.left + x - left) * 4;
        // Lines set close run into each other: there the stronger paint stays.
        if (toY + row >= floor) out.data.set(picture.data.subarray(from, from + wide), to);
        else for (let n = 3; n < wide; n += 4) if (picture.data[from + n]! > out.data[to + n]!) out.data.set(picture.data.subarray(from + n - 3, from + n + 1), to + n - 3);
      }
      floor = Math.max(floor, toY + ink.bottom - ink.top);
    }
    return out;
  }
  /** Lines that come out no wider than `width` together, as they are painted and set. */
  function breakLines(desk: Desk, paragraphs: readonly string[], width: number, align: Align, called: string): string[] {
    const parts = measurePieces(desk, paragraphs), wideOf = (lines: readonly string[]): number => {
      const inks = lines.flatMap((line) => (line.trim() ? inkBox(desk.draw(line)) ?? [] : []));
      return !inks.length ? 0 : align === 'left' ? Math.max(...inks.map((ink) => ink.right)) - Math.min(...inks.map((ink) => ink.left)) : Math.max(...inks.map((ink) => ink.right - ink.left));
    };
    for (let cap = width, tries = 0; tries < 4; tries += 1) {
      const lines = parts.flatMap((pieces) => filled(pieces, cap)), wide = wideOf(lines.map(({ text }) => text));
      if (wide <= width) return lines.map(({ text }) => text);
      const stuck = lines.find(({ pieces, text }) => pieces === 1 && wideOf([text]) > width);
      if (stuck) throw new Error(`${called}: “${stuck.text.slice(0, 40)}” alone is ${wideOf([stuck.text]).toString()} pixels wide in letters of ${desk.size.toString()}, and width is ${width.toString()}. Take lower letters or more width, or fitText(words, {width, height}), which sizes the letters to their room.`);
      cap -= wide - width;
    }
    throw new Error(`${called}: these words do not break into lines of ${width.toString()} pixels. Take lower letters or more width.`);
  }
  function setWords(words: unknown, options: unknown, called: string): { readonly picture: Picture; readonly lines: number } {
    const { align: asked, lineGap = 0, width, ...face } = readOptions(options, TEXT, called), { alpha, how } = readLook(face, called), size = how.size;
    const gap = readNumber(lineGap, -size / 2, size * 4, `${called}: lineGap`, 'It is pixels more, or fewer, between two lines; 0 leaves them as the drawer sets them.');
    const said = readWords(words, how.font, called), align = readAlign(asked, said, called, 'left'), desk = deskOf(how, called);
    const lines = width === undefined ? said.split('\n') : breakLines(desk, said.split('\n'), readNumber(width, 1, 30_000, `${called}: width`, 'It is in pixels: lines break there.'), align, called);
    if (width !== undefined || align !== 'left' || gap) return { picture: fadeTo(stackLines(desk, lines, align, size * PITCH + gap, called), alpha), lines: lines.length };
    const whole = desk.draw(said), ink = inkBox(whole);
    if (!ink) throw new Error(`${called}: these words leave nothing to see.`);
    return { picture: fadeTo({ ...cut(whole, ink), left: 0, top: 0 }, alpha), lines: lines.length };
  }

  /** Words as a picture with nothing around them: `height` is the size of the letters in pixels (48), as a font counts it, of which a capital has about three quarters, `width` breaks lines there, `lineGap` puts pixels between them, and `align` sets the lines 'left', 'center' or 'right'. */
  function text(words: Words, how?: TextHow): Picture {
    return setWords(words, how, 'text').picture;
  }

  /** How large text(words, how) comes out, and in how many lines, without the picture: {width, height, lines}. */
  function measureText(words: Words, how?: TextHow): TextSize {
    const { lines, picture } = setWords(words, how, 'measureText');
    return { width: picture.width, height: picture.height, lines };
  }

  /** Words as large as they fit into a room of {width, height} pixels, in as many lines as that takes and never with letters lower than `least` (10): the picture is as large as the room, with the words in its middle, or at the side that `align` names. */
  function fitText(words: Words, room: Room, how?: FitHow): Picture {
    const called = 'fitText', { height, left, more, top, width } = readRoom(room, called), out = startPicture(width, height, called, left, top);
    if (more && how !== undefined && how !== null) throw new Error(`fitText: the room is {width, height} or a box {left, top, right, bottom}, and ${Object.keys(more)[0]!} is none of these. Options stand behind it: fitText(words, room, {${FIT.join(', ')}}).`);
    const { align: asked, least: lowest = LEAST, ...face } = readOptions(how ?? more ?? undefined, FIT, called);
    const least = readNumber(lowest, SIZES[0], SIZES[1], 'fitText: least', 'It is the lowest the letters may get, in pixels.'), look = readLook({ ...face, height: RULER }, called), said = readWords(words, look.how.font, called), align = readAlign(asked, said, called, 'center');
    const ruler = deskOf(look.how, called), parts = measurePieces(ruler, said.split('\n'), RULER);
    const flat = inkBox(ruler.draw(said.replaceAll('\n', ' '))), tall = flat ? (flat.bottom - flat.top) / RULER : 1;
    const fits = (size: number): boolean => { const cap = width / size; return !parts.some((pieces) => pieces.some(({ bare }) => bare > cap)) && ((parts.flatMap((pieces) => filled(pieces, cap)).length - 1) * PITCH + tall) * size <= height; };
    let low: number = least, high: number = SIZES[1];
    if (fits(high)) low = high; else if (fits(low)) for (let n = 0; n < 40; n += 1) { const middle = (low + high) / 2; if (fits(middle)) low = middle; else high = middle; }
    const lines = parts.flatMap((pieces) => evened(pieces, width / low)).map((line) => line.text), drawnAt = (desk: Desk, size: number): Picture => stackLines(desk, lines, align, size * PITCH, called);
    // Letters are painted a little narrower than they reach. So the lines are drawn small first, which says how large they may get, and then large, which shows whether they fit to the pixel.
    const sizeBy = (made: Picture, size: number): number => Math.min(SIZES[1], Math.floor(size * Math.min(width / made.width, height / made.height) * 0.998 * 100) / 100);
    let best: Picture | null = null;
    for (let size = Math.max(least, sizeBy(drawnAt(ruler, RULER), RULER)), tries = 0; tries < 6 && size >= least; tries += 1) {
      const made = drawnAt(deskOf({ ...look.how, size }, called), size), isIn = made.width <= width && made.height <= height, next = sizeBy(made, size);
      if (isIn) best = made;
      if (isIn ? tries > 1 || next <= size * 1.005 : best !== null) break;
      size = next;
    }
    if (!best) throw new Error(`fitText: these words do not fit into ${width.toString()} by ${height.toString()} pixels with letters of ${least.toString()} pixels or higher. Give them more room, fewer words, or a lower least.`);
    const toX = align === 'left' ? 0 : align === 'right' ? width - best.width : Math.round((width - best.width) / 2), toY = Math.round((height - best.height) / 2);
    for (let y = 0; y < best.height; y += 1) out.data.set(best.data.subarray(y * best.width * 4, (y + 1) * best.width * 4), ((toY + y) * width + toX) * 4);
    return fadeTo(out, look.alpha);
  }

  /** One line of words round a circle, for a badge or a round label: the middle of the letters runs `radius` pixels from the middle of the square picture, over its top, or along its bottom with upward: false; without a radius the words span a third of the circle. */
  function textOnArc(words: Words, how?: ArcHow): Picture {
    const called = 'textOnArc', { radius: asked, upward = true, ...face } = readOptions(how, ARC, called), look = readLook(face, called), height = look.how.size;
    if (typeof upward !== 'boolean') throw new Error(`${called}: upward is true, over the top, or false, along the bottom, not ${shown(upward)}.`);
    const said = readWords(words, look.how.font, called).replaceAll(/\s+/gu, ' ').trim(), joined = JOINED.exec(said);
    if (joined) throw new Error(`${called} sets its letters one by one, and those of “${joined[0].slice(0, 40)}” hang together or run from the right. text(words) sets them whole.`);
    const fine = height <= FINE_UNTIL ? 2 : 1, big = height * fine, desk = deskOf({ ...look.how, size: big }, called);
    const marks = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(said), ({ segment }) => segment), ends = marks.map((_, at) => desk.measure(marks.slice(0, at + 1).join('')) / fine), long = ends.at(-1) ?? 0;
    const radius = asked === undefined ? Math.max(height, long * 3 / (2 * Math.PI)) : readNumber(asked, height, MOST_RADIUS, `${called}: radius`, 'It is in pixels, from the middle of the circle to the middle of the letters, and no less than their height.');
    if (long > radius * 2 * Math.PI * 0.97) throw new Error(`${called}: these words are ${Math.round(long).toString()} pixels long in letters of ${height.toString()}, and a circle of radius ${Math.round(radius).toString()} is ${Math.round(radius * 2 * Math.PI).toString()} round. Take a larger radius, lower letters or fewer words.`);
    const capital = inkBox(desk.draw('H')), cap = capital ? (PITCH * big - capital.top) / fine : height * 0.72, base = upward ? radius - cap / 2 : radius + cap / 2;
    const side = 2 * Math.ceil(radius + height), middle = side / 2, out = startPicture(side, side, called), [r, g, b] = readColor(look.how.color);
    marks.forEach((mark, at) => {
      const picture = mark.trim() ? desk.draw(mark) : null, ink = picture && inkBox(picture);
      if (!picture || !ink) return;
      // A letter stands where the words before it and itself end, less its own width: so a pair like AV keeps the room its font gives it.
      const own = desk.measure(mark) / fine, along = (ends[at]! - own / 2 - long / 2) / radius, turn = upward ? along : -along, cos = Math.cos(turn), sin = Math.sin(turn);
      const footX = middle + base * Math.sin(along), footY = middle + (upward ? -base : base) * Math.cos(along), fromX = big + own * fine / 2, fromY = PITCH * big, xs: number[] = [], ys: number[] = [];
      for (const u of [(ink.left - fromX) / fine, (ink.right - fromX) / fine]) for (const v of [(ink.top - fromY) / fine, (ink.bottom - fromY) / fine]) { xs.push(footX + u * cos - v * sin); ys.push(footY + u * sin + v * cos); }
      const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 1), x1 = Math.min(side, Math.ceil(Math.max(...xs)) + 1), y0 = Math.max(0, Math.floor(Math.min(...ys)) - 1), y1 = Math.min(side, Math.ceil(Math.max(...ys)) + 1);
      for (let y = y0; y < y1; y += 1) for (let x = x0, to = (y * side + x0) * 4; x < x1; x += 1, to += 4) {
        let sum = 0;
        for (let j = 0; j < fine; j += 1) for (let i = 0; i < fine; i += 1) {
          const dx = x + (i + 0.5) / fine - footX, dy = y + (j + 0.5) / fine - footY;
          sum += softAt(picture.data, picture.width, picture.height, fromX + (dx * cos + dy * sin) * fine - 0.5, fromY + (dy * cos - dx * sin) * fine - 0.5);
        }
        const alpha = sum / (fine * fine);
        if (alpha > out.data[to + 3]!) { out.data[to] = r; out.data[to + 1] = g; out.data[to + 2] = b; out.data[to + 3] = alpha; }
      }
    });
    return fadeTo(out, look.alpha);
  }

  /** A filled badge with the words in it, sized to them: `shape` 'round' or 'pill', `color` its fill (black), `ink` its letters (else black or white, whichever reads on the fill), `height` the height of the letters, which are bold unless bold: false. */
  function badge(words: Words, how?: BadgeHow): Picture {
    const called = 'badge', { color = '#000000', ink, shape: asked = 'round', ...face } = readOptions(how, BADGE, called), shape = asked === 'label' ? 'pill' : asked;
    if (shape !== 'round' && shape !== 'pill') throw new Error(`${called}: shape is 'round' or 'pill', not ${shown(asked)}.`);
    const plate = readColorBytes(color, `${called}({color})`), look = readLook({ ...face, color: ink ?? COLORS.readableOn(plate.slice(0, 3)).color }, called, { heavy: true, named: 'ink' }), size = look.how.size;
    const said = readWords(words, look.how.font, called), desk = deskOf(look.how, called), reachOf = (block: Picture): number => Math.hypot(block.width * ROUND[0], block.height) / 2 * ROUND[1];
    const block = (shape === 'round' ? unitsKept(breaksOf(said)) : [said.split('\n')]).map((lines) => stackLines(desk, lines, 'center', size * PITCH, called)).reduce((best, one) => (reachOf(one) < reachOf(best) ? one : best));
    const high = shape === 'round' ? 2 * Math.ceil(reachOf(block)) : Math.round(block.height + 2 * PAD[1] * size), wide = shape === 'round' ? high : Math.max(high, Math.round(block.width + 2 * PAD[0] * size)), out = startPicture(wide, high, called);
    paintPlate(out, shape === 'round' ? disc(wide / 2, high / 2, high / 2) : rounded({ left: 0, top: 0, right: wide, bottom: high }, high / 2), plate);
    layOver(out, block, Math.round((wide - block.width) / 2), Math.round((high - block.height) / 2), look.alpha / 255);
    return out;
  }

  return { text, fitText, measureText, textOnArc, badge } as const;
}

export const WORDS_ALSO = {
  drawText: 'text', label: 'text', renderText: 'text', write: 'text', textBox: 'fitText', textInBox: 'fitText', textSize: 'measureText',
  curvedText: 'textOnArc', arcText: 'textOnArc', textOnPath: 'textOnArc', sticker: 'badge', pill: 'badge',
} as const satisfies Readonly<Record<string, keyof ReturnType<typeof wordsKit>>>;
