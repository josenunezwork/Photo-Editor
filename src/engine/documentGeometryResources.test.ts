import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION, type RawTextureSnapshot } from './gl/rawTextureSnapshot';
import {
  documentGeometryResourceByteAccounting,
  estimateDocumentGeometryResourceByteAccounting,
  planDocumentGeometryResources,
  quantizeDocumentGeometryHalf,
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

  it('uses top-left crop translation over lower-left snapshots and includes before, candidate, and staged bytes', () => {
    const plan = geometry({ kind: 'crop', x: 0, y: 0, width: 2, height: 1 });
    const masked = { ...plan, resourceEntries: [{ layerId: 'raster', operation: 'crop' as const, source: null, mask: { from: { w: 2, h: 2 }, to: { w: 2, h: 1 }, documentGrid: true } }] };
    const work = planDocumentGeometryResources(masked);
    const mask = snapshot(2, 2, [1, 0, 0, 1, 2, 0, 0, 1, 3, 0, 0, 1, 4, 0, 0, 1], 'rgba8', 'resource-mask');
    const before = { entries: [{ layerId: 'raster', source: null, mask }], byteLength: mask.data.byteLength };
    const after = transformDocumentGeometryResourceBundle(work, before, 4096);
    expect(Array.from(after.entries[0]!.mask!.data)).toEqual([3, 0, 0, 1, 4, 0, 0, 1]);
    expect(documentGeometryResourceByteAccounting(work, before, after, 4096)).toEqual({ retainedCpuBytes: 24, candidatePeakBytes: 16, predecessorGpuBytes: 16, stagedGpuBytes: 8, totalPeakBytes: 48 });
  });

  it('quantizes bilinear float candidates to the RGBA16F upload/readback precision', () => {
    const work = planDocumentGeometryResources(geometry({ kind: 'scale-image', width: 3, height: 3 }));
    const before = bundle(work, snapshot(2, 2, [0, 0, 0, 1, 1, 0, 0, 1, .5, 0, 0, 1, .25, 0, 0, 1]));
    const after = transformDocumentGeometryResourceBundle(work, before, 4096);
    expect(after.entries[0]!.source!.data[16]).toBe(.4375);
    expect(after.entries[0]!.source!.data[3]).toBe(1);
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

  it('estimates before allocation and distinguishes full working set from incremental candidate cost', () => {
    const work = planDocumentGeometryResources(geometry({ kind: 'flip-horizontal' }));
    expect(estimateDocumentGeometryResourceByteAccounting(work, 'float16', 4096)).toEqual({
      retainedCpuBytes: 128, candidatePeakBytes: 96, predecessorGpuBytes: 32, stagedGpuBytes: 32, totalPeakBytes: 192,
    });
    expect(() => estimateDocumentGeometryResourceByteAccounting(work, 'float16', 32)).toThrow('exceeds its byte limit');
  });

  it('zeroes an entry source when its later mask transform faults', () => {
    const work = {
      beforePlan: [{ layerId: 'raster', source: true, mask: true, width: 2, height: 2 }],
      afterPlan: [{ layerId: 'raster', source: true, mask: true, width: 2, height: 2 }],
      operation: { kind: 'flip-horizontal' as const },
    };
    const source = snapshot(2, 2, Array(16).fill(1));
    const mask = snapshot(2, 2, Array(16).fill(2), 'rgba8', 'resource-mask');
    const before = { entries: [{ layerId: 'raster', source, mask }], byteLength: source.data.byteLength + mask.data.byteLength };
    let allocated: RawTextureSnapshot | null = null;
    expect(() => transformDocumentGeometryResourceBundle(work, before, 4096, (input) => {
      if (input.role === 'resource-mask') throw new Error('injected mask failure');
      if (input.storage !== 'rgba16f-float32') throw new Error('Unexpected source storage.');
      const created: RawTextureSnapshot = { ...input, data: new Float32Array(input.data) };
      allocated = created;
      return created;
    })).toThrow('injected mask failure');
    expect(allocated).not.toBeNull();
    expect(Array.from(allocated!.data)).toEqual(Array(16).fill(0));
  });

  it('rejects unsupported mixed source and mask shapes before capture mapping', () => {
    const plan = geometry({ kind: 'resize-canvas', width: 3, height: 2, anchor: 'top-left' });
    const altered = { ...plan, resourceEntries: [{ layerId: 'raster', operation: 'resize-canvas' as const, source: { from: { w: 2, h: 2 }, to: { w: 3, h: 2 } }, mask: { from: { w: 2, h: 2 }, to: { w: 2, h: 2 }, documentGrid: true } }] };
    expect(() => planDocumentGeometryResources(altered)).toThrow('share one texture shape');
  });
});
