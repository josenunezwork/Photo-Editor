import { initializeCanvas, writePsdUint8Array } from 'ag-psd';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';

import {
  clearContextReopenSources, contextReopenSourceCount, contextReopenSourceFor, forgetContextReopenSources, pruneContextReopenSources,
  recordContextReopenSource,
} from './contextReopenSources';
import {
  installPreparedReopen,
  prepareContextReopen,
  releasePreparedContextReopen,
  type ContextReopenGpu,
  type PreparedContextReopen,
  type PreparedReopenLayer,
} from './contextRestoreSource';

beforeAll(() => {
  initializeCanvas(
    () => { throw new Error('Unexpected canvas request in raw-image-data PSD test.'); },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
  );
});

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
      uploadMaskDataTopDown: (id: string, w: number, h: number) => { calls.push(`mask:${id}:${w}x${h}`); },
    } as never,
    uploadImageToLayer: (id) => { calls.push(`upload:${id}`); },
    clearLayer: (id, color) => { calls.push(`clear:${id}:${color.join(',')}`); },
    uploadPixelsToLayer: (id, w, h) => { calls.push(`pixels:${id}:${w}x${h}`); },
    readLayerPixelsSrgb: () => null,
    uploadDeepPixelsToLayer: (id, { width, height }) => { calls.push(`deep:${id}:${width}x${height}`); },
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

  it('uploads a project layer’s 8-bit pixels before asking for its 16-bit ones, which replace them only when given', () => {
    const document = rasterDocument(3, 2);
    const { gpu, calls } = fakeGpu();
    const eight = { data: new Uint8Array(24) };
    gpu.readLayerPixelsSrgb = () => { calls.push('read'); return eight; };
    const [model] = document.layers;
    const deep = { format: 'rgba16f-linear' as const, width: 3, height: 2, data: new Uint16Array(24) };
    for (const answer of [deep, null]) {
      const readDeep = (read: () => { readonly data: Uint8Array } | null) => { expect(read()).toBe(eight); return answer; };
      installPreparedReopen({ kind: 'layers', document, close: () => {}, layers: [{ model: model!, pixels: { kind: 'bitmap', bitmap: { width: 3, height: 2 } as ImageBitmap, readDeep }, mask: null }] }, document, gpu);
    }
    const eightFirst = [`source:${model!.id}`, `upload:${model!.id}`, 'read'];
    expect(calls).toEqual([...eightFirst, `deep:${model!.id}:3x2`, ...eightFirst]);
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

/** The tab's document after an open: the same layers with fresh runtime ids, as `remapImportedProjectIds` leaves them. */
function remapped(layers: readonly Layer[]) {
  const live = layers.map((layer) => ({ ...layer, id: `live-${layer.id}` }));
  return createDocument({ name: 'Layered', width: 4, height: 3, layers: live, activeLayerId: live[0]!.id });
}

function fakeBitmap(width: number, height: number, closed: string[], name: string): ImageBitmap {
  return { width, height, close: () => { closed.push(name); } } as unknown as ImageBitmap;
}

describe('layered file re-open', () => {
  function layeredDecode(closed: string[]) {
    const base = createRasterLayer({ name: 'Base', width: 4, height: 3 });
    const masked = { ...createRasterLayer({ name: 'Masked', width: 4, height: 3 }), hasMask: true };
    const empty = createRasterLayer({ name: 'Empty', width: 4, height: 3 });
    const group = createGroupLayer({ name: 'Group', width: 4, height: 3 });
    const layers: PreparedReopenLayer[] = [
      { model: base, pixels: { kind: 'bitmap', bitmap: fakeBitmap(4, 3, closed, 'base') }, mask: null },
      { model: masked, pixels: { kind: 'rgba', width: 4, height: 3, data: new Uint8Array(48) }, mask: { width: 4, height: 3, data: new Float32Array(12) } },
      { model: empty, pixels: { kind: 'clear' }, mask: null },
      { model: group, pixels: null, mask: null },
    ];
    return { models: [base, masked, empty, group], layers };
  }

  it('uploads every layer and mask under the live (remapped) layer ids, by position', () => {
    const closed: string[] = [];
    const { models, layers } = layeredDecode(closed);
    const document = remapped(models);
    const { gpu, calls } = fakeGpu();
    installPreparedReopen({ kind: 'layers', layers, document: remapped(layers.map((layer) => layer.model)), close: () => {} }, document, gpu);
    const [base, masked, empty] = document.layers.map((layer) => layer.id);
    expect(calls).toEqual([
      `source:${base}`, `upload:${base}`,
      `pixels:${masked}:4x3`, `mask:${masked}:4x3`,
      `source:${empty}`, `clear:${empty}:0,0,0,0`,
    ]);
    expect(calls.some((call) => models.some((model) => call.endsWith(`:${model.id}`) || call.includes(`:${model.id}:`)))).toBe(false);
  });

  it('refuses before any upload when the file no longer matches the open document', () => {
    const closed: string[] = [];
    const { models, layers } = layeredDecode(closed);
    const { gpu, calls } = fakeGpu();
    const prepared: PreparedContextReopen = { kind: 'layers', layers, document: remapped(layers.map((layer) => layer.model)), close: () => {} };
    expect(() => installPreparedReopen(prepared, remapped(models.slice(0, 3)), gpu)).toThrow();
    expect(() => installPreparedReopen(prepared, remapped([models[0]!, { ...models[1]!, hasMask: false }, models[2]!, models[3]!]), gpu)).toThrow();
    expect(() => installPreparedReopen(prepared, remapped([models[0]!, models[1]!, models[2]!, createRasterLayer({ name: 'Swap', width: 4, height: 3 })]), gpu)).toThrow();
    expect(() => installPreparedReopen(prepared, remapped([createRasterLayer({ name: 'Big', width: 5, height: 3 }), ...models.slice(1)]), gpu)).toThrow();
    expect(calls).toEqual([]);
  });

  it('refuses, before any upload, a raster without pixels, a masked layer without its mask, or a mask without a layer texture', () => {
    const base = createRasterLayer({ name: 'Base', width: 4, height: 3 });
    const masked = { ...createRasterLayer({ name: 'Masked', width: 4, height: 3 }), hasMask: true };
    const maskedGroup = { ...createGroupLayer({ name: 'Group', width: 4, height: 3 }), hasMask: true };
    const validBase: PreparedReopenLayer = { model: base, pixels: { kind: 'rgba', width: 4, height: 3, data: new Uint8Array(48) }, mask: null };
    const mask = { width: 4, height: 3, data: new Float32Array(12) };
    const cases: PreparedReopenLayer[][] = [
      [{ model: base, pixels: null, mask: null }],
      [{ model: masked, pixels: { kind: 'rgba', width: 4, height: 3, data: new Uint8Array(48) }, mask: null }],
      [validBase, { model: maskedGroup, pixels: null, mask }],
    ];
    for (const layers of cases) {
      const { gpu, calls } = fakeGpu();
      expect(() => installPreparedReopen({ kind: 'layers', layers, document: remapped(layers.map((layer) => layer.model)), close: () => {} }, remapped(layers.map((layer) => layer.model)), gpu)).toThrow();
      expect(calls).toEqual([]);
    }
  });

  it('closes every decoded bitmap on release', () => {
    const closed: string[] = [];
    const { layers } = layeredDecode(closed);
    const prepared: PreparedContextReopen = { kind: 'layers', layers, document: remapped(layers.map((layer) => layer.model)), close: () => layers.forEach((layer) => { if (layer.pixels?.kind === 'bitmap') layer.pixels.bitmap.close(); }) };
    releasePreparedContextReopen(prepared);
    expect(closed).toEqual(['base']);
  });

  it('re-reads a PSD from its recorded file and uploads its layers under the live ids', async () => {
    const pixels = (seed: number) => {
      const data = new Uint8ClampedArray(4 * 3 * 4);
      for (let index = 0; index < data.length; index += 1) data[index] = (seed + index) % 256;
      for (let index = 3; index < data.length; index += 4) data[index] = 255;
      return { colorSpace: 'srgb', data, width: 4, height: 3 } as ImageData;
    };
    const bytes = writePsdUint8Array({
      width: 4,
      height: 3,
      imageData: pixels(0),
      children: [
        { name: 'One', left: 0, top: 0, imageData: pixels(10) },
        { name: 'Two', left: 0, top: 0, imageData: pixels(90) },
      ],
    }, { noBackground: true });
    const file = new File([bytes.slice().buffer as ArrayBuffer], 'layers.psd');
    const prepared = await prepareContextReopen({ kind: 'photoshop', file, layeredTiff: false }, { maxTextureSize: 4096 });
    expect(prepared.kind).toBe('layers');
    if (prepared.kind !== 'layers') return;
    const document = remapped(prepared.layers.map((layer) => layer.model));
    const { gpu, calls } = fakeGpu();
    installPreparedReopen(prepared, document, gpu);
    const rasterIds = document.layers.filter((layer) => layer.type === 'raster').map((layer) => layer.id);
    expect(rasterIds.length).toBeGreaterThanOrEqual(2);
    expect(calls.filter((call) => call.startsWith('pixels:'))).toEqual(rasterIds.map((id) => `pixels:${id}:${layerSize(document, id)}`));
    releasePreparedContextReopen(prepared);
  });
  it('restores the mask of a masked PSD group onto its own texture', async () => {
    const data = new Uint8ClampedArray(4 * 3 * 4).fill(255);
    const image = { colorSpace: 'srgb', data, width: 4, height: 3 } as ImageData;
    const bytes = writePsdUint8Array({ width: 4, height: 3, imageData: image, children: [
      { name: 'Group', mask: { defaultColor: 0, left: 0, top: 0, imageData: image }, children: [{ name: 'One', left: 0, top: 0, imageData: image }] },
    ] }, { noBackground: true });
    const file = new File([bytes.slice().buffer as ArrayBuffer], 'masked-group.psd');
    const prepared = await prepareContextReopen({ kind: 'photoshop', file, layeredTiff: false }, { maxTextureSize: 4096 });
    if (prepared.kind !== 'layers') throw new Error('expected layers');
    const document = remapped(prepared.layers.map((layer) => layer.model));
    const group = document.layers.find((layer) => layer.type === 'group')!;
    const { gpu, calls } = fakeGpu();
    installPreparedReopen(prepared, document, gpu);

    const forGroup = calls.filter((call) => call.includes(group.id));
    expect(forGroup[0]).toContain('source:');
    expect(forGroup.at(-1)).toContain('mask:');
  });
  it('refuses a PSD whose layers exceed the restored renderer texture limit', async () => {
    const data = new Uint8ClampedArray(4 * 3 * 4).fill(255);
    const image = { colorSpace: 'srgb', data, width: 4, height: 3 } as ImageData;
    const bytes = writePsdUint8Array({ width: 4, height: 3, imageData: image, children: [{ name: 'One', left: 0, top: 0, imageData: image }] }, { noBackground: true });
    const file = new File([bytes.slice().buffer as ArrayBuffer], 'layers.psd');
    await expect(prepareContextReopen({ kind: 'photoshop', file, layeredTiff: false }, { maxTextureSize: 2 })).rejects.toThrow();
    await expect(prepareContextReopen({ kind: 'photoshop', file, layeredTiff: false }, { maxTextureSize: 4 })).resolves.toMatchObject({ kind: 'layers' });
  });
});

function layerSize(document: ReturnType<typeof remapped>, id: string): string {
  const size = layerSourceSize(document.layers.find((entry) => entry.id === id)!);
  return `${size.w}x${size.h}`;
}
