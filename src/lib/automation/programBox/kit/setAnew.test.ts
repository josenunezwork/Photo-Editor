import { expect, it } from 'vitest';

import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';
import type { BoxStart, ProgramBoxLaid } from '@/lib/automation/programBox/programBox';

import { at, ran } from './lines.harness';
import { newGround, type GroundOptions } from './newGround';
import { fill, type Picture } from './pictures';
import { setAnew } from './setAnew';
import type { Named } from './setting';
import { Doc } from './kit';
import { makeCommands } from './commands';

type Rgb = readonly [number, number, number];
const WIDE = 400, HIGH = 300, GROUND = '#f2f2f0', open: NonNullable<BoxStart['leftOpen']> = { light: true };
/** A room that is even nowhere. */
const room = (): Picture => { const one = fill(WIDE, HIGH, '#000000'); for (let p = 0; p < WIDE * HIGH; p += 1) one.data.set([90 + p % 97, 80 + p % 61, 70], p * 4); return one; };
const block = (left: number, top: number, width: number, height: number, color: Rgb = [150, 40, 30], isSolid: (x: number, y: number) => boolean = () => true): Named => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (isSolid(x, y)) data.set([...color, 255], (y * width + x) * 4);
  return { width, height, left, top, data, name: 'the thing' };
};
const newFile = (size: { width: number; height: number }): Doc => (makeCommands({ names: [], open: null, results: [], letters: () => null, print: () => undefined } as never).names['newFile'] as (size: object) => Doc)(size);
const onGround = (things: Named | readonly Named[], how: GroundOptions = {}, left: typeof open | null = open, photo = room()): Picture => newGround(newFile, photo, things, GROUND, { on: false, ...how }, undefined, left ?? undefined);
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

it('leaves size and place to the pixel where the wish does not leave them open, where the program says so, and where the photo cuts the thing off', () => {
  const thing = block(20, 30, 60, 80), cut: Named = { ...block(20, 220, 60, 80), cutOff: ['bottom'] }, was = onGround(thing, {}, null);
  expect(seenIn(was)).toEqual({ left: 20, top: 30, right: 80, bottom: 110 });
  expect(onGround(thing, { stay: true }).data).toEqual(was.data);
  expect(onGround(cut).data).toEqual(onGround(cut, {}, null).data);
  expect(onGround([thing, cut]).data).toEqual(onGround([thing, cut], {}, null).data);
});

it('leaves a thing that stood well on a plain ground where it was, and sets one that was small there', () => {
  const plain = fill(WIDE, HIGH, '#d8d8d4'), well = block(140, 50, 120, 200);
  expect(onGround(well, {}, open, plain).data).toEqual(onGround(well, {}, null, plain).data);
  expect(seenIn(onGround(block(20, 30, 60, 80), {}, open, plain)).left).toBeGreaterThan(140);
});

it('makes several things larger by one number, so their sizes and the room between them hold', () => {
  const two = [block(40, 60, 40, 120), block(100, 120, 50, 60)], now = setAnew(room(), two, open)!, by = now[0]!.height / 120;
  expect(by).toBeGreaterThan(1.3);
  expect([near(now[1]!.height / now[0]!.height, 0.5, 0.01), near((now[1]!.left - now[0]!.left - now[0]!.width) / now[0]!.height, 20 / 120, 0.01), near(now[0]!.top + now[0]!.height, now[1]!.top + now[1]!.height, 1)]).toEqual([true, true, true]);
});

it('makes a thing with a dull white part brighter, and not where the light is to stay', () => {
  const label = (x: number, y: number): boolean => y > 20 && y < 60 && x < 50, thing = block(20, 30, 60, 80);
  for (let y = 0; y < 80; y += 1) for (let x = 0; x < 60; x += 1) if (label(x, y)) thing.data.set([170, 170, 170], (y * 60 + x) * 4);
  const white = (left: BoxStart['leftOpen']): number => { const { data, height, width } = setAnew(room(), [thing], left!)![0]!; return data[(Math.floor(height / 2) * width + Math.floor(width / 3)) * 4]!; };
  expect([white({ light: true }) > 180, near(white({ light: false }), 170, 1)]).toEqual([true, true]);
});

it('throws a shadow under a wheel that ends much higher than the one in front', () => {
  // From the side and a little above: the far wheel ends 23 % of the height above the near one.
  const car = block(60, 60, 200, 120, [150, 40, 30], (x, y) => (y >= 20 && y < 62) || Math.hypot(x - 30, y - 90) < 30 || Math.hypot(x - 168, y - 65) < 28);
  const now = onGround(car, { on: 'floor' }), under = (share: number): number => {
    const { left, right } = seenIn(onGround(car)), x = Math.round(left + (right - left) * share), { data, width } = now, { bottom } = seenIn(now, [x - 2, x + 3]);
    return 0xf2 - data[((bottom + 3) * width + x) * 4]!;
  };
  expect([under(0.155) > 20, under(0.86) > 20]).toEqual([true, true]);
});

it('a line does the same, and tells with the picture what it did; words above it, a named size and `stay` leave it as it was', async () => {
  const laidBy = async (line: string, leftOpen: BoxStart['leftOpen'] | undefined = open): Promise<readonly ProgramBoxLaid[]> => { const { results } = await ran(line, [], { front: 3, desk: false, ...(leftOpen ? { leftOpen } : {}) }); return (results[0] as { laid?: readonly ProgramBoxLaid[] }).laid ?? []; };
  const [set] = await laidBy("found[1].ground('#ffffff')"), high = set!.bottom - set!.top;
  expect([near(high, 182, 2), near((set!.left + set!.right) / 2, 160, 2), near(set!.anew!.larger, 1.52, 0.02)]).toEqual([true, true, true]);
  for (const [line, left] of [["found[1].ground('#ffffff')", null], ["found[1].ground('#ffffff', {stay: true})", open], ["found[1].ground('#ffffff').write('Mug', {at: 'top right'})", open]] as const) {
    const { results } = await ran(line, [], { front: 3, desk: false, ...(left ? { leftOpen: left } : {}) }), one = results[0]!, isBlue = (x: number, y: number): boolean => at(one, x, y)[0]! < 60;
    expect([line, isBlue(62, 62), isBlue(138, 178), isBlue(145, 120)]).toEqual([line, true, true, false]);
  }
  expect((await laidBy("found[1].ground('#ffffff', {size: [400, 400]})")).some(({ anew }) => anew)).toBe(false);
});

it('a find at the desk does the same with what it was found by, and the picture that is kept there tells it', async () => {
  const kept = async (step: string): Promise<(number | undefined)[]> => { const { results } = await ran(`await handedBack(await (async () => {${step}\n})());`, [], { front: 3, leftOpen: open, files: { [KEPT_LIST]: {} } }); return results.flatMap((one) => (one.kind === 'picture' ? [(one.laid as readonly ProgramBoxLaid[] | undefined)?.[0]?.anew?.larger] : [])); };
  expect((await kept("return found[1].ground('#ffffff')")).map((one) => Math.round(one! * 100))).toEqual([152]);
  expect(await kept("return found[1].ground('#ffffff', {stay: true})")).toEqual([undefined]);
});
