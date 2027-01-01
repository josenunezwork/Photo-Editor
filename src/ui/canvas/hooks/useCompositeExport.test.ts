// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { CLIPBOARD_COPY } from '@/lib/clipboard/clipboardCopy';
import { CLIPBOARD_COPY_IMAGE_COPY, CLIPBOARD_SELECTION_COPY } from '@/lib/clipboard/clipboardImage';
import { lastCopiedRegion, rememberCopiedRegion } from '@/lib/clipboard/pastePlacement';
import { registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { EXPORT_DELIVERY_COPY } from '@/lib/export/exportDeliveryOutcome';
import { ExportSourceChangedError } from '@/lib/export/exportSource';
import * as exportEncode from '@/lib/export/exportFormats';
import type { Document as EditorDocument } from '@/model/Document';

import { useCompositeExport, type CompositeExportPorts, type ReviewedExportRecord } from './useCompositeExport';

// The browser-download boundary is the one irreversible side effect in this
// family; jsdom cannot perform it, so it is observed rather than performed.
const downloadBlob = vi.fn();
vi.mock('@/lib/export/exportFormats', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  downloadBlob: (blob: Blob, fileName: string) => downloadBlob(blob, fileName),
}));

/**
 * These paths were unreachable from a unit test while they lived in
 * `CanvasView.tsx`: reaching them meant mounting the whole coordinator with a
 * WebGL2 compositor. As a hook with ports they are directly addressable, so the
 * export family's fail-closed refusals and its one-shot download ledger are now
 * covered by assertions rather than by reading (ADR 0068 §4.5).
 */
function ports(overrides: Partial<CompositeExportPorts> = {}): CompositeExportPorts {
  return {
    compositeSnapshotIdentityMatches: () => true,
    compositorRef: { current: null },
    consumedReviewedExportsRef: { current: new Set<string>() },
    hasInlineTextDraft: () => false,
    rememberRecentFile: vi.fn(),
    reviewedExportSourceFitsBound: () => true,
    reviewedExportsRef: { current: new Map<string, ReviewedExportRecord>() },
    showToast: vi.fn(),
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

/** A browser clipboard that takes the promised PNG the way Chromium and Safari do. */
function stubClipboard() {
  const held: Blob[] = [];
  const write = vi.fn(async (items: { items: Record<string, Promise<Blob>> }[]) => { held.push(await items[0]!.items['image/png']!); });
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { write } }));
  vi.stubGlobal('ClipboardItem', class { constructor(readonly items: Record<string, Promise<Blob>>) {} });
  return { held, write };
}

function preparedRecord(previewUrl: string | null): ReviewedExportRecord {
  const expectedDocument = { id: 'doc-1', revision: 7 } as unknown as EditorDocument;
  return { blob: new Blob(['x']), consumed: false, digest: 'digest-1', expectedDocument, expectedRevision: 7, fileName: 'shot.png', previewUrl };
}

describe('useCompositeExport', () => {
  it('copies the visible selection at native size with soft alpha and leaves the source intact', async () => {
    const document = {
      ...createBlankDocument(3, 2),
      selection: createSelectionFromMask(3, 2, new Float32Array([0, 0.5, 1, 0, 0, 0])),
    };
    useEditorStore.setState({ document });
    const history = useEditorStore.getState().history;
    const source = new Uint8Array([
      1, 2, 3, 255, 10, 20, 30, 200, 40, 50, 60, 128,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const compositor = {
      loadAsyncReadback: async () => true, readCompositePixelsSrgbAsync: vi.fn(async () => ({ width: 3, height: 2, data: source })),
    } as unknown as Compositor;
    const blob = new Blob(['selection'], { type: 'image/png' });
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(blob);
    const { held, write } = stubClipboard();
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef: { current: compositor } })));
    try {
      await result.current.copyCompositeToClipboard(undefined, 'selection');
      expect(encode).toHaveBeenCalledExactlyOnceWith({
        width: 2,
        height: 1,
        data: new Uint8Array([10, 20, 30, 100, 40, 50, 60, 128]),
      }, { format: 'png', quickPng: true, scale: 1 }, true);
      expect(write).toHaveBeenCalledOnce();
      expect(held).toEqual([blob]);
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history).toBe(history);

      encode.mockClear();
      await result.current.copyCompositeToClipboard(0.5);
      expect(encode.mock.calls[0]).toEqual([{ width: 2, height: 1, data: new Uint8Array([10, 20, 30, 100, 40, 50, 60, 128]) }, { format: 'png', quickPng: true, scale: 0.5 }, true]);
      expect(lastCopiedRegion()).toBeNull();

      encode.mockClear();
      await result.current.copyCompositeToClipboard();
      expect(encode.mock.calls[0]?.[0]).toMatchObject({ width: 2, height: 1 });
      expect(lastCopiedRegion()).toMatchObject({ documentId: document.id, x: 1, y: 0, w: 2, h: 1 });

      encode.mockClear();
      useEditorStore.setState({ document: { ...document, selection: null } });
      await result.current.copyCompositeToClipboard();
      expect(encode).toHaveBeenCalledExactlyOnceWith({ width: 3, height: 2, data: source }, { format: 'png', quickPng: true, scale: 1 }, true);
      expect(lastCopiedRegion()).toMatchObject({ x: 0, y: 0, w: 3, h: 2 });
    } finally {
      encode.mockRestore();
      vi.unstubAllGlobals();
      useEditorStore.setState({ document: null });
    }
  });

  it('copies the active layer alone from its visible bounds', async () => {
    const document = createBlankDocument(3, 2);
    useEditorStore.setState({ document: { ...document, layers: [...document.layers, createRasterLayer({ id: 'above', name: 'Above', width: 3, height: 2 })] } });
    const data = new Uint8Array(24);
    data.set([9, 8, 7, 128], 5 * 4);
    const read = vi.fn(async (_document: EditorDocument) => ({ width: 3, height: 2, data }));
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['x']));
    const { held } = stubClipboard();
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef: { current: { loadAsyncReadback: async () => true, readCompositePixelsSrgbAsync: read } as unknown as Compositor }, showToast })));
    try {
      await result.current.copyCompositeToClipboard(undefined, 'active-layer');
      expect(read.mock.calls[0]![0].layers.map((layer) => layer.id)).toEqual([document.activeLayerId]);
      expect(encode.mock.calls[0]![0]).toEqual({ width: 1, height: 1, data: new Uint8Array([9, 8, 7, 128]) });
      expect(lastCopiedRegion()).toMatchObject({ x: 2, y: 1, w: 1, h: 1 });
      expect(showToast).toHaveBeenLastCalledWith(CLIPBOARD_COPY_IMAGE_COPY.layerCopied, 'success');

      data.fill(0);
      held.length = 0;
      await result.current.copyCompositeToClipboard(undefined, 'active-layer');
      expect(held).toHaveLength(0);
      expect(showToast).toHaveBeenLastCalledWith(CLIPBOARD_COPY_IMAGE_COPY.layerTransparent, 'info');
    } finally {
      encode.mockRestore();
      vi.unstubAllGlobals();
      useEditorStore.setState({ document: null });
    }
  });

  it('says why a copy was refused and leaves the remembered place alone', async () => {
    const document = createBlankDocument(2, 1);
    useEditorStore.setState({ document: { ...document, selection: createSelectionFromMask(2, 1, new Float32Array([1, 0])) } });
    const data = new Uint8Array(8);
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['x']));
    const { held, write } = stubClipboard();
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({
      compositorRef: { current: { loadAsyncReadback: async () => true, readCompositePixelsSrgbAsync: async () => ({ width: 2, height: 1, data }) } as unknown as Compositor }, showToast,
    })));
    rememberCopiedRegion(null);
    try {
      await result.current.copyCompositeToClipboard();
      expect(showToast).toHaveBeenLastCalledWith(CLIPBOARD_SELECTION_COPY.transparent, 'info');
      expect(held).toHaveLength(0);

      data.fill(255);
      write.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
      await result.current.copyCompositeToClipboard();
      expect(showToast).toHaveBeenLastCalledWith(`${CLIPBOARD_COPY_IMAGE_COPY.failed} ${CLIPBOARD_COPY.permission}`, 'error');

      write.mockRejectedValueOnce(new Error('too big'));
      await result.current.copyCompositeToClipboard();
      expect(showToast).toHaveBeenLastCalledWith(`${CLIPBOARD_COPY_IMAGE_COPY.failed} ${CLIPBOARD_COPY_IMAGE_COPY.retry}`, 'error');
      expect(lastCopiedRegion()).toBeNull();
    } finally {
      encode.mockRestore();
      vi.unstubAllGlobals();
      useEditorStore.setState({ document: null });
    }
  });

  it('copies the picture as it was at the press when it is edited or closed before the read ends', async () => {
    const document = createBlankDocument(2, 1);
    useEditorStore.setState({ document });
    const reading = deferred<{ width: number; height: number; data: Uint8Array }>();
    const read = vi.fn((_document: EditorDocument) => reading.promise);
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['x']));
    const { held, write } = stubClipboard();
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef: { current: { loadAsyncReadback: async () => true, readCompositePixelsSrgbAsync: read } as unknown as Compositor }, showToast })));
    try {
      const copying = result.current.copyCompositeToClipboard();
      expect(write).toHaveBeenCalledOnce();
      const repeated = result.current.copyCompositeToClipboard();
      await vi.waitFor(() => { expect(read).toHaveBeenCalled(); });
      useEditorStore.setState({ document: null });
      const data = new Uint8Array(8).fill(255);
      reading.resolve({ width: 2, height: 1, data });
      await Promise.all([copying, repeated]);
      expect(read.mock.calls.map(([target]) => target)).toEqual([document]);
      expect(encode.mock.calls[0]![0].data).toBe(data);
      expect(held).toHaveLength(1);
      expect(showToast).toHaveBeenCalledOnce();

      // Edited after the press but before the read could start: refuse, never copy the later picture.
      useEditorStore.setState({ document });
      const late = result.current.copyCompositeToClipboard();
      useEditorStore.setState({ document: { ...document, revision: document.revision + 1 } });
      await late;
      expect(held).toHaveLength(1);
      expect(showToast).toHaveBeenLastCalledWith(CLIPBOARD_COPY_IMAGE_COPY.changed, 'info');
    } finally {
      encode.mockRestore();
      vi.unstubAllGlobals();
      useEditorStore.setState({ document: null });
    }
  });

  it('waits for a stroke just let go to finish by itself, and exports the photo with it', async () => {
    const half = createBlankDocument(2, 1);
    const whole = { ...half, revision: half.revision + 1 };
    useEditorStore.setState({ document: half });
    // Hurried, a heal ends without its last pass, for good.
    const hurry = vi.fn();
    const unregister = registerPendingRasterCommit(hurry);
    const read = vi.fn(async (_document: EditorDocument) => ({ width: 2, height: 1, data: new Uint8Array(8).fill(255) }));
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['x']));
    const compositor = { loadAsyncReadback: async () => true, readCompositePixelsSrgbAsync: read } as unknown as Compositor;
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef: { current: compositor } })));
    try {
      const exporting = result.current.runCompositeExport({ format: 'png', quality: 1 });
      useEditorStore.setState({ document: whole });
      unregister();
      await exporting;
      expect(read.mock.calls.map(([target]) => target)).toEqual([whole]);
      expect(hurry).not.toHaveBeenCalled();
    } finally {
      unregister();
      encode.mockRestore();
      useEditorStore.setState({ document: null });
    }
  });

  it('reads a bounded native region without encoding and discards canceled or stale readback', async () => {
    const document = createBlankDocument(6000, 4000);
    useEditorStore.setState({ document });
    const pixels = { width: 128, height: 128, data: new Uint8Array(128 * 128 * 4) };
    const read = vi.fn().mockResolvedValue(pixels);
    const compositor = { readCompositeRegionPixelsSrgbAsync: read } as unknown as Compositor;
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef: { current: compositor } })));
    const controller = new AbortController();
    const request = { document, revision: document.revision, signal: controller.signal, scope: 'document' as const,
      rect: { x: 128, y: 256, w: 128, h: 128 } };
    expect(await result.current.readExportPreviewPixels(request)).toBe(pixels);
    expect(read).toHaveBeenCalledWith(document, request.rect, controller.signal);
    read.mockImplementation(async () => { controller.abort(); return pixels; });
    expect(await result.current.readExportPreviewPixels(request)).toBeNull();
    read.mockClear();
    expect(await result.current.readExportPreviewPixels({ ...request, signal: new AbortController().signal, rect: { x: -1, y: 0, w: 128, h: 128 } })).toBeNull();
    expect(read).not.toHaveBeenCalled();
    useEditorStore.setState({ document: null });
  });

  it('reads a region beneath the adjustment layers without changing the open photo', async () => {
    const blank = createBlankDocument(8, 8);
    const document = { ...blank, layers: [...blank.layers, createAdjustmentLayer({ effects: [], height: 8, id: 'tone', name: 'Tone', width: 8 })] };
    useEditorStore.setState({ document });
    const pixels = { width: 8, height: 4, data: new Uint8Array(8 * 4 * 4) };
    const read = vi.fn().mockResolvedValue(pixels);
    const compositor = { readCompositeRegionPixelsSrgbAsync: read } as unknown as Compositor;
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef: { current: compositor } })));
    expect(await result.current.readExportPreviewPixels({ document, hideAdjustmentLayers: true, rect: { h: 4, w: 8, x: 0, y: 0 },
      revision: document.revision, scope: 'document', signal: new AbortController().signal })).toBe(pixels);
    expect(read.mock.calls[0]![0].layers.at(-1)).toMatchObject({ id: 'tone', visible: false });
    expect(useEditorStore.getState().document).toBe(document);
    expect(document.layers.at(-1)!.visible).toBe(true);
    useEditorStore.setState({ document: null });
  });

  it('files the finish notice without a card when the export dialog already shows the outcome', async () => {
    useEditorStore.setState({ document: createBlankDocument(3, 2) });
    const compositor = { readCompositePixelsSrgb: () => ({ width: 3, height: 2, data: new Uint8Array(24) }) } as unknown as Compositor;
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef: { current: compositor }, showToast })));
    try {
      await result.current.exportCompositeWithMetadata({ format: 'jpeg', quality: 0.9, fileName: 'a.jpg', outcomeShown: true });
      await result.current.exportCompositeWithMetadata({ format: 'jpeg', quality: 0.9, fileName: 'a.jpg' });
      expect(showToast.mock.calls.map(call => (call[4] as { quiet?: true } | undefined)?.quiet)).toEqual([true, undefined]);
    } finally { encode.mockRestore(); useEditorStore.setState({ document: null }); }
  });

  it.each([
    ['square too large to save', 20_000, 11_585, '11585 × 11585 px'],
    ['square that fits', 2000, 2000, null],
  ] as const)('Quick Export handles a stored %s and says when the size was reduced', async (_name, stored, used, reduced) => {
    useEditorStore.setState({ document: createBlankDocument(30, 20) });
    const compositor = { readCompositePixelsSrgb: () => ({ width: 30, height: 20, data: new Uint8Array(2400) }) } as unknown as Compositor;
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef: { current: compositor }, showToast })));
    try {
      await result.current.exportCompositeWithMetadata({
        format: 'jpeg', quality: 0.9, fileName: 'a.jpg', scale: stored / 30, squareSize: stored, reduceToFit: true,
      });
      expect(encode.mock.calls[0]![1]).toMatchObject({ scale: used / 30, squareSize: used });
      const said = showToast.mock.calls.map(([text]) => String(text)).join('\n');
      if (reduced) expect(said).toContain(`The size was reduced to ${reduced}`);
      else expect(said).not.toContain('reduced');
    } finally { encode.mockRestore(); useEditorStore.setState({ document: null }); }
  });

  it('refuses an interactive export with no engine, toasting the exact sentence and rejecting with it', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ showToast })));

    await expect(result.current.exportComposite({ format: 'png', quality: 1 }))
      .rejects.toThrow(EXPORT_DELIVERY_COPY.unavailable);
    expect(showToast).toHaveBeenCalledWith(EXPORT_DELIVERY_COPY.unavailable, 'error');
  });

  it('swallows that rejection for the menu s quick PNG export, which has no dialog to keep open', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ showToast })));

    await expect(result.current.quickExportPng()).resolves.toBeUndefined();
    expect(showToast).toHaveBeenCalledWith(EXPORT_DELIVERY_COPY.unavailable, 'error');
  });

  it('prepares nothing and says nothing when the engine is absent', async () => {
    const showToast = vi.fn();
    const reviewedExportsRef = { current: new Map<string, ReviewedExportRecord>() };
    const { result } = renderHook(() => useCompositeExport(ports({ reviewedExportsRef, showToast })));

    const prepared = await result.current.prepareReviewedExport({
      expectedDocument: { id: 'doc-1', revision: 7 } as unknown as EditorDocument,
      expectedRevision: 7,
      format: 'png',
      maxBytes: 1_000_000,
      maxPixels: 1_000_000,
      quality: 1,
    });

    // A preparation refusal is not a user-facing failure: the caller decides.
    expect(prepared).toBeNull();
    expect(showToast).not.toHaveBeenCalled();
    expect(reviewedExportsRef.current.size).toBe(0);
  });

  it('passes on the encoder’s WebP size refusal in its own words, to a recipe and to an agent', async () => {
    const source = createBlankDocument(30, 20);
    useEditorStore.setState({ document: source });
    const compositor = { readCompositePixelsSrgb: () => ({ width: 30, height: 20, data: new Uint8Array(2400) }) } as unknown as Compositor;
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockRejectedValue(new Error(EXPORT_DELIVERY_COPY.webpTooLarge));
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef: { current: compositor }, showToast })));
    try {
      await expect(result.current.exportComposite({ format: 'webp', quality: 0.9 })).rejects.toThrow(EXPORT_DELIVERY_COPY.webpTooLarge);
      expect(showToast).toHaveBeenCalledWith(EXPORT_DELIVERY_COPY.webpTooLarge, 'error', undefined, undefined, expect.objectContaining({ operation: expect.any(String) }));
      await expect(result.current.prepareReviewedExport({
        expectedDocument: source, expectedRevision: source.revision, format: 'webp', quality: 0.9, maxBytes: 1_000_000, maxPixels: 1_000_000,
      })).rejects.toThrow(EXPORT_DELIVERY_COPY.webpTooLarge);
    } finally { encode.mockRestore(); useEditorStore.setState({ document: null }); }
  });

  it('consumes a prepared handle exactly once, and reports the replay as consumed', async () => {
    const consumedReviewedExportsRef = { current: new Set<string>() };
    const reviewedExportsRef = { current: new Map<string, ReviewedExportRecord>([['handle-1', preparedRecord(null)]]) };
    const { result } = renderHook(() => useCompositeExport(ports({ consumedReviewedExportsRef, reviewedExportsRef })));

    const first = await result.current.downloadPreparedExport('handle-1');
    expect(first).toEqual({ status: 'download-requested', fileName: 'shot.png', digest: 'digest-1' });
    expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'shot.png');
    expect(reviewedExportsRef.current.size).toBe(0);
    expect(consumedReviewedExportsRef.current.has('handle-1')).toBe(true);

    const replay = await result.current.downloadPreparedExport('handle-1');
    expect(replay).toEqual({ status: 'consumed' });
  });

  it('reports a handle it never prepared as unavailable, not as consumed', async () => {
    const { result } = renderHook(() => useCompositeExport(ports()));

    expect(await result.current.downloadPreparedExport('handle-unknown')).toEqual({ status: 'unavailable' });
  });

  it('releases a discarded preparation s object URL without a download', () => {
    const revokeObjectURL = vi.fn();
    // jsdom does not implement object URLs at all; the family revokes one on
    // every release path, so the boundary is supplied for the assertion.
    const originalRevoke = URL.revokeObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    const consumedReviewedExportsRef = { current: new Set<string>() };
    const reviewedExportsRef = { current: new Map<string, ReviewedExportRecord>([['handle-1', preparedRecord('blob:preview-1')]]) };
    const { result } = renderHook(() => useCompositeExport(ports({ consumedReviewedExportsRef, reviewedExportsRef })));

    result.current.discardPreparedExport('handle-1');

    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
    expect(reviewedExportsRef.current.size).toBe(0);
    // A release is not a consumption: the handle stays replayable-free of the
    // one-shot ledger so a failed batch can be prepared again.
    expect(consumedReviewedExportsRef.current.size).toBe(0);
    URL.revokeObjectURL = originalRevoke;
  });

  it('reports the engine s deep-colour capability from the live compositor', () => {
    const compositorRef: { current: Compositor | null } = { current: { deepColorReadbackSupported: () => true } as unknown as Compositor };
    const { result, rerender } = renderHook(() => useCompositeExport(ports({ compositorRef })));

    expect(result.current.deepColorExportAvailable()).toBe(true);
    compositorRef.current = null;
    rerender();
    expect(result.current.deepColorExportAvailable()).toBe(false);
  });
});


describe('interactive export exact source refusal', () => {
  it.each([
    ['identity', 8], ['epoch', 8], ['retired', 8],
    ['identity', 16], ['epoch', 16], ['retired', 16], ['during-capability', 16],
  ] as const)('refuses %s drift before %i-bit readback or encoding', async (drift, bitDepth) => {
    const source = createBlankDocument(8, 8, 'Reviewed');
    useEditorStore.getState().setDocument(source);
    const state = useEditorStore.getState();
    const expectation = {
      document: new WeakRef(drift === 'identity' ? { ...source } : source),
      replacementEpoch: state.documentReplacementEpoch + (drift === 'epoch' ? 1 : 0),
      retired: drift === 'retired',
    };
    const compositor = {
      readCompositePixelsSrgb: vi.fn(), readCompositePixelsSrgb16: vi.fn(),
      deepColorReadbackSupported: vi.fn(() => {
        if (drift === 'during-capability') useEditorStore.getState().setDocument({ ...source });
        return true;
      }),
    };
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob');
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob');
    const beforeDownload = vi.fn();
    const rememberRecentFile = vi.fn();
    downloadBlob.mockClear();
    const { result } = renderHook(() => useCompositeExport(ports({
      compositorRef: { current: compositor as unknown as Compositor }, rememberRecentFile,
    })));
    try {
      await expect(result.current.exportCompositeWithMetadata({
        bitDepth, beforeDownload, format: bitDepth === 16 ? 'tiff' : 'png', quality: 1,
        sourceExpectation: expectation,
      })).resolves.toEqual({
        status: 'not-requested', fileName: 'Reviewed.' + (bitDepth === 16 ? 'tif' : 'png'),
        reason: EXPORT_DELIVERY_COPY.sourceChanged, sourceChanged: true,
      });
      await expect(result.current.runCompositeExport({
        bitDepth, beforeDownload, format: bitDepth === 16 ? 'tiff' : 'png', quality: 1,
        sourceExpectation: expectation,
      })).rejects.toBeInstanceOf(ExportSourceChangedError);
      expect(compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
      expect(compositor.readCompositePixelsSrgb16).not.toHaveBeenCalled();
      expect(encode).not.toHaveBeenCalled();
      expect(encodeDeep).not.toHaveBeenCalled();
      expect(beforeDownload).not.toHaveBeenCalled();
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(rememberRecentFile).not.toHaveBeenCalled();
    } finally {
      encode.mockRestore();
      encodeDeep.mockRestore();
    }
  });
});

describe('native export handoff evidence and byte limits', () => {
  function nativePorts() {
    const source = createBlankDocument(2, 1, 'Native');
    useEditorStore.getState().setDocument(source);
    const compositor = {
      deepColorReadbackSupported: vi.fn(() => true),
      readCompositePixelsSrgb: vi.fn(() => ({ width: 2, height: 1, data: new Uint8Array(8) })),
      readCompositePixelsSrgb16: vi.fn(() => ({ width: 2, height: 1, data: new Uint16Array(8) })),
    };
    const rememberRecentFile = vi.fn();
    const showToast = vi.fn();
    return { compositor, rememberRecentFile, showToast,
      ports: ports({ compositorRef: { current: compositor as unknown as Compositor }, rememberRecentFile, showToast }) };
  }

  it('leaves the visible text draft in place when Quick Export PNG is requested', async () => {
    const native = nativePorts();
    const before = useEditorStore.getState();
    const hasInlineTextDraft = vi.fn(() => true);
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['committed pixels']));
    downloadBlob.mockClear();
    const { result } = renderHook(() => useCompositeExport({ ...native.ports, hasInlineTextDraft }));
    try {
      await result.current.quickExportPng();
      expect(native.showToast).toHaveBeenCalledExactlyOnceWith(EXPORT_DELIVERY_COPY.activeTextEdit, 'error', undefined, undefined, expect.objectContaining({ operation: expect.any(String) }));
      expect(native.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
      expect(encode).not.toHaveBeenCalled();
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(native.rememberRecentFile).not.toHaveBeenCalled();
      expect(hasInlineTextDraft).toHaveBeenCalledExactlyOnceWith(before.document?.id);
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);

      hasInlineTextDraft.mockReturnValue(false);
      const blob = new Blob(['committed pixels']);
      encode.mockResolvedValue(blob);
      await result.current.quickExportPng();
      expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(blob, 'Native.png');
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
    } finally { encode.mockRestore(); }
  });

  it.each([8, 16] as const)('reports an active text edit before %i-bit readback in Export Image', async (bitDepth) => {
    const native = nativePorts();
    const hasInlineTextDraft = vi.fn(() => true);
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['committed pixels']));
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob').mockResolvedValue(new Blob(['committed pixels']));
    downloadBlob.mockClear();
    const { result } = renderHook(() => useCompositeExport({ ...native.ports, hasInlineTextDraft }));
    try {
      await expect(result.current.exportCompositeWithMetadata({ bitDepth, format: bitDepth === 16 ? 'tiff' : 'png', quality: 1 }))
        .resolves.toMatchObject({ status: 'not-requested', reason: EXPORT_DELIVERY_COPY.activeTextEdit });
      expect(hasInlineTextDraft).toHaveBeenCalledExactlyOnceWith(useEditorStore.getState().document?.id);
      expect(native.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
      expect(native.compositor.readCompositePixelsSrgb16).not.toHaveBeenCalled();
      expect(encode).not.toHaveBeenCalled();
      expect(encodeDeep).not.toHaveBeenCalled();
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(native.rememberRecentFile).not.toHaveBeenCalled();
      expect(native.showToast).not.toHaveBeenCalled();
    } finally { encode.mockRestore(); encodeDeep.mockRestore(); }
  });

  it.each([8, 16] as const)('refuses the %i-bit download when a text draft opens during export', async (bitDepth) => {
    const native = nativePorts();
    const before = useEditorStore.getState();
    const hasInlineTextDraft = vi.fn(() => false);
    const blob = new Blob(['committed pixels']);
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(blob);
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob').mockResolvedValue(blob);
    const beforeDownload = vi.fn(async () => { hasInlineTextDraft.mockReturnValue(true); });
    downloadBlob.mockClear();
    const { result } = renderHook(() => useCompositeExport({ ...native.ports, hasInlineTextDraft }));
    try {
      await expect(result.current.exportCompositeWithMetadata({ bitDepth, format: bitDepth === 16 ? 'tiff' : 'png', quality: 1, beforeDownload }))
        .resolves.toMatchObject({ status: 'not-requested', reason: EXPORT_DELIVERY_COPY.activeTextEdit });
      expect(bitDepth === 16 ? encodeDeep : encode).toHaveBeenCalledOnce();
      expect(beforeDownload).toHaveBeenCalledOnce();
      expect(hasInlineTextDraft).toHaveBeenCalledTimes(2);
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(native.rememberRecentFile).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
    } finally { encode.mockRestore(); encodeDeep.mockRestore(); }
  });

  it.each([8, 16] as const)('refuses an oversized %i-bit Blob before the external fence or browser handoff', async (bitDepth) => {
    const native = nativePorts();
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['12345']));
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob').mockResolvedValue(new Blob(['12345']));
    const beforeDownload = vi.fn();
    downloadBlob.mockReset();
    const { result } = renderHook(() => useCompositeExport(native.ports));
    try {
      const receipt = await result.current.exportCompositeWithMetadata({
        bitDepth, beforeDownload, format: bitDepth === 16 ? 'tiff' : 'png', fileName: 'final', quality: 0.82, maxBytes: 4,
      });
      expect(receipt).toEqual({ status: 'not-requested', fileName: bitDepth === 16 ? 'final.tif' : 'final.png',
        reason: EXPORT_DELIVERY_COPY.tooLarge(5, 4) });
      expect(bitDepth === 16 ? encodeDeep : encode).toHaveBeenCalledTimes(1);
      expect(beforeDownload).not.toHaveBeenCalled();
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(native.rememberRecentFile).not.toHaveBeenCalled();
      expect(native.showToast).not.toHaveBeenCalled();
    } finally { encode.mockRestore(); encodeDeep.mockRestore(); }
  });

  it.each([8, 16] as const)('reports the exact encoded bytes only after a successful %i-bit handoff', async (bitDepth) => {
    const native = nativePorts();
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['12345']));
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob').mockResolvedValue(new Blob(['12345']));
    downloadBlob.mockReset();
    const { result } = renderHook(() => useCompositeExport(native.ports));
    try {
      const receipt = await result.current.exportCompositeWithMetadata({
        bitDepth, format: bitDepth === 16 ? 'tiff' : 'png', fileName: 'final', quality: 0.82,
      });
      expect(receipt).toEqual({ status: 'download-requested', fileName: bitDepth === 16 ? 'final.tif' : 'final.png', byteSize: 5 });
      expect(downloadBlob).toHaveBeenCalledTimes(1);
    } finally { encode.mockRestore(); encodeDeep.mockRestore(); }
  });

  const privateMetadata = { author: 'Jane', copyright: '© 2026', description: 'Private' };

  it.each([
    ['strip-all', { metadataPolicy: 'strip-all' as const }, false],
    ['the web preset', { preset: 'web' as const }, false],
    ['keep', { metadataPolicy: 'keep' as const }, true],
    ['no policy', {}, true],
  ])('16-bit TIFF honours metadata policy %s', async (_label, policy, kept) => {
    const native = nativePorts();
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob').mockResolvedValue(new Blob(['12345']));
    downloadBlob.mockReset();
    const { result } = renderHook(() => useCompositeExport(native.ports));
    try {
      const receipt = await result.current.exportCompositeWithMetadata({
        bitDepth: 16, format: 'tiff', fileName: 'final', quality: 1, metadata: privateMetadata, ...policy,
      });
      expect(receipt).toMatchObject({ status: 'download-requested' });
      expect(encodeDeep).toHaveBeenCalledOnce();
      const options = encodeDeep.mock.calls[0]![1]!;
      if (kept) expect(options.metadata).toEqual(privateMetadata);
      else expect(options).not.toHaveProperty('metadata');
    } finally { encodeDeep.mockRestore(); }
  });

  it.each([
    ['a long-edge resize', { resize: { mode: 'long-edge' as const, value: 1 } }],
    ['a percent resize', { resize: { mode: 'percent' as const, value: 50 } }],
    ['a pixel resize', { resize: { mode: 'pixels' as const, width: 4, height: 2 } }],
    ['a square size', { squareSize: 8 }],
  ])('refuses %s on a 16-bit TIFF instead of silently writing native size', async (_label, size) => {
    const native = nativePorts();
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob').mockResolvedValue(new Blob(['12345']));
    downloadBlob.mockReset();
    const { result } = renderHook(() => useCompositeExport(native.ports));
    try {
      const receipt = await result.current.exportCompositeWithMetadata({ bitDepth: 16, format: 'tiff', fileName: 'final', quality: 1, ...size });
      expect(receipt).toMatchObject({ status: 'not-requested', reason: EXPORT_DELIVERY_COPY.deepNative });
      expect(encodeDeep).not.toHaveBeenCalled();
      expect(downloadBlob).not.toHaveBeenCalled();
    } finally { encodeDeep.mockRestore(); }
  });

  it.each([
    ['a 100% resize', { resize: { mode: 'percent' as const, value: 100 } }],
    ['a native long edge', { resize: { mode: 'long-edge' as const, value: 2 } }],
    ['native pixels', { resize: { mode: 'pixels' as const, width: 2, height: 1 } }],
    ['the web preset on a small image', { preset: 'web' as const }],
  ])('still writes a 16-bit TIFF for %s, which keeps the native size', async (_label, size) => {
    const native = nativePorts();
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob').mockResolvedValue(new Blob(['12345']));
    downloadBlob.mockReset();
    const { result } = renderHook(() => useCompositeExport(native.ports));
    try {
      const receipt = await result.current.exportCompositeWithMetadata({ bitDepth: 16, format: 'tiff', fileName: 'final', quality: 1, ...size });
      expect(receipt).toMatchObject({ status: 'download-requested' });
      expect(encodeDeep).toHaveBeenCalledOnce();
    } finally { encodeDeep.mockRestore(); }
  });

  it.each(['encode', 'fence', 'download', 'recent', 'toast'] as const)('shows recovery copy for a %s failure without losing native handoff evidence', async (phase) => {
    const native = nativePorts();
    const failure = new Error('Exact failure.');
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob');
    if (phase === 'encode') encode.mockRejectedValue(failure);
    else encode.mockResolvedValue(new Blob(['1234']));
    const beforeDownload = vi.fn(async () => { if (phase === 'fence') throw failure; });
    downloadBlob.mockReset();
    if (phase === 'download') downloadBlob.mockImplementation(() => { throw failure; });
    if (phase === 'recent') native.rememberRecentFile.mockImplementation(() => { throw failure; });
    if (phase === 'toast') native.showToast.mockImplementation(() => { throw failure; });
    const { result } = renderHook(() => useCompositeExport(native.ports));
    try {
      const receipt = await result.current.exportCompositeWithMetadata({ format: 'png', fileName: 'final', quality: 0.82, beforeDownload });
      expect(receipt).toEqual({
        status: phase === 'encode' || phase === 'fence' ? 'not-requested' : phase === 'download' ? 'request-unconfirmed' : 'download-requested',
        fileName: 'final.png', ...(phase === 'recent' || phase === 'toast' ? { byteSize: 4 } : {}),
        reason: phase === 'recent' || phase === 'toast' ? EXPORT_DELIVERY_COPY.publicationWarning
          : phase === 'download' ? EXPORT_DELIVERY_COPY.unconfirmed : EXPORT_DELIVERY_COPY.beforeDownload,
      });
      expect(downloadBlob).toHaveBeenCalledTimes(phase === 'encode' || phase === 'fence' ? 0 : 1);
      expect(native.rememberRecentFile).toHaveBeenCalledTimes(phase === 'recent' || phase === 'toast' ? 1 : 0);
    } finally { encode.mockRestore(); downloadBlob.mockReset(); }
  });

  it('awaits the external fence and preserves generic rejection rather than returning a human receipt', async () => {
    const native = nativePorts();
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['1234']));
    let refuse!: (reason: Error) => void;
    const fence = new Promise<void>((_resolve, reject) => { refuse = reject; });
    const beforeDownload = vi.fn(() => fence);
    downloadBlob.mockReset();
    const { result } = renderHook(() => useCompositeExport(native.ports));
    try {
      const running = result.current.exportComposite({ format: 'png', fileName: 'final', quality: 0.82, beforeDownload });
      const failure = new Error('The external fence retired.');
      const rejected = expect(running).rejects.toBe(failure);
      await vi.waitFor(() => expect(beforeDownload).toHaveBeenCalledTimes(1));
      expect(downloadBlob).not.toHaveBeenCalled();
      refuse(failure);
      await rejected;
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(native.rememberRecentFile).not.toHaveBeenCalled();
      expect(native.showToast).toHaveBeenCalledWith(EXPORT_DELIVERY_COPY.failed, 'error', undefined, undefined, expect.objectContaining({ operation: expect.any(String) }));
    } finally { encode.mockRestore(); }
  });

  it('reports the encoded size and skips download when a storage write refuses the export', async () => {
    const native = nativePorts();
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['1234']));
    const beforeDownload = vi.fn().mockRejectedValue(new DOMException('Injected quota refusal.', 'QuotaExceededError'));
    downloadBlob.mockReset();
    const before = useEditorStore.getState();
    const { result } = renderHook(() => useCompositeExport(native.ports));
    try {
      const receipt = await result.current.exportCompositeWithMetadata({ format: 'png', fileName: 'final', quality: 0.82, beforeDownload });
      expect(receipt).toMatchObject({
        status: 'not-requested',
        storageFull: true,
        reason: expect.stringMatching(/this file was not exported\..*Projects.*about 4 B needed/u),
      });
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(native.rememberRecentFile).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
    } finally { encode.mockRestore(); }
  });

  it('refuses preview readback and clipboard copy while the graphics context is lost, then succeeds once restored', async () => {
    const document = createBlankDocument(4, 3);
    useEditorStore.setState({ document });
    const pixels = { width: 4, height: 3, data: new Uint8Array(4 * 3 * 4).fill(255) };
    const read = vi.fn().mockResolvedValue(pixels);
    const readRegion = vi.fn().mockResolvedValue(pixels);
    const compositorRef = { current: { isContextLost: () => true, loadAsyncReadback: async () => true, readCompositePixelsSrgbAsync: read, readCompositeRegionPixelsSrgbAsync: readRegion } as unknown as Compositor };
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['png']));
    const { held } = stubClipboard();
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ compositorRef, showToast })));
    try {
      expect(await result.current.readExportPreviewPixels({ document, revision: document.revision, signal: new AbortController().signal, scope: 'document', rect: { x: 0, y: 0, w: 4, h: 3 } })).toBeNull();
      await result.current.copyCompositeToClipboard();
      expect(read).not.toHaveBeenCalled();
      expect(readRegion).not.toHaveBeenCalled();
      expect(held).toHaveLength(0);

      // Context restored with a fresh compositor.
      compositorRef.current = { isContextLost: () => false, loadAsyncReadback: async () => true, readCompositePixelsSrgbAsync: read, readCompositeRegionPixelsSrgbAsync: readRegion } as unknown as Compositor;
      expect(await result.current.readExportPreviewPixels({ document, revision: document.revision, signal: new AbortController().signal, scope: 'document', rect: { x: 0, y: 0, w: 4, h: 3 } })).toBe(pixels);
      await result.current.copyCompositeToClipboard();
      expect(held).toHaveLength(1);
    } finally {
      encode.mockRestore();
      vi.unstubAllGlobals();
      useEditorStore.setState({ document: null });
    }
  });
});
