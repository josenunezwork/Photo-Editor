import { afterEach, expect, it, vi } from 'vitest';
import { recordedFromHistoryV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { createEmptySelection, createSelectionFromMask } from '@/model/Selection';
import { reselectableSelection, useEditorStore } from './editorStore';
import type { LayerResourceBridge } from './layerResourceBridge';

const store = () => useEditorStore.getState();
afterEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  store().setDocument(null);
});

it.each([false, true])('selects a new adjustment and preserves deliberate multi-selection: %s', (multiple) => {
  store().newDocument(40, 30, 'white');
  store().addLayer();
  const before = store().document!;
  const ids = multiple ? before.layers.map(layer => layer.id) : [before.activeLayerId!];
  store().setLayerSelection(ids, before.activeLayerId!);
  store().clearHistory();
  store().addAdjustmentLayer('levels');
  const added = store().activeLayerId!;
  expect(added).not.toBe(before.activeLayerId);
  expect(store().selectedLayerIds).toEqual(multiple ? [...ids, added] : [added]);
  expect(store().history.undoStack).toHaveLength(1);
  store().undo();
  expect(store().document!.layers).toEqual(before.layers);
  expect(store().selectedLayerIds).toEqual(ids);
  store().redo();
  expect(store().selectedLayerIds).toEqual(multiple ? [...ids, added] : [added]);
});

const WIDTH = 8;
const HEIGHT = 6;
/** Hard, soft and unselected pixels; every value is exact in 8 bits, so History's snapshot returns it unchanged. */
const softCoverage = () => Float32Array.from({ length: WIDTH * HEIGHT }, (_, index) => (index % 3 === 0 ? 1 : index % 3 === 1 ? 51 / 255 : 0));

function openWithBridge(uploadMaskTopDown = vi.fn()) {
  store().newDocument(WIDTH, HEIGHT, 'white');
  const createMask = vi.fn();
  const disposeLayer = vi.fn();
  useEditorStore.setState({
    resourceBridge: { createMask, uploadMaskTopDown, uploadMask: vi.fn(), disposeLayer, disposeBackup: vi.fn() } as unknown as LayerResourceBridge,
  });
  return { createMask, uploadMaskTopDown, disposeLayer };
}

it('turns the selection into the new adjustment layer\'s mask in one undoable step', () => {
  const uploads: Array<[string, number, number, number[]]> = [];
  const bridge = openWithBridge(vi.fn((id: string, w: number, h: number, data: Float32Array) => { uploads.push([id, w, h, Array.from(data)]); }));
  store().setSelectionDirect(createSelectionFromMask(WIDTH, HEIGHT, softCoverage()));
  store().clearHistory();
  const before = store().document!;
  const coverage = Array.from(softCoverage());

  store().addAdjustmentLayer('levels');
  const added = store().document!.layers.find(layer => layer.id === store().activeLayerId)!;
  expect(added).toMatchObject({ type: 'adjustment', hasMask: true, maskEnabled: true, maskLinked: true });
  expect(store().document!.selection).toBeNull();
  expect(uploads).toEqual([[added.id, WIDTH, HEIGHT, coverage]]);
  expect(store().history.undoStack).toHaveLength(1);
  expect(store().document!.revision).toBe(before.revision + 1);

  store().undo();
  expect(bridge.disposeLayer.mock.calls).toEqual([[added.id]]);
  expect(store().document!.layers).toEqual(before.layers);
  expect(Array.from(store().document!.selection!.data)).toEqual(coverage);

  store().redo();
  expect(uploads).toHaveLength(2);
  expect(uploads[1]).toEqual(uploads[0]);
  expect(store().document!.selection).toBeNull();
  expect(store().document!.layers.at(-1)!.hasMask).toBe(true);
});

it('adds nothing and frees the mask when the upload fails', () => {
  const bridge = openWithBridge(vi.fn(() => { throw new Error('upload failed'); }));
  store().setSelectionDirect(createSelectionFromMask(WIDTH, HEIGHT, softCoverage()));
  store().clearHistory();
  const before = store().document;
  expect(() => store().addAdjustmentLayer('levels')).toThrow('upload failed');
  expect(bridge.disposeLayer).toHaveBeenCalledTimes(1);
  expect(store().document).toBe(before);
  expect(store().history.undoStack).toHaveLength(0);
});

it.each(['none', 'empty'] as const)('adds an unmasked adjustment when the selection is %s', (kind) => {
  const bridge = openWithBridge();
  if (kind === 'empty') store().setSelectionDirect(createEmptySelection(WIDTH, HEIGHT));
  const selection = store().document!.selection;
  store().addAdjustmentLayer('levels');
  expect(store().document!.layers.at(-1)).toMatchObject({ type: 'adjustment', hasMask: false });
  expect(store().document!.selection).toBe(selection);
  expect(bridge.createMask).not.toHaveBeenCalled();
});

it('a recording of select, then add an adjustment keeps the adjustment step', () => {
  openWithBridge();
  store().clearHistory();
  store().setSelectionDirect(createSelectionFromMask(WIDTH, HEIGHT, softCoverage()), 'Marquee select');
  store().addAdjustmentLayer('exposure');
  const recorded = recordedFromHistoryV1(store().history.undoStack, { startIndex: 0, endIndex: 1 }, new Map());
  expect(recorded.unrecorded).toEqual([]);
  expect(recorded.steps).toHaveLength(1);
});

it('Reselect brings back the selection a new adjustment took, and Undo restores it once', () => {
  openWithBridge();
  store().setSelectionDirect(createSelectionFromMask(WIDTH, HEIGHT, softCoverage()));
  store().clearHistory();
  const coverage = Array.from(softCoverage());
  const live = () => { const selection = store().document!.selection; return selection && Array.from(selection.data); };

  store().addAdjustmentLayer('levels');
  expect(live()).toBeNull();
  store().reselect();
  expect(live()).toEqual(coverage);
  expect(store().document!.layers.at(-1)!.hasMask).toBe(true);
  expect(store().history.undoStack.map(command => command.label)).toEqual(['Add Levels adjustment layer', 'Reselect']);

  store().undo();
  expect(live()).toBeNull();
  store().undo();
  expect(live()).toEqual(coverage);
  expect(store().document!.layers).toHaveLength(1);
  expect(store().history.undoStack).toHaveLength(0);
  expect(reselectableSelection(store())).toBeNull();
});

it('a failed add leaves nothing to reselect', () => {
  openWithBridge(vi.fn(() => { throw new Error('upload failed'); }));
  useEditorStore.setState({ droppedSelection: null });
  store().setSelectionDirect(createSelectionFromMask(WIDTH, HEIGHT, softCoverage()));
  expect(() => store().addAdjustmentLayer('levels')).toThrow('upload failed');
  expect(store().droppedSelection).toBeNull();
});
