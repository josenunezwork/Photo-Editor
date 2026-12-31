import { expect, it } from 'vitest';

import { brokenOff } from './brokenOff';

const WIDE = 200, HIGH = 140;
/** Light ground with a dark strap from 90 to `until`, 12 pixels high; `went`: the box from 40 to 100. */
const photo = (until: number, isGone: boolean): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } => ({ width: WIDE, height: HIGH, data: Uint8ClampedArray.from({ length: WIDE * HIGH * 4 }, (_, at) => { const x = (at >> 2) % WIDE, y = Math.floor((at >> 2) / WIDE), isStrap = y >= 60 && y < 72 && x >= (isGone ? 100 : 90) && x < until; return at % 4 === 3 ? 255 : isStrap ? 50 : 180; }) });
const went = Uint8Array.from({ length: WIDE * HIGH }, (_, p) => Number(p % WIDE >= 40 && p % WIDE < 100 && p >= 40 * WIDE && p < 100 * WIDE)), none = new Uint8Array(WIDE * HIGH);
const seen = (until: number, stays = none): number[] => { const { many, pieces } = brokenOff(photo(until, false), photo(until, true), went, stays); return [Number(many > 0), pieces[66 * WIDE + 105]!, pieces[66 * WIDE + until - 2]!, pieces[30 * WIDE + 120]!]; };

it('takes along what a filling cuts off and what ends close by, and nothing that goes on or is to stay', () => {
  expect([seen(112), seen(WIDE), seen(112, Uint8Array.from(none, (_, p) => Number(p % WIDE > 106)))]).toEqual([[1, 1, 1, 0], [1, 0, 0, 0], [1, 0, 0, 0]]);
});
