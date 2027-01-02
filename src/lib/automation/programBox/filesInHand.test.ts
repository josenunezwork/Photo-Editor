import { expect, it } from 'vitest';

import type { Made } from './filesInHand';
import { sourceOf, sourcesOf } from './manyNames';

/** What the app saw: “10.jpg” is asked for, “> product-2.jpg” comes out, “= prices.csv” is a list. */
function saw(steps: string): Made[] {
  const made: Made[] = [];
  let read: string[] = [];
  for (const step of steps.split(', ')) {
    if (/^[>=] /u.test(step)) { made.push({ kind: step.startsWith('=') ? 'file' : 'picture', name: step.slice(2), read }); read = []; } else read.push(step);
  }
  return made;
}
const each = (names: string[], result: (name: string, at: number) => string, first = ''): string => `${first}${names.map((name, at) => `${name}, > ${result(name, at)}`).join(', ')}`;
const allFirst = (names: string[], result: (name: string, at: number) => string): string => `${names.join(', ')}, ${names.map((name, at) => `> ${result(name, at)}`).join(', ')}`;
const BY_NAME = ['1.jpg', '10.jpg', '11.jpg', '2.jpg', '3.jpg', '4.jpg'], WALK = ['sample-product-backpack.jpg', 'sample-product-bowl.jpg', 'sample-product-vase.jpg'], SHOP = ['mug.jpg', 'mug red.jpg', 'cup.jpg'];
const product = (_name: string, at: number): string => `product-${String(at + 1)}.jpg`, stem = (name: string): string => name.replace('.jpg', '');

it.each<[string, string, string[], (string | null)[]]>([
  ['numbered one by one, in the order of names', each(BY_NAME, product), BY_NAME, BY_NAME],
  ['numbered backwards', each([...BY_NAME].reverse(), product), BY_NAME, [...BY_NAME].reverse()],
  ['a red one made of the mug beside a red mug', 'mug.jpg, > mug red.png', SHOP, ['mug.jpg']],
  ['a name that tells of another photo', each(SHOP, (_name, at) => `${['cup', 'plate', 'bowl'][at]!}.png`), SHOP, [null, 'mug red.jpg', null]],
  ['all read first, then numbered', allFirst(BY_NAME, product), BY_NAME, [null, null, null, null, null, null]],
  ['all read first, numbered in the order of numbers', allFirst(['1.jpg', '2.jpg', '3.jpg'], product), ['1.jpg', '2.jpg', '3.jpg'], ['1.jpg', '2.jpg', '3.jpg']],
  ['all read first, named after them', allFirst(SHOP, name => `${stem(name)}-white.jpg`), SHOP, SHOP],
  ['all measured first, then one by one', `cup.jpg, mug.jpg, ${each(['cup.jpg', 'mug.jpg'], product)}`, SHOP, ['cup.jpg', 'mug.jpg']],
  ['two of each', '10.jpg, > a-1.jpg, > a-2.jpg, 2.jpg, > a-3.jpg, > a-4.jpg', BY_NAME, ['10.jpg', '10.jpg', '2.jpg', '2.jpg']],
  ['a sheet of them all at the end', `${each(['cup.jpg', 'mug.jpg'], product)}, > all.jpg`, SHOP, ['cup.jpg', 'mug.jpg', null]],
  ['a logo read once', each(['cup.jpg', 'mug.jpg'], name => `${stem(name)} logo.jpg`, 'logo.png, '), ['logo.png', ...SHOP], ['cup.jpg', 'mug.jpg']],
  ['a logo read once, other names', each(['cup.jpg', 'mug.jpg'], name => `${stem(name)}-marked.jpg`, 'logo.png, '), ['logo.png', ...SHOP], ['cup.jpg', 'mug.jpg']],
  ['a logo read again for each', 'cup.jpg, logo.png, > p1.jpg, mug.jpg, logo.png, > p2.jpg', ['logo.png', ...SHOP], ['cup.jpg', 'mug.jpg']],
  ['the next one read ahead', '1.jpg, 10.jpg, > product-1.jpg, 11.jpg, > product-2.jpg, 2.jpg, > product-3.jpg, > product-4.jpg', BY_NAME, [null, null, null, null]],
  ['a sheet at the end, behind a photo that needed nothing', 'cup.jpg, > cup-white.jpg, mug.jpg, > mug-white.jpg, pot.jpg, > all.jpg', ['cup.jpg', 'mug.jpg', 'pot.jpg'], ['cup.jpg', 'mug.jpg', null]],
  ['both on one', 'cup.jpg, > cup-small.jpg, mug.jpg, > both.jpg', SHOP, ['cup.jpg', null]],
  ['all sizes first, then two at a time', '10023.jpg, 10024.jpg, 10023.jpg, 10024.jpg, > 10023-white.jpg, > 10024-white.jpg', ['10023.jpg', '10024.jpg'], ['10023.jpg', '10024.jpg']],
  ['read ahead, and the last one skipped', '10023.jpg, 10024.jpg, > 10023-w.jpg, 10031.jpg, > 10024-w.jpg, 10040.jpg, > 10031-w.jpg', ['10023.jpg', '10024.jpg', '10031.jpg', '10040.jpg'], ['10023.jpg', '10024.jpg', '10031.jpg']],
  ['counted, with one skipped', '1.jpg, > product-1.jpg, 2.jpg, 3.jpg, > product-2.jpg', ['1.jpg', '2.jpg', '3.jpg'], ['1.jpg', null]],
  ['all read first, one skipped, then counted', '1.jpg, 2.jpg, 3.jpg, 4.jpg, > product-1.jpg, > product-2.jpg, > product-3.jpg', ['1.jpg', '2.jpg', '3.jpg', '4.jpg'], [null, null, null]],
  ['a logo read where it is needed', 'cup.jpg, logo.png, > cup-logo.jpg, mug.jpg, > mug-logo.jpg', ['logo.png', ...SHOP], ['cup.jpg', 'mug.jpg']],
  ['front and back in one', '1.jpg, 2.jpg, > pair-1.jpg, 3.jpg, 4.jpg, > pair-2.jpg', BY_NAME, [null, null]],
  ['called by the one word of its own, the last one too', each(WALK, (_name, at) => `${['backpack', 'bowl', 'vase'][at]!}-cream.jpg`), WALK, WALK],
  ['called so, all read first: it may be two grounds under both', allFirst(WALK, (_name, at) => `${['backpack', 'bowl', 'vase'][at]!}-cream.jpg`), WALK, [null, null, null]],
  ['both shirts on a red and on a blue banner', 'red-shirt.jpg, blue-shirt.jpg, > banner-red.jpg, > banner-blue.jpg', ['red-shirt.jpg', 'blue-shirt.jpg'], [null, null]],
  ['the set on two grounds', 'cream-jug.jpg, gray-bowl.jpg, oak-tray.jpg, > set-on-cream.jpg, > set-on-gray.jpg', ['cream-jug.jpg', 'gray-bowl.jpg', 'oak-tray.jpg'], [null, null]],
  ['posters in two shapes', 'hero-square.jpg, hero-wide.jpg, > poster-square.jpg, > poster-wide.jpg', ['hero-square.jpg', 'hero-wide.jpg'], [null, null]],
  ['sheets for two seasons', 'summer-mug.jpg, winter-vase.jpg, > summer.jpg, > winter.jpg', ['summer-mug.jpg', 'winter-vase.jpg'], [null, null]],
  ['a front and a back sheet', 'mug-front.jpg, vase-back.jpg, > front.jpg, > back.jpg', ['mug-front.jpg', 'vase-back.jpg'], [null, null]],
  ['a blue one beside one that is called blue', 'mug.jpg, mug-blue.jpg, sample-vase.jpg, > cup-blue.jpg, > vase.jpg', ['mug.jpg', 'mug-blue.jpg', 'sample-vase.jpg'], [null, null]],
  ['called so, with a sheet at the end that names the last one', `${each(WALK, (_name, at) => `${['backpack', 'bowl', 'vase'][at]!}-cream.jpg`)}, > all-with-vase.jpg`, WALK, [...WALK, null]],
  ['called so, with a sheet at the end', `${each(WALK, (_name, at) => `${['backpack', 'bowl', 'vase'][at]!}-cream.jpg`)}, > all-cream.jpg`, WALK, [...WALK, null]],
  ['called so, and the last one skipped for a sheet', 'sample-product-backpack.jpg, > backpack-cream.jpg, sample-product-bowl.jpg, > bowl-cream.jpg, sample-product-vase.jpg, > product-sheet.jpg', WALK, [...WALK.slice(0, 2), null]],
  ['a sheet that shares a word with the last photo by chance', 'cup.jpg, > p1.jpg, pot.jpg, > p2.jpg, summer table.jpg, > summer.jpg', ['cup.jpg', 'pot.jpg', 'summer table.jpg'], ['cup.jpg', 'pot.jpg', null]],
  ['called by the word of another one than the one in hand', 'sample-product-bowl.jpg, > bowl-cream.jpg, sample-product-vase.jpg, > backpack-cream.jpg', WALK, ['sample-product-bowl.jpg', null]],
  ['a list says nothing of who is in hand', 'cup.jpg, = sizes.csv, > p1.jpg, mug.jpg, > p2.jpg', SHOP, [null, 'cup.jpg', 'mug.jpg']],
])('lays each picture on the photo it was made of, or on none: %s', (_what, steps, given, from) => {
  const made = saw(steps), of = sourcesOf(made, given, { anyKind: true });
  expect(made.map(one => of(typeof one === 'string' ? one : one.name))).toEqual(from);
});

it('never says that a picture comes from a list, also where the list is the only other file', () => {
  const given = ['backpack.psd', 'colors.csv'], strict = sourcesOf(['variants/Navy.jpg', 'colors-sheet.jpg'], given), loose = sourcesOf(['variants/Navy.jpg'], given, { anyKind: true });
  expect([strict('variants/Navy.jpg'), strict('colors-sheet.jpg'), loose('variants/Navy.jpg'), strict('names.csv')]).toEqual([null, null, null, 'colors.csv']);
});

it('finds the photo of a result whose name spells its accents another way', () => {
  for (const name of ['Królik', 'Κούπα', 'バッグ', 'كُوب']) expect(sourceOf(`${name.normalize('NFC')}-web.jpg`, [`${name.normalize('NFD')}.jpg`, 'other.jpg'])).toBe(`${name.normalize('NFD')}.jpg`);
  expect(sourceOf('バス-web.jpg', ['パス.jpg', 'other.jpg'])).toBeNull();
});
