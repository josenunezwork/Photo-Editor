// A gesture (slider drag, colour drag, nudge run) passes the document captured when it began as
// `undoDocument`, with a `coalesceKey`, so the whole run is one History entry. The store settles a
// pending raster commit before every command; that settlement pushes its own History row. A
// pre-gesture `undoDocument` is then older than that row: honouring it would make Undo of the
// gesture silently wipe the settled edit while its row stays. The store must only honour a
// retained undo target while the gesture's own entry tops History.
import { createBlankDocument, updateLayer, setDocumentSelection } from '@/model/Document';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { moveVectorAnchor } from '@/lib/vector/vectorPathEdit';
import { DEFAULT_BLEND_IF, type BlendIf, findLayerById, type Layer } from '@/model/Layer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  registerPendingRasterCommit,
  useEditorStore,
  hasLiveRasterGesture,
  liveRasterGestureSettled,
  registerLiveRasterGesture,
  type LayerResourceBridge,
} from './editorStore';
import { decideGestureUndoTarget } from './gestureUndoTarget';
import type { CommandSpillController } from './history';
import { createSelectionFromMask } from '@/model/Selection';
import {
  createHistoryState,
  type Command,
  detachHistory,
  planPushCommand,
  redoCommand,
  undoCommand,
  type HistoryState,
} from './history';
import type { LayerResourceBridge as LayerResourceBridge2 } from './layerResourceBridge';
import { createDocumentCleanHistory } from './documentCleanHistory';

const state = () => useEditorStore.getState();
const activeLayer = () => state().document!.layers.find((layer) => layer.id === state().document!.activeLayerId)!;
const labels = () => state().history.undoStack.map((command) => command.label);

/** Runs `action` while a pending raster commit is registered; the settlement renames the layer. */
function withPendingStroke(layerId: string, action: () => void): void {
  const flush = vi.fn(() => state().setLayerName(layerId, 'Stroke'));
  const unregister = registerPendingRasterCommit(flush);
  try {
    action();
  } finally {
    unregister();
  }
  expect(flush).toHaveBeenCalledTimes(1);
}

function blendIf(blackFull: number): BlendIf {
  return { ...DEFAULT_BLEND_IF, thisLayer: { ...DEFAULT_BLEND_IF.thisLayer, blackFull, blackFade: blackFull } };
}

/** Minimal canvas2d + Path2D stand-in so the vector rasterizer runs (node env). */
function installCanvasStub(): void {
  const globals = globalThis as unknown as { document?: unknown; Path2D?: unknown };
  globals.Path2D = class { moveTo(): void {} lineTo(): void {} bezierCurveTo(): void {} closePath(): void {} };
  globals.document = {
    createElement: () => {
      const canvas = { width: 1, height: 1, getContext: () => context };
      const context = {
        canvas, globalAlpha: 1, fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, lineJoin: '', lineCap: '',
        clearRect: () => {}, fill: () => {}, stroke: () => {},
        getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(Math.max(4, width * height * 4)) }),
      };
      return canvas;
    },
  };
}

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null, documentStartContext: null, vectorSelection: null });
  state().setDocument(createBlankDocument(40, 30, 'Photo'));
  state().clearHistory();
});

describe('layer style gesture across a settled raster commit', () => {
  function styledLayer(): { layerId: string; styleId: string } {
    state().addLayerStyle('drop-shadow');
    const layer = activeLayer();
    return { layerId: layer.id, styleId: layer.styles[0]!.id };
  }
  const distance = () => activeLayer().styles[0]!.params.distance;

  it('undo of the gesture keeps the settled edit and reverts only the gesture step', () => {
    const { layerId, styleId } = styledLayer();
    const gesture = { coalesceKey: 'style:distance:1', undoDocument: state().document! };
    state().setLayerStyleParam(styleId, 'distance', 10, gesture);
    withPendingStroke(layerId, () => state().setLayerStyleParam(styleId, 'distance', 20, gesture));

    expect(labels().slice(-3)).toEqual([expect.any(String), 'Rename layer', expect.any(String)]);
    state().undo();
    expect(activeLayer().name).toBe('Stroke');
    expect(distance()).toBe(10);
    state().undo();
    expect(activeLayer().name).not.toBe('Stroke');
    expect(distance()).toBe(10);
    state().undo();
    expect(distance()).toBe(8);
  });

  it('a later step of the same gesture does not reach back past the settled edit', () => {
    const { layerId, styleId } = styledLayer();
    const gesture = { coalesceKey: 'style:distance:1', undoDocument: state().document! };
    state().setLayerStyleParam(styleId, 'distance', 10, gesture);
    withPendingStroke(layerId, () => state().setLayerStyleParam(styleId, 'distance', 20, gesture));
    const afterFlushDepth = state().history.undoStack.length;
    state().setLayerStyleParam(styleId, 'distance', 30, gesture);
    state().setLayerStyleParam(styleId, 'distance', 40, gesture);

    // The post-settlement steps still collapse into one entry ...
    expect(state().history.undoStack.length).toBe(afterFlushDepth);
    state().undo();
    // ... whose undo returns to the document the post-settlement run began from.
    expect(activeLayer().name).toBe('Stroke');
    expect(distance()).toBe(10);
  });

  it('an interleaved command with another key is not wiped by a stale undo document', () => {
    const { layerId, styleId } = styledLayer();
    const gesture = { coalesceKey: 'style:distance:1', undoDocument: state().document! };
    state().setLayerStyleParam(styleId, 'distance', 10, gesture);
    state().setLayerName(layerId, 'Between');
    state().setLayerStyleParam(styleId, 'distance', 20, gesture);
    state().undo();
    expect(activeLayer().name).toBe('Between');
    expect(distance()).toBe(10);
  });

  it('no flush: a keyed run is one entry whose undo restores the exact pre-gesture document', () => {
    const { styleId } = styledLayer();
    const before = state().document!;
    const depth = state().history.undoStack.length;
    const gesture = { coalesceKey: 'style:distance:1', undoDocument: before };
    for (const value of [10, 20, 30]) state().setLayerStyleParam(styleId, 'distance', value, gesture);
    expect(state().history.undoStack.length).toBe(depth + 1);
    state().undo();
    expect(state().document).toBe(before);
    expect(distance()).toBe(8);
  });
});

describe('Blend If gesture across a settled raster commit', () => {
  it('undo keeps the settled edit', () => {
    const layerId = activeLayer().id;
    const gesture = { coalesceKey: 'blend-if:1', undoDocument: state().document! };
    state().setLayerBlendIf(layerId, blendIf(10), gesture);
    withPendingStroke(layerId, () => state().setLayerBlendIf(layerId, blendIf(20), gesture));
    state().setLayerBlendIf(layerId, blendIf(30), gesture);
    state().undo();
    expect(activeLayer().name).toBe('Stroke');
    expect(activeLayer().blendIf?.thisLayer.blackFull).toBe(10);
  });
});

describe('vector nudge run across a settled raster commit', () => {
  beforeEach(installCanvasStub);
  afterEach(() => {
    const globals = globalThis as unknown as { document?: unknown; Path2D?: unknown };
    delete globals.document;
    delete globals.Path2D;
  });

  const REF = { shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 } as const;
  const anchor = () => activeLayer().vector!.shapes[0]!.path.subpaths[0]!.anchors[0]!;
  const nudged = (dx: number) => moveVectorAnchor(activeLayer().vector!, REF, { x: anchor().x + dx, y: anchor().y });

  it('undo keeps the settled edit and the first nudge', () => {
    state().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 },
      { fill: createVectorFill({ color: '#ff0000' }), stroke: createVectorStroke({ color: '#00ff00', width: 3, enabled: true }) });
    const layerId = activeLayer().id;
    const run = { coalesceKey: 'vector-nudge:1', undoDocument: state().document! };
    state().updateVectorContent(layerId, nudged(1), 'Nudge anchor', run);
    withPendingStroke(layerId, () => state().updateVectorContent(layerId, nudged(1), 'Nudge anchor', run));
    state().updateVectorContent(layerId, nudged(1), 'Nudge anchor', run);
    expect(anchor().x).toBe(13);

    state().undo();
    expect(activeLayer().name).toBe('Stroke');
    expect(anchor().x).toBe(11);
  });
});

describe('decideGestureUndoTarget truth table', () => {
  const CURRENT = 'current', RECORDED = 'recorded', STALE = 'stale';
  const decide = (input: {
    top: 'same-key' | 'other-key' | 'none'; recorded?: string; supplied?: string;
  }) => decideGestureUndoTarget<string>({
    coalesceKey: 'k',
    topCoalesceKey: input.top === 'same-key' ? 'k' : input.top === 'other-key' ? 'other' : undefined,
    recorded: input.recorded,
    supplied: input.supplied,
    current: CURRENT,
  });

  it.each([
    // Recorded same-key entry: its target always wins, whatever is supplied.
    [{ top: 'same-key', recorded: RECORDED, supplied: STALE }, { undoDocument: RECORDED, coalesce: true }],
    [{ top: 'same-key', recorded: RECORDED, supplied: CURRENT }, { undoDocument: RECORDED, coalesce: true }],
    [{ top: 'same-key', recorded: RECORDED }, { undoDocument: RECORDED, coalesce: true }],
    [{ top: 'same-key', recorded: RECORDED, supplied: RECORDED }, { undoDocument: RECORDED, coalesce: true }],
    // Unrecorded same-key entry (a non-gesture push): never merged into; a separate entry, no target.
    [{ top: 'same-key', supplied: STALE }, { undoDocument: undefined, coalesce: false }],
    [{ top: 'same-key', supplied: CURRENT }, { undoDocument: undefined, coalesce: false }],
    [{ top: 'same-key' }, { undoDocument: undefined, coalesce: false }],
    // Nothing to merge into: a stale target is dropped, the key is kept for the run's later steps.
    [{ top: 'other-key', recorded: RECORDED, supplied: STALE }, { undoDocument: undefined, coalesce: true }],
    [{ top: 'none', supplied: STALE }, { undoDocument: undefined, coalesce: true }],
    [{ top: 'other-key', supplied: CURRENT }, { undoDocument: CURRENT, coalesce: true }],
    [{ top: 'none' }, { undoDocument: undefined, coalesce: true }],
  ] as const)('%o -> %o', (input, expected) => {
    expect(decide(input)).toEqual(expected);
  });

  it('a command without a key never merges into a recorded entry', () => {
    expect(decideGestureUndoTarget<string>({
      coalesceKey: undefined, topCoalesceKey: undefined, recorded: RECORDED, supplied: STALE, current: CURRENT,
    })).toEqual({ undoDocument: undefined, coalesce: true });
  });
});

// Review round 1 reproductions: a merge into a recorded same-key entry keeps that entry's undo
// target whatever the caller supplies, and a stale target is never honoured against an unrecorded
// same-key entry.
describe('merging into a recorded same-key entry keeps its undo target', () => {
  it('a later step passing the current document as undoDocument (a remounted widget) still undoes to the pre-gesture document', () => {
    const layerId = activeLayer().id;
    const d0 = state().document!;
    const key = `blend-if:${layerId}:thisLayer:1`;
    state().setLayerBlendIf(layerId, blendIf(10), { coalesceKey: key, undoDocument: d0 });
    state().setLayerBlendIf(layerId, blendIf(20), { coalesceKey: key, undoDocument: state().document! });

    expect(state().history.undoStack).toHaveLength(1);
    state().undo();
    expect(state().document).toBe(d0);
  });

  it('a later step omitting undoDocument still undoes to the pre-gesture document', () => {
    state().addLayerStyle('drop-shadow');
    const styleId = activeLayer().styles[0]!.id;
    const d0 = state().document!;
    state().setLayerStyleParam(styleId, 'distance', 10, { coalesceKey: 'style:k', undoDocument: d0 });
    state().setLayerStyleParam(styleId, 'distance', 20, { coalesceKey: 'style:k' });

    state().undo();
    expect(state().document).toBe(d0);
  });
});

describe('a stale undo document against an unrecorded same-key entry', () => {
  it('does not wipe an interleaved edit whose row stays in History', () => {
    state().addLayerStyle('drop-shadow');
    const layerId = activeLayer().id;
    const styleId = activeLayer().styles[0]!.id;
    const dBefore = state().document!;

    state().setLayerName(layerId, 'Important');
    const dAfterName = state().document!;
    const dAfterMove = updateLayer(dAfterName, layerId, (layer) => ({ ...layer, offsetX: 5 }));
    state().commitDocumentChange('Nudge layer', dAfterName, dAfterMove, { coalesceKey: 'shared:1' });

    state().setLayerStyleParam(styleId, 'distance', 25, { coalesceKey: 'shared:1', undoDocument: dBefore });

    state().undo();
    expect(labels()).toContain('Rename layer');
    expect(activeLayer().name).toBe('Important');
  });
});

// Review round 2 reproductions: a same-key top entry pushed by a non-gesture path
// (commitDocumentChange, commitCompletedResourceCommand) records no gesture undo target. A keyed
// command must never merge into it, even with the current document or no undoDocument: merging
// replaces that entry, disposes its retained data and loses its edit from Undo.
describe('a keyed command never merges into an unrecorded same-key entry', () => {
  it('passing the current document keeps a commitDocumentChange edit undoable', () => {
    state().addLayerStyle('drop-shadow');
    const layerId = activeLayer().id;
    const styleId = activeLayer().styles[0]!.id;
    state().clearHistory();
    const d0 = state().document!;
    const d1 = updateLayer(d0, layerId, (layer) => ({ ...layer, offset: { x: 5, y: 0 } }));
    state().commitDocumentChange('Nudge layer', d0, d1, { coalesceKey: 'shared:1' });

    state().setLayerStyleParam(styleId, 'distance', 25, { coalesceKey: 'shared:1', undoDocument: state().document! });

    expect(state().history.undoStack).toHaveLength(2);
    while (state().history.undoStack.length > 0) state().undo();
    expect(activeLayer().offset.x).toBe(0);
    expect(state().document).toBe(d0);
  });

  it('omitting undoDocument keeps a commitCompletedResourceCommand entry and its retained data', () => {
    state().addLayerStyle('drop-shadow');
    const styleId = activeLayer().styles[0]!.id;
    state().clearHistory();
    const brushUndo = vi.fn();
    const brushDispose = vi.fn();
    state().commitCompletedResourceCommand('Brush stroke', () => undefined, brushUndo, undefined, 64,
      { coalesceKey: 'shared:1', disposeRetainedSnapshots: brushDispose });

    state().setLayerStyleParam(styleId, 'distance', 25, { coalesceKey: 'shared:1' });

    expect(brushDispose).not.toHaveBeenCalled();
    while (state().history.undoStack.length > 0) state().undo();
    expect(brushUndo).toHaveBeenCalledTimes(1);
  });

  it("a gesture's later ticks still coalesce into its own entry after it starts over an unrecorded entry", () => {
    state().addLayerStyle('drop-shadow');
    const layerId = activeLayer().id;
    const styleId = activeLayer().styles[0]!.id;
    state().clearHistory();
    const d0 = state().document!;
    const d1 = updateLayer(d0, layerId, (layer) => ({ ...layer, offset: { x: 5, y: 0 } }));
    state().commitDocumentChange('Nudge layer', d0, d1, { coalesceKey: 'shared:1' });
    const dRun = state().document!;
    state().setLayerStyleParam(styleId, 'distance', 10, { coalesceKey: 'style:run', undoDocument: dRun });
    state().setLayerStyleParam(styleId, 'distance', 20, { coalesceKey: 'style:run', undoDocument: dRun });
    state().setLayerStyleParam(styleId, 'distance', 30, { coalesceKey: 'style:run' });

    expect(state().history.undoStack).toHaveLength(2);
    state().undo();
    expect(state().document).toBe(dRun);
    state().undo();
    expect(state().document).toBe(d0);
  });
});

describe('editorStore.jumpWithDraft', () => {
  const store = () => useEditorStore.getState();
  const layerId = () => store().activeLayerId!;
  const layer = () => findLayerById(store().document?.layers, layerId())!;
  /** [undo steps, redo steps] */
  const cursor = () => [store().history.undoStack.length, store().history.redoStack.length];

  function settleDrafts(): void {
    const { opacityDraft, effectDraft } = store();
    if (opacityDraft) store().cancelLayerOpacityChange(opacityDraft.token);
    if (effectDraft) store().cancelEffectParamChange(effectDraft.token);
  }

  /** Three renames with the cursor after the second: "Three" is in Redo. */
  beforeEach(() => {
    store().setDocument(createBlankDocument(4, 4, 'Jump with a draft'));
    for (const name of ['One', 'Two', 'Three']) store().setLayerName(layerId(), name);
    store().undo();
  });
  afterEach(() => {
    settleDrafts();
    store().setDocument(null);
  });

  function opacityDraft(...values: number[]) {
    const begun = store().beginLayerOpacityChange(layerId());
    if (begun.status !== 'started') throw new Error('Expected an opacity draft.');
    for (const value of values) store().previewLayerOpacity(begun.token, value);
    return begun.token;
  }

  describe('History jumps and Redo', () => {
    it('holds a backward jump while an opacity draft would clear Redo, and changes nothing', () => {
      const token = opacityDraft(0.4);
      const before = store();
      expect(store().jumpToHistory(-1)).toBe('ran');
      expect(store().history).toBe(before.history);
      expect(store().document).toBe(before.document);
      expect(store().opacityDraft).toBe(before.opacityDraft);

      expect(store().cancelLayerOpacityChange(token).status).toBe('cancelled');
      store().jumpToHistory(-1);
      expect(cursor()).toEqual([0, 3]);
      store().jumpToHistory(2);
      expect(cursor()).toEqual([3, 0]);
      expect(layer().name).toBe('Three');
      expect(layer().opacity).toBe(1);
    });

    it('holds a backward jump while an adjustment draft would clear Redo, and changes nothing', () => {
      store().addEffectToActiveLayer('brightness-contrast');
      store().setLayerName(layerId(), 'Four');
      store().undo();
      const node = layer().effects[0]!;
      const begun = store().beginEffectParamChange(layerId(), node.id);
      if (begun.status !== 'started') throw new Error('Expected an adjustment draft.');
      expect(store().previewEffectParam(begun.token, 'brightness', 0.45).status).toBe('previewed');
      const before = store();
      store().jumpToHistory(-1);
      expect(store().history).toBe(before.history);
      expect(store().document).toBe(before.document);
      expect(store().effectDraft).toBe(before.effectDraft);
    });

    it.each([
      ['never moved', []],
      ['moved back to where it started', [0.4, 1]],
    ])('jumps and keeps Redo when the opacity draft %s', (_name, values) => {
      opacityDraft(...values);
      store().jumpToHistory(-1);
      expect(cursor()).toEqual([0, 3]);
      expect(store().opacityDraft).toBeNull();
    });

    it('still saves the draft as a step and jumps when there is no Redo to lose', () => {
      store().redo();
      opacityDraft(0.4);
      store().jumpToHistory(0);
      expect(cursor()).toEqual([1, 3]);
      store().jumpToHistory(3);
      expect(cursor()).toEqual([4, 0]);
      expect(layer().opacity).toBe(0.4);
    });

    it('still lets one Undo save an opacity draft as a new step, which clears Redo', () => {
      opacityDraft(0.4);
      store().undo();
      expect(cursor()).toEqual([2, 1]);
      expect(store().history.redoStack[0]!.label).toBe('Change layer opacity');
    });

    it('jumps back then forward with no draft, keeping every step', () => {
      const steps = [...store().history.undoStack, ...[...store().history.redoStack].reverse()];
      store().jumpToHistory(-1);
      expect(cursor()).toEqual([0, 3]);
      store().jumpToHistory(2);
      expect(cursor()).toEqual([3, 0]);
      expect(store().history.undoStack).toEqual(steps);
      expect(layer().name).toBe('Three');
    });

    it('still clears Redo for a new edit made after a jump', () => {
      store().jumpToHistory(0);
      expect(cursor()).toEqual([1, 2]);
      store().setLayerName(layerId(), 'Branch');
      expect(cursor()).toEqual([2, 0]);
    });
  });
});

describe('editorStore.liveStrokeAndJump', () => {
  // Two History invariants proven at the store:
  //  1. A stroke whose pointer is still down has written pixels no History step owns. Every command and
  //     every History move rolls it back first, so nothing captures or replays over half a stroke.
  //  2. A History jump moves only when every step on its path is in memory, so the photo never rests
  //     on a step between where the person was and where they asked to go.


  const state = () => useEditorStore.getState();
  const labels = (commands: readonly { label: string }[]) => commands.map((command) => command.label);
  const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

  /** Layer pixels as one string per layer; every other bridge method is an inert spy. */
  function pixelBridge() {
    const pixels = new Map<string, string>();
    const backups = new Map<string, string>();
    const methods = new Map<PropertyKey, unknown>();
    const real: Partial<Record<keyof LayerResourceBridge, unknown>> = {
      copyLayer: (layerId: string, backupId: string) => { backups.set(backupId, pixels.get(layerId) ?? 'missing'); },
      replaceLayer: (backupId: string, layerId: string) => { pixels.set(layerId, backups.get(backupId) ?? 'missing'); },
      restoreLayer: (backupId: string, layerId: string) => { pixels.set(layerId, backups.get(backupId) ?? 'missing'); },
      disposeLayer: (layerId: string) => { pixels.delete(layerId); },
    };
    const bridge = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'executeManualDocumentGeometry' || key === 'then') return undefined;
        if (key in real) return real[key as keyof LayerResourceBridge];
        if (!methods.has(key)) methods.set(key, vi.fn());
        return methods.get(key);
      },
    }) as LayerResourceBridge;
    return { bridge, pixels, backups };
  }

  /** Paints half a stroke the way the canvas does: back the layer up, write pixels, tell the store how to roll back. */
  function beginLiveStroke(bridge: ReturnType<typeof pixelBridge>, layerId: string) {
    bridge.backups.set('stroke-backup', bridge.pixels.get(layerId)!);
    bridge.pixels.set(layerId, 'half a stroke');
    let live = true;
    const rollBack = vi.fn(() => {
      if (!live) return;
      live = false;
      bridge.pixels.set(layerId, bridge.backups.get('stroke-backup')!);
    });
    return { rollBack, unregister: registerLiveRasterGesture(rollBack), isLive: () => live };
  }

  describe('a stroke still in progress is rolled back before History moves under it', () => {
    let bridge: ReturnType<typeof pixelBridge>;
    let layerId: string;
    let unregister: (() => void) | null = null;

    beforeEach(() => {
      state().setDocument(createBlankDocument(4, 4, 'Photo'));
      bridge = pixelBridge();
      state().setResourceBridge(bridge.bridge);
      state().addLayer();
      layerId = state().activeLayerId!;
      bridge.pixels.set(layerId, 'clean');
    });

    afterEach(() => {
      unregister?.();
      unregister = null;
      state().setResourceBridge(null);
      state().setDocument(null);
    });

    it('Delete layer keeps the layer as it was before the stroke, so Undo restores pixels History owns', () => {
      const stroke = beginLiveStroke(bridge, layerId);
      unregister = stroke.unregister;

      state().deleteActiveLayer();

      expect(stroke.rollBack).toHaveBeenCalled();
      expect(state().document!.layers.some((layer) => layer.id === layerId)).toBe(false);
      expect(state().history.undoStack.at(-1)?.label).toBe('Delete layer');

      state().undo();
      expect(state().document!.layers.some((layer) => layer.id === layerId)).toBe(true);
      expect(bridge.pixels.get(layerId)).toBe('clean');

      state().redo();
      state().undo();
      expect(bridge.pixels.get(layerId)).toBe('clean');
    });

    const MOVES: readonly { readonly name: string; readonly prepare?: () => void; readonly run: () => void }[] = [
      { name: 'Undo', run: () => state().undo() },
      { name: 'Redo', prepare: () => state().undo(), run: () => state().redo() },
      { name: 'a History jump', run: () => { state().jumpToHistory(-1); } },
      { name: 'Clear History', run: () => state().clearHistory() },
      { name: 'reordering layers', run: () => state().moveActiveLayer(-1) },
      { name: 'duplicating the layer', run: () => state().duplicateActiveLayer() },
      { name: 'grouping the layer', run: () => state().groupActiveLayer() },
      { name: 'flipping the layer', run: () => state().flipLayer(layerId, 'horizontal') },
      { name: 'adding a mask', run: () => state().addLayerMask('white') },
      { name: 'deleting a mask', prepare: () => state().addLayerMask('white'), run: () => state().deleteLayerMask(layerId) },
      { name: 'applying a mask', prepare: () => state().addLayerMask('white'), run: () => state().applyLayerMask(layerId) },
      { name: 'renaming the layer', run: () => state().setLayerName(layerId, 'Renamed') },
      { name: 'adding an adjustment', run: () => state().addEffectToActiveLayer('brightness-contrast') },
    ];

    it.each(MOVES)('$name rolls the stroke back before anything else changes', ({ prepare, run }) => {
      prepare?.();
      bridge.pixels.set(layerId, 'clean');
      const stroke = beginLiveStroke(bridge, layerId);
      unregister = stroke.unregister;
      const historyAtStroke = state().history;
      const documentAtStroke = state().document;
      let untouchedAtRollBack = false;
      stroke.rollBack.mockImplementationOnce(() => {
        untouchedAtRollBack = state().history === historyAtStroke && state().document === documentAtStroke;
        bridge.pixels.set(layerId, 'clean');
      });

      run();

      expect(stroke.rollBack).toHaveBeenCalled();
      expect(untouchedAtRollBack).toBe(true);
      expect(state().history).not.toBe(historyAtStroke);
    });

    it('leaves the stroke alone for work that moves no History', () => {
      const stroke = beginLiveStroke(bridge, layerId);
      unregister = stroke.unregister;

      state().captureDocumentSession();
      state().setActiveLayer(layerId);
      // A finished stroke arrives as a completed command; rolling back there would discard what it commits.
      state().commitCompletedResourceCommand('Brush stroke', () => {}, () => {});

      expect(stroke.rollBack).not.toHaveBeenCalled();
      expect(bridge.pixels.get(layerId)).toBe('half a stroke');
    });

    it('stops calling a roll-back once the canvas takes it away', () => {
      const stroke = beginLiveStroke(bridge, layerId);
      stroke.unregister();

      state().setLayerName(layerId, 'Renamed');

      expect(stroke.rollBack).not.toHaveBeenCalled();
    });
  });

  describe('who ended the stroke decides whether the person is told', () => {
    let bridge: ReturnType<typeof pixelBridge>;
    let layerId: string;
    let unregister: (() => void) | null = null;
    /** A stroke the canvas reports as live until it is rolled back or the test lifts the pointer. */
    const beginStroke = () => {
      let live = true;
      const rollBack = vi.fn((cause: string) => { void cause; live = false; });
      unregister = registerLiveRasterGesture(rollBack, () => live);
      return { rollBack, lift: () => { live = false; } };
    };

    beforeEach(() => {
      state().setDocument(createBlankDocument(4, 4, 'Photo'));
      bridge = pixelBridge();
      state().setResourceBridge(bridge.bridge);
      state().addLayer();
      layerId = state().activeLayerId!;
    });

    afterEach(() => {
      vi.useRealTimers();
      unregister?.();
      unregister = null;
      state().setResourceBridge(null);
      state().setDocument(null);
    });

    it('a command the person runs ends the stroke as their own command', () => {
      const stroke = beginStroke();
      state().setLayerName(layerId, 'Renamed');
      expect(stroke.rollBack.mock.calls).toEqual([['command']]);

      const second = beginStroke();
      state().undo();
      expect(second.rollBack.mock.calls).toEqual([['command']]);
    });

    it('a command that carries automation\u2019s isolation token ends it as an arrival', () => {
      const before = state().document!;
      const token = state().acquireDocumentIsolation(before.id);
      try {
        state().commitCompletedDocumentResourceCommand('Keep', before, { ...before, name: 'Kept' }, () => {}, () => {}, undefined, 0, { isolationToken: token });
        const command = state().history.undoStack.at(-1)!;
        const stroke = beginStroke();
        state().undo({ token, command });
        expect(state().history.redoStack.at(-1)).toBe(command);
        expect(stroke.rollBack.mock.calls).toEqual([['arrival']]);
      } finally {
        state().releaseDocumentIsolation(token, () => true);
      }
    });

    const REPLACEMENTS: readonly { readonly name: string; readonly run: () => void }[] = [
      { name: 'opening another photo', run: () => state().setDocument(createBlankDocument(2, 2, 'Other')) },
      { name: 'a new document', run: () => state().newDocument(2, 2, 'white') },
      { name: 'restoring a session', run: () => state().restoreDocumentSession(state().captureDocumentSession()) },
      { name: 'a tab switch taking its baseline', run: () => { state().releaseDocumentTransition(state().acquireDocumentTransition()); } },
    ];

    it.each(REPLACEMENTS)('$name rolls the stroke back first, on the photo it was drawn on, and says so', ({ run }) => {
      const documentAtStroke = state().document;
      const stroke = beginStroke();
      let onItsOwnPhoto = false;
      stroke.rollBack.mockImplementationOnce(() => { onItsOwnPhoto = state().document === documentAtStroke; });

      run();

      expect(stroke.rollBack.mock.calls).toEqual([['arrival']]);
      expect(onItsOwnPhoto).toBe(true);
    });

    it.each(REPLACEMENTS.slice(0, 2))('$name, refused, leaves the stroke in progress alone', ({ run }) => {
      const before = state().document!;
      const token = state().acquireDocumentIsolation(before.id);
      try {
        const stroke = beginStroke();
        expect(run).toThrow();
        expect(stroke.rollBack).not.toHaveBeenCalled();
        expect(hasLiveRasterGesture()).toBe(true);
        expect(state().document).toBe(before);
      } finally {
        state().releaseDocumentIsolation(token, () => true);
      }
    });

    it('a background command waits for the pointer to lift instead of ending the stroke', async () => {
      vi.useFakeTimers();
      const stroke = beginStroke();
      let settled = false;
      const waiting = liveRasterGestureSettled(1000).then(() => { settled = true; });

      await vi.advanceTimersByTimeAsync(500);
      expect(settled).toBe(false);
      expect(hasLiveRasterGesture()).toBe(true);

      stroke.lift();
      await vi.advanceTimersByTimeAsync(100);
      await waiting;
      expect(settled).toBe(true);
      expect(stroke.rollBack).not.toHaveBeenCalled();
    });

    it('past the bound it goes ahead: the stroke is rolled back once, as an arrival', async () => {
      vi.useFakeTimers();
      const stroke = beginStroke();
      const waiting = liveRasterGestureSettled(1000);

      await vi.advanceTimersByTimeAsync(900);
      expect(stroke.rollBack).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      await waiting;

      expect(stroke.rollBack.mock.calls).toEqual([['arrival']]);
      expect(hasLiveRasterGesture()).toBe(false);
    });

    it('with no stroke in progress it does not wait', async () => {
      vi.useFakeTimers();
      await liveRasterGestureSettled();
      const stroke = beginStroke();
      stroke.lift();
      await liveRasterGestureSettled();
      expect(stroke.rollBack).not.toHaveBeenCalled();
    });
  });

  /** A step whose pixels can be sent to disk; it stays there until the test finishes the read. */
  function diskBackedStep() {
    let resident = true;
    let read: { readonly promise: Promise<boolean>; readonly finish: (ok: boolean) => void } | null = null;
    const spill: CommandSpillController = {
      canSpill: () => resident,
      residentMemoryBytes: () => (resident ? 1024 : 0),
      needsHydration: () => !resident,
      beginSpill: async () => { resident = false; return true; },
      hydrate: () => {
        if (resident) return Promise.resolve(true);
        if (!read) {
          let finish!: (ok: boolean) => void;
          const promise = new Promise<boolean>((resolve) => {
            finish = (ok) => { read = null; resident = ok; resolve(ok); };
          });
          read = { promise, finish };
        }
        return read.promise;
      },
    };
    return { spill, toDisk: () => { resident = false; }, finishRead: (ok = true) => read?.finish(ok) };
  }

  describe('a History jump moves only once its whole path is loaded', () => {
    let steps: ReturnType<typeof diskBackedStep>[];

    beforeEach(() => {
      state().setDocument(createBlankDocument(4, 4, 'Photo'));
      steps = Array.from({ length: 4 }, (_, index) => {
        const step = diskBackedStep();
        state().commitCompletedResourceCommand(`Stroke ${index + 1}`, () => {}, () => {}, undefined, 1024, { spillController: step.spill });
        return step;
      });
    });

    afterEach(() => {
      state().setDocument(null);
    });

    it('does not step part of the way while an earlier step is still on disk', async () => {
      // Strokes 4 and 3 are in memory; Stroke 2, further down the path, is not.
      steps[1]!.toDisk();
      const seen: number[] = [];
      const unsubscribe = useEditorStore.subscribe((next) => { seen.push(next.history.undoStack.length); });
      const whenLoaded = vi.fn();

      try {
        expect(state().jumpToHistory(0, whenLoaded)).toBe('loading');
        expect(labels(state().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2', 'Stroke 3', 'Stroke 4']);
        await nextTask();
        expect(seen).toEqual([]);
        expect(whenLoaded).not.toHaveBeenCalled();

        steps[1]!.finishRead();
        await nextTask();
      } finally {
        unsubscribe();
      }

      expect(labels(state().history.undoStack)).toEqual(['Stroke 1']);
      expect(labels(state().history.redoStack)).toEqual(['Stroke 4', 'Stroke 3', 'Stroke 2']);
      expect(whenLoaded).toHaveBeenCalledTimes(1);
    });

    it('does the same on the way forward', async () => {
      state().jumpToHistory(0);
      steps[3]!.toDisk();
      const whenLoaded = vi.fn();

      expect(state().jumpToHistory(3, whenLoaded)).toBe('loading');
      expect(labels(state().history.undoStack)).toEqual(['Stroke 1']);

      steps[3]!.finishRead();
      await nextTask();
      expect(labels(state().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2', 'Stroke 3', 'Stroke 4']);
      expect(whenLoaded).toHaveBeenCalledTimes(1);
    });

    it('reports a jump that ran at once by its return value alone', () => {
      const whenLoaded = vi.fn();
      expect(state().jumpToHistory(1, whenLoaded)).toBe('ran');
      expect(labels(state().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2']);
      expect(whenLoaded).not.toHaveBeenCalled();
    });

    it('tells the caller once when the read fails, with History where it was', async () => {
      steps[1]!.toDisk();
      const whenLoaded = vi.fn();
      expect(state().jumpToHistory(0, whenLoaded)).toBe('loading');

      steps[1]!.finishRead(false);
      await nextTask();

      expect(whenLoaded).toHaveBeenCalledTimes(1);
      expect(state().history.undoStack).toHaveLength(4);
    });

    it('tells the caller once when a newer edit drops the jump', async () => {
      steps[1]!.toDisk();
      const whenLoaded = vi.fn();
      expect(state().jumpToHistory(0, whenLoaded)).toBe('loading');

      state().setLayerName(state().activeLayerId!, 'Renamed while loading');
      steps[1]!.finishRead();
      await nextTask();

      expect(whenLoaded).toHaveBeenCalledTimes(1);
      expect(state().history.undoStack).toHaveLength(5);
    });

    it('tells the first caller once when a second jump replaces it', async () => {
      steps[1]!.toDisk();
      const first = vi.fn();
      const second = vi.fn();
      expect(state().jumpToHistory(0, first)).toBe('loading');
      expect(state().jumpToHistory(-1, second)).toBe('loading');

      steps[1]!.finishRead();
      await nextTask();

      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      expect(state().history.undoStack).toHaveLength(0);
    });
  });
});

describe('editorStore.pendingStrokeSnapshot', () => {
  // A pending asynchronous stroke commit is settled by the next history command. An action that
  // snapshots the document BEFORE that settlement builds its after-state on the pre-stroke
  // document: publishing it drops whatever the settled stroke published, and its Undo restores a
  // document that predates the stroke. Every action here must settle the stroke first.


  const state = () => useEditorStore.getState();
  const layerNamed = (id: string) => state().document!.layers.find((layer) => layer.id === id)!;

  /** A bridge whose every method is an inert spy: these actions only need one to exist. */
  function inertBridge(): LayerResourceBridge {
    const methods = new Map<PropertyKey, unknown>();

    return new Proxy({}, {
      get: (_target, key) => {
        if (key === 'executeManualDocumentGeometry' || key === 'then') return undefined;
        if (!methods.has(key)) methods.set(key, vi.fn());

        return methods.get(key);
      },
    }) as LayerResourceBridge;
  }

  interface Case {
    readonly name: string;
    readonly label: string | RegExp;
    readonly prepare?: (layerId: string) => void;
    readonly run: (layerId: string) => void;
  }

  const effectId = (layerId: string) => layerNamed(layerId).effects[0]!.id;
  const withEffect = () => state().addEffectToActiveLayer('brightness-contrast');

  const CASES: readonly Case[] = [
    { name: 'selectAll', label: 'Select all', run: () => state().selectAll() },
    {
      name: 'applySelection',
      label: 'Change selection',
      run: () => state().applySelection(createSelectionFromMask(4, 4, new Float32Array(16).fill(1)), 'replace'),
    },
    { name: 'setLayerOpacity', label: 'Change layer opacity', run: (id) => state().setLayerOpacity(id, 0.5) },
    { name: 'setLayerBlendMode', label: 'Change blend mode', run: (id) => state().setLayerBlendMode(id, 'multiply') },
    { name: 'addEffectToActiveLayer', label: /^Add /, run: withEffect },
    { name: 'addAdjustmentLayer', label: /./, run: () => state().addAdjustmentLayer('brightness-contrast') },
    { name: 'duplicateActiveLayer', label: 'Duplicate layer', run: () => state().duplicateActiveLayer() },
    { name: 'addLayerMask', label: 'Add white mask', run: () => state().addLayerMask('white') },
    { name: 'duplicateEffect', label: /^Duplicate /, prepare: withEffect, run: (id) => state().duplicateEffect(id, effectId(id)) },
    { name: 'setEffectOpacity', label: 'Change Brightness-Contrast opacity', prepare: withEffect, run: (id) => state().setEffectOpacity(id, effectId(id), 0.5) },
    {
      name: 'setEffectsOpacity',
      label: 'Change Brightness-Contrast opacity',
      prepare: withEffect,
      run: (id) => state().setEffectsOpacity(id, [{ nodeId: effectId(id), opacity: 0.25 }]),
    },
    { name: 'setEffectParam', label: /./, prepare: withEffect, run: (id) => state().setEffectParam(id, effectId(id), 'brightness', 0.2) },
  ];

  describe('actions settle a pending stroke before they snapshot the document', () => {
    beforeEach(() => {
      state().setDocument(createBlankDocument(4, 4, 'Photo'));
      state().setResourceBridge(inertBridge());
    });

    afterEach(() => {
      state().setResourceBridge(null);
    });

    it.each(CASES)('$name keeps what the settled stroke published, through Undo and Redo', ({ label, prepare, run }) => {
      const layerId = state().activeLayerId!;
      prepare?.(layerId);
      const settledBefore = state().history.undoStack.length;
      const flush = vi.fn(() => state().setLayerName(layerId, 'Stroke'));
      const unregister = registerPendingRasterCommit(flush);

      try {
        run(layerId);
      } finally {
        unregister();
      }

      expect(flush).toHaveBeenCalledTimes(1);
      const labels = state().history.undoStack.slice(settledBefore).map((command) => command.label);
      expect(labels).toHaveLength(2);
      expect(labels[0]).toBe('Rename layer');
      expect(labels[1]).toMatch(label);
      expect(layerNamed(layerId).name).toBe('Stroke');

      state().undo();
      expect(layerNamed(layerId).name).toBe('Stroke');
      state().redo();
      expect(layerNamed(layerId).name).toBe('Stroke');
    });

    // Hiding a layer is not a History step, so only the settled stroke is; the eye stays as the person left it.
    it('setLayerVisibility keeps what the settled stroke published, through Undo and Redo', () => {
      const layerId = state().activeLayerId!;
      const settledBefore = state().history.undoStack.length;
      const nameBefore = layerNamed(layerId).name;
      const flush = vi.fn(() => state().setLayerName(layerId, 'Stroke'));
      const unregister = registerPendingRasterCommit(flush);

      try {
        state().setLayerVisibility(layerId, false);
      } finally {
        unregister();
      }

      expect(flush).toHaveBeenCalledTimes(1);
      expect(state().history.undoStack.slice(settledBefore).map((command) => command.label)).toEqual(['Rename layer']);
      const shown = () => [layerNamed(layerId).name, layerNamed(layerId).visible];
      expect(shown()).toEqual(['Stroke', false]);
      state().undo();
      expect(shown()).toEqual([nameBefore, false]);
      state().redo();
      expect(shown()).toEqual(['Stroke', false]);
    });
  });
});

describe('editorStore.historyBehavior', () => {
  type LayerResourceBridge = LayerResourceBridge2;
  const store = () => useEditorStore.getState();

  /** Minimal stateful resource bridge that tracks resident layer/mask textures and backups. */
  function createStatefulBridge(initialLayers: readonly Layer[]) {
    const layers = new Map<string, { w: number; h: number }>();
    const masks = new Set<string>();
    const layerBackups = new Map<string, { w: number; h: number }>();
    const maskBackups = new Set<string>();
    const disposedBackups: string[] = [];

    for (const layer of initialLayers) {
      if (layer.type === 'raster') {
        layers.set(layer.id, { w: layer.sourceSize.w, h: layer.sourceSize.h });
      }
      if (layer.hasMask) {
        masks.add(layer.id);
      }
    }

    const bridge: LayerResourceBridge = {
      createLayer: (layer) => {
        layers.set(layer.id, { w: layer.sourceSize.w, h: layer.sourceSize.h });
      },
      duplicateLayer: (sourceId, target) => {
        const src = layers.get(sourceId);
        if (src) layers.set(target.id, { ...src });
        if (masks.has(sourceId) || target.hasMask) masks.add(target.id);
      },
      disposeLayer: (layerId) => {
        layers.delete(layerId);
        masks.delete(layerId);
      },
      disposeBackup: (backupId) => {
        disposedBackups.push(backupId);
        layerBackups.delete(backupId);
        maskBackups.delete(backupId);
      },
      flipLayer: vi.fn(),
      rotateLayer: vi.fn(),
      clearLayer: vi.fn(),
      createMask: (layer) => {
        masks.add(layer.id);
      },
      deleteMask: (layerId) => {
        masks.delete(layerId);
      },
      copyLayer: (sourceId, targetId) => {
        const src = layers.get(sourceId);
        if (src) layerBackups.set(targetId, { ...src });
      },
      restoreLayer: (sourceId, targetId) => {
        const backup = layerBackups.get(sourceId);
        if (backup) layers.set(targetId, { ...backup });
      },
      replaceLayer: (sourceId, targetId, maskSourceId) => {
        const backup = layerBackups.get(sourceId);
        if (backup) layers.set(targetId, { ...backup });
        if (maskSourceId && maskBackups.has(maskSourceId)) masks.add(targetId);
      },
      copyMask: (layerId, targetId) => {
        if (masks.has(layerId)) maskBackups.add(targetId);
      },
      restoreMask: (sourceId, layerId) => {
        if (maskBackups.has(sourceId)) masks.add(layerId);
      },
      replaceMask: (sourceId, layerId) => {
        if (maskBackups.has(sourceId)) masks.add(layerId);
      },
      uploadMask: vi.fn(),
      applyMask: (layerId) => {
        masks.delete(layerId);
      },
      applyCoverage: vi.fn(),
      applyCoverageRegion: vi.fn(),
      applyImage: vi.fn(),
      applyDisplacementWarp: vi.fn(),
      resampleDrawable: (layerId, kind, _rect, targetWidth, targetHeight) => {
        if (kind === 'layer') layers.set(layerId, { w: targetWidth, h: targetHeight });
      },
      invalidateEffectCache: vi.fn(),
      invalidateEffectCaches: vi.fn(),
      captureHistogram: () => null,
      captureCompositeSample: () => null,
      getPerfStats: () => ({} as ReturnType<LayerResourceBridge['getPerfStats']>),
      runBenchmark: () => null,
    };

    return { bridge, layers, masks, layerBackups, maskBackups, disposedBackups };
  }

  afterEach(() => {
    store().setResourceBridge(null);
    store().setDocument(null);
  });

  describe('memory ceiling eviction vs GPU topology commands', () => {
    // DEFECT (src/state/editorStore.ts:3520-3528, src/state/slices/layerMaskSlice.ts:242-270, src/state/history.ts:1035-1047):
    // deleteLayerMask keeps document width, height, and layers.length unchanged and
    // does not set structuralSnapshot=true. When memory pressure evicts it,
    // trimUndoStack splices deleteLayerMask out of the middle of undoStack (disposing
    // its GPU mask backup) while retaining earlier cheap metadata commands (such as
    // Rename layer). Undoing back through the rename restores a document model with
    // hasMask=true even though the GPU mask was deleted and its backup was disposed.
    it('does not let Undo restore hasMask=true after memory eviction drops deleteLayerMask and disposes its backup', () => {
      const doc = createBlankDocument(10, 10, 'Mask eviction');
      const layerId = doc.layers[0]!.id;
      const { bridge, masks, maskBackups } = createStatefulBridge(doc.layers);
      store().setResourceBridge(bridge);
      store().setDocument(doc);
      store().addLayerMask('white');
      expect(masks.has(layerId)).toBe(true);

      // Clear setup history so the baseline starts with a masked layer.
      store().clearHistory();
      // 10x10x8 = 800 bytes for deleteLayerMask; cap at 1200 so a second 800-byte edit evicts it.
      useEditorStore.setState({ history: createHistoryState(100, 1200) });

      store().setLayerName(layerId, 'Hero');
      store().deleteLayerMask(layerId);
      expect(masks.has(layerId)).toBe(false);
      expect(findLayerById(store().document?.layers, layerId)?.hasMask).toBe(false);

      // Push another 800-byte edit to push retained RAM (1600) past the 1200-byte ceiling.
      store().commitCompletedResourceCommand('Heavy paint', () => undefined, () => undefined, undefined, 800);
      expect(maskBackups.size).toBe(0);

      // Undo everything remaining in history.
      while (store().history.undoStack.length > 0) {
        store().undo();
      }

      // Invariant: the document model must never claim hasMask=true when no GPU mask exists.
      const finalHasMask = findLayerById(store().document?.layers, layerId)?.hasMask ?? false;
      expect(finalHasMask).toBe(masks.has(layerId));
    });

    // DEFECT (src/state/editorStore.ts:5895-5906, src/state/history.ts:1035-1047):
    // cropLayerToBounds calls executeCommand directly with memoryBytes > 0 and no
    // structuralSnapshot=true. Memory eviction splices cropLayerToBounds out while
    // keeping an earlier Rename layer command; Undoing that rename restores the
    // pre-crop sourceSize (10x10) while the GPU texture remains cropped (4x4).
    it('does not let Undo restore pre-crop sourceSize after memory eviction drops cropLayerToBounds', () => {
      const doc = createBlankDocument(10, 10, 'Crop eviction');
      const layerId = doc.layers[0]!.id;
      const { bridge, layers } = createStatefulBridge(doc.layers);
      store().setResourceBridge(bridge);
      store().setDocument(doc);
      // Offset the layer so cropping to canvas bounds shrinks its sourceSize.
      store().setLayerOffset(layerId, { x: 6, y: 6 });
      store().clearHistory();

      // 10x10x8 = 800 bytes for cropLayerToBounds; cap at 1200 so the next 800-byte edit evicts it.
      useEditorStore.setState({ history: createHistoryState(100, 1200) });

      store().setLayerName(layerId, 'Shifted');
      store().cropLayerToBounds(layerId, 'canvas');
      expect(layers.get(layerId)).toEqual({ w: 4, h: 4 });
      expect(findLayerById(store().document?.layers, layerId)?.sourceSize).toEqual({ w: 4, h: 4 });

      store().commitCompletedResourceCommand('Heavy paint', () => undefined, () => undefined, undefined, 800);

      while (store().history.undoStack.length > 0) {
        store().undo();
      }

      // Invariant: layer model sourceSize must match the resident GPU texture size.
      const modelSize = findLayerById(store().document?.layers, layerId)?.sourceSize;
      expect(modelSize).toEqual(layers.get(layerId));
    });
  });

  describe('History panel jumps under memory/depth trimming', () => {
    // DEFECT (src/state/editorStore.ts:5703-5750):
    // jumpToHistory(entryIndex) loops `while (history.undoStack.length < entryIndex + 1)`
    // calling redo(). When redo() trims undoStack (under maxMemoryBytes or maxDepth),
    // undoStack.length stays below targetUndoLength even after the requested entry
    // is reached, so jumpToHistory overshoots past the chosen entry and replays
    // every remaining command in redoStack.
    it('stops at the requested Redo entry when redo() trims undoStack under the memory ceiling', () => {
      store().setDocument(createBlankDocument(4, 4, 'Jump overshoot'));
      const replayed: string[] = [];
      const makeStep = (label: string): Command => ({
        label,
        memoryBytes: 60,
        do: () => { replayed.push('do:' + label); },
        undo: () => { replayed.push('undo:' + label); },
      });

      const stepA = makeStep('Step A');
      const stepB = makeStep('Step B');
      const stepC = makeStep('Step C');
      const stepD = makeStep('Step D');

      // Timeline is [A (0), B (1), C (2), D (3)], cursor currently at A (0).
      // Budget is 100 bytes so redoing B evicts A, leaving undoStack.length === 1.
      useEditorStore.setState({
        history: {
          ...createHistoryState(120, 100),
          undoStack: [stepA],
          redoStack: [stepD, stepC, stepB],
          estimatedMemoryBytes: 240,
        },
      });

      // User clicks Step B (entryIndex 1) in the History panel.
      store().jumpToHistory(1);

      // Must stop at Step B without replaying Step C or Step D.
      expect(replayed).toEqual(['do:Step B']);
      expect(store().history.undoStack.at(-1)?.label).toBe('Step B');
      expect(store().history.redoStack.map((entry) => entry.label)).toEqual(['Step D', 'Step C']);
    });

    it('jumps backwards to Opening state (-1), forwards across multiple entries, and ignores no-op/NaN jumps', () => {
      store().setDocument(createBlankDocument(8, 8, 'Jumps'));
      const id = store().activeLayerId!;
      store().setLayerName(id, 'One');
      store().setLayerName(id, 'Two');
      store().setLayerName(id, 'Three');

      store().jumpToHistory(-1);
      expect(store().history.undoStack).toHaveLength(0);
      expect(store().history.redoStack).toHaveLength(3);
      expect(findLayerById(store().document?.layers, id)?.name).toBe('Background');

      store().jumpToHistory(1);
      expect(store().history.undoStack).toHaveLength(2);
      expect(store().history.redoStack).toHaveLength(1);
      expect(findLayerById(store().document?.layers, id)?.name).toBe('Two');

      // Current index and NaN are no-ops; out-of-range clamps cleanly to the ends.
      const before = store().history;
      store().jumpToHistory(1);
      expect(store().history).toBe(before);
      store().jumpToHistory(Number.NaN);
      expect(store().history).toBe(before);

      store().jumpToHistory(99);
      expect(store().history.undoStack).toHaveLength(3);
      expect(store().history.redoStack).toHaveLength(0);
      expect(findLayerById(store().document?.layers, id)?.name).toBe('Three');

      store().jumpToHistory(-50);
      expect(store().history.undoStack).toHaveLength(0);
      expect(store().history.redoStack).toHaveLength(3);
    });
  });

  describe('coalescing and Redo clearing', () => {
    it('coalesces consecutive annotation edits and clears any pending Redo branch when coalescing', () => {
      store().setDocument(createBlankDocument(20, 20, 'Annotations'));
      const annId = store().addAnnotation(5, 5, '');
      expect(annId).not.toBeNull();

      store().updateAnnotationText(annId!, 'H');
      store().updateAnnotationText(annId!, 'He');
      store().updateAnnotationText(annId!, 'Hello');
      expect(store().history.undoStack.map((entry) => entry.label)).toEqual(['Add annotation', 'Edit annotation']);

      // Push a second action, Undo it so Redo holds 'Rename layer', then continue editing the annotation.
      const layerId = store().activeLayerId!;
      store().setLayerName(layerId, 'Renamed');
      store().undo();
      expect(store().history.redoStack.map((entry) => entry.label)).toEqual(['Rename layer']);

      store().updateAnnotationText(annId!, 'Hello world 🎨');
      expect(store().history.redoStack).toHaveLength(0);
      expect(store().history.undoStack.map((entry) => entry.label)).toEqual(['Add annotation', 'Edit annotation']);

      // One Undo reverts the entire coalesced edit back to the empty annotation.
      store().undo();
      expect(store().document?.annotations[0]?.text).toBe('');
    });
  });

  describe('Undo across document tabs', () => {
    it('keeps undo stacks, redo stacks, and clearHistory completely isolated across two tabs', () => {
      store().setDocument(createBlankDocument(10, 10, 'Tab A'));
      const layerA = store().activeLayerId!;
      store().setLayerName(layerA, 'A1');
      store().setLayerName(layerA, 'A2');
      store().undo(); // A at A1, redo = [A2]
      const tabA = store().captureDocumentSession();

      store().setDocument(createBlankDocument(10, 10, 'Tab B'));
      const layerB = store().activeLayerId!;
      store().setLayerName(layerB, 'B1');
      store().setLayerName(layerB, 'B2');
      store().setLayerName(layerB, 'B3');
      store().undo(); // B at B2, redo = [B3]
      const tabB = store().captureDocumentSession();

      // Switch back to Tab A, branch with a new edit, then clear Tab A's history.
      store().restoreDocumentSession(tabA);
      expect(findLayerById(store().document?.layers, layerA)?.name).toBe('A1');
      expect(store().history.redoStack.map((entry) => entry.label)).toEqual(['Rename layer']);
      store().setLayerName(layerA, 'A-branch');
      expect(store().history.redoStack).toHaveLength(0);
      store().clearHistory();
      expect(store().history.undoStack).toHaveLength(0);
      expect(store().history.redoStack).toHaveLength(0);

      // Switch back to Tab B: its undo and redo stacks are untouched.
      store().restoreDocumentSession(tabB);
      expect(findLayerById(store().document?.layers, layerB)?.name).toBe('B2');
      expect(store().history.undoStack).toHaveLength(2);
      expect(store().history.redoStack).toHaveLength(1);
      store().redo();
      expect(findLayerById(store().document?.layers, layerB)?.name).toBe('B3');
      store().undo();
      store().undo();
      expect(findLayerById(store().document?.layers, layerB)?.name).toBe('B1');
    });
  });

  describe('Undo of multi-layer actions and Clear History', () => {
    it('undoes and redoes multi-selected duplicate, group, ungroup, and delete with full resource restoration', () => {
      const doc = createBlankDocument(12, 12, 'Multi-layer');
      const { bridge, layers, masks } = createStatefulBridge(doc.layers);
      store().setResourceBridge(bridge);
      store().setDocument(doc);

      const bgId = store().activeLayerId!;
      store().addLayer({ name: 'Top 🎨 “1”' });
      const topId = store().activeLayerId!;
      store().addLayerMask('white');
      expect(masks.has(topId)).toBe(true);

      // Select both layers and duplicate them as one History step.
      store().setLayerSelection([bgId, topId], topId);
      store().duplicateActiveLayer();
      expect(store().document?.layers).toHaveLength(4);
      expect(store().history.undoStack.at(-1)?.label).toBe('Duplicate 2 layers');
      const dupIds = store().selectedLayerIds;
      expect(dupIds).toHaveLength(2);
      for (const id of dupIds) expect(layers.has(id)).toBe(true);

      // Undo multi-layer duplicate: cloned layers and GPU resources vanish, original selection returns.
      store().undo();
      expect(store().document?.layers).toHaveLength(2);
      expect(store().selectedLayerIds).toEqual([bgId, topId]);
      for (const id of dupIds) expect(layers.has(id)).toBe(false);

      // Redo multi-layer duplicate: cloned layers and GPU resources return.
      store().redo();
      expect(store().document?.layers).toHaveLength(4);
      for (const id of dupIds) expect(layers.has(id)).toBe(true);

      // Group the two duplicated layers, then Ungroup, then Undo both.
      store().groupActiveLayer(true, 'Folder [A/B]');
      const groupId = store().activeLayerId!;
      expect(store().document?.layers).toHaveLength(5);
      expect(findLayerById(store().document?.layers, groupId)?.type).toBe('group');

      store().ungroupLayer(groupId);
      expect(store().document?.layers).toHaveLength(4);
      expect(findLayerById(store().document?.layers, groupId)).toBeUndefined();

      store().undo(); // restore group
      expect(findLayerById(store().document?.layers, groupId)?.type).toBe('group');

      // Delete the group (which contains both duplicated children, one masked), then Undo & Redo.
      store().setActiveLayer(groupId);
      store().deleteActiveLayer();
      expect(store().document?.layers).toHaveLength(2);
      for (const id of dupIds) expect(layers.has(id)).toBe(false);

      store().undo();
      expect(store().document?.layers).toHaveLength(5);
      expect(findLayerById(store().document?.layers, groupId)?.type).toBe('group');
      for (const id of dupIds) expect(layers.has(id)).toBe(true);
      const maskedClone = store().document?.layers.find((layer) => dupIds.includes(layer.id) && layer.hasMask);
      expect(maskedClone).toBeDefined();
      expect(masks.has(maskedClone!.id)).toBe(true);

      // Redo delete, then Clear History disposes the retained delete backups and leaves Redo empty.
      store().redo();
      expect(store().document?.layers).toHaveLength(2);
      store().clearHistory();
      expect(store().history.undoStack).toHaveLength(0);
      expect(store().history.redoStack).toHaveLength(0);
      expect(store().history.estimatedMemoryBytes).toBe(0);
      // Second clearHistory is a safe no-op; undo/redo after clear do nothing.
      store().clearHistory();
      store().undo();
      store().redo();
      expect(store().document?.layers).toHaveLength(2);
    });
  });
});

describe('editorStore.spilledHistoryPresses', () => {
/**
 * A painted step whose tiles go to disk, like region-tile history: every caller shares one read, and the step
 * stays non-resident until the test lets that read finish.
 */
function diskBackedStep() {
  let resident = true;
  let read: { readonly promise: Promise<boolean>; readonly finish: () => void } | null = null;
  const hydrate = vi.fn((): Promise<boolean> => {
    if (resident) return Promise.resolve(true);
    if (!read) {
      let finish!: () => void;
      const promise = new Promise<boolean>((resolve) => {
        finish = () => { read = null; resident = true; resolve(true); };
      });
      read = { promise, finish };
    }
    return read.promise;
  });
  const spill: CommandSpillController = {
    canSpill: () => resident,
    residentMemoryBytes: () => (resident ? 1024 : 0),
    needsHydration: () => !resident,
    beginSpill: async () => { resident = false; return true; },
    hydrate,
  };
  return { spill, hydrate, reading: () => read !== null, finishRead: () => read?.finish() };
}

type DiskBackedStep = ReturnType<typeof diskBackedStep>;

const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** Lets every pending read finish, one round at a time, until nothing is loading any more. */
async function finishReads(steps: readonly DiskBackedStep[]): Promise<void> {
  for (let round = 0; round < 50; round += 1) {
    await nextTask();
    const reading = steps.filter((step) => step.reading());
    if (reading.length === 0) return;
    for (const step of reading) step.finishRead();
  }
  throw new Error('History reads never settled.');
}

/** Paints `strokes` steps on one tab, leaves it for another tab (spilling all of them) and comes back. */
async function returnToSpilledTab(strokes: number, undoneBeforeLeaving = 0) {
  vi.resetModules();
  const { useEditorStore } = await import('./editorStore');
  const store = () => useEditorStore.getState();
  store().setDocument(createBlankDocument(4, 4, 'Other photo'));
  const otherTab = store().captureDocumentSession();
  store().setDocument(createBlankDocument(4, 4, 'Photo'));
  const steps = Array.from({ length: strokes }, (_, index) => {
    const step = diskBackedStep();
    store().commitCompletedResourceCommand(`Stroke ${index + 1}`, () => {}, () => {}, undefined, 1024, { spillController: step.spill });
    return step;
  });
  for (let index = 0; index < undoneBeforeLeaving; index += 1) store().undo();
  const photoTab = store().captureDocumentSession();
  // Leaving a tab writes every step of its history to disk (spillHistorySteps).
  for (const step of steps) await step.spill.beginSpill();
  store().restoreDocumentSession(otherTab);
  store().restoreDocumentSession(photoTab);
  return { store, steps };
}

const labels = (commands: readonly { label: string }[]) => commands.map((command) => command.label);

describe('Undo and Redo pressed while a step is still loading after returning to a tab', () => {
  it('applies every Undo press instead of collapsing them into one step', async () => {
    const { store, steps } = await returnToSpilledTab(6);
    store().undo('press');
    store().undo('press');
    store().undo('press');
    await finishReads(steps);
    expect(labels(store().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2', 'Stroke 3']);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6', 'Stroke 5', 'Stroke 4']);
  });

  it('applies every Redo press instead of collapsing them into one step', async () => {
    const { store, steps } = await returnToSpilledTab(6, 3);
    store().redo('press');
    store().redo('press');
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(5);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6']);
  });

  it('runs mixed presses in the order they were made', async () => {
    const { store, steps } = await returnToSpilledTab(6, 1);
    store().undo('press');
    store().undo('press');
    store().redo('press');
    await finishReads(steps);
    expect(labels(store().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2', 'Stroke 3', 'Stroke 4']);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6', 'Stroke 5']);
  });

  it('applies presses that arrive while a later step in the same run is loading', async () => {
    const { store, steps } = await returnToSpilledTab(6);
    store().undo('press');
    store().undo('press');
    // The first read lands and its Undo runs; the second step starts loading.
    steps[5]!.finishRead();
    await nextTask();
    expect(store().history.undoStack).toHaveLength(5);
    store().undo('press');
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(3);
    expect(store().history.redoStack).toHaveLength(3);
  });

  it('says so when a step cannot be read, keeps it, and undoes it once it can be read', async () => {
    const { store, steps } = await returnToSpilledTab(3);
    steps[2]!.hydrate.mockResolvedValueOnce(false);
    store().undo('press');
    await nextTask();
    expect(store().documentByteAdmissionWarning?.message).toMatch(/^Undo could not read a step/u);
    expect(store().history.undoStack).toHaveLength(3);

    store().dismissDocumentByteAdmissionWarning();
    store().undo('press');
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(2);
    expect(store().documentByteAdmissionWarning).toBeNull();
  });

  it('says nothing about a step of a photo the person has left', async () => {
    const { store, steps } = await returnToSpilledTab(3);
    steps[2]!.hydrate.mockResolvedValueOnce(false);
    store().undo('press');
    store().setDocument(createBlankDocument(4, 4, 'Next photo'));
    await nextTask();
    expect(store().documentByteAdmissionWarning).toBeNull();
  });

  it('loads nothing back from disk when the tab comes back', async () => {
    // Ask and the isolation rollback visit tabs without undoing; decoding history there blocked the main thread.
    const { steps } = await returnToSpilledTab(6, 2);
    await nextTask();
    for (const step of steps) expect(step.hydrate).not.toHaveBeenCalled();
  });

  it('loads only the step the first press needs', async () => {
    const { store, steps } = await returnToSpilledTab(6, 2);
    store().undo('press');
    // Undo side: strokes 4, 3, 2, 1. Redo side: strokes 5 and 6. The press needs Stroke 4 alone.
    expect(steps.map((step) => step.hydrate.mock.calls.length)).toEqual([0, 0, 0, 1, 0, 0]);
  });

  it('drops waiting presses when a new edit lands before the step arrives', async () => {
    const { store, steps } = await returnToSpilledTab(6);
    store().undo('press');
    store().undo('press');
    store().setLayerName(store().activeLayerId!, 'Renamed while loading');
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(7);
    expect(store().history.undoStack.at(-1)?.label).not.toMatch(/^Stroke/);
    expect(store().history.redoStack).toHaveLength(0);
  });

  it('lets a History jump replace presses that are still waiting', async () => {
    const { store, steps } = await returnToSpilledTab(6, 2);
    store().undo('press');
    store().undo('press');
    // Stroke 4 (top of Undo) is still reading. The jump needs Stroke 5 and starts loading it.
    store().jumpToHistory(4);
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(5);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6']);
  });

  it('applies presses made while a History jump is still loading, after the jump', async () => {
    const { store, steps } = await returnToSpilledTab(6);
    store().jumpToHistory(2);
    store().undo('press');
    await finishReads(steps);
    expect(labels(store().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2']);
    expect(store().history.redoStack).toHaveLength(4);
  });

  // Spot-repair Undo, the inspector's Undo, a duplicate's toast Undo and the agent checkpoint check the top step and
  // then call undo(). Their step must act now, as it did before presses could wait, not after a press they never saw.
  it('undoes a step that code checked at once, while a Redo press waits on a load', async () => {
    const { store, steps } = await returnToSpilledTab(6, 2);
    store().redo('press');
    steps[4]!.finishRead();
    await nextTask();
    // Stroke 5 is back on top of Undo and in memory; the next Redo press waits on Stroke 6.
    store().redo('press');
    expect(steps[5]!.spill.needsHydration()).toBe(true);
    const checked = store().history.undoStack.at(-1);
    expect(checked?.label).toBe('Stroke 5');
    store().undo();
    expect(store().history.redoStack.at(-1)).toBe(checked);
    await finishReads(steps);
    // The waiting Redo was made against a History that has since changed, so it is dropped.
    expect(labels(store().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2', 'Stroke 3', 'Stroke 4']);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6', 'Stroke 5']);
  });

  it('redoes a step that code checked at once, while an Undo press waits on a load', async () => {
    const { store, steps } = await returnToSpilledTab(6, 2);
    store().redo('press');
    steps[4]!.finishRead();
    await nextTask();
    store().undo('press');
    // Stroke 5 is back on top of Redo and in memory; the next Undo press waits on Stroke 4.
    store().undo('press');
    expect(steps[3]!.spill.needsHydration()).toBe(true);
    const checked = store().history.redoStack.at(-1);
    expect(checked?.label).toBe('Stroke 5');
    store().redo();
    expect(store().history.undoStack.at(-1)).toBe(checked);
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(5);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6']);
  });
});
});

describe('editorStore.cleanHistory', () => {
  const store = () => useEditorStore.getState();
  function open() {
    store().setDocument(createBlankDocument(20, 20));
    return store().activeLayerId!;
  }
  afterEach(() => store().setDocument(null));

  describe('editor saved History state', () => {
    it('clears the mark when Undo reaches the opened state and restores it on Redo', () => {
      const id = open(); store().setLayerName(id, 'Changed');
      expect(store().dirty).toBe(true);
      store().undo(); expect(store().dirty).toBe(false);
      store().redo(); expect(store().dirty).toBe(true);
    });

    it('matches a saved midpoint without mistaking a same-revision branch for it', () => {
      const id = open(); store().setLayerName(id, 'Saved'); store().markDocumentSaved();
      store().setLayerName(id, 'Later'); store().undo(); expect(store().dirty).toBe(false);
      store().undo(); expect(store().dirty).toBe(true);
      store().redo(); expect(store().dirty).toBe(false);
      store().undo(); store().setLayerName(id, 'Divergent'); expect(store().dirty).toBe(true);
    });

    it('does not move the clean endpoint after a requested browser download', () => {
      const id = open(); store().setLayerName(id, 'Downloaded edit');
      store().markDocumentSaved('copy.gimpshop', 'downloaded');
      expect(store().dirty).toBe(true);
      store().undo(); expect(store().dirty).toBe(false);
      store().redo(); expect(store().dirty).toBe(true);
    });

    it('keeps unsaved new documents and front-trimmed states dirty with zero undo entries', () => {
      store().newDocument(20, 20, 'transparent'); const id = store().activeLayerId!;
      store().setLayerName(id, 'Changed'); store().undo(); expect(store().dirty).toBe(true);
      const openedId = open();
      useEditorStore.setState({ history: { ...store().history, maxDepth: 1 } });
      store().setLayerName(openedId, 'First'); store().setLayerName(openedId, 'Second');
      store().undo(); expect(store().history.undoStack).toHaveLength(0); expect(store().dirty).toBe(true);
    });

    it('keeps saved markers independent across retained tab sessions', () => {
      const first = open(); store().setLayerName(first, 'First'); store().markDocumentSaved();
      const saved = store().captureDocumentSession();
      const second = open(); store().setLayerName(second, 'Second');
      const dirty = store().captureDocumentSession();
      store().restoreDocumentSession(saved); store().undo(); expect(store().dirty).toBe(true);
      store().redo(); expect(store().dirty).toBe(false);
      store().restoreDocumentSession(dirty); store().undo(); expect(store().dirty).toBe(false);
    });

    it('preserves dirty state through Clear History and invalidates direct dirty mutations', () => {
      const id = open(); store().markDocumentDirty(); store().setLayerName(id, 'Changed');
      store().undo(); expect(store().dirty).toBe(true);
      store().clearHistory(); store().setLayerName(id, 'Another'); store().undo(); expect(store().dirty).toBe(true);
      store().markDocumentSaved(); store().clearHistory(); store().setLayerName(id, 'Final');
      store().undo(); expect(store().dirty).toBe(false);
    });

    it('does not create History or dirty state for a cancelled effect preview', () => {
      open(); store().addEffectToActiveLayer('gaussian-blur'); store().markDocumentSaved();
      const id = store().activeLayerId!; const node = store().document!.layers[0]!.effects[0]!;
      const draft = store().beginEffectParamChange(id, node.id);
      if (draft.status !== 'started') throw new Error('Expected draft');
      const history = store().history;
      store().previewEffectParam(draft.token, 'stdDevX', 5);
      expect(store().history).toBe(history); expect(store().dirty).toBe(false);
      store().cancelEffectParamChange(draft.token);
      expect(store().dirty).toBe(false); expect(store().history).toBe(history);
    });

    it('tracks stored selection metadata through save, rename, and delete replay', () => {
      const document = createBlankDocument(2, 1);
      store().setDocument(setDocumentSelection(document, createSelectionFromMask(2, 1, new Float32Array([1, 0]))));
      expect(store().saveActiveSelection('Sky')).toBe('saved');
      expect(store().dirty).toBe(true); store().undo(); expect(store().dirty).toBe(false);
      store().redo(); store().markDocumentSaved();
      const id = store().savedSelectionsForDocument()[0]!.id;
      expect(store().renameSavedSelection(id, 'Cloud')).toBe('renamed');
      expect(store().dirty).toBe(true); store().undo(); expect(store().dirty).toBe(false);
      store().redo(); store().markDocumentSaved();
      store().deleteSavedSelection(id); expect(store().dirty).toBe(true);
      store().undo(); expect(store().dirty).toBe(false); store().redo(); expect(store().dirty).toBe(true);
    });

    it('marks an effect commit dirty while keeping its preview out of History', () => {
      open(); store().addEffectToActiveLayer('gaussian-blur'); store().markDocumentSaved();
      const id = store().activeLayerId!; const node = store().document!.layers[0]!.effects[0]!;
      const draft = store().beginEffectParamChange(id, node.id);
      if (draft.status !== 'started') throw new Error('Expected draft');
      store().previewEffectParam(draft.token, 'stdDevX', 5);
      expect(store().dirty).toBe(false);
      store().commitEffectParamChange(draft.token); expect(store().dirty).toBe(true);
      store().undo(); expect(store().dirty).toBe(false); store().redo(); expect(store().dirty).toBe(true);
    });

    it('recognizes a resource-only command endpoint despite its fresh document wrapper', () => {
      open(); store().commitCompletedResourceCommand('Raster edit', () => {}, () => {});
      expect(store().dirty).toBe(true);
      store().undo(); expect(store().dirty).toBe(false);
      store().redo(); expect(store().dirty).toBe(true);
    });
  });
});

describe('documentCleanHistory', () => {
  function fixture(clean = true, maxDepth = 100) {
    const tracker = createDocumentCleanHistory();
    let history = { ...createHistoryState(), maxDepth };
    tracker.initialize(history, clean);
    return {
      tracker,
      history: () => history,
      push(key?: string) {
        const command: Command = { label: 'Edit', do: () => {}, undo: () => {}, coalesceKey: key };
        const next = planPushCommand(history, command).history;
        tracker.push(history, next, command);
        history = next;
      },
      replay(direction: 'undo' | 'redo') {
        const result = direction === 'undo' ? undoCommand(history) : redoCommand(history);
        if (!result.command) throw new Error('Expected a command');
        tracker.replay(history, result.history, result.command, direction);
        history = result.history;
        return tracker.isClean(history);
      },
      replace(next: HistoryState) { history = next; },
    };
  }

  describe('document clean history identity', () => {
    it('clears dirty at the opened state and marks redo dirty again', () => {
      const test = fixture(); test.push();
      expect(test.tracker.isClean(test.history())).toBe(false);
      expect(test.replay('undo')).toBe(true);
      expect(test.replay('redo')).toBe(false);
    });

    it('matches a saved midpoint from either direction and rejects a divergent branch', () => {
      const test = fixture(); test.push(); test.tracker.save(test.history()); test.push();
      expect(test.replay('undo')).toBe(true);
      expect(test.replay('undo')).toBe(false);
      expect(test.replay('redo')).toBe(true);
      test.replay('undo'); test.push();
      expect(test.tracker.isClean(test.history())).toBe(false);
      expect(test.replay('undo')).toBe(false);
    });

    it('retains a reachable saved endpoint after front trimming', () => {
      const test = fixture(true, 2); test.push(); test.tracker.save(test.history()); test.push(); test.push();
      expect(test.replay('undo')).toBe(false);
      expect(test.replay('undo')).toBe(true);
    });

    it('never treats zero entries as proof of a saved state after trimming or for a new document', () => {
      const trimmed = fixture(true, 1); trimmed.push(); trimmed.push();
      expect(trimmed.replay('undo')).toBe(false);
      expect(trimmed.history().undoStack).toHaveLength(0);
      const blank = fixture(false); blank.push();
      expect(blank.replay('undo')).toBe(false);
    });

    it('preserves the pre-gesture boundary when coalescing and loses a saved superseded midpoint', () => {
      const test = fixture(); test.push('drag'); test.tracker.save(test.history()); test.push('drag');
      expect(test.replay('undo')).toBe(false);
      expect(test.replay('redo')).toBe(false);
      const cleanStart = fixture(); cleanStart.push('drag'); cleanStart.push('drag');
      expect(cleanStart.replay('undo')).toBe(true);
    });

    it('does not borrow a saved direct-mutation cursor for a coalesced inverse', () => {
      const test = fixture(); test.push('drag');
      test.tracker.invalidate(test.history()); test.tracker.save(test.history()); test.push('drag');
      expect(test.replay('undo')).toBe(false);
    });

    it('carries a dirty cursor through Clear History without inventing a clean baseline', () => {
      const test = fixture(); test.push();
      const detached = detachHistory(test.history()); test.tracker.carry(test.history(), detached); test.replace(detached);
      expect(test.tracker.isClean(detached)).toBe(false);
      test.push(); expect(test.replay('undo')).toBe(false);
    });

    it('refuses clean replay from an unknown or directly changed cursor', () => {
      const test = fixture(); test.push(); test.tracker.invalidate(test.history());
      expect(test.replay('undo')).toBe(false);
      const other = fixture(); other.push(); other.replace({ ...other.history() });
      expect(other.replay('undo')).toBe(false);
    });
  });
});

describe('annotationHistory', () => {
  describe('annotation history integration', () => {
    beforeEach(() => {
      useEditorStore.getState().setDocument(createBlankDocument(100, 80, 'Annotation history'));
      useEditorStore.setState({ showAnnotations: true });
    });

    it('coalesces uninterrupted text edits and keeps add, edit, move, and delete undoable', () => {
      const id = useEditorStore.getState().addAnnotation(10, 20, '');
      expect(id).not.toBeNull();

      useEditorStore.getState().updateAnnotationText(id!, 'A');
      useEditorStore.getState().updateAnnotationText(id!, 'An');
      useEditorStore.getState().updateAnnotationText(id!, 'Annotate');
      expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
        'Add annotation', 'Edit annotation',
      ]);

      useEditorStore.getState().moveAnnotation(id!, 40, 50);
      useEditorStore.getState().moveAnnotation(id!, 45, 55);
      useEditorStore.getState().deleteAnnotation(id!);
      expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
        'Add annotation', 'Edit annotation', 'Move annotation', 'Delete annotation',
      ]);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.annotations[0]).toMatchObject({ x: 45, y: 55, text: 'Annotate' });
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.annotations[0]).toMatchObject({ x: 10, y: 20, text: 'Annotate' });
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.annotations[0]?.text).toBe('');
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.annotations).toEqual([]);
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document?.annotations).toHaveLength(1);
    });

    it('treats annotation visibility as view state, without changing history or dirty state', () => {
      const before = useEditorStore.getState();
      const undoCount = before.history.undoStack.length;
      const dirty = before.dirty;

      before.toggleAnnotations();
      const after = useEditorStore.getState();

      expect(after.showAnnotations).toBe(false);
      expect(after.history.undoStack).toHaveLength(undoCount);
      expect(after.dirty).toBe(dirty);
    });

    it('keeps the original gesture undo after undoing an intervening edit', () => {
      const id = useEditorStore.getState().addAnnotation(10, 20, 'Initial')!;
      useEditorStore.getState().moveAnnotation(id, 30, 40);
      useEditorStore.getState().moveAnnotation(id, 45, 55);
      useEditorStore.getState().updateAnnotationText(id, 'Changed');
      useEditorStore.getState().undo();
      useEditorStore.getState().moveAnnotation(id, 60, 70);

      expect(useEditorStore.getState().history.redoStack).toEqual([]);
      expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
        'Add annotation', 'Move annotation',
      ]);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.annotations[0]).toMatchObject({ x: 10, y: 20, text: 'Initial' });
    });
  });
});
