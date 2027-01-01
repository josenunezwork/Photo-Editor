/** Things of wire, drawn: the ground that a finder left between two wires goes, and the wire stays. */
import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { faintShare, withoutGroundInWire } from './wire';

const SIDE = 240;
type Color = readonly [number, number, number];
type Inside = (x: number, y: number) => boolean;
/** Boards: two browns, and a dark gap between them. */
const boards = (x: number, y: number): Color => (y % 40 < 3 ? [58, 38, 24] : Math.floor(y / 40) % 2 ? [150, 104, 64] : [168, 120, 78]);
function photo(wire: Inside, color: (x: number, y: number) => Color, ground: (x: number, y: number) => Color = boards): Pixels {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let p = 0; p < SIDE * SIDE; p += 1) { const x = p % SIDE, y = Math.floor(p / SIDE), grain = ((Math.imul(p + 7, 2654435761) >>> 24) % 5) - 2; data.set([...(wire(x, y) ? color(x, y) : ground(x, y)).map((value) => value + grain), 255], p * 4); }
  return { width: SIDE, height: SIDE, data };
}
const cover = (inside: Inside): Uint8Array => Uint8Array.from({ length: SIDE * SIDE }, (_, p) => (inside(p % SIDE, Math.floor(p / SIDE)) ? 255 : 0));
/** Two wires that cross at a narrow angle in the middle, and one that lies across them. */
const off = (x: number, y: number, way: number): number => Math.abs(x - 120 - way * (y - 120) / 5), cross: Inside = (x, y) => y > 20 && y < 220 && (off(x, y, 1) < 3 || off(x, y, -1) < 3 || (Math.abs(y - 60) < 3 && x > 40 && x < 200));
/** As a finder draws them: with the wedges above and below the crossing. */
const full: Inside = (x, y) => cross(x, y) || (Math.abs(y - 120) < 40 && Math.abs(x - 120) < Math.abs(y - 120) / 5);
const WHITE: Color = [238, 236, 230];
const lost = (made: Uint8Array, thing: Inside): number => made.reduce((sum, value, p) => sum + Number(thing(p % SIDE, Math.floor(p / SIDE)) && value < 128), 0);

it('opens the wedges between two wires, on boards of several browns, and keeps the wires', () => {
  const made = withoutGroundInWire(photo(cross, () => WHITE), cover(full)), at = (x: number, y: number): number => made[y * SIDE + x]!;
  expect([at(120, 148), at(120, 92), at(120, 144)]).toEqual([0, 0, 0]);
  expect(lost(made, cross)).toBe(0);
});

it('keeps a wire that goes from light to shade through the color of its ground', () => {
  const gray = (): Color => [128, 128, 128], shaded = (x: number, y: number): Color => { const light = 208 - 32 * (off(x, y, 1) < 3 ? x - 120 - (y - 120) / 5 + 3 : 3); return [light, light, light]; };
  const wires: Inside = (x, y) => y > 20 && y < 220 && (off(x, y, 1) < 3 || (Math.abs(y - 60) < 3 && x > 40 && x < 200));
  expect(lost(withoutGroundInWire(photo(wires, shaded, gray), cover(wires)), wires)).toBe(0);
});

it('does nothing where the thing has parts of some width, or the colors of its ground', () => {
  const box: Inside = (x, y) => x > 60 && x < 180 && y > 60 && y < 180, label: Inside = (x, y) => x > 90 && x < 150 && y > 90 && y < 150, solid = cover(box), wire = cover(full);
  expect(withoutGroundInWire(photo(box, (x, y) => (label(x, y) ? boards(x, y) : WHITE)), solid)).toBe(solid);
  expect(withoutGroundInWire(photo(cross, boards), wire)).toBe(wire);
});

it('tells how much of a thing of wire has nearly the color of its ground, and nothing of a box', () => {
  const pale = (): Color => [214, 210, 204], box: Inside = (x, y) => x > 60 && x < 180 && y > 60 && y < 180;
  expect(faintShare(photo(cross, () => WHITE, pale), cover(cross))).toBeGreaterThan(0.9);
  expect([faintShare(photo(cross, () => WHITE), cover(cross)), faintShare(photo(box, () => WHITE, pale), cover(box))]).toEqual([0, 0]);
});
