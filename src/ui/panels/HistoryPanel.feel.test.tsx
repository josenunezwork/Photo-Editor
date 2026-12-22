// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { createHistoryBookmark, persistHistoryBookmarks } from '@/lib/history/historyBookmarks';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

import { HISTORY_UNDONE_DIVIDER } from './historyPanelCopy';
import { HistoryPanel, historyStepTimeLabel, stampHistoryCommands } from './HistoryPanel';

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useCanvasDraftHistoryStore.setState({ draft: null });
  useEditorStore.getState().setDocument(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function Register({ actions }: { readonly actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); }, [actions, setActions]);
  return null;
}

function seed(): HTMLElement {
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Feel'));
  for (const name of ['Paint 0', 'Paint 1', 'Paint 2']) {
    useEditorStore.getState().commitCompletedResourceCommand(name, () => undefined, () => undefined);
  }
  act(() => useEditorStore.getState().undo());
  return render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>).container;
}

describe('History row feel', () => {
  it('marks only the current step with an accent bar', () => {
    const container = seed();
    const bars = container.querySelectorAll('[data-history-current-bar]');
    expect(bars).toHaveLength(1);
    const row = bars[0]!.closest<HTMLElement>('[data-history-index]');
    expect(row?.getAttribute('aria-current')).toBe('step');
    expect(row?.dataset.historyPhase).toBe('current');
  });

  it('fades undone steps and restores them on hover or focus', () => {
    const container = seed();
    const future = container.querySelector<HTMLElement>('[data-history-phase="future"]');
    expect(future).not.toBeNull();
    expect(future!.className).toContain('opacity-70');
    expect(future!.className).toContain('hover:opacity-100');
    expect(future!.className).toContain('motion-reduce:transition-none');
    const past = container.querySelector<HTMLElement>('[data-history-phase="past"]');
    expect(past!.className).not.toContain('opacity-70');
  });

  it('names the undone steps once, above the first of them, and only while there are any', () => {
    const container = seed();
    act(() => useEditorStore.getState().undo());
    const dividers = container.querySelectorAll('[data-history-undone-divider]');
    expect(dividers).toHaveLength(1);
    expect(dividers[0]!.textContent).toBe(HISTORY_UNDONE_DIVIDER);
    expect(dividers[0]!.nextElementSibling).toBe(container.querySelector('[data-history-phase="future"]'));
    // The sentence is true: a new edit drops the undone steps.
    act(() => { useEditorStore.getState().commitCompletedResourceCommand('Branch', () => undefined, () => undefined); });
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(container.querySelector('[data-history-undone-divider]')).toBeNull();
  });

  it('leaves a step with no picture yet as a plain tile, and keeps room for a three-digit step number', () => {
    const container = seed();
    const tiles = container.querySelectorAll('[data-history-thumbnail-status]');
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) expect(tile.textContent).toBe('');
    expect(container.querySelector('[data-history-index] .numeric')?.className).toContain('w-5');
  });

  it('marks a step kept from Ask with the Ask sparkle and leaves other steps their kind icon', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Ask step'));
    for (const name of ['Paint 0', 'Ask: brighter, warmer']) {
      useEditorStore.getState().commitCompletedResourceCommand(name, () => undefined, () => undefined);
    }
    const { container } = render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    const marks = container.querySelectorAll('[data-history-ask-step]');
    expect(marks).toHaveLength(1);
    expect(marks[0]!.closest('[data-history-index]')?.getAttribute('aria-label')).toBe('Current step: Ask: brighter, warmer');
  });

  it('stamps a command once and reads the same time back', () => {
    const command = { label: 'x', do: () => undefined, undo: () => undefined };
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 15, 14, 5, 9));
    stampHistoryCommands([{ command }, { command: null }], Date.now());
    const first = historyStepTimeLabel(command);
    expect(first).toBe(
      new Date(2026, 11, 15, 14, 5, 9).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }),
    );
    expect(first).toMatch(/5:09/);
    vi.setSystemTime(new Date(2026, 11, 15, 16, 0, 0));
    stampHistoryCommands([{ command }], Date.now());
    expect(historyStepTimeLabel(command)).toBe(first);
    expect(historyStepTimeLabel(null)).toBeNull();
  });

  it('keeps the entries memo pure and the row time label optional for existing callers', () => {
    const source = readFileSync(resolve(__dirname, 'HistoryPanel.tsx'), 'utf8');
    expect(source).toContain(
      'const entries = useMemo(() => (hasDocument ? historyTimelineEntries(history) : []), [',
    );
    expect(source).toMatch(/timeLabel\?: string \| null;/);
    expect(source).toContain('stampHistoryCommands(entries, Date.now())');
  });

  it('shows the step time in the row tooltip on hover', async () => {
    const container = seed();
    const row = [...container.querySelectorAll<HTMLElement>('[data-history-phase]')]
      .find((node) => node.getAttribute('aria-label')?.includes('Paint 0'))!;
    const expected = historyStepTimeLabel(useEditorStore.getState().history.undoStack[0]!)!;
    expect(expected).toBeTruthy();
    act(() => row.focus());
    const hit = await screen.findByRole('tooltip');
    expect(hit.textContent).toContain(expected);
    expect(hit.textContent).toContain('Paint 0');
  });

  it('preserves real push times when edits happen before HistoryPanel mounts', () => {
    vi.useFakeTimers();
    const timeA = new Date(2026, 11, 15, 14, 0, 0);
    const timeB = new Date(2026, 11, 15, 14, 5, 30);
    const timeOpen = new Date(2026, 11, 15, 14, 10, 0);
    const format = (date: Date) =>
      date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });

    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Stamps'));
    vi.setSystemTime(timeA);
    useEditorStore.getState().commitCompletedResourceCommand('First edit', () => undefined, () => undefined);
    vi.setSystemTime(timeB);
    useEditorStore.getState().commitCompletedResourceCommand('Second edit', () => undefined, () => undefined);

    vi.setSystemTime(timeOpen);
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);

    const [first, second] = useEditorStore.getState().history.undoStack;
    expect(historyStepTimeLabel(first!)).toBe(format(timeA));
    expect(historyStepTimeLabel(second!)).toBe(format(timeB));
    expect(historyStepTimeLabel(first!)).not.toBe(format(timeOpen));
    expect(historyStepTimeLabel(second!)).not.toBe(format(timeOpen));
  });
});

describe('The panel while something is unfinished on the canvas', () => {
  const labels = () => useEditorStore.getState().history.undoStack.map((entry) => entry.label);
  const actionButton = (name: string) => screen.getByRole('button', { name });

  it('steps the open draft with Undo and Redo, and leaves the document history alone', () => {
    seed();
    const step = vi.fn();
    act(() => useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Pen anchor', canUndo: true, canRedo: true, step } }));
    const before = useEditorStore.getState().history;
    // False: the press was taken, so focus stays where the draft is.
    expect(fireEvent.mouseDown(actionButton('Undo Pen anchor'))).toBe(false);
    fireEvent.click(actionButton('Undo Pen anchor'));
    fireEvent.click(actionButton('Redo Pen anchor'));
    expect(step.mock.calls).toEqual([['undo'], ['redo']]);
    expect(useEditorStore.getState().history).toBe(before);

    act(() => useCanvasDraftHistoryStore.setState({ draft: null }));
    expect(fireEvent.mouseDown(actionButton('Undo Paint 1'))).toBe(true);
    fireEvent.click(actionButton('Undo Paint 1'));
    expect(labels()).toEqual(['Paint 0']);
  });

  it('refuses Undo at the start of a text edit instead of undoing the photo under it', () => {
    seed();
    const step = vi.fn();
    act(() => useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Text edit', canUndo: false, canRedo: false, step } }));
    fireEvent.click(actionButton('Finish or cancel this text to undo earlier steps'));
    fireEvent.click(actionButton('Nothing to redo'));
    expect(step).not.toHaveBeenCalled();
    expect(labels()).toEqual(['Paint 0', 'Paint 1']);
  });

  it('keeps a row or bookmark click from replacing the document an open text edit must commit to', () => {
    useEditorStore.setState((state) => ({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...state.collapsedPanels, history: false } }));
    seed();
    cleanup();
    const documentId = useEditorStore.getState().document!.id;
    const { bookmark, bookmarks } = createHistoryBookmark([], useEditorStore.getState().history, 'Sky tone');
    persistHistoryBookmarks(documentId, bookmarks);
    act(() => useEditorStore.getState().redo());
    let editing = true;
    const showToast = vi.fn();
    const actions = {
      hasInlineTextDraft: () => editing, previewHistorySnapshot: vi.fn(), requestHistoryThumbnail: vi.fn(), showToast,
    } as unknown as CanvasActions;
    const { container } = render(<CanvasActionsProvider><Register actions={actions} /><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    const first = () => container.querySelector<HTMLElement>('[data-history-index="0"]')!;
    const document = useEditorStore.getState().document;
    fireEvent.click(first());
    fireEvent.click(container.querySelector(`[data-history-snapshot-id="${bookmark!.id}"]`)!);
    expect(useEditorStore.getState().document).toBe(document);
    expect(labels()).toEqual(['Paint 0', 'Paint 1', 'Paint 2']);
    expect(screen.getAllByText(textPlacementCopy.finishCanvasDraft).length).toBeGreaterThan(0);
    expect(showToast.mock.calls[0]?.[0]).toBe(textPlacementCopy.finishCanvasDraft);

    editing = false;
    fireEvent.click(container.querySelector(`[data-history-snapshot-id="${bookmark!.id}"]`)!);
    expect(labels()).toEqual(['Paint 0', 'Paint 1']);
    fireEvent.click(first());
    expect(labels()).toEqual(['Paint 0']);
  });
});

it('says the oldest steps go once the timeline holds all it keeps, and not before', () => {
  seed();
  expect(screen.queryByText(/^History keeps the last/)).toBeNull();
  act(() => useEditorStore.setState((state) => ({ history: { ...state.history, maxDepth: 2 } })));
  expect(screen.getByText('History keeps the last 2 steps. Older ones can’t be undone.')).toBeTruthy();
});
