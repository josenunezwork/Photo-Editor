import { expect, it } from 'vitest';

import { THING_PLANE } from '@/lib/segmentation/photoThings';
import type { PromptSegmentationRuntime } from './promptSegmentationRuntime';
import { findSameThing, isSomebody, printMarkedThing } from './sameThingLook';

const CELLS = THING_PLANE * THING_PLANE, never = new AbortController().signal;
/** One thing, checked in two greys, in a photo of a pixel a cell. */
const isThing = (cell: number) => Math.abs((cell % THING_PLANE) - 100) < 45 && Math.abs(Math.floor(cell / THING_PLANE) - 120) < 45;
const check = (cell: number) => ((cell >> 4) + (cell >> 12)) % 2;
const frame = { width: THING_PLANE, height: THING_PLANE, rgba: Uint8Array.from({ length: CELLS * 4 }, (_, at) => (at % 4 === 3 ? 255 : isThing(at >> 2) ? 90 + 70 * check(at >> 2) : 220)) };
const bits = new Uint32Array(CELLS / 32);
for (let cell = 0; cell < CELLS; cell++) if (isThing(cell)) bits[cell >>> 5]! |= 1 << (cell & 31);

/** Finds that thing at every point asked in it, in whatever it is shown. */
const finder = {
  visit: (_frame, work) => work({
    map: Float32Array.from({ length: 256 * 64 * 64 }, (_, at) => (at < 64 * 64 && isThing((at >> 6) * 4 * THING_PLANE + (at % 64) * 4) ? 1 : 0)),
    decode: async (points, read) => { const logits = Float32Array.from({ length: CELLS }, (_, cell) => (isThing(cell) ? 4 : -4)); points.forEach((_, index) => read(index, logits, Float32Array.of(0.95))); },
  }),
} as Pick<PromptSegmentationRuntime, 'visit'> as PromptSegmentationRuntime;
/** The people model, seeing one of its classes everywhere: 2 is a body's skin, 4 is clothes. */
const seeing = (seen: number) => ({ classScores: async () => Float32Array.from({ length: CELLS * 6 }, (_, at) => (at % 6 === seen ? 8 : 0)) });

it('takes bare skin with nothing beside it for somebody, however alike it is, and clothes alone for a thing', async () => {
  const [skin, clothes] = [seeing(2), seeing(4)], marked = (await printMarkedThing(finder, frame, bits))!;
  expect([await isSomebody(skin, frame, bits, never), await isSomebody(clothes, frame, bits, never)]).toEqual([true, false]);
  expect(await findSameThing(finder, skin, marked, frame, never)).toBeNull();
  expect(await findSameThing(finder, clothes, marked, frame, never)).toEqual({ bits, isSure: true });
});
