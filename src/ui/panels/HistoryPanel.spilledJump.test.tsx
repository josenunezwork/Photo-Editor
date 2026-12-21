// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import { createHistoryBookmark, persistHistoryBookmarks } from '@/lib/history/historyBookmarks';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CommandSpillController } from '@/state/history';
import { TooltipProvider } from '@/ui/primitives';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';

import { HistoryPanel } from './HistoryPanel';
import {
  HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE,
  HISTORY_TIMELINE_RETURN_REFUSED,
  HISTORY_TIMELINE_RETURN_UNCERTAIN,
} from './historyPanelCopy';

function spilledStep() {
  let resident = false;
  let finish!: () => void;
  const pending = new Promise<boolean>((resolve) => {
    finish = () => {
      resident = true;
      resolve(true);
    };
  });
  const hydrate = vi.fn(() => (resident ? Promise.resolve(true) : pending));
  const spill: CommandSpillController = {
    canSpill: () => resident,
    residentMemoryBytes: () => (resident ? 1024 : 0),
    needsHydration: () => !resident,
    beginSpill: async () => {
      resident = false;
      return true;
    },
    hydrate,
  };
  return { spill, hydrate, finish };
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useEditorStore.setState({
    hubOpen: false,
    zenMode: false,
    showPanels: true,
    experienceMode: 'pro',
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false },
  });
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  const state = useEditorStore.getState();
  if (state.opacityDraft) {
    state.cancelLayerOpacityChange(state.opacityDraft.token);
  }
  useEditorStore.getState().setDocument(null);
  localStorage.clear();
  vi.restoreAllMocks();
});

function renderPanel() {
  return render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <HistoryPanel />
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

describe('HistoryPanel jumps over spilled history and active drafts', () => {
  // DEFECT (src/ui/panels/useHistoryTimelineReturn.ts:238-255, src/state/editorStore.ts:5719-5745):
  // When returning to a paged document tab, history steps are spilled to disk.
  // Clicking an earlier row in HistoryPanel calls jumpToHistory(index), which
  // starts async hydration and returns synchronously before the cursor moves.
  // useHistoryTimelineReturn immediately evaluates the jump synchronously, sees
  // currentHistoryIndex !== index, and flashes a "refused" error notice
  // (HISTORY_TIMELINE_RETURN_REFUSED) even though hydration succeeds milliseconds
  // later and completes the jump.
  it('does not flash a refused error when jumping to a History row whose step is loading from disk', async () => {
    const step1 = spilledStep();
    const step2 = spilledStep();
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(8, 8, 'Paged photo'));
    store.commitCompletedResourceCommand('Stroke 1', () => undefined, () => undefined, undefined, 1024, {
      spillController: step1.spill,
    });
    store.commitCompletedResourceCommand('Stroke 2', () => undefined, () => undefined, undefined, 1024, {
      spillController: step2.spill,
    });

    renderPanel();
    const row0 = screen.getByRole('option', { name: /Stroke 1/i });
    fireEvent.click(row0);
    expect(step2.hydrate).toHaveBeenCalled();

    // Must not falsely tell the user the jump was refused while Stroke 2 is merely hydrating.
    expect(screen.queryByText((content) => content.includes(HISTORY_TIMELINE_RETURN_REFUSED))).toBeNull();

    act(() => {
      step2.finish();
    });
    await waitFor(() => {
      expect(useEditorStore.getState().history.undoStack.map((entry) => entry.label)).toEqual(['Stroke 1']);
    });
  });

  // The quiet path must not hide a lost step: when the load fails, the jump stops where it was and every step stays.
  it('keeps both steps and the cursor when the History row\'s step fails to load from disk', async () => {
    const step1 = spilledStep();
    let failLoad!: () => void;
    const failing = new Promise<boolean>((resolve) => { failLoad = () => resolve(false); });
    const step2 = { ...spilledStep(), hydrate: vi.fn(() => failing) };
    step2.spill = { ...step2.spill, hydrate: step2.hydrate };
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(8, 8, 'Paged photo'));
    store.commitCompletedResourceCommand('Stroke 1', () => undefined, () => undefined, undefined, 1024, {
      spillController: step1.spill,
    });
    store.commitCompletedResourceCommand('Stroke 2', () => undefined, () => undefined, undefined, 1024, {
      spillController: step2.spill,
    });

    renderPanel();
    fireEvent.click(screen.getByRole('option', { name: /Stroke 1/i }));
    expect(step2.hydrate).toHaveBeenCalled();
    await act(async () => { failLoad(); await failing; await Promise.resolve(); });

    const { history } = useEditorStore.getState();
    expect(history.undoStack.map((entry) => entry.label)).toEqual(['Stroke 1', 'Stroke 2']);
    expect(history.redoStack).toHaveLength(0);
  });

  // DEFECT (src/ui/panels/useHistorySnapshotWorkflow.ts:194-205):
  // Clicking a saved History Bookmark whose path crosses a spilled command
  // calls jumpToHistory() synchronously and immediately checks
  // `final.entryIndex !== currentHistoryIndex(after.history)`. Because hydration
  // is async, it immediately shows HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE even
  // though the jump finishes right after hydration resolves.
  it('does not report a Bookmark jump as refused when the target step is loading from disk', async () => {
    const step1 = spilledStep();
    const step2 = spilledStep();
    const store = useEditorStore.getState();
    const doc = createBlankDocument(8, 8, 'Paged bookmark');
    store.setDocument(doc);
    store.commitCompletedResourceCommand('Stroke 1', () => undefined, () => undefined, undefined, 1024, {
      spillController: step1.spill,
    });
    const created = createHistoryBookmark([], useEditorStore.getState().history, 'After stroke 1');
    expect(created.bookmark).not.toBeNull();
    persistHistoryBookmarks(doc.id, created.bookmarks);

    store.commitCompletedResourceCommand('Stroke 2', () => undefined, () => undefined, undefined, 1024, {
      spillController: step2.spill,
    });

    const { container } = renderPanel();
    const bookmarkButton = container.querySelector<HTMLButtonElement>(
      `[data-history-snapshot-id="${created.bookmark!.id}"]`,
    );
    expect(bookmarkButton).not.toBeNull();
    fireEvent.click(bookmarkButton!);
    expect(step2.hydrate).toHaveBeenCalled();

    expect(screen.queryByText((content) => content.includes(HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE))).toBeNull();

    act(() => {
      step2.finish();
    });
    await waitFor(() => {
      expect(useEditorStore.getState().history.undoStack.map((entry) => entry.label)).toEqual(['Stroke 1']);
    });
  });

  // DEFECT (src/state/editorStore.ts:5703-5756, src/ui/panels/useHistoryTimelineReturn.ts:242-255):
  // Clicking an earlier History row while an opacity slider draft is active causes
  // jumpToHistory() to invoke undo(), which silently commits the uncommitted
  // opacity draft (wiping any existing Redo steps!) and mutates the timeline
  // length, making useHistoryTimelineReturn report status="uncertain"
  // (HISTORY_TIMELINE_RETURN_UNCERTAIN) even though the user only clicked a row.
  it.fails('does not wipe Redo or report an uncertain timeline when clicking an earlier History row during an active opacity draft', () => {
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(8, 8, 'Opacity draft jump'));
    const layerId = useEditorStore.getState().activeLayerId!;
    store.setLayerName(layerId, 'Step 1');
    store.setLayerName(layerId, 'Step 2');
    store.undo(); // cursor at Step 1 (index 0), Step 2 is in Redo

    const draft = store.beginLayerOpacityChange(layerId);
    expect(draft.status).toBe('started');
    if (draft.status !== 'started') return;
    store.previewLayerOpacity(draft.token, 0.4);

    renderPanel();
    const openingRow = screen.getByRole('option', { name: new RegExp(HISTORY_BASELINE_LABEL, 'i') });
    fireEvent.click(openingRow);

    // Clicking an earlier row during an active draft should either cleanly block
    // like effectDraft or settle without reporting an uncertain timeline corruption
    // and without destroying the Step 2 redo entry.
    expect(screen.queryByText((content) => content.includes(HISTORY_TIMELINE_RETURN_UNCERTAIN))).toBeNull();
    expect(useEditorStore.getState().history.redoStack.some((entry) => entry.label === 'Rename layer')).toBe(true);
  });
});
