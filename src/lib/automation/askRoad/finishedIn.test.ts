import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { finishedIn, oneOfMany, tooSmall } from './finishedIn';

/** A photo with some life in it, `by` darker, and a dark spot when something in it was changed. */
const photo = (by = 0, hasSpot = false): Pixels => {
  const width = 80, height = 60, data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) { const x = p % width, y = Math.floor(p / width), v = hasSpot && x < 20 && y < 20 ? 10 : 150 + (x * 7 + y * 3) % 60 - by; data.set([v, v, v, 255], p * 4); }
  return { width, height, data };
};
const looked = async (now: Pixels, laid?: readonly { left: number; top: number; right: number; bottom: number }[]): ReturnType<typeof finishedIn> => finishedIn({ results: [{ kind: 'picture', name: 'new.png', width: now.width, height: now.height, quality: null, bytes: new Uint8Array(now.data), ...(laid ? { laid } : {}) } as ProgramBoxResult], answer: null, printed: '' }, ['a.jpg'], () => Promise.resolve(photo()), '');

it('still holds a photo that got darker as a whole against the given one, and says by how much', async () => {
  const [one] = await looked(photo(20, true));
  expect([one!.before !== null, one!.known]).toEqual([true, expect.stringContaining('20 of 255 darker')]);
});

it('says nothing of the light when only a part was changed, and compares nothing with a new composition', async () => {
  const [part] = await looked(photo(0, true)), [other] = await looked(photo(60), [{ left: 0, top: 0, right: 40, bottom: 40 }]);
  expect([part!.before !== null, part!.known, other!.before]).toEqual([true, '', null]);
});

it('of several photos holds one of which little is left against the photo it is named after', async () => {
  const other = photo(60), blank: Pixels = { ...other, data: new Uint8ClampedArray(other.data.length).fill(230) }, of = (name: string) => finishedIn({ results: [{ kind: 'picture', name, width: 80, height: 60, quality: null, bytes: new Uint8Array(blank.data) } as ProgramBoxResult], answer: null, printed: '' }, ['a.jpg', 'b.jpg'], (one) => Promise.resolve(one === 'b.jpg' ? other : photo()), '');
  expect([(await of('b.png'))[0]!.before, (await of('new.png'))[0]!.before]).toEqual([other, null]);
});

/** A thing in the middle of an even ground, each with a light of its own; `noise` stands for its texture. */
const onGround = (ground: number, thing: number, share: number): Pixels => {
  const width = 240, height = 180, data = new Uint8ClampedArray(width * height * 4), half = Math.sqrt(share) / 2;
  for (let p = 0; p < width * height; p += 1) { const x = p % width, y = Math.floor(p / width), isThing = Math.abs(x / width - 0.5) < half && Math.abs(y / height - 0.5) < half, noise = (x * 7 + y * 13) % 11 - 5, v = (isThing ? thing : ground) + noise; data.set([v, v, v, 255], p * 4); }
  return { width, height, data };
};
const toldOf = async (was: Pixels, now: Pixels): Promise<string> => (await finishedIn({ results: [{ kind: 'picture', name: 'new.png', width: now.width, height: now.height, quality: null, bytes: new Uint8Array(now.data) } as ProgramBoxResult], answer: null, printed: '' }, ['a.jpg'], () => Promise.resolve(was), ''))[0]!.known;

// Ground, thing, and how much of the picture the thing is.
const SHOTS = [[240, 200, 0.1], [240, 120, 0.3], [235, 70, 0.4], [225, 180, 0.02], [200, 90, 0.2], [180, 230, 0.25], [150, 220, 0.4], [245, 210, 0.45], [210, 60, 0.15], [120, 200, 0.3]] as const;
it.each(SHOTS)('tells a darker picture from one whose ground alone was recolored: ground %i, thing %i, share %f', async (ground, thing, share) => {
  const was = onGround(ground, thing, share), dark = onGround(ground * 0.88, thing * 0.88, share), recolored = onGround(ground * 0.88, thing, share);
  expect([await toldOf(was, dark), await toldOf(was, recolored)]).toEqual([expect.stringContaining('the whole of'), expect.not.stringContaining('the whole of')]);
});

it('sees that a thing got darker on a ground that was black and is light now, and hears nothing of the black where nothing changed', async () => {
  const was = onGround(6, 170, 0.2);
  expect(await toldOf(was, onGround(200, 140, 0.2))).toMatch(/what stands on it got about 30 of 255 darker/u);
  expect(await toldOf(was, onGround(6, 140, 0.2))).toMatch(/the whole of .* about 30 of 255 darker/u);
});

it('measures that a soft shadow lies at the foot of a thing, and says none of one that the photo had or that is not there', async () => {
  const bare = onGround(250, 60, 0.15), { height, width } = bare, shaded = { width, height, data: bare.data.slice() };
  for (let p = 0; p < width * height; p += 1) { bare.data[p * 4 + 3] = shaded.data[p * 4 + 3] = 255; if (bare.data[p * 4]! > 200) for (let c = 0; c < 3; c += 1) bare.data[p * 4 + c] = shaded.data[p * 4 + c] = 250; }
  for (let y = 115; y < 150; y += 1) for (let x = 70; x < 170; x += 1) { const p = (y * width + x) * 4, dark = 60 * Math.max(0, 1 - Math.hypot((x - 120) / 50, (y - 125) / 24)); if (bare.data[p] === 250) for (let c = 0; c < 3; c += 1) shaded.data[p + c] = 250 - dark; }
  expect(await toldOf(bare, shaded)).toMatch(/So a shadow is there/u);
  expect([await toldOf(bare, bare), await toldOf(shaded, shaded)]).toEqual(['', '']);
});

it('holds a photo of a set against its own size and not against a larger one beside it, and says that it is one of several', () => {
  const of = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(4) }), large = of(4000, 5000), small = of(1600, 2000);
  expect([tooSmall(small, [large, small], 'A warmer light on all'), tooSmall(small, [large], 'A warmer light') === null]).toEqual([null, false]);
  const made = ['wide.jpg', 'best.jpg'].map((name, n) => ({ name, now: n ? small : large }));
  expect([oneOfMany(made.slice(1), 'best.jpg', 1), oneOfMany(made, 'best.jpg', 2).includes('one of 2'), oneOfMany(made, 'best.jpg', 1)]).toEqual(['', true, expect.stringMatching(/this is “best\.jpg”.*“wide\.jpg”, 4000 × 5000.*not missing here/u)]);
});

it('holds a thing that was set elsewhere against its own photo at the same place, though another photo has more of the new ground', async () => {
  const scene = (ground: number, seed: number): Pixels => { const width = 240, height = 200, data = new Uint8ClampedArray(width * height * 4); for (let p = 0; p < width * height; p += 1) { const x = p % width, y = Math.floor(p / width), isIn = Math.hypot(x - 120, (y - 100) * 1.1) < 70 + 9 * Math.sin(Math.atan2(y - 100, x - 120) * (3 + seed)), v = isIn ? (Math.sin(x / (4 + seed)) * Math.cos(y / 5) > 0.3 ? 220 : 60) : ground; data.set([v, v, v, 255], p * 4); } return { width, height, data }; };
  const [first, second] = [scene(180, 0), scene(230, 3)], made = scene(230, 0), now: Pixels = { ...made, data: new Uint8ClampedArray(made.data.length) };
  // Shifted by 20 and 12.
  for (let p = 0; p < 240 * 200; p += 1) { const x = p % 240 - 20, y = Math.floor(p / 240) - 12; now.data.set(x < 0 || y < 0 ? [230, 230, 230, 255] : made.data.subarray((y * 240 + x) * 4, (y * 240 + x) * 4 + 4), p * 4); }
  const [one] = await finishedIn({ results: [{ kind: 'picture', name: 'a-new.png', width: 240, height: 200, quality: null, bytes: new Uint8Array(now.data) } as ProgramBoxResult], answer: null, printed: '' }, ['a.png', 'b.png'], (name) => Promise.resolve(name === 'a.png' ? first : second), '');
  const at = (112 * 240 + 140) * 4, was = (100 * 240 + 120) * 4;
  expect([one!.before, one!.carried?.data[at], one!.known.includes('set elsewhere')]).toEqual([null, first.data[was], true]);
});
