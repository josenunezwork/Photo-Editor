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
  combinedStrokeDirtyRect,
  readStrokeCoverageRegion,
  type BrushSample,
} from './brush';
import {
  mirrorSourceSamples,
  MAX_RADIAL_SYMMETRY_SEGMENTS,
  mirrorBrushOptions,
  mirrorPoints,
  normalizeRadialSymmetrySegments,
  type SymmetryMode,
} from './symmetry';
import type { RasterLayerGeometry } from '@/lib/layer/layerTransform';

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
    // Re-pinned when the pitch began to follow the pressure-sized dab (see the pressure spacing cases below):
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

describe('brush.edgeCases', () => {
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
});

describe('brush.pressureSpacing', () => {
  function options(overrides: Partial<BrushOptions> = {}): BrushOptions {
    return { size: 40, hardness: 100, opacity: 100, flow: 100, spacing: 25, kind: 'brush', ...overrides };
  }

  /** Columns on the stroke's centre row, between the endpoints, that no dab covered. */
  function gapsAlongRow(pressureStart: number, pressureEnd: number, brush: BrushOptions): number[] {
    const stroke = beginBrushStroke(128, 40, { x: 0, y: 0 }, { x: 10, y: 20, pressure: pressureStart }, brush, null);
    extendBrushStroke(stroke, { x: 60, y: 20, pressure: (pressureStart + pressureEnd) / 2 }, brush, null);
    extendBrushStroke(stroke, { x: 110, y: 20, pressure: pressureEnd }, brush, null);
    const gaps: number[] = [];
    for (let x = 10; x < 108; x += 1) {
      if (strokeCoverageAt(stroke, x, 20) <= 0) gaps.push(x);
    }
    return gaps;
  }

  describe('dab spacing under pen pressure', () => {
    it('draws a continuous thin line at light pressure when pressure scales the size', () => {
      // Size 40 at pressure 0.1 is a 4 px dab. A 10 px pitch (25% of the nominal size) left dots.
      expect(gapsAlongRow(0.1, 0.1, options({ pressureMode: 'size' }))).toEqual([]);
      expect(gapsAlongRow(0.1, 0.1, options({ pressureMode: 'size-and-flow' }))).toEqual([]);
      expect(gapsAlongRow(0.1, 0.1, options({ kind: 'pencil' }))).toEqual([]);
    });

    it('stays continuous while pressure falls or rises along the stroke', () => {
      expect(gapsAlongRow(1, 0.05, options({ pressureMode: 'size' }))).toEqual([]);
      expect(gapsAlongRow(0.05, 1, options({ pressureMode: 'size' }))).toEqual([]);
    });

    it('keeps the nominal pitch when pressure does not change the size', () => {
      for (const pressureMode of ['flow', 'off'] as const) {
        const brush = options({ pressureMode, deferCpuRaster: true });
        const stroke = beginBrushStroke(128, 40, { x: 0, y: 0 }, { x: 10, y: 20, pressure: 0.1 }, brush, null);
        extendBrushStroke(stroke, { x: 110, y: 20, pressure: 0.1 }, brush, null);
        // 100 px at a 10 px pitch: the opening dab plus ten.
        expect(allStrokeDabs([stroke])).toHaveLength(11);
      }
    });

    it('keeps full-pressure dabs exactly where they were', () => {
      const brush = options({ pressureMode: 'size', deferCpuRaster: true });
      const stroke = beginBrushStroke(128, 40, { x: 0, y: 0 }, { x: 10, y: 20, pressure: 1 }, brush, null);
      extendBrushStroke(stroke, { x: 47, y: 20, pressure: 1 }, brush, null);
      extendBrushStroke(stroke, { x: 110, y: 20, pressure: 1 }, brush, null);
      expect(allStrokeDabs([stroke]).map((dab) => dab.x)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110]);
      expect(stroke.distanceSinceLastDab).toBe(0);
    });

    it('never stamps behind the segment when the brush shrinks mid-stroke', () => {
      const large = options({ size: 40, spacing: 100, deferCpuRaster: true });
      const stroke = beginBrushStroke(128, 40, { x: 0, y: 0 }, { x: 10, y: 20, pressure: 1 }, large, null);
      extendBrushStroke(stroke, { x: 45, y: 20, pressure: 1 }, large, null);
      extendBrushStroke(stroke, { x: 60, y: 20, pressure: 1 }, { ...large, size: 10 }, null);
      const xs = allStrokeDabs([stroke]).map((dab) => dab.x);
      expect(xs.slice(1).every((x) => x >= 45)).toBe(true);
      expect(xs).toEqual([10, 45, 55]);
    });
  });
});

describe('brush.sparseCoverage', () => {
  function brushOptions(overrides: Partial<BrushOptions> = {}): BrushOptions {
    return {
      size: 28,
      hardness: 75,
      opacity: 100,
      flow: 65,
      spacing: 25,
      kind: 'brush',
      ...overrides,
    };
  }

  describe('sparse tile-paged brush coverage at 48 MP', () => {
    it('encodes regional coverage and prunes tiles at 8000x6000 without allocating a flat 48M Float32Array', () => {
      const opts = brushOptions();
      const sparse = beginBrushStroke(8000, 6000, { x: 0, y: 0 }, { x: 250, y: 250, pressure: 0.8 }, opts, null);
      extendBrushStroke(sparse, { x: 540, y: 530, pressure: 1 }, opts, null);

      // Dense reference on a 1024x1024 canvas initialized with the exact same local geometry,
      // materialized to a flat Float32Array to cross-check byte-exact equivalence.
      const denseRef = beginBrushStroke(512, 512, { x: 0, y: 0 }, { x: 120, y: 120, pressure: 0.8 }, opts, null);
      extendBrushStroke(denseRef, { x: 280, y: 270, pressure: 1 }, opts, null);
      const sparseSame = beginBrushStroke(8000, 6000, { x: 0, y: 0 }, { x: 120, y: 120, pressure: 0.8 }, opts, null);
      extendBrushStroke(sparseSame, { x: 280, y: 270, pressure: 1 }, opts, null);

      expect(strokeHasCoverage(sparse)).toBe(true);
      const reader = strokeCoverageSource(sparseSame);
      expect(reader instanceof Float32Array).toBe(false);

      const rect = strokeDirtyRect(sparseSame);
      expect(rect).toEqual(strokeDirtyRect(denseRef));
      expect(rect).not.toBeNull();

      const sparseBytes = coverageToTextureBytesRegion(reader, sparseSame.width, rect!);
      const denseBytes = coverageToTextureBytesRegion(denseRef.coverage, denseRef.width, rect!);
      expect(Array.from(sparseBytes)).toEqual(Array.from(denseBytes));

      const sparseRects = filterTileRectsByCoverage(
        tileRectsForDirtyRect(rect!, sparseSame.width, sparseSame.height),
        reader,
        sparseSame.width,
      );
      const denseRects = filterTileRectsByCoverage(
        tileRectsForDirtyRect(rect!, denseRef.width, denseRef.height),
        denseRef.coverage,
        denseRef.width,
      );
      expect(sparseRects).toEqual(denseRects);

      const sparseTight = tightenTileRectsByCoverage(
        filterTileRectsByCoverage(
          tileRectsForDirtyRect(rect!, sparseSame.width, sparseSame.height, STROKE_HISTORY_SUBTILE_SIZE),
          reader,
          sparseSame.width,
        ),
        reader,
        sparseSame.width,
      );
      const denseTight = tightenTileRectsByCoverage(
        filterTileRectsByCoverage(
          tileRectsForDirtyRect(rect!, denseRef.width, denseRef.height, STROKE_HISTORY_SUBTILE_SIZE),
          denseRef.coverage,
          denseRef.width,
        ),
        denseRef.coverage,
        denseRef.width,
      );
      expect(sparseTight).toEqual(denseTight);
      const tightArea = sparseTight.reduce((acc, item) => acc + item.width * item.height, 0);
      const coarseArea = sparseRects.reduce((acc, item) => acc + item.width * item.height, 0);
      expect(tightArea).toBeLessThan(coarseArea);
    });

    it('shares sparse tiles across symmetry forks and preserves identity if flat coverage is accessed', () => {
      const opts = brushOptions({ size: 16 });
      const primary = beginBrushStroke(8000, 6000, { x: 0, y: 0 }, { x: 400, y: 300, pressure: 1 }, opts, null);
      const mirror = forkBrushStroke(primary, { x: 7600, y: 5700, pressure: 1 }, opts, null);

      expect(strokeCoverageAt(primary, 400, 300)).toBeGreaterThan(0);
      expect(strokeCoverageAt(primary, 7600, 5700)).toBeGreaterThan(0);
      expect(strokeCoverageAt(mirror, 400, 300)).toBe(strokeCoverageAt(primary, 400, 300));
      expect(strokeCoverageAt(primary, 4000, 3000)).toBe(0);

      // Explicitly test small-canvas materialization equivalence with forkBrushStroke.
      const mediumPrimary = beginBrushStroke(1024, 1024, { x: 0, y: 0 }, { x: 100, y: 100, pressure: 1 }, opts, null);
      const mediumMirror = forkBrushStroke(mediumPrimary, { x: 900, y: 900, pressure: 1 }, opts, null);
      expect(mediumPrimary.coverage).toBe(mediumMirror.coverage);
      expect(mediumPrimary.coverage[100 * 1024 + 100]).toBeGreaterThan(0);
      expect(mediumPrimary.coverage[900 * 1024 + 900]).toBeGreaterThan(0);
    });

    it('clips sparse strokes against an active selection identically to dense strokes', () => {
      const mask = new Float32Array(1024 * 1024);
      for (let y = 80; y < 120; y += 1) {
        for (let x = 80; x < 100; x += 1) {
          mask[y * 1024 + x] = 0.5;
        }
      }
      const selection = createSelectionFromMask(1024, 1024, mask, 0);
      const opts = brushOptions({ size: 24, flow: 100 });
      const sparse = beginBrushStroke(1024, 1024, { x: 0, y: 0 }, { x: 100, y: 100, pressure: 1 }, opts, selection);

      expect(strokeHasCoverage(sparse)).toBe(true);
      expect(strokeCoverageAt(sparse, 95, 100)).toBeGreaterThan(0);
      expect(strokeCoverageAt(sparse, 105, 100)).toBe(0);
    });
  });

  describe('readStrokeCoverageRegion', () => {
    function expectRegionMatches(stroke: ReturnType<typeof beginBrushStroke>, rect: { x: number; y: number; w: number; h: number }, region: Float32Array): void {
      expect(region.length).toBe(rect.w * rect.h);
      for (let row = 0; row < rect.h; row += 1) {
        for (let col = 0; col < rect.w; col += 1) {
          expect(region[row * rect.w + col]).toBe(strokeCoverageAt(stroke, rect.x + col, rect.y + row));
        }
      }
    }

    it('copies sparse tile coverage across tile seams without materializing a flat buffer', () => {
      const opts = brushOptions({ size: 90 });
      const stroke = beginBrushStroke(1500, 1100, { x: 0, y: 0 }, { x: 230, y: 240, pressure: 1 }, opts, null);
      extendBrushStroke(stroke, { x: 300, y: 290, pressure: 1 }, opts, null);
      // Straddles the 256 px tile seams at x = 256 and y = 256, and reaches past the canvas edge.
      const rects = [
        { x: 180, y: 190, w: 170, h: 150 },
        { x: 1450, y: 1050, w: 80, h: 80 },
        { x: -5, y: -5, w: 12, h: 9 },
      ];
      const scratch = new Float32Array(200_000).fill(7);
      for (const rect of rects) expectRegionMatches(stroke, rect, readStrokeCoverageRegion(stroke, rect, scratch));
      expect(strokeCoverageSource(stroke)).not.toBeInstanceOf(Float32Array);
    });

    it('copies flat coverage on a small canvas', () => {
      const opts = brushOptions({ size: 30 });
      const stroke = beginBrushStroke(200, 160, { x: 0, y: 0 }, { x: 60, y: 70, pressure: 1 }, opts, null);
      extendBrushStroke(stroke, { x: 130, y: 90, pressure: 1 }, opts, null);
      const rect = { x: 40, y: 50, w: 110, h: 60 };
      expectRegionMatches(stroke, rect, readStrokeCoverageRegion(stroke, rect));
    });
  });
});

describe('symmetry', () => {
  const identityLayer = (w: number, h: number): RasterLayerGeometry => ({
    offset: { x: 0, y: 0 },
    rotation: 0,
    size: { w, h },
    sourceSize: { w, h },
  });

  function expectPointClose(actual: { x: number; y: number } | undefined, expected: { x: number; y: number }): void {
    expect(actual).toBeDefined();
    expect(actual?.x).toBeCloseTo(expected.x, 8);
    expect(actual?.y).toBeCloseTo(expected.y, 8);
  }

  describe('mirrorPoints', () => {
    it('returns nothing when symmetry is off', () => {
      expect(mirrorPoints({ x: 10, y: 20 }, 'off', { cx: 50, cy: 50 })).toEqual([]);
    });

    it('reflects across the vertical centre line for an even-width document', () => {
      // width 4 → centre x = 2. x=0.5 → 3.5, x=3 → 1, centre pixel maps to itself.
      const axis = { cx: 2, cy: 2 };
      expect(mirrorPoints({ x: 0.5, y: 1 }, 'vertical', axis)).toEqual([{ x: 3.5, y: 1 }]);
      expect(mirrorPoints({ x: 3, y: 1 }, 'vertical', axis)).toEqual([{ x: 1, y: 1 }]);
      expect(mirrorPoints({ x: 2, y: 1 }, 'vertical', axis)).toEqual([{ x: 2, y: 1 }]);
    });

    it('reflects across the vertical centre line for an odd-width document', () => {
      // width 5 → centre x = 2.5. x=1 → 4, x=2.5 (centre) → 2.5 stays put.
      const axis = { cx: 2.5, cy: 2.5 };
      expect(mirrorPoints({ x: 1, y: 0 }, 'vertical', axis)).toEqual([{ x: 4, y: 0 }]);
      expect(mirrorPoints({ x: 2.5, y: 0 }, 'vertical', axis)).toEqual([{ x: 2.5, y: 0 }]);
    });

    it('reflects across the horizontal centre line (even and odd heights)', () => {
      expect(mirrorPoints({ x: 7, y: 1 }, 'horizontal', { cx: 5, cy: 2 })).toEqual([{ x: 7, y: 3 }]);
      expect(mirrorPoints({ x: 7, y: 1 }, 'horizontal', { cx: 5, cy: 2.5 })).toEqual([{ x: 7, y: 4 }]);
    });

    it('produces the three mirror images for both-axis (4-way) symmetry', () => {
      const axis = { cx: 4, cy: 3 };
      expect(mirrorPoints({ x: 1, y: 1 }, 'both', axis)).toEqual([
        { x: 7, y: 1 },
        { x: 1, y: 5 },
        { x: 7, y: 5 },
      ]);
    });

    it('is an involution: mirroring a mirror image returns the original point', () => {
      const axis = { cx: 3.5, cy: 6 };
      const point = { x: 1.25, y: 9 };
      for (const mode of ['vertical', 'horizontal'] as SymmetryMode[]) {
        const [image] = mirrorPoints(point, mode, axis);
        expect(image).toBeDefined();
        expect(mirrorPoints(image!, mode, axis)[0]).toEqual(point);
      }
    });

    it('rotates through an even N while excluding the original', () => {
      const images = mirrorPoints(
        { x: 10, y: 0 },
        'radial',
        { cx: 0, cy: 0 },
        { mirror: false, segments: 4 },
      );
      expect(images).toHaveLength(3);
      expectPointClose(images[0], { x: 0, y: 10 });
      expectPointClose(images[1], { x: -10, y: 0 });
      expectPointClose(images[2], { x: 0, y: -10 });
    });

    it('rotates through an odd N with equal angular spacing', () => {
      const images = mirrorPoints(
        { x: 10, y: 0 },
        'radial',
        { cx: 0, cy: 0 },
        { mirror: false, segments: 3 },
      );
      expect(images).toHaveLength(2);
      expectPointClose(images[0], { x: -5, y: Math.sqrt(75) });
      expectPointClose(images[1], { x: -5, y: -Math.sqrt(75) });
    });

    it('makes N=2 the existing 180-degree both-axis image', () => {
      const point = { x: 2, y: 3 };
      const axis = { cx: 10, cy: 8 };
      const radial = mirrorPoints(point, 'radial', axis, { mirror: false, segments: 2 });
      const both = mirrorPoints(point, 'both', axis);

      expect(radial).toHaveLength(1);
      expectPointClose(radial[0], both[2]!);
    });

    it('keeps stable transform slots at the centre pixel of an odd-sized document', () => {
      const images = mirrorPoints(
        { x: 2.5, y: 2.5 },
        'radial',
        { cx: 2.5, cy: 2.5 },
        { mirror: true, segments: 5 },
      );

      expect(images).toHaveLength(9);
      for (const image of images) {
        expectPointClose(image, { x: 2.5, y: 2.5 });
      }
    });

    it('keeps radial slot cardinality stable when a stroke leaves the centre', () => {
      const axis = { cx: 2.5, cy: 2.5 };
      const radial = { mirror: true, segments: 5 };
      const centreImages = mirrorPoints({ x: 2.5, y: 2.5 }, 'radial', axis, radial);
      const movedImages = mirrorPoints({ x: 3.5, y: 2.5 }, 'radial', axis, radial);

      expect(centreImages).toHaveLength(9);
      expect(movedImages).toHaveLength(9);
    });

    it('adds the reflected rotational orbit in deterministic mandala order', () => {
      const point = { x: 3, y: 1 };
      const images = mirrorPoints(point, 'radial', { cx: 0, cy: 0 }, { mirror: true, segments: 4 });

      expect(images).toHaveLength(7);
      expectPointClose(images[0], { x: -1, y: 3 });
      expectPointClose(images[1], { x: -3, y: -1 });
      expectPointClose(images[2], { x: 1, y: -3 });
      expectPointClose(images[3], { x: -3, y: 1 });
      expectPointClose(images[4], { x: -1, y: -3 });
      expectPointClose(images[5], { x: 3, y: -1 });
      expectPointClose(images[6], { x: 1, y: 3 });
    });

    it('preserves spacing because each radial transform is an isometry', () => {
      const axis = { cx: 11, cy: 7 };
      const start = { x: 4, y: 3 };
      const end = { x: 9, y: 15 };
      const startImages = mirrorPoints(start, 'radial', axis, { mirror: true, segments: 7 });
      const endImages = mirrorPoints(end, 'radial', axis, { mirror: true, segments: 7 });
      const primaryDistance = Math.hypot(end.x - start.x, end.y - start.y);

      expect(startImages).toHaveLength(endImages.length);
      for (let index = 0; index < startImages.length; index += 1) {
        const a = startImages[index]!;
        const b = endImages[index]!;
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(primaryDistance, 8);
      }
    });
  });

  describe('normalizeRadialSymmetrySegments', () => {
    it('treats N <= 1 and non-finite input as off, and clamps the supported range', () => {
      expect(normalizeRadialSymmetrySegments(-4)).toBe(1);
      expect(normalizeRadialSymmetrySegments(1)).toBe(1);
      expect(normalizeRadialSymmetrySegments(Number.NaN)).toBe(1);
      expect(normalizeRadialSymmetrySegments(2.4)).toBe(2);
      expect(normalizeRadialSymmetrySegments(2.6)).toBe(3);
      expect(normalizeRadialSymmetrySegments(99)).toBe(MAX_RADIAL_SYMMETRY_SEGMENTS);
    });
  });

  describe('mirrorPoints radial orbit size', () => {
    it('counts the optional reflected radial orbit and guards N <= 1 as off', () => {
      const axis = { cx: 10, cy: 10 };
      const point = { x: 3, y: 4 };
      expect(mirrorPoints(point, 'radial', axis, { mirror: false, segments: 8 })).toHaveLength(7);
      expect(mirrorPoints(point, 'radial', axis, { mirror: true, segments: 8 })).toHaveLength(15);
      expect(mirrorPoints(point, 'radial', axis, { mirror: true, segments: 1 })).toHaveLength(0);
    });
  });

  describe('mirrorSourceSamples', () => {
    it('mirrors about the document centre and carries pressure through, for an identity layer', () => {
      const layer = identityLayer(4, 4); // centre = (2, 2)
      const sample: BrushSample = { x: 0.5, y: 1, pressure: 0.42 };
      expect(mirrorSourceSamples(layer, 4, 4, sample, 'vertical')).toEqual([
        { x: 3.5, y: 1, pressure: 0.42, mirroredX: true },
      ]);
    });

    it('returns an empty list when symmetry is off', () => {
      const layer = identityLayer(8, 8);
      expect(mirrorSourceSamples(layer, 8, 8, { x: 2, y: 2, pressure: 1 }, 'off')).toEqual([]);
    });

    it('reflects about the DOCUMENT centre even when the layer is offset', () => {
      // Layer sits at document offset (10, 0); a source point at x=0 is document x=10.
      // Document width 40 → centre x = 20 → mirrored document x = 30 → source x = 20.
      const layer: RasterLayerGeometry = {
        offset: { x: 10, y: 0 },
        rotation: 0,
        size: { w: 20, h: 20 },
        sourceSize: { w: 20, h: 20 },
      };
      const [mirror] = mirrorSourceSamples(layer, 40, 20, { x: 0, y: 5, pressure: 1 }, 'vertical');
      expect(mirror).toBeDefined();
      expect(mirror!.x).toBeCloseTo(20, 6);
      expect(mirror!.y).toBeCloseTo(5, 6);
    });

    it('rotates in document space before mapping back through an offset layer', () => {
      const layer: RasterLayerGeometry = {
        offset: { x: 10, y: 5 },
        rotation: 0,
        size: { w: 20, h: 20 },
        sourceSize: { w: 20, h: 20 },
      };
      const images = mirrorSourceSamples(
        layer,
        40,
        30,
        { x: 15, y: 10, pressure: 0.75 },
        'radial',
        { mirror: false, segments: 4 },
      );

      expect(images).toHaveLength(3);
      expectPointClose(images[0], { x: 10, y: 15 });
      expectPointClose(images[1], { x: 5, y: 10 });
      expectPointClose(images[2], { x: 10, y: 5 });
      expect(images.every((sample) => sample.pressure === 0.75)).toBe(true);
    });

    it('maps radial copies back through rotated, non-uniform layer scaling', () => {
      const layer: RasterLayerGeometry = {
        offset: { x: 10, y: 20 },
        rotation: Math.PI / 2,
        size: { w: 40, h: 20 },
        sourceSize: { w: 20, h: 20 },
      };
      const images = mirrorSourceSamples(
        layer,
        60,
        60,
        { x: 5, y: 10, pressure: 0.6 },
        'radial',
        { mirror: false, segments: 2 },
      );

      expect(images).toHaveLength(1);
      expectPointClose(images[0], { x: 15, y: 10 });
      expect(images[0]?.pressure).toBe(0.6);
    });
  });

  describe('mirrorBrushOptions', () => {
    // An L: lopsided on both axes, so a turned copy cannot pass for a mirrored one.
    const tip: BrushTip = { id: 'l', name: 'L', width: 5, height: 5, mask: Float32Array.from({ length: 25 }, (_, i) => (i % 5 === 0 || i >= 20 ? 1 : 0)) };
    const base: BrushOptions = { size: 15, hardness: 100, opacity: 100, flow: 100, spacing: 100, kind: 'brush', tip, tipAngle: 30 };
    const angles = (...args: Parameters<typeof mirrorBrushOptions>) => mirrorBrushOptions(...args).map(({ tipAngle, tipFlip }) => [tipAngle, tipFlip]);

    it('turns with radial copies and reflects across the axes, in mirrorPoints order', () => {
      expect(angles(base, 'vertical')).toEqual([[150, true]]);
      expect(angles(base, 'horizontal')).toEqual([[330, true]]);
      expect(angles(base, 'both')).toEqual([[150, true], [330, true], [210, false]]);
      expect(angles(base, 'radial', { mirror: false, segments: 4 })).toEqual([[120, false], [210, false], [300, false]]);
      expect(angles(base, 'radial', { mirror: true, segments: 2 })).toEqual([[210, false], [150, true], [330, true]]);
      for (const mode of ['off', 'vertical', 'horizontal', 'both', 'radial'] as const) {
        expect(mirrorBrushOptions(base, mode)).toHaveLength(mirrorPoints({ x: 1, y: 2 }, mode, { cx: 5, cy: 5 }).length);
      }
    });

    it('leaves a brush without an image tip alone', () => {
      const round = { ...base, tip: null };
      expect(mirrorBrushOptions(round, 'vertical')).toEqual([round]);
      expect(mirrorBrushOptions(round, 'vertical')[0]).toBe(round);
    });

    it.each([false, true])('paints an exact mirror image of a lopsided tip (follow direction: %s)', (tipFollowDirection) => {
      const SIZE = 64;
      const layer = identityLayer(SIZE, SIZE);
      const options = { ...base, tipFollowDirection };
      const reflect = {
        vertical: (x: number, y: number) => [SIZE - 1 - x, y] as const,
        horizontal: (x: number, y: number) => [x, SIZE - 1 - y] as const,
      };
      for (const mode of ['vertical', 'horizontal'] as const) {
        const from: BrushSample = { x: 14.3, y: 13.6, pressure: 1 };
        const to: BrushSample = { x: 20.1, y: 21.9, pressure: 1 };
        const alone = beginBrushStroke(SIZE, SIZE, { x: 0, y: 0 }, from, options, null, layer);
        const stroke = beginBrushStroke(SIZE, SIZE, { x: 0, y: 0 }, from, options, null, layer);
        const sibling = forkBrushStroke(stroke, mirrorSourceSamples(layer, SIZE, SIZE, from, mode)[0]!, mirrorBrushOptions(options, mode, undefined, true)[0]!, null);
        extendBrushStroke(alone, to, options, null);
        extendBrushStroke(stroke, to, options, null);
        extendBrushStroke(sibling, mirrorSourceSamples(layer, SIZE, SIZE, to, mode)[0]!, mirrorBrushOptions(options, mode)[0]!, null);
        let painted = 0;
        for (let y = 0; y < SIZE; y += 1) {
          for (let x = 0; x < SIZE; x += 1) {
            const own = alone.coverage[y * SIZE + x]!;
            if (own <= 0) continue;
            painted += 1;
            const [mx, my] = reflect[mode](x, y);
            expect(stroke.coverage[my * SIZE + mx]!).toBeCloseTo(own, 4);
          }
        }
        expect(painted).toBeGreaterThan(60);
      }
    });
  });
});
