// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState, type Command, type CommandSpillController, type HistoryState } from '@/state/history';
import {
  createHistoryReplayQueue,
  dismissHistoryReplayNotice,
  getHistoryReplayNotice,
  HISTORY_REPLAY_TAKEN_HIDE_MS,
  HISTORY_REPLAY_WAIT_SHOW_MS,
  isHistoryReplayPending,
  reconcileHistoryReplayWait,
  useHistoryReplayNotice,
} from '@/state/historyReplayQueue';
import { EditorNoticeSeatContext } from '@/ui/layout/EditorNoticeSeat';
import { formatHistoryReplayNotice } from '@/ui/layout/historyReplaySentence';
import { HistoryTransitionAnnouncer } from '@/ui/layout/HistoryTransitionAnnouncer';

function makeCommand(label: string): Command {
  return {
    label,
    do: () => {},
    undo: () => {},
  };
}

function makeHarness(undoLabels: readonly string[], redoLabels: readonly string[] = []) {
  let history: HistoryState = {
    ...createHistoryState(),
    undoStack: undoLabels.map(makeCommand),
    redoStack: redoLabels.map(makeCommand),
  };
  let pending: {
    readonly commands: readonly Command[];
    readonly resume: (releaseUnreplayed: () => void) => void;
    readonly onAborted?: (cause: 'superseded' | 'load-failed') => void;
    current: boolean;
  } | null = null;
  const spilled = new Set<Command>();
  const tellStepsUnread = vi.fn();

  const queue = createHistoryReplayQueue({
    getHistory: () => history,
    step: (direction) => {
      if (direction === 'undo') {
        const top = history.undoStack.at(-1);
        if (!top) return;
        if (spilled.has(top)) {
          queue.waitForSpilled('undo', [top]);
          return;
        }
        history = {
          ...history,
          undoStack: history.undoStack.slice(0, -1),
          redoStack: [...history.redoStack, top],
        };
      } else {
        const top = history.redoStack.at(-1);
        if (!top) return;
        if (spilled.has(top)) {
          queue.waitForSpilled('redo', [top]);
          return;
        }
        history = {
          ...history,
          undoStack: [...history.undoStack, top],
          redoStack: history.redoStack.slice(0, -1),
        };
      }
    },
    jumpToHistory: () => 'ran',
    scheduleSpilledReplayContinuation: (commands, resume, onAborted) => {
      const entry = { commands, resume, onAborted, current: true };
      pending = entry;
      return () => entry.current;
    },
    tellStepsUnread,
  });

  const press = (direction: 'undo' | 'redo') => {
    if (queue.queueBehindLoading(direction)) return;
    const top = direction === 'undo' ? history.undoStack.at(-1) : history.redoStack.at(-1);
    if (!top) return;
    if (spilled.has(top)) {
      queue.waitForSpilled(direction, [top]);
      return;
    }
    history = direction === 'undo'
      ? { ...history, undoStack: history.undoStack.slice(0, -1), redoStack: [...history.redoStack, top] }
      : { ...history, undoStack: [...history.undoStack, top], redoStack: history.redoStack.slice(0, -1) };
  };

  const finishLoad = () => {
    const current = pending;
    if (!current) throw new Error('Expected a pending spilled replay load.');
    pending = null;
    for (const command of current.commands) spilled.delete(command);
    current.resume(() => {});
  };

  const supersede = () => {
    if (pending) pending.current = false;
  };

  return {
    queue,
    spilled,
    press,
    finishLoad,
    supersede,
    getHistory: () => history,
    undoTop: () => history.undoStack.at(-1)!,
    redoTop: () => history.redoStack.at(-1)!,
  };
}

function spilledStep() {
  let resident = false;
  let finish!: () => void;
  const pending = new Promise<boolean>((resolve) => {
    finish = () => {
      resident = true;
      resolve(true);
    };
  });
  const spill: CommandSpillController = {
    canSpill: () => resident,
    residentMemoryBytes: () => (resident ? 1024 : 0),
    needsHydration: () => !resident,
    beginSpill: async () => {
      resident = false;
      return true;
    },
    hydrate: () => (resident ? Promise.resolve(true) : pending),
  };
  return { spill, finish };
}

beforeEach(() => {
  dismissHistoryReplayNotice();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  dismissHistoryReplayNotice();
  useEditorStore.getState().setDocument(null);
});

describe('historyReplayQueue notice lifecycle', () => {
  it('shows nothing for fast spilled or in-memory Undos under the half-second delay', () => {
    vi.useFakeTimers();
    const seen: unknown[] = [];
    const unsubscribe = useHistoryReplayNotice.subscribe(() => { seen.push(getHistoryReplayNotice()); });
    const harness = makeHarness(['Duplicate layer', 'Image size']);
    harness.spilled.add(harness.undoTop());

    harness.press('undo');
    vi.advanceTimersByTime(HISTORY_REPLAY_WAIT_SHOW_MS - 1);
    expect(getHistoryReplayNotice()).toBeNull();

    harness.finishLoad();
    expect(getHistoryReplayNotice()).toBeNull();
    expect(seen).toHaveLength(0);
    expect(harness.getHistory().undoStack.map((c) => c.label)).toEqual(['Duplicate layer']);
    unsubscribe();
  });

  it('shows Undoing… and Redoing… after half a second and clears them once one step finishes', () => {
    vi.useFakeTimers();
    const harness = makeHarness(['Duplicate layer', 'Image size']);
    const imageSize = harness.undoTop();
    harness.spilled.add(imageSize);

    harness.press('undo');
    vi.advanceTimersByTime(HISTORY_REPLAY_WAIT_SHOW_MS);
    const waitingUndo = getHistoryReplayNotice();
    expect(waitingUndo?.kind).toBe('waiting');
    expect(formatHistoryReplayNotice(waitingUndo!)).toBe('Undoing…');

    harness.finishLoad();
    expect(getHistoryReplayNotice()).toBeNull();
    expect(isHistoryReplayPending()).toBe(false);

    // Same for Redo.
    harness.spilled.add(imageSize);
    harness.press('redo');
    vi.advanceTimersByTime(HISTORY_REPLAY_WAIT_SHOW_MS);
    const waitingRedo = getHistoryReplayNotice();
    expect(waitingRedo?.kind).toBe('waiting');
    expect(formatHistoryReplayNotice(waitingRedo!)).toBe('Redoing…');

    harness.finishLoad();
    expect(getHistoryReplayNotice()).toBeNull();
  });

  it('keeps a second press made while waiting and names both steps afterwards when it took an older step', () => {
    vi.useFakeTimers();
    const harness = makeHarness(['Brush stroke', 'Duplicate layer', 'Image size']);
    harness.spilled.add(harness.undoTop());

    harness.press('undo');
    vi.advanceTimersByTime(HISTORY_REPLAY_WAIT_SHOW_MS);
    expect(formatHistoryReplayNotice(getHistoryReplayNotice()!)).toBe('Undoing…');

    // Second Cmd+Z while the first is still hydrating from disk.
    harness.press('undo');
    harness.finishLoad();

    expect(harness.getHistory().undoStack.map((c) => c.label)).toEqual(['Brush stroke']);
    expect(harness.getHistory().redoStack.map((c) => c.label)).toEqual(['Image size', 'Duplicate layer']);
    const taken = getHistoryReplayNotice();
    expect(taken?.kind).toBe('taken');
    expect(formatHistoryReplayNotice(taken!)).toBe('Undid Image size and Duplicate layer.');

    vi.advanceTimersByTime(HISTORY_REPLAY_TAKEN_HIDE_MS);
    expect(getHistoryReplayNotice()).toBeNull();
  });

  it('keeps Undoing… across chained disk-backed steps and names both once all queued presses land', () => {
    vi.useFakeTimers();
    const harness = makeHarness(['Duplicate layer', 'Image size']);
    for (const command of harness.getHistory().undoStack) harness.spilled.add(command);

    harness.press('undo');
    harness.press('undo');
    vi.advanceTimersByTime(HISTORY_REPLAY_WAIT_SHOW_MS);
    const firstWaitingId = getHistoryReplayNotice()?.id;
    expect(formatHistoryReplayNotice(getHistoryReplayNotice()!)).toBe('Undoing…');

    // First step loads and runs; second step starts loading without dropping or re-publishing the wait notice.
    harness.finishLoad();
    expect(isHistoryReplayPending()).toBe(true);
    expect(getHistoryReplayNotice()?.id).toBe(firstWaitingId);

    harness.finishLoad();
    expect(isHistoryReplayPending()).toBe(false);
    expect(formatHistoryReplayNotice(getHistoryReplayNotice()!)).toBe('Undid Image size and Duplicate layer.');
  });

  it('does not show a two-step notice when a second press had no older step left to take', () => {
    vi.useFakeTimers();
    const harness = makeHarness(['Image size']);
    harness.spilled.add(harness.undoTop());

    harness.press('undo');
    harness.press('undo');
    vi.advanceTimersByTime(HISTORY_REPLAY_WAIT_SHOW_MS);
    harness.finishLoad();

    expect(harness.getHistory().undoStack).toHaveLength(0);
    expect(getHistoryReplayNotice()).toBeNull();
  });

  it('drops a visible waiting line immediately when reconciled after the wait is superseded', () => {
    vi.useFakeTimers();
    const harness = makeHarness(['Image size']);
    harness.spilled.add(harness.undoTop());

    harness.press('undo');
    vi.advanceTimersByTime(HISTORY_REPLAY_WAIT_SHOW_MS);
    expect(getHistoryReplayNotice()?.kind).toBe('waiting');

    harness.supersede();
    reconcileHistoryReplayWait();
    expect(getHistoryReplayNotice()).toBeNull();
    expect(isHistoryReplayPending()).toBe(false);
  });
});

describe('HistoryTransitionAnnouncer with slow spilled Undo', () => {
  it('announces Undoing… once, then names both steps once when a second press took an older step', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(8, 8, 'Photo'));
    store.commitCompletedResourceCommand('Duplicate layer', () => {}, () => {});
    const imageSize = spilledStep();
    store.commitCompletedResourceCommand('Image size', () => {}, () => {}, undefined, 1024, {
      spillController: imageSize.spill,
    });

    const seat = document.createElement('div');
    document.body.appendChild(seat);
    const { container } = render(
      createElement(
        EditorNoticeSeatContext.Provider,
        { value: seat },
        createElement(HistoryTransitionAnnouncer),
      ),
    );

    const liveRegion = () => container.querySelector('[role="status"]')!;
    const spoken = () => liveRegion().textContent?.replace(/\u200b/gu, '') ?? '';

    act(() => {
      useEditorStore.getState().undo('press');
    });
    expect(seat.querySelector('[data-history-replay-notice]')).toBeNull();
    expect(spoken()).toBe('');

    act(() => {
      vi.advanceTimersByTime(HISTORY_REPLAY_WAIT_SHOW_MS);
    });
    await waitFor(() => {
      expect(seat.querySelector('[data-history-replay-notice="waiting"]')?.textContent).toBe('Undoing…');
    });
    // Only the mounted live region carries role="status", so screen readers read the line once.
    expect(seat.querySelectorAll('[role="status"]')).toHaveLength(0);
    await waitFor(() => expect(spoken()).toBe('Undoing…'));

    // Second press while waiting: not dropped.
    act(() => {
      useEditorStore.getState().undo('press');
    });
    expect(spoken()).toBe('Undoing…');

    await act(async () => {
      imageSize.finish();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(seat.querySelector('[data-history-replay-notice="taken"]')?.textContent).toBe('Undid Image size and Duplicate layer.');
    });
    expect(seat.querySelectorAll('[role="status"]')).toHaveLength(0);
    await waitFor(() => expect(spoken()).toBe('Undid Image size and Duplicate layer.'));

    // An async memory-accounting refresh clones history without moving the cursor and must keep the line up.
    act(() => {
      const current = useEditorStore.getState().history;
      useEditorStore.setState({ history: { ...current, estimatedMemoryBytes: current.estimatedMemoryBytes + 1 } });
    });
    expect(seat.querySelector('[data-history-replay-notice="taken"]')?.textContent).toBe('Undid Image size and Duplicate layer.');

    // A subsequent real edit dismisses the previous multi-step line immediately.
    act(() => {
      useEditorStore.getState().commitCompletedResourceCommand('Add layer', () => {}, () => {});
    });
    expect(seat.querySelector('[data-history-replay-notice]')).toBeNull();

    seat.remove();
  });
});
