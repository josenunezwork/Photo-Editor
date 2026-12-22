import { describe, expect, it } from 'vitest';
import type { Selection } from '@/model/Selection';
import { getReducedSelectionPreviewGrid } from '@/model/selectionBlockSummary';
import { clipFillPreview } from './fillPreview';

function area(size: number, x: number, y: number, w: number, h: number): Selection {
  const data = new Float32Array(size * size);
  for (let row = y; row < y + h; row += 1) data.fill(1, row * size + x, row * size + x + w);
  return { id: `area-${x}-${y}`, width: size, height: size, data, bounds: { x, y, w, h }, feather: 0 };
}

const layer = {
  geometry: { offset: { x: 4, y: 0 }, rotation: 0, size: { w: 10, h: 10 }, sourceSize: { w: 10, h: 10 }, quad: null },
  width: 10,
  height: 10,
};

describe('Bucket Fill preview', () => {
  it('is the matched area itself when nothing limits the fill', () => {
    const match = area(20, 2, 2, 8, 8);
    expect(clipFillPreview(match, null, null)).toBe(match);
  });

  it('stops at the selection, as the fill does', () => {
    const clipped = clipFillPreview(area(20, 0, 0, 10, 10), area(20, 6, 7, 10, 10), null);
    expect(clipped.bounds).toEqual({ x: 6, y: 7, w: 4, h: 3 });
    expect(getReducedSelectionPreviewGrid(clipped)?.data.reduce((sum, value) => sum + value, 0)).toBe(12);
  });

  it('stops at the layer that takes the paint', () => {
    expect(clipFillPreview(area(20, 0, 0, 20, 20), null, layer).bounds).toEqual({ x: 4, y: 0, w: 10, h: 10 });
  });

  it('shows nothing when the match is outside the selection', () => {
    expect(clipFillPreview(area(20, 0, 0, 4, 4), area(20, 10, 10, 4, 4), null).bounds).toBeNull();
  });
});
