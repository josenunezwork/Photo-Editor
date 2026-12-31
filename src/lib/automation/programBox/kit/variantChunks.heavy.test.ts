import { writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';
import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import { joinPsd, splitPsd } from './container';
import type { ListRow } from './filledPattern';
import type { KitFolder } from './folder';
import type { Doc } from './kit';
import { fill } from './pictures';
import { chunksOf, photosOfRow } from './variantChunks';
import { variants } from './variants';

/** Each letter a block that grows with its size: the font of a Mac without one, the same in every size. */
const letters: KitFolder['letters'] = (text, { color, size }) => {
  const rgb = [1, 3, 5].map((from) => Number.parseInt(color.slice(from, from + 2), 16)), width = Math.ceil(text.length * size * 0.6 + size * 2), height = Math.ceil(size * 2.5), data = new Uint8ClampedArray(width * height * 4);
  [...text].forEach((letter, n) => { for (let y = Math.round(size * 0.55); y < size * 1.25; y += 1) for (let x = 0; x < size * 0.5; x += 1) if (letter !== ' ') data.set([...rgb, 255], (y * width + Math.floor(size + n * size * 0.6 + x)) * 4); });
  return { width, height, left: 0, top: 0, data };
};
const block = (name: string, id: number, left: number, top: number, width: number, height: number, color: string): PsdLayer => ({ name, id, left, top, imageData: { width, height, data: fill(width, height, color).data } });
function word(name: string, id: number, left: number, top: number, text: string): PsdLayer {
  const drawn = letters(text, { size: 12, color: '#000000', font: 'Block', bold: false })!, width = Math.ceil(text.length * 7.2), data = new Uint8ClampedArray(width * 8 * 4);
  for (let y = 0; y < 8; y += 1) data.set(drawn.data.subarray(((7 + y) * drawn.width + 12) * 4, ((7 + y) * drawn.width + 12 + width) * 4), y * width * 4);
  return { name, id, left, top, imageData: { width, height: 8, data }, text: { text, transform: [1, 0, 0, 1, left, top + 8], style: { font: { name: 'Block' }, fontSize: 12, fillColor: { r: 0, g: 0, b: 0 } } } };
}
/** A card: a photo in its frame, a name, a price on its plate, a dot of color. */
function card(): Uint8Array {
  const all = [block('Paper', 1, 0, 0, 200, 200, '#ffffff'), block('Photo', 2, 10, 10, 120, 100, '#0000ff'), word('Name', 3, 10, 130, 'Mug'), block('Plate', 4, 10, 160, 60, 24, '#ffcc00'), word('Price', 5, 20, 168, '$9'), block('Dot', 6, 150, 20, 20, 20, '#ff0000')], composite = fill(200, 200, '#ffffff');
  for (const { imageData, left = 0, top = 0 } of all) for (let y = 0; y < imageData!.height; y += 1) for (let x = 0; x < imageData!.width; x += 1) { const from = (y * imageData!.width + x) * 4; if (imageData!.data[from + 3]) composite.data.set(imageData!.data.subarray(from, from + 4), ((y + top) * 200 + x + left) * 4); }
  return joinPsd(splitPsd(writePsdUint8Array({ width: 200, height: 200, children: all, imageData: { width: 200, height: 200, data: composite.data } }, { noBackground: true })));
}

const NAMES = ['card.psd', 'photos/mug.jpg', 'photos/vase.jpg', 'photos/tin.jpg'], PHOTOS = ['mug.jpg', 'vase.jpg', 'tin.jpg', 'vase.jpg'], COLORS: Readonly<Record<string, string>> = { mug: '#aa5500', vase: '#00aa55', tin: '#5500aa' };
const two = (value: number): string => value.toString(16).padStart(2, '0');
/** Thirty rows as a shop writes them: photos that come again far apart, two things of one name, a price that is missing, a photo that is not there. */
const ROWS: readonly ListRow[] = Array.from({ length: 30 }, (_, n) => ({ name: n % 11 === 3 ? 'Twin' : 'Thing '.concat((n + 1).toString()), price: n === 8 ? '' : '$'.concat((n * 3 + 5).toString()), photo: n === 17 ? 'none.jpg' : PHOTOS[n % 4]!, dot: '#'.concat(two(n * 8 + 16), '40', two(255 - n * 8)) }));

/** One box: what it saved, by name, what it named as not made, and how often it read a photo. */
async function box(bytes: Uint8Array, part: readonly number[] | null): Promise<{ readonly files: Map<string, Uint8Array>; readonly wrong: readonly string[]; readonly read: number }> {
  const files = new Map<string, Uint8Array>(), folder: KitFolder = { names: NAMES, open: null, results: [], print: () => undefined, letters, read: () => Promise.resolve(new Uint8Array(bytes)), readLayer: () => Promise.reject(new Error('none')) };
  const { openFile } = makeCommands(folder).names as unknown as { openFile(name: string): Promise<Doc> };
  let read = 0;
  const { wrong } = await variants({ names: NAMES, openFile, readPicture: (name) => { read += 1; return Promise.resolve(fill(240, 200, COLORS[/(\w+)\.jpg$/u.exec(name)![1]!]!)); }, readText: () => Promise.reject(new Error('none')), savePicture: (picture, name) => { files.set(name, new Uint8Array(picture.data)); } }, 'card.psd', ROWS, { as: ['psd', 'jpg'], sizes: ['200x200', '400x400'] }, part);
  for (const one of folder.results) if (one.kind === 'photoshop') files.set(one.name, one.bytes);
  return { files, wrong: wrong.map(({ name }) => name), read };
}

it('makes the same files in parts as in one program, byte for byte, and reads each photo once in each', async () => {
  const bytes = card(), whole = await box(bytes, null), parts = chunksOf(ROWS.map((row) => photosOfRow(NAMES, row)), [...ROWS.keys()], 7), inParts = await Promise.all(parts.map((part) => box(bytes, part)));
  // 29 rows in two sizes, as a layered file and a picture each; the row without its photo is named in both sizes.
  expect([whole.files.size, whole.wrong, whole.read]).toEqual([29 * 2 * 2, ['Thing 18-200x200', 'Thing 18-400x400'], 3]);
  expect(parts.length).toBeGreaterThan(3);
  const joined = new Map(inParts.flatMap(({ files }) => [...files]));
  expect([...joined.keys()].sort()).toEqual([...whole.files.keys()].sort());
  expect(inParts.reduce((sum, { files }) => sum + files.size, 0)).toBe(whole.files.size);
  for (const [name, own] of whole.files) expect(Buffer.from(joined.get(name)!).equals(Buffer.from(own)), name).toBe(true);
  expect(inParts.flatMap(({ wrong }) => wrong).sort()).toEqual([...whole.wrong].sort());
  // The rows of one photo stand in one part where they fit, so a part reads one photo, or two where it takes the end of a run.
  expect(inParts.every(({ read }) => read <= 2)).toBe(true);
}, 120_000);
