import { describe, expect, it } from 'vitest';

import { applyLiquifyDab, createLiquifyField, liquifyGridSize, type LiquifyField, type LiquifyMode } from './liquify';

function cell(field: LiquifyField, x: number, y: number): { dx: number; dy: number } {
  const index = (y * field.width + x) * 2;
  return { dx: field.data[index], dy: field.data[index + 1] };
}

function dabAt(field: LiquifyField, x: number, y: number, mode: LiquifyMode, extra: { dx?: number; dy?: number } = {}): void {
  applyLiquifyDab(field, { x, y, dx: extra.dx ?? 0, dy: extra.dy ?? 0, radius: 6, strength: 1, mode });
}

describe('liquifyGridSize', () => {
  it('keeps small layers at native size', () => {
    expect(liquifyGridSize(300, 200, 512)).toEqual({ width: 300, height: 200 });
  });

  it('caps the long edge and preserves aspect ratio', () => {
    expect(liquifyGridSize(2000, 1000, 500)).toEqual({ width: 500, height: 250 });
  });
});

describe('applyLiquifyDab', () => {
  it('push offsets the center cell opposite the drag direction', () => {
    const field = createLiquifyField(21, 21);
    dabAt(field, 10, 10, 'push', { dx: 4, dy: 0 });
    expect(cell(field, 10, 10).dx).toBeLessThan(0);
  });

  it('grow pulls offsets toward the center (magnify)', () => {
    const field = createLiquifyField(21, 21);
    dabAt(field, 10, 10, 'grow');
    // A cell to the right of center should sample toward the center (negative dx).
    expect(cell(field, 13, 10).dx).toBeLessThan(0);
    // A cell below center should sample upward (negative dy).
    expect(cell(field, 10, 13).dy).toBeLessThan(0);
  });

  it('shrink pushes offsets away from the center', () => {
    const field = createLiquifyField(21, 21);
    dabAt(field, 10, 10, 'shrink');
    expect(cell(field, 13, 10).dx).toBeGreaterThan(0);
    expect(cell(field, 10, 13).dy).toBeGreaterThan(0);
  });

  it('twirl produces a tangential offset', () => {
    const field = createLiquifyField(21, 21);
    dabAt(field, 10, 10, 'twirl');
    // Directly above center (offsetY < 0): CCW tangent points +x.
    expect(cell(field, 10, 7).dx).toBeGreaterThan(0);
    // Directly right of center (offsetX > 0): CCW tangent points +y.
    expect(cell(field, 13, 10).dy).toBeGreaterThan(0);
  });

  it('leaves the exact center unmoved for radial modes', () => {
    const field = createLiquifyField(21, 21);
    dabAt(field, 10, 10, 'grow');
    expect(cell(field, 10, 10)).toEqual({ dx: 0, dy: 0 });
  });

  it('leaves cells outside the radius untouched', () => {
    const field = createLiquifyField(41, 41);
    applyLiquifyDab(field, { x: 20, y: 20, dx: 5, dy: 0, radius: 5, strength: 1, mode: 'push' });
    expect(cell(field, 0, 0)).toEqual({ dx: 0, dy: 0 });
  });

  it('rejects NaN and Infinity inputs without corrupting the field', () => {
    const bad: Array<Partial<{ x: number; y: number; dx: number; dy: number; radius: number; strength: number }>> = [
      { x: Number.NaN },
      { y: Number.NaN },
      { dx: Number.NaN },
      { dy: Number.NaN },
      { radius: Number.NaN },
      { strength: Number.NaN },
      { x: Number.POSITIVE_INFINITY },
      { dx: Number.POSITIVE_INFINITY },
    ];

    for (const override of bad) {
      const field = createLiquifyField(21, 21);
      applyLiquifyDab(field, { x: 10, y: 10, dx: 1, dy: 1, radius: 6, strength: 1, mode: 'push', ...override });
      const { dx, dy } = cell(field, 10, 10);
      expect(Number.isFinite(dx)).toBe(true);
      expect(Number.isFinite(dy)).toBe(true);
    }
  });

  it('clamps accumulated magnitude under repeated heavy dabs', () => {
    const field = createLiquifyField(21, 21);
    const maxOffset = Math.max(field.width, field.height);

    for (let i = 0; i < 200; i += 1) {
      applyLiquifyDab(field, { x: 10, y: 10, dx: 999, dy: 999, radius: 6, strength: 1, mode: 'push' });
    }

    const { dx, dy } = cell(field, 10, 10);
    expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(maxOffset + 1e-6);
    expect(Number.isFinite(dx)).toBe(true);
  });
});
