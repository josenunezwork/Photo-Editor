// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CLIPBOARD_COPY_IMAGE_COPY, CLIPBOARD_SELECTION_COPY } from '@/lib/clipboard/clipboardImage';
import type { CompositeExportPorts } from './useCompositeExport';
import { useCompositeExport } from './useCompositeExport';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const lazy = vi.hoisted(() => ({ evaluated: vi.fn(), create: vi.fn() }));
vi.mock('./compositeExportActions', () => {
  lazy.evaluated();
  return { createCompositeExportActions: lazy.create };
});

function ports(): CompositeExportPorts {
  return {
    compositorRef: { current: null }, consumedReviewedExportsRef: { current: new Set() },
    reviewedExportsRef: { current: new Map() }, rememberRecentFile: vi.fn(), showToast: vi.fn(),
    compositeSnapshotIdentityMatches: () => true, reviewedExportSourceFitsBound: () => true,
    hasInlineTextDraft: () => false,
  };
}

describe('composite export first use', () => {
  it('keeps the runtime unloaded for mount, capability checks and release, then shares the first import', async () => {
    const runCompositeExport = vi.fn().mockResolvedValue(undefined);
    lazy.create.mockReturnValue({ runCompositeExport });
    const { result } = renderHook(() => useCompositeExport(ports()));
    expect(result.current.deepColorExportAvailable()).toBe(false);
    result.current.discardPreparedExport('absent');
    expect(lazy.evaluated).not.toHaveBeenCalled();
    expect(lazy.create).not.toHaveBeenCalled();

    const first = result.current.exportComposite({ format: 'png', quality: 1 });
    const second = result.current.exportComposite({ format: 'png', quality: 1 });
    await Promise.all([first, second]);
    expect(lazy.evaluated).toHaveBeenCalledOnce();
    expect(lazy.create).toHaveBeenCalledOnce();
    expect(runCompositeExport).toHaveBeenCalledTimes(2);
  });

  it('binds an export to the document that owned its gesture before the import yields', async () => {
    const before = createBlankDocument(4, 4);
    const after = createBlankDocument(8, 8);
    useEditorStore.setState({ document: before });
    const runCompositeExport = vi.fn().mockResolvedValue(undefined);
    lazy.create.mockReturnValue({ runCompositeExport });
    const { result } = renderHook(() => useCompositeExport(ports()));
    const pending = result.current.exportComposite({ format: 'png', quality: 1 });
    useEditorStore.setState({ document: after });
    await pending;
    const request = runCompositeExport.mock.calls[0]?.[0];
    expect(request.sourceExpectation.document.deref()).toBe(before);
    expect(request.sourceExpectation.document.deref()).not.toBe(after);
    useEditorStore.setState({ document: null });
  });

  it.each([
    ['selection', CLIPBOARD_SELECTION_COPY.changed], [undefined, CLIPBOARD_COPY_IMAGE_COPY.changed],
  ] as const)('refuses to copy another photo if the source changes while the clipboard code loads (%s)', async (scope, message) => {
    const before = createBlankDocument(4, 4);
    const after = createBlankDocument(8, 8);
    useEditorStore.setState({ document: before });
    const copyCompositeToClipboard = vi.fn();
    lazy.create.mockReturnValue({ copyCompositeToClipboard });
    const copyPorts = ports();
    const { result } = renderHook(() => useCompositeExport(copyPorts));
    try {
      const pending = result.current.copyCompositeToClipboard(undefined, scope);
      useEditorStore.setState({ document: after });
      await pending;
      expect(copyCompositeToClipboard).not.toHaveBeenCalled();
      expect(copyPorts.showToast).toHaveBeenCalledWith(message, 'info');
    } finally {
      useEditorStore.setState({ document: null });
    }
  });
});
