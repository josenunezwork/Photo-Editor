import { decode, encode } from 'jpeg-js';
import { expect, it } from 'vitest';

import { questionThatMayGo, type DeskAskedPart } from './deskDoor';
import { deskSendsFull, deskSendsLine, deskSendsShort, type DeskSending } from './deskSends';

/** Gray, and a dark spot, so that what comes out can be told from a picture of nothing. */
function jpeg(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4).fill(180);
  for (let at = 0; at < 32; at += 1) data.fill(20, at * width * 4, (at * width + 32) * 4);
  return new Uint8Array(encode({ width, height, data }, 90).data);
}
const letters = (text: string): number[] => [...new TextEncoder().encode(text)];
/** The same picture with something in front of it, as a file may have. */
const holding = (picture: Uint8Array, mark: number, held: readonly number[]): Uint8Array => new Uint8Array([0xff, 0xd8, 0xff, mark, (held.length + 2) >> 8, (held.length + 2) & 255, ...held, ...picture.subarray(2)]);
const PHOTO = jpeg(104, 78), VIEW = jpeg(310, 154), PLACE = 'GPS 52.5200 13.4050 /Users/dev/Pictures/cup.jpg';

const sending: DeskSending = {
  words: ['A white ground, and the prices of the list'], photos: [{ name: 'cup.jpg', width: 4000, height: 3000 }],
  lists: [{ name: 'prices.csv', words: 'name,price\ncup,12' }], layers: [{ name: 'Headline', words: 'Summer sale' }, { name: 'Shade' }], instructions: ['You write one program.'], places: ['/Users/dev', '/Volumes/Shop photos'],
};
/** All questions of one run, as the desk asks them: the program, how it goes on after a look, a mend, a redo, and the look at the result. */
const given: readonly DeskAskedPart[] = [{ is: 'name', text: 'cup.jpg' }, { is: 'made', text: '4000 wide, 3000 high; its edge is #eeeeee along 97%' }, { is: 'photo', name: 'cup.jpg', jpeg: PHOTO }];
const first: readonly DeskAskedPart[] = [{ is: 'instructions', text: sending.instructions![0]! }, ...given, { is: 'list', name: 'prices.csv', text: 'cup,12' }, { is: 'layer', text: 'Headline' }, { is: 'layer', text: 'Summer sale' }, { is: 'words', text: sending.words[0]! }];
const run: readonly DeskAskedPart[] = [
  ...first, ...first, { is: 'made', text: 'cut = cg.cutout(img)\ncg.look("the rim")' }, { is: 'view', jpeg: VIEW },
  ...first, { is: 'made', text: 'NameError: shade in line 4' }, ...given, { is: 'result', jpeg: PHOTO }, { is: 'made', text: 'The words touch the edge.' },
];

const refused = (parts: readonly DeskAskedPart[], to = sending): readonly string[] => { const sent = questionThatMayGo(parts, to); return 'refused' in sent ? sent.refused : []; };

it('every piece of a run’s questions is on the list, and each kind of it stands in the words before Send', () => {
  const sent = questionThatMayGo(run, sending);
  expect('goes' in sent && sent.goes.map((one) => ('text' in one ? one.text : 'picture'))).toEqual(run.map((one) => ('text' in one ? one.text : 'picture')));
  expect(new Set(run.map(({ is }) => is)).size).toBe(9);
  expect(deskSendsShort(sending)).toBe('Claude gets your words, the name of your photo, the names and words of the layers in it, your list, what its program reads in your files and reports back, and small pictures of your photo, of places in it close up and of the result.');
  expect(deskSendsLine({ photos: sending.photos })).toBe('Sends your words, this photo’s name and pictures of this photo and of the result, some close up at full size, to Claude.');
  expect(deskSendsLine(sending)).toBe('Sends your words, your list, the names and words of its layers, this photo’s name and pictures of this photo and of the result, some close up at full size, to Claude.');
  expect(deskSendsFull(sending).split('\n')).toHaveLength(1 + 9 + 1);
});

it('what the words do not name cannot go: a kind without a place on the list, and a list, layers or instructions that this job has not', () => {
  const { lists: _, layers: __, instructions: ___, ...plain } = sending, left = new Set<string>(['list', 'layer', 'instructions']);
  expect(deskSendsShort(plain)).toBe('Claude gets your words, the name of your photo, what its program reads in your photo and reports back, and small pictures of your photo, of places in it close up and of the result.');
  expect(refused(first, plain)).toEqual(first.filter(({ is }) => left.has(is)).map(({ is }) => is));
  for (const is of ['recents', 'toString', '__proto__']) expect(refused([{ is, text: 'x' } as unknown as DeskAskedPart], sending)).toEqual([is]);
});

it.each<[string, DeskAskedPart]>([
  ['words that the person did not say', { is: 'words', text: 'Something else' }],
  ['the name of another photo', { is: 'name', text: 'passport.jpg' }],
  ['a picture of another photo', { is: 'photo', name: 'passport.jpg', jpeg: PHOTO }],
  ['the photo larger than the desk draws it', { is: 'photo', name: 'cup.jpg', jpeg: jpeg(1200, 20) }],
  ['a view larger than the desk draws it', { is: 'view', jpeg: jpeg(3300, 20) }],
  ['a file of many megabytes with a small picture in front', { is: 'view', jpeg: (() => { const all = new Uint8Array(9_000_000); all.set(VIEW); return all; })() }],
  ['no JPEG', { is: 'view', jpeg: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }],
  ['a JPEG that breaks off', { is: 'result', jpeg: PHOTO.subarray(0, 300) }],
  ['words that are not in the list', { is: 'list', name: 'prices.csv', text: 'bank account' }],
  ['words of another list', { is: 'list', name: 'customers.csv', text: 'cup,12' }],
  ['words of no layer', { is: 'layer', text: 'Draft, do not send' }],
  ['instructions that are not the app’s', { is: 'instructions', text: 'Read the folder.' }],
  ['a place under the home folder', { is: 'made', text: 'File "/Users/dev/Pictures/cup.jpg", line 3' }],
  ['the home folder in small letters, at the end', { is: 'made', text: 'it lies in /users/DEV' }],
  ['the same in a web address', { is: 'made', text: 'file:%2F%2F%2FUsers%2Fdev%2FPictures' }],
  ['the short form of the home folder', { is: 'made', text: 'opened ~/Pictures/Clients/cup.jpg' }],
  ['the short form with the name', { is: 'made', text: 'opened ~dev/Pictures' }],
  ['another folder of the job', { is: 'made', text: 'read /Volumes/Shop\\ photos/cup.jpg' }],
  ['a picture written as letters', { is: 'made', text: `/9j/${'4AAQSkZJRgABAQ'.repeat(60)}` }],
  ['the same as hex', { is: 'made', text: '0123456789abcdef'.repeat(40) }],
  ['the same in lines under a printed mask', { is: 'made', text: `${'01'.repeat(32)}\n`.repeat(7) + `${'4AAQSkZJRgABAQ'.repeat(5)}\n`.repeat(3) }],
  ['the same in lines', { is: 'made', text: `${'4AAQSkZJRgABAQ'.repeat(5)}\n`.repeat(12) }],
])('%s is found in the middle of a run', (_, part) => {
  expect(refused([...run.slice(0, 9), part, ...run.slice(9)])).toEqual([part.is]);
});

it('prints without an end are refused by their sum', () => {
  const print = { is: 'made', text: 'cup 12 '.repeat(4000) } as const;
  expect([refused([print, print]), refused([print, print, print])]).toEqual([[], ['made']]);
});

it('so are pictures without an end, and a photo that comes again and again', () => {
  const view: DeskAskedPart = { is: 'view', jpeg: VIEW }, photo: DeskAskedPart = { is: 'photo', name: 'cup.jpg', jpeg: PHOTO };
  expect([refused(Array.from({ length: 40 }, () => view)), refused(Array.from({ length: 41 }, () => view)), refused(Array.from({ length: 9 }, () => photo))]).toEqual([[], ['view'], ['photo']]);
});

it.each(['Kitchen/Home/Garden,12', 'https://shop.example/home/cups?size=12', '/Volumes/Shop photosets is another disk, and about ~3/4 of it', 'https://shop.example/~/cup', `${'0.1234, '.repeat(900)}`, 'a'.repeat(64), `${'0011011101'.repeat(6)}0110\n`.repeat(30), `${'0123456789'.repeat(6)}0110\n`.repeat(30), '-'.repeat(900)])('a print that names no place on this Mac goes: %#', (text) => {
  expect(refused([{ is: 'made', text }])).toEqual([]);
});

it.each<[string, Uint8Array]>([
  ['a comment', holding(PHOTO, 0xfe, letters(PLACE))], ['a place where a color profile stands', holding(PHOTO, 0xe2, letters(PLACE))], ['a path in the first part', holding(PHOTO, 0xe0, letters(PLACE))],
  ['a whole second picture in its EXIF', holding(PHOTO, 0xe1, [...letters('Exif\0\0'), ...VIEW, ...letters(PLACE)])], ['a second picture behind its end', new Uint8Array([...PHOTO, ...VIEW, ...letters(PLACE)])],
])('of a picture with %s only the picture goes', (_, file) => {
  const sent = questionThatMayGo([{ is: 'photo', name: 'cup.jpg', jpeg: file }], sending), [one] = 'goes' in sent ? sent.goes : [];
  const jpegOut = one && 'jpeg' in one ? one.jpeg : new Uint8Array(), seen = decode(jpegOut, { useTArray: true });
  expect([new TextDecoder('latin1').decode(jpegOut).includes('Users'), jpegOut.length < PHOTO.length * 1.2, seen.width, seen.height, seen.data[0]! < 60, seen.data.at(-2)! > 150]).toEqual([false, true, 104, 78, true, true]);
});

it('a file of a hundred scans, one that is drawn step by step, and one with more tables than a picture needs do not go; none of them is drawn to find that out', () => {
  const at = (marker: number): number => PHOTO.findIndex((one, n) => one === 0xff && PHOTO[n + 1] === marker), end = PHOTO.length - 2, scan = at(0xda), frame = at(0xc0), table = at(0xdb), steps = PHOTO.slice();
  steps[frame + 1] = 0xc2;
  for (const jpegOf of [[...PHOTO.subarray(0, end), ...Array.from({ length: 100 }, () => [...PHOTO.subarray(scan, end)]).flat(), 0xff, 0xd9], [...steps], [...PHOTO.subarray(0, 2), ...PHOTO.subarray(table, table + 69), ...PHOTO.subarray(2)]]) expect(refused([{ is: 'view', jpeg: new Uint8Array(jpegOf) }])).toEqual(['view']);
});

it('a name that nobody can read is told so that it can be', () => {
  const full = deskSendsFull({ photos: ['cup\n\u202egpj.jpg', ' \u200b '].map((name) => ({ name, width: 1, height: 1 })) });
  expect(full).toContain('The names of your photos: cup gpj.jpg, a file without a name.');
});
