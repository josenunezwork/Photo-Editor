// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { runProjectMethodJob } from '@/lib/automation/project/jobs/projectMethodExecutor';
import type { AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { OBJECT_MODEL_ALLOWED_KEY } from '@/lib/segmentation/objectModelChoice';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { closeObjectModelDevice, faintProductOnVignette, objectModelDevice, photoThatNeedsTheModel } from '@/ui/projects/away/objectModelDevice.testFixture';
import { endObjectModelVisit, objectModelNotNow } from '@/ui/projects/away/objectModelNotNow';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { browserProjectMethodSubjectEvidence } from './projectMethodBrowserSubject';
import { assessProjectSampleSubject } from './projectMethodSampleSubject';
import { projectMethodSubjectEvidence } from './projectMethodSamConnection';
import { PROJECT_METHOD_RUNNING_COPY as RUNNING_COPY } from './projectMethodRunningCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

// Not Now, then Apply, then the results, with a counted network. Real from the button to the model worker: the
// question, the run and its stored rows, each photo's subject evidence, and Review. Only the photos, the saved look
// and the tab's job loop are supplied here.

vi.mock('@litertjs/core', () => ({ loadLiteRt: async () => undefined, isWebGPUSupported: () => false, loadAndCompile: vi.fn(), Tensor: class {} }));
const ports = vi.hoisted(() => ({ saved: vi.fn(), submit: vi.fn(), readSource: vi.fn() }));
vi.mock('./projectMethodFlow', async original => ({ ...await original<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: ports.saved }));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: () => new Map() }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async original => ({
  ...await original<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(), readProjectMethodSource: ports.readSource,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: ports.submit }) }));
vi.stubGlobal('__AGENTIC_PROVIDERS__', false);

afterEach(async () => {
  cleanup();
  withdrawObjectModelDownload();
  endObjectModelVisit('shop');
  await closeObjectModelDevice();
  useAutomationJobsStore.setState({ jobs: [] });
});

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

it('Not Now, Apply, results: no request for the model until Download; transparent photos finish, the others are held', async () => {
  localStorage.clear();
  const device = objectModelDevice();
  const version = await sampleTestVersion();
  const { proof, sources: [first, second] } = await sampleTestProof(version, 3);
  const opaque = (identity: string, pixels: Pick<LocalMethodSource, 'width' | 'height' | 'rgba'>) => ({ ...first!, identity, ...pixels });
  const sources = [first!, second!, opaque('dark', photoThatNeedsTheModel()), opaque('pale', faintProductOnVignette())];
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: sources.map(source => ({
    id: source.identity, title: source.identity, width: source.width, height: source.height, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: source.identity },
  })) };
  // Before it asks, Apply checks whether every photo is plain, in workers of its own. Only the model worker has a
  // stand-in, which would leave those others without an answer; here they cannot start, except the one that answers
  // for a photo.
  const ModelWorker = globalThis.Worker;
  class PhotoCheckWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    postMessage({ id }: { id: string }) {
      const photo = sources.find(source => source.identity === id)!;
      queueMicrotask(() => this.onmessage?.({ data: assessProjectSampleSubject(photo, true) }));
    }
    terminate() { /* Nothing runs. */ }
  }
  vi.stubGlobal('Worker', function (url: string | URL, options?: WorkerOptions) {
    if (String(url).includes('projectMethodSampleSubject.worker')) return new PhotoCheckWorker();
    if (String(url).includes('objectSegmentation.worker')) return new ModelWorker(url, options);
    throw new Error(`No worker in this test: ${String(url)}`);
  });
  const readSource = async (_project: unknown, id: string) => {
    const source = sources.find(item => item.identity === id)!;
    return { ...source, rgba: new Uint8Array(source.rgba) };
  };
  ports.saved.mockResolvedValue({ methods: [{ methodId: version.methodId, name: version.definition.name, versions: [{ version, proof, stale: false }] }] });
  ports.readSource.mockImplementation(readSource);
  let jobId = '';
  ports.submit.mockImplementation(async (submission: AutomationJobSubmission) => {
    const submitted = await automationJobsDatabase.submit(submission);
    if (submitted.status !== 'created') throw new Error('No job');
    jobId = submitted.job.id;
    const claimed = await automationJobsDatabase.claim(jobId, 'tab', 100_000);
    if (claimed.status !== 'claimed') throw new Error('Missing job');
    await runProjectMethodJob(claimed.job, claimed.fence, automationJobsDatabase,
      { readSource, subjectEvidence: projectMethodSubjectEvidence, browserSubjectEvidence: browserProjectMethodSubjectEvidence },
      async () => project, { assertActive() {} });
    const { job } = await automationJobsDatabase.load(jobId);
    useAutomationJobsStore.setState({ jobs: [job!] });
    return { status: 'created', job };
  });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.run(4) }));
  fireEvent.click(await screen.findByRole('button', { name: 'Not Now' }, { timeout: 30_000 }));
  expect(ports.submit).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Apply works without the download. Photos that need it will wait for a check.');

  fireEvent.click(button(RUNNING_COPY.watchHere));
  await vi.waitFor(() => {
    // First, so a worker that downloads without the yes is named here and not as a run that never ends.
    expect(device.modelRequests()).toBe(0);
    // The pale photo's stored reason does not name the model, so it is held but not counted here.
    expect(document.body.textContent).toContain('1 photo can’t get this look without the download.');
  }, 30_000);
  expect(ports.submit).toHaveBeenCalledTimes(1);
  const { items } = await automationJobsDatabase.listItems(jobId);
  expect(items.map(item => [item.documentRefId, item.status, item.needsCheck ?? false])).toEqual([
    [first!.identity, 'succeeded', false], [second!.identity, 'succeeded', false], ['dark', 'skipped', true], ['pale', 'skipped', true]]);
  expect(items[2]!.methodFailureJson).toContain('local-object-model-unavailable');
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
  expect(device.modelRequests()).toBe(0);
  expect(localStorage.getItem(OBJECT_MODEL_ALLOWED_KEY)).toBeNull();

  // The way back is the question, not the yes.
  fireEvent.click(button('Download…'));
  expect(objectModelNotNow('shop')).toBe(false);
  expect(document.body.textContent).toContain('To find the product in each photo, this look needs a one-time 176 MB download. It runs on this device.');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(device.modelRequests()).toBe(0);
  fireEvent.click(button('Download'));
  await vi.waitFor(() => expect(device.modelRequests()).toBe(1));
  expect(ports.submit).toHaveBeenCalledTimes(1);
}, 60_000);
