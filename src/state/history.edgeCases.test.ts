import { describe, expect, it, vi } from 'vitest';

import {
  createHistoryBookmark,
  reconcileHistoryBookmarks,
  renameHistoryBookmark,
} from '@/lib/history/historyBookmarks';
import { historySummaryPayload } from '@/lib/history/historySummary';
import {
  clearHistory,
  createHistoryState,
  filterHistoryTimelineEntries,
  historyTimelineEntries,
  planPushCommand,
  pushCommand,
  redoCommand,
  undoCommand,
  type Command,
  type CommandSpillController,
} from './history';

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
  // DEFECT (src/lib/history/historyBookmarks.ts:594-608):
  // Baseline bookmarks guard against Clear History by pinning commands[0]'s token.
  // When a person Undoes back to the Opening state and makes a different edit,
  // the Opening state is still intact at index -1, yet reconcileHistoryBookmarks
  // deletes the Opening state bookmark as "stale".
  it.fails('keeps an Opening state bookmark when the user Undoes the first edit and branches to a new edit', () => {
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

  // DEFECT (src/lib/history/historyBookmarks.ts:594-608):
  // Same root cause when the first edit on a document coalesces: the second tick
  // replaces commands[0] with a new Command object whose token differs, deleting
  // the user's Opening state bookmark on the second slider tick / keystroke.
  it.fails('keeps an Opening state bookmark when the first edit on the document coalesces', () => {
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

  // DEFECT (src/lib/history/historyBookmarks.ts:594-608):
  // Converse failure of the same design: an Opening state bookmark created on an
  // empty timeline starts with baselineFirstCommandToken=null. If edits happen
  // and History is cleared before reconcileHistoryBookmarks runs (e.g. while the
  // History panel is collapsed), both baselineGuard and firstToken are null, so
  // the bookmark survives Clear History and points to the post-clear edited photo.
  it.fails('prunes an Opening state bookmark if edits were made and Clear History ran before reconciliation', () => {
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
});
