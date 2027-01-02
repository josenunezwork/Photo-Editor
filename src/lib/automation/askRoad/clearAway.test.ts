import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { groundStep, type GroundSteps } from '@/lib/fill/groundStep';
import { fillSmooth } from '@/lib/fill/smoothFill';

import { clearAway, filledIn, isOnePiece } from './clearAway';
import type { ClearAsk, ToolPorts } from './contract';
import { wipedLine } from './fillFaults';

vi.mock('./fillFaults', { spy: true });

const WIDE = 240, HIGH = 160, GROUND = [150, 120, 90], THING = [30, 60, 170];
/** A blue block from 100, 60 to 140, 100 on a brown ground with a little grain, and a red one that touches it on the right. */
const photo = (): Pixels => {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  for (let p = 0; p < WIDE * HIGH; p += 1) { const x = p % WIDE, y = Math.floor(p / WIDE), grain = (x * 7 + y * 13) % 5, isIn = y >= 60 && y < 100; data.set([...(isIn && x >= 100 && x < 140 ? THING : isIn && x >= 140 && x < 180 ? [190, 30, 30] : GROUND.map((one) => one + grain)), 255], p * 4); }
  return { width: WIDE, height: HIGH, data };
};
const fill: NonNullable<ToolPorts['fill']> = ({ data }, roles) => { const out = data.slice(); roles.forEach((role, p) => { if (role === FILL_HOLE) out.set([...GROUND, 255], p * 4); }); return Promise.resolve(out); };
const sees = (is: (r: number, b: number) => boolean): ToolPorts['cutout'] => ({ data, height, width }) => Promise.resolve(Uint8Array.from({ length: width * height }, (_, p) => (is(data[p * 4]!, data[p * 4 + 2]!) ? 255 : 0)));
const clear = (over: Partial<ClearAsk>, ports: Partial<ToolPorts> = {}): ReturnType<typeof clearAway> => clearAway({ photo: photo(), places: [], things: [], keep: [], ...over }, { cutout: sees(() => false), fill, ...ports } as ToolPorts, new AbortController().signal);
const exact = ({ data }: Pixels, x: number, y: number): number[] => [...data.subarray((y * WIDE + x) * 4, (y * WIDE + x) * 4 + 3)];
/** Ground is told by its color: a filling gets the light and the grain of what lies around it. */
const at = (of: Pixels, x: number, y: number): number[] => { const color = exact(of, x, y); return color.every((one, c) => one >= GROUND[c]! && one <= GROUND[c]! + 4) ? GROUND : color; };
/** Drawn by eye: some pixels short of the block at its left and top. */
const SHORT = [103, 63, 139, 63, 139, 99, 103, 99, 103, 80];

it('takes the rim that an outline left out, and lets the thing beside it stand', async () => {
  const done = await clear({ places: [SHORT], keep: [[140, 58, 182, 102]] });
  if (!done.ok) throw new Error(done.say);
  expect([at(done.made, 101, 80), at(done.made, 120, 61), at(done.made, 150, 80), at(done.made, 20, 20)]).toEqual([GROUND, GROUND, [190, 30, 30], at(photo(), 20, 20)]);
});

it('goes on from no thing that is named as staying', async () => {
  const seen = vi.fn(fill);
  await clear({ places: [SHORT], keep: [[140, 58, 182, 102]] }, { fill: seen });
  const [part, roles] = seen.mock.calls[0]!, count = (role: number): number => roles.reduce((sum, is, p) => sum + Number(is === role && part.data[p * 4]! > 180), 0);
  expect([count(FILL_KNOWN), count(FILL_IGNORED) > 1000]).toEqual([0, true]);
});

it('keeps the filling that is most like the ground around it', async () => {
  let times = 0;
  // Of its two marks the first gets a green filling.
  const bad: typeof fill = async (part, roles, signal) => { times += 1; const out = (await fill(part, roles, signal))!; if (times === 1) roles.forEach((role, p) => { if (role === FILL_HOLE) out.set([40, 200, 40, 255], p * 4); }); return out; };
  const done = await clear({ places: [SHORT], keep: [[140, 58, 182, 102]] }, { fill: bad, cutout: sees((r, b) => b > r) });
  if (!done.ok) throw new Error(done.say);
  expect([times > 1, at(done.made, 120, 80)]).toEqual([true, GROUND]);
});

it('takes the next filling where a line of the photo went beside the place, and none where one goes each time', async () => {
  const ask = { places: [SHORT], keep: [[140, 58, 182, 102]] }, wiped = { what: 'edge', at: [90, 50, 150, 110] } as const, looks = vi.mocked(wipedLine);
  looks.mockReturnValueOnce(wiped);
  const next = await clear(ask);
  looks.mockReturnValue(wiped);
  const none = await clear(ask);
  looks.mockReset();
  expect([next.ok, none.ok, !none.ok && none.say.includes('a straight edge breaks')]).toEqual([true, false, true]);
});

it('gives a filling that shows to who asks to see it, with what speaks against it and where', async () => {
  const green: typeof fill = async (part, roles, signal) => { const out = (await fill(part, roles, signal))!; roles.forEach((role, p) => { if (role === FILL_HOLE) out.set([(p * 37) % 200, 200, (p * 91) % 200, 255], p * 4); }); return out; };
  const [quiet, shown] = [await clear({ places: [SHORT] }, { fill: green }), await clear({ places: [SHORT], isShown: true }, { fill: green })];
  if (quiet.ok || shown.ok || !shown.almost) throw new Error('It passed for sound.');
  expect([quiet.almost, shown.say === quiet.say]).toEqual([undefined, true]);
  const { at: { bottom, left, right, top }, made, why } = shown.almost;
  const unlike = [110, 120, 130].reduce((sum, x) => sum + exact(made, x, 80).reduce((most, one, c) => Math.max(most, Math.abs(one - GROUND[c]!)), 0), 0) / 3;
  expect([unlike > 20, exact(made, 20, 20), why, left >= 90 && right <= 150 && top >= 50 && bottom <= 110]).toEqual([true, exact(photo(), 20, 20), 'a patch shows that fits nothing beside it', true]);
});

it('says that a picture is needed where the ground cannot go on', async () => {
  const nothing = await clear({ places: [SHORT] }, { fill: undefined }), all = await clear({ places: [[0, 0, WIDE, HIGH - 20]] }), little = await clear({ places: [SHORT] }, { fill: () => Promise.resolve(null) });
  expect([nothing, all, little].map((one) => !one.ok && one.say.includes('`imagine` is the way here'))).toEqual([true, true, true]);
});

it('holds the edge of a thing that stays where it was drawn too small, also inside of what goes', async () => {
  // The red block is drawn from 146 on and really begins at 140; the outline of the blue one runs over it up to there.
  const done = await clear({ places: [[98, 58, 145, 58, 145, 102, 98, 102, 98, 80]], keep: [[146, 58, 182, 102]] });
  if (!done.ok) throw new Error(done.say);
  expect([at(done.made, 120, 80), at(done.made, 142, 80), at(done.made, 144, 70)]).toEqual([GROUND, [190, 30, 30], [190, 30, 30]]);
});

it('keeps of a box round what stays only the thing in it, and no ground', async () => {
  // The box of the red block holds a strip of the blue one and ground on every side; the finder sees both.
  const seen = vi.fn(fill), done = await clear({ places: [[92, 52, 140, 108]], keep: [[132, 50, 190, 110]] }, { fill: seen, cutout: sees((r, b) => b > r || r > 185) });
  if (!done.ok) throw new Error(done.say);
  expect([at(done.made, 120, 80), at(done.made, 136, 56), at(done.made, 150, 80)]).toEqual([GROUND, GROUND, [190, 30, 30]]);
});

/** A yellow bar comes down from far outside into the box around the blue block, whose own end sticks out at the left. */
it('leaves the corner of a neighbor in the box, takes the end that sticks out of it', async () => {
  const now = photo(), paint = (l: number, t: number, r: number, b: number, color: readonly number[]): void => { for (let y = t; y < b; y += 1) for (let x = l; x < r; x += 1) now.data.set([...color, 255], (y * WIDE + x) * 4); };
  paint(180 - 40, 60, 180, 100, GROUND);
  paint(126, 0, 160, 66, [230, 220, 40]);
  paint(84, 74, 110, 84, THING);
  const done = await clear({ photo: now, places: [[94, 52, 146, 108]] });
  if (!done.ok) throw new Error(done.say);
  const isGround = (color: number[]): boolean => color.every((one, c) => Math.abs(one - GROUND[c]!) < 12);
  expect([at(done.made, 134, 58), isGround(at(done.made, 88, 79)), isGround(at(done.made, 115, 85))]).toEqual([[230, 220, 40], true, true]);
});

it('lets a thing stand that lies wholly inside of what goes, and is named as staying', async () => {
  const done = await clear({ places: [[92, 52, 188, 108]], keep: [[145, 58, 186, 102]] });
  if (!done.ok) throw new Error(done.say);
  expect([at(done.made, 120, 80), at(done.made, 160, 80)]).toEqual([GROUND, [190, 30, 30]]);
});

it('takes only the thing out of a box: the ground in it stays as it is, and so does the corner of a neighbor', async () => {
  const done = await clear({ places: [[84, 44, 152, 116]] }, { cutout: sees((r, b) => b > r) });
  if (!done.ok) throw new Error(done.say);
  expect([at(done.made, 120, 80), exact(done.made, 88, 48), exact(done.made, 146, 80)]).toEqual([GROUND, exact(photo(), 88, 48), [190, 30, 30]]);
});

it('goes by the box as it was drawn where the finder is unsure of the thing in it, or sees one that runs into the edge of the box', async () => {
  // Ground in the box stays as it is only where the thing in it is told clearly.
  const isLeft = async (place: number[], cutout: ToolPorts['cutout']): Promise<boolean> => { const done = await clear({ places: [place] }, { cutout }); if (!done.ok) throw new Error(done.say); expect(at(done.made, 120, 80)).toEqual(GROUND); return Array.from({ length: 30 }, (_, n) => [106 + n, 45] as const).every(([x, y]) => exact(done.made, x, y).join() === exact(photo(), x, y).join()); };
  const blue = sees((r, b) => b > r), glass: ToolPorts['cutout'] = async (...of) => { const cover = await blue(...of); return cover && cover.map((one) => one * 0.8); };
  expect([await isLeft([84, 44, 152, 116], blue), await isLeft([84, 44, 152, 116], glass), await isLeft([104, 44, 152, 116], blue)]).toEqual([true, false, false]);
});

it('takes the end of a thing along that runs out of its outline', async () => {
  const now = photo();
  for (let y = 24; y < 60; y += 1) for (let x = 117; x < 123; x += 1) now.data.set([...THING, 255], (y * WIDE + x) * 4);
  const done = await clear({ photo: now, places: [[98, 45, 142, 45, 142, 102, 98, 102, 98, 80]], keep: [[142, 58, 182, 102]] }, { cutout: sees((r, b) => b > r) });
  if (!done.ok) throw new Error(done.say);
  expect([at(done.made, 120, 80), at(done.made, 120, 28), at(done.made, 150, 80)]).toEqual([GROUND, GROUND, [190, 30, 30]]);
});

it('lets a thing stand that only touches the one in the box, though the finder sees both as one', async () => {
  const done = await clear({ places: [[90, 52, 142, 108]] }, { cutout: sees((r, b) => b > r || r > 185) });
  if (!done.ok) throw new Error(done.say);
  expect([exact(done.made, 120, 80).every((one, c) => Math.abs(one - GROUND[c]!) < 6), at(done.made, 146, 80), at(done.made, 170, 80)]).toEqual([true, [190, 30, 30], [190, 30, 30]]);
});

it('takes a box that was given by its four corners for a box, of what goes and of what stays', async () => {
  const ports = { cutout: sees((r, b) => b > r || r > 185) }, corners = (l: number, t: number, r: number, b: number): number[] => [l, t, r, t, r, b, l, b], one = await clear({ places: [[92, 52, 140, 108]], keep: [[132, 50, 190, 110]] }, ports), other = await clear({ places: [corners(92, 52, 140, 108)], keep: [corners(132, 50, 190, 110)] }, ports);
  if (!one.ok || !other.ok) throw new Error('not cleared');
  expect(Buffer.from(other.made.data).equals(Buffer.from(one.made.data))).toBe(true);
});

it('fills the wall from the wall and the floor from the floor, where a thing stands before both', async () => {
  // The filling is the mean of all it is given: with both grounds at once it would be a color of neither.
  const W = 420, H = 340, WALL = [205, 200, 190], FLOOR = [120, 80, 50], data = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W), grain = (x * 7 + y * 13) % 5; data.set([...(x >= 150 && x < 270 && y >= 100 && y < 240 ? THING : (y < 170 ? WALL : FLOOR).map((one) => one + grain)), 255], p * 4); }
  const mean: typeof fill = (part, roles) => { const sums = [0, 0, 0], out = part.data.slice(); let n = 0; roles.forEach((role, p) => { if (role === FILL_KNOWN) { n += 1; for (let c = 0; c < 3; c += 1) sums[c]! += part.data[p * 4 + c]!; } }); roles.forEach((role, p) => { if (role === FILL_HOLE) out.set([...sums.map((sum) => sum / n), 255], p * 4); }); return Promise.resolve(out); };
  const grounds = vi.fn<GroundSteps['grounds']>((image, roles, into) => Promise.resolve(groundStep(image, roles, into))), steps: GroundSteps = { grounds, smooth: (image, roles) => Promise.resolve(fillSmooth(image, roles)) };
  // Also by a fill that has no such steps, or where they fail: then the hole is one, and what comes of it is judged as ever.
  for (const by of [steps, undefined, { grounds: () => Promise.resolve(null), smooth: () => Promise.resolve(null) }]) {
    const done = await clear({ photo: { width: W, height: H, data }, places: [[146, 96, 274, 244]] }, { fill: Object.assign(mean.bind(null), { steps: by }), cutout: sees((r, b) => b > r) });
    if (!done.ok) throw new Error(done.say);
    const off = (x: number, y: number, ground: readonly number[]): number => Math.max(...ground.map((one, c) => Math.abs(done.made.data[(y * W + x) * 4 + c]! - one - 2)));
    expect(Math.max(off(210, 120, WALL), off(170, 155, WALL), off(210, 190, FLOOR), off(250, 225, FLOOR))).toBeLessThan(10);
  }
  expect((await Promise.all(grounds.mock.results.map(({ value }) => value))).some((one) => one?.data)).toBe(true);
});

it('tells a thing that is of one piece with its neighbor from one that only meets it at the rim', () => {
  const thing = Uint8Array.from({ length: 100 }, (_, p) => Number(p < 60)), reaching = (into: number): Uint8Array => Uint8Array.from({ length: 100 }, (_, p) => Number(p >= 60 - into));
  expect([isOnePiece(thing, reaching(6)), isOnePiece(thing, reaching(20))]).toEqual([false, true]);
});

it('fills a hole split across multiple grounds deterministically on an odd photo with transparency', async () => {
  const W = 73, H = 59, alphas = [0, 5, 128, 255] as const;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p += 1) {
    const x = p % W, y = Math.floor(p / W), isHole = x >= 28 && x < 45 && y >= 20 && y < 39;
    const isCornerClear = x < 8 && y < 8;
    const color = isHole ? THING : y < 29 ? [200, 195, 185] : [120, 90, 60];
    const alpha = isCornerClear ? alphas[(x + y) % 2]! : (x === W - 1 && y === H - 1 ? 128 : 255);
    data.set([color[0]!, color[1]!, color[2]!, alpha], p * 4);
  }
  const source: Pixels = { width: W, height: H, data }, before = data.slice();
  const mark = new Uint8Array(W * H), stays = new Uint8Array(W * H), held = new Uint8Array(W * H);
  for (let y = 20; y < 39; y += 1) for (let x = 28; x < 45; x += 1) mark[y * W + x] = 1;
  const seenGrounds: number[] = [];
  const multiFill = Object.assign(
    ((part: Pixels, roles: Uint8Array) => {
      const out = part.data.slice();
      let sum = 0;
      for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_KNOWN) sum += part.data[p * 4]!;
      const mean = sum ? Math.round(sum / roles.reduce((n, r) => n + Number(r === FILL_KNOWN), 0)) : 128;
      if (!seenGrounds.includes(mean)) seenGrounds.push(mean);
      for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_HOLE) out.set([mean, mean > 160 ? 195 : 90, mean > 160 ? 185 : 60, part.data[p * 4 + 3]!], p * 4);
      return Promise.resolve(out);
    }) as NonNullable<ToolPorts['fill']>,
    {
      steps: {
        grounds: (image: Pixels, roles: Uint8Array, into: Uint8Array | null) => {
          const own = new Uint8Array(roles.length);
          for (let p = 0; p < roles.length; p += 1) own[p] = Math.floor(p / image.width) < Math.floor(image.height / 2) ? 1 : 2;
          return Promise.resolve({ own, state: (into ?? roles).slice(), data: null });
        },
        smooth: () => Promise.resolve(null),
      } satisfies GroundSteps,
    },
  );
  const run1 = await filledIn(source, source, mark, stays, { isApart: true, isExact: false, isLit: true, way: 'foot' }, multiFill, new AbortController().signal, held, null);
  const run2 = await filledIn(source, source, mark, stays, { isApart: true, isExact: false, isLit: true, way: 'foot' }, multiFill, new AbortController().signal, held, null);
  if (!run1 || run1 === 'same' || !run2 || run2 === 'same') throw new Error('expected filled result');
  expect(source.data).toEqual(before);
  expect(run1.isParted).toBe(true);
  expect(seenGrounds.length).toBeGreaterThanOrEqual(2);
  expect(run1.picture.data).toEqual(run2.picture.data);
  expect(run1.filled).toEqual(run2.filled);
  for (let p = 0; p < W * H; p += 1) expect(run1.picture.data[p * 4 + 3]).toBe(before[p * 4 + 3]);
});

it('exercises large-photo smooth scaling, textured full-size fallback, empty and oversized places on a wide strip', async () => {
  const W = 2900, H = 60;
  const makeStrip = (isTextured: boolean): Pixels => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const inThing = x >= 1360 && x < 1440 && y >= 16 && y < 44;
      const tex = isTextured ? (((x + y) & 1) ? 45 : -45) : 0;
      const base = inThing ? THING : GROUND.map((one) => one + tex);
      data.set([base[0]!, base[1]!, base[2]!, 255], (y * W + x) * 4);
    }
    return { width: W, height: H, data };
  };
  const widths: number[] = [];
  const trackingFill: NonNullable<ToolPorts['fill']> = (part, roles) => {
    widths.push(part.width);
    const out = part.data.slice();
    for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_HOLE) out.set([...GROUND, 255], p * 4);
    return Promise.resolve(out);
  };
  const runStrip = (strip: Pixels, places: readonly (readonly number[])[]) => clearAway({ photo: strip, places, things: [], keep: [] }, { cutout: sees(() => false), fill: trackingFill } as ToolPorts, new AbortController().signal);

  const smooth = makeStrip(false);
  const smoothDone = await runStrip(smooth, [[1200, 12, 1600, 48]]);
  if (!smoothDone.ok) throw new Error(smoothDone.say);
  expect(smoothDone.made.width).toBe(W);
  expect(smoothDone.made.height).toBe(H);
  expect(Math.max(...widths)).toBeLessThan(800);

  widths.length = 0;
  const textured = makeStrip(true);
  const texturedDone = await runStrip(textured, [[1200, 12, 1600, 48]]);
  if (!texturedDone.ok) throw new Error(texturedDone.say);
  expect(texturedDone.made.width).toBe(W);
  expect(texturedDone.made.height).toBe(H);
  expect(Math.max(...widths)).toBeGreaterThan(900);

  const empty = await runStrip(smooth, [[3000, 0, 3100, 50]]);
  expect(!empty.ok && empty.say.includes('empty or lies outside')).toBe(true);

  const oversized = await runStrip(smooth, [[0, 0, W, H]]);
  expect(!oversized.ok && oversized.say.includes('`imagine` is the way here')).toBe(true);
});
