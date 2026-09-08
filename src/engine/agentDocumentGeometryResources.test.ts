import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION, type RawTextureSnapshot } from './gl/rawTextureSnapshot';

import {
  agentDocumentGeometryResourceBundlesEqual,
  buildAgentDocumentGeometryResourcePlan,
  normalizeAgentDocumentGeometryResourceBundle,
  transformAgentDocumentGeometryResourceBundle,
  type AgentDocumentGeometryResourceBundle,
} from './agentDocumentGeometryResources';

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

  it('rejects missing, extra, mismatched, duplicate, and over-budget bundles before transforming', () => {
    const { plan, bundle } = fixture();
    expect(() => normalizeAgentDocumentGeometryResourceBundle(plan, { ...bundle, entries: bundle.entries.slice(1) }, 4096)).toThrow();
    expect(() => normalizeAgentDocumentGeometryResourceBundle(plan, { ...bundle, entries: bundle.entries.map((entry, index) => index === 0 ? { ...entry, source: source(3, 2) } : entry) }, 4096)).toThrow();
    expect(() => normalizeAgentDocumentGeometryResourceBundle(plan, { ...bundle, entries: bundle.entries.map((entry, index) => index === 1 ? { ...entry, mask: mask(2, 3) } : entry) }, 4096)).toThrow();
    expect(() => buildAgentDocumentGeometryResourcePlan({ ...createDocument({ name: 'bad', width: 3, height: 2 }), layers: [createRasterLayer({ id: 'same', name: 'A', width: 3, height: 2 }), createRasterLayer({ id: 'same', name: 'B', width: 3, height: 2 })] })).toThrow();
    expect(() => transformAgentDocumentGeometryResourceBundle(plan, bundle, 'flip-horizontal', bundle.byteLength - 1)).toThrow();
  });
});
