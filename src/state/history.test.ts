import { describe, expect, it, vi, afterEach } from 'vitest';
import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import {
  clearHistory,
  type Command,
  createHistoryState,
  detachHistory,
  disposeHistoryCommands,
  estimateRetainedMemory,
  historyEntryPhase,
  type HistoryIcon,
  historyIconForCommand,
  historyTimelineEntries,
  historyTimelineStats,
  planPushCommand,
  pushCommand,
  redoCommand,
  registerCommandBottomEvictionResources,
  resolveDeviceHistoryMemoryBudgetBytes,
  retainedUndoStackAfterSinglePush,
  stampHistoryCommands,
  undoCommand,
  type CommandSpillController,
} from './history';
import {
  filterHistoryTimelineEntries,
  historyEntryActionLabel,
  historyKindFilterCount,
  historyPanelActionMeta,
  historyPanelEmptyState,
  historyPanelSearchMeta,
  historyStepTimeLabel,
} from '@/lib/history/historyPanelView';
import {
  captureHistoryBookmarkTarget,
  createHistoryBookmark,
  reconcileHistoryBookmarks,
  renameHistoryBookmark,
  resolveHistoryBookmarkTarget,
} from '@/lib/history/historyBookmarks';
import { historySummaryPayload } from '@/lib/history/historySummary';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from './editorStore';
import type { LayerResourceBridge } from './layerResourceBridge';

function cmd(label: string, dispose?: () => void, extra: Partial<Command> = {}): Command {
  return { label, do: () => {}, undo: () => {}, dispose, ...extra };
}

describe('pushCommand / undo / redo', () => {
  it('pushes onto the undo stack and clears redo', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('a'));
    h = pushCommand(h, cmd('b'));
    expect(h.undoStack.map((c) => c.label)).toEqual(['a', 'b']);
    expect(h.redoStack).toHaveLength(0);
  });

  it('moves commands between stacks on undo/redo without disposing them', () => {
    const disposeA = vi.fn();
    let h = createHistoryState();
    h = pushCommand(h, cmd('a', disposeA));
    const undone = undoCommand(h);
    h = undone.history;
    expect(undone.command?.label).toBe('a');
    expect(h.undoStack).toHaveLength(0);
    expect(h.redoStack).toHaveLength(1);
    // ordinary undo must NOT dispose — the snapshot is still needed for redo
    expect(disposeA).not.toHaveBeenCalled();

    const redone = redoCommand(h);
    h = redone.history;
    expect(redone.command?.label).toBe('a');
    expect(disposeA).not.toHaveBeenCalled();
  });

  it('keeps retained memory accounting for commands moved into redo', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('paint', undefined, { memoryBytes: 2048 }));
    expect(h.estimatedMemoryBytes).toBe(2048);

    h = undoCommand(h).history;
    expect(h.undoStack).toHaveLength(0);
    expect(h.redoStack).toHaveLength(1);
    expect(h.estimatedMemoryBytes).toBe(2048);

    h = redoCommand(h).history;
    expect(h.undoStack).toHaveLength(1);
    expect(h.redoStack).toHaveLength(0);
    expect(h.estimatedMemoryBytes).toBe(2048);
  });

  it('accounts retained selection backing allocations once across Undo and Redo', () => {
    const buffer = new ArrayBuffer(128);
    const first = cmd('Select', undefined, { retainedSelectionBuffers: [{ buffer, byteLength: 128 }] });
    const second = cmd('Clear', undefined, { retainedSelectionBuffers: [{ buffer, byteLength: 64 }] });
    const other = cmd('Other', undefined, { retainedSelectionBuffers: [{ buffer: new ArrayBuffer(32), byteLength: 32 }] });
    let history = pushCommand(createHistoryState(), first);
    history = pushCommand(history, second);
    history = pushCommand(history, other);

    expect(history.estimatedMemoryBytes).toBe(160);
    history = undoCommand(history).history;
    expect(history.estimatedMemoryBytes).toBe(160);
    expect(estimateRetainedMemory(history.undoStack, history.redoStack)).toBe(160);
  });

  it('saturates invalid or overflowing scalar costs so they cannot lower retained memory', () => {
    for (const memoryBytes of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(estimateRetainedMemory([cmd('invalid', undefined, { memoryBytes })], [])).toBe(Number.MAX_SAFE_INTEGER);
    }
    expect(estimateRetainedMemory([
      cmd('first', undefined, { memoryBytes: Number.MAX_SAFE_INTEGER }),
      cmd('second', undefined, { memoryBytes: 1 }),
    ], [])).toBe(Number.MAX_SAFE_INTEGER);
    expect(estimateRetainedMemory(
      [cmd('undo', undefined, { memoryBytes: Number.MAX_SAFE_INTEGER })],
      [cmd('redo', undefined, { memoryBytes: 1 })],
    )).toBe(Number.MAX_SAFE_INTEGER);
    expect(estimateRetainedMemory(
      [cmd('undo', undefined, { memoryBytes: Number.MAX_SAFE_INTEGER })],
      [cmd('redo', undefined, { memoryBytes: Number.MAX_SAFE_INTEGER })],
    )).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('reconciles retained selection buffers through divergent redo, coalescing, and trim', () => {
    const firstBuffer = new ArrayBuffer(64);
    const clear = cmd('Clear', undefined, { retainedSelectionBuffers: [{ buffer: firstBuffer, byteLength: 64 }] });
    let history = pushCommand(createHistoryState(12, 160), clear);
    history = undoCommand(history).history;

    const replacementBuffer = new ArrayBuffer(64);
    history = pushCommand(history, cmd('Replace', undefined, { retainedSelectionBuffers: [{ buffer: replacementBuffer, byteLength: 64 }] }));
    expect(history.redoStack).toHaveLength(0);
    expect(history.estimatedMemoryBytes).toBe(64);

    const coalescedBuffer = new ArrayBuffer(64);
    history = pushCommand(history, cmd('Replace', undefined, { coalesceKey: 'replace', retainedSelectionBuffers: [{ buffer: coalescedBuffer, byteLength: 64 }] }));
    history = pushCommand(history, cmd('Replace', undefined, { coalesceKey: 'replace', retainedSelectionBuffers: [{ buffer: replacementBuffer, byteLength: 64 }] }));
    expect(history.estimatedMemoryBytes).toBe(64);

    history = pushCommand({ ...history, maxMemoryBytes: 96 }, cmd('Trim', undefined, { retainedSelectionBuffers: [{ buffer: new ArrayBuffer(64), byteLength: 64 }] }));
    expect(history.undoStack).toHaveLength(1);
    expect(history.estimatedMemoryBytes).toBe(64);
  });
});

describe('history timeline filtering', () => {
  it('renders retained generic parameter labels without rewriting them', () => {
    const legacy = cmd('Change effect parameter');
    const history = pushCommand(createHistoryState(), legacy);
    expect(historyTimelineEntries(history).at(-1)?.label).toBe(legacy.label);
    expect(historyTimelineEntries(undoCommand(history).history).at(-1)?.label).toBe(legacy.label);
    expect(historyIconForCommand(legacy)).toBe('adjustment');
  });

  it('includes the opened-document baseline and preserves command indices', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('Add layer'));
    h = pushCommand(h, cmd('Paint stroke'));

    expect(historyTimelineEntries(h).map((entry) => ({ index: entry.index, label: entry.label }))).toEqual([
      { index: -1, label: HISTORY_BASELINE_LABEL },
      { index: 0, label: 'Add layer' },
      { index: 1, label: 'Paint stroke' },
    ]);
  });

  it('filters labels case-insensitively without renumbering entries', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('Add layer'));
    h = pushCommand(h, cmd('Paint stroke'));
    h = pushCommand(h, cmd('Delete layer'));

    const filtered = filterHistoryTimelineEntries(historyTimelineEntries(h), 'LAYER');

    expect(filtered.map((entry) => ({ index: entry.index, label: entry.label }))).toEqual([
      { index: 0, label: 'Add layer' },
      { index: 2, label: 'Delete layer' },
    ]);
  });

  it('filters by semantic command family terms as well as labels', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('Snap layer to canvas top left'));
    h = pushCommand(h, cmd('Apply Gradient Map'));
    h = pushCommand(h, cmd('Add mask from selection'));
    h = pushCommand(h, cmd('Save Project'));

    const entries = historyTimelineEntries(h);

    expect(filterHistoryTimelineEntries(entries, 'transform').map((entry) => entry.label)).toEqual([
      'Snap layer to canvas top left',
    ]);
    expect(filterHistoryTimelineEntries(entries, 'geometry').map((entry) => entry.label)).toEqual([
      'Snap layer to canvas top left',
    ]);
    expect(filterHistoryTimelineEntries(entries, 'adjustment').map((entry) => entry.label)).toEqual(['Apply Gradient Map']);
    expect(filterHistoryTimelineEntries(entries, 'file').map((entry) => entry.label)).toEqual([
      HISTORY_BASELINE_LABEL,
      'Save Project',
    ]);
  });

  it('combines semantic search with strict command kind filters and counts', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('Snap layer to canvas top left'));
    h = pushCommand(h, cmd('Add layer'));
    h = pushCommand(h, cmd('Apply Gradient Map'));
    h = pushCommand(h, cmd('Add mask from selection'));
    h = pushCommand(h, cmd('Save Project'));
    const entries = historyTimelineEntries(h);

    expect(filterHistoryTimelineEntries(entries, '', 'transform').map((entry) => entry.label)).toEqual([
      'Snap layer to canvas top left',
    ]);
    expect(filterHistoryTimelineEntries(entries, 'canvas', 'transform').map((entry) => entry.label)).toEqual([
      'Snap layer to canvas top left',
    ]);
    expect(filterHistoryTimelineEntries(entries, 'project', 'transform')).toEqual([]);
    expect(filterHistoryTimelineEntries(entries, '', 'file').map((entry) => entry.label)).toEqual([
      HISTORY_BASELINE_LABEL,
      'Save Project',
    ]);
    expect(historyKindFilterCount(entries, 'transform')).toBe(1);
    expect(historyKindFilterCount(entries, 'file')).toBe(2);
    expect(historyKindFilterCount(entries, 'adjustment')).toBe(1);
  });

  it('returns every entry for a blank query', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('Add layer'));

    const entries = historyTimelineEntries(h);

    expect(filterHistoryTimelineEntries(entries, '  ')).toEqual(entries);
  });
});

describe('history panel empty state', () => {
  it('explains the document requirement before a timeline exists', () => {
    expect(historyPanelEmptyState({ filtering: false, hasDocument: false })).toEqual({
      body: 'Your edits appear here so you can go back.',
      kind: 'no-document',
      title: 'No photo open',
    });
  });

  it('offers search recovery when filtering hides every history row', () => {
    expect(historyPanelEmptyState({ filtering: true, hasDocument: true, query: '  paint  ' })).toEqual({
      body: 'No steps match “paint”. Clear Search to return to the full timeline.',
      kind: 'clear-search',
      title: 'No matching steps',
    });
  });

  it('keeps a safe fallback when filtering is active without query text', () => {
    expect(historyPanelEmptyState({ filtering: true, hasDocument: true })).toEqual({
      body: 'Clear the history filters to return to the full timeline.',
      kind: 'clear-search',
      title: 'No matching steps',
    });
  });

  it('does not invent an empty state for a normal document timeline', () => {
    expect(historyPanelEmptyState({ filtering: false, hasDocument: true })).toBeNull();
  });
});

describe('history panel search metadata', () => {
  it('explains the document requirement before history can be searched', () => {
    expect(historyPanelSearchMeta(false, 0)).toEqual({
      ariaLabel: 'Open or create a document to search history',
      tooltip: 'Open or create a document to search history',
    });
  });

  it('explains that edits create searchable history', () => {
    expect(historyPanelSearchMeta(true, 1)).toEqual({
      ariaLabel: 'Make an edit to build searchable history',
      tooltip: 'Make an edit to build searchable history',
    });
  });

  it('describes enabled history search', () => {
    expect(historyPanelSearchMeta(true, 2)).toEqual({
      ariaLabel: 'Search history',
      tooltip: 'Search undo and redo steps by label or kind',
    });
  });
});

describe('history panel action metadata', () => {
  it('explains document requirements before history actions can run', () => {
    const h = createHistoryState();

    expect(historyPanelActionMeta('undo', h, false)).toEqual({
      ariaLabel: 'Open or create a document to undo edits',
      label: 'Undo',
      tooltip: 'Open or create a document to undo edits',
    });
    expect(historyPanelActionMeta('redo', h, false)).toEqual({
      ariaLabel: 'Open or create a document to redo edits',
      label: 'Redo',
      tooltip: 'Open or create a document to redo edits',
    });
    expect(historyPanelActionMeta('clear', h, false)).toEqual({
      ariaLabel: 'Open or create a document to clear history',
      label: 'Clear',
      tooltip: 'Open or create a document to clear history',
    });
  });

  it('describes empty document history actions without pretending they can run', () => {
    const h = createHistoryState();

    expect(historyPanelActionMeta('undo', h, true)).toEqual({
      ariaLabel: 'No edits to undo',
      label: 'Undo',
      tooltip: 'No edits to undo',
    });
    expect(historyPanelActionMeta('redo', h, true)).toEqual({
      ariaLabel: 'No edits to redo',
      label: 'Redo',
      tooltip: 'No edits to redo',
    });
    expect(historyPanelActionMeta('clear', h, true)).toEqual({
      ariaLabel: 'No history to clear',
      label: 'Clear',
      tooltip: 'No history to clear',
    });
  });

  it('names the next undo and redo command targets', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('Add layer'));
    h = pushCommand(h, cmd('Paint stroke'));
    h = undoCommand(h).history;

    expect(historyPanelActionMeta('undo', h, true)).toEqual({
      ariaLabel: 'Undo Add layer',
      label: 'Undo',
      tooltip: 'Undo Add layer',
    });
    expect(historyPanelActionMeta('redo', h, true)).toEqual({
      ariaLabel: 'Redo Paint stroke',
      label: 'Redo',
      tooltip: 'Redo Paint stroke',
    });
  });

  it('summarizes the full undo and redo history when clearing', () => {
    let h = createHistoryState();
    h = pushCommand(h, cmd('Add layer'));
    h = pushCommand(h, cmd('Paint stroke'));
    h = undoCommand(h).history;

    expect(historyPanelActionMeta('clear', h, true)).toEqual({
      ariaLabel: 'Clear 2 steps from history',
      label: 'Clear',
      tooltip: 'Clear history (1 undo, 1 redo)',
    });
  });
});

describe('history timeline phase helpers', () => {
  it('classifies rows relative to the active history index', () => {
    expect(historyEntryPhase(-1, 1)).toBe('past');
    expect(historyEntryPhase(1, 1)).toBe('current');
    expect(historyEntryPhase(2, 1)).toBe('future');
  });

  it('describes the jump action for each row phase', () => {
    expect(historyEntryActionLabel(0, 2)).toBe('Undo to this step');
    expect(historyEntryActionLabel(2, 2)).toBe('Current step');
    expect(historyEntryActionLabel(3, 2)).toBe('Redo to this step');
  });
});

describe('history command icons', () => {
  it('uses the opened-document file icon and honors explicit command icons', () => {
    expect(historyIconForCommand(null)).toBe('file');
    expect(historyIconForCommand(cmd('Paint stroke', undefined, { icon: 'file' }))).toBe('file');
  });

  it('classifies common editor commands by semantic family', () => {
    const cases: Array<[string, HistoryIcon]> = [
      ['Paint stroke', 'brush'],
      ['Bucket fill', 'fill'],
      ['Apply Gradient Map', 'adjustment'],
      ['Delete layer mask', 'mask'],
      ['Add mask from selection', 'mask'],
      ['Select all', 'selection'],
      ['Feather selection', 'selection'],
      ['Crop to Selection', 'transform'],
      ['Canvas size', 'transform'],
      ['Align layer left', 'transform'],
      ['Center layer in canvas', 'transform'],
      ['Fit layer to canvas', 'transform'],
      ['Fill layer to selection', 'transform'],
      ['Crop layer to selection', 'transform'],
      ['Nudge layer', 'transform'],
      ['Snap layer to canvas top left', 'transform'],
      ['Save Project', 'file'],
      ['Paste / Place Image', 'file'],
      ['Change layer opacity', 'layer'],
      ['Change blend mode', 'layer'],
      ['Group layer', 'layer'],
      ['Change effect opacity', 'adjustment'],
      ['Reorder layer styles', 'adjustment'],
      ['Hide layer styles', 'adjustment'],
      ['Apply Neon Glow', 'adjustment'],
      // Tool entries that used to be misfiled by an earlier family's term.
      ['Blur stroke', 'brush'],
      ['Sharpen stroke', 'brush'],
      ['Move selection', 'selection'],
      ['Transform selection', 'selection'],
      ['Reselect', 'selection'],
      ['Invert selection', 'selection'],
      ['Magic wand select', 'selection'],
      ['Red-eye removal', 'brush'],
      ['Cut pixels', 'brush'],
      ['Nudge anchor', 'transform'],
      ['Format selected text', 'layer'],
      ['Add Oil Paint', 'adjustment'],
      ['Hide Unsharp Mask', 'adjustment'],
      ['Selective Color: Reds', 'adjustment'],
      ['Delete selected pixels', 'brush'],
      // Guards: these keep their family.
      ['Gaussian blur', 'adjustment'],
      ['Apply Sharpen', 'adjustment'],
      ['Add stroke effect', 'adjustment'],
      ['Change stroke style', 'adjustment'],
      ['Move layer', 'transform'],
      ['Move selection mask', 'mask'],
    ];

    expect(cases.map(([label]) => [label, historyIconForCommand(cmd(label))])).toEqual(cases);
  });
});

describe('history timeline stats', () => {
  it('summarizes undo, redo, and retained snapshot memory', () => {
    let h = createHistoryState(12, 4096);
    h = pushCommand(h, cmd('paint', undefined, { memoryBytes: 1024 }));
    h = pushCommand(h, cmd('erase', undefined, { memoryBytes: 512 }));
    h = undoCommand(h).history;

    expect(historyTimelineStats(h)).toEqual({
      undoCount: 1,
      redoCount: 1,
      totalCommandCount: 2,
      retainedMemoryBytes: 1536,
      maxDepth: 12,
      maxMemoryBytes: 4096,
    });
  });
});

describe('dispose fires only on permanent drop', () => {
  it('plans divergent redo disposal without touching resources before the new timeline is published', () => {
    const dispose = vi.fn(() => { throw new Error('freed then failed'); });
    let history = createHistoryState();
    history = pushCommand(history, cmd('a'));
    history = pushCommand(history, cmd('b', dispose));
    history = undoCommand(history).history;

    const next = cmd('c');
    const plan = planPushCommand(history, next);

    expect(dispose).not.toHaveBeenCalled();
    expect(plan.history.undoStack).toEqual([history.undoStack[0], next]);
    expect(plan.history.redoStack).toEqual([]);
    expect(plan.retiredCommands).toEqual([history.redoStack[0]]);
    // This is the post-publication cleanup phase used by the store.
    expect(() => disposeHistoryCommands(plan.retiredCommands)).toThrow('Could not dispose every history resource.');
    expect(plan.history.undoStack).toEqual([history.undoStack[0], next]);
    expect(plan.history.redoStack).toEqual([]);
  });

  it('plans depth, memory, and coalesced disposals without leaving retired commands reachable', () => {
    const disposeDepth = vi.fn();
    const disposeMemory = vi.fn();
    const disposeCoalesced = vi.fn();
    const depth = cmd('depth', disposeDepth);
    const memory = cmd('memory', disposeMemory, { memoryBytes: 80 });
    const coalesced = cmd('stroke', disposeCoalesced, { coalesceKey: 'stroke' });

    const depthPlan = planPushCommand(
      { ...createHistoryState(1), undoStack: [depth], estimatedMemoryBytes: 0 },
      cmd('new'),
    );
    expect(depthPlan.history.undoStack.map((command) => command.label)).toEqual(['new']);
    expect(depthPlan.retiredCommands).toEqual([depth]);
    expect(disposeDepth).not.toHaveBeenCalled();

    const memoryPlan = planPushCommand(
      { ...createHistoryState(120, 100), undoStack: [memory], estimatedMemoryBytes: 80 },
      cmd('new', undefined, { memoryBytes: 80 }),
    );
    expect(memoryPlan.history.undoStack.map((command) => command.label)).toEqual(['new']);
    expect(memoryPlan.retiredCommands).toEqual([memory]);
    expect(disposeMemory).not.toHaveBeenCalled();

    const coalescePlan = planPushCommand(
      { ...createHistoryState(), undoStack: [coalesced] },
      cmd('stroke', undefined, { coalesceKey: 'stroke' }),
    );
    expect(coalescePlan.history.undoStack).toHaveLength(1);
    expect(coalescePlan.retiredCommands).toEqual([coalesced]);
    for (const retired of coalescePlan.retiredCommands) {
      expect(coalescePlan.history.undoStack).not.toContain(retired);
      expect(coalescePlan.history.redoStack).not.toContain(retired);
    }
    expect(disposeCoalesced).not.toHaveBeenCalled();

    disposeHistoryCommands(depthPlan.retiredCommands);
    disposeHistoryCommands(memoryPlan.retiredCommands);
    disposeHistoryCommands(coalescePlan.retiredCommands);
    expect(disposeDepth).toHaveBeenCalledOnce();
    expect(disposeMemory).toHaveBeenCalledOnce();
    expect(disposeCoalesced).toHaveBeenCalledOnce();
  });

  it('returns the commands redo trims off the far end instead of dropping them', () => {
    // Redo re-pushes onto the undo stack, which can push the oldest entry past
    // the depth bound. Those commands used to be discarded with their disposers
    // never running — the documented dispose contract, unmet.
    const disposeOldest = vi.fn();
    const oldest = cmd('oldest', disposeOldest);
    const redone = cmd('redone');
    const result = redoCommand({
      ...createHistoryState(1),
      undoStack: [oldest],
      redoStack: [redone],
    });

    expect(result.command).toBe(redone);
    expect(result.history.undoStack).toEqual([redone]);
    expect(result.history.redoStack).toEqual([]);
    expect(result.retiredCommands).toEqual([oldest]);
    // Publication and release stay separate phases, exactly as planPushCommand
    // documents: a GPU disposer that throws must not run while the old
    // timeline is still reachable.
    expect(disposeOldest).not.toHaveBeenCalled();

    disposeHistoryCommands(result.retiredCommands);
    expect(disposeOldest).toHaveBeenCalledOnce();
  });

  it('never retires a command redo leaves reachable', () => {
    const disposeShared = vi.fn();
    // A malformed external caller can reuse one command identity in both
    // stacks; trimming one copy must not free a command still in the timeline.
    const shared = cmd('shared', disposeShared);
    const result = redoCommand({
      ...createHistoryState(1),
      undoStack: [shared],
      redoStack: [shared],
    });

    expect(result.history.undoStack).toContain(shared);
    expect(result.retiredCommands).toEqual([]);
    expect(disposeShared).not.toHaveBeenCalled();

    // And an ordinary redo with room to spare retires nothing at all.
    let history = createHistoryState();
    history = pushCommand(history, cmd('a'));
    history = undoCommand(history).history;
    expect(redoCommand(history).retiredCommands).toEqual([]);
  });

  it('continues disposing owned commands after one disposer fails', () => {
    const first = vi.fn(() => { throw new Error('first failed'); });
    const second = vi.fn();
    const history = {
      ...createHistoryState(),
      undoStack: [cmd('first', first), cmd('second', second)],
    };

    expect(() => clearHistory(history)).toThrow('Could not dispose every history resource.');
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });

  it('disposes the cleared redo branch on a divergent edit', () => {
    const disposeB = vi.fn();
    let h = createHistoryState();
    h = pushCommand(h, cmd('a'));
    h = pushCommand(h, cmd('b', disposeB));
    h = undoCommand(h).history; // b -> redo
    expect(disposeB).not.toHaveBeenCalled();
    h = pushCommand(h, cmd('c')); // divergent edit clears redo branch (b)
    expect(disposeB).toHaveBeenCalledTimes(1);
    expect(h.redoStack).toHaveLength(0);
  });

  it('disposes the oldest command when the depth cap is exceeded', () => {
    const disposeOldest = vi.fn();
    let h = createHistoryState(3);
    h = pushCommand(h, cmd('1', disposeOldest));
    h = pushCommand(h, cmd('2'));
    h = pushCommand(h, cmd('3'));
    expect(disposeOldest).not.toHaveBeenCalled();
    h = pushCommand(h, cmd('4')); // exceeds depth 3 -> drop '1'
    expect(disposeOldest).toHaveBeenCalledTimes(1);
    expect(h.undoStack.map((c) => c.label)).toEqual(['2', '3', '4']);
  });

  it('disposes the oldest command when the memory cap is exceeded', () => {
    const disposeOldest = vi.fn();
    // tiny memory cap so the 2nd push trims the 1st
    let h = createHistoryState(120, 100);
    h = pushCommand(h, cmd('big1', disposeOldest, { memoryBytes: 80 }));
    h = pushCommand(h, cmd('big2', undefined, { memoryBytes: 80 }));
    expect(disposeOldest).toHaveBeenCalledTimes(1);
    expect(h.undoStack.map((c) => c.label)).toEqual(['big2']);
  });

  it('clearHistory disposes every command in both stacks', () => {
    const a = vi.fn();
    const b = vi.fn();
    let h = createHistoryState();
    h = pushCommand(h, cmd('a', a));
    h = pushCommand(h, cmd('b', b));
    h = undoCommand(h).history; // b -> redo, a in undo
    h = clearHistory(h);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(h.undoStack).toHaveLength(0);
    expect(h.redoStack).toHaveLength(0);
  });

  it('attempts the redo stack even when undo-stack disposal reports an error', () => {
    const undoDispose = vi.fn(() => { throw new Error('undo failed'); });
    const redoDispose = vi.fn();
    const history = {
      ...createHistoryState(),
      undoStack: [cmd('undo', undoDispose)],
      redoStack: [cmd('redo', redoDispose)],
    };

    expect(() => clearHistory(history)).toThrow('Could not dispose every history resource.');
    expect(undoDispose).toHaveBeenCalledOnce();
    expect(redoDispose).toHaveBeenCalledOnce();
  });

  it('disposes a superseded command when coalescing', () => {
    const first = vi.fn();
    let h = createHistoryState();
    h = pushCommand(h, cmd('stroke', first, { coalesceKey: 'k' }));
    h = pushCommand(h, cmd('stroke', undefined, { coalesceKey: 'k' }));
    expect(first).toHaveBeenCalledTimes(1);
    expect(h.undoStack).toHaveLength(1);
  });
});

describe('oversized-command eviction guard', () => {
  it('keeps the newest command even when it alone exceeds the memory cap, and signals the store', () => {
    const disposeNewest = vi.fn();
    const onTrim = vi.fn();
    // cap 100; the single new command is 500 bytes on its own
    let h = createHistoryState(120, 100);
    h = pushCommand(h, cmd('Liquify whole canvas', disposeNewest, { memoryBytes: 500 }), onTrim);

    // the just-applied edit must remain undoable rather than being silently evicted + disposed
    expect(h.undoStack.map((c) => c.label)).toEqual(['Liquify whole canvas']);
    expect(disposeNewest).not.toHaveBeenCalled();
    // budget is allowed to temporarily exceed for a single oversized entry
    expect(h.estimatedMemoryBytes).toBe(500);
    // the store is signalled exactly once so it can warn the user
    expect(onTrim).toHaveBeenCalledTimes(1);
    expect(onTrim).toHaveBeenCalledWith({ evictedForMemory: 0, keptOversizedEntry: true });
  });

  it('evicts ALL older entries but retains the oversized newest one, disposing the evicted commands', () => {
    const disposeOld1 = vi.fn();
    const disposeOld2 = vi.fn();
    const onTrim = vi.fn();
    let h = createHistoryState(120, 100);
    h = pushCommand(h, cmd('old1', disposeOld1, { memoryBytes: 40 }));
    h = pushCommand(h, cmd('old2', disposeOld2, { memoryBytes: 40 }));
    // still under cap after the first two (40 + 40 = 80 <= 100)
    expect(h.undoStack.map((c) => c.label)).toEqual(['old1', 'old2']);
    expect(onTrim).not.toHaveBeenCalled();

    // a giant edit that alone busts the cap: both older entries are dropped, the newest is kept
    h = pushCommand(h, cmd('Transform huge doc', undefined, { memoryBytes: 500 }), onTrim);
    expect(h.undoStack.map((c) => c.label)).toEqual(['Transform huge doc']);
    expect(disposeOld1).toHaveBeenCalledTimes(1);
    expect(disposeOld2).toHaveBeenCalledTimes(1);
    expect(onTrim).toHaveBeenCalledTimes(1);
    expect(onTrim).toHaveBeenCalledWith({ evictedForMemory: 2, keptOversizedEntry: true });
  });

  it('signals ordinary memory eviction with a count, separately from the oversized case', () => {
    const disposeOldest = vi.fn();
    const onTrim = vi.fn();
    // tiny cap so the 2nd push trims the 1st, but each entry individually fits under the cap
    let h = createHistoryState(120, 100);
    h = pushCommand(h, cmd('big1', disposeOldest, { memoryBytes: 80 }), onTrim);
    h = pushCommand(h, cmd('big2', undefined, { memoryBytes: 80 }), onTrim);

    expect(h.undoStack.map((c) => c.label)).toEqual(['big2']);
    expect(disposeOldest).toHaveBeenCalledTimes(1);
    expect(h.estimatedMemoryBytes).toBe(80);
    // the newest entry is within budget after trimming, so this is ordinary eviction, not the
    // oversized case — but one of the user's undo steps was still spent, and that is reportable.
    expect(onTrim).toHaveBeenCalledTimes(1);
    expect(onTrim).toHaveBeenCalledWith({ evictedForMemory: 1, keptOversizedEntry: false });
  });

  it('never signals when only the depth ceiling trimmed the stack', () => {
    const disposeOldest = vi.fn();
    const onTrim = vi.fn();
    // The 120-state depth ceiling is designed and predictable; reporting it would fire a toast on
    // the 121st brush stroke of every long session.
    let h = createHistoryState(1, Number.MAX_SAFE_INTEGER);
    h = pushCommand(h, cmd('first', disposeOldest, { memoryBytes: 0 }), onTrim);
    h = pushCommand(h, cmd('second', undefined, { memoryBytes: 0 }), onTrim);

    expect(h.undoStack.map((c) => c.label)).toEqual(['second']);
    expect(disposeOldest).toHaveBeenCalledTimes(1);
    expect(onTrim).not.toHaveBeenCalled();
  });

  it('reports redo-side memory eviction through its own trim signal', () => {
    const base = createHistoryState(120, 100);
    const older = cmd('older', undefined, { memoryBytes: 60 });
    const replayed = cmd('replayed', undefined, { memoryBytes: 60 });
    // Staged directly: pushing both would evict before the redo under test could.
    const staged = { ...base, undoStack: [older], redoStack: [replayed], estimatedMemoryBytes: 120 };

    const result = redoCommand(staged);

    expect(result.command).toBe(replayed);
    expect(result.history.undoStack).toEqual([replayed]);
    expect(result.trimSignal).toEqual({ evictedForMemory: 1, keptOversizedEntry: false });
    // Retirement content and ordering are exactly today's behaviour; only the signal is new.
    expect(result.retiredCommands).toEqual([older]);
    expect(redoCommand(base).trimSignal).toBeNull();
  });
});

describe('device-sized budget, metadata preservation, and spill planning', () => {
  it('sizes the undo budget from deviceMemory and live heap headroom', () => {
    const mib = 1024 * 1024;
    const gib = 1024 * mib;

    expect(resolveDeviceHistoryMemoryBudgetBytes({
      deviceMemoryGb: 1,
      jsHeapSizeLimitBytes: null,
    })).toBe(256 * mib);

    expect(resolveDeviceHistoryMemoryBudgetBytes({
      deviceMemoryGb: 2,
      jsHeapSizeLimitBytes: null,
    })).toBe(512 * mib);

    expect(resolveDeviceHistoryMemoryBudgetBytes({
      deviceMemoryGb: 4,
      jsHeapSizeLimitBytes: null,
    })).toBe(1 * gib);

    // Desktop Chromium caps navigator.deviceMemory at 8 even on 64 GB machines,
    // so 4 GiB V8 heap headroom lifts the budget above 2 GiB (~3 GiB).
    const desktopChromiumBudget = resolveDeviceHistoryMemoryBudgetBytes({
      deviceMemoryGb: 8,
      jsHeapSizeLimitBytes: 4 * gib,
      usedJsHeapSizeBytes: 128 * mib,
    });
    expect(desktopChromiumBudget).toBeGreaterThan(2 * gib);
    expect(desktopChromiumBudget).toBeLessThanOrEqual(4 * gib);

    expect(resolveDeviceHistoryMemoryBudgetBytes({
      deviceMemoryGb: 64,
      jsHeapSizeLimitBytes: null,
    })).toBe(4 * gib);

    // Tight live heap headroom clamps the budget down to protect the tab.
    expect(resolveDeviceHistoryMemoryBudgetBytes({
      deviceMemoryGb: 8,
      jsHeapSizeLimitBytes: 1024 * mib,
      usedJsHeapSizeBytes: 512 * mib,
    })).toBe(384 * mib);
  });

  it('evicts oldest pixel snapshots while keeping cheap adjustment and property steps', () => {
    const mib = 1024 * 1024;
    const disposePaint1 = vi.fn();
    const disposePaint2 = vi.fn();
    const onTrim = vi.fn();
    let h = createHistoryState(500, 450 * mib);

    h = pushCommand(h, cmd('Add Exposure', undefined, { memoryBytes: 0 }), onTrim);
    h = pushCommand(h, cmd('Change Curves', undefined, { memoryBytes: 256 }), onTrim);
    h = pushCommand(h, cmd('Brush stroke 1', disposePaint1, { memoryBytes: 200 * mib }), onTrim);
    h = pushCommand(h, cmd('Set layer opacity', undefined, { memoryBytes: 0 }), onTrim);
    h = pushCommand(h, cmd('Brush stroke 2', disposePaint2, { memoryBytes: 200 * mib }), onTrim);
    h = pushCommand(h, cmd('Add Vibrance', undefined, { memoryBytes: 128 }), onTrim);
    expect(onTrim).not.toHaveBeenCalled();

    // Third 200 MiB snapshot exceeds 450 MiB: oldest pixel snapshot ('Brush stroke 1')
    // is evicted, while 'Add Exposure', 'Change Curves', 'Set layer opacity', and
    // 'Add Vibrance' all remain intact.
    h = pushCommand(h, cmd('Brush stroke 3', undefined, { memoryBytes: 200 * mib }), onTrim);

    expect(disposePaint1).toHaveBeenCalledTimes(1);
    expect(disposePaint2).not.toHaveBeenCalled();
    expect(h.undoStack.map((entry) => entry.label)).toEqual([
      'Add Exposure',
      'Change Curves',
      'Set layer opacity',
      'Brush stroke 2',
      'Add Vibrance',
      'Brush stroke 3',
    ]);
    expect(onTrim).toHaveBeenCalledWith({ evictedForMemory: 1, keptOversizedEntry: false });
  });

  it('keeps earlier cheap metadata steps even when the newest pixel command alone exceeds the cap', () => {
    const mib = 1024 * 1024;
    const onTrim = vi.fn();
    let h = createHistoryState(500, 256 * mib);

    h = pushCommand(h, cmd('Levels', undefined, { memoryBytes: 0 }), onTrim);
    h = pushCommand(h, cmd('Color Balance', undefined, { memoryBytes: 0 }), onTrim);
    h = pushCommand(h, cmd('Liquify', undefined, { memoryBytes: 300 * mib }), onTrim);

    expect(h.undoStack.map((entry) => entry.label)).toEqual(['Levels', 'Color Balance', 'Liquify']);
    expect(onTrim).toHaveBeenCalledWith({ evictedForMemory: 0, keptOversizedEntry: true });
  });

  it('retires entries older than a structural snapshot when that structural snapshot must be evicted', () => {
    const mib = 1024 * 1024;
    const disposeCrop = vi.fn();
    let h = createHistoryState(500, 300 * mib);

    h = pushCommand(h, cmd('Levels before crop', undefined, { memoryBytes: 0 }));
    h = pushCommand(h, cmd('Crop', disposeCrop, { memoryBytes: 200 * mib, structuralSnapshot: true }));
    h = pushCommand(h, cmd('Curves after crop', undefined, { memoryBytes: 0 }));
    h = pushCommand(h, cmd('Full-layer filter', undefined, { memoryBytes: 200 * mib }));

    expect(disposeCrop).toHaveBeenCalledTimes(1);
    expect(h.undoStack.map((entry) => entry.label)).toEqual(['Curves after crop', 'Full-layer filter']);
  });

  it('spills older spillable pixel commands instead of evicting them when over budget', () => {
    const mib = 1024 * 1024;
    const onTrim = vi.fn();
    const makeSpillable = (label: string, bytes: number) => {
      let spilled = false;
      return cmd(label, undefined, {
        memoryBytes: bytes,
        spill: {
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
        },
      });
    };

    let h = createHistoryState(500, 300 * mib);
    h = pushCommand(h, cmd('Levels', undefined, { memoryBytes: 0 }), onTrim);
    h = pushCommand(h, makeSpillable('Tile stroke 1', 180 * mib), onTrim);
    h = pushCommand(h, makeSpillable('Tile stroke 2', 180 * mib), onTrim);

    expect(onTrim).not.toHaveBeenCalled();
    expect(h.undoStack.map((entry) => entry.label)).toEqual(['Levels', 'Tile stroke 1', 'Tile stroke 2']);
    expect(h.estimatedMemoryBytes).toBe(180 * mib);
  });

  it('stamps each command when pushed so opening History later preserves its real edit time', () => {
    vi.useFakeTimers();
    try {
      const timeA = new Date(2026, 11, 15, 14, 0, 0);
      const timeB = new Date(2026, 11, 15, 14, 5, 30);
      const timeOpen = new Date(2026, 11, 15, 14, 10, 0);
      const format = (date: Date) =>
        date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });

      let h = createHistoryState();
      const commandA = cmd('Adjust Brightness');
      const commandB = cmd('Crop photo');

      vi.setSystemTime(timeA);
      h = pushCommand(h, commandA);

      vi.setSystemTime(timeB);
      h = pushCommand(h, commandB);

      vi.setSystemTime(timeOpen);
      expect(stampHistoryCommands(historyTimelineEntries(h), Date.now())).toBe(false);

      expect(historyStepTimeLabel(commandA)).toBe(format(timeA));
      expect(historyStepTimeLabel(commandB)).toBe(format(timeB));
      expect(historyStepTimeLabel(commandA)).not.toBe(format(timeOpen));
      expect(historyStepTimeLabel(commandB)).not.toBe(format(timeOpen));
      expect(historyStepTimeLabel(null)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('bottom-eviction-only command resource retirement', () => {
  it('disposes registered ids on depth-cap bottom eviction and reports evictedCommands separately', () => {
    const disposeId = vi.fn();
    const disposeNormal = vi.fn();
    const merge = cmd('Flatten image', disposeNormal);
    registerCommandBottomEvictionResources(merge, ['src-a', 'src-b', 'src-a'], disposeId);

    let history = createHistoryState(2);
    history = pushCommand(history, merge);
    history = pushCommand(history, cmd('Paint'));
    expect(disposeId).not.toHaveBeenCalled();

    const plan = planPushCommand(history, cmd('Curves'));
    expect(plan.retiredCommands).toEqual([merge]);
    expect(plan.evictedCommands).toEqual([merge]);
    expect(disposeId).not.toHaveBeenCalled();

    disposeHistoryCommands(plan.retiredCommands);
    expect(disposeNormal).toHaveBeenCalledTimes(1);
    expect(disposeId.mock.calls).toEqual([['src-a'], ['src-b']]);

    // Idempotent: a duplicate dispose call never frees the ids again.
    disposeHistoryCommands(plan.retiredCommands);
    expect(disposeId).toHaveBeenCalledTimes(2);
  });

  it('disposes registered ids on memory-cap eviction and redo-triggered bottom trim', () => {
    const disposeMem = vi.fn();
    const memMerge = cmd('Merge down', undefined, {
      memoryBytes: 80,
      bottomEvictionResources: { ids: ['lower', 'upper'], disposeId: disposeMem },
    });
    let memHistory = createHistoryState(10, 100);
    memHistory = pushCommand(memHistory, memMerge);
    memHistory = pushCommand(memHistory, cmd('Heavy', undefined, { memoryBytes: 80 }));
    expect(memHistory.undoStack.map((entry) => entry.label)).toEqual(['Heavy']);
    expect(disposeMem.mock.calls).toEqual([['lower'], ['upper']]);

    const disposeRedoEvict = vi.fn();
    const oldest = cmd('Flatten image');
    registerCommandBottomEvictionResources(oldest, ['bg-0', 'top-1'], disposeRedoEvict);
    const staged = {
      ...createHistoryState(1),
      undoStack: [oldest],
      redoStack: [cmd('Redone')],
    };
    const redone = redoCommand(staged);
    expect(redone.retiredCommands).toEqual([oldest]);
    expect(redone.evictedCommands).toEqual([oldest]);
    expect(disposeRedoEvict).not.toHaveBeenCalled();

    disposeHistoryCommands(redone.retiredCommands);
    expect(disposeRedoEvict.mock.calls).toEqual([['bg-0'], ['top-1']]);
  });

  it('never disposes bottom-eviction ids when an undone command is discarded from redo or coalesced', () => {
    const disposeRedoId = vi.fn();
    const disposeRedoNormal = vi.fn();
    const merge = cmd('Merge down', disposeRedoNormal);
    registerCommandBottomEvictionResources(merge, ['live-a', 'live-b'], disposeRedoId);

    let history = createHistoryState(10);
    history = pushCommand(history, cmd('Base'));
    history = pushCommand(history, merge);
    history = undoCommand(history).history;
    expect(disposeRedoId).not.toHaveBeenCalled();

    const plan = planPushCommand(history, cmd('Divergent edit'));
    expect(plan.retiredCommands).toEqual([merge]);
    expect(plan.evictedCommands).toEqual([]);
    disposeHistoryCommands(plan.retiredCommands);
    expect(disposeRedoNormal).toHaveBeenCalledTimes(1);
    expect(disposeRedoId).not.toHaveBeenCalled();

    // Coalescing replaces the top undo step without losing undoability to `before`.
    const disposeCoalesceId = vi.fn();
    const disposeCoalesceNormal = vi.fn();
    const first = cmd('Move', disposeCoalesceNormal, { coalesceKey: 'move:1' });
    registerCommandBottomEvictionResources(first, ['live-c'], disposeCoalesceId);
    const coalesceHistory = pushCommand(createHistoryState(10), first);
    const coalescePlan = planPushCommand(coalesceHistory, cmd('Move', undefined, { coalesceKey: 'move:1' }));
    expect(coalescePlan.retiredCommands).toEqual([first]);
    expect(coalescePlan.evictedCommands).toEqual([]);
    disposeHistoryCommands(coalescePlan.retiredCommands);
    expect(disposeCoalesceNormal).toHaveBeenCalledTimes(1);
    expect(disposeCoalesceId).not.toHaveBeenCalled();
  });

  it('still disposes bottom-eviction ids after surviving an undo/redo round trip', () => {
    const disposeId = vi.fn();
    const merge = cmd('Flatten image');
    registerCommandBottomEvictionResources(merge, ['src-1', 'src-2'], disposeId);

    let history = createHistoryState(2);
    history = pushCommand(history, merge);
    history = undoCommand(history).history;
    expect(disposeId).not.toHaveBeenCalled();

    history = redoCommand(history).history;
    expect(disposeId).not.toHaveBeenCalled();

    history = pushCommand(history, cmd('Edit 1'));
    expect(disposeId).not.toHaveBeenCalled();

    history = pushCommand(history, cmd('Edit 2'));
    expect(history.undoStack.map((entry) => entry.label)).toEqual(['Edit 1', 'Edit 2']);
    expect(disposeId.mock.calls).toEqual([['src-1'], ['src-2']]);
  });

  it('disposes applied undo-stack ids on clearHistory and detachHistory, but never undone redo-stack ids', () => {
    const disposeApplied = vi.fn();
    const disposeUndone = vi.fn();
    const applied = cmd('Flatten image');
    const undone = cmd('Merge down');
    registerCommandBottomEvictionResources(applied, ['retired-1'], disposeApplied);
    registerCommandBottomEvictionResources(undone, ['live-2'], disposeUndone);

    let history = createHistoryState();
    history = pushCommand(history, applied);
    history = pushCommand(history, undone);
    history = undoCommand(history).history;

    // Store-style clear: detachHistory followed by disposeHistoryCommands per entry.
    const snapshot = { undo: [...history.undoStack], redo: [...history.redoStack] };
    detachHistory(history);
    for (const entry of [...snapshot.undo, ...snapshot.redo]) {
      disposeHistoryCommands([entry]);
    }
    expect(disposeApplied.mock.calls).toEqual([['retired-1']]);
    expect(disposeUndone).not.toHaveBeenCalled();

    // Direct clearHistory helper follows the same contract.
    const disposeAppliedDirect = vi.fn();
    const disposeUndoneDirect = vi.fn();
    const applied2 = cmd('Flatten direct');
    const undone2 = cmd('Merge direct');
    registerCommandBottomEvictionResources(applied2, ['retired-direct'], disposeAppliedDirect);
    registerCommandBottomEvictionResources(undone2, ['live-direct'], disposeUndoneDirect);
    let history2 = createHistoryState();
    history2 = pushCommand(history2, applied2);
    history2 = pushCommand(history2, undone2);
    history2 = undoCommand(history2).history;
    clearHistory(history2);
    expect(disposeAppliedDirect.mock.calls).toEqual([['retired-direct']]);
    expect(disposeUndoneDirect).not.toHaveBeenCalled();
  });

  it('does not dispose bottom-eviction ids on variant rollback (undo every step then detach stale public branch)', () => {
    const disposeId = vi.fn();
    const merge = cmd('Flatten in variant');
    registerCommandBottomEvictionResources(merge, ['source-live'], disposeId);

    const publicBranch = pushCommand(createHistoryState(), merge);
    // Variant rollback undoes every step on a local copy, then detaches `publicBranch`
    // (which still lists `merge` in `undoStack`) before disposing the local branch.
    const undoneBranch = undoCommand(publicBranch).history;
    detachHistory(publicBranch);
    disposeHistoryCommands([...undoneBranch.undoStack, ...undoneBranch.redoStack]);

    expect(disposeId).not.toHaveBeenCalled();
  });

  it('does not let an unpublished speculative planPushCommand leak eviction eligibility onto a later redo discard', () => {
    const disposeId = vi.fn();
    const merge = cmd('Merge down');
    registerCommandBottomEvictionResources(merge, ['live-source'], disposeId);

    let history = createHistoryState(1);
    history = pushCommand(history, merge);
    // Speculative plan would evict `merge`, but is discarded without publishing.
    const speculative = planPushCommand(history, cmd('Hypothetical'));
    expect(speculative.evictedCommands).toEqual([merge]);

    // Real timeline undoes `merge` and diverges instead.
    history = undoCommand(history).history;
    history = pushCommand(history, cmd('Real branch'));
    expect(disposeId).not.toHaveBeenCalled();
  });

  it('handles immediate maxDepth=0 eviction before late registration and best-effort error collection', () => {
    const disposed: string[] = [];
    const merge = cmd('Flatten zero-depth');
    pushCommand(createHistoryState(0), merge);

    // Late registration after immediate bottom eviction still frees every id best-effort.
    expect(() => registerCommandBottomEvictionResources(merge, ['a', 'b', 'c'], (id) => {
      disposed.push(id);
      if (id === 'b') throw new Error('boom');
    })).toThrow('Could not dispose every history resource.');
    expect(disposed).toEqual(['a', 'b', 'c']);

    // Late registration after a redo discard never fires.
    const discarded = cmd('Discarded');
    let h = pushCommand(createHistoryState(), discarded);
    h = undoCommand(h).history;
    pushCommand(h, cmd('Branch'));
    const lateSpy = vi.fn();
    registerCommandBottomEvictionResources(discarded, ['live-x'], lateSpy);
    expect(lateSpy).not.toHaveBeenCalled();

    // Continues disposing bottom-eviction ids even when `command.dispose` throws.
    const afterThrow: string[] = [];
    const failing = cmd('Failing', () => { throw new Error('dispose failed'); });
    registerCommandBottomEvictionResources(failing, ['s1', 's2'], (id) => {
      afterThrow.push(id);
    });
    let h2 = createHistoryState(1);
    h2 = pushCommand(h2, failing);
    expect(() => pushCommand(h2, cmd('Evictor'))).toThrow('Could not dispose every history resource.');
    expect(afterThrow).toEqual(['s1', 's2']);
  });
});

describe('bottom-eviction resources under random push/undo/redo/evict/clear', () => {
  // Small deterministic PRNG so a failure replays exactly.
  function rng(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };
  }

  it('never frees a resource while its command or any older step is still on the undo or redo stack', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = rng(seed);
      const sequence = new WeakMap<Command, number>();
      const disposed = new Map<number, number>();
      let next = 0;
      let history = createHistoryState(2 + Math.floor(random() * 5), 100);

      const reachableSequences = (): number[] =>
        [...history.undoStack, ...history.redoStack].map((entry) => sequence.get(entry)!);
      const makeCommand = (): Command => {
        next += 1;
        const heavy = random() < 0.5;
        const command = cmd('step ' + next, undefined, {
          memoryBytes: heavy ? 30 + Math.floor(random() * 50) : random() < 0.5 ? 0 : 1,
          structuralSnapshot: heavy && random() < 0.5 ? true : undefined,
          coalesceKey: random() < 0.1 ? 'stroke' : undefined,
        });
        sequence.set(command, next);
        const id = next;
        registerCommandBottomEvictionResources(command, ['r' + id], () => {
          disposed.set(id, (disposed.get(id) ?? 0) + 1);
        });
        return command;
      };

      for (let step = 0; step < 60; step += 1) {
        const roll = random();
        if (roll < 0.45) {
          const plan = planPushCommand(history, makeCommand());
          history = plan.history;
          disposeHistoryCommands(plan.retiredCommands);
        } else if (roll < 0.62) {
          history = undoCommand(history).history;
        } else if (roll < 0.78) {
          const redone = redoCommand(history);
          history = redone.history;
          disposeHistoryCommands(redone.retiredCommands);
        } else if (roll < 0.88) {
          // Speculative plans (expected-history checks) are computed and never published.
          planPushCommand(history, makeCommand());
        } else if (roll < 0.94) {
          // Clear History as the store does it: detach, publish, then dispose both stacks.
          const applied = history.undoStack.map((entry) => sequence.get(entry)!);
          const undone = history.redoStack.map((entry) => sequence.get(entry)!);
          const detached = detachHistory(history);
          disposeHistoryCommands([...history.undoStack, ...history.redoStack]);
          history = detached;
          for (const id of applied) expect(disposed.get(id), `seed ${seed}: applied step ${id} freed on clear`).toBe(1);
          for (const id of undone) expect(disposed.has(id), `seed ${seed}: undone step ${id} freed on clear`).toBe(false);
        } else {
          // Document close.
          const undone = history.redoStack.map((entry) => sequence.get(entry)!);
          clearHistory(history);
          history = createHistoryState(history.maxDepth, history.maxMemoryBytes);
          for (const id of undone) expect(disposed.has(id), `seed ${seed}: undone step ${id} freed on close`).toBe(false);
        }

        const oldestReachable = Math.min(...reachableSequences());
        for (const [id, count] of disposed) {
          expect(count, `seed ${seed}: r${id} freed twice`).toBe(1);
          expect(id < oldestReachable, `seed ${seed} step ${step}: r${id} freed while step ${oldestReachable} can still reach it`).toBe(true);
        }
      }
    }
  });
});

describe('history.edgeCases', () => {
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

    it('proves a single push against what planPushCommand kept, including middle memory drops after victim disposal', () => {
      let disposed = false;
      const cheap = cmd('Cheap');
      const heavy: Command = {
        ...cmd('Heavy'),
        dispose: () => { disposed = true; },
        spill: {
          canSpill: () => false,
          residentMemoryBytes: () => (disposed ? 0 : 8000),
          needsHydration: () => false,
          beginSpill: async () => false,
          hydrate: async () => false,
        },
      };
      const pushed = cmd('Keep', { memoryBytes: 4000 });
      const before = pushCommand(pushCommand(createHistoryState(120, 10000), cheap), heavy);
      const after = pushCommand(before, pushed);
      expect(disposed).toBe(true);
      expect(after.undoStack).toEqual([cheap, pushed]);
      expect(retainedUndoStackAfterSinglePush(before, after, pushed)).toEqual([cheap]);
      expect(retainedUndoStackAfterSinglePush(before, { ...after, undoStack: after.undoStack }, pushed)).toEqual([cheap]);
      expect(retainedUndoStackAfterSinglePush(before, { ...after, undoStack: [heavy, cheap, pushed] }, pushed)).toBeNull();
      expect(retainedUndoStackAfterSinglePush(before, { ...after, undoStack: [cmd('Foreign'), pushed] }, pushed)).toBeNull();
      const second = cmd('Second');
      expect(retainedUndoStackAfterSinglePush(before, pushCommand(after, second), second)).toBeNull();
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
});

describe('history.evictionStore', () => {
  function spilledController(bytes: number, initiallySpilled = true): CommandSpillController {
    let spilled = initiallySpilled;
    return {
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
  }

  function createFlipTrackingBridge(onFlip: () => void): LayerResourceBridge {
    return {
      createLayer: vi.fn(),
      duplicateLayer: vi.fn(),
      disposeLayer: vi.fn(),
      disposeBackup: vi.fn(),
      flipLayer: vi.fn(() => onFlip()),
      rotateLayer: vi.fn(),
      clearLayer: vi.fn(),
      createMask: vi.fn(),
      deleteMask: vi.fn(),
      copyLayer: vi.fn(),
      restoreLayer: vi.fn(),
      replaceLayer: vi.fn(),
      copyMask: vi.fn(),
      restoreMask: vi.fn(),
      replaceMask: vi.fn(),
      uploadMask: vi.fn(),
      applyMask: vi.fn(),
      applyCoverage: vi.fn(),
      applyCoverageRegion: vi.fn(),
      applyImage: vi.fn(),
      applyDisplacementWarp: vi.fn(),
      resampleDrawable: vi.fn(),
      invalidateEffectCache: vi.fn(),
      invalidateEffectCaches: vi.fn(),
      captureHistogram: () => null,
      captureCompositeSample: () => null,
      getPerfStats: () => ({} as ReturnType<LayerResourceBridge['getPerfStats']>),
      runBenchmark: () => null,
    };
  }

  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
  });

  describe('History memory eviction through the editor store', () => {
    it('retires an older spilled tile diff when Flip Layer, billed only for the active selection, is evicted', () => {
      const doc = createBlankDocument(10, 10, 'Flip eviction');
      const layerId = doc.layers[0]!.id;
      let photoPixels = 'initial';
      const bridge = createFlipTrackingBridge(() => {
        photoPixels = photoPixels.endsWith(':flipped')
          ? photoPixels.slice(0, -':flipped'.length)
          : `${photoPixels}:flipped`;
      });

      useEditorStore.getState().setResourceBridge(bridge);
      useEditorStore.getState().setDocument(doc);

      const mask1 = new Float32Array(100);
      mask1.fill(1, 0, 50);
      const mask2 = new Float32Array(100);
      mask2.fill(1, 50, 100);
      const sel1 = createSelectionFromMask(10, 10, mask1);
      const sel2 = createSelectionFromMask(10, 10, mask2);
      useEditorStore.setState({ history: createHistoryState(100, 10_000) });

      // 1. Spilled Brush tile diff before any selection exists (0B resident, no retainedSelectionBuffers).
      const disposeBrush = vi.fn();
      photoPixels = 'painted';
      useEditorStore.getState().commitCompletedResourceCommand(
        'Brush',
        () => { photoPixels = 'painted'; },
        () => {
          if (photoPixels !== 'painted') {
            throw new Error('Raster history restore refused because the drawable no longer matches its expected state.');
          }
          photoPixels = 'initial';
        },
        undefined,
        4096,
        { spillController: spilledController(4096, true), disposeRetainedSnapshots: disposeBrush },
      );

      // 2. Make selection 1, then clamp budget so 1 selection mask fits and 2 exceed it.
      useEditorStore.getState().applySelection(sel1, 'replace', 'Select 1');
      const oneSelectionBytes = useEditorStore.getState().history.estimatedMemoryBytes;
      expect(oneSelectionBytes).toBeGreaterThan(0);
      useEditorStore.setState((state) => ({
        history: { ...state.history, maxMemoryBytes: oneSelectionBytes + 1 },
      }));

      // 3. Flip Layer Horizontal while selection 1 is active.
      //    editorStore.ts:6133 commits with memoryBytes=undefined, spill=undefined;
      //    pushCompletedCommand bills retainedSelectionBuffers=[sel1].
      useEditorStore.getState().flipLayer(layerId, 'horizontal');
      expect(photoPixels).toBe('painted:flipped');

      // 4. Replace selection with selection 2 -> exceeds budget -> evicts Select 1 and Flip Layer Horizontal.
      useEditorStore.getState().applySelection(sel2, 'replace', 'Select 2');

      const labels = useEditorStore.getState().history.undoStack.map((entry) => entry.label);
      expect(labels).not.toContain('Flip Layer Horizontal');

      expect(() => {
        while (useEditorStore.getState().history.undoStack.length > 0) {
          useEditorStore.getState().undo();
        }
      }).not.toThrow();
      expect(disposeBrush).toHaveBeenCalledTimes(1);
    });

    it('retires an older spilled tile diff when a zero-byte Rotate 90° CW is evicted under an active selection', () => {
      const doc = createBlankDocument(10, 10, 'Rotate eviction');
      let photoPixels = 'initial';

      useEditorStore.getState().setDocument(doc);
      const mask1 = new Float32Array(100);
      mask1.fill(1, 0, 50);
      const mask2 = new Float32Array(100);
      mask2.fill(1, 50, 100);
      const sel1 = createSelectionFromMask(10, 10, mask1);
      const sel2 = createSelectionFromMask(10, 10, mask2);
      useEditorStore.setState({ history: createHistoryState(100, 10_000) });

      const disposeBrush = vi.fn();
      photoPixels = 'painted';
      useEditorStore.getState().commitCompletedResourceCommand(
        'Brush',
        () => { photoPixels = 'painted'; },
        () => {
          if (photoPixels !== 'painted') {
            throw new Error('Raster history restore refused because the drawable no longer matches its expected state.');
          }
          photoPixels = 'initial';
        },
        undefined,
        4096,
        { spillController: spilledController(4096, true), disposeRetainedSnapshots: disposeBrush },
      );

      useEditorStore.getState().applySelection(sel1, 'replace', 'Select 1');
      const oneSelectionBytes = useEditorStore.getState().history.estimatedMemoryBytes;
      expect(oneSelectionBytes).toBeGreaterThan(0);
      useEditorStore.setState((state) => ({
        history: { ...state.history, maxMemoryBytes: oneSelectionBytes + 1 },
      }));

      // Invertible geometry (boundedGeometryTransaction.ts:183-191) commits with memoryBytes=0, no spillController.
      const beforeRotate = useEditorStore.getState().document!;
      const afterRotate = { ...beforeRotate, revision: beforeRotate.revision + 1 };
      photoPixels = 'painted:rotated90';
      useEditorStore.getState().commitCompletedDocumentResourceCommand(
        'Rotate 90° CW',
        beforeRotate,
        afterRotate,
        () => { photoPixels = 'painted:rotated90'; },
        () => { photoPixels = 'painted'; },
        undefined,
        0,
      );

      useEditorStore.getState().applySelection(sel2, 'replace', 'Select 2');

      const labels = useEditorStore.getState().history.undoStack.map((entry) => entry.label);
      expect(labels).not.toContain('Rotate 90° CW');

      expect(() => {
        while (useEditorStore.getState().history.undoStack.length > 0) {
          useEditorStore.getState().undo();
        }
      }).not.toThrow();
      expect(disposeBrush).toHaveBeenCalledTimes(1);
    });
  });
});
