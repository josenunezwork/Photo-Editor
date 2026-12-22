// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect, type ReactNode } from 'react';

import {
  HISTORY_FIND_ENTRY_THRESHOLD,
  HistoryPanel,
  HistoryRow,
  historyRowPropsAreEqual,
  historySnapshotCreatedToast,
  historySnapshotDeletedToast,
  historySnapshotRenamedToast,
  installHistoryRowAnnotationSourceV1,
} from './HistoryPanel';
import {
  HISTORY_BOOKMARKS_HEADING,
  HISTORY_BOOKMARK_CREATE_SUBMIT,
  HISTORY_BOOKMARK_COUNT_SHOWN_FROM,
  HISTORY_BOOKMARK_CREATE_TITLE,
  HISTORY_BOOKMARK_RENAME_SUBMIT,
  HISTORY_BOOKMARK_RENAME_TITLE,
  HISTORY_CLEAR_LABEL,
  HISTORY_COPY_SUMMARY_LABEL,
  HISTORY_RECORD_HINT,
  HISTORY_RECORD_NO_DOCUMENT_HINT,
  HISTORY_FIND_LABEL,
  HISTORY_MORE_ACTIONS_LABEL,
  HISTORY_SEARCH_LABEL,
  HISTORY_SEARCH_RESULT_HINT,
  HISTORY_TIMELINE_LABEL,
  HISTORY_FOOTER_REDO_LABEL,
  HISTORY_FOOTER_UNDO_LABEL,
  HISTORY_MEMORY_SHARE_SHOWN_FROM,
  HISTORY_SNAPSHOT_BOUNDARY,
  HISTORY_SNAPSHOT_CREATE_LABEL,
  HISTORY_SNAPSHOT_EMPTY_BODY,
  HISTORY_SNAPSHOT_EXPLAINER,
  HISTORY_SNAPSHOT_JUMP_UNCONFIRMED_NOTICE,
  HISTORY_SNAPSHOT_RENAME_UNAVAILABLE_NOTICE,
  HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE,
  HISTORY_SNAPSHOT_REVIEW_STALE_NOTICE,
  HISTORY_SNAPSHOT_REFRESH_LABEL,
  HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE,
  HISTORY_SNAPSHOT_STATE_LABEL,
  HISTORY_TIMELINE_RETURN_STALE,
  historyBookmarkDeleteLabel,
  historyBookmarkRenameLabel,
  historySnapshotRevealLabel,
} from './historyPanelCopy';
import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import { createHistoryBookmark, persistHistoryBookmarks, reconcileHistoryBookmarks, type HistoryBookmark } from '@/lib/history/historyBookmarks';
import { createHistoryState } from '@/state/history';
import { HISTORY_MEMORY_RELEASE_WARNING, historyMemoryUsageMeta } from '@/lib/history/historySummary';
import { HISTORY_RECIPE_WORKFLOW_COPY } from './historyRecipeWorkflowCopy';
import { TooltipProvider } from '@/ui/primitives';
import { addLayer, createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { HISTORY_BOOKMARK_RETURN_REVIEW_COPY, historyBookmarkReturnReviewLabel } from './historyBookmarkReturnReviewCopy';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';


function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false } });
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

function stubTimelineGeometry() {
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
    if (this.getAttribute('aria-label') === 'History timeline') {
      const top = -((this.closest('[data-essential-panel-scroll]') as HTMLElement | null)?.scrollTop ?? 0);
      return { bottom: top + 120, height: 120, left: 0, right: 200, top, width: 200, x: 0, y: top, toJSON: () => ({}) };
    }

    const index = this.getAttribute('data-history-index');
    if (index !== null) {
      const timeline = this.closest('[aria-label="History timeline"]') as HTMLElement | null;
      const outer = (this.closest('[data-essential-panel-scroll]') as HTMLElement | null)?.scrollTop ?? 0;
      const top = (Number(index) + 1) * 40 - (timeline?.scrollTop ?? 0) - outer;
      return { bottom: top + 40, height: 40, left: 0, right: 200, top, width: 200, x: 0, y: top, toJSON: () => ({}) };
    }

    return original.call(this);
  });
}

/** A timeline shorter than the Find threshold keeps search one click away; this is that click. */
function revealHistoryFind(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: HISTORY_FIND_LABEL }));
  return screen.getByRole('searchbox', { name: HISTORY_SEARCH_LABEL });
}

function addHistoryCommands(count: number) {
  act(() => {
    for (let index = 0; index < count; index += 1) {
      useEditorStore.getState().commitCompletedResourceCommand(
        'Paint ' + index.toString(),
        () => undefined,
        () => undefined,
      );
    }
  });
}

describe('HistoryRow visual scrub interaction', () => {
  it('previews on hover without activating from focus alone', () => {
    const onPreview = vi.fn();
    const onPreviewClear = vi.fn();
    const onRequestThumbnail = vi.fn();
    const onRowFocus = vi.fn();
    render(
      <TooltipProvider>
        <HistoryRow
        annotation={null}
        command={null}
        currentIndex={1}
        focusable
        index={0}
        label="Brush stroke"
        onJump={() => undefined}
        onFocus={onRowFocus}
        onKeyDown={() => undefined}
        onPreview={onPreview}
        onPreviewClear={onPreviewClear}
        onRequestThumbnail={onRequestThumbnail}
        thumbnail={null}
        thumbnailKey="test-command"
        thumbnailStatus="placeholder"
        />
      </TooltipProvider>,
    );

    const row = screen.getByRole('option', { name: /undo to this step: Brush stroke/i });
    fireEvent.mouseEnter(row);
    fireEvent.mouseLeave(row);
    fireEvent.focus(row);
    fireEvent.blur(row);

    expect(onRequestThumbnail).toHaveBeenCalledOnce();
    expect(onPreview).toHaveBeenCalledWith(0, 'test-command', 'Brush stroke');
    expect(onPreviewClear).toHaveBeenCalledOnce();
    expect(onRowFocus).toHaveBeenCalledOnce();
    // The row, not the parent, knows which index and key it renders.
    expect(onRowFocus).toHaveBeenCalledWith(0, 'test-command');
  });

  it.each([
    ['Enter', '{Enter}'],
    ['Space', ' '],
  ])('previews and jumps only after explicit %s activation', async (_keyName, key) => {
    const onJump = vi.fn();
    const onPreview = vi.fn();
    const onPreviewClear = vi.fn();
    const onRequestThumbnail = vi.fn();
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <HistoryRow
          annotation={null}
          command={null}
          currentIndex={1}
          focusable
          index={0}
          label="Brush stroke"
          onJump={onJump}
          onFocus={() => undefined}
          onKeyDown={() => undefined}
          onPreview={onPreview}
          onPreviewClear={onPreviewClear}
          onRequestThumbnail={onRequestThumbnail}
          thumbnail={null}
          thumbnailKey="test-command"
          thumbnailStatus="placeholder"
        />
      </TooltipProvider>,
    );

    const row = screen.getByRole('option', { name: /undo to this step: Brush stroke/i });
    row.focus();
    expect(onRequestThumbnail).not.toHaveBeenCalled();
    expect(onPreview).not.toHaveBeenCalled();

    await user.keyboard(key);

    expect(onRequestThumbnail).toHaveBeenCalledOnce();
    expect(onPreview).toHaveBeenCalledWith(0, 'test-command', 'Brush stroke');
    expect(onPreviewClear).toHaveBeenCalledOnce();
    expect(onJump).toHaveBeenCalledOnce();
    expect(onJump).toHaveBeenCalledWith(0);
  });

  it('keeps a captured thumbnail when the history panel closes and reopens', async () => {
    const captureHistoryThumbnail = vi.fn(async () => ({ dataUrl: 'data:image/png;base64,history-thumb' }));
    const actions = {
      captureHistoryThumbnail,
      previewHistorySnapshot: vi.fn(),
    } as unknown as CanvasActions;
    const document = createBlankDocument(8, 8, 'Panel cache lifetime');
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    const view = render(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}>
          <TooltipProvider><HistoryPanel /></TooltipProvider>
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    await waitFor(() => expect(captureHistoryThumbnail).toHaveBeenCalledOnce());
    await waitFor(() => expect(view.container.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,history-thumb'));

    view.rerender(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}><TooltipProvider><div /></TooltipProvider></ActionsRegistrar>
      </CanvasActionsProvider>,
    );
    view.rerender(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}>
          <TooltipProvider><HistoryPanel /></TooltipProvider>
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    await waitFor(() => expect(view.container.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,history-thumb'));
    expect(captureHistoryThumbnail).toHaveBeenCalledOnce();
  });

  it('drops the previous document cache when the active document changes', async () => {
    const first = createBlankDocument(8, 8, 'First cache document');
    useEditorStore.getState().setDocument(first);
    const cache = useEditorStore.getState().historyThumbnailCache;
    cache.request('first-entry', async () => ({ dataUrl: 'data:image/png;base64,first' }));
    await waitFor(() => expect(cache.status('first-entry')).toBe('ready'));

    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Second cache document'));

    expect(cache.status('first-entry')).toBe('placeholder');
    expect(cache.memoryBytes).toBe(0);
    expect(useEditorStore.getState().historyThumbnailCache).not.toBe(cache);
  });

  it('clears the document cache with history', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Clear cache history'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    const cache = useEditorStore.getState().historyThumbnailCache;
    cache.request('current-entry', async () => ({ dataUrl: 'data:image/png;base64,current' }));
    await waitFor(() => expect(cache.status('current-entry')).toBe('ready'));

    useEditorStore.getState().clearHistory();

    expect(cache.status('current-entry')).toBe('placeholder');
    expect(cache.memoryBytes).toBe(0);
  });

  it('keeps the filtered empty-state action outside listbox semantics', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Filtered history timeline'));
    for (let index = 1; index <= 2; index += 1) {
      useEditorStore.getState().commitCompletedResourceCommand(
        'Command ' + index.toString(),
        () => undefined,
        () => undefined,
      );
    }
    const user = userEvent.setup();

    render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );

    expect(screen.getByRole('listbox', { name: 'History timeline' })).toBeDefined();
    await user.type(revealHistoryFind(), 'missing state');

    expect(screen.queryByRole('listbox', { name: 'History timeline' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Clear Search' }));
    expect(screen.getByRole('listbox', { name: 'History timeline' })).toBeDefined();
  });

  it('keeps Clear filters available when clearing history leaves a matching baseline', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Filtered baseline'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    const user = userEvent.setup();
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.type(revealHistoryFind(), HISTORY_BASELINE_LABEL);
    await user.click(screen.getByRole('button', { name: HISTORY_MORE_ACTIONS_LABEL }));
    await user.click(await screen.findByRole('menuitem', { name: 'Clear 1 step from history' }));
    await user.click(await screen.findByRole('button', { name: 'Clear History' }));

    expect(screen.getByText(HISTORY_BASELINE_LABEL)).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Clear history filters' }));
    expect(screen.getByText(HISTORY_BASELINE_LABEL)).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear history filters' })).toBeNull();
  });

  it('resets the roving tab stop to the current state when the document changes', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'First roving document'));
    useEditorStore.getState().commitCompletedResourceCommand('First edit 1', () => undefined, () => undefined);
    useEditorStore.getState().commitCompletedResourceCommand('First edit 2', () => undefined, () => undefined);

    render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );

    const earlier = screen.getByRole('option', { name: 'Undo to this step: First edit 1' });
    fireEvent.focus(earlier);
    expect(earlier.tabIndex).toBe(0);
    fireEvent.focus(revealHistoryFind());

    act(() => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Second roving document'));
      useEditorStore.getState().commitCompletedResourceCommand('Second edit 1', () => undefined, () => undefined);
      useEditorStore.getState().commitCompletedResourceCommand('Second edit 2', () => undefined, () => undefined);
    });

    const timeline = screen.getByRole('listbox', { name: 'History timeline' });
    const current = within(timeline).getByRole('option', { name: 'Current step: Second edit 2' });
    expect(current.tabIndex).toBe(0);
    expect(within(timeline).getAllByRole('option').filter((option) => option.tabIndex === 0)).toHaveLength(1);
  });

  it('does not reuse a focused numeric index after the history branches', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Branching roving document'));
    useEditorStore.getState().commitCompletedResourceCommand('Original edit 1', () => undefined, () => undefined);
    useEditorStore.getState().commitCompletedResourceCommand('Original edit 2', () => undefined, () => undefined);
    useEditorStore.getState().commitCompletedResourceCommand('Original edit 3', () => undefined, () => undefined);

    render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );

    fireEvent.focus(screen.getByRole('option', { name: 'Undo to this step: Original edit 2' }));
    fireEvent.focus(revealHistoryFind());
    act(() => {
      useEditorStore.getState().jumpToHistory(0);
      useEditorStore.getState().commitCompletedResourceCommand('Branch edit 2', () => undefined, () => undefined);
      useEditorStore.getState().commitCompletedResourceCommand('Branch edit 3', () => undefined, () => undefined);
    });

    const timeline = screen.getByRole('listbox', { name: 'History timeline' });
    expect(within(timeline).getByRole('option', { name: 'Current step: Branch edit 3' }).tabIndex).toBe(0);
    expect(within(timeline).getByRole('option', { name: 'Undo to this step: Branch edit 2' }).tabIndex).toBe(-1);
  });

  it('keeps DOM focus on the same command when the capped history shifts its index', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Trimmed roving document'));
    useEditorStore.setState((state) => ({ history: { ...state.history, maxDepth: 120 } }));
    for (let index = 1; index <= 120; index += 1) {
      useEditorStore.getState().commitCompletedResourceCommand(
        'Trim command ' + index.toString(),
        () => undefined,
        () => undefined,
      );
    }

    render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );

    const focused = screen.getByRole('option', { name: 'Undo to this step: Trim command 119' });
    fireEvent.focus(focused);
    act(() => {
      useEditorStore.getState().commitCompletedResourceCommand('Trim command 121', () => undefined, () => undefined);
    });

    const retained = screen.getByRole('option', { name: 'Undo to this step: Trim command 119' });
    expect(document.activeElement).toBe(retained);
    expect(retained.tabIndex).toBe(0);

    const search = screen.getByRole('searchbox', { name: 'Search history' });
    search.focus();
    act(() => {
      useEditorStore.getState().commitCompletedResourceCommand('Trim command 122', () => undefined, () => undefined);
    });
    expect(document.activeElement).toBe(search);
  });

  it('does not restore timeline focus after an option genuinely blurs to the document', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Blurred roving document'));
    useEditorStore.getState().commitCompletedResourceCommand('Blur edit 1', () => undefined, () => undefined);
    useEditorStore.getState().commitCompletedResourceCommand('Blur edit 2', () => undefined, () => undefined);

    render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );

    const option = screen.getByRole('option', { name: 'Undo to this step: Blur edit 1' });
    option.focus();
    await act(async () => {
      option.blur();
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(document.body);

    act(() => {
      useEditorStore.getState().commitCompletedResourceCommand('Blur edit 3', () => undefined, () => undefined);
    });
    expect(document.activeElement).toBe(document.body);
  });

  it('keeps the 121-state timeline to one roving tab stop without previewing on navigation', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Roving history timeline'));
    for (let index = 1; index <= 120; index += 1) {
      useEditorStore.getState().commitCompletedResourceCommand(
        'Command ' + index.toString(),
        () => undefined,
        () => undefined,
      );
    }
    const cache = useEditorStore.getState().historyThumbnailCache;
    const schedule = vi.spyOn(cache, 'schedule').mockImplementation(() => undefined);
    vi.spyOn(cache, 'thumbnail').mockReturnValue({
      dataUrl: 'data:image/png;base64,history-preview',
      memoryBytes: 76,
    });
    const previewHistorySnapshot = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(),
      previewHistorySnapshot,
    } as unknown as CanvasActions;
    const user = userEvent.setup();

    render(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}>
          <TooltipProvider><HistoryPanel /></TooltipProvider>
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    const timeline = screen.getByRole('listbox', { name: 'History timeline' });
    const options = within(timeline).getAllByRole('option');
    expect(options).toHaveLength(121);
    expect(options.filter((option) => option.tabIndex === 0)).toHaveLength(1);
    const current = within(timeline).getByRole('option', { name: 'Current step: Command 120' });
    expect(current.tabIndex).toBe(0);
    current.focus();
    fireEvent.keyDown(current, { key: 'ArrowUp' });

    const previous = within(timeline).getByRole('option', { name: 'Undo to this step: Command 119' });
    expect(document.activeElement).toBe(previous);
    expect(previous.tabIndex).toBe(0);

    fireEvent.keyDown(previous, { key: 'Home' });
    const first = within(timeline).getByRole('option', { name: 'Undo to this step: ' + HISTORY_BASELINE_LABEL });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    const second = within(timeline).getByRole('option', { name: 'Undo to this step: Command 1' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: 'End' });
    expect(document.activeElement).toBe(current);
    fireEvent.keyDown(current, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(previous);
    expect(within(timeline).getAllByRole('option').filter((option) => option.tabIndex === 0)).toHaveLength(1);
    expect(schedule).toHaveBeenCalledOnce();
    expect(previewHistorySnapshot).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');

    expect(schedule.mock.calls.length).toBeGreaterThan(1);
    expect(previewHistorySnapshot).toHaveBeenNthCalledWith(1, {
      dataUrl: 'data:image/png;base64,history-preview',
      label: 'Command 119',
    });
    expect(previewHistorySnapshot).toHaveBeenNthCalledWith(2, null);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(119);
  });
});

describe('History timeline follow intent', () => {
  it.each([[20, 240], [160, 200]])('respects an outer dock scroll of %i while following only visible current rows', (scroll, expected) => {
    stubTimelineGeometry();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Outer history scroll'));
    const { container } = render(<div data-essential-panel-scroll="history"><CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider></div>);
    const outer = container.firstElementChild as HTMLElement;
    vi.spyOn(outer, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 120, height: 120 } as DOMRect);
    const timeline = screen.getByRole('listbox', { name: 'History timeline' }) as HTMLElement;
    addHistoryCommands(7);
    expect(timeline.scrollTop).toBe(200);
    outer.scrollTop = scroll;
    fireEvent.scroll(outer);
    addHistoryCommands(1);
    expect(timeline.scrollTop).toBe(expected);
    expect(outer.scrollTop).toBe(scroll);
  });

  it('waits for reveal before scrolling a force-mounted tab and keeps focus on its opener', () => {
    stubTimelineGeometry();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Hidden history'));
    const view = (active: boolean) => <CanvasActionsProvider><TooltipProvider><HistoryPanel active={active} /></TooltipProvider></CanvasActionsProvider>;
    const { rerender } = render(view(false));
    const timeline = screen.getByRole('listbox', { name: 'History timeline' }) as HTMLDivElement;
    const reveal = vi.fn();
    const current = () => timeline.querySelector('[aria-current="step"]') as HTMLElement;
    addHistoryCommands(7);
    current().scrollIntoView = reveal;
    expect(timeline.scrollTop).toBe(0);
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();

    rerender(view(true));
    expect(timeline.scrollTop).toBe(200);
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(document.activeElement).toBe(opener);

    timeline.scrollTop = 0;
    fireEvent.scroll(timeline);
    rerender(view(false));
    addHistoryCommands(1);
    rerender(view(true));
    expect(timeline.scrollTop).toBe(0);
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('reveals the current row until a deliberate scroll leaves it out of view', () => {
    stubTimelineGeometry();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Long history'));
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    const timeline = screen.getByRole('listbox', { name: 'History timeline' }) as HTMLDivElement;

    addHistoryCommands(7);
    expect(timeline.scrollTop).toBe(200);

    timeline.scrollTop = 0;
    fireEvent.scroll(timeline);
    addHistoryCommands(1);
    expect(timeline.scrollTop).toBe(0);
  });

  it('resumes following after a filter is cleared if the user did not scroll away', async () => {
    stubTimelineGeometry();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Filtered long history'));
    const user = userEvent.setup();
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    const timeline = screen.getByRole('listbox', { name: 'History timeline' }) as HTMLDivElement;

    addHistoryCommands(7);
    expect(timeline.scrollTop).toBe(200);
    fireEvent.change(revealHistoryFind(), { target: { value: 'Paint' } });
    addHistoryCommands(1);
    expect(timeline.scrollTop).toBe(200);

    await user.click(screen.getByRole('button', { name: 'Clear history filters' }));
    expect(timeline.scrollTop).toBe(240);
  });
});

describe('H9-3 — the timeline does not re-render on a revision bump', () => {
  const ROW_PROPS = {
    annotation: null as { accessibleSuffix: string; badge: string } | null,
    command: null,
    currentIndex: 1,
    focusable: true,
    index: 0,
    label: 'Brightness',
    onJump: () => undefined,
    onFocus: () => undefined,
    onKeyDown: () => undefined,
    onPreview: () => undefined,
    onPreviewClear: () => undefined,
    onRequestThumbnail: () => undefined,
    thumbnail: null,
    thumbnailKey: 'test-command',
    thumbnailStatus: 'placeholder' as const,
  };

  function installTimeline(name: string, commandCount: number) {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, name));
    for (let index = 1; index <= commandCount; index += 1) {
      useEditorStore.getState().commitCompletedResourceCommand(
        'Command ' + index.toString(),
        () => undefined,
        () => undefined,
      );
    }
  }

  function renderPanel() {
    return render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );
  }

  it('does not re-render the timeline when only the document revision changes', () => {
    installTimeline('Revision bump timeline', 4);
    renderPanel();
    const cache = useEditorStore.getState().historyThumbnailCache;
    const lookups = vi.spyOn(cache, 'thumbnail');
    lookups.mockClear();

    const current = useEditorStore.getState().document!;
    act(() => {
      useEditorStore.getState().previewDocument({ ...current, revision: current.revision + 1 });
    });

    // The parent calls thumbnail() once per row per render, so zero calls proves no re-render.
    expect(lookups).not.toHaveBeenCalled();
  });

  it('keeps the thumbnail lookup on the render path so cache recency stays timeline order', () => {
    installTimeline('Recency order timeline', 3);
    const cache = useEditorStore.getState().historyThumbnailCache;
    const lookups = vi.spyOn(cache, 'thumbnail');

    renderPanel();

    const keys = screen.getAllByRole('option').map((row) => row.dataset.historyKey);
    expect(keys.length).toBeGreaterThanOrEqual(3);
    // thumbnail() mutates LRU insertion order on read, so the order of these calls IS the eviction
    // order and must stay timeline order. Hoisting the lookup behind the row memo breaks this.
    expect(lookups.mock.calls.slice(0, keys.length).map(([key]) => key)).toEqual(keys);
  });

  it('treats a freshly minted identical annotation as an unchanged row', () => {
    expect(historyRowPropsAreEqual(
      { ...ROW_PROPS, annotation: Object.freeze({ accessibleSuffix: 'Agent edit', badge: 'Agent' }) },
      { ...ROW_PROPS, annotation: Object.freeze({ accessibleSuffix: 'Agent edit', badge: 'Agent' }) },
    )).toBe(true);
    expect(historyRowPropsAreEqual(
      { ...ROW_PROPS, annotation: Object.freeze({ accessibleSuffix: 'Agent edit', badge: 'Agent' }) },
      { ...ROW_PROPS, annotation: Object.freeze({ accessibleSuffix: 'Agent edit', badge: 'Human' }) },
    )).toBe(false);
  });

  it('re-renders a row whose phase changed', () => {
    expect(historyRowPropsAreEqual(ROW_PROPS, { ...ROW_PROPS, currentIndex: 0 })).toBe(false);
  });

  it('installs HistoryRow as a memo around that exact comparator', () => {
    expect((HistoryRow as unknown as { compare?: unknown }).compare).toBe(historyRowPropsAreEqual);
  });
});

describe('h1 — the recipe refusal stays reachable', () => {
  const RECIPE_NAME = /Save These Steps/;

  function renderPanel() {
    return render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );
  }

  async function openMoreActions(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    await user.click(screen.getByRole('button', { name: HISTORY_MORE_ACTIONS_LABEL }));
    return screen.findByRole('menuitem', { name: RECIPE_NAME });
  }

  it('keeps Undo and Redo standing alone and holds Record recipe, Copy summary and Clear history in the overflow', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Overflow seat'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    const user = userEvent.setup();
    renderPanel();

    expect(screen.queryByRole('button', { name: RECIPE_NAME })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy history summary' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Clear 1 step/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Undo/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /redo/i })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: HISTORY_MORE_ACTIONS_LABEL }));
    expect(await screen.findByRole('menuitem', { name: RECIPE_NAME })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Copy history summary' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^Clear 1 step/ })).toBeTruthy();
  });

  it('keeps the recipe refusal reachable when there is nothing to record', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Empty recipe timeline'));
    const user = userEvent.setup();
    renderPanel();

    const item = await openMoreActions(user);
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.getAttribute('aria-label')).toContain('Make an edit before saving steps');
    expect(within(item).getByText('Make an edit before saving steps')).toBeTruthy();
    // Radix's own `disabled` would skip the row in keyboard navigation.
    await user.keyboard('{End}{Home}');
    expect(globalThis.document.activeElement).toBe(item);
  });

  it('does not open the recorder from the refused control', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Refused recorder'));
    const user = userEvent.setup();
    renderPanel();

    await user.click(await openMoreActions(user));

    expect(screen.queryByRole('dialog')).toBeNull();
    // The refusal keeps the menu open, so its reason stays on screen.
    expect(screen.getByRole('menuitem', { name: RECIPE_NAME })).toBeTruthy();
  });

  it('opens the recorder once an edit exists', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Recordable timeline'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    const user = userEvent.setup();
    renderPanel();

    const item = await openMoreActions(user);
    expect(item.getAttribute('aria-disabled')).toBeNull();
    expect(item.getAttribute('aria-label')).toBe(HISTORY_RECIPE_WORKFLOW_COPY.title);
    await user.click(item);

    await waitFor(() => expect(screen.getByRole('dialog')).toBeDefined());
  });
});

describe('Find in History below the threshold', () => {
  function renderWithEntries(commandCount: number, name = 'Find threshold') {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, name));
    for (let index = 1; index <= commandCount; index += 1) {
      useEditorStore.getState().commitCompletedResourceCommand(
        'Paint ' + index.toString(),
        () => undefined,
        () => undefined,
      );
    }
    return render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
  }

  it('closes an empty Find on Escape and returns to its button', () => {
    renderWithEntries(HISTORY_FIND_ENTRY_THRESHOLD - 2);
    const box = revealHistoryFind();
    fireEvent.change(box, { target: { value: 'x' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.getByRole('button', { name: HISTORY_FIND_LABEL }).getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: HISTORY_FIND_LABEL }));
  });

  it('hides search and the kind chips one entry below the threshold, behind one Find control', () => {
    // The initial state is an entry too, so THRESHOLD - 2 commands is THRESHOLD - 1 entries.
    renderWithEntries(HISTORY_FIND_ENTRY_THRESHOLD - 2);
    expect(screen.getAllByRole('option')).toHaveLength(HISTORY_FIND_ENTRY_THRESHOLD - 1);

    expect(screen.queryByRole('searchbox', { name: HISTORY_SEARCH_LABEL })).toBeNull();
    expect(screen.queryByLabelText('History kind filters')).toBeNull();
    const find = screen.getByRole('button', { name: HISTORY_FIND_LABEL });
    expect(find.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows search and the chips without asking at the threshold', () => {
    renderWithEntries(HISTORY_FIND_ENTRY_THRESHOLD - 1);
    expect(screen.getAllByRole('option')).toHaveLength(HISTORY_FIND_ENTRY_THRESHOLD);

    expect(screen.getByRole('searchbox', { name: HISTORY_SEARCH_LABEL })).toBeTruthy();
    expect(screen.getByLabelText('History kind filters')).toBeTruthy();
    expect(screen.queryByRole('button', { name: HISTORY_FIND_LABEL })).toBeNull();
  });

  it('reveals in one step, focuses the search box, and closing clears the filters it hides', async () => {
    const user = userEvent.setup();
    renderWithEntries(2);

    const find = screen.getByRole('button', { name: HISTORY_FIND_LABEL });
    await user.click(find);
    const search = screen.getByRole('searchbox', { name: HISTORY_SEARCH_LABEL });
    expect(globalThis.document.activeElement).toBe(search);
    expect(find.getAttribute('aria-expanded')).toBe('true');
    expect(find.getAttribute('aria-controls')).toBe(search.closest('[id]')?.id);

    // The arrow-key hint waits for something to have been searched.
    expect(screen.queryByText(HISTORY_SEARCH_RESULT_HINT)).toBeNull();
    await user.type(search, 'Paint 1');
    expect(screen.getByText(HISTORY_SEARCH_RESULT_HINT)).toBeTruthy();
    expect(screen.getAllByRole('option')).toHaveLength(1);

    await user.click(find);
    expect(screen.queryByRole('searchbox', { name: HISTORY_SEARCH_LABEL })).toBeNull();
    // No invisible search may keep narrowing the timeline.
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('keeps search shown while a filter is active, even when the timeline drops below the threshold', async () => {
    const user = userEvent.setup();
    renderWithEntries(HISTORY_FIND_ENTRY_THRESHOLD);

    await user.type(screen.getByRole('searchbox', { name: HISTORY_SEARCH_LABEL }), 'Paint');
    act(() => {
      for (let step = 0; step < HISTORY_FIND_ENTRY_THRESHOLD - 2; step += 1) useEditorStore.getState().undo();
      useEditorStore.getState().commitCompletedResourceCommand('Branch', () => undefined, () => undefined);
    });

    expect(screen.getByRole('searchbox', { name: HISTORY_SEARCH_LABEL })).toBeTruthy();
    expect(screen.getByRole('button', { name: HISTORY_FIND_LABEL }).getAttribute('aria-expanded')).toBe('true');
    // Clearing the filter leaves the box the person was working in.
    await user.click(screen.getByRole('button', { name: 'Clear history filters' }));
    expect(screen.getByRole('searchbox', { name: HISTORY_SEARCH_LABEL })).toBeTruthy();
  });

  it('renders only the kind chips that have something to show', () => {
    renderWithEntries(2);
    revealHistoryFind();

    const group = screen.getByLabelText('History kind filters');
    const chips = within(group).getAllByRole('button');
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) {
      expect(chip.textContent).not.toMatch(/\D0$/);
    }
    expect(within(group).queryByRole('button', { name: /^Transform/ })).toBeNull();
  });
});

describe('CR4 — the row-annotation slot', () => {
  it('renders nothing extra with no source installed, and appends the supplied words when one is', () => {
    const row = (annotation: { accessibleSuffix: string; badge: string } | null) => (
      <TooltipProvider>
        <HistoryRow
          annotation={annotation}
          command={null}
          currentIndex={1}
          focusable
          index={0}
          label="Brightness"
          onJump={() => undefined}
          onFocus={() => undefined}
          onKeyDown={() => undefined}
          onPreview={() => undefined}
          onPreviewClear={() => undefined}
          onRequestThumbnail={() => undefined}
          thumbnail={null}
          thumbnailKey="test-command"
          thumbnailStatus="placeholder"
        />
      </TooltipProvider>
    );

    const bare = render(row(null));
    expect(screen.getByRole('option').getAttribute('aria-label')).toBe('Undo to this step: Brightness');
    expect(bare.container.querySelector('[data-history-row-annotation]')).toBeNull();
    bare.unmount();

    render(row({ accessibleSuffix: 'Agent edit', badge: 'Agent' }));
    const annotated = screen.getByRole('option');
    expect(annotated.getAttribute('aria-label')).toBe('Undo to this step: Brightness. Agent edit');
    const badge = annotated.querySelector('[data-history-row-annotation]');
    expect(badge?.textContent).toBe('Agent');
    // The badge is a visible marker only; the row's accessible name already
    // carries the same fact, and a second announcement would be noise.
    expect(badge?.getAttribute('aria-hidden')).toBe('true');
  });

  it('labels only the marked command, and re-renders when a source is installed', async () => {
    const document = createBlankDocument(8, 8, 'annotated');
    const marked = { label: 'Brightness', do: () => undefined, undo: () => undefined };
    const hand = { label: 'Brush stroke', do: () => undefined, undo: () => undefined };
    act(() => {
      useEditorStore.getState().setDocument(document);
      useEditorStore.setState((state) => ({
        history: { ...state.history, undoStack: [hand, marked], redoStack: [] },
      }));
    });

    render(
      <TooltipProvider>
        <CanvasActionsProvider>
          <HistoryPanel />
        </CanvasActionsProvider>
      </TooltipProvider>,
    );
    expect(screen.getByRole('option', { name: /Brightness/ }).getAttribute('aria-label'))
      .not.toContain('Agent edit');

    // Installing must reach an already-mounted panel: the slot publishes.
    const uninstall = installHistoryRowAnnotationSourceV1(
      (command) => (command === marked ? { accessibleSuffix: 'Agent edit', badge: 'Agent' } : null),
    );
    try {
      await waitFor(() => {
        expect(screen.getByRole('option', { name: /Brightness/ }).getAttribute('aria-label'))
          .toContain('Agent edit');
      });
      expect(screen.getByRole('option', { name: /Brush stroke/ }).getAttribute('aria-label'))
        .not.toContain('Agent edit');
    } finally {
      uninstall();
    }

    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Brightness/ }).getAttribute('aria-label'))
        .not.toContain('Agent edit');
    });
  });
});

describe('HistoryPanel bookmark toast copy', () => {
  /**
   * AGENTS.md binds curly quotes for every quoted name, and the same file's
   * recipe toast already shipped the correct form — these four were the last
   * straight-quote pairs on the surface. The assertions go through the exported
   * helpers rather than retyping the sentence, which is the other half of the
   * same section: a test that quotes the string cannot catch a punctuation
   * change, because the change lands in both places at once.
   */
  it('quotes a bookmark name the way the rest of the product does', () => {
    for (const sentence of [
      historySnapshotCreatedToast('Sky tone'),
      historySnapshotRenamedToast('Sky tone'),
      historySnapshotDeletedToast('Sky tone'),
    ]) {
      expect(sentence).toContain('“Sky tone”');
      expect(sentence).not.toContain('"');
      expect(sentence.endsWith('.')).toBe(true);
    }
  });

  it('creates a bookmark through the panel and lets its row confirm it', async () => {
    const user = userEvent.setup();
    const showToast = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,bookmark' })),
      previewHistorySnapshot: vi.fn(),
      showToast,
    } as unknown as CanvasActions;
    const document = createBlankDocument(8, 8, 'Bookmark copy');
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    render(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}>
          <TooltipProvider><HistoryPanel /></TooltipProvider>
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const nameField = screen.getByLabelText('History bookmark name');
    await user.clear(nameField);
    await user.type(nameField, 'Sky tone');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));

    expect(screen.getByRole('button', { name: /bookmark: Sky tone/ })).toBeTruthy();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('says a bookmark was created when the search hides its row', async () => {
    const user = userEvent.setup();
    const showToast = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,bookmark' })),
      previewHistorySnapshot: vi.fn(),
      showToast,
    } as unknown as CanvasActions;
    const document = createBlankDocument(8, 8, 'Bookmark copy');
    useEditorStore.getState().setDocument(document);
    for (let step = 0; step < HISTORY_FIND_ENTRY_THRESHOLD; step += 1) {
      useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    }
    useEditorStore.getState().commitCompletedResourceCommand('Branch', () => undefined, () => undefined);

    render(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}>
          <TooltipProvider><HistoryPanel /></TooltipProvider>
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    await user.type(screen.getByRole('searchbox', { name: HISTORY_SEARCH_LABEL }), 'Paint');
    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const nameField = screen.getByLabelText('History bookmark name');
    await user.clear(nameField);
    await user.type(nameField, 'Sky tone');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));

    expect(screen.queryByRole('button', { name: /bookmark: Sky tone/ })).toBeNull();
    expect(showToast).toHaveBeenCalledWith(historySnapshotCreatedToast('Sky tone'), 'success');
  });
});

describe('HistoryPanel bookmark and action continuity', () => {
  it('confirms a return only after native History reaches the bookmark state', async () => {
    const user = userEvent.setup();
    const showToast = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,bookmark' })),
      previewHistorySnapshot: vi.fn(),
      showToast,
    } as unknown as CanvasActions;
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Bookmark confirmed return'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><ActionsRegistrar actions={actions}><TooltipProvider><HistoryPanel /></TooltipProvider></ActionsRegistrar></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History bookmark name'));
    await user.type(screen.getByLabelText('History bookmark name'), 'Paint pass');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));
    act(() => useEditorStore.getState().commitCompletedResourceCommand('Later edit', () => undefined, () => undefined));

    await user.click(screen.getByRole('button', { name: 'Jump to bookmark: Paint pass, Step 2 · Paint stroke' }));

    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('does not report success when native History returns without moving to the bookmark', async () => {
    const user = userEvent.setup();
    const showToast = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,bookmark' })),
      previewHistorySnapshot: vi.fn(),
      showToast,
    } as unknown as CanvasActions;
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Bookmark unchanged return'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><ActionsRegistrar actions={actions}><TooltipProvider><HistoryPanel /></TooltipProvider></ActionsRegistrar></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History bookmark name'));
    await user.type(screen.getByLabelText('History bookmark name'), 'Paint pass');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));
    act(() => useEditorStore.getState().undo());
    const nativeJump = useEditorStore.getState().jumpToHistory;
    const jumpToHistory = vi.fn();
    useEditorStore.setState({ jumpToHistory });

    await user.click(screen.getByRole('button', { name: 'Jump to bookmark: Paint pass, Step 2 · Paint stroke' }));

    expect(jumpToHistory).toHaveBeenCalledOnce();
    expect(showToast).not.toHaveBeenCalled();
    useEditorStore.setState({ jumpToHistory: nativeJump });
  });

  it('keeps a create draft when its reviewed History changes, then preserves the selected retained state on refresh', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Bookmark source drift'));
    useEditorStore.getState().commitCompletedResourceCommand('First edit', () => undefined, () => undefined);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const nameField = screen.getByLabelText('History bookmark name') as HTMLInputElement;
    await user.clear(nameField);
    await user.type(nameField, 'Kept name');
    act(() => {
      useEditorStore.getState().commitCompletedResourceCommand('Later edit', () => undefined, () => undefined);
    });

    expect(within(screen.getByRole('dialog')).getByRole('status').textContent).toBe(HISTORY_SNAPSHOT_REVIEW_STALE_NOTICE);
    expect(nameField.value).toBe('Kept name');
    expect((screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: HISTORY_SNAPSHOT_REFRESH_LABEL }));
    expect(nameField.value).toBe('Kept name');
    // The chosen step reads once, in the step picker; the dialog no longer repeats it as a sentence.
    expect((within(screen.getByRole('dialog')).getByLabelText(HISTORY_SNAPSHOT_STATE_LABEL) as HTMLSelectElement | HTMLButtonElement).textContent ?? '')
      .toContain('Step 2 · First edit');
    expect(within(screen.getByRole('dialog')).queryByText(/^Reviewed state/)).toBeNull();
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));

    expect(screen.getByRole('button', { name: 'Jump to bookmark: Kept name, Step 2 · First edit' })).toBeTruthy();
  });

  it('retires a pending create review when its document departs and does not reuse its name', async () => {
    const user = userEvent.setup();
    const original = createBlankDocument(8, 8, 'Bookmark departure');
    useEditorStore.getState().setDocument(original);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    // The Bookmarks card waits for the first edit.
    addHistoryCommands(1);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const nameField = screen.getByLabelText('History bookmark name') as HTMLInputElement;
    await user.clear(nameField);
    await user.type(nameField, 'Departed name');
    act(() => useEditorStore.getState().setDocument(null));

    expect(screen.queryByRole('dialog', { name: HISTORY_BOOKMARK_CREATE_TITLE })).toBeNull();
    expect(useEditorStore.getState().document).toBeNull();

    act(() => useEditorStore.getState().setDocument(original));
    expect(screen.queryByRole('dialog', { name: HISTORY_BOOKMARK_CREATE_TITLE })).toBeNull();
    expect(screen.queryByRole('button', { name: /Departed name/ })).toBeNull();
  });

  it('reports a bookmark return as unconfirmed when native History does not reach its anchor', async () => {
    const user = userEvent.setup();
    const showToast = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,bookmark' })),
      previewHistorySnapshot: vi.fn(),
      showToast,
    } as unknown as CanvasActions;
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Bookmark jump outcome'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><ActionsRegistrar actions={actions}><TooltipProvider><HistoryPanel /></TooltipProvider></ActionsRegistrar></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History bookmark name'));
    await user.type(screen.getByLabelText('History bookmark name'), 'Current edit');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));
    act(() => useEditorStore.getState().undo());

    const nativeJump = useEditorStore.getState().jumpToHistory;
    const jumpToHistory = vi.fn(() => { throw new Error('native jump failed'); });
    useEditorStore.setState({ jumpToHistory });
    await user.click(screen.getByRole('button', { name: 'Jump to bookmark: Current edit, Step 2 · Paint stroke' }));

    expect(jumpToHistory).toHaveBeenCalledOnce();
    expect(showToast).not.toHaveBeenCalledWith(expect.stringMatching(/Jumped to history snapshot/), 'success');
    expect(screen.getByText(HISTORY_SNAPSHOT_JUMP_UNCONFIRMED_NOTICE)).toBeTruthy();
    useEditorStore.setState({ jumpToHistory: nativeJump });
  });

  it('keeps the Undo host focused after the final undo disables it', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Stable undo host'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    const undo = screen.getByRole('button', { name: 'Undo Paint stroke' });
    undo.focus();
    fireEvent.click(undo);

    expect(globalThis.document.activeElement).toBe(undo);
    expect(undo.getAttribute('aria-disabled')).toBe('true');
  });

  it('sends its Undo and Redo buttons as presses, so ones made while a step loads wait their turn', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Press host'));
    useEditorStore.getState().commitCompletedResourceCommand('First stroke', () => undefined, () => undefined);
    useEditorStore.getState().commitCompletedResourceCommand('Second stroke', () => undefined, () => undefined);
    useEditorStore.getState().undo();
    const { undo: nativeUndo, redo: nativeRedo } = useEditorStore.getState();
    const undo = vi.fn(), redo = vi.fn();
    useEditorStore.setState({ undo, redo });
    try {
      render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

      fireEvent.click(screen.getByRole('button', { name: 'Undo First stroke' }));
      fireEvent.click(screen.getByRole('button', { name: 'Redo Second stroke' }));

      expect(undo.mock.calls).toEqual([['press']]);
      expect(redo.mock.calls).toEqual([['press']]);
    } finally {
      useEditorStore.setState({ undo: nativeUndo, redo: nativeRedo });
    }
  });

  it('returns focus to the stable Clear host after confirmation removes history', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Stable clear host'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    const more = screen.getByRole('button', { name: HISTORY_MORE_ACTIONS_LABEL });
    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: 'Clear 1 step from history' }));
    await user.click(await screen.findByRole('button', { name: 'Clear History' }));

    await waitFor(() => {
      expect(globalThis.document.activeElement).toBe(more);
    });
  });

  it('moves focus to the nearest remaining bookmark after deleting the focused row', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Bookmark deletion focus'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History bookmark name'));
    await user.type(screen.getByLabelText('History bookmark name'), 'First bookmark');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));
    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History bookmark name'));
    await user.type(screen.getByLabelText('History bookmark name'), 'Second bookmark');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));

    await user.click(screen.getByRole('button', { name: 'More actions for bookmark Second bookmark' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete bookmark Second bookmark' }));

    await waitFor(() => {
      expect(globalThis.document.activeElement).toBe(screen.getByRole('button', {
        name: 'Current bookmark: First bookmark, Step 2 · Paint stroke',
      }));
    });
  });

  it('keeps a rename draft until submit, then explains a bookmark lost to a new history branch', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Bookmark branch'));
    useEditorStore.getState().commitCompletedResourceCommand('Original edit', () => undefined, () => undefined);
    render(<>
      <section id="canvas-workspace" tabIndex={-1} />
      <CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>
    </>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History bookmark name'));
    await user.type(screen.getByLabelText('History bookmark name'), 'Original bookmark');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));
    await user.click(screen.getByRole('button', { name: 'More actions for bookmark Original bookmark' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename bookmark Original bookmark' }));
    const nameField = screen.getByLabelText('History bookmark name') as HTMLInputElement;
    await user.clear(nameField);
    await user.type(nameField, 'Draft rename');

    act(() => {
      useEditorStore.getState().undo();
      useEditorStore.getState().commitCompletedResourceCommand('Different edit', () => undefined, () => undefined);
    });
    expect(nameField.value).toBe('Draft rename');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_RENAME_SUBMIT }));

    expect(screen.queryByRole('dialog', { name: HISTORY_BOOKMARK_RENAME_TITLE })).toBeNull();
    expect(screen.getByText(HISTORY_SNAPSHOT_RENAME_UNAVAILABLE_NOTICE)).not.toBeNull();
    await waitFor(() => expect(globalThis.document.activeElement).toBe(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL)));
  });

  it('does not reclaim focus after a stale rename if another live control takes it', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Claimed focus branch'));
    useEditorStore.getState().commitCompletedResourceCommand('Original edit', () => undefined, () => undefined);
    render(<>
      <section id="canvas-workspace" tabIndex={-1} />
      <CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>
    </>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));
    await user.click(screen.getByRole('button', { name: /More actions for bookmark/ }));
    await user.click(await screen.findByRole('menuitem', { name: /Rename bookmark/ }));
    act(() => {
      useEditorStore.getState().undo();
      useEditorStore.getState().commitCompletedResourceCommand('Different edit', () => undefined, () => undefined);
    });

    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    fireEvent.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_RENAME_SUBMIT }));
    const copy = screen.getByRole('button', { name: HISTORY_MORE_ACTIONS_LABEL });
    act(() => frames.shift()?.(0));
    copy.focus();
    expect(globalThis.document.activeElement).toBe(copy);
    act(() => { for (const frame of frames) frame(0); });

    expect(globalThis.document.activeElement).toBe(copy);
  });

  it('retains bookmark changes through a panel remount and says when storage is unavailable', async () => {
    const user = userEvent.setup();
    const document = createBlankDocument(8, 8, 'Runtime-only remount ' + Date.now().toString());
    const getItem = vi.spyOn(globalThis.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    const view = render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History bookmark name'));
    await user.type(screen.getByLabelText('History bookmark name'), 'Runtime bookmark');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));

    expect(screen.getByText(HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE)).toBeTruthy();
    view.rerender(<CanvasActionsProvider><TooltipProvider><div /></TooltipProvider></CanvasActionsProvider>);
    view.rerender(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    expect(screen.getByRole('button', {
      name: 'Current bookmark: Runtime bookmark, Step 2 · Paint stroke',
    })).toBeTruthy();
    expect(screen.getByText(HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE)).toBeTruthy();
    getItem.mockRestore();
    setItem.mockRestore();
  });
});

describe('HistoryPanel accessible names', () => {
  /**
   * ARIA 1.2 maps a roleless div/span/p/pre to role=generic, where naming is
   * PROHIBITED: the browser discards the label and exposes the element unnamed.
   * jsdom does not implement the prohibition, so a `getByLabelText` passes on
   * exactly the markup that fails in a browser — the guard has to be structural.
   *
   * Narrowed to those four tags: a blanket `[aria-label]:not([role])` would
   * report every icon button and every history row in this panel, all of which
   * have a native or explicit role that permits naming.
   */
  const PROHIBITED_NAMING_HOSTS =
    'div[aria-label]:not([role]), span[aria-label]:not([role]), '
    + 'p[aria-label]:not([role]), pre[aria-label]:not([role])';

  it('lands the filter, statistics and memory names on hosts a browser will honour', () => {
    const document = createBlankDocument(8, 8, 'Naming hosts');
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    const view = render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );

    revealHistoryFind();
    expect(screen.getByLabelText('History kind filters').getAttribute('role')).toBe('group');
    expect(screen.getByLabelText('History statistics').getAttribute('role')).toBe('group');

    // The memory stat is a named group, not a focus stop: its facts are on the line itself.
    const memory = screen.getByLabelText(/^History memory/);
    expect(memory.getAttribute('role')).toBe('group');
    expect(memory.hasAttribute('tabindex')).toBe(false);

    expect(Array.from(view.container.querySelectorAll(PROHIBITED_NAMING_HOSTS))).toEqual([]);
  });

  it('folds the counters and the memory meter into one quiet footer under the timeline', () => {
    // jsdom does no layout, so the guard is structural: one statistics group, after the timeline,
    // holding both counters and the memory figure, whose byte label may wrap but never truncate.
    const document = createBlankDocument(8, 8, 'Memory row');
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );

    const group = screen.getByLabelText('History statistics');
    const memory = screen.getByLabelText(/^History memory/);
    const timeline = screen.getByRole('listbox', { name: 'History timeline' });

    expect(group.contains(memory)).toBe(true);
    // Words name the counters; a side with no steps is not counted out loud as zero.
    const undoCounter = within(group).getByText(HISTORY_FOOTER_UNDO_LABEL, { exact: false, selector: '[title]' });
    expect(undoCounter.textContent).toBe('1 undo');
    expect(group.textContent).not.toMatch(/redo|·/);
    expect(undoCounter.getAttribute('title')).toBe('1 step to undo');
    expect(group.textContent).not.toMatch(/Undo|Redo/);
    expect(timeline.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => useEditorStore.getState().commitCompletedResourceCommand('Second', () => undefined, () => undefined));
    act(() => useEditorStore.getState().undo());
    expect(group.textContent).toContain('1 undo · 1 redo');
    expect(within(group).getByText(HISTORY_FOOTER_REDO_LABEL, { exact: false, selector: '[title]' }).getAttribute('title')).toBe('1 step to redo');
    act(() => useEditorStore.getState().undo());
    expect(group.textContent).toContain('2 redo');
    expect(group.textContent).not.toContain('undo');
    expect(memory.className).toContain('whitespace-nowrap');
    expect(memory.className).not.toContain('truncate');
    expect(memory.querySelector('.truncate')).toBeNull();
  });

  it('states the memory figure on the line, adds the share and the release warning only once they matter, with no focus stop', () => {
    const document = createBlankDocument(8, 8, 'Memory facts');
    const stroke = (memoryBytes: number) => ({ label: 'Paint stroke', do: () => undefined, undo: () => undefined, memoryBytes });
    act(() => {
      useEditorStore.getState().setDocument(document);
      useEditorStore.setState((state) => ({
        history: { ...state.history, maxMemoryBytes: 4096, undoStack: [stroke(1024)], redoStack: [] },
      }));
    });
    render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );

    const group = screen.getByLabelText('History statistics');
    const memory = screen.getByLabelText(/^History memory/);
    const roomy = historyMemoryUsageMeta(useEditorStore.getState().history);
    // The figure is on the line; the limit and a small share are left to the native title, which
    // says the same words as the accessible name.
    expect(roomy.percent).toBeLessThan(HISTORY_MEMORY_SHARE_SHOWN_FROM);
    expect(memory.textContent).toBe('Memory ' + roomy.retainedLabel);
    expect(memory.getAttribute('title')).toContain(roomy.percentLabel);
    expect(memory.textContent).not.toContain(' of ');
    expect(memory.getAttribute('aria-label')).toBe(roomy.ariaLabel);
    expect(memory.getAttribute('title')).toBe(roomy.ariaLabel);
    expect(roomy.ariaLabel).toContain(roomy.limitLabel);
    // Nothing in the meter takes focus, and nothing explains it on hover.
    expect(memory.querySelector('[tabindex]')).toBeNull();
    expect(memory.closest('[data-state]')).toBeNull();
    expect(within(group).queryByText(HISTORY_MEMORY_RELEASE_WARNING)).toBeNull();

    act(() => {
      useEditorStore.setState((state) => ({ history: { ...state.history, undoStack: [stroke(4000)] } }));
    });
    const full = historyMemoryUsageMeta(useEditorStore.getState().history);
    expect(full.percent).toBeGreaterThanOrEqual(90);
    expect(within(group).getByText(HISTORY_MEMORY_RELEASE_WARNING)).toBeTruthy();
    expect(screen.getByLabelText(/^History memory/).textContent).toBe('Memory ' + full.retainedLabel + ' · ' + full.percentLabel);
    expect(screen.getByLabelText(/^History memory/).getAttribute('aria-label')).toBe(full.ariaLabel);
  });
});

describe('History opening state and bookmark count', () => {
  it('shows the first-edit hint flush with the timeline, below the opening row, with no counts or Bookmarks card', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Opening only'));
    const { container } = render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    const hint = container.querySelector<HTMLElement>('[data-history-first-edit="true"]')!;
    expect(hint.className).not.toContain('px-3');
    const timeline = screen.getByLabelText(HISTORY_TIMELINE_LABEL);
    expect(timeline.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('region', { name: HISTORY_BOOKMARKS_HEADING })).toBeNull();
    expect(screen.queryByText(/0 undo/)).toBeNull();

    addHistoryCommands(1);
    expect(screen.getByRole('region', { name: HISTORY_BOOKMARKS_HEADING })).toBeTruthy();
    expect(container.querySelector('[data-history-first-edit="true"]')).toBeNull();
    expect(screen.getByRole('group', { name: 'History statistics' }).textContent).toContain('undo');
  });

  it('keeps the bookmark count out of sight until 20 of 24 are used', () => {
    expect(HISTORY_BOOKMARK_COUNT_SHOWN_FROM).toBe(20);
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Count quiet'));
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    addHistoryCommands(1);
    const section = screen.getByRole('region', { name: HISTORY_BOOKMARKS_HEADING });
    expect(within(section).queryByText('0/24')).toBeNull();
    expect(within(section).queryByText(/ of 24$/)).toBeNull();
  });
});

describe('History bookmark count at the limit', () => {
  it('reads "20 of 24" once 20 bookmarks are used', () => {
    const doc = createBlankDocument(8, 8, 'Count loud');
    useEditorStore.getState().setDocument(doc);
    addHistoryCommands(1);
    let bookmarks: HistoryBookmark[] = [];
    for (let index = 0; index < HISTORY_BOOKMARK_COUNT_SHOWN_FROM; index += 1) {
      const created = createHistoryBookmark(bookmarks, useEditorStore.getState().history, 'Mark ' + index.toString(), { id: 'bm-' + index.toString(), now: index + 1 });
      expect(created.bookmark).not.toBeNull();
      bookmarks = created.bookmarks;
    }
    persistHistoryBookmarks(doc.id, bookmarks);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    const section = screen.getByRole('region', { name: HISTORY_BOOKMARKS_HEADING });
    expect(within(section).getByText('20 of 24')).toBeTruthy();

    // Twenty bookmarks are one Tab stop, not forty: arrows move between them and Down does not open a menu.
    const list = within(section).getByRole('list', { name: 'Named history bookmarks' });
    const stops = () => [...list.querySelectorAll('button')].filter((button) => button.tabIndex === 0);
    expect(stops().map((button) => button.dataset.historySnapshotId)).toEqual(['bm-19']);
    act(() => stops()[0]!.focus());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect((document.activeElement as HTMLElement).dataset.historySnapshotRevealId).toBe('bm-18');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(stops()).toEqual([document.activeElement]);
    expect((document.activeElement as HTMLElement).dataset.historySnapshotId).toBe('bm-0');
  });
});

describe('History Bookmarks read in two short sentences and one line', () => {
  it('shows the one-sentence explainer beside New and no empty line', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Bookmark calm'));
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    addHistoryCommands(1);

    const section = screen.getByRole('region', { name: HISTORY_BOOKMARKS_HEADING });
    expect(within(section).getByText(HISTORY_SNAPSHOT_EXPLAINER)).toBeTruthy();
    // With no bookmarks and no filter the heading row stands alone; the empty sentence is not drawn.
    expect(within(section).queryByText(HISTORY_SNAPSHOT_EMPTY_BODY)).toBeNull();
    // One name for one action: the button reads "Add", and its tooltip and spoken name are "Add bookmark".
    const add = within(section).getByRole('button', { name: 'Add bookmark' });
    expect(add.textContent).toBe('Add');
    expect(HISTORY_SNAPSHOT_CREATE_LABEL).toBe('Add bookmark');
  });

  it('places Bookmarks after the timeline and the statistics row, not above the timeline', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Bookmark order'));
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    addHistoryCommands(1);

    const section = screen.getByRole('region', { name: HISTORY_BOOKMARKS_HEADING });
    const stats = screen.getByRole('group', { name: 'History statistics' });
    const timeline = screen.getByLabelText(HISTORY_TIMELINE_LABEL);
    expect(timeline.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stats.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps every fact of the bookmark explanation in two short sentences', () => {
    expect(HISTORY_SNAPSHOT_EXPLAINER.match(/[.;!?]/g)).toEqual(['.', '.']);
    expect(HISTORY_SNAPSHOT_EXPLAINER).toMatch(/step in Undo history/);
    expect(HISTORY_SNAPSHOT_EXPLAINER).toMatch(/this session/);
    expect(HISTORY_SNAPSHOT_EXPLAINER).toMatch(/not a copy of the image/);
    expect(HISTORY_SNAPSHOT_EMPTY_BODY.match(/[.;!?]/g)).toEqual(['.']);
  });
});

describe('the current history row can show its own step number', () => {
  /**
   * Every row printed its index in a hardcoded `text-muted` span. The current row swaps its own
   * background to `bg-active` and its own text to `text-primary`; the number did not follow, and
   * landed at 3.09 — the one leaf text in the Essentials editor that failed AA, on the one row the
   * user is standing on.
   *
   * The floor is read from `proseAdmission.ts` rather than restated here, so retuning `--bg-active`
   * past the floor drops the ban and this test the same day.
   */
  function renderRow(index: number, currentIndex: number) {
    return render(
      <TooltipProvider>
        <HistoryRow
          annotation={null}
          command={null}
          currentIndex={currentIndex}
          focusable
          index={index}
          label="Brightness"
          onJump={() => undefined}
          onFocus={() => undefined}
          onKeyDown={() => undefined}
          onPreview={() => undefined}
          onPreviewClear={() => undefined}
          onRequestThumbnail={() => undefined}
          thumbnail={null}
          thumbnailKey={'row-' + index.toString()}
          thumbnailStatus="placeholder"
        />
      </TooltipProvider>,
    );
  }

  function indexSpan(container: HTMLElement): HTMLElement {
    const span = container.querySelector<HTMLElement>('span.numeric');
    if (!span) throw new Error('Expected the row to render its step number');
    return span;
  }

  it('keeps quiet text off the current row’s index', () => {
    const view = renderRow(0, 0);
    const row = screen.getByRole('option');

    // The current row uses the tinted `bg-accent-surface` fill with primary index text so it stays
    // high-contrast in both themes and never reads quieter than its label.
    expect(row.className).toContain('bg-accent-surface');

    const className = indexSpan(view.container).className;
    expect(className).toContain('text-primary');
    for (const token of ['text-secondary', 'text-muted']) {
      expect(className, token).not.toContain(token);
    }
  });

  it('leaves every other row’s index muted', () => {
    // The fix is the current row inheriting its row, not a blanket brightening: an index that
    // out-shouts its own label on every row would trade one defect for another.
    const view = renderRow(1, 0);
    expect(indexSpan(view.container).className).toContain('text-muted');
  });
});

describe('the History header names why Record waits and titles its menu like the menu bar', () => {
  function renderHeader() {
    return render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
  }

  it('dims Record and names its reason when no photo is open', () => {
    renderHeader();

    const record = screen.getByRole('button', { name: /^Record:/ });
    expect(record.getAttribute('aria-disabled')).toBe('true');
    expect(record.getAttribute('aria-label')).toBe('Record: ' + HISTORY_RECORD_NO_DOCUMENT_HINT);
    // The seat looks refused: `.btn` in src/index.css draws the one disabled look from `aria-disabled`.
    expect(record.classList).toContain('btn');

    fireEvent.click(record);
    // A refused click starts no recording: Record stays in its seat with the same reason.
    expect(screen.getByRole('button', { name: /^Record:/ }).getAttribute('aria-label'))
      .toBe('Record: ' + HISTORY_RECORD_NO_DOCUMENT_HINT);
  });

  it('offers Record with its normal hint once a photo is open', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Record ready'));
    renderHeader();

    const record = screen.getByRole('button', { name: /^Record:/ });
    expect(record.getAttribute('aria-disabled')).toBeNull();
    expect(record.getAttribute('aria-label')).toBe('Record: ' + HISTORY_RECORD_HINT);
  });

  it('shows Copy Summary and Clear History… in Title Case beside the recipe item', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Menu casing'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    const user = userEvent.setup();
    renderHeader();

    await user.click(screen.getByRole('button', { name: HISTORY_MORE_ACTIONS_LABEL }));
    const copy = await screen.findByRole('menuitem', { name: 'Copy history summary' });
    const clear = screen.getByRole('menuitem', { name: /^Clear 1 step/ });
    expect(within(copy).getByText(HISTORY_COPY_SUMMARY_LABEL).textContent).toBe('Copy Summary');
    expect(within(clear).getByText(HISTORY_CLEAR_LABEL).textContent).toBe('Clear History…');
    // The one item that destroys something stands apart and reads red, like a bookmark's Delete.
    expect(clear.previousElementSibling?.getAttribute('role')).toBe('separator');
    expect(clear.className).toContain('text-ai-error-raised');
    expect(copy.className).not.toContain('text-ai-error-raised');
  });
});

describe('History reads short at dock width (P2-14)', () => {
  it('names the earliest row in two words, and relabels a baseline bookmark saved under the old name without dropping it', () => {
    expect(HISTORY_BASELINE_LABEL).toBe('Starting point');

    // A baseline bookmark as main wrote it before this change: same shape, the old label text.
    const history = createHistoryState(12, 4096);
    const created = createHistoryBookmark([], history, 'Start point', { id: 'bm-old', now: 1, sessionId: 'session-a' });
    expect(created.bookmark).not.toBeNull();
    const oldRow: HistoryBookmark = { ...(created.bookmark as HistoryBookmark), targetLabel: 'Earliest available state' };

    const result = reconcileHistoryBookmarks([oldRow], history, 'session-a');
    expect(result.prunedCount).toBe(0);
    expect(result.bookmarks).toHaveLength(1);
    expect(result.bookmarks[0]).toEqual({ ...oldRow, targetLabel: 'Starting point' });
    expect(result.resolved[0]).toMatchObject({ id: 'bm-old', name: 'Start point', entryIndex: -1, targetLabel: 'Starting point' });
  });

  it('keeps the create dialog to what the panel does not already say', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Dialog copy'));
    useEditorStore.getState().commitCompletedResourceCommand('First edit', () => undefined, () => undefined);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(HISTORY_SNAPSHOT_BOUNDARY)).toBeTruthy();
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    // The panel's explainer is not repeated inside the dialog, and the chosen step is not restated.
    expect(dialog.textContent).not.toContain(HISTORY_SNAPSHOT_EXPLAINER);
    expect(dialog.textContent).not.toContain('Reviewed state');
  });

  it('hides the redundant Current step card at rest while keeping its return-focus host', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quiet header'));
    useEditorStore.getState().commitCompletedResourceCommand('First edit', () => undefined, () => undefined);
    const { container } = render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    const currentHost = container.querySelector<HTMLElement>('[data-history-current-state]');
    expect(currentHost).toBeTruthy();
    // At rest, no visible Current step box is painted above the timeline; the readout stays sr-only.
    expect(currentHost?.className).not.toContain('bg-control-fill');
    expect(currentHost?.querySelector('p')?.className).toContain('sr-only');
    // Undo and Redo are quiet borderless icon buttons (no visible Undo/Redo text chrome).
    const undo = screen.getByRole('button', { name: 'Undo First edit' });
    const redo = screen.getByRole('button', { name: /redo/i });
    expect(undo.textContent).toBe('');
    expect(redo.textContent).toBe('');
    expect(undo.className).not.toContain('border-border');
    expect(redo.className).not.toContain('border-border');
  });

  it('does not delete or rename a stored bookmark on IME-composing Enter or Space', async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const doc = createBlankDocument(8, 8, 'IME bookmark guard');
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const field = screen.getByLabelText('History bookmark name');
    await user.clear(field);
    await user.type(field, 'Sky tone');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));
    expect(localStorage.getItem('gimpshop.historyBookmarks.v1')).toContain('Sky tone');

    await user.click(screen.getByRole('button', { name: 'More actions for bookmark Sky tone' }));
    const deleteItem = await screen.findByRole('menuitem', { name: historyBookmarkDeleteLabel('Sky tone') });
    deleteItem.focus();
    await act(async () => {
      fireEvent.keyDown(deleteItem, { key: 'Enter', keyCode: 229 });
      fireEvent.keyDown(deleteItem, { key: ' ', keyCode: 229 });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(localStorage.getItem('gimpshop.historyBookmarks.v1')).toContain('Sky tone');

    const renameItem = screen.getByRole('menuitem', { name: historyBookmarkRenameLabel('Sky tone') });
    renameItem.focus();
    await act(async () => {
      fireEvent.keyDown(renameItem, { key: 'Enter', keyCode: 229 });
      fireEvent.keyDown(renameItem, { key: ' ', keyCode: 229 });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByRole('dialog', { name: HISTORY_BOOKMARK_RENAME_TITLE })).toBeNull();

    // Sweep: composing Enter/Space on the panel's top More menu items must not trigger Clear History either.
    await user.keyboard('{Escape}');
    const moreHistory = screen.getByRole('button', { name: HISTORY_MORE_ACTIONS_LABEL });
    await user.click(moreHistory);
    const clearItem = await screen.findByRole('menuitem', { name: /^Clear 1 step/ });
    clearItem.focus();
    await act(async () => {
      fireEvent.keyDown(clearItem, { key: 'Enter', keyCode: 229 });
      fireEvent.keyDown(clearItem, { key: ' ', keyCode: 229 });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(moreHistory.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
    localStorage.clear();
  });

  it('keeps focus on the bookmark More trigger when reveal refuses', async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const hasFocusSpy = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    const doc = createBlankDocument(8, 8, 'Reveal focus guard');
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const field = screen.getByLabelText('History bookmark name');
    await user.clear(field);
    await user.type(field, 'Sky tone');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));

    const more = screen.getByRole('button', { name: 'More actions for bookmark Sky tone' });
    await user.click(more);
    const revealItem = await screen.findByRole('menuitem', { name: historySnapshotRevealLabel('Sky tone') });
    hasFocusSpy.mockReturnValue(false);
    await user.click(revealItem);

    expect(screen.getByText(HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE)).toBeTruthy();
    expect(document.activeElement).toBe(more);

    // When reveal succeeds, focus still moves to the timeline step row.
    hasFocusSpy.mockReturnValue(true);
    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: historySnapshotRevealLabel('Sky tone') }));
    expect(document.activeElement?.getAttribute('role')).toBe('option');
    expect(document.activeElement?.getAttribute('data-history-index')).toBe('0');
    localStorage.clear();
  });

  it('keeps New bookmark, step jumps, Show step and Review return working after switching layers', async () => {
    localStorage.clear();
    const user = userEvent.setup();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    const base = createBlankDocument(8, 8, 'Layer switch');
    const doc = addLayer(base, createRasterLayer({ name: 'Top', width: 8, height: 8 }));
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    // A layer click rewraps the document without touching History.
    const switchLayer = () => act(() => {
      const state = useEditorStore.getState();
      const before = state.document;
      const other = before?.layers.find((layer) => layer.id !== before.activeLayerId);
      if (!before || !other) throw new Error('two layers expected');
      state.setActiveLayer(other.id);
      const after = useEditorStore.getState();
      expect(after.document).not.toBe(before);
      expect(after.history).toBe(state.history);
    });

    // A focused step, a layer switch by shortcut, then Enter: nothing re-renders the panel in between.
    const timeline = screen.getByRole('listbox', { name: 'History timeline' });
    const baseline = within(timeline).getAllByRole('option').find((option) => option.getAttribute('data-history-index') === '-1');
    if (!baseline) throw new Error('baseline row expected');
    act(() => { baseline.focus(); });
    switchLayer();
    act(() => { fireEvent.keyDown(baseline, { key: 'Enter' }); });
    expect(screen.queryByText(HISTORY_TIMELINE_RETURN_STALE)).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    act(() => { useEditorStore.getState().redo(); });

    switchLayer();
    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    expect(screen.getByRole('dialog', { name: HISTORY_BOOKMARK_CREATE_TITLE })).toBeTruthy();
    const field = screen.getByLabelText('History bookmark name');
    await user.clear(field);
    await user.type(field, 'Sky tone');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));
    expect(localStorage.getItem('gimpshop.historyBookmarks.v1')).toContain('Sky tone');

    switchLayer();
    await user.click(screen.getByRole('button', { name: 'More actions for bookmark Sky tone' }));
    await user.click(await screen.findByRole('menuitem', { name: historySnapshotRevealLabel('Sky tone') }));
    expect(screen.queryByText(HISTORY_SNAPSHOT_REVEAL_UNAVAILABLE_NOTICE)).toBeNull();
    expect(document.activeElement?.getAttribute('data-history-index')).toBe('0');

    switchLayer();
    await user.click(screen.getByRole('button', { name: 'More actions for bookmark Sky tone' }));
    await user.click(await screen.findByRole('menuitem', { name: historyBookmarkReturnReviewLabel('Sky tone') }));
    expect(screen.getByRole('region', { name: HISTORY_BOOKMARK_RETURN_REVIEW_COPY.title })).toBeTruthy();
    await user.keyboard('{Escape}');

    localStorage.clear();
  });

  it('still refuses a step jump when History changed since the panel rendered, layer switch or not', () => {
    const doc = addLayer(createBlankDocument(8, 8, 'Layer switch refuse'), createRasterLayer({ name: 'Top', width: 8, height: 8 }));
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    const timeline = screen.getByRole('listbox', { name: 'History timeline' });
    const baseline = within(timeline).getAllByRole('option').find((option) => option.getAttribute('data-history-index') === '-1');
    if (!baseline) throw new Error('baseline row expected');
    act(() => { baseline.focus(); });
    act(() => {
      const state = useEditorStore.getState();
      const other = state.document?.layers.find((layer) => layer.id !== state.document?.activeLayerId);
      if (!other) throw new Error('two layers expected');
      state.setActiveLayer(other.id);
      // History moves before the panel re-renders; the click still targets the old timeline.
      state.commitCompletedResourceCommand('Late stroke', () => undefined, () => undefined);
      fireEvent.keyDown(baseline, { key: 'Enter' });
    });
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Paint stroke', 'Late stroke']);
  });

  it('renders timeline and bookmarks without nested overflow-y-auto or fixed max-h caps', async () => {
    const user = userEvent.setup();
    localStorage.clear();
    useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'Scroll Check'));
    addHistoryCommands(3);

    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    const timeline = screen.getByRole('listbox', { name: 'History timeline' });
    expect(timeline.className).not.toContain('overflow-y-auto');
    expect(timeline.className).not.toContain('max-h-');

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const field = screen.getByLabelText('History bookmark name');
    await user.clear(field);
    await user.type(field, 'Checkpoint');
    await user.click(screen.getByRole('button', { name: HISTORY_BOOKMARK_CREATE_SUBMIT }));

    const bookmarks = screen.getByRole('list', { name: 'Named history bookmarks' });
    expect(bookmarks.className).not.toContain('overflow-y-auto');
    expect(bookmarks.className).not.toContain('max-h-');
    localStorage.clear();
  });
});
