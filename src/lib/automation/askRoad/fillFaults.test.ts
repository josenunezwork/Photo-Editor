import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { judged } from './fillFaults';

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
