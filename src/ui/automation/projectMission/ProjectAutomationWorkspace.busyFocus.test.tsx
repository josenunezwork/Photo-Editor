// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

import { ProjectAutomationWorkspace } from './ProjectAutomationWorkspace';
import type { ProjectAutomationJobReceipt, ProjectAutomationSubmission } from './projectAutomationModel';
import { PROJECT_AUTOMATION_APPLY_COPY as APPLY, PROJECT_AUTOMATION_LOCAL_COPY as COPY } from './projectAutomationWorkspaceCopy';

vi.mock('@/lib/automation/recipe/executionGate', () => ({
  automationExecutionGate: { assertAvailable: vi.fn(), getCapability: () => ({ available: true, mode: 'test-fifo' }) },
}));
vi.mock('@/ui/automation/jobs/AutomationCurrentRun', () => ({ AutomationCurrentRun: () => null }));

const project: LibraryProject = {
  id: 'busy-project', name: 'Catalogue', createdAt: 1, updatedAt: 2,
  documents: ['photo-1', 'photo-2'].map((id) => ({ id, title: id, width: 100, height: 100, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: id }, addedAt: 1 })),
};
const receipt: ProjectAutomationJobReceipt = { dedupeKey: 'd', jobId: 'j', status: 'created', durableStatus: 'queued' };
beforeEach(() => { useLibraryStore.setState({ projects: [project] }); rememberProjectPhotoSelection(project.id, []); });
afterEach(() => { cleanup(); localStorage.clear(); useLibraryStore.setState({ projects: [] }); });

it('keeps Queue and both Close buttons focusable but inert while queueing, and a second click queues once', async () => {
  let settle!: (value: ProjectAutomationJobReceipt) => void;
  const onSubmit = vi.fn<(submission: ProjectAutomationSubmission) => Promise<ProjectAutomationJobReceipt>>(() => new Promise((resolve) => { settle = resolve; }));
  const onClose = vi.fn();
  render(<ProjectAutomationWorkspace onClose={onClose} onSubmit={onSubmit} projectId={project.id} />);
  const queue = screen.getByRole('button', { name: APPLY.action(2) }) as HTMLButtonElement;
  queue.focus();
  fireEvent.click(queue);
  const busy = screen.getByRole('button', { name: COPY.queueing }) as HTMLButtonElement;
  expect(busy).toBe(queue);
  expect(document.activeElement).toBe(queue);
  expect(busy.disabled).toBe(false);
  expect(busy.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(busy);
  expect(onSubmit).toHaveBeenCalledTimes(1);
  for (const close of screen.getAllByRole('button', { name: /^close$/iu }) as HTMLButtonElement[]) {
    expect(close.disabled).toBe(false);
    expect(close.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(close);
  }
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { settle(receipt); });
});
