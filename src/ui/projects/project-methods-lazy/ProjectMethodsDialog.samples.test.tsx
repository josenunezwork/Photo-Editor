// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const mocks = vi.hoisted(() => ({ tryOnSamples: vi.fn(), readSaved: vi.fn(), connection: { phase: 'absent' } }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => mocks.connection, subscribe: () => () => undefined, discover: vi.fn(), connect: vi.fn(),
} }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: mocks.readSaved, tryProjectMethodOnSamples: mocks.tryOnSamples,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({}) }));

const ids = ['a', 'b', 'c', 'd'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;
let release: (() => void)[] = [];

beforeEach(() => {
  release = [];
  mocks.readSaved.mockResolvedValue({ methods: [] });
  // Each sample waits for the test to let it finish, as a real photo waits on its own trial.
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read, onProgress: (done: number, trial: ProjectSampleTrial) => void) => {
    const trials: ProjectSampleTrial[] = [];
    for (const refId of refIds) {
      await new Promise<void>(resolve => { release.push(resolve); });
      trials.push({ refId, witness: null, trial: null, reason: 'The product could not be found.' });
      onProgress(trials.length, trials.at(-1)!);
    }
    return trials;
  });
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

const cards = () => [...document.querySelectorAll('[data-project-method-sample]')].map(node => node.getAttribute('data-project-method-sample'));
const chosen = () => [...document.querySelectorAll('[data-project-method-sample-option][aria-pressed="true"]')].map(node => node.getAttribute('data-project-method-sample-option')!);
const next = async () => { await waitFor(() => expect(release.length).toBeGreaterThan(0)); release.shift()!(); };

it('advances the reading count past a failed thumbnail and lets the person choose photos the device could not check', async () => {
  const thumbnail = (id: string) => `data:image/png;base64,AAA${id}`;
  const photos = { ...project, documents: project.documents.map(ref => ({ ...ref, thumbnail: thumbnail(ref.id) })) };
  vi.stubGlobal('Image', class {
    src = '';
    naturalWidth = 32;
    naturalHeight = 32;
    async decode() {
      if (this.src === thumbnail('a')) throw new Error('Corrupt thumbnail');
      if (this.src === thumbnail('b')) await new Promise<void>(resolve => { release.push(resolve); });
    }
  });
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      return { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(32 * 32 * 4).fill(255) }) };
    }
  });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={ids} /></TooltipProvider>);
  await screen.findByText(COPY.reading(1, 4));
  await next();
  const proceed = await screen.findByRole('button', { name: COPY.continue });
  expect(screen.getByText(COPY.fewFindableSamples)).toBeTruthy();
  expect(screen.queryByText(COPY.reading(1, 4))).toBeNull();
  const tile = (id: string) => screen.getByRole('button', { name: COPY.chooseSample(`Photo ${id}`) });
  expect(within(tile('a')).getByText(COPY.samplePreviewUnavailable)).toBeTruthy();
  expect(within(tile('a')).queryByText(COPY.sampleProductNotFound)).toBeNull();
  expect(within(tile('b')).getByText(COPY.sampleProductNotFound)).toBeTruthy();
  const unchosen = ids.find(id => !chosen().includes(id))!;
  fireEvent.click(tile(unchosen));
  fireEvent.click(tile('a'));
  expect(chosen()).toEqual(['b', 'c', 'd']);
  fireEvent.click(proceed);
  expect(screen.getByRole('heading', { name: COPY.requestTitle })).toBeTruthy();
});

it('shows each sample result as it arrives and, after a replacement, tries only the new sample', async () => {
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  await screen.findByRole('button', { name: COPY.continue });
  for (const id of ids.slice(0, 3)) if (!chosen().includes(id)) fireEvent.click(document.querySelector(`[data-project-method-sample-option="${id}"]`)!);
  for (const id of chosen()) if (!ids.slice(0, 3).includes(id)) fireEvent.click(document.querySelector(`[data-project-method-sample-option="${id}"]`)!);
  expect(chosen()).toEqual(['a', 'b', 'c']);
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  fireEvent.change(screen.getByRole('textbox', { name: COPY.nameLabel }), { target: { value: 'Catalogue' } });
  fireEvent.click(await screen.findByRole('button', { name: COPY.tryOnSamples }));

  // The first result is on screen while the other two are still being tried.
  await next();
  await waitFor(() => expect(cards()).toEqual(['a']));
  expect(screen.getByText(COPY.trying(1, 3))).toBeTruthy();
  await next(); await next();
  await waitFor(() => expect(cards()).toEqual(['a', 'b', 'c']));
  await waitFor(() => expect(screen.queryByText(/Trying the method/)).toBeNull());

  // Replacing one sample keeps the other two results; only the newcomer is read and tried.
  fireEvent.click(screen.getAllByRole('button', { name: COPY.replace })[1]!);
  expect(chosen()).toEqual(['a', 'c']);
  fireEvent.click(document.querySelector('[data-project-method-sample-option="d"]')!);
  fireEvent.click(screen.getByRole('button', { name: COPY.tryNewSample(1) }));
  await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(2));
  expect(mocks.tryOnSamples.mock.calls[1]![3]).toEqual(['d']);
  expect(cards()).toEqual(['a', 'c']);
  await next();
  await waitFor(() => expect(cards()).toEqual(['a', 'c', 'd']));
});
