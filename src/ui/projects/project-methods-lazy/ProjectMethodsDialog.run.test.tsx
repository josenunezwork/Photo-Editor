// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion, staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog, type ProjectMethodsDialogProps } from './ProjectMethodsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const ports = vi.hoisted(() => ({ saved: vi.fn(), coverage: vi.fn(), submit: vi.fn(), readSource: vi.fn() }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: ports.saved,
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: ports.coverage }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({ readProjectMethodSource: ports.readSource }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: ports.submit }) }));
vi.mock('./ProjectMethodReview', () => ({ ProjectMethodReview: ({ jobId }: { jobId: string }) => <div data-review-job={jobId} /> }));

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

async function catalogue() {
  const version = await sampleTestVersion();
  const { proof, sources } = await sampleTestProof(version, 5);
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: sources.map(source => ({
    id: source.identity, title: source.identity, width: source.width, height: source.height, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: source.identity },
  })) };
  const ids = sources.map(source => source.identity);
  const method = { methodId: version.methodId, name: version.definition.name, versions: [{ version, proof, stale: false }] };
  ports.saved.mockResolvedValue({ methods: [method] });
  ports.readSource.mockImplementation(async (_project, id) => sources.find(source => source.identity === id));
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 2, prepared: 1, total: 5, newPhotoIds: ids.slice(3) }]]));
  ports.submit.mockResolvedValue({ status: 'created', job: { id: 'scoped-review' } });
  return { project, ids, method };
}

function mount(props: Pick<ProjectMethodsDialogProps, 'newPhotos' | 'project' | 'selectedIds' | 'staleLookId'>) {
  return render(<TooltipProvider><ProjectMethodsDialog {...props} actions={null} onClose={vi.fn()} /></TooltipProvider>);
}

it('opens directly at Apply, uses exactly the notice photos even with an unrelated selection, and opens their review', async () => {
  const { ids, method, project } = await catalogue();
  const photoIds = ids.slice(3);
  const { container } = mount({ project, selectedIds: ids.slice(0, 3), newPhotos: { methodId: method.methodId, photoIds } });
  await screen.findByRole('heading', { name: COPY.runTitle });
  await screen.findByText(COPY.runNew(2));
  expect(screen.queryByRole('radio')).toBeNull();
  expect(ports.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await waitFor(() => expect(container.ownerDocument.querySelector('[data-review-job="scoped-review"]')).not.toBeNull());
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({ browserOnly: true, targets: photoIds.map(documentRefId => ({ documentRefId })) });
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual(photoIds);
});

it('shows per-look coverage and both actions from the normal list, then uses only the requested subset from a scoped list', async () => {
  const { ids, project } = await catalogue();
  const ordinary = mount({ project, selectedIds: [] });
  await screen.findByText(COPY.coverage(2, 5, 1, 2));
  expect(screen.getByRole('button', { name: COPY.applyNew(2) })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.applyAll })).toBeTruthy();
  ordinary.unmount();

  mount({ project, selectedIds: [], newPhotos: { photoIds: [ids[4]!] } });
  const newPhotos = await screen.findByRole('button', { name: COPY.applyNew(1) });
  expect(screen.queryByRole('button', { name: COPY.applyAll })).toBeNull();
  fireEvent.click(newPhotos);
  expect(screen.getByText(COPY.runNew(1))).toBeTruthy();
});

it('keeps the selected-photos entry scoped by default when applying to the selection', async () => {
  const { ids, project } = await catalogue();
  mount({ project, selectedIds: ids.slice(0, 3) });
  fireEvent.click(await screen.findByRole('button', { name: COPY.applySelected }));
  const selection = screen.getByRole<HTMLInputElement>('radio', { name: COPY.runSelection(3) });
  expect(selection.checked).toBe(true);
});

it.each([false, true])('blocks a stale look in the list or a direct new-photos confirmation (direct=%s)', async direct => {
  const { ids, method, project } = await catalogue();
  const saved = method.versions[0]!;
  const stale = { ...await staleSampleTestLook(saved.version, saved.proof), stale: true };
  ports.saved.mockResolvedValue({ methods: [{ ...method, versions: [stale] }] });
  mount({ project, selectedIds: [], newPhotos: direct ? { methodId: method.methodId, photoIds: ids.slice(3) } : undefined });
  await screen.findByText(COPY.staleLook);
  expect(screen.getAllByRole('button', { name: COPY.retryStaleLook })).toHaveLength(1);
  for (const name of [COPY.run, COPY.applyAll, COPY.applyNew(2)]) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(ports.readSource).not.toHaveBeenCalled();
  expect(ports.submit).not.toHaveBeenCalled();
});

it('opens Samples directly from the stale look waiting action without starting a run', async () => {
  const { method, project } = await catalogue();
  const { version, proof } = method.versions[0]!;
  const stale = await staleSampleTestLook(version, proof);
  ports.saved.mockResolvedValue({ methods: [{ ...method, versions: [{ ...stale, stale: true }] }] });
  mount({ project, selectedIds: [], staleLookId: method.methodId });

  await screen.findByRole('heading', { name: COPY.samplesTitle });
  expect(ports.submit).not.toHaveBeenCalled();
});
