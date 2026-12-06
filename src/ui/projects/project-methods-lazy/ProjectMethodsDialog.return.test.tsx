// @vitest-environment jsdom
import { StrictMode, useEffect, useState } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { rememberProjectMethodReturn, subscribeProjectMethodReview, takeProjectMethodReturn, takeProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(),
  readSavedProjectMethods: async () => ({ methods: [] }),
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));

const ids = ['photo-a', 'photo-b', 'photo-c'];
const project: LibraryProject = {
  id: 'catalogue-return', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ids.map(id => ({
    id, title: id, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: id },
  })),
};
const jobId = 'finished-review';

afterEach(() => {
  cleanup();
  takeProjectMethodReview(project.id);
  takeProjectMethodReturn(project.id, null);
  useAutomationJobsStore.setState({ jobs: [] });
  vi.restoreAllMocks();
});

it.each([
  { opened: 'photo-a', next: 'photo-c', adjusted: false },
  { opened: 'photo-c', next: 'photo-a', adjusted: false },
  { opened: 'photo-a', next: 'photo-c', adjusted: true },
])('restores review on Back from $opened and focuses $next once (adjusted: $adjusted)', async ({ opened, next, adjusted }) => {
  const records = ids.map((documentRefId, ordinal) => ({
    jobId, ordinal, documentRefId, status: ordinal === 1 ? 'succeeded' : 'skipped',
    needsCheck: ordinal !== 1, attachmentId: `item:${ordinal}`, startedAt: 1, endedAt: 2, exportCount: 0,
  } as AutomationJobItem));
  vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items: records, corruptCount: 0 });
  useAutomationJobsStore.setState({ jobs: [{
    id: jobId, status: 'succeeded', updatedAt: 2, plan: { projectMethod: { targets: [] } },
  } as unknown as AutomationJobRecord] });
  const notified = vi.fn();
  const openEditor = vi.fn();

  // Mirror the project page's mount consumer, which stays subscribed until the editor opens.
  function ProjectPage({ initialReview }: { readonly initialReview?: string }) {
    const [review, setReview] = useState<string | null>(initialReview ?? null);
    useEffect(() => {
      const openRequestedReview = () => {
        const requested = takeProjectMethodReview(project.id);
        if (requested) setReview(requested);
      };
      openRequestedReview();
      return subscribeProjectMethodReview(openRequestedReview);
    }, []);
    if (!review) return <h1>{project.name}</h1>;
    return <ProjectMethodsDialog actions={null} project={project} selectedIds={[]} reviewJobId={review}
      onClose={() => setReview(null)} onOpenInEditor={(id, button) => {
        openEditor(id, button);
        setReview(null);
      }} />;
  }
  const mount = (initialReview?: string) => render(<StrictMode><TooltipProvider>
    <ProjectPage initialReview={initialReview} />
  </TooltipProvider></StrictMode>);
  const user = userEvent.setup();
  const original = mount(jobId);
  const card = (id: string) => screen.getByRole('heading', { name: id }).closest('li')!;
  await screen.findByRole('region', { name: COPY.checksSection(2) });
  const button = within(card(opened)).getByRole('button', { name: COPY.openInEditor });
  const unsubscribe = subscribeProjectMethodReview(notified);
  try {
    await user.click(button);
    expect(openEditor).toHaveBeenCalledExactlyOnceWith(opened, button);
    expect(notified).not.toHaveBeenCalled();
    if (adjusted) {
      const { needsCheck: _needsCheck, ...processed } = records[0]!;
      records[0] = { ...processed, status: 'succeeded' };
    }
    original.unmount();
    const returned = mount();
    await screen.findByRole('region', { name: COPY.checksSection(adjusted ? 1 : 2) });
    await waitFor(() => expect(document.activeElement).toBe(card(next)));
    returned.unmount();
    expect(takeProjectMethodReturn(project.id, jobId)).toBeNull();
    mount();
    expect(screen.getByRole('heading', { name: project.name })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    unsubscribe();
  }
});

it('discards the editor return when a different review mounts first', async () => {
  rememberProjectMethodReturn(project.id, { jobId, afterRefId: ids[0]! });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} project={project} selectedIds={[]}
    reviewJobId="other-review" onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByRole('heading', { name: REVIEW_COPY.title });
  expect(takeProjectMethodReturn(project.id, jobId)).toBeNull();
  expect(takeProjectMethodReview(project.id)).toBeNull();
});
