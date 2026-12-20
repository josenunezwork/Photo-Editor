import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from './editorStore';
import { normalizeTextUpdate } from './textStateHelpers';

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
  it.fails('flipLayer on an editable text layer preserves the reflection non-destructively via layer.quad instead of mutating raw source pixels', () => {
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
  });

  // Defect: src/state/editorStore.ts:6583-6598 (centerTextLayer fallback path)
  // When a tightly-sized point text layer has a layer style (e.g. drop-shadow), runPointTextPlacement
  // declines and falls back to document-sized centering with preserveTextSourceSize: true, writing
  // text.x / text.y far outside layer.sourceSize so the rendered text vanishes completely.
  it.fails('centerTextLayer keeps a styled point text layer visible inside its own source bounds and centered on canvas', () => {
    stubCanvas2D();
    const { bridge } = makeResourceBridge();
    const bg = createRasterLayer({ id: 'bg', name: 'Background', width: 800, height: 600 });
    const doc = createDocument({ name: 'StyledText', width: 800, height: 600, layers: [bg], activeLayerId: bg.id });
    bridge.createLayer(bg);
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setResourceBridge(bridge);

    useEditorStore.getState().addTextLayer({ content: 'Hi', fontSize: 24, position: { x: 40, y: 40 } });
    const created = useEditorStore.getState().document!.layers.find((entry) => entry.text)!;
    // Enabling a drop shadow makes pointTextPlacementEligibleV1 return false, hitting the fallback path.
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
  it.fails('fitTextLayerToWidth accounts for layer.offset on a moved text layer instead of centering off-canvas', () => {
    stubCanvas2D();
    const layer = createRasterLayer({ id: 'moved', name: 'Caption', width: 400, height: 200, offset: { x: 200, y: 0 } });
    layer.text = { ...createTextContent(400, 200), content: 'Hi', fontSize: 24, x: 2, y: 2, boxWidth: 120, boxHeight: 60 };
    const doc = createDocument({ name: 'FitMoved', width: 400, height: 200, layers: [layer], activeLayerId: layer.id });
    useEditorStore.getState().setDocument(doc);

    useEditorStore.getState().fitTextLayerToWidth(layer.id, 'canvas');

    const after = useEditorStore.getState().document!.layers[0]!;
    // Visible horizontal center in document coordinates should be around doc.width / 2 = 200,
    // which with offset.x = 200 requires source x near 0, not near 190 (document x = 390).
    expect(after.offset.x + after.text!.x).toBeLessThan(100);
  });

  // Defect: src/state/editorStore.ts:3568, 6735-6848 (scaleTextLayerUniformly + runTextDocumentCommand)
  // When a previously display-scaled text layer (size = 2 * sourceSize) is uniformly corner-scaled
  // back by 0.5 (totalScale === 1), layer.size and layer.offset change while layer.text is unchanged;
  // runTextDocumentCommand short-circuits on textContentEquivalent(layer.text, candidateLayer.text)
  // alone, so scaleTextLayerUniformly silently returns false and drops the transform.
  it.fails('scaleTextLayerUniformly commits when totalScale is 1 on a previously display-scaled text layer', () => {
    const layer: Layer = {
      ...createRasterLayer({ id: 'scaled', name: 'Title', width: 100, height: 50, offset: { x: 20, y: 30 } }),
      size: { w: 200, h: 100 },
      sourceSize: { w: 100, h: 50 },
      text: { ...createTextContent(100, 50), content: 'Hello', fontSize: 24, x: 10, y: 10, boxWidth: 80, boxHeight: 30 },
    };
    const doc = createDocument({ name: 'ScaleBack', width: 400, height: 300, layers: [layer], activeLayerId: layer.id });
    useEditorStore.getState().setDocument(doc);

    const committed = useEditorStore.getState().scaleTextLayerUniformly(layer.id, 0.5, { x: 60, y: 70 }, doc);

    expect(committed).toBe(true);
    const after = useEditorStore.getState().document!.layers[0]!;
    expect(after.size).toEqual({ w: 100, h: 50 });
    expect(after.offset).toEqual({ x: 60, y: 70 });
  });

  // Defect: src/state/editorStore.ts:6379-6380 (addTextLayer)
  // Passing fontWeight: 300 without bold: false leaves bold: true (default from createTextContent)
  // contradicting fontWeight: 300.
  it.fails('addTextLayer derives bold from explicit fontWeight instead of keeping default bold: true', () => {
    const doc = createDocument({ name: 'Create', width: 400, height: 300, layers: [], activeLayerId: null });
    useEditorStore.getState().setDocument(doc);

    useEditorStore.getState().addTextLayer({ content: 'Light weight', fontWeight: 300 });
    const light = useEditorStore.getState().document!.layers.at(-1)!.text!;
    expect(light.fontWeight).toBe(300);
    expect(light.bold).toBe(false);
  });

  // Defect: src/state/editorStore.ts:6400-6401 (addTextLayer)
  // Passing a non-finite position writes NaN into text.x / text.y because Math.max/Math.min
  // propagate NaN instead of clamping with clampFiniteNumber.
  it.fails('addTextLayer rejects non-finite position coordinates instead of storing NaN in text.x and text.y', () => {
    const doc = createDocument({ name: 'CreateCoords', width: 400, height: 300, layers: [], activeLayerId: null });
    useEditorStore.getState().setDocument(doc);

    useEditorStore.getState().addTextLayer({ content: 'Bad coords', position: { x: Number.NaN, y: Number.POSITIVE_INFINITY } });
    const badPos = useEditorStore.getState().document!.layers.at(-1)!.text!;
    expect(Number.isFinite(badPos.x)).toBe(true);
    expect(Number.isFinite(badPos.y)).toBe(true);
  });

  // Defect: src/state/textStateHelpers.ts:173-179 (normalizeTextUpdate)
  // Passing { fontWeight: NaN } (e.g. a cleared numeric input) keeps fontWeight at 700 via
  // clampFiniteNumber, but flips bold from true to false because NaN >= 600 evaluates to false.
  it.fails('normalizeTextUpdate preserves bold when fontWeight is NaN instead of flipping bold to false', () => {
    const current = { ...createTextContent(400, 200), bold: true, fontWeight: 700 };
    const next = normalizeTextUpdate(current, { fontWeight: Number.NaN }, 400, 200);
    expect(next.fontWeight).toBe(700);
    expect(next.bold).toBe(true);
  });

  // Defect: src/state/editorStore.ts:3549-3552, 6701-6712 (setTextContent + runTextDocumentCommand)
  // Calling setTextContent on a rasterised (or non-text) layer falls through runTextDocumentCommand's
  // `!layer?.text` branch into runDocumentCommand, where updateLayer unconditionally returns a new
  // Document with a bumped revision even when the updater returns `current` unchanged — pushing a
  // phantom 'Edit text' command onto Undo and clearing Redo.
  it.fails('setTextContent on a rasterised layer is a true no-op that pushes no phantom Edit text history entry', () => {
    const doc = createDocument({ name: 'RasterNoOp', width: 300, height: 200, layers: [], activeLayerId: null });
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().addTextLayer({ content: 'Original' });
    const layerId = useEditorStore.getState().activeLayerId!;
    useEditorStore.getState().rasterizeTextLayer(layerId);

    const afterRaster = useEditorStore.getState();
    useEditorStore.getState().setTextContent(layerId, { content: 'Should not record history' });

    expect(useEditorStore.getState().document).toBe(afterRaster.document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(afterRaster.history.undoStack.length);
  });
});

describe('text layer lifecycle behaviours: create, edit races, presets, rasterise, undo', () => {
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

  it('handles odd layer names, clamped zero/huge sizes, and a clean second creation after cancelling the first', () => {
    const bg = createRasterLayer({ id: 'bg', name: 'Background', width: 200, height: 100 });
    const initial = createDocument({ name: 'Names', width: 200, height: 100, layers: [bg], activeLayerId: bg.id });
    useEditorStore.getState().setDocument(initial);

    // First creation with zero/huge sizes and whitespace-only name -> clamped, then cancelled cleanly.
    useEditorStore.getState().addTextLayer({
      name: '   ',
      content: 'First',
      fontSize: 0,
      boxWidth: 0,
      boxHeight: 99_999,
      letterSpacing: -999,
      lineHeight: 99,
    });
    const firstState = useEditorStore.getState();
    const firstLayer = firstState.document!.layers.find((entry) => entry.id === firstState.activeLayerId)!;
    expect(firstLayer.name).toBe('Text 2');
    expect(firstLayer.text).toMatchObject({ fontSize: 6, boxWidth: 1, boxHeight: 100, letterSpacing: -20, lineHeight: 3 });

    expect(firstState.cancelTextLayerCreation(firstLayer.id, firstState.history.undoStack.at(-1)!)).toBe(true);
    expect(useEditorStore.getState().document).toBe(initial);
    expect(useEditorStore.getState().activeLayerId).toBe(bg.id);

    // Second creation after cancel uses odd characters cleanly and undoes in one step.
    useEditorStore.getState().addTextLayer({
      name: '2026 "Promo" <script> 🇯🇵 & Co.',
      content: 'Line 1\nLine 2',
      fontSize: 99_999,
    });
    const secondLayer = useEditorStore.getState().document!.layers.find((entry) => entry.text)!;
    expect(secondLayer.name).toBe('2026 "Promo" <script> 🇯🇵 & Co.');
    expect(secondLayer.text?.fontSize).toBe(400);
    expect(secondLayer.text?.content).toBe('Line 1\nLine 2');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(initial);
  });

  it('applies a text style preset once, treats a repeat apply as a no-op, skips locked layers, and undoes cleanly', () => {
    const doc = createDocument({ name: 'Presets', width: 400, height: 300, layers: [], activeLayerId: null });
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().addTextLayer({ content: 'Headline', fontSize: 30 });
    const layerId = useEditorStore.getState().activeLayerId!;
    const beforePreset = useEditorStore.getState().document!;
    const undoDepth = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().applyTextStylePreset('text-poster');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(undoDepth + 1);
    expect(useEditorStore.getState().document!.layers[0]!.text).toMatchObject({ fontSize: 96, align: 'center', bold: true });

    // Repeating the same preset pushes no redundant history entry.
    useEditorStore.getState().applyTextStylePreset('text-poster');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(undoDepth + 1);

    // Undo restores exact prior text layer.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(beforePreset);

    // Locked layer ignores style presets.
    useEditorStore.getState().setLayerLocked(layerId, true);
    const lockedDepth = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().applyTextStylePreset('text-poster');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(lockedDepth);
  });

  it('preserves editable text sidecars across document-level flip, rotate, scale-image, crop, and resize-canvas', () => {
    const layer = createRasterLayer({ id: 'geo-text', name: 'Geo', width: 120, height: 40, offset: { x: 20, y: 15 } });
    layer.text = { ...createTextContent(120, 40), content: 'Badge', x: 5, y: 5 };
    const doc = createDocument({ name: 'DocGeo', width: 200, height: 100, layers: [layer], activeLayerId: layer.id });

    for (const op of [
      { kind: 'flip-horizontal' as const },
      { kind: 'rotate-90-cw' as const },
      { kind: 'scale-image' as const, width: 400, height: 200 },
      { kind: 'crop' as const, x: 10, y: 10, width: 100, height: 60 },
      { kind: 'resize-canvas' as const, width: 300, height: 200, anchor: 'center' as const },
    ]) {
      const plan = planDocumentGeometry(doc, op);
      expect(plan.kind).toBe('planned');
      if (plan.kind !== 'planned') continue;
      expect(plan.after.layers[0]!.text).toBe(layer.text);
      expect(plan.resourceEntries[0]!.source).toBeNull();
    }
  });
});
