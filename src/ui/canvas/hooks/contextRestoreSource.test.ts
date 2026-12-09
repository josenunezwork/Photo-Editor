import { afterEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

import {
  clearContextReopenSources,
  contextReopenSourceCount,
  contextReopenSourceFor,
  forgetContextReopenSources,
  installPreparedReopen,
  pruneContextReopenSources,
  recordContextReopenSource,
  type ContextReopenGpu,
  type PreparedContextReopen,
} from './contextRestoreSource';

afterEach(() => clearContextReopenSources());

function rasterDocument(width: number, height: number) {
  const layer = createRasterLayer({ name: 'Background', width, height });
  return createDocument({ name: 'Photo', width, height, layers: [layer], activeLayerId: layer.id });
}

function fakeGpu() {
  const calls: string[] = [];
  const gpu: ContextReopenGpu = {
    resources: {
      createLayerSourceTexture: (layer: { id: string }) => { calls.push(`source:${layer.id}`); },
      createLayerTexture: (id: string, w: number, h: number) => { calls.push(`texture:${id}:${w}x${h}`); },
      uploadMaskData: (id: string) => { calls.push(`mask:${id}`); },
    } as never,
    uploadImageToLayer: (id) => { calls.push(`upload:${id}`); },
    clearLayer: (id, color) => { calls.push(`clear:${id}:${color.join(',')}`); },
  };
  return { gpu, calls };
}

describe('context re-open sources', () => {
  it('records a source keyed by document id with the revision it landed at, and forgets it', () => {
    const document = rasterDocument(4, 4);
    const file = new File([new Uint8Array(4)], 'photo.png', { type: 'image/png' });
    recordContextReopenSource(document, { kind: 'image', file });
    expect(contextReopenSourceFor(document.id)).toMatchObject({ revision: document.revision, source: { kind: 'image', file } });
    forgetContextReopenSources([document.id]);
    expect(contextReopenSourceFor(document.id)).toBeNull();
  });

  it('prunes to the live documents so a closed tab never keeps its file', () => {
    const kept = rasterDocument(2, 2);
    const closed = rasterDocument(2, 2);
    recordContextReopenSource(kept, { kind: 'sample' });
    recordContextReopenSource(closed, { kind: 'sample' });
    pruneContextReopenSources(new Set([kept.id]));
    expect(contextReopenSourceCount()).toBe(1);
    expect(contextReopenSourceFor(closed.id)).toBeNull();
  });

  it('installs a decoded image under the live layer id', () => {
    const document = rasterDocument(3, 2);
    const { gpu, calls } = fakeGpu();
    const prepared: PreparedContextReopen = { kind: 'image', bitmap: {} as TexImageSource, width: 3, height: 2, close: () => {} };
    installPreparedReopen(prepared, document, gpu);
    expect(calls).toEqual([`source:${document.layers[0]!.id}`, `upload:${document.layers[0]!.id}`]);
  });

  it('refuses before any upload when the decode does not match the live document', () => {
    const document = rasterDocument(3, 2);
    const { gpu, calls } = fakeGpu();
    expect(() => installPreparedReopen({ kind: 'image', bitmap: {} as TexImageSource, width: 4, height: 2, close: () => {} }, document, gpu)).toThrow();
    const twoLayers = { ...document, layers: [...document.layers, createRasterLayer({ name: 'Extra', width: 3, height: 2 })] };
    expect(() => installPreparedReopen({ kind: 'image', bitmap: {} as TexImageSource, width: 3, height: 2, close: () => {} }, twoLayers, gpu)).toThrow();
    const group = { ...document, layers: [createGroupLayer({ name: 'G', width: 3, height: 2 })] };
    expect(() => installPreparedReopen({ kind: 'blank', width: 3, height: 2, fill: [1, 1, 1, 1] }, group, gpu)).toThrow();
    expect(calls).toEqual([]);
  });

  it('re-creates a new canvas with the fill it was made with', () => {
    const document = rasterDocument(5, 6);
    const { gpu, calls } = fakeGpu();
    installPreparedReopen({ kind: 'blank', width: 5, height: 6, fill: [1, 1, 1, 1] }, document, gpu);
    const id = document.layers[0]!.id;
    expect(calls).toEqual([`texture:${id}:5x6`, `clear:${id}:1,1,1,1`]);
  });
});

describe('sample re-open', () => {
  it('uploads the sample under the live ids of a base-only (not yet hydrated) sample', async () => {
    const sample = await import('@/lib/image/sample');
    const live = sample.createSampleDocumentModel();
    const baseOnly = { ...live.document, layers: [{ ...live.document.layers[0]!, effects: [] }] };
    const model = sample.createSampleDocumentModel();
    const uploaded: string[] = [];
    const fakeSample = {
      ...sample,
      uploadSampleLayer: (_resources: unknown, _upload: unknown, raster: { layer: { id: string } }) => { uploaded.push(`raster:${raster.layer.id}`); },
      uploadSampleMask: (_resources: unknown, mask: { layer: { id: string } }) => { uploaded.push(`mask:${mask.layer.id}`); },
    } as typeof sample;
    const { gpu } = fakeGpu();
    installPreparedReopen({ kind: 'sample', model, sample: fakeSample }, baseOnly, gpu);
    expect(uploaded).toEqual([`raster:${live.document.layers[0]!.id}`]);
    uploaded.length = 0;
    installPreparedReopen({ kind: 'sample', model, sample: fakeSample }, live.document, gpu);
    expect(uploaded).toContain(`mask:${live.document.layers[2]!.id}`);
    expect(uploaded.filter((entry) => entry.startsWith('raster:'))).toHaveLength(5);
    expect(uploaded.every((entry) => live.document.layers.some((layer) => entry.endsWith(layer.id)))).toBe(true);
  });
});
