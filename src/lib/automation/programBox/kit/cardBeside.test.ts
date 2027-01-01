import { expect, it } from 'vitest';

import { HiddenNotes } from '@/lib/automation/programBox/hiddenNotes';

import { makeCommands } from './commands';
import { joinPsd, splitPsd } from './container';
import type { KitFolder } from './folder';
import { Doc, type Layer } from './kit';
import type { LayerSet } from './layerSet';
import { isMadeHere } from './madeHere';
import { fill, type Picture } from './pictures';

const GROUND = '#efe9df';
/** Blocks for letters, as wide and as high as real ones. */
const letters: KitFolder['letters'] = (text, { color, size }) => {
  const rgb = [1, 3, 5].map((from) => Number.parseInt(color.slice(from, from + 2), 16)), step = size * 0.5, width = Math.ceil([...text].length * step + size * 2), height = Math.ceil(size * 3), data = new Uint8ClampedArray(width * height * 4);
  [...text].forEach((letter, n) => { if (letter !== ' ') for (let y = 0; y < size * 0.7; y += 1) for (let x = 0; x < step * 0.8; x += 1) data.set([...rgb, 255], ((Math.round(size * 0.55) + y) * width + Math.round(size + n * step) + x) * 4); });
  return { width, height, left: 0, top: 0, data };
};
/** A photo of a run: one thing on the color of the card, standing low in it. */
const photo = (wide: number, high: number): Picture => { const made = fill(240, 300, GROUND); for (let y = 258 - high; y < 258; y += 1) for (let x = 120 - wide / 2; x < 120 + wide / 2; x += 1) made.data.set([40, 70 + (x % 20), 160, 255], (y * 240 + x) * 4); return made; };
const PHOTOS: Readonly<Record<string, Picture>> = { 'mug.jpg': photo(168, 130), 'vase.jpg': photo(50, 210), 'tray.jpg': photo(168, 40) };
interface Names { newFile(size: object): Doc; fill: typeof fill; words(text: string, how: object): Picture; resize(one: Picture, how: object): Picture; openFile(name: string): Promise<Doc>; layers(name: string): LayerSet }
function box(files: Readonly<Record<string, Uint8Array>> = {}): { readonly names: Names; readonly folder: KitFolder } {
  const folder: KitFolder = { names: [...Object.keys(files), ...Object.keys(PHOTOS)], open: null, results: [], print: () => undefined, letters, read: (name) => Promise.resolve(files[name] ? new Uint8Array(files[name]) : { ...PHOTOS[name]!, data: PHOTOS[name]!.data.slice() }), readLayer: () => Promise.reject(new Error('none')) };
  return { folder, names: makeCommands(folder).names as unknown as Names };
}
const saved = ({ results }: KitFolder, name: string): Doc => new Doc(splitPsd(new Uint8Array(results.find((one) => 'name' in one && one.name === name)!.bytes as Uint8Array)), name, { letters } as KitFolder);
/** The card of the catalog skill, smaller, as a program makes it from nothing. */
function card(): Uint8Array {
  const { folder, names: { fill: plain, newFile, resize, words } } = box(), doc = newFile({ width: 216, height: 270 }), thing = resize(PHOTOS['mug.jpg']!, { width: 152, height: 152, fit: 'inside' });
  doc.add(plain(216, 270, GROUND), { name: 'Ground' });
  doc.add(thing, { name: 'Photo', left: Math.round((216 - thing.width) / 2), top: 188 - thing.height });
  doc.add(words('Mug', { size: 16, color: '#222222' }), { name: 'Title', left: 18, top: 206 });
  doc.add(words('$24', { size: 12, color: '#222222' }), { name: 'Price', left: 18, top: 232 });
  doc.saveCopy('card.psd');
  return new Uint8Array(folder.results[0]!.bytes as Uint8Array);
}
/** As the box gets it: what nobody here knows in it is blanked. */
function blanked(bytes: Uint8Array): { readonly bytes: Uint8Array; readonly hidden: boolean } {
  const parts = splitPsd(bytes), more = joinPsd({ ...parts, resources: [...parts.resources, { sig: '8BIM', id: 4999, name: Uint8Array.of(0, 0), data: new TextEncoder().encode('somebody’s remark') }] });
  new HiddenNotes().hide('card.psd', more);
  return { bytes: more, hidden: !new TextDecoder('latin1').decode(more).includes('remark') };
}
/** The same, after a person moved its price by a pixel. */
async function byHand(): Promise<Uint8Array> {
  const { folder, names } = box({ 'card.psd': card() }), doc = await names.openFile('card.psd');
  doc.all().find(({ name }) => name === 'Price')!.move({ byX: 1 });
  doc.saveCopy('card.psd');
  return new Uint8Array(folder.results[0]!.bytes as Uint8Array);
}
type Places = Readonly<Record<string, Layer>>;
const ROWS = [{ Title: 'Mug', Price: '$24', Photo: 'mug.jpg' }, { Title: 'Tall vase for long flowers', Price: '149,00 €', Photo: 'vase.jpg' }, { Title: 'Tray', Price: '', Photo: 'tray.jpg' }];
async function laid(file: Uint8Array, size: string, rows = ROWS): Promise<Places[]> {
  const { folder, names } = box({ 'card.psd': file }), [width, height] = size.split('x').map(Number);
  await names.layers('card.psd').each(rows).sizes(size).save('a{number}.psd');
  return folder.results.flatMap((one) => ('name' in one ? [saved(folder, one.name!)] : [])).filter((doc) => doc.width === width && doc.height === height).map((doc) => Object.fromEntries(doc.all().map((layer) => [layer.name, layer])));
}
/** Of the pixels in a layer that are no ground of the card, in the pixels of the card. */
function thingIn(layer: Layer): { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number } {
  const { data, height, left, top, width } = layer.picture(), box = { left: width, top: height, right: 0, bottom: 0 };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4]! < 150) { box.left = Math.min(box.left, x); box.top = Math.min(box.top, y); box.right = Math.max(box.right, x + 1); box.bottom = Math.max(box.bottom, y + 1); }
  return { left: left + box.left, right: left + box.right, top: top + box.top, bottom: top + box.bottom };
}

it.each(['384x216', '324x216', '288x216', '412x216'])('in %s the product stands at one side, its words beside it in the middle of the height, and things keep their size to each other', async (size) => {
  const all = await laid(card(), size), [wide, high] = size.split('x').map(Number) as [number, number], things = all.map(({ Photo: photo }) => thingIn(photo!));
  expect(all).toHaveLength(3);
  for (const [n, { Price: price, Title: title }] of all.entries()) {
    const { bottom, left, right, top } = things[n]!, words = n === 2 ? [title!] : [title!, price!];
    expect(Math.abs((top + bottom) / 2 - high / 2)).toBeLessThanOrEqual(2);
    expect(Math.abs((Math.min(...words.map((one) => one.top)) + Math.max(...words.map((one) => one.bottom))) / 2 - high / 2)).toBeLessThanOrEqual(1);
    expect(words.every((one) => one.left > right + 4 && one.right < wide * 0.97)).toBe(true);
    expect([left > wide * 0.02, top > high * 0.04]).toEqual([true, true]);
    expect(price!.hidden).toBe(n === 2);
  }
  // Each as large as its margin lets it: a flat tray as wide as the mug, and the vase as high as its place.
  const [mug, vase, tray] = things.map(({ bottom, left, right, top }) => [right - left, bottom - top]) as [number[], number[], number[]];
  expect(Math.abs(mug[0]! - tray[0]!)).toBeLessThanOrEqual(2);
  expect(mug[0]! / Math.min(high, wide * 0.48)).toBeGreaterThan(0.74);
  expect(vase[1]! / high).toBeGreaterThan(0.6);
  expect(all[1]!.Title!.text).toContain('\n');
});

it('takes up to three lines before a long name makes all names small, and a price that can be read', async () => {
  const names = ['Mug', 'Navy canvas backpack with leather pulls', 'Weekend bag'], sized = async (rows: typeof ROWS): Promise<Places[]> => laid(card(), '384x216', rows), row = (Title: string): typeof ROWS[number] => ({ Title, Price: '$24', Photo: 'mug.jpg' });
  const [alone] = await sized([row('Mug')]), all = await sized(names.map(row));
  expect(all.map(({ Title: title }) => title!.text!.split('\n').length)).toEqual([1, 3, 1]);
  for (const { Price: price, Title: title } of all) {
    expect(title!.fontSize).toBeCloseTo(all[0]!.Title!.fontSize!, 1);
    expect(title!.fontSize! / alone!.Title!.fontSize!).toBeGreaterThan(0.85);
    expect(price!.fontSize! / title!.fontSize!).toBeGreaterThan(0.85);
    expect(price!.fontSize! * 0.7).toBeGreaterThan(216 * 0.035);
  }
});

/** Made wide already: its words at the left, its product at the right. */
function wideCard(title: string): Uint8Array {
  const { folder, names: { fill: plain, newFile, resize, words } } = box(), doc = newFile({ width: 320, height: 200 }), thing = resize(PHOTOS['mug.jpg']!, { width: 180, height: 180, fit: 'inside' });
  doc.add(plain(320, 200, GROUND), { name: 'Ground' });
  doc.add(thing, { name: 'Photo', left: 312 - thing.width, top: 10 });
  doc.add(words(title, { size: 17, color: '#222222' }), { name: 'Title', left: 18, top: 80 });
  doc.add(words('$24', { size: 12, color: '#222222' }), { name: 'Price', left: 18, top: 108 });
  doc.saveCopy('card.psd');
  return new Uint8Array(folder.results[0]!.bytes as Uint8Array);
}
it('makes a card that was wide already in every wide size, its sides kept and its own words off the product', async () => {
  for (const size of ['288x216', '412x216', '384x216']) {
    const all = await laid(wideCard('Speckled mug 12'), size, [{ Title: 'Mug', Price: '$24', Photo: 'mug.jpg' }]);
    expect(all, size).toHaveLength(1);
    expect(all[0]!.Title!.right, size).toBeLessThanOrEqual(thingIn(all[0]!.Photo!).left);
  }
});
it('sets one endless word smaller alone, and still makes its card', async () => {
  const mug = { Title: 'Mug', Price: '$24', Photo: 'mug.jpg' }, long = { ...mug, Title: 'Donaudampfschifffahrtsgesellschaftskapitänsvase' };
  const [alone] = await laid(card(), '384x216', [mug]), both = await laid(card(), '384x216', [mug, long]);
  expect(both).toHaveLength(2);
  expect(both[0]!.Title!.height / alone!.Title!.height).toBeGreaterThan(0.7);
  expect(both[1]!.Title!.right).toBeLessThanOrEqual(384);
});

it('lays a file out as before once a person moved something in it, and in an upright size always', async () => {
  const [ours] = await laid(card(), '384x216'), [theirs] = await laid(await byHand(), '384x216'), [upright] = await laid(card(), '216x384');
  expect([ours!.Title!.top > thingIn(ours!.Photo!).bottom, theirs!.Title!.top > thingIn(theirs!.Photo!).bottom, upright!.Title!.top > thingIn(upright!.Photo!).bottom]).toEqual([false, true, true]);
});

it('says of a file whether it was made from nothing here, and not of one that was changed', async () => {
  expect([isMadeHere(splitPsd(card())), isMadeHere(splitPsd(await byHand()))]).toEqual([true, false]);
  const { bytes, hidden } = blanked(card());
  expect([hidden, isMadeHere(splitPsd(bytes))]).toEqual([true, true]);
});
