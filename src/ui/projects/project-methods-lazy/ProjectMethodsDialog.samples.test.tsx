// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import type { ProjectSampleTrial } from './projectMethodFlow';
import type { ProjectSampleSubject } from './projectMethodSampleSubject';
import type { ProjectSampleSubjectRequest } from './projectMethodSampleSubject.worker';
import { PROJECT_METHODS_COPY as COPY, projectMethodReasonText } from './projectMethodsCopy';

const mocks = vi.hoisted(() => ({ tryOnSamples: vi.fn(), readSaved: vi.fn(), readSource: vi.fn(), accept: vi.fn(), prove: vi.fn(), save: vi.fn(), connection: { phase: 'absent' } }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => mocks.connection, subscribe: () => () => undefined, discover: vi.fn(), connect: vi.fn(),
} }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: mocks.readSaved, tryProjectMethodOnSamples: mocks.tryOnSamples,
  acceptProjectSample: mocks.accept, proveProjectMethod: mocks.prove, saveProvenProjectMethod: mocks.save,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: mocks.readSource,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({}) }));

const ids = ['a', 'b', 'c', 'd'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;
let release: (() => void)[] = [];

beforeEach(() => {
  release = [];
  mocks.readSaved.mockResolvedValue({ methods: [] });
  mocks.readSource.mockRejectedValue(new Error('Photo unavailable'));
  // Each sample waits for the test to let it finish, as a real photo waits on its own trial.
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read, onProgress: (done: number, trial: ProjectSampleTrial) => void) => {
    const trials: ProjectSampleTrial[] = [];
    for (const refId of refIds) {
      await new Promise<void>(resolve => { release.push(resolve); });
      trials.push({ refId, witness: null, trial: null, reason: projectMethodReasonText(['no-subject']) });
      onProgress(trials.length, trials.at(-1)!);
    }
    return trials;
  });
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

const cards = () => [...document.querySelectorAll('[data-project-method-sample]')].map(node => node.getAttribute('data-project-method-sample'));
const chosen = () => [...document.querySelectorAll('[data-project-method-sample-option][aria-pressed="true"]')].map(node => node.getAttribute('data-project-method-sample-option')!);
const next = async () => { await waitFor(() => expect(release.length).toBeGreaterThan(0)); release.shift()!(); };

const found: ProjectSampleSubject = { subjectConfidence: 0.95, subjectRefusal: null };
const refusal: ProjectSampleSubject = { subjectConfidence: 0, subjectRefusal: { reason: 'more-than-one-product', route: 'busy-scene' } };
const warning = COPY.sampleNeedsCheck(projectMethodReasonText(['more-than-one-product']));
const tile = (id: string) => screen.getByRole('button', { name: COPY.chooseSample(`Photo ${id}`) });

function stubPickerChecks(unreadableThumbnail?: string) {
  const workers: TestWorker[] = [];
  class TestWorker {
    readonly postMessage = vi.fn<(request: ProjectSampleSubjectRequest) => void>();
    readonly terminate = vi.fn();
    onmessage: ((event: { data: ProjectSampleSubject | null }) => void) | null = null;
    constructor() { workers.push(this); }
    finish(data: ProjectSampleSubject | null) { act(() => this.onmessage?.({ data })); }
    reads() { return this.postMessage.mock.calls.map(([request]) => request.id); }
  }
  const idle = vi.fn<(callback: () => void) => number>().mockReturnValue(1);
  const cancelIdle = vi.fn();
  vi.stubGlobal('Worker', TestWorker);
  vi.stubGlobal('requestIdleCallback', idle);
  vi.stubGlobal('cancelIdleCallback', cancelIdle);
  vi.stubGlobal('Image', class {
    src = '';
    naturalWidth = 32;
    naturalHeight = 32;
    async decode() {
      if (unreadableThumbnail && this.src.endsWith(unreadableThumbnail)) throw new Error('Corrupt thumbnail');
    }
  });
  const pixels = new Uint8ClampedArray(32 * 32 * 4);
  for (let y = 8; y < 24; y++) for (let x = 8; x < 24; x++) pixels[4 * (y * 32 + x) + 3] = 255;
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      return { drawImage() {}, getImageData: () => ({ data: pixels }) };
    }
  });
  const photos = { ...project, documents: ['d', 'b', 'c', 'a'].map(id => ({
    ...project.documents.find(ref => ref.id === id)!, thumbnail: `data:image/png;base64,AAA${id}`,
  })) };
  return { photos, workers, idle, cancelIdle };
}

it('offers samples before exact results, checks the current choices first and suggests a replacement without swapping a chosen photo', async () => {
  const { photos, workers, idle } = stubPickerChecks();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toEqual(['a']));
  const worker = workers[0]!;
  const proceed = screen.getByRole('button', { name: COPY.continue });
  expect(proceed).toHaveProperty('disabled', false);
  expect(within(tile('d')).queryByText(warning)).toBeNull();
  fireEvent.click(tile('b'));
  fireEvent.click(tile('d'));

  worker.finish(found);
  expect(worker.reads()).toEqual(['a', 'c']);
  worker.finish(found);
  expect(worker.reads()).toEqual(['a', 'c', 'd']);
  worker.finish(refusal);
  expect(within(tile('d')).getByText(warning)).toBeTruthy();
  expect(within(tile('b')).getByText(new RegExp(COPY.suggested))).toBeTruthy();
  expect(chosen()).toEqual(['d', 'c', 'a']);
  expect(worker.reads()).toEqual(['a', 'c', 'd']);
  act(() => idle.mock.calls[0]![0]());
  expect(worker.reads()).toEqual(['a', 'c', 'd', 'b']);

  fireEvent.click(proceed);
  expect(screen.getByRole('heading', { name: COPY.requestTitle })).toBeTruthy();
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('cancels queued original checks when the picker closes and discards a late worker result', async () => {
  const { photos, workers, idle, cancelIdle } = stubPickerChecks();
  const dialog = render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={() => dialog.unmount()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toEqual(['a']));
  const worker = workers[0]!;
  worker.finish(found);
  worker.finish(found);
  worker.finish(found);
  expect(idle).toHaveBeenCalledOnce();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(cancelIdle).toHaveBeenCalledWith(1);
  expect(worker.terminate).toHaveBeenCalledOnce();
  act(() => idle.mock.calls[0]![0]());
  worker.finish(refusal);
  expect(worker.reads()).toEqual(['a', 'b', 'c']);
});

it('keeps the picker usable when a preview is missing and continues with a chosen check still running', async () => {
  const { photos, workers } = stubPickerChecks('a');
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toEqual(['b']));
  expect(within(tile('a')).getByText(COPY.samplePreviewUnavailable)).toBeTruthy();
  const worker = workers[0]!;
  worker.finish(null);
  expect(within(tile('b')).queryByText(warning)).toBeNull();
  expect(worker.reads()).toEqual(['b', 'c']);
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  expect(screen.getByRole('heading', { name: COPY.requestTitle })).toBeTruthy();
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('shows each sample result as it arrives and, after a replacement, tries only the new sample', async () => {
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.continue })).toHaveProperty('disabled', false));
  for (const id of ids.slice(0, 3)) if (!chosen().includes(id)) fireEvent.click(document.querySelector(`[data-project-method-sample-option="${id}"]`)!);
  for (const id of chosen()) if (!ids.slice(0, 3).includes(id)) fireEvent.click(document.querySelector(`[data-project-method-sample-option="${id}"]`)!);
  expect(chosen()).toEqual(['a', 'b', 'c']);
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.tryOnSamples }));

  // The first result is on screen while the other two are still being tried.
  await next();
  await waitFor(() => expect(cards()).toEqual(['a']));
  expect(screen.getByText(COPY.trying(1, 3))).toBeTruthy();
  await next(); await next();
  await waitFor(() => expect(cards()).toEqual(['a', 'b', 'c']));
  await waitFor(() => expect(screen.queryByText(COPY.trying(3, 3))).toBeNull());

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

it('accepts only passing undecided samples on click and names the saved look after review', async () => {
  const failed = 'd';
  mocks.accept.mockResolvedValue(true);
  mocks.prove.mockImplementation(async (version, parameters, trials, name?: string) => ({
    context: { version: name ? { ...version, definition: { ...version.definition, name } } : version, parameters, samples: trials.map((t: ProjectSampleTrial) => t.witness) },
    proof: { trials: [] },
  }));
  mocks.save.mockResolvedValue('saved');
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read, onProgress) =>
    refIds.map((refId, index) => {
      const result = { refId, witness: { id: refId }, trial: { sample: { id: refId }, result: {
        status: refId === failed ? 'needs-check' : 'checks-passed', receipt: { checks: [] },
        ...(refId === failed ? {} : { candidate: { transform: { scale: 1, translateX: 0, translateY: 0 }, source: { width: 1, height: 1, rgba: new Uint8Array(4) },
          preview: { width: 1, height: 1, rgba: new Uint8Array(4) } } }),
      } }, reason: null };
      onProgress(index + 1, result);
      return result;
    }));
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  try {
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
    const proceed = await waitFor(() => {
      const button = screen.getByRole('button', { name: COPY.continue });
      expect(button).toHaveProperty('disabled', false);
      return button;
    });
    for (const id of ids) if (!chosen().includes(id)) fireEvent.click(document.querySelector(`[data-project-method-sample-option="${id}"]`)!);
    fireEvent.click(proceed);
    expect(screen.queryByRole('textbox', { name: COPY.nameLabel })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    const field = await screen.findByRole('textbox', { name: COPY.nameLabel });
    expect(field).toHaveProperty('value', COPY.handName(COPY.white, 7.5));
    await screen.findByText(COPY.acceptedCount(0, 4));
    expect(mocks.accept).not.toHaveBeenCalled();

    const card = (id: string) => within(document.querySelector(`[data-project-method-sample="${id}"]`) as HTMLElement);
    fireEvent.click(card('a').getByRole('button', { name: COPY.reject }));
    fireEvent.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
    await screen.findByText(COPY.acceptedCount(2, 4));
    expect(mocks.accept.mock.calls.map(([trial]) => trial.refId).sort()).toEqual(['b', 'c']);
    expect(card('a').getByRole('button', { name: COPY.rejected }).getAttribute('aria-pressed')).toBe('true');
    expect(card(failed).queryByRole('button', { name: COPY.accept })).toBeNull();
    const save = screen.getByRole('button', { name: COPY.saveLook });
    expect(save).toHaveProperty('disabled', true);

    fireEvent.click(card(failed).getByRole('button', { name: COPY.replace }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.continue }));
    await screen.findByText(COPY.acceptedCount(2, 3));
    fireEvent.click(card('a').getByRole('button', { name: COPY.accept }));
    const editedName = screen.getByRole('textbox', { name: COPY.nameLabel });
    fireEvent.change(editedName, { target: { value: '   ' } });
    await screen.findByText(COPY.acceptedCount(3, 3));
    const namedSave = screen.getByRole('button', { name: COPY.saveLook });
    expect(namedSave).toHaveProperty('disabled', true);
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.change(editedName, { target: { value: 'June product photos' } });
    await waitFor(() => expect(namedSave).toHaveProperty('disabled', false));
    fireEvent.click(namedSave);
    await screen.findByRole('heading', { name: COPY.runTitle });
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(project.id, expect.objectContaining({
      version: expect.objectContaining({ definition: expect.objectContaining({ name: 'June product photos' }) }),
    }), expect.any(Object));
    expect(mocks.tryOnSamples.mock.calls[1]?.[3]).toEqual([]);
  } finally { canvasContext.mockRestore(); }
});
