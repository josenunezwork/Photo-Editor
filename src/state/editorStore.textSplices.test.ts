import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

type CheckedReplacement = NonNullable<LayerResourceBridge['replaceLayerPixelsChecked']>;

function withCanvasDocumentStub(run: () => void): void {
  const globalWithDocument = globalThis as unknown as { document?: Document };
  const previousDocument = globalWithDocument.document;
  const canvas = { width: 1, height: 1 };
  const context = {
    clearRect: () => {},
    fillStyle: '#000000',
    fillText: () => {},
    font: '',
    getImageData: () => ({ data: new Uint8ClampedArray(canvas.width * canvas.height * 4) }),
    measureText: (text: string) => ({ width: text.length * 8, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 8, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 20 }),
    textAlign: 'left',
    textBaseline: 'top',
  };

  globalWithDocument.document = {
    createElement: (tagName: string) => {
      if (tagName !== 'canvas') throw new Error('Unexpected test element: ' + tagName);
      return {
        getContext: () => context as unknown as CanvasRenderingContext2D,
        get height() { return canvas.height; },
        set height(value: number) { canvas.height = value; },
        get width() { return canvas.width; },
        set width(value: number) { canvas.width = value; },
      } as unknown as HTMLCanvasElement;
    },
  } as unknown as Document;

  try {
    run();
  } finally {
    if (previousDocument) globalWithDocument.document = previousDocument;
    else delete globalWithDocument.document;
  }
}

function installTextDocument(content = 'Old') {
  const layer = createRasterLayer({ id: 'text-layer', name: 'Title', width: 80, height: 40 });
  layer.text = { ...createTextContent(80, 40), content };
  const document = createDocument({ name: 'Text', width: 80, height: 40, layers: [layer], activeLayerId: layer.id });
  useEditorStore.getState().setDocument(document);
  return { document, layer };
}

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null });
});

describe('editorStore.commitTextSplices', () => {
  it('replays ordered deltas into one reversible text command', () => {
    const { document, layer } = installTextDocument();

    expect(useEditorStore.getState().commitTextSplices(layer.id, {
      documentId: document.id,
      expectedDocument: document,
      baseRevision: document.revision,
      baseContent: 'Old',
      splices: [{ start: 0, end: 3, insert: 'N' }, { start: 1, end: 1, insert: 'ew' }],
      finalContent: 'New',
    })).toBe('committed');
    expect(useEditorStore.getState().document?.layers[0]?.text?.content).toBe('New');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers[0]?.text?.content).toBe('Old');
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers[0]?.text?.content).toBe('New');
  });

  it('publishes draft geometry, size and content as one exactly reversible command', () => {
    const { document, layer } = installTextDocument();
    expect(useEditorStore.getState().commitTextSplices(layer.id, {
      documentId: document.id, expectedDocument: document, baseRevision: document.revision,
      baseContent: 'Old', splices: [{ start: 0, end: 3, insert: 'Wrapped title' }], finalContent: 'Wrapped title',
      layout: { boxWidth: 60, boxHeight: 30, fontSize: 18, overflow: 'clip' },
    })).toBe('committed');
    expect(useEditorStore.getState().document?.layers[0]?.text).toMatchObject({ content: 'Wrapped title', boxWidth: 60, boxHeight: 30, fontSize: 18, overflow: 'clip' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers[0]?.text?.boxWidth).toBe(60);
  });

  it('takes an origin just above the layer only to keep recolored letters in place', () => {
    const commit = (y: number, recolored: boolean) => {
      const { document, layer } = installTextDocument('Sale');
      expect(useEditorStore.getState().commitTextSplices(layer.id, {
        documentId: document.id, expectedDocument: document, baseRevision: document.revision,
        baseContent: 'Sale', splices: [], finalContent: 'Sale', layout: { y, fontSize: 32, italic: true },
        ...(recolored ? { runs: [{ start: 0, end: 2, style: { color: '#ff0044' } }] } : {}),
      })).toBe('committed');
      return useEditorStore.getState().document!.layers[0]!.text!.y;
    };
    expect(commit(-4, true)).toBe(-4);
    expect(commit(-4, false)).toBe(0);
    expect(commit(-40, true)).toBe(0);
  });

  it('publishes inline Bold, Italic, Align, and Font changes in one reversible command and preserves omitted style fields', () => {
    const { document, layer } = installTextDocument('Sale');
    expect(useEditorStore.getState().commitTextSplices(layer.id, {
      documentId: document.id,
      expectedDocument: document,
      baseRevision: document.revision,
      baseContent: 'Sale',
      splices: [],
      finalContent: 'Sale',
      layout: {
        align: 'center',
        bold: false,
        fontFamily: 'Georgia, "Times New Roman", serif',
        fontWeight: 400,
        italic: true,
      },
    })).toBe('committed');
    const afterStyle = useEditorStore.getState().document!;
    expect(afterStyle.layers[0]?.text).toMatchObject({
      align: 'center',
      bold: false,
      content: 'Sale',
      fontFamily: 'Georgia, "Times New Roman", serif',
      fontWeight: 400,
      italic: true,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    // Omitting italic from a later layout-only commit must keep italic: true intact.
    expect(useEditorStore.getState().commitTextSplices(layer.id, {
      documentId: afterStyle.id,
      expectedDocument: afterStyle,
      baseRevision: afterStyle.revision,
      baseContent: 'Sale',
      splices: [],
      finalContent: 'Sale',
      layout: { fontSize: 28 },
    })).toBe('committed');
    expect(useEditorStore.getState().document?.layers[0]?.text).toMatchObject({
      fontSize: 28,
      italic: true,
    });

    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers[0]?.text).toMatchObject({
      align: 'center',
      bold: false,
      fontFamily: 'Georgia, "Times New Roman", serif',
      fontWeight: 400,
      italic: true,
    });
  });

  it('refuses stale content and a mismatched final string without touching history', () => {
    const { document, layer } = installTextDocument();
    const state = useEditorStore.getState();

    expect(state.commitTextSplices(layer.id, {
      documentId: document.id,
      expectedDocument: document,
      baseRevision: document.revision,
      baseContent: 'Other',
      splices: [{ start: 0, end: 3, insert: 'New' }],
      finalContent: 'New',
    })).toBe('content-stale');
    expect(state.commitTextSplices(layer.id, {
      documentId: document.id,
      expectedDocument: document,
      baseRevision: document.revision,
      baseContent: 'Old',
      splices: [{ start: 0, end: 3, insert: 'New' }],
      finalContent: 'Different',
    })).toBe('final-content-mismatch');
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('commits a style-sidecar change even when the replacement text is identical', () => {
    const { document, layer } = installTextDocument('ab');
    useEditorStore.getState().setTextContent(layer.id, {
      runs: [{ start: 0, end: 1, style: { bold: true } }, { start: 1, end: 2, style: { italic: true } }],
    });
    const current = useEditorStore.getState().document!;
    const historyLength = useEditorStore.getState().history.undoStack.length;

    expect(useEditorStore.getState().commitTextSplices(layer.id, {
      documentId: current.id,
      expectedDocument: current,
      baseContent: 'ab',
      baseRevision: current.revision,
      splices: [{ start: 0, end: 2, insert: 'ab' }],
      finalContent: 'ab',
    })).toBe('committed');
    expect(useEditorStore.getState().document?.layers.find((candidate) => candidate.id === layer.id)?.text?.runs).toEqual([{ start: 0, end: 2, style: { bold: true } }]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength + 1);
    expect(document).not.toBe(useEditorStore.getState().document);
  });

  const replacementFailures: readonly [string, CheckedReplacement][] = [
    ['returns false', () => false],
    ['throws', () => { throw new Error('context lost'); }],
  ];

  it.each(replacementFailures)('keeps the live source, model, and history intact when checked replacement %s', (_case, replaceLayerPixelsChecked) => {
    withCanvasDocumentStub(() => {
      const { document, layer } = installTextDocument();
      const clearLayer = vi.fn();
      const applyImage = vi.fn();
      const bridge: LayerResourceBridge = {
        applyCoverage: () => {},
        applyCoverageRegion: () => {},
        applyDisplacementWarp: () => {},
        applyImage,
        applyMask: () => {},
        captureCompositeSample: () => null,
        captureHistogram: () => null,
        clearLayer,
        copyLayer: () => {},
        copyLayerChecked: () => true,
        restoreLayerChecked: () => true,
        copyMask: () => {},
        createLayer: () => {},
        createMask: () => {},
        deleteMask: () => {},
        disposeBackup: () => {},
        disposeLayer: () => {},
        duplicateLayer: () => {},
        flipLayer: () => {},
        getPerfStats: () => null,
        invalidateEffectCache: () => {},
        invalidateEffectCaches: () => {},
        installLayerPixelsChecked: () => false,
        replaceLayerPixelsChecked,
        replaceLayer: () => {},
        replaceMask: () => {},
        resampleDrawable: () => {},
        restoreLayer: () => {},
        restoreMask: () => {},
        rotateLayer: () => {},
        runBenchmark: () => null,
        uploadMask: () => {},
      };
      useEditorStore.getState().setResourceBridge(bridge);

      expect(useEditorStore.getState().commitTextSplices(layer.id, {
        documentId: document.id,
        expectedDocument: document,
        baseRevision: document.revision,
        baseContent: 'Old',
        splices: [{ start: 0, end: 3, insert: 'New' }],
        finalContent: 'New',
      })).toBe('publication-unconfirmed');
      expect(clearLayer).not.toHaveBeenCalled();
      expect(applyImage).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    });
  });

  it('uses the checked replacement transaction for commit, Undo, and Redo', () => {
    withCanvasDocumentStub(() => {
      const { document, layer } = installTextDocument();
      const installedContents: string[] = [];
      const restoredSources: string[] = [];
      const replaceLayerPixelsChecked = vi.fn<CheckedReplacement>((candidate) => {
        installedContents.push(candidate.text?.content ?? '');
        return true;
      });
      useEditorStore.getState().setResourceBridge({
        applyCoverage: () => {}, applyCoverageRegion: () => {}, applyDisplacementWarp: () => {}, applyImage: () => {}, applyMask: () => {},
        captureCompositeSample: () => null, captureHistogram: () => null, clearLayer: () => {}, copyLayer: () => {}, copyMask: () => {}, createLayer: () => {},
        createMask: () => {}, deleteMask: () => {}, disposeBackup: () => {}, disposeLayer: () => {}, duplicateLayer: () => {}, flipLayer: () => {},
        copyLayerChecked: () => true, restoreLayerChecked: (source) => { restoredSources.push(source); return true; },
        getPerfStats: () => null, invalidateEffectCache: () => {}, invalidateEffectCaches: () => {},
        installLayerPixelsChecked: () => false, replaceLayer: () => {}, replaceLayerPixelsChecked, replaceMask: () => {}, resampleDrawable: () => {},
        restoreLayer: () => {}, restoreMask: () => {}, rotateLayer: () => {}, runBenchmark: () => null, uploadMask: () => {},
      });

      expect(useEditorStore.getState().commitTextSplices(layer.id, {
        documentId: document.id,
        expectedDocument: document,
        baseRevision: document.revision,
        baseContent: 'Old',
        splices: [{ start: 0, end: 3, insert: 'New' }],
        finalContent: 'New',
      })).toBe('committed');
      useEditorStore.getState().undo();
      useEditorStore.getState().redo();

      expect(installedContents).toEqual(['New', 'New']);
      expect(restoredSources).toHaveLength(1);
      expect(useEditorStore.getState().document?.layers[0]?.text?.content).toBe('New');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    });
  });
});
