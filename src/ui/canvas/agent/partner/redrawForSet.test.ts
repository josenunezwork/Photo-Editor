import { expect, it } from 'vitest';
import type { ConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyFindings';
import { matchSet, type SetMatch } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMatch';
import { measureConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement';
import type { SetCropOperation } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import { redrawForSet } from './redrawForSet';

type Rgb = readonly [number, number, number];
const SIDE = 320, GRAY: Rgb = [208, 208, 208], GREEN: Rgb = [221, 231, 223], WHITE: Rgb = [240, 238, 235], BEIGE: Rgb = [214, 196, 164];
const inside = (x: number, y: number, grown: number) => Math.abs(x - SIDE / 2) < 52 + grown && Math.abs(y - SIDE / 2) < 84 + grown;

/** A ribbed vase on plain paper; `slope` is how much darker the paper gets toward the right. */
function shoot(paper: Rgb, vase: Rgb, slope = 0) {
  const data = new Uint8Array(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const light = inside(x, y, 0) ? 0.93 + 0.07 * Math.cos(x / 3) : 1 - slope * x / SIDE;
    data.set([...(inside(x, y, 0) ? vase : paper).map(value => Math.round(value * light)), 255], (y * SIDE + x) * 4);
  }
  return data;
}

it('gives a set one paper and puts none of its color on a product', () => {
  const shots = [shoot(GREEN, [70, 90, 150]), shoot(GREEN, [176, 92, 60]), shoot(GREEN, [90, 140, 80]), shoot(GREEN, [200, 170, 60]), shoot(GRAY, WHITE), shoot(GRAY, BEIGE), shoot(GRAY, WHITE, 0.3)];
  const photos = shots.map((data, i): ConsistencyPhoto => { const photo = { width: SIDE, height: SIDE, data }; return { refId: `${i}`, sourceKey: `${i}`, measurement: measureConsistencyPhoto(photo, photo, SIDE, SIDE) }; });
  const { intent } = matchSet(photos, { kind: 'set' }, new Set(['light', 'background']), 'x', 'x') as SetMatch;
  expect(Object.keys(intent.photoOperations!)).toEqual(['4', '5', '6']);
  for (const [at, { operations }] of Object.entries(intent.photoOperations!)) {
    // Nothing but the paper: no light or color change reaches the product.
    expect(operations.map(({ kind }) => kind)).toEqual(['crop']);
    const before = shots[Number(at)]!, { redraw } = operations[0] as SetCropOperation, after = redrawForSet(before, { width: SIDE, height: SIDE }, { x: 0, y: 0, width: SIDE, height: SIDE, redraw }).data;
    let product = 0, paper = 0;
    for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) for (let c = 0; c < 3; c += 1) {
      const p = (y * SIDE + x) * 4 + c;
      if (inside(x, y, -3)) product = Math.max(product, Math.abs(after[p]! - before[p]!));
      else if (!inside(x, y, 6)) paper = Math.max(paper, Math.abs(after[p]! - GREEN[c]!));
    }
    expect(product).toBeLessThanOrEqual(1);
    expect(paper).toBeLessThanOrEqual(3);
  }
});

it('says so when a product is too close to its paper to tell where it ends', () => {
  // A pale weave on white with a darker middle: at its rim it has the light of the paper, so any line between them is made up.
  const size = { width: SIDE, height: SIDE }, redraw = { paper: GRAY, turnMillidegrees: 0, aboutX: 0.5, aboutY: 0.5 };
  const faint = new Uint8Array(SIDE * SIDE * 4), clear = shoot(GREEN, [70, 90, 150]);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const deep = Math.min(52 - Math.abs(x - SIDE / 2), 84 - Math.abs(y - SIDE / 2)), weave = 0.03 * Math.sin(x / 2) * Math.sin(y / 2);
    const shade = deep < 0 ? 1 : 0.985 - 0.35 * Math.max(0, Math.min(1, (deep - 10) / 30)) + weave * Math.min(1, deep / 12);
    faint.set([...WHITE.map(value => Math.min(255, Math.round(value * shade))), 255], (y * SIDE + x) * 4);
  }
  expect(redrawForSet(faint, size, { x: 0, y: 0, ...size, redraw }).torn).toBe(true);
  expect(redrawForSet(clear, size, { x: 0, y: 0, ...size, redraw }).torn).toBe(false);
});
