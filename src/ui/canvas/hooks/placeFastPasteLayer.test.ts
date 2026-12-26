import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { attachFastPasteCarrier, type FastPasteSource } from '@/lib/clipboard/clipboardFastPaste';
import { copiedRegionOf, rememberCopiedRegion } from '@/lib/clipboard/pastePlacement';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { FileOpenRefusal } from './fileOpenRefusal';
import { tryPlaceFastPasteLayer } from './placeFastPasteLayer';

const initialStore = useEditorStore.getState();

function makeMarker(source: FastPasteSource, fallbackBlob: Blob | null = new Blob(['png'], { type: 'image/png' })) {
  return attachFastPasteCarrier(
    new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'Pasted image.png', { type: 'image/png' }),
    { source, fallback: async () => fallbackBlob },
  );
}

function makeCompositor(overrides: Record<string, unknown> = {}) {
  return {
    getSourceRevision: vi.fn(() => 3),
    duplicateLayerTexture: vi.fn(),
    uploadPixelsToLayer: vi.fn(),
    disposeLayerResource: vi.fn(),
    resources: {
      isLayerResourcePaged: vi.fn(() => false),
      getTexture: vi.fn(() => ({ width: 20, height: 10 })),
    },
    ...overrides,
  } as unknown as Compositor & {
    duplicateLayerTexture: ReturnType<typeof vi.fn>;
    uploadPixelsToLayer: ReturnType<typeof vi.fn>;
    disposeLayerResource: ReturnType<typeof vi.fn>;
  };
}

beforeEach(() => {
  rememberCopiedRegion(null);
});

afterEach(() => {
  rememberCopiedRegion(null);
  useEditorStore.setState(initialStore, true);
});

describe('tryPlaceFastPasteLayer safeguards', () => {
  it('falls back to PNG when the source GPU texture dimensions no longer match', async () => {
    const doc = createBlankDocument(20, 10, 'Photo');
    useEditorStore.getState().setDocument(doc);
    const compositor = makeCompositor({
      resources: {
        isLayerResourcePaged: vi.fn(() => false),
        getTexture: vi.fn(() => ({ width: 10, height: 5 })),
      },
    });
    const file = makeMarker({
      kind: 'gpu-layer',
      documentId: doc.id,
      layerId: doc.layers[0]!.id,
      sourceRevision: 3,
      width: 20,
      height: 10,
      region: copiedRegionOf(doc, { x: 0, y: 0, w: 20, h: 10 }),
    });

    const result = await tryPlaceFastPasteLayer({
      file,
      compositor,
      currentDocument: doc,
      documentWitness: { document: doc, id: doc.id, revision: doc.revision },
      sourceDocumentEditIsActive: () => false,
      options: { pasted: true },
      placed: (size) => ({ size, offset: { x: 0, y: 0 }, scale: 1 }),
      showToast: vi.fn(),
      commitDocumentChange: vi.fn(() => null),
    });

    expect(result.kind).toBe('fallback');
    expect(compositor.duplicateLayerTexture).not.toHaveBeenCalled();
  });

  it('disposes the new GPU texture when duplicateLayerTexture throws or commitDocumentChange declines', async () => {
    const doc = createBlankDocument(20, 10, 'Photo');
    useEditorStore.getState().setDocument(doc);
    const showToast = vi.fn();
    const throwingCompositor = makeCompositor({
      duplicateLayerTexture: vi.fn(() => { throw new Error('GPU alloc failed'); }),
    });
    const source: FastPasteSource = {
      kind: 'gpu-layer',
      documentId: doc.id,
      layerId: doc.layers[0]!.id,
      sourceRevision: 3,
      width: 20,
      height: 10,
      region: copiedRegionOf(doc, { x: 0, y: 0, w: 20, h: 10 }),
    };

    await expect(tryPlaceFastPasteLayer({
      file: makeMarker(source),
      compositor: throwingCompositor,
      currentDocument: doc,
      documentWitness: { document: doc, id: doc.id, revision: doc.revision },
      sourceDocumentEditIsActive: () => false,
      options: { pasted: true },
      placed: (size) => ({ size, offset: { x: 0, y: 0 }, scale: 1 }),
      showToast,
      commitDocumentChange: vi.fn(() => null),
    })).rejects.toThrow('GPU alloc failed');
    expect(throwingCompositor.disposeLayerResource).toHaveBeenCalledOnce();

    const declinedCompositor = makeCompositor();
    await expect(tryPlaceFastPasteLayer({
      file: makeMarker(source),
      compositor: declinedCompositor,
      currentDocument: doc,
      documentWitness: { document: doc, id: doc.id, revision: doc.revision },
      sourceDocumentEditIsActive: () => false,
      options: { pasted: true },
      placed: () => ({ size: { w: 10, h: 5 }, offset: { x: 0, y: 0 }, scale: 0.5 }),
      showToast,
      commitDocumentChange: vi.fn(() => null),
    })).rejects.toBeInstanceOf(FileOpenRefusal);
    expect(declinedCompositor.disposeLayerResource).toHaveBeenCalledOnce();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('refuses stale documents and active edits before creating GPU textures or replacing a framed photo', async () => {
    const doc = createBlankDocument(20, 10, 'Photo');
    useEditorStore.getState().setDocument(doc);
    const compositor = makeCompositor();
    const source: FastPasteSource = {
      kind: 'pixels',
      pixels: { width: 20, height: 10, data: new Uint8Array(20 * 10 * 4).fill(200) },
      region: copiedRegionOf(doc, { x: 0, y: 0, w: 20, h: 10 }),
    };

    await expect(tryPlaceFastPasteLayer({
      file: makeMarker(source),
      compositor,
      currentDocument: doc,
      documentWitness: { document: doc, id: doc.id, revision: doc.revision },
      sourceDocumentEditIsActive: () => true,
      options: { pasted: true },
      placed: (size) => ({ size, offset: { x: 0, y: 0 }, scale: 1 }),
      showToast: vi.fn(),
      commitDocumentChange: vi.fn(() => null),
    })).rejects.toBeInstanceOf(FileOpenRefusal);
    expect(compositor.uploadPixelsToLayer).not.toHaveBeenCalled();

    useEditorStore.setState({ document: { ...doc, revision: doc.revision + 1 } });
    await expect(tryPlaceFastPasteLayer({
      file: makeMarker(source),
      compositor,
      currentDocument: doc,
      documentWitness: { document: doc, id: doc.id, revision: doc.revision },
      sourceDocumentEditIsActive: () => false,
      options: { pasted: true },
      placed: (size) => ({ size, offset: { x: 0, y: 0 }, scale: 1 }),
      showToast: vi.fn(),
      commitDocumentChange: vi.fn(() => null),
    })).rejects.toBeInstanceOf(FileOpenRefusal);
    expect(compositor.uploadPixelsToLayer).not.toHaveBeenCalled();
  });

  it('does not stamp stale AI-made metadata from an earlier copy onto a non-AI fast-paste', async () => {
    const aiDoc = createBlankDocument(20, 10, 'AI');
    const photoDoc = createBlankDocument(20, 10, 'Real');
    const photoLayer = createRasterLayer({ id: 'real-layer', name: 'Real', width: 20, height: 10 });
    const liveDoc = { ...photoDoc, layers: [photoLayer], activeLayerId: photoLayer.id };
    useEditorStore.getState().setDocument(liveDoc);

    // Earlier copy was an AI-made image of the exact same dimensions.
    rememberCopiedRegion(copiedRegionOf(aiDoc, { x: 0, y: 0, w: 20, h: 10 }, 'part'));

    const compositor = makeCompositor();
    let committedLayer: Layer | undefined;
    const commitDocumentChange = vi.fn((_label, _before, after) => {
      committedLayer = after.layers.at(-1);
      const next = { ...after, revision: liveDoc.revision + 1 };
      useEditorStore.setState({ document: next });
      return { documentId: next.id, revision: next.revision };
    });

    const result = await tryPlaceFastPasteLayer({
      file: makeMarker({
        kind: 'gpu-layer',
        documentId: liveDoc.id,
        layerId: photoLayer.id,
        sourceRevision: 3,
        width: 20,
        height: 10,
        region: copiedRegionOf(liveDoc, { x: 0, y: 0, w: 20, h: 10 }),
      }),
      compositor,
      currentDocument: liveDoc,
      documentWitness: { document: liveDoc, id: liveDoc.id, revision: liveDoc.revision },
      sourceDocumentEditIsActive: () => false,
      options: { pasted: true },
      placed: (size) => ({ size, offset: { x: 0, y: 0 }, scale: 1 }),
      showToast: vi.fn(),
      commitDocumentChange,
    });

    expect(result).toEqual({ kind: 'placed' });
    expect(committedLayer?.aiMade).toBeUndefined();
  });
});
