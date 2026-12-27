import { describe, expect, it } from 'vitest';

import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';

import {
  isSelectionMaskFinite,
  materializeSelectionGeometry,
  planSelectionGeometry,
  type SelectionGeometryOperation,
} from './selectionGeometry';

function selection(width: number, height: number, values: readonly number[]): Selection {
  return createSelectionFromNormalizedMask(width, height, new Float32Array(values), 2);
}

function transformed(source: Selection | null, operation: SelectionGeometryOperation): Selection | null {
  const plan = planSelectionGeometry(source, operation);
  return plan ? materializeSelectionGeometry(plan) : source;
}

describe('selection geometry planning', () => {
  it('plans metadata and output bytes without making a destination allocation', () => {
    const source = selection(3, 2, [0, .2, .4, .6, .8, 1]);
    const plan = planSelectionGeometry(source, { kind: 'resize', width: 5, height: 4, offset: { x: 1, y: 1 } });

    expect(plan).toMatchObject({ source, width: 5, height: 4, outputBytes: 5 * 4 * Float32Array.BYTES_PER_ELEMENT });
    expect(plan?.source.data).toBe(source.data);
  });

  it('detaches and freezes nested translation operations before materialization', () => {
    const source = selection(3, 2, [0, .2, .4, .6, .8, 1]);
    const operation = { kind: 'crop' as const, width: 2, height: 2, offset: { x: -1, y: 0 } };
    const plan = planSelectionGeometry(source, operation);
    if (!plan) throw new Error('Expected selection plan.');
    operation.offset.x = 1;
    expect(plan.operation).toEqual({ kind: 'crop', width: 2, height: 2, offset: { x: -1, y: 0 } });
    expect(Object.isFrozen(plan.operation)).toBe(true);
    if ('offset' in plan.operation) expect(Object.isFrozen(plan.operation.offset)).toBe(true);
    expect(materializeSelectionGeometry(plan).data).toEqual(new Float32Array([.2, .4, .8, 1]));
  });

  it('retains null and true identity selections by reference', () => {
    const source = selection(2, 3, [0, 1, .25, .75, .5, 0]);
    expect(planSelectionGeometry(null, { kind: 'rotate-90-cw' })).toBeNull();
    expect(transformed(source, { kind: 'resize', width: 2, height: 3, offset: { x: 0, y: 0 } })).toBe(source);
    expect(transformed(source, { kind: 'scale', width: 2, height: 3 })).toBe(source);
    expect(transformed(selection(1, 3, [0, .5, 1]), { kind: 'flip-horizontal' })?.data).toEqual(new Float32Array([0, .5, 1]));
  });

  it('validates selection shape, normalized values, operation dimensions, and offsets before allocation', () => {
    const source = selection(2, 2, [0, 0, 0, 1]);
    expect(() => planSelectionGeometry({ ...source, data: new Float32Array(3) }, { kind: 'flip-horizontal' })).toThrow('size does not match');
    expect(() => planSelectionGeometry({ ...source, data: new Float32Array([0, 0, 0, Number.NaN]) }, { kind: 'flip-horizontal' })).toThrow('finite');
    expect(() => planSelectionGeometry(source, { kind: 'crop', width: 0, height: 2, offset: { x: 0, y: 0 } })).toThrow('positive safe integers');
    expect(() => planSelectionGeometry(source, { kind: 'resize', width: 2, height: 2, offset: { x: .5, y: 0 } })).toThrow('offsets');
    expect(() => planSelectionGeometry(source, { kind: 'scale', width: 2, height: 2, sampling: 'cubic' as never })).toThrow('bilinear or nearest');
  });
});

describe('selection geometry materialization', () => {
  it('uses zero-outside translation for anchored expansion and positive or negative crops', () => {
    const source = selection(3, 2, [0, .25, .5, .75, 1, .125]);
    expect(Array.from(transformed(source, { kind: 'resize', width: 5, height: 3, offset: { x: 1, y: 1 } })!.data)).toEqual([
      0, 0, 0, 0, 0,
      0, 0, .25, .5, 0,
      0, .75, 1, .125, 0,
    ]);
    expect(Array.from(transformed(source, { kind: 'crop', width: 2, height: 2, offset: { x: -1, y: 0 } })!.data)).toEqual([.25, .5, 1, .125]);
    expect(Array.from(transformed(source, { kind: 'crop', width: 3, height: 2, offset: { x: 1, y: -1 } })!.data)).toEqual([0, .75, 1, 0, 0, 0]);
  });

  it('translates every overlap, including none, exactly as a per-pixel lookup with zero outside', () => {
    const source = selection(5, 4, Array.from({ length: 20 }, (_, index) => (index + 1) / 20));
    for (const [width, height] of [[5, 4], [3, 7], [9, 2], [1, 1]] as const) {
      for (let offsetY = -6; offsetY <= 8; offsetY += 1) {
        for (let offsetX = -7; offsetX <= 10; offsetX += 1) {
          if (width === 5 && height === 4 && offsetX === 0 && offsetY === 0) continue;
          const expected = new Float32Array(width * height);
          for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
              const sx = x - offsetX, sy = y - offsetY;
              if (sx >= 0 && sx < 5 && sy >= 0 && sy < 4) expected[y * width + x] = source.data[sy * 5 + sx]!;
            }
          }
          const result = transformed(source, { kind: 'resize', width, height, offset: { x: offsetX, y: offsetY } });
          expect(result?.data, `${width}x${height} @ ${offsetX},${offsetY}`).toEqual(expected);
        }
      }
    }
  });

  it('uses exact Float32 permutations for flips and nonsquare rotations', () => {
    const source = selection(3, 2, [0, .2, .4, .6, .8, 1]);
    expect(transformed(source, { kind: 'flip-horizontal' })!.data).toEqual(new Float32Array([.4, .2, 0, 1, .8, .6]));
    expect(transformed(source, { kind: 'flip-vertical' })!.data).toEqual(new Float32Array([.6, .8, 1, 0, .2, .4]));
    const clockwise = transformed(source, { kind: 'rotate-90-cw' })!;
    const counterclockwise = transformed(source, { kind: 'rotate-90-ccw' })!;
    expect([clockwise.width, clockwise.height]).toEqual([2, 3]);
    expect(clockwise.data).toEqual(new Float32Array([.6, 0, .8, .2, 1, .4]));
    expect([counterclockwise.width, counterclockwise.height]).toEqual([2, 3]);
    expect(counterclockwise.data).toEqual(new Float32Array([.4, 1, .2, .8, 0, .6]));
  });

  it('uses pixel-center bilinear scaling with edge replication and offers exact nearest sampling', () => {
    const source = selection(2, 2, [0, 1, .5, .25]);
    const bilinear = transformed(source, { kind: 'scale', width: 3, height: 3 })!;
    expect(Array.from(bilinear.data)).toEqual([
      0, .5, 1,
      .25, .4375, .625,
      .5, .375, .25,
    ]);
    expect(Array.from(transformed(source, { kind: 'scale', width: 3, height: 3, sampling: 'nearest' })!.data)).toEqual([
      0, 1, 1,
      .5, .25, .25,
      .5, .25, .25,
    ]);
  });

  it('copies only the Float32Array view and recomputes empty or full bounds with a new selection id', () => {
    const backing = new ArrayBuffer(64);
    const view = new Float32Array(backing, 16, 4);
    view.set([0, 1, .5, 0]);
    const source = { ...selection(2, 2, [0, 0, 0, 0]), data: view, bounds: { x: 1, y: 0, w: 1, h: 2 } };
    const result = transformed(source, { kind: 'flip-horizontal' })!;
    expect(Array.from(result.data)).toEqual([1, 0, 0, .5]);
    expect(result.data.buffer).not.toBe(backing);
    expect(result.id).not.toBe(source.id);
    expect(result.bounds).toEqual({ x: 0, y: 0, w: 2, h: 2 });
    expect(transformed(selection(2, 2, [0, 0, 0, 0]), { kind: 'rotate-90-cw' })?.bounds).toBeNull();
    expect(transformed(selection(2, 2, [1, 1, 1, 1]), { kind: 'rotate-90-ccw' })?.bounds).toEqual({ x: 0, y: 0, w: 2, h: 2 });
  });
});

it('rotates crop coverage around the source centre and rejects nonfinite angles', () => {
  const source = selection(3, 3, [1, 0, 0, 0, 0, 0, 0, 0, 0]);
  const plan = planSelectionGeometry(source, { kind: 'crop', width: 3, height: 3, offset: { x: 0, y: 0 }, angle: Math.PI / 2 });
  expect(plan).not.toBeNull();
  const result = materializeSelectionGeometry(plan!);
  expect(Array.from(result.data).map(value => Math.round(value))).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0]);
  expect(() => planSelectionGeometry(source, { kind: 'crop', width: 3, height: 3, offset: { x: 0, y: 0 }, angle: NaN })).toThrow();
});

it('scales the selection in the coordinates of the cropped frame', () => {
  const source = selection(4, 2, [0, 0, 1, 1, 0, 0, 1, 1]);
  const result = transformed(source, { kind: 'crop', width: 4, height: 4, offset: { x: -1, y: 0 }, scale: 2 });
  expect(result).toMatchObject({ width: 4, height: 4 });
  expect(result?.data.slice(4, 8)).toEqual(new Float32Array([0, .25, .75, 1]));
  expect(source.data).toEqual(new Float32Array([0, 0, 1, 1, 0, 0, 1, 1]));
});

it('rotates fractional selection coverage 180 degrees exactly on a rectangular mask', () => {
  const source = selection(3, 2, [0, .25, .5, .75, 1, .125]);
  const result = transformed(source, { kind: 'rotate-180' });
  expect(result).toMatchObject({ width: 3, height: 2 });
  expect(result?.data).toEqual(new Float32Array([.125, 1, .75, .5, .25, 0]));
});

function referencePermutation(source: Selection, kind: 'flip-horizontal' | 'flip-vertical' | 'rotate-90-cw' | 'rotate-90-ccw' | 'rotate-180'): Selection {
  const quarter = kind === 'rotate-90-cw' || kind === 'rotate-90-ccw';
  const width = quarter ? source.height : source.width;
  const height = quarter ? source.width : source.height;
  const output = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const outputRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const sourceIndex = kind === 'rotate-180'
        ? (source.height - 1 - y) * source.width + source.width - 1 - x
        : kind === 'flip-horizontal'
          ? y * source.width + (source.width - 1 - x)
          : kind === 'flip-vertical'
            ? (source.height - 1 - y) * source.width + x
            : kind === 'rotate-90-cw'
              ? (source.height - 1 - x) * source.width + y
              : x * source.width + (source.width - 1 - y);
      output[outputRow + x] = source.data[sourceIndex] ?? 0;
    }
  }
  return createSelectionFromNormalizedMask(width, height, output, source.feather);
}

it('matches the per-pixel permutation yardstick across odd, tiled, and 6 MP masks', () => {
  const kinds = ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw', 'rotate-180'] as const;
  const sizes = [[1, 1], [1, 9], [65, 64], [200, 131], [3000, 2000]] as const;
  let state = 0x12345678;
  const nextRand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
  for (const [width, height] of sizes) {
    const data = new Float32Array(width * height);
    for (let i = 0; i < data.length; i += 1) {
      const r = nextRand();
      data[i] = r < 0.35 ? 0 : r;
    }
    const source = createSelectionFromNormalizedMask(width, height, data, 0);
    for (const kind of kinds) {
      const actual = transformed(source, { kind })!;
      const expected = referencePermutation(source, kind);
      expect([actual.width, actual.height], `${kind} ${width}x${height}`).toEqual([expected.width, expected.height]);
      expect(actual.bounds, `${kind} ${width}x${height}`).toEqual(expected.bounds);
      let mismatch = -1;
      for (let i = 0; i < expected.data.length; i += 1) {
        if (actual.data[i] !== expected.data[i]) {
          mismatch = i;
          break;
        }
      }
      expect(mismatch, `${kind} ${width}x${height}`).toBe(-1);
    }
  }
});

it('preserves finite vs normalized checks for NaN, Infinity, -0.1, and 2', () => {
  const base = selection(2, 2, [0, 0.25, 0.5, 1]);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const data = new Float32Array([0, bad, 0.5, 1]);
    expect(isSelectionMaskFinite(data)).toBe(false);
    expect(() => planSelectionGeometry({ ...base, data }, { kind: 'flip-horizontal' }))
      .toThrow('Selection mask values must be finite numbers from 0 to 1.');
  }
  for (const outOfRange of [-0.1, 2]) {
    const data = new Float32Array([0, outOfRange, 0.5, 1]);
    expect(isSelectionMaskFinite(data)).toBe(true);
    expect(() => planSelectionGeometry({ ...base, data }, { kind: 'flip-horizontal' }))
      .toThrow('Selection mask values must be finite numbers from 0 to 1.');
  }
  const mixed = new Float32Array([2, Number.NaN, 0.5, 1]);
  expect(isSelectionMaskFinite(mixed)).toBe(false);
  expect(() => planSelectionGeometry({ ...base, data: mixed }, { kind: 'flip-horizontal' }))
    .toThrow('Selection mask values must be finite numbers from 0 to 1.');
});

it('rejects a selection plan whose dimensions do not match its operation', () => {
  const source = selection(3, 2, [0, 0.2, 0.4, 0.6, 0.8, 1]);
  expect(() => materializeSelectionGeometry({
    source,
    operation: { kind: 'rotate-90-cw' },
    width: 3,
    height: 2,
    outputBytes: 3 * 2 * Float32Array.BYTES_PER_ELEMENT,
  })).toThrow('dimensions do not match');
});
