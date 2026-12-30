import { expect, it } from 'vitest';

import type { Made } from './filesInHand';
import { sourcesOf } from './manyNames';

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
const BY_NAME = ['1.jpg', '10.jpg', '11.jpg', '2.jpg', '3.jpg', '4.jpg'], SHOP = ['mug.jpg', 'mug red.jpg', 'cup.jpg'];
const product = (_name: string, at: number): string => `product-${String(at + 1)}.jpg`, stem = (name: string): string => name.replace('.jpg', '');

it.each<[string, string, string[], (string | null)[]]>([
  ['numbered one by one, in the order of names', each(BY_NAME, product), BY_NAME, BY_NAME],
  ['numbered backwards', each([...BY_NAME].reverse(), product), BY_NAME, [...BY_NAME].reverse()],
  ['a red one made of the mug beside a red mug', 'mug.jpg, > mug red.png', SHOP, ['mug.jpg']],
  ['a name that tells of another photo', each(SHOP, (_name, at) => `${['cup', 'plate', 'bowl'][at]!}.png`), SHOP, [null, 'mug red.jpg', 'cup.jpg']],
  ['all read first, then numbered', allFirst(BY_NAME, product), BY_NAME, ['1.jpg', null, null, null, null, null]],
  ['all read first, numbered in the order of numbers', allFirst(['1.jpg', '2.jpg', '3.jpg'], product), ['1.jpg', '2.jpg', '3.jpg'], ['1.jpg', '2.jpg', '3.jpg']],
  ['all read first, named after them', allFirst(SHOP, name => `${stem(name)}-white.jpg`), SHOP, SHOP],
  ['all measured first, then one by one', `cup.jpg, mug.jpg, ${each(['cup.jpg', 'mug.jpg'], product)}`, SHOP, ['cup.jpg', 'mug.jpg']],
  ['two of each', '10.jpg, > a-1.jpg, > a-2.jpg, 2.jpg, > a-3.jpg, > a-4.jpg', BY_NAME, ['10.jpg', '10.jpg', '2.jpg', '2.jpg']],
  ['a sheet of them all at the end', `${each(['cup.jpg', 'mug.jpg'], product)}, > all.jpg`, SHOP, ['cup.jpg', 'mug.jpg', null]],
  ['a logo read once', each(['cup.jpg', 'mug.jpg'], name => `${stem(name)} logo.jpg`, 'logo.png, '), ['logo.png', ...SHOP], ['cup.jpg', 'mug.jpg']],
  ['a logo read once, other names', each(['cup.jpg', 'mug.jpg'], name => `${stem(name)}-marked.jpg`, 'logo.png, '), ['logo.png', ...SHOP], ['cup.jpg', 'mug.jpg']],
  ['a logo read again for each', 'cup.jpg, logo.png, > p1.jpg, mug.jpg, logo.png, > p2.jpg', ['logo.png', ...SHOP], ['cup.jpg', 'mug.jpg']],
  ['the next one read ahead', '1.jpg, 10.jpg, > product-1.jpg, 11.jpg, > product-2.jpg, 2.jpg, > product-3.jpg, > product-4.jpg', BY_NAME, ['1.jpg', null, null, null]],
  ['front and back in one', '1.jpg, 2.jpg, > pair-1.jpg, 3.jpg, 4.jpg, > pair-2.jpg', BY_NAME, [null, null]],
  ['a list says nothing of who is in hand', 'cup.jpg, = sizes.csv, > p1.jpg, mug.jpg, > p2.jpg', SHOP, [null, 'cup.jpg', 'mug.jpg']],
])('lays each picture on the photo it was made of, or on none: %s', (_what, steps, given, from) => {
  const made = saw(steps), of = sourcesOf(made, given, { anyKind: true });
  expect(made.map(one => of(typeof one === 'string' ? one : one.name))).toEqual(from);
});
