import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import type { CutEye } from './cutEye';
import type { CutWorker } from './cutOutAside';
import { sureCut } from './sureCut';
import { sureCutAside } from './sureCutAside';

const WIDE = 420, TALL = 340, signal = new AbortController().signal;
type Is = (x: number, y: number) => boolean;
const BODY: Is = (x, y) => x >= 100 && x < 300 && y >= 80 && y < 260, card: Is = (x, y) => x >= 100 && x < 300 && y >= 60 && y < 260;
/** Dark blue on white, with what else is asked for. */
const photoOf = (color: (x: number, y: number) => readonly [number, number, number] | null): Pixels => ({ width: WIDE, height: TALL, data: Uint8ClampedArray.from({ length: WIDE * TALL * 4 }, (_, i) => { const p = i >> 2, x = p % WIDE, y = (p - x) / WIDE; return i % 4 === 3 ? 255 : (color(x, y) ?? (BODY(x, y) ? [40, 60, 120] : [255, 255, 255]))[i % 4]!; }) });
function cutBy(photo: Pixels, is: Is) {
  const box = { left: 90, top: 50, width: 220, height: 220 }, data = new Uint8ClampedArray(box.width * box.height * 4);
  for (let p = 0; p < box.width * box.height; p += 1) { const x = p % box.width + box.left, y = Math.floor(p / box.width) + box.top; data.set(photo.data.subarray((y * WIDE + x) * 4, (y * WIDE + x) * 4 + 3), p * 4); data[p * 4 + 3] = is(x, y) ? 255 : 0; }
  return { thing: 'the card', left: box.left, top: box.top, pixels: { width: box.width, height: box.height, data } };
}
const covers = ({ left, pixels, top }: { left: number; top: number; pixels: Pixels }, x: number, y: number): boolean => (x < left || y < top || x >= left + pixels.width || y >= top + pixels.height ? false : pixels.data[((y - top) * pixels.width + x - left) * 4 + 3]! >= 128);
const says = (is: 'background' | 'thing') => vi.fn<CutEye>(() => Promise.resolve(JSON.stringify({ places: [{ see: '', is }] })));

it('gives a pale edge back that was taken for the white ground, and leaves a clean cut to the pixel', async () => {
  const photo = photoOf((x, y) => (card(x, y) && y < 80 ? [222, 232, 246] : null)), made = await sureCut({ photo, one: cutBy(photo, BODY) }, signal);
  expect([made.isMended, covers(made, 200, 65), covers(made, 200, 200), covers(made, 200, 52), made.fault]).toEqual([true, true, true, false, '']);
  const plain = photoOf(() => null), one = cutBy(plain, BODY), same = await sureCut({ photo: plain, one }, signal);
  expect([same.isMended, same.fault, same.pixels]).toEqual([false, '', one.pixels]);
});
it('does not take the shadow under a thing along', async () => {
  const photo = photoOf((x, y) => { const deep = y - 260; if (deep < 0 || deep > 40 || x < 110 || x >= 290) return null; const light = 170 + deep * 2; return [light, light, light]; });
  expect((await sureCut({ photo, one: cutBy(photo, BODY) }, signal)).isMended).toBe(false);
});
/** The cut took a strip of the white ground along, right of the thing. */
const withStrip: Is = (x, y) => x >= 100 && x < 309 && y >= 80 && y < 260;
it('asks about old ground left in the cut, and takes out only what is seen to be ground', async () => {
  const photo = photoOf(() => null), one = cutBy(photo, withStrip), thing = says('thing'), ground = says('background'), left = async (eye?: CutEye): Promise<boolean> => covers(await sureCut({ photo, one, ...(eye ? { eye } : {}) }, signal), 305, 170);
  expect([await left(ground), await left(thing), await left()]).toEqual([false, true, true]);
  expect([thing.mock.calls.length, ground.mock.calls.length]).toEqual([1, 1]);
  const plain = says('background');
  await sureCut({ photo, one: cutBy(photo, BODY), eye: plain }, signal);
  expect(plain).not.toHaveBeenCalled();
});
it('names old ground that shows through an opening, once it is seen, and cuts nothing out there', async () => {
  const gap: Is = (x, y) => (x - 200) ** 2 + (y - 170) ** 2 < 100, photo = photoOf((x, y) => (gap(x, y) ? [255, 255, 255] : null)), one = cutBy(photo, BODY), told = async (is: 'background' | 'thing') => { const { fault, pixels } = await sureCut({ photo, one, eye: says(is) }, signal); return [fault, pixels === one.pixels]; };
  expect([await told('background'), await told('thing')]).toEqual([['the old background still shows through an opening of the card at the middle', true], ['', true]]);
});
it('says nothing of a line that no edge in the photo speaks against', async () => {
  // Gray on nearly the same gray, far and wide: the line may be a little off, and nobody can tell.
  const photo = photoOf((x, y) => (BODY(x, y) ? [150, 150, 150] : [(x * 7 + y * 13) % 5 + 144, 146, 148])), { fault } = await sureCut({ photo, one: cutBy(photo, (x, y) => BODY(x, y) && !(y > 246 + 9 * Math.sin(x / 5))) }, signal);
  expect(fault).toBe('');
});
it('names a chewed edge with its place, where the photo shows a straight one', async () => {
  // On a restless ground nothing can be given back by color.
  const photo = photoOf((x, y) => (BODY(x, y) ? null : [150 + (x * 37 + y * 91) % 101, 150 + (x * 53 + y * 17) % 101, 160])), { fault } = await sureCut({ photo, one: cutBy(photo, (x, y) => BODY(x, y) && !(y > 246 + 9 * Math.sin(x / 5))) }, signal);
  expect(fault).toMatch(/ragged at the bottom/u);
});
it('says the same from its worker, passes the question on, and ends the worker', async () => {
  let isEnded = false;
  const inside: { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (said: unknown) => void } = { onmessage: null, postMessage: (said) => { const data = structuredClone(said); queueMicrotask(() => { if (!isEnded) outside.onmessage?.call(outside as never, { data } as MessageEvent); }); } };
  const outside: CutWorker = { onmessage: null, onerror: null, terminate: () => { isEnded = true; }, postMessage: (said: unknown) => { const data = structuredClone(said); queueMicrotask(() => inside.onmessage?.({ data })); } };
  vi.stubGlobal('self', inside);
  await import('./sureCut.worker');
  const photo = photoOf(() => null), ask = { photo, one: cutBy(photo, withStrip), eye: says('background') };
  expect(await sureCutAside(() => outside)(ask, signal)).toEqual(await sureCut(ask, signal));
  expect([ask.eye.mock.calls.length, isEnded]).toEqual([2, true]);
});
