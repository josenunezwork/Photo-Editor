import { writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';
import { describe, expect, it } from 'vitest';

import { LAYER_EXAMPLES } from '@/lib/automation/program/chainPage';

import { makeCommands } from './commands';
import { joinPsd, splitPsd } from './container';
import { lostIn } from './fileCheck';
import type { ListRow } from './filledPattern';
import type { KitFolder } from './folder';
import { Doc } from './kit';
import { LayerSet, type LayerSetTools } from './layerSet';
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
function box(more: readonly PsdLayer[] = [], as = (whole: Uint8Array): Uint8Array => whole, front: 3 | 4 = 3) {
  const printed: string[] = [], given = as(menu(more)), folder: KitFolder = { names: ['menu.psd', 'soup.jpg'], open: null, results: [], print: (line) => { printed.push(line); }, letters, read: (name) => Promise.resolve(name === 'menu.psd' ? new Uint8Array(given) : fill(240, 160, '#aa5500')), readLayer: () => Promise.reject(new Error('none')) };
  const { names, said, unfinished } = makeCommands(folder, { front });
  return { given, folder, names, said, unfinished, layers: names.layers as (name: string) => LayerSet };
}
/** Each layer of a saved file in a word or two, top first. */
const told = (saved: Uint8Array): string[] => new Doc(splitPsd(new Uint8Array(saved)), 'saved.psd', {} as KitFolder).all().map(({ hidden, name, text }) => `${name}${hidden ? ' hidden' : ''}${text === null ? '' : ` ${text}`}`);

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

it('of two layers with one name says what to write for each, in a group too, and takes the one that is spelled so', async () => {
  const pair = (id: number, top: number, text: string): PsdLayer => ({ name: 'Pair', id, children: [word('In', id + 1, 100, top, text)] }), { folder, layers } = box([word('Twin', 7, 100, 100, 'one'), word('Twin', 8, 100, 115, 'two'), word('title', 9, 100, 130, 'low'), pair(10, 145, 'a'), pair(12, 160, 'b')]);
  await expect(layers('menu.psd').set({ Twin: 'x' })).rejects.toThrow('“Twin” is 2 layers. Write which: “Twin 1”, “Twin 2”.');
  await expect(layers('menu.psd').set({ Pair: null })).rejects.toThrow('“Pair/In 1”, “Pair/In 2”');
  await layers('menu.psd').set({ 'Twin 2': 'x', Title: 'Rice' });
  expect(told(folder.results[0]!.bytes).filter((one) => /^(?:twin|title)/iu.test(one))).toEqual(['title low', 'Twin two', 'Twin x', 'Title Rice']);
});

it('makes a file for each row of a list, a set for each, and leaves out and names the row that cannot be made', async () => {
  const { folder, given, layers } = box(), rows: ListRow[] = [{ sku: 'A1', name: 'Tomato', price: '$4', second: '$7' }, { sku: 'A2', name: 'Tomato '.repeat(30), price: '$5' }, { sku: 'A3', name: 'Rice', price: '' }];
  const made = await layers('menu.psd').each(rows, (row) => ({ Title: row['name']!, 'Price 1': row['price']!, 'Price 2': row['second']!, Badge: row['sku'] === 'A3' ? true : null })).save('{sku}.psd', '{sku}.jpg');
  expect([made.ok, made.names, made.wrong.map((one) => one.slice(0, 12))]).toEqual([false, ['A1.psd', 'A1.jpg', 'A3.psd', 'A3.jpg'], ['A2 (“Title”:']]);
  expect(told(folder.results[0]!.bytes)).toEqual(['Badge hidden', 'Price 2 $7', 'Price 1 $4', 'Title Tomato', 'Photo', 'Paper']);
  // An empty cell hides the words, a row without a cell for a layer says nothing of it, and a hidden layer that one row shows stays hidden in the others.
  expect(told(folder.results[2]!.bytes)).toEqual(['Badge', 'Price 2 $4', 'Price 1 hidden $9', 'Title Rice', 'Photo', 'Paper']);
  expect(lostIn(splitPsd(given), folder.results[0]!.bytes, new Set([2, 3, 4]))).toEqual([]);
});

it('without a function each column finds its layer as in variants: pictures alone, and the line says what went where and which column found no layer', async () => {
  const { folder, layers } = box(), made = await layers('menu.psd').each([{ title: 'Rice', photo: 'soup.jpg', sku: 'B1', extra: 'soup.jpg' }, { title: 'Bread', photo: 'soup.jpg', sku: 'B2', extra: 'soup.jpg' }]).save('out/{sku}.jpg');
  expect([made.ok, made.names, folder.results.map(({ kind }) => kind)]).toEqual([true, ['out/B1.jpg', 'out/B2.jpg'], ['picture', 'picture']]);
  expect(['“Title”', '“title”', '“extra”'].filter((word) => !made.said.includes(word))).toEqual([]);
});

it('names the files of a row by a column in braces or by a function of the row, and without a name by the column that tells the rows apart, in a folder of their own', async () => {
  const rows = [{ sku: 'A1', name: 'Rice' }, { sku: 'A2', name: 'Bread' }], values = (row: ListRow) => ({ Title: row['name']! }), each = () => box().layers('menu.psd').each(rows, values);
  expect([(await each()).names, (await each().save((row, number) => `cards/${number.toString()}-${row['sku']!}.png`)).names]).toEqual([['menu/A1.jpg', 'menu/A2.jpg'], ['cards/1-A1.png', 'cards/2-A2.png']]);
  await expect(each().save('card.jpg')).rejects.toThrow('a column in braces');
  await expect(each().save('{sku}.psd', 'web/{sku}.jpg')).rejects.toThrow('share their folder');
  await expect(each().save('{code}.jpg')).rejects.toThrow('no column “code”');
});

it('reads its list by name where the kit hands it the reading', async () => {
  const { folder, names } = box(), own = names as unknown as Pick<LayerSetTools, 'openFile' | 'readPicture' | 'savePicture'>;
  const tools: LayerSetTools = {
    names: folder.names, openFile: own.openFile, readPicture: own.readPicture, savePicture: own.savePicture, readText: () => Promise.resolve('sku,Title\nC1,Rice\nC2,Bread\n'), print: () => undefined, say: () => undefined, begin: (work) => work, savedAs: () => null,
    lines: { take: () => undefined, pictureOf: () => null, savedAs: () => null, lineOf: () => { throw new Error('no line here'); } }, saved: { last: () => folder.results.at(-1)!, drop: () => { folder.results.pop(); } },
  };
  expect((await new LayerSet(tools, 'menu.psd').each('rows.csv', (row) => ({ Title: row['Title']! })).save('{sku}.jpg')).names).toEqual(['C1.jpg', 'C2.jpg']);
  // A row with a comma too many is left out and named.
  const odd = await new LayerSet({ ...tools, readText: () => Promise.resolve('sku,Title\nC3,Rice\nC4,Bread, warm\n') }, 'menu.psd').each('rows.csv', (row) => ({ Title: row['Title']! })).save('{sku}.jpg');
  expect([odd.names, odd.wrong]).toEqual([['C3.jpg'], [expect.stringMatching(/^C4 \(its line has 3 cells/u)]]);
});

it('puts each row into the folder that its own cell or its own name says, and leaves out a row whose name says nothing or another kind of file', async () => {
  const rows = [{ sku: 'A1', kind: 'Cups/Mugs' }, { sku: 'A1', kind: 'Pans' }, { sku: 'A2', kind: '../..' }], each = (list: readonly ListRow[] = rows) => box().layers('menu.psd').each(list, () => ({ Title: 'Rice' }));
  expect((await each().save('out/{kind}/{sku}.jpg')).names).toEqual(['out/Cups-Mugs/A1.jpg', 'out/Pans/A1.jpg', 'out/A2.jpg']);
  const made = await each([{ sku: 'none' }, { sku: 'A1', kind: 'Cups' }, { sku: 'A2', kind: 'Pans' }, { sku: 'A3', kind: 'x.psd' }]).save((row) => (row['sku'] === 'A3' ? row['kind']! : `${row['kind']!}/${row['sku']!}.jpg`));
  expect([made.names, made.wrong.map((one) => one.slice(0, 7))]).toEqual([['Cups/A1.jpg', 'Pans/A2.jpg'], ['row 1 (', 'row 4 (']]);
  await expect(each().save('{shop}/{sku}.jpg')).rejects.toThrow('no column “shop”');
});

it('says which layer a row gives nothing for and which cell is empty, and refuses in words what is no row and no value', async () => {
  const { layers } = box(), rows = [{ name: 'Rice', price: '$4' }, { price: ' ' }], { said } = await layers('menu.psd').each(rows as readonly ListRow[], (row) => ({ Title: row['name']!, 'Price 1': row['price']!, Photo: row['Photo']! }));
  expect(['“Title” stays as in the pattern where its row gives nothing for it: 02.', '“Price 1” is left out where its cell is empty: 02.', 'no row gives anything for “Photo”'].filter((one) => !said.includes(one))).toEqual([]);
  await expect(layers('menu.psd').each([null as unknown as ListRow])).rejects.toThrow('Row 1 of the list is null');
  for (const [name, takes] of [['Title', 'it takes words'], ['Photo', 'it takes the name of a picture']] as const) await expect(layers('menu.psd').set({ [name]: { file: 'soup.jpg' } as never })).rejects.toThrow(takes);
});

it('holds a file, or every file of a list, against a brand with a logo, and one that names no fonts finds no fault in them', async () => {
  const { layers } = box(), brand = { colors: ['#ffffff'], fonts: [], logo: 'logo.png' }, one = await layers('menu.psd').check(brand), many = await layers('menu.psd').each([{ t: 'Rice' }, { t: 'Bread' }], (row) => ({ Title: row['t']! })).check(brand);
  expect([one.ok, one.wrong.some((say) => say.includes('given fonts')), one.said.includes('logo is in it was not checked')]).toEqual([false, false, true]);
  expect([many.ok, many.names.length, many.wrong.filter((say) => say.startsWith('In all of them: “Title” has the color #000000')).length]).toEqual([false, 2, 1]);
  for (const how of [null, { smallest: 'x' }, { fonts: 3 }]) expect(() => layers('menu.psd').check(how as never)).toThrow('Like layers(');
});

const same = (whole: Uint8Array): Uint8Array => whole;
describe('under front 4', () => {
  const ROWS = [{ sku: 'a1', name: 'Tomato', number: '7' }, { sku: 'b2', name: 'Leek', number: '9' }];
  const filesOf = ({ results }: KitFolder): string[] => results.flatMap((one) => ('name' in one ? [one.name] : [])).sort();
  const each = (own: ReturnType<typeof box>, rows: readonly ListRow[], name: string): PromiseLike<{ readonly ok: boolean; readonly wrong: readonly string[] }> => own.layers('menu.psd').each(rows, (row) => ({ Title: row.name! })).save(name);

  it('{number} in the name of a file is the column of the list, and without one the count of the rows', async () => {
    const own = box([], same, 4), counted = box([], same, 4), old = box();
    await each(own, ROWS, 'card-{number}.jpg');
    await each(counted, ROWS.map(({ name, sku }) => ({ name, sku })), 'card-{number}.jpg');
    await each(old, ROWS, 'card-{number}.jpg');
    expect(filesOf(own.folder)).toEqual(['card-7.jpg', 'card-9.jpg']);
    expect(filesOf(counted.folder)).toEqual(['card-01.jpg', 'card-02.jpg']);
    expect(filesOf(old.folder)).toEqual(['card-01.jpg', 'card-02.jpg']);
  });

  it('two rows with one name are refused with both of them, before the first file is made', async () => {
    const rows = [...ROWS, { sku: 'A1', name: 'Pea', number: '7' }], own = box([], same, 4), old = box();
    await expect(each(own, rows, '{sku}.jpg')).rejects.toThrow('Nothing was made: row 1 (a1, Tomato, 7) and row 3 (A1, Pea, 7) would both be “A1”.');
    await expect(each(own, rows, 'cards/{number}.psd')).rejects.toThrow('row 1 (a1, Tomato, 7) and row 3 (A1, Pea, 7) would both be “cards/7”');
    expect(own.folder.results).toEqual([]);
    await expect(own.layers('menu.psd').each(rows, (row) => ({ Title: row.name! })).save((row, n) => `${row.sku!}-${n.toString()}.jpg`)).resolves.toMatchObject({ ok: true });
    await each(old, rows, '{sku}.jpg');
    expect(filesOf(old.folder)).toEqual(['A1-2.jpg', 'a1.jpg', 'b2.jpg']);
  });

  it('a layer that no row fills makes it not ok and is said; one that some rows fill is fine', async () => {
    const own = box([], same, 4), made = (price: (row: ListRow) => string | undefined, one = own): PromiseLike<{ readonly ok: boolean; readonly wrong: readonly string[]; readonly said: string }> => one.layers('menu.psd').each(ROWS, (row) => ({ Title: row.name!, 'Price 1': price(row) as string }));
    const none = await made((row) => row.price), empty = await made(() => '', box([], same, 4)), some = await made((row) => (row.sku === 'a1' ? '$5' : undefined), box([], same, 4)), old = await made((row) => row.price, box());
    expect([none.ok, none.wrong]).toEqual([false, ['No row gives anything for “Price 1”: every file shows there what the pattern has. Look at the name of its column. The list has: “sku”, “name”, “number”.']]);
    expect(none.said).toContain(none.wrong[0]!);
    expect([empty.ok, empty.wrong[0]!.startsWith('No row gives anything for “Price 1”: it is left out in every file.')]).toEqual([false, true]);
    expect([some.ok, some.wrong, old.ok]).toEqual([true, [], true]);
    // Hidden on purpose is no gap.
    await expect(box([], same, 4).layers('menu.psd').each(ROWS, (row) => ({ Title: row.name!, Badge: null }))).resolves.toMatchObject({ ok: true });
  });

  it('a name in braces without a list is refused with what to write', async () => {
    const own = box([], same, 4);
    await expect(own.layers('menu.psd').set({ Title: 'Leek' }).save('{sku}.psd')).rejects.toThrow("this line has no list. With one: layers('menu.psd').each('list.csv', (row) => ({Title: row.name})).save('{sku}.psd'). One file has its name written out: .save('menu-red.psd', 'menu-red.jpg').");
    expect(own.folder.results).toEqual([]);
  });

  it('empty words take their button along, and that is said', async () => {
    const button = [block('Button', 7, 100, 160, 60, 24, '#1b4332'), word('Order', 8, 110, 168, 'Order')], own = box(button, same, 4), old = box(button), made = await own.layers('menu.psd').set({ Order: '' }), before = await old.layers('menu.psd').set({ Order: '' });
    expect(told(own.folder.results[0]!.bytes as Uint8Array)).toEqual(expect.arrayContaining(['Order hidden Order', 'Button hidden']));
    expect(made.said).toContain('“Button” is hidden, too: it held only what is gone.');
    expect(before.said).not.toContain('Button');
    // Named by the program itself it is no surprise.
    expect((await box(button, same, 4).layers('menu.psd').set({ Order: '', Button: null })).said).not.toContain('hidden, too');
  });
});
