import { describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { EXPORT_DELIVERY_COPY } from '@/lib/export/exportDeliveryOutcome';
import * as exportEncode from '@/lib/export/exportFormats';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { createCompositeExportActions } from './compositeExportActions';
import type { CompositeExportPorts, ReviewedExportRecord } from './useCompositeExport';

const downloadBlob = vi.fn();
vi.mock('@/lib/export/exportFormats', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  downloadBlob: (blob: Blob, fileName: string) => downloadBlob(blob, fileName),
}));

function deepPorts(width: number, height: number, selection = false) {
  const base = createBlankDocument(width, height, 'Deep');
  const document = selection
    ? { ...base, selection: createSelectionFromMask(width, height, new Float32Array(width * height).fill(1)) }
    : base;
  useEditorStore.getState().setDocument(document);
  const compositor = {
    deepColorReadbackSupported: vi.fn(() => true),
    readCompositePixelsSrgb16: vi.fn(() => ({ width, height, data: new Uint16Array(width * height * 4) })),
  };
  const ports: CompositeExportPorts = {
    compositeSnapshotIdentityMatches: () => true,
    compositorRef: { current: compositor as unknown as Compositor },
    consumedReviewedExportsRef: { current: new Set<string>() },
    hasInlineTextDraft: () => false,
    rememberRecentFile: vi.fn(),
    reviewedExportSourceFitsBound: () => true,
    reviewedExportsRef: { current: new Map<string, ReviewedExportRecord>() },
    showToast: vi.fn(),
  };
  return { compositor, actions: createCompositeExportActions(ports) };
}

describe('16-bit TIFF size refusal', () => {
  it.each([
    ['document', 'a long-edge resize', { resize: { mode: 'long-edge' as const, value: 2000 } }, false],
    ['document', 'a square size', { squareSize: 512 }, false],
    ['document', 'the web preset on a large image', { preset: 'web' as const }, false],
    ['selection', 'a percent resize', { resize: { mode: 'percent' as const, value: 50 }, scope: 'selection' as const }, true],
  ])('refuses %s scope with %s before reading the 16-bit pixels back', async (_scope, _label, size, selection) => {
    const { compositor, actions } = deepPorts(4000, 3000, selection);
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob').mockResolvedValue(new Blob(['12345']));
    downloadBlob.mockReset();
    try {
      const receipt = await actions.exportCompositeWithMetadata({ bitDepth: 16, format: 'tiff', fileName: 'final', quality: 1, ...size });
      expect(receipt).toMatchObject({ status: 'not-requested', reason: EXPORT_DELIVERY_COPY.deepNative });
      expect(compositor.readCompositePixelsSrgb16).not.toHaveBeenCalled();
      expect(encodeDeep).not.toHaveBeenCalled();
      expect(downloadBlob).not.toHaveBeenCalled();
    } finally {
      encodeDeep.mockRestore();
      useEditorStore.setState({ document: null });
    }
  });

  it('still reads back and writes a native-size 16-bit TIFF', async () => {
    const { compositor, actions } = deepPorts(40, 30);
    const encodeDeep = vi.spyOn(exportEncode, 'encodeDeepPixelsToBlob').mockResolvedValue(new Blob(['12345']));
    downloadBlob.mockReset();
    try {
      const receipt = await actions.exportCompositeWithMetadata({
        bitDepth: 16, format: 'tiff', fileName: 'final', quality: 1, preset: 'web', resize: { mode: 'long-edge', value: 40 },
      });
      expect(receipt).toMatchObject({ status: 'download-requested' });
      expect(compositor.readCompositePixelsSrgb16).toHaveBeenCalledOnce();
      expect(downloadBlob).toHaveBeenCalledOnce();
    } finally {
      encodeDeep.mockRestore();
      useEditorStore.setState({ document: null });
    }
  });
});

describe('browser toast preview action', () => {
  it('omits Show for TIFF so clicking the toast cannot trigger a second browser download', async () => {
    const base = createBlankDocument(4, 3, 'Photo');
    useEditorStore.getState().setDocument(base);
    const showToast = vi.fn();
    const compositor = { readCompositePixelsSrgb: () => ({ width: 4, height: 3, data: new Uint8Array(48) }) } as unknown as Compositor;
    const actions = createCompositeExportActions({
      compositeSnapshotIdentityMatches: () => true,
      compositorRef: { current: compositor },
      consumedReviewedExportsRef: { current: new Set<string>() },
      hasInlineTextDraft: () => false,
      rememberRecentFile: vi.fn(),
      reviewedExportSourceFitsBound: () => true,
      reviewedExportsRef: { current: new Map<string, ReviewedExportRecord>() },
      showToast,
    });
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['x'], { type: 'image/tiff' }));
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    try {
      await actions.exportCompositeWithMetadata({ format: 'tiff', fileName: 'Photo.tif', quality: 1 });
      expect(showToast.mock.lastCall?.[2]).toBeUndefined();
      expect(createUrl).not.toHaveBeenCalled();
    } finally {
      encode.mockRestore();
      createUrl.mockRestore();
      useEditorStore.setState({ document: null });
    }
  });
});
