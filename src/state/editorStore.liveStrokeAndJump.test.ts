// Two History invariants proven at the store:
//  1. A stroke whose pointer is still down has written pixels no History step owns. Every command and
//     every History move rolls it back first, so nothing captures or replays over half a stroke.
//  2. A History jump moves only when every step on its path is in memory, so the photo never rests
//     on a step between where the person was and where they asked to go.
import { createBlankDocument } from '@/model/Document';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hasLiveRasterGesture, liveRasterGestureSettled, registerLiveRasterGesture, useEditorStore, type LayerResourceBridge } from './editorStore';
import type { CommandSpillController } from './history';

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
