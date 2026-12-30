import { expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import type { WordFinds } from '@/lib/segmentation/findNamedThing';

import { cutOut, type Cut, type FindThing } from './cutOut';
import type { SamFinder } from './samLooks';

const W = 320, H = 240, signal = new AbortController().signal;
type Is = (x: number, y: number) => boolean;
const inside = ({ bottom, left, right, top }: Box): Is => (x, y) => x >= left && x < right && y >= top && y < bottom;
const JAR: Box = { left: 110, top: 60, right: 200, bottom: 190 }, ROUND: Box = { left: 104, top: 54, right: 206, bottom: 196 }, CARD: Box = { left: 60, top: 130, right: 111, bottom: 191 };
const LABEL: Box = { left: 140, top: 100, right: 170, bottom: 130 };

/** A red jar on gray; what is `green` stands against it. */
function photoOf(green: Is = () => false, red: Is = inside(JAR)): Pixels {
  const out = blank(W, H);
  for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W), grain = (x * 7 + y * 13) % 5; out.data.set(green(x, y) ? [40, 130 + grain, 60, 255] : red(x, y) ? [150 + grain, 30, 40, 255] : [190 + grain, 190 + grain, 186 + grain, 255], p * 4); }
  return out;
}
const byColor = (part: Pixels, is: (r: number, g: number) => boolean): Uint8Array => Uint8Array.from({ length: part.width * part.height }, (_, p) => (is(part.data[p * 4]!, part.data[p * 4 + 1]!) ? 255 : 0));
const red = (r: number, g: number): boolean => r > 100 && g < 60, notGround = (r: number, g: number): boolean => r < 170 || g < 170;
/** The free finder takes along whatever is not ground. */
const seesAll: FindThing = (part) => Promise.resolve(byColor(part, notGround));
const samSays = (say: (part: Pixels) => Uint8Array, score = 0.98) => { const one = (part: Pixels): Promise<WordFinds> => Promise.resolve({ outlines: [say(part), say(part), say(part), say(part)].map((alpha) => ({ alpha, score })) }); return { byName: vi.fn((part: Pixels) => one(part).then(({ outlines }) => ({ outlines: outlines.slice(0, 1) }))), inBox: vi.fn((part: Pixels) => one(part)) } satisfies SamFinder; };
const made = async (ask: Omit<Parameters<typeof cutOut>[0], 'thing' | 'find'> & { thing?: string; find?: FindThing }): Promise<Cut & { ok: true }> => { const it = await cutOut({ thing: 'jar', find: seesAll, ...ask }, signal); if (!it.ok) throw new Error(it.say); return it; };
const near = (box: Box, want: Box): void => { for (const side of ['left', 'top', 'right', 'bottom'] as const) expect(Math.abs(box[side] - want[side]), side).toBeLessThanOrEqual(3); };
const alphaAt = ({ left, pixels, top }: { left: number; top: number; pixels: Pixels }, x: number, y: number): number => pixels.data[((y - top) * pixels.width + x - left) * 4 + 3]!;

it('leaves out what stands against the thing where SAM tells them apart, and says so', async () => {
  const withSam = await made({ photo: photoOf(inside(CARD)), box: ROUND, sam: samSays((part) => byColor(part, red)) });
  expect(withSam.report.by).toBe('sam');
  near(withSam.report.box, JAR);
  expect(withSam).toMatchObject({ use: 'look', report: { isLeftOut: true }, say: [expect.stringMatching(/was left out/u)] });
});

it('keeps what a jar holds: a hole in the outline that shows no ground is closed', async () => {
  const sam = samSays((part) => byColor(part, red)), jar = await made({ photo: photoOf(inside(LABEL)), box: ROUND, sam });
  expect(alphaAt(jar, 155, 115)).toBe(255);
  expect(jar.say).toEqual([]);
  expect(jar).toMatchObject({ use: 'yes', report: { by: 'sam' } });
});

it('keeps an opening through which the ground shows', async () => {
  const ring = photoOf(() => false, (x, y) => inside(JAR)(x, y) && !inside(LABEL)(x, y)), cut = await made({ photo: ring, box: ROUND, sam: samSays((part) => byColor(part, red)) });
  expect(alphaAt(cut, 155, 115)).toBe(0);
});

it('goes on as it did without SAM, with one that gives no answer, and says that a better cut is possible', async () => {
  const photo = photoOf(inside(CARD)), alone = await made({ photo, box: ROUND }), silent = await made({ photo, box: ROUND, sam: { byName: () => Promise.resolve(null), inBox: () => Promise.resolve(null) } });
  expect(alone.report.by).not.toBe('sam');
  expect(alone.say.at(-1)).toBe('With SAM 3.1 set up on this Mac a better cut is possible.');
  expect(silent.report).toEqual(alone.report);
  expect(silent.say.at(-1)).toMatch(/gave no answer/u);
  expect((await made({ photo: photoOf(), box: ROUND })).say).toEqual([]);
});

it('looks for the thing by its name where no box is given, and asks which one where several fit', async () => {
  const two: Box = { left: 20, top: 30, right: 80, bottom: 100 }, blocks = (size: Size, boxes: readonly Box[]): Uint8Array[] => boxes.map((box) => Uint8Array.from({ length: size.width * size.height }, (_, p) => (inside(box)((p % size.width) * W / size.width, Math.floor(p / size.width) * H / size.height) ? 255 : 0)));
  const named = (boxes: readonly Box[]): SamFinder => { const { inBox } = samSays((part) => byColor(part, red)); return { inBox, byName: (part) => Promise.resolve({ outlines: part.width / part.height === W / H ? blocks(part, boxes).map((alpha) => ({ alpha, score: 0.9 })) : [] }) }; };
  near((await made({ photo: photoOf(), sam: named([JAR]) })).report.box, JAR);
  const both = await cutOut({ photo: photoOf(() => false, (x, y) => inside(JAR)(x, y) || inside(two)(x, y)), thing: 'jar', find: seesAll, sam: named([JAR, two]) }, signal);
  expect(both).toMatchObject({ ok: false, say: expect.stringMatching(/^2 things in the photo can be “jar”: \[\d+, \d+, \d+, \d+\], \[\d+/u) as string });
});

it('gives way to the free finder where SAM took the ground for the thing, though the free cut is not clean either', async () => {
  const wide = ({ height, width }: Pixels): Uint8Array => Uint8Array.from({ length: width * height }, (_, p) => { const x = p % width / width, y = Math.floor(p / width) / height; return Math.min(x, y, 1 - x, 1 - y) > 0.09 ? 255 : 0; });
  // It stands a little past the box: a small doubt, against SAM's large one.
  const got = await made({ photo: photoOf(inside(CARD)), box: { ...ROUND, bottom: CARD.bottom - 6 }, sam: { ...samSays(wide, 0.9), byName: () => Promise.resolve(null) } });
  expect(got.report.by).toBe('finder');
  expect(got.report.doubt).toBeGreaterThan(0);
});
