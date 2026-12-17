// Duplicate Layer used to hand the copy the source's own `effects` and `styles` arrays, so the
// two layers carried the same effect and style ids. The .gimpshop reader refuses a manifest with
// a repeated effect or style id, so a project saved after duplicating an adjusted or styled layer
// could not be opened again.
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from './editorStore';

const state = () => useEditorStore.getState();

/** A bridge whose every method is an inert spy: these actions only need one to exist. */
function inertBridge(): LayerResourceBridge {
  const methods = new Map<PropertyKey, unknown>();

  return new Proxy({}, {
    get: (_target, key) => {
      if (key === 'executeManualDocumentGeometry' || key === 'then') return undefined;
      if (!methods.has(key)) methods.set(key, vi.fn());

      return methods.get(key);
    },
  }) as LayerResourceBridge;
}

async function saveAndReopen() {
  const document = state().document!;
  const pixels = (layer: Layer) => ({ width: layer.sourceSize.w, height: layer.sourceSize.h, data: new Uint8Array(layer.sourceSize.w * layer.sourceSize.h * 4) });
  const archive = await createGimpshopArchive({
    document,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    encodePixels: async (source) => new Uint8Array(source.data),
    readLayerPixels: pixels,
    readMaskPixels: pixels,
  });

  return parseGimpshopProject({
    arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    size: archive.byteLength,
  } as File);
}

function allIds(layers: readonly Layer[], key: 'effects' | 'styles'): string[] {
  return layers.flatMap((layer) => layer[key].map((entry) => entry.id));
}

describe('a project saved after Duplicate Layer reopens', () => {
  beforeEach(() => {
    state().setResourceBridge(inertBridge());
    state().newDocument(8, 4, 'transparent');
  });

  it('gives the copy of an adjusted, styled layer its own effect and style ids', async () => {
    state().addEffectToActiveLayer('brightness-contrast');
    state().addLayerStyle('drop-shadow');
    const source = state().document!.layers[0]!;
    expect(source.effects).toHaveLength(1);
    expect(source.styles).toHaveLength(1);

    state().duplicateActiveLayer();

    const layers = state().document!.layers;
    expect(layers).toHaveLength(2);
    expect(new Set(allIds(layers, 'effects')).size).toBe(2);
    expect(new Set(allIds(layers, 'styles')).size).toBe(2);
    // The copy is the same adjustment and style, only under its own identity.
    expect(layers[1]!.effects.map(({ id: _id, ...rest }) => rest)).toEqual(source.effects.map(({ id: _id, ...rest }) => rest));
    expect(layers[1]!.styles.map(({ id: _id, ...rest }) => rest)).toEqual(source.styles.map(({ id: _id, ...rest }) => rest));
    // The source layer is untouched, so Undo and the source's own panels keep their ids.
    expect(layers[0]).toBe(source);

    const reopened = await saveAndReopen();
    expect(reopened.document.layers).toHaveLength(2);
    expect(reopened.document.layers[1]!.effects).toHaveLength(1);
    expect(reopened.document.layers[1]!.styles).toHaveLength(1);
  });

  it('gives every layer of a duplicated group its own effect ids', async () => {
    state().addEffectToActiveLayer('brightness-contrast');
    state().groupActiveLayer();
    const group = state().document!.layers.find((layer) => layer.type === 'group')!;
    state().setActiveLayer(group.id);

    state().duplicateActiveLayer();

    const layers = state().document!.layers;
    expect(allIds(layers, 'effects')).toHaveLength(2);
    expect(new Set(allIds(layers, 'effects')).size).toBe(2);
    await expect(saveAndReopen()).resolves.toBeDefined();
  });
});

// The size fields keep exact geometry ("display rounding never writes back"), so a layer scaled to
// 50 % of an odd width holds a fractional display size. The reader demanded whole pixels for
// `size`, so the saved project was refused on reopen.
describe('a project saved after a fractional layer resize reopens', () => {
  beforeEach(() => {
    state().setResourceBridge(inertBridge());
    state().newDocument(9, 5, 'transparent');
  });

  it('keeps a layer scaled to a fractional display size', async () => {
    const layerId = state().document!.layers[0]!.id;
    state().setLayerSize(layerId, { w: 4.5, h: 2.5 });
    expect(state().document!.layers[0]!.size).toEqual({ w: 4.5, h: 2.5 });

    const reopened = await saveAndReopen();

    expect(reopened.document.layers[0]!.size).toEqual({ w: 4.5, h: 2.5 });
    expect(reopened.document.layers[0]!.sourceSize).toEqual({ w: 9, h: 5 });
  });

  it('keeps a layer enlarged past the canvas pixel limit, which only its source pixels are bound by', async () => {
    const layerId = state().document!.layers[0]!.id;
    state().setLayerSize(layerId, { w: 20_000, h: 11_111 });

    const reopened = await saveAndReopen();

    expect(reopened.document.layers[0]!.size).toEqual({ w: 20_000, h: 11_111 });
  });
});

// An OpenRaster stack may name a layer "" and the importer keeps it. The writer saved that name
// and the reader then refused the whole project for it.
describe('a project holding unnamed layers reopens', () => {
  it('reopens a project holding an unnamed layer and an unnamed document', async () => {
    const layer = { ...createRasterLayer({ id: 'unnamed', name: 'placeholder', width: 4, height: 2 }), name: '' };
    const document = { ...createDocument({ name: 'placeholder', width: 4, height: 2, layers: [layer] }), name: '' };
    const archive = await createGimpshopArchive({
      document,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      encodePixels: async (source) => new Uint8Array(source.data),
      readLayerPixels: () => ({ width: 4, height: 2, data: new Uint8Array(32) }),
      readMaskPixels: () => null,
    });
    const reopened = await parseGimpshopProject({
      arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
      size: archive.byteLength,
    } as File);

    expect(reopened.document.layers).toHaveLength(1);
    expect(reopened.document.layers[0]!.name).toBe('Layer');
    expect(reopened.document.name).toBe('Untitled');
  });
});
