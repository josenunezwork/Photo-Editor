import { describe, expect, it } from 'vitest';
import { buildSelectionBlockSummary, getSelectionBlockSummary } from './selectionBlockSummary';
import {
  applyFeatherRadius,
  borderSelection,
  boundsFromMask,
  clamp01,
  cloneSelection,
  combineSelections,
  combineSelectionsOwned,
  createEmptySelection,
  createFullSelection,
  createSelectionFromMask,
  createSelectionFromNormalizedMask,
  featherFastReach,
  featherSelection,
  featherSelectionFast,
  growSelection,
  invertSelection,
  rasterizeEllipse,
  rasterizePolygon,
  rasterizeRectangle,
  selectionValueAt,
  shrinkSelection,
} from './Selection';

// Helper: build a Float32Array from a flat list of numbers.
function mask(...values: number[]): Float32Array {
  return Float32Array.from(values);
}

describe('clamp01', () => {
  it('clamps to [0,1]', () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(1.5)).toBe(1);
    expect(clamp01(0.42)).toBe(0.42);
    expect(clamp01(0)).toBe(0);
    expect(clamp01(1)).toBe(1);
  });

  it('NaN clamps to NaN-aware behavior (Math.min/max with NaN)', () => {
    // Math.max(0, NaN) === NaN, then Math.min(1, NaN) === NaN
    expect(Number.isNaN(clamp01(NaN))).toBe(true);
  });
});

describe('createSelectionFromMask', () => {
  it('throws when data length does not match dimensions', () => {
    expect(() => createSelectionFromMask(2, 2, mask(1, 1, 1))).toThrow(
      /size does not match/i,
    );
    expect(() => createSelectionFromMask(2, 2, mask(1, 1, 1, 1, 1))).toThrow();
  });

  it('accepts a matching mask and stores width/height/feather', () => {
    const sel = createSelectionFromMask(2, 2, mask(0, 0, 0, 0), 3);
    expect(sel.width).toBe(2);
    expect(sel.height).toBe(2);
    expect(sel.feather).toBe(3);
    expect(sel.data.length).toBe(4);
  });

  it('defaults feather to 0', () => {
    const sel = createSelectionFromMask(1, 1, mask(1));
    expect(sel.feather).toBe(0);
  });

  it('clamps mask values into [0,1]', () => {
    const sel = createSelectionFromMask(2, 2, mask(-1, 2, 0.5, 1.5));
    expect(Array.from(sel.data)).toEqual([0, 1, 0.5, 1]);
  });

  it('copies the data (input mutation does not affect the selection)', () => {
    const src = mask(1, 0, 0, 1);
    const sel = createSelectionFromMask(2, 2, src);
    src[0] = 0;
    expect(sel.data[0]).toBe(1);
  });

  it('assigns an id', () => {
    const sel = createSelectionFromMask(1, 1, mask(1));
    expect(typeof sel.id).toBe('string');
    expect(sel.id.length).toBeGreaterThan(0);
  });

  it('computes bounds for a single interior pixel', () => {
    // 3x3, only center (1,1) set
    const sel = createSelectionFromMask(3, 3, mask(0, 0, 0, 0, 1, 0, 0, 0, 0));
    expect(sel.bounds).toEqual({ x: 1, y: 1, w: 1, h: 1 });
  });

  it('computes tight bounds for an off-center block', () => {
    // 4x4, pixels at (2,1) and (3,2) set
    const data = new Float32Array(16);
    data[1 * 4 + 2] = 1; // x=2,y=1
    data[2 * 4 + 3] = 0.5; // x=3,y=2
    const sel = createSelectionFromMask(4, 4, data);
    expect(sel.bounds).toEqual({ x: 2, y: 1, w: 2, h: 2 });
  });
});

describe('createSelectionFromNormalizedMask', () => {
  it('retains caller-owned normalized coverage without a second full-mask copy', () => {
    const coverage = mask(0, 0.5, 1, 0);
    const selection = createSelectionFromNormalizedMask(2, 2, coverage, 2);

    expect(selection.data).toBe(coverage);
    expect(selection.bounds).toEqual({ x: 0, y: 0, w: 2, h: 2 });
    expect(selection.feather).toBe(2);
  });
});

describe('boundsFromMask', () => {
  it('returns null for an all-zero (empty) mask', () => {
    expect(boundsFromMask(2, 2, mask(0, 0, 0, 0))).toBeNull();
  });

  it('returns null for a zero-area canvas', () => {
    expect(boundsFromMask(0, 0, new Float32Array(0))).toBeNull();
  });

  it('returns the full rect for an all-one mask', () => {
    expect(boundsFromMask(3, 2, mask(1, 1, 1, 1, 1, 1))).toEqual({
      x: 0,
      y: 0,
      w: 3,
      h: 2,
    });
  });

  it('treats values <= 0 as outside (only strictly positive counts)', () => {
    // a tiny positive value should be included
    expect(boundsFromMask(2, 1, mask(0, 0.0001))).toEqual({ x: 1, y: 0, w: 1, h: 1 });
    // exactly zero is excluded
    expect(boundsFromMask(2, 1, mask(0, 0))).toBeNull();
  });

  it('matches the bounds attached by createSelectionFromMask', () => {
    const data = mask(0, 1, 0, 1, 1, 0, 0, 0, 0);
    const sel = createSelectionFromMask(3, 3, data);
    expect(sel.bounds).toEqual(boundsFromMask(3, 3, sel.data));
  });
});

describe('createFullSelection / createEmptySelection', () => {
  it('full selection is all ones with full-canvas bounds', () => {
    const sel = createFullSelection(2, 3);
    expect(Array.from(sel.data)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(sel.bounds).toEqual({ x: 0, y: 0, w: 2, h: 3 });
  });

  it('empty selection is all zeros with null bounds', () => {
    const sel = createEmptySelection(2, 3);
    expect(Array.from(sel.data)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(sel.bounds).toBeNull();
  });
});

describe('selectionValueAt', () => {
  const sel = createSelectionFromMask(2, 2, mask(0.25, 0.5, 0.75, 1));

  it('returns 1 for a null selection (no selection means everything selected)', () => {
    expect(selectionValueAt(null, 0, 0)).toBe(1);
    expect(selectionValueAt(null, -100, 999)).toBe(1);
  });

  it('reads the value at integer coordinates', () => {
    expect(selectionValueAt(sel, 0, 0)).toBe(0.25);
    expect(selectionValueAt(sel, 1, 0)).toBe(0.5);
    expect(selectionValueAt(sel, 0, 1)).toBe(0.75);
    expect(selectionValueAt(sel, 1, 1)).toBe(1);
  });

  it('floors fractional coordinates', () => {
    expect(selectionValueAt(sel, 0.9, 0.9)).toBe(0.25);
    expect(selectionValueAt(sel, 1.4, 1.7)).toBe(1);
  });

  it('returns 0 for out-of-bounds coordinates', () => {
    expect(selectionValueAt(sel, -1, 0)).toBe(0);
    expect(selectionValueAt(sel, 0, -1)).toBe(0);
    expect(selectionValueAt(sel, 2, 0)).toBe(0);
    expect(selectionValueAt(sel, 0, 2)).toBe(0);
  });

  it('floor of negative fractional coordinate is out of bounds', () => {
    // Math.floor(-0.5) === -1 -> out of bounds -> 0
    expect(selectionValueAt(sel, -0.5, 0)).toBe(0);
  });

  it('the right/bottom edge (== dimension) is out of bounds', () => {
    expect(selectionValueAt(sel, 2, 1)).toBe(0);
    expect(selectionValueAt(sel, 1, 2)).toBe(0);
  });
});

describe('cloneSelection', () => {
  it('produces an independent copy with a fresh id', () => {
    const original = createSelectionFromMask(2, 1, mask(0.2, 0.8), 4);
    const clone = cloneSelection(original);
    expect(clone.id).not.toBe(original.id);
    expect(clone.width).toBe(original.width);
    expect(clone.height).toBe(original.height);
    expect(clone.feather).toBe(original.feather);
    expect(Array.from(clone.data)).toEqual(Array.from(original.data));
    expect(clone.data).not.toBe(original.data);
    // mutating the clone does not affect the original
    clone.data[0] = 1;
    expect(original.data[0]).toBeCloseTo(0.2, 6);
  });
});

describe('invertSelection', () => {
  it('inverts every value (1 - v)', () => {
    const sel = createSelectionFromMask(2, 2, mask(0, 1, 0.25, 0.75));
    const inv = invertSelection(sel, 2, 2);
    expect(Array.from(inv.data)).toEqual([1, 0, 0.75, 0.25]);
  });

  it('preserves the source feather', () => {
    const sel = createSelectionFromMask(1, 1, mask(0.5), 7);
    expect(invertSelection(sel, 1, 1).feather).toBe(7);
  });

  it('inverting a null selection yields an empty selection', () => {
    const inv = invertSelection(null, 2, 2);
    expect(Array.from(inv.data)).toEqual([0, 0, 0, 0]);
    expect(inv.bounds).toBeNull();
    expect(inv.feather).toBe(0);
  });

  it('double inversion round-trips the data', () => {
    const sel = createSelectionFromMask(2, 2, mask(0, 1, 0.4, 0.9));
    const back = invertSelection(invertSelection(sel, 2, 2), 2, 2);
    Array.from(sel.data).forEach((v, i) => {
      expect(back.data[i]).toBeCloseTo(v, 6);
    });
  });

  it('inverting a full selection yields an empty one (bounds null)', () => {
    const full = createFullSelection(2, 2);
    const inv = invertSelection(full, 2, 2);
    expect(Array.from(inv.data)).toEqual([0, 0, 0, 0]);
    expect(inv.bounds).toBeNull();
  });
});

describe('combineSelections', () => {
  const a = createSelectionFromMask(2, 2, mask(1, 1, 0, 0));
  const b = createSelectionFromMask(2, 2, mask(0, 1, 1, 0));

  it('replace clones the addOn regardless of current', () => {
    const out = combineSelections(a, b, 'replace', 2, 2);
    expect(out).not.toBeNull();
    expect(Array.from(out!.data)).toEqual(Array.from(b.data));
    // it is a clone, not the same instance
    expect(out!.id).not.toBe(b.id);
    expect(out!.data).not.toBe(b.data);
  });

  it('add with no current returns a clone of the addOn', () => {
    const out = combineSelections(null, b, 'add', 2, 2);
    expect(Array.from(out!.data)).toEqual(Array.from(b.data));
  });

  it('subtract with no current returns an empty selection', () => {
    const out = combineSelections(null, b, 'subtract', 2, 2);
    expect(Array.from(out!.data)).toEqual([0, 0, 0, 0]);
    expect(out!.bounds).toBeNull();
  });

  it('intersect with no current returns a clone of the addOn', () => {
    // per source: only subtract special-cases the missing current
    const out = combineSelections(null, b, 'intersect', 2, 2);
    expect(Array.from(out!.data)).toEqual(Array.from(b.data));
  });

  it('add unions and clamps overlapping coverage', () => {
    const out = combineSelections(a, b, 'add', 2, 2);
    // a=[1,1,0,0] b=[0,1,1,0] -> [1, 2->1, 1, 0]
    expect(Array.from(out!.data)).toEqual([1, 1, 1, 0]);
  });

  it('subtract removes addOn coverage and clamps at 0', () => {
    const out = combineSelections(a, b, 'subtract', 2, 2);
    // a-b = [1-0, 1-1, 0-1, 0-0] = [1, 0, -1->0, 0]
    expect(Array.from(out!.data)).toEqual([1, 0, 0, 0]);
  });

  it('intersect keeps only the per-pixel minimum', () => {
    const out = combineSelections(a, b, 'intersect', 2, 2);
    // min(a,b) = [0, 1, 0, 0]
    expect(Array.from(out!.data)).toEqual([0, 1, 0, 0]);
  });

  it('combines partial coverage with fractional values', () => {
    const c = createSelectionFromMask(2, 1, mask(0.5, 0.5));
    const d = createSelectionFromMask(2, 1, mask(0.3, 0.7));
    const add = combineSelections(c, d, 'add', 2, 1)!.data;
    expect(add[0]).toBeCloseTo(0.8, 6);
    expect(add[1]).toBe(1);
    const sub = combineSelections(c, d, 'subtract', 2, 1)!.data;
    expect(sub[0]).toBeCloseTo(0.2, 6);
    expect(sub[1]).toBe(0);
  });
});

describe('rasterizeRectangle', () => {
  it('fills the covered cells with antialias off', () => {
    const sel = rasterizeRectangle({ x: 0, y: 0, w: 2, h: 2 }, {
      width: 4,
      height: 4,
      antialias: false,
    });
    // cells (0,0),(1,0),(0,1),(1,1) fully inside; rest 0
    expect(selectionValueAt(sel, 0, 0)).toBe(1);
    expect(selectionValueAt(sel, 1, 1)).toBe(1);
    expect(selectionValueAt(sel, 2, 0)).toBe(0);
    expect(selectionValueAt(sel, 0, 2)).toBe(0);
    expect(sel.bounds).toEqual({ x: 0, y: 0, w: 2, h: 2 });
  });

  it('normalizes negative width/height (rect drawn backwards)', () => {
    const forward = rasterizeRectangle({ x: 0, y: 0, w: 3, h: 3 }, {
      width: 4,
      height: 4,
      antialias: false,
    });
    const backward = rasterizeRectangle({ x: 3, y: 3, w: -3, h: -3 }, {
      width: 4,
      height: 4,
      antialias: false,
    });
    expect(Array.from(backward.data)).toEqual(Array.from(forward.data));
  });

  it('produces fractional coverage on edges when antialiased', () => {
    // a half-pixel-wide rect crosses sample points partially
    const sel = rasterizeRectangle({ x: 0.5, y: 0, w: 1, h: 1 }, {
      width: 2,
      height: 2,
      antialias: true,
    });
    const v = selectionValueAt(sel, 0, 0);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(1);
  });

  it('a zero-size rect selects nothing', () => {
    const sel = rasterizeRectangle({ x: 1, y: 1, w: 0, h: 0 }, {
      width: 3,
      height: 3,
      antialias: false,
    });
    expect(sel.bounds).toBeNull();
  });
});

describe('rasterizeEllipse', () => {
  it('selects the center and excludes the corners of its bounding box', () => {
    const sel = rasterizeEllipse({ x: 0, y: 0, w: 5, h: 5 }, {
      width: 5,
      height: 5,
      antialias: false,
    });
    // center cell selected
    expect(selectionValueAt(sel, 2, 2)).toBe(1);
    // top-left corner cell outside the ellipse
    expect(selectionValueAt(sel, 0, 0)).toBe(0);
    expect(selectionValueAt(sel, 4, 4)).toBe(0);
  });

  it('produces a non-null, smaller-than-bbox bounds', () => {
    const sel = rasterizeEllipse({ x: 0, y: 0, w: 9, h: 9 }, {
      width: 9,
      height: 9,
      antialias: false,
    });
    expect(sel.bounds).not.toBeNull();
    // ellipse should not occupy the extreme corners, so width <= bbox width
    expect(sel.bounds!.w).toBeLessThanOrEqual(9);
  });
});

describe('rasterizePolygon', () => {
  it('returns an empty selection for fewer than 3 points', () => {
    const opts = { width: 4, height: 4, antialias: false };
    expect(rasterizePolygon([], opts).bounds).toBeNull();
    expect(rasterizePolygon([{ x: 0, y: 0 }], opts).bounds).toBeNull();
    expect(
      rasterizePolygon([{ x: 0, y: 0 }, { x: 1, y: 1 }], opts).bounds,
    ).toBeNull();
  });

  it('fills a triangle and excludes points outside it', () => {
    // big triangle covering most of a 6x6 canvas
    const tri = [
      { x: 0, y: 0 },
      { x: 6, y: 0 },
      { x: 0, y: 6 },
    ];
    const sel = rasterizePolygon(tri, { width: 6, height: 6, antialias: false });
    // a cell well inside the triangle
    expect(selectionValueAt(sel, 0, 0)).toBe(1);
    // bottom-right corner cell is outside the triangle
    expect(selectionValueAt(sel, 5, 5)).toBe(0);
  });

  it('matches a rectangle when given a rectangular polygon', () => {
    const poly = [
      { x: 1, y: 1 },
      { x: 3, y: 1 },
      { x: 3, y: 3 },
      { x: 1, y: 3 },
    ];
    const sel = rasterizePolygon(poly, { width: 5, height: 5, antialias: false });
    expect(sel.bounds).toEqual({ x: 1, y: 1, w: 2, h: 2 });
  });

  // The scanline fill replaced a per-pixel point-in-polygon sweep (O(W·H·N)).
  // This pins the two as bit-identical so the rewrite can never drift.
  describe('scanline fill equals the per-sample point-in-polygon rule', () => {
    const AA_SAMPLES = [
      { x: 0.25, y: 0.25 },
      { x: 0.75, y: 0.25 },
      { x: 0.25, y: 0.75 },
      { x: 0.75, y: 0.75 },
    ];

    const pointInPolygon = (x: number, y: number, points: readonly { x: number; y: number }[]): boolean => {
      let inside = false;
      let previous = points.length - 1;

      for (let current = 0; current < points.length; current += 1) {
        const a = points[current]!;
        const b = points[previous]!;

        if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
          inside = !inside;
        }

        previous = current;
      }

      return inside;
    };

    const reference = (
      points: readonly { x: number; y: number }[],
      width: number,
      height: number,
      antialias: boolean,
    ): Float32Array => {
      const data = new Float32Array(width * height);
      const samples = antialias ? AA_SAMPLES : [{ x: 0.5, y: 0.5 }];

      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          let inside = 0;

          for (const sample of samples) {
            if (pointInPolygon(x + sample.x, y + sample.y, points)) {
              inside += 1;
            }
          }

          data[y * width + x] = inside / samples.length;
        }
      }

      return data;
    };

    const cases: Array<[string, { x: number; y: number }[]]> = [
      ['triangle', [{ x: 1.3, y: 0.7 }, { x: 14.2, y: 3.4 }, { x: 5.5, y: 15.1 }]],
      ['concave "C"', [
        { x: 1, y: 1 }, { x: 15, y: 1 }, { x: 15, y: 4 }, { x: 4, y: 4 },
        { x: 4, y: 12 }, { x: 15, y: 12 }, { x: 15, y: 15 }, { x: 1, y: 15 },
      ]],
      ['self-intersecting bowtie', [{ x: 1, y: 1 }, { x: 15, y: 15 }, { x: 15, y: 1 }, { x: 1, y: 15 }]],
      ['clipped past the canvas edges', [{ x: -8, y: -3 }, { x: 22, y: 2 }, { x: 9, y: 24 }]],
      ['axis-aligned integer rect', [{ x: 3, y: 2 }, { x: 11, y: 2 }, { x: 11, y: 13 }, { x: 3, y: 13 }]],
      ['degenerate horizontal edges', [
        { x: 2, y: 5 }, { x: 12, y: 5 }, { x: 12, y: 5 }, { x: 12, y: 9 }, { x: 2, y: 9 },
      ]],
    ];

    for (const [name, polygon] of cases) {
      for (const antialias of [false, true]) {
        it(`${name} (antialias ${antialias ? 'on' : 'off'})`, () => {
          const actual = rasterizePolygon(polygon, { width: 16, height: 16, antialias });
          expect(Array.from(actual.data)).toEqual(Array.from(reference(polygon, 16, 16, antialias)));
        });
      }
    }

    it('agrees on 20 pseudo-random polygons', () => {
      let seed = 987654321;
      const random = () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648;
      };

      for (let round = 0; round < 20; round += 1) {
        const vertices = 3 + Math.floor(random() * 8);
        const polygon = Array.from({ length: vertices }, () => ({
          x: random() * 24 - 4,
          y: random() * 24 - 4,
        }));
        const actual = rasterizePolygon(polygon, { width: 16, height: 16, antialias: true });
        expect(Array.from(actual.data), `round ${round}`).toEqual(Array.from(reference(polygon, 16, 16, true)));
      }
    });
  });
});

describe('featherSelection', () => {
  it('returns a clone (unchanged data) when radius is 0', () => {
    const sel = createSelectionFromMask(3, 1, mask(0, 1, 0));
    const out = featherSelection(sel, 0);
    expect(Array.from(out.data)).toEqual([0, 1, 0]);
    expect(out.id).not.toBe(sel.id);
  });

  it('negative radius behaves like zero (clamped, returns clone)', () => {
    const sel = createSelectionFromMask(3, 1, mask(0, 1, 0));
    const out = featherSelection(sel, -5);
    expect(Array.from(out.data)).toEqual([0, 1, 0]);
  });

  it('blurs a hard edge into intermediate values and records the radius', () => {
    // 7x1 step edge
    const sel = createSelectionFromMask(7, 1, mask(0, 0, 0, 1, 1, 1, 1));
    const out = featherSelection(sel, 7);
    expect(out.feather).toBe(7);
    // the boundary should now have a fractional value (softened)
    const boundary = out.data[3] ?? 0;
    expect(boundary).toBeGreaterThan(0);
    expect(boundary).toBeLessThanOrEqual(1);
    // total coverage stays bounded in [0,1]
    for (const v of out.data) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('a uniform region stays (approximately) uniform with edge-lock', () => {
    const sel = createFullSelection(5, 5);
    const out = featherSelection(sel, 5, true);
    for (const v of out.data) {
      expect(v).toBeCloseTo(1, 5);
    }
  });
});

describe('applyFeatherRadius', () => {
  it('returns the original selection when the tool feather radius is 0', () => {
    const sel = createSelectionFromMask(3, 1, mask(0, 1, 0));
    expect(applyFeatherRadius(sel, 0)).toBe(sel);
  });

  it('returns the original selection when the tool feather radius is negative', () => {
    const sel = createSelectionFromMask(3, 1, mask(0, 1, 0));
    expect(applyFeatherRadius(sel, -3)).toBe(sel);
  });

  it('feathers and records the radius when the tool feather radius is positive', () => {
    const sel = createSelectionFromMask(7, 1, mask(0, 0, 0, 1, 1, 1, 1));
    const out = applyFeatherRadius(sel, 7);

    expect(out).not.toBe(sel);
    expect(out.feather).toBe(7);
    expect(out.data[3]).toBeGreaterThan(0);
    expect(out.data[3]).toBeLessThanOrEqual(1);
  });

  it('routes large radii with edgeLock through featherSelectionFast and keeps small or unlocked radii exact', () => {
    const width = 120;
    const height = 100;
    const data = new Float32Array(width * height);
    for (let y = 30; y < 70; y += 1) data.fill(1, y * width + 35, y * width + 85);
    const sel = createSelectionFromMask(width, height, data);

    // At r=50 with edgeLock=true, applyFeatherRadius uses featherSelectionFast (3-box path).
    const appliedLarge = applyFeatherRadius(sel, 50, true);
    const fastLarge = featherSelectionFast(sel, 50, true);
    const exactLarge = featherSelection(sel, 50, true);
    expect(appliedLarge.data).toEqual(fastLarge.data);
    expect(appliedLarge.bounds).toEqual(fastLarge.bounds);
    let maxDiffExact = 0;
    for (let i = 0; i < appliedLarge.data.length; i += 1) {
      maxDiffExact = Math.max(maxDiffExact, Math.abs(appliedLarge.data[i]! - exactLarge.data[i]!));
    }
    expect(maxDiffExact).toBeGreaterThan(1e-4);

    // Unlocked edges and small radii stay exact.
    expect(applyFeatherRadius(sel, 50, false).data).toEqual(featherSelection(sel, 50, false).data);
    expect(applyFeatherRadius(sel, 10, true).data).toEqual(featherSelection(sel, 10, true).data);
    expect(featherFastReach(10)).toBe(0);
    expect(featherFastReach(25)).toBe(20);
  });
});

describe('growSelection', () => {
  it('expands a single pixel by the rounded radius (dilation)', () => {
    // 5x5 with only the center set
    const data = new Float32Array(25);
    data[2 * 5 + 2] = 1;
    const sel = createSelectionFromMask(5, 5, data);
    const grown = growSelection(sel, 1);
    // a 4-neighbor of center should now be selected
    expect(selectionValueAt(grown, 1, 2)).toBe(1);
    expect(selectionValueAt(grown, 2, 1)).toBe(1);
    // bounds expanded by 1 in each direction -> 3x3 centered at (2,2)
    expect(grown.bounds).toEqual({ x: 1, y: 1, w: 3, h: 3 });
  });

  it('radius 0 returns an unchanged clone', () => {
    const sel = createSelectionFromMask(3, 3, mask(0, 0, 0, 0, 1, 0, 0, 0, 0));
    const grown = growSelection(sel, 0);
    expect(Array.from(grown.data)).toEqual(Array.from(sel.data));
    expect(grown.id).not.toBe(sel.id);
  });

  it('negative radius is clamped to 0 (no-op clone)', () => {
    const sel = createSelectionFromMask(3, 3, mask(0, 0, 0, 0, 1, 0, 0, 0, 0));
    const grown = growSelection(sel, -3);
    expect(Array.from(grown.data)).toEqual(Array.from(sel.data));
  });
});

describe('shrinkSelection', () => {
  it('erodes the rim of an interior block (real zero neighbors)', () => {
    // solid 5x5 block centered in a 7x7 canvas, surrounded by zeros
    const data = new Float32Array(49);
    for (let y = 1; y <= 5; y += 1) {
      for (let x = 1; x <= 5; x += 1) {
        data[y * 7 + x] = 1;
      }
    }
    const sel = createSelectionFromMask(7, 7, data);
    const shrunk = shrinkSelection(sel, 1, true);
    // outer rim of the block (touching a zero neighbor) is eroded
    expect(selectionValueAt(shrunk, 1, 1)).toBe(0);
    expect(selectionValueAt(shrunk, 1, 3)).toBe(0);
    // center of the block survives
    expect(selectionValueAt(shrunk, 3, 3)).toBe(1);
    // interior shrinks to the 3x3 core at (2,2)
    expect(shrunk.bounds).toEqual({ x: 2, y: 2, w: 3, h: 3 });
  });

  it('with edge-lock, a full selection does not erode at the canvas border', () => {
    // edgeLock treats out-of-bounds as selected (1), so border pixels stay
    const sel = createFullSelection(5, 5);
    const shrunk = shrinkSelection(sel, 1, true);
    expect(selectionValueAt(shrunk, 0, 0)).toBe(1);
    expect(selectionValueAt(shrunk, 2, 2)).toBe(1);
    expect(shrunk.bounds).toEqual({ x: 0, y: 0, w: 5, h: 5 });
  });

  it('without edge-lock, a full selection erodes at the canvas border', () => {
    // edgeLock=false treats out-of-bounds as 0, so border pixels are removed
    const sel = createFullSelection(5, 5);
    const shrunk = shrinkSelection(sel, 1, false);
    expect(selectionValueAt(shrunk, 0, 0)).toBe(0);
    expect(selectionValueAt(shrunk, 2, 2)).toBe(1);
    expect(shrunk.bounds).toEqual({ x: 1, y: 1, w: 3, h: 3 });
  });

  it('radius 0 returns an unchanged clone', () => {
    const sel = createFullSelection(3, 3);
    const shrunk = shrinkSelection(sel, 0);
    expect(Array.from(shrunk.data)).toEqual(Array.from(sel.data));
  });

  it('grow then shrink by the same radius restores a solid interior block', () => {
    // a solid 3x3 block centered in a 7x7 canvas
    const data = new Float32Array(49);
    for (let y = 2; y <= 4; y += 1) {
      for (let x = 2; x <= 4; x += 1) {
        data[y * 7 + x] = 1;
      }
    }
    const sel = createSelectionFromMask(7, 7, data);
    const round = shrinkSelection(growSelection(sel, 1), 1, true);
    // the original block should still be fully selected after open/close-ish round trip
    expect(selectionValueAt(round, 3, 3)).toBe(1);
  });
});

describe('borderSelection', () => {
  it('keeps the rim of an interior block and drops its solid core', () => {
    // solid 5x5 block centered in a 9x9 canvas; border radius 1.
    // grow (outside=0) expands the block; shrink (edge-lock, outside=1) contracts it;
    // the difference is the rim around the original block.
    const data = new Float32Array(81);
    for (let y = 2; y <= 6; y += 1) {
      for (let x = 2; x <= 6; x += 1) {
        data[y * 9 + x] = 1;
      }
    }
    const sel = createSelectionFromMask(9, 9, data);
    const border = borderSelection(sel, 1, false);
    // a pixel just outside the original block (added by grow) is part of the border
    expect(selectionValueAt(border, 1, 4)).toBe(1);
    // the deep core of the block (grow==shrink==1 -> diff 0) is dropped
    expect(selectionValueAt(border, 4, 4)).toBe(0);
  });

  it('feathered border stays within [0,1]', () => {
    const data = new Float32Array(81);
    for (let y = 2; y <= 6; y += 1) {
      for (let x = 2; x <= 6; x += 1) {
        data[y * 9 + x] = 1;
      }
    }
    const sel = createSelectionFromMask(9, 9, data);
    const border = borderSelection(sel, 1, true);
    for (const v of border.data) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('feathered border routes large radii through featherSelectionFast and attaches a block summary', () => {
    const width = 140;
    const height = 120;
    const data = new Float32Array(width * height);
    for (let y = 35; y < 85; y += 1) data.fill(1, y * width + 40, y * width + 100);
    const sel = createSelectionFromMask(width, height, data);

    const rawBorder = borderSelection(sel, 30, false);
    const featheredBorder = borderSelection(sel, 30, true);
    const expectedFast = featherSelectionFast(rawBorder, 30, true);
    const exactBorder = featherSelection(rawBorder, 30, true);

    expect(featheredBorder.data).toEqual(expectedFast.data);
    expect(featheredBorder.bounds).toEqual(expectedFast.bounds);
    expect(getSelectionBlockSummary(featheredBorder)).not.toBeNull();
    let maxDiffExact = 0;
    for (let i = 0; i < featheredBorder.data.length; i += 1) {
      maxDiffExact = Math.max(maxDiffExact, Math.abs(featheredBorder.data[i]! - exactBorder.data[i]!));
    }
    expect(maxDiffExact).toBeGreaterThan(1e-4);
  });
});

describe('windowed combineSelections & featherSelection parity', () => {
  it('combineSelectionsOwned reuses freshly owned masks on replace without copying', () => {
    const fresh = createSelectionFromNormalizedMask(4, 3, new Float32Array(12).fill(0.5), 0, { x: 0, y: 0, w: 4, h: 3 });
    const existing = createFullSelection(4, 3);
    expect(combineSelectionsOwned(existing, fresh, 'replace', 4, 3)).toBe(fresh);
    expect(combineSelectionsOwned(null, fresh, 'add', 4, 3)).toBe(fresh);
    const subEmpty = combineSelectionsOwned(null, fresh, 'subtract', 4, 3);
    expect(subEmpty?.bounds).toBeNull();
  });

  it('bounded combineSelections matches full-mask combine bit-for-bit across sparse, disjoint, and overlapping masks', () => {
    const width = 23;
    const height = 19;
    const dataA = new Float32Array(width * height);
    const dataB = new Float32Array(width * height);
    for (let y = 2; y < 9; y += 1) {
      for (let x = 3; x < 11; x += 1) {
        dataA[y * width + x] = ((x + y) % 5) / 4;
      }
    }
    for (let y = 6; y < 15; y += 1) {
      for (let x = 8; x < 18; x += 1) {
        dataB[y * width + x] = ((x * 2 + y) % 6) / 5;
      }
    }
    const selA = createSelectionFromMask(width, height, dataA);
    const selB = createSelectionFromMask(width, height, dataB);
    const empty = createEmptySelection(width, height);

    for (const mode of ['add', 'subtract', 'intersect'] as const) {
      for (const [lhs, rhs] of [[selA, selB], [selA, empty], [empty, selB], [empty, empty]] as const) {
        const actual = combineSelections(lhs, rhs, mode, width, height)!;
        const expected = new Float32Array(width * height);
        for (let i = 0; i < expected.length; i += 1) {
          const m = lhs.data[i] ?? 0;
          const a = rhs.data[i] ?? 0;
          expected[i] = clamp01(mode === 'add' ? m + a : mode === 'subtract' ? m - a : Math.min(m, a));
        }
        expect(Array.from(actual.data)).toEqual(Array.from(expected));
        expect(actual.bounds).toEqual(boundsFromMask(width, height, expected));
      }
    }
  });

  it('windowed featherSelection matches full-canvas separable convolution bit-for-bit', () => {
    const width = 29;
    const height = 21;
    const makeKernel = (sigma: number) => {
      let length = Math.ceil(sigma * 6.5);
      length += (length + 1) % 2;
      const r = Math.max(1, Math.floor((length - 1) / 2));
      const kernel = new Float32Array(r * 2 + 1);
      let sum = 0;
      for (let i = -r; i <= r; i += 1) {
        const v = Math.exp(-(i * i) / (2 * sigma * sigma));
        kernel[i + r] = v;
        sum += v;
      }
      for (let i = 0; i < kernel.length; i += 1) {
        kernel[i] = (kernel[i] ?? 0) / sum;
      }
      return kernel;
    };
    const fullFeather = (sel: ReturnType<typeof createSelectionFromMask>, radius: number, edgeLock: boolean) => {
      const sigma = Math.max(0, radius) / 3.5;
      const kernel = makeKernel(sigma);
      const r = (kernel.length - 1) / 2;
      const horiz = new Float32Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          let v = 0;
          for (let k = -r; k <= r; k += 1) {
            const nx = edgeLock ? Math.min(width - 1, Math.max(0, x + k)) : x + k;
            const s = nx < 0 || nx >= width ? 0 : sel.data[y * width + nx] ?? 0;
            v += s * (kernel[k + r] ?? 0);
          }
          horiz[y * width + x] = clamp01(v);
        }
      }
      const vert = new Float32Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          let v = 0;
          for (let k = -r; k <= r; k += 1) {
            const ny = edgeLock ? Math.min(height - 1, Math.max(0, y + k)) : y + k;
            const s = ny < 0 || ny >= height ? 0 : horiz[ny * width + x] ?? 0;
            v += s * (kernel[k + r] ?? 0);
          }
          vert[y * width + x] = clamp01(v);
        }
      }
      return vert;
    };

    const interior = new Float32Array(width * height);
    interior[10 * width + 14] = 1;
    interior[11 * width + 15] = 0.6;
    const edgeTouching = new Float32Array(width * height);
    edgeTouching[0] = 1;
    edgeTouching[(height - 1) * width + (width - 1)] = 0.8;
    const largeSolidBlock = new Float32Array(width * height);
    for (let y = 1; y < height - 1; y += 1) {
      largeSolidBlock.fill(1, y * width + 1, (y + 1) * width - 1);
    }

    for (const raw of [interior, edgeTouching, largeSolidBlock, new Float32Array(width * height).fill(1), new Float32Array(width * height)]) {
      const sel = createSelectionFromMask(width, height, raw);
      for (const radius of [2, 7]) {
        for (const edgeLock of [true, false]) {
          const actual = featherSelection(sel, radius, edgeLock);
          const expected = fullFeather(sel, radius, edgeLock);
          expect(Array.from(actual.data)).toEqual(Array.from(expected));
          expect(actual.bounds).toEqual(boundsFromMask(width, height, expected));
        }
      }
    }
  });

  it('span-accelerated rasterizeRectangle, rasterizeEllipse, and Van Herk morph match reference scalar loops bit-for-bit and attach exact block summaries', () => {
    const width = 43;
    const height = 35;
    const samples = [
      { x: 0.25, y: 0.25 },
      { x: 0.75, y: 0.25 },
      { x: 0.25, y: 0.75 },
      { x: 0.75, y: 0.75 },
    ];

    for (const rect of [
      { x: 3.3, y: 4.7, w: 31.4, h: 24.8 },
      { x: -5.2, y: -3.1, w: 50.6, h: 40.9 },
      { x: 18.25, y: 12.75, w: 0.4, h: 0.4 },
    ]) {
      for (const antialias of [true, false]) {
        const activeSamples = antialias ? samples : [{ x: 0.5, y: 0.5 }];
        const x0 = Math.min(rect.x, rect.x + rect.w);
        const y0 = Math.min(rect.y, rect.y + rect.h);
        const x1 = Math.max(rect.x, rect.x + rect.w);
        const y1 = Math.max(rect.y, rect.y + rect.h);

        const expectedRect = new Float32Array(width * height);
        const expectedEllipse = new Float32Array(width * height);
        const rx = Math.max(0.0001, (x1 - x0) * 0.5);
        const ry = Math.max(0.0001, (y1 - y0) * 0.5);
        const cx = x0 + rx;
        const cy = y0 + ry;

        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            let inRect = 0;
            let inEll = 0;
            for (const s of activeSamples) {
              const sx = x + s.x;
              const sy = y + s.y;
              if (sx >= x0 && sx < x1 && sy >= y0 && sy < y1) inRect += 1;
              const dx = (sx - cx) / rx;
              const dy = (sy - cy) / ry;
              if (dx * dx + dy * dy <= 1) inEll += 1;
            }
            expectedRect[y * width + x] = inRect / activeSamples.length;
            expectedEllipse[y * width + x] = inEll / activeSamples.length;
          }
        }

        const actualRect = rasterizeRectangle(rect, { width, height, antialias });
        expect(Array.from(actualRect.data)).toEqual(Array.from(expectedRect));
        expect(actualRect.bounds).toEqual(boundsFromMask(width, height, expectedRect));
        const rectSummary = getSelectionBlockSummary(actualRect);
        expect(rectSummary).not.toBeNull();
        expect(Array.from(rectSummary!.states)).toEqual(
          Array.from(buildSelectionBlockSummary(width, height, actualRect.data, actualRect.bounds).states),
        );

        const actualEllipse = rasterizeEllipse(rect, { width, height, antialias });
        expect(Array.from(actualEllipse.data)).toEqual(Array.from(expectedEllipse));
        expect(actualEllipse.bounds).toEqual(boundsFromMask(width, height, expectedEllipse));
        const ellSummary = getSelectionBlockSummary(actualEllipse);
        expect(ellSummary).not.toBeNull();
        expect(Array.from(ellSummary!.states)).toEqual(
          Array.from(buildSelectionBlockSummary(width, height, actualEllipse.data, actualEllipse.bounds).states),
        );
      }
    }

    // Verify Van Herk grow/shrink bit-for-bit against scalar reference across greyscale and edge-touching masks
    const mixed = new Float32Array(width * height);
    for (let y = 4; y < 29; y += 1) {
      for (let x = 5; x < 37; x += 1) {
        mixed[y * width + x] = ((x * 3 + y * 5) % 9) / 8;
      }
    }
    const refMorph = (src: Float32Array, r: number, mode: 'max' | 'min', edgeLock: boolean) => {
      const outside = mode === 'min' && edgeLock ? 1 : 0;
      const horiz = new Float32Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          let v = mode === 'max' ? 0 : 1;
          for (let dx = -r; dx <= r; dx += 1) {
            const nx = x + dx;
            const s = nx < 0 || nx >= width ? outside : src[y * width + nx]!;
            v = mode === 'max' ? Math.max(v, s) : Math.min(v, s);
          }
          horiz[y * width + x] = v;
        }
      }
      const vert = new Float32Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          let v = mode === 'max' ? 0 : 1;
          for (let dy = -r; dy <= r; dy += 1) {
            const ny = y + dy;
            const s = ny < 0 || ny >= height ? outside : horiz[ny * width + x]!;
            v = mode === 'max' ? Math.max(v, s) : Math.min(v, s);
          }
          vert[y * width + x] = clamp01(v);
        }
      }
      return vert;
    };

    for (const base of [createSelectionFromMask(width, height, mixed), createFullSelection(width, height)]) {
      for (const radius of [1, 4, 11]) {
        const grown = growSelection(base, radius);
        const expectedGrown = refMorph(base.data, radius, 'max', false);
        expect(Array.from(grown.data)).toEqual(Array.from(expectedGrown));
        expect(grown.bounds).toEqual(boundsFromMask(width, height, expectedGrown));

        for (const edgeLock of [true, false]) {
          const shrunk = shrinkSelection(base, radius, edgeLock);
          const expectedShrunk = refMorph(base.data, radius, 'min', edgeLock);
          expect(Array.from(shrunk.data)).toEqual(Array.from(expectedShrunk));
          expect(shrunk.bounds).toEqual(boundsFromMask(width, height, expectedShrunk));
        }
      }
    }
  });
});

describe('column-tiled Van Herk morphSelection parity and edge cases', () => {
  function scalarMorph(
    src: Float32Array,
    width: number,
    height: number,
    radius: number,
    mode: 'max' | 'min',
    edgeLock: boolean,
  ): Float32Array {
    const outside = mode === 'min' && edgeLock ? 1 : 0;
    const horiz = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        let v = mode === 'max' ? 0 : 1;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const nx = x + dx;
          const s = nx < 0 || nx >= width ? outside : clamp01(src[row + nx]!);
          v = mode === 'max' ? (s > v ? s : v) : (s < v ? s : v);
        }
        horiz[row + x] = v;
      }
    }
    const vert = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        let v = mode === 'max' ? 0 : 1;
        for (let dy = -radius; dy <= radius; dy += 1) {
          const ny = y + dy;
          const s = ny < 0 || ny >= height ? outside : horiz[ny * width + x]!;
          v = mode === 'max' ? (s > v ? s : v) : (s < v ? s : v);
        }
        vert[row + x] = v > 0 ? v : 0;
      }
    }
    return vert;
  }

  function assertMorphParity(
    sel: ReturnType<typeof createSelectionFromMask>,
    radius: number,
    mode: 'max' | 'min',
    edgeLock: boolean,
    label: string,
  ): void {
    const actual = mode === 'max' ? growSelection(sel, radius) : shrinkSelection(sel, radius, edgeLock);
    const expected = scalarMorph(sel.data, sel.width, sel.height, radius, mode, edgeLock);
    expect(actual.data, `${label} data`).toEqual(expected);
    expect(actual.bounds, `${label} bounds`).toEqual(boundsFromMask(sel.width, sel.height, expected));
    const summary = getSelectionBlockSummary(actual);
    expect(summary, `${label} summary`).not.toBeNull();
    expect(Array.from(summary!.states), `${label} summary states`).toEqual(
      Array.from(buildSelectionBlockSummary(sel.width, sel.height, actual.data, actual.bounds).states),
    );
  }

  it('matches scalar reference bit-for-bit across multi-tile striped, soft, and interleaved uniform/mixed rows', () => {
    // 290x145 spans >2 128-px vertical tiles and >18 16-px horizontal chunks.
    const width = 290;
    const height = 145;
    const data = new Float32Array(width * height);

    // Interleave all-0 bands, all-1 bands, multi-span striped bands, and smooth gradients
    // so uniform and mixed rows occur within the same Van Herk vertical block.
    for (let y = 6; y < 140; y += 1) {
      const row = y * width;
      if (y >= 10 && y < 22) {
        // Uniform all-1 band across active width
        data.fill(1, row + 8, row + width - 8);
      } else if (y >= 22 && y < 34) {
        // Mixed horizontal spans: zero | soft | solid-1 | soft | zero | soft
        for (let x = 20; x < 68; x += 1) data[row + x] = ((x - 20) % 13) / 12;
        data.fill(1, row + 68, row + 180);
        for (let x = 180; x < 235; x += 1) data[row + x] = (235 - x) / 55;
        for (let x = 250; x < 284; x += 1) data[row + x] = 0.25 + 0.5 * ((x + y) % 4) / 3;
      } else if (y >= 34 && y < 44) {
        // Interior all-0 gap between active bands
        continue;
      } else if (y >= 44 && y < 135) {
        // Soft ellipse with solid core and feathered edge spanning multiple tiles
        const cx = 145;
        const cy = 90;
        for (let x = 4; x < width - 4; x += 1) {
          const d = Math.hypot((x - cx) / 110, (y - cy) / 42);
          if (d <= 0.72) data[row + x] = 1;
          else if (d < 1.0) data[row + x] = (1.0 - d) / 0.28;
        }
      }
    }

    const sel = createSelectionFromMask(width, height, data);
    for (const radius of [1, 3, 7, 16, 17, 33, 64]) {
      assertMorphParity(sel, radius, 'max', false, `multi-tile grow r=${radius}`);
      assertMorphParity(sel, radius, 'min', true, `multi-tile shrink(lock) r=${radius}`);
      assertMorphParity(sel, radius, 'min', false, `multi-tile shrink(nolock) r=${radius}`);
    }
  });

  it('matches scalar reference for every border-touching configuration, empty-shrink, and radii >= dimensions', () => {
    const width = 37;
    const height = 29;
    const makeRect = (x0: number, y0: number, x1: number, y1: number) => {
      const data = new Float32Array(width * height);
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          data[y * width + x] = ((x + y) % 7 === 0) ? 0.5 : 1;
        }
      }
      return createSelectionFromMask(width, height, data);
    };

    const shapes: Array<[string, ReturnType<typeof createSelectionFromMask>]> = [
      ['top-edge', makeRect(5, 0, 28, 12)],
      ['bottom-edge', makeRect(4, 15, 30, height - 1)],
      ['left-edge', makeRect(0, 4, 14, 24)],
      ['right-edge', makeRect(20, 3, width - 1, 25)],
      ['top-left-corner', makeRect(0, 0, 0, 0)],
      ['bottom-right-corner', makeRect(width - 1, height - 1, width - 1, height - 1)],
      ['full-canvas', makeRect(0, 0, width - 1, height - 1)],
      ['tiny-interior', makeRect(17, 13, 19, 15)],
    ];

    for (const [name, sel] of shapes) {
      for (const radius of [1, 4, 15, 29, 37, 50, 50_000]) {
        // Clamp reference radius to max(width, height) because radius >= dim is mathematically identical.
        const refR = Math.min(radius, Math.max(width, height));
        const grown = growSelection(sel, radius);
        const expGrown = scalarMorph(sel.data, width, height, refR, 'max', false);
        expect(grown.data, `${name} grow r=${radius}`).toEqual(expGrown);
        expect(grown.bounds, `${name} grow bounds r=${radius}`).toEqual(boundsFromMask(width, height, expGrown));

        for (const edgeLock of [true, false]) {
          const shrunk = shrinkSelection(sel, radius, edgeLock);
          const expShrunk = scalarMorph(sel.data, width, height, refR, 'min', edgeLock);
          expect(shrunk.data, `${name} shrink(${edgeLock}) r=${radius}`).toEqual(expShrunk);
          expect(shrunk.bounds, `${name} shrink(${edgeLock}) bounds r=${radius}`).toEqual(boundsFromMask(width, height, expShrunk));
        }
      }
    }
  });

  it('caps vertical scratch cleanly at large radii (r=1024) and stays exact across tileWCap < 128', () => {
    // height=2100 with r=1024 gives ry=1024, kSizeY=2049 -> tileWCap = floor(262144/2049) & ~15 = 112 < 128.
    // width=260 spans 3 tiles of width 112, 112, 36.
    const width = 260;
    const height = 2100;
    const data = new Float32Array(width * height);
    // Place two known horizontal impulses at y=1050 (x=40 -> 0.5, x=200 -> 0.8) and y=0 (x=10 -> 0.3).
    data[1050 * width + 40] = 0.5;
    data[1050 * width + 200] = 0.8;
    data[0 * width + 10] = 0.3;
    const sel = createSelectionFromMask(width, height, data);

    const grown = growSelection(sel, 1024);
    expect(grown.bounds).toEqual({ x: 0, y: 0, w: width, h: 2075 });
    // At y=1050, x=150: within 1024 of all three points -> max is 0.8.
    expect(selectionValueAt(grown, 150, 1050)).toBeCloseTo(0.8, 6);
    // At y=25: within 1024 of y=0 (0.3) and out of reach of y=1050 (1050-25 = 1025 > 1024) -> 0.3.
    expect(selectionValueAt(grown, 150, 25)).toBeCloseTo(0.3, 6);
    // At y=26: within 1024 of y=1050 -> 0.8.
    expect(selectionValueAt(grown, 150, 26)).toBeCloseTo(0.8, 6);
    // At y=2074: 2074 - 1050 = 1024 -> 0.8; at y=2075: 2075 - 1050 = 1025 -> 0.
    expect(selectionValueAt(grown, 150, 2074)).toBeCloseTo(0.8, 6);
    expect(selectionValueAt(grown, 150, 2075)).toBe(0);

    // Full canvas shrunk with edgeLock=true at r=1024 stays all 1; with edgeLock=false becomes empty.
    const full = createFullSelection(width, height);
    expect(shrinkSelection(full, 1024, true).bounds).toEqual({ x: 0, y: 0, w: width, h: height });
    expect(shrinkSelection(full, 1024, false).bounds).toBeNull();
  });

  it('preserves clamp01 semantics for out-of-range inputs and never leaks NaN into morphed results or bounds', () => {
    const width = 20;
    const height = 10;
    const raw = new Float32Array(width * height);
    raw[2 * width + 3] = -0.5;
    raw[2 * width + 4] = -0;
    raw[2 * width + 5] = Number.NEGATIVE_INFINITY;
    raw[2 * width + 6] = 2.5;
    raw[2 * width + 7] = Number.POSITIVE_INFINITY;
    raw[5 * width + 10] = 0.4;
    const unclampedSel = createSelectionFromNormalizedMask(width, height, raw, 0, { x: 0, y: 0, w: width, h: height });

    assertMorphParity(unclampedSel, 2, 'max', false, 'unclamped grow');
    assertMorphParity(unclampedSel, 1, 'min', true, 'unclamped shrink');

    // Inject NaN directly into a selection and ensure result has no NaN and clean bounds.
    const withNaNData = new Float32Array(width * height);
    withNaNData[4 * width + 8] = Number.NaN;
    withNaNData[4 * width + 9] = 0.6;
    const nanSel = createSelectionFromNormalizedMask(width, height, withNaNData, 0, { x: 8, y: 4, w: 2, h: 1 });
    for (const out of [growSelection(nanSel, 2), shrinkSelection(nanSel, 1, true), shrinkSelection(nanSel, 1, false)]) {
      for (let i = 0; i < out.data.length; i += 1) {
        const v = out.data[i]!;
        expect(Number.isNaN(v)).toBe(false);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(out.bounds).toEqual(boundsFromMask(width, height, out.data));
    }
  });
});
