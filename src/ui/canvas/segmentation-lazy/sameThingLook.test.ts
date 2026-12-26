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
/** The people model, whose six classes are nothing, hair, a body's skin, a face, clothes and other: how much it sees of each in a photo, and in an outline alone on gray. */
const seeing = (inPhoto: readonly number[], alone = inPhoto) => ({ classScores: async (square: Uint8Array) =>
  Float32Array.from({ length: CELLS * 6 }, (_, at) => (square[0] === 128 ? alone : inPhoto)[at % 6]!) });
const SKIN = [0, 0, 8, 0, 0, 0], CLOTHES = [0, 0, 0, 0, 8, 0], NOTHING = [8, 0, 0, 0, 0, 0], HARDLY_SKIN = [2, 0, 1, 0, 0, 0];

it('takes bare skin with nothing beside it for somebody, however alike it is, and clothes or a cup like skin for a thing', async () => {
  const skin = seeing(SKIN), clothes = seeing(CLOTHES), marked = (await printMarkedThing(finder, frame, bits))!;
  const isTaken = [skin, seeing(HARDLY_SKIN, SKIN), clothes, seeing(NOTHING, SKIN)].map((people) => isSomebody(people, frame, bits, never));
  expect(await Promise.all(isTaken)).toEqual([true, true, false, false]);
  expect(await findSameThing(finder, skin, marked, frame, never)).toBeNull();
  expect(await findSameThing(finder, clothes, marked, frame, never)).toEqual({ bits, isSure: true });
});
