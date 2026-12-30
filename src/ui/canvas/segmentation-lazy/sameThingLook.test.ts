import { expect, it } from 'vitest';

import { THING_PLANE } from '@/lib/segmentation/photoThings';
import { nameAskAreaThings } from '@/ui/automation/agentRun/creative/partner/area/askAreaThings';
import { lookForThings, newPhotoThingsProgress } from './photoThingsLook';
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
    inBox: () => Promise.reject(new Error('Not asked here.')),
  }),
} as Pick<PromptSegmentationRuntime, 'visit'> as PromptSegmentationRuntime;
/** The people model, whose six classes are nothing, hair, a body's skin, a face, clothes and other: how much it sees of each in a photo, and in an outline alone on grey. */
const seeing = (inPhoto: readonly number[], alone = inPhoto) => ({ classScores: async (square: Uint8Array) =>
  Float32Array.from({ length: CELLS * 6 }, (_, at) => (square[0] === 128 ? alone : inPhoto)[at % 6]!) });
const SKIN = [0, 0, 8, 0, 0, 0], CLOTHES = [0, 0, 0, 0, 8, 0], NOTHING = [8, 0, 0, 0, 0, 0], HARDLY_SKIN = [2, 0, 1, 0, 0, 0];

it('takes bare skin with nothing beside it for somebody, however alike it is, and clothes or a clay cup for a thing', async () => {
  const skin = seeing(SKIN), hand = seeing(HARDLY_SKIN, SKIN), clothes = seeing(CLOTHES), cup = seeing(NOTHING, SKIN);
  expect(await Promise.all([skin, hand, clothes, cup].map((people) => isSomebody(people, frame, bits, never)))).toEqual([true, true, false, false]);

  const [shirt, clay] = await Promise.all([clothes, cup].map((people) => printMarkedThing(finder, people, frame, bits, never)));
  const found = [[skin, shirt], [hand, shirt], [clothes, shirt], [skin, clay], [hand, clay]] as const;
  // The like of a clay cup is skin on grey as the cup is: that alone does not make it a hand.
  expect(await Promise.all(found.map(([people, marked]) => findSameThing(finder, people, marked!, frame, never))))
    .toEqual([null, null, { bits, isSure: true }, null, { bits, isSure: true }]);
});

it('calls a skin-colored non-person object "This thing" instead of "Person or pet" while keeping true people', async () => {
  // Terracotta-colored object centered in a light scene: close-up tiles look like skin, wider context does not.
  const clayFrame = {
    width: THING_PLANE,
    height: THING_PLANE,
    rgba: Uint8Array.from({ length: CELLS * 4 }, (_, at) => {
      const ch = at & 3;
      if (ch === 3) return 255;
      return isThing(at >> 2) ? ([185, 120, 95][ch]!) : 220;
    }),
  };
  const decode = async (
    points: readonly { readonly x: number; readonly y: number }[],
    read: (index: number, logits: Float32Array, iou: Float32Array) => void,
  ) => {
    const logits = Float32Array.from({ length: CELLS }, (_, cell) => (isThing(cell) ? 4 : -4));
    points.forEach((_, index) => read(index, logits, Float32Array.of(0.95)));
  };
  // Close-up tile or isolated-on-grey crop looks like skin; wider crops with background reveal it is not a person.
  const clayPeople = async (square: Uint8Array) => {
    let warm = 0;
    for (let i = 0; i < CELLS; i += 1) if (square[i * 4]! < 200 && square[i * 4]! > 150) warm += 1;
    const cls = square[0] === 128 || warm / CELLS > 0.4 ? SKIN : NOTHING;
    return Float32Array.from({ length: CELLS * 6 }, (_, at) => cls[at % 6]!);
  };
  const host = (people: (square: Uint8Array) => Promise<Float32Array>) => ({
    frame: () => clayFrame,
    decode,
    people,
    beside: async <T,>(_picture: typeof clayFrame, work: (d: typeof decode) => Promise<T>) => work(decode),
  });

  const mugFound = await lookForThings(host(clayPeople), newPhotoThingsProgress());
  const mugNamed = nameAskAreaThings(mugFound.things);
  expect(mugNamed.length).toBeGreaterThan(0);
  expect(mugNamed[0]!.person).toBe(false);
  expect(mugNamed[0]!.name).toMatch(/^This thing /);

  const personFound = await lookForThings(host(seeing(SKIN).classScores), newPhotoThingsProgress());
  const personNamed = nameAskAreaThings(personFound.things);
  expect(personNamed.length).toBeGreaterThan(0);
  expect(personNamed[0]!.person).toBe(true);
  expect(personNamed[0]!.name).toMatch(/^Person or pet /);
});
