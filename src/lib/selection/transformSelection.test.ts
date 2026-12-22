import { describe, expect, it } from 'vitest';

import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';

import {
  resizeSelectionTransform,
  selectionOutlinePath,
  selectionTransformBox,
  transformSelectionMask,
  turnSelectionTransform,
} from './transformSelection';

function rect(width: number, height: number, x: number, y: number, w: number, h: number): Selection {
  const data = new Float32Array(width * height);
  for (let row = y; row < y + h; row += 1) data.fill(1, row * width + x, row * width + x + w);
  return createSelectionFromNormalizedMask(width, height, data);
}
const covered = (selection: Selection) => selection.data.reduce((sum, value) => sum + value, 0);

describe('transform selection', () => {
  const source = rect(20, 16, 4, 4, 6, 4);
  const box = selectionTransformBox(source.bounds!);

  it('returns the same selection when nothing moved', () => {
    expect(transformSelectionMask(source, box)).toBe(source);
  });

  it('moves by whole pixels exactly and cuts off what leaves the photo', () => {
    const moved = transformSelectionMask(source, { ...box, cx: box.cx + 5, cy: box.cy + 2 });
    expect(moved.bounds).toEqual({ x: 9, y: 6, w: 6, h: 4 });
    expect(covered(moved)).toBe(24);
    const cut = transformSelectionMask(source, { ...box, cx: box.cx - 7 });
    expect(cut.bounds).toEqual({ x: 0, y: 4, w: 3, h: 4 });
    expect(transformSelectionMask(source, { ...box, cx: 500 }).bounds).toBeNull();
  });

  it('scales the covered area with the box, both ways', () => {
    expect(covered(transformSelectionMask(source, { ...box, w: 12, h: 8 }))).toBeCloseTo(96, 0);
    expect(covered(transformSelectionMask(source, { ...box, w: 3, h: 2 }))).toBeCloseTo(6, 0);
  });

  it('turns a quarter turn into the swapped rectangle', () => {
    const turned = transformSelectionMask(source, { ...box, angle: Math.PI / 2 });
    expect(turned.bounds).toEqual({ x: 5, y: 3, w: 4, h: 6 });
    expect(covered(turned)).toBeCloseTo(24, 3);
  });

  it('keeps the opposite corner still, and the center still from the center', () => {
    const right = resizeSelectionTransform(box, { hx: 1, hy: 1 }, { x: 16, y: 12 }, { proportional: false, fromCenter: false });
    expect(right).toEqual({ cx: 10, cy: 8, w: 12, h: 8, angle: 0 });
    const centered = resizeSelectionTransform(box, { hx: 1, hy: 0 }, { x: 12, y: 0 }, { proportional: false, fromCenter: true });
    expect(centered).toEqual({ cx: 7, cy: 6, w: 10, h: 4, angle: 0 });
    const proportional = resizeSelectionTransform(box, { hx: 1, hy: 1 }, { x: 16, y: 9 }, { proportional: true, fromCenter: false });
    expect(proportional.w / proportional.h).toBeCloseTo(1.5);
  });

  it('turns by the angle the pointer sweeps, in steps of 15° when held', () => {
    const swept = turnSelectionTransform(box, { x: 17, y: 6 }, { x: 7, y: 16 }, false);
    expect(swept.angle).toBeCloseTo(Math.PI / 2);
    expect(turnSelectionTransform(box, { x: 17, y: 6 }, { x: 17, y: 9 }, true).angle).toBeCloseTo(Math.PI / 12);
  });

  it('traces the outline as merged runs in the unit square', () => {
    expect(selectionOutlinePath(source)).toBe('M0 0H1M0 1H1M0 0V1M1 0V1');
  });
});
