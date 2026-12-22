// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { noteObjectModelRefusal, OBJECT_MODEL_ALLOWED_KEY } from '@/lib/segmentation/objectModelChoice';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

// Preparing drafts for a held group in Review, on a device without the look model.

const ports = vi.hoisted(() => ({ held: false, items: [] as unknown[], resolve: vi.fn(), fetchEarly: vi.fn(), stop: vi.fn() }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }) }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: ports.items, corruptCount: 0 }), readMethodCandidate: async () => null, readProjectMethodMarkSetJson: async () => null,
} }));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => { ports.fetchEarly(); return ports.stop; },
  warmPageObjectSegmentation: vi.fn(), pageObjectSegmentation: vi.fn(),
}));
vi.mock('./projectMethodBrowserSubject', () => ({
  browserProjectMethodSubjectEvidence: async () => {
    noteObjectModelRefusal();
    return { refusalReason: 'not-separated; local-object-model-unavailable' };
  },
}));
vi.mock('./projectMethodReviewResolve', async original => ({
  ...await original<typeof import('./projectMethodReviewResolve')>(), resolveNeedCheckGroupInReview: ports.resolve,
}));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const head = { headTileDocumentId: 't-0', revisionAtAdd: null, versionCount: 0 };
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [{ id: 'p0', title: 'Photo 0', width: 400, height: 400, layerCount: 1,
  thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 't-0' } }] } as LibraryProject;

beforeEach(async () => {
  ports.held = false;
  localStorage.clear();
  vi.stubGlobal('caches', { match: async () => ports.held ? new Response('model') : undefined });
  ports.items = [{ jobId: 'job', ordinal: 0, attachmentId: 'm:0', documentRefId: 'p0', startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped',
    needsCheck: true, skipReason: 'x', methodFailureSourceHead: head,
    methodFailureJson: JSON.stringify({ failures: ['source-enlargement-required'], keepSizeEligible: true, source: { width: 400, height: 400 } }) }];
  ports.resolve.mockImplementation(async ({ subjectEvidence }: { subjectEvidence: () => Promise<unknown> }) => {
    await subjectEvidence();
    return { promoted: 0, stillNeedsCheck: 1, total: 1 };
  });
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson: JSON.stringify(await sampleTestVersion(1000)), projectCreatedAt: 1,
      targets: [{ documentRefId: 'p0', ...head }] } } } as unknown as AutomationJobRecord] });
});
afterEach(() => {
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  reportObjectModelDownload(null);
  withdrawObjectModelDownload();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  useAutomationJobsStore.setState({ jobs: [] });
});

it('asks after the drafts needed the model, starts nothing, and prepares none by itself after the download', async () => {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} onOpenInAsk={vi.fn()}
    onOpenInEditor={vi.fn()} project={project} />);
  const user = userEvent.setup();
  const prepare = async () => {
    await user.click(await screen.findByRole('button', { name: /^More: / }));
    return screen.findByRole('menuitem', { name: COPY.trySmallerResults(1) });
  };
  await user.click(await prepare());
  fireEvent.click(await screen.findByRole('button', { name: 'Not Now' }));
  expect(screen.getByText('1 photo can’t get this look without the download.')).toBeTruthy();
  // The action that stopped is there to press again.
  expect((await prepare()).getAttribute('aria-disabled')).toBeNull();
  await user.keyboard('{Escape}');
  expect(ports.fetchEarly).not.toHaveBeenCalled();
  expect(localStorage.getItem(OBJECT_MODEL_ALLOWED_KEY)).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Download…' }));
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload({ loaded: 100, total: 100 }));
  ports.held = true;
  act(() => reportObjectModelDownload(null, 'ready'));
  await waitFor(() => expect(document.querySelector('[data-object-model-need]')).toBeNull());
  expect(ports.resolve).toHaveBeenCalledTimes(1);
});
