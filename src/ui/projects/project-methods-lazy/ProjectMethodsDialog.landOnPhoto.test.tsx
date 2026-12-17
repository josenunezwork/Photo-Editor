// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog, type ProjectMethodsDialogProps } from './ProjectMethodsDialog';

// The check strip's shown photo reaches Review: the dialog forwards reviewPhotoId as Review's focusRefId.

const ports = vi.hoisted(() => ({ saved: vi.fn(), coverage: vi.fn() }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(),
  readSavedProjectMethods: ports.saved,
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: ports.coverage }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn(), requestJobControl: vi.fn() }) }));
vi.mock('./ProjectMethodReview', () => ({ ProjectMethodReview: ({ jobId, initialSection, focusRefId, focusAfterRefId }: {
  jobId: string; initialSection?: string; focusRefId?: string; focusAfterRefId?: string;
}) => <div data-focus-after={focusAfterRefId ?? ''} data-focus-ref={focusRefId ?? ''} data-review-job={jobId} data-section={initialSection ?? ''} /> }));

const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [] };
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  ports.saved.mockResolvedValue({ methods: [] });
  ports.coverage.mockReturnValue(new Map());
  useAutomationJobsStore.setState({ jobs: [{ id: 'run', status: 'succeeded', createdAt: 2, updatedAt: 2,
    plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: project.id },
      projectMethod: { projectCreatedAt: project.createdAt, targets: [] } } } as unknown as AutomationJobRecord] });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); useAutomationJobsStore.setState({ jobs: [] }); });

const mount = (props: Partial<ProjectMethodsDialogProps>) => render(<TooltipProvider>
  <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} reviewJobId="run" {...props} />
</TooltipProvider>);
const review = async () => {
  await screen.findByRole('dialog');
  const element = document.querySelector<HTMLElement>('[data-review-job="run"]');
  expect(element).not.toBeNull();
  return element!.dataset;
};

it('forwards the strip\'s photo to Review when opened on Need a check', async () => {
  mount({ reviewSection: 'checks', reviewPhotoId: 'photo-23' });
  const data = await review();
  expect(data.section).toBe('checks');
  expect(data.focusRef).toBe('photo-23');
  expect(data.focusAfter).toBe('');
});

it('passes no photo when none was given or Review opens on another section', async () => {
  mount({ reviewSection: 'checks' });
  expect((await review()).focusRef).toBe('');
  cleanup();
  mount({ reviewSection: 'ready', reviewPhotoId: 'photo-23' });
  expect((await review()).focusRef).toBe('');
});
