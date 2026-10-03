// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { ExportSourceChangedError } from '@/lib/export/exportSource';
import * as exportEncode from '@/lib/export/encode';
import type { Document as EditorDocument } from '@/model/Document';

import { useCompositeExport, type CompositeExportPorts, type ReviewedExportRecord } from './useCompositeExport';

// The browser-download boundary is the one irreversible side effect in this
// family; jsdom cannot perform it, so it is observed rather than performed.
const downloadBlob = vi.fn();
vi.mock('@/lib/export/encode', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(),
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
    rememberRecentFile: vi.fn(),
    reviewedExportSourceFitsBound: () => true,
    reviewedExportsRef: { current: new Map<string, ReviewedExportRecord>() },
    showToast: vi.fn(),
    ...overrides,
  };
}

function preparedRecord(previewUrl: string | null): ReviewedExportRecord {
  const expectedDocument = { id: 'doc-1', revision: 7 } as unknown as EditorDocument;
  return { blob: new Blob(['x']), consumed: false, digest: 'digest-1', expectedDocument, expectedRevision: 7, fileName: 'shot.png', previewUrl };
}

describe('useCompositeExport', () => {
  it('refuses an interactive export with no engine, toasting the exact sentence and rejecting with it', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ showToast })));

    await expect(result.current.exportComposite({ format: 'png', quality: 1 }))
      .rejects.toThrow('The canvas export engine is still starting. Try again in a moment.');
    expect(showToast).toHaveBeenCalledWith('The canvas export engine is still starting. Try again in a moment.', 'error');
  });

  it('swallows that rejection for the menu s quick PNG export, which has no dialog to keep open', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => useCompositeExport(ports({ showToast })));

    await expect(result.current.quickExportPng()).resolves.toBeUndefined();
    expect(showToast).toHaveBeenCalledWith('The canvas export engine is still starting. Try again in a moment.', 'error');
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
