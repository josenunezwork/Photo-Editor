import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodeTiff } from '@/lib/export/tiff';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import {
  basePointToRef,
  openCombinedGroupDocument,
  prepareGroupPhotoFile,
  refSpotToBase,
} from './combineGroupDocument';

function makeBuiltGroup(width = 8, height = 6) {
  const baseRgba = new Uint8Array(width * height * 4).fill(180);
  const patchPixels = new Uint8Array(4 * 4 * 4).fill(210);
  const maskAlpha8 = new Uint8Array(4 * 4).fill(255);
  return {
    width,
    height,
    baseName: 'GroupShot',
    baseRgba,
    layers: [
      {
        pickId: 'pick-1',
        shotIndex: 1,
        name: 'Shot2',
        x: 2,
        y: 1,
        width: 4,
        height: 4,
        pixels: patchPixels.buffer,
        maskAlpha8: maskAlpha8.buffer,
      },
    ],
  };
}

describe('combineGroupDocument', () => {
  afterEach(() => {
    useEditorStore.setState({ document: null, hubOpen: true, resourceBridge: null });
    useDocumentTabsStore.getState().publish([], null);
  });

  it('round-trips spots between reference and base frames even outside the reference bounds', () => {
    const angle = (1.8 * Math.PI) / 180;
    const scale = 1.02;
    const refToBase = { a: scale * Math.cos(angle), b: scale * Math.sin(angle), tx: 90, ty: -18.25 };
    // bx = 12 with tx = +90 maps outside the reference frame's left edge (x < 0), yet round-trips exactly.
    const mapped = basePointToRef(12, 950, refToBase, 2496, 1664, 2496, 1664);
    expect(mapped.x).toBeLessThan(0);
    const back = refSpotToBase(mapped.x, mapped.y, 120 / mapped.scale, refToBase, 2496, 1664, 2496, 1664);
    expect(back.x).toBeCloseTo(12, 6);
    expect(back.y).toBeCloseTo(950, 6);
    expect(back.radius).toBeCloseTo(120, 6);
  });

  it('converts classic TIFF photos into lossless PNG files with matching pixels', async () => {
    const w = 4;
    const h = 3;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = (i * 21) % 256;
      rgba[i * 4 + 1] = (i * 53 + 17) % 256;
      rgba[i * 4 + 2] = (i * 89 + 41) % 256;
      rgba[i * 4 + 3] = 255;
    }
    const tiffBytes = encodeTiff({ width: w, height: h, data: rgba });
    const tiffFile = new File([tiffBytes as Uint8Array<ArrayBuffer>], 'family.tiff', { type: 'image/tiff' });
    const controller = new AbortController();

    const prepared = await prepareGroupPhotoFile(tiffFile, controller.signal);
    expect(prepared.type).toBe('image/png');
    expect(prepared.name).toBe('family.tiff');

    const decoded = await decodePngPixels(new Uint8Array(await prepared.arrayBuffer()));
    expect(decoded.width).toBe(w);
    expect(decoded.height).toBe(h);
    expect(Array.from(decoded.data)).toEqual(Array.from(rgba));
  });

  it('returns false without throwing or disturbing the active photo when tab creation is refused', async () => {
    const existingLayer = createRasterLayer({ name: 'Existing', width: 20, height: 20 });
    const existingDoc = createDocument({
      name: 'Existing Photo',
      width: 20,
      height: 20,
      layers: [existingLayer],
      activeLayerId: existingLayer.id,
    });
    const fakeBridge = {
      maxTextureSize: 8192,
      disposeLayer: vi.fn(),
      installLayerPixelsChecked: vi.fn(() => true),
      createMask: vi.fn(),
      uploadMask: vi.fn(),
    };
    useEditorStore.setState({
      document: existingDoc,
      hubOpen: false,
      resourceBridge: fakeBridge as unknown as ReturnType<typeof useEditorStore.getState>['resourceBridge'],
    });

    const actions = {
      ensureRendererReady: vi.fn(async () => undefined),
      // Simulate refusal (e.g. open-tab limit or active canvas edit): leaves existingDoc untouched.
      createNewDocument: vi.fn(async () => undefined),
      closeDocumentTab: vi.fn(async () => undefined),
    } as unknown as CanvasActions;

    const opened = await openCombinedGroupDocument(makeBuiltGroup(), actions, new AbortController().signal);
    expect(opened).toBe(false);
    expect(useEditorStore.getState().document?.id).toBe(existingDoc.id);
    expect(fakeBridge.installLayerPixelsChecked).not.toHaveBeenCalled();
  });

  it('restores hubOpen and cleans up placeholder and partial textures on install failure from Start', async () => {
    const disposedIds: string[] = [];
    let callCount = 0;
    const fakeBridge = {
      maxTextureSize: 8192,
      disposeLayer: vi.fn((id: string) => { disposedIds.push(id); }),
      installLayerPixelsChecked: vi.fn(() => {
        callCount += 1;
        // Base layer installs, then taken-part layer fails.
        return callCount === 1;
      }),
      createMask: vi.fn(),
      uploadMask: vi.fn(),
    };
    useEditorStore.setState({
      document: null,
      hubOpen: true,
      resourceBridge: fakeBridge as unknown as ReturnType<typeof useEditorStore.getState>['resourceBridge'],
    });
    useDocumentTabsStore.getState().publish([], 'tab-empty');

    let placeholderLayerId = '';
    const actions = {
      ensureRendererReady: vi.fn(async () => undefined),
      createNewDocument: vi.fn(async () => {
        const bg = createRasterLayer({ name: 'Background', width: 1, height: 1 });
        placeholderLayerId = bg.id;
        const placeholder = createDocument({ name: 'Untitled', width: 1, height: 1, layers: [bg], activeLayerId: bg.id });
        useEditorStore.setState({ document: placeholder, hubOpen: false });
      }),
      closeDocumentTab: vi.fn(async () => undefined),
    } as unknown as CanvasActions;

    await expect(
      openCombinedGroupDocument(makeBuiltGroup(), actions, new AbortController().signal),
    ).rejects.toThrow();

    expect(useEditorStore.getState().document).toBeNull();
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(disposedIds).toContain(placeholderLayerId);
    expect(disposedIds.length).toBeGreaterThanOrEqual(2);
  });
});
