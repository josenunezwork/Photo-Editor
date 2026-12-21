import { describe, expect, it } from 'vitest';

import {
  beginBrushStroke,
  combinedStrokeDirtyRect,
  extendBrushStroke,
  forkBrushStroke,
  strokeCoverageAt,
  strokeDirtyRect,
  strokeHasCoverage,
  type BrushOptions,
} from './brush';
import type { BrushTip } from './brushTip';
import { mirrorSourceSamples } from './symmetry';

function brushOptions(overrides: Partial<BrushOptions> = {}): BrushOptions {
  return {
    size: 10,
    hardness: 100,
    opacity: 100,
    flow: 100,
    spacing: 25,
    kind: 'brush',
    ...overrides,
  };
}

describe('brush, pencil and eraser edge cases at document boundaries', () => {
  it('clips a stroke dragged outside all four edges and back into the document without NaN or OOB bounds', () => {
    const stroke = beginBrushStroke(
      32,
      24,
      { x: 0, y: 0 },
      { x: 0, y: 0, pressure: 1 },
      brushOptions({ size: 8, hardness: 50 }),
      null,
    );

    extendBrushStroke(stroke, { x: -20, y: -15, pressure: 1 }, brushOptions({ size: 8, hardness: 50 }), null);
    extendBrushStroke(stroke, { x: 50, y: 12, pressure: 1 }, brushOptions({ size: 8, hardness: 50 }), null);
    extendBrushStroke(stroke, { x: 31, y: 23, pressure: 1 }, brushOptions({ size: 8, hardness: 50 }), null);
    extendBrushStroke(stroke, { x: 31, y: 40, pressure: 1 }, brushOptions({ size: 8, hardness: 50 }), null);

    const dirty = strokeDirtyRect(stroke);
    expect(dirty).not.toBeNull();
    expect(dirty!.x).toBeGreaterThanOrEqual(0);
    expect(dirty!.y).toBeGreaterThanOrEqual(0);
    expect(dirty!.x + dirty!.w).toBeLessThanOrEqual(32);
    expect(dirty!.y + dirty!.h).toBeLessThanOrEqual(24);
    expect(strokeHasCoverage(stroke)).toBe(true);
    expect(strokeCoverageAt(stroke, 0, 0)).toBeGreaterThan(0);
    expect(strokeCoverageAt(stroke, 31, 23)).toBeGreaterThan(0);
    expect(strokeCoverageAt(stroke, -1, 0)).toBe(0);
    expect(strokeCoverageAt(stroke, 32, 0)).toBe(0);
    expect(strokeCoverageAt(stroke, 0, 24)).toBe(0);
    for (let i = 0; i < stroke.coverage.length; i += 1) {
      const value = stroke.coverage[i]!;
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('handles a 1x1 document with pencil, brush and eraser without overflowing bounds', () => {
    for (const kind of ['brush', 'pencil', 'eraser'] as const) {
      const stroke = beginBrushStroke(
        1,
        1,
        { x: 0, y: 0 },
        { x: 0.5, y: 0.5, pressure: 1 },
        brushOptions({ size: 1, kind }),
        null,
      );
      expect(strokeHasCoverage(stroke), kind).toBe(true);
      expect(strokeDirtyRect(stroke), kind).toEqual({ x: 0, y: 0, w: 1, h: 1 });
      expect(strokeCoverageAt(stroke, 0, 0), kind).toBe(1);
    }
  });

  it('paints the pixel under a 1 px click wherever inside that pixel it lands', () => {
    const corners = [[10.05, 10.05], [10.95, 10.05], [10.05, 10.95], [10.95, 10.95]] as const;
    for (const kind of ['pencil', 'brush', 'eraser'] as const) {
      for (const deferCpuRaster of [false, true]) {
        for (const [x, y] of corners) {
          const label = `${kind} defer=${deferCpuRaster} (${x}, ${y})`;
          const stroke = beginBrushStroke(32, 32, { x: 0, y: 0 }, { x, y, pressure: 1 }, brushOptions({ size: 1, kind, deferCpuRaster }), null);
          expect(strokeHasCoverage(stroke), label).toBe(true);
          expect(strokeCoverageAt(stroke, 10, 10), label).toBe(1);
          expect(strokeDirtyRect(stroke), label).toEqual({ x: 10, y: 10, w: 1, h: 1 });
        }
      }
    }
  });

  it('leaves no gaps when a 1 px pencil is dragged along a diagonal at 100% spacing', () => {
    // The last pixel is left to the dab walk's spacing (no dab lands exactly on the end point).
    const missing: string[] = [];
    for (const deferCpuRaster of [false, true]) {
      for (const offset of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const options = brushOptions({ size: 1, kind: 'pencil', spacing: 100, deferCpuRaster });
        const stroke = beginBrushStroke(32, 32, { x: 0, y: 0 }, { x: 2 + offset, y: 2 + offset, pressure: 1 }, options, null);
        extendBrushStroke(stroke, { x: 20 + offset, y: 20 + offset, pressure: 1 }, options, null);
        for (let i = 2; i < 20; i += 1) if (strokeCoverageAt(stroke, i, i) !== 1) missing.push(`defer=${deferCpuRaster} +${offset}: ${i}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('keeps sub-pixel placement for a thin image tip at ordinary sizes', () => {
    const tip: BrushTip = { id: 'bar', name: 'Bar', width: 40, height: 4, mask: new Float32Array(160).fill(1) };
    for (const size of [10, 16]) {
      for (const tipAngle of [0, 30, 90]) {
        const options = brushOptions({ size, tip, tipAngle, hardness: 50 });
        const a = beginBrushStroke(32, 32, { x: 0, y: 0 }, { x: 16.3, y: 16.2, pressure: 1 }, options, null);
        const b = beginBrushStroke(32, 32, { x: 0, y: 0 }, { x: 16.5, y: 16.5, pressure: 1 }, options, null);
        let differing = 0;
        for (let y = 0; y < 32; y += 1) for (let x = 0; x < 32; x += 1) {
          if (strokeCoverageAt(a, x, y) !== strokeCoverageAt(b, x, y)) differing += 1;
        }
        expect(differing, `size ${size} angle ${tipAngle}`).toBeGreaterThan(0);
      }
    }
  });

  it('does not shift a vertical thin image tip along its long axis', () => {
    const tip: BrushTip = { id: 'thin-bar', name: 'Thin Bar', width: 40, height: 4, mask: new Float32Array(160).fill(1) };
    const stroke = beginBrushStroke(32, 32, { x: 0, y: 0 }, { x: 16.4, y: 16.05, pressure: 1 }, brushOptions({ size: 10, hardness: 50, tip, tipAngle: 90 }), null);
    expect(strokeCoverageAt(stroke, 16, 21)).toBe(0);
    expect(strokeCoverageAt(stroke, 16, 20)).toBe(1);
  });

  it('paints the pixel under a corner click at every size below the 1.5 px regime, pressure tapers included', () => {
    const misses: string[] = [];
    for (const kind of ['pencil', 'brush', 'eraser'] as const) {
      for (const [size, pressure] of [[1, 1], [1.1, 1], [1.2, 1], [1.3, 1], [1.4, 1], [2, 0.6], [2, 0.65]] as const) {
        for (const [x, y] of [[10.05, 10.05], [10.95, 10.95], [10.05, 10.95]] as const) {
          const stroke = beginBrushStroke(32, 32, { x: 0, y: 0 }, { x, y, pressure }, brushOptions({ size, kind }), null);
          // Pressure also scales flow, so a tapered dab lands at its pressure, not 1.
          if (Math.abs(strokeCoverageAt(stroke, 10, 10) - pressure) > 1e-6) misses.push(`${kind} ${size}@${pressure} (${x}, ${y})`);
        }
      }
    }
    expect(misses).toEqual([]);
  });

  it('keeps a soft 1 px Brush and Eraser anti-aliased by sub-pixel position while never painting nothing', () => {
    for (const kind of ['brush', 'eraser'] as const) {
      const at = (x: number, y: number, size: number, hardness = 50) => strokeCoverageAt(
        beginBrushStroke(32, 32, { x: 0, y: 0 }, { x, y, pressure: 1 }, brushOptions({ size, kind, hardness }), null), 10, 10);
      expect(at(10.5, 10.5, 1), kind).toBe(1);
      const offCentre = at(10.3, 10.4, 1);
      expect(offCentre, kind).toBeGreaterThan(0);
      expect(offCentre, kind).toBeLessThan(1);
      expect(at(10.05, 10.05, 1), kind).toBeGreaterThan(0.05);
      expect(at(10.05, 10.05, 1, 0), kind).toBeGreaterThan(0.01);
      // Hard 1 px stays one solid pixel wherever the click lands.
      expect(at(10.05, 10.95, 1, 100), kind).toBe(1);
      // A taper through the small sizes never jumps: coverage of the pointer's pixel only rises with size.
      let previous = 0;
      for (let size = 0.8; size <= 2.5; size += 0.05) {
        const value = at(10.05, 10.05, size);
        expect(value, `${kind} ${size.toFixed(2)}`).toBeGreaterThanOrEqual(previous - 1e-6);
        previous = value;
      }
    }
  });

  it('keeps the 1 px Pencil snapped to a solid pixel', () => {
    const stroke = beginBrushStroke(32, 32, { x: 0, y: 0 }, { x: 10.3, y: 10.4, pressure: 1 }, brushOptions({ size: 1, kind: 'pencil' }), null);
    expect(strokeCoverageAt(stroke, 10, 10)).toBe(1);
  });

  it('lands a mirrored 1 px dab on the mirrored pixel when the pointer sits on a pixel boundary', () => {
    const layer = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: 32, h: 32 }, sourceSize: { w: 32, h: 32 } };
    for (const kind of ['pencil', 'brush'] as const) {
      const options = brushOptions({ size: 1, kind });
      const sample = { x: 10, y: 6, pressure: 1 };
      const stroke = beginBrushStroke(32, 32, { x: 0, y: 0 }, sample, options, null);
      for (const mirror of mirrorSourceSamples(layer, 32, 32, sample, 'both')) forkBrushStroke(stroke, mirror, options, null);
      const painted: string[] = [];
      for (let y = 0; y < 32; y += 1) for (let x = 0; x < 32; x += 1) if (strokeCoverageAt(stroke, x, y) > 0) painted.push(`${x},${y}`);
      expect(painted, kind).toEqual(['10,6', '21,6', '10,25', '21,25']);
    }
  });

  it('handles a very large brush size at the document corner and clamps bounds to the drawable', () => {
    const stroke = beginBrushStroke(
      16,
      12,
      { x: 0, y: 0 },
      { x: 0, y: 0, pressure: 1 },
      brushOptions({ size: 5000, hardness: 80 }),
      null,
    );

    expect(strokeHasCoverage(stroke)).toBe(true);
    expect(strokeDirtyRect(stroke)).toEqual({ x: 0, y: 0, w: 16, h: 12 });
    expect(strokeCoverageAt(stroke, 15, 11)).toBeGreaterThan(0);
  });

  it('handles zero flow and zero brush size safely without producing invalid coverage', () => {
    const zeroFlow = beginBrushStroke(
      16,
      16,
      { x: 0, y: 0 },
      { x: 8, y: 8, pressure: 1 },
      brushOptions({ size: 10, flow: 0 }),
      null,
    );
    expect(strokeHasCoverage(zeroFlow)).toBe(false);
    expect(strokeCoverageAt(zeroFlow, 8, 8)).toBe(0);

    const zeroSize = beginBrushStroke(
      16,
      16,
      { x: 0, y: 0 },
      { x: 8.5, y: 8.5, pressure: 1 },
      brushOptions({ size: 0, spacing: 0, kind: 'pencil' }),
      null,
    );
    expect(strokeHasCoverage(zeroSize)).toBe(true);
    expect(strokeCoverageAt(zeroSize, 8, 8)).toBe(1);
  });

  it('clips symmetry mirror strokes that cross past the document edge on an offset layer', () => {
    const layer = {
      offset: { x: 10, y: 0 },
      rotation: 0,
      size: { w: 20, h: 20 },
      sourceSize: { w: 20, h: 20 },
    };
    const options = brushOptions({ size: 4, kind: 'pencil' });
    const initial = { x: 2, y: 10, pressure: 1 };
    const primary = beginBrushStroke(20, 20, layer.offset, initial, options, null, layer);
    const mirrors = mirrorSourceSamples(layer, 20, 20, initial, 'vertical').map((sample) =>
      forkBrushStroke(primary, sample, options, null),
    );

    const combined = combinedStrokeDirtyRect([primary, ...mirrors]);
    expect(combined).not.toBeNull();
    expect(combined!.x).toBeGreaterThanOrEqual(0);
    expect(combined!.x + combined!.w).toBeLessThanOrEqual(20);
    expect(strokeCoverageAt(primary, 2, 10)).toBe(1);
  });
});
