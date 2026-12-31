import { writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';
import { expect, it } from 'vitest';

import { LAYER_EXAMPLES } from '@/lib/automation/program/chainPage';

import { makeCommands } from './commands';
import { joinPsd, splitPsd } from './container';
import { lostIn } from './fileCheck';
import type { KitFolder } from './folder';
import type { LayerSet } from './layerSet';
import { fill } from './pictures';

const block = (name: string, id: number, left: number, top: number, width: number, height: number, color: string, more: Partial<PsdLayer> = {}): PsdLayer => ({ name, id, left, top, imageData: { width, height, data: fill(width, height, color).data }, ...more });
const letters: KitFolder['letters'] = (text, { color, size }) => {
  const rgb = [1, 3, 5].map((from) => Number.parseInt(color.slice(from, from + 2), 16)), width = [...text].length * 6 + size * 2, height = size * 3, data = new Uint8ClampedArray(width * height * 4);
  [...text].forEach((letter, n) => { for (let y = 0; y < 8; y += 1) for (let x = 0; x < 4; x += 1) if (letter !== ' ') data.set([...rgb, 255], ((Math.round(size * 1.25) - 8 + y) * width + size + n * 6 + x) * 4); });
  return { width, height, left: 0, top: 0, data };
};
function word(name: string, id: number, left: number, top: number, text: string): PsdLayer {
  const drawn = letters(text, { size: 12, color: '#000000', font: 'Block', bold: false })!, width = text.length * 6, data = new Uint8ClampedArray(width * 8 * 4);
  for (let y = 0; y < 8; y += 1) data.set(drawn.data.subarray(((7 + y) * drawn.width + 12) * 4, ((7 + y) * drawn.width + 12 + width) * 4), y * width * 4);
  return { name, id, left, top, imageData: { width, height: 8, data }, text: { text, transform: [1, 0, 0, 1, left, top + 8], style: { font: { name: 'Block' }, fontSize: 12, fillColor: { r: 0, g: 0, b: 0 } } } };
}
/** With parts in it that nobody here understands. */
function menu(more: readonly PsdLayer[] = []): Uint8Array {
  const parts = splitPsd(writePsdUint8Array({ width: 200, height: 200, children: [block('Paper', 1, 0, 0, 200, 200, '#ffffff'), block('Photo', 2, 10, 10, 120, 80, '#0000ff'), word('Title', 3, 10, 100, 'Soup'), word('Price 1', 4, 10, 130, '$9'), word('Price 2', 5, 80, 130, '$4'), block('Badge', 6, 150, 20, 30, 30, '#ff0000', { hidden: true }), ...more] }, { noBackground: true })), odd = (n: number) => Uint8Array.from({ length: n }, (_, at) => at * 7 & 255);
  parts.records = parts.records.map((one) => ({ ...one, blocks: [...one.blocks, { sig: '8BIM', key: 'zzQq', data: odd(12), pad: 0 }] }));
  parts.blocks = [...parts.blocks, { sig: '8BIM', key: 'qzZ9', data: odd(20), pad: 0 }];
  return joinPsd(parts);
}
function box(more: readonly PsdLayer[] = [], as = (whole: Uint8Array): Uint8Array => whole) {
  const printed: string[] = [], given = as(menu(more)), folder: KitFolder = { names: ['menu.psd', 'soup.jpg'], open: null, results: [], print: (line) => { printed.push(line); }, letters, read: (name) => Promise.resolve(name === 'menu.psd' ? new Uint8Array(given) : fill(240, 160, '#aa5500')), readLayer: () => Promise.reject(new Error('none')) };
  const { names, said, unfinished } = makeCommands(folder);
  return { given, folder, said, unfinished, layers: names.layers as (name: string) => LayerSet };
}

it('changes what is named, keeps every other part to the byte, and says it when the program does not', async () => {
  const { folder, given, layers, said } = box(), made = await layers('menu.psd').set({ Title: 'Tomato', Photo: 'soup.jpg', 'Price *': (was) => `${was}0`, Badge: true });
  expect(made.names).toEqual(['menu-new.psd', 'menu-new.jpg']);
  expect(said()?.say).toContain('“Price 1” says “$90”, “Price 2” says “$40”, “Badge” is shown');
  const before = splitPsd(given), { bytes } = folder.results[0]!;
  expect(lostIn(before, bytes, new Set([1, 2, 3, 4, 5]))).toEqual([]);
  // The check sees what it is there for.
  expect(lostIn(before, bytes, new Set([1, 2, 3, 4]))).toEqual(['“Badge” is changed, and nobody named it']);
  const { blocks } = splitPsd(bytes);
  expect(lostIn({ ...before, blocks: [...before.blocks, { sig: '8BIM', key: 'gone', data: new Uint8Array(4), pad: 0 }] }, bytes, new Set([1, 2, 3, 4, 5]))).toEqual(['its part gone is gone']);
  expect(blocks.some(({ key }) => key === 'qzZ9')).toBe(true);
});

it('saves nothing when one of the values cannot be done, and says which', async () => {
  const { folder, layers } = box();
  await expect(layers('menu.psd').set({ Title: 'Tomato', Photo: 'none.jpg' })).rejects.toThrow('There is no picture “none.jpg”');
  await expect(layers('menu.psd').set({ Titel: 'Tomato' })).rejects.toThrow('No layer fits Titel');
  await expect(layers('menu.psd').set({ 'Price *': ['$1'] })).rejects.toThrow('is 2 layers and the list has 1 values');
  await expect(layers('menu.psd').set({ Title: 'Tomato '.repeat(30) })).rejects.toThrow('Nothing was saved: “Title”');
  expect(folder.results).toEqual([]);
});

it('looks at a file without saving it, and lays a square out anew', async () => {
  const { folder, layers } = box(), { ok, wrong } = await layers('menu.psd').check({ colors: ['#ffffff'], smallest: 14 });
  expect([ok, wrong.filter((one) => one.includes('“Title”')).length]).toEqual([false, 2]);
  expect(folder.results).toEqual([]);
  expect((await layers('menu.psd').set({ Photo: 'soup.jpg' }).sizes('400x400', '1:1').save('large.psd')).names).toEqual(['large.psd', 'large-400x400.psd']);
});

it('refuses another format for a design with several pictures side by side, where it would come apart', async () => {
  const { folder, layers } = box([block('Second photo', 7, 135, 10, 55, 80, '#00aa00')]);
  await expect(layers('menu.psd').set({ Title: 'Tomato' }).sizes('4:5')).rejects.toThrow('it shows several pictures side by side (“Photo”, “Second photo”)');
  expect(folder.results).toEqual([]);
});

it('names a file that was cut short, and one whose colors cannot be changed here', async () => {
  const short = box([], (whole) => whole.subarray(0, whole.length - 40)), inks = box([], (whole) => { new DataView(whole.buffer, whole.byteOffset).setUint16(24, 4); return whole; });
  await short.layers('menu.psd').set({ Badge: true });
  const [made] = short.folder.results;
  expect(made && 'notes' in made ? made.notes?.join(' ') : null).toContain('“menu.psd” was cut short');
  await expect(inks.layers('menu.psd').set({ Photo: 'soup.jpg' })).rejects.toThrow('“menu.psd” keeps its colors as CMYK, 8 bits each');
  await inks.layers('menu.psd').set({ Photo: null, Title: null });
  expect(inks.folder.results.map(({ name }) => name)).toEqual(['menu-new.psd']);
});

it('takes a star for whole groups, and leaves alone what is in them', async () => {
  const { folder, given, layers } = box([{ name: 'Item 1', id: 8, children: [word('Item name', 9, 10, 160, 'Rice')] }, { name: 'Item 2', id: 10, children: [word('Dish', 11, 90, 160, 'Bread')] }]);
  expect((await layers('menu.psd').set({ 'Item *': null, '*/Dish': 'Rolls' })).said).toContain('“Item 1” is hidden, “Item 2” is hidden, “Dish” says “Rolls”');
  const hidden = splitPsd(folder.results[0]!.bytes).records.filter(({ flags }, at) => (flags & 2) !== (splitPsd(given).records[at]!.flags & 2));
  expect(hidden).toHaveLength(2);
});

it('every line for a layered file in the guide of one-line programs is a whole program', async () => {
  for (const [wish, line] of LAYER_EXAMPLES) {
    const { folder, layers, said } = box(), one = new Function('layers', `return ${line}`) as (all: typeof layers) => PromiseLike<unknown>;
    await one(layers);
    if (line.includes('.say(')) expect(said()?.say).toBe('Der Titel heißt jetzt Reis.');
    expect([wish, line.includes('.check(') || folder.results.length > 1, (said()?.say.length ?? 0) > 0]).toEqual([wish, true, true]);
  }
});

it('refuses in words a function that takes a shape for a photo, and still takes one that gives a color', async () => {
  const corner = (x: number, y: number) => ({ linked: false, points: [x, y, x, y, x, y] });
  const plate = block('Plate', 7, 150, 60, 30, 30, '#00aa00', { vectorFill: { type: 'color', color: { r: 0, g: 170, b: 0 } }, vectorMask: { paths: [{ open: false, fillRule: 'non-zero', knots: [corner(150, 60), corner(180, 60), corner(180, 90), corner(150, 90)] }] } });
  const { folder, layers } = box([plate]), why = '“Plate”: it is a shape, so its function gets an empty text and no old picture to work on';
  await expect(layers('menu.psd').set({ Plate: (was) => was.light(0.3) })).rejects.toThrow(why);
  await expect(layers('menu.psd').set({ Plate: async (was) => was.light(0.3) })).rejects.toThrow(why);
  expect(folder.results).toEqual([]);
  expect((await layers('menu.psd').set({ Plate: () => '#2f6b46' })).names).toHaveLength(2);
});

it('a group is meant by its name, though a layer in it has the name, too', async () => {
  const { folder, given, layers } = box([{ name: 'Label', id: 20, opened: true, children: [block('Label', 21, 150, 150, 30, 20, '#000000')] }]);
  expect((await layers('menu.psd').set({ Label: null })).said).toContain('“Label” is hidden');
  // The group and nothing in it: one layer has another flag than before.
  const { records } = splitPsd(folder.results[0]!.bytes as Uint8Array), before = splitPsd(given).records;
  expect(records.filter(({ flags }, n) => (flags & 2) !== (before[n]!.flags & 2))).toHaveLength(1);
});
