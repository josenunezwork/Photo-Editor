import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PanoramaWorkerClient } from '@/lib/panorama/panoramaWorkerClient';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { createPanoramaDocument } from './panoramaDocument';

describe('opening a finished panorama', () => {
  afterEach(() => {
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
});
