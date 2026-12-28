import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PanoramaWorkerClient } from '@/lib/panorama/panoramaWorkerClient';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { createPanoramaDocument } from './panoramaDocument';

const mockRunSelectionFillWorker = vi.fn();
vi.mock('@/ui/canvas/pixelOps/selectionFillWorkerFactory', () => ({
  createSelectionFillWorker: vi.fn(),
  runSelectionFillWorker: (...args: unknown[]) => mockRunSelectionFillWorker(...args),
}));

describe('opening a finished panorama', () => {
  afterEach(() => {
    mockRunSelectionFillWorker.mockReset();
    useEditorStore.setState({ document: null, hubOpen: true, resourceBridge: null });
    useDocumentTabsStore.getState().publish([], null);
  });

  it('leaves nothing behind when it fails halfway', async () => {
    const left = new Set<string>();
    const applyImageRegion = vi.fn(() => applyImageRegion.mock.calls.length === 1);
    const bridge = {
      maxTextureSize: 8192,
      applyImageRegion,
      createLayer: vi.fn(({ id }: { id: string }) => { left.add(id); }),
      disposeLayer: vi.fn((id: string) => { left.delete(id); }),
    };
    useEditorStore.setState({
      document: null, hubOpen: true, resourceBridge: bridge as unknown as ReturnType<typeof useEditorStore.getState>['resourceBridge'],
    });
    useDocumentTabsStore.getState().publish([], 'tab-empty');
    const actions = {
      createNewDocument: vi.fn(async () => {
        const background = createRasterLayer({ name: 'Background', width: 1, height: 1 });
        left.add(background.id);
        const document = createDocument({ name: 'Untitled', width: 1, height: 1, layers: [background], activeLayerId: background.id });
        useEditorStore.setState({ document, hubOpen: false });
      }),
    } as unknown as CanvasActions;
    const client = {
      preview: vi.fn(async () => ({ sizeInfo: { finalWidth: 16, finalHeight: 8 } })),
      build: vi.fn(async (_view, onTile: Parameters<PanoramaWorkerClient['build']>[1]) => {
        for (const tileIndex of [0, 1]) onTile({ tileIndex, tileCount: 2, x: tileIndex * 8, y: 0, w: 8, h: 8 }, new Uint8Array(8 * 8 * 4));
      }),
    } as unknown as PanoramaWorkerClient;

    await expect(createPanoramaDocument({
      actions, client, name: 'Lake', onProgress: vi.fn(), signal: new AbortController().signal, view: { cropToRectangle: true, horizonTiltDeg: 0 },
    })).rejects.toThrow('Could not open the finished panorama.');

    expect(applyImageRegion).toHaveBeenCalledTimes(2);
    expect(left).toEqual(new Set());
    expect(useEditorStore.getState().document).toBeNull();
    expect(useEditorStore.getState().hubOpen).toBe(true);
  });

  it('yields between slow tiles and cleans up completely when cancelled mid-yield', async () => {
    const left = new Set<string>();
    let now = 0;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => { now += 15; return now; });
    try {
      const bridge = {
        maxTextureSize: 8192,
        applyImageRegion: vi.fn(() => true),
        createLayer: vi.fn(({ id }: { id: string }) => { left.add(id); }),
        disposeLayer: vi.fn((id: string) => { left.delete(id); }),
      };
      useEditorStore.setState({
        document: null, hubOpen: true, resourceBridge: bridge as unknown as ReturnType<typeof useEditorStore.getState>['resourceBridge'],
      });
      useDocumentTabsStore.getState().publish([], 'tab-empty');
      const actions = {
        createNewDocument: vi.fn(async () => {
          const background = createRasterLayer({ name: 'Background', width: 1, height: 1 });
          left.add(background.id);
          const document = createDocument({ name: 'Untitled', width: 1, height: 1, layers: [background], activeLayerId: background.id });
          useEditorStore.setState({ document, hubOpen: false });
        }),
      } as unknown as CanvasActions;
      const controller = new AbortController();
      const client = {
        preview: vi.fn(async () => ({ sizeInfo: { finalWidth: 16, finalHeight: 8 } })),
        build: vi.fn(async (_view, onTile: Parameters<PanoramaWorkerClient['build']>[1]) => {
          const pending = onTile({ tileIndex: 0, tileCount: 2, x: 0, y: 0, w: 8, h: 8 }, new Uint8Array(8 * 8 * 4));
          expect(pending).toBeInstanceOf(Promise);
          controller.abort();
          await pending;
        }),
      } as unknown as PanoramaWorkerClient;

      await expect(createPanoramaDocument({
        actions, client, name: 'Lake', onProgress: vi.fn(), signal: controller.signal, view: { cropToRectangle: true, horizonTiltDeg: 0 },
      })).rejects.toThrow('Cancelled');

      expect(left).toEqual(new Set());
      expect(useEditorStore.getState().document).toBeNull();
      expect(useEditorStore.getState().hubOpen).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('fills ragged borders in sRGB without full-layer GPU duplication, and rolls back on fill failure or cancel', async () => {
    const makeHarness = () => {
      const left = new Set<string>();
      const applyImageRegion = vi.fn(() => true);
      const copyLayer = vi.fn();
      const stageLayerBackup = vi.fn(() => true);
      const bridge = {
        maxTextureSize: 8192,
        applyImageRegion,
        copyLayer,
        stageLayerBackup,
        createLayer: vi.fn(({ id }: { id: string }) => { left.add(id); }),
        disposeLayer: vi.fn((id: string) => { left.delete(id); }),
      };
      useEditorStore.setState({
        document: null, hubOpen: true, resourceBridge: bridge as unknown as ReturnType<typeof useEditorStore.getState>['resourceBridge'],
      });
      useDocumentTabsStore.getState().publish([], 'tab-empty');
      const actions = {
        createNewDocument: vi.fn(async () => {
          const background = createRasterLayer({ name: 'Background', width: 1, height: 1 });
          left.add(background.id);
          const document = createDocument({ name: 'Untitled', width: 1, height: 1, layers: [background], activeLayerId: background.id });
          useEditorStore.setState({ document, hubOpen: false });
        }),
      } as unknown as CanvasActions;
      // 16x8 panorama: left 8x8 tile has empty top half, right 8x8 tile is completely unemitted (empty corner).
      const partialTile = new Uint8Array(8 * 8 * 4);
      for (let y = 4; y < 8; y += 1) {
        for (let x = 0; x < 8; x += 1) partialTile.set([180, 148, 112, 255], (y * 8 + x) * 4);
      }
      const client = {
        preview: vi.fn(async () => ({ sizeInfo: { finalWidth: 16, finalHeight: 8 } })),
        build: vi.fn(async (_view, onTile: Parameters<PanoramaWorkerClient['build']>[1]) => {
          await onTile({ tileIndex: 0, tileCount: 1, x: 0, y: 0, w: 8, h: 8 }, partialTile);
        }),
      } as unknown as PanoramaWorkerClient;
      return { actions, applyImageRegion, client, copyLayer, left, stageLayerBackup };
    };

    // 1. Success path: sRGB encoding on filled tiles, zero full-layer GPU backup, interior pixels preserved, empty border filled.
    mockRunSelectionFillWorker.mockImplementationOnce(async (_factory, input: { region: { w: number; h: number } }) => {
      const pixels = new Uint8ClampedArray(input.region.w * input.region.h * 4);
      for (let i = 0; i < pixels.length; i += 4) pixels.set([176, 144, 110, 255], i);
      return { kind: 'ok', pixels };
    });
    const ok = makeHarness();
    const created = await createPanoramaDocument({
      actions: ok.actions, client: ok.client, fillBorder: true, name: 'Wood', onProgress: vi.fn(),
      signal: new AbortController().signal, view: { cropToRectangle: false, horizonTiltDeg: 0 },
    });
    expect(created).toBe(true);
    expect(ok.copyLayer).not.toHaveBeenCalled();
    expect(ok.stageLayerBackup).not.toHaveBeenCalled();
    expect(ok.applyImageRegion).toHaveBeenCalledTimes(2);
    for (const call of ok.applyImageRegion.mock.calls as unknown[][]) {
      expect(call[8]).toBe(true);
      expect(call[9]).toBe('srgb');
      const uploaded = call[6] as Uint8Array;
      for (let i = 3; i < uploaded.length; i += 4) expect(uploaded[i]).toBe(255);
    }
    const leftUploaded = (ok.applyImageRegion.mock.calls as unknown[][])[0]![6] as Uint8Array;
    expect([...leftUploaded.slice(0, 4)]).toEqual([176, 144, 110, 255]);
    expect([...leftUploaded.slice((4 * 8) * 4, (4 * 8) * 4 + 4)]).toEqual([180, 148, 112, 255]);

    // 2. Worker failure rolls back cleanly instead of painting black corners.
    mockRunSelectionFillWorker.mockResolvedValueOnce({ kind: 'failed', reason: 'Out of memory' });
    const bad = makeHarness();
    await expect(createPanoramaDocument({
      actions: bad.actions, client: bad.client, fillBorder: true, name: 'Wood', onProgress: vi.fn(),
      signal: new AbortController().signal, view: { cropToRectangle: false, horizonTiltDeg: 0 },
    })).rejects.toThrow('Out of memory');
    expect(bad.left).toEqual(new Set());
    expect(useEditorStore.getState().document).toBeNull();
    expect(useEditorStore.getState().hubOpen).toBe(true);

    // 3. Cancellation during border fill rolls back cleanly.
    mockRunSelectionFillWorker.mockResolvedValueOnce({ kind: 'cancelled' });
    const cancelled = makeHarness();
    await expect(createPanoramaDocument({
      actions: cancelled.actions, client: cancelled.client, fillBorder: true, name: 'Wood', onProgress: vi.fn(),
      signal: new AbortController().signal, view: { cropToRectangle: false, horizonTiltDeg: 0 },
    })).rejects.toThrow('Cancelled');
    expect(cancelled.left).toEqual(new Set());
    expect(useEditorStore.getState().document).toBeNull();
    expect(useEditorStore.getState().hubOpen).toBe(true);
  });
});
