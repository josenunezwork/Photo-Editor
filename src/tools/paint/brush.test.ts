import { describe, expect, it } from 'vitest';

import { createEmptySelection, createSelectionFromMask } from '@/model/Selection';

import {
  beginBrushStroke,
  coverageToTextureBytes,
  extendBrushStroke,
  type BrushOptions,
  type BrushStroke,
} from './brush';

function options(overrides: Partial<BrushOptions> = {}): BrushOptions {
  return {
    size: 10,
    hardness: 80,
    opacity: 100,
    flow: 100,
    spacing: 25,
    kind: 'brush',
    ...overrides,
  };
}

const at = (stroke: BrushStroke, x: number, y: number) => stroke.coverage[y * stroke.width + x] ?? 0;

describe('coverageToTextureBytes', () => {
  it('maps coverage to grayscale RGBA bytes and clamps out-of-range values', () => {
    const bytes = coverageToTextureBytes(new Float32Array([0, 0.5, 1, 2, -1, 0.2]));

    expect(bytes).toHaveLength(6 * 4);
    // 0 -> 0, 0.5 -> 128, 1 -> 255, 2 -> clamp 255, -1 -> clamp 0, 0.2 -> 51
    expect([bytes[0], bytes[4], bytes[8], bytes[12], bytes[16], bytes[20]]).toEqual([0, 128, 255, 255, 0, 51]);
    // RGB channels are equal and alpha is always opaque.
    for (let i = 0; i < 6; i += 1) {
      expect(bytes[i * 4 + 1]).toBe(bytes[i * 4]);
      expect(bytes[i * 4 + 2]).toBe(bytes[i * 4]);
      expect(bytes[i * 4 + 3]).toBe(255);
    }
  });
});

describe('beginBrushStroke', () => {
  it('stamps a soft dab: strong at the center, fading outward, zero beyond the radius', () => {
    const stroke = beginBrushStroke(21, 21, { x: 0, y: 0 }, { x: 10, y: 10, pressure: 1 }, options(), null);

    const center = at(stroke, 10, 10);
    const mid = at(stroke, 13, 10); // ~3.5 px from center, inside the radius
    expect(center).toBeGreaterThan(0.5);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(center); // soft falloff
    expect(at(stroke, 10, 17)).toBe(0); // 7.5 px out: beyond radius (5) + 1
    expect(at(stroke, 0, 0)).toBe(0); // far corner untouched
    expect(stroke.bounds).not.toBeNull();
  });

  it('honors the active selection: an empty selection produces no coverage', () => {
    const selection = createEmptySelection(21, 21);
    const stroke = beginBrushStroke(21, 21, { x: 0, y: 0 }, { x: 10, y: 10, pressure: 1 }, options(), selection);

    expect(stroke.coverage.some((v) => v > 0)).toBe(false);
    expect(stroke.bounds).toBeNull();
  });

  it('clips coverage to the selected region', () => {
    // Left half selected (1), right half unselected (0).
    const w = 21;
    const h = 21;
    const mask = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        mask[y * w + x] = x < 10 ? 1 : 0;
      }
    }
    const selection = createSelectionFromMask(w, h, mask);

    const inside = beginBrushStroke(w, h, { x: 0, y: 0 }, { x: 4, y: 10, pressure: 1 }, options(), selection);
    const outside = beginBrushStroke(w, h, { x: 0, y: 0 }, { x: 16, y: 10, pressure: 1 }, options(), selection);

    expect(at(inside, 4, 10)).toBeGreaterThan(0);
    expect(outside.coverage.some((v) => v > 0)).toBe(false);
  });
});

describe('extendBrushStroke', () => {
  it('spaces dabs by the pitch and tracks the leftover distance', () => {
    // size 10, spacing 100 -> pitch = 10.
    const stroke = beginBrushStroke(41, 41, { x: 0, y: 0 }, { x: 5, y: 5, pressure: 1 }, options({ spacing: 100 }), null);
    expect(at(stroke, 5, 5)).toBeGreaterThan(0);

    extendBrushStroke(stroke, { x: 5, y: 20, pressure: 1 }, options({ spacing: 100 }), null);

    // Distance 15 over pitch 10 stamps one interior dab at y=15, leftover 5.
    expect(at(stroke, 5, 15)).toBeGreaterThan(0);
    expect(stroke.distanceSinceLastDab).toBeCloseTo(5, 5);
    expect(stroke.last).toEqual({ x: 5, y: 20, pressure: 1 });
  });

  it('ignores a zero-length move', () => {
    const stroke = beginBrushStroke(21, 21, { x: 0, y: 0 }, { x: 10, y: 10, pressure: 1 }, options(), null);
    extendBrushStroke(stroke, { x: 10, y: 10, pressure: 1 }, options(), null);

    expect(stroke.distanceSinceLastDab).toBe(0);
    expect(stroke.last).toEqual({ x: 10, y: 10, pressure: 1 });
  });
});

describe('pencil stamp', () => {
  it('uses a hard circular edge and ignores the hardness control', () => {
    // radius = size * 0.5 = 4 for both hardness settings.
    const soft = beginBrushStroke(21, 21, { x: 0, y: 0 }, { x: 10, y: 10, pressure: 1 }, options({ kind: 'pencil', hardness: 0 }), null);
    const hard = beginBrushStroke(21, 21, { x: 0, y: 0 }, { x: 10, y: 10, pressure: 1 }, options({ kind: 'pencil', hardness: 100 }), null);

    // Inside the radius is fully covered regardless of hardness; outside is empty.
    expect(at(soft, 10, 10)).toBe(1);
    expect(at(soft, 10, 13)).toBe(1); // 3.5 px < radius 4
    expect(at(soft, 10, 16)).toBe(0); // 6.5 px > radius
    expect(at(hard, 10, 10)).toBe(1);
    expect(at(hard, 10, 13)).toBe(1);
  });
});

describe('non-destructively scaled layer brush geometry', () => {
  it('keeps the brush circular in displayed space under non-uniform layer scaling', () => {
    const stroke = beginBrushStroke(
      40,
      40,
      { x: 0, y: 0 },
      { x: 20, y: 20, pressure: 1 },
      options({ size: 12, hardness: 100 }),
      null,
      {
        offset: { x: 0, y: 0 },
        rotation: 0,
        size: { w: 80, h: 20 },
        sourceSize: { w: 40, h: 40 },
      },
    );
    const covered: Array<{ x: number; y: number }> = [];

    for (let y = 0; y < stroke.height; y += 1) {
      for (let x = 0; x < stroke.width; x += 1) {
        if ((stroke.coverage[y * stroke.width + x] ?? 0) > 0) {
          covered.push({ x, y });
        }
      }
    }

    const sourceWidth = Math.max(...covered.map((point) => point.x)) - Math.min(...covered.map((point) => point.x)) + 1;
    const sourceHeight = Math.max(...covered.map((point) => point.y)) - Math.min(...covered.map((point) => point.y)) + 1;
    expect(Math.abs(sourceWidth * 2 - sourceHeight * 0.5)).toBeLessThanOrEqual(2);
  });
});
