import { describe, expect, it } from 'vitest';

import {
  applyLiquifyDab,
  applyLiquifyPath,
  createLiquifyField,
  liquifyDisplacementReadRect,
  liquifyFieldPixelBounds,
  liquifyGridRectToPixelRect,
  liquifyGridSize,
  unionLiquifyGridRects,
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

function sampleDisplacementCpu(field: LiquifyField, layerWidth: number, layerHeight: number, px: number, py: number): [number, number] {
  const gx = ((px + 0.5) * field.width) / layerWidth - 0.5;
  const gy = ((py + 0.5) * field.height) / layerHeight - 0.5;
  const bx = Math.floor(gx);
  const by = Math.floor(gy);
  const fx = gx - bx;
  const fy = gy - by;
  const at = (x: number, y: number, component: 0 | 1) => {
    const cx = Math.min(field.width - 1, Math.max(0, x));
    const cy = Math.min(field.height - 1, Math.max(0, y));
    return field.data[(cy * field.width + cx) * 2 + component]!;
  };
  const ox = (at(bx, by, 0) * (1 - fx) + at(bx + 1, by, 0) * fx) * (1 - fy)
    + (at(bx, by + 1, 0) * (1 - fx) + at(bx + 1, by + 1, 0) * fx) * fy;
  const oy = (at(bx, by, 1) * (1 - fx) + at(bx + 1, by, 1) * fx) * (1 - fy)
    + (at(bx, by + 1, 1) * (1 - fx) + at(bx + 1, by + 1, 1) * fx) * fy;
  return [ox, oy];
}

describe('dirty grid/pixel rects and displaced read rect', () => {
  it('applyLiquifyDab returns null on zero-motion push, invalid inputs, and out-of-bounds dabs', () => {
    const field = createLiquifyField(32, 32);
    expect(applyLiquifyDab(field, { x: 16, y: 16, dx: 0, dy: 0, radius: 5, strength: 1, mode: 'push' })).toBeNull();
    expect(applyLiquifyDab(field, { x: 16, y: 16, dx: 2, dy: 0, radius: 0, strength: 1, mode: 'push' })).toBeNull();
    expect(applyLiquifyDab(field, { x: 16, y: 16, dx: 2, dy: 0, radius: 5, strength: 0, mode: 'push' })).toBeNull();
    expect(applyLiquifyDab(field, { x: Number.NaN, y: 16, dx: 2, dy: 0, radius: 5, strength: 1, mode: 'push' })).toBeNull();
    expect(applyLiquifyDab(field, { x: -50, y: -50, dx: 2, dy: 0, radius: 5, strength: 1, mode: 'push' })).toBeNull();
  });

  it('applyLiquifyDab returns exact touched grid rect including zero-return transitions', () => {
    const field = createLiquifyField(40, 30);
    const first = applyLiquifyDab(field, { x: 20, y: 15, dx: 4, dy: -2, radius: 4, strength: 1, mode: 'push' });
    expect(first).not.toBeNull();
    // Every changed cell lies inside `first`, and the mapped pixel rect matches liquifyFieldPixelBounds.
    expect(liquifyGridRectToPixelRect(first!, field.width, field.height, 400, 300)).toEqual(
      liquifyFieldPixelBounds(field, 400, 300),
    );
    // Exact opposite dab cancels the center cell back to exact zero (and off-center
    // Float32 cells within 1e-6) while still reporting the full dirty grid rect.
    const reversed = applyLiquifyDab(field, { x: 20, y: 15, dx: -4, dy: 2, radius: 4, strength: 1, mode: 'push' });
    expect(reversed).toEqual(first);
    expect(cell(field, 20, 15)).toEqual({ dx: 0, dy: 0 });
    for (let i = 0; i < field.data.length; i += 1) {
      expect(Math.abs(field.data[i]!)).toBeLessThan(1e-6);
    }
  });

  it('applyLiquifyPath returns combined dirty grid/pixel rect for a multi-step drag and null for zero push', () => {
    const grid = liquifyGridSize(600, 400, 128);
    const gridScale = grid.width / 600;
    const field = createLiquifyField(grid.width, grid.height);

    expect(applyLiquifyPath(field, {
      fromX: 200, fromY: 150, toX: 200, toY: 150,
      layerWidth: 600, layerHeight: 400, gridScale, brushSize: 80, strength: 1, mode: 'push',
    })).toBeNull();

    const dirty = applyLiquifyPath(field, {
      fromX: 200, fromY: 150, toX: 320, toY: 190,
      layerWidth: 600, layerHeight: 400, gridScale, brushSize: 80, strength: 0.9, mode: 'push',
    });
    expect(dirty).not.toBeNull();
    expect(dirty!.pixelRect).toEqual(liquifyFieldPixelBounds(field, 600, 400));
    expect(unionLiquifyGridRects(null, dirty!.gridRect)).toEqual(dirty!.gridRect);
    expect(unionLiquifyGridRects(dirty!.gridRect, null)).toEqual(dirty!.gridRect);
  });

  it.each([
    ['push right', 'push', { x: 30, y: 20, dx: 8, dy: 0 }],
    ['push left-up', 'push', { x: 30, y: 20, dx: -10, dy: -7 }],
    ['push down-right near corner', 'push', { x: 58, y: 38, dx: 9, dy: 9 }],
    ['grow', 'grow', { x: 25, y: 18, dx: 0, dy: 0 }],
    ['shrink', 'shrink', { x: 25, y: 18, dx: 0, dy: 0 }],
    ['twirl', 'twirl', { x: 25, y: 18, dx: 0, dy: 0 }],
  ] as const)(
    'liquifyDisplacementReadRect covers every gl.LINEAR source texel tapped by warpFragmentShader (%s)',
    (_label, mode, dab) => {
      const layerWidth = 320;
      const layerHeight = 220;
      const grid = liquifyGridSize(layerWidth, layerHeight, 64);
      const field = createLiquifyField(grid.width, grid.height);
      const gridRect = applyLiquifyDab(field, { ...dab, radius: 6, strength: 1, mode })!;
      const writeRect = liquifyGridRectToPixelRect(gridRect, field.width, field.height, layerWidth, layerHeight)!;
      const readRect = liquifyDisplacementReadRect(
        field.data,
        field.width,
        field.height,
        layerWidth,
        layerHeight,
        writeRect,
      )!;
      expect(readRect).not.toBeNull();

      for (let py = writeRect.y; py < writeRect.y + writeRect.h; py += 1) {
        const vUvY = 1 - (py + 0.5) / layerHeight;
        for (let px = writeRect.x; px < writeRect.x + writeRect.w; px += 1) {
          const vUvX = (px + 0.5) / layerWidth;
          const [ox, oy] = sampleDisplacementCpu(field, layerWidth, layerHeight, px, py);
          if (ox === 0 && oy === 0) continue;

          // Mirror warpFragmentShader: uv = clamp(vUv + vec2(ox, -oy) / uGridSize, 0, 1).
          const su = Math.max(0, Math.min(1, vUvX + ox / field.width));
          const sv = Math.max(0, Math.min(1, vUvY - oy / field.height));
          // Convert back to top-down texel-center coords sampled by gl.LINEAR.
          const topDownX = su * layerWidth - 0.5;
          const topDownY = (1 - sv) * layerHeight - 0.5;
          const ix0 = Math.max(0, Math.min(layerWidth - 1, Math.floor(topDownX)));
          const ix1 = Math.max(0, Math.min(layerWidth - 1, Math.floor(topDownX) + 1));
          const iy0 = Math.max(0, Math.min(layerHeight - 1, Math.floor(topDownY)));
          const iy1 = Math.max(0, Math.min(layerHeight - 1, Math.floor(topDownY) + 1));

          expect(ix0).toBeGreaterThanOrEqual(readRect.x);
          expect(ix1).toBeLessThan(readRect.x + readRect.w);
          expect(iy0).toBeGreaterThanOrEqual(readRect.y);
          expect(iy1).toBeLessThan(readRect.y + readRect.h);
        }
      }
    },
  );
});

describe('applyLiquifyDab selection weight', () => {
  const modes: readonly LiquifyMode[] = ['push', 'grow', 'shrink', 'twirl'];
  const leftOut = (gx: number) => (gx < 10 ? 0 : 1);

  it.each(modes)('%s leaves every unselected cell at zero and still moves selected cells', (mode) => {
    const field = createLiquifyField(21, 21);
    let calls = 0;
    const rect = applyLiquifyDab(field, {
      x: 10, y: 10, dx: 3, dy: 2, radius: 6, strength: 1, mode,
      selectionWeight: (gx) => { calls += 1; return leftOut(gx); },
    });
    expect(calls).toBeGreaterThan(0);
    expect(rect).not.toBeNull();
    expect(rect!.x).toBeGreaterThanOrEqual(10);
    for (let gy = 0; gy < 21; gy += 1) {
      for (let gx = 0; gx < 10; gx += 1) expect(cell(field, gx, gy)).toEqual({ dx: 0, dy: 0 });
    }
    expect(Math.hypot(cell(field, 12, 12).dx, cell(field, 12, 12).dy)).toBeGreaterThan(0);
  });

  it('scales a feathered cell by its selection value', () => {
    const full = createLiquifyField(21, 21);
    const half = createLiquifyField(21, 21);
    const dab = { x: 10, y: 10, dx: 0, dy: 0, radius: 6, strength: 1, mode: 'grow' as const };
    applyLiquifyDab(full, dab);
    applyLiquifyDab(half, { ...dab, selectionWeight: () => 0.5 });
    expect(cell(half, 12, 11).dx).toBeCloseTo(cell(full, 12, 11).dx * 0.5, 6);
    expect(cell(half, 12, 11).dy).toBeCloseTo(cell(full, 12, 11).dy * 0.5, 6);
  });

  it('returns null when the whole brush lies outside the selection', () => {
    const field = createLiquifyField(21, 21);
    expect(applyLiquifyDab(field, {
      x: 10, y: 10, dx: 2, dy: 0, radius: 6, strength: 1, mode: 'push', selectionWeight: () => 0,
    })).toBeNull();
    expect(field.data.every((value) => value === 0)).toBe(true);
    expect(applyLiquifyPath(field, {
      fromX: 5, fromY: 10, toX: 15, toY: 10, layerWidth: 21, layerHeight: 21, gridScale: 1,
      brushSize: 12, strength: 1, mode: 'push', selectionWeight: () => 0,
    })).toBeNull();
  });
});

describe('applyLiquifyDab reverse (Alt)', () => {
  const at = (mode: LiquifyMode, reverse: boolean) => {
    const field = createLiquifyField(21, 21);
    applyLiquifyDab(field, { x: 10, y: 10, dx: 3, dy: 0, radius: 6, strength: 1, mode, reverse });
    return field;
  };

  it('turns grow into shrink and shrink into grow', () => {
    expect(at('grow', true).data).toEqual(at('shrink', false).data);
    expect(at('shrink', true).data).toEqual(at('grow', false).data);
  });

  it('turns twirl the other way and leaves push unchanged', () => {
    const forward = at('twirl', false);
    const back = at('twirl', true);
    expect(cell(back, 12, 10).dy).toBeCloseTo(-cell(forward, 12, 10).dy, 6);
    expect(cell(forward, 12, 10).dy).not.toBe(0);
    expect(at('push', true).data).toEqual(at('push', false).data);
  });
});
