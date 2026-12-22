import { describe, expect, it, vi } from 'vitest';

import {
  captureHistoryBookmarkTarget,
  createHistoryBookmark,
  reconcileHistoryBookmarks,
  renameHistoryBookmark,
  resolveHistoryBookmarkTarget,
} from '@/lib/history/historyBookmarks';
import { historySummaryPayload } from '@/lib/history/historySummary';
import {
  clearHistory,
  type Command,
  type CommandSpillController,
  createHistoryState,
  historyTimelineEntries,
  planPushCommand,
  pushCommand,
  redoCommand,
  undoCommand,
} from './history';
import { filterHistoryTimelineEntries } from '@/lib/history/historyPanelView';

function cmd(label: string, extra: Partial<Command> = {}): Command {
  return { label, do: () => undefined, undo: () => undefined, ...extra };
}

function spilledController(bytes: number, initiallySpilled = true): {
  spill: CommandSpillController;
  isSpilled: () => boolean;
} {
  let spilled = initiallySpilled;
  const spill: CommandSpillController = {
    prefetch: false,
    canSpill: () => !spilled,
    residentMemoryBytes: () => (spilled ? 0 : bytes),
    needsHydration: () => spilled,
    beginSpill: async () => {
      spilled = true;
      return true;
    },
    hydrate: async () => {
      spilled = false;
      return true;
    },
  };
  return { spill, isSpilled: () => spilled };
}

describe('history memory ceiling and spilled structural snapshots', () => {
  it('does not evict an already-spilled 0-byte structural snapshot (and earlier edits) under memory pressure', () => {
    const disposeAdjust = vi.fn();
    const disposeCrop = vi.fn();
    const disposeResident = vi.fn();
    const onTrim = vi.fn();
    const { spill: cropSpill } = spilledController(200, true);

    let history = createHistoryState(100, 100);
    history = pushCommand(history, cmd('Exposure', { memoryBytes: 0, dispose: disposeAdjust }), onTrim);
    history = pushCommand(
      history,
      cmd('Crop', {
        memoryBytes: 200,
        structuralSnapshot: true,
        spill: cropSpill,
        dispose: disposeCrop,
      }),
      onTrim,
    );
    history = pushCommand(history, cmd('Unspillable edit 1', { memoryBytes: 80, dispose: disposeResident }), onTrim);
    expect(onTrim).not.toHaveBeenCalled();

    // Exceeds the 100-byte cap: only Unspillable edit 1 holds RAM (80 bytes).
    // Crop holds 0 bytes in RAM, so evicting it and Exposure frees 0 bytes.
    history = pushCommand(history, cmd('Unspillable edit 2', { memoryBytes: 80 }), onTrim);

    expect(disposeResident).toHaveBeenCalledTimes(1);
    expect(disposeCrop).not.toHaveBeenCalled();
    expect(disposeAdjust).not.toHaveBeenCalled();
    expect(history.undoStack.map((entry) => entry.label)).toEqual([
      'Exposure',
      'Crop',
      'Unspillable edit 2',
    ]);
    expect(onTrim).toHaveBeenCalledWith({ evictedForMemory: 1, keptOversizedEntry: false });
  });

  it('never strands a spilled tile diff behind an evicted filter: Undo walks every remaining step', () => {
    // One layer's pixels, modelled as a version number. A tile diff refuses to
    // restore unless the layer still holds its own result, like the renderer's
    // checked tile restore; a whole-layer filter restores its snapshot blindly.
    let layer = 0;
    const tileDiff = (label: string, from: number, to: number, dispose: () => void): Command => cmd(label, {
      spill: spilledController(4096, true).spill,
      do: () => { layer = to; },
      undo: () => {
        if (layer !== to) {
          throw new Error('Raster history restore refused because the drawable no longer matches its expected state.');
        }
        layer = from;
      },
      dispose,
    });
    const filter = (label: string, from: number, to: number, dispose?: () => void): Command => cmd(label, {
      memoryBytes: 80,
      do: () => { layer = to; },
      undo: () => { layer = from; },
      dispose,
    });
    const apply = (history: ReturnType<typeof createHistoryState>, command: Command) => {
      command.do();
      return pushCommand(history, command, onTrim);
    };
    const disposeExposure = vi.fn();
    const disposeBrush = vi.fn();
    const disposeFilter1 = vi.fn();
    const onTrim = vi.fn();

    let history = createHistoryState(100, 100);
    const opening = createHistoryBookmark([], history, 'Start', { id: 'open', now: 1, sessionId: 'sess' }).bookmark!;
    history = apply(history, cmd('Exposure', { memoryBytes: 0, dispose: disposeExposure }));
    history = apply(history, tileDiff('Brush', 0, 1, disposeBrush));
    history = apply(history, filter('Filter 1', 1, 2, disposeFilter1));
    expect(reconcileHistoryBookmarks([opening], history, 'sess').resolved).toHaveLength(1);
    history = apply(history, filter('Filter 2', 2, 3));

    expect(history.undoStack.map((entry) => entry.label)).toEqual(['Exposure', 'Filter 2']);
    expect(disposeFilter1).toHaveBeenCalledTimes(1);
    expect(disposeBrush).toHaveBeenCalledTimes(1);
    expect(disposeExposure).not.toHaveBeenCalled();
    expect(onTrim).toHaveBeenCalledWith({ evictedForMemory: 2, keptOversizedEntry: false });
    // Undo all the way down never hits a step whose pixels were changed under it.
    expect(() => {
      while (history.undoStack.length > 0) {
        const step = undoCommand(history);
        step.command?.undo();
        history = step.history;
      }
    }).not.toThrow();
    expect(layer).toBe(2);
    // The earliest state no longer matches the opened image, so its bookmark goes.
    expect(reconcileHistoryBookmarks([opening], history, 'sess').prunedCount).toBe(1);
  });

  it('retires a tile diff behind a structural step that never restores its layer when a later filter is evicted', () => {
    // A non-destructive Crop saves only a masked adjustment layer, so its Undo
    // leaves the photo's pixels alone and cannot shield the Brush behind it.
    let photo = 0;
    const disposeBrush = vi.fn();
    const disposeFilter1 = vi.fn();
    const { spill: cropSpill } = spilledController(200, true);
    const apply = (history: ReturnType<typeof createHistoryState>, command: Command) => {
      command.do();
      return pushCommand(history, command);
    };

    let history = createHistoryState(100, 100);
    history = apply(history, cmd('Brush', {
      spill: spilledController(4096, true).spill,
      do: () => { photo = 1; },
      undo: () => {
        if (photo !== 1) {
          throw new Error('Raster history restore refused because the drawable no longer matches its expected state.');
        }
        photo = 0;
      },
      dispose: disposeBrush,
    }));
    history = apply(history, cmd('Crop', { memoryBytes: 200, structuralSnapshot: true, spill: cropSpill }));
    history = apply(history, cmd('Filter 1', { memoryBytes: 80, do: () => { photo = 2; }, undo: () => { photo = 1; }, dispose: disposeFilter1 }));
    history = apply(history, cmd('Filter 2', { memoryBytes: 80, do: () => { photo = 3; }, undo: () => { photo = 2; } }));

    expect(history.undoStack.map((entry) => entry.label)).toEqual(['Crop', 'Filter 2']);
    expect(disposeFilter1).toHaveBeenCalledTimes(1);
    expect(disposeBrush).toHaveBeenCalledTimes(1);
    expect(() => {
      while (history.undoStack.length > 0) {
        const step = undoCommand(history);
        step.command?.undo();
        history = step.history;
      }
    }).not.toThrow();
  });

  it('also retires older tile diffs when the evicted step looks selection-only', () => {
    const disposeBrush = vi.fn();
    const disposeSelect1 = vi.fn();
    const shared = new ArrayBuffer(60);
    const second = new ArrayBuffer(60);

    let history = createHistoryState(100, 100);
    history = pushCommand(history, cmd('Brush', { spill: spilledController(4096, true).spill, dispose: disposeBrush }));
    history = pushCommand(history, cmd('Select 1', {
      retainedSelectionBuffers: [{ buffer: shared, byteLength: 60 }],
      dispose: disposeSelect1,
    }));
    history = pushCommand(history, cmd('Select 2', {
      retainedSelectionBuffers: [{ buffer: shared, byteLength: 60 }, { buffer: second, byteLength: 60 }],
    }));

    expect(disposeSelect1).toHaveBeenCalledTimes(1);
    // History cannot tell this from a zero-byte in-place pixel edit, so it
    // takes the safe side: less undo depth, never a refused Undo.
    expect(disposeBrush).toHaveBeenCalledTimes(1);
    expect(history.undoStack.map((entry) => entry.label)).toEqual(['Select 2']);
  });

  it('keeps an already-spilled 0-byte structural snapshot when a single oversized edit exceeds the budget', () => {
    const disposeAdjust = vi.fn();
    const disposeCrop = vi.fn();
    const { spill: cropSpill } = spilledController(200, true);

    let history = createHistoryState(100, 100);
    history = pushCommand(history, cmd('Curves', { memoryBytes: 0, dispose: disposeAdjust }));
    history = pushCommand(
      history,
      cmd('Resize image', {
        memoryBytes: 200,
        structuralSnapshot: true,
        spill: cropSpill,
        dispose: disposeCrop,
      }),
    );

    history = pushCommand(history, cmd('Huge single edit', { memoryBytes: 500 }));

    expect(disposeCrop).not.toHaveBeenCalled();
    expect(disposeAdjust).not.toHaveBeenCalled();
    expect(history.undoStack.map((entry) => entry.label)).toEqual([
      'Curves',
      'Resize image',
      'Huge single edit',
    ]);
  });

  it('spills a spillable structural snapshot instead of evicting it behind an oversized edit', () => {
    const disposeAdjust = vi.fn();
    const disposeCrop = vi.fn();
    const { spill: cropSpill } = spilledController(200, false);

    let history = createHistoryState(100, 300);
    history = pushCommand(history, cmd('Exposure', { memoryBytes: 0, dispose: disposeAdjust }));
    history = pushCommand(
      history,
      cmd('Crop', {
        memoryBytes: 200,
        structuralSnapshot: true,
        spill: cropSpill,
        dispose: disposeCrop,
      }),
    );

    const plan = planPushCommand(history, cmd('Huge single edit', { memoryBytes: 500 }));

    expect(disposeCrop).not.toHaveBeenCalled();
    expect(disposeAdjust).not.toHaveBeenCalled();
    expect(plan.retiredCommands).toEqual([]);
    expect(plan.spilledCommands.map((entry) => entry.label)).toEqual(['Crop']);
    expect(plan.history.undoStack.map((entry) => entry.label)).toEqual([
      'Exposure',
      'Crop',
      'Huge single edit',
    ]);
  });

  it('handles zero maxDepth and zero maxMemoryBytes boundaries without leaving invalid state', () => {
    const disposeFirst = vi.fn();
    const zeroDepth = pushCommand(createHistoryState(0, 1024), cmd('Dropped', { dispose: disposeFirst }));
    expect(zeroDepth.undoStack).toEqual([]);
    expect(zeroDepth.redoStack).toEqual([]);
    expect(zeroDepth.estimatedMemoryBytes).toBe(0);
    expect(disposeFirst).toHaveBeenCalledTimes(1);

    const disposeOld = vi.fn();
    const onTrim = vi.fn();
    let zeroMem = createHistoryState(10, 0);
    zeroMem = pushCommand(zeroMem, cmd('First', { memoryBytes: 10, dispose: disposeOld }), onTrim);
    expect(zeroMem.undoStack.map((entry) => entry.label)).toEqual(['First']);
    expect(onTrim).toHaveBeenLastCalledWith({ evictedForMemory: 0, keptOversizedEntry: true });

    zeroMem = pushCommand(zeroMem, cmd('Second', { memoryBytes: 10 }), onTrim);
    expect(disposeOld).toHaveBeenCalledTimes(1);
    expect(zeroMem.undoStack.map((entry) => entry.label)).toEqual(['Second']);
    expect(onTrim).toHaveBeenLastCalledWith({ evictedForMemory: 1, keptOversizedEntry: true });
  });

  it('retires both the superseded coalesced command and the discarded redo branch in one push', () => {
    const disposeStep1 = vi.fn();
    const disposeRedo1 = vi.fn();
    const disposeRedo2 = vi.fn();

    let history = createHistoryState(10, 1024);
    history = pushCommand(history, cmd('Edit note', { coalesceKey: 'note:1', memoryBytes: 40, dispose: disposeStep1 }));
    history = pushCommand(history, cmd('Add layer', { memoryBytes: 50, dispose: disposeRedo1 }));
    history = pushCommand(history, cmd('Blur', { memoryBytes: 60, dispose: disposeRedo2 }));
    history = undoCommand(history).history;
    history = undoCommand(history).history;
    expect(history.undoStack).toHaveLength(1);
    expect(history.redoStack).toHaveLength(2);
    expect(history.estimatedMemoryBytes).toBe(150);

    const plan = planPushCommand(
      history,
      cmd('Edit note', { coalesceKey: 'note:1', memoryBytes: 45 }),
    );
    expect(plan.history.undoStack).toHaveLength(1);
    expect(plan.history.redoStack).toHaveLength(0);
    expect(plan.history.estimatedMemoryBytes).toBe(45);
    expect(plan.retiredCommands).toHaveLength(3);

    history = pushCommand(history, cmd('Edit note', { coalesceKey: 'note:1', memoryBytes: 45 }));
    expect(disposeStep1).toHaveBeenCalledTimes(1);
    expect(disposeRedo1).toHaveBeenCalledTimes(1);
    expect(disposeRedo2).toHaveBeenCalledTimes(1);
    expect(history.redoStack).toHaveLength(0);
    expect(history.estimatedMemoryBytes).toBe(45);
  });

  it('treats undo and redo on an empty timeline as pure no-ops', () => {
    const empty = createHistoryState();
    expect(undoCommand(empty)).toEqual({ history: empty, command: null });
    expect(redoCommand(empty)).toMatchObject({
      history: empty,
      command: null,
      retiredCommands: [],
      spilledCommands: [],
      trimSignal: null,
    });
  });

  it('handles odd characters (emoji, RTL, control chars, quotes) in command labels and bookmark names', () => {
    const weirdLabel = 'Rename “Photo 🎨 \u202Ertl”\n\t\u0000 [1/2]';
    let history = createHistoryState();
    history = pushCommand(history, cmd(weirdLabel));

    const entries = historyTimelineEntries(history);
    expect(entries).toHaveLength(2);
    expect(entries[1]?.label).toBe(weirdLabel);
    expect(filterHistoryTimelineEntries(entries, '🎨')).toHaveLength(1);
    expect(filterHistoryTimelineEntries(entries, '[1/2]')).toHaveLength(1);

    const summary = historySummaryPayload(history, { documentName: '  Shop\nItem 🎨  ' });
    expect(summary.commandCount).toBe(1);
    expect(summary.text).toContain('🎨');

    const created = createHistoryBookmark([], history, '  Before\n\t\u0000 “🎨”  ', {
      id: 'odd-1',
      now: 1,
      sessionId: 'sess',
    });
    expect(created.bookmark?.name).toBe('Before “🎨”');
    const renamed = renameHistoryBookmark([created.bookmark!], 'odd-1', '\u0007\n\t');
    expect(renamed[0]?.name).toBe('Before “🎨”');
  });
});

describe('history baseline bookmarks across branching, coalescing, and clear', () => {
  it('keeps an Opening state bookmark when the user Undoes the first edit and branches to a new edit', () => {
    const first = cmd('First edit');
    const second = cmd('Alternative edit');
    let history = pushCommand(createHistoryState(), first);
    history = undoCommand(history).history; // cursor is at Opening state (-1)

    const created = createHistoryBookmark([], history, 'Original', {
      id: 'orig-1',
      now: 1,
      sessionId: 'sess',
    });
    expect(created.bookmark).not.toBeNull();

    // Branch from Opening state: Opening state (-1) has NOT been cleared or front-trimmed.
    const branched = pushCommand(history, second);
    const reconciled = reconcileHistoryBookmarks([created.bookmark!], branched, 'sess');

    expect(reconciled.prunedCount).toBe(0);
    expect(reconciled.resolved).toHaveLength(1);
    expect(reconciled.resolved[0]?.entryIndex).toBe(-1);
  });

  it('keeps an Opening state bookmark when the first edit on the document coalesces', () => {
    let history = createHistoryState();
    const created = createHistoryBookmark([], history, 'Original', {
      id: 'orig-2',
      now: 1,
      sessionId: 'sess',
    });
    expect(created.bookmark).not.toBeNull();

    history = pushCommand(history, cmd('Edit annotation', { coalesceKey: 'ann:1' }));
    const bound = reconcileHistoryBookmarks([created.bookmark!], history, 'sess');
    expect(bound.resolved).toHaveLength(1);

    // Second keystroke coalesces with the first command; Opening state (-1) is still untouched.
    history = pushCommand(history, cmd('Edit annotation', { coalesceKey: 'ann:1' }));
    const afterCoalesce = reconcileHistoryBookmarks(bound.bookmarks, history, 'sess');

    expect(afterCoalesce.prunedCount).toBe(0);
    expect(afterCoalesce.resolved).toHaveLength(1);
    expect(afterCoalesce.resolved[0]?.entryIndex).toBe(-1);
  });

  it('prunes an Opening state bookmark if edits were made and Clear History ran before reconciliation', () => {
    let history = createHistoryState();
    const created = createHistoryBookmark([], history, 'Original', {
      id: 'orig-3',
      now: 1,
      sessionId: 'sess',
    });
    expect(created.bookmark).not.toBeNull();

    // Edits and Clear History occur while the panel is closed (no intermediate reconcile).
    history = pushCommand(history, cmd('Destructive paint'));
    history = clearHistory(history);

    const afterClear = reconcileHistoryBookmarks([created.bookmark!], history, 'sess');
    expect(afterClear.prunedCount).toBe(1);
    expect(afterClear.resolved).toHaveLength(0);
  });

  it('prunes an Opening state bookmark when index 0 is front-trimmed by depth or memory eviction', () => {
    let depthHistory = createHistoryState(2, 1024);
    const depthBookmark = createHistoryBookmark([], depthHistory, 'Start', {
      id: 'trim-depth',
      now: 1,
      sessionId: 'sess',
    }).bookmark!;
    depthHistory = pushCommand(depthHistory, cmd('Step 1'));
    depthHistory = pushCommand(depthHistory, cmd('Step 2'));
    expect(reconcileHistoryBookmarks([depthBookmark], depthHistory, 'sess').resolved).toHaveLength(1);

    depthHistory = pushCommand(depthHistory, cmd('Step 3'));
    expect(reconcileHistoryBookmarks([depthBookmark], depthHistory, 'sess').prunedCount).toBe(1);

    let memHistory = createHistoryState(10, 100);
    const memBookmark = createHistoryBookmark([], memHistory, 'Start', {
      id: 'trim-mem',
      now: 1,
      sessionId: 'sess',
    }).bookmark!;
    memHistory = pushCommand(memHistory, cmd('Big 1', { memoryBytes: 80 }));
    expect(reconcileHistoryBookmarks([memBookmark], memHistory, 'sess').resolved).toHaveLength(1);
    memHistory = pushCommand(memHistory, cmd('Big 2', { memoryBytes: 80 }));
    expect(reconcileHistoryBookmarks([memBookmark], memHistory, 'sess').prunedCount).toBe(1);
  });

  it('tracks baseline creation targets across branching, coalescing, and Clear History', () => {
    let history = createHistoryState();
    const target = captureHistoryBookmarkTarget(history, -1);
    expect(target).not.toBeNull();

    history = pushCommand(history, cmd('Stroke', { coalesceKey: 'k' }));
    expect(resolveHistoryBookmarkTarget(target!, history)).toBe(-1);

    history = pushCommand(history, cmd('Stroke', { coalesceKey: 'k' }));
    expect(resolveHistoryBookmarkTarget(target!, history)).toBe(-1);

    history = undoCommand(history).history;
    history = pushCommand(history, cmd('Branch'));
    expect(resolveHistoryBookmarkTarget(target!, history)).toBe(-1);

    history = clearHistory(history);
    expect(resolveHistoryBookmarkTarget(target!, history)).toBeNull();
  });
});

describe('history review follow-ups', () => {
  it('still drops a spilled structural snapshot with the older step whose memory that frees, instead of a newer one', () => {
    const disposeResize = vi.fn();
    const { spill: cropSpill } = spilledController(200, true);
    let history = createHistoryState(100, 320);
    history = pushCommand(history, cmd('Exposure', { memoryBytes: 10 }));
    history = pushCommand(history, cmd('Crop', { structuralSnapshot: true, spill: cropSpill }));
    history = pushCommand(history, cmd('Resize', { memoryBytes: 200, structuralSnapshot: true, dispose: disposeResize }));

    const plan = planPushCommand(history, cmd('Brush', { memoryBytes: 120 }));

    expect(plan.retiredCommands.map((entry) => entry.label)).toEqual(['Exposure', 'Crop']);
    expect(plan.history.undoStack.map((entry) => entry.label)).toEqual(['Resize', 'Brush']);
    expect(disposeResize).not.toHaveBeenCalled();
  });

  it('keeps an Opening state bookmark across a store-side copy of the timeline that keeps its oldest step', () => {
    let history = pushCommand(createHistoryState(), cmd('Edit'));
    history = undoCommand(history).history;
    const bookmark = createHistoryBookmark([], history, 'Start', { id: 'copy', now: 1, sessionId: 'sess' }).bookmark!;
    history = redoCommand(history).history;
    history = pushCommand(history, cmd('Add text'));
    const undone = undoCommand(history).history;
    // editorStore.cancelTextLayerCreation drops the undone step with a plain spread copy.
    const copied = { ...undone, redoStack: undone.redoStack.slice(0, -1) };

    const reconciled = reconcileHistoryBookmarks([bookmark], copied, 'sess');
    expect(reconciled.prunedCount).toBe(0);
    expect(reconciled.resolved[0]?.entryIndex).toBe(-1);
  });
});
