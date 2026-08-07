import { describe, expect, it } from 'vitest';

import { createSelectionFromMask } from '@/model/Selection';

import { composeQuickMaskSelection, composeQuickMaskValue } from './quickMaskStroke';

const W = 8;
const H = 4;

function coverageWith(entries: Record<number, number>): Float32Array {
  const coverage = new Float32Array(W * H);

  for (const [index, value] of Object.entries(entries)) {
    coverage[Number(index)] = value;
  }

  return coverage;
}

describe('composeQuickMaskValue', () => {
  it('pulls brush and pencil strokes toward the foreground gray', () => {
    expect(composeQuickMaskValue(0, 1, 1, 'brush', 1)).toBe(1);
    expect(composeQuickMaskValue(1, 1, 0, 'brush', 1)).toBe(0);
    expect(composeQuickMaskValue(0.25, 1, 0.75, 'pencil', 1)).toBeCloseTo(0.75, 6);
    expect(composeQuickMaskValue(0, 0.5, 1, 'brush', 1)).toBeCloseTo(0.5, 6);
    // Mid-gray paints partial coverage from either direction.
    expect(composeQuickMaskValue(0, 1, 0.5, 'brush', 1)).toBeCloseTo(0.5, 6);
    expect(composeQuickMaskValue(1, 1, 0.5, 'pencil', 1)).toBeCloseTo(0.5, 6);
  });

  it('erases toward zero regardless of the foreground', () => {
    expect(composeQuickMaskValue(1, 1, 1, 'eraser', 1)).toBe(0);
    expect(composeQuickMaskValue(0.8, 0.5, 0, 'eraser', 1)).toBeCloseTo(0.4, 6);
    expect(composeQuickMaskValue(0.8, 0, 1, 'eraser', 1)).toBeCloseTo(0.8, 6);
  });

  it('scales effective coverage by the opacity fraction', () => {
    expect(composeQuickMaskValue(0, 1, 1, 'brush', 0.5)).toBeCloseTo(0.5, 6);
    expect(composeQuickMaskValue(1, 1, 1, 'eraser', 0.25)).toBeCloseTo(0.75, 6);
    expect(composeQuickMaskValue(0, 1, 1, 'brush', 0)).toBe(0);
  });

  it('clamps runaway coverage-times-opacity products to 1', () => {
    expect(composeQuickMaskValue(0, 1, 1, 'brush', 2)).toBe(1);
    expect(composeQuickMaskValue(1, 4, 0, 'brush', 1)).toBe(0);
  });
});

describe('composeQuickMaskSelection', () => {
  it('treats a null base as an all-zero mask', () => {
    const selection = composeQuickMaskSelection(null, W, H, coverageWith({ 9: 1 }), 1, 'brush', 100, null);

    expect(selection).not.toBeNull();
    expect(selection?.data[9]).toBe(1);
    expect(selection?.data[8]).toBe(0);
    expect(selection?.bounds).toEqual({ x: 1, y: 1, w: 1, h: 1 });
  });

  it('returns null when nothing is nonzero, matching Select None semantics', () => {
    expect(composeQuickMaskSelection(null, W, H, new Float32Array(W * H), 1, 'brush', 100, null)).toBeNull();

    const base = createSelectionFromMask(W, H, coverageWith({ 5: 1 }));
    expect(composeQuickMaskSelection(base, W, H, coverageWith({ 5: 1 }), 1, 'eraser', 100, null)).toBeNull();
  });

  it('preserves fractional base values bit-exact outside the dirty rect and composes inside it', () => {
    const baseData = new Float32Array(W * H);
    baseData[0] = 0.12345678;
    baseData[9] = 0.5;
    baseData[27] = 0.87654321;
    const base = createSelectionFromMask(W, H, baseData);
    const exactOutside = base.data[0];
    const exactFarCorner = base.data[27];

    const selection = composeQuickMaskSelection(
      base,
      W,
      H,
      coverageWith({ 9: 1, 27: 1 }),
      1,
      'brush',
      100,
      { x: 1, y: 1, w: 1, h: 1 },
    );

    expect(selection).not.toBeNull();
    // Composed inside the rect (index 9 = x1,y1).
    expect(selection?.data[9]).toBe(1);
    // Coverage at index 27 is OUTSIDE the dirty rect: copied, never composed.
    expect(selection?.data[27]).toBe(exactFarCorner);
    expect(selection?.data[0]).toBe(exactOutside);
  });

  it('honors opacity scaling through the full compose', () => {
    const selection = composeQuickMaskSelection(null, W, H, coverageWith({ 4: 1 }), 1, 'brush', 50, null);

    expect(selection?.data[4]).toBeCloseTo(0.5, 6);
  });

  it('never mutates the base selection', () => {
    const baseData = new Float32Array(W * H);
    baseData[3] = 0.75;
    const base = createSelectionFromMask(W, H, baseData);
    const before = new Float32Array(base.data);

    composeQuickMaskSelection(base, W, H, coverageWith({ 3: 1, 4: 1 }), 0, 'brush', 100, null);
    expect([...base.data]).toEqual([...before]);
  });

  it('keeps the base feather on the composed selection', () => {
    const base = createSelectionFromMask(W, H, coverageWith({ 3: 1 }), 2.5);
    const selection = composeQuickMaskSelection(base, W, H, coverageWith({ 4: 1 }), 1, 'brush', 100, null);

    expect(selection?.feather).toBe(2.5);
  });

  it('clamps an overhanging dirty rect to the document', () => {
    const selection = composeQuickMaskSelection(
      null,
      W,
      H,
      coverageWith({ [W * H - 1]: 1 }),
      1,
      'brush',
      100,
      { x: W - 2, y: H - 2, w: 10, h: 10 },
    );

    expect(selection?.data[W * H - 1]).toBe(1);
    expect(selection?.bounds).toEqual({ x: W - 1, y: H - 1, w: 1, h: 1 });
  });

  it('rejects a coverage buffer that does not match the document size', () => {
    expect(() => composeQuickMaskSelection(null, W, H, new Float32Array(3), 1, 'brush', 100, null))
      .toThrowError(/does not match the document dimensions/);
  });

  it('returns a fresh selection object with recomputed bounds', () => {
    const base = createSelectionFromMask(W, H, coverageWith({ 0: 1 }));
    const selection = composeQuickMaskSelection(base, W, H, coverageWith({ 1: 1 }), 1, 'brush', 100, null);

    expect(selection).not.toBe(base);
    expect(selection?.data).not.toBe(base.data);
    expect(selection?.bounds).toEqual({ x: 0, y: 0, w: 2, h: 1 });
  });
});
