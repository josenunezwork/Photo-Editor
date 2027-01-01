/** cg.clear on a ground that is not even, called as the desk calls it, without its Python: boards with dark joints, and a blue block with a soft shadow on them. */
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

import { loadHandImage } from '../../../scripts/hand/io';
import type { DeskPicture } from '../pydesk/deskToolsPort';
import type { DeskLargeFill } from './deskLargeFill';
import { clearTool } from './pyDeskFill';

const WIDE = 400, HIGH = 300, LEFT = 150, TOP = 90, RIGHT = 230, BOTTOM = 190, BOARD = 34;
const isIn = (x: number, y: number, by = 0): boolean => x >= LEFT - by && x < RIGHT + by && y >= TOP - by && y < BOTTOM + by;
/** Light and dark boards from left to right, each with its own grain. */
const ground = (x: number, y: number): number[] => { const board = Math.floor(y / BOARD), grain = (x * 31 + y * 17 + board * 7) % 13 - 6 + 5 * Math.sin(x / 9 + board * 2), tone = y % BOARD < 3 ? 60 : 150 + (board * 53) % 40; return [tone + grain, tone * 0.78 + grain, tone * 0.55 + grain]; };
const painted = (color: (x: number, y: number) => readonly number[]): DeskPicture => { const data = new Uint8ClampedArray(WIDE * HIGH * 4); for (let p = 0; p < WIDE * HIGH; p += 1) data.set([...color(p % WIDE, Math.floor(p / WIDE)), 255], p * 4); return { width: WIDE, height: HIGH, data }; };
const photo = painted((x, y) => (isIn(x, y) ? [40, 70, 170] : ground(x, y))), bare = painted(ground);
const mask = ((): DeskPicture => { const data = new Uint8ClampedArray(WIDE * HIGH); for (let p = 0; p < data.length; p += 1) if (isIn(p % WIDE, Math.floor(p / WIDE))) data[p] = 255; return { width: WIDE / 4, height: HIGH, data }; })();

const absent: DeskLargeFill = { isHere: () => false, draw: () => Promise.reject(new Error('Not asked.')) };
const call = async (large: DeskLargeFill, shadow: boolean, of = photo, cover = mask): Promise<{ readonly ok: unknown; readonly why: string; readonly isPassing: boolean | undefined; readonly made: Uint8Array; readonly args: object }> => {
  const asked = clearTool(large)({ shadow }, [of, cover])!, { blocks: [made], isPassing, value: { ok, why } } = await asked.make([of, cover], new AbortController().signal);
  return { ok, why: String(why), isPassing, made: made!, args: asked.args };
};
/** How far the place is from the ground that lies there in truth, against a place filled with the mean color of the ground. */
const off = (made: Uint8Array, by = 0): number => {
  let own = 0, plain = 0;
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) if (isIn(x, y, by)) { const at = (y * WIDE + x) * 4; own += Math.abs(made[at]! - bare.data[at]!); plain += Math.abs(155 - bare.data[at]!); }
  return own / plain;
};
const farthest = (made: Uint8Array): number => { let most = 0; for (let p = 0; p < WIDE * HIGH; p += 1) if ([0, 1, 2, 3].some((c) => made[p * 4 + c] !== photo.data[p * 4 + c])) { const x = p % WIDE, y = Math.floor(p / WIDE); most = Math.max(most, LEFT - x, x - RIGHT + 1, TOP - y, y - BOTTOM + 1); } return most; };

it('goes on with boards and joints, and says how a better fill comes to this Mac', async () => {
  const { made, ok, why } = await call(absent, true);
  expect([ok, off(made) < 0.5]).toEqual([true, true]);
  expect(why).toMatch(/^The ground there is not even.*npm run desk:models/u);
});

it('changes nothing farther than four pixels from the mask where the shadow is to stay', async () => {
  const { made, ok } = await call(absent, false);
  expect([ok, off(made) < 0.5, farthest(made)]).toEqual([true, true, 4]);
});

it('asks the large model where it is here, and goes on without it where it does not run', async () => {
  let asked = 0;
  const broken: DeskLargeFill = { isHere: () => true, draw: () => { asked += 1; return Promise.reject(new Error('It is damaged.')); } }, [without, stuck] = [await call(absent, true), await call(broken, true)];
  // Once is enough: each time could take as long as the desk waits.
  expect(asked).toBe(1);
  expect([Buffer.compare(stuck.made, without.made), stuck.isPassing, without.isPassing]).toEqual([0, true, false]);
  expect(stuck.why).toContain('did not run');
  expect(stuck.args).not.toEqual(without.args);
});

it('says of a place with no ground around it that it is only filled softly', async () => {
  const wide = painted((x, y) => (x > 12 && x < WIDE - 12 && y > 12 && y < HIGH - 12 ? [40, 70, 170] : ground(x, y))), cover: DeskPicture = { ...mask, data: new Uint8ClampedArray(mask.data.length) };
  for (let p = 0; p < WIDE * HIGH; p += 1) { const x = p % WIDE, y = Math.floor(p / WIDE); if (x > 12 && x < WIDE - 12 && y > 12 && y < HIGH - 12) cover.data[p] = 255; }
  const { ok, why } = await call(absent, true, wide, cover);
  expect(ok).toBe(false);
  expect(why).toMatch(/only filled softly/u);
});

it('leaves no patch of light where the sea and the sand pass for the shadow of somebody far off', async () => {
  const { data, height, width } = loadHandImage(resolve(import.meta.dirname, '../../../src/ui/hub/samples/sample-photo-dog.jpg')).photo, beach: DeskPicture = { width, height, data: data as DeskPicture['data'] };
  // She is marked by an ellipse, as a program marks somebody it sees.
  const wide = Math.ceil(width / 4), cover = new Uint8ClampedArray(wide * 4 * height);
  for (let y = 359; y < 610; y += 1) for (let x = 552; x < 653; x += 1) if (((x - 602) / 50) ** 2 + ((y - 484) / 125) ** 2 <= 1) cover[y * wide * 4 + x] = 255;
  const { made } = await call(absent, true, beach, { width: wide, height, data: cover }), light = (from: number, to: number, y: number): number => { let sum = 0; for (let x = from; x < to; x += 1) sum += made[(y * width + x) * 4]! + made[(y * width + x) * 4 + 1]! + made[(y * width + x) * 4 + 2]!; return sum / (to - from) / 3; };
  // The low sky and the sea go on from side to side.
  for (let y = 400; y < 490; y += 5) expect(Math.abs(light(570, 634, y) - (light(480, 530, y) + light(675, 725, y)) / 2), `in row ${y.toString()}`).toBeLessThan(9);
}, 30_000);
