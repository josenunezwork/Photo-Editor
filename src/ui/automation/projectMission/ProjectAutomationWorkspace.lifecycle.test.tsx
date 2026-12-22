// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BUILT_IN_AUTOMATION_RECIPES, persistCustomAutomationRecipesChecked } from '@/lib/automation/recipe/recipes';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

import { ProjectAutomationWorkspace } from './ProjectAutomationWorkspace';
import { clearRecordedStepsSource, rememberRecordedStepsSource } from './recordedStepsSource';
import type { ProjectAutomationJobReceipt, ProjectAutomationSubmission } from './projectAutomationModel';
import { PROJECT_AUTOMATION_APPLY_COPY as APPLY, PROJECT_AUTOMATION_LOCAL_COPY as COPY, PROJECT_AUTOMATION_SCOPE_COPY } from './projectAutomationWorkspaceCopy';

const assertAvailable = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/recipe/executionGate', () => ({
  automationExecutionGate: {
    assertAvailable,
    getCapability: () => ({ available: true, mode: 'test-fifo' }),
  },
}));
vi.mock('@/ui/automation/jobs/AutomationCurrentRun', () => ({
  AutomationCurrentRun: () => null,
}));

const project: LibraryProject = {
  id: 'recipe-project',
  name: 'Catalogue',
  createdAt: 1,
  updatedAt: 2,
  documents: ['photo-1', 'photo-2'].map((id) => ({
    id, title: id, width: 100, height: 100, layerCount: 1, thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: id }, addedAt: 1,
  })),
};

const receipt: ProjectAutomationJobReceipt = {
  dedupeKey: 'recipe-dedupe',
  jobId: 'recipe-job',
  status: 'created',
  durableStatus: 'queued',
};

function mount(onSubmit: (submission: ProjectAutomationSubmission) => Promise<ProjectAutomationJobReceipt>) {
  const onClose = vi.fn();
  render(<ProjectAutomationWorkspace onClose={onClose} onSubmit={onSubmit} projectId={project.id} />);
  return onClose;
}

beforeEach(() => {
  useLibraryStore.setState({ projects: [project] });
  rememberProjectPhotoSelection(project.id, []);
  assertAvailable.mockReset();
  clearRecordedStepsSource();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  useLibraryStore.setState({ projects: [] });
});

describe('Apply Recorded Steps', () => {
  it('opens on the steps saved last, for the selected photos, with one primary action that names the count', async () => {
    rememberProjectPhotoSelection(project.id, ['photo-2']);
    const saved = { ...BUILT_IN_AUTOMATION_RECIPES[0]!, id: 'saved-catalogue', name: 'Saved Catalogue' };
    const older = { ...saved, id: 'saved-older', name: 'Older Steps' };
    expect(persistCustomAutomationRecipesChecked([older, saved])).toBe(true);
    const onSubmit = vi.fn(async (_submission: ProjectAutomationSubmission) => receipt);
    mount(onSubmit);

    expect(screen.getByRole('dialog', { name: COPY.title })).toBeTruthy();
    expect(screen.getByRole('combobox').textContent).toMatch(/^Saved Catalogue/u);
    expect(screen.getByText(APPLY.chosen(1, 1))).toBeTruthy();
    expect(screen.getByText(PROJECT_AUTOMATION_SCOPE_COPY.retained)).toBeTruthy();
    // The recipe runtime retains a version only for a completed run that changed the photo.
    expect(screen.getByText(/^Each photo the steps change is saved as an editable version in this project\. A photo that stays the same or needs a check gets no new version\./)).toBeTruthy();
    expect(screen.queryByText(COPY.noOwnSteps)).toBeNull();
    expect(screen.queryByText('photo-1', { exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: /Plan With AI|Treatment|Canary|Full Project Request/u })).toBeNull();
    expect(screen.getByText('Nothing is opened or changed until you apply the steps.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
    chooseSelectOption(screen.getByRole('combobox'), /^Older Steps/u);
    fireEvent.click(screen.getByRole('button', { name: APPLY.action(1) }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documentRefIds: ['photo-2'],
      projectId: project.id,
      recipe: expect.objectContaining({ id: older.id }),
    }));
    const heading = await screen.findByRole('heading', { name: COPY.queued });
    expect(document.activeElement).toBe(heading);
  });

  it('fences repeated presses and close while enqueueing, then retries a failed submission with the same identity', async () => {
    let reject!: (error: Error) => void;
    const pending = new Promise<ProjectAutomationJobReceipt>((_, refuse) => { reject = refuse; });
    const onSubmit = vi.fn<(submission: ProjectAutomationSubmission) => Promise<ProjectAutomationJobReceipt>>()
      .mockReturnValueOnce(pending).mockResolvedValueOnce(receipt);
    const onClose = mount(onSubmit);

    const queue = screen.getByRole('button', { name: APPLY.action(2) });
    fireEvent.click(queue);
    fireEvent.click(queue);
    const close = screen.getByRole('button', { name: COPY.close }) as HTMLButtonElement;
    expect(close.disabled).toBe(false);
    expect(close.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(close);
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0].documentRefIds).toEqual(['photo-1', 'photo-2']);

    await act(async () => { reject(new Error('Queue unavailable')); });
    expect(screen.getByRole('alert').textContent).toBe('Queue unavailable');
    expect(close.disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: APPLY.action(2) }));
    await screen.findByRole('heading', { name: COPY.queued });
    expect(onSubmit.mock.calls[1]?.[0].idempotencyKey).toBe(onSubmit.mock.calls[0]?.[0].idempotencyKey);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves a photo out when its box is unticked, and says why nothing can run with none ticked', () => {
    const onSubmit = vi.fn(async (_submission: ProjectAutomationSubmission) => receipt);
    mount(onSubmit);
    fireEvent.click(screen.getByRole('checkbox', { name: 'photo-1' }));
    expect(screen.getByText(APPLY.chosen(1, 2))).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'photo-2' }));
    expect((screen.getByRole('button', { name: APPLY.action(0) }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText(COPY.choosePhotos).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: COPY.selectAll }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'photo-1' }));
    fireEvent.click(screen.getByRole('button', { name: APPLY.action(1) }));
    expect(onSubmit.mock.calls[0]?.[0].documentRefIds).toEqual(['photo-2']);
  });

  it('shows a photo it cannot open, says why, and never submits it', () => {
    useLibraryStore.setState({ projects: [{ ...project, documents: [project.documents[0]!, { ...project.documents[1]!, source: { kind: 'folder', grantId: 'g', path: 'photo-2' } as never }] }] });
    const onSubmit = vi.fn(async (_submission: ProjectAutomationSubmission) => receipt);
    mount(onSubmit);
    const box = screen.getByRole('checkbox', { name: 'photo-2' }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(true);
    expect(screen.getByText('Linked from a folder. Open it and save it to this project first.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: APPLY.action(1) }));
    expect(onSubmit.mock.calls[0]?.[0].documentRefIds).toEqual(['photo-1']);
  });

  it('starts with the photo the steps were recorded on unticked, since it already has them', () => {
    rememberRecordedStepsSource({ projectId: project.id, refId: 'photo-1' });
    mount(vi.fn(async () => receipt));
    expect((screen.getByRole('checkbox', { name: 'photo-1' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(APPLY.recordedHere)).toBeTruthy();
    expect(screen.getByRole('button', { name: APPLY.action(1) })).toBeTruthy();
  });

  it('refuses a selection holding a photo that has left the project until the person chooses again', () => {
    rememberProjectPhotoSelection(project.id, ['photo-1', 'gone']);
    mount(vi.fn(async () => receipt));
    expect((screen.getByRole('button', { name: APPLY.action(1) }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText('Some photos you selected are no longer in this project. Choose the photos again.').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: APPLY.allPhotos(2) }));
    expect((screen.getByRole('button', { name: APPLY.action(2) }) as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: /^Photos/u }));
  });

  it('names downloads only for steps that export, and shows no batch vocabulary', () => {
    const exporting = BUILT_IN_AUTOMATION_RECIPES[0]!;
    mount(vi.fn(async () => receipt));
    const files = exporting.steps.filter(step => step.type === 'export').length;
    expect(screen.getByText(APPLY.downloads(files))).toBeTruthy();
    expect(screen.getByText(COPY.noOwnSteps)).toBeTruthy();
    for (const line of [...Object.values(COPY).map(value => typeof value === 'function' ? value('queued') : value), APPLY.action(2), APPLY.downloads(2), APPLY.allPhotos(2)]) {
      expect(line).not.toMatch(/\b(batch|targets?|recipes?|artifacts?|sources?|plan)\b/iu);
    }
    cleanup();
    const quiet = { ...exporting, id: 'quiet', name: 'Quiet', steps: exporting.steps.filter(step => step.type !== 'export') };
    expect(persistCustomAutomationRecipesChecked([quiet])).toBe(true);
    mount(vi.fn(async () => receipt));
    expect(screen.queryByText(/also download/u)).toBeNull();
  });

  it('checks execution permission again before submitting the reviewed recipe', () => {
    assertAvailable.mockImplementation(() => { throw new Error('Execution unavailable'); });
    const onSubmit = vi.fn(async () => receipt);
    mount(onSubmit);
    fireEvent.click(screen.getByRole('button', { name: APPLY.action(2) }));
    expect(screen.getByRole('alert').textContent).toBe('Execution unavailable');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
