import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest';

import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { scaleDocumentGeometryText } from './textUniformScale';

import { useEditorStore, type LayerResourceBridge } from './editorStore';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { snapshotTiles } from '@/test/snapshotTiles';
import {
  detectUniformTextCornerScale,
  MAX_TEXT_FONT_SIZE,
  MIN_TEXT_FONT_SIZE,
  scaleTextContentUniformly,
  tryNormalizeTextUpdate,
} from './textStateHelpers';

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
  // A mask keeps the layer's size, and a canvas without tile access can give it no other.
  layer.hasMask = true;
  layer.text = { ...createTextContent(80, 40), content, boxWidth: 40, boxHeight: 20 };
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

describe('editorStore.textPlacement', () => {
  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().clearHistory();
  });

  function place() {
    const document = createDocument({ name: 'Photo', width: 6000, height: 4000, layers: [], activeLayerId: null });
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().addTextLayer({ content: 'New text', position: { x: 1000, y: 1000 } });
    const state = useEditorStore.getState();
    return { document, layerId: state.activeLayerId!, command: state.history.undoStack.at(-1)! };
  }

  describe('new text placement', () => {
    it('honors a regular text-tool choice instead of retaining the default bold weight', () => {
      place();
      useEditorStore.getState().addTextLayer({ content: 'Regular caption', bold: false });
      const state = useEditorStore.getState();
      const text = state.document!.layers.find(layer => layer.id === state.activeLayerId)!.text!;
      expect(text.bold).toBe(false);
      expect(text.fontWeight).toBe(400);
      useEditorStore.getState().addTextLayer({ content: 'Custom weight', bold: false, fontWeight: 550 });
      const custom = useEditorStore.getState();
      expect(custom.document!.layers.find(layer => layer.id === custom.activeLayerId)!.text!.fontWeight).toBe(550);
    });

    it('cancels only the new placeholder and removes its history and redo entry', () => {
      const { document, layerId, command } = place();
      expect(useEditorStore.getState().cancelTextLayerCreation(layerId, command)).toBe(true);
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document).toBe(document);
    });

    it('preserves preceding history when cancelling a second placement', () => {
      place();
      const before = useEditorStore.getState();
      before.addTextLayer({ content: 'Second' });
      const state = useEditorStore.getState();
      expect(state.cancelTextLayerCreation(state.activeLayerId!, state.history.undoStack.at(-1)!)).toBe(true);
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history.undoStack).toEqual(before.history.undoStack);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    });

    it('retypes a new shape with words inside the step that added it, so one Undo takes it all away', () => {
      place();
      const before = useEditorStore.getState();
      const size = { width: 6000, height: 4000 };
      const group = createGroupLayer({ ...size, name: 'Badge 1' });
      const shape = createRasterLayer({ ...size, name: 'Circle', parentId: group.id });
      const text = { ...createRasterLayer({ ...size, name: 'New', parentId: group.id }), text: { ...createTextContent(6000, 4000), content: 'New' } };
      const command = before.addShapeWithWords({ group, shape, text }, 'Add badge', text.id)!;
      const typed = { ...text, text: { ...text.text, content: '$9' } };
      expect(useEditorStore.getState().cancelTextLayerCreation(text.id, command)).toBe(true);
      expect(before.addShapeWithWords({ group, shape, text: typed }, 'Add badge', group.id)).not.toBeNull();
      const added = useEditorStore.getState();
      expect(added.history.undoStack.map((step) => step.label).slice(-1)).toEqual(['Add badge']);
      expect(added.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
      added.undo();
      expect(useEditorStore.getState().document!.layers).toEqual(before.document!.layers);
      added.redo();
      expect(useEditorStore.getState().document!.layers.slice(-3).map((layer) => layer.text?.content ?? layer.name)).toEqual(['Badge 1', 'Circle', '$9']);
    });

    it('refuses cancellation after a committed edit or document replacement', () => {
      const { layerId, command } = place();
      useEditorStore.getState().setTextContent(layerId, { content: 'Kept caption' });
      const kept = useEditorStore.getState();
      expect(kept.cancelTextLayerCreation(layerId, command)).toBe(false);
      expect(useEditorStore.getState().document).toBe(kept.document);
      expect(useEditorStore.getState().history).toBe(kept.history);
      useEditorStore.getState().setDocument(createDocument({ name: 'Other', width: 100, height: 100, layers: [], activeLayerId: null }));
      const other = useEditorStore.getState();
      expect(other.cancelTextLayerCreation(layerId, command)).toBe(false);
      expect(useEditorStore.getState().document).toBe(other.document);
      expect(useEditorStore.getState().history).toBe(other.history);
    });
  });
});

describe('editorStore.textLifecycle.behavior', () => {
  afterEach(() => {
    useEditorStore.getState().clearHistory();
    useEditorStore.getState().setResourceBridge(null);
    vi.unstubAllGlobals();
  });

  function stubCanvas2D() {
    const ctx = {
      font: '',
      fillStyle: '#ffffff',
      textAlign: 'left' as CanvasTextAlign,
      textBaseline: 'top' as CanvasTextBaseline,
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      rect: () => {},
      clip: () => {},
      clearRect: () => {},
      fillRect: () => {},
      fillText: () => {},
      getImageData: (_x: number, _y: number, width: number, height: number) => {
        // Paint a deterministic non-transparent glyph rectangle so textToSelection finds ink.
        const data = new Uint8ClampedArray(Math.max(1, width) * Math.max(1, height) * 4);
        const x0 = Math.min(Math.max(0, 2), Math.max(0, width - 1));
        const y0 = Math.min(Math.max(0, 2), Math.max(0, height - 1));
        const x1 = Math.min(width, x0 + 20);
        const y1 = Math.min(height, y0 + 12);
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const offset = (y * width + x) * 4;
            data[offset] = 255;
            data[offset + 1] = 255;
            data[offset + 2] = 255;
            data[offset + 3] = 255;
          }
        }
        return { data, width, height };
      },
      measureText(value: string) {
        const fontSize = Number(/([0-9.]+)px/.exec(this.font)?.[1] ?? 24);
        const width = value.length * (fontSize / 2);
        const left = this.textAlign === 'center' ? width / 2 : this.textAlign === 'right' ? width : 0;
        const ascent = this.textBaseline === 'alphabetic' ? fontSize * 0.8 : 0;
        const descent = this.textBaseline === 'alphabetic' ? fontSize * 0.2 : fontSize;
        return {
          width,
          actualBoundingBoxLeft: value.length > 0 ? left : 0,
          actualBoundingBoxRight: value.length > 0 ? width - left : 0,
          actualBoundingBoxAscent: value.length > 0 ? ascent : 0,
          actualBoundingBoxDescent: value.length > 0 ? descent : 0,
        };
      },
    };
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 1,
        height: 1,
        getContext: () => ctx,
      }),
    });
    return ctx;
  }

  function makeResourceBridge() {
    const resources = new Map<string, LayerResourceSnapshot>();
    const flipCalls: Array<{ layerId: string; horizontal: boolean; vertical: boolean }> = [];
    const snapshot = (id: string, width: number, height: number, pixels?: Uint8Array): LayerResourceSnapshot => ({
      id,
      mask: null,
      source: {
        version: 1,
        role: 'resource-color',
        storage: 'rgba8',
        origin: 'webgl-lower-left',
        width,
        height,
        data: pixels ? pixels.slice() : new Uint8Array(width * height * 4),
      },
    });
    const copy = (from: string, to: string) => {
      const current = resources.get(from);
      if (!current) return false;
      resources.set(to, { ...current, id: to });
      return true;
    };
    const bridge: LayerResourceBridge = {
      ...snapshotTiles(resources, snapshot),
      maxTextureSize: 4096,
      installLayerPixelsChecked: (target, width, height, pixels) => {
        if (resources.has(target.id)) return false;
        resources.set(target.id, snapshot(target.id, width, height, pixels));
        return true;
      },
      copyLayerChecked: copy,
      restoreLayerChecked: copy,
      replaceLayerPixelsChecked: (target, width, height, pixels) => {
        resources.set(target.id, snapshot(target.id, width, height, pixels));
        return true;
      },
      applyCoverage: () => {},
      applyCoverageRegion: () => {},
      applyDisplacementWarp: () => {},
      applyImage: () => {},
      applyMask: () => {},
      captureCompositeSample: () => null,
      captureHistogram: () => null,
      clearLayer: () => {},
      copyLayer: () => {},
      copyMask: () => {},
      createMask: () => {},
      deleteMask: () => {},
      disposeBackup: (id) => { resources.delete(id); },
      disposeLayer: (id) => { resources.delete(id); },
      duplicateLayer: () => {},
      flipLayer: (layerId, horizontal, vertical) => { flipCalls.push({ layerId, horizontal, vertical }); },
      getPerfStats: () => null,
      invalidateEffectCache: () => {},
      invalidateEffectCaches: () => {},
      replaceMask: () => {},
      resampleDrawable: () => {},
      restoreLayer: () => {},
      restoreMask: () => {},
      rotateLayer: () => {},
      runBenchmark: () => null,
      uploadMask: () => {},
    };
    return { bridge, resources, flipCalls };
  }

  describe('text layer create, transform, style, and rasterise defects', () => {
    // Defect: src/state/editorStore.ts:5813-5831 (flipLayer)
    // Calling flipLayer on an editable text layer calls bridge.flipLayer directly on the GPU raster
    // without reflecting layer.quad (unlike documentGeometry.ts:285-296) and without rasterizing
    // layer.text, so the next text edit re-rasterizes unflipped glyphs and silently loses the flip.
    it('flipLayer on an editable text layer preserves the reflection non-destructively via layer.quad instead of mutating raw source pixels', () => {
      stubCanvas2D();
      const { bridge, flipCalls } = makeResourceBridge();
      const layer = createRasterLayer({ id: 'text-flip', name: 'Headline', width: 200, height: 80, offset: { x: 40, y: 30 } });
      layer.text = { ...createTextContent(200, 80), content: 'Sale', x: 10, y: 10 };
      const doc = createDocument({ name: 'Flip', width: 400, height: 300, layers: [layer], activeLayerId: layer.id });
      bridge.createLayer(layer);
      useEditorStore.getState().setDocument(doc);
      useEditorStore.getState().setResourceBridge(bridge);

      useEditorStore.getState().flipLayer(layer.id, 'horizontal');

      const flipped = useEditorStore.getState().document!.layers[0]!;
      expect(flipCalls).toHaveLength(0);
      expect(flipped.text).toBeDefined();
      expect(flipped.quad).toBeDefined();
      // The 200x80 layer at (40, 30) mirrors about the middle of its words, which are narrower, so the words stay where they were.
      const seen = layerContentBounds(layer);
      expect(seen.w).toBeLessThan(200);
      const mirrored = 2 * seen.x + seen.w;
      expect(flipped.quad!.corners.map(({ x, y }) => [x, y])).toEqual([[mirrored - 40, 30], [mirrored - 240, 30], [mirrored - 240, 110], [mirrored - 40, 110]]);
      const after = layerContentBounds(flipped);
      expect(after.x).toBeCloseTo(seen.x, 6);
      expect(after.w).toBeCloseTo(seen.w, 6);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers[0]!.quad).toBeUndefined();
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document!.layers[0]!.quad).toEqual(flipped.quad);
      expect(flipCalls).toHaveLength(0);
    });

    // Defect: src/state/editorStore.ts:6583-6598 (centerTextLayer fallback path)
    // When a tightly-sized point text layer has a layer style (e.g. drop-shadow), runPointTextPlacement
    // declines and falls back to document-sized centering with preserveTextSourceSize: true, writing
    // text.x / text.y far outside layer.sourceSize so the rendered text vanishes completely.
    it('centerTextLayer keeps a styled point text layer visible inside its own source bounds and centered on canvas', () => {
      stubCanvas2D();
      const { bridge } = makeResourceBridge();
      const bg = createRasterLayer({ id: 'bg', name: 'Background', width: 800, height: 600 });
      const doc = createDocument({ name: 'StyledText', width: 800, height: 600, layers: [bg], activeLayerId: bg.id });
      bridge.createLayer(bg);
      useEditorStore.getState().setDocument(doc);
      useEditorStore.getState().setResourceBridge(bridge);

      useEditorStore.getState().addTextLayer({ content: 'Hi', fontSize: 24, position: { x: 40, y: 40 } });
      const created = useEditorStore.getState().document!.layers.find((entry) => entry.text)!;
      // Layer Styles keep point text growable, so with a drop shadow pointTextPlacementEligibleV1
      // stays true and centering takes the point-text placement path on a tight source.
      useEditorStore.getState().addLayerStyle('drop-shadow');
      const styled = useEditorStore.getState().document!.layers.find((entry) => entry.id === created.id)!;
      expect(styled.styles).toHaveLength(1);
      expect(styled.sourceSize.w).toBeLessThan(100);

      useEditorStore.getState().centerTextLayer(created.id, 'both');

      const after = useEditorStore.getState().document!.layers.find((entry) => entry.id === created.id)!;
      expect(after.text!.x).toBeGreaterThanOrEqual(0);
      expect(after.text!.x).toBeLessThan(after.sourceSize.w);
      expect(after.text!.y).toBeGreaterThanOrEqual(0);
      expect(after.text!.y).toBeLessThan(after.sourceSize.h);
    });

    it('gives wrapped words a layer as large as their box, which grows when the box is pulled wider', () => {
      stubCanvas2D();
      const { bridge } = makeResourceBridge();
      const bg = createRasterLayer({ id: 'bg', name: 'Background', width: 800, height: 600 });
      bridge.createLayer(bg);
      useEditorStore.getState().setDocument(createDocument({ name: 'Wrapped', width: 800, height: 600, layers: [bg], activeLayerId: bg.id }));
      useEditorStore.getState().setResourceBridge(bridge);
      useEditorStore.getState().addTextLayer({ content: 'Hi there', fontSize: 24, boxWidth: 300, position: { x: 40, y: 50 } });
      const text = () => useEditorStore.getState().document!.layers.find((entry) => entry.text)!;
      const made = text();
      expect(made.offset.x + made.text!.x).toBe(40);
      expect(made.sourceSize.w).toBeGreaterThanOrEqual(300);
      expect(made.sourceSize.w).toBeLessThan(310);
      expect(made.sourceSize.h).toBeLessThan(200);

      useEditorStore.getState().setTextContent(made.id, { boxWidth: 700 });
      expect(text().text!.boxWidth).toBe(700);
      expect(text().sourceSize.w).toBeGreaterThanOrEqual(700);
      useEditorStore.getState().undo();
      expect(text().sourceSize).toEqual(made.sourceSize);
    });

    // Defect: src/state/editorStore.ts:6619-6647 (fitTextLayerToWidth fallback path)
    // On a moved text layer with a box (or style), fitTextLayerToWidth ignores layer.offset when
    // computing the horizontal center, placing the visible text off-center by layer.offset.x.
    it('fitTextLayerToWidth accounts for layer.offset on a moved text layer instead of centering off-canvas', () => {
      stubCanvas2D();
      const layer = createRasterLayer({ id: 'moved', name: 'Caption', width: 400, height: 200, offset: { x: 100, y: 0 } });
      layer.text = { ...createTextContent(400, 200), content: 'Hi', fontSize: 24, x: 2, y: 2, boxWidth: 120, boxHeight: 60 };
      const doc = createDocument({ name: 'FitMoved', width: 400, height: 200, layers: [layer], activeLayerId: layer.id });
      useEditorStore.getState().setDocument(doc);

      useEditorStore.getState().fitTextLayerToWidth(layer.id, 'canvas');

      const after = useEditorStore.getState().document!.layers[0]!;
      // Stub ink is a 20px-wide box at x = 2..22 (center = text.x + 10). Centered in the 400px canvas,
      // document-space ink center (offset.x + text.x + 10) must be near 200, not shifted to ~300.
      expect(Math.abs((after.offset.x + after.text!.x + 10) - 200)).toBeLessThanOrEqual(2);
    });
  });

  describe('text layer lifecycle behaviours: edit races and rasterise undo', () => {
    it('rasterises an editable text layer, unlocks raster-only operations, ignores repeat/locked calls, and restores full editability on Undo', () => {
      const doc = createDocument({ name: 'Rasterise', width: 400, height: 300, layers: [], activeLayerId: null });
      useEditorStore.getState().setDocument(doc);
      useEditorStore.getState().addTextLayer({ content: 'Editable title', name: 'Title <1> & "A"' });
      const createdDoc = useEditorStore.getState().document!;
      const layerId = useEditorStore.getState().activeLayerId!;
      const historyBefore = useEditorStore.getState().history.undoStack.length;

      // Locked text layer refuses rasterise.
      useEditorStore.getState().setLayerLocked(layerId, true);
      useEditorStore.getState().rasterizeTextLayer(layerId);
      expect(useEditorStore.getState().document!.layers.find((entry) => entry.id === layerId)?.text?.content).toBe('Editable title');
      useEditorStore.getState().setLayerLocked(layerId, false);

      // Rasterise strips text metadata in one history entry.
      const historyPreRaster = useEditorStore.getState().history.undoStack.length;
      useEditorStore.getState().rasterizeTextLayer(layerId);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(historyPreRaster + 1);
      const rasterized = useEditorStore.getState().document!.layers.find((entry) => entry.id === layerId)!;
      expect(rasterized.text).toBeUndefined();
      expect(rasterized.name).toBe('Title <1> & "A"');

      // A second rasterise is a no-op (no duplicate history command).
      useEditorStore.getState().rasterizeTextLayer(layerId);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(historyPreRaster + 1);

      // Raster-only conversion to Smart Object is now allowed on the rasterised layer.
      useEditorStore.getState().convertToSmartObject(layerId);
      expect(useEditorStore.getState().document!.layers.find((entry) => entry.id === layerId)?.smartObject).toBeDefined();
      useEditorStore.getState().undo();

      // Undo restores editable text and allows subsequent text edits + undo.
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers.find((entry) => entry.id === layerId)?.text?.content).toBe('Editable title');
      useEditorStore.getState().setTextContent(layerId, { content: 'Edited after undo' });
      expect(useEditorStore.getState().document!.layers.find((entry) => entry.id === layerId)?.text?.content).toBe('Edited after undo');
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers.find((entry) => entry.id === layerId)?.text?.content).toBe('Editable title');
      expect(historyBefore).toBeGreaterThan(0);
      expect(createdDoc.layers).toHaveLength(1);
    });

    it('rejects a racing second commitTextSplices against the same base document and preserves Undo after the winner', () => {
      const layer = createRasterLayer({ id: 'race-text', name: 'Race', width: 300, height: 120 });
      layer.text = {
        ...createTextContent(300, 120),
        content: 'Hello world',
        runs: [{ start: 0, end: 5, style: { color: '#ff0000' } }],
      };
      const before = createDocument({ name: 'Race', width: 300, height: 120, layers: [layer], activeLayerId: layer.id });
      useEditorStore.getState().setDocument(before);

      const first = useEditorStore.getState().commitTextSplices(layer.id, {
        baseContent: 'Hello world',
        baseRevision: before.revision,
        documentId: before.id,
        expectedDocument: before,
        finalContent: 'Hello brave world',
        splices: [{ start: 5, end: 5, insert: ' brave' }],
      });
      const second = useEditorStore.getState().commitTextSplices(layer.id, {
        baseContent: 'Hello world',
        baseRevision: before.revision,
        documentId: before.id,
        expectedDocument: before,
        finalContent: 'Hello stale world',
        splices: [{ start: 5, end: 5, insert: ' stale' }],
      });

      expect(first).toBe('committed');
      expect(second).toBe('document-stale');
      expect(useEditorStore.getState().document!.layers[0]!.text?.content).toBe('Hello brave world');
      // Inserting at offset 5 (the trailing edge of run 0..5) extends the preceding run style.
      expect(useEditorStore.getState().document!.layers[0]!.text?.runs).toEqual([
        { start: 0, end: 11, style: { color: '#ff0000' } },
      ]);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().document!.layers[0]!.text?.content).toBe('Hello world');
    });
  });
});

describe('textStateHelpers', () => {
  describe('tryNormalizeTextUpdate', () => {
    it('rebases legacy content replacements without dropping the current run sidecars', () => {
      const current = {
        ...createTextContent(80, 40),
        content: 'ab',
        runs: [{ start: 0, end: 2, style: { bold: true } }],
      };

      const result = tryNormalizeTextUpdate(current, { content: 'axb' }, 80, 40);

      expect(result).toMatchObject({ ok: true, text: { content: 'axb', runs: [{ start: 0, end: 3, style: { bold: true } }] } });
    });

    it('keeps absent and explicitly-cleared style sidecars distinct', () => {
      const current = {
        ...createTextContent(80, 40),
        content: 'ab',
        runs: [{ start: 0, end: 2, style: { bold: true } }],
      };

      const retained = tryNormalizeTextUpdate(current, { content: 'axb' }, 80, 40);
      const cleared = tryNormalizeTextUpdate(current, { content: 'axb', runs: undefined }, 80, 40);

      expect(retained.ok && retained.text.runs).toHaveLength(1);
      expect(cleared).toMatchObject({ ok: true, text: { content: 'axb' } });
      expect(cleared.ok && cleared.text.runs).toBeUndefined();
    });

    it('does not rebase an explicitly supplied sidecar before admitting it', () => {
      const content = Array.from({ length: 257 }, (_value, index) => 'x' + index.toString()).join('\n');
      const current = {
        ...createTextContent(80, 40),
        content,
        paragraphs: Array.from({ length: 256 }, (_value, index) => ({ index, style: { spaceBefore: 1 } })),
      };

      const replacement = [{ index: 0, style: { spaceAfter: 2 } }];
      const result = tryNormalizeTextUpdate(current, { content: 'replacement', paragraphs: replacement }, 80, 40);

      expect(result).toEqual(expect.objectContaining({ ok: true }));
      expect(result.ok && result.text.paragraphs).toEqual(replacement);
    });
  });

  describe('scaleTextContentUniformly', () => {
    it('scales font sizes, run sizes, spacing, paragraph metrics, and box dimensions uniformly', () => {
      const current = {
        ...createTextContent(120, 60),
        content: 'Sale\nToday',
        fontSize: 36,
        letterSpacing: 2,
        baselineShift: -4,
        spaceBefore: 6,
        spaceAfter: 8,
        firstLineIndent: 10,
        boxWidth: 100,
        boxHeight: 50,
        runs: [{ start: 0, end: 4, style: { fontSize: 48, letterSpacing: 1.5, baselineShift: 2 } }],
        paragraphs: [{ index: 1, style: { spaceBefore: 4, spaceAfter: 5, firstLineIndent: -6 } }],
      };

      const scaled = scaleTextContentUniformly(current, 2.5);
      expect(scaled).not.toBeNull();
      expect(scaled).toMatchObject({
        fontSize: 90,
        letterSpacing: 5,
        baselineShift: -10,
        spaceBefore: 15,
        spaceAfter: 20,
        firstLineIndent: 25,
        boxWidth: 250,
        boxHeight: 125,
        runs: [{ start: 0, end: 4, style: { fontSize: 120, letterSpacing: 3.8, baselineShift: 5 } }],
        paragraphs: [{ index: 1, style: { spaceBefore: 10, spaceAfter: 12.5, firstLineIndent: -15 } }],
      });
    });

    it('returns null when scale is invalid or any font size leaves bounds', () => {
      const base = { ...createTextContent(80, 40), content: 'Price', fontSize: 36 };
      expect(scaleTextContentUniformly(base, 0)).toBeNull();
      expect(scaleTextContentUniformly(base, -1)).toBeNull();
      expect(scaleTextContentUniformly(base, Number.NaN)).toBeNull();
      expect(scaleTextContentUniformly(base, (MAX_TEXT_FONT_SIZE + 1) / 36)).toBeNull();
      expect(scaleTextContentUniformly(base, (MIN_TEXT_FONT_SIZE - 0.5) / 36)).toBeNull();

      const withLargeRun = {
        ...base,
        fontSize: 36,
        runs: [{ start: 0, end: 5, style: { fontSize: MAX_TEXT_FONT_SIZE / 2 + 1 } }],
      };
      expect(scaleTextContentUniformly(withLargeRun, 2)).toBeNull();
    });

    it('scales text fontSize and sourceSize together during 200% Image Size and scaling Crop', () => {
      const text = { ...createTextContent(200, 100), content: 'Hello', fontSize: 32, x: 20, y: 40 };
      const layer = { ...createRasterLayer({ id: 't1', name: 'Text', width: 200, height: 100 }), text };
      const doc = createDocument({ id: 'd1', name: 'Doc', width: 400, height: 300, layers: [layer] });

      const imageSize = planDocumentGeometry(doc, { kind: 'scale-image', width: 800, height: 600 });
      expect(imageSize.kind).toBe('planned');
      if (imageSize.kind !== 'planned') return;
      const scaled = scaleDocumentGeometryText(doc, imageSize.after, imageSize, 8192, false);
      const afterImage = scaled.document.layers[0]!;
      expect(scaled.rescaled).toHaveLength(1);
      expect(afterImage.text?.fontSize).toBe(64);
      expect(afterImage.size).toEqual(afterImage.sourceSize);

      const crop = planDocumentGeometry(doc, { kind: 'crop', x: 0, y: 0, width: 200, height: 200, outputSquarePixels: 400 });
      expect(crop.kind).toBe('planned');
      if (crop.kind !== 'planned') return;
      const cropped = scaleDocumentGeometryText(doc, crop.after, crop, 8192, false);
      expect(cropped.document.layers[0]!.text?.fontSize).toBe(64);
      expect(cropped.document.layers[0]!.size).toEqual(cropped.document.layers[0]!.sourceSize);

      // Masked text layers also rescale fontSize and sourceSize together when mask rescaling is enabled.
      const maskedLayer = { ...layer, id: 't-mask', hasMask: true };
      const maskedDoc = createDocument({ id: 'd2', name: 'Masked', width: 400, height: 300, layers: [maskedLayer] });
      const maskedPlan = planDocumentGeometry(maskedDoc, { kind: 'scale-image', width: 800, height: 600 });
      expect(maskedPlan.kind).toBe('planned');
      if (maskedPlan.kind !== 'planned') return;
      const maskedScaled = scaleDocumentGeometryText(maskedDoc, maskedPlan.after, maskedPlan, 8192, true, { allowMasked: true });
      expect(maskedScaled.rescaled).toHaveLength(1);
      expect(maskedScaled.document.layers[0]!.text?.fontSize).toBe(64);
      expect(maskedScaled.document.layers[0]!.sourceSize).toEqual({ w: 400, h: 200 });
      expect(maskedScaled.document.layers[0]!.size).toEqual({ w: 400, h: 200 });
    });
  });

  describe('detectUniformTextCornerScale', () => {
    it('extracts uniform scale and scaled top-left on unrotated and rotated corners, rejecting non-uniform or warped quads', () => {
      const layer = createRasterLayer({ id: 't', name: 'Text', width: 40, height: 20, offset: { x: 10, y: 15 } });
      layer.text = { ...createTextContent(40, 20), content: 'Sale', fontSize: 24 };
      const before = [{ x: 10, y: 15 }, { x: 50, y: 15 }, { x: 50, y: 35 }, { x: 10, y: 35 }] as const;
      const uniform = [{ x: 10, y: 15 }, { x: 130, y: 15 }, { x: 130, y: 75 }, { x: 10, y: 75 }] as const;
      expect(detectUniformTextCornerScale(layer, before, uniform)).toEqual({ scale: 3, nextOffset: { x: 10, y: 15 } });

      const theta = Math.PI / 6;
      const ux = Math.cos(theta);
      const uy = Math.sin(theta);
      const vx = -uy;
      const vy = ux;
      const rotOrigin = { x: 20, y: 30 };
      const rotBefore = [
        rotOrigin,
        { x: rotOrigin.x + 40 * ux, y: rotOrigin.y + 40 * uy },
        { x: rotOrigin.x + 40 * ux + 20 * vx, y: rotOrigin.y + 40 * uy + 20 * vy },
        { x: rotOrigin.x + 20 * vx, y: rotOrigin.y + 20 * vy },
      ] as const;
      const rotAfter = [
        { x: 5, y: 12 },
        { x: 5 + 80 * ux, y: 12 + 80 * uy },
        { x: 5 + 80 * ux + 40 * vx, y: 12 + 80 * uy + 40 * vy },
        { x: 5 + 40 * vx, y: 12 + 40 * vy },
      ] as const;
      const rotDetected = detectUniformTextCornerScale({ ...layer, rotation: theta }, rotBefore, rotAfter);
      expect(rotDetected).not.toBeNull();
      expect(rotDetected!.scale).toBeCloseTo(2, 8);
      expect(rotDetected!.nextOffset).toEqual({ x: 5, y: 12 });

      const nonUniform = [{ x: 10, y: 15 }, { x: 130, y: 15 }, { x: 130, y: 45 }, { x: 10, y: 45 }] as const;
      expect(detectUniformTextCornerScale(layer, before, nonUniform)).toBeNull();

      // Small-scale shrink must still reject relative non-uniformity (e.g. 0.05 vs 0.0509).
      const nonUniformShrink = [
        { x: 10, y: 15 },
        { x: 10 + 40 * 0.05, y: 15 },
        { x: 10 + 40 * 0.05, y: 15 + 20 * 0.0509 },
        { x: 10, y: 15 + 20 * 0.0509 },
      ] as const;
      expect(detectUniformTextCornerScale(layer, before, nonUniformShrink)).toBeNull();

      const perspective = [{ x: 10, y: 15 }, { x: 130, y: 20 }, { x: 130, y: 75 }, { x: 10, y: 75 }] as const;
      expect(detectUniformTextCornerScale(layer, before, perspective)).toBeNull();

      expect(detectUniformTextCornerScale({ ...layer, locked: true }, before, uniform)).toBeNull();
      expect(detectUniformTextCornerScale({ ...layer, size: { w: 80, h: 20 } }, before, uniform)).toBeNull();
    });
  });
});
