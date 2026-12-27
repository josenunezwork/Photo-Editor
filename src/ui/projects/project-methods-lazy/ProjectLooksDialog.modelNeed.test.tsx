// @vitest-environment jsdom
import { OBJECT_MODEL_ASK_COPY } from '@/ui/projects/away/objectModelAskCopy';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { noteObjectModelRefusal, OBJECT_MODEL_ALLOWED_KEY } from '@/lib/segmentation/objectModelChoice';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { ProjectLooksDialog } from './ProjectLooksDialog';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

// Trying a look on its samples from the Looks dialog, on a device without the look model.

const ports = vi.hoisted(() => ({ held: false, readSaved: vi.fn(), tryOnSamples: vi.fn(), save: vi.fn(), accept: vi.fn(), fetchEarly: vi.fn(), stop: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => { ports.fetchEarly(); return ports.stop; },
  warmPageObjectSegmentation: vi.fn(), pageObjectSegmentation: vi.fn(),
}));
vi.mock('./projectMethodBrowserSubject', () => ({
  browserProjectMethodSubjectEvidence: async () => {
    if (ports.held) return { alpha: new Uint8Array(1) };
    noteObjectModelRefusal();
    return { refusalReason: 'not-separated; local-object-model-unavailable' };
  },
}));
vi.mock('./projectMethodBrandMarks', async original => ({
  ...await original<typeof import('./projectMethodBrandMarks')>(), learnProjectBrandMarks: async () => null,
}));
vi.mock('./projectMethodFlow', async original => ({
  ...await original<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: ports.readSaved,
  tryProjectMethodOnSamples: ports.tryOnSamples, saveProvenProjectMethod: ports.save, acceptProjectSample: ports.accept,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async original => ({
  ...await original<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: async () => { throw new Error('Photo unavailable'); },
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

const ids = ['a', 'b', 'c', 'd'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;
const SENTENCE = OBJECT_MODEL_ASK_COPY.ask(176);

beforeEach(async () => {
  ports.held = false;
  localStorage.clear();
  vi.stubGlobal('caches', { match: async () => ports.held ? new Response('model') : undefined });
  const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'White look', request: 'White look' });
  ports.readSaved.mockResolvedValue({ methods: [{ methodId: version.methodId, name: 'White look',
    versions: [{ version, proof: { trials: ids.slice(0, 3).map(id => ({ sample: { id } })) }, stale: false }] }] });
  ports.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read,
    onProgress: (done: number, trial: ProjectSampleTrial) => void, _signal, subject: () => Promise<{ refusalReason?: string }>) => {
    for (const [index, refId] of refIds.entries()) {
      const evidence = await subject();
      onProgress(index + 1, { refId, witness: null, trial: null, reason: evidence?.refusalReason ? COPY.sampleNeedsModel : 'No product was found.' });
    }
  });
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  reportObjectModelDownload(null);
  withdrawObjectModelDownload();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

async function trySamples() {
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectLooksDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  await user.click(await screen.findByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.rename }));
  fireEvent.change(screen.getByRole('textbox', { name: COPY.renameTo }), { target: { value: 'New name' } });
  fireEvent.click(button(COPY.renameContinue));
  await screen.findByRole('button', { name: 'Download' });
  expect(ports.tryOnSamples).toHaveBeenCalledTimes(1);
}

it('asks once the samples needed the model, downloads nothing, and Not Now leaves the step usable', async () => {
  await trySamples();
  expect(document.body.textContent).toContain(SENTENCE);
  expect(document.body.textContent).toContain(COPY.waitingForDownload);
  expect(document.body.textContent).not.toContain(COPY.noSampleResult);
  await settle();
  expect(ports.fetchEarly).not.toHaveBeenCalled();
  fireEvent.click(button('Not Now'));
  expect(screen.getByText('3 photos can’t get this look without the download.')).toBeTruthy();
  expect(document.body.textContent).toContain(COPY.noSampleResult);
  expect(button(COPY.back).disabled).toBe(false);
  await settle();
  expect(ports.fetchEarly).not.toHaveBeenCalled();
  expect(ports.tryOnSamples).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(OBJECT_MODEL_ALLOWED_KEY)).toBeNull();
  // Leaving the step ends the question with it.
  fireEvent.click(button(COPY.back));
  await waitFor(() => expect(document.querySelector('[data-object-model-need]')).toBeNull());
});

it('Cancel asks again, and a finished download tries, accepts and saves nothing until Try Again', async () => {
  await trySamples();
  fireEvent.click(button('Download'));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload({ loaded: 1, total: 100 }));
  fireEvent.click(document.querySelector('[data-object-model-ask-control="cancel"]')!);
  expect(ports.stop).toHaveBeenCalledTimes(1);
  act(() => reportObjectModelDownload(null, 'failed'));
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(2));
  act(() => reportObjectModelDownload({ loaded: 100, total: 100 }));
  ports.held = true;
  act(() => reportObjectModelDownload(null, 'ready'));
  await screen.findByText('The download is finished.');
  expect(document.body.textContent).not.toContain(COPY.waitingForDownload);
  await settle();
  expect(ports.tryOnSamples).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Try Again'));
  await waitFor(() => expect(ports.tryOnSamples).toHaveBeenCalledTimes(2));
  expect(ports.tryOnSamples.mock.calls[1]![3]).toEqual(ports.tryOnSamples.mock.calls[0]![3]);
  await waitFor(() => expect(document.querySelector('[data-object-model-need]')).toBeNull());
  expect(ports.accept).not.toHaveBeenCalled();
  expect(ports.save).not.toHaveBeenCalled();
});

it('shows Waiting for the download only on cards that refused for the missing model', async () => {
  ports.tryOnSamples.mockImplementationOnce(async (_project, _version, _parameters, refIds: readonly string[], _read,
    onProgress: (done: number, trial: ProjectSampleTrial) => void, _signal, subject: () => Promise<{ refusalReason?: string }>) => {
    await subject();
    onProgress(1, { refId: refIds[0]!, witness: null, trial: null, reason: COPY.sampleNeedsModel });
    onProgress(2, { refId: refIds[1]!, witness: null, trial: null, reason: 'Couldn’t read this photo.' });
    onProgress(3, { refId: refIds[2]!, witness: null, trial: null, reason: COPY.sampleNeedsModel });
  });
  await trySamples();
  const modelCard = document.querySelector(`[data-project-method-sample="${ids[0]}"]`)!;
  const unrelatedCard = document.querySelector(`[data-project-method-sample="${ids[1]}"]`)!;
  expect(modelCard.textContent).toContain(COPY.waitingForDownload);
  expect(unrelatedCard.textContent).not.toContain(COPY.waitingForDownload);
  expect(unrelatedCard.textContent).toContain(COPY.noSampleResult);
});
