/** The ways in which the app fills a place for cg.clear, called as the desk calls them: boards with dark joints, and a blue block on them. Which way is believed: python/test_clearing.py. */
import { beforeEach, expect, it, vi } from 'vitest';

import { clearCover } from '@/lib/automation/programBox/kit/clearMask';
import { patchesTold } from '@/lib/automation/programBox/kit/clearTold';
import { NoAnswer } from '@/lib/automation/askChain/types';
import { clearAway } from '@/lib/automation/askRoad/clearAway';

import type { DeskPicture } from '../pydesk/deskToolsPort';
import type { DeskLargeFill } from './deskLargeFill';
import { clearTool, judgeTool, markOn } from './pyDeskFill';
import { asPicture, maskIn } from './pyDeskPictures';

/** What the kit works out, counted. */
vi.mock('@/lib/automation/programBox/kit/clearMask', async (own) => { const all = await own<typeof import('@/lib/automation/programBox/kit/clearMask')>(); return { ...all, clearCover: vi.fn(all.clearCover) }; });
vi.mock('@/lib/automation/programBox/kit/clearTold', async (own) => { const all = await own<typeof import('@/lib/automation/programBox/kit/clearTold')>(); return { ...all, patchesTold: vi.fn(all.patchesTold) }; });
/** The chain, which a test may have break off. */
vi.mock('@/lib/automation/askRoad/clearAway', async (own) => { const all = await own<typeof import('@/lib/automation/askRoad/clearAway')>(); return { ...all, clearAway: vi.fn(all.clearAway) }; });
beforeEach(() => { vi.clearAllMocks(); });

const WIDE = 400, HIGH = 300, LEFT = 150, TOP = 90, RIGHT = 230, BOTTOM = 190, BOARD = 34;
const isIn = (x: number, y: number): boolean => x >= LEFT && x < RIGHT && y >= TOP && y < BOTTOM;
/** Light and dark boards from left to right, each with its own grain. */
const ground = (x: number, y: number): number[] => { const board = Math.floor(y / BOARD), grain = (x * 31 + y * 17 + board * 7) % 13 - 6 + 5 * Math.sin(x / 9 + board * 2), tone = y % BOARD < 3 ? 60 : 150 + (board * 53) % 40; return [tone + grain, tone * 0.78 + grain, tone * 0.55 + grain]; };
const painted = (color: (x: number, y: number) => readonly number[]): DeskPicture => { const data = new Uint8ClampedArray(WIDE * HIGH * 4); for (let p = 0; p < WIDE * HIGH; p += 1) data.set([...color(p % WIDE, Math.floor(p / WIDE)), 255], p * 4); return { width: WIDE, height: HIGH, data }; };
const photo = painted((x, y) => (isIn(x, y) ? [40, 70, 170] : ground(x, y))), bare = painted(ground);
const masked = (goes: (x: number, y: number) => boolean): DeskPicture => { const data = new Uint8ClampedArray(WIDE * HIGH); for (let p = 0; p < data.length; p += 1) if (goes(p % WIDE, Math.floor(p / WIDE))) data[p] = 255; return { width: WIDE / 4, height: HIGH, data }; };
const mask = masked(isIn);
/** The corner of four of these lies under the block: nothing around it says how they meet. */
const fields = painted((x, y) => { const tone = ((Math.floor(x / 37) + Math.floor(y / 41)) % 2 ? 210 : 70) + (x * 31 + y * 17) % 13 - 6; return isIn(x, y) ? [40, 70, 170] : [tone, tone * 0.8, tone * 0.6]; });

/** A large fill model that answers as the test wants it, and how often it was asked. */
const model = (draw: DeskLargeFill['draw'] | null): DeskLargeFill & { asked: number } => ({ asked: 0, isHere: () => draw !== null, draw(...given) { this.asked += 1; return draw ? draw(...given) : Promise.reject(new Error('Not asked.')); } });
type Way = 'around' | 'light' | 'exact';
interface Said { readonly isFilled: boolean; readonly isEven: boolean; readonly against: { readonly why: string; readonly much: number; readonly at: readonly number[] | null } | null; readonly larger: string }
const fill = async (way: Way, large: DeskLargeFill = model(null), of = photo, goes = mask): Promise<Said & { readonly made: Uint8Array | undefined; readonly isPassing: boolean | undefined; readonly args: object }> => {
  const asked = clearTool(large)({ way }, [of, goes])!, { blocks: [made], isPassing, value } = await asked.make([of, goes], new AbortController().signal);
  return { ...value as unknown as Said, made, isPassing, args: asked.args };
};
/** How far the place is from the ground that lies there in truth, against a place filled with the mean color of the ground. */
const off = (made: Uint8Array): number => {
  let own = 0, plain = 0;
  for (let y = TOP; y < BOTTOM; y += 1) for (let x = LEFT; x < RIGHT; x += 1) { const at = (y * WIDE + x) * 4; own += Math.abs(made[at]! - bare.data[at]!); plain += Math.abs(155 - bare.data[at]!); }
  return own / plain;
};
const farthest = (made: Uint8Array, of = photo): number => { let most = 0; for (let p = 0; p < WIDE * HIGH; p += 1) if ([0, 1, 2, 3].some((c) => made[p * 4 + c] !== of.data[p * 4 + c])) { const x = p % WIDE, y = Math.floor(p / WIDE); most = Math.max(most, LEFT - x, x - RIGHT + 1, TOP - y, y - BOTTOM + 1); } return most; };

it('goes on with boards and joints, and works out nothing there that nobody takes', async () => {
  const [around, exact] = [await fill('around'), await fill('exact')];
  for (const { against, isEven, larger, made } of [around, exact]) expect([against, isEven, larger, off(made!) < 0.5]).toEqual([null, false, 'lacking', true]);
  // The kit's own light is a whole fill, and what it says of a place is for its own programs.
  expect([vi.mocked(clearCover).mock.calls, vi.mocked(patchesTold).mock.calls]).toEqual([[], []]);
});

it('goes on with the light of even ground itself, and with none where nothing fits and nobody can draw', async () => {
  const wall = painted((x, y) => (isIn(x, y) ? [40, 70, 170] : [190, 180, 168].map((one) => one + 0.04 * x - 0.03 * y))), { against, isEven, made } = await fill('around', model(null), wall);
  expect([against, isEven]).toEqual([null, true]);
  for (const [x, y] of [[190, 140], [160, 100], [220, 180]] as const) expect(Math.abs(made![(y * WIDE + x) * 4]! - (190 + 0.04 * x - 0.03 * y))).toBeLessThan(2);
  // All but a narrow frame of it goes: there is too little left to go on from.
  const frame = masked((x, y) => x > 12 && x < WIDE - 12 && y > 12 && y < HIGH - 12), none = await fill('around', model(null), fields, frame);
  expect([none.isFilled, none.isEven, none.made]).toEqual([false, false, undefined]);
  expect(vi.mocked(clearCover)).not.toHaveBeenCalled();
});

it('changes nothing farther than four pixels from the mask, also where the thing glows past that', async () => {
  const glow = painted((x, y) => { const far = Math.max(LEFT - x, x - RIGHT + 1, TOP - y, y - BOTTOM + 1, 0), share = Math.max(0, 1 - far / 16); return ground(x, y).map((one, c) => one * (1 - share) + [40, 70, 170][c]! * share); });
  for (const of of [photo, glow]) expect([farthest((await fill('exact', model(null), of)).made!, of), farthest((await fill('light', model(null), of)).made!, of)]).toEqual([4, expect.any(Number) as number]);
  expect(farthest((await fill('light', model(null), glow)).made!, glow)).toBeLessThanOrEqual(4);
  // On a smooth wall the fill takes a strip of the thing along that the mask left out; here the mask says what goes.
  const wall = painted((x, y) => (isIn(x, y) || (x >= LEFT - 12 && x < LEFT && y >= TOP && y < BOTTOM) ? [40, 70, 170] : [190, 180, 168].map((one) => one + 0.04 * x - 0.03 * y)));
  expect(farthest((await fill('exact', model(null), wall)).made!, wall)).toBe(4);
});

it('gives a filling that shows, and says what speaks against it and where', async () => {
  for (const way of ['around', 'exact'] as const) {
    const { against, isFilled } = await fill(way, model(null), fields), [left, top, right, bottom] = against?.at ?? [];
    expect([isFilled, against?.why]).toEqual([true, 'a patch shows that fits nothing beside it']);
    expect([left! >= LEFT - 8, top! >= TOP - 8, right! <= RIGHT + 8, bottom! <= BOTTOM + 8]).toEqual([true, true, true, true]);
  }
});

it('judges a place that somebody else filled as the chain judges its own', async () => {
  const judge = async (of: DeskPicture, made: DeskPicture): Promise<unknown> => (await judgeTool({}, [of, mask, made])!.make([of, mask, made], new AbortController().signal)).value.against;
  expect(await judge(photo, bare)).toBeNull();
  const { against, made } = await fill('exact', model(null), fields);
  expect([against?.at, await judge(fields, { ...fields, data: Uint8ClampedArray.from(made!) })]).toEqual([expect.any(Array), against]);
  for (const given of [[photo, mask], [photo, mask, mask], [photo, bare, bare], [photo, mask, bare, bare]]) expect(judgeTool({}, given)).toBeNull();
  expect(judgeTool({ way: 'exact' }, [photo, mask, bare])).toBeNull();
});

it('says where the light alone is laid that the pattern is missing', async () => {
  const { against, made } = await fill('light');
  expect(against?.why).toBe('the pattern of the ground is missing in it');
  // It shows over all of the place: more than two faults of a filling that has a pattern.
  expect(against!.much).toBeGreaterThan(2);
  expect(off(made!)).toBeGreaterThan(0.5);
});

it('lets the large model draw where it is here, and keeps its own filling where that is the better one', async () => {
  const without = await fill('exact'), pink = model((view) => Promise.resolve(Uint8ClampedArray.from(view, (_, at) => [230, 20, 200, 255][at % 4]!)));
  const beside = await fill('exact', pink);
  expect([pink.asked > 0, beside.larger, Buffer.compare(beside.made!, without.made!)]).toEqual([true, 'here', 0]);
  expect(beside.args).not.toEqual(without.args);
  // Whether it is here is told of each way, for cg draws a place with it too.
  for (const way of ['around', 'light', 'exact'] as const) expect([(await fill(way)).larger, (await fill(way, pink)).larger]).toEqual(['lacking', 'here']);
  // In the Mac app nobody can bring it. An answer that was kept beside a command line is none there, for it says how.
  const never = await fill('exact', { ...model(null), canBring: false });
  expect([never.larger, Buffer.compare(never.made!, without.made!)]).toEqual(['none', 0]);
  expect(never.args).not.toEqual(without.args);
});

it('hands on the error of a chain that broke off, for the record and not for the cell, and none where it only found no way', async () => {
  const asked = clearTool(model(null))({ way: 'around' }, [photo, mask])!, ask = () => asked.make([photo, mask], new AbortController().signal), fault = new TypeError('There is no such part.');
  vi.mocked(clearAway).mockRejectedValueOnce(fault).mockRejectedValueOnce(undefined).mockRejectedValueOnce(new NoAnswer('No finder is asked here.'));
  const [broken, unnamed, refused, whole] = [await ask(), await ask(), await ask(), await ask()];
  expect([broken.value.isFilled, broken.blocks, broken.broke]).toEqual([false, [], fault]);
  expect([unnamed.value.isFilled, unnamed.blocks, unnamed.broke instanceof Error]).toEqual([false, [], true]);
  expect([refused.value.isFilled, 'broke' in refused, whole.value.isFilled, 'broke' in whole]).toEqual([false, false, true, false]);
});

it('asks a model that does not run once, goes on without it and says so', async () => {
  // Two blocks are two views.
  const other = (x: number, y: number): boolean => x >= 300 && x < 350 && y >= TOP && y < BOTTOM, both = (x: number, y: number): boolean => isIn(x, y) || other(x, y), two = painted((x, y) => (both(x, y) ? [40, 70, 170] : ground(x, y))), goes = masked(both);
  const idle = model(() => Promise.resolve(null)), broken = model(() => Promise.reject(new Error('It is damaged.')));
  const [without, , stuck] = [await fill('exact', model(null), two, goes), await fill('exact', idle, two, goes), await fill('exact', broken, two, goes)];
  // Each time could take as long as the desk waits.
  expect([idle.asked > 1, broken.asked]).toEqual([true, 1]);
  expect([Buffer.compare(stuck.made!, without.made!), stuck.larger, stuck.isPassing, without.isPassing]).toEqual([0, 'stuck', true, false]);
});

it('marks on a copy of any size what the mask marks in the photo, to the very edge of it', () => {
  const places = [isIn, (x: number, y: number) => x < 3 && y > 290, (x: number, y: number) => x === WIDE - 1 && y === 0, (x: number, y: number) => (x - 200) ** 2 + (y - 150) ** 2 < 40, () => true, () => false];
  for (const goes of places) for (const [width, height] of [[WIDE, HIGH], [137, 103], [40, 30], [801, 601]] as const) {
    const place = masked(goes), by = Math.max(1, Math.round(4 * width / WIDE)), plain = new Uint8Array(width * height);
    for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) if (goes(x, y)) {
      const u = Math.min(width - 1, Math.floor((x + 0.5) * width / WIDE)), v = Math.min(height - 1, Math.floor((y + 0.5) * height / HIGH));
      for (let b = Math.max(0, v - by); b <= Math.min(height - 1, v + by); b += 1) plain.fill(1, b * width + Math.max(0, u - by), b * width + Math.min(width, u + by + 1));
    }
    expect(Buffer.compare(markOn({ width, height, data: new Uint8ClampedArray() }, maskIn(asPicture(photo), place)), plain)).toBe(0);
  }
});
