import { expect, it } from 'vitest';

import { rolesFor } from './ground';

const W = 80, H = 60, area = (...boxes: [number, number, number, number][]): Uint8Array => { const out = new Uint8Array(W * H); for (const [left, top, right, bottom] of boxes) for (let y = top; y < bottom; y += 1) out.fill(1, y * W + left, y * W + right); return out; };
const solid = (of: Uint8Array): Uint8Array => of.map((is) => is * 255), at = (roles: Uint8Array, x: number, y: number): number => roles[y * W + x]!;

it('copies nothing from the thing beside the hole, and does not eat into it', () => {
  // A spoon from 30 to 50 beside a mug from 0 to 28; the hole reaches 4 further than the spoon.
  const own = area([30, 20, 50, 30]), roles = rolesFor(area([24, 16, 56, 34]), own, solid(area([0, 5, 28, 40], [30, 20, 50, 30])), W);
  expect([at(roles, 26, 25), at(roles, 10, 10), at(roles, 40, 25), at(roles, 54, 32), at(roles, 70, 50)]).toEqual([2, 2, 1, 1, 0]);
});

it('takes the thing that goes even where it stands out together with its neighbor', () => {
  const own = area([28, 20, 50, 30]);
  expect(at(rolesFor(area([24, 16, 56, 34]), own, solid(area([0, 5, 50, 40])), W), 40, 25)).toBe(1);
});

it('goes on with the plate when the hole lies on the plate', () => {
  const roles = rolesFor(area([30, 25, 36, 31]), area(), solid(area([10, 5, 70, 55])), W);
  expect([at(roles, 33, 28), at(roles, 15, 10), at(roles, 2, 2)]).toEqual([1, 0, 2]);
});
