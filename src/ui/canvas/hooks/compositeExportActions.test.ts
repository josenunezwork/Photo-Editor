import { describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { clearPendingFastPasteCopy, pendingFastPasteCopy, type FastPasteSource } from '@/lib/clipboard/clipboardFastPaste';
import { EXPORT_DELIVERY_COPY } from '@/lib/export/exportDeliveryOutcome';
import * as exportEncode from '@/lib/export/exportFormats';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer, normalizeBlendIf, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { createCompositeExportActions } from './compositeExportActions';
import type { HeldLayers } from './pasteCopiedLayers';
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

describe('fast-paste publishing rules in prepareClipboardCopy', () => {
  function copyHarness(layers: Layer[], textureSize = { width: 40, height: 30 }) {
    const base = createBlankDocument(40, 30, 'Photo');
    const doc = { ...base, layers, activeLayerId: layers[0]?.id ?? null };
    useEditorStore.getState().setDocument(doc);
    const readPixels = { width: 40, height: 30, data: new Uint8Array(40 * 30 * 4).fill(255) };
    const compositor = {
      getSourceRevision: vi.fn(() => 7),
      readCompositePixelsSrgbAsync: vi.fn(async () => readPixels),
      resources: {
        isLayerResourcePaged: vi.fn(() => false),
        getTexture: vi.fn(() => ({ width: textureSize.width, height: textureSize.height })),
      },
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
    return { doc, actions: createCompositeExportActions(ports) };
  }

  it('never publishes flattened pixels into fast-paste when editable layers are held', async () => {
    const layerA = createRasterLayer({ id: 'a', name: 'Bottom', width: 40, height: 30 });
    const layerB = createRasterLayer({ id: 'b', name: 'Top', width: 40, height: 30 });
    const { doc, actions } = copyHarness([layerA, layerB]);
    let seenDuringEncode: unknown = 'unset';
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockImplementation(async () => {
      seenDuringEncode = pendingFastPasteCopy();
      return new Blob(['png'], { type: 'image/png' });
    });
    const holdLayers = vi.fn((): HeldLayers => ({
      documentId: doc.id,
      originalIds: ['b'],
      what: 'Top',
      source: doc,
      rootIds: ['b'],
      looseIds: new Set(),
      release: vi.fn(),
    }));
    try {
      const result = await actions.prepareClipboardCopy(doc.id, undefined, 'layers', holdLayers);
      expect(seenDuringEncode).toBeNull();
      expect(result.kept).toBeTruthy();
    } finally {
      encode.mockRestore();
      clearPendingFastPasteCopy();
      useEditorStore.setState({ document: null });
    }
  });

  it.each([
    ['scaled preview texture', {}, { width: 20, height: 15 }],
    ['Blend If enabled', { blendIf: normalizeBlendIf({ thisLayer: { blackFull: 30, blackFade: 30, whiteFade: 255, whiteFull: 255 } }) }, { width: 40, height: 30 }],
    ['non-normal blend mode', { blendMode: 'multiply' as const }, { width: 40, height: 30 }],
    ['clipped layer', { clipToBelow: true }, { width: 40, height: 30 }],
    ['child of a group', { parentId: 'group-1' }, { width: 40, height: 30 }],
  ])('skips gpu-layer duplicate when single raster layer has %s', async (_label, patch, texSize) => {
    const only = { ...createRasterLayer({ id: 'only', name: 'Photo', width: 40, height: 30 }), ...patch };
    const { doc, actions } = copyHarness([only], texSize);
    const seen: (FastPasteSource | null)[] = [];
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockImplementation(async () => {
      seen.push(await pendingFastPasteCopy());
      return new Blob(['png'], { type: 'image/png' });
    });
    try {
      await actions.prepareClipboardCopy(doc.id, undefined, 'layers', () => null);
      expect(seen[0]?.kind).toBe('pixels');
    } finally {
      encode.mockRestore();
      clearPendingFastPasteCopy();
      useEditorStore.setState({ document: null });
    }
  });

  it('publishes gpu-layer fast-paste for a plain 1:1 full-canvas single raster layer', async () => {
    const only = createRasterLayer({ id: 'only', name: 'Photo', width: 40, height: 30 });
    const { doc, actions } = copyHarness([only], { width: 40, height: 30 });
    const seen: (FastPasteSource | null)[] = [];
    const encode = vi.spyOn(exportEncode, 'encodePixelsToBlob').mockImplementation(async () => {
      seen.push(await pendingFastPasteCopy());
      return new Blob(['png'], { type: 'image/png' });
    });
    try {
      await actions.prepareClipboardCopy(doc.id, undefined, 'layers', () => null);
      expect(seen[0]).toMatchObject({ kind: 'gpu-layer', layerId: 'only', width: 40, height: 30 });
    } finally {
      encode.mockRestore();
      clearPendingFastPasteCopy();
      useEditorStore.setState({ document: null });
    }
  });
});
