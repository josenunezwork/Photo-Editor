import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from './editorStore';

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
  const capture = (id: string): LayerResourceSnapshot | null => {
    const current = resources.get(id);
    if (!current) return null;
    return {
      ...current,
      source: {
        ...current.source,
        data: current.source.data.slice(),
      } as LayerResourceSnapshot['source'],
    };
  };
  const bridge: LayerResourceBridge = {
    maxTextureSize: 4096,
    captureLayerResourceSnapshot: capture,
    restoreLayerResourceSnapshotChecked: (value) => { resources.set(value.id, value); },
    installLayerPixelsChecked: (target, width, height, pixels) => {
      if (resources.has(target.id)) return false;
      resources.set(target.id, snapshot(target.id, width, height, pixels));
      return true;
    },
    copyLayerChecked: (from, to) => {
      const current = capture(from);
      if (!current) return false;
      resources.set(to, { ...current, id: to });
      return true;
    },
    restoreLayerChecked: (from, to) => {
      const current = capture(from);
      if (!current) return false;
      resources.set(to, { ...current, id: to });
      return true;
    },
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
    createLayer: (layer) => { resources.set(layer.id, snapshot(layer.id, layer.sourceSize.w, layer.sourceSize.h)); },
    createMask: () => {},
    deleteMask: () => {},
    disposeBackup: (id) => { resources.delete(id); },
    disposeLayer: (id) => { resources.delete(id); },
    duplicateLayer: () => {},
    flipLayer: (layerId, horizontal, vertical) => { flipCalls.push({ layerId, horizontal, vertical }); },
    getPerfStats: () => null,
    invalidateEffectCache: () => {},
    invalidateEffectCaches: () => {},
    replaceLayer: () => {},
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
