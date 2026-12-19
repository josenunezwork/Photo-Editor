// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { createProjectMethodSubmission } from '@/lib/automation/project/jobs/projectMethodPlan';
import type { AutomationJobRecord, AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const ports = vi.hoisted(() => ({ saved: vi.fn(), coverage: vi.fn(), submit: vi.fn(), readSource: vi.fn() }));
// This device already has the object model: Run is not held for the model question (proven in its own test).
vi.mock('@/ui/projects/away/objectModelAsk', async (original) => ({
  ...(await original<typeof import('@/ui/projects/away/objectModelAsk')>()),
  objectModelReady: async () => true,
}));
vi.mock('./projectMethodFlow', async importOriginal => ({ ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: ports.saved }));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: ports.coverage }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({ readProjectMethodSource: ports.readSource }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: ports.submit }) }));
vi.mock('./ProjectMethodReview', () => ({ ProjectMethodReview: ({ onRunRest, onRetryGroupSameLook }: {
  onRunRest?: (ids: readonly string[]) => void;
  onRetryGroupSameLook?: (ids: readonly string[]) => void;
}) => (
  <div>
    {onRunRest ? <button onClick={() => onRunRest(['photo-1', 'photo-3'])} type="button">Run the Left</button> : null}
    {onRetryGroupSameLook ? <button onClick={() => onRetryGroupSameLook(['photo-2', 'photo-4'])} type="button">Retry Same Look</button> : null}
  </div>
) }));

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); useAutomationJobsStore.setState({ jobs: [] }); });

let projectSeq = 0;

async function setup(stale: boolean, options: { offlineOnly?: true; targetPhotoIds?: readonly string[] } = {}) {
  const version = await sampleTestVersion();
  const { proof, sources } = await sampleTestProof(version, 5);
  const project: LibraryProject = { id: `shop-${++projectSeq}`, name: 'Shop', createdAt: 1, updatedAt: 1, documents: sources.map(source => ({
    id: source.identity, title: source.identity, width: source.width, height: source.height, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: source.identity },
  })) };
  const ids = sources.map(source => source.identity);
  ports.saved.mockResolvedValue({ methods: [{ methodId: version.methodId, name: version.definition.name, versions: [{ version, proof, stale }] }] });
  ports.readSource.mockImplementation(async (_project, id) => sources.find(source => source.identity === id));
  ports.coverage.mockReturnValue(new Map());
  ports.submit.mockResolvedValue({ status: 'created', job: { id: 'next' } });
  const source = (await methodSampleWitness(ids[0]!, sources[0]!))!;
  const reviewed = await createProjectMethodSubmission({
    project, version, proof, dedupeKey: 'reviewed', targets: [{ documentRefId: ids[0]!, source }],
    browserOnly: true, ...(options.offlineOnly ? { offlineOnly: true } : {}),
  });
  useAutomationJobsStore.setState({ jobs: [{ id: 'reviewed', status: 'interrupted', plan: reviewed.plan } as AutomationJobRecord] });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} reviewJobId="reviewed" selectedIds={[]} targetPhotoIds={options.targetPhotoIds} /></TooltipProvider>);
  return ids;
}

it('opens Run for the same Look scoped to the unfinished photos and starts nothing until Run is pressed', async () => {
  const ids = await setup(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Run the Left' }));
  await screen.findByRole('button', { name: COPY.run });
  expect(ports.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod?.targets.map(target => target.documentRefId)).toEqual([ids[1], ids[3]]);
});

it('offers no Run the Left when the reviewed Look is stale', async () => {
  await setup(true);
  await waitFor(() => expect(ports.saved).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(screen.queryByRole('button', { name: 'Run the Left' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry Same Look' })).toBeNull();
});

it('opens Run pre-scoped to the retried check group with the same Look and proof, including on offlineOnly or fixedScope runs', async () => {
  const ids = await setup(false, { offlineOnly: true, targetPhotoIds: ['photo-0', 'photo-2', 'photo-4'] });
  // Run the Left is withheld on offlineOnly/fixedScope runs, but Retry Same Look stays available.
  expect(screen.queryByRole('button', { name: 'Run the Left' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry Same Look' }));
  await screen.findByRole('button', { name: COPY.run });
  expect(ports.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod?.targets.map(target => target.documentRefId)).toEqual([ids[2], ids[4]]);
  expect(submission.plan.projectMethod?.offlineOnly).toBe(true);
});
