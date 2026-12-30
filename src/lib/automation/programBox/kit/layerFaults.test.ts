import { expect, it } from 'vitest';
import { writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';

import { makeCommands } from './commands';
import { joinPsd, splitPsd } from './container';
import type { KitFolder } from './folder';
import type { Doc } from './kit';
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

async function opened(children: PsdLayer[], { dpi, letters = () => null, profile }: { dpi?: number; letters?: KitFolder['letters']; profile?: Uint8Array } = {}): Promise<{ doc: Doc; folder: KitFolder; save: (picture: Picture, name: string) => void }> {
  const parts = splitPsd(writePsdUint8Array({ width: 100, height: 20, children, imageData: block(100, 20, '#ffffff'), ...(dpi ? { imageResources: { resolutionInfo: { horizontalResolution: dpi, horizontalResolutionUnit: 'PPI', widthUnit: 'Inches', verticalResolution: dpi, verticalResolutionUnit: 'PPI', heightUnit: 'Inches' } } } : {}) }, { noBackground: true }));
  if (profile) parts.resources = [...parts.resources, { ...parts.resources[0]!, id: 1039, data: profile }];
  const bytes = joinPsd(parts), folder: KitFolder = { names: ['a.psd'], open: null, results: [], print: () => undefined, letters, read: () => Promise.resolve(new Uint8Array(bytes)), readLayer: () => Promise.reject(new Error('no')) };
  const names = makeCommands(folder).names as unknown as { openFile(name: string): Promise<Doc>; savePicture(picture: Picture, name: string): void };
  return { doc: await names.openFile('a.psd'), folder, save: names.savePicture };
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
