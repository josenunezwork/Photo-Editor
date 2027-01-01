/** Which model cuts, and what is said of it. The models are played by stand-ins that see certain places of a small drawn photo; the real ones: deskCutters.test.ts. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { tellsOfLight } from '@/lib/automation/cutTool/cutReport';
import type { WordFinds } from '@/lib/segmentation/findNamedThing';

import { deskCutter, type CutAsked, type DeskCut } from './pyDeskCutter';

const WIDE = 240, HIGH = 200, GB = 2 ** 30, signal = new AbortController().signal;
type Place = readonly [number, number, number, number];
/** A boot, a strip of the ground beside it, a pale label on it, a pale pane and a dial in it, a mark that hangs over its rim, a bead on a thread, and a haze around it, which is half seen. */
const BODY: Place = [60, 30, 180, 140], FOOT: Place = [70, 139, 110, 170], STRIP: Place = [180, 30, 215, 140], LABEL: Place = [105, 70, 135, 95], /** So large that the ground lies right behind its rim. */ PANE: Place = [84, 54, 156, 116], DIAL: Place = [84, 54, 156, 116], MARK: Place = [165, 60, 205, 90], HAZE: Place = [56, 26, 184, 144], THREAD: Place = [180, 62, 191, 64], BEAD: Place = [190, 60, 197, 67], TAG: Place = [186, 60, 193, 67], KNOB: Place = [118, 144, 125, 151], ALL = [BODY, FOOT];
/** What a model sees. */
type Sees = readonly Place[] | 'not here' | 'breaks';
const now = { strong: [BODY] as Sees, usual: ALL as Sees, sam: ALL as readonly Place[], isStrongHere: true, free: 64 * GB, isSilent: false }, asked = { strong: 0, usual: 0, sam: 0, rested: 0, first: '' };
/** Each place has a shade of its own, the strip, the label and the pane one that nobody else can tell from the ground: so a stand-in knows it again in any part of the photo. */
const COLORS = new Map<Place, readonly number[]>([[BODY, [50, 70, 130]], [FOOT, [50, 70, 138]], [STRIP, [214, 208, 199]], [LABEL, [214, 208, 197]], [PANE, [214, 207, 198]], [DIAL, [228, 222, 212]], [MARK, [190, 50, 40]], [HAZE, [180, 180, 190]], [THREAD, [50, 70, 126]], [BEAD, [188, 52, 40]], [TAG, [188, 54, 40]], [KNOB, [188, 56, 40]]]), GROUND = [214, 208, 198];
const drawn = (has: readonly Place[], ground: (x: number, y: number) => readonly number[] = () => GROUND): Pixels => ({ width: WIDE, height: HIGH, data: Uint8ClampedArray.from({ length: WIDE * HIGH * 4 }, (_, n) => {
  const p = n >> 2, x = p % WIDE, y = Math.floor(p / WIDE), place = has.findLast(([x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1);
  return n % 4 === 3 ? 255 : (place ? COLORS.get(place)! : ground(x, y))[n % 4]!;
}) }), photo = drawn([BODY, FOOT, STRIP]);
function look(sees: Sees, part: Pixels): Uint8Array {
  if (sees === 'breaks') throw new Error('The graphics chip of this Mac does not run it.');
  if (sees === 'not here') throw new NoAnswer('The cut-out model is not on this Mac.');
  return Uint8Array.from({ length: part.width * part.height }, (_, p) => { const seen = sees.find((place) => COLORS.get(place)!.every((value, c) => part.data[p * 4 + c] === value)); return seen ? seen === HAZE ? 128 : 255 : 0; });
}
vi.mock('../ask/askBox', () => ({ macTools: () => ({ cutout: (part: Pixels) => { asked.usual += 1; asked.first ||= 'usual'; return Promise.resolve().then(() => look(now.usual, part)); }, lacksCutter: () => now.usual === 'not here', close: () => undefined }) }));
vi.mock('./deskCutters', () => ({ usualMask: null, strongMask: (part: Pixels) => { asked.strong += 1; asked.first ||= 'strong'; return Promise.resolve().then(() => ({ width: part.width, height: part.height, alpha: look(now.strong, part) })); } }));
vi.mock('./strongCutterFiles', () => ({ isStrongCutterHere: () => now.isStrongHere }));
vi.mock('./freeMemory', () => ({ freeMemory: () => now.free }));
vi.mock('./largeModels', () => ({ restModels: () => { asked.rested += 1; return Promise.resolve(); } }));
/** It knows the thing with its foot, unless a test says what else it sees. */
const answer = (finds: () => WordFinds): Promise<WordFinds | null> => { asked.sam += 1; return Promise.resolve(now.isSilent ? null : finds()); };
const sam = { byName: (part: Pixels) => answer(() => ({ outlines: [{ alpha: look(now.sam, part), score: 0.99 }] })), inBox: (part: Pixels) => answer(() => { const one = { alpha: look(now.sam, part), score: 0.99 }; return { outlines: [one, one, one] }; }) };

let masks = '';
beforeEach(() => { masks = mkdtempSync(join(tmpdir(), 'py-cutter-')); Object.assign(now, { strong: [BODY], usual: ALL, sam: ALL, isStrongHere: true, free: 64 * GB, isSilent: false }); Object.assign(asked, { strong: 0, usual: 0, sam: 0, rested: 0, first: '' }); });
afterEach(() => { rmSync(masks, { recursive: true, force: true }); });
const ANYTHING: CutAsked = { box: undefined, thing: null, isNamed: false }, NAMED: CutAsked = { box: { left: 60, top: 30, right: 180, bottom: 170 }, thing: 'the boot', isNamed: true };
const hasFoot = ({ cover }: DeskCut): boolean => cover[155 * WIDE + 90]! > 200, hasBody = ({ cover }: DeskCut): boolean => cover[80 * WIDE + 120]! > 200;

it('cuts with the stronger one and adds the part that only the usual one saw, with its place; nobody else is asked', async () => {
  const made = await deskCutter(masks, sam).cut(photo, ANYTHING, signal);
  // The usual one needs more memory: it comes while the least has been made of the photo.
  expect([hasBody(made), hasFoot(made), made.isPassing, asked.sam, asked.first]).toEqual([true, true, false, 0, 'usual']);
  expect(made.doubt).toMatch(/Only one of the two cut-out models saw the parts at \(\d+, 1[34]\d, 1[01]\d, 1[67]\d\)/u);
  // So large a part is worth a look.
  expect(made.isSure).toBe(false);
});

it('cuts out the boot of which the stronger one saw only a mark, says so, and is not sure; nobody else is asked', async () => {
  Object.assign(now, { strong: [MARK], usual: [BODY, MARK] });
  const made = await deskCutter(masks, sam).cut(drawn([BODY, MARK]), ANYTHING, signal);
  expect([hasBody(made), made.isSure, made.isRefused, asked.sam]).toEqual([true, false, false, 0]);
  expect(made.doubt).toMatch(/^At first only something smaller was seen, at \(16\d, \d\d, 20\d, \d\d\)/u);
});

it('leaves no pale label in doubt that both models saw as solid, and one that the usual one saw as open', async () => {
  const labelled = drawn([BODY, LABEL]), cut = (usual: readonly Place[]) => { Object.assign(now, { strong: [BODY, LABEL], usual }); return deskCutter(mkdtempSync(join(masks, 'of-')), null).cut(labelled, ANYTHING, signal); };
  const told = { isSure: false, doubt: expect.stringContaining('hole or its own print') as string };
  expect(await cut([BODY, LABEL])).toMatchObject({ isSure: true, doubt: '' });
  expect(await cut([BODY])).toMatchObject({ ...told, anew: { redrawn: told, seenAlike: { isSure: true, doubt: '' } } });
  // With one model alone the network that sees the same is only the second, and both can take the ground in a ring for a part of it.
  now.isStrongHere = false;
  expect(await cut([BODY, LABEL])).toMatchObject({ ...told, anew: { redrawn: told, seenAlike: told, isSettled: false } });
});

it('opens a pane that the stronger one filled, where the ground’s light goes on in it, and says so', async () => {
  Object.assign(now, { strong: [BODY, PANE], usual: [BODY] });
  const made = await deskCutter(masks, null).cut(drawn([BODY, PANE]), ANYTHING, signal);
  expect([hasBody(made), made.cover[40 * WIDE + 120], made.isSure]).toEqual([false, 255, false]);
  expect(made.doubt).toContain('saw the ground through the thing at (8');
});

it('counts a cut of one model as settled where the light told a pale face from the ground, for a network would open that again', async () => {
  Object.assign(now, { isStrongHere: false, usual: [BODY] });
  const cut = (face: Place) => deskCutter(mkdtempSync(join(masks, 'of-')), null).cut(drawn([BODY, face]), ANYTHING, signal), middle = (made: DeskCut) => made.cover[85 * WIDE + 120];
  const face = await cut(DIAL), open = await cut(PANE);
  expect([middle(face), tellsOfLight(face.anew.redrawn.doubt), face.anew.isSettled, face.anew.seenAlike]).toEqual([255, true, true, face.anew.redrawn]);
  expect([middle(open), tellsOfLight(open.doubt), open.anew.isSettled]).toEqual([0, false, false]);
});

it.each([['a bead on a thread', [THREAD, BEAD], 190, [BODY]], ['a tag whose thread nobody sees', [TAG], 186, [BODY]], ['a tag on a thing that the usual one did not see,', [TAG], 186, []]] as const)('keeps %s that only the stronger one saw, says where it is, and is not sure', async (_, more, left, usual) => {
  Object.assign(now, { strong: [BODY, ...more], usual });
  const made = await deskCutter(masks, null).cut(drawn([BODY, ...more]), ANYTHING, signal), told = /At \((\d+), (\d+), (\d+), (\d+)\) something small hangs on a hair or on nothing/u.exec(made.doubt)?.slice(1).map(Number) ?? [];
  expect([made.cover[63 * WIDE + left + 3], made.isSure, made.isRefused]).toEqual([255, false, false]);
  // The third one is of the stronger one's family, and sees the same spots.
  expect(made.anew.seenAlike).toEqual({ doubt: expect.stringContaining('something small hangs') as string, isSure: false });
  [left, 60, left + 7, 67].forEach((side, n) => { expect(Math.abs(told[n]! - side), made.doubt).toBeLessThanOrEqual(1); });
});

it('tells of a ground of many colors and is sure all the same, as long as both models drew the same thing', async () => {
  const many = [[200, 60, 50], [60, 160, 70], [230, 200, 60], [60, 190, 200], [170, 80, 190], [240, 150, 70]], landscape = drawn([BODY, STRIP], (x, y) => many[(Math.floor(x / 20) + 2 * Math.floor(y / 20)) % many.length]!);
  const cut = (usual: readonly Place[]) => { Object.assign(now, { strong: [BODY], usual }); return deskCutter(mkdtempSync(join(masks, 'of-')), null).cut(landscape, ANYTHING, signal); };
  const alike = await cut([BODY]), unlike = await cut([BODY, STRIP]);
  expect([alike.isSure, unlike.isSure]).toEqual([true, false]);
  for (const { doubt } of [alike, unlike]) expect(doubt).toContain('Other things lie against');
});

it('goes on with the usual one where the stronger one does not run, asks it once, says so of each cut, is sure of none and keeps none', async () => {
  now.strong = 'breaks';
  const cutter = deskCutter(masks, null);
  expect(cutter.isBroken()).toBe(false);
  for (const how of [ANYTHING, NAMED, ANYTHING]) expect(await cutter.cut(photo, how, signal)).toMatchObject({ isRefused: false, isPassing: true, isSure: false, doubt: expect.stringContaining('made with the smaller cut-out model') as string });
  expect(hasFoot({ cover: await cutter.cover(photo, signal) } as DeskCut)).toBe(true);
  expect([asked.strong, cutter.isBroken()]).toEqual([1, true]);
});

it('cuts with the stronger one alone where the usual one is not on this Mac, and says so where neither is', async () => {
  now.usual = 'not here';
  const made = await deskCutter(masks, null).cut(photo, ANYTHING, signal);
  expect([hasBody(made), hasFoot(made), made.anew.isSettled]).toEqual([true, false, false]);
  now.isStrongHere = false;
  const cutter = deskCutter(masks, null);
  await expect(cutter.cut(photo, ANYTHING, signal)).rejects.toThrow('The cut-out model is not on this Mac.');
  await expect(cutter.cover(photo, signal)).rejects.toThrow(NoAnswer);
  expect(cutter.lacks()).toBe(true);
});

it('asks SAM about each cut where the stronger one is not here, for the usual one alone loses a pale sole without a sign; but only with room for it', async () => {
  Object.assign(now, { isStrongHere: false, usual: [BODY] });
  expect(hasFoot(await deskCutter(masks, sam).cut(photo, ANYTHING, signal))).toBe(true);
  expect(asked.sam).toBeGreaterThan(0);
  Object.assign(asked, { sam: 0 });
  now.free = 11 * GB;
  const made = await deskCutter(masks, sam).cut(photo, ANYTHING, signal);
  expect([asked.sam, hasFoot(made), made.isPassing, made.isSure]).toEqual([0, false, true, false]);
  expect(made.doubt).toContain('Nobody looked for a part that may be missing: that takes 12 GB of free memory.');
  expect([made.anew.redrawn.isSure, made.anew.seenAlike]).toEqual([false, made.anew.redrawn]);
});

it('always asks SAM about a thing that was named, also with little room', async () => {
  now.free = GB;
  const made = await deskCutter(masks, sam).cut(photo, NAMED, signal);
  expect([asked.sam > 0, hasFoot(made), made.isPassing, asked.usual]).toEqual([true, true, false, 0]);
  expect(made.doubt).not.toContain('Nobody looked');
});

it('says so of a cut that SAM was asked about and did not answer, is not sure of it and does not keep it', async () => {
  now.isSilent = true;
  for (const [how, own] of [[NAMED, {}], [ANYTHING, { strong: [BODY, STRIP] }], [ANYTHING, { isStrongHere: false }]] as const) {
    Object.assign(now, { strong: [BODY], isStrongHere: true, ...own });
    const made = await deskCutter(masks, sam).cut(photo, how, signal);
    expect([hasBody(made), made.isSure, made.isPassing]).toEqual([true, false, true]);
    expect(made.doubt).toContain('It was made without the finder that goes by words, for that one did not answer this time');
  }
});

it('has a second word on each cut, in which nothing is said of an edge that is drawn anew, and all else stays', async () => {
  const cut = (of: Pixels, strong: Sees, usual = strong) => { Object.assign(now, { strong, usual }); return deskCutter(mkdtempSync(join(masks, 'of-')), null).cut(of, ANYTHING, signal); };
  const hazy = await cut(drawn([HAZE, BODY]), [HAZE, BODY]), foot = await cut(photo, [BODY], ALL), mark = await cut(drawn([BODY, MARK]), [MARK], [BODY, MARK]), open = await cut(drawn([BODY, PANE]), [BODY, PANE], [BODY]);
  expect([hazy.isSure, hazy.doubt, hazy.anew.redrawn]).toEqual([false, expect.stringMatching(/^A part of its rim fades out[^.]*\.$/u), { doubt: '', isSure: true }]);
  // A third one that sees the same settles what only one of the two saw. What the person meant it cannot know.
  expect([foot.isSure, foot.anew]).toEqual([false, { redrawn: { doubt: expect.stringContaining('Only one of the two cut-out models saw the parts') as string, isSure: false }, seenAlike: { doubt: '', isSure: true }, isSettled: true }]);
  expect(mark.anew.seenAlike).toEqual({ doubt: expect.stringMatching(/^At first only something smaller was seen/u) as string, isSure: false });
  // A pale part in the color of the ground is open to that one, too.
  expect(open.anew.seenAlike).toEqual({ doubt: expect.stringContaining('saw the ground through the thing at') as string, isSure: false });
});

it('takes the cut of the usual one where the stronger one sees nothing', async () => {
  Object.assign(now, { strong: [], usual: ALL });
  const made = await deskCutter(masks, null).cut(photo, ANYTHING, signal);
  expect([hasBody(made), hasFoot(made), made.isRefused, made.anew.isSettled]).toEqual([true, true, false, false]);
});

it('asks SAM about what the two cuts leave in doubt, and says so where there is no room for it', async () => {
  // The stronger one takes a strip of the ground along, where no edge is.
  Object.assign(now, { strong: [BODY, STRIP], usual: [BODY] });
  expect((await deskCutter(masks, sam).cut(photo, ANYTHING, signal)).isPassing).toBe(false);
  expect(asked.sam).toBeGreaterThan(0);
  Object.assign(asked, { sam: 0 });
  now.free = GB;
  const made = await deskCutter(masks, sam).cut(photo, ANYTHING, signal);
  expect([asked.sam, made.isPassing, made.isSure]).toEqual([0, true, false]);
  expect(made.doubt).toContain('Nobody looked');
});

it('keeps the small part that only SAM did not see, and says where it is', async () => {
  Object.assign(now, { strong: [BODY, STRIP, KNOB], usual: [BODY, KNOB] });
  const made = await deskCutter(masks, sam).cut(drawn([BODY, STRIP, KNOB]), ANYTHING, signal);
  expect([asked.sam > 0, made.cover[147 * WIDE + 121], made.cover[80 * WIDE + 200], made.isSure]).toEqual([true, 255, 0, false]);
  expect(made.doubt).toMatch(/At \(11[789], 14[345], 12[456], 15[012]\) something small hangs/u);
});

it('keeps what the two models settled between them where SAM saw less than they did', async () => {
  Object.assign(now, { strong: [BODY, STRIP], usual: ALL, sam: [LABEL] });
  const made = await deskCutter(masks, sam).cut(drawn([BODY, FOOT, STRIP, LABEL]), ANYTHING, signal);
  expect([asked.sam > 0, made.cover[50 * WIDE + 80], hasFoot(made), made.isSure]).toEqual([true, 255, true, false]);
  expect(made.doubt).toContain('Only one of the two cut-out models saw the parts at');
});

it('asks SAM about print that lies apart, and not about a rack of rods, which it draws too full', async () => {
  const rods = [60, 90, 120, 150, 180].map((x): Place => [x, 30, x + 3, 140]), held: Place[] = [...rods, [60, 30, 183, 33], [60, 137, 183, 140]], plate: Place = [60, 30, 183, 140];
  for (const place of held) COLORS.set(place, COLORS.get(BODY)!);
  COLORS.set(plate, COLORS.get(LABEL)!);
  const times = async (has: readonly Place[]): Promise<number> => { Object.assign(now, { strong: has, usual: [plate, ...has] }); asked.sam = 0; await deskCutter(masks, sam).cut(drawn([plate, ...has]), ANYTHING, signal); return asked.sam; };
  expect([await times(held), await times(rods) > 0]).toEqual([0, true]);
});

it('lets the models give their memory back after a large photo, and keeps them for the next small one', async () => {
  const cutter = deskCutter(masks, null);
  await cutter.cut(photo, ANYTHING, signal);
  expect(asked.rested).toBe(0);
  // It came cut out, so that no model has to look at it here.
  await cutter.cut({ width: 6000, height: 4000, data: new Uint8ClampedArray(6000 * 4000 * 4) }, ANYTHING, signal);
  expect(asked.rested).toBe(1);
});
