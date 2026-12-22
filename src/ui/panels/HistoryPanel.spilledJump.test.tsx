// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import { createHistoryBookmark, persistHistoryBookmarks } from '@/lib/history/historyBookmarks';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CommandSpillController } from '@/state/history';
import { TooltipProvider } from '@/ui/primitives';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { BOOKMARK_RETURN_REVIEW_COPY as REVIEW_COPY } from './history-return-lazy/bookmarkReturnReviewCopy';
import { HISTORY_BOOKMARK_RETURN_REVIEW_COPY, historyBookmarkReturnReviewLabel } from './historyBookmarkReturnReviewCopy';
import { HistoryPanel } from './HistoryPanel';
import {
  HISTORY_JUMP_WOULD_CLEAR_REDO,
  HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE,
  HISTORY_TIMELINE_RETURN_REFUSED,
  HISTORY_TIMELINE_RETURN_UNCERTAIN,
  historySnapshotJumpedToast,
} from './historyPanelCopy';

function spilledStep() {
  let resident = false;
  let finish!: () => void;
  let fail!: () => void;
  const pending = new Promise<boolean>((resolve) => {
    fail = () => resolve(false);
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
  return { spill, hydrate, finish, fail };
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

  /** Opening state, Step 1 (current), Step 2 in Redo, and an opacity change still in progress. */
  function openOpacityDraftOverRedo() {
    const store = useEditorStore.getState();
    const doc = createBlankDocument(8, 8, 'Opacity draft jump');
    store.setDocument(doc);
    const layerId = useEditorStore.getState().activeLayerId!;
    const created = createHistoryBookmark([], useEditorStore.getState().history, 'Opening');
    persistHistoryBookmarks(doc.id, created.bookmarks);
    store.setLayerName(layerId, 'Step 1');
    store.setLayerName(layerId, 'Step 2');
    store.undo();
    const draft = store.beginLayerOpacityChange(layerId);
    if (draft.status !== 'started') throw new Error('Expected an opacity draft.');
    store.previewLayerOpacity(draft.token, 0.4);
    return { token: draft.token, bookmark: created.bookmark! };
  }

  it('does not wipe Redo or report an uncertain timeline when clicking an earlier History row during an active opacity draft', () => {
    const { token } = openOpacityDraftOverRedo();
    const before = useEditorStore.getState();

    renderPanel();
    const openingRow = () => screen.getByRole('option', { name: new RegExp(HISTORY_BASELINE_LABEL, 'i') });
    fireEvent.click(openingRow());

    expect(screen.queryByText((content) => content.includes(HISTORY_TIMELINE_RETURN_UNCERTAIN))).toBeNull();
    expect(screen.getAllByText((content) => content.includes(HISTORY_JUMP_WOULD_CLEAR_REDO)).length).toBeGreaterThan(0);
    const held = useEditorStore.getState();
    expect(held.history).toBe(before.history);
    expect(held.history.redoStack.some((entry) => entry.label === 'Rename layer')).toBe(true);
    expect(held.document).toBe(before.document);
    expect(held.opacityDraft).toBe(before.opacityDraft);

    // Cancelling, as the notice says, lets the same click arrive with every Redo step kept.
    act(() => { useEditorStore.getState().cancelLayerOpacityChange(token); });
    fireEvent.click(openingRow());
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(2);
    expect(screen.queryByText((content) => content.includes(HISTORY_JUMP_WOULD_CLEAR_REDO))).toBeNull();
  });

  it('does not blame Redo when an unmoved opacity draft dropped a jump that was loading', async () => {
    const step = spilledStep();
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(8, 8, 'Unmoved draft during a load'));
    const layerId = useEditorStore.getState().activeLayerId!;
    store.setLayerName(layerId, 'Step 1');
    store.commitCompletedResourceCommand('Stroke 2', () => undefined, () => undefined, undefined, 1024, {
      spillController: step.spill,
    });
    store.setLayerName(layerId, 'Step 3');
    store.undo();
    const before = useEditorStore.getState().history;

    renderPanel();
    fireEvent.click(screen.getByRole('option', { name: new RegExp(HISTORY_BASELINE_LABEL, 'i') }));
    expect(step.hydrate).toHaveBeenCalled();
    act(() => { expect(store.beginLayerOpacityChange(layerId).status).toBe('started'); });
    act(() => { step.finish(); });

    // Settling an unmoved draft adds no step, so going back would keep Redo.
    await waitFor(() => {
      expect(screen.getAllByText((content) => content.includes(HISTORY_TIMELINE_RETURN_REFUSED)).length).toBeGreaterThan(0);
    });
    expect(screen.queryByText((content) => content.includes(HISTORY_JUMP_WOULD_CLEAR_REDO))).toBeNull();
    expect(useEditorStore.getState().history).toBe(before);
  });

  it('says why a Bookmark jump was held back during an active opacity draft', () => {
    const { bookmark } = openOpacityDraftOverRedo();
    const before = useEditorStore.getState().history;
    const { container } = renderPanel();
    fireEvent.click(container.querySelector<HTMLButtonElement>(`[data-history-snapshot-id="${bookmark.id}"]`)!);
    expect(screen.getAllByText((content) => content.includes(HISTORY_JUMP_WOULD_CLEAR_REDO)).length).toBeGreaterThan(0);
    expect(useEditorStore.getState().history).toBe(before);
  });
});

describe('Preview the return over spilled history', () => {
  const showToast = vi.fn();
  const labels = () => useEditorStore.getState().history.undoStack.map((entry) => entry.label);

  function ToastActions() {
    const { setActions } = useCanvasActionsRegistry();
    useEffect(() => { setActions({ showToast, captureHistoryThumbnail: async () => null } as unknown as CanvasActions); }, [setActions]);
    return null;
  }

  /** Stroke 1 (bookmarked), then Stroke 2 on disk, with Preview the return open on the bookmark. */
  async function openReview() {
    showToast.mockClear();
    const step = spilledStep();
    const store = useEditorStore.getState();
    const doc = createBlankDocument(8, 8, 'Paged return');
    store.setDocument(doc);
    store.commitCompletedResourceCommand('Stroke 1', () => undefined, () => undefined);
    const created = createHistoryBookmark([], useEditorStore.getState().history, 'Sky tone');
    persistHistoryBookmarks(doc.id, created.bookmarks);
    store.commitCompletedResourceCommand('Stroke 2', () => undefined, () => undefined, undefined, 1024, {
      spillController: step.spill,
    });
    render(
      <TooltipProvider><CanvasActionsProvider><ToastActions /><HistoryPanel /></CanvasActionsProvider></TooltipProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More actions for bookmark Sky tone' }));
    await user.click(await screen.findByRole('menuitem', { name: historyBookmarkReturnReviewLabel('Sky tone') }));
    const submit = await screen.findByRole('button', { name: REVIEW_COPY.submit });
    await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBe('false'));
    return { step, submit };
  }

  it('waits for the steps to load, then reports that the bookmark was reached', async () => {
    const { step, submit } = await openReview();
    fireEvent.click(submit);
    expect(step.hydrate).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(REVIEW_COPY.refused)).toBeNull();
    expect(screen.getByText(REVIEW_COPY.pending)).toBeTruthy();

    // Neither a second press nor Review Current History may disturb the return that is under way.
    const refresh = screen.getByRole('button', { name: REVIEW_COPY.refresh });
    expect(refresh.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(refresh);
    fireEvent.click(submit);
    expect(step.hydrate).toHaveBeenCalledTimes(1);
    expect(screen.getByText(REVIEW_COPY.pending)).toBeTruthy();
    expect(labels()).toEqual(['Stroke 1', 'Stroke 2']);

    act(() => { step.finish(); });
    expect(await screen.findByText(REVIEW_COPY.confirmed)).toBeTruthy();
    expect(screen.queryByText(REVIEW_COPY.pending)).toBeNull();
    expect(labels()).toEqual(['Stroke 1']);
    expect(showToast).not.toHaveBeenCalled();

    // The settled visit is released, so the same bookmark can be reviewed again.
    fireEvent.click(refresh);
    expect(submit.getAttribute('aria-disabled')).toBe('false');
    expect(screen.getByText(REVIEW_COPY.already)).toBeTruthy();
  });

  it('reports a refusal only once the load has failed, and leaves History alone', async () => {
    const { step, submit } = await openReview();
    fireEvent.click(submit);
    expect(screen.queryByText(REVIEW_COPY.refused)).toBeNull();
    act(() => { step.fail(); });
    expect(await screen.findByText(REVIEW_COPY.refused)).toBeTruthy();
    expect(labels()).toEqual(['Stroke 1', 'Stroke 2']);
  });

  it('does not claim the bookmark was reached when an edit during the load stopped the return', async () => {
    const { step, submit } = await openReview();
    fireEvent.click(submit);
    act(() => { useEditorStore.getState().commitCompletedResourceCommand('Stroke 3', () => undefined, () => undefined); });
    expect(screen.getByText(REVIEW_COPY.pending)).toBeTruthy();
    act(() => { step.finish(); });
    expect(await screen.findByText(REVIEW_COPY.unconfirmed)).toBeTruthy();
    expect(labels()).toEqual(['Stroke 1', 'Stroke 2', 'Stroke 3']);
  });

  it('says where the photo went when the preview was closed during the load', async () => {
    const { step, submit } = await openReview();
    fireEvent.click(submit);
    fireEvent.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_RETURN_REVIEW_COPY.close }));
    expect(screen.queryByRole('button', { name: REVIEW_COPY.submit })).toBeNull();
    act(() => { step.finish(); });
    await waitFor(() => expect(labels()).toEqual(['Stroke 1']));
    expect(showToast).toHaveBeenCalledWith(historySnapshotJumpedToast('Sky tone'), 'success');
    expect(screen.queryByRole('button', { name: REVIEW_COPY.submit })).toBeNull();
  });

  it('says nothing about a photo that was left during the load', async () => {
    const { step, submit } = await openReview();
    fireEvent.click(submit);
    act(() => { useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Another photo')); });
    await act(async () => { step.finish(); await Promise.resolve(); });
    expect(showToast).not.toHaveBeenCalled();
    expect(screen.queryByText((content) => content.includes(HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE))).toBeNull();
  });
});
