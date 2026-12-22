import { describe, expect, it } from 'vitest';
import { PROMPT_OBJECT_MASK_SIZE } from './promptObjectModel';
import { clickNudgePoints, resolveClickNudges } from './sam2ClickNudge';

const M = PROMPT_OBJECT_MASK_SIZE, W = 1000, H = 1000;
type Inside = (x: number, y: number) => boolean;
/** A decode whose three candidates are all `inside` (fractions of the photo). */
const decode = (point: { x: number; y: number }, inside: Inside, iou = 0.8) => {
  const plane = Float32Array.from({ length: M * M }, (_, i) => (inside(((i % M) + 0.5) / M, (Math.floor(i / M) + 0.5) / M) ? 4 : -4));
  const logits = new Float32Array(3 * M * M);
  for (let k = 0; k < 3; k++) logits.set(plane, k * M * M);
  return { point, logits, iou: new Float32Array([iou, iou, iou]) };
};
const click = { x: 500, y: 500 };
/** Right of the click, stopping a cell short of it, as on a table's edge. */
const table: Inside = (x, y) => x > 0.505 && x < 0.9 && y > 0.2 && y < 0.9;
const wall: Inside = (x, y) => x < 0.495 && x > 0.1 && y > 0.2 && y < 0.8;
const nothing: Inside = () => false;

describe('a click on an object’s very edge', () => {
  const [left, right, up, down] = clickNudgePoints(click, W, H) as [typeof click, typeof click, typeof click, typeof click];

  it('asks one percent away on each side, inside the photo', () => {
    expect([left, right, up, down]).toEqual([{ x: 490, y: 500 }, { x: 510, y: 500 }, { x: 500, y: 490 }, { x: 500, y: 510 }]);
    expect(clickNudgePoints({ x: 0, y: 0 }, W, H)).toHaveLength(2);
  });

  it('takes the object two points agree on, and the surer one of two', () => {
    const covered = (mask: Uint8Array | null, x: number) => mask![500 * W + x]!;
    const near = { ...right, y: 501 };
    const mask = resolveClickNudges(click, [decode(left, nothing), decode(right, table), decode(near, table)], W, H);
    expect([covered(mask, 700), covered(mask, 300)]).toEqual([255, 0]);
    const both = resolveClickNudges(click, [decode(left, wall, 0.5), decode({ ...left, y: 501 }, wall, 0.5), decode(right, table), decode(near, table)], W, H);
    expect([covered(both, 700), covered(both, 300)]).toEqual([255, 0]);
  });

  it('stays refused for one point alone, an object away from the click, and a backdrop', () => {
    expect(resolveClickNudges(click, [decode(left, nothing), decode(right, table)], W, H)).toBeNull();
    const far: Inside = (x, y) => (x > 0.7 && x < 0.9 && y > 0.2 && y < 0.9);
    expect(resolveClickNudges(click, [decode({ x: 800, y: 500 }, far), decode({ x: 810, y: 500 }, far)], W, H)).toBeNull();
    const backdrop: Inside = (x, y) => y > 0.505 || x > 0.95;
    expect(resolveClickNudges(click, [decode(down, backdrop), decode({ x: 505, y: 510 }, backdrop)], W, H)).toBeNull();
  });
});
