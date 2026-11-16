import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { selectionBoundary } from './selectionOutline';

const viewport = { zoom: 1, panX: 0, panY: 0 };
const size = { width: 1440, height: 900 };

function selection() {
  vi.stubGlobal('Path2D', class { moveTo = vi.fn(); lineTo = vi.fn(); });
  return createSelectionFromNormalizedMask(2, 2, Float32Array.of(0, 1, 0, 1));
}

afterEach(() => vi.unstubAllGlobals());

describe('selection boundary reuse', () => {
  it('reuses edges across independent History selection identities over the same immutable plane', () => {
    const first = selection();
    const boundary = selectionBoundary(first, viewport, size, 'committed');
    expect(selectionBoundary({ ...first, id: 'another-acceptance' }, viewport, size, 'committed')).toBe(boundary);
    expect(selectionBoundary({ ...first, data: first.data.slice() }, viewport, size, 'committed')).not.toBe(boundary);
  });
  it('keeps the exact contour geometry while skipping uniform interiors', () => {
    const first = selection();
    const boundary = selectionBoundary(first, viewport, size, 'committed');
    if (boundary.kind !== 'path') throw new Error('Expected the small contour to be a path.');
    const path = boundary.path as unknown as { moveTo: ReturnType<typeof vi.fn>; lineTo: ReturnType<typeof vi.fn> };
    expect(path.moveTo.mock.calls).toEqual([[1, 0], [1, 0], [2, 0], [1, 1], [2, 1], [1, 2]]);
    expect(path.lineTo.mock.calls).toEqual([[1, 1], [2, 0], [2, 1], [1, 2], [2, 2], [2, 2]]);
  });
  it('invalidates on every geometry and presentation dependency', () => {
    const first = selection();
    const boundary = selectionBoundary(first, viewport, size, 'committed');
    expect(selectionBoundary(first, { ...viewport, zoom: 2 }, size, 'committed')).not.toBe(boundary);
    expect(selectionBoundary(first, { ...viewport, panX: 1 }, size, 'committed')).not.toBe(boundary);
    expect(selectionBoundary(first, viewport, { ...size, height: 720 }, 'committed')).not.toBe(boundary);
    expect(selectionBoundary(first, viewport, size, 'preview')).not.toBe(boundary);
    expect(selectionBoundary({ ...first, bounds: null }, viewport, size, 'committed')).not.toBe(boundary);
  });
  it('evicts an old view after four newer views instead of retaining unbounded raster boundaries', () => {
    const first = selection();
    const boundary = selectionBoundary(first, viewport, size, 'committed');
    for (let panY = 1; panY <= 4; panY++) selectionBoundary(first, { ...viewport, panY }, size, 'committed');
    expect(selectionBoundary(first, viewport, size, 'committed')).not.toBe(boundary);
  });
});
