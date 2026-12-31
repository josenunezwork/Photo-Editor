import { describe, expect, it } from 'vitest';

import type { Lettering } from './folder';
import { change, fill, type Picture } from './pictures';
import { reword } from './reword';

/** Seven rows of five for each letter, enough to tell them apart. */
const SHAPES: Record<string, string> = {
  A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110', D: '11110100011000110001100011000111110', E: '11111100001000011110100001000011111', H: '10001100011000111111100011000110001',
  L: '10000100001000010000100001000011111', N: '10001110011010110011100011000110001', O: '01110100011000110001100011000101110', S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100',
};
const isInkAt = (text: string, u: number, v: number): boolean => { const n = Math.floor(u / 6), x = Math.floor(u) - n * 6, y = Math.floor(v); return u >= 0 && n < text.length && x < 5 && y >= 0 && y < 7 && SHAPES[text[n]!]?.[y * 5 + x] === '1'; };
/** One type under two names, the others are not there; a letter is 0.7 of the size tall and stands on a foot line at 1.25. */
const letters = (text: string, { font, size }: Lettering): Picture | null => {
  if (font !== 'Helvetica Neue' && font !== 'Futura') return null;
  const width = Math.round(size * 2 + text.length * size * 0.6), height = Math.round(size * 1.6), data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) if (isInkAt(text, (p % width + 0.5 - size) / (size * 0.1), (Math.floor(p / width) + 0.5 - size * 0.55) / (size * 0.1))) data[p * 4 + 3] = 255;
  return { data, height, left: 0, top: 0, width };
};

interface Line { readonly text: string; readonly x: number; readonly y: number }
const CELL = 5, TURN = -14 * Math.PI / 180;
/** Dark print on paper whose light falls off to the right, with grain. `turn`: about the middle of the photo. */
function photoOf(lines: readonly Line[], turn = 0): Picture {
  let seed = 11;
  const next = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return change(fill(420, 300, '#ffffff'), (_r, _g, _b, _a, px, py) => {
    const dx = px - 210, dy = py - 150, x = 210 + dx * Math.cos(turn) + dy * Math.sin(turn), y = 150 + dy * Math.cos(turn) - dx * Math.sin(turn), light = 225 - px * 0.12 + 5 * next(), much = lines.some((line) => isInkAt(line.text, (x - line.x) / CELL, (y - line.y) / CELL)) ? 0.2 : 1;
    return [light * much, light * much * 0.95, light * much * 0.85, 255];
  });
}
const darkIn = ({ data, width }: Picture, l: number, t: number, r: number, b: number): number => { let dark = 0; for (let y = t; y < b; y += 1) for (let x = l; x < r; x += 1) if (data[(y * width + x) * 4]! < 110) dark += 1; return dark / ((r - l) * (b - t)); };
const isSame = (one: Picture, other: Picture, isIn: (x: number, y: number) => boolean): boolean => one.data.every((value, p) => value === other.data[p] || !isIn((p >> 2) % one.width, Math.floor((p >> 2) / one.width)));
const LINES: readonly Line[] = [{ text: 'HELLO', x: 140, y: 60 }, { text: 'BOLD', x: 155, y: 130 }, { text: 'STONE', x: 140, y: 200 }], PLACE = [153, 128, 274, 167];
const none = (): void => undefined;

describe('reword', () => {
  it('sets the new word on the middle of the old one, as dark, and leaves the other lines to the byte', () => {
    const photo = photoOf(LINES), before = photo.data.slice(), made = reword(photo, PLACE, 'BOLD', 'TEA', {}, letters, none);
    expect(photo.data).toEqual(before);
    expect(isSame(photo, made, (_x, y) => y < 110 || y > 185)).toBe(true);
    // TEA is 85 wide on the middle 212; the ends of BOLD beside it are paper again.
    expect(darkIn(made, 172, 131, 194, 134)).toBeGreaterThan(0.8);
    expect(darkIn(made, 155, 128, 166, 167)).toBe(0);
    expect(darkIn(made, 172, 130, 257, 165)).toBeGreaterThan(0.3);
  });

  it('finds the line that was meant where the place is half a line off', () => {
    const photo = photoOf(LINES), made = reword(photo, PLACE.map((one, n) => one + (n % 2 ? 20 : 8)), 'BOLD', 'TEA', {}, letters, none);
    expect(isSame(photo, made, (_x, y) => y < 110 || y > 185)).toBe(true);
    expect(darkIn(made, 155, 128, 166, 167)).toBe(0);
  });

  it('takes a line off, and the paper under it goes on', () => {
    const made = reword(photoOf(LINES), PLACE, 'BOLD', '', {}, letters, none), bare = photoOf(LINES.filter(({ text }) => text !== 'BOLD'));
    let off = 0;
    for (let y = 128; y < 167; y += 1) for (let x = 153; x < 274; x += 1) off = Math.max(off, Math.abs(made.data[(y * 420 + x) * 4]! - bare.data[(y * 420 + x) * 4]!));
    expect(off).toBeLessThan(14);
  });

  it('keeps light ink as light as it was, however the ground under it changes', () => {
    const dark = change(photoOf([]), (r, g, b, a, x, y) => { const is = isInkAt('BOLD', (x - 155) / CELL, (y - 130) / CELL), by = 0.15 + x / 1000; return is ? [230, 225, 210, a] : [r * by, g * by, b * by, a]; }), made = reword(dark, PLACE, 'BOLD', 'TEA', {}, letters, none);
    // The upper bar of the T, and the lower one of the E.
    for (const [x, y] of [[185, 132], [215, 162]] as const) expect(Math.abs(made.data[(y * 420 + x) * 4]! - 230)).toBeLessThan(14);
  });

  it('takes the first letter along where it touches something dark beside it', () => {
    const isHair = (x: number, y: number): boolean => x < 155 && y > 90 && y < 210, photo = change(photoOf([]), (r, g, b, a, x, y) => (isInkAt('BOLD', (x - 155) / CELL, (y - 130) / CELL) ? [250, 248, 246, a] : isHair(x, y) ? [30, 24, 22, a] : [r * 0.9, g * 0.45, b * 0.25, a])), made = reword(photo, PLACE, 'BOLD', 'TEA', {}, letters, none);
    // Where the B stood is ground again, and the dark thing is as it was.
    for (const [x, y] of [[161, 134], [161, 160], [166, 148]] as const) expect(made.data[(y * 420 + x) * 4 + 2]).toBeLessThan(80);
    expect(isSame(photo, made, (x, y) => x < 150 || y < 110 || y > 185)).toBe(true);
  });

  it('takes off what it cannot recognize, but says so', () => {
    const said: string[] = [], made = reword(photoOf(LINES), PLACE, 'HASTE', '', {}, letters, (words) => { said.push(words); });
    expect(darkIn(made, 155, 128, 272, 167)).toBe(0);
    expect(said.join()).toContain('was not recognized');
  });

  it('follows the lean of the print, whatever lean was said', () => {
    const photo = photoOf(LINES, TURN), made = reword(photo, [[150, 128], [275, 128], [275, 170], [150, 170]], 'BOLD', 'TEA', {}, letters, none), want = photoOf([LINES[0]!, { text: 'TEA', x: 170, y: 130 }, LINES[2]!], TURN);
    let unlike = 0;
    for (let y = 90; y < 210; y += 1) for (let x = 130; x < 290; x += 1) if (Math.abs(made.data[(y * 420 + x) * 4]! - want.data[(y * 420 + x) * 4]!) > 90) unlike += 1;
    expect(unlike / (120 * 160)).toBeLessThan(0.02);
  });

  it('takes the printed shadow off with the words, but no stripe behind them', () => {
    const bare = photoOf([]), inked = (x: number, y: number): boolean => isInkAt('BOLD', (x - 140) / CELL, (y - 130) / CELL), printed = (behind: (x: number, y: number) => boolean): Picture => change(bare, (r, g, b, a, x, y) => { const by = inked(x, y) ? 0.2 : behind(x, y) ? 0.82 : 1; return [r * by, g * by, b * by, a]; });
    const off = (now: Picture, is: (x: number, y: number) => boolean): number => { let most = 0; for (let y = 100; y < 200; y += 1) for (let x = 100; x < 300; x += 1) if (is(x, y)) most = Math.max(most, Math.abs(now.data[(y * 420 + x) * 4]! - bare.data[(y * 420 + x) * 4]!)); return most; };
    const place = [140, 130, 140 + 23 * CELL, 130 + 7 * CELL], said: string[] = [];
    expect(off(reword(printed((x, y) => inked(x - 5, y - 5)), place, 'BOLD', '', {}, letters, (one) => said.push(one)), () => true)).toBeLessThan(12);
    const stripe = (x: number, y: number): boolean => y >= 140 && y < 154, striped = printed(stripe), now = reword(striped, place, 'BOLD', 'SAT', {}, letters, (one) => said.push(one));
    for (let x = 265; x < 295; x += 1) expect(now.data[(147 * 420 + x) * 4]).toBe(striped.data[(147 * 420 + x) * 4]);
    expect(said.filter((one) => one.includes('shadow'))).toEqual([]);
  });

  it('says what to do where it cannot', () => {
    expect(() => reword(photoOf(LINES), PLACE, 'HASTE', 'TEA', {}, letters, none)).toThrow(/is not found near|is not what stands/);
    expect(() => reword(photoOf(LINES), [300, 20, 400, 45], 'BOLD', '', {}, letters, none)).toThrow('no lettering');
    expect(() => reword(photoOf(LINES), PLACE, 'BOLD', 'one\ntwo', {}, letters, none)).toThrow('one line at a time');
  });
  it('changes a word that stands on clear ground, and what goes there leaves it clear', () => {
    const logo: Picture = { ...photoOf([]), data: photoOf([]).data.map((_, n) => { const p = n >> 2; return n % 4 === 3 && isInkAt('BOLD', (p % 420 - 155) / CELL, (Math.floor(p / 420) - 130) / CELL) ? 255 : 0; }) };
    const inked = ({ data }: Picture): number => data.reduce((sum, one, n) => sum + (n % 4 === 3 && one > 127 ? 1 : 0), 0);
    expect(inked(reword(logo, PLACE, 'BOLD', '', {}, letters, none))).toBe(0);
    const made = reword(logo, PLACE, 'BOLD', 'TEA', {}, letters, none), shape = letters('TEA', { font: 'Futura', size: 100 } as Lettering)!, old = letters('BOLD', { font: 'Futura', size: 100 } as Lettering)!;
    // As much of the new word is to be seen as its letters have to those of the old one, in the old one's color.
    expect(inked(made) / inked(logo) / (inked(shape) / inked(old))).toBeCloseTo(1, 0);
    expect(made.data.every((one, n) => n % 4 === 3 || made.data[n - n % 4 + 3]! < 128 || one < 60)).toBe(true);
  });
  it('takes large light lettering, too', () => {
    const big = change(fill(2400, 900, '#1e1e1e'), (r, g, b, a, x, y) => (isInkAt('HELLO', (x - 300) / 60, (y - 240) / 60) ? [240, 240, 240, a] : [r, g, b, a]));
    expect(() => reword(big, [290, 230, 2090, 670], 'HELLO', '', {}, letters, none)).not.toThrow();
  });
});
