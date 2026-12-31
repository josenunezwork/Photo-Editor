/** Words as a text layer: a picture that `words` made remembers what it says and how it is set, and laid into a file it stays words there. */
import type { Layer as PsdLayer, TextStyle } from 'ag-psd';

import type { LayerRecord, PsdParts } from './container';
import type { Lettering } from './folder';
import { readColor, type Picture } from './pictures';
import { makeRecords } from './records';
import { familyOf } from './redraw';

/** By their names in Photoshop; `familyOf` tells family and weight. One that is not on this Mac is passed over. */
export const FONTS: readonly string[] = [
  ...['Regular', 'Medium', 'DemiBold', 'Bold', 'Heavy', 'Italic', 'BoldItalic'].flatMap((cutName) => [`AvenirNext-${cutName}`, `AvenirNextCondensed-${cutName}`]), 'Avenir-Light', 'Avenir-Medium', 'Avenir-Heavy', 'Avenir-Black',
  'HelveticaNeue-Light', 'HelveticaNeue', 'HelveticaNeue-Medium', 'HelveticaNeue-Bold', 'HelveticaNeue-Italic', 'HelveticaNeue-BoldItalic', 'ArialMT', 'Arial-BoldMT', 'Arial-ItalicMT', 'ArialNarrow', 'ArialNarrow-Bold', 'Verdana', 'Verdana-Bold', 'Tahoma', 'Tahoma-Bold', 'TrebuchetMS', 'TrebuchetMS-Bold', 'Impact',
  'Futura-Medium', 'Futura-Bold', 'GillSans-Light', 'GillSans', 'GillSans-SemiBold', 'GillSans-Bold', 'Optima-Regular', 'Optima-Bold', 'DINAlternate-Bold', 'DINCondensed-Bold', 'Copperplate', 'Copperplate-Bold',
  'Georgia', 'Georgia-Bold', 'Georgia-Italic', 'TimesNewRomanPSMT', 'TimesNewRomanPS-BoldMT', 'TimesNewRomanPS-ItalicMT', 'Baskerville', 'Baskerville-SemiBold', 'Baskerville-Bold', 'Baskerville-Italic', 'Palatino-Roman', 'Palatino-Bold', 'Charter-Roman', 'Charter-Bold', 'Charter-Black', 'Didot', 'Didot-Bold', 'Didot-Italic', 'HoeflerText-Regular', 'Cochin', 'Cochin-Bold',
  'Rockwell-Regular', 'Rockwell-Bold', 'AmericanTypewriter', 'AmericanTypewriter-Semibold', 'AmericanTypewriter-Bold', 'CourierNewPSMT', 'CourierNewPS-BoldMT', ...['Montserrat', 'Poppins', 'Roboto', 'OpenSans', 'Lato', 'Inter'].flatMap((name) => ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black'].map((cutName) => `${name}-${cutName}`)),
];

const plain = (family: string): string => family.replaceAll(/\s+/gu, '').toLowerCase();
/** 'Times New Roman', bold → TimesNewRomanPS-BoldMT. Null where the name in a file cannot be told. */
export function nameInFile(font: string, bold: boolean): string | null {
  // Also a name as a file has it: its family is told from it, and its own weight stays.
  if (font.includes('-') && familyOf(font)) return font;
  const weight = bold ? 700 : 400, off = (name: string): number => { const known = familyOf(name); return known !== null && !known.italic && plain(known.family) === plain(font) ? Math.abs(known.weight - weight) : Infinity; };
  // A family without that weight is drawn in its nearest one: Futura in Futura-Medium.
  const near = FONTS.reduce<string | null>((best, name) => (off(name) < (best === null ? Infinity : off(best)) ? name : best), null), own = `${font.replaceAll(/\s+/gu, '')}${bold ? '-Bold' : ''}`;
  return near !== null && (off(near) <= 100 || off(own) > 0) ? near : off(own) === 0 ? own : near;
}

export interface WordsSet extends Pick<Lettering, 'bold' | 'color' | 'font' | 'size'> { readonly text: string }
interface Kept extends WordsSet { readonly width: number; readonly height: number; readonly sum: number; /** From where the first letter begins on its foot line to the upper left corner of the ink. */ readonly across: number; readonly down: number }
/** By its pixels: the same words in another place are still these words. */
const kept = new WeakMap<Uint8ClampedArray, Kept>();
const sumOf = (data: Uint8ClampedArray): number => { let sum = 0; for (const value of data) sum = (Math.imul(sum, 31) + value) | 0; return sum; };

/** `picture`: the ink of one call of `letters`, cut out of it and still in its place there. */
export function rememberWords(picture: Picture, set: WordsSet): Picture {
  const { data, height, left, top, width } = picture;
  kept.set(data, { ...set, width, height, sum: sumOf(data), across: left - set.size, down: top - set.size * 1.25 });
  return picture;
}
/** What it says; null for any other picture, and for one that was painted on since. */
function wordsOf({ data, height, width }: Picture): Kept | null {
  const own = kept.get(data);
  return own && own.width === width && own.height === height && own.sum === sumOf(data) ? own : null;
}

type Align = 'left' | 'center' | 'right';
/** `at`: where the foot line of the first line begins, ends or has its middle. */
export function textRecord(file: PsdParts, { id, name }: Pick<PsdLayer, 'id' | 'name'>, { align, at, style, text }: { readonly text: string; readonly style: TextStyle; readonly align: Align; readonly at: readonly [number, number] }, picture: Picture): LayerRecord {
  return makeRecords(file, { name, id, text: { text, transform: [1, 0, 0, 1, ...at], antiAlias: 'smooth', style, styleRuns: [{ length: text.length, style }], paragraphStyle: { justification: align } } }, picture)[0]!;
}

/** The record of a text layer for a picture that `words` made, and `why` for one whose font has no name in a file; null for every other picture. `laid`: the same picture in its place and in the colors of the file. */
export function recordOfWords(file: PsdParts, own: () => Pick<PsdLayer, 'id' | 'name'>, picture: Picture, laid: Picture, intoColor: (color: string) => string): LayerRecord | { readonly why: string } | null {
  const said = wordsOf(picture);
  if (!said) return null;
  const { across, bold, color, down, font, size, text } = said, name = nameInFile(font, bold);
  if (name === null) return { why: `the font “${font}”${bold ? ' in bold' : ''} has no name here by which a layered file could ask for it` };
  const [r, g, b] = readColor(intoColor(color));
  return textRecord(file, own(), { text, align: 'left', at: [laid.left - across, laid.top - down], style: { font: { name }, fontSize: size, tracking: 0, autoLeading: false, leading: size * 1.25, fillColor: { r, g, b } } }, laid);
}

/** Words laid in the middle of a badge or of the page grow to both sides, and those at its right edge to the left: how they were laid says how they are set. */
export function alignedAsLaid(file: PsdParts, record: LayerRecord, text: NonNullable<PsdLayer['text']>, inside: { readonly left: number; readonly right: number }, isPage: boolean): LayerRecord {
  const { left, right } = record.rect, before = left - inside.left, after = inside.right - right, wide = inside.right - inside.left, slack = Math.max(1.5, wide * 0.01), align: Align = Math.abs(before - after) <= slack * 2 ? 'center' : isPage && after < before / 2 && after <= wide * 0.1 ? 'right' : 'left';
  if (align === 'left') return record;
  const [a = 1, b = 0, c = 0, d = 1, , y = 0] = text.transform ?? [], x = align === 'center' ? (left + right) / 2 : right, [made] = makeRecords(file, { text: { ...text, transform: [a, b, c, d, x, y], paragraphStyle: { ...text.paragraphStyle, justification: align } } });
  return { ...record, blocks: record.blocks.map((block) => (block.key === 'TySh' ? made!.blocks.find(({ key }) => key === 'TySh')! : block)) };
}
