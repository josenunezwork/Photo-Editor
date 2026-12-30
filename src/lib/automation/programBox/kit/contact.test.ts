import { expect, it } from 'vitest';

import { standingSays, standsAt } from './contact';
import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

const W = 300, H = 200, TABLE = 140;
/** A wall, and a table that begins at 140; `soft`: the wall gets darker slowly. */
const room = (soft = 0): Pixels => { const out = blank(W, H); for (let p = 0; p < W * H; p += 1) { const y = Math.floor(p / W), v = 200 - soft * y; out.data.set(y < TABLE ? [v, v - 5, v - 12, 255] : [170, 120, 70, 255], p * 4); } return out; };
const vase = (): Pixels => { const out = blank(40, 60); for (let p = 0; p < 40 * 60; p += 1) if (Math.abs(p % 40 - 20) < 15) out.data.set([40, 60, 90, 255], p * 4); return out; };

it('says when another surface begins just below the foot, or right at it', () => {
  expect(standsAt(room(), { left: 100, top: 74, pixels: vase() })).toEqual({ foot: 134, edge: TABLE });
  expect(standsAt(room(), { left: 100, top: 80, pixels: vase() })).toEqual({ foot: 140, edge: TABLE });
  expect(standingSays('Vase', { foot: 130, edge: 140 }, H)).toMatch(/foot of “Vase” is at y = 130, and 10 pixels below it.*a foot of 148 or more/u);
});

it('says nothing of a thing that stands on the table, on an even ground, or that hangs high on the wall', () => {
  expect(standsAt(room(), { left: 100, top: 90, pixels: vase() })).toBeNull();
  expect(standsAt(room(0.3), { left: 100, top: 10, pixels: vase() })).toBeNull();
});

it('goes by what is under the foot, not beside it, and by nothing outside of the picture', () => {
  const ground = room();
  for (let y = 0; y < H; y += 1) for (let x = 100; x < 140; x += 1) ground.data.set([170, 120, 70, 255], (y * W + x) * 4);
  expect(standsAt(ground, { left: 100, top: 74, pixels: vase() })).toBeNull();
  expect(standsAt(room(), { left: -200, top: 74, pixels: vase() })).toBeNull();
});
