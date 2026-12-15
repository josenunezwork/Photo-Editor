// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  HISTORY_RECORDER_COPY as COPY,
  historyRecorderRangeRow,
} from '@/ui/panels/history-recorder-lazy/historyRecorderCopy';
import { TooltipProvider } from '@/ui/primitives';

import { HistoryRecipeRecorderDialog } from './HistoryRecipeRecorderDialog';
import { useHistoryRecipeWorkflow } from './useHistoryRecipeWorkflow';

const LONG_STEP_LABEL = 'Add Exposure adjustment layer with studio highlight recovery and neutral contrast balance';

const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});

afterAll(() => {
  if (originalScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

function RecorderHarness() {
  const workflow = useHistoryRecipeWorkflow();
  return (
    <TooltipProvider>
      <button onClick={(event) => workflow.begin(event.currentTarget)} type="button">
        Review history
      </button>
      {workflow.review ? <HistoryRecipeRecorderDialog workflow={workflow} /> : null}
    </TooltipProvider>
  );
}

function installLongHistory() {
  useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Long step names'));
  useEditorStore.getState().setHubOpen(false);
  useEditorStore.getState().commitCompletedResourceCommand(LONG_STEP_LABEL, () => undefined, () => undefined);
  const layerId = useEditorStore.getState().activeLayerId;
  if (!layerId) throw new Error('Expected an active layer.');
  useEditorStore.getState().setLayerOpacity(layerId, 0.42);
}

function openRecorder() {
  render(<RecorderHarness />);
  const opener = screen.getByRole('button', { name: 'Review history' });
  const rect = new DOMRect(0, 0, 100, 30);
  vi.spyOn(opener, 'getClientRects').mockReturnValue(
    Object.assign([rect], { item: (index: number) => (index === 0 ? rect : null) }),
  );
  fireEvent.click(opener);
  expect(screen.getByRole('dialog')).toBeTruthy();
}

function expectSingleLineTrigger(trigger: HTMLElement) {
  const label = trigger.closest('label');
  expect(label).not.toBeNull();
  expect(label?.className).toContain('min-w-0');
  expect(label?.className).toContain('grid-cols-1');

  expect(trigger.className).toContain('w-full');
  expect(trigger.className).toContain('min-w-0');
  expect(trigger.className).toContain('overflow-hidden');
  expect(trigger.className).toContain('[&>span:first-child]:min-w-0');
  expect(trigger.className).toContain('[&>span:first-child]:flex-1');
  expect(trigger.className).toContain('[&>span:first-child]:truncate');
  expect(trigger.className).toContain('[&>span:first-child]:text-left');
  expect(trigger.className).toContain('[&>svg]:shrink-0');
}

describe('HistoryRecipeRecorderDialog From/Through Select triggers', () => {
  it('truncates long labels on one line, sets full trigger titles, and preserves full labels and titles in the option list', () => {
    installLongHistory();
    openRecorder();

    const fullLong = historyRecorderRangeRow(0, LONG_STEP_LABEL);
    const fullShort = historyRecorderRangeRow(1, 'Change layer opacity');

    const fromTrigger = screen.getByRole('combobox', { name: COPY.fromLabel });
    const throughTrigger = screen.getByRole('combobox', { name: COPY.throughLabel });

    expectSingleLineTrigger(fromTrigger);
    expectSingleLineTrigger(throughTrigger);

    // Full step label stays intact as trigger text (CSS-truncated) and as native title for hover.
    expect(fromTrigger.textContent).toBe(fullLong);
    expect(fromTrigger.getAttribute('title')).toBe(fullLong);
    expect(throughTrigger.textContent).toBe(fullShort);
    expect(throughTrigger.getAttribute('title')).toBe(fullShort);

    // Opening the real Select option list preserves the full label and title on each option.
    fireEvent.keyDown(fromTrigger, { key: 'Enter' });
    const listbox = screen.getByRole('listbox');
    const options = within(listbox).getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toBe(fullLong);
    expect(options[0]?.getAttribute('title')).toBe(fullLong);
    expect(options[1]?.textContent).toBe(fullShort);
    expect(options[1]?.getAttribute('title')).toBe(fullShort);

    // Picking a different step updates the trigger title synchronously.
    fireEvent.click(options[1]!);
    expect(fromTrigger.textContent).toBe(fullShort);
    expect(fromTrigger.getAttribute('title')).toBe(fullShort);
  });

  it('updates trigger titles to the choose prompt when endpoints are lost on renewal', () => {
    installLongHistory();
    openRecorder();

    act(() => {
      const state = useEditorStore.getState();
      useEditorStore.setState({
        history: {
          ...state.history,
          undoStack: state.history.undoStack.map((command) => ({ ...command })),
        },
      });
    });

    fireEvent.click(screen.getByRole('button', { name: COPY.refresh }));

    const fromTrigger = screen.getByRole('combobox', { name: COPY.fromLabel });
    const throughTrigger = screen.getByRole('combobox', { name: COPY.throughLabel });
    expect(fromTrigger.getAttribute('title')).toBe(COPY.choose);
    expect(throughTrigger.getAttribute('title')).toBe(COPY.choose);
  });
});
