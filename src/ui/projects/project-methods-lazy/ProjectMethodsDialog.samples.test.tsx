// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY, projectMethodReasonText } from './projectMethodsCopy';

const mocks = vi.hoisted(() => ({ tryOnSamples: vi.fn(), readSaved: vi.fn(), readSource: vi.fn(), assess: vi.fn(), accept: vi.fn(), prove: vi.fn(), save: vi.fn(), connection: { phase: 'absent' } }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => mocks.connection, subscribe: () => () => undefined, discover: vi.fn(), connect: vi.fn(),
} }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: mocks.readSaved, tryProjectMethodOnSamples: mocks.tryOnSamples,
  confirmProjectSampleSubject: mocks.assess, acceptProjectSample: mocks.accept, proveProjectMethod: mocks.prove, saveProvenProjectMethod: mocks.save,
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

it('advances past an unreadable photo and uses the shared reason only for a confirmed subject refusal', async () => {
  const thumbnail = (id: string) => `data:image/png;base64,AAA${id}`;
  const photos = { ...project, documents: project.documents.map(ref => ({ ...ref, thumbnail: thumbnail(ref.id) })) };
  mocks.readSource.mockImplementation(async (_project, id) => {
    if (id === 'a') throw new Error('Photo unavailable');
    return { identity: id };
  });
  mocks.assess.mockImplementation(async (option, _version, source) => source.identity === 'b'
    ? { ...option, subjectConfidence: 0, subjectRefusal: { reason: 'more-than-one-product' } }
    : { ...option, subjectConfidence: 0.95 });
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
  expect(screen.getByRole('button', { name: COPY.chooseSample('Photo a') })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.continue })).toHaveProperty('disabled', true);
  await next();
  await screen.findByText(COPY.fewFindableSamples);
  const proceed = screen.getByRole('button', { name: COPY.continue });
  expect(screen.getByText(COPY.fewFindableSamples)).toBeTruthy();
  expect(screen.queryByText(COPY.reading(1, 4))).toBeNull();
  const tile = (id: string) => screen.getByRole('button', { name: COPY.chooseSample(`Photo ${id}`) });
  expect(within(tile('a')).getByText(COPY.samplePreviewUnavailable)).toBeTruthy();
  const warning = COPY.sampleNeedsCheck(projectMethodReasonText(['more-than-one-product']));
  expect(within(tile('a')).queryByText(warning)).toBeNull();
  expect(within(tile('b')).getByText(warning)).toBeTruthy();
  expect(within(tile('c')).queryByText(warning)).toBeNull();
  fireEvent.click(tile('b'));
  fireEvent.click(tile('a'));
  expect(chosen()).toEqual(['b', 'c', 'd']);
  fireEvent.click(proceed);
  expect(screen.getByRole('heading', { name: COPY.requestTitle })).toBeTruthy();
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
