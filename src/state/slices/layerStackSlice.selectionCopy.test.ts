import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

const bridge = {
  createLayer: vi.fn(),
  duplicateLayer: vi.fn(),
  disposeLayer: vi.fn(),
  applySelectionCoverage: vi.fn(() => true),
  invalidateEffectCache: vi.fn(),
  invalidateEffectCaches: vi.fn(),
} satisfies Partial<LayerResourceBridge>;

const state = () => useEditorStore.getState();
const labels = () => state().history.undoStack.map((command) => command.label);

/** A 40×40 document whose selection is a 10×10 square at (5, 8) plus one half-selected pixel at (15, 8). */
function documentWithSelection(source = createRasterLayer({ id: 'src', name: 'Photo', width: 40, height: 40 })): Document {
  const mask = new Float32Array(40 * 40);
  for (let y = 8; y < 18; y += 1) {
    for (let x = 5; x < 15; x += 1) mask[y * 40 + x] = 1;
  }
  mask[8 * 40 + 15] = 0.5;
  const top = createRasterLayer({ id: 'top', name: 'Top', width: 40, height: 40 });
  const document = createDocument({ name: 'Copy', width: 40, height: 40, layers: [source, top], activeLayerId: source.id });
  return { ...document, selection: createSelectionFromMask(40, 40, mask) };
}

beforeEach(() => {
  vi.clearAllMocks();
  bridge.applySelectionCoverage.mockImplementation(() => true);
  state().setResourceBridge(bridge as unknown as LayerResourceBridge);
});

describe('Layer via copy', () => {
  it('puts only the selected pixels on a new layer above the source, as one History step', () => {
    const before = documentWithSelection();
    state().setDocument(before);

    state().duplicateActiveLayer({ fromSelection: true }, false);

    const after = state().document!;
    expect(after.layers.map((layer) => layer.id)).toEqual(['src', expect.any(String), 'top']);
    const copy = after.layers[1]!;
    expect(copy).toMatchObject({ type: 'raster', size: { w: 40, h: 40 }, offset: { x: 0, y: 0 }, hasMask: false, clipToBelow: false });
    expect(after.activeLayerId).toBe(copy.id);
    expect(after.selection).toBe(before.selection);
    expect(labels()).toEqual(['Layer via copy']);

    expect(bridge.createLayer).toHaveBeenCalledWith(copy, [0, 0, 0, 0]);
    expect(bridge.duplicateLayer).not.toHaveBeenCalled();
    expect(bridge.applySelectionCoverage).toHaveBeenCalledTimes(1);
    const [targetId, kind, backupId, width, height, rect, coverage, color, erase] = bridge.applySelectionCoverage.mock.calls[0] as unknown as
      [string, string, string, number, number, { x: number; y: number; w: number; h: number }, Uint8Array, number[], boolean];
    expect([targetId, kind, backupId, width, height, color, erase]).toEqual([copy.id, 'layer', 'src', 40, 40, [0, 0, 0, 0], true]);
    expect(rect).toEqual({ x: 5, y: 8, w: 11, h: 10 });
    // Top-down rows, inverted: 0 keeps the pixel, 255 erases it, the feathered pixel keeps half.
    expect(coverage).toHaveLength(110);
    expect(coverage[0]).toBe(0);
    expect(coverage[10]).toBe(128);
    expect(coverage[11 + 10]).toBe(255);
    expect(coverage[109]).toBe(255);
    expect(coverage[9 * 11 + 9]).toBe(0);
  });

  it('undo removes the copy and its texture; redo makes and masks it again', () => {
    const before = documentWithSelection();
    state().setDocument(before);
    state().duplicateActiveLayer({ fromSelection: true }, false);
    const copyId = state().document!.activeLayerId!;

    state().undo();
    expect(bridge.disposeLayer).toHaveBeenCalledWith(copyId);
    expect(state().document!.layers.map((layer) => layer.id)).toEqual(['src', 'top']);
    expect(state().document!.activeLayerId).toBe('src');
    expect(state().document!.selection).toBe(before.selection);

    state().redo();
    expect(state().document!.activeLayerId).toBe(copyId);
    expect(bridge.createLayer).toHaveBeenCalledTimes(2);
    expect(bridge.applySelectionCoverage).toHaveBeenCalledTimes(2);
  });

  it('maps the selection into an offset layer and does nothing when the selection misses the layer', () => {
    const offset = createRasterLayer({ id: 'src', name: 'Photo', width: 20, height: 20, offset: { x: 3, y: 4 } });
    state().setDocument(documentWithSelection(offset));
    state().duplicateActiveLayer({ fromSelection: true }, false);
    const [, , , width, height, rect] = bridge.applySelectionCoverage.mock.calls[0] as unknown as [string, string, string, number, number, object];
    expect([width, height, rect]).toEqual([20, 20, { x: 2, y: 4, w: 11, h: 10 }]);
    expect(state().document!.layers[1]).toMatchObject({ offset: { x: 3, y: 4 }, size: { w: 20, h: 20 } });

    vi.clearAllMocks();
    const away = createRasterLayer({ id: 'src', name: 'Photo', width: 10, height: 10, offset: { x: 28, y: 28 } });
    const missed = documentWithSelection(away);
    state().setDocument(missed);
    state().duplicateActiveLayer({ fromSelection: true }, false);
    expect(state().document).toBe(missed);
    expect(labels()).toEqual([]);
    expect(bridge.createLayer).not.toHaveBeenCalled();
    expect(bridge.duplicateLayer).not.toHaveBeenCalled();
  });

  it('leaves no layer, texture or History entry when the masking write is refused', () => {
    const before = documentWithSelection();
    state().setDocument(before);
    bridge.applySelectionCoverage.mockImplementation(() => false);

    expect(() => state().duplicateActiveLayer({ fromSelection: true }, false)).toThrow();

    expect(state().document).toBe(before);
    expect(labels()).toEqual([]);
    const created = bridge.createLayer.mock.calls[0]![0] as { id: string };
    expect(bridge.disposeLayer).toHaveBeenCalledWith(created.id);
  });

  it('duplicates as before without a selection, or when the active layer is not raster', () => {
    const plain = documentWithSelection();
    state().setDocument({ ...plain, selection: null });
    state().duplicateActiveLayer({ fromSelection: true }, false);
    expect(labels()).toEqual(['Duplicate layer']);
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();

    const group = createGroupLayer({ id: 'g', name: 'Group', width: 40, height: 40 });
    state().setDocument({ ...plain, layers: [group, ...plain.layers.slice(1)], activeLayerId: 'g' });
    state().duplicateActiveLayer({ fromSelection: true }, false);
    expect(labels()).toEqual(['Duplicate layer']);
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();
  });
});
