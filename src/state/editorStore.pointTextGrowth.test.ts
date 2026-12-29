import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { createNewAdjustmentNode } from '@/engine/ops/registry';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { layerDocumentCorners, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { renderTextToPixels } from '@/lib/text/text';
import { applyTextMetric, captureTextMetricOwner } from '@/ui/panels/adjust/textMetricEntryModel';
import { TEXT_SOURCE_GROWTH_REFUSAL, TEXT_SOURCE_MEASUREMENT_REFUSAL } from '@/lib/text/textSourceCopy';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { snapshotTiles } from '@/test/snapshotTiles';
import { useDocumentTabsStore } from './documentTabsStore';
import { useEditorStore, type LayerResourceBridge } from './editorStore';

vi.mock('@/lib/text/text', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/text/text')>(),
  renderTextToPixels: vi.fn((_text, width: number, height: number) => new Uint8Array(width * height * 4).fill(37)),
}));

afterEach(() => {
  useEditorStore.getState().clearHistory();
  useEditorStore.getState().setResourceBridge(null);
  vi.unstubAllGlobals();
});

function setup(align: 'left' | 'center' | 'right' = 'left', selectionBounds?: { x: number; y: number; w: number; h: number }, offset = { x: 10, y: 20 }, photoSize = { width: 100, height: 60 }) {
  const ctx = {
    font: '', textAlign: 'left', textBaseline: 'top',
    measureText(text: string) {
      const fontSize = Number(/([0-9.]+)px/.exec(this.font)?.[1] ?? 24);
      const width = text.length * fontSize / 3;
      const left = this.textAlign === 'center' ? width / 2 : this.textAlign === 'right' ? width : 0;
      return { width, actualBoundingBoxLeft: left, actualBoundingBoxRight: width - left,
        actualBoundingBoxAscent: 0, actualBoundingBoxDescent: fontSize * 5 / 24 };
    },
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  const layer = createRasterLayer({ id: 'text', name: 'Text', width: 20, height: 10, offset });
  layer.text = { ...createTextContent(20, 10), content: 'Hi', x: 2, y: 2, align };
  const layers = photoSize.width === 100 && photoSize.height === 60 ? [layer]
    : [createRasterLayer({ id: 'photo', name: 'Photo', ...photoSize }), layer];
  const created = createDocument({ name: 'Growth', ...photoSize, layers, activeLayerId: layer.id });
  const document = selectionBounds ? { ...created, selection: { id: 'selection', width: 100, height: 60, data: new Float32Array(6000), bounds: selectionBounds, feather: 0 } } : created;
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(document);
  const snapshot = (id: string, width: number, height: number, fill: number): LayerResourceSnapshot => ({
    id, mask: null, source: { version: 1, role: 'resource-color', storage: 'rgba16f-float32', origin: 'webgl-lower-left', width, height,
      data: new Float32Array(width * height * 4).fill(fill) },
  });
  const resources = new Map([[layer.id, snapshot(layer.id, 20, 10, 0.125)]]);
  const tiles = snapshotTiles(resources, (id, width, height) => snapshot(id, width, height, 0));
  const capture = vi.fn(tiles.captureDrawableTiles);
  const restore = vi.fn(tiles.restoreDrawableTiles);
  const copy = (from: string, to: string) => { const current = resources.get(from); if (!current) return false; resources.set(to, { ...current, id: to }); return true; };
  const install = vi.fn((target: Layer, width: number, height: number) => {
    if (resources.has(target.id)) return false;
    resources.set(target.id, snapshot(target.id, width, height, 0.625));
    return true;
  });
  const dispose = vi.fn((id: string) => { resources.delete(id); });
  const bridge: LayerResourceBridge = {
    ...tiles, captureDrawableTiles: capture, restoreDrawableTiles: restore,
    maxTextureSize: 4096, installLayerPixelsChecked: install, copyLayerChecked: copy, restoreLayerChecked: copy,
    replaceLayerPixelsChecked: (target, width, height) => { resources.set(target.id, snapshot(target.id, width, height, 0.625)); return true; },
    applyCoverage: () => {}, applyCoverageRegion: () => {}, applyDisplacementWarp: () => {}, applyImage: () => {}, applyMask: () => {},
    captureCompositeSample: () => null, captureHistogram: () => null, clearLayer: () => {}, copyLayer: () => {}, copyMask: () => {},
    createMask: () => {}, deleteMask: () => {}, disposeBackup: dispose, disposeLayer: () => {}, duplicateLayer: () => {}, flipLayer: () => {},
    getPerfStats: () => null, invalidateEffectCache: () => {}, invalidateEffectCaches: () => {}, replaceMask: () => {},
    resampleDrawable: () => {}, restoreLayer: () => {}, restoreMask: () => {}, rotateLayer: () => {}, runBenchmark: () => null, uploadMask: () => {},
  };
  useEditorStore.getState().setResourceBridge(bridge);
  return { document, layer, resources, capture, restore, install, dispose, bridge, ctx };
}

describe('native point-text source growth', () => {
  it.each([[4000, 3000], [6000, 4000], [10000, 5000]])('keeps caption storage and history bounded on a %i × %i photo', (width, height) => {
    const { resources } = setup('left', undefined, undefined, { width, height });
    useEditorStore.getState().addTextLayer({ content: 'New text', fontSize: 200, position: { x: width * 0.8, y: height * 0.8 } });
    const before = useEditorStore.getState().document!;
    const layer = before.layers.find(entry => entry.id === before.activeLayerId)!;
    const original = resources.get(layer.id)!.source.data.slice();
    expect(layer.sourceSize.w * layer.sourceSize.h).toBeLessThan(100_000);
    expect(layer.offset.x + layer.text!.x).toBe(width * 0.8);
    expect(layer.offset.y + layer.text!.y).toBe(height * 0.8);
    const state = useEditorStore.getState();
    expect(state.commitTextSplices(layer.id, { documentId: before.id, expectedDocument: before, baseRevision: before.revision,
      baseContent: 'New text', splices: [{ start: 0, end: 8, insert: 'An ordinary caption' }], finalContent: 'An ordinary caption' })).toBe('committed');
    const after = useEditorStore.getState().document!;
    const edited = after.layers.find(entry => entry.id === layer.id)!;
    // Tiles in runs of one colour, not a copy of either layer.
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBeGreaterThan(0);
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBeLessThan(layer.sourceSize.w * layer.sourceSize.h);
    expect(useEditorStore.getState().documentByteAdmissionWarning).toBeNull();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(resources.get(layer.id)!.source.data).toEqual(original);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(after);
    expect(resources.get(layer.id)!.source.width).toBe(edited.sourceSize.w);
    // Words in a box drawn by hand take no more than the box.
    useEditorStore.getState().addTextLayer({ content: 'New text', boxWidth: 800, boxHeight: 300, position: { x: 100, y: 200 } });
    const box = useEditorStore.getState().document!.layers.find((entry) => entry.text?.boxHeight)!.sourceSize;
    expect(box.w * box.h).toBeLessThan(250_000);
  });

  it('grows compact captions for new lines and styled runs instead of clipping them to the placeholder', () => {
    setup();
    useEditorStore.getState().addTextLayer({ content: 'Hi', fontSize: 24, position: { x: 50, y: 30 } });
    const before = useEditorStore.getState().document!;
    const layer = before.layers.find(entry => entry.id === before.activeLayerId)!;
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer caption\nSecond line', underline: true,
      runs: [{ start: 0, end: 6, style: { fontSize: 40, italic: true } }] });
    const grown = useEditorStore.getState().document!.layers.find(entry => entry.id === layer.id)!;
    expect(grown.sourceSize.w).toBeGreaterThan(layer.sourceSize.w);
    expect(grown.sourceSize.h).toBeGreaterThan(layer.sourceSize.h);
    expect(grown.offset.x + grown.text!.x).toBe(50);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('keeps words dragged up and left past their own pixels while they were edited, in one Undo step', () => {
    setup();
    useEditorStore.getState().addTextLayer({ content: 'Hi', fontSize: 24, position: { x: 50, y: 30 } });
    const before = useEditorStore.getState().document!;
    const layer = before.layers.find(entry => entry.id === before.activeLayerId)!;
    expect(useEditorStore.getState().commitTextSplices(layer.id, { documentId: before.id, expectedDocument: before, baseRevision: before.revision,
      baseContent: 'Hi', finalContent: 'Hi', splices: [], layout: { x: layer.text!.x - 20, y: layer.text!.y - 10 } })).toBe('committed');
    const moved = useEditorStore.getState().document!.layers.find(entry => entry.id === layer.id)!;
    expect([moved.offset.x + moved.text!.x, moved.offset.y + moved.text!.y]).toEqual([30, 20]);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('disposes the placeholder source when its new placement is cancelled', () => {
    const { bridge } = setup();
    const dispose = vi.fn();
    useEditorStore.getState().setResourceBridge({ ...bridge, disposeLayer: dispose });
    const before = useEditorStore.getState().document;
    useEditorStore.getState().addTextLayer({ content: 'New text' });
    const state = useEditorStore.getState();
    const id = state.activeLayerId!;
    expect(state.cancelTextLayerCreation(id, state.history.undoStack.at(-1)!)).toBe(true);
    expect(dispose).toHaveBeenCalledExactlyOnceWith(id);
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
  });

  it.each([20, 28])('draws a copy that was given other words from those words, on Redo too, in a layer %i wide', (w) => {
    const { bridge, layer } = setup();
    const shown = new Map([[layer.id, '20 Hi']]);
    useEditorStore.getState().setResourceBridge({ ...bridge,
      createLayer: ({ id, sourceSize }) => { shown.set(id, `${sourceSize.w} `); },
      disposeLayer: (id) => { shown.delete(id); },
      duplicateLayer: (from, { id }) => { shown.set(id, shown.get(from)!); },
      installLayerPixelsChecked: () => false,
      // As in the app: new pixels never change the size of a layer.
      replaceLayerPixelsChecked: ({ id }, width) => Boolean(shown.get(id)?.startsWith(`${width} `)
        && shown.set(id, `${width} ${vi.mocked(renderTextToPixels).mock.lastCall![0].content}`)),
    });
    useEditorStore.getState().duplicateActiveLayer({ moved: { layerIds: [layer.id], place: (withCopies, copyIds) => ({ ...withCopies,
      layers: withCopies.layers.map((copy) => (copy.id === copyIds.get(layer.id) ? { ...copy, sourceSize: { w, h: 10 }, text: { ...copy.text!, content: 'Ho' } } : copy)) }) } });
    const copyId = useEditorStore.getState().document!.activeLayerId!;
    expect(shown.get(copyId)).toBe(`${w} Ho`);
    useEditorStore.getState().undo();
    expect([...shown]).toEqual([[layer.id, '20 Hi']]);
    useEditorStore.getState().redo();
    expect(shown.get(copyId)).toBe(`${w} Ho`);
  });

  it('does not publish a newly measured text source over a changed document', () => {
    const { ctx, bridge } = setup();
    const foreign = createDocument({ name: 'Foreign', width: 100, height: 60, layers: [], activeLayerId: null });
    const createLayer = vi.fn();
    useEditorStore.getState().setResourceBridge({ ...bridge, createLayer });
    ctx.measureText = () => {
      useEditorStore.setState({ document: foreign });
      return { width: 30, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 30, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 5 };
    };
    useEditorStore.getState().addTextLayer({ content: 'Caption' });
    expect(useEditorStore.getState().document).toBe(foreign);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(createLayer).not.toHaveBeenCalled();
  });

  it('grows the source and restores exact native before/after through Undo and Redo', () => {
    const { document, layer, resources } = setup();
    vi.mocked(renderTextToPixels).mockClear();
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    const after = useEditorStore.getState().document!;
    const grown = after.layers[0]!;
    expect(grown.sourceSize.w).toBeGreaterThan(layer.sourceSize.w);
    expect(grown.offset.x + grown.text!.x).toBe(layer.offset.x + layer.text!.x);
    expect(resources.get(layer.id)?.source.width).toBe(grown.sourceSize.w);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.625);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.125);
    expect(resources.get(layer.id)?.source.width).toBe(20);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(after);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.625);
    expect(renderTextToPixels).toHaveBeenCalledOnce();
    expect([...resources.keys()]).toEqual([layer.id]);
  });

  it('gives a layer back its size when its words are smaller again, and undoes both steps with the layer hidden', () => {
    const { document, layer, resources } = setup();
    const state = useEditorStore.getState();
    state.setTextContent(layer.id, { content: 'A much longer label\nthat goes on\nand on' });
    const large = useEditorStore.getState().document!.layers[0]!;
    state.setTextContent(layer.id, { content: 'Hey' });
    const small = useEditorStore.getState().document!.layers[0]!;
    expect(small.sourceSize.w * small.sourceSize.h).toBeLessThan(large.sourceSize.w * large.sourceSize.h / 5);
    expect(resources.get(layer.id)!.source.width).toBe(small.sourceSize.w);
    expect(small.offset.x + small.text!.x).toBe(large.offset.x + large.text!.x);
    // No History step, but a new layer all the same.
    state.setLayerVisibility(layer.id, false, false);
    state.undo();
    expect(resources.get(layer.id)!.source.width).toBe(large.sourceSize.w);
    state.undo();
    expect(useEditorStore.getState().document!.layers[0]!.text).toBe(document.layers[0]!.text);
    expect(resources.get(layer.id)!.source.data[0]).toBe(0.125);
  });
  it('reports the exact grown publication for inline text splices', () => {
    const { document, layer } = setup();
    const state = useEditorStore.getState();
    expect(state.commitTextSplices(layer.id, {
      documentId: document.id, expectedDocument: document, baseRevision: document.revision,
      baseContent: 'Hi', splices: [{ start: 0, end: 2, insert: 'Longer label' }], finalContent: 'Longer label',
    })).toBe('committed');
    const after = useEditorStore.getState().document!;
    expect(after.layers[0]!.sourceSize.w).toBeGreaterThan(layer.sourceSize.w);
    expect(after.layers[0]!.text!.content).toBe('Longer label');
  });

  it.each<[string, (layer: Layer) => Partial<Layer>]>([
    ['clipped', () => ({ clipToBelow: true })],
    ['adjusted', () => ({ effects: [createNewAdjustmentNode('exposure')] })],
    ['flipped', (layer) => ({ quad: layerQuadFromCorners([1, 0, 3, 2].map((at) => layerDocumentCorners(layer)[at]!))! })],
  ])('gives %s words the room for what is typed after, and one Undo takes it back', (_name, change) => {
    const { document, layer } = setup();
    useEditorStore.getState().setDocument({ ...document, layers: [{ ...layer, ...change(layer) }] });
    const before = useEditorStore.getState().document!;
    expect(useEditorStore.getState().commitTextSplices(layer.id, {
      documentId: before.id, expectedDocument: before, baseRevision: before.revision,
      baseContent: 'Hi', splices: [{ start: 0, end: 2, insert: 'Longer label' }], finalContent: 'Longer label',
    })).toBe('committed');
    expect(useEditorStore.getState().document!.layers[0]!.sourceSize.w).toBeGreaterThan(layer.sourceSize.w);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('gives words the area of the photo with their mask, and Undo puts their pixels back', () => {
    const { bridge, document } = setup();
    const regridLayer = vi.fn();
    useEditorStore.getState().setResourceBridge({ ...bridge, effectReach: () => 0, regridLayer });
    useEditorStore.getState().addLayerMask('white');
    expect(useEditorStore.getState().document!.layers[0]).toMatchObject({ hasMask: true, offset: { x: 0, y: 0 }, sourceSize: { w: 100, h: 60 }, text: { x: 12, y: 22 } });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(regridLayer.mock.calls.map(([, rect]) => rect)).toEqual([{ x: -10, y: -20, w: 100, h: 60 }, { x: 10, y: 20, w: 20, h: 10 }]);
  });

  it.each([90, -90, 31])('commits longer inline text at %i° without moving the draft anchor', degrees => {
    const { layer, resources } = setup();
    const state = useEditorStore.getState();
    state.setTextContent(layer.id, { content: 'AV\nAV' });
    state.rotateLayerByDegrees(layer.id, degrees);
    const before = useEditorStore.getState().document!;
    const original = before.layers[0]!;
    const oldSource = resources.get(layer.id)!.source;
    const oldHistoryDepth = useEditorStore.getState().history.undoStack.length;
    const finalContent = 'AVAILABILITY\nDELIVERIES';
    expect(state.commitTextSplices(layer.id, {
      documentId: before.id, expectedDocument: before, baseRevision: before.revision,
      baseContent: 'AV\nAV', splices: [{ start: 0, end: 5, insert: finalContent }], finalContent,
    })).toBe('committed');

    const after = useEditorStore.getState().document!;
    const grown = after.layers[0]!;
    expect(grown.sourceSize.w).toBeGreaterThan(original.sourceSize.w);
    expect(grown.rotation).toBe(original.rotation);
    expect(grown.text!.content).toBe(finalContent);
    const anchorBefore = sourceToDocumentPoint(original, original.text!);
    const anchorAfter = sourceToDocumentPoint(grown, grown.text!);
    expect(anchorAfter.x).toBeCloseTo(anchorBefore.x, 10);
    expect(anchorAfter.y).toBeCloseTo(anchorBefore.y, 10);
    const grownSource = resources.get(layer.id)!.source;
    expect(grownSource.width).toBe(grown.sourceSize.w);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(oldHistoryDepth + 1);
    state.undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(resources.get(layer.id)!.source).toEqual(oldSource);
    state.redo();
    expect(useEditorStore.getState().document).toBe(after);
    expect(resources.get(layer.id)!.source).toEqual(grownSource);
  });

  it('refuses oversized rotated growth before changing pixels or History', () => {
    const { layer, bridge, resources, capture, install } = setup();
    const state = useEditorStore.getState();
    state.rotateLayerByDegrees(layer.id, 90);
    state.setResourceBridge({ ...bridge, maxTextureSize: 20 });
    const before = useEditorStore.getState();
    const oldSource = resources.get(layer.id);
    state.setTextContent(layer.id, { content: 'Longer label' });
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(resources.get(layer.id)).toBe(oldSource);
    expect(capture).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().documentByteAdmissionWarning?.message).toBe(TEXT_SOURCE_GROWTH_REFUSAL);
  });

  it('refuses a new text no canvas can hold with that reason, not as a full graphics card', () => {
    const { bridge, install } = setup();
    const state = useEditorStore.getState();
    state.setResourceBridge({ ...bridge, maxTextureSize: 4 });
    const before = useEditorStore.getState();
    state.addTextLayer({ content: 'Longer label', position: { x: 0, y: 0 } });
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().documentByteAdmissionWarning?.message).toBe(TEXT_SOURCE_GROWTH_REFUSAL);
  });

  it('keeps the existing centered source geometry for rotated text', () => {
    const { layer } = setup();
    const state = useEditorStore.getState();
    state.rotateLayerByDegrees(layer.id, 90);
    const before = useEditorStore.getState().document!.layers[0]!;
    vi.mocked(renderTextToPixels).mockImplementationOnce((_text, width, height) => {
      const pixels = new Uint8Array(width * height * 4);
      for (let y = 0; y < 5; y++) pixels.fill(255, y * width * 4, (y * width + 10) * 4);
      return pixels;
    });
    state.centerTextLayer(layer.id, 'horizontal');
    const centered = useEditorStore.getState().document!.layers[0]!;
    expect(centered.text!.x).toBe(before.text!.x + 45);
    expect(centered.sourceSize).toBe(before.sourceSize);
    expect(centered.size).toBe(before.size);
    expect(centered.offset).toBe(before.offset);
  });

  it.each([false, true])('confirms the exact grown publication from a numeric text metric, and moves the words to a typed place (flipped: %s)', (flipped) => {
    const { document, layer } = setup();
    const quad = flipped ? layerQuadFromCorners([1, 0, 3, 2].map((at) => layerDocumentCorners(layer)[at]!))! : undefined;
    const state = useEditorStore.getState();
    state.setDocument({ ...document, layers: [{ ...layer, quad }] });
    useEditorStore.setState({ hubOpen: false, zenMode: false, experienceMode: 'pro', collapsedPanels: { ...state.collapsedPanels, properties: false } });
    const owner = captureTextMetricOwner(document.id, layer.id);
    expect(owner).not.toBeNull();
    expect(applyTextMetric(owner!, 'fontSize', 80, { min: 1, max: 200, step: 1 }, () => true)).toBe('applied');
    const after = useEditorStore.getState().document!;
    expect(after.layers[0]!.text!.fontSize).toBe(80);
    expect(after.layers[0]!.sourceSize.w).toBeGreaterThan(layer.sourceSize.w);
    expect(applyTextMetric(captureTextMetricOwner(document.id, layer.id)!, 'x', -7, { min: -99, max: 99, step: 1 }, () => true)).toBe('applied');
    const [moved] = useEditorStore.getState().document!.layers;
    expect(sourceToDocumentPoint(moved!, moved!.text!).x).toBeCloseTo(-7);
    expect(moved!.text).toBe(after.layers[0]!.text);
  });

  it('hides no word of a drawn box for a typed size or a narrower width, and leaves a typed height alone', () => {
    const { ctx, document, layer } = setup('left', undefined, undefined, { width: 400, height: 300 });
    Object.assign(ctx, Object.fromEntries(['save', 'restore', 'beginPath', 'rect', 'clip'].map((name) => [name, () => {}])));
    const text = { ...layer.text!, content: 'One two', fontSize: 24, boxWidth: 80, boxHeight: 40, overflow: 'clip' as const };
    const state = useEditorStore.getState();
    useEditorStore.setState({ hubOpen: false, zenMode: false, experienceMode: 'pro', collapsedPanels: { ...state.collapsedPanels, properties: false } });
    const heightAfter = (field: 'fontSize' | 'boxWidth' | 'boxHeight', value: number) => {
      state.setDocument({ ...document, layers: document.layers.map((entry) => (entry.id === layer.id ? { ...layer, text } : entry)) });
      expect(applyTextMetric(captureTextMetricOwner(document.id, layer.id)!, field, value, { min: 1, max: 400, step: 1 }, () => true)).toBe('applied');
      return useEditorStore.getState().document!.layers.find((entry) => entry.id === layer.id)!.text!.boxHeight;
    };
    expect(heightAfter('fontSize', 48)).toBe(Math.ceil(2 * 48 * text.lineHeight));
    expect(heightAfter('boxWidth', 50)).toBe(Math.ceil(2 * 24 * text.lineHeight));
    expect(heightAfter('boxHeight', 20)).toBe(20);
  });

  it('centers grown text in document coordinates rather than source coordinates', () => {
    const { layer } = setup();
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    useEditorStore.getState().centerTextLayer(layer.id, 'horizontal');
    const centered = useEditorStore.getState().document!.layers[0]!;
    expect(centered.offset.x + centered.text!.x + centered.text!.content.length * 4).toBe(50);
  });

  it.each(['left', 'center', 'right'] as const)('centers %s text after source growth and preserves Undo/Redo', align => {
    const { layer } = setup(align);
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    const beforeCenter = useEditorStore.getState().document!;
    useEditorStore.getState().centerTextLayer(layer.id, 'both');
    const after = useEditorStore.getState().document!;
    const text = after.layers[0]!;
    const width = text.text!.content.length * text.text!.fontSize / 3;
    const left = text.text!.align === 'center' ? width / 2 : text.text!.align === 'right' ? width : 0;
    expect(text.offset.x + text.text!.x - left + width / 2).toBeCloseTo(50);
    expect(text.offset.y + text.text!.y + text.text!.fontSize * 5 / 48).toBeCloseTo(30);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(beforeCenter);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(after);
  });
  it.each(['horizontal', 'vertical', 'both'] as const)('centers the %s axis in document coordinates', axis => {
    const { layer } = setup('right');
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    const before = useEditorStore.getState().document!.layers[0]!;
    const oldWorldX = before.offset.x + before.text!.x;
    const oldWorldY = before.offset.y + before.text!.y;
    useEditorStore.getState().centerTextLayer(layer.id, axis);
    const after = useEditorStore.getState().document!.layers[0]!;
    const width = after.text!.content.length * after.text!.fontSize / 3;
    if (axis === 'vertical') expect(after.offset.x + after.text!.x).toBe(oldWorldX);
    else expect(after.offset.x + after.text!.x - width / 2).toBeCloseTo(50);
    if (axis === 'horizontal') expect(after.offset.y + after.text!.y).toBe(oldWorldY);
    else expect(after.offset.y + after.text!.y + after.text!.fontSize * 5 / 48).toBeCloseTo(30);
  });
  it.each([
    ['width', 'canvas', { x: 0, y: 0, w: 100, h: 60 }],
    ['width', 'selection', { x: 25, y: 12, w: 40, h: 20 }],
    ['bounds', 'canvas', { x: 0, y: 0, w: 100, h: 60 }],
    ['bounds', 'selection', { x: 25, y: 12, w: 40, h: 20 }],
  ] as const)('fits %s to %s in document coordinates', (operation, target, bounds) => {
    const { layer, resources } = setup('right', target === 'selection' ? bounds : undefined);
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    const before = useEditorStore.getState().document!;
    const beforeResource = resources.get(layer.id)!.source;
    const beforePixels = beforeResource.data.slice();
    if (operation === 'width') useEditorStore.getState().fitTextLayerToWidth(layer.id, target);
    else useEditorStore.getState().fitTextLayerToBounds(layer.id, target);
    const after = useEditorStore.getState().document!.layers[0]!;
    const width = after.text!.content.length * after.text!.fontSize / 3;
    expect(after.offset.x + after.text!.x - width / 2).toBeCloseTo(bounds.x + bounds.w / 2);
    expect(after.offset.x + after.text!.x - width).toBeGreaterThanOrEqual(bounds.x);
    expect(after.offset.x + after.text!.x).toBeLessThanOrEqual(bounds.x + bounds.w);
    if (operation === 'bounds') {
      expect(after.offset.y + after.text!.y + after.text!.fontSize * 5 / 48).toBeCloseTo(bounds.y + bounds.h / 2);
      expect(after.offset.y + after.text!.y).toBeGreaterThanOrEqual(bounds.y);
      expect(after.offset.y + after.text!.y + after.text!.fontSize * 5 / 24).toBeLessThanOrEqual(bounds.y + bounds.h);
    }
    const fittedDocument = useEditorStore.getState().document!;
    const fittedResource = resources.get(layer.id)!.source;
    const fittedPixels = fittedResource.data.slice();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(resources.get(layer.id)!.source.width).toBe(beforeResource.width);
    expect(resources.get(layer.id)!.source.data).toEqual(beforePixels);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(fittedDocument);
    expect(resources.get(layer.id)!.source.width).toBe(fittedResource.width);
    expect(resources.get(layer.id)!.source.data).toEqual(fittedPixels);
  });

  it('keeps a right-aligned logical anchor stable through Center and a later coordinate edit', () => {
    const { layer, ctx } = setup('right');
    ctx.measureText = () => ({ width: 100, actualBoundingBoxLeft: 100, actualBoundingBoxRight: -70, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 5 });
    useEditorStore.getState().setTextContent(layer.id, { content: 'Text with trailing spaces   ' });
    useEditorStore.getState().centerTextLayer(layer.id, 'horizontal');
    const centered = useEditorStore.getState().document!.layers[0]!;
    const originalAnchor = centered.offset.x + centered.text!.x;
    useEditorStore.getState().setTextContent(layer.id, { x: centered.text!.x });
    const after = useEditorStore.getState().document!.layers[0]!;
    expect(after.offset.x + after.text!.x).toBe(originalAnchor);
  });

  it('preserves a positive-bearing Center anchor across content, font, and color revisions', () => {
    const { layer, ctx } = setup('left', undefined, { x: 70, y: 20 });
    ctx.measureText = () => ({ width: 30, actualBoundingBoxLeft: -16, actualBoundingBoxRight: 26, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 5 });
    useEditorStore.getState().centerTextLayer(layer.id, 'horizontal');
    const centered = useEditorStore.getState().document!.layers[0]!;
    const anchor = { x: centered.offset.x + centered.text!.x, y: centered.offset.y + centered.text!.y };
    expect(centered.text!.x).toBeGreaterThanOrEqual(0);
    expect(centered.text!.x).toBeLessThanOrEqual(centered.sourceSize.w - 1);
    useEditorStore.getState().setTextContent(layer.id, { content: 'Updated' });
    useEditorStore.getState().setTextContent(layer.id, { fontSize: 30 });
    useEditorStore.getState().setTextContent(layer.id, { color: '#ff0000' });
    const after = useEditorStore.getState().document!.layers[0]!;
    expect(after.offset.x + after.text!.x).toBe(anchor.x);
    expect(after.offset.y + after.text!.y).toBe(anchor.y);
    expect(after.text).toMatchObject({ content: 'Updated', fontSize: 30, color: '#ff0000' });
  });

  it('fits a shortened revision after its source origin moved outside the document', () => {
    const { layer } = setup('right');
    useEditorStore.getState().setTextContent(layer.id, { content: 'A much longer label' });
    const expanded = useEditorStore.getState().document!.layers[0]!;
    expect(expanded.offset.x).toBeLessThan(0);
    useEditorStore.getState().setTextContent(layer.id, { content: 'Short' });
    const shortened = useEditorStore.getState().document!.layers[0]!;
    expect(shortened.sourceSize.w).toBeLessThan(expanded.sourceSize.w);
    expect(shortened.offset.x + shortened.text!.x).toBe(expanded.offset.x + expanded.text!.x);
    useEditorStore.getState().fitTextLayerToWidth(layer.id, 'canvas');
    const fitted = useEditorStore.getState().document!.layers[0]!;
    const width = fitted.text!.content.length * fitted.text!.fontSize / 3;
    expect(fitted.offset.x + fitted.text!.x - width / 2).toBeCloseTo(50);
  });

  it('keeps the native document and history when the minimum text size cannot fit', () => {
    const { document, layer, ctx, resources, install } = setup();
    ctx.measureText = () => ({ width: 1000, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 1000,
      actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 10 });
    const before = resources.get(layer.id)!.source.data.slice();
    const history = useEditorStore.getState().history;
    useEditorStore.getState().fitTextLayerToWidth(layer.id, 'canvas');
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
    expect(resources.get(layer.id)!.source.data).toEqual(before);
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().documentByteAdmissionWarning?.message).toBe(TEXT_SOURCE_MEASUREMENT_REFUSAL);
  });

  it('does not publish a fitted plan after measurement changes the document owner', () => {
    const { layer, ctx, resources, install } = setup();
    const foreign = createDocument({ name: 'Other', width: 100, height: 60, layers: [], activeLayerId: null });
    const before = resources.get(layer.id)!.source.data.slice();
    let switched = false;
    ctx.measureText = () => {
      if (!switched) { switched = true; useEditorStore.setState({ document: foreign }); }
      return { width: 30, actualBoundingBoxLeft: 1, actualBoundingBoxRight: 29,
        actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 10 };
    };
    useEditorStore.getState().fitTextLayerToWidth(layer.id, 'canvas');
    expect(switched).toBe(true);
    expect(useEditorStore.getState().document).toBe(foreign);
    expect(resources.get(layer.id)!.source.data).toEqual(before);
    expect(install).not.toHaveBeenCalled();
  });

  it('keeps the redo cursor and native source on a failed Undo, then allows retry', () => {
    const { document, layer, resources, restore } = setup();
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    const after = useEditorStore.getState().document!;
    const history = useEditorStore.getState().history;
    restore.mockImplementationOnce(() => { throw new Error('restore failed'); });
    expect(() => useEditorStore.getState().undo()).toThrow('restore failed');
    expect(useEditorStore.getState().document).toBe(after);
    expect(useEditorStore.getState().history).toBe(history);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.625);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.125);
  });
  it('replays through the current bridge, retains redo on failure, and retires only stage resources', () => {
    const { document, layer, resources, restore, bridge } = setup();
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    const after = useEditorStore.getState().document!;
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    const replay = vi.fn<NonNullable<LayerResourceBridge['restoreDrawableTiles']>>()
      .mockImplementationOnce(() => { throw new Error('redo refused'); })
      .mockImplementation((...tiles) => { restore(...tiles); });
    useEditorStore.getState().setResourceBridge({ ...bridge, restoreDrawableTiles: replay });
    const history = useEditorStore.getState().history;
    expect(() => useEditorStore.getState().redo()).toThrow('redo refused');
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.125);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(after);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.625);
    expect(replay).toHaveBeenCalledTimes(2);
    useEditorStore.getState().clearHistory();
    expect([...resources.keys()]).toEqual([layer.id]);
  });
  it('reconciles a subscriber throw after Undo publishes the exact grown command', () => {
    const { document, layer, resources } = setup();
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    let throws = true;
    const stop = useEditorStore.subscribe((next, previous) => {
      if (throws && next.document === document && next.document !== previous.document) { throws = false; throw new Error('subscriber'); }
    });
    try { expect(() => useEditorStore.getState().undo()).not.toThrow(); } finally { stop(); }
    expect(useEditorStore.getState().document).toBe(document);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.125);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });

  it('refuses unavailable native metrics before touching the source', () => {
    const { document, layer, ctx, capture, install } = setup();
    ctx.measureText = (text: string) => ({ width: text.length * 8, actualBoundingBoxLeft: Number.NaN, actualBoundingBoxRight: text.length * 8, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 5 });
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().documentByteAdmissionWarning?.message).toBe(TEXT_SOURCE_MEASUREMENT_REFUSAL);
    expect(capture).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
  });

  it('refuses missing growth ports before resource entry', () => {
    const { document, layer, bridge, capture, install } = setup();
    bridge.restoreDrawableTiles = undefined;
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(capture).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().documentByteAdmissionWarning?.message).toBe(TEXT_SOURCE_GROWTH_REFUSAL);
  });

  it('refuses a memory-heavy source before capture or allocation', () => {
    const { document, layer, bridge, ctx, capture, install } = setup();
    useEditorStore.getState().setResourceBridge({ ...bridge, maxTextureSize: 30_000_000 });
    ctx.measureText = () => ({ width: 20_000_000, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 20_000_000, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 5 });
    useEditorStore.getState().setTextContent(layer.id, { content: 'Huge' });
    expect(useEditorStore.getState().document).toBe(document);
    expect(capture).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().documentByteAdmissionWarning).not.toBeNull();
  });

  it('says that closing other photos helps when those hold the room', () => {
    // All but 44 kB of the limit.
    const page = createRasterLayer({ id: 'page', name: 'Page', width: 11_585, height: 11_585 });
    useEditorStore.getState().setDocument(createDocument({ name: 'Large', width: 11_585, height: 11_585, layers: [page], activeLayerId: page.id }));
    const session = useEditorStore.getState().captureDocumentSession();
    const { document, layer, capture } = setup();
    useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab('large'), kind: 'document', session }], activeTabId: 'growth' });
    try {
      useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
      expect(useEditorStore.getState().document).toBe(document);
      expect(capture).not.toHaveBeenCalled();
      expect(useEditorStore.getState().documentByteAdmissionWarning?.message).toContain('Close other photos');
    } finally {
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    }
  });

  it('does not install into a foreign document after capture reenters the store', () => {
    const { document, layer, capture, restore, resources } = setup();
    const foreign = { ...document, id: 'foreign' };
    const priorCapture = capture.getMockImplementation()!;
    capture.mockImplementationOnce((...asked) => {
      const result = priorCapture(...asked);
      useEditorStore.setState({ document: foreign });
      return result;
    });
    expect(() => useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' })).toThrow();
    expect(useEditorStore.getState().document).toBe(foreign);
    expect(restore).not.toHaveBeenCalled();
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.125);
  });
  it('keeps the old source and cursor when the checked live restore fails', () => {
    const { document, layer, restore, resources } = setup();
    restore.mockImplementationOnce(() => { throw new Error('install refused'); });
    expect(() => useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' })).toThrow('install refused');
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.125);
  });

  it('does not publish over a foreign owner installed by stage cleanup', () => {
    const { document, layer, dispose, bridge } = setup();
    const foreign = { ...document, id: 'foreign' };
    const foreignHistory = { ...useEditorStore.getState().history };
    const foreignBridge = { ...bridge };
    const priorDispose = dispose.getMockImplementation()!;
    dispose.mockImplementationOnce((id: string) => { priorDispose(id); useEditorStore.setState({ document: foreign, history: foreignHistory, resourceBridge: foreignBridge }); });
    expect(() => useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' })).toThrow();
    expect(useEditorStore.getState().document).toBe(foreign);
    expect(useEditorStore.getState().history).toBe(foreignHistory);
    expect(useEditorStore.getState().resourceBridge).toBe(foreignBridge);
  });
  it('does not publish over a foreign owner installed by a cleanup-warning subscriber', () => {
    const { document, layer, dispose, restore, bridge } = setup();
    const foreign = { ...document, id: 'foreign-warning' };
    const foreignHistory = { ...useEditorStore.getState().history };
    const foreignBridge = { ...bridge };
    const write = restore.getMockImplementation()!;
    restore.mockImplementationOnce((...tiles) => {
      write(...tiles);
      dispose.mockImplementationOnce(() => { throw new Error('cleanup failed'); });
    });
    const stop = useEditorStore.subscribe((next, previous) => {
      if (next.historyMemoryWarning !== previous.historyMemoryWarning) useEditorStore.setState({ document: foreign, history: foreignHistory, resourceBridge: foreignBridge });
    });
    try {
      expect(() => useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' })).toThrow();
      expect(useEditorStore.getState().document).toBe(foreign);
      expect(useEditorStore.getState().history).toBe(foreignHistory);
      expect(useEditorStore.getState().resourceBridge).toBe(foreignBridge);
    } finally { stop(); }
  });

  it('keeps the prior document and native source when stage installation fails, and says so', () => {
    const { document, layer, resources, install } = setup();
    install.mockReturnValue(false);
    useEditorStore.getState().setTextContent(layer.id, { content: 'Longer label' });
    expect(useEditorStore.getState().historyMemoryWarning).not.toBeNull();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(resources.get(layer.id)?.source.data[0]).toBe(0.125);
  });

  it.each([0, 30, 90, -90])('uniformly scales point text at %i° sharply without breaking subsequent growth or Undo', (degrees) => {
    const { layer, resources } = setup();
    const state = useEditorStore.getState();
    state.setTextContent(layer.id, { content: '50% OFF', fontSize: 36 });
    if (degrees !== 0) state.rotateLayerByDegrees(layer.id, degrees);
    const before = useEditorStore.getState().document!;
    const beforeLayer = before.layers[0]!;
    const beforeSource = resources.get(layer.id)!.source;
    const beforeHistoryDepth = useEditorStore.getState().history.undoStack.length;
    const beforeTopLeft = sourceToDocumentPoint(beforeLayer, { x: 0, y: 0 });
    const theta = beforeLayer.rotation;
    const ux = Math.cos(theta);
    const uy = Math.sin(theta);
    const vx = -uy;
    const vy = ux;
    const expectedAnchor = {
      x: beforeTopLeft.x + beforeLayer.text!.x * 2 * ux + beforeLayer.text!.y * 2 * vx,
      y: beforeTopLeft.y + beforeLayer.text!.x * 2 * uy + beforeLayer.text!.y * 2 * vy,
    };

    expect(state.scaleTextLayerUniformly(layer.id, 2, beforeTopLeft, before)).toBe(true);

    const after = useEditorStore.getState().document!;
    const scaled = after.layers[0]!;
    expect(scaled.quad).toBeUndefined();
    expect(scaled.rotation).toBe(beforeLayer.rotation);
    expect(scaled.text!.fontSize).toBe(72);
    expect(scaled.size).toEqual(scaled.sourceSize);
    expect(scaled.sourceSize.w).toBeGreaterThan(beforeLayer.sourceSize.w);
    expect(resources.get(layer.id)!.source.width).toBe(scaled.sourceSize.w);
    const actualAnchor = sourceToDocumentPoint(scaled, scaled.text!);
    expect(actualAnchor.x).toBeCloseTo(expectedAnchor.x, 8);
    expect(actualAnchor.y).toBeCloseTo(expectedAnchor.y, 8);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(beforeHistoryDepth + 1);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Free transform');

    // Typing longer text afterward still grows the source instead of clipping.
    state.setTextContent(layer.id, { content: '50% OFF TODAY' });
    const grown = useEditorStore.getState().document!.layers[0]!;
    expect(grown.sourceSize.w).toBeGreaterThan(scaled.sourceSize.w);
    expect(grown.quad).toBeUndefined();

    // Undo the typing, then Undo the Free transform to restore exact prior document and source.
    state.undo();
    expect(useEditorStore.getState().document).toBe(after);
    state.undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(resources.get(layer.id)!.source).toEqual(beforeSource);

    // Redo restores the scaled document and native source dimensions.
    state.redo();
    expect(useEditorStore.getState().document).toBe(after);
    expect(resources.get(layer.id)!.source.width).toBe(scaled.sourceSize.w);
  });

  it('shrinks point text uniformly and refuses out-of-bounds or locked uniform scales', () => {
    const { layer, resources } = setup();
    const state = useEditorStore.getState();
    state.setTextContent(layer.id, { content: '50% OFF', fontSize: 72 });
    const before = useEditorStore.getState().document!;
    const beforeLayer = before.layers[0]!;
    const beforeTopLeft = sourceToDocumentPoint(beforeLayer, { x: 0, y: 0 });
    const beforeHistory = useEditorStore.getState().history;

    // Out-of-bounds scale (> 2000px or < 6px) returns false without mutating document/history.
    expect(state.scaleTextLayerUniformly(layer.id, 30, beforeTopLeft, before)).toBe(false);
    expect(state.scaleTextLayerUniformly(layer.id, 0.05, beforeTopLeft, before)).toBe(false);
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(beforeHistory);

    // Locked text layer refuses uniform scaling without mutating document/history.
    state.setLayerLocked(layer.id, true);
    const lockedDoc = useEditorStore.getState().document!;
    const lockedHistory = useEditorStore.getState().history;
    expect(state.scaleTextLayerUniformly(layer.id, 0.5, beforeTopLeft, lockedDoc)).toBe(false);
    expect(useEditorStore.getState().document).toBe(lockedDoc);
    expect(useEditorStore.getState().history).toBe(lockedHistory);
    state.setLayerLocked(layer.id, false);
    const unlockedDoc = useEditorStore.getState().document!;

    // Valid shrink updates fontSize and sourceSize cleanly and restores on Undo.
    expect(state.scaleTextLayerUniformly(layer.id, 0.5, beforeTopLeft, unlockedDoc)).toBe(true);
    const shrunk = useEditorStore.getState().document!.layers[0]!;
    expect(shrunk.text!.fontSize).toBe(36);
    expect(shrunk.sourceSize.w).toBeLessThan(beforeLayer.sourceSize.w);
    expect(shrunk.size).toEqual(shrunk.sourceSize);
    expect(resources.get(layer.id)!.source.width).toBe(shrunk.sourceSize.w);

    state.undo();
    expect(useEditorStore.getState().document).toBe(unlockedDoc);
  });
});
