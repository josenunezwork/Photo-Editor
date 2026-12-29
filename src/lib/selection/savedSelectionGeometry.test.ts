import { describe, expect, it } from 'vitest';

import { createSavedSelection, savedSelectionToSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask } from '@/model/Selection';

import { moveSavedSelections } from './savedSelectionGeometry';
import { materializeSelectionGeometry, planSelectionGeometry, type SelectionGeometryOperation } from './selectionGeometry';

const FROM = { w: 23, h: 17 };

/** A soft, lopsided patch in stored steps of 1/255, touching the top edge. */
function patch(left = 5, top = 0) {
  const data = new Float32Array(FROM.w * FROM.h);
  for (let y = 0; y < 9; y += 1) for (let x = 0; x < 11 - y; x += 1) data[(top + y) * FROM.w + left + x] = Math.min(255, 40 + x * 31 + y * 7) / 255;
  return createSelectionFromNormalizedMask(FROM.w, FROM.h, data, 3);
}

describe('saved selections follow the photo', () => {
  it.each<[string, SelectionGeometryOperation]>([
    ['flip across', { kind: 'flip-horizontal' }],
    ['flip down', { kind: 'flip-vertical' }],
    ['turn right', { kind: 'rotate-90-cw' }],
    ['turn left', { kind: 'rotate-90-ccw' }],
    ['half turn', { kind: 'rotate-180' }],
    ['crop through the patch', { kind: 'crop', width: 9, height: 6, offset: { x: -7, y: -2 } }],
    ['crop past the edges', { kind: 'crop', width: 30, height: 25, offset: { x: 4, y: 3 } }],
    ['Canvas Size', { kind: 'resize', width: 12, height: 40, offset: { x: -6, y: 11 } }],
    ['crop to an output size', { kind: 'crop', width: 26, height: 18, offset: { x: -4, y: 0 }, scale: 2 }],
    ['Straighten', { kind: 'crop', width: 18, height: 12, offset: { x: -2, y: -1 }, angle: 7 }],
    ['Image Size', { kind: 'scale', width: 41, height: 29 }],
  ])('lands where the live selection lands: %s', (_name, operation) => {
    const live = patch();
    const record = createSavedSelection({ id: 'a', name: 'Cup', selection: live })!;
    const plan = planSelectionGeometry(live, operation)!;
    const expected = materializeSelectionGeometry(plan);
    const [next] = moveSavedSelections([record], FROM, operation);
    expect(next).toMatchObject({ id: 'a', name: 'Cup', width: plan.width, height: plan.height, feather: 3 });
    const loaded = savedSelectionToSelection(next!, plan.width, plan.height)!;
    expect(loaded.data.length).toBe(expected.data.length);
    // A stored selection has 255 steps; nothing may differ by more than the half step of rounding.
    const worst = expected.data.reduce((most, value, index) => Math.max(most, Math.abs(value - loaded.data[index]!)), 0);
    expect(worst).toBeLessThan(0.501 / 255);
  });

  it('keeps the name of one that lies outside the new frame, covering nothing', () => {
    const record = createSavedSelection({ id: 'a', name: 'Cup', selection: patch() })!;
    const [next] = moveSavedSelections([record], FROM, { kind: 'crop', width: 4, height: 5, offset: { x: 0, y: -12 } });
    expect(next).toMatchObject({ id: 'a', name: 'Cup', width: 4, height: 5 });
    expect(savedSelectionToSelection(next!, 4, 5)).toBeNull();
  });
});
