// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadCustomAutomationRecipes } from '@/lib/automation/recipe/recipeStorage';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { HISTORY_RECORDER_COPY as COPY, historyRecorderCounts, historyRecorderRangeRow, historyRecorderSaved } from '@/ui/panels/history-recorder-lazy/historyRecorderCopy';

import { HistoryRecipeRecorderDialog } from './HistoryRecipeRecorderDialog';

type SelectStubProps = {
  disabled?: boolean;
  label: string;
  onChange?: (value: string) => void;
  options?: ReadonlyArray<{ disabled?: boolean; label: string; value: string }>;
  value: string;
};

// Stand in for Radix Select's portal with the same value/options contract.
vi.mock('@/ui/primitives', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/ui/primitives')>();
  return {
    ...original,
    Select: ({ disabled, label, onChange, options = [], value }: SelectStubProps) => (
      <select aria-label={label} data-select-primitive="" disabled={disabled} onChange={(event) => onChange?.(event.currentTarget.value)} value={value}>
        {options.map((option) => <option disabled={option.disabled} key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    ),
  };
});
import { useHistoryRecipeWorkflow } from './useHistoryRecipeWorkflow';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

function RecorderHarness() {
  const workflow = useHistoryRecipeWorkflow();
  return <TooltipProvider>
    <button onClick={(event) => workflow.begin(event.currentTarget)} type="button">Review history</button>
    {workflow.review ? <HistoryRecipeRecorderDialog workflow={workflow} /> : null}
  </TooltipProvider>;
}

function openRecorder() {
  render(<RecorderHarness />);
  const opener = screen.getByRole('button', { name: 'Review history' });
  const rect = new DOMRect(0, 0, 100, 30);
  vi.spyOn(opener, 'getClientRects').mockReturnValue(Object.assign([rect], { item: (index: number) => index === 0 ? rect : null }));
  fireEvent.click(opener);
  expect(screen.getByRole('dialog')).toBeTruthy();
}

function installHistory() {
  useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Recipe source'));
  useEditorStore.getState().setHubOpen(false);
  useEditorStore.getState().commitCompletedResourceCommand('Paint Stroke', () => undefined, () => undefined);
  const layerId = useEditorStore.getState().activeLayerId;
  if (!layerId) throw new Error('Expected an active layer.');
  useEditorStore.getState().setLayerOpacity(layerId, 0.42);
}

function chooseRange(from: number, through: number) {
  fireEvent.change(screen.getByLabelText(COPY.fromLabel), { target: { value: String(from) } });
  fireEvent.change(screen.getByLabelText(COPY.throughLabel), { target: { value: String(through) } });
}

describe('HistoryRecipeRecorderDialog', () => {
  it('opens on the whole history through the Select primitive', () => {
    installHistory();
    openRecorder();
    const from = screen.getByLabelText<HTMLSelectElement>(COPY.fromLabel);
    const through = screen.getByLabelText<HTMLSelectElement>(COPY.throughLabel);
    expect(from.hasAttribute('data-select-primitive')).toBe(true);
    expect(through.hasAttribute('data-select-primitive')).toBe(true);
    expect(from.value).toBe('0');
    expect(through.value).toBe('1');
    expect(screen.queryByRole('option', { name: COPY.choose })).toBeNull();
  });

  it('requires a supported range and retains the exact saved result for the captured source', () => {
    installHistory();
    openRecorder();
    const save = screen.getByRole('button', { name: COPY.save });
    // The default first → last range includes the unsupported Paint Stroke.
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText(COPY.fromLabel), { target: { value: '1' } });
    expect(screen.getByText(COPY.values)).toBeTruthy();
    expect(save.hasAttribute('disabled')).toBe(false);
    fireEvent.click(save);

    const recipes = loadCustomAutomationRecipes();
    expect(recipes).toMatchObject([{ name: COPY.defaultName, steps: [{ type: 'minted-layer-property', opacityBps: 4200 }] }]);
    expect(recipes).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toContain(historyRecorderSaved(COPY.defaultName, recipes[0]!.id, 1));
    expect(screen.queryByRole('button', { name: COPY.save })).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.close }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('names an unsupported selected command and refuses to save a partial range', () => {
    installHistory();
    openRecorder();
    chooseRange(0, 1);
    expect(within(screen.getByRole('region', { name: COPY.blockers })).getByText(historyRecorderRangeRow(0, 'Paint Stroke'))).toBeTruthy();
    expect(screen.getByText(COPY.blocked)).toBeTruthy();
    expect(screen.getByText(COPY.boundary)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.save }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(loadCustomAutomationRecipes()).toEqual([]);
  });

  it('retires a changed source preview and preserves drafts through explicit renewal', () => {
    installHistory();
    openRecorder();
    chooseRange(1, 1);
    const name = screen.getByLabelText<HTMLInputElement>(COPY.nameLabel);
    const description = screen.getByLabelText<HTMLTextAreaElement>(COPY.descriptionLabel);
    fireEvent.change(name, { target: { value: 'My treatment' } });
    fireEvent.change(description, { target: { value: 'Keep this draft' } });
    act(() => useEditorStore.getState().setLayerOpacity(useEditorStore.getState().activeLayerId!, 0.6));
    expect(screen.getByRole('button', { name: COPY.save }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByText(COPY.values)).toBeNull();
    expect(loadCustomAutomationRecipes()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: COPY.refresh }));
    expect(screen.getByLabelText(COPY.nameLabel)).toBe(name);
    expect(name).toBeInstanceOf(HTMLInputElement);
    expect(name.value).toBe('My treatment');
    expect(screen.getByLabelText(COPY.descriptionLabel)).toBe(description);
    expect(description).toBeInstanceOf(HTMLTextAreaElement);
    expect(description.value).toBe('Keep this draft');
    expect(screen.getByLabelText<HTMLSelectElement>(COPY.fromLabel).value).toBe('1');
    expect(screen.getByLabelText<HTMLSelectElement>(COPY.throughLabel).value).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(loadCustomAutomationRecipes()).toMatchObject([{ name: 'My treatment', steps: [{ type: 'minted-layer-property', opacityBps: 4200 }] }]);
  });

  it('does not substitute an equal-position command after source replacement and renewal', () => {
    installHistory();
    openRecorder();
    chooseRange(1, 1);
    act(() => {
      const state = useEditorStore.getState();
      useEditorStore.setState({ history: { ...state.history, undoStack: state.history.undoStack.map((command, index) => index === 1 ? { ...command } : command) } });
    });
    expect(screen.getByRole('button', { name: COPY.save }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: COPY.refresh }));
    expect(screen.getByLabelText<HTMLSelectElement>(COPY.fromLabel).value).toBe('none');
    expect(screen.getByLabelText<HTMLSelectElement>(COPY.throughLabel).value).toBe('none');
    expect(screen.getByText(COPY.endpointLost)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.save }).hasAttribute('disabled')).toBe(true);
    expect(loadCustomAutomationRecipes()).toEqual([]);
  });

  it('words every message for a person, not a storage spec', () => {
    const jargon = /localStorage|bytes|admitted|append|emitted|native|frozen|retired|transaction|interval/i;
    const all = [...Object.values(COPY), historyRecorderCounts(2, 1)];
    expect(all.filter((text) => jargon.test(text))).toEqual([]);
    expect(COPY.refused).toBe('Couldn’t save. Nothing was changed. Try again.');
  });
});
