// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  bindHistoryRecipeMintWitnessPlanV1,
  consumeHistoryRecipeMintWitnessV1,
  createExactHistoryRecipeMintWitnessV1,
} from '@/lib/automation/recipe/historyRecipeMintWitness';
import { recordedFromHistoryV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { HistoryPanel, historyRecordingFoldsV1 } from './HistoryPanel';
import {
  HISTORY_BOOKMARKS_ABOUT_LABEL,
  HISTORY_RECORD_LABEL,
  HISTORY_RECORDING_BAR_LABEL,
  HISTORY_SNAPSHOT_EXPLAINER,
  historyRecordingMergedBadge,
  historyRecordingMergedSuffix,
  historyRecordingStepCount,
} from './historyPanelCopy';

function plain(label: string): Command {
  return { label, do: () => undefined, undo: () => undefined };
}

/** A command carrying a consumed mint witness, as the Brightness-Contrast producer leaves it. */
function brighten(value: number, key: string | null = 'effect-1'): Command {
  const command = plain('Brightness-Contrast: Contrast ' + value.toString());
  const before = createBlankDocument(2, 2);
  const witness = createExactHistoryRecipeMintWitnessV1(
    { type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'layer', params: { brightness: value } },
    { parentRecipeDigest: null, parentRecipeId: null, producer: 'operator-add-adjustment', stepIndex: null, supersedesKey: key },
    before,
  );
  const after = { ...before, revision: before.revision + 1 };
  bindHistoryRecipeMintWitnessPlanV1(witness, before, after);
  command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, after, command) ?? undefined;
  return command;
}

describe('historyRecordingFoldsV1 (the rows a recording keeps as one step)', () => {
  it('hides exactly the rows the recorder drops, and counts them on the row it keeps', () => {
    const before = plain('Before recording');
    const stack = [before, brighten(1), brighten(2), plain('Paint'), brighten(3), brighten(4, 'effect-2')];
    const session = { startIndex: 1, anchor: before };
    const folds = historyRecordingFoldsV1(stack, session);
    expect(folds).not.toBeNull();
    expect([...folds!.hidden].sort()).toEqual([1, 2]);
    expect([...folds!.merged]).toEqual([[4, 3]]);
    // Same rule as the recorder: every minted command it keeps is a row that stays.
    const kept = recordedFromHistoryV1(stack, { startIndex: 1, endIndex: stack.length - 1 }, new Map()).steps
      .map((step) => step.from.historyIndex);
    expect(kept).toEqual(expect.arrayContaining([4, 5]));
    for (const index of kept) expect(folds!.hidden.has(index)).toBe(false);
    for (const index of folds!.hidden) expect(kept).not.toContain(index);
  });

  it('never folds rows before the recording, or for a rewound or unmatched session', () => {
    const first = brighten(1);
    const stack = [first, brighten(2), brighten(3), brighten(4)];
    expect([...historyRecordingFoldsV1(stack, { startIndex: 1, anchor: first })!.hidden]).toEqual([1, 2]);
    expect(historyRecordingFoldsV1(stack, { startIndex: 1, anchor: plain('other') })).toBeNull();
    expect(historyRecordingFoldsV1(stack.slice(0, 0), { startIndex: 1, anchor: first })).toBeNull();
    expect(historyRecordingFoldsV1([brighten(1, null), brighten(2, null)], { startIndex: 0, anchor: null })).toBeNull();
  });
});

describe('review round 1: folds match the recorder exactly', () => {
  it('folds every superseded row (bookmarked or not), counts every merged change, and maps each to the kept row', () => {
    const anchor = plain('Before');
    const stack = [anchor, brighten(1), brighten(2), brighten(3)];
    const folds = historyRecordingFoldsV1(stack, { startIndex: 1, anchor })!;
    const steps = recordedFromHistoryV1(stack, { startIndex: 1, endIndex: 3 }, new Map()).steps;
    const visible = [1, 2, 3].filter((index) => !folds.hidden.has(index));
    expect(visible.length).toBe(steps.length);
    expect(folds.merged.get(3)).toBe(3);
    expect(folds.keptOf.get(1)).toBe(3);
    expect(folds.keptOf.get(2)).toBe(3);
  });
});

describe('History recording bar and bookmarks help', () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false } });
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Record bar'));
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
    vi.restoreAllMocks();
  });

  function renderPanel() {
    return render(<TooltipProvider><CanvasActionsProvider><HistoryPanel /></CanvasActionsProvider></TooltipProvider>);
  }

  it('shows a recording bar above Undo with Stop and Cancel, and keeps the drive anchor on Record', async () => {
    renderPanel();
    const record = document.querySelector('[data-testid="drive-history-record"]');
    expect(record).toBeTruthy();
    fireEvent.click(record!);
    await waitFor(() => expect(document.querySelector('[data-history-recording-bar] [data-recording-label]')).toBeTruthy(), { timeout: 4000 });
    const bar = screen.getByRole('group', { name: HISTORY_RECORDING_BAR_LABEL });
    expect(bar.hasAttribute('data-history-recording-row')).toBe(true);
    expect(bar.querySelector('[data-history-recording-word]')?.textContent).toContain(HISTORY_RECORDING_BAR_LABEL);
    expect(bar.querySelector('[data-history-recording-word]')?.getAttribute('aria-hidden')).toBe('true');
    // Stop keeps its exact name: the automation-recorded drive scenario clicks it by name.
    const stop = screen.getByRole('button', { name: 'Stop' });
    expect(bar.contains(stop)).toBe(true);
    expect(bar.contains(screen.getByRole('button', { name: 'Cancel recording' }))).toBe(true);
    const undo = screen.getAllByRole('button').find((button) => /undo/i.test(button.getAttribute('aria-label') ?? ''))!;
    expect(undo).toBeTruthy();
    expect(bar.compareDocumentPosition(undo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the resting Record pill is a word only: the red dot belongs to the live Recording bar', async () => {
    renderPanel();
    const record = document.querySelector('[data-testid="drive-history-record"]')!;
    expect(record.textContent).toBe(HISTORY_RECORD_LABEL);
    expect(record.querySelector('.rounded-full')).toBeNull();
    fireEvent.click(record);
    await waitFor(() => expect(document.querySelector('[data-history-recording-bar] [data-recording-label]')).toBeTruthy(), { timeout: 4000 });
    expect(document.querySelector('[data-history-recording-bar] .bg-danger-action')).not.toBeNull();
  });

  it('shows changes the recording keeps as one step as one History row', async () => {
    renderPanel();
    fireEvent.click(document.querySelector('[data-testid="drive-history-record"]')!);
    await waitFor(() => expect(document.querySelector('[data-recording-label]')).toBeTruthy(), { timeout: 4000 });
    act(() => {
      const history = useEditorStore.getState().history;
      useEditorStore.setState({ history: { ...history, undoStack: [brighten(1), brighten(2), brighten(3)], redoStack: [] } });
    });
    const rows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-history-index]'))
      .filter((row) => row.dataset.historyIndex !== '-1');
    await waitFor(() => expect(rows().length).toBe(1));
    const row = rows()[0]!;
    expect(row.dataset.historyIndex).toBe('2');
    expect(row.getAttribute('aria-label')).toContain(historyRecordingMergedSuffix(3));
    expect(row.querySelector('[data-history-row-annotation]')?.textContent).toBe(historyRecordingMergedBadge(3));
    // The bar counts what Stop will save (one step), not the three history entries.
    const count = document.querySelector('[data-history-recording-bar] [data-history-recording-count]');
    const saved = recordedFromHistoryV1(useEditorStore.getState().history.undoStack, { startIndex: 0, endIndex: 2 }, new Map()).steps.length;
    expect(saved).toBe(1);
    expect(count?.querySelector('[aria-hidden="true"]')?.textContent).toBe(historyRecordingStepCount(saved));
    expect(count?.querySelector('.sr-only')?.textContent).toContain(historyRecordingStepCount(saved));
    // Cancel: every row comes back.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel recording' }));
    await waitFor(() => expect(rows().length).toBe(3));
  });

  it('turns the bookmarks explainer into a "?" tooltip that screen readers still hear', () => {
    renderPanel();
    // The Bookmarks card waits for the first edit.
    act(() => {
      useEditorStore.getState().commitCompletedResourceCommand('Paint', () => undefined, () => undefined);
    });
    const about = screen.getByRole('button', { name: HISTORY_BOOKMARKS_ABOUT_LABEL });
    const explainer = document.getElementById('history-snapshots-explainer');
    expect(explainer?.textContent).toBe(HISTORY_SNAPSHOT_EXPLAINER);
    expect(explainer?.className).toContain('sr-only');
    expect(about.getAttribute('aria-describedby')).toBe('history-snapshots-explainer');
    expect(about.closest('section')?.getAttribute('aria-describedby')).toBe('history-snapshots-explainer');
  });
});
