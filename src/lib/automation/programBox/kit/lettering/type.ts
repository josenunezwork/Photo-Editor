/** Words as blocks of type: real quotation marks, lines that break evenly, sizes that belong together. A block is reckoned in heights of its largest letters and drawn once its size is known. */
import type { Lettering } from '@/lib/automation/programBox/kit/folder';
import { isFromRight, isUnspaced, piecesOf } from '@/lib/automation/programBox/kit/lineBreaks';
import { inkBox, type Picture } from '@/lib/automation/programBox/kit/pictures';

export type Look = 'modern' | 'classic';
type Letters = (text: string, how: Lettering) => Picture | null;
/** What a piece is drawn in: the main color, or the one taken from the thing. */
export type Role = 'main' | 'accent';
export interface Cell { readonly text: string; readonly size: number; readonly weight: number; readonly role?: Role; readonly isStruck?: boolean }
/** Cells of one line: the first on the left, a second one at the far right of the block (a list of prices) or right behind it. */
export interface Row { readonly cells: readonly Cell[]; readonly isList?: boolean; readonly gap?: number }
interface Ink { readonly left: number; readonly right: number; readonly up: number; readonly down: number }
interface Piece extends Cell { readonly x: number; readonly base: number; readonly ink: Ink }
export type Align = 'left' | 'center' | 'right';
export interface Block { readonly width: number; readonly height: number; readonly align: Align; readonly pieces: readonly Piece[] }
export interface Drawn { readonly picture: Picture; readonly left: number; readonly top: number; readonly cell: Cell }

const FONTS: Readonly<Record<Look, readonly string[]>> = { modern: ['Avenir Next', 'Helvetica Neue', 'Helvetica', 'Arial'], classic: ['Baskerville', 'Georgia', 'Times New Roman'] };
const MEASURED = 200, SPACE = 0.36, TIGHT = -0.012, LOOSE = 0.004;

/** Straight marks from a keyboard become the ones that print has. Feet and inches behind a number stay. */
export const typeset = (text: string): string => text
  .replace(/"([^"\n]+)"/gu, (all, inside: string, at: number) => (/\d/u.test(text[at - 1] ?? '') ? all : `“${inside}”`))
  .replace(/(?<=\p{L})'/gu, '’').replace(/(?<!\d)'(?=\d\ds?\b)/gu, '’').replace(/(?<=^|[\s(])'(?=\p{L}{1,2}[’'])/gu, '’').replace(/(?<=^|[\s(])'(?=\p{L}[^'’]*’(?:\s|$|[.,!?]))/gu, '‘').replace(/(?<=^|[\s(])'(?=\p{L})/gu, '’');

/** All ways to break words into one to three lines, the evenest of each. */
export function breaksOf(text: string, most = 3): string[][] {
  if (text.includes('\n')) return [text.split('\n').map((line) => line.trim()).filter(Boolean)];
  const all = text.replaceAll(/\s+/gu, ' '), words = piecesOf(all), lineOf = (from: number, to?: number): string => words.slice(from, to).join('').trim(), found: string[][] = [[all]];
  for (let lines = 2; lines <= Math.min(most, words.length); lines += 1) {
    let best: string[] = [], least = Infinity;
    const go = (from: number, made: string[]): void => {
      if (made.length === lines - 1) { const all = [...made, lineOf(from)], long = Math.max(...all.map((one) => one.length)); if (long < least) { least = long; best = all; } return; }
      for (let to = from + 1; to <= words.length - (lines - 1 - made.length); to += 1) go(to, [...made, lineOf(from, to)]);
    };
    if (words.length <= (isUnspaced(all) ? 40 : 16)) go(0, []);
    if (best.length) found.push(best);
  }
  return found;
}

/** A block is reckoned with the spacing of large letters: set small, its longest line gets so much longer. */
export const looseOf = ({ pieces }: Block): number => Math.max(...pieces.map(({ size, text }) => size * text.length)) * (LOOSE - TIGHT);

export class Type {
  private readonly inks = new Map<string, Ink>();
  private readonly font: string;
  constructor(private readonly letters: Letters, look: Look) {
    const found = FONTS[look].find((font) => letters('a', { size: 20, color: '#000000', font, bold: false }));
    if (!found) throw new Error('None of the fonts for lettering is on this computer.');
    this.font = found;
  }
  private raw(text: string, size: number, weight: number): Picture {
    // Large letters stand closer, small ones wider: both read as even.
    return this.letters(text, { size, color: '#000000', font: this.font, bold: false, weight, spacing: size * (size > 60 ? TIGHT : LOOSE) })!;
  }
  /** Where the letters are painted, from the start of their line. */
  private ink(text: string, weight: number): Ink {
    const key = `${weight.toString()} ${text}`, known = this.inks.get(key);
    if (known) return known;
    const box = inkBox(this.raw(text, MEASURED, weight)) ?? { left: MEASURED, right: MEASURED, top: MEASURED, bottom: MEASURED * 1.25 };
    const ink = { left: box.left / MEASURED - 1, right: box.right / MEASURED - 1, up: 1.25 - box.top / MEASURED, down: Math.max(0, box.bottom / MEASURED - 1.25) };
    this.inks.set(key, ink);
    return ink;
  }
  block(rows: readonly Row[], given: Align): Block {
    const align = given === 'left' && rows.every(({ cells, isList }) => !isList && isFromRight(cells[0]?.text ?? '')) ? 'right' : given;
    const all = rows.map((row) => row.cells.map((cell) => { const ink = this.ink(cell.text, cell.weight); return { cell, ink, wide: (ink.right - ink.left) * cell.size }; }));
    const list = [0, 1].map((n) => Math.max(0, ...rows.flatMap((row, at) => (row.isList ? [all[at]![n]?.wide ?? 0] : [])))), widthOf = (at: number): number => all[at]!.reduce((sum, { cell, wide }, n) => sum + wide + (n ? SPACE * cell.size : 0), 0);
    const width = Math.max(rows.some(({ isList }) => isList) ? list[0]! + list[1]! + 1.4 : 0, ...rows.map((_, at) => widthOf(at))), pieces: Piece[] = [];
    let base = 0;
    for (const [at, cells] of all.entries()) {
      const tall = Math.max(...cells.map(({ cell }) => cell.size));
      // The first line begins at its painted top, the next ones by their size and by what is between them.
      base += at ? tall * 1.12 + (rows[at]!.gap ?? 0) : Math.max(...cells.map(({ cell, ink }) => ink.up * cell.size));
      let x = align === 'left' || rows[at]!.isList ? 0 : (width - widthOf(at)) * (align === 'right' ? 1 : 0.5);
      for (const [n, { cell, ink, wide }] of cells.entries()) {
        const left = rows[at]!.isList && n ? width - wide : x;
        pieces.push({ ...cell, ink, base, x: left - ink.left * cell.size });
        x += wide + SPACE * (cells[n + 1]?.cell.size ?? 0);
      }
    }
    return { width, height: base + Math.max(...all.at(-1)!.map(({ cell, ink }) => ink.down * cell.size)), align, pieces };
  }
  /** The letters of a block, black, each with its place. */
  draw({ pieces }: Block, unit: number, left: number, top: number): Drawn[] {
    return pieces.map((piece) => { const size = Math.max(4, piece.size * unit); return { picture: this.raw(piece.text, size, piece.weight), left: Math.round(left + piece.x * unit - size), top: Math.round(top + piece.base * unit - size * 1.25), cell: piece }; });
  }
}
