import { expect, it } from 'vitest';
import { writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';

import { makeCommands, type Unfinished } from './commands';
import { joinPsd, splitPsd } from './container';
import type { KitFolder } from './folder';
import type { Doc, Layer } from './kit';
import { colorText, fill, type Picture } from './pictures';

const block = (width: number, height: number, color: string) => { const { data } = fill(width, height, color); return { width, height, data }; };
const layer = (name: string, id: number, left: number, color: string, more: Partial<PsdLayer> = {}): PsdLayer => ({ name, id, left, top: 0, imageData: block(20, 20, color), ...more });

/** Adobe RGB as three straight gammas; only what a reader needs of it. */
function adobeRgb(): Uint8Array {
  const xyz = [[0.60974, 0.31111, 0.01947], [0.20528, 0.62567, 0.06087], [0.14919, 0.06322, 0.74457]], tags = ['rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC'], out = new Uint8Array(132 + 6 * 12 + 6 * 20), view = new DataView(out.buffer), write = (at: number, text: string): void => { out.set([...text].map((one) => one.charCodeAt(0)), at); };
  write(16, 'RGB XYZ '); write(36, 'acsp'); view.setUint32(128, 6);
  tags.forEach((tag, n) => {
    const at = 204 + n * 20;
    write(132 + n * 12, tag); view.setUint32(136 + n * 12, at); view.setUint32(140 + n * 12, n < 3 ? 20 : 14);
    if (n < 3) { write(at, 'XYZ '); xyz[n]!.forEach((value, index) => { view.setInt32(at + 8 + index * 4, Math.round(value * 65536)); }); } else { write(at, 'curv'); view.setUint32(at + 8, 1); view.setUint16(at + 12, 563); }
  });
  return out;
}

interface Commands { openFile(name: string): Promise<Doc>; readText(name: string): Promise<string>; savePicture(picture: Picture, name: string): unknown }
async function opened(children: PsdLayer[], { dpi, letters = () => null, profile, ...more }: { dpi?: number; letters?: KitFolder['letters']; lacking?: KitFolder['lacking']; makeRoom?: () => Promise<void>; profile?: Uint8Array } = {}): Promise<{ doc: Doc; folder: KitFolder; names: Commands; save: (picture: Picture, name: string) => unknown; unfinished: Unfinished }> {
  const parts = splitPsd(writePsdUint8Array({ width: 100, height: 20, children, imageData: block(100, 20, '#ffffff'), ...(dpi ? { imageResources: { resolutionInfo: { horizontalResolution: dpi, horizontalResolutionUnit: 'PPI', widthUnit: 'Inches', verticalResolution: dpi, verticalResolutionUnit: 'PPI', heightUnit: 'Inches' } } } : {}) }, { noBackground: true }));
  if (profile) parts.resources = [...parts.resources, { ...parts.resources[0]!, id: 1039, data: profile }];
  const bytes = joinPsd(parts), folder: KitFolder = { names: ['a.psd'], open: null, results: [], print: () => undefined, letters, read: () => Promise.resolve(new Uint8Array(bytes)), readLayer: () => Promise.reject(new Error('no')), ...more };
  const { names: all, unfinished } = makeCommands(folder), names = all as unknown as Commands;
  return { doc: await names.openFile('a.psd'), folder, names, save: names.savePicture, unfinished };
}
const at = ({ data, width }: Picture, x: number, y = 9): string => colorText([...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)]);

it('leaves clipped photos on their frame, whatever is copied or put beside them, and takes them along with it', async () => {
  const set = (): PsdLayer[] => [layer('Badge', 1, 80, '#ff0000'), layer('Frame', 2, 0, '#0000ff'), layer('Photo', 3, 0, '#00aa00', { clipping: true })];
  const copied = (await opened(set())).doc;
  copied.one('Frame').copy().move({ left: 40 });
  expect([at(copied.draw(), 5), at(copied.draw(), 45)]).toEqual(['#00aa00', '#0000ff']);
  const above = (await opened(set())).doc, below = (await opened(set())).doc, top = (await opened(set())).doc;
  above.one('Badge').move({ left: 10 }).put('above', above.one('Frame'));
  expect([at(above.draw(), 5), at(above.draw(), 15), above.layers.map(({ name }) => name)]).toEqual(['#00aa00', '#ff0000', ['Badge', 'Photo', 'Frame']]);
  below.one('Badge').put('below', below.one('Photo'));
  expect(below.layers.map(({ name }) => name)).toEqual(['Photo', 'Frame', 'Badge']);
  top.one('Frame').put('bottom');
  expect(top.layers.map(({ name }) => name)).toEqual(['Badge', 'Photo', 'Frame']);
  expect(() => top.one('Frame').put('above', top.one('Photo'))).toThrow('clipped');
  top.group([top.one('Frame'), top.one('Photo')], 'Both');
  expect([top.one('Both').layers.map(({ name }) => name), at(top.draw(), 5)]).toEqual([['Photo', 'Frame'], '#00aa00']);
});

/** Each letter a block of its own: the font of a Mac without one. */
const blocks: KitFolder['letters'] = (text, { color, size }) => {
  if (text.includes('?')) return null;
  const rgb = [1, 3, 5].map((from) => Number.parseInt(color.slice(from, from + 2), 16)), width = [...text].length * 6 + size * 2, data = new Uint8ClampedArray(width * 40 * 4);
  [...text].forEach((letter, n) => { for (let y = 0; y < 8; y += 1) for (let x = 0; x < 4; x += 1) if (letter !== ' ') data.set([...rgb, 255], ((Math.round(size * 1.25) - 8 + y) * width + size + n * 6 + x) * 4); });
  return { width, height: 40, left: 0, top: 0, data };
};
const word = (text: string, color: string): PsdLayer => {
  const picture = blocks(text, { size: 12, color, font: 'Block', bold: false })!, own = new Uint8ClampedArray(text.length * 6 * 8 * 4);
  for (let y = 0; y < 8; y += 1) own.set(picture.data.subarray(((7 + y) * picture.width + 12) * 4, ((7 + y) * picture.width + 12 + text.length * 6) * 4), y * text.length * 24);
  return { name: 'Word', id: 5, left: 2, top: 4, imageData: { width: text.length * 6, height: 8, data: own }, text: { text, transform: [1, 0, 0, 1, 2, 12], style: { font: { name: 'Block' }, fontSize: 12, fillColor: { r: 0, g: 0, b: 0 } } } };
};
it('breaks the words of a text box at its width, which a PSD gives as left, top, right, bottom', async () => {
  const sale = word('SALE', '#000000'), boxed = { ...sale, text: { ...sale.text!, transform: [1, 0, 0, 1, 2, 2], shapeType: 'box' as const, boxBounds: [0, 0, 60, 16] } };
  const one = (await opened([boxed], { letters: blocks })).doc.one('Word').setText('ONE TWO');
  expect([one.whyOld, one.height]).toEqual([null, 8]);
});
it('goes on after words that could not be drawn, and is right again when the old ones come back', async () => {
  const { doc } = await opened([word('SALE', '#000000')], { letters: blocks }), one = doc.one('Word');
  expect(one.setText('NOW?').whyOld).not.toBeNull();
  expect(() => doc.draw()).toThrow();
  expect(one.setText('NOW').whyOld).toBeNull();
  one.setText('NOW?');
  expect(one.copy().setText('SALE').whyOld).toBeNull();
  expect(one.setText('NOW').whyOld).toBeNull();
});

it('colors a button and leaves its border, and speaks of the color and not of words where it cannot', async () => {
  const vector: Partial<PsdLayer> = { vectorFill: { type: 'color', color: { r: 0, g: 0, b: 255 } } }, two = block(20, 20, '#0000ff'), three = block(20, 20, '#0000ff');
  for (let n = 0; n < 40; n += 1) { two.data.set([255, 255, 255, 255], n * 4); three.data.set(n < 20 ? [255, 255, 255, 255] : [255, 0, 0, 255], n * 4); }
  const { doc } = await opened([{ ...layer('Two', 1, 0, '#0000ff', vector), imageData: two }, { ...layer('Three', 2, 40, '#0000ff', vector), imageData: three }]);
  const colored = doc.one('Two').setColor('#00ff00').picture();
  expect([at(colored, 5), at(colored, 5, 0)]).toEqual(['#00ff00', '#ffffff']);
  doc.one('Three').setColor('#00ff00');
  const { notes } = doc.saveCopy('b.psd');
  expect(notes.join(' ')).toContain('new color');
  expect(notes.join(' ')).not.toContain('words');
});

it('gives pictures of an Adobe RGB file in sRGB, takes them back as they were, and tells how large they are on paper', async () => {
  const { doc, folder, save } = await opened([layer('Thing', 1, 0, '#b43c3c')], { profile: adobeRgb(), dpi: 300 });
  const seen = at(doc.draw(), 5);
  // Adobe RGB 180, 60, 60 is a stronger red in sRGB.
  expect(Number.parseInt(seen.slice(1, 3), 16)).toBeGreaterThan(200);
  const thing = doc.one('Thing'), back = doc.add(thing.picture(), { name: 'Again', left: 40, top: 0 });
  expect(at(doc.draw(), 45)).toBe(seen);
  expect(at(back.picture(), 5)).toBe(seen);
  save(doc.draw(), 'b.jpg');
  expect(folder.results.at(-1)).toMatchObject({ dpi: 300 });
});

const tree = (layers: readonly Layer[]): string => layers.map(({ layers: own, name }) => (own.length ? `${name}[${tree(own)}]` : name)).join(' ');
it('puts no frame into what is clipped to it, and groups what is clipped once and with its frame', async () => {
  const inSet = (): PsdLayer[] => [layer('Badge', 1, 80, '#ff0000'), layer('Frame', 2, 0, '#0000ff'), { name: 'Set', id: 3, opened: true, clipping: true, children: [layer('Photo', 4, 0, '#00aa00')] }];
  const { doc } = await opened(inSet()), before = tree(doc.layers);
  expect(() => doc.one('Frame').put('inside', doc.one('Set'))).toThrow('“Set” is clipped to “Frame”');
  expect(() => doc.one('Frame').put('above', doc.one('Photo'))).toThrow('“Set” is clipped to “Frame”');
  expect(tree(doc.layers)).toBe(before);
  doc.group([doc.one('Frame'), doc.one('Photo')], 'All');
  expect([tree(doc.layers), at(doc.draw(), 5)]).toEqual(['All[Set[Photo] Frame] Badge', '#00aa00']);
  const two = (await opened([layer('Frame', 1, 0, '#0000ff'), layer('One', 2, 0, '#00aa00', { clipping: true }), layer('Two', 3, 0, '#ffff00', { clipping: true })])).doc;
  expect(() => two.group([two.one('One')], 'Alone')).toThrow('Take “Frame” into the list');
  two.group([two.one('Frame'), two.one('One')], 'All');
  expect(tree(two.layers)).toBe('All[Two One Frame]');
  const lowest = (await opened([layer('Photo', 1, 0, '#00aa00', { clipping: true }), layer('Badge', 2, 80, '#ff0000')])).doc;
  expect(() => lowest.one('Badge').put('bottom')).toThrow('clipped to nothing');
  expect(at(lowest.draw(), 5)).toBe('#00aa00');
});

it('knows what a program forgot to wait for, and what failed there; and whoever waits for a result lets it out', async () => {
  let left = 0;
  const { doc, names, save, unfinished } = await opened([layer('Thing', 1, 0, '#b43c3c')], { makeRoom: () => { left += 1; return Promise.resolve(); } });
  void names.openFile('a.psd');
  expect(unfinished.atWork.size).toBe(1);
  await Promise.allSettled([...unfinished.atWork]);
  await expect(names.readText('none.csv')).rejects.toThrow('none.csv');
  expect([unfinished.atWork.size, unfinished.mistake()]).toEqual([0, undefined]);
  void names.readText('lost.csv');
  await Promise.allSettled([...unfinished.atWork]);
  expect(String(unfinished.mistake()?.error)).toContain('lost.csv');
  save(doc.draw(), 'one.png');
  expect(left).toBe(0);
  await save(doc.draw(), 'two.png');
  expect([await doc.saveCopy('b.psd'), left]).toEqual([{ notes: [] }, 2]);
});

it('begins with the first picture of a button for each color, and takes an even gray area for no soft edge', async () => {
  const vector = (r: number, g: number, b: number): Partial<PsdLayer> => ({ vectorFill: { type: 'color', color: { r, g, b } } }), button = block(20, 20, '#0000ff'), area = block(20, 20, '#ffffff');
  for (let n = 0; n < 40; n += 1) { button.data.set([255, 255, 255, 255], n * 4); area.data.set([0, 0, 0, 255], n * 4); }
  for (let y = 8; y < 14; y += 1) for (let x = 8; x < 14; x += 1) area.data.set([128, 128, 128, 255], (y * 20 + x) * 4);
  const { doc } = await opened([{ ...layer('Button', 1, 0, '#0000ff', vector(0, 0, 255)), imageData: button }, { ...layer('Area', 2, 40, '#ffffff', vector(255, 255, 255)), imageData: area }]), one = doc.one('Button');
  one.setColor('#ffffff').move({ byX: 3 }).setColor('#00ff00');
  expect([at(one.picture(), 5), at(one.picture(), 5, 0), one.left, one.whyOld]).toEqual(['#00ff00', '#ffffff', 3, null]);
  const gray = doc.one('Area');
  expect(gray.setColor('#ff0000').whyOld).toContain('several colors');
  expect(gray.setColor('#ffffff').whyOld).toBeNull();
});

it('marks words as old only while their picture shows others, also in a copy and a file opened again, and tells of borrowed letters', async () => {
  const { doc, names } = await opened([word('SALE', '#000000')], { letters: (text, how) => (/[?S]/u.test(text) ? null : blocks(text, how)), lacking: (text) => text.replaceAll(/[A-Z]/gu, '') }), one = doc.one('Word');
  one.setText('NEW').setColor('#ff0000');
  expect([one.whyOld === null, at(one.picture(), 1, 1)]).toEqual([false, '#ff0000']);
  const { notes } = doc.saveCopy('b.psd'), again = await names.openFile('b.psd');
  expect(again.one('Word').whyOld).toBe(one.whyOld);
  expect(again.saveCopy('c.psd').notes[0]).toBe(notes[0]);
  expect(one.setText('SALE').whyOld).toBeNull();
  expect(one.setColor('#000000', { on: 'SALE' }).whyOld).toBeNull();
  expect([at(one.picture(), 1, 1), one.setColor('#00ff00', { on: 'SA' }).whyOld === null]).toEqual(['#000000', false]);
  const drawn = (await opened([word('NOW', '#000000')], { letters: blocks, lacking: (text) => text.replaceAll(/[A-Z]/gu, '') })).doc, now = drawn.one('Word');
  now.setText('日本');
  expect(drawn.again().saveCopy('b.psd').notes).toEqual([expect.stringContaining('has no letters for “日本”')]);
  now.setText('WON').setColor('#ff0000', { on: 'W' });
  expect([drawn.noted, now.setColor('#00aa00', { from: 'all' }).whyOld, at(now.picture(), 1, 1), at(now.picture(), 13, 1)]).toEqual([[], null, '#00aa00', '#00aa00']);
  expect(now.setText('GO 🎉').whyOld).toContain('🎉');
});

it('copies a layer into a file of another color profile in the color it shows', async () => {
  const adobe = (await opened([layer('Thing', 1, 0, '#b43c3c', { effects: { solidFill: [{ enabled: true, present: true, opacity: 1, blendMode: 'normal', color: { r: 180, g: 60, b: 60 } }] } })], { profile: adobeRgb() })).doc, plain = (await opened([layer('Ground', 1, 0, '#ffffff')])).doc;
  const seen = at(adobe.draw(), 5), copy = adobe.one('Thing').copy(plain);
  expect([at(plain.draw(), 5), at(copy.picture(), 5)]).toEqual([seen, seen]);
});

it('draws changed text with the nearest installed font when its own font is missing, names the stand-in, and keeps the original font in live text', async () => {
  const stored = word('SALE', '#000000');
  const missingFontLayer: PsdLayer = {
    ...stored,
    text: { ...stored.text!, style: { ...stored.text!.style!, font: { name: 'MissingWinSans' } } },
  };
  const { doc } = await opened([missingFontLayer], {
    letters: (text, how) => (how.font === 'Helvetica' ? blocks(text, how) : null),
  });
  const one = doc.one('Word').setText('NEW');
  expect(one.whyOld).toBeNull();
  expect(one.text).toBe('NEW');
  expect(one.fonts).toEqual(['MissingWinSans']);
  expect(doc.noted.some((n) => n.includes('MissingWinSans') && n.includes('Helvetica'))).toBe(true);
  const { notes } = doc.saveCopy('fallback.psd');
  expect(notes.some((n) => n.includes('Helvetica'))).toBe(true);
  expect(notes.some((n) => n.includes('until Photoshop'))).toBe(false);
});
