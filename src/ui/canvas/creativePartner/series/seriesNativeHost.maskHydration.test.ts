// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSeriesNativeHostV1 } from './seriesNativeHost';

const mocks = vi.hoisted(() => ({ uploadTopDown: vi.fn(), uploadNative: vi.fn() }));

vi.mock('@/engine/Compositor', () => ({
  Compositor: class {
    resources = { uploadMaskDataTopDown: mocks.uploadTopDown, uploadMaskData: mocks.uploadNative };
    captureLayerResourceWitness() { return {}; }
    layerResourceAbsent() { return true; }
    layerResourceWitnessMatches() { return true; }
    uploadPixelsToLayer() {}
    invalidate() {}
    deepColorReadbackSupported() { return false; }
    isContextLost() { return false; }
    dispose() {}
    captureCreativeNativeSnapshot() {
      const data = new Uint8Array(64 * 32 * 4).fill(96);
      for (let index = 3; index < data.length; index += 4) data[index] = 255;
      return { version: 1, role: 'resource-color', width: 64, height: 32, origin: 'webgl-lower-left', storage: 'rgba8', data };
    }
    readCompositePixelsSrgb() {
      const data = new Uint8Array(64 * 32 * 4).fill(96);
      for (let index = 3; index < data.length; index += 4) data[index] = 255;
      return { width: 64, height: 32, data };
    }
  },
}));

describe('series persisted mask hydration', () => {
  it('passes snapshot coverage to the canonical upload in its original row order', async () => {
    const width = 64;
    const height = 32;
    const base = createRasterLayer({ id: 'base', name: 'Base', width, height });
    const upper = createRasterLayer({ id: 'upper', name: 'Upper', width, height, hasMask: true, opacity: 0.4 });
    const source = createDocument({ id: 'source', name: 'Source', width, height, layers: [base, upper], activeLayerId: base.id });
    const pixels = new Uint8Array(width * height * 4).fill(96);
    for (let index = 3; index < pixels.length; index += 4) pixels[index] = 255;
    const mask = Uint8Array.from({ length: pixels.length }, (_, index) => {
      if (index % 4 === 3) return 255;
      return Math.floor(index / 4 / width) < height / 2 ? 64 : 192;
    });
    const project = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 2,
      documents: [{ id: 'target', title: 'Source', width, height, layerCount: 2, thumbnail: null,
        source: { kind: 'snapshot' as const, tileDocumentId: 'library/source' }, addedAt: 1, revisionAtAdd: 3 }] };
    const head = { documentRefId: 'target', headTileDocumentId: 'library/source', headRevisionAtAdd: 3, versionCount: 0 };
    const host = createSeriesNativeHostV1({
      readProject: async () => project,
      readIncarnation: async () => 'generation',
      readHeader: async () => ({ fidelity: 'editable', document: source, resourceIds: ['base', 'upper', 'mask'],
        layerSourceResourceIds: new Map([['base', 'base'], ['upper', 'upper']]), layerMaskResourceIds: new Map([['upper', 'mask']]) }),
      readResource: async (_tile, id) => ({ width, height, data: id === 'mask' ? mask : pixels }),
      cloudBackupAllowsLocalMutation: () => true,
    });
    try {
      const result = await host.preparation.inspectSource({ projectId: project.id, projectIncarnation: 'generation', head }, new AbortController().signal);
      expect(result.code).toBe('inspected');
      const expected = Float32Array.from({ length: width * height }, (_, index) => mask[index * 4]! / 255);
      expect(mocks.uploadTopDown).toHaveBeenCalledExactlyOnceWith('upper', width, height, expected);
      expect(mocks.uploadNative).not.toHaveBeenCalled();
    } finally {
      host.dispose();
    }
  });
});
