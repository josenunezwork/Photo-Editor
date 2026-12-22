import { describe, expect, it } from 'vitest';

import {
  filterTileRectsByCoverage,
  GPU_COVERAGE_BLEED_PX,
  mergeContiguousTileRects,
  STROKE_HISTORY_SUBTILE_SIZE,
  tightenTileRectsByCoverage,
  tileRectsForDirtyRect,
} from '@/engine/gl/rawTextureTileSnapshot';
import { createEmptySelection, createSelectionFromMask } from '@/model/Selection';
import type { BrushTip } from './brushTip';

import {
  allStrokeDabs,
  beginBrushStroke,
  clearPendingStrokeBounds,
  combinedPendingStrokeDirtyRect,
  combinedStrokeCoveredGridTileRects,
  combinedStrokeTightTileRects,
  consumePendingStrokeDabs,
  coverageToTextureBytes,
  coverageToTextureBytesRegion,
  extendBrushStroke,
  forkBrushStroke,
  selectionClipTexelShift,
  strokeCoverageAt,
  strokeCoverageSource,
  strokeHasCoverage,
  strokeSelectionClip,
  strokePendingDirtyRect,
  strokeDirtyRect,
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

it.each([
  ['size-and-flow', 2, 0.25],
  ['size', 2, 1],
  ['flow', 8, 0.25],
  ['off', 8, 1],
] as const)('routes quarter-pressure independently in %s mode', (pressureMode, radius, flow) => {
  const brush = options({ size: 16, pressureMode, deferCpuRaster: true });
  const stroke = beginBrushStroke(32, 32, { x: 0, y: 0 }, { x: 16, y: 16, pressure: 0.25 }, brush, null);
  expect(allStrokeDabs([stroke])).toMatchObject([{ radiusX: radius, radiusY: radius, flow }]);
});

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

describe('strokeDirtyRect', () => {
  function strokeWithBounds(
    width: number,
    height: number,
    bounds: BrushStroke['bounds'],
  ): BrushStroke {
    return {
      width,
      height,
      documentOffset: { x: 0, y: 0 },
      rotation: 0,
      displaySize: { w: width, h: height },
      coverage: new Float32Array(width * height),
      last: { x: 0, y: 0, pressure: 1 },
      distanceSinceLastDab: 0,
      bounds,
    };
  }

  it('returns null when the stroke has touched nothing', () => {
    expect(strokeDirtyRect(strokeWithBounds(16, 16, null))).toBeNull();
  });

  it('converts inclusive bounds into an x/y/w/h rect', () => {
    const rect = strokeDirtyRect(strokeWithBounds(32, 32, { x0: 4, y0: 6, x1: 9, y1: 10 }));
    expect(rect).toEqual({ x: 4, y: 6, w: 6, h: 5 });
  });

  it('clamps bounds that exceed the coverage buffer', () => {
    // Negative origin and over-wide extent both get clamped to [0, size-1].
    const rect = strokeDirtyRect(strokeWithBounds(20, 20, { x0: -5, y0: -3, x1: 40, y1: 25 }));
    expect(rect).toEqual({ x: 0, y: 0, w: 20, h: 20 });
  });

  it('normalizes inverted bounds (x1 < x0)', () => {
    const rect = strokeDirtyRect(strokeWithBounds(32, 32, { x0: 12, y0: 15, x1: 3, y1: 5 }));
    expect(rect).toEqual({ x: 3, y: 5, w: 10, h: 11 });
  });

  it('produces a single-pixel rect for a point stroke', () => {
    const rect = strokeDirtyRect(strokeWithBounds(8, 8, { x0: 2, y0: 2, x1: 2, y1: 2 }));
    expect(rect).toEqual({ x: 2, y: 2, w: 1, h: 1 });
  });

  it('grows the rect as new dabs extend the stroke bounds', () => {
    // size 10, spacing 100 -> pitch 10; drag downward stamps interior dabs.
    const stroke = beginBrushStroke(64, 64, { x: 0, y: 0 }, { x: 20, y: 10, pressure: 1 }, options({ spacing: 100 }), null);
    const first = strokeDirtyRect(stroke);
    expect(first).not.toBeNull();

    extendBrushStroke(stroke, { x: 40, y: 40, pressure: 1 }, options({ spacing: 100 }), null);
    const grown = strokeDirtyRect(stroke);
    expect(grown).not.toBeNull();

    // The grown rect fully contains the first rect and extends further right/down.
    expect(grown!.x).toBeLessThanOrEqual(first!.x);
    expect(grown!.y).toBeLessThanOrEqual(first!.y);
    expect(grown!.x + grown!.w).toBeGreaterThanOrEqual(first!.x + first!.w);
    expect(grown!.y + grown!.h).toBeGreaterThanOrEqual(first!.y + first!.h);
    expect(grown!.w).toBeGreaterThan(first!.w);
    expect(grown!.h).toBeGreaterThan(first!.h);
  });
});

describe('coverageToTextureBytesRegion', () => {
  it('encodes only the requested sub-rectangle, packed tightly row-major', () => {
    // 4x3 coverage; encode the middle 2x2 block at (1,1).
    const width = 4;
    const height = 3;
    const coverage = new Float32Array(width * height);
    coverage[1 * width + 1] = 1; // -> 255
    coverage[1 * width + 2] = 0.5; // -> 128
    coverage[2 * width + 1] = 0.2; // -> 51
    coverage[2 * width + 2] = 2; // clamp -> 255

    const bytes = coverageToTextureBytesRegion(coverage, width, { x: 1, y: 1, w: 2, h: 2 });

    expect(bytes).toHaveLength(2 * 2 * 4);
    // Red channel of each packed texel, row-major.
    expect([bytes[0], bytes[4], bytes[8], bytes[12]]).toEqual([255, 128, 51, 255]);
    // Grayscale + opaque alpha invariant.
    for (let i = 0; i < 4; i += 1) {
      expect(bytes[i * 4 + 1]).toBe(bytes[i * 4]);
      expect(bytes[i * 4 + 2]).toBe(bytes[i * 4]);
      expect(bytes[i * 4 + 3]).toBe(255);
    }
  });

  it('matches the full-canvas encoding within the dirty rect', () => {
    const width = 6;
    const height = 5;
    const coverage = new Float32Array(width * height);
    for (let i = 0; i < coverage.length; i += 1) {
      coverage[i] = (i % 7) / 6;
    }

    const rect = { x: 2, y: 1, w: 3, h: 3 };
    const region = coverageToTextureBytesRegion(coverage, width, rect);
    const full = coverageToTextureBytes(coverage);

    for (let row = 0; row < rect.h; row += 1) {
      for (let col = 0; col < rect.w; col += 1) {
        const fullOffset = ((rect.y + row) * width + (rect.x + col)) * 4;
        const regionOffset = (row * rect.w + col) * 4;
        expect(region[regionOffset]).toBe(full[fullOffset]);
      }
    }
  });

  it('reuses sufficient scratch and grows it only when a later region needs more bytes', () => {
    const coverage = new Float32Array(8 * 8);
    coverage.fill(0.5);
    const small = coverageToTextureBytesRegion(coverage, 8, { x: 1, y: 1, w: 2, h: 2 });
    const reused = coverageToTextureBytesRegion(coverage, 8, { x: 3, y: 3, w: 2, h: 2 }, small);
    const grown = coverageToTextureBytesRegion(coverage, 8, { x: 0, y: 0, w: 5, h: 5 }, reused);

    expect(reused).toBe(small);
    expect(grown).not.toBe(reused);
    expect(grown.length).toBeGreaterThanOrEqual(5 * 5 * 4);
    expect(grown[0]).toBe(128);
    expect(grown[1]).toBe(128);
    expect(grown[2]).toBe(128);
    expect(grown[3]).toBe(255);
  });
});

describe('pending brush bounds', () => {
  it('resets upload bounds without narrowing the permanent accumulated footprint', () => {
    const stroke = beginBrushStroke(96, 48, { x: 0, y: 0 }, { x: 12, y: 24, pressure: 1 }, options({ size: 8, spacing: 100 }), null);
    const initial = strokeDirtyRect(stroke);
    expect(strokePendingDirtyRect(stroke)).toEqual(initial);

    clearPendingStrokeBounds([stroke]);
    expect(strokePendingDirtyRect(stroke)).toBeNull();
    expect(strokeDirtyRect(stroke)).toEqual(initial);

    extendBrushStroke(stroke, { x: 72, y: 24, pressure: 1 }, options({ size: 8, spacing: 100 }), null);
    const pending = strokePendingDirtyRect(stroke);
    const full = strokeDirtyRect(stroke);
    expect(pending).not.toBeNull();
    expect(full).not.toBeNull();
    expect(pending!.x).toBeGreaterThan(initial!.x);
    expect(full!.x).toBe(initial!.x);
    expect(full!.w).toBeGreaterThan(pending!.w);
  });

  it('unions and clears every symmetry sibling while retaining their shared coverage and full footprint', () => {
    const primary = beginBrushStroke(96, 96, { x: 0, y: 0 }, { x: 18, y: 18, pressure: 1 }, options({ size: 6 }), null);
    const mirror = forkBrushStroke(primary, { x: 78, y: 78, pressure: 1 }, options({ size: 6 }), null);
    const permanent = [strokeDirtyRect(primary), strokeDirtyRect(mirror)];
    const pending = combinedPendingStrokeDirtyRect([primary, mirror]);

    expect(primary.coverage).toBe(mirror.coverage);
    expect(pending).not.toBeNull();
    expect(pending!.x).toBeLessThanOrEqual(permanent[0]!.x);
    expect(pending!.x + pending!.w).toBeGreaterThanOrEqual(permanent[1]!.x + permanent[1]!.w);

    clearPendingStrokeBounds([primary, mirror]);
    expect(combinedPendingStrokeDirtyRect([primary, mirror])).toBeNull();
    expect(strokeDirtyRect(primary)).toEqual(permanent[0]);
    expect(strokeDirtyRect(mirror)).toEqual(permanent[1]);
  });

  it('does not mark a saturated dab pending when nothing is left to build', () => {
    // Pressure takes the dab to 35% while Flow 100% keeps the plain ceiling.
    const lowFlow = options({ size: 8, flow: 100, kind: 'pencil', pressureMode: 'flow' });
    const primary = beginBrushStroke(48, 48, { x: 0, y: 0 }, { x: 24, y: 24, pressure: 0.35 }, lowFlow, null);
    clearPendingStrokeBounds([primary]);

    // A sibling dabbing the same shared pixels at the same flow has no new
    // coverage to upload, even though its permanent footprint remains valid.
    const repeated = forkBrushStroke(primary, { x: 24, y: 24, pressure: 0.35 }, lowFlow, null);
    expect(strokeDirtyRect(repeated)).not.toBeNull();
    expect(combinedPendingStrokeDirtyRect([primary, repeated])).toBeNull();
  });

  it('includes older pixels again when an overlapping soft dab raises their coverage', () => {
    const soft = options({ size: 8, flow: 35, hardness: 30 });
    const primary = beginBrushStroke(48, 48, { x: 0, y: 0 }, { x: 24, y: 24, pressure: 1 }, soft, null);
    const before = primary.coverage.slice();
    const footprint = strokeDirtyRect(primary);
    clearPendingStrokeBounds([primary]);
    const repeated = forkBrushStroke(primary, { x: 24, y: 24, pressure: 1 }, soft, null);
    expect(primary.coverage.some((value, index) => value > before[index]!)).toBe(true);
    expect(strokePendingDirtyRect(repeated)).not.toBeNull();
    expect(strokeDirtyRect(primary)).toEqual(footprint);
  });
});

describe('Flow build-up within one stroke', () => {
  /** Coverage under the middle of a brush scrubbed back and forth over it without lifting. */
  function scrub(passes: number, overrides: Partial<BrushOptions> = {}): number {
    const brush = options({ size: 48, hardness: 80, flow: 35, spacing: 10, ...overrides });
    const stroke = beginBrushStroke(200, 64, { x: 0, y: 0 }, { x: 40, y: 32, pressure: 1 }, brush, null);
    for (let pass = 0; pass < passes; pass += 1) {
      extendBrushStroke(stroke, { x: pass % 2 === 0 ? 160 : 40, y: 32, pressure: 1 }, brush, null);
    }
    expect(Math.max(...stroke.coverage)).toBeLessThanOrEqual(1);
    return at(stroke, 100, 32);
  }

  // Alpha at Opacity 100%. Before build-up every row at Flow 35% read 0.35, however long the scrub.
  it.each([
    [1, 0.41],
    [3, 0.56],
    [10, 0.84],
  ])('builds the default brush over %i passes to about %f', (passes, alpha) => {
    expect(scrub(passes)).toBeCloseTo(alpha, 1.5);
  });

  it('lays exactly the Flow with one dab, and closes on full coverage without passing it', () => {
    const brush = options({ size: 48, flow: 35 });
    expect(at(beginBrushStroke(64, 64, { x: 0, y: 0 }, { x: 32, y: 32, pressure: 1 }, brush, null), 32, 32)).toBeCloseTo(0.35, 5);
    expect(scrub(60)).toBeGreaterThan(0.99);
  });

  it('builds at the same pace whatever the spacing', () => {
    for (const passes of [1, 3, 10]) {
      expect(Math.abs(scrub(passes, { spacing: 4 }) - scrub(passes, { spacing: 25 }))).toBeLessThan(0.05);
    }
  });

  it('builds image tips and pencils the same way', () => {
    const tip: BrushTip = { id: 'solid', name: 'Solid', width: 2, height: 2, mask: new Float32Array([1, 1, 1, 1]) };
    const round = scrub(3, { hardness: 100 });
    expect(scrub(3, { kind: 'pencil' })).toBeCloseTo(round, 2);
    expect(scrub(3, { tip })).toBeCloseTo(round, 2);
  });

  it('gives the GPU the same rate the CPU stamps with, and none at Flow 100%', () => {
    const dabAt = (flow: number, pressure: number) => allStrokeDabs([
      beginBrushStroke(64, 64, { x: 0, y: 0 }, { x: 32, y: 32, pressure }, options({ flow, spacing: 10, deferCpuRaster: true }), null),
    ])[0]!;
    expect(dabAt(35, 1).buildUp).toBeCloseTo(1 - 0.65 ** (0.1 / 2), 10);
    expect(dabAt(100, 1).buildUp).toBe(0);
    expect(dabAt(100, 0.4).buildUp).toBe(0);
  });
});

describe('beginBrushStroke', () => {
  it('keeps the no-tip analytic coverage byte-identical', () => {
    const hashOfStroke = (flow: number) => {
      const pinned = options({ size: 10, hardness: 80, flow, spacing: 25 });
      const stroke = beginBrushStroke(24, 24, { x: 0, y: 0 }, { x: 6, y: 8, pressure: 0.7 }, pinned, null);
      extendBrushStroke(stroke, { x: 17, y: 15, pressure: 1 }, pinned, null);
      let hash = 2166136261;
      for (const byte of new Uint8Array(stroke.coverage.buffer)) {
        hash ^= byte;
        hash = Math.imul(hash, 16777619);
      }
      return (hash >>> 0).toString(16);
    };
    // Re-pinned when the pitch began to follow the pressure-sized dab (brush.pressureSpacing.test.ts):
    // the 0.7 → 1 pressure ramp places its dabs closer together; the dab raster itself is unchanged.
    // Flow 35% was re-pinned again when overlapping dabs began to build past the Flow; Flow 100%,
    // pen pressure included, is pinned from before that change and must never move with it.
    expect(hashOfStroke(35)).toBe('45270099');
    expect(hashOfStroke(100)).toBe('84133e0e');
  });

  it('lays an image tip at the flow and only builds from there', () => {
    const tip: BrushTip = { id: 'solid', name: 'Solid', width: 2, height: 2, mask: new Float32Array([1, 1, 1, 1]) };
    const lowFlow = options({ size: 10, flow: 30, tip });
    const stroke = beginBrushStroke(21, 21, { x: 0, y: 0 }, { x: 10, y: 10, pressure: 1 }, lowFlow, null);
    const first = at(stroke, 10, 10);
    extendBrushStroke(stroke, { x: 11, y: 10, pressure: 1 }, lowFlow, null);
    expect(first).toBeCloseTo(0.3, 7);
    // One pixel of travel is short of the next dab, so nothing has been added yet.
    expect(at(stroke, 10, 10)).toBe(first);
    extendBrushStroke(stroke, { x: 13, y: 10, pressure: 1 }, lowFlow, null);
    expect(at(stroke, 10, 10)).toBeGreaterThan(first);
    expect(at(stroke, 10, 10)).toBeLessThan(0.4);
  });

  it('keeps an image tip at its canvas angle on a rotated layer, and follows the drag there too', () => {
    const tip: BrushTip = { id: 'bar', name: 'Bar', width: 3, height: 1, mask: new Float32Array([1, 1, 1]) };
    const turned = { offset: { x: 0, y: 0 }, rotation: Math.PI / 2, size: { w: 31, h: 31 }, sourceSize: { w: 31, h: 31 } };
    const centre = { x: 15, y: 15, pressure: 1 };
    // A bar level on the canvas runs down the source of a layer turned a quarter.
    for (const tipFollowDirection of [false, true]) {
      const dab = beginBrushStroke(31, 31, { x: 0, y: 0 }, centre, options({ size: 16, tip, tipFollowDirection }), null, turned);
      expect([at(dab, 15, 20) > 0, at(dab, 20, 15) > 0]).toEqual([true, false]);
    }
    // Following a drag down the source, the bar runs along the drag; the rotation must not be taken off twice.
    const follow = options({ size: 16, spacing: 100, tip, tipFollowDirection: true });
    const stroke = beginBrushStroke(31, 31, { x: 0, y: 0 }, { x: 4, y: 15, pressure: 1 }, follow, null, turned);
    extendBrushStroke(stroke, { x: 20, y: 15, pressure: 1 }, follow, null);
    expect([at(stroke, 26, 15) > 0, at(stroke, 20, 20) > 0]).toEqual([true, false]);
  });

  it('rotates image tips and can follow the stroke direction', () => {
    const tip: BrushTip = { id: 'bar', name: 'Bar', width: 3, height: 1, mask: new Float32Array([1, 1, 1]) };
    const fixed = beginBrushStroke(31, 31, { x: 0, y: 0 }, { x: 15, y: 15, pressure: 1 }, options({ size: 16, tip }), null);
    expect(at(fixed, 20, 15)).toBeGreaterThan(0);
    expect(at(fixed, 15, 20)).toBe(0);

    const following = beginBrushStroke(31, 31, { x: 0, y: 0 }, { x: 15, y: 8, pressure: 1 }, options({ size: 16, spacing: 100, tip, tipFollowDirection: true }), null);
    extendBrushStroke(following, { x: 15, y: 24, pressure: 1 }, options({ size: 16, spacing: 100, tip, tipFollowDirection: true }), null);
    expect(at(following, 15, 19)).toBeGreaterThan(0);
  });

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
  it('paints a 2 px Pencil as a 2 × 2 block that holds the pointer pixel, wherever in the pixel it lands', () => {
    for (const mirrored of [false, true]) {
      for (const [dx, dy] of [[0.5, 0.5], [0.1, 0.1], [0.9, 0.2], [0.3, 0.8], [0, 0.5]]) {
        const pointer = { x: 10 + dx!, y: 10 + dy!, pressure: 1, mirroredX: mirrored, mirroredY: mirrored };
        const stroke = beginBrushStroke(21, 21, { x: 0, y: 0 }, pointer, options({ kind: 'pencil', size: 2 }), null);
        const painted: string[] = [];
        for (let y = 0; y < 21; y += 1) for (let x = 0; x < 21; x += 1) if (at(stroke, x, y) > 0) painted.push(`${x},${y}`);
        expect(painted).toHaveLength(4);
        expect(new Set(painted.map((point) => point.split(',')[0])).size).toBe(2);
        // A mirrored dab on a pixel boundary belongs to the pixel on its other side.
        expect(painted).toContain(`${mirrored && dx === 0 ? 9 : 10},10`);
      }
    }
  });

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

describe('deferred GPU dab tracking and tight subtile bounds', () => {
  it('batches pending dabs, pads merged subtile rects by the GPU coverage bleed, and lazily materializes identical CPU coverage', () => {
    const eagerOpts = options({ size: 80, hardness: 45, flow: 60, spacing: 25, deferCpuRaster: false });
    const deferredOpts = options({ size: 80, hardness: 45, flow: 60, spacing: 25, deferCpuRaster: true });
    const eager = beginBrushStroke(600, 600, { x: 0, y: 0 }, { x: 100, y: 120, pressure: 1 }, eagerOpts, null, 0);
    const deferred = beginBrushStroke(600, 600, { x: 0, y: 0 }, { x: 100, y: 120, pressure: 1 }, deferredOpts, null, 0);

    expect(consumePendingStrokeDabs([deferred])).toHaveLength(1);
    expect(consumePendingStrokeDabs([deferred])).toHaveLength(0);

    extendBrushStroke(eager, { x: 240, y: 200, pressure: 0.7 }, eagerOpts, null);
    extendBrushStroke(deferred, { x: 240, y: 200, pressure: 0.7 }, deferredOpts, null);

    const movedBatch = consumePendingStrokeDabs([deferred]);
    expect(movedBatch.length).toBeGreaterThan(2);
    expect(allStrokeDabs([deferred]).length).toBe(1 + movedBatch.length);
    expect(strokeDirtyRect(deferred)).toEqual(strokeDirtyRect(eager));

    const fastTightRects = combinedStrokeTightTileRects([deferred]);
    const eagerDirty = strokeDirtyRect(eager)!;
    const eagerSource = strokeCoverageSource(eager);
    const referenceTightRects = mergeContiguousTileRects(
      tightenTileRectsByCoverage(
        filterTileRectsByCoverage(
          tileRectsForDirtyRect(eagerDirty, eager.width, eager.height, STROKE_HISTORY_SUBTILE_SIZE),
          eagerSource,
          eager.width,
        ),
        eagerSource,
        eager.width,
      ),
    );
    // The GPU pass upsamples coarse coverage, so the deferred footprint is the exact one
    // grown by GPU_COVERAGE_BLEED_PX: every exact texel is retained, nothing is retained
    // further than the bleed from one, and the padding really is there.
    const covers = (rects: readonly { x: number; y: number; width: number; height: number }[], x: number, y: number) =>
      rects.some((rect) => x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height);
    const bounds = (rects: readonly { x: number; y: number; width: number; height: number }[]) => ({
      x0: Math.min(...rects.map((rect) => rect.x)),
      y0: Math.min(...rects.map((rect) => rect.y)),
      x1: Math.max(...rects.map((rect) => rect.x + rect.width)),
      y1: Math.max(...rects.map((rect) => rect.y + rect.height)),
    });
    const reach = [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
    let uncovered = 0;
    for (let y = 0; y < eager.height; y += 1) {
      for (let x = 0; x < eager.width; x += 1) {
        if ((eagerSource instanceof Float32Array ? eagerSource[y * eager.width + x] ?? 0 : eagerSource.coverageAt(x, y)) <= 0) continue;
        for (const [dx, dy] of reach) {
          const px = Math.min(eager.width - 1, Math.max(0, x + dx * GPU_COVERAGE_BLEED_PX));
          const py = Math.min(eager.height - 1, Math.max(0, y + dy * GPU_COVERAGE_BLEED_PX));
          if (!covers(fastTightRects!, px, py)) uncovered += 1;
        }
      }
    }
    expect(uncovered, 'texels within the bleed of a covered texel that the history footprint misses').toBe(0);
    const exact = bounds(referenceTightRects);
    const padded = bounds(fastTightRects!);
    // One texel of slack: the padded chord rounds outward where the exact one rounds inward.
    for (const grown of [exact.x0 - padded.x0, exact.y0 - padded.y0, padded.x1 - exact.x1, padded.y1 - exact.y1]) {
      expect(grown).toBeGreaterThanOrEqual(GPU_COVERAGE_BLEED_PX);
      expect(grown).toBeLessThanOrEqual(GPU_COVERAGE_BLEED_PX + 1);
    }

    // Reading CPU coverage on the deferred stroke materializes exact matching float values.
    expect(Array.from(deferred.coverage)).toEqual(Array.from(eager.coverage));
  });

  it('snaps deferred GPU mask stroke bounds onto 256px grid tiles including bleed across tile boundaries', () => {
    const maskStroke = beginBrushStroke(
      512,
      512,
      { x: 0, y: 0 },
      { x: 253, y: 40, pressure: 1 },
      options({ size: 4, hardness: 100, deferCpuRaster: true }),
      null,
    );
    // Analytic radius is 2 px (251..255), within tile 0 (0..255), while GPU_COVERAGE_BLEED_PX
    // reaches x = 260 in tile 1 (256..511); merged 256 px mask tiles must cover [0..512, 0..256].
    expect(combinedStrokeCoveredGridTileRects([maskStroke], 512, 512)).toEqual([
      { x: 0, y: 0, width: 512, height: 256 },
    ]);
    // A stroke well inside tile 0 retains only the single 256x256 tile.
    const singleTileStroke = beginBrushStroke(
      512,
      512,
      { x: 0, y: 0 },
      { x: 64, y: 64, pressure: 1 },
      options({ size: 24, hardness: 50, deferCpuRaster: true }),
      null,
    );
    expect(combinedStrokeCoveredGridTileRects([singleTileStroke], 512, 512)).toEqual([
      { x: 0, y: 0, width: 256, height: 256 },
    ]);
  });
  it('keeps a deferred stroke under a selection clipped when it falls back to CPU rasterization', () => {
    const width = 96;
    const height = 64;
    const mask = new Float32Array(width * height);
    for (let y = 10; y < 40; y += 1) {
      for (let x = 30; x < 70; x += 1) mask[y * width + x] = x < 40 ? (x - 29) / 11 : 1;
    }
    const selection = createSelectionFromMask(width, height, mask);
    const offset = { x: 3, y: -2 };
    const samples = [{ x: 20, y: 24, pressure: 1 }, { x: 60, y: 30, pressure: 0.6 }, { x: 88, y: 50, pressure: 1 }];
    const run = (deferCpuRaster: boolean): BrushStroke => {
      const brush = options({ size: 22, hardness: 40, flow: 70, deferCpuRaster });
      const stroke = beginBrushStroke(width, height, offset, samples[0]!, brush, selection);
      for (const sample of samples.slice(1)) extendBrushStroke(stroke, sample, brush, selection);
      return stroke;
    };
    const deferred = run(true);
    const reference = run(false);

    expect(strokeSelectionClip([deferred])).toEqual({ selection, shiftX: 3, shiftY: -2 });
    // The GPU flush receives the dab list; nothing has been stamped on the CPU yet.
    expect(allStrokeDabs([deferred]).length).toBeGreaterThan(3);
    expect(allStrokeDabs([reference])).toHaveLength(0);

    // Reading coverage is the fallback a refused GPU flush takes.
    const fallback = deferred.coverage;
    let painted = 0;
    let maxDelta = 0;
    for (let index = 0; index < fallback.length; index += 1) {
      if (fallback[index]! > 0) painted += 1;
      maxDelta = Math.max(maxDelta, Math.abs(fallback[index]! - reference.coverage[index]!));
      const x = index % width;
      const y = Math.floor(index / width);
      const selected = mask[(y + offset.y) * width + x + offset.x] ?? 0;
      if (!(selected > 0)) expect(fallback[index]).toBe(0);
    }
    expect(painted).toBeGreaterThan(200);
    expect(maxDelta).toBeLessThan(1e-6);
  });

  it('reads a deferred stroke that never reaches the selection as empty', () => {
    const selection = createSelectionFromMask(64, 64, new Float32Array(64 * 64).fill(0).map((_, i) => (i % 64 >= 48 ? 1 : 0)));
    const brush = options({ size: 8, deferCpuRaster: true });
    const stroke = beginBrushStroke(64, 64, { x: 0, y: 0 }, { x: 10, y: 10, pressure: 1 }, brush, selection);
    extendBrushStroke(stroke, { x: 30, y: 40, pressure: 1 }, brush, selection);
    expect(strokeHasCoverage(stroke)).toBe(false);
    expect(combinedStrokeTightTileRects([stroke])).toEqual([]);

    extendBrushStroke(stroke, { x: 52, y: 40, pressure: 1 }, brush, selection);
    expect(strokeHasCoverage(stroke)).toBe(true);
    expect(combinedStrokeTightTileRects([stroke])?.length).toBeGreaterThan(0);
  });

  it('offers the GPU selection clip only for a translation-only layer', () => {
    const base = { offset: { x: 12.4, y: -3.5 }, rotation: 0, size: { w: 100, h: 80 } };
    expect(selectionClipTexelShift(base, 100, 80)).toEqual({ shiftX: 12, shiftY: -3 });
    expect(selectionClipTexelShift({ ...base, rotation: 0.2 }, 100, 80)).toBeNull();
    expect(selectionClipTexelShift({ ...base, size: { w: 200, h: 80 } }, 100, 80)).toBeNull();
    expect(selectionClipTexelShift({ ...base, quad: [{ x: 0, y: 0 }] }, 100, 80)).toBeNull();

    const selection = createSelectionFromMask(100, 80, new Float32Array(100 * 80).fill(1));
    const rotated = beginBrushStroke(
      100, 80, { x: 0, y: 0 }, { x: 50, y: 40, pressure: 1 }, options({ deferCpuRaster: true }), selection, 0.2,
    );
    expect(strokeSelectionClip([rotated])).toBeNull();
    expect(allStrokeDabs([rotated])).toHaveLength(0);
    expect(strokeHasCoverage(rotated)).toBe(true);
  });
});

describe('selection clip on a perspective (quad) layer', () => {
  // A 20x20 layer whose offset says document 0..20, but whose quad puts its
  // pixels at document x 40..60. The selection covers only x 40..60.
  const geometry = {
    offset: { x: 0, y: 0 }, rotation: 0, size: { w: 20, h: 20 }, sourceSize: { w: 20, h: 20 },
    quad: { corners: [{ x: 40, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 40, y: 20 }] as const },
  };
  const mask = new Float32Array(80 * 20).map((_, i) => (i % 80 >= 40 && i % 80 < 60 ? 1 : 0));
  const selection = createSelectionFromMask(80, 20, mask);

  it('paints where the layer really is, inside the selection', () => {
    const stroke = beginBrushStroke(20, 20, { x: 0, y: 0 }, { x: 10, y: 10, pressure: 1 }, options({ size: 6, spacing: 100 }), selection, geometry);
    expect(strokeCoverageAt(stroke, 10, 10)).toBeGreaterThan(0);
  });

  it('mirror strokes forked from it clip the same way', () => {
    const primary = beginBrushStroke(20, 20, { x: 0, y: 0 }, { x: 5, y: 5, pressure: 1 }, options({ size: 6, spacing: 100 }), selection, geometry);
    const mirror = forkBrushStroke(primary, { x: 15, y: 15, pressure: 1 }, options({ size: 6, spacing: 100 }), selection);
    expect(strokeCoverageAt(mirror, 15, 15)).toBeGreaterThan(0);
  });

  it('paints nothing where the quad puts the layer outside the selection', () => {
    const outside = createSelectionFromMask(80, 20, new Float32Array(80 * 20).map((_, i) => (i % 80 < 20 ? 1 : 0)));
    const stroke = beginBrushStroke(20, 20, { x: 0, y: 0 }, { x: 10, y: 10, pressure: 1 }, options({ size: 6, spacing: 100 }), outside, geometry);
    expect(strokeCoverageAt(stroke, 10, 10)).toBe(0);
  });
});
