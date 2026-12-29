import { describe, expect, it, afterEach, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, createAdjustmentLayer, createGroupLayer } from '@/model/Layer';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import {
  RAW_TEXTURE_SNAPSHOT_ORIGIN,
  RAW_TEXTURE_SNAPSHOT_VERSION,
  type RawTextureSnapshot,
  type RawByteTextureSnapshot,
  type RawFloatTextureSnapshot,
  type RawHalfTextureSnapshot,
} from './gl/rawTextureSnapshot';
import {
  estimateDocumentGeometryResourceByteAccounting,
  inverseDocumentGeometryOperation,
  inverseDocumentGeometryResourceWork,
  planDocumentGeometryResources,
  quantizeDocumentGeometryHalf,
  sliceDocumentGeometryResourceWork,
  transformDocumentGeometryResourceBundle,
} from './documentGeometryResources';
import {
  agentDocumentGeometryResourceBundlesEqual,
  buildAgentDocumentGeometryResourcePlan,
  normalizeAgentDocumentGeometryResourceBundle,
  transformAgentDocumentGeometryResourceBundle,
  type AgentDocumentGeometryResourceBundle,
} from './agentDocumentGeometryResources';
import {
  agentLayerResourceSnapshotByteLength,
  agentLayerResourceSnapshotsEqual,
  assertValidAgentLayerResourceSnapshot,
  flipRawTextureSnapshotHorizontally,
  flipRawTextureSnapshotVertically,
  rotateRawTextureSnapshot90Clockwise,
  rotateRawTextureSnapshot90Counterclockwise,
  rawTextureSnapshotsEqual,
  transformRawTextureSnapshot,
  transformAgentLayerResourceSnapshot,
  type AgentLayerResourceSnapshot,
} from './agentResourceSnapshot';
import { IDBFactory } from 'fake-indexeddb';
import { RESOURCE_PAGE_STRIP_BYTES, writeDocumentResourcePage } from './documentResourcePage';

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
  // A turned crop re-poses a photo layer; only the masks of groups
  // and adjustment layers are read between pixels, so a cut-out cannot pick up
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

describe('agentDocumentGeometryResources', () => {
  function source(width: number, height: number, start = 1): RawTextureSnapshot {
    return { version: RAW_TEXTURE_SNAPSHOT_VERSION, role: 'resource-color', width, height,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN, storage: 'rgba8', data: Uint8Array.from({ length: width * height * 4 }, (_, index) => start + index) };
  }

  function mask(width: number, height: number, start = 101): RawTextureSnapshot {
    return { version: RAW_TEXTURE_SNAPSHOT_VERSION, role: 'resource-mask', width, height,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN, storage: 'rgba8', data: Uint8Array.from({ length: width * height * 4 }, (_, index) => start + index) };
  }

  function fixture() {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 3, height: 2, hasMask: true });
    const raster = createRasterLayer({ id: 'raster', name: 'Raster', width: 3, height: 2, parentId: group.id, hasMask: true });
    const adjustment = createAdjustmentLayer({ id: 'adjustment', name: 'Adjustment', width: 3, height: 2, effects: [] });
    adjustment.hasMask = true;
    const document = createDocument({ id: 'doc', name: 'Geometry', width: 3, height: 2, layers: [group, raster, adjustment] });
    const plan = buildAgentDocumentGeometryResourcePlan(document);
    const entries = [
      { layerId: 'group', source: null, mask: mask(3, 2, 11) },
      { layerId: 'raster', source: source(3, 2), mask: mask(3, 2) },
      { layerId: 'adjustment', source: null, mask: mask(3, 2, 201) },
    ];
    const byteLength = entries.reduce((sum, entry) => sum + (entry.source?.data.byteLength ?? 0) + (entry.mask?.data.byteLength ?? 0), 0);
    return { plan, bundle: { entries, byteLength } satisfies AgentDocumentGeometryResourceBundle };
  }

  describe('Agent document geometry resource bundles', () => {
    it('builds stable source and mask membership including masked non-raster layers', () => {
      expect(fixture().plan).toEqual([
        { layerId: 'group', source: false, mask: true, width: 3, height: 2 },
        { layerId: 'raster', source: true, mask: true, width: 3, height: 2 },
        { layerId: 'adjustment', source: false, mask: true, width: 3, height: 2 },
      ]);
    });

    it.each(['flip-horizontal', 'flip-vertical', 'rotate-90-clockwise', 'rotate-90-counterclockwise'] as const)(
      'transforms every admitted source and mask exactly for %s',
      (operation) => {
        const { plan, bundle } = fixture();
        const after = transformAgentDocumentGeometryResourceBundle(plan, bundle, operation, 4096);
        const inverse = operation === 'rotate-90-clockwise' ? 'rotate-90-counterclockwise'
          : operation === 'rotate-90-counterclockwise' ? 'rotate-90-clockwise' : operation;
        const afterPlan = plan.map((entry) => operation.startsWith('rotate') ? { ...entry, width: entry.height, height: entry.width } : entry);
        const restored = transformAgentDocumentGeometryResourceBundle(afterPlan, after, inverse, 4096);
        expect(agentDocumentGeometryResourceBundlesEqual(plan, bundle, restored, 4096)).toBe(true);
      },
    );

    it('finds a mask the same whatever its alpha, and another one by a single value', () => {
      const { plan, bundle } = fixture();
      const changed = (channel: number) => {
        const other = fixture().bundle;
        other.entries[0]!.mask!.data[4 + channel] = 77;
        return other;
      };
      expect(agentDocumentGeometryResourceBundlesEqual(plan, bundle, changed(3), 4096)).toBe(true);
      expect(agentDocumentGeometryResourceBundlesEqual(plan, bundle, changed(0), 4096)).toBe(false);
    });

    it('rejects missing, extra, mismatched, duplicate, and over-budget bundles before transforming', () => {
      const { plan, bundle } = fixture();
      expect(() => normalizeAgentDocumentGeometryResourceBundle(plan, { ...bundle, entries: bundle.entries.slice(1) }, 4096)).toThrow();
      expect(() => normalizeAgentDocumentGeometryResourceBundle(plan, { ...bundle, entries: bundle.entries.map((entry, index) => index === 0 ? { ...entry, source: source(3, 2) } : entry) }, 4096)).toThrow();
      expect(() => normalizeAgentDocumentGeometryResourceBundle(plan, { ...bundle, entries: bundle.entries.map((entry, index) => index === 1 ? { ...entry, mask: mask(2, 3) } : entry) }, 4096)).toThrow();
      expect(() => buildAgentDocumentGeometryResourcePlan({ ...createDocument({ name: 'bad', width: 3, height: 2 }), layers: [createRasterLayer({ id: 'same', name: 'A', width: 3, height: 2 }), createRasterLayer({ id: 'same', name: 'B', width: 3, height: 2 })] })).toThrow();
      expect(() => transformAgentDocumentGeometryResourceBundle(plan, bundle, 'flip-horizontal', bundle.byteLength - 1)).toThrow();
    });
  });
});

describe('agentResourceSnapshot', () => {
  function pixels(width: number, height: number, start: number): Float32Array {
    const values = new Float32Array(width * height * 4);
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      const offset = pixel * 4;
      values[offset] = start + pixel;
      values[offset + 1] = start + pixel + 0.1;
      values[offset + 2] = start + pixel + 0.2;
      values[offset + 3] = start + pixel + 0.3;
    }
    return values;
  }

  function fixture(): AgentLayerResourceSnapshot {
    const source: RawFloatTextureSnapshot = {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-color',
      width: 2,
      height: 3,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba16f-float32',
      data: pixels(2, 3, 10),
    };
    const mask: RawByteTextureSnapshot = {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-mask',
      width: 2,
      height: 3,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba8',
      data: new Uint8Array([
        1, 2, 3, 4, 11, 12, 13, 14,
        21, 22, 23, 24, 31, 32, 33, 34,
        41, 42, 43, 44, 51, 52, 53, 54,
      ]),
    };
    return { id: 'layer', source, mask };
  }

  function firstChannels(snapshot: RawFloatTextureSnapshot | RawHalfTextureSnapshot | RawByteTextureSnapshot): number[] {
    return Array.from(snapshot.data).filter((_, index) => index % 4 === 0);
  }

  describe('agent resource snapshots', () => {
    it('compares and transforms exact single-channel selection carriers', () => {
      const selection: RawHalfTextureSnapshot = {
        version: RAW_TEXTURE_SNAPSHOT_VERSION,
        role: 'selection-mask',
        width: 2,
        height: 2,
        origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
        storage: 'r16f-half',
        data: new Uint16Array([0x0000, 0x3000, 0x3800, 0x3c00]),
      };
      expect(rawTextureSnapshotsEqual(selection, { ...selection, data: selection.data.slice() })).toBe(true);
      expect(rawTextureSnapshotsEqual(selection, { ...selection, data: new Uint16Array([0, 0x3000, 0x3800, 0x3555]) })).toBe(false);
      const flipped = transformRawTextureSnapshot(selection, 'flip-horizontal', 1024);
      expect(flipped.storage).toBe('r16f-half');
      expect(Array.from(flipped.data)).toEqual([0x3000, 0x0000, 0x3c00, 0x3800]);
      const rotated = transformRawTextureSnapshot(selection, 'rotate-90-clockwise', 1024);
      expect(Array.from(rotated.data)).toEqual([0x3000, 0x3c00, 0x0000, 0x3800]);
    });

    it('accounts for a distinct 2x3 source and mask before transformations', () => {
      const snapshot = fixture();

      expect(agentLayerResourceSnapshotByteLength(snapshot, 120)).toBe(120);
      expect(() => agentLayerResourceSnapshotByteLength(snapshot, 119)).toThrow(/byte limit/);
    });

    it('flips raw source and mask channels without color conversion', () => {
      const snapshot = fixture();
      const horizontal = transformAgentLayerResourceSnapshot(snapshot, 'flip-horizontal', 120);
      const vertical = transformAgentLayerResourceSnapshot(snapshot, 'flip-vertical', 120);

      expect(firstChannels(horizontal.source)).toEqual([11, 10, 13, 12, 15, 14]);
      expect(firstChannels(horizontal.mask!)).toEqual([11, 1, 31, 21, 51, 41]);
      expect(firstChannels(vertical.source)).toEqual([14, 15, 12, 13, 10, 11]);
      expect(firstChannels(vertical.mask!)).toEqual([41, 51, 21, 31, 1, 11]);
      expect(horizontal.source.storage).toBe('rgba16f-float32');
      expect(horizontal.mask?.storage).toBe('rgba8');
      expect(horizontal.source.data).not.toBe(snapshot.source.data);
      expect(flipRawTextureSnapshotHorizontally(snapshot.source, 120)).toEqual(horizontal.source);
      expect(flipRawTextureSnapshotVertically(snapshot.source, 120)).toEqual(vertical.source);
    });

    it('rotates 2x3 typed channel buffers in both 90 degree directions', () => {
      const snapshot = fixture();
      const clockwise = transformAgentLayerResourceSnapshot(snapshot, 'rotate-90-clockwise', 120);
      const counterclockwise = transformAgentLayerResourceSnapshot(snapshot, 'rotate-90-counterclockwise', 120);

      expect([clockwise.source.width, clockwise.source.height]).toEqual([3, 2]);
      expect(firstChannels(clockwise.source)).toEqual([11, 13, 15, 10, 12, 14]);
      expect(firstChannels(clockwise.mask!)).toEqual([11, 31, 51, 1, 21, 41]);
      expect(firstChannels(counterclockwise.source)).toEqual([14, 12, 10, 15, 13, 11]);
      expect(firstChannels(counterclockwise.mask!)).toEqual([41, 21, 1, 51, 31, 11]);
      expect(rotateRawTextureSnapshot90Clockwise(snapshot.source, 120)).toEqual(clockwise.source);
      expect(rotateRawTextureSnapshot90Counterclockwise(snapshot.source, 120)).toEqual(counterclockwise.source);
    });

    it('compares exact source and mask bytes, not only dimensions', () => {
      const left = fixture();
      const right = fixture();
      (right.mask!.data)[4] = 99;

      expect(agentLayerResourceSnapshotsEqual(left, fixture(), 120)).toBe(true);
      expect(agentLayerResourceSnapshotsEqual(left, right, 120)).toBe(false);

      const negativeZero = fixture();
      negativeZero.source.data[0] = -0;
      expect(agentLayerResourceSnapshotsEqual(negativeZero, fixture(), 120)).toBe(false);
    });

    it('rejects accessors, SharedArrayBuffer backing, and invalid source/mask shapes', () => {
      const accessed = fixture();
      let getterRead = false;
      Object.defineProperty(accessed.source, 'data', {
        configurable: true,
        get: () => {
          getterRead = true;
          return new Float32Array(24);
        },
      });
      expect(() => assertValidAgentLayerResourceSnapshot(accessed, 120)).toThrow(/accessors/);
      expect(getterRead).toBe(false);

      if (typeof SharedArrayBuffer !== 'undefined') {
        const shared = fixture();
        shared.source.data = new Float32Array(new SharedArrayBuffer(96));
        expect(() => assertValidAgentLayerResourceSnapshot(shared, 120)).toThrow(/SharedArrayBuffer/);
      }

      const mismatched = fixture();
      const validMask = mismatched.mask;
      if (!validMask || validMask.storage !== 'rgba8') throw new Error('Fixture must include an RGBA8 mask.');
      mismatched.mask = { ...validMask, width: 1, data: new Uint8Array(12) };
      expect(() => assertValidAgentLayerResourceSnapshot(mismatched, 120)).toThrow(/matching dimensions/);
    });

    it('accepts only exact ordinary record shapes and safely rejects hostile records', () => {
      const exotic = fixture();
      Object.setPrototypeOf(exotic, { inherited: true });
      expect(() => assertValidAgentLayerResourceSnapshot(exotic, 120)).toThrow(/ordinary or null prototype/);

      const hidden = fixture();
      Object.defineProperty(hidden, 'debug', { value: true, enumerable: false });
      expect(() => assertValidAgentLayerResourceSnapshot(hidden, 120)).toThrow(/exactly/);

      const symbolic = fixture();
      Object.defineProperty(symbolic.source, Symbol('hidden'), { value: true, enumerable: true });
      expect(() => assertValidAgentLayerResourceSnapshot(symbolic, 120)).toThrow(/exactly/);

      const proxied = new Proxy(fixture(), {
        getPrototypeOf: () => {
          throw new Error('trap');
        },
        get: () => {
          throw new Error('getter trap must not run');
        },
      });
      expect(() => assertValidAgentLayerResourceSnapshot(proxied, 120)).toThrow(/cannot be inspected safely/);
    });
  });
});

describe('documentResourcePage', () => {
afterEach(() => vi.unstubAllGlobals());

it('stores and restores exact History tiles with at most one bounded strip per readback', async () => {
  const idb = new IDBFactory();
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  const source = { width: 2048, height: 600, storage: 'rgba16f-float32' as const };
  let peak = 0;
  const page = await writeDocumentResourcePage(source, null, (_kind, rect) => {
    const data = new Float32Array(rect.width * rect.height * 4).fill(rect.y / 256);
    peak = Math.max(peak, data.byteLength);
    return { ...rect, data, role: 'resource-color', storage: source.storage, glY: source.height - rect.y - rect.height };
  });
  expect(peak).toBeLessThanOrEqual(RESOURCE_PAGE_STRIP_BYTES);
  expect(peak).toBeLessThan(source.width * source.height * 16);
  const [{ name }] = await idb.databases();
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = idb.open(name!); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  const sizes: number[] = await new Promise((resolve, reject) => {
    const request = database.transaction('pages').objectStore('pages').getAll();
    request.onsuccess = () => resolve((request.result as Array<{ data: ArrayBuffer }>).map(tile => tile.data.byteLength)); request.onerror = () => reject(request.error);
  });
  expect(sizes).toHaveLength(2);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(RESOURCE_PAGE_STRIP_BYTES);
  let restoredRows = 0;
  await page.restore((kind, tile) => {
    expect(kind).toBe('layer');
    expect(tile.data.byteLength).toBeLessThanOrEqual(RESOURCE_PAGE_STRIP_BYTES);
    expect(tile.data.every(value => value === tile.y / 256)).toBe(true);
    restoredRows += tile.height;
  });
  expect(restoredRows).toBe(source.height);
  await page.remove();
  await expect(page.restore(() => {})).rejects.toThrow(/unavailable/);
  database.close();
});

it('streams exact native words to a local file and publishes no page when its final write has no room', async () => {
  const files = new Map<string, Blob>();
  let noRoom = false;
  const abort = vi.fn();
  const directory = {
    getFileHandle: async (name: string) => {
      files.set(name, new Blob());
      return {
        getFile: async () => { const file = files.get(name); if (!file) throw new Error('missing'); return file; },
        createWritable: async () => {
          const chunks: Uint8Array<ArrayBuffer>[] = [];
          return {
            write: async (data: Uint8Array) => { chunks.push(new Uint8Array(data)); },
            close: async () => { if (noRoom) throw new DOMException('full', 'QuotaExceededError'); files.set(name, new Blob(chunks)); },
            abort,
          };
        },
      };
    },
    removeEntry: async (name: string) => { files.delete(name); },
  };
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });
  vi.stubGlobal('FileSystemFileHandle', class { createWritable() {} });
  const source = { width: 1024, height: 600, storage: 'rgba16f-half' as const };
  const capture: Parameters<typeof writeDocumentResourcePage>[2] = (_kind, rect) => ({
    ...rect, data: new Uint16Array(rect.width * rect.height * 4).fill(rect.y + 0x3c00), role: 'resource-color',
    storage: source.storage, glY: source.height - rect.y - rect.height,
  });
  const page = await writeDocumentResourcePage(source, null, capture);
  expect(files.size).toBe(1);
  let rows = 0;
  await page.restore((_kind, tile) => {
    expect(tile.data).toBeInstanceOf(Uint16Array);
    expect(tile.data.every(value => value === tile.y + 0x3c00)).toBe(true);
    expect(tile.data.byteLength).toBeLessThanOrEqual(RESOURCE_PAGE_STRIP_BYTES);
    rows += tile.height;
  });
  expect(rows).toBe(source.height);
  noRoom = true;
  await expect(writeDocumentResourcePage(source, null, capture)).rejects.toThrow('full');
  expect(abort).toHaveBeenCalledOnce();
  expect(files.size).toBe(1);
  await page.remove();
  expect(files.size).toBe(0);
});

const uuid = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(12)}`;
const DEAD = `o-${uuid('a')}`;
const LIVE = `o-${uuid('b')}`;
const releases: Array<() => void> = [];
afterEach(() => { for (const release of releases.splice(0)) release(); });

function holdPageLockAsAnotherWindow(owner: string): Promise<void> {
  return new Promise<void>(granted => {
    void navigator.locks.request(`gimpshop-photo-pages-session:${owner}`, { mode: 'exclusive' }, () => {
      granted();
      return new Promise<void>(release => { releases.push(release); });
    });
  });
}

async function createDatabase(factory: IDBFactory, name: string): Promise<void> {
  const request = factory.open(name, 1);
  request.onupgradeneeded = () => request.result.createObjectStore('pages');
  const db = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  db.close();
}

it.each(['room', 'full', 'no handle'] as const)('writes and reads a page from the worker, and loses nothing on a full disk or without a handle: %s', async mode => {
  vi.resetModules();
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  let streamed = 0;
  let blobs = 0;
  let open = 0;
  const put = (name: string, data: Uint8Array, at: number) => {
    const next = new Uint8Array(at + data.byteLength);
    next.set(files.get(name)!); next.set(data, at); files.set(name, next);
  };
  const handle = (name: string) => ({
    getFile: async () => { blobs += 1; return new Blob([files.get(name)!]); },
    createWritable: async () => ({ write: async (data: Uint8Array) => { streamed += 1; put(name, data, files.get(name)!.byteLength); }, close: async () => {}, abort: async () => {} }),
    createSyncAccessHandle: async () => {
      if (mode === 'no handle') throw new DOMException('none', 'NotSupportedError');
      open += 1;
      return {
        truncate: () => { files.set(name, new Uint8Array()); }, close: () => { open -= 1; },
        read: (data: Uint8Array, { at }: { at: number }) => { const part = files.get(name)!.subarray(at, at + data.byteLength); data.set(part); return part.byteLength; },
        write: (data: Uint8Array, { at }: { at: number }) => {
          if (mode === 'full' && at > 0) return 0;
          put(name, data, at);
          return data.byteLength;
        },
      };
    },
  });
  const directory = {
    getFileHandle: async (name: string) => { files.set(name, new Uint8Array()); return handle(name); },
    removeEntry: async (name: string) => { expect(open).toBe(0); files.delete(name); },
  };
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });
  const scope: { onmessage?: (event: unknown) => void; postMessage?: (message: unknown) => void } = {};
  vi.stubGlobal('self', scope);
  await import('./resourcePageFile.worker');
  vi.stubGlobal('Worker', class {
    onmessage?: (event: unknown) => void;
    terminate() {}
    postMessage(request: { buffer?: ArrayBuffer }, transfer: Transferable[]) {
      scope.postMessage = data => this.onmessage?.({ data });
      scope.onmessage!({ data: request.buffer ? { ...request, buffer: structuredClone(request.buffer, { transfer }) } : request });
    }
  });
  const { writeDocumentResourcePage: write } = await import('./documentResourcePage');
  const source = { width: 4096, height: 1100, storage: 'rgba16f-half' as const };
  const page = write(source, null, (_kind, rect) => ({
    ...rect, data: new Uint16Array(rect.width * rect.height * 4).fill(rect.y + 1), role: 'resource-color', storage: source.storage, glY: 0,
  }));
  if (mode === 'full') {
    await expect(page).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect([files.size, open]).toEqual([0, 0]);
    return;
  }
  const seen: number[] = [];
  const stored = await page;
  let removed: Promise<void> | undefined;
  await stored.restore((_kind, tile) => { seen.push(tile.height); removed ??= stored.remove(); expect(tile.data[0]).toBe(tile.y + 1); expect(tile.data.at(-1)).toBe(tile.y + 1); });
  // Asked for while it was read: the file goes once nobody holds it.
  await removed;
  expect([seen, open, streamed, blobs, files.size]).toEqual([[512, 512, 76], 0, ...(mode === 'room' ? [0, 0] : [3, 1]), 0]);
});

it('clears the open timer when the worker answers in time, and ends a late worker so today\'s file path takes over', async () => {
  vi.resetModules();
  vi.useFakeTimers();
  try {
    const { openResourcePageFile, RESOURCE_PAGE_FILE_OPEN_TIMEOUT_MS } = await import('./resourcePageFileAccess');
    let terminated = 0;
    let answerInTime = true;
    const workers: Array<{ onmessage: ((event: unknown) => void) | null; onerror: (() => void) | null; lateMessage?: ((event: unknown) => void) | null; lateError?: (() => void) | null }> = [];
    vi.stubGlobal('Worker', class {
      onmessage: ((event: unknown) => void) | null = null;
      onerror: (() => void) | null = null;
      lateMessage?: ((event: unknown) => void) | null;
      lateError?: (() => void) | null;
      constructor() { workers.push(this); }
      terminate() { terminated += 1; }
      postMessage() {
        this.lateMessage = this.onmessage;
        this.lateError = this.onerror;
        if (answerInTime) queueMicrotask(() => this.onmessage?.({ data: {} }));
      }
    });

    const inTime = await openResourcePageFile({} as FileSystemFileHandle, 'write');
    expect(inTime).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    await inTime!.close();
    expect(terminated).toBe(1);

    answerInTime = false;
    const files = new Map<string, Uint8Array<ArrayBuffer>>();
    let streamed = 0, blobs = 0, openWritables = 0;
    const directory = {
      getFileHandle: async (name: string) => {
        files.set(name, new Uint8Array());
        return {
          getFile: async () => { blobs += 1; return new Blob([files.get(name)!]); },
          createWritable: async () => {
            openWritables += 1;
            const chunks: Uint8Array<ArrayBuffer>[] = [];
            return {
              write: async (data: Uint8Array) => { streamed += 1; chunks.push(new Uint8Array(data)); },
              close: async () => {
                openWritables -= 1;
                const total = chunks.reduce((sum, part) => sum + part.byteLength, 0);
                const merged = new Uint8Array(total);
                let offset = 0;
                for (const part of chunks) { merged.set(part, offset); offset += part.byteLength; }
                files.set(name, merged);
              },
              abort: async () => { openWritables -= 1; },
            };
          },
        };
      },
      removeEntry: async (name: string) => { expect(openWritables).toBe(0); files.delete(name); },
    };
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });
    const { writeDocumentResourcePage: write } = await import('./documentResourcePage');
    const source = { width: 4, height: 2, storage: 'rgba8' as const };
    let writeSettled = false;
    const writing = write(source, null, (_kind, rect) => ({
      ...rect, data: new Uint8Array(rect.width * rect.height * 4).fill(7), role: 'resource-color', storage: 'rgba8', glY: 0,
    })).then(page => { writeSettled = true; return page; });

    await vi.advanceTimersByTimeAsync(RESOURCE_PAGE_FILE_OPEN_TIMEOUT_MS);
    expect([terminated, writeSettled, openWritables, streamed, vi.getTimerCount()]).toEqual([2, true, 0, 1, 0]);
    const lateWriteWorker = workers.at(-1)!;
    expect([lateWriteWorker.onmessage, lateWriteWorker.onerror]).toEqual([null, null]);
    expect(() => {
      lateWriteWorker.lateMessage?.({ data: {} });
      lateWriteWorker.lateMessage?.({ data: { error: new Error('late') } });
      lateWriteWorker.lateError?.();
    }).not.toThrow();

    const stored = await writing;
    let restoredRows = 0;
    let restoreSettled = false;
    const restoring = stored.restore((_kind, tile) => {
      expect(tile.data.every(value => value === 7)).toBe(true);
      restoredRows += tile.height;
    }).then(() => { restoreSettled = true; });
    // The next file does not wait for the late worker again; after a rest it is asked once more.
    await vi.advanceTimersByTimeAsync(0);
    expect([terminated, restoreSettled, restoredRows, blobs, vi.getTimerCount(), workers.length]).toEqual([2, true, 2, 1, 0, 2]);
    await restoring;
    await vi.advanceTimersByTimeAsync(60_000);
    answerInTime = true;
    expect(await openResourcePageFile({} as FileSystemFileHandle, 'read')).not.toBeNull();
    await stored.remove();
    expect([openWritables, files.size]).toEqual([0, 0]);
  } finally {
    vi.useRealTimers();
  }
});

it('sweeps only a crashed window\'s photo pages: a live window (restoring a crash) and older builds keep theirs, recovery is untouched', async () => {
  vi.resetModules();
  const realLocks = navigator.locks;
  const idb = new IDBFactory();
  const files = new Map<string, Blob>();
  const directory = {
    getFileHandle: async (name: string) => {
      files.set(name, new Blob());
      return {
        getFile: async () => files.get(name)!,
        createWritable: async () => {
          const chunks: Uint8Array<ArrayBuffer>[] = [];
          return { write: async (data: Uint8Array) => { chunks.push(new Uint8Array(data)); }, close: async () => { files.set(name, new Blob(chunks)); } };
        },
      };
    },
    removeEntry: async (name: string) => { files.delete(name); },
    keys: async function* () { yield* [...files.keys()]; },
  };
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  vi.stubGlobal('navigator', { locks: realLocks, storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });

  await holdPageLockAsAnotherWindow(LIVE);
  const legacyFile = `${uuid('c')}.bin`;
  for (const name of [`${DEAD}--${uuid('1')}.bin`, `${LIVE}--${uuid('2')}.bin`, legacyFile, 'notes.bin']) files.set(name, new Blob([new Uint8Array([1])]));
  for (const name of [`gimpshop-resource-pages-${DEAD}`, `gimpshop-resource-pages-${LIVE}`, `gimpshop-resource-pages-${uuid('d')}`, 'gimpshop-recovery']) {
    await createDatabase(idb, name);
  }

  const { writeDocumentResourcePage, documentResourcePageSweepForTests } = await import('./documentResourcePage');
  const source = { width: 4, height: 2, storage: 'rgba8' as const };
  const page = await writeDocumentResourcePage(source, null, (_kind, rect) => ({
    ...rect, data: new Uint8Array(rect.width * rect.height * 4).fill(9), role: 'resource-color', storage: 'rgba8', glY: 0,
  }));
  await expect(documentResourcePageSweepForTests()).resolves.toBe(2);

  const own = [...files.keys()].find(name => /^o-[0-9a-f-]{36}--[0-9a-f-]{36}\.bin$/.test(name) && !name.startsWith(LIVE));
  expect(own).toBeDefined();
  expect([...files.keys()].sort()).toEqual([own!, `${LIVE}--${uuid('2')}.bin`, legacyFile, 'notes.bin'].sort());
  expect((await idb.databases()).map(({ name }) => name).sort()).toEqual(
    [`gimpshop-resource-pages-${LIVE}`, `gimpshop-resource-pages-${uuid('d')}`, 'gimpshop-recovery'].sort(),
  );
  let restored = 0;
  await page.restore((_kind, tile) => { restored += tile.height; expect(tile.data.every(value => value === 9)).toBe(true); });
  expect(restored).toBe(source.height);
});

it('without a lock manager photo pages keep the older names and nothing is swept', async () => {
  vi.resetModules();
  const idb = new IDBFactory();
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  vi.stubGlobal('navigator', {});
  await createDatabase(idb, `gimpshop-resource-pages-${DEAD}`);

  const { writeDocumentResourcePage, documentResourcePageSweepForTests } = await import('./documentResourcePage');
  await writeDocumentResourcePage({ width: 1, height: 1, storage: 'rgba8' }, null, (_kind, rect) => ({
    ...rect, data: new Uint8Array(4), role: 'resource-color', storage: 'rgba8', glY: 0,
  }));
  await expect(documentResourcePageSweepForTests()).resolves.toBe(0);
  const names = (await idb.databases()).map(({ name }) => name);
  expect(names).toContain(`gimpshop-resource-pages-${DEAD}`);
  expect(names.filter(name => name !== `gimpshop-resource-pages-${DEAD}`)).toEqual([expect.stringMatching(/^gimpshop-resource-pages-[0-9a-f-]{36}$/)]);
});

// A lock manager whose grants and refusals the test controls (from the review-1 repro).
function controllableLocks() {
  const held = new Set<string>();
  const pending: Array<() => void> = [];
  let rejectNext = false;
  const locks = {
    request(name: string, options: { ifAvailable?: boolean; mode?: 'exclusive' }, callback: (lock: unknown) => unknown): Promise<unknown> {
      if (options.ifAvailable) {
        if (held.has(name)) return Promise.resolve(callback(null));
        held.add(name);
        return Promise.resolve().then(() => callback({ name })).finally(() => { held.delete(name); });
      }
      if (rejectNext) {
        rejectNext = false;
        return Promise.reject(new DOMException('Lock request refused.', 'SecurityError'));
      }
      return new Promise((resolve, reject) => {
        pending.push(() => {
          held.add(name);
          Promise.resolve().then(() => callback({ name })).then(resolve, reject).finally(() => { held.delete(name); });
        });
      });
    },
  };
  return { locks, rejectNext: () => { rejectNext = true; }, grantAll: () => { for (const grant of pending.splice(0)) grant(); } };
}

function pagesOpfs() {
  const files = new Map<string, Uint8Array>();
  const directory = {
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!options?.create && !files.has(name)) throw new Error(`Missing ${name}`);
      let pending = new Uint8Array(0);
      return {
        createWritable: async () => ({ write: async (data: Uint8Array) => { pending = new Uint8Array(data); }, close: async () => { files.set(name, pending); } }),
        getFile: async () => {
          const data = files.get(name);
          if (!data) throw new Error(`Missing ${name}`);
          return new Blob([data.slice()]);
        },
      };
    },
    removeEntry: async (name: string) => { files.delete(name); },
    keys: async function* () { yield* [...files.keys()]; },
  };
  return { files, storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } };
}

it.each(['refused', 'not yet granted'] as const)('a live window whose page lock was %s keeps its paged photo through a sibling\'s sweep', async (lockState) => {
  const lm = controllableLocks();
  if (lockState === 'refused') lm.rejectNext();
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  vi.stubGlobal('navigator', { storage: pagesOpfs().storage, locks: lm.locks });
  vi.stubGlobal('indexedDB', new IDBFactory());
  const source = { width: 4, height: 2, storage: 'rgba8' as const };
  const capture = (fill: number): Parameters<typeof writeDocumentResourcePage>[2] => (_kind, rect) => ({
    ...rect, data: new Uint8Array(rect.width * rect.height * 4).fill(fill), role: 'resource-color', storage: 'rgba8', glY: 0,
  });

  vi.resetModules();
  const windowA = await import('./documentResourcePage');
  const pageA = await windowA.writeDocumentResourcePage(source, null, capture(5));
  vi.resetModules();
  const windowB = await import('./documentResourcePage');
  const writeB = windowB.writeDocumentResourcePage(source, null, capture(6));
  if (lockState === 'refused') lm.grantAll();
  await writeB;
  await windowB.documentResourcePageSweepForTests();
  lm.grantAll();

  let rows = 0;
  await pageA.restore((_kind, tile) => { rows += tile.height; });
  expect(rows).toBe(source.height);
});
});
