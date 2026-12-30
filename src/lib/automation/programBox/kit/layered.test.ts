import { describe, expect, it } from 'vitest';

import { makeCommands } from './commands';
import type { KitFolder, Lettering } from './folder';
import type { Doc } from './kit';
import { layered, type FlatWords } from './layered';
import { change, cut, fill, type Picture } from './pictures';

/** Seven rows of five for each letter, enough to tell them apart. */
const SHAPES: Record<string, string> = {
  B: '11110100011000111110100011000111110', D: '11110100011000110001100011000111110', E: '11111100001000011110100001000011111', L: '10000100001000010000100001000011111', N: '10001110011010110011100011000110001', O: '01110100011000110001100011000101110', T: '11111001000010000100001000010000100',
};
/** A letter is 0.7 of the size tall. One type is on this Mac. */
const letters = (text: string, { color, font, size }: Lettering): Picture | null => {
  if (font !== 'Georgia') return null;
  const cell = size / 10, isInk = (x: number, y: number): boolean => { const u = Math.floor((x - size) / cell), v = Math.floor((y - size * 0.55) / cell), n = Math.floor(u / 6); return u >= 0 && n < text.length && u % 6 < 5 && v >= 0 && v < 7 && SHAPES[text[n]!]?.[v * 5 + u % 6] === '1'; };
  return change(fill(Math.round(size * 2 + text.length * size * 0.6), Math.round(size * 1.6), color), (r, g, b, _a, x, y) => [r, g, b, isInk(x + 0.5, y + 0.5) ? 255 : 0]);
};
const said: string[] = [], print = (line: unknown): void => { said.push(String(line)); };
const { newFile } = makeCommands({ names: [], open: null, results: [], letters, print, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('none')) } as KitFolder).names as unknown as { newFile(size: { width: number; height: number }): Doc };
const take = (photo: Picture, words: readonly FlatWords[] = []): Promise<Doc> => { said.length = 0; return layered(photo, { words }, { letters, print, newFile }); };

const word = (text: string, color: string, size = 40): Picture => cut(letters(text, { color, font: 'Georgia', size } as Lettering)!);
const vase = change(fill(110, 150, '#2f6fb0'), (r, g, b, _a, x, y) => [r + y / 4, g, b - x / 4, ((x - 54.5) / 55) ** 2 + ((y - 74.5) / 75) ** 2 <= 1 ? 255 : 0]);
const PAPER = '#f3eee4', TOLD: readonly FlatWords[] = [{ text: 'BOLD', box: [26, 26, 130, 62], name: 'name' }, { text: 'TEN', box: [58, 256, 140, 294], name: 'price' }];
/** An ad: a word, a button with a word on it, a vase with a drop shadow. */
function ad(): Picture {
  const doc = newFile({ width: 480, height: 340 });
  doc.lay(fill(480, 340, PAPER), 'g');
  doc.lay({ ...vase, left: 300, top: 60 }, 'v').setEffects({ dropShadow: [{ enabled: true, present: true, showInDialog: true, blendMode: 'multiply', color: { r: 0, g: 0, b: 0 }, opacity: 0.4, useGlobalLight: false, angle: 90, distance: { units: 'Pixels', value: 8 }, size: { units: 'Pixels', value: 12 }, choke: { units: 'Pixels', value: 0 } }] });
  doc.lay({ ...fill(150, 70, '#1f5d50'), left: 24, top: 240 }, 'b');
  doc.lay({ ...word('BOLD', '#22201d'), left: 30, top: 30 }, 'n');
  doc.lay({ ...word('TEN', '#ffffff'), left: 64, top: 261 }, 'p');
  return doc.draw();
}
const offBy = (one: Picture, other: Picture): number => one.data.reduce((sum, value, at) => sum + Math.abs(value - other.data[at]!), 0) / one.data.length;
const pixel = ({ data, width }: Picture, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
const layer = (doc: Doc, name: string): Doc['layers'][number] => doc.layers.find((one) => one.name === name)!;

/** BOLD in a slanted type that is in no font. */
const slanted = (x: number, y: number): boolean => { const u = Math.floor((x - 30 - (58 - y) * 0.35) / 4), v = Math.floor((y - 30) / 4), n = Math.floor(u / 6); return u >= 0 && n < 4 && u % 6 < 5 && v >= 0 && v < 7 && SHAPES['BOLD'[n]!]![v * 5 + u % 6] === '1'; };

describe('layered', () => {
  it('takes an ad apart into layers that look like it again', async () => {
    const flat = ad(), before = flat.data.slice(), doc = await take(flat, TOLD);
    expect(flat.data).toEqual(before);
    expect(doc.layers.map(({ kind, name }) => `${name}: ${kind}`)).toEqual(['price: text', 'name: text', 'price plate: picture', 'Product photo: picture', 'Ground: picture']);
    expect(offBy(doc.draw(), flat)).toBeLessThan(0.4);
    // Nothing of the words is left in what lies under them, and nothing of the button and the vase in the ground.
    const ground = layer(doc, 'Ground').picture(), plate = layer(doc, 'price plate').picture();
    for (const [x, y] of [[32, 40], [100, 280], [355, 135], [355, 218]] as const) expect(pixel(ground, x, y)).toEqual([243, 238, 228]);
    expect([plate.left, plate.top, plate.width, plate.height]).toEqual([24, 240, 150, 70]);
    for (let at = 0; at < plate.data.length; at += 4) expect(Math.abs(plate.data[at]! - 0x1f)).toBeLessThan(4);
  });

  it('gives a drop shadow back as an effect, so that it goes along with another product', async () => {
    const [shadow] = (layer(await take(ad(), TOLD), 'Product photo').effects as { dropShadow: { opacity: number; angle: number; distance: { value: number }; size: { value: number } }[] }).dropShadow;
    expect(Math.abs(shadow!.opacity - 0.4)).toBeLessThan(0.05);
    expect(Math.abs(shadow!.angle - 90)).toBeLessThan(8);
    expect(Math.abs(shadow!.distance.value - 8)).toBeLessThan(1.5);
    expect(Math.abs(shadow!.size.value - 12)).toBeLessThan(3);
  });

  it('keeps a warm shadow on a shaded floor out of the product, and in its color', async () => {
    const floor = change(fill(480, 340, '#ffffff'), (_r, _g, _b, a, x, y) => { const much = 0.45 * Math.exp(-(((x - 400) / 70) ** 2) - ((y - 200) / 22) ** 2), light = 236 - x * 0.03 - y * 0.05; return [light * (1 - much * 0.8), light * 0.97 * (1 - much), light * 0.92 * (1 - much * 1.2), a]; }), made = newFile({ width: 480, height: 340 });
    made.lay(floor, 'g'); made.lay({ ...vase, left: 280, top: 60 }, 'v');
    const flat = made.draw(), doc = await take(flat), product = layer(doc, 'Product photo').picture();
    expect(product.left + product.width).toBeLessThan(396);
    expect(doc.layers.map(({ name }) => name)).toContain('Shadow');
    for (const [x, y] of [[405, 200], [420, 205], [440, 195]] as const) pixel(doc.draw(), x, y).forEach((value, c) => { expect(Math.abs(value - pixel(flat, x, y)[c]!)).toBeLessThan(5); });
  });

  it('says what it cannot do', async () => {
    const flat = ad();
    await expect(take(flat, [{ text: 'BOLD', box: [180, 100, 280, 140] }])).rejects.toThrow('BOLD');
    await expect(take(flat, [{ text: 'BOLD' } as unknown as FlatWords])).rejects.toThrow('box');
    await expect(take(vase)).rejects.toThrow('cut-out already');
    // In no font of this Mac: it stays as it looks, and that is said.
    const other = change(flat, (r, g, b, a, x, y) => (x < 140 && y < 70 ? (slanted(x, y) ? [34, 32, 29, a] : [243, 238, 228, a]) : [r, g, b, a])), doc = await take(other, [TOLD[0]!]);
    expect(layer(doc, 'name').kind).toBe('picture');
    expect(said.join(' ')).toContain('“BOLD” stays a picture');
    expect(offBy(doc.draw(), other)).toBeLessThan(0.6);
  });
});
