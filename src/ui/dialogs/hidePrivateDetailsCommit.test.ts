import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  renderHiddenDetailsTiles,
  type RgbaImageBuffer,
} from '@/lib/pixelOps/hidePrivate/redactPixels';
import { HIDE_PRIVATE_LAYER_NAME, type HidePrivateRegion } from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import type { HidePrivateDetailsWorkerClient } from '@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { commitHiddenDetailsToDocument } from './hidePrivateDetailsCommit';

function makePhoto(width: number, height: number, r: number, g: number, b: number): RgbaImageBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function makeFakeWorker(): HidePrivateDetailsWorkerClient {
  return {
    renderFull: vi.fn(async (rgba: Uint8Array, width: number, height: number, regions: readonly HidePrivateRegion[], style) => (
      renderHiddenDetailsTiles({ width, height, data: rgba }, regions, style, width, height)
    )),
  } as unknown as HidePrivateDetailsWorkerClient;
}

function createMemoryBridge(
  initialLayers: Record<string, RgbaImageBuffer>,
  options: { readonly withGpuRegionOps?: boolean; readonly failCopyOnCall?: number } = {},
) {
  const textures = new Map<string, RgbaImageBuffer>();
  const backups = new Map<string, RgbaImageBuffer>();
  for (const [id, buf] of Object.entries(initialLayers)) {
    textures.set(id, { width: buf.width, height: buf.height, data: buf.data.slice() });
  }
  let copyCalls = 0;

  const bridge: Record<string, unknown> = {
    createLayer: vi.fn((layer: Layer) => {
      textures.set(layer.id, { width: layer.size.w, height: layer.size.h, data: new Uint8Array(layer.size.w * layer.size.h * 4) });
    }),
    installLayerPixelsChecked: vi.fn((layer: Layer, width: number, height: number, pixels: Uint8Array) => {
      textures.set(layer.id, { width, height, data: pixels.slice() });
      return true;
    }),
    installLayerPixelsCheckedAsync: vi.fn(async (layer: Layer, width: number, height: number, pixels: Uint8Array) => {
      textures.set(layer.id, { width, height, data: pixels.slice() });
      return true;
    }),
    replaceLayerPixelsChecked: vi.fn((layer: Layer, width: number, height: number, pixels: Uint8Array) => {
      textures.set(layer.id, { width, height, data: pixels.slice() });
      return true;
    }),
    readLayerPixelsAsync: vi.fn(async (layer: Layer) => {
      const found = textures.get(layer.id);
      return found ? { width: found.width, height: found.height, data: found.data.slice() } : null;
    }),
    copyLayer: vi.fn((sourceId: string, targetId: string) => {
      copyCalls += 1;
      if (options.failCopyOnCall === copyCalls) {
        const err = new Error('Out of graphics memory');
        err.name = 'TextureRefusedError';
        throw err;
      }
      const src = textures.get(sourceId);
      if (src) backups.set(targetId, { width: src.width, height: src.height, data: src.data.slice() });
    }),
    restoreLayer: vi.fn((sourceId: string, targetId: string) => {
      const bak = backups.get(sourceId);
      if (bak) textures.set(targetId, { width: bak.width, height: bak.height, data: bak.data.slice() });
    }),
    disposeLayer: vi.fn((layerId: string) => {
      textures.delete(layerId);
    }),
    disposeBackup: vi.fn((backupId: string) => {
      backups.delete(backupId);
    }),
    applyImage: vi.fn(),
  };

  if (options.withGpuRegionOps) {
    bridge.applySelectionCoverage = vi.fn((
      layerId: string,
      _kind: string,
      backupId: string,
      width: number,
      height: number,
      rect: { x: number; y: number; w: number; h: number },
      coverage: Uint8Array | null,
      color: readonly [number, number, number, number],
      erase: boolean,
    ) => {
      const dst = textures.get(layerId);
      const src = backups.get(backupId);
      if (!dst || !src || dst.width !== width || dst.height !== height) return false;
      for (let y = 0; y < rect.h; y += 1) {
        for (let x = 0; x < rect.w; x += 1) {
          const cov = coverage ? coverage[y * rect.w + x]! : 255;
          const off = ((rect.y + y) * width + (rect.x + x)) * 4;
          if (cov === 0) {
            dst.data[off] = src.data[off]!;
            dst.data[off + 1] = src.data[off + 1]!;
            dst.data[off + 2] = src.data[off + 2]!;
            dst.data[off + 3] = src.data[off + 3]!;
          } else if (erase) {
            dst.data[off] = src.data[off]!;
            dst.data[off + 1] = src.data[off + 1]!;
            dst.data[off + 2] = src.data[off + 2]!;
            dst.data[off + 3] = 0;
          } else {
            dst.data[off] = Math.round(color[0] * 255);
            dst.data[off + 1] = Math.round(color[1] * 255);
            dst.data[off + 2] = Math.round(color[2] * 255);
            dst.data[off + 3] = Math.round(color[3] * 255);
          }
        }
      }
      return true;
    });
    bridge.applyImageRegion = vi.fn((
      layerId: string,
      _kind: string,
      _sourceId: string,
      width: number,
      height: number,
      rect: { x: number; y: number; w: number; h: number },
      pixels: Uint8Array,
    ) => {
      const dst = textures.get(layerId);
      if (!dst || dst.width !== width || dst.height !== height) return false;
      for (let y = 0; y < rect.h; y += 1) {
        const dstOff = ((rect.y + y) * width + rect.x) * 4;
        const srcOff = y * rect.w * 4;
        dst.data.set(pixels.subarray(srcOff, srcOff + rect.w * 4), dstOff);
      }
      return true;
    });
  }

  return { bridge: bridge as unknown as LayerResourceBridge, textures, backups };
}

describe('hidePrivateDetailsCommit', () => {
  beforeEach(() => {
    useEditorStore.getState().clearHistory();
  });

  it('adds one "Hidden details" layer via compact tiles and reverts cleanly in one step of Undo', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Background', width: 64, height: 64 });
    const doc = createDocument({ name: 'party.jpg', width: 64, height: 64, layers: [base], activeLayerId: base.id });
    const photo = makePhoto(64, 64, 180, 120, 90);
    const { bridge, textures } = createMemoryBridge({ [base.id]: photo }, { withGpuRegionOps: true });
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: bridge });

    const actions = { sampleMergedPixels: vi.fn(() => photo), showToast: vi.fn() } as unknown as CanvasActions;
    const regions: HidePrivateRegion[] = [{
      id: 'r1',
      kind: 'face',
      status: 'hidden',
      rect: { x: 16, y: 16, w: 24, h: 24 },
      seed: 42,
    }];

    const ok = await commitHiddenDetailsToDocument({
      doc,
      actions,
      preview: photo,
      regions,
      style: 'blocks',
      removeFromProject: false,
      worker: makeFakeWorker(),
      signal: new AbortController().signal,
    });
    expect(ok).toBe(true);
    expect(bridge.applyImageRegion).toHaveBeenCalledTimes(1);

    const after = useEditorStore.getState().document!;
    expect(after.layers).toHaveLength(2);
    const hiddenLayer = after.layers[1]!;
    expect(hiddenLayer.name).toBe(HIDE_PRIVATE_LAYER_NAME);
    expect(after.activeLayerId).toBe(hiddenLayer.id);
    expect(textures.has(hiddenLayer.id)).toBe(true);
    expect(textures.get(base.id)!.data).toEqual(photo.data);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.map((l) => l.id)).toEqual([base.id]);
    expect(textures.has(hiddenLayer.id)).toBe(false);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(2);
    expect(textures.has(hiddenLayer.id)).toBe(true);
  });

  it('erases rotated (radians) and perspective-warped layers at the exact displayed pixels without full-frame CPU readback', async () => {
    // 90-degree rotated 100x100 layer: source (20, 10) -> displayed document (89.5, 20.5) inside hidden [80..98, 10..28].
    // Innocent source (85, 15) -> displayed document (84.5, 85.5) outside hidden box.
    const rotated = {
      ...createRasterLayer({ id: 'rot', name: 'Rotated', width: 100, height: 100 }),
      rotation: Math.PI / 2,
    };
    // Perspective quad mapping source [0..100, 0..100] to the flipped/shifted quad [100..200, 0..100] horizontally mirrored.
    const warped = {
      ...createRasterLayer({ id: 'quad', name: 'Warped', width: 100, height: 100 }),
      quad: {
        corners: [
          { x: 200, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 200, y: 100 },
        ] as const,
      },
    };
    const doc = createDocument({
      name: 'transforms.gimpshop',
      width: 200,
      height: 100,
      layers: [rotated, warped],
      activeLayerId: rotated.id,
    });
    const rotPixels = makePhoto(100, 100, 10, 200, 30);
    const quadPixels = makePhoto(100, 100, 40, 120, 220);
    const preview = makePhoto(200, 100, 50, 50, 50);
    const { bridge, textures } = createMemoryBridge(
      { [rotated.id]: rotPixels, [warped.id]: quadPixels },
      { withGpuRegionOps: true },
    );
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: bridge });

    const ok = await commitHiddenDetailsToDocument({
      doc,
      actions: { sampleMergedPixels: vi.fn(() => preview), showToast: vi.fn() } as unknown as CanvasActions,
      preview,
      regions: [
        { id: 'r-rot', kind: 'box', status: 'hidden', rect: { x: 80, y: 10, w: 18, h: 18 }, seed: 1 },
        // Under horizontal mirror quad [200..100], document [102..120, 10..28] maps to source x in [80..98], y in [10..28].
        { id: 'r-quad', kind: 'box', status: 'hidden', rect: { x: 102, y: 10, w: 18, h: 18 }, seed: 2 },
      ],
      style: 'solid',
      removeFromProject: true,
      worker: makeFakeWorker(),
      signal: new AbortController().signal,
    });
    expect(ok).toBe(true);

    // GPU scissored erasure must never call full-frame CPU readback or synchronous replaceLayerPixelsChecked.
    expect(bridge.readLayerPixelsAsync).not.toHaveBeenCalled();
    expect(bridge.replaceLayerPixelsChecked).not.toHaveBeenCalled();
    expect(bridge.applySelectionCoverage).toHaveBeenCalled();

    // Rotated layer: source (20, 10) erased to [0, 0, 0, 0]; innocent source (85, 15) stays [10, 200, 30, 255].
    const rotOut = textures.get(rotated.id)!.data;
    const hitRot = (10 * 100 + 20) * 4;
    const safeRot = (15 * 100 + 85) * 4;
    expect(Array.from(rotOut.subarray(hitRot, hitRot + 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(rotOut.subarray(safeRot, safeRot + 4))).toEqual([10, 200, 30, 255]);

    // Quad-warped layer: source (90, 18) (displayed at x=110, y=18) erased to [0, 0, 0, 0]; source (10, 18) untouched.
    const quadOut = textures.get(warped.id)!.data;
    const hitQuad = (18 * 100 + 90) * 4;
    const safeQuad = (18 * 100 + 10) * 4;
    expect(Array.from(quadOut.subarray(hitQuad, hitQuad + 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(quadOut.subarray(safeQuad, safeQuad + 4))).toEqual([40, 120, 220, 255]);
  });

  it('restores live layer pixels and disposes backups if GPU copyLayer throws TextureRefusedError mid-commit', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Photo', width: 64, height: 64 });
    const doc = createDocument({ name: 'oom.jpg', width: 64, height: 64, layers: [base], activeLayerId: base.id });
    const photo = makePhoto(64, 64, 150, 80, 40);
    // 1st copyLayer succeeds (beforeId), then live layer is mutated, then 2nd copyLayer (afterId) throws TextureRefusedError.
    const { bridge, textures, backups } = createMemoryBridge(
      { [base.id]: photo },
      { withGpuRegionOps: true, failCopyOnCall: 2 },
    );
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: bridge });

    await expect(commitHiddenDetailsToDocument({
      doc,
      actions: { sampleMergedPixels: vi.fn(() => photo), showToast: vi.fn() } as unknown as CanvasActions,
      preview: photo,
      regions: [{ id: 'r1', kind: 'box', status: 'hidden', rect: { x: 10, y: 10, w: 20, h: 20 }, seed: 5 }],
      style: 'solid',
      removeFromProject: true,
      worker: makeFakeWorker(),
      signal: new AbortController().signal,
    })).rejects.toThrow(/graphics memory/i);

    // Live layer pixels must be fully restored to original photo, with zero leaked backups and zero history entries.
    expect(textures.get(base.id)!.data).toEqual(photo.data);
    expect(backups.size).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(doc);
  });

  it('tests per-region tiles instead of union box: spares untouched center text/Smart Object/vector and cleans hit ones (restoring all on Undo)', async () => {
    const safeSourceId = 'embedded-safe-source';
    const hitSourceId = 'embedded-hit-source';
    const safeSmart = {
      ...createRasterLayer({ id: 'safe-smart', name: 'Center Logo', width: 40, height: 40, offset: { x: 80, y: 80 } }),
      smartObject: { version: 1 as const, originalSourceId: safeSourceId, name: 'logo.png' },
    };
    const hitSmart = {
      ...createRasterLayer({ id: 'hit-smart', name: 'Corner Photo', width: 40, height: 40, offset: { x: 0, y: 0 } }),
      smartObject: { version: 1 as const, originalSourceId: hitSourceId, name: 'corner.png' },
    };
    const safeText = {
      ...createRasterLayer({ id: 'safe-txt', name: 'Public Caption', width: 40, height: 20, offset: { x: 80, y: 80 } }),
      text: {
        content: 'Public title',
        fontFamily: 'Inter',
        fontSize: 14,
        color: '#000000',
        bold: false,
        italic: false,
        align: 'left' as const,
        lineHeight: 1.2,
        letterSpacing: 0,
        x: 80,
        y: 80,
        paragraphs: [{ index: 0, style: { spaceAfter: 4 } }],
      },
    };
    const hitText = {
      ...createRasterLayer({ id: 'hit-txt', name: '742 Maple Street', width: 30, height: 20, offset: { x: 170, y: 175 } }),
      text: {
        content: '742 Maple Street',
        fontFamily: 'Inter',
        fontSize: 14,
        color: '#000000',
        bold: false,
        italic: false,
        align: 'left' as const,
        lineHeight: 1.2,
        letterSpacing: 0,
        x: 170,
        y: 175,
        paragraphs: [{ index: 0, style: { spaceAfter: 6 } }],
      },
    };
    const safeVector = {
      ...createRasterLayer({ id: 'safe-vec', name: 'Center Shape', width: 30, height: 30, offset: { x: 85, y: 85 } }),
      vector: { kind: 'rectangle' as const, x: 0, y: 0, width: 30, height: 30, fill: '#ffffff' } as unknown as Layer['vector'],
    };
    const hitVector = {
      ...createRasterLayer({ id: 'hit-vec', name: 'Corner Shape', width: 30, height: 30, offset: { x: 0, y: 0 } }),
      vector: { kind: 'rectangle' as const, x: 0, y: 0, width: 30, height: 30, fill: '#ff0000' } as unknown as Layer['vector'],
    };

    const doc = createDocument({
      name: 'corners.gimpshop',
      width: 200,
      height: 200,
      layers: [safeSmart, hitSmart, safeText, hitText, safeVector, hitVector],
      activeLayerId: hitSmart.id,
      originalEmbeddedSources: {
        [safeSourceId]: new Blob([new Uint8Array([1, 2])]),
        [hitSourceId]: new Blob([new Uint8Array([3, 4])]),
      },
    });
    const preview = makePhoto(200, 200, 120, 120, 120);
    const { bridge } = createMemoryBridge({
      [safeSmart.id]: makePhoto(40, 40, 20, 20, 20),
      [hitSmart.id]: makePhoto(40, 40, 20, 20, 20),
      [safeText.id]: makePhoto(40, 20, 20, 20, 20),
      [hitText.id]: makePhoto(30, 20, 20, 20, 20),
      [safeVector.id]: makePhoto(30, 30, 20, 20, 20),
      [hitVector.id]: makePhoto(30, 30, 20, 20, 20),
    }, { withGpuRegionOps: true });
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: bridge });

    const ok = await commitHiddenDetailsToDocument({
      doc,
      actions: { sampleMergedPixels: vi.fn(() => preview), showToast: vi.fn() } as unknown as CanvasActions,
      preview,
      regions: [
        { id: 'c1', kind: 'box', status: 'hidden', rect: { x: 2, y: 2, w: 16, h: 16 }, seed: 10 },
        { id: 'c2', kind: 'box', status: 'hidden', rect: { x: 180, y: 180, w: 16, h: 16 }, seed: 20 },
      ],
      style: 'solid',
      removeFromProject: true,
      worker: makeFakeWorker(),
      signal: new AbortController().signal,
    });
    expect(ok).toBe(true);

    const after = useEditorStore.getState().document!;
    const byId = (id: string) => after.layers.find((l) => l.id === id)!;

    // Untouched center layers are completely preserved despite sitting inside the combined union bounding box.
    expect(byId('safe-smart').smartObject?.originalSourceId).toBe(safeSourceId);
    expect(Object.keys(after.originalEmbeddedSources)).toEqual([safeSourceId]);
    expect(byId('safe-txt').text?.content).toBe('Public title');
    expect(byId('safe-txt').text?.paragraphs).toHaveLength(1);
    expect(byId('safe-txt').visible).toBe(true);
    expect(byId('safe-vec').vector).toBeDefined();

    // Hit corner layers are stripped cleanly: text loses content, paragraphs, and private layer name; smartObject & vector detached.
    expect(byId('hit-smart').smartObject).toBeUndefined();
    expect(byId('hit-txt').text?.content).toBe('');
    expect(byId('hit-txt').text?.paragraphs).toBeUndefined();
    expect(byId('hit-txt').name).not.toContain('Maple');
    expect(byId('hit-txt').visible).toBe(false);
    expect(byId('hit-vec').vector).toBeUndefined();

    // One step of Undo restores every layer and embedded source atomically.
    useEditorStore.getState().undo();
    const undone = useEditorStore.getState().document!;
    const undoneById = (id: string) => undone.layers.find((l) => l.id === id)!;
    expect(undoneById('hit-smart').smartObject?.originalSourceId).toBe(hitSourceId);
    expect(Object.keys(undone.originalEmbeddedSources).sort()).toEqual([hitSourceId, safeSourceId]);
    expect(undoneById('hit-txt').text?.content).toBe('742 Maple Street');
    expect(undoneById('hit-txt').text?.paragraphs).toHaveLength(1);
    expect(undoneById('hit-txt').name).toBe('742 Maple Street');
    expect(undoneById('hit-vec').vector).toBeDefined();
  });

  it('leaves nothing behind when cancelled before commit', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Background', width: 64, height: 64 });
    const doc = createDocument({ name: 'car.jpg', width: 64, height: 64, layers: [base], activeLayerId: base.id });
    const photo = makePhoto(64, 64, 90, 95, 100);
    const { bridge, textures, backups } = createMemoryBridge({ [base.id]: photo }, { withGpuRegionOps: true });
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: bridge });

    const controller = new AbortController();
    const worker = {
      renderFull: vi.fn(async () => {
        controller.abort();
        throw new DOMException('Cancelled', 'AbortError');
      }),
    } as unknown as HidePrivateDetailsWorkerClient;

    await expect(commitHiddenDetailsToDocument({
      doc,
      actions: { sampleMergedPixels: vi.fn(() => photo), showToast: vi.fn() } as unknown as CanvasActions,
      preview: photo,
      regions: [{ id: 'r1', kind: 'plate', status: 'hidden', rect: { x: 8, y: 8, w: 32, h: 12 }, seed: 7 }],
      style: 'blocks',
      removeFromProject: true,
      worker,
      signal: controller.signal,
    })).rejects.toThrow();

    expect(useEditorStore.getState().document).toBe(doc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(textures.size).toBe(1);
    expect(backups.size).toBe(0);
  });
});
