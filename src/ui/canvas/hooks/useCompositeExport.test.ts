// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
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
