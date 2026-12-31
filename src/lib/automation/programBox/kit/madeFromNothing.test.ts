import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import type { Doc } from './kit';
import type { LayerSet } from './layerSet';
import { change, cut, fill, type Picture } from './pictures';
import { nameInFile, rememberWords } from './textLayer';

/** Six by eight for each letter, on the foot line. */
const letters: KitFolder['letters'] = (text, { color, size }) => {
  const width = text.length * 6 + size * 2, foot = Math.round(size * 1.25);
  return change(fill(width, size * 3, color), (r, g, b, _a, x, y) => [r, g, b, y >= foot - 8 && y < foot && x >= size && x < width - size && (x - size) % 6 < 4 && text[Math.floor((x - size) / 6)] !== ' ' ? 255 : 0]);
};
const words = (text: string): Picture => rememberWords(cut(letters(text, { size: 12, color: '#203040', font: 'Helvetica', bold: true })!), { text, size: 12, color: '#203040', font: 'Helvetica', bold: true });
function box(files: Readonly<Record<string, Picture | Uint8Array>> = {}) {
  const folder: KitFolder = { names: Object.keys(files), open: null, results: [], print: () => undefined, letters, readLayer: () => Promise.reject(new Error('none')), read: (name) => { const own = files[name]; return Promise.resolve(own === undefined ? null : own instanceof Uint8Array ? new Uint8Array(own) : own); } };
  return { folder, names: makeCommands(folder).names as unknown as { newFile(size: { width: number; height: number }): Doc; openFile(name: string): Promise<Doc>; shadow(thing: Picture): Picture; layers(name: string): LayerSet } };
}
const disc = (width: number, height: number, color: string): Picture => change(fill(width, height, color), (r, g, b, _a, x, y) => [r, g, b, Math.hypot((x + 0.5) / width - 0.5, (y + 0.5) / height - 0.5) < 0.5 ? 255 : 0]);
/** A thing on its shadow, a title under it, and a badge with a word in its middle. */
function design(): Uint8Array {
  const { folder, names } = box(), doc = names.newFile({ width: 300, height: 300 }), thing = { ...disc(80, 80, '#c04030'), left: 100, top: 90 }, badge = words('New');
  doc.add(fill(300, 300, '#f2eee6'), { name: 'Ground' });
  doc.add(names.shadow(thing), { name: 'Shadow' });
  doc.add(thing, { name: 'Photo' });
  doc.add(words('Mug'), { name: 'Title', left: 20, top: 220 });
  doc.add(disc(60, 60, '#e2604a'), { name: 'Plate', left: 230, top: 10 });
  doc.add(badge, { name: 'Badge', left: 260 - badge.width / 2, top: 36 });
  doc.saveCopy('card.psd');
  return new Uint8Array(folder.results[0]!.bytes);
}
const again = (bytes: Uint8Array): Promise<Doc> => box({ 'card.psd': bytes }).names.openFile('card.psd');

it('keeps words as words, with their font, size and color, in a file that was made from nothing', async () => {
  const doc = await again(design()), title = doc.one('Title');
  expect([title.kind, title.text, title.fonts, title.fontSize, title.color, title.left, title.top]).toEqual(['text', 'Mug', ['Helvetica-Bold'], 12, '#203040', 20, 220]);
  expect(doc.draw().data).toEqual(doc.stored()!.data);
  const painted = words('Mug');
  painted.data[0] = 9;
  // Painted on, it no longer looks as it says.
  expect(doc.add(painted, { name: 'Painted' }).kind).toBe('picture');
  expect(doc.add({ ...words('Mug'), left: 50, top: 60 }, { name: 'Moved' }).kind).toBe('text');
  expect([nameInFile('Times New Roman', true), nameInFile('Arial', false), nameInFile('Helvetica Neue', true), nameInFile('Futura', false), nameInFile('Marker Felt', true)]).toEqual(['TimesNewRomanPS-BoldMT', 'ArialMT', 'HelveticaNeue-Bold', 'Futura-Medium', 'MarkerFelt-Bold']);
});

it('gives another thing a shadow of its own, takes the shadow away with the thing, and keeps words in the middle of their plate', async () => {
  const files = { 'card.psd': design(), 'tall.png': disc(30, 90, '#3060a0') }, { folder, names } = box(files);
  await names.layers('card.psd').set({ Photo: 'tall.png', Title: 'Leek', Badge: 'Last' }).save('tall.psd');
  await names.layers('card.psd').set({ Photo: null }).save('none.psd');
  const [tall, none] = await Promise.all(folder.results.map(({ bytes }) => again(new Uint8Array(bytes)))) as [Doc, Doc], thing = tall.one('Photo'), own = box().names.shadow(thing.picture()), cast = tall.one('Shadow'), badge = tall.one('Badge'), plate = tall.one('Plate');
  expect([cast.left, cast.top, cast.width, cast.height]).toEqual([own.left, own.top, own.width, own.height]);
  expect([tall.one('Title').text, tall.one('Title').left]).toEqual(['Leek', 20]);
  expect(Math.abs((badge.left + badge.right) / 2 - (plate.left + plate.right) / 2)).toBeLessThanOrEqual(1);
  expect(none.all().map(({ name, shown }) => [name, shown])).toEqual([['Badge', true], ['Plate', true], ['Title', true], ['Photo', false], ['Shadow', false], ['Ground', true]]);
});

it('says that a list is too long for one program before it makes the first file', async () => {
  const { folder, names } = box({ 'card.psd': design() }), rows = Array.from({ length: 334 }, (_, n) => ({ sku: `P-${n.toString()}` }));
  await expect(names.layers('card.psd').each(rows, () => ({ Title: 'Leek' })).sizes('4:5', '16:9').save('{sku}.jpg')).rejects.toThrow('334 rows in 3 sizes would be 1002 files, and one program gives back 1000 at most. Make 333 rows at a time.');
  expect(folder.results).toEqual([]);
});

it('casts a shadow on the floor for another thing, and none for one that its photo cuts off at the bottom', async () => {
  const cone = (width: number, height: number): Picture => change(fill(width, height, '#c04030'), (r, g, b, _a, x, y) => [r, g, b, Math.abs(x - width / 2) < width / 8 + y / 4 ? 255 : 0]), { folder, names } = box(), doc = names.newFile({ width: 300, height: 300 }), thing = { ...cone(80, 80), left: 100, top: 220 };
  doc.add(fill(300, 300, '#f2eee6'), { name: 'Ground' }); doc.add(names.shadow(thing), { name: 'Shadow' }); doc.add(thing, { name: 'Photo' }); doc.saveCopy('card.psd');
  const made = box({ 'card.psd': new Uint8Array(folder.results[0]!.bytes) }), whole = cone(60, 90), cutBelow = (one: Picture): Picture => Object.assign({ ...one }, { cutOff: ['bottom'] });
  for (const [name, photo] of [['whole', whole], ['cut', cutBelow(whole)], ['box', cutBelow(fill(40, 80, '#3060a0'))]] as const) await made.names.layers('card.psd').set({ Photo: photo }).save(`${name}.psd`);
  const cast = await Promise.all(made.folder.results.map(async ({ bytes }) => (await again(new Uint8Array(bytes))).one('Shadow').picture().data.some((value, at) => at % 4 === 3 && value > 0)));
  expect(cast).toEqual([true, false, false]);
});

it('takes a number for the name of a new layer, and says in words what is none', () => {
  const doc = box().names.newFile({ width: 40, height: 40 }), one = doc.add(fill(4, 4, '#c04030'), { name: 7 as never }), other = doc.add(words('Mug'), { name: 8 as never });
  expect([one.name, other.name, other.kind, doc.group([one], 9 as never).name]).toEqual(['7', '8', 'text', '9']);
  expect(() => doc.add(fill(4, 4, '#c04030'), { name: null as never })).toThrow('The name of a layer is a text');
});
