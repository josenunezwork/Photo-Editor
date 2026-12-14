// A gesture (slider drag, colour drag, nudge run) passes the document captured when it began as
// `undoDocument`, with a `coalesceKey`, so the whole run is one History entry. The store settles a
// pending raster commit before every command; that settlement pushes its own History row. A
// pre-gesture `undoDocument` is then older than that row: honouring it would make Undo of the
// gesture silently wipe the settled edit while its row stays. The store must only honour a
// retained undo target while the gesture's own entry tops History.
import { createBlankDocument, updateLayer } from '@/model/Document';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { moveVectorAnchor } from '@/lib/vector/vectorPathEdit';
import { DEFAULT_BLEND_IF, type BlendIf } from '@/model/Layer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { decideGestureUndoTarget, registerPendingRasterCommit, useEditorStore } from './editorStore';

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
