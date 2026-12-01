import { describe, expect, it } from 'vitest';

import {
  applyLiquifyDab,
  createLiquifyField,
  liquifyFieldPixelBounds,
  liquifyGridSize,
  type LiquifyField,
  type LiquifyMode,
} from './liquify';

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

/**
 * CPU mirror of the warp shader's grid read for top-down layer pixel (px, py):
 * the clamped bilinear sample at `(p + 0.5) * grid / layer - 0.5`. The shader
 * copies a pixel exactly when this is zero, so the non-zero set is the footprint
 * Liquify history has to retain.
 */
function shaderReadsDisplacement(field: LiquifyField, layerWidth: number, layerHeight: number, px: number, py: number): boolean {
  const gx = (px + 0.5) * field.width / layerWidth - 0.5;
  const gy = (py + 0.5) * field.height / layerHeight - 0.5;
  const bx = Math.floor(gx);
  const by = Math.floor(gy);
  const fx = gx - bx;
  const fy = gy - by;
  const at = (x: number, y: number, component: 0 | 1) => {
    const cx = Math.min(field.width - 1, Math.max(0, x));
    const cy = Math.min(field.height - 1, Math.max(0, y));
    return field.data[(cy * field.width + cx) * 2 + component]!;
  };
  return ([0, 1] as const).some((component) => {
    const top = at(bx, by, component) * (1 - fx) + at(bx + 1, by, component) * fx;
    const bottom = at(bx, by + 1, component) * (1 - fx) + at(bx + 1, by + 1, component) * fx;
    return top * (1 - fy) + bottom * fy !== 0;
  });
}

describe('liquifyFieldPixelBounds', () => {
  it('is null for a field with no displacement', () => {
    expect(liquifyFieldPixelBounds(createLiquifyField(40, 30), 400, 300)).toBeNull();
  });

  it.each([
    ['an interior push on a coarse grid', 300, 200, { x: 20, y: 9, dx: 3, dy: -2 }],
    ['a push clipped by the top-left corner', 300, 200, { x: 1, y: 1, dx: 2, dy: 2 }],
    ['a push clipped by the bottom-right corner', 300, 200, { x: 62, y: 41, dx: -2, dy: 1 }],
    ['an interior push on a native-size grid', 50, 40, { x: 30, y: 12, dx: 1, dy: 3 }],
  ] as const)('covers every pixel the warp shader moves for %s, with at most two pixels of slack', (_name, layerWidth, layerHeight, dab) => {
    const grid = liquifyGridSize(layerWidth, layerHeight, 64);
    const field = createLiquifyField(grid.width, grid.height);
    applyLiquifyDab(field, { ...dab, radius: 5, strength: 1, mode: 'push' });

    let minX: number = layerWidth;
    let minY: number = layerHeight;
    let maxX = -1;
    let maxY = -1;
    for (let py = 0; py < layerHeight; py += 1) {
      for (let px = 0; px < layerWidth; px += 1) {
        if (!shaderReadsDisplacement(field, layerWidth, layerHeight, px, py)) continue;
        minX = Math.min(minX, px);
        minY = Math.min(minY, py);
        maxX = Math.max(maxX, px);
        maxY = Math.max(maxY, py);
      }
    }
    expect(maxX).toBeGreaterThanOrEqual(0);

    const bounds = liquifyFieldPixelBounds(field, layerWidth, layerHeight)!;
    expect(bounds.x).toBeLessThanOrEqual(minX);
    expect(bounds.y).toBeLessThanOrEqual(minY);
    expect(bounds.x + bounds.w).toBeGreaterThan(maxX);
    expect(bounds.y + bounds.h).toBeGreaterThan(maxY);
    expect(minX - bounds.x).toBeLessThanOrEqual(2);
    expect(minY - bounds.y).toBeLessThanOrEqual(2);
    expect(bounds.x + bounds.w - 1 - maxX).toBeLessThanOrEqual(2);
    expect(bounds.y + bounds.h - 1 - maxY).toBeLessThanOrEqual(2);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.w).toBeLessThanOrEqual(layerWidth);
    expect(bounds.y + bounds.h).toBeLessThanOrEqual(layerHeight);
  });
});
