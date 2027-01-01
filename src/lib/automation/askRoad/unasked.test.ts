import { expect, it } from 'vitest';

import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { freeFirst } from './freeFirst';
import { lookOver } from './overLook';
import { newMemory, type Memory, type Step } from './passes';
import { askedOfEye, namesAPlace, thingsOf, unaskedIn } from './unasked';

type Paint = (x: number, y: number) => readonly [number, number, number];
const WIDE = 200, HIGH = 150, AT: Box = { left: 40, top: 50, right: 90, bottom: 110 };
const picture = (width: number, height: number, at: Paint): Pixels => { const data = new Uint8ClampedArray(width * height * 4); for (let p = 0; p < width * height; p += 1) data.set([...at(p % width, Math.floor(p / width)), 255], p * 4); return { width, height, data }; };
/** A thing with a dark band and a fine texture; `by`: how far its pixels are apart. */
const thing = (u: number, v: number): readonly [number, number, number] => { const light = (v > 0.6 ? 70 : 170) + (Math.round(u * 50) * 7 + Math.round(v * 60) * 13) % 23; return [light, light * 0.6, light * 0.4]; };
const withThing = (ground: Paint, box: Box = AT): Paint => (x, y) => (x >= box.left && x < box.right && y >= box.top && y < box.bottom ? thing((x - box.left) / (box.right - box.left), (y - box.top) / (box.bottom - box.top)) : ground(x, y));
const table: Paint = (x, y) => [120 + (x * 3 + y * 5) % 9, 110, 100], white: Paint = () => [255, 255, 255];
const photo = picture(WIDE, HIGH, withThing(table)), pixels = picture(50, 60, (x, y) => thing(x / 50, y / 60));
const things = [{ words: 'the clay mug with its handle', thing: { box: AT, pixels, foot: 110, cutOff: [], exact: false } }], how = { things, isDrawn: false };
const asked = 'Put the mug on plain white.';

it('says nothing of a new ground on which the thing lies where and as large as it was', () => {
  expect(unaskedIn(asked, photo, picture(WIDE, HIGH, withThing(white)), { ...how, laid: [AT] })).toEqual([]);
});

it('names a thing that came out larger, one that moved, and a picture of another shape', () => {
  const large: Box = { left: 40, top: 20, right: 110, bottom: 104 }, off: Box = { left: 120, top: 50, right: 170, bottom: 110 };
  const said = (width: number, height: number, box: Box, wish = asked): string => unaskedIn(wish, photo, picture(width, height, withThing(white, box)), { ...how, laid: [box] }).map(({ why }) => why).join(' ');
  expect(said(WIDE, HIGH, large)).toMatch(/^The clay mug is 40 % larger/u);
  expect(said(WIDE, HIGH, off)).toContain('lies at another place');
  expect(said(200, 200, AT)).toContain('200 × 200');
  expect(said(WIDE, HIGH, large, 'Put the mug on plain white and make it larger.')).toBe('');
});

it('names a thing that lost its texture, and a color that changed away from the one that was asked for', () => {
  const flat = picture(WIDE, HIGH, (x, y) => (withThing(() => [0, 0, 0])(x, y)[0] ? y < 86 ? [181, 108, 72] : [81, 48, 32] : table(x, y))), spot = (x: number, y: number): boolean => x > 150 && y < 40;
  const blue = picture(WIDE, HIGH, (x, y) => { const [r, g, b] = withThing(table)(x, y); return spot(x, y) || (x >= AT.left && x < AT.right && y >= AT.top && y < AT.bottom) ? [b * 0.5, g, r] : [r, g, b]; });
  expect(unaskedIn(asked, photo, flat, { ...how, laid: undefined })[0]?.why).toContain('softer');
  const [one] = unaskedIn('The mug in blue.', photo, blue, { ...how, laid: undefined });
  expect([one?.why, one!.box!.left > 140, one!.box!.top]).toEqual([expect.stringContaining('changed its color'), true, 0]);
  // A thing that was found there and got the color as a whole was meant; a spot of color on something larger was not.
  const said = (known: Box): number => unaskedIn('The mug in blue.', photo, blue, { ...how, laid: undefined, known: [known] }).length;
  expect([said({ left: 148, top: 0, right: 200, bottom: 42 }), said({ left: 0, top: 0, right: 200, bottom: 150 })]).toEqual([0, 1]);
});

it('takes a size or a place from the words of the wish, and none from a color', () => {
  expect([asked, 'The candle in #803010, please.', 'Square, 1500 by 1500 pixels.', 'Make it fill the picture.', 'For our shop listing.'].map(namesAPlace)).toEqual([false, false, true, true, true]);
});

const memoryWith = (state: Step['state']): Memory => { const memory = newMemory(); memory.steps.set('a', { key: 'a', tool: 'cutOut', words: 'the blouse', of: 'a.jpg', from: ['a.jpg'], at: AT, state, made: state === 'done' ? { thing: things[0]!.thing, on: photo } : null, said: '', usd: 0, ms: 0 }); return memory; };
it('takes only what was cut out of this photo in its own size', () => {
  expect([thingsOf(memoryWith('done'), 'a.jpg', photo), thingsOf(memoryWith('done'), 'b.jpg', photo), thingsOf(memoryWith('done'), 'a.jpg', { width: 10, height: 10 }), thingsOf(memoryWith('refused'), 'a.jpg', photo)].map((one) => one.things.length)).toEqual([1, 0, 0, 0]);
});

it('names the free way once before a paid picture, only after a cut that failed and only for what the kit can do', () => {
  const failed = memoryWith('refused'), wish = 'The blouse in teal, #2F7F83.';
  expect([freeFirst(wish, '', failed, 'a.jpg') !== null, freeFirst(wish, '', failed, 'a.jpg')]).toEqual([true, null]);
  expect([freeFirst(wish, '', memoryWith('done'), 'a.jpg'), freeFirst(wish, 'traced(photo, …)', memoryWith('refused'), 'a.jpg'), freeFirst('Remove the hand from the white mug.', '', memoryWith('refused'), 'a.jpg')]).toEqual([null, null, null]);
});

it('has nothing to say of a thing that was cut out to be taken away', async () => {
  const memory = memoryWith('done'), gone: Memory = { ...memory, steps: new Map([...memory.steps, ['c', { ...memory.steps.get('a')!, key: 'c', tool: 'clear', state: 'refused', made: null, takes: ['a'] }]]) };
  const bare = picture(WIDE, HIGH, () => [120, 110, 100]), one = { name: 'a.png', now: bare, before: photo, given: null, known: '' }, wish = 'Take the mug off the table.', none = (): Promise<null> => Promise.resolve(null);
  const saidOf = async (of: Memory): Promise<string> => { const found = thingsOf(of, 'a.jpg', photo); return ((await lookOver({ wish, one, known: '', pictures: 1, given: [photo], canMend: false, found }, none, none)).looked.doubts ?? []).map(({ why }) => why).join(' '); };
  expect(await saidOf(memory)).toContain('softer');
  expect(await saidOf(gone)).not.toContain('softer');
  expect(freeFirst('The mug on white, please.', '', { ...gone, steps: new Map([...gone.steps, ...memoryWith('refused').steps]) }, 'a.jpg')).toBeNull();
});

it('does not call a black thing softer when it gets a light color, and does so when it was drawn softly', () => {
  // Fine ridges and wide folds in the black: in light blue all of its light and shade is fainter, the fine and the coarse alike.
  const at = (x: number, y: number): number => (x >= AT.left && x < AT.right && y >= AT.top && y < AT.bottom ? 30 + (x % 3) * 7 + Math.sin(x / 4) * 14 : -1), over = (tone: (light: number, x: number, y: number) => readonly [number, number, number]): Pixels => picture(WIDE, HIGH, (x, y) => (at(x, y) < 0 ? [250, 250, 250] : tone(at(x, y), x, y)));
  const black = over((light) => [light, light, light]), blue = over((light) => [130 + light * 0.6, 160 + light * 0.6, 190 + light * 0.6]), soft = over((_, x, y) => { const light = [-1, 0, 1].reduce((sum, by) => sum + Math.max(14, at(Math.min(AT.right - 1, Math.max(AT.left, x + by)), y)), 0) / 3; return [130 + light * 0.6, 160 + light * 0.6, 190 + light * 0.6]; });
  const cap = [{ words: 'the black cap', thing: { ...things[0]!.thing, pixels: picture(50, 60, (x, y) => { const light = at(x + AT.left, y + AT.top); return [light, light, light]; }) } }], said = (now: Pixels): string => unaskedIn('The cap in light blue.', black, now, { things: cap, isDrawn: false, laid: undefined }).map(({ why }) => why).join(' ');
  expect(said(blue)).not.toContain('softer'); expect(said(soft)).toContain('softer');
});

it('asks whoever looks whether a larger thing was asked for, in any language, and calls only a lost texture a fault by itself', async () => {
  const wish = 'Haz la taza más alta, por favor.', now = picture(WIDE, HIGH, withThing(white, { left: 40, top: 20, right: 110, bottom: 104 })), one = { name: 'a.png', now, before: photo, given: null, known: '', laid: [{ left: 40, top: 20, right: 110, bottom: 104 }] }, asks: string[] = [];
  const small = ({ words }: { readonly words: string }): Promise<null> => { asks.push(words); return Promise.resolve(null); };
  const { looked } = await lookOver({ wish, one, known: 'Told before.', pictures: 1, given: [photo], canMend: false, found: how }, small, small);
  expect(asks.some((words) => words.includes('Told before.') && words.includes('is 40 % larger than in your photo') && words.includes('It cannot read what they asked'))).toBe(true);
  // Here nobody answers: then the person hears it, and nobody is sent back for it.
  expect(looked.doubts).toContainEqual(expect.objectContaining({ why: expect.stringMatching(/larger than in your photo.*\. Nobody could look/u) as string, isSlight: true }));
  const answers = ({ words }: { readonly words: string }): Promise<string> => Promise.resolve(JSON.stringify({ asked: [{ ok: true, see: 'it' }], stands: [], whole: [], first: [], close: Array.from({ length: Number(/(\d+) close-up/u.exec(words)?.[1] ?? 0) }, () => ({ see: 'it', ok: true })) })), seen = await lookOver({ wish, one, known: '', pictures: 1, given: [photo], canMend: false, found: how }, answers, answers);
  expect((seen.looked.doubts ?? []).some(({ why }) => why.includes('larger'))).toBe(false);
  expect(askedOfEye([{ why: 'The mug is softer.', box: AT, isFault: true }], photo)).toBe('');
});
