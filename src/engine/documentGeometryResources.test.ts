import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION, type RawTextureSnapshot } from './gl/rawTextureSnapshot';
import {
  estimateDocumentGeometryResourceByteAccounting,
  inverseDocumentGeometryOperation,
  inverseDocumentGeometryResourceWork,
  planDocumentGeometryResources,
  quantizeDocumentGeometryHalf,
  sliceDocumentGeometryResourceWork,
  transformDocumentGeometryResourceBundle,
} from './documentGeometryResources';

function snapshot(width: number, height: number, values: readonly number[], storage: 'rgba16f-float32' | 'rgba8' = 'rgba16f-float32', role: 'resource-color' | 'resource-mask' = 'resource-color'): RawTextureSnapshot {
  return storage === 'rgba16f-float32'
    ? { version: RAW_TEXTURE_SNAPSHOT_VERSION, role, width, height, origin: RAW_TEXTURE_SNAPSHOT_ORIGIN, storage, data: new Float32Array(values) }
    : { version: RAW_TEXTURE_SNAPSHOT_VERSION, role, width, height, origin: RAW_TEXTURE_SNAPSHOT_ORIGIN, storage, data: new Uint8Array(values) };
}

function geometry(operation: Parameters<typeof planDocumentGeometry>[1]) {
  const layer = createRasterLayer({ id: 'raster', name: 'Raster', width: 2, height: 2 });
  const document = createDocument({ id: 'doc', name: 'Geometry', width: 2, height: 2, layers: [layer] });
  const plan = planDocumentGeometry(document, operation);
  if (plan.kind !== 'planned') throw new Error('Expected geometry plan.');
  return plan;
}

function bundle(work: ReturnType<typeof planDocumentGeometryResources>, source: RawTextureSnapshot) {
  return { entries: [{ layerId: 'raster', source, mask: null }], byteLength: source.data.byteLength };
}

describe('manual document geometry resources', () => {
  it('maps only physical resource changes and transforms exact flips before a renderer write', () => {
    const work = planDocumentGeometryResources(geometry({ kind: 'flip-horizontal' }));
    const before = bundle(work, snapshot(2, 2, [1, 0, 0, 1, 2, 0, 0, 1, 3, 0, 0, 1, 4, 0, 0, 1]));
    const after = transformDocumentGeometryResourceBundle(work, before, 4096);
    expect(work.beforePlan).toEqual([{ layerId: 'raster', source: true, mask: false, width: 2, height: 2 }]);
    expect(Array.from(after.entries[0]!.source!.data)).toEqual([2, 0, 0, 1, 1, 0, 0, 1, 4, 0, 0, 1, 3, 0, 0, 1]);
  });

  it('uses top-left crop translation over lower-left snapshots', () => {
    const plan = geometry({ kind: 'crop', x: 0, y: 0, width: 2, height: 1 });
    const masked = { ...plan, resourceEntries: [{ layerId: 'raster', operation: 'crop' as const, source: null, mask: { from: { w: 2, h: 2 }, to: { w: 2, h: 1 }, documentGrid: true } }] };
    const work = planDocumentGeometryResources(masked);
    const mask = snapshot(2, 2, [1, 0, 0, 1, 2, 0, 0, 1, 3, 0, 0, 1, 4, 0, 0, 1], 'rgba8', 'resource-mask');
    const before = { entries: [{ layerId: 'raster', source: null, mask }], byteLength: mask.data.byteLength };
    const after = transformDocumentGeometryResourceBundle(work, before, 4096);
    expect(Array.from(after.entries[0]!.mask!.data)).toEqual([3, 0, 0, 1, 4, 0, 0, 1]);
  });

  it('leaves the new space of a crop past the edges empty in a document mask', () => {
    const plan = geometry({ kind: 'crop', x: -1, y: 0, width: 3, height: 3, pastEdges: true });
    const masked = { ...plan, resourceEntries: [{ layerId: 'raster', operation: 'crop' as const, source: null, mask: { from: { w: 2, h: 2 }, to: { w: 3, h: 3 }, documentGrid: true } }] };
    const mask = snapshot(2, 2, [1, 0, 0, 1, 2, 0, 0, 1, 3, 0, 0, 1, 4, 0, 0, 1], 'rgba8', 'resource-mask');
    const after = transformDocumentGeometryResourceBundle(planDocumentGeometryResources(masked), { entries: [{ layerId: 'raster', source: null, mask }], byteLength: mask.data.byteLength }, 4096);
    const red = Array.from(after.entries[0]!.mask!.data).filter((_, index) => index % 4 === 0);
    // Rows run from the bottom: one new row below, one new column on the left.
    expect(red).toEqual([0, 0, 0, 0, 1, 2, 0, 3, 4]);
  });

  it('scales the document-mask crop without sampling pixels beyond the crop edges', () => {
    const plan = geometry({ kind: 'crop', x: 1, y: 0, width: 1, height: 1, outputSquarePixels: 3 });
    const masked = { ...plan, resourceEntries: [{ layerId: 'raster', operation: 'crop' as const, source: null, mask: { from: { w: 2, h: 2 }, to: { w: 3, h: 3 }, documentGrid: true } }] };
    const work = planDocumentGeometryResources(masked);
    const mask = snapshot(2, 2, [1, 0, 0, 1, 2, 0, 0, 1, 3, 0, 0, 1, 4, 0, 0, 1], 'rgba8', 'resource-mask');
    const after = transformDocumentGeometryResourceBundle(work, { entries: [{ layerId: 'raster', source: null, mask }], byteLength: mask.data.byteLength }, 4096);
    expect(Array.from(after.entries[0]!.mask!.data)).toEqual(Array.from({ length: 9 }, () => [4, 0, 0, 1]).flat());
  });

  it('quantizes bilinear float candidates to the RGBA16F upload/readback precision', () => {
    const work = planDocumentGeometryResources(geometry({ kind: 'scale-image', width: 3, height: 3 }));
    const before = bundle(work, snapshot(2, 2, [0, 0, 0, 1, 1, 0, 0, 1, .5, 0, 0, 1, .25, 0, 0, 1]));
    const after = transformDocumentGeometryResourceBundle(work, before, 4096);
    expect(after.entries[0]!.source!.data[16]).toBe(.4375);
    expect(after.entries[0]!.source!.data[3]).toBe(1);
  });

  it('averages every pixel it shrinks and takes no colour from the clear side of a cut-out', () => {
    const work = { ...planDocumentGeometryResources(geometry({ kind: 'flip-horizontal' })), operation: { kind: 'scale-image' as const, width: 2, height: 1 } };
    const shrink = (row: readonly (readonly number[])[], storage: 'rgba16f-float32' | 'rgba8' = 'rgba16f-float32') => {
      const shaped = { ...work, beforePlan: [{ ...work.beforePlan[0]!, width: row.length, height: 1 }], afterPlan: [{ ...work.afterPlan[0]!, width: 2, height: 1 }] };
      return Array.from(transformDocumentGeometryResourceBundle(shaped, bundle(shaped, snapshot(row.length, 1, row.flat(), storage)), 4096).entries[0]!.source!.data);
    };
    const red = [1, 0, 0, 1], hiddenGreen = [0, 1, 0, 0];
    // One bright line in eight: reading only the two pixels beside each centre misses it.
    const line = shrink([[1, 1, 1, 1], ...Array.from({ length: 7 }, () => [0, 0, 0, 1])]);
    expect(line[0]).toBeGreaterThan(.1);
    const edge = shrink([red, red, red, red, red, hiddenGreen, hiddenGreen, hiddenGreen]);
    expect(edge.slice(4, 7)).toEqual([1, 0, 0]);
    expect(edge[7]).toBeGreaterThan(0);
    expect(edge[7]).toBeLessThan(1);
    // Nothing shows here, so the colour beneath it is kept for tools that bring it back.
    expect(shrink([hiddenGreen, hiddenGreen, hiddenGreen, hiddenGreen])).toEqual([0, 1, 0, 0, 0, 1, 0, 0]);
    expect(shrink([[200, 10, 0, 255], [200, 10, 0, 255], [0, 255, 0, 0], [0, 255, 0, 0]], 'rgba8').slice(0, 3)).toEqual([200, 10, 0]);
  });

  it('rounds float32 values to binary16 with IEEE nearest-even boundaries', () => {
    expect(quantizeDocumentGeometryHalf(1 + 2 ** -11)).toBe(1);
    expect(quantizeDocumentGeometryHalf(1 + 3 * 2 ** -11)).toBe(1 + 2 ** -9);
    expect(quantizeDocumentGeometryHalf(-(1 + 2 ** -11))).toBe(-1);
    expect(Object.is(quantizeDocumentGeometryHalf(-(2 ** -25)), -0)).toBe(true);
    expect(quantizeDocumentGeometryHalf(.75 * 2 ** -24)).toBe(2 ** -24);
    expect(quantizeDocumentGeometryHalf(65504)).toBe(65504);
    expect(quantizeDocumentGeometryHalf(65519)).toBe(65504);
    expect(quantizeDocumentGeometryHalf(65520)).toBe(Infinity);
  });

  it('estimates before allocation and distinguishes session increment from full affected resources', () => {
    const work = planDocumentGeometryResources(geometry({ kind: 'flip-horizontal' }));
    expect(estimateDocumentGeometryResourceByteAccounting(work, 'float16', 4096)).toEqual({
      retainedCpuBytes: 128, incrementalPeakBytes: 224, predecessorGpuBytes: 32, stagedGpuBytes: 32, verificationReadbackBytes: 64, affectedResourcePeakBytes: 256,
    });
    expect(() => estimateDocumentGeometryResourceByteAccounting(work, 'float16', 32)).toThrow('exceeds its byte limit');
  });

  it('uses the largest staged component readback rather than a whole bundle verification buffer', () => {
    const work = {
      beforePlan: [
        { layerId: 'small', source: true, mask: false, width: 1, height: 1 },
        { layerId: 'large', source: true, mask: false, width: 3, height: 2 },
      ],
      afterPlan: [
        { layerId: 'small', source: true, mask: false, width: 1, height: 1 },
        { layerId: 'large', source: true, mask: false, width: 3, height: 2 },
      ],
      operation: { kind: 'flip-horizontal' as const },
    };
    expect(estimateDocumentGeometryResourceByteAccounting(work, 'float16', 4096)).toEqual({
      retainedCpuBytes: 224, incrementalPeakBytes: 376, predecessorGpuBytes: 56, stagedGpuBytes: 56, verificationReadbackBytes: 96, affectedResourcePeakBytes: 432,
    });
  });

  it('rejects unsupported mixed source and mask shapes before capture mapping', () => {
    const plan = geometry({ kind: 'resize-canvas', width: 3, height: 2, anchor: 'top-left' });
    const altered = { ...plan, resourceEntries: [{ layerId: 'raster', operation: 'resize-canvas' as const, source: { from: { w: 2, h: 2 }, to: { w: 3, h: 2 } }, mask: { from: { w: 2, h: 2 }, to: { w: 2, h: 2 }, documentGrid: true } }] };
    expect(() => planDocumentGeometryResources(altered)).toThrow('share one texture shape');
  });
});

it('rotates native pixels 180 degrees without exchanging width and height', () => {
  const document = createDocument({ name: 'Rectangle', width: 3, height: 2, layers: [createRasterLayer({ id: 'raster', name: 'Raster', width: 3, height: 2 })] });
  const plan = planDocumentGeometry(document, { kind: 'rotate-180' });
  if (plan.kind !== 'planned') throw new Error('Expected plan.');
  const work = planDocumentGeometryResources(plan);
  const raw = snapshot(3, 2, Array.from({ length: 24 }, (_, index) => index / 32));
  const after = transformDocumentGeometryResourceBundle(work, bundle(work, raw), 4096);
  expect(after.entries[0]!.source).toMatchObject({ width: 3, height: 2 });
  expect(Array.from(after.entries[0]!.source!.data)).toEqual([20, 21, 22, 23, 16, 17, 18, 19, 12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3].map(value => value / 32));
});

describe('invertible document geometry resource round-trips', () => {
  it('marks only lossless pixel permutations invertible and slices layer ranges cleanly', () => {
    expect(inverseDocumentGeometryOperation({ kind: 'flip-horizontal' })).toEqual({ kind: 'flip-horizontal' });
    expect(inverseDocumentGeometryOperation({ kind: 'flip-vertical' })).toEqual({ kind: 'flip-vertical' });
    expect(inverseDocumentGeometryOperation({ kind: 'rotate-90-cw' })).toEqual({ kind: 'rotate-90-ccw' });
    expect(inverseDocumentGeometryOperation({ kind: 'rotate-90-ccw' })).toEqual({ kind: 'rotate-90-cw' });
    expect(inverseDocumentGeometryOperation({ kind: 'rotate-180' })).toEqual({ kind: 'rotate-180' });
    expect(inverseDocumentGeometryOperation({ kind: 'scale-image', width: 8, height: 8 })).toBeNull();
    expect(inverseDocumentGeometryOperation({ kind: 'crop', x: 0, y: 0, width: 4, height: 4 })).toBeNull();
    expect(inverseDocumentGeometryOperation({ kind: 'resize-canvas', width: 8, height: 8, anchor: 'center' })).toBeNull();

    const doc = createDocument({
      name: 'Multi',
      width: 9,
      height: 5,
      layers: [
        createRasterLayer({ id: 'a', name: 'A', width: 9, height: 5 }),
        createRasterLayer({ id: 'b', name: 'B', width: 7, height: 3 }),
      ],
    });
    const plan = planDocumentGeometry(doc, { kind: 'rotate-90-cw' });
    if (plan.kind !== 'planned') throw new Error('Expected plan.');
    const forward = planDocumentGeometryResources(plan);
    const inverse = inverseDocumentGeometryResourceWork(forward);
    expect(inverse).toEqual({
      beforePlan: forward.afterPlan,
      afterPlan: forward.beforePlan,
      operation: { kind: 'rotate-90-ccw' },
    });
    expect(sliceDocumentGeometryResourceWork(inverse!, 0, 1)).toEqual({
      beforePlan: [forward.afterPlan[0]!],
      afterPlan: [forward.beforePlan[0]!],
      operation: { kind: 'rotate-90-ccw' },
    });
  });

  it.each([
    [1, 1],
    [3, 5],
    [5, 3],
    [7, 1],
    [1, 9],
    [13, 7],
  ])('restores half-float HDR, signed zero, subnormals, hidden RGB, and masks bit-for-bit on %ix%i layers', (width, height) => {
    const special = [0, -0, 2 ** -24, 65504, -0.5, 4.25, 0.375, 1];
    const pixels = width * height;
    const colorValues: number[] = [];
    const maskValues: number[] = [];
    for (let index = 0; index < pixels; index += 1) {
      const hiddenAlpha = index % 3 === 0;
      colorValues.push(
        special[(index * 3) % special.length]!,
        special[(index * 3 + 1) % special.length]!,
        special[(index * 3 + 2) % special.length]!,
        hiddenAlpha ? 0 : 0.625,
      );
      maskValues.push((index * 37) & 0xff, (index * 73) & 0xff, (index * 109) & 0xff, 255);
    }
    const layer = createRasterLayer({ id: 'odd', name: 'Odd', width, height });
    layer.hasMask = true;
    const doc = createDocument({ name: 'OddDoc', width: width + 4, height: height + 2, layers: [layer] });
    const source = snapshot(width, height, colorValues, 'rgba16f-float32', 'resource-color');
    const mask = snapshot(width, height, maskValues, 'rgba8', 'resource-mask');
    const beforeBundle = {
      entries: [{ layerId: 'odd', source, mask }],
      byteLength: source.data.byteLength + mask.data.byteLength,
    };

    for (const kind of ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw', 'rotate-180'] as const) {
      const plan = planDocumentGeometry(doc, { kind });
      if (plan.kind !== 'planned') throw new Error(`Expected plan for ${kind}.`);
      const forward = planDocumentGeometryResources(plan);
      const inverse = inverseDocumentGeometryResourceWork(forward);
      if (!inverse) throw new Error(`Expected inverse work for ${kind}.`);
      const limit = 1024 * 1024;
      const transformed = transformDocumentGeometryResourceBundle(forward, beforeBundle, limit);
      const restored = transformDocumentGeometryResourceBundle(inverse, transformed, limit);
      const restoredSource = restored.entries[0]!.source!;
      const restoredMask = restored.entries[0]!.mask!;
      expect(restoredSource.width).toBe(width);
      expect(restoredSource.height).toBe(height);
      expect(restoredSource.data.length).toBe(source.data.length);
      for (let i = 0; i < source.data.length; i += 1) {
        expect(Object.is(restoredSource.data[i], source.data[i])).toBe(true);
      }
      expect(Array.from(restoredMask.data)).toEqual(Array.from(mask.data));
    }
  });
});

describe('straighten and between-pixel crops leave photo pixels alone', () => {
  // A turned crop re-poses a photo layer; only masks and the blank colour carrier of
  // a group or adjustment layer are read between pixels, so a cut-out cannot pick up
  // a dark or hidden-colour edge here. Resampling a photo layer here would need alpha weighting first.
  const document = (hasMask: boolean) => createDocument({ id: 'doc', name: 'Geometry', width: 8, height: 8, layers: [
    { ...createRasterLayer({ id: 'cut', name: 'Cut-out', width: 8, height: 8 }), hasMask },
  ] });

  it.each([false, true])('plans no pixel work for a photo layer under a straightened crop (mask %s)', hasMask => {
    const plan = planDocumentGeometry(document(hasMask), { kind: 'crop', x: 1, y: 1, width: 6, height: 6, angle: 0.2 });
    if (plan.kind !== 'planned') throw new Error('Expected geometry plan.');
    expect(plan.after.layers[0]!.rotation).toBeCloseTo(0.2);
    expect(planDocumentGeometryResources(plan).beforePlan).toEqual([]);
  });

  it('refuses a crop that starts between pixels', () => {
    expect(planDocumentGeometry(document(false), { kind: 'crop', x: 0.5, y: 0, width: 6, height: 6 })).toEqual({ kind: 'refused', reason: 'invalid-operation' });
  });
});
