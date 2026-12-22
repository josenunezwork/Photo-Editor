// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { HISTORY_UNDONE_DIVIDER } from './historyPanelCopy';
import { HistoryPanel, historyStepTimeLabel, stampHistoryCommands } from './HistoryPanel';

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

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
