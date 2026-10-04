// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect, type ReactNode } from 'react';

import {
  HistoryPanel,
  HistoryRow,
  historyRowPropsAreEqual,
  historySnapshotCreatedToast,
  historySnapshotDeletedToast,
  historySnapshotJumpedToast,
  historySnapshotRenamedToast,
  installHistoryRowAnnotationSourceV1,
} from './HistoryPanel';
import {
  HISTORY_SNAPSHOT_CREATE_LABEL,
  HISTORY_SNAPSHOT_JUMP_UNCONFIRMED_NOTICE,
  HISTORY_SNAPSHOT_RENAME_UNAVAILABLE_NOTICE,
  HISTORY_SNAPSHOT_REVIEW_STALE_NOTICE,
  HISTORY_SNAPSHOT_REFRESH_LABEL,
  HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE,
} from './historyPanelCopy';
import { inadmissibleProseTokens } from '@/theme/proseAdmission';
import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import { TooltipProvider } from '@/ui/primitives';
import { createBlankDocument } from '@/model/Document';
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
      return { bottom: 120, height: 120, left: 0, right: 200, top: 0, width: 200, x: 0, y: 0, toJSON: () => ({}) };
    }

    const index = this.getAttribute('data-history-index');
    if (index !== null) {
      const timeline = this.closest('[aria-label="History timeline"]') as HTMLElement | null;
      const top = (Number(index) + 1) * 40 - (timeline?.scrollTop ?? 0);
      return { bottom: top + 40, height: 40, left: 0, right: 200, top, width: 200, x: 0, y: top, toJSON: () => ({}) };
    }

    return original.call(this);
  });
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

    const row = screen.getByRole('option', { name: /undo to this state: Brush stroke/i });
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

    const row = screen.getByRole('option', { name: /undo to this state: Brush stroke/i });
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
    await user.type(screen.getByRole('searchbox', { name: 'Search history' }), 'missing state');

    expect(screen.queryByRole('listbox', { name: 'History timeline' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('listbox', { name: 'History timeline' })).toBeDefined();
  });

  it('keeps Clear filters available when clearing history leaves a matching baseline', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Filtered baseline'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    const user = userEvent.setup();
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.type(screen.getByRole('searchbox', { name: 'Search history' }), HISTORY_BASELINE_LABEL);
    await user.click(screen.getByRole('button', { name: 'Clear 1 history state from history' }));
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

    const earlier = screen.getByRole('option', { name: 'Undo to this state: First edit 1' });
    fireEvent.focus(earlier);
    expect(earlier.tabIndex).toBe(0);
    fireEvent.focus(screen.getByRole('searchbox', { name: 'Search history' }));

    act(() => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Second roving document'));
      useEditorStore.getState().commitCompletedResourceCommand('Second edit 1', () => undefined, () => undefined);
      useEditorStore.getState().commitCompletedResourceCommand('Second edit 2', () => undefined, () => undefined);
    });

    const timeline = screen.getByRole('listbox', { name: 'History timeline' });
    const current = within(timeline).getByRole('option', { name: 'Current state: Second edit 2' });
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

    fireEvent.focus(screen.getByRole('option', { name: 'Undo to this state: Original edit 2' }));
    fireEvent.focus(screen.getByRole('searchbox', { name: 'Search history' }));
    act(() => {
      useEditorStore.getState().jumpToHistory(0);
      useEditorStore.getState().commitCompletedResourceCommand('Branch edit 2', () => undefined, () => undefined);
      useEditorStore.getState().commitCompletedResourceCommand('Branch edit 3', () => undefined, () => undefined);
    });

    const timeline = screen.getByRole('listbox', { name: 'History timeline' });
    expect(within(timeline).getByRole('option', { name: 'Current state: Branch edit 3' }).tabIndex).toBe(0);
    expect(within(timeline).getByRole('option', { name: 'Undo to this state: Branch edit 2' }).tabIndex).toBe(-1);
  });

  it('keeps DOM focus on the same command when the capped history shifts its index', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Trimmed roving document'));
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

    const focused = screen.getByRole('option', { name: 'Undo to this state: Trim command 119' });
    fireEvent.focus(focused);
    act(() => {
      useEditorStore.getState().commitCompletedResourceCommand('Trim command 121', () => undefined, () => undefined);
    });

    const retained = screen.getByRole('option', { name: 'Undo to this state: Trim command 119' });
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

    const option = screen.getByRole('option', { name: 'Undo to this state: Blur edit 1' });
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
    const current = within(timeline).getByRole('option', { name: 'Current state: Command 120' });
    expect(current.tabIndex).toBe(0);
    current.focus();
    fireEvent.keyDown(current, { key: 'ArrowUp' });

    const previous = within(timeline).getByRole('option', { name: 'Undo to this state: Command 119' });
    expect(document.activeElement).toBe(previous);
    expect(previous.tabIndex).toBe(0);

    fireEvent.keyDown(previous, { key: 'Home' });
    const first = within(timeline).getByRole('option', { name: 'Undo to this state: ' + HISTORY_BASELINE_LABEL });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    const second = within(timeline).getByRole('option', { name: 'Undo to this state: Command 1' });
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
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search history' }), { target: { value: 'Paint' } });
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
  const RECIPE_NAME = /Save These Steps as a Recipe/;

  function renderPanel() {
    return render(
      <CanvasActionsProvider>
        <TooltipProvider><HistoryPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );
  }

  it('keeps the recipe refusal reachable when there is nothing to record', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Empty recipe timeline'));
    renderPanel();

    const control = screen.getByRole('button', { name: RECIPE_NAME });
    expect(control.tagName).not.toBe('BUTTON');
    expect(control.hasAttribute('disabled')).toBe(false);
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.tabIndex).toBe(0);
    // A refusal a user cannot see is not reachable either. `h-7 w-full` names a box an INLINE box
    // does not take, so the stand-in rendered 184x15 against the enabled button's 264x28 until the
    // shared class named its display mode.
    expect(control.className).toContain('flex');
    control.focus();
    expect(globalThis.document.activeElement).toBe(control);
  });

  it('does not open the recorder from the refused control', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Refused recorder'));
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: RECIPE_NAME }));

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the recorder once an edit exists', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Recordable timeline'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    const user = userEvent.setup();
    renderPanel();

    const control = screen.getByRole('button', { name: RECIPE_NAME });
    expect(control.tagName).toBe('BUTTON');
    expect(control.getAttribute('aria-disabled')).toBeNull();
    await user.click(control);

    await waitFor(() => expect(screen.getByRole('dialog')).toBeDefined());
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
    expect(screen.getByRole('option').getAttribute('aria-label')).toBe('Undo to this state: Brightness');
    expect(bare.container.querySelector('[data-history-row-annotation]')).toBeNull();
    bare.unmount();

    render(row({ accessibleSuffix: 'Agent edit', badge: 'Agent' }));
    const annotated = screen.getByRole('option');
    expect(annotated.getAttribute('aria-label')).toBe('Undo to this state: Brightness. Agent edit');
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

describe('HistoryPanel snapshot toast copy', () => {
  /**
   * AGENTS.md binds curly quotes for every quoted name, and the same file's
   * recipe toast already shipped the correct form — these four were the last
   * straight-quote pairs on the surface. The assertions go through the exported
   * helpers rather than retyping the sentence, which is the other half of the
   * same section: a test that quotes the string cannot catch a punctuation
   * change, because the change lands in both places at once.
   */
  it('quotes a snapshot name the way the rest of the product does', () => {
    for (const sentence of [
      historySnapshotCreatedToast('Sky tone'),
      historySnapshotRenamedToast('Sky tone'),
      historySnapshotJumpedToast('Sky tone'),
      historySnapshotDeletedToast('Sky tone'),
    ]) {
      expect(sentence).toContain('“Sky tone”');
      expect(sentence).not.toContain('"');
      expect(sentence.endsWith('.')).toBe(true);
    }
  });

  it('creates a snapshot through the panel and toasts with that exact helper', async () => {
    const user = userEvent.setup();
    const showToast = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,snapshot' })),
      previewHistorySnapshot: vi.fn(),
      showToast,
    } as unknown as CanvasActions;
    const document = createBlankDocument(8, 8, 'Snapshot copy');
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
    const nameField = screen.getByLabelText('History snapshot name');
    await user.clear(nameField);
    await user.type(nameField, 'Sky tone');
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));

    // The render site must reach the helper, not a second copy of the sentence.
    expect(showToast).toHaveBeenCalledWith(historySnapshotCreatedToast('Sky tone'), 'success');
  });
});

describe('HistoryPanel snapshot and action continuity', () => {
  it('confirms a return only after native History reaches the snapshot state', async () => {
    const user = userEvent.setup();
    const showToast = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,snapshot' })),
      previewHistorySnapshot: vi.fn(),
      showToast,
    } as unknown as CanvasActions;
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Snapshot confirmed return'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><ActionsRegistrar actions={actions}><TooltipProvider><HistoryPanel /></TooltipProvider></ActionsRegistrar></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History snapshot name'));
    await user.type(screen.getByLabelText('History snapshot name'), 'Paint pass');
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));
    act(() => useEditorStore.getState().commitCompletedResourceCommand('Later edit', () => undefined, () => undefined));

    await user.click(screen.getByRole('button', { name: 'Jump to snapshot: Paint pass, State 2 · Paint stroke' }));

    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(showToast).toHaveBeenCalledWith(historySnapshotJumpedToast('Paint pass'), 'success');
  });

  it('does not report success when native History returns without moving to the snapshot', async () => {
    const user = userEvent.setup();
    const showToast = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,snapshot' })),
      previewHistorySnapshot: vi.fn(),
      showToast,
    } as unknown as CanvasActions;
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Snapshot unchanged return'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><ActionsRegistrar actions={actions}><TooltipProvider><HistoryPanel /></TooltipProvider></ActionsRegistrar></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History snapshot name'));
    await user.type(screen.getByLabelText('History snapshot name'), 'Paint pass');
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));
    act(() => useEditorStore.getState().undo());
    const nativeJump = useEditorStore.getState().jumpToHistory;
    const jumpToHistory = vi.fn();
    useEditorStore.setState({ jumpToHistory });

    await user.click(screen.getByRole('button', { name: 'Jump to snapshot: Paint pass, State 2 · Paint stroke' }));

    expect(jumpToHistory).toHaveBeenCalledOnce();
    expect(showToast).not.toHaveBeenCalledWith(historySnapshotJumpedToast('Paint pass'), 'success');
    useEditorStore.setState({ jumpToHistory: nativeJump });
  });

  it('keeps a create draft when its reviewed History changes, then preserves the selected retained state on refresh', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Snapshot source drift'));
    useEditorStore.getState().commitCompletedResourceCommand('First edit', () => undefined, () => undefined);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const nameField = screen.getByLabelText('History snapshot name') as HTMLInputElement;
    await user.clear(nameField);
    await user.type(nameField, 'Kept name');
    act(() => {
      useEditorStore.getState().commitCompletedResourceCommand('Later edit', () => undefined, () => undefined);
    });

    expect(within(screen.getByRole('dialog')).getByRole('status').textContent).toBe(HISTORY_SNAPSHOT_REVIEW_STALE_NOTICE);
    expect(nameField.value).toBe('Kept name');
    expect((screen.getByRole('button', { name: 'Create Snapshot' }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: HISTORY_SNAPSHOT_REFRESH_LABEL }));
    expect(nameField.value).toBe('Kept name');
    expect(screen.getByText('Reviewed state: State 2 · First edit')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));

    expect(screen.getByRole('button', { name: 'Jump to snapshot: Kept name, State 2 · First edit' })).toBeTruthy();
  });

  it('retires a pending create review when its document departs and does not reuse its name', async () => {
    const user = userEvent.setup();
    const original = createBlankDocument(8, 8, 'Snapshot departure');
    useEditorStore.getState().setDocument(original);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    const nameField = screen.getByLabelText('History snapshot name') as HTMLInputElement;
    await user.clear(nameField);
    await user.type(nameField, 'Departed name');
    act(() => useEditorStore.getState().setDocument(null));

    expect(screen.queryByRole('dialog', { name: 'Create History Snapshot' })).toBeNull();
    expect(useEditorStore.getState().document).toBeNull();

    act(() => useEditorStore.getState().setDocument(original));
    expect(screen.queryByRole('dialog', { name: 'Create History Snapshot' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Departed name/ })).toBeNull();
  });

  it('reports a snapshot return as unconfirmed when native History does not reach its anchor', async () => {
    const user = userEvent.setup();
    const showToast = vi.fn();
    const actions = {
      captureHistoryThumbnail: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,snapshot' })),
      previewHistorySnapshot: vi.fn(),
      showToast,
    } as unknown as CanvasActions;
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Snapshot jump outcome'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    render(<CanvasActionsProvider><ActionsRegistrar actions={actions}><TooltipProvider><HistoryPanel /></TooltipProvider></ActionsRegistrar></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History snapshot name'));
    await user.type(screen.getByLabelText('History snapshot name'), 'Current edit');
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));
    act(() => useEditorStore.getState().undo());

    const nativeJump = useEditorStore.getState().jumpToHistory;
    const jumpToHistory = vi.fn(() => { throw new Error('native jump failed'); });
    useEditorStore.setState({ jumpToHistory });
    await user.click(screen.getByRole('button', { name: 'Jump to snapshot: Current edit, State 2 · Paint stroke' }));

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

  it('returns focus to the stable Clear host after confirmation removes history', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Stable clear host'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    const clear = screen.getByRole('button', { name: 'Clear 1 history state from history' });
    await user.click(clear);
    await user.click(await screen.findByRole('button', { name: 'Clear History' }));

    await waitFor(() => {
      expect(globalThis.document.activeElement).toBe(clear);
      expect(clear.getAttribute('aria-disabled')).toBe('true');
    });
  });

  it('moves focus to the nearest remaining snapshot after deleting the focused row', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Snapshot deletion focus'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History snapshot name'));
    await user.type(screen.getByLabelText('History snapshot name'), 'First snapshot');
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));
    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History snapshot name'));
    await user.type(screen.getByLabelText('History snapshot name'), 'Second snapshot');
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));

    const deleteSecond = screen.getByRole('button', { name: 'Delete snapshot Second snapshot' });
    deleteSecond.focus();
    await user.click(deleteSecond);

    await waitFor(() => {
      expect(globalThis.document.activeElement).toBe(screen.getByRole('button', {
        name: 'Current snapshot: First snapshot, State 2 · Paint stroke',
      }));
    });
  });

  it('keeps a rename draft until submit, then explains a snapshot lost to a new history branch', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Snapshot branch'));
    useEditorStore.getState().commitCompletedResourceCommand('Original edit', () => undefined, () => undefined);
    render(<>
      <section id="canvas-workspace" tabIndex={-1} />
      <CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>
    </>);

    await user.click(screen.getByLabelText(HISTORY_SNAPSHOT_CREATE_LABEL));
    await user.clear(screen.getByLabelText('History snapshot name'));
    await user.type(screen.getByLabelText('History snapshot name'), 'Original snapshot');
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));
    await user.click(screen.getByRole('button', { name: 'Rename snapshot Original snapshot' }));
    const nameField = screen.getByLabelText('History snapshot name') as HTMLInputElement;
    await user.clear(nameField);
    await user.type(nameField, 'Draft rename');

    act(() => {
      useEditorStore.getState().undo();
      useEditorStore.getState().commitCompletedResourceCommand('Different edit', () => undefined, () => undefined);
    });
    expect(nameField.value).toBe('Draft rename');
    await user.click(screen.getByRole('button', { name: 'Save Name' }));

    expect(screen.queryByRole('dialog', { name: 'Rename History Snapshot' })).toBeNull();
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
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));
    await user.click(screen.getByRole('button', { name: /Rename snapshot/ }));
    act(() => {
      useEditorStore.getState().undo();
      useEditorStore.getState().commitCompletedResourceCommand('Different edit', () => undefined, () => undefined);
    });

    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Name' }));
    const copy = screen.getByRole('button', { name: 'Copy history summary' });
    act(() => frames.shift()?.(0));
    copy.focus();
    expect(globalThis.document.activeElement).toBe(copy);
    act(() => { for (const frame of frames) frame(0); });

    expect(globalThis.document.activeElement).toBe(copy);
  });

  it('retains snapshot changes through a panel remount and says when storage is unavailable', async () => {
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
    await user.clear(screen.getByLabelText('History snapshot name'));
    await user.type(screen.getByLabelText('History snapshot name'), 'Runtime snapshot');
    await user.click(screen.getByRole('button', { name: 'Create Snapshot' }));

    expect(screen.getByText(HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE)).toBeTruthy();
    view.rerender(<CanvasActionsProvider><TooltipProvider><div /></TooltipProvider></CanvasActionsProvider>);
    view.rerender(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    expect(screen.getByRole('button', {
      name: 'Current snapshot: Runtime snapshot, State 2 · Paint stroke',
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

    expect(screen.getByLabelText('History kind filters').getAttribute('role')).toBe('group');
    expect(screen.getByLabelText('History statistics').getAttribute('role')).toBe('group');

    // The memory stat is a Tab stop, so it has to be identifiable: a focus stop
    // that announces nothing is the failure this whole class produces.
    const memory = screen.getByLabelText(/^History memory/);
    expect(memory.getAttribute('role')).toBe('group');
    expect(memory.getAttribute('tabindex')).toBe('0');

    expect(Array.from(view.container.querySelectorAll(PROHIBITED_NAMING_HOSTS))).toEqual([]);
  });

  it('gives the memory figure its own full-width row inside the statistics group', () => {
    // Undo and Redo print a digit each; Memory prints a word, a byte figure, a bar and a
    // percentage. In the shipped three-up grid all four shared 82px and "43 KB" rendered as two
    // characters at every desktop viewport. jsdom does no layout, so the guard is structural: the
    // counters share one row, and the memory card is a sibling of that row, not a cell in it.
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

    expect(group.children).toHaveLength(2);
    expect(group.children[0]?.children).toHaveLength(2);
    expect(within(group.children[0] as HTMLElement).getByText('Undo')).toBeTruthy();
    expect(within(group.children[0] as HTMLElement).getByText('Redo')).toBeTruthy();
    // A Tooltip clones its child, so compare by containment rather than by identity.
    expect(group.children[1]?.contains(memory) || group.children[1] === memory).toBe(true);
    expect((group.children[0] as HTMLElement).contains(memory)).toBe(false);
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

  it('keeps no inadmissible prose token on the current row’s index', () => {
    const view = renderRow(0, 0);
    const row = screen.getByRole('option');

    // The row really is the `bg-active` case the admission table is consulted for.
    expect(row.className).toContain('bg-active');

    const className = indexSpan(view.container).className;
    for (const token of inadmissibleProseTokens('bg-active')) {
      expect(className, token).not.toContain(token);
    }
    expect(inadmissibleProseTokens('bg-active').length).toBeGreaterThan(0);
  });

  it('leaves every other row’s index muted', () => {
    // The fix is the current row inheriting its row, not a blanket brightening: an index that
    // out-shouts its own label on every row would trade one defect for another.
    const view = renderRow(1, 0);
    expect(indexSpan(view.container).className).toContain('text-muted');
  });
});
