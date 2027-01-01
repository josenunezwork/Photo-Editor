import { writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';
import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import { joinPsd, splitPsd } from './container';
import type { KitFolder } from './folder';
import type { Doc } from './kit';
import { looseThing } from './looseThing';
import { colorText, fill, type Picture } from './pictures';
import { variants, type Made, type VariantsHow } from './variants';

/** Each letter a block of its own: the font of a Mac without one. */
const letters: KitFolder['letters'] = (text, { color, size }) => {
  const rgb = [1, 3, 5].map((from) => Number.parseInt(color.slice(from, from + 2), 16)), width = [...text].length * 6 + size * 2, height = size * 3, data = new Uint8ClampedArray(width * height * 4);
  [...text].forEach((letter, n) => { for (let y = 0; y < 8; y += 1) for (let x = 0; x < 4; x += 1) if (letter !== ' ') data.set([...rgb, 255], ((Math.round(size * 1.25) - 8 + y) * width + size + n * 6 + x) * 4); });
  return { width, height, left: 0, top: 0, data };
};
const block = (name: string, id: number, left: number, top: number, width: number, height: number, color: string): PsdLayer => ({ name, id, left, top, imageData: { width, height, data: fill(width, height, color).data } });
function word(name: string, id: number, left: number, top: number, text: string): PsdLayer {
  const drawn = letters(text, { size: 12, color: '#000000', font: 'Block', bold: false })!, width = text.length * 6, data = new Uint8ClampedArray(width * 8 * 4);
  for (let y = 0; y < 8; y += 1) data.set(drawn.data.subarray(((7 + y) * drawn.width + 12) * 4, ((7 + y) * drawn.width + 12 + width) * 4), y * width * 4);
  return { name, id, left, top, imageData: { width, height: 8, data }, text: { text, transform: [1, 0, 0, 1, left, top + 8], style: { font: { name: 'Block' }, fontSize: 12, fillColor: { r: 0, g: 0, b: 0 } } } };
}
/** A card: a photo in its frame, a name, a price on its plate, a dot of color. */
const card = (): PsdLayer[] => [block('Paper', 1, 0, 0, 200, 200, '#ffffff'), block('Photo', 2, 10, 10, 120, 100, '#0000ff'), word('Name', 3, 10, 130, 'Mug'), block('Plate', 4, 10, 160, 60, 24, '#ffcc00'), word('Price', 5, 20, 168, '$9'), block('Dot', 6, 150, 20, 20, 20, '#ff0000')];

async function made(list: Parameters<typeof variants>[2], how: VariantsHow = {}, text?: string): Promise<Made & { files: string[] }> {
  const composite = fill(200, 200, '#ffffff'), all = card();
  for (const { imageData, left = 0, top = 0 } of all) for (let y = 0; y < imageData!.height; y += 1) for (let x = 0; x < imageData!.width; x += 1) { const from = (y * imageData!.width + x) * 4; if (imageData!.data[from + 3]) composite.data.set(imageData!.data.subarray(from, from + 4), ((y + top) * 200 + x + left) * 4); }
  const bytes = joinPsd(splitPsd(writePsdUint8Array({ width: 200, height: 200, children: all, imageData: { width: 200, height: 200, data: composite.data } }, { noBackground: true }))), files: string[] = [];
  const folder: KitFolder = { names: ['card.psd', 'photos/mug.jpg', 'photos/vase.jpg', 'old/vase.jpg'], open: null, results: [], print: () => undefined, letters, read: () => Promise.resolve(new Uint8Array(bytes)), readLayer: () => Promise.reject(new Error('none')) };
  const { openFile } = makeCommands(folder).names as unknown as { openFile(name: string): Promise<Doc> };
  const result = await variants({ names: folder.names, openFile, readPicture: (name) => Promise.resolve(fill(240, 200, name.includes('mug') ? '#aa5500' : '#00aa55')), readText: () => (text === undefined ? Promise.reject(new Error('none')) : Promise.resolve(text)), savePicture: (_, name) => { files.push(name); } }, 'card.psd', list, { as: ['jpg'], ...how });
  return { ...result, files };
}
const at = ({ data, width }: Picture, x: number, y: number): string => colorText([...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)]);

it('finds the layer of each column by what the layer can hold, and draws only what changed anew', async () => {
  const { files, put, variants: [one], wrong } = await made([{ name: 'Terra', price: '$12', photo: 'mug.jpg', dot: '#00ff00' }]);
  expect(wrong).toEqual([]);
  expect(files).toEqual(['variants/Terra.jpg']);
  for (const pair of ['“Name” ← “name”', '“Price” ← “price”', '“Photo” ← “photo” (photo)', '“Dot” ← “dot” (color)']) expect(put).toContain(pair);
  expect([at(one!.picture, 60, 50), at(one!.picture, 160, 30), at(one!.picture, 190, 190)]).toEqual(['#aa5500', '#00ff00', '#ffffff']);
});

it('names what it cannot make and saves nothing of it', async () => {
  const { files, said, variants: all, wrong } = await made([{ name: 'A', price: '$1', photo: 'none.jpg' }, { name: 'B', price: '$2', photo: 'vase.jpg' }, { name: 'C', price: '', photo: 'mug.jpg' }, { name: 'D', price: '$123,456,789.00', photo: 'mug.jpg' }]);
  expect(files).toEqual(['variants/C.jpg']);
  expect(wrong.map(({ name }) => name)).toEqual(['A', 'B', 'D']);
  expect(said).toContain('there is no photo “none.jpg”');
  expect(said).toContain('write the folder, too');
  // An empty price takes its plate along.
  expect(said).toContain('“Price” is left out where its cell is empty: C.');
  expect(at(all[2]!.picture, 12, 162)).toBe('#ffffff');
});

it('cuts no price of a list at its comma, and leaves out and names a row that nobody can read', async () => {
  const { files, said, variants: all, wrong } = await made('rows.csv', {}, 'name,price\nA,1,299\nB,$12\nC,x,$5\n');
  expect(files).toEqual(['variants/A.jpg', 'variants/B.jpg']);
  expect(all.map(({ row }) => row['price'])).toEqual(['1,299', '$12']);
  expect(wrong).toEqual([{ name: 'C', why: expect.stringContaining('has 3 cells') }]);
  expect(said).toMatch(/2 of 3 variants are done \(3 rows\)\. Not made: C \(its line has 3 cells.*Read as one amount, .*: 1,299\./u);
});

it('says first when photos or colors of the list went nowhere, and what is hard to read', async () => {
  expect((await made([{ name: 'A', hex: '#123456' }], { put: { Dot: (row) => row.hex! } })).said).not.toContain('Careful');
  expect((await made([{ Title: 'A', farbe: '#123456' }], { put: { Name: 'Title', Dot: () => '#ffffff' } })).said).toMatch(/^Careful: “farbe”/u);
  expect((await made([{ name: 'A', tone: '#111111' }], { put: { Plate: 'tone' } })).said).toContain('can hardly be told from the color under them on A');
});

it('says which sizes have no room, and makes the others', async () => {
  const { files, said } = await made([{ n: 'A', photo: 'mug.jpg' }], { name: 'n', sizes: ['400x400', '60x400'] });
  expect(files).toEqual(['variants/A-400x400.jpg']);
  expect(said).toContain('Not made in 60x400');
  await expect(made([{ name: 'A' }], { size: ['60x40'] } as VariantsHow)).rejects.toThrow('no option “size”');
});

it('cuts a thing out without its hard shadow, and not at all where thing and ground are alike', () => {
  const photo = (thing: string): Picture => { const all = fill(200, 200, '#ebdecd'), put = (color: string, x0: number, y0: number, x1: number, y1: number): void => { const { data } = fill(1, 1, color); for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) all.data.set(data, (y * 200 + x) * 4); }; put('#a08a70', 90, 130, 170, 150); put(thing, 50, 40, 110, 150); return all; };
  const mug = looseThing(photo('#b4582f'))!;
  expect(mug.data[(100 * mug.width + 30) * 4 + 3]).toBe(255);
  let right = 0;
  for (let y = 0; y < mug.height; y += 1) for (let x = 0; x < mug.width; x += 1) if (mug.data[(y * mug.width + x) * 4 + 3]! > 128) right = Math.max(right, x);
  expect(right).toBeLessThan(66);
  expect(looseThing(photo('#c9bba8'))).toBeNull();
});
