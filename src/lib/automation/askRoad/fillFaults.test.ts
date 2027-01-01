import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { isGuess, judged, wipedLine } from './fillFaults';

const WIDE = 300, HIGH = 220, WALL = [205, 200, 190], TABLE = [120, 80, 50];
/** A wall and a table under it, with a little grain; the edge between them lies at 110. */
const room = (over: (x: number, y: number) => readonly number[] | null = () => null): Pixels => {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  for (let p = 0; p < WIDE * HIGH; p += 1) { const x = p % WIDE, y = Math.floor(p / WIDE), grain = (x * 7 + y * 13) % 5; data.set([...(over(x, y) ?? (y < 110 ? WALL : TABLE)).map((one) => one + grain), 255], p * 4); }
  return { width: WIDE, height: HIGH, data };
};
const inHole = (x: number, y: number): boolean => x >= 100 && x < 200 && y >= 70 && y < 150, mask = (is: (x: number, y: number) => boolean): Uint8Array<ArrayBuffer> => Uint8Array.from({ length: WIDE * HIGH }, (_, p) => Number(is(p % WIDE, Math.floor(p / WIDE)))), nothing = new Uint8Array(WIDE * HIGH);
const says = (view: Pixels, stays = nothing): string[] => judged(room(), [{ view, place: mask(inHole) }], stays)[0]!.faults.map(({ what }) => what);

it('takes a filling that goes on as the ground does', () => { expect(says(room())).toEqual([]); });

it('sees a long edge that breaks, and says where', () => {
  // The wall hangs down into the table for a while.
  const [first] = judged(room(), [{ view: room((x, y) => (inHole(x, y) && x >= 125 && x < 175 && y < 130 ? WALL : null)), place: mask(inHole) }], nothing)[0]!.faults;
  expect(first?.what).toBe('edge');
  expect([first!.at[0] > 100, first!.at[2] < 200, first!.at[1] < 110, first!.at[3] > 110]).toEqual([true, true, true, true]);
});

it('sees a smear in which the edge is lost', () => { expect(says(room((x, y) => (inHole(x, y) ? [160, 140, 120] : null)))).toContain('edge'); });

it('sees that a thing which stays was touched', () => {
  const pole = (x: number): boolean => x >= 210 && x < 222, stays = mask(pole);
  expect(says(room((x, y) => (pole(x) && y > 60 && y < 120 ? [20, 20, 20] : null)), stays)).toContain('thing');
});

it('sees that a line of the photo went where only its light was to come back', () => {
  // Beside the filled place the wall and the table got one tone, as if the edge between them were the rim of a shadow.
  const lit = (x: number, y: number): boolean => x >= 100 && x < 262 && y >= 60 && y < 160, pale = room((x, y) => (lit(x, y) && x >= 200 ? [165, 142, 122] : null)), wiped = wipedLine(room(), pale, mask(inHole), mask(lit));
  expect(wiped).toMatchObject({ what: 'edge' });
  expect([wiped!.at[0] > 180, wiped!.at[2] < 280, wiped!.at[1] < 110, wiped!.at[3] > 110]).toEqual([true, true, true, true]);
  expect(wipedLine(room(), room(), mask(inHole), mask(lit))).toBeNull();
});

it('tells a filling for a guess where several unlike things end at its rim, and not where they go on', () => {
  // Posts in front of the wall and the table that run into the place from above and below, and are gone in it.
  const posts = (x: number, y: number): readonly number[] | null => (x % 24 < 10 && x > 90 && x < 210 ? (y < 110 ? [30, 60, 110] : [230, 190, 60]) : null), smear = (x: number, y: number): readonly number[] | null => (inHole(x, y) ? [150, 130, 110] : posts(x, y));
  expect([room(), room(posts), room(smear)].map((view) => isGuess(view, mask(inHole), nothing))).toEqual([false, false, true]);
});
