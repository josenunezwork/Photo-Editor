import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  materializeDocumentGeometryPlan,
  planDocumentGeometry,
} from '@/lib/document/documentGeometry';
import { createBlankDocument, updateLayer, type Document } from '@/model/Document';
import { activeLayerOf, createId, type Layer } from '@/model/Layer';
import { normalizeSavedSelectionName } from '@/model/SavedSelection';
import {
  boundsFromMask,
  createSelectionFromMask,
  featherSelection,
  growSelection,
  rasterizeRectangle,
  selectionValueAt,
  shrinkSelection,
  type Selection,
} from '@/model/Selection';
import {
  decodeSelectionMask8,
  encodeSelectionMask8,
} from '@/model/selectionMask8';
import {
  setHistorySelectionCompactionEnabled,
  useEditorStore,
} from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { dabRectTouchesSelection } from '@/tools/paint/strokeSelectionClip';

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

function createMaskBridge(
  initialMasks: Record<string, { width: number; height: number; data: Uint8Array }> = {},
) {
  const masks = new Map<string, { width: number; height: number; data: Float32Array }>();
  for (const [id, entry] of Object.entries(initialMasks)) {
    const float = new Float32Array(entry.width * entry.height);
    for (let i = 0; i < float.length; i += 1) {
      float[i] = (entry.data[i * 4] ?? 0) / 255;
    }
    masks.set(id, { width: entry.width, height: entry.height, data: float });
  }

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

describe('bounds-less selection husk defects across selection operations', () => {
  it.fails(
    'invertSelection with no active selection should not install a bounds-less husk that blocks tools and turns into Select All on a second invert',
    () => {
      const store = useEditorStore.getState();
      expect(store.document?.selection).toBeNull();

      // First invert when nothing is selected: should either select all or no-op,
      // never install an all-zero bounds-less Selection husk that disables painting.
      store.invertSelection();
      const afterFirst = useEditorStore.getState().document!.selection;
      expect(afterFirst === null || afterFirst.bounds !== null).toBe(true);
      expect(selectionValueAt(afterFirst, 5, 5)).toBe(1);

      // If it was a no-op, a second invert must not suddenly select the whole canvas;
      // if it selected all, a second invert must clear back to null.
      useEditorStore.getState().invertSelection();
      const afterSecond = useEditorStore.getState().document!.selection;
      expect(afterSecond === null || afterSecond.bounds !== null).toBe(true);
    },
  );

  it.fails(
    'Select All followed by Invert should clear selection to null so paint tools remain usable and featherActiveSelection is a no-op',
    () => {
      const store = useEditorStore.getState();
      store.selectAll();
      store.invertSelection();

      const afterInvert = useEditorStore.getState().document!.selection;
      // A bounds-less husk makes selectionValueAt return 0 and dabRectTouchesSelection return false.
      expect(afterInvert).toBeNull();
      expect(selectionValueAt(afterInvert, 10, 10)).toBe(1);

      const historyBeforeFeather = useEditorStore.getState().history.undoStack.length;
      useEditorStore.getState().featherActiveSelection(4);
      expect(useEditorStore.getState().history.undoStack.length).toBe(historyBeforeFeather);
    },
  );

  it.fails(
    'subtracting away the entire active selection should clear document.selection to null instead of leaving a bounds-less husk that blocks paint dabs',
    () => {
      const store = useEditorStore.getState();
      store.applySelection(rectSelection(4, 4, 8, 8), 'replace', 'Marquee select');
      store.applySelection(rectSelection(0, 0, 20, 20), 'subtract', 'Marquee select');

      const after = useEditorStore.getState().document!.selection;
      expect(after).toBeNull();
      // While after is a bounds-less husk, a brush stroke clipped to document.selection sees 0 everywhere.
      if (after) {
        expect(dabRectTouchesSelection({ selection: after, shiftX: 0, shiftY: 0 }, 0, 0, 10, 10)).toBe(true);
      }
    },
  );

  it.fails(
    'intersecting two disjoint selections should clear document.selection to null instead of installing a bounds-less husk',
    () => {
      const store = useEditorStore.getState();
      store.applySelection(rectSelection(0, 0, 8, 8), 'replace', 'Marquee select');
      store.applySelection(rectSelection(16, 12, 8, 8), 'intersect', 'Marquee select');

      expect(useEditorStore.getState().document!.selection).toBeNull();
    },
  );

  it.fails(
    'subtracting a saved selection when nothing is selected should be a no-op instead of pushing History and installing a bounds-less husk',
    () => {
      const store = useEditorStore.getState();
      store.applySelection(rectSelection(4, 4, 8, 8), 'replace', 'Marquee select');
      expect(store.saveActiveSelection('Patch')).toBe('saved');
      const savedId = useEditorStore.getState().savedSelectionsForDocument()[0]!.id;
      store.selectNone();
      const undoBefore = useEditorStore.getState().history.undoStack.length;

      store.loadSavedSelection(savedId, { mode: 'subtract' });

      expect(useEditorStore.getState().document!.selection).toBeNull();
      expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore);
    },
  );

  it.fails(
    'selectFromActiveLayerMask with an explicit mode on an all-black mask should clear selection to null instead of installing a bounds-less husk',
    async () => {
      const doc = makeDoc(16, 16);
      const layer = activeLayerOf(doc)!;
      const maskedDoc = updateLayer(doc, layer.id, (current) => ({ ...current, hasMask: true, maskEnabled: true }));
      resetStore(maskedDoc);
      const emptyRgba = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < 16 * 16; i += 1) emptyRgba[i * 4 + 3] = 255;
      const { bridge } = createMaskBridge({ [layer.id]: { width: 16, height: 16, data: emptyRgba } });
      useEditorStore.getState().setResourceBridge(bridge);
      useEditorStore.getState().applySelection(rectSelection(2, 2, 6, 6, 16, 16), 'replace', 'Marquee select');

      const result = await useEditorStore.getState().selectFromActiveLayerMask('intersect');
      expect(result).toBe('applied');
      expect(useEditorStore.getState().document!.selection).toBeNull();
    },
  );

  it.fails(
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
});

describe('8-bit selection history compaction bounds integrity', () => {
  it.fails(
    'encodeSelectionMask8 / decodeSelectionMask8 should recompute bounds when 8-bit quantization rounds sub-1/510 coverage to 0',
    () => {
      // Faint coverage (< 0.5 / 255) has non-null bounds in Float32 but quantizes to all zeros in 8-bit.
      const faint = new Float32Array(16 * 16);
      faint[5 * 16 + 5] = 0.001;
      const selection = createSelectionFromMask(16, 16, faint, 3);
      expect(selection.bounds).toEqual({ x: 5, y: 5, w: 1, h: 1 });

      const snapshot = encodeSelectionMask8(selection);
      const decoded = decodeSelectionMask8(snapshot);

      // Invariant: selection.bounds must always agree with boundsFromMask(width, height, data).
      expect(decoded.bounds).toEqual(boundsFromMask(decoded.width, decoded.height, decoded.data));
    },
  );
});

describe('saved selection name normalization with surrogate pairs and odd characters', () => {
  it.fails(
    'normalizeSavedSelectionName should not split a UTF-16 surrogate pair at the 64-code-unit cap',
    () => {
      const nameWithEmojiAtBoundary = `${'a'.repeat(63)}😀`;
      const normalized = normalizeSavedSelectionName(nameWithEmojiAtBoundary);
      const lastCodeUnit = normalized.charCodeAt(normalized.length - 1);
      // Must not end in a lone UTF-16 high surrogate (0xD800..0xDBFF).
      expect(lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff).toBe(false);
    },
  );

  it('handles odd characters, whitespace collapsing, replacement, rename collisions, and Undo/Redo', () => {
    const store = useEditorStore.getState();
    store.applySelection(rectSelection(2, 2, 10, 10), 'replace', 'Marquee select');

    // Odd characters: quotes, angle brackets, CJK, RTL, tabs and newlines.
    expect(store.saveActiveSelection('  <script> "hero" \t\n 日本語  ')).toBe('saved');
    const saved = useEditorStore.getState().savedSelectionsForDocument();
    expect(saved).toHaveLength(1);
    expect(saved[0]!.name).toBe('<script> "hero" 日本語');

    // Saving again with whitespace-equivalent name replaces the same slot rather than duplicating.
    store.applySelection(rectSelection(6, 6, 8, 8), 'replace', 'Marquee select');
    expect(store.saveActiveSelection('<script> "hero" 日本語')).toBe('saved');
    expect(useEditorStore.getState().savedSelectionsForDocument()).toHaveLength(1);
    expect(useEditorStore.getState().savedSelectionsForDocument()[0]!.bounds).toEqual({ x: 6, y: 6, w: 8, h: 8 });

    // Second slot + rename collision check + Undo/Redo across delete and rename.
    expect(store.saveActiveSelection('Backup / #2')).toBe('saved');
    const [first, second] = useEditorStore.getState().savedSelectionsForDocument();
    expect(store.renameSavedSelection(second!.id, '   ')).toBe('empty-name');
    expect(store.renameSavedSelection(second!.id, first!.name)).toBe('name-collision');
    expect(store.renameSavedSelection(second!.id, 'Renamed — #2')).toBe('renamed');
    expect(useEditorStore.getState().savedSelectionsForDocument()[1]!.name).toBe('Renamed — #2');

    store.undo();
    expect(useEditorStore.getState().savedSelectionsForDocument()[1]!.name).toBe('Backup / #2');
    store.redo();
    expect(useEditorStore.getState().savedSelectionsForDocument()[1]!.name).toBe('Renamed — #2');

    expect(store.deleteSavedSelection(first!.id)).toBe('deleted');
    expect(useEditorStore.getState().savedSelectionsForDocument()).toHaveLength(1);
    store.undo();
    expect(useEditorStore.getState().savedSelectionsForDocument()).toHaveLength(2);
  });
});

describe('selection to mask and back, races, cancel, and Undo/Redo', () => {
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

  it('addLayerMask selection-inverted writes the exact complement and restores cleanly on Undo', () => {
    const doc = makeDoc(12, 10);
    const layer = activeLayerOf(doc)!;
    resetStore(doc);
    const { bridge, masks } = createMaskBridge();
    useEditorStore.getState().setResourceBridge(bridge);

    useEditorStore.getState().applySelection(rectSelection(2, 2, 4, 4, 12, 10), 'replace', 'Marquee select');
    useEditorStore.getState().addLayerMask('selection-inverted');

    const uploaded = masks.get(layer.id)!;
    expect(uploaded.data[2 * 12 + 2]).toBe(0);
    expect(uploaded.data[0]).toBe(1);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Hide selection with mask');

    useEditorStore.getState().undo();
    expect(masks.has(layer.id)).toBe(false);
    expect(activeLayerOf(useEditorStore.getState().document)?.hasMask).toBe(false);
  });

  it('supersedes an earlier selectFromActiveLayerMask call when two race, and honours AbortSignal cancel', async () => {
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

    // Launch two racing mask-to-selection calls.
    const first = useEditorStore.getState().selectFromActiveLayerMask();
    const second = useEditorStore.getState().selectFromActiveLayerMask();
    expect(resolvers).toHaveLength(2);

    // Even if the second resolves first and the first resolves late, only the second commits.
    resolvers[1]!(makeRgba(8, 12));
    resolvers[0]!(makeRgba(0, 4));
    expect(await first).toBe('superseded');
    expect(await second).toBe('applied');
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 8, y: 0, w: 4, h: 16 });
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Mask to selection']);

    // Cancelled call via AbortSignal leaves selection & History untouched.
    const abort = new AbortController();
    const cancelled = useEditorStore.getState().selectFromActiveLayerMask(undefined, abort.signal);
    abort.abort();
    resolvers[2]?.(makeRgba(0, 16));
    expect(await cancelled).toBe('superseded');
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 8, y: 0, w: 4, h: 16 });
  });
});

describe('multi-step selection workflow with Undo/Redo and document transforms', () => {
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

  it('transforms a selection consistently under document rotate, flip, resize, scale, and straightened crop', () => {
    const base = makeDoc(20, 10);
    const sel = rectSelection(2, 1, 4, 3, 20, 10);
    const doc: Document = { ...base, selection: sel };

    // Rotate 90 CW: (x, y) in 20x10 -> (height - 1 - y, x) in 10x20.
    // x in [2..5], y in [1..3] -> newX in [6..8], newY in [2..5] -> { x: 6, y: 2, w: 3, h: 4 }.
    const rotPlan = planDocumentGeometry(doc, { kind: 'rotate-90-cw' });
    expect(rotPlan.kind).toBe('planned');
    if (rotPlan.kind === 'planned') {
      const rotated = materializeDocumentGeometryPlan(rotPlan, doc)!;
      expect(rotated.selection?.width).toBe(10);
      expect(rotated.selection?.height).toBe(20);
      expect(rotated.selection?.bounds).toEqual({ x: 6, y: 2, w: 3, h: 4 });
    }

    // Flip horizontal: x in [2..5] on width 20 -> x in [14..17] -> { x: 14, y: 1, w: 4, h: 3 }.
    const flipPlan = planDocumentGeometry(doc, { kind: 'flip-horizontal' });
    expect(flipPlan.kind).toBe('planned');
    if (flipPlan.kind === 'planned') {
      const flipped = materializeDocumentGeometryPlan(flipPlan, doc)!;
      expect(flipped.selection?.bounds).toEqual({ x: 14, y: 1, w: 4, h: 3 });
    }

    // Resize canvas with bottom-right anchor from 20x10 to 30x20 shifts by (+10, +10).
    const resizePlan = planDocumentGeometry(doc, {
      kind: 'resize-canvas',
      width: 30,
      height: 20,
      anchor: 'bottom-right',
    });
    expect(resizePlan.kind).toBe('planned');
    if (resizePlan.kind === 'planned') {
      const resized = materializeDocumentGeometryPlan(resizePlan, doc)!;
      expect(resized.selection?.bounds).toEqual({ x: 12, y: 11, w: 4, h: 3 });
    }

    // Straightened crop with non-zero angle + offset moves the selection along the same map as layers.
    const centerDoc: Document = { ...makeDoc(40, 40), selection: rectSelection(18, 18, 4, 4, 40, 40) };
    const cropPlan = planDocumentGeometry(centerDoc, {
      kind: 'crop',
      x: 10,
      y: 10,
      width: 20,
      height: 20,
      angle: Math.PI / 6,
    });
    expect(cropPlan.kind).toBe('planned');
    if (cropPlan.kind === 'planned') {
      const cropped = materializeDocumentGeometryPlan(cropPlan, centerDoc)!;
      // The document center (20, 20) rotates in place and shifts by (-10, -10) -> (10, 10) in the 20x20 crop.
      expect(selectionValueAt(cropped.selection, 10, 10)).toBeGreaterThan(0.9);
      expect(selectionValueAt(cropped.selection, 0, 0)).toBe(0);
    }
  });

  it('silently ignores stale plan materialization if the document changed before materializing', () => {
    const base = makeDoc(16, 16);
    const withSel: Document = { ...base, selection: rectSelection(2, 2, 4, 4, 16, 16) };
    const plan = planDocumentGeometry(withSel, { kind: 'flip-vertical' });
    expect(plan.kind).toBe('planned');
    if (plan.kind !== 'planned') return;

    const mutated = { ...withSel, revision: withSel.revision + 1 };
    expect(materializeDocumentGeometryPlan(plan, mutated)).toBeNull();
    expect(createId('check')).toContain('check');
  });
});
