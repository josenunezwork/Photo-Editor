import { expect, it } from 'vitest';

import { blank, cut } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { pointBy, type Way } from '@/lib/automation/programBox/kit/lineWays';

import { asItLies, inPhotoBy, liesIn } from './lies';

/** A thing with an uneven outline and marks on it that no other one has, on a ground of its own. */
function shot(ground: number, seed: number): Pixels {
  const width = 300, height = 260, out = blank(width, height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const isIn = Math.hypot((x - 150) / 95, (y - 130) / 100) < 1 + 0.12 * Math.sin(Math.atan2(y - 130, x - 150) * (3 + seed)), mark = Math.sin(x / (5 + seed) + Math.sin(y / 9) * 2) * Math.cos(y / (6 + seed)) > 0.45;
    out.data.set(isIn ? (mark ? [230, 210, 160, 255] : [90, 60, 50, 255]) : [ground, ground, ground, 255], (y * width + x) * 4);
  }
  return out;
}
const PHOTO = shot(200, 0), onNew = (way: Way, width = 300, height = 260): Pixels => { const made = asItLies(PHOTO, { way }, { width, height }); for (let at = 0; at < made.data.length; at += 4) if (Math.max(...[0, 1, 2].map((c) => Math.abs(made.data[at + c]! - 200))) < 12 || (made.data[at] === 128 && made.data[at + 1] === 128)) made.data.set([250, 250, 250], at); return made; };

it('finds a thing that was set elsewhere on a new ground, smaller or larger, to about a pixel', () => {
  for (const [way, width, height] of [[[0.7, 0, 60, 0, 0.7, 50], 300, 260], [[1.6, 0, -90, 0, 1.6, -70], 300, 300]] as const) {
    const found = liesIn(PHOTO, onNew(way, width, height));
    for (const spot of [[90, 90], [200, 180]]) { const [x, y] = pointBy(found!.way, spot), [u, v] = pointBy(way, spot); expect(Math.hypot(x - u, y - v)).toBeLessThan(1.6); }
  }
});
it('leaves a thing alone that lies where it lay, and finds no other thing in it', () => {
  expect([liesIn(PHOTO, onNew([1, 0, 0, 0, 1, 0]))?.way, liesIn(shot(200, 2), onNew([0.7, 0, 60, 0, 0.7, 50]))]).toEqual([[1, 0, 0, 0, 1, 0], null]);
});
it('gives a crop back to the pixel, and a place of it in the photo', () => {
  const box = { left: 60, top: 30, right: 260, bottom: 230 }, found = liesIn(PHOTO, cut(PHOTO, box))!;
  expect([found.way, inPhotoBy({ left: 10, top: 20, right: 30, bottom: 40 }, found), asItLies(PHOTO, found, { width: 200, height: 200 }).data]).toEqual([[1, 0, -60, 0, 1, -30], { left: 70, top: 50, right: 90, bottom: 70 }, cut(PHOTO, box).data]);
});
