import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { renderHiddenDetailsTiles, type RgbaImageBuffer } from '@/lib/pixelOps/hidePrivate/redactPixels';
import { HIDE_PRIVATE_LAYER_NAME, type HidePrivateRect } from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import type { HidePrivateDetailsWorkerClient } from '@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { commitHiddenDetailsToDocument } from './hidePrivateDetailsCommit';

type Rgba = readonly [number, number, number, number];

function plain(width: number, height: number, color: Rgba): RgbaImageBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) data.set(color, at);
  return { width, height, data };
}

const pixel = ({ width, data }: RgbaImageBuffer, x: number, y: number): number[] => Array.from(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));

/** Layer pictures and masks in memory, painted by the same rules as on the graphics card: a paint keeps to its rectangle. */
function memoryBridge(pictures: Readonly<Record<string, RgbaImageBuffer>>, masks: Readonly<Record<string, RgbaImageBuffer>> = {}) {
  const copyOf = (buffer: RgbaImageBuffer): RgbaImageBuffer => ({ ...buffer, data: buffer.data.slice() });
  const live = {
    layer: new Map(Object.entries(pictures).map(([id, buffer]) => [id, copyOf(buffer)])),
    mask: new Map(Object.entries(masks).map(([id, buffer]) => [id, copyOf(buffer)])),
  };
  const backups = new Map<string, RgbaImageBuffer>();
  const keep = (kind: 'layer' | 'mask') => (from: string, to: string) => { backups.set(to, copyOf(live[kind].get(from)!)); };
  const putBack = (kind: 'layer' | 'mask') => (from: string, to: string) => { live[kind].set(to, copyOf(backups.get(from)!)); };
  const bridge = {
    createLayer: ({ id, size }: Layer) => { live.layer.set(id, plain(size.w, size.h, [0, 0, 0, 0])); },
    createMask: ({ id, size }: Layer) => { live.mask.set(id, plain(size.w, size.h, [255, 255, 255, 255])); },
    copyLayer: vi.fn(keep('layer')),
    copyMask: vi.fn(keep('mask')),
    restoreLayer: putBack('layer'),
    restoreMask: putBack('mask'),
    replaceLayer: vi.fn((sourceId: string, targetId: string, maskSourceId?: string) => {
      putBack('layer')(sourceId, targetId);
      if (maskSourceId) putBack('mask')(maskSourceId, targetId);
    }),
    replaceMask: vi.fn(putBack('mask')),
    disposeLayer: vi.fn((id: string) => { live.layer.delete(id); live.mask.delete(id); }),
    disposeBackup: vi.fn((id: string) => { backups.delete(id); }),
    invalidateEffectCaches: vi.fn(),
    applySelectionCoverage: (
      id: string, kind: 'layer' | 'mask', from: string, width: number, height: number, rect: HidePrivateRect,
      coverage: Uint8Array | null, color: Rgba, erase: boolean,
    ) => {
      const target = live[kind].get(id)!;
      const source = backups.get(from)!;
      if (target.width !== width || target.height !== height) return false;
      for (let y = 0; y < rect.h; y += 1) {
        for (let x = 0; x < rect.w; x += 1) {
          const at = ((rect.y + y) * width + rect.x + x) * 4;
          target.data.set(source.data.subarray(at, at + 4), at);
          if (coverage && !coverage[y * rect.w + x]) continue;
          if (erase) target.data[at + 3] = 0;
          else target.data.set(color.map((value) => value * 255), at);
        }
      }
      return true;
    },
    applyImageRegion: (id: string, _kind: string, _from: string, width: number, _height: number, rect: HidePrivateRect, pixels: Uint8Array) => {
      const target = live.layer.get(id)!;
      for (let y = 0; y < rect.h; y += 1) target.data.set(pixels.subarray(y * rect.w * 4, (y + 1) * rect.w * 4), ((rect.y + y) * width + rect.x) * 4);
      return true;
    },
  };
  return { bridge, ...live, backups };
}

/** Hides `boxes` of `doc`, a plain gray picture to look at, in the solid style. */
function hide(doc: EditorDocument, bridge: unknown, boxes: readonly HidePrivateRect[], clearBelow = true): Promise<boolean> {
  useEditorStore.getState().setDocument(doc);
  useEditorStore.setState({ resourceBridge: bridge as LayerResourceBridge });
  const photo = plain(doc.width, doc.height, [120, 120, 120, 255]);
  return commitHiddenDetailsToDocument({
    doc,
    actions: { sampleMergedPixels: () => photo } as unknown as CanvasActions,
    preview: photo,
    regions: boxes.map((rect, index) => ({ id: `box-${index.toString()}`, kind: 'box', status: 'hidden', rect, seed: index + 1 })),
    style: 'solid',
    clearBelow,
    worker: {
      renderFull: (data: Uint8Array, width: number, height: number, regions: Parameters<typeof renderHiddenDetailsTiles>[1]) => (
        Promise.resolve(renderHiddenDetailsTiles({ width, height, data }, regions, 'solid', width, height))
      ),
    } as unknown as HidePrivateDetailsWorkerClient,
    signal: new AbortController().signal,
  });
}

const GREEN: Rgba = [10, 200, 30, 255];
const layerOf = (id: string) => useEditorStore.getState().document!.layers.find((layer) => layer.id === id)!;

describe('commitHiddenDetailsToDocument', () => {
  beforeEach(() => { useEditorStore.getState().clearHistory(); });

  it('cuts what it hides out of turned and slanted layers and out of their masks, and Undo and Redo carry it whole', async () => {
    // A quarter turn shows (20, 10) of the first layer at (89, 20); the second is mirrored and shows (90, 18) at (110, 18).
    const turned: Layer = { ...createRasterLayer({ id: 'turned', name: 'Turned', width: 100, height: 100 }), rotation: Math.PI / 2, hasMask: true };
    const mirrored: Layer = {
      ...createRasterLayer({ id: 'mirrored', name: 'Mirrored', width: 100, height: 100 }),
      quad: { corners: [{ x: 200, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 100 }] },
    };
    const { bridge, layer, mask } = memoryBridge(
      { turned: plain(100, 100, GREEN), mirrored: plain(100, 100, GREEN) },
      { turned: plain(100, 100, [90, 90, 90, 255]) },
    );
    const doc = createDocument({ name: 'Turned', width: 200, height: 100, layers: [turned, mirrored], activeLayerId: turned.id });

    expect(await hide(doc, bridge, [{ x: 80, y: 10, w: 18, h: 18 }, { x: 102, y: 10, w: 18, h: 18 }])).toBe(true);

    const cut = () => [pixel(layer.get('turned')!, 20, 10), pixel(mask.get('turned')!, 20, 10), pixel(layer.get('mirrored')!, 90, 18)];
    const kept = () => [pixel(layer.get('turned')!, 85, 15), pixel(mask.get('turned')!, 85, 15), pixel(layer.get('mirrored')!, 10, 18)];
    const whole = [[...GREEN], [90, 90, 90, 255], [...GREEN]];
    const gone = [[0, 0, 0, 0], [255, 255, 255, 255], [0, 0, 0, 0]];
    const cover = useEditorStore.getState().document!.layers[2]!;
    expect(cover.name).toBe(HIDE_PRIVATE_LAYER_NAME);
    expect(cut()).toEqual(gone);
    expect(kept()).toEqual(whole);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(2);
    expect(layer.has(cover.id)).toBe(false);
    expect(cut()).toEqual(whole);

    useEditorStore.getState().redo();
    expect(layer.has(cover.id)).toBe(true);
    expect(cut()).toEqual(gone);
  });

  it('leaves no words, shape or placed file of a layer it cut into, and keeps those of every other layer', async () => {
    const at = (id: string, name: string, x: number, more: Partial<Layer>): Layer => (
      { ...createRasterLayer({ id, name, width: 40, height: 40, offset: { x, y: x } }), ...more }
    );
    const words = (content: string) => ({ text: { content } as Layer['text'] });
    const file = (originalSourceId: string) => ({ smartObject: { version: 1 as const, originalSourceId, name: `${originalSourceId}.png` } });
    const shape = { vector: { kind: 'rectangle' } as unknown as Layer['vector'] };
    const layers = [
      at('words', '742 Maple Street', 0, words('742 Maple Street')), at('file', 'Letter', 0, file('embedded-letter')), at('shape', 'Shape', 0, shape),
      at('far-words', 'Title', 80, words('Title')), at('far-file', 'Logo', 80, file('embedded-logo')), at('far-shape', 'Frame', 80, shape),
    ];
    const { bridge } = memoryBridge(Object.fromEntries(layers.map(({ id }) => [id, plain(40, 40, GREEN)])));
    const doc = createDocument({
      name: 'Layers', width: 200, height: 200, layers, activeLayerId: 'words',
      originalEmbeddedSources: { 'embedded-letter': new Blob(['letter']), 'embedded-logo': new Blob(['logo']) },
    });

    // The far layers lie between the two places.
    expect(await hide(doc, bridge, [{ x: 2, y: 2, w: 16, h: 16 }, { x: 180, y: 180, w: 16, h: 16 }])).toBe(true);

    expect(JSON.stringify(useEditorStore.getState().document)).not.toContain('Maple');
    expect(layerOf('words')).toMatchObject({ visible: true, name: 'Text' });
    expect(layerOf('file').smartObject).toBeUndefined();
    expect(layerOf('shape').vector).toBeUndefined();
    expect([layerOf('far-words'), layerOf('far-file'), layerOf('far-shape')]).toEqual(layers.slice(3));
    expect(Object.keys(useEditorStore.getState().document!.originalEmbeddedSources)).toEqual(['embedded-logo']);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toEqual(layers);
    expect(Object.keys(useEditorStore.getState().document!.originalEmbeddedSources)).toEqual(['embedded-letter', 'embedded-logo']);
  });

  it('touches nothing below when the photo is to be kept, and changes nothing at all when it fails half way', async () => {
    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    const doc = createDocument({ name: 'Photo', width: 64, height: 64, layers: [photo], activeLayerId: photo.id });
    const boxes = [{ x: 16, y: 16, w: 24, h: 24 }];
    const { bridge, layer, backups } = memoryBridge({ photo: plain(64, 64, GREEN) });

    // The second copy is taken once the picture is already painted over.
    const copy = bridge.copyLayer.getMockImplementation()!;
    bridge.copyLayer.mockImplementationOnce(copy).mockImplementationOnce(() => { throw new Error('Out of graphics memory'); });
    await expect(hide(doc, bridge, boxes)).rejects.toThrow(/graphics memory/);
    expect(layer.get('photo')!.data).toEqual(plain(64, 64, GREEN).data);
    expect([layer.size, backups.size, useEditorStore.getState().history.undoStack.length]).toEqual([1, 0, 0]);
    expect(useEditorStore.getState().document).toBe(doc);

    expect(await hide(doc, bridge, boxes, false)).toBe(true);
    expect(layer.get('photo')!.data).toEqual(plain(64, 64, GREEN).data);
    expect(useEditorStore.getState().document!.layers).toHaveLength(2);
  });

  it('says so and changes nothing under a filter that bends the photo, where the cut would miss', async () => {
    const plainPhoto = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    const boxes = [{ x: 16, y: 16, w: 24, h: 24 }];
    const filter = (type: AdjustmentOpType, params = {}) => { const node = createAdjustmentNode(type); return { ...node, params: { ...node.params, ...params } }; };
    for (const [type, params] of [['lens-correction', { main: 40 }], ['lens-correction', { zoom: 5 }], ['twirl', {}], ['waves', {}], ['polar-coords', {}]] as const) {
      const photo: Layer = { ...plainPhoto, effects: [filter(type, params)] };
      const doc = createDocument({ name: 'Photo', width: 64, height: 64, layers: [photo], activeLayerId: photo.id });
      const { bridge, layer } = memoryBridge({ photo: plain(64, 64, GREEN) });
      await expect(hide(doc, bridge, boxes)).rejects.toThrow(/bends the photo/);
      expect(layer.get('photo')!.data).toEqual(plain(64, 64, GREEN).data);
      expect(useEditorStore.getState().document).toBe(doc);
      expect(await hide(doc, bridge, boxes, false)).toBe(true);
    }
    const still = [filter('gaussian-blur'), filter('radial-blur'), filter('chromatic-aberration', { amount: 30 }),
      filter('lens-correction', { main: 0 }), filter('twirl', { angle: 0 })];
    const { bridge } = memoryBridge({ photo: plain(64, 64, GREEN) });
    const doc = createDocument({ name: 'Photo', width: 64, height: 64, layers: [{ ...plainPhoto, effects: still }], activeLayerId: 'photo' });
    expect(await hide(doc, bridge, boxes)).toBe(true);
  });

  it('drops hidden raw source layers strictly below Cleaned Page with full GPU lifecycle, while keeping unrelated hidden layers', async () => {
    const rawPhoto: Layer = {
      ...createRasterLayer({ id: 'raw', name: 'Raw Page', width: 80, height: 80, offset: { x: -10, y: -10 } }),
      visible: false,
      hasMask: true,
      effects: [{ id: 'eff-raw', type: 'exposure', enabled: true, opacity: 1, blendMode: 'normal', params: { exposure: 0, offset: 0, gamma: 1 } } as Layer['effects'][number]],
    };
    const cleaned = createRasterLayer({ id: 'cleaned-page-1', name: 'Cleaned Page', width: 64, height: 64 });
    const hiddenDraft: Layer = { ...createRasterLayer({ id: 'draft', name: 'Answer Key', width: 20, height: 20, offset: { x: 40, y: 40 } }), visible: false };
    const doc = createDocument({ name: 'Page', width: 64, height: 64, layers: [rawPhoto, cleaned, hiddenDraft], activeLayerId: cleaned.id });
    const { bridge, layer, mask } = memoryBridge(
      { raw: plain(80, 80, GREEN), 'cleaned-page-1': plain(64, 64, [250, 250, 250, 255]), draft: plain(20, 20, [200, 40, 40, 255]) },
      { raw: plain(80, 80, [180, 180, 180, 255]) },
    );

    expect(await hide(doc, bridge, [{ x: 4, y: 4, w: 20, h: 12 }], true)).toBe(true);
    const afterIds = useEditorStore.getState().document!.layers.map((item) => item.id);
    expect(afterIds).not.toContain('raw');
    expect(afterIds).toContain('cleaned-page-1');
    expect(afterIds).toContain('draft');
    expect(layer.has('raw')).toBe(false);
    expect(mask.has('raw')).toBe(false);
    expect(bridge.disposeLayer).toHaveBeenCalledWith('raw');
    expect(bridge.invalidateEffectCaches).toHaveBeenCalledWith(['eff-raw']);
    expect(pixel(layer.get('draft')!, 5, 5)).toEqual([200, 40, 40, 255]);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.map((item) => item.id)).toEqual(['raw', 'cleaned-page-1', 'draft']);
    expect(pixel(layer.get('raw')!, 10, 10)).toEqual([...GREEN]);
    expect(pixel(mask.get('raw')!, 10, 10)).toEqual([180, 180, 180, 255]);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers.map((item) => item.id)).not.toContain('raw');
    expect(layer.has('raw')).toBe(false);
  });

  it('never deletes unrelated hidden layers in documents without a Cleaned Page', async () => {
    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    const hiddenNote: Layer = { ...createRasterLayer({ id: 'note', name: 'Hidden Note', width: 20, height: 20, offset: { x: 40, y: 40 } }), visible: false };
    const doc = createDocument({ name: 'Normal', width: 64, height: 64, layers: [hiddenNote, photo], activeLayerId: photo.id });
    const { bridge, layer } = memoryBridge({ photo: plain(64, 64, GREEN), note: plain(20, 20, [90, 80, 220, 255]) });

    expect(await hide(doc, bridge, [{ x: 4, y: 4, w: 16, h: 16 }], true)).toBe(true);
    expect(useEditorStore.getState().document!.layers.map((item) => item.id)).toContain('note');
    expect(layer.has('note')).toBe(true);
    expect(pixel(layer.get('note')!, 5, 5)).toEqual([90, 80, 220, 255]);
  });
});
