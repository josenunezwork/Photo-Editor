// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { historyRecipeMintBlockerCopy } from '@/lib/automation/recipe/historyRecipeRecorder';
import { loadCustomAutomationRecipes, persistCustomAutomationRecipes } from '@/lib/automation/recipe/recipeStorage';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { HISTORY_RECORDER_COPY as COPY, historyRecorderCounts, historyRecorderRangeRow, historyRecorderSaved } from '@/ui/panels/history-recorder-lazy/historyRecorderCopy';

import { HistoryRecipeRecorderDialog } from './HistoryRecipeRecorderDialog';
import { HISTORY_RECIPE_WORKFLOW_COPY } from './historyRecipeWorkflowCopy';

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
import { clearRecordedStepsSource, recordedStepsSource } from '@/ui/automation/projectMission/recordedStepsSource';
import { useLibraryStore } from '@/state/libraryStore';

const link = vi.hoisted(() => ({ projectId: null as string | null }));
vi.mock('@/ui/projects/projectDocumentLinkage', () => ({
  getProjectDocumentLink: () => (link.projectId ? { projectId: link.projectId, refId: 'photo-1' } : undefined),
}));
vi.mock('@/lib/shell/projectHub', () => ({ openProjectHub: (options: { onApplied?: () => void }) => options.onApplied?.() }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  link.projectId = null;
  clearRecordedStepsSource();
  useLibraryStore.setState({ projects: [], projectAutomationProjectId: null });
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

  it('shows each blocked step inline with its reason, omits any separate blockers card list, and refuses to save a partial range', () => {
    installHistory();
    openRecorder();
    chooseRange(0, 1);
    const list = screen.getByRole('list', { name: COPY.historyList });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    const expectedReason = historyRecipeMintBlockerCopy({
      historyIndex: 0,
      label: 'Paint Stroke',
      reason: 'missing-exact-step',
    });
    expect(within(items[0]!).getByText(historyRecorderRangeRow(0, 'Paint Stroke'))).toBeTruthy();
    expect(within(items[0]!).getByText(expectedReason)).toBeTruthy();
    expect(within(items[1]!).getByText(historyRecorderRangeRow(1, 'Change layer opacity'))).toBeTruthy();
    expect(within(items[1]!).queryByText(expectedReason)).toBeNull();
    // No duplicate "Commands Blocking This Recipe" card list below the step list.
    expect(screen.queryByRole('region', { name: /Commands Blocking/i })).toBeNull();
    expect(screen.queryByText(/Commands Blocking/i)).toBeNull();
    expect(within(list).getAllByText(historyRecorderRangeRow(0, 'Paint Stroke'))).toHaveLength(1);
    expect(screen.getAllByText(expectedReason)).toHaveLength(1);

    expect(screen.getByText(COPY.blocked)).toBeTruthy();
    expect(COPY.blocked).not.toMatch(/listed below/i);
    expect(screen.getByText(COPY.boundary)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.save }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(loadCustomAutomationRecipes()).toEqual([]);

    // Narrowing the range clears the inline blocker subtitle on the out-of-range row.
    chooseRange(1, 1);
    expect(within(list).queryByText(expectedReason)).toBeNull();
    expect(screen.queryByText(COPY.blocked)).toBeNull();
    expect(screen.getByRole('button', { name: COPY.save }).hasAttribute('disabled')).toBe(false);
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

  it('uses the shared Dialog shell with icon tile, subtitle, header close button, ellipsis-free dialog title, and initial focus on Name', () => {
    installHistory();
    openRecorder();
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(COPY.title).toBe('Save These Steps');
    expect(HISTORY_RECIPE_WORKFLOW_COPY.title).toBe('Save These Steps…');
    expect(screen.getByRole('heading', { name: 'Save These Steps' })).toBeTruthy();
    expect(dialog.textContent).toContain('From “Recipe source” · 2 steps selected');

    const nameInput = screen.getByLabelText<HTMLInputElement>(COPY.nameLabel);
    expect(globalThis.document.activeElement).toBe(nameInput);

    const headerClose = screen.getByRole('button', { name: 'Close Save These Steps dialog' });
    expect(globalThis.document.activeElement).not.toBe(headerClose);
    fireEvent.click(headerClose);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('tucks the internal ID under collapsed Details and keeps steps saved earlier unchanged', () => {
    const legacyRecipe = {
      id: 'legacy-stored-recipe-v1',
      name: 'Existing Catalog Look',
      description: 'Saved in the existing main format.',
      loop: 'product-cleanup' as const,
      tags: ['local-custom'],
      steps: [{ type: 'isolate-subject' as const }],
    };
    persistCustomAutomationRecipes([legacyRecipe]);

    installHistory();
    openRecorder();
    chooseRange(1, 1);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));

    const recipes = loadCustomAutomationRecipes();
    expect(recipes).toHaveLength(2);
    expect(recipes[0]).toEqual(legacyRecipe);
    expect(recipes[1]).toMatchObject({ name: COPY.defaultName, steps: [{ type: 'minted-layer-property', opacityBps: 4200 }] });

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="success"]')).not.toBeNull();

    const status = screen.getByRole('status');
    const recipeDetails = status.querySelector('details');
    expect(recipeDetails).not.toBeNull();
    expect(recipeDetails?.hasAttribute('open')).toBe(false);
    // Main summary stays ID-free while the support disclosure holds the Recipe ID.
    const visibleParagraph = status.querySelector('p');
    expect(visibleParagraph?.textContent).not.toContain(recipes[1]!.id);
    expect(recipeDetails?.textContent).toContain(recipes[1]!.id);
  });

  it('keeps many blocked steps inline in the scrollable step list without a duplicate section and renders no sub-11px text', () => {
    useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Many blockers'));
    useEditorStore.getState().setHubOpen(false);
    for (let i = 1; i <= 7; i += 1) {
      useEditorStore.getState().commitCompletedResourceCommand(`Paint ${i.toString()}`, () => undefined, () => undefined);
    }
    openRecorder();
    const list = screen.getByRole('list', { name: COPY.historyList });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(7);
    expect(within(items[5]!).getByText(historyRecorderRangeRow(5, 'Paint 6'))).toBeTruthy();
    expect(within(items[6]!).getByText(historyRecorderRangeRow(6, 'Paint 7'))).toBeTruthy();
    expect(within(list).getAllByText('This step can’t be repeated on other photos.')).toHaveLength(7);
    expect(screen.queryByRole('region', { name: /Commands Blocking/i })).toBeNull();
    expect(screen.queryByText(/more blocking/i)).toBeNull();

    const dialog = screen.getByRole('dialog');
    expect(dialog.innerHTML).not.toContain('text-[10px]');
  });

  it('after saving from a project photo, one primary action opens Apply Recorded Steps on that project', async () => {
    link.projectId = 'p1';
    useLibraryStore.setState({ projects: [{ id: 'p1', name: 'Shop', createdAt: 1 } as never] });
    installHistory();
    openRecorder();
    chooseRange(1, 1);
    expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(useLibraryStore.getState().projectAutomationProjectId).toBe('p1'));
    expect(recordedStepsSource('p1')).toBe('photo-1');
  });

  it('after saving from any other photo, says where the steps are', () => {
    installHistory();
    openRecorder();
    chooseRange(1, 1);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(screen.getByText(COPY.where)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  });
});
