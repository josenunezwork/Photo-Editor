// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BUILT_IN_AUTOMATION_RECIPES, persistCustomAutomationRecipesChecked } from '@/lib/automation/recipe/recipes';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

import { ProjectAutomationWorkspace } from './ProjectAutomationWorkspace';
import type { ProjectAutomationJobReceipt, ProjectAutomationSubmission } from './projectAutomationModel';
import { PROJECT_AUTOMATION_LOCAL_COPY as COPY, PROJECT_AUTOMATION_SCOPE_COPY } from './projectAutomationWorkspaceCopy';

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
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  useLibraryStore.setState({ projects: [] });
});

describe('Run Recipe', () => {
  it('offers built-in and saved recipes for the captured selection with no other workflow doors', async () => {
    rememberProjectPhotoSelection(project.id, ['photo-2']);
    const saved = { ...BUILT_IN_AUTOMATION_RECIPES[0]!, id: 'saved-catalogue', name: 'Saved Catalogue' };
    expect(persistCustomAutomationRecipesChecked([saved])).toBe(true);
    const onSubmit = vi.fn(async (_submission: ProjectAutomationSubmission) => receipt);
    mount(onSubmit);

    expect(screen.getByRole('dialog', { name: COPY.title })).toBeTruthy();
    expect(screen.getByRole('combobox').textContent).toMatch(/^Social Pack Starter/u);
    expect(screen.getByText(PROJECT_AUTOMATION_SCOPE_COPY.scope(1, 1))).toBeTruthy();
    // The recipe runtime retains a version only for a completed run that changed the photo.
    expect(screen.getByText(/^Each photo the steps change is saved as an editable version in this project\. A photo that stays the same or needs a check gets no new version\./)).toBeTruthy();
    expect(screen.queryByText('photo-1', { exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: /Plan With AI|Treatment|Canary|Full Project Request/u })).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
    chooseSelectOption(screen.getByRole('combobox'), /^Saved Catalogue/u);
    fireEvent.click(screen.getByRole('button', { name: COPY.queue }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documentRefIds: ['photo-2'],
      projectId: project.id,
      recipe: expect.objectContaining({ id: saved.id }),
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

    const queue = screen.getByRole('button', { name: COPY.queue });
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
    fireEvent.click(screen.getByRole('button', { name: COPY.queue }));
    await screen.findByRole('heading', { name: COPY.queued });
    expect(onSubmit.mock.calls[1]?.[0].idempotencyKey).toBe(onSubmit.mock.calls[0]?.[0].idempotencyKey);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('checks execution permission again before submitting the reviewed recipe', () => {
    assertAvailable.mockImplementation(() => { throw new Error('Execution unavailable'); });
    const onSubmit = vi.fn(async () => receipt);
    mount(onSubmit);
    fireEvent.click(screen.getByRole('button', { name: COPY.queue }));
    expect(screen.getByRole('alert').textContent).toBe('Execution unavailable');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
