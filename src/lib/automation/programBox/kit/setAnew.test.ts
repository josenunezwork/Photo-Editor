import { expect, it } from 'vitest';

import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';
import type { ProgramBoxLaid } from '@/lib/automation/programBox/programBox';

import { at, ran } from './lines.harness';
import { newGround, type GroundOptions } from './newGround';
import { fill, type Picture } from './pictures';
import { setAnew } from './setAnew';
import type { Named } from './setting';
import { Doc } from './kit';
import { makeCommands } from './commands';

type Rgb = readonly [number, number, number];
const WIDE = 400, HIGH = 300, GROUND = '#f2f2f0';
/** A room that is even nowhere. */
const room = (): Picture => { const one = fill(WIDE, HIGH, '#000000'); for (let p = 0; p < WIDE * HIGH; p += 1) one.data.set([90 + p % 97, 80 + p % 61, 70], p * 4); return one; };
const block = (left: number, top: number, width: number, height: number, color: Rgb = [150, 40, 30], isSolid: (x: number, y: number) => boolean = () => true): Named => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (isSolid(x, y)) data.set([...color, 255], (y * width + x) * 4);
  return { width, height, left, top, data, name: 'the thing' };
};
const newFile = (size: { width: number; height: number }): Doc => (makeCommands({ names: [], open: null, results: [], letters: () => null, print: () => undefined } as never).names['newFile'] as (size: object) => Doc)(size);
/** As a program that says `open` gets it where the wish leaves it open, too. */
const onGround = (things: Named | readonly Named[], how: GroundOptions = {}, isLeftOpen = true, photo = room()): Picture => newGround(newFile, photo, things, GROUND, { on: false, open: true, ...how }, undefined, isLeftOpen ? [] : undefined);
/** Where anything but the ground is seen. */
const seenIn = ({ data, height, width }: Picture, [from, to] = [0, Infinity]): { left: number; top: number; right: number; bottom: number } => {
  const box = { left: width, top: height, right: 0, bottom: 0 };
  for (let y = 0; y < height; y += 1) for (let x = from!; x < Math.min(width, to!); x += 1) if (Math.abs(data[(y * width + x) * 4]! - 0xf2) > 60) { box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); }
  return box;
};
const near = (one: number, other: number, by: number): boolean => Math.abs(one - other) <= by;

it('sets a thing in the middle, as large as it stays sharp, in a picture of the same size', () => {
  const now = onGround(block(20, 30, 60, 80)), { bottom, left, right, top } = seenIn(now);
  expect([now.width, now.height]).toEqual([WIDE, HIGH]);
  expect([near(bottom - top, 128, 2), near(right - left, 96, 2), near((left + right) / 2, 200, 2), near((top + bottom) / 2, 151.5, 2)]).toEqual([true, true, true, true]);
  const tall = seenIn(onGround(block(20, 20, 80, 180)));
  expect(near(tall.bottom - tall.top, 228, 2)).toBe(true);
});

it('leaves size and place to the pixel where the wish or the program does not leave them open, and where the photo cuts the thing off', () => {
  const thing = block(20, 30, 60, 80), cut: Named = { ...block(20, 220, 60, 80), cutOff: ['bottom'] }, was = onGround(thing, {}, false);
  expect(seenIn(was)).toEqual({ left: 20, top: 30, right: 80, bottom: 110 });
  for (const how of [{ open: false }, { open: undefined }]) expect(onGround(thing, how).data).toEqual(was.data);
  expect(onGround(cut).data).toEqual(onGround(cut, {}, false).data);
  expect(onGround([thing, cut]).data).toEqual(onGround([thing, cut], {}, false).data);
});

it('makes nothing smaller: what nearly fills the picture stays where it was, and what fills it well only comes to the middle', () => {
  for (const wide of [330, 350, 360, 396]) { const one = block(2, 60, wide, 100), now = seenIn(onGround(one)); expect([wide, now.right - now.left]).toEqual([wide, wide]); if (wide > 348) expect(now.left).toBe(2); else expect(near((now.left + now.right) / 2, 200, 2)).toBe(true); }
});

it('sets a thing once: on its own result nothing moves and nothing grows, however small it is there', () => {
  for (const [wide, high, left, top] of [[30, 40, 20, 30], [60, 80, 300, 200], [12, 90, 10, 190], [200, 30, 150, 20]] as const) {
    const first = onGround(block(left, top, wide, high)), { bottom, left: l, right, top: t } = seenIn(first);
    expect([l, t]).not.toEqual([left, top]);
    expect(setAnew(first, [block(l, t, right - l, bottom - t)])).toBeNull();
  }
  // Small and off to one side on a plain ground it was never set.
  const plain = fill(WIDE, HIGH, '#d8d8d4');
  expect([setAnew(plain, [block(140, 50, 120, 200)]), setAnew(plain, [block(20, 30, 60, 80)])!.length]).toEqual([null, 1]);
});

it('makes several things larger by one number, so their sizes and the room between them hold', () => {
  const two = [block(40, 60, 40, 120), block(100, 120, 50, 60)], now = setAnew(room(), two)!, by = now[0]!.height / 120;
  expect(by).toBeGreaterThan(1.3);
  expect([near(now[1]!.height / now[0]!.height, 0.5, 0.01), near((now[1]!.left - now[0]!.left - now[0]!.width) / now[0]!.height, 20 / 120, 0.01), near(now[0]!.top + now[0]!.height, now[1]!.top + now[1]!.height, 1)]).toEqual([true, true, true]);
});

it('changes no color of a thing, a pale one neither', () => {
  for (const color of [[206, 232, 218], [190, 212, 236], [222, 210, 236], [250, 250, 248]] as const) { const [one] = setAnew(fill(WIDE, HIGH, '#9a9a98'), [block(20, 30, 60, 80, color)])!, { data, height, width } = one!, at = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4; expect([...data.slice(at, at + 3)]).toEqual([...color]); }
});

it('throws a shadow that begins at each wheel, also at one that ends much higher than the one in front', () => {
  // From the side and a little above: the far wheel ends 23 % of the height above the near one.
  const car = block(60, 60, 200, 120, [150, 40, 30], (x, y) => (y >= 20 && y < 62) || Math.hypot(x - 30, y - 90) < 30 || Math.hypot(x - 168, y - 65) < 28);
  const bare = onGround(car), now = onGround(car, { on: 'floor' }), { left, right } = seenIn(bare), darker = (share: number, rows: number): number => {
    const x = Math.round(left + (right - left) * share), { bottom } = seenIn(bare, [x - 2, x + 3]);
    return 0xf2 - now.data[((bottom + rows) * now.width + x) * 4]!;
  };
  // What stands has its shadow right at the tire, and a little farther down the ground is nearly bare, as in any photo. Under a wheel that hangs it is dark there, too.
  for (const share of [0.155, 0.86]) { expect(darker(share, 0)).toBeGreaterThan(30); expect(darker(share, 3)).toBeLessThan(darker(share, 0) / 2); }
});

it('lets the shadows of all things fall to one side, away from the light on most of them', () => {
  /** Lighter on one side: -1 on the left, 1 on the right. */
  const jar = (left: number, width: number, height: number, side: number): Named => { const one = block(left, 250 - height, width, height, undefined, (x, y) => y > 1 && x > 1 && x < width - 2); for (let p = 0; p < width * height; p += 1) for (let c = 0; c < 3; c += 1) one.data[p * 4 + c] = [150, 110, 90][c]! * (1 + side * 0.5 * ((p % width + 0.5) / width * 2 - 1)); return one; };
  const both = [jar(70, 40, 60, 1), jar(230, 90, 120, -1)], places = setAnew(room(), both)!, now = onGround(both, { on: 'floor' });
  const beside = ({ height, left, top, width }: Named, by: number): number => { let sum = 0; for (let y = Math.round(top + height) - 14; y < top + height; y += 1) for (let n = 3; n < 23; n += 1) sum += 0xf2 - now.data[(y * now.width + Math.round(by < 0 ? left - n : left + width + n)) * 4]!; return sum; };
  for (const one of places) expect(beside(one, 1)).toBeGreaterThan(beside(one, -1) * 1.5);
});

it('a line does the same, and tells with the picture what it did; without `open`, without a wish that leaves it open, with words above it or a named size it does not', async () => {
  const run = async (line: string, isLeftOpen = true): ReturnType<typeof ran> => ran(line, [], { front: 3, desk: false, ...(isLeftOpen ? { leftOpen: [] } : {}) }), laidBy = async (line: string, isLeftOpen = true): Promise<readonly ProgramBoxLaid[]> => ((await run(line, isLeftOpen)).results[0] as { laid?: readonly ProgramBoxLaid[] }).laid ?? [];
  const [set] = await laidBy("found[1].ground('#ffffff', {open: true})"), high = set!.bottom - set!.top;
  expect([near(high, 182, 2), near((set!.left + set!.right) / 2, 160, 2), near(set!.anew!.larger, 1.52, 0.02)]).toEqual([true, true, true]);
  for (const [line, isLeftOpen] of [["found[1].ground('#ffffff', {open: true})", false], ["found[1].ground('#ffffff')", true], ["found[1].ground('#ffffff', {open: true}).write('Mug', {at: 'top right'})", true]] as const) {
    const one = (await run(line, isLeftOpen)).results[0]!, isBlue = (x: number, y: number): boolean => at(one, x, y)[0]! < 60;
    expect([line, isBlue(62, 62), isBlue(138, 178), isBlue(145, 120)]).toEqual([line, true, true, false]);
  }
  expect((await laidBy("found[1].ground('#ffffff', {size: [400, 400], open: true})")).some(({ anew }) => anew)).toBe(false);
});

it('a find at the desk does the same with what it was found by, and the picture that is kept there tells it', async () => {
  const kept = async (step: string): Promise<(number | undefined)[]> => { const { results } = await ran(`await handedBack(await (async () => {${step}\n})());`, [], { front: 3, leftOpen: [], files: { [KEPT_LIST]: {} } }); return results.flatMap((one) => (one.kind === 'picture' ? [(one.laid as readonly ProgramBoxLaid[] | undefined)?.[0]?.anew?.larger] : [])); };
  expect((await kept("return found[1].ground('#ffffff', {open: true})")).map((one) => Math.round(one! * 100))).toEqual([152]);
  expect(await kept("return found[1].ground('#ffffff')")).toEqual([undefined]);
});
