import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderHiddenDetailsTiles, type RgbaImageBuffer } from '@/lib/pixelOps/hidePrivate/redactPixels';
import { HIDE_PRIVATE_LAYER_NAME, type HidePrivateRect } from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import type { HidePrivateDetailsWorkerClient } from '@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient';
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
    copyLayer: vi.fn(keep('layer')),
    copyMask: keep('mask'),
    restoreLayer: putBack('layer'),
    restoreMask: putBack('mask'),
    disposeLayer: (id: string) => { live.layer.delete(id); },
    disposeBackup: (id: string) => { backups.delete(id); },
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
});
