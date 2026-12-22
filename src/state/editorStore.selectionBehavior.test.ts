import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  materializeDocumentGeometryPlan,
  planDocumentGeometry,
} from '@/lib/document/documentGeometry';
import { createBlankDocument, updateLayer, type Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { normalizeSavedSelectionName } from '@/model/SavedSelection';
import {
  featherSelection,
  growSelection,
  rasterizeRectangle,
  selectionValueAt,
  shrinkSelection,
  type Selection,
} from '@/model/Selection';
import {
  setHistorySelectionCompactionEnabled,
  useEditorStore,
} from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

function makeDoc(width = 32, height = 24): Document {
  return createBlankDocument(width, height, 'Selection Test');
}

function resetStore(doc: Document | null = makeDoc()): void {
  useEditorStore.setState({
    document: null,
    history: createHistoryState(),
    savedSelections: {},
    savedSelectionDialog: null,
    savedSelectionDialogRequest: null,
    resourceBridge: null,
    activeEditTarget: null,
    quickMaskActive: false,
    maskClipboard: null,
  });
  if (doc) {
    useEditorStore.getState().setDocument(doc);
  }
}

function rectSelection(
  x: number,
  y: number,
  w: number,
  h: number,
  width = 32,
  height = 24,
): Selection {
  return rasterizeRectangle({ x, y, w, h }, { width, height, antialias: false });
}

function createMaskBridge() {
  const masks = new Map<string, { width: number; height: number; data: Float32Array }>();

  const readAsRgba = (layer: Layer) => {
    const stored = masks.get(layer.id);
    if (!stored) return null;
    const rgba = new Uint8Array(stored.width * stored.height * 4);
    for (let i = 0; i < stored.data.length; i += 1) {
      const byte = Math.round(stored.data[i]! * 255);
      rgba[i * 4] = byte;
      rgba[i * 4 + 1] = byte;
      rgba[i * 4 + 2] = byte;
      rgba[i * 4 + 3] = 255;
    }
    return { width: stored.width, height: stored.height, data: rgba };
  };

  const bridge = {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn((layerId: string) => { masks.delete(layerId); }),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    createMask: vi.fn((layer: Layer, fill: number) => {
      const data = new Float32Array(layer.sourceSize.w * layer.sourceSize.h);
      data.fill(fill);
      masks.set(layer.id, { width: layer.sourceSize.w, height: layer.sourceSize.h, data });
    }),
    uploadMask: vi.fn((layerId: string, width: number, height: number, data: Float32Array) => {
      masks.set(layerId, { width, height, data: new Float32Array(data) });
    }),
    uploadMaskTopDown: vi.fn((layerId: string, width: number, height: number, data: Float32Array) => {
      masks.set(layerId, { width, height, data: new Float32Array(data) });
    }),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    deleteMask: vi.fn((layerId: string) => { masks.delete(layerId); }),
    applyMask: vi.fn(),
    disposeBackup: vi.fn(),
    readMaskPixels: vi.fn((layer: Layer) => readAsRgba(layer)),
    readEffectiveMaskPixelsAsync: vi.fn(async (layer: Layer) => readAsRgba(layer)),
  } as unknown as LayerResourceBridge;

  return { bridge, masks };
}

beforeEach(() => {
  setHistorySelectionCompactionEnabled(true);
  resetStore();
});

afterEach(() => {
  resetStore(null);
});

describe('real selection defects', () => {
  it(
    'cropping the document completely away from the active selection should clear document.selection to null instead of leaving a bounds-less husk',
    () => {
      const base = makeDoc(32, 24);
      const withSel: Document = { ...base, selection: rectSelection(0, 0, 6, 6, 32, 24) };
      const plan = planDocumentGeometry(withSel, { kind: 'crop', x: 16, y: 12, width: 10, height: 10 });
      expect(plan.kind).toBe('planned');
      if (plan.kind !== 'planned') return;

      const after = materializeDocumentGeometryPlan(plan, withSel)!;
      expect(after.selection).toBeNull();
    },
  );

  it(
    'normalizeSavedSelectionName should not split a UTF-16 surrogate pair at the 64-code-unit cap',
    () => {
      const nameWithEmojiAtBoundary = `${'a'.repeat(63)}😀`;
      const normalized = normalizeSavedSelectionName(nameWithEmojiAtBoundary);
      const lastCodeUnit = normalized.charCodeAt(normalized.length - 1);
      // Must not end in a lone UTF-16 high surrogate (0xD800..0xDBFF).
      expect(lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff).toBe(false);
    },
  );
});

describe('Select All and keyed selection runs', () => {
  it('Select All over an already full, unfeathered selection is a no-op with no History entry', () => {
    useEditorStore.getState().selectAll();
    const first = useEditorStore.getState().document!.selection;
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    useEditorStore.getState().selectAll();

    expect(useEditorStore.getState().document!.selection).toBe(first);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('Select All still replaces a full-canvas partial or feathered selection', () => {
    const half = rectSelection(0, 0, 32, 24);
    half.data.fill(0.5);
    useEditorStore.getState().setSelectionDirect(half, 'Half');
    useEditorStore.getState().selectAll();
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Select all');
    expect(useEditorStore.getState().document!.selection!.data.every((value) => value === 1)).toBe(true);

    const feathered = { ...rectSelection(0, 0, 32, 24), feather: 2 };
    useEditorStore.getState().setSelectionDirect(feathered, 'Feathered');
    useEditorStore.getState().selectAll();
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Select all');
    expect(useEditorStore.getState().document!.selection!.feather).toBe(0);
  });

  it('merges keyed setSelectionDirect calls into one entry that undoes to the run start', () => {
    useEditorStore.getState().setSelectionDirect(rectSelection(4, 4, 6, 6), 'Start');
    const start = useEditorStore.getState().document!;
    useEditorStore.getState().setSelectionDirect(rectSelection(5, 4, 6, 6), 'Move selection', { coalesceKey: 'nudge', undoDocument: start });
    useEditorStore.getState().setSelectionDirect(rectSelection(5, 14, 6, 6), 'Move selection', { coalesceKey: 'nudge', undoDocument: useEditorStore.getState().document! });

    const stack = useEditorStore.getState().history.undoStack;
    expect(stack.map((command) => command.label)).toEqual(['Start', 'Move selection']);
    expect(useEditorStore.getState().document!.selection!.bounds).toEqual({ x: 5, y: 14, w: 6, h: 6 });

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.selection!.bounds).toEqual({ x: 4, y: 4, w: 6, h: 6 });
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.selection!.bounds).toEqual({ x: 5, y: 14, w: 6, h: 6 });
  });
});

describe('selection to mask round-trip and concurrent races', () => {
  it('round-trips Selection -> Layer Mask -> Mask to Selection on an offset layer with exact Undo/Redo', async () => {
    const base = makeDoc(32, 24);
    const layer = activeLayerOf(base)!;
    const shifted = updateLayer(base, layer.id, (current) => ({
      ...current,
      offset: { x: 4, y: 3 },
      size: { w: 20, h: 16 },
      sourceSize: { w: 20, h: 16 },
    }));
    resetStore(shifted);
    const { bridge } = createMaskBridge();
    useEditorStore.getState().setResourceBridge(bridge);

    // Select [6..14) x [5..11) in document space -> maps to [2..10) x [2..8) in layer source space.
    useEditorStore.getState().applySelection(rectSelection(6, 5, 8, 6, 32, 24), 'replace', 'Marquee select');
    useEditorStore.getState().addLayerMask('selection');

    const afterMask = useEditorStore.getState();
    expect(activeLayerOf(afterMask.document)?.hasMask).toBe(true);
    expect(afterMask.activeEditTarget).toEqual({ kind: 'mask', layerId: layer.id });

    // Clear selection, then recover it from the mask.
    afterMask.selectNone();
    expect(useEditorStore.getState().document!.selection).toBeNull();

    const maskToSel = await useEditorStore.getState().selectFromActiveLayerMask();
    expect(maskToSel).toBe('applied');
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 6, y: 5, w: 8, h: 6 });

    // Undo Mask to Selection -> back to null.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.selection).toBeNull();
    // Undo Select none -> selection restored.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 6, y: 5, w: 8, h: 6 });
    // Undo Add mask from selection -> mask removed and edit target restored to layer.
    useEditorStore.getState().undo();
    expect(activeLayerOf(useEditorStore.getState().document)?.hasMask).toBe(false);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId: layer.id });

    // Redo Add mask from selection -> mask restored and edit target back on mask.
    useEditorStore.getState().redo();
    expect(activeLayerOf(useEditorStore.getState().document)?.hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: layer.id });
  });

  it('supersedes an earlier selectFromActiveLayerMask call when two race out of order', async () => {
    const base = makeDoc(16, 16);
    const layer = activeLayerOf(base)!;
    const masked = updateLayer(base, layer.id, (current) => ({ ...current, hasMask: true, maskEnabled: true }));
    resetStore(masked);

    const makeRgba = (x0: number, x1: number) => {
      const data = new Uint8Array(16 * 16 * 4);
      for (let y = 0; y < 16; y += 1) {
        for (let x = 0; x < 16; x += 1) {
          const v = x >= x0 && x < x1 ? 255 : 0;
          const off = (y * 16 + x) * 4;
          data[off] = v;
          data[off + 1] = v;
          data[off + 2] = v;
          data[off + 3] = 255;
        }
      }
      return { width: 16, height: 16, data };
    };

    const resolvers: Array<(v: { width: number; height: number; data: Uint8Array } | null) => void> = [];
    const { bridge } = createMaskBridge();
    bridge.readEffectiveMaskPixelsAsync = vi.fn(
      () => new Promise<{ width: number; height: number; data: Uint8Array } | null>((resolve) => { resolvers.push(resolve); }),
    );
    useEditorStore.getState().setResourceBridge(bridge);

    const first = useEditorStore.getState().selectFromActiveLayerMask();
    const second = useEditorStore.getState().selectFromActiveLayerMask();
    await vi.waitFor(() => {
      expect(resolvers).toHaveLength(2);
    });

    // Even if the first readback finishes before the second, the newer call has already aborted it.
    resolvers[0]!(makeRgba(0, 4));
    expect(await first).toBe('superseded');
    expect(useEditorStore.getState().document!.selection).toBeNull();

    resolvers[1]!(makeRgba(8, 12));
    expect(await second).toBe('applied');
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 8, y: 0, w: 4, h: 16 });
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Mask to selection']);
  });
});

describe('multi-step selection workflow with Undo/Redo', () => {
  it('supports Add -> Subtract -> Intersect -> Grow -> Shrink -> Feather -> Invert -> full Undo -> full Redo', () => {
    const store = useEditorStore.getState();
    store.applySelection(rectSelection(4, 4, 12, 10), 'replace', 'Marquee select');
    store.applySelection(rectSelection(10, 4, 10, 10), 'add', 'Marquee select');
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 4, y: 4, w: 16, h: 10 });

    store.applySelection(rectSelection(16, 4, 6, 10), 'subtract', 'Marquee select');
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 4, y: 4, w: 12, h: 10 });

    store.applySelection(rectSelection(6, 6, 8, 6), 'intersect', 'Marquee select');
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 6, y: 6, w: 8, h: 6 });

    const grown = growSelection(useEditorStore.getState().document!.selection!, 2);
    store.setSelectionDirect(grown, 'Grow selection');
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 4, y: 4, w: 12, h: 10 });

    const shrunk = shrinkSelection(useEditorStore.getState().document!.selection!, 1, true);
    store.setSelectionDirect(shrunk, 'Shrink selection');
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 5, y: 5, w: 10, h: 8 });

    const feathered = featherSelection(useEditorStore.getState().document!.selection!, 2, true);
    store.setSelectionDirect(feathered, 'Feather selection');
    expect(useEditorStore.getState().document!.selection?.feather).toBe(2);

    store.invertSelection();
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 0, 0)).toBe(1);
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 10, 8)).toBeLessThan(0.5);

    const totalSteps = useEditorStore.getState().history.undoStack.length;
    expect(totalSteps).toBe(8);

    const snapshots: Array<Selection['bounds'] | null> = [];
    for (let i = 0; i < totalSteps; i += 1) {
      snapshots.push(useEditorStore.getState().document!.selection?.bounds ?? null);
      useEditorStore.getState().undo();
    }
    expect(useEditorStore.getState().document!.selection).toBeNull();

    for (let i = totalSteps - 1; i >= 0; i -= 1) {
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document!.selection?.bounds ?? null).toEqual(snapshots[i]);
    }
  });
});

describe('Invert with nothing selected', () => {
  it('selects the whole photo in one step, Undo returns to no selection, and a partial selection still inverts', () => {
    useEditorStore.getState().invertSelection();
    const selection = useEditorStore.getState().document!.selection!;
    expect(selection.bounds).toEqual({ x: 0, y: 0, w: 32, h: 24 });
    expect(selection.data.every((value) => value === 1)).toBe(true);
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Invert selection']);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.selection).toBeNull();

    useEditorStore.getState().applySelection(rectSelection(0, 0, 32, 10), 'replace', 'Marquee select');
    useEditorStore.getState().invertSelection();
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 0, y: 10, w: 32, h: 14 });
  });
});
