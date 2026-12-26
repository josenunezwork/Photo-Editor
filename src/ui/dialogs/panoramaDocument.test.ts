import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodeTiff } from '@/lib/export/tiff';
import { parseExifFocalLength } from '@/lib/panorama/exifFocalLength';
import type {
  FullResStartInfo,
  FullResStreamCallbacks,
  PanoramaWorkerClient,
} from '@/lib/panorama/panoramaWorkerClient';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import {
  buildAndOpenStreamingPanorama,
  preparePanoramaPhotoFile,
} from './panoramaDocument';

/** Appends a minimal EXIF sub-IFD carrying FocalLengthIn35mmFilm to an uncompressed baseline TIFF. */
function injectExifFocalIntoTiff(baseTiff: Uint8Array, focal35mm: number): Uint8Array {
  const view = new DataView(baseTiff.buffer, baseTiff.byteOffset, baseTiff.byteLength);
  const le = baseTiff[0] === 0x49;
  const ifd0Off = view.getUint32(4, le);
  const entryCount = view.getUint16(ifd0Off, le);
  const nextIfdPos = ifd0Off + 2 + entryCount * 12;

  // Build an extended TIFF appending a new IFD0 (existing entries + ExifIFD tag 0x8769) and Exif sub-IFD.
  const newIfd0Off = (baseTiff.byteLength + 3) & ~3;
  const newIfd0Size = 2 + (entryCount + 1) * 12 + 4;
  const exifIfdOff = newIfd0Off + newIfd0Size;
  const exifIfdSize = 2 + 12 + 4;
  const out = new Uint8Array(exifIfdOff + exifIfdSize);
  out.set(baseTiff, 0);
  const dv = new DataView(out.buffer);
  // Point header IFD0 offset at newIfd0Off.
  dv.setUint32(4, newIfd0Off, le);
  dv.setUint16(newIfd0Off, entryCount + 1, le);
  out.set(baseTiff.subarray(ifd0Off + 2, nextIfdPos), newIfd0Off + 2);
  // Add ExifIFD pointer (tag 0x8769, LONG, count 1, value = exifIfdOff).
  const extraEntry = newIfd0Off + 2 + entryCount * 12;
  dv.setUint16(extraEntry, 0x8769, le);
  dv.setUint16(extraEntry + 2, 4, le);
  dv.setUint32(extraEntry + 4, 1, le);
  dv.setUint32(extraEntry + 8, exifIfdOff, le);
  dv.setUint32(extraEntry + 12, 0, le);
  // Exif sub-IFD: 1 entry (FocalLengthIn35mmFilm 0xA405, SHORT, count 1, value = focal35mm).
  dv.setUint16(exifIfdOff, 1, le);
  dv.setUint16(exifIfdOff + 2, 0xa405, le);
  dv.setUint16(exifIfdOff + 4, 3, le);
  dv.setUint32(exifIfdOff + 6, 1, le);
  dv.setUint16(exifIfdOff + 10, focal35mm, le);
  dv.setUint32(exifIfdOff + 14, 0, le);
  return out;
}

function makeFakeStreamClient(width = 16, height = 8, onTile?: (idx: number) => void): PanoramaWorkerClient {
  return {
    buildFullResStreaming: vi.fn(async (_opts, callbacks: FullResStreamCallbacks) => {
      const startInfo: FullResStartInfo = {
        width,
        height,
        baseTitle: 'Lake',
        tileCount: 2,
        sizeInfo: {
          nativeWidth: width,
          nativeHeight: height,
          finalWidth: width,
          finalHeight: height,
          wasReduced: false,
        },
      };
      const ok = await callbacks.onStart(startInfo);
      if (!ok) return { ...startInfo, peakTrackedBytes: 0, peakJsHeapBytes: null };
      onTile?.(0);
      await callbacks.onTile({ tileIndex: 0, tileCount: 2, x: 0, y: 0, w: Math.max(1, width >> 1), h: height, rgba: new Uint8Array(Math.max(1, width >> 1) * height * 4) });
      onTile?.(1);
      await callbacks.onTile({ tileIndex: 1, tileCount: 2, x: Math.max(1, width >> 1), y: 0, w: Math.max(1, width - (width >> 1)), h: height, rgba: new Uint8Array(Math.max(1, width - (width >> 1)) * height * 4) });
      return { ...startInfo, peakTrackedBytes: 1024, peakJsHeapBytes: null };
    }),
  } as unknown as PanoramaWorkerClient;
}

describe('panoramaDocument', () => {
  afterEach(() => {
    useEditorStore.setState({ document: null, hubOpen: true, resourceBridge: null });
    useDocumentTabsStore.getState().publish([], null);
  });

  it('preserves EXIF focal length in exifHeader when transcoding a TIFF photo to PNG', async () => {
    const w = 4;
    const h = 3;
    const rgba = new Uint8Array(w * h * 4).fill(200);
    const tiffWithExif = injectExifFocalIntoTiff(encodeTiff({ width: w, height: h, data: rgba }), 35);
    const tiffFile = new File([tiffWithExif as Uint8Array<ArrayBuffer>], 'mountain.tiff', { type: 'image/tiff' });

    const prepared = await preparePanoramaPhotoFile(tiffFile, new AbortController().signal);
    expect(prepared.file.type).toBe('image/png');
    expect(prepared.exifHeader).toBeDefined();
    // Transcoded PNG has no EXIF, while preserved exifHeader still yields exact 35mm focal length.
    expect(parseExifFocalLength(new Uint8Array(await prepared.file.arrayBuffer()), 4000, 3000)).toBeNull();
    const exif = parseExifFocalLength(new Uint8Array(prepared.exifHeader!), 4000, 3000);
    expect(exif?.focal35mm).toBe(35);
  });

  it('refuses before opening a placeholder tab when the panorama exceeds GPU maxTextureSize', async () => {
    const fakeBridge = {
      maxTextureSize: 4096,
      createLayer: vi.fn(),
      disposeLayer: vi.fn(),
      applyImageRegion: vi.fn(() => true),
    };
    useEditorStore.setState({
      document: null,
      hubOpen: true,
      resourceBridge: fakeBridge as unknown as ReturnType<typeof useEditorStore.getState>['resourceBridge'],
    });
    const actions = {
      ensureRendererReady: vi.fn(async () => undefined),
      createNewDocument: vi.fn(async () => undefined),
      closeDocumentTab: vi.fn(async () => undefined),
    } as unknown as CanvasActions;

    await expect(
      buildAndOpenStreamingPanorama({
        client: makeFakeStreamClient(5000, 1000),
        cropToRectangle: true,
        horizonTiltDeg: 0,
        actions,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/4,096/);
    expect(actions.createNewDocument).not.toHaveBeenCalled();
    expect(fakeBridge.applyImageRegion).not.toHaveBeenCalled();
    expect(useEditorStore.getState().hubOpen).toBe(true);
  });

  it('returns false without disturbing the active document when tab creation is refused', async () => {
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
      createLayer: vi.fn(),
      disposeLayer: vi.fn(),
      applyImageRegion: vi.fn(() => true),
    };
    useEditorStore.setState({
      document: existingDoc,
      hubOpen: false,
      resourceBridge: fakeBridge as unknown as ReturnType<typeof useEditorStore.getState>['resourceBridge'],
    });
    const actions = {
      ensureRendererReady: vi.fn(async () => undefined),
      createNewDocument: vi.fn(async () => undefined),
      closeDocumentTab: vi.fn(async () => undefined),
    } as unknown as CanvasActions;

    const opened = await buildAndOpenStreamingPanorama({
      client: makeFakeStreamClient(),
      cropToRectangle: true,
      horizonTiltDeg: 0,
      actions,
      signal: new AbortController().signal,
    });
    expect(opened).toBe(false);
    expect(useEditorStore.getState().document?.id).toBe(existingDoc.id);
    expect(fakeBridge.applyImageRegion).not.toHaveBeenCalled();
  });

  it('streams tiles into GPU layer via applyImageRegion and rolls back completely on mid-stream tile failure', async () => {
    const disposedIds: string[] = [];
    let tileCalls = 0;
    const fakeBridge = {
      maxTextureSize: 8192,
      createLayer: vi.fn(),
      disposeLayer: vi.fn((id: string) => { disposedIds.push(id); }),
      applyImageRegion: vi.fn(() => {
        tileCalls += 1;
        // Succeed on tile 0, fail on tile 1 to exercise mid-stream rollback.
        return tileCalls === 1;
      }),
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

    const fakeClient = {
      buildFullResStreaming: vi.fn(async (_opts, callbacks: FullResStreamCallbacks) => {
        const startInfo: FullResStartInfo = {
          width: 16,
          height: 8,
          baseTitle: 'StreamTest',
          tileCount: 2,
          sizeInfo: { nativeWidth: 16, nativeHeight: 8, finalWidth: 16, finalHeight: 8, wasReduced: false },
        };
        const ok = await callbacks.onStart(startInfo);
        if (!ok) {
          return { ...startInfo, peakTrackedBytes: 0, peakJsHeapBytes: null };
        }
        await callbacks.onTile({ tileIndex: 0, tileCount: 2, x: 0, y: 0, w: 8, h: 8, rgba: new Uint8Array(8 * 8 * 4) });
        await callbacks.onTile({ tileIndex: 1, tileCount: 2, x: 8, y: 0, w: 8, h: 8, rgba: new Uint8Array(8 * 8 * 4) });
        return { ...startInfo, peakTrackedBytes: 1024, peakJsHeapBytes: null };
      }),
    } as unknown as PanoramaWorkerClient;

    await expect(
      buildAndOpenStreamingPanorama({
        client: fakeClient,
        cropToRectangle: true,
        horizonTiltDeg: 0,
        actions,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();

    expect(fakeBridge.createLayer).toHaveBeenCalledTimes(1);
    expect(fakeBridge.applyImageRegion).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().document).toBeNull();
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(disposedIds).toContain(placeholderLayerId);
    expect(disposedIds.length).toBeGreaterThanOrEqual(2);
  });
});
