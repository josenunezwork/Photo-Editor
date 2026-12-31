import { expect, it } from 'vitest';

import { fromSeen, seenEdge, toldPlace, toSeen, unitOf } from './seenUnit';

const large = { width: 4000, height: 3000 }, upright = { width: 1500, height: 2000 }, under = { width: 800, height: 600 };

it('shows a whole photo 640 across to front 3 and 1000 across to front 4', () => {
  expect([seenEdge(3), seenEdge(4)]).toEqual([640, 1000]);
});

it('counts so many pixels of the photo for one of the unit, by its longer side, and a photo under the edge by its own pixels', () => {
  expect([unitOf(large, 3), unitOf(large, 4), unitOf(large, 'own')]).toEqual([6.25, 4, 1]);
  expect([unitOf(upright, 3), unitOf(upright, 4)]).toEqual([3.125, 2]);
  // 800 across is over the edge of front 3 and under that of front 4.
  expect([unitOf(under, 3), unitOf(under, 4), unitOf({ width: 320, height: 240 }, 3)]).toEqual([1.25, 1, 1]);
  expect(unitOf(null, 'own')).toBe(1);
});

it('reckons a place that was read off the photo as seen into whole pixels of the photo', () => {
  const box = [100, 80, 340, 300];
  expect([fromSeen(box, large, 3), fromSeen(box, large, 4), fromSeen(box, large, 'own')]).toEqual([[625, 500, 2125, 1875], [400, 320, 1360, 1200], box]);
  expect([fromSeen(box, under, 3), fromSeen(box, under, 4)]).toEqual([[125, 100, 425, 375], box]);
  // A point, and the points of an outline: every second number counts down the photo.
  expect([fromSeen([500, 700], upright, 4), fromSeen([10, 20, 30, 20, 20, 40], large, 4)]).toEqual([[1000, 1400], [40, 80, 120, 80, 80, 160]]);
  expect(fromSeen([10.1, 10.3], large, 4)).toEqual([40, 41]);
});

it('holds a place inside of the photo where it was read a little past its edge', () => {
  expect(fromSeen([-5, 700, 1040, 760], large, 4)).toEqual([0, 2800, 4000, 3000]);
  expect(fromSeen([630, 470, 650, 490], large, 3)).toEqual([3938, 2938, 4000, 3000]);
});

it('gives a place of the photo back as it is seen, and does not round it', () => {
  expect([toSeen([625, 500, 2125, 1875], large, 3), toSeen({ left: 400, top: 320, right: 1360, bottom: 1200 }, large, 4)]).toEqual([[100, 80, 340, 300], [100, 80, 340, 300]]);
  expect([toSeen([10, 30], large, 4), toSeen([10, 30], large, 'own'), toSeen([10, 30], null, 'own'), toSeen([10, 30], under, 4)]).toEqual([[2.5, 7.5], [10, 30], [10, 30], [10, 30]]);
});

it('tells a place in the numbers its reader counts, rounded', () => {
  const box = { left: 625, top: 500, right: 2125, bottom: 1875 };
  expect([toldPlace(box, large, 3), toldPlace(box, large, 4), toldPlace(box, large, 'own'), toldPlace(box, null, 'own')]).toEqual(['[100, 80, 340, 300]', '[156, 125, 531, 469]', '[625, 500, 2125, 1875]', '[625, 500, 2125, 1875]']);
  expect([toldPlace([625, 500], large, 3), toldPlace([12.4, 12.6], under, 4)]).toEqual(['[100, 80]', '[12, 13]']);
});

it('reads a place that it told back to within one of the unit, under both fronts', () => {
  const box = [1237, 411, 2999, 2203];
  for (const front of [3, 4] as const) {
    const told = toSeen(box, large, front).map((one) => Math.round(one)), back = fromSeen(told, large, front);
    expect(Math.max(...back.map((one, n) => Math.abs(one - box[n]!)))).toBeLessThan(unitOf(large, front));
  }
});
