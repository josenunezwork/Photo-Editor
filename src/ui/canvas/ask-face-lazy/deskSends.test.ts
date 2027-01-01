import { expect, it } from 'vitest';

import { deskSendsFull, deskSendsShort, notOnList, type DeskPart, type DeskSending } from './deskSends';

/** The head of a JPEG of this size, with what may stand in front of it. */
function jpeg(width: number, height: number, ...before: readonly number[][]): Uint8Array {
  const u16 = (value: number): number[] => [value >> 8, value & 255];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, ...before.flat(), 0xff, 0xc0, 0, 11, 8, ...u16(height), ...u16(width), 1, 0, 0, 0, 0xff, 0xda, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0]);
}
const EXIF = [0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0], COMMENT = [0xff, 0xfe, 0, 4, 72, 105], PROFILE = [0xff, 0xe2, 0, 4, 0, 0];

const sending: DeskSending = {
  words: ['A white ground, and the prices of the list'], photos: [{ name: 'cup.jpg', width: 4000, height: 3000 }],
  lists: [{ name: 'prices.csv', words: 'name,price\ncup,12' }], layers: [{ name: 'Headline', words: 'Summer sale' }, { name: 'Shade' }], instructions: ['You write one program.'],
};
/** All questions of one run, as the desk asks them: the program, how it goes on after a look, a mend, a redo, and the look at the result. */
const given: readonly DeskPart[] = [{ is: 'name', text: 'cup.jpg' }, { is: 'made', text: '4000 wide, 3000 high; its edge is #eeeeee along 97%' }, { is: 'photo', name: 'cup.jpg', jpeg: jpeg(1044, 780, PROFILE) }];
const first: readonly DeskPart[] = [{ is: 'instructions', text: sending.instructions![0]! }, ...given, { is: 'list', name: 'prices.csv', text: 'cup,12' }, { is: 'layer', text: 'Headline' }, { is: 'layer', text: 'Summer sale' }, { is: 'words', text: sending.words[0]! }];
const run: readonly DeskPart[] = [
  ...first, ...first, { is: 'made', text: 'cut = cg.cutout(img)\ncg.look("the rim")' }, { is: 'view', jpeg: jpeg(3100, 1544) },
  ...first, { is: 'made', text: 'NameError: shade in line 4' }, ...given, { is: 'result', jpeg: jpeg(1044, 780) }, { is: 'made', text: 'The words touch the edge.' },
];

it('every piece of a run’s questions is on the list, and each kind of it stands in the words before Send', () => {
  expect(notOnList(run, sending)).toEqual([]);
  expect(new Set(run.map(({ is }) => is)).size).toBe(9);
  expect(deskSendsShort(sending)).toBe('Claude gets your words, the name of your photo, your list, the names and words of its layers, what the work finds in it, and small pictures of your photo, of places in it close up and of the result.');
  expect(deskSendsFull(sending).split('\n')).toHaveLength(1 + 9 + 1);
});

it('what the words do not name cannot go: a kind without a place on the list, and a list, layers or instructions that this job has not', () => {
  const { lists: _, layers: __, instructions: ___, ...plain } = sending, left = new Set<string>(['list', 'layer', 'instructions']);
  expect(deskSendsShort(plain)).toBe('Claude gets your words, the name of your photo, what the work finds in it, and small pictures of your photo, of places in it close up and of the result.');
  expect(notOnList(first, plain)).toEqual(first.filter(({ is }) => left.has(is)).map(({ is }) => is));
  for (const is of ['recents', 'toString', '__proto__']) expect(notOnList([{ is, text: 'x' } as unknown as DeskPart], sending)).toEqual([is]);
});

it.each<[string, DeskPart]>([
  ['words that the person did not say', { is: 'words', text: 'Something else' }],
  ['the name of another photo', { is: 'name', text: 'passport.jpg' }],
  ['a picture of another photo', { is: 'photo', name: 'passport.jpg', jpeg: jpeg(900, 600) }],
  ['the photo in its full size', { is: 'photo', name: 'cup.jpg', jpeg: jpeg(4000, 3000) }],
  ['a view in full size', { is: 'view', jpeg: jpeg(4000, 3000) }],
  ['a result with the place where the photo was taken', { is: 'result', jpeg: jpeg(900, 600, EXIF) }],
  ['a picture with a comment in it', { is: 'photo', name: 'cup.jpg', jpeg: jpeg(900, 600, COMMENT) }],
  ['no JPEG', { is: 'view', jpeg: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }],
  ['words that are not in the list', { is: 'list', name: 'prices.csv', text: 'bank account' }],
  ['words of another list', { is: 'list', name: 'customers.csv', text: 'cup,12' }],
  ['words of no layer', { is: 'layer', text: 'Draft, do not send' }],
  ['instructions that are not the app’s', { is: 'instructions', text: 'Read the folder.' }],
  ['a place on this Mac', { is: 'made', text: 'File "/Users/dev/Pictures/cup.jpg", line 3' }],
  ['a picture written as letters', { is: 'made', text: 'data:image/png;base64,AAAA' }],
  ['a print without an end', { is: 'made', text: 'x'.repeat(30_001) }],
])('%s is found in the middle of a run', (_, part) => {
  expect(notOnList([...run.slice(0, 9), part, ...run.slice(9)], sending)).toEqual([part.is]);
});
