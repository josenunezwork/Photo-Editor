import { layerContentPosition, layerContentSizedTo } from '@/lib/layer/layerContentGeometry';
import { layerTransformSize } from '@/lib/layer/layerQuad';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import { describe, expect, it, vi, beforeEach } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import type { Point } from '@/model/types';
import {
  createGroupLayer,
  createRasterLayer,
  createAdjustmentLayer,
  createLayerStyle,
  createTextContent,
  type Layer,
  type LayerStyleType,
} from '@/model/Layer';

import { createLayerPlacementSlice } from './layerPlacementSlice';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { rememberTransform, transformAgainOnCopy } from '@/state/transformAgain';
import { historyIconForCommand } from '@/state/history';
import { createLayerStyleSlice, layerStyleParamLabel, type LayerStyleCommitOptions } from './layerStyleSlice';
import { layerMaskCreateOptions, layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { createAnnotationSlice } from './annotationSlice';

function placementDocument(): Document {
  const layer = createRasterLayer({ id: 'active', name: 'Raster', width: 40, height: 30 });

  return createDocument({ name: 'Placement', width: 100, height: 80, layers: [layer], activeLayerId: 'active' });
}

describe('layerPlacementSlice', () => {
  it('commits nothing at all for an unusable offset or rotation, before any document is read', () => {
    // These guards sit ahead of the commit, not inside the document map, so a rejected value costs
    // no history entry and no revision bump. NaN arrives here from a cleared numeric field.
    const commitDocumentChange = vi.fn();
    const document = placementDocument();
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    slice.setLayerOffset('active', { x: Number.NaN, y: 4 });
    slice.setLayerOffset('active', { x: 4, y: Number.POSITIVE_INFINITY });
    slice.rotateLayerByDegrees('active', Number.NaN);
    slice.rotateLayerByDegrees('active', 1e-9);
    slice.setLayerRotation('active', Number.NaN);

    expect(commitDocumentChange).not.toHaveBeenCalled();
  });

  it('rounds a fractional offset once, on the way in, rather than per document map', () => {
    let document = placementDocument();
    const commitDocumentChange = (label: string, buildNext: (current: Document) => Document) => {
      document = buildNext(document);
      expect(label).toBe('Move layer');
    };
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    slice.setLayerOffset('active', { x: 12.6, y: -3.2 });

    expect(document.layers[0]?.offset).toEqual({ x: 13, y: -3 });
  });

  it('reads the document through the get port before fitting, and stays silent without one', () => {
    // Fitting resolves geometry before committing so an already-fitted layer costs no history.
    const commitDocumentChange = vi.fn();
    const empty = createLayerPlacementSlice({ get: () => ({ document: null }), commitDocumentChange });

    empty.fitLayerToBounds('active');
    empty.fillLayerToBounds('active');

    expect(commitDocumentChange).not.toHaveBeenCalled();

    const document = placementDocument();
    const present = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    present.fitLayerToBounds('active');

    expect(commitDocumentChange).toHaveBeenCalledWith('Fit layer to canvas', expect.any(Function));
  });
});

it('rotates a perspective quad about its centre and skips repeated numeric edits', () => {
  let document = placementDocument();
  document.layers[0]!.quad = { corners: [{ x: 5, y: 2 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }] };
  const before = document;
  const entries: Document[] = [];
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange: (_label, map) => {
    const next = map(document);
    if (next !== document) entries.push(document);
    document = next;
  } });
  slice.setLayerRotation('active', Math.PI / 6);
  const rotated = document;
  expect(rotated.layers[0]!.quad).not.toEqual(before.layers[0]!.quad);
  const center = (doc: Document) => doc.layers[0]!.quad!.corners.reduce((sum, p) => ({ x: sum.x + p.x / 4, y: sum.y + p.y / 4 }), { x: 0, y: 0 });
  expect(center(rotated).x).toBeCloseTo(center(before).x);
  expect(center(rotated).y).toBeCloseTo(center(before).y);
  slice.setLayerRotation('active', Math.PI / 6);
  slice.setLayerCorner('active', 0, rotated.layers[0]!.quad!.corners[0]);
  slice.setLayerOffset('active', rotated.layers[0]!.offset);
  expect(document).toBe(rotated);
  expect(entries).toEqual([before]);
  slice.rotateLayerByDegrees('active', 90);
  expect(document.layers[0]!.quad).not.toEqual(rotated.layers[0]!.quad);
});

it('resizes perspective geometry, rejects invalid corners, and makes repeated sizes a no-op', () => {
  let document = placementDocument();
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange: (_label, map) => { document = map(document); } });
  slice.setLayerCorner('active', 0, { x: 5, y: 2 });
  const warped = document;
  const old = layerTransformSize(document.layers[0]!);
  slice.setLayerSize('active', { w: old.w * 2, h: old.h * 2 });
  expect(layerTransformSize(document.layers[0]!).w).toBeCloseTo(old.w * 2);
  expect(document.layers[0]!.quad).not.toEqual(warped.layers[0]!.quad);
  const sized = document;
  slice.setLayerSize('active', layerTransformSize(document.layers[0]!));
  slice.setLayerCorner('active', 0, document.layers[0]!.quad!.corners[1]);
  expect(document).toBe(sized);
  slice.fitLayerToBounds('active');
  expect(document.layers[0]!.quad).not.toEqual(sized.layers[0]!.quad);
  const fitted = document;
  const corners = document.layers[0]!.quad!.corners;
  expect(Math.min(...corners.map((p) => p.x))).toBeCloseTo(0);
  expect(Math.max(...corners.map((p) => p.x))).toBeCloseTo(100);
  slice.fitLayerToBounds('active');
  expect(document).toBe(fitted);
  slice.fillLayerToBounds('active');
  expect(Math.min(...document.layers[0]!.quad!.corners.map((p) => p.y))).toBeCloseTo(0);
  expect(Math.max(...document.layers[0]!.quad!.corners.map((p) => p.y))).toBeCloseTo(80);
});

it('never calls the commit port for unchanged, rejected, locked or unsupported numeric geometry', () => {
  const document = placementDocument();
  const commitDocumentChange = vi.fn();
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });
  slice.setLayerSize('active', { w: 40, h: 30 });
  slice.setLayerRotation('active', 0);
  slice.setLayerOffset('active', { x: 0, y: 0 });
  slice.setLayerPosition('active', 'x', 0);
  slice.setLayerPosition('active', 'y', Number.NaN);
  slice.setLayerCorner('active', 0, { x: 0, y: 0 });
  slice.setLayerCorner('active', 0, { x: 40, y: 0 });
  slice.setLayerSize('active', { w: 0, h: 30 });
  slice.setLayerSize('missing', { w: 80, h: 60 });
  document.layers[0]!.locked = true;
  slice.setLayerPosition('active', 'x', 10);
  slice.setLayerSize('active', { w: 80, h: 60 });
  slice.setLayerRotation('active', 1);
  document.layers[0]!.locked = false;
  document.layers[0]!.type = 'group';
  slice.setLayerSize('active', { w: 80, h: 60 });
  expect(commitDocumentChange).not.toHaveBeenCalled();
});

it.each(['w', 'h'] as const)('changes exact %s independently and scales both axes in one command', (axis) => {
  let document = placementDocument();
  const before = document;
  const entries: Document[] = [];
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange: (_label, map) => {
    entries.push(document);
    document = map(document);
  } });
  slice.setLayerSize('active', { ...document.layers[0]!.size, [axis]: 60.12345 });
  expect(document.layers[0]!.size[axis]).toBe(60.12345);
  expect(document.layers[0]!.size[axis === 'w' ? 'h' : 'w']).toBe(axis === 'w' ? 30 : 40);
  expect(entries).toEqual([before]);
  const size = document.layers[0]!.size;
  slice.setLayerSize('active', { w: size.w * 1.125, h: size.h * 1.125 });
  expect(document.layers[0]!.size).toEqual({ w: size.w * 1.125, h: size.h * 1.125 });
  expect(entries).toHaveLength(2);
});

it.each([0, 1, 2, 3])('edits both coordinates of corner %i with one command per edit', (index) => {
  let document = placementDocument();
  const commitDocumentChange = vi.fn((_label: string, map: (doc: Document) => Document) => { document = map(document); });
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });
  const corners = [{ x: 2.12345, y: 3.12345 }, { x: 43.23456, y: 2.23456 }, { x: 42.34567, y: 33.34567 }, { x: 1.45678, y: 32.45678 }];
  slice.setLayerCorner('active', index, corners[index]!);
  expect(document.layers[0]!.quad?.corners[index]).toEqual(corners[index]);
  slice.setLayerCorner('active', index, corners[index]!);
  expect(commitDocumentChange).toHaveBeenCalledTimes(1);
});

it('aligns, centers, and anchors rotated and quad layers inside a group in one History step, stays idempotent, and leaves groups alone', () => {
  const group = createGroupLayer({ id: 'grp', name: 'Group', width: 200, height: 150 });
  const rotated = createRasterLayer({ id: 'rot', name: 'Rotated', parentId: group.id, width: 60, height: 40, offset: { x: 10, y: 15 }, rotation: Math.PI / 4 });
  const quad = {
    ...createRasterLayer({ id: 'quad', name: 'Quad', parentId: group.id, width: 50, height: 30, offset: { x: 0, y: 0 } }),
    quad: { corners: [{ x: 40, y: 30 }, { x: 100, y: 25 }, { x: 95, y: 80 }, { x: 35, y: 75 }] as const },
  };
  let document: Document = createDocument({ name: 'Grouped align', width: 200, height: 150, layers: [group, rotated, quad], activeLayerId: rotated.id });
  const history: Document[] = [];
  const slice = createLayerPlacementSlice({
    get: () => ({ document }),
    commitDocumentChange: (_label, map) => {
      const next = map(document);
      if (next !== document) {
        history.push(document);
        document = next;
      }
    },
  });

  // Group layer itself is never moved.
  slice.alignLayer(group.id, 'right');
  slice.centerLayer(group.id);
  slice.snapLayerToAnchor(group.id, 'bottom-right');
  expect(history).toHaveLength(0);

  // Rotated child aligns flush to right edge in one step, repeat is a no-op, undo restores exact prior document.
  const beforeRotated = document;
  slice.alignLayer(rotated.id, 'right');
  const alignedRotated = document.layers.find((layer) => layer.id === rotated.id)!;
  const alignedBounds = layerDocumentBounds(alignedRotated);
  expect(alignedBounds.x + alignedBounds.w).toBeCloseTo(200, 9);
  expect(alignedRotated.offset.y).toBe(15);
  expect(history).toHaveLength(1);
  slice.alignLayer(rotated.id, 'right');
  expect(history).toHaveLength(1);
  document = history.pop()!;
  expect(document).toBe(beforeRotated);

  // Quad child whose raw offset is already (0, 0) still aligns flush to left edge and anchors in one step each.
  const beforeQuad = document;
  slice.alignLayer(quad.id, 'left');
  const alignedQuad = document.layers.find((layer) => layer.id === quad.id)!;
  expect(layerDocumentBounds(alignedQuad).x).toBeCloseTo(0, 9);
  expect(history).toHaveLength(1);
  slice.alignLayer(quad.id, 'left');
  expect(history).toHaveLength(1);
  document = history.pop()!;
  expect(document).toBe(beforeQuad);

  slice.centerLayer(quad.id);
  const centeredQuad = layerDocumentBounds(document.layers.find((layer) => layer.id === quad.id)!);
  expect(centeredQuad.x + centeredQuad.w / 2).toBeCloseTo(100, 9);
  expect(centeredQuad.y + centeredQuad.h / 2).toBeCloseTo(75, 9);
  expect(history).toHaveLength(1);
  slice.centerLayer(quad.id);
  expect(history).toHaveLength(1);
  document = history.pop()!;
  expect(document).toBe(beforeQuad);

  slice.snapLayerToAnchor(quad.id, 'bottom-right');
  const anchoredQuad = layerDocumentBounds(document.layers.find((layer) => layer.id === quad.id)!);
  expect(anchoredQuad.x + anchoredQuad.w).toBeCloseTo(200, 9);
  expect(anchoredQuad.y + anchoredQuad.h).toBeCloseTo(150, 9);
  expect(history).toHaveLength(1);
  slice.snapLayerToAnchor(quad.id, 'bottom-right');
  expect(history).toHaveLength(1);
  document = history.pop()!;
  expect(document).toBe(beforeQuad);
});

it('fits and fills a rotated layer by its visible box once, with no second history entry', () => {
  for (const fill of [false, true]) {
    let document = placementDocument();
    document.layers[0]!.rotation = Math.PI / 4;
    const labels: string[] = [];
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange: (label, map) => {
      const next = map(document);
      if (next !== document) labels.push(label);
      document = next;
    } });
    const run = () => (fill ? slice.fillLayerToBounds('active') : slice.fitLayerToBounds('active'));
    run();
    const bounds = layerDocumentBounds(document.layers[0]!);
    const ratio = fill ? Math.max(bounds.w / 100, bounds.h / 80) : Math.min(bounds.w / 100, bounds.h / 80);
    expect(fill ? Math.min(bounds.w / 100, bounds.h / 80) : Math.max(bounds.w / 100, bounds.h / 80)).toBeCloseTo(1, 6);
    expect(fill ? ratio >= 1 - 1e-6 : ratio <= 1 + 1e-6).toBe(true);
    expect(bounds.x + bounds.w / 2).toBeCloseTo(50, 6);
    expect(bounds.y + bounds.h / 2).toBeCloseTo(40, 6);
    expect(document.layers[0]!.rotation).toBe(Math.PI / 4);
    run();
    expect(labels).toHaveLength(1);
  }
});

describe('layerPlacementSlice and locked groups', () => {
  it('leaves a layer inside a locked group where it is, as it leaves a locked layer', () => {
    const group = createGroupLayer({ id: 'g', name: 'Group', width: 100, height: 80, locked: true });
    const child = createRasterLayer({ id: 'active', name: 'Raster', width: 40, height: 30, parentId: 'g', offset: { x: 5, y: 7 } });
    const start = createDocument({ name: 'Placement', width: 100, height: 80, layers: [group, child], activeLayerId: 'active' });
    let document = start;
    const commitDocumentChange = (_label: string, buildNext: (current: Document) => Document) => {
      document = buildNext(document);
    };
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    slice.setLayerOffset('active', { x: 20, y: 20 });
    slice.alignLayer('active', 'left');
    slice.centerLayer('active');
    slice.fitLayerToBounds('active');
    slice.fillLayerToBounds('active');
    slice.rotateLayerByDegrees('active', 90);
    slice.resetLayerTransform('active');
    slice.setLayerSize('active', { w: 10, h: 10 });
    slice.setLayerRotation('active', 0.5);

    expect(document).toBe(start);
  });
});

describe('layerStackSlice.selectionCopy', () => {
  const bridge = {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn(),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    disposeBackup: vi.fn(),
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

    it('cuts in one History step, and Undo or a refused write puts the source pixels back', () => {
      const before = documentWithSelection();
      state().setDocument(before);
      // Several selected layers: nothing is cut, and nothing is duplicated instead.
      state().setLayerSelection(['src', 'top'], 'src');
      state().duplicateActiveLayer({ cut: true, fromSelection: true }, false);
      expect(labels()).toEqual([]);
      state().setLayerSelection(['src'], 'src');
      state().duplicateActiveLayer({ cut: true, fromSelection: true }, false);
      const cutId = state().document!.activeLayerId!;
      expect(labels()).toEqual(['Layer via cut']);
      const kept = bridge.copyLayer.mock.calls[0]![1] as string;
      expect(bridge.applySelectionCoverage).toHaveBeenLastCalledWith('src', 'layer', kept, 40, 40, { x: 5, y: 8, w: 11, h: 10 }, expect.any(Uint8Array), [0, 0, 0, 0], true);

      state().undo();
      expect(state().document!.layers.map((layer) => layer.id)).toEqual(['src', 'top']);
      expect(bridge.disposeLayer).toHaveBeenCalledWith(cutId);
      expect(bridge.restoreLayer).toHaveBeenCalledWith(kept, 'src');

      state().setDocument(before);
      bridge.restoreLayer.mockClear();
      bridge.applySelectionCoverage.mockImplementation(((id: string) => id !== 'src') as () => boolean);
      expect(() => state().duplicateActiveLayer({ cut: true, fromSelection: true }, false)).toThrow();
      expect(state().document).toBe(before);
      expect(bridge.restoreLayer).toHaveBeenCalledWith(expect.any(String), 'src');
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
});

describe('layerStyleSlice', () => {
function documentWithActiveLayer(kind: 'group' | 'raster'): Document {
  const layer = kind === 'group'
    ? createGroupLayer({ id: 'active', name: 'Group', width: 40, height: 30 })
    : createRasterLayer({ id: 'active', name: 'Raster', width: 40, height: 30 });

  return createDocument({ name: 'Styles', width: 40, height: 30, layers: [layer], activeLayerId: 'active' });
}

const ports = (document: () => Document) => ({
  get: () => ({ document: document(), layerStyleClipboard: null }),
  set: () => {},
  refuse: () => {},
});

describe('layerStyleSlice', () => {
  it('refuses to add a style to a group layer with a plain reason, and commits nothing', () => {
    // A group carries no styles of its own (the compositor draws styles on pixel and text layers only),
    // so the refusal is said out loud rather than offered to history as an invisible change.
    let document = documentWithActiveLayer('group');
    const commits: string[] = [];
    const refusals: string[] = [];
    const commitDocumentChange = (label: string, buildNext: (current: Document) => Document) => {
      commits.push(label);
      document = buildNext(document);
    };
    const slice = createLayerStyleSlice({ ...ports(() => document), refuse: (message) => { refusals.push(message); }, commitDocumentChange });
    const before = document;

    slice.addLayerStyle('drop-shadow');

    expect(commits).toEqual([]);
    expect(refusals).toEqual(["Groups can't show layer styles. Select a pixel or text layer."]);
    expect(document).toBe(before);
  });

  it('forwards a slider gesture through the four unused command positions into the coalescing tail', () => {
    // setLayerStyleParam is the only moved action that needs more than (label, buildNext): it
    // passes resourceDo/resourceUndo/backupIds/memoryBytes as `undefined` to reach the options
    // parameter. The port must carry all seven positions or the drag stops coalescing.
    const document = documentWithActiveLayer('raster');
    const commitDocumentChange = vi.fn();
    const slice = createLayerStyleSlice({ ...ports(() => document), commitDocumentChange });
    const undoDocument = document;

    slice.setLayerStyleParam('style-1', 'distance', 12, { coalesceKey: 'style:distance', undoDocument });
    slice.setLayerStyleParam('style-1', 'distance', 14);

    expect(commitDocumentChange).toHaveBeenNthCalledWith(
      1, 'Change layer style', expect.any(Function), undefined, undefined, undefined, undefined,
      { coalesceKey: 'style:distance', undoDocument } satisfies LayerStyleCommitOptions,
    );
    expect(commitDocumentChange).toHaveBeenNthCalledWith(
      2, 'Change layer style', expect.any(Function), undefined, undefined, undefined, undefined, undefined,
    );
  });

  it('names the style being reset in the history label, and falls back when the style is gone', () => {
    // The only reader of the `get` port: the label is derived from the live document before the
    // command is built, so a reset of a vanished style still gets a truthful generic label.
    const document = documentWithActiveLayer('raster');
    const commitDocumentChange = vi.fn();
    const slice = createLayerStyleSlice({ ...ports(() => document), commitDocumentChange });

    slice.resetLayerStyleParams('active', 'not-a-style');

    expect(commitDocumentChange).toHaveBeenCalledWith('Reset layer style', expect.any(Function));
  });

  it('names the style and the act in every History row it commits, and keeps each row\'s old icon', () => {
    const style = { ...createLayerStyle('drop-shadow'), id: 'shadow' };
    const base = documentWithActiveLayer('raster');
    let document: Document = { ...base, layers: base.layers.map((layer) => ({ ...layer, styles: [style] })) };
    const labels: string[] = [];
    const commitDocumentChange = (label: string, buildNext: (current: Document) => Document) => {
      labels.push(label);
      document = buildNext(document);
    };
    const slice = createLayerStyleSlice({ ...ports(() => document), commitDocumentChange });

    slice.setLayerStyleParam('shadow', 'opacity', 0.4);
    slice.toggleLayerStyle('shadow');
    slice.toggleLayerStyle('shadow');
    slice.addLayerStyle('stroke');
    slice.deleteLayerStyle('shadow');

    expect(labels).toEqual(['Drop Shadow Opacity', 'Hide Drop Shadow', 'Show Drop Shadow', 'Add Stroke', 'Delete Drop Shadow']);
    const icon = (label: string) => historyIconForCommand({ label, do: () => {}, undo: () => {} });
    for (const old of ['Change layer style', 'Toggle layer style', 'Add layer style', 'Delete layer style']) {
      expect(icon(old)).toBe('adjustment');
    }
    expect(labels.map(icon)).toEqual(labels.map(() => 'adjustment'));
  });

  it('keeps the adjustment icon for every style and parameter label it can name', () => {
    const types: LayerStyleType[] = ['drop-shadow', 'inner-shadow', 'outer-glow', 'inner-glow', 'bevel-emboss', 'stroke', 'color-overlay', 'gradient-overlay'];
    const params = ['color', 'opacity', 'distance', 'angle', 'size', 'highlightColor', 'shadowColor', 'depth', 'width', 'placement', 'color1', 'color2'];
    for (const type of types) {
      const style = { ...createLayerStyle(type), id: 's' };
      const base = documentWithActiveLayer('raster');
      const document: Document = { ...base, layers: base.layers.map((layer) => ({ ...layer, styles: [style] })) };
      const labels: string[] = [];
      const slice = createLayerStyleSlice({ ...ports(() => document), commitDocumentChange: (label) => { labels.push(label); } });
      slice.addLayerStyle(type);
      slice.toggleLayerStyle('s');
      slice.deleteLayerStyle('s');
      for (const param of params) slice.setLayerStyleParam('s', param, 1);
      for (const label of labels) {
        expect(historyIconForCommand({ label, do: () => {}, undo: () => {} }), label).toBe('adjustment');
      }
    }
    expect(['highlightColor', 'shadowColor', 'color1', 'opacity'].map(layerStyleParamLabel)).toEqual(['Highlight', 'Shadow', 'Color 1', 'Opacity']);
  });
});

// ── Through the store: what a person gets from the Layers menu, the palette and Properties ──

const store = () => useEditorStore.getState();
const layerById = (id: string): Layer => {
  const found = store().document?.layers.find((candidate) => candidate.id === id);
  if (!found) throw new Error('Expected layer ' + id);
  return found;
};
const undoDepth = () => store().history.undoStack.length;
const lastLabel = () => store().history.undoStack.at(-1)?.label;
const raster = (id: string, locked = false) => createRasterLayer({ id, name: id.toUpperCase(), width: 20, height: 20, locked });
const textLayer = (id: string, locked = false): Layer => ({ ...raster(id, locked), text: createTextContent(20, 20) });
const adjustmentLayer = (id: string) => createAdjustmentLayer({ id, name: 'Levels', width: 20, height: 20, effects: [] });
const ADJUSTMENT_REFUSAL = "Adjustment layers can't show layer styles. Select a pixel or text layer.";

function install(layers: Layer[], activeLayerId: string): void {
  store().setDocument(createDocument({ name: 'Styles', width: 20, height: 20, layers, activeLayerId }));
}

describe('layer styles only go where they can be seen', () => {
  beforeEach(() => useEditorStore.setState({ documentByteAdmissionWarning: null, layerStyleClipboard: null, resourceBridge: null }));

  it('refuses Add Layer Style and style presets on an adjustment layer with a plain reason', () => {
    install([raster('pixels'), adjustmentLayer('adjustment')], 'adjustment');

    store().addLayerStyle('drop-shadow');
    store().applyLayerStylePreset('soft-shadow');

    expect(layerById('adjustment').styles).toEqual([]);
    expect(undoDepth()).toBe(0);
    expect(store().documentByteAdmissionWarning?.message).toBe(ADJUSTMENT_REFUSAL);
  });

  it('refuses a style preset on a group', () => {
    install([createGroupLayer({ id: 'group', name: 'Group', width: 20, height: 20 })], 'group');

    store().applyLayerStylePreset('soft-shadow');

    expect(layerById('group').styles).toEqual([]);
    expect(undoDepth()).toBe(0);
    expect(store().documentByteAdmissionWarning?.message).toBe("Groups can't show layer styles. Select a pixel or text layer.");
  });

  it('still applies presets to pixel layers, locked ones included (styles never touch pixels)', () => {
    install([raster('pixels', true)], 'pixels');

    store().applyLayerStylePreset('soft-shadow');

    expect(layerById('pixels').styles.map((style) => style.type)).toEqual(['drop-shadow']);
    expect(undoDepth()).toBe(1);
    expect(store().documentByteAdmissionWarning).toBeNull();
  });

  it('replaces what the last preset added, keeps styles added by hand, and one Undo brings the first back', () => {
    install([raster('pixels')], 'pixels');
    store().addLayerStyle('stroke');
    store().swapLayerStylePreset('soft-shadow');
    const first = layerById('pixels').styles;

    store().swapLayerStylePreset('neon');
    expect(layerById('pixels').styles.map((style) => style.type)).toEqual(['stroke', 'outer-glow', 'stroke']);

    store().undo();
    expect(layerById('pixels').styles).toEqual(first);
  });

  it('refuses a Type Style preset on a locked text layer with a plain reason', () => {
    install([textLayer('title', true)], 'title');
    const before = layerById('title').text;

    store().applyTextStylePreset('text-hero');

    expect(layerById('title').text).toBe(before);
    expect(undoDepth()).toBe(0);
    expect(store().documentByteAdmissionWarning?.message).toBe('Unlock the text layer or its group to change its style.');
  });
});

describe('Copy, Paste and Clear Layer Style', () => {
  beforeEach(() => useEditorStore.setState({ documentByteAdmissionWarning: null, layerStyleClipboard: null, resourceBridge: null }));

  function installPair(extra: Layer[] = []): void {
    install([raster('a'), raster('b'), ...extra], 'a');
    store().addLayerStyle('drop-shadow');
    store().addLayerStyle('stroke');
  }

  it('pastes an unaliased copy with fresh ids as one undoable step', () => {
    installPair();
    const source = layerById('a').styles;
    store().copyLayerStyles('a');
    store().setLayerStyleParam(source[0]!.id, 'distance', 99);
    const depth = undoDepth();

    store().pasteLayerStyles(['b']);

    const pasted = layerById('b').styles;
    expect(pasted.map((style) => style.type)).toEqual(['drop-shadow', 'stroke']);
    expect(layerById('a').styles[0]!.params.distance).toBe(99);
    expect(pasted[0]!.params).toEqual(source[0]!.params);
    expect(pasted[0]!.params).not.toBe(source[0]!.params);
    expect(new Set([...pasted, ...layerById('a').styles].map((style) => style.id)).size).toBe(4);
    expect(undoDepth()).toBe(depth + 1);
    expect(lastLabel()).toBe('Paste layer style');

    store().undo();
    expect(layerById('b').styles).toEqual([]);
  });

  it('replaces each target stack, onto several selected layers (text and locked included), in one step', () => {
    installPair([textLayer('c'), raster('d', true)]);
    store().copyLayerStyles('a');
    store().setActiveLayer('b');
    store().addLayerStyle('outer-glow');
    const depth = undoDepth();

    store().pasteLayerStyles(['b', 'c', 'd']);

    for (const id of ['b', 'c', 'd']) expect(layerById(id).styles.map((style) => style.type)).toEqual(['drop-shadow', 'stroke']);
    expect(new Set(['b', 'c', 'd'].flatMap((id) => layerById(id).styles.map((style) => style.id))).size).toBe(6);
    expect(undoDepth()).toBe(depth + 1);

    store().undo();
    expect(layerById('b').styles.map((style) => style.type)).toEqual(['outer-glow']);
    expect(layerById('c').styles).toEqual([]);
    expect(layerById('d').styles).toEqual([]);
  });

  it('refuses Paste on an adjustment layer, and skips it inside a mixed selection', () => {
    installPair([adjustmentLayer('adj')]);
    store().copyLayerStyles('a');
    const depth = undoDepth();

    store().pasteLayerStyles(['adj']);
    expect(layerById('adj').styles).toEqual([]);
    expect(undoDepth()).toBe(depth);
    expect(store().documentByteAdmissionWarning?.message).toBe(ADJUSTMENT_REFUSAL);

    store().pasteLayerStyles(['b', 'adj']);
    expect(layerById('b').styles).toHaveLength(2);
    expect(layerById('adj').styles).toEqual([]);
    expect(undoDepth()).toBe(depth + 1);
  });

  it('adds no History row when there is nothing to copy, paste or clear', () => {
    installPair();
    store().copyLayerStyles('b');
    expect(store().layerStyleClipboard).toBeNull();
    const depth = undoDepth();

    store().pasteLayerStyles(['b']);
    store().clearLayerStyles(['b']);

    expect(undoDepth()).toBe(depth);
  });

  it('clears every style on the chosen layers as one undoable step', () => {
    installPair([raster('c')]);
    store().copyLayerStyles('a');
    store().pasteLayerStyles(['c']);
    const styles = layerById('a').styles;
    const depth = undoDepth();

    store().clearLayerStyles(['a', 'c']);

    expect(layerById('a').styles).toEqual([]);
    expect(layerById('c').styles).toEqual([]);
    expect(undoDepth()).toBe(depth + 1);
    expect(lastLabel()).toBe('Clear layer styles');
    store().undo();
    expect(layerById('a').styles).toEqual(styles);
    expect(layerById('c').styles).toHaveLength(2);
  });
});
});

describe('layerMaskSlice.history', () => {
  const bridge = {
    createLayer: vi.fn(),
    disposeLayer: vi.fn(),
    createMask: vi.fn(),
    uploadMask: vi.fn(),
    deleteMask: vi.fn(),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    disposeBackup: vi.fn(),
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
  } satisfies Partial<LayerResourceBridge>;

  const state = () => useEditorStore.getState();
  const labels = () => state().history.undoStack.map((command) => command.label);
  const icon = (label: string) => historyIconForCommand({ label, do: () => {}, undo: () => {} });

  beforeEach(() => {
    vi.clearAllMocks();
    state().setDocument(createDocument({ name: 'Masks', width: 2, height: 1, activeLayerId: 'a',
      layers: [createRasterLayer({ id: 'a', name: 'a', width: 2, height: 1 })] }));
    state().setResourceBridge(bridge as unknown as LayerResourceBridge);
    state().addLayerMask('white');
  });

  describe('layer mask History labels', () => {
    it('names the state the mask eye moves to, both ways, with the mask icon', () => {
      state().toggleLayerMaskEnabled('a');
      state().toggleLayerMaskEnabled('a');

      expect(labels().slice(-2)).toEqual(['Disable layer mask', 'Enable layer mask']);
      expect(icon('Toggle layer mask')).toBe('mask');
      expect(labels().slice(-2).map(icon)).toEqual(['mask', 'mask']);
    });

    it('says Unlink when it unlinks and Link when it links', () => {
      expect(state().document!.layers[0]!.maskLinked).toBe(true);
      state().toggleLayerMaskLinked('a');
      state().toggleLayerMaskLinked('a');

      expect(labels().slice(-2)).toEqual(['Unlink layer mask', 'Link layer mask']);
      expect(labels().slice(-2).map(icon)).toEqual(['mask', 'mask']);
    });

    it('names the one property a feather, density, or invert edit changes', () => {
      state().setLayerMaskProperties('a', { feather: 4 });
      state().setLayerMaskProperties('a', { density: 0.5 });
      state().setLayerMaskProperties('a', { inverted: true });
      state().setLayerMaskProperties('a', { feather: 2, density: 0.25 });

      expect(labels().slice(-4)).toEqual(['Feather layer mask', 'Layer mask density', 'Invert layer mask', 'Change layer mask']);
      expect(icon('Change mask properties')).toBe('mask');
      expect(labels().slice(-4).map(icon)).toEqual(['mask', 'mask', 'mask', 'mask']);
    });

    it('names multi-layer group/lock and transform-again-on-copy steps plainly with exact Undo/Redo', () => {
      state().setResourceBridge({ ...state().resourceBridge!, createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn() });
      state().addLayer({ name: 'B' });
      const bId = state().document!.activeLayerId!;
      state().setLayerSelection(['a', bId], 'a');
      state().setLayerLocked('a', true, true);
      expect(labels().at(-1)).toBe('Lock 2 layers');
      state().setLayerLocked('a', false, true);
      expect(labels().at(-1)).toBe('Unlock 2 layers');
      state().setLayerLocked('a', true, false);
      state().setLayerLocked('a', false, ['a', 'a']);
      expect(labels().at(-1)).toBe('Unlock layer');
      state().groupActiveLayer();
      expect(labels().at(-1)).toBe('Group 2 layers');
      state().undo();
      expect(state().document!.layers.map((layer) => layer.id)).toEqual(['a', bId]);

      state().setActiveLayer('a');
      rememberTransform(
        [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
        [{ x: 4, y: 2 }, { x: 14, y: 2 }, { x: 14, y: 12 }, { x: 4, y: 12 }],
      );
      expect(transformAgainOnCopy()).toBeNull();
      expect(labels().at(-1)).toBe('Transform again on a copy');
      expect(state().document!.layers).toHaveLength(3);
      state().undo();
      expect(state().document!.layers).toHaveLength(2);
      state().redo();
      expect(state().document!.layers).toHaveLength(3);
    });
  });

  describe('layer mask commands on a locked layer', () => {
    const lockedMaskDocument = (lockGroup: boolean) => {
      const group = createGroupLayer({ id: 'group', name: 'Group', width: 2, height: 1, locked: lockGroup });
      const masked = { ...createRasterLayer({ id: 'masked', name: 'Masked', parentId: 'group', width: 2, height: 1, locked: !lockGroup }),
        hasMask: true, maskEnabled: true, maskLinked: true };
      const bare = createRasterLayer({ id: 'bare', name: 'Bare', parentId: 'group', width: 2, height: 1, locked: !lockGroup });
      return createDocument({ name: 'Locked', width: 2, height: 1, activeLayerId: 'bare', layers: [group, masked, bare] });
    };

    it.each([false, true])('refuses every mask edit and pushes no History (locked group: %s)', (lockGroup) => {
      state().setDocument(lockedMaskDocument(lockGroup));
      vi.clearAllMocks();
      const before = state().document;
      const undoDepth = state().history.undoStack.length;

      state().addLayerMask('white');
      state().deleteLayerMask('masked');
      state().toggleLayerMaskEnabled('masked');
      state().setLayerMaskProperties('masked', { inverted: true, feather: 3, density: 0.5 });
      state().toggleLayerMaskLinked('masked');
      expect(state().beginMaskPropertiesDraft('masked')).toEqual({ status: 'refused' });

      expect(state().document).toBe(before);
      expect(state().history.undoStack.length).toBe(undoDepth);
      expect(bridge.createMask).not.toHaveBeenCalled();
      expect(bridge.deleteMask).not.toHaveBeenCalled();
      expect(bridge.copyMask).not.toHaveBeenCalled();
    });

    it('refuses to paste or copy a mask onto a layer inside a locked group', () => {
      const group = createGroupLayer({ id: 'group', name: 'Group', width: 2, height: 1, locked: true });
      const child = createRasterLayer({ id: 'child', name: 'Child', parentId: 'group', width: 2, height: 1 });
      const source = { ...createRasterLayer({ id: 'src', name: 'Source', width: 2, height: 1 }), hasMask: true, maskEnabled: true, maskLinked: true };
      state().setDocument(createDocument({ name: 'Paste', width: 2, height: 1, activeLayerId: 'src', layers: [group, child, source] }));
      const readMaskPixels = vi.fn(() => ({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255]) }));
      state().setResourceBridge({ ...bridge, readMaskPixels, uploadMaskTopDown: vi.fn() } as unknown as LayerResourceBridge);
      state().copyLayerMaskToClipboard('src');
      expect(state().maskClipboard).not.toBeNull();
      vi.clearAllMocks();
      const before = state().document;
      const undoDepth = state().history.undoStack.length;

      state().pasteLayerMask('child');
      state().copyLayerMask('src', 'child');

      expect(state().document).toBe(before);
      expect(state().history.undoStack.length).toBe(undoDepth);
      expect(bridge.createMask).not.toHaveBeenCalled();
    });

    it('greys out the add-mask choices with the plain locked reason', () => {
      const document = lockedMaskDocument(false);
      const bare = document.layers.find((layer) => layer.id === 'bare')!;
      expect(layerMaskCreateOptions(bare, true, document).map((option) => option.disabledReason)).toEqual(Array(4).fill('Unlock the layer first'));
      const inGroup = lockedMaskDocument(true);
      const child = inGroup.layers.find((layer) => layer.id === 'bare')!;
      expect(layerMaskCreateOptions(child, true, inGroup).map((option) => option.disabledReason)).toEqual(Array(4).fill('Unlock the group first'));
      expect(layerMaskEditLockedReason(inGroup, child)).toBe('Unlock the group first');
      expect(layerMaskEditLockedReason(inGroup, inGroup.layers[0]!)).toBe('Unlock the layer first');
    });
  });
});

describe('annotationSlice', () => {
  describe('annotationSlice', () => {
    it('normalizes points and records add, move, edit, and delete as reversible document maps', () => {
      let document = createDocument({ name: 'Notes', width: 100, height: 80 });
      const commits: Array<{ label: string; options: { coalesceKey?: string } | undefined }> = [];
      const commitDocumentChange = (label: string, buildNext: (current: typeof document) => typeof document, options?: { coalesceKey?: string }) => {
        document = buildNext(document);
        commits.push({ label, options });
      };
      const slice = createAnnotationSlice({
        get: () => ({ document }),
        commitDocumentChange,
        now: () => 123,
      });

      const id = slice.addAnnotation(120, -2, 'Initial note');
      expect(id).not.toBeNull();
      expect(document.annotations[0]).toMatchObject({ x: 100, y: 0, text: 'Initial note', createdAt: 123 });

      slice.moveAnnotation(id!, 40, 50);
      slice.updateAnnotationText(id!, 'Revised note');
      slice.deleteAnnotation(id!);

      expect(document.annotations).toEqual([]);
      expect(commits.map(({ label }) => label)).toEqual([
        'Add annotation', 'Move annotation', 'Edit annotation', 'Delete annotation',
      ]);
      expect(commits[1]?.options).toMatchObject({ coalesceKey: 'annotation-move:' + id });
      expect(commits[2]?.options).toMatchObject({ coalesceKey: 'annotation-text:' + id });
    });

    it('does not create an annotation for invalid coordinates or a missing document', () => {
      const commitDocumentChange = vi.fn();
      const missing = createAnnotationSlice({ get: () => ({ document: null }), commitDocumentChange });
      const document = createDocument({ name: 'Notes', width: 100, height: 80 });
      const invalid = createAnnotationSlice({ get: () => ({ document }), commitDocumentChange });

      expect(missing.addAnnotation(1, 1)).toBeNull();
      expect(invalid.addAnnotation(Number.NaN, 1)).toBeNull();
      expect(commitDocumentChange).not.toHaveBeenCalled();
    });
  });
});

it('leaves X and Y alone when a turned or a bent layer is given a size', () => {
  const quad = { corners: [{ x: 5, y: 9 }, { x: 48, y: 2 }, { x: 40, y: 36 }, { x: 3, y: 30 }] as [Point, Point, Point, Point] };
  for (const patch of [{ rotation: 0.4 }, { quad }]) {
    const layer = { ...placementDocument().layers[0]!, ...patch };
    const sized = layerContentSizedTo(layer, { w: 80, h: 60 });
    const from = layerContentPosition(layer), to = layerContentPosition(sized);
    expect([to.x, to.y]).toEqual([expect.closeTo(from.x), expect.closeTo(from.y)]);
  }
});
