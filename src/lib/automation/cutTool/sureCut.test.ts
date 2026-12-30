import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import type { CutEye } from './cutEye';
import type { CutWorker } from './cutOutAside';
import { sureCut } from './sureCut';
import { sureCutAside } from './sureCutAside';

const WIDE = 420, TALL = 340, signal = new AbortController().signal;
type Is = (x: number, y: number) => boolean;
const BODY: Is = (x, y) => x >= 100 && x < 300 && y >= 80 && y < 260;
/** Dark blue on white, with what else is asked for. */
const photoOf = (color: (x: number, y: number) => readonly [number, number, number] | null): Pixels => ({ width: WIDE, height: TALL, data: Uint8ClampedArray.from({ length: WIDE * TALL * 4 }, (_, i) => { const p = i >> 2, x = p % WIDE, y = (p - x) / WIDE; return i % 4 === 3 ? 255 : (color(x, y) ?? (BODY(x, y) ? [40, 60, 120] : [255, 255, 255]))[i % 4]!; }) });
function cutBy(photo: Pixels, is: Is) {
  const box = { left: 90, top: 50, width: 220, height: 220 }, data = new Uint8ClampedArray(box.width * box.height * 4);
  for (let p = 0; p < box.width * box.height; p += 1) { const x = p % box.width + box.left, y = Math.floor(p / box.width) + box.top; data.set(photo.data.subarray((y * WIDE + x) * 4, (y * WIDE + x) * 4 + 3), p * 4); data[p * 4 + 3] = is(x, y) ? 255 : 0; }
  return { thing: 'the card', left: box.left, top: box.top, pixels: { width: box.width, height: box.height, data } };
}
const says = (is: 'background' | 'thing') => vi.fn<CutEye>(() => Promise.resolve(JSON.stringify({ places: [{ see: '', is }] })));

/** A round opening through which the white ground shows. */
const gap = (x: number, y: number): readonly [number, number, number] | null => ((x - 200) ** 2 + (y - 170) ** 2 < 100 ? [255, 255, 255] : null);

it('has nothing to say of a clean cut, and asks nobody', async () => {
  const photo = photoOf(() => null), eye = says('background');
  expect([await sureCut({ photo, one: cutBy(photo, BODY), eye }, signal), eye.mock.calls.length]).toEqual(['', 0]);
});
it('names old ground that shows through an opening, once it is seen', async () => {
  const photo = photoOf(gap), ask = { photo, one: cutBy(photo, BODY) };
  expect(await sureCut({ ...ask, eye: says('background') }, signal)).toBe('the old background still shows through an opening of the card at the middle');
  expect([await sureCut({ ...ask, eye: says('thing') }, signal), await sureCut(ask, signal)]).toEqual(['', '']);
});
it('says nothing of a line that no edge in the photo speaks against', async () => {
  // Gray on nearly the same gray, far and wide: the line may be a little off, and nobody can tell.
  const photo = photoOf((x, y) => (BODY(x, y) ? [150, 150, 150] : [(x * 7 + y * 13) % 5 + 144, 146, 148])), fault = await sureCut({ photo, one: cutBy(photo, (x, y) => BODY(x, y) && !(y > 246 + 9 * Math.sin(x / 5))) }, signal);
  expect(fault).toBe('');
});
it('names a chewed edge with its place, where the photo shows a straight one', async () => {
  const photo = photoOf((x, y) => (BODY(x, y) ? null : [150 + (x * 37 + y * 91) % 101, 150 + (x * 53 + y * 17) % 101, 160])), fault = await sureCut({ photo, one: cutBy(photo, (x, y) => BODY(x, y) && !(y > 246 + 9 * Math.sin(x / 5))) }, signal);
  expect(fault).toMatch(/ragged at the bottom/u);
});
it('says the same from its worker, passes the question on, and ends the worker', async () => {
  let isEnded = false;
  const inside: { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (said: unknown) => void } = { onmessage: null, postMessage: (said) => { const data = structuredClone(said); queueMicrotask(() => { if (!isEnded) outside.onmessage?.call(outside as never, { data } as MessageEvent); }); } };
  const outside: CutWorker = { onmessage: null, onerror: null, terminate: () => { isEnded = true; }, postMessage: (said: unknown) => { const data = structuredClone(said); queueMicrotask(() => inside.onmessage?.({ data })); } };
  vi.stubGlobal('self', inside);
  await import('./sureCut.worker');
  const photo = photoOf(gap), ask = { photo, one: cutBy(photo, BODY), eye: says('background') };
  expect(await sureCutAside(() => outside)(ask, signal)).toEqual(await sureCut(ask, signal));
  expect([ask.eye.mock.calls.length, isEnded]).toEqual([2, true]);
});
