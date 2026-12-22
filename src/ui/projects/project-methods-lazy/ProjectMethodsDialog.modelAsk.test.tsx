// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { LibraryProject } from '@/lib/library/types';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { endObjectModelVisit } from '@/ui/projects/away/objectModelNotNow';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

// Applying a saved look on a device without the look model. Everything between the button and the model worker is real:
// the question, the record of the yes and the download's state.

const ports = vi.hoisted(() => ({ saved: vi.fn(), submit: vi.fn(), readSource: vi.fn(), fetchEarly: vi.fn(), stop: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => { ports.fetchEarly(); return ports.stop; },
  warmPageObjectSegmentation: vi.fn(), pageObjectSegmentation: vi.fn(),
}));
vi.mock('@/lib/automation/generalImage/methodLocalSubject', async original => ({
  ...await original<typeof import('@/lib/automation/generalImage/methodLocalSubject')>(), methodRequiresSubject: () => true,
}));
vi.mock('./projectMethodFlow', async original => ({ ...await original<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: ports.saved }));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: () => new Map() }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({ readProjectMethodSource: ports.readSource }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: ports.submit }) }));

const SENTENCE = 'To find the product in each photo, this look needs a one-time 176 MB download. It runs on this device.';
const YES = 'gimpshop.objectModelAllowed.v1';
let held = false;
beforeEach(() => {
  held = false;
  localStorage.clear();
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('caches', { match: async () => held ? new Response('model') : undefined });
});
afterEach(() => {
  cleanup();
  reportObjectModelDownload(null);
  withdrawObjectModelDownload();
  endObjectModelVisit('shop');
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

async function pressApply() {
  const version = await sampleTestVersion();
  const { proof, sources } = await sampleTestProof(version, 5);
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: sources.map(source => ({
    id: source.identity, title: source.identity, width: source.width, height: source.height, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: source.identity },
  })) };
  ports.saved.mockResolvedValue({ methods: [{ methodId: version.methodId, name: version.definition.name, versions: [{ version, proof, stale: false }] }] });
  ports.readSource.mockImplementation(async (_project, id) => sources.find(source => source.identity === id));
  ports.submit.mockResolvedValue({ status: 'created', job: { id: 'job' } });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.run(5) }));
  await screen.findByRole('button', { name: 'Download' });
}

it('asks with a Download button, starts nothing by itself, and Not Now leaves everything as it was', async () => {
  await pressApply();
  expect(document.body.textContent).toContain(SENTENCE);
  // The question takes focus, not Download: the key that pressed Apply cannot also say yes.
  expect(document.activeElement?.getAttribute('data-project-method-model-question')).toBe('true');
  expect(button(COPY.run(5)).disabled).toBe(true);
  await settle();
  expect(ports.fetchEarly).not.toHaveBeenCalled();
  fireEvent.click(button('Not Now'));
  await waitFor(() => expect(document.activeElement).toBe(button(COPY.run(5))));
  expect(document.body.textContent).not.toContain('176 MB');
  expect(document.body.textContent).toContain('Apply works without the download. Photos that need it will wait for a check.');
  expect(button(COPY.run(5)).disabled).toBe(false);
  expect(ports.fetchEarly).not.toHaveBeenCalled();
  expect(ports.submit).not.toHaveBeenCalled();
  expect(localStorage.getItem(YES)).toBeNull();
});

it('downloads on the click with real progress, then gives Apply back without pressing it', async () => {
  await pressApply();
  fireEvent.click(button('Download'));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload({ loaded: 70_489_380, total: 176_223_448 }));
  expect(document.body.textContent).toContain('Downloading the look model (176 MB, once)… 40%');
  expect(button(COPY.run(5)).disabled).toBe(true);
  held = true;
  act(() => reportObjectModelDownload(null, 'ready'));
  await waitFor(() => expect(button(COPY.run(5)).disabled).toBe(false));
  await settle();
  expect(document.body.textContent).not.toContain('176 MB');
  expect(ports.submit).not.toHaveBeenCalled();
  fireEvent.click(button(COPY.run(5)));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
});

it('cancels back to the question with no yes left on record', async () => {
  await pressApply();
  fireEvent.click(button('Download'));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload({ loaded: 10, total: 100 }));
  fireEvent.click(button('Cancel'));
  expect(ports.stop).toHaveBeenCalledTimes(1);
  act(() => reportObjectModelDownload(null, 'failed'));
  await screen.findByRole('button', { name: 'Download' });
  expect(document.body.textContent).toContain(SENTENCE);
  expect(localStorage.getItem(YES)).toBeNull();
  await settle();
  expect(ports.fetchEarly).toHaveBeenCalledTimes(1);
});

it('says a failed download did not finish and downloads again only on Try Again', async () => {
  await pressApply();
  fireEvent.click(button('Download'));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload(null, 'failed'));
  await screen.findByRole('button', { name: 'Try Again' });
  expect(document.body.textContent).toContain('The download didn’t finish. Make sure you’re online, then try again.');
  await settle();
  expect(ports.fetchEarly).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Try Again'));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(2));
  expect(ports.submit).not.toHaveBeenCalled();
});

it('Not Now after a failed download takes the earlier yes back, and the next Apply runs without downloading', async () => {
  await pressApply();
  fireEvent.click(button('Download'));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  expect(localStorage.getItem(YES)).toBe('1');
  act(() => reportObjectModelDownload(null, 'failed'));
  await screen.findByRole('button', { name: 'Try Again' });
  fireEvent.click(button('Not Now'));
  expect(localStorage.getItem(YES)).toBeNull();
  fireEvent.click(button(COPY.run(5)));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  expect(ports.fetchEarly).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(YES)).toBeNull();
});
