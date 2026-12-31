import { expect, it } from 'vitest';

import { levelAngle } from './levelTurn';
import { outlineAngle } from './outlineAngle';
import type { Picture } from './pictures';

type Shape = (along: number, across: number) => readonly [number, number, number] | null;
/** A thing on clear ground that lies aslant by so many degrees, clockwise; its edge is as soft as that of a cut-out. */
function lying(degrees: number, shape: Shape, size = 300, fine = 4): Picture {
  const data = new Uint8ClampedArray(size * size * 4), cos = Math.cos(degrees * Math.PI / 180), sin = Math.sin(degrees * Math.PI / 180), parts = Array.from({ length: fine * fine }, (_, n) => [((n % fine) + 0.5) / fine - size / 2, (Math.floor(n / fine) + 0.5) / fine - size / 2] as const);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const colors = parts.flatMap(([left, top]) => { const color = shape((x + left) * cos + (y + top) * sin, (y + top) * cos - (x + left) * sin); return color ? [color] : []; });
    if (colors.length) data.set([...[0, 1, 2].map((n) => colors.reduce((sum, color) => sum + color[n]!, 0) / colors.length), 255 * colors.length / parts.length], (y * size + x) * 4);
  }
  return { width: size, height: size, data, left: 0, top: 0 };
}
const card: Shape = (x, y) => (Math.abs(x) < 60 && Math.abs(y) < 100 ? [60, 80, 120] : null);
/** The same with stripes that run across it from corner to corner. */
const striped: Shape = (x, y) => (card(x, y) ? ((x + y + 400) % 24 < 12 ? [230, 220, 200] : [60, 80, 120]) : null);
const round: Shape = (x, y) => (Math.hypot(x, y) < 90 ? [180, 60, 40] : null);

it('says by its outline how a square thing lies, and nothing of a round one', () => {
  for (const degrees of [-30, -7, 0, 12, 40]) expect(outlineAngle(lying(degrees, card))).toBeCloseTo(-degrees, 0);
  expect(outlineAngle(lying(20, round))).toBeNull();
});

it('sets a thing straight that lies far aslant though nobody named an angle, with stripes of its own, too', () => {
  for (const degrees of [-35, 25, 39]) for (const shape of [card, striped]) expect(Math.abs(levelAngle(lying(degrees, shape), 0) + degrees)).toBeLessThan(0.6);
});

it('corrects a named angle that is a few degrees wrong', () => {
  expect(Math.abs(levelAngle(lying(21, card), -17) + 21)).toBeLessThan(0.6);
});

it('leaves a thing upright that has long lines aslant and no square outline', () => {
  const cloth: Shape = (x, y) => (Math.abs(y) < 90 && Math.abs(x) < (100 - y) / 2 ? ((x * 1.4 + y + 400) % 24 < 12 ? [230, 220, 200] : [60, 80, 120]) : null);
  expect(outlineAngle(lying(0, cloth))).toBeNull();
  expect(Math.abs(levelAngle(lying(0, cloth), 0))).toBeLessThan(10);
});

it('sets a whole photo straight that leans farther than was said, and turns none that has no straight lines', () => {
  const wall: Shape = (x, y) => (Math.abs(y - 90) < 5 ? [90, 60, 40] : Math.abs(x + 40) < 45 && Math.abs(y + 30) < 60 ? [40, 60, 90] : [225, 220, 210]), balls: Shape = (x, y) => (Math.hypot(x - 30, y) < 60 ? [180, 60, 40] : [225, 220, 210]);
  for (const degrees of [-8, 0, 3, 8]) expect(Math.abs(levelAngle(lying(degrees, wall), 0) + degrees), degrees.toString()).toBeLessThan(0.4);
  expect(Math.abs(levelAngle(lying(0, balls), 0))).toBeLessThan(3);
});
