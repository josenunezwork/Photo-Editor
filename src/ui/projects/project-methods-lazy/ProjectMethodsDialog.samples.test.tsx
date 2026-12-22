// @vitest-environment jsdom
import { chooseSelectOption, selectValueText } from './projectMethodSelectTestHelpers';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeReplacementMarkPng, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { LibraryProject } from '@/lib/library/types';
import { shortenName } from '@/lib/shell/copyFormat';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { successorProjectMethod, type ProjectSampleTrial } from './projectMethodFlow';
import { UNASSESSED_PROJECT_SAMPLE, type ProjectSampleSubject } from './projectMethodSampleSubject';
import type { ProjectSampleSubjectRequest } from './projectMethodSampleSubject.worker';
import { PROJECT_METHODS_COPY as COPY, projectMethodReasonText } from './projectMethodsCopy';
import { programMemoryStorageKeyForProject } from '@/lib/automation/generalImage/programMemoryStorage';
import { PROJECT_ROLE_METHOD_COPY as ROLE_COPY } from './projectRoleMethodCopy';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_MAX_EDGE, handBuiltMethodVersion, newProjectMethodVersion } from './projectMethodHandBuilt';

/** A scope choice is a native radio for four or more options and a toggle-group item for fewer. */
const on = (el: HTMLElement) => (el as HTMLInputElement).checked ?? el.getAttribute('aria-checked') === 'true';

const mocks = vi.hoisted(() => ({ tryOnSamples: vi.fn(), readSaved: vi.fn(), readSource: vi.fn(), accept: vi.fn(), prove: vi.fn(), save: vi.fn(), deleteVersion: vi.fn(),
  learnBrandMarks: vi.fn(), remembered: vi.fn(), runSubmission: vi.fn(), submit: vi.fn(), connection: { phase: 'absent' } }));
// The run's remembered-choices binding is proven in useRememberedChoices.test.ts; loading its record code here would
// spend the next case's time.
vi.mock('@/ui/projects/useRememberedChoices', async (original) => ({
  ...(await original<typeof import('@/ui/projects/useRememberedChoices')>()),
  bindPersonStartedRun: async () => undefined,
}));
// This device already has the object model: Run is not held for the model question (proven in its own test).
vi.mock('@/ui/projects/away/objectModelAsk', async (original) => ({
  ...(await original<typeof import('@/ui/projects/away/objectModelAsk')>()),
  objectModelReady: async () => true,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => mocks.connection, subscribe: () => () => undefined, discover: vi.fn(), connect: vi.fn(),
} }));
vi.mock('@/lib/automation/generalImage/projectRoleMethodMemory', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/projectRoleMethodMemory')>(),
  listRememberedProjectEdits: mocks.remembered,
}));
vi.mock('./projectMethodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodBrandMarks')>(),
  learnProjectBrandMarks: mocks.learnBrandMarks,
}));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: mocks.readSaved, tryProjectMethodOnSamples: mocks.tryOnSamples,
  acceptProjectSample: mocks.accept, proveProjectMethod: mocks.prove, saveProvenProjectMethod: mocks.save, deleteProjectMethodVersion: mocks.deleteVersion,
  projectMethodRunSubmission: mocks.runSubmission,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: mocks.readSource,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: mocks.submit }) }));

const ids = ['a', 'b', 'c', 'd'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;
let release: (() => void)[] = [];
let cores: { mockRestore(): void } | null = null;

beforeEach(() => {
  release = [];
  // The picker checks up to three photos at once (sampleSubjectCheckConcurrency); these tests drive one check at a
  // time through a single fake worker, so report 3 cores (one check at once). Parallel checks: useProjectSampleSubjectChecks.parallel.test.ts.
  cores = vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(3);
  mocks.readSaved.mockResolvedValue({ methods: [] });
  mocks.readSource.mockRejectedValue(new Error('Photo unavailable'));
  mocks.learnBrandMarks.mockResolvedValue(null);
  mocks.remembered.mockReturnValue([]);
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
afterEach(() => { cleanup(); sessionStorage.clear(); vi.resetAllMocks(); vi.unstubAllGlobals(); cores?.mockRestore(); cores = null; });

const cards = () => [...document.querySelectorAll('[data-project-method-sample]')].map(node => node.getAttribute('data-project-method-sample'));
const chosen = () => [...document.querySelectorAll('[data-project-method-sample-option][aria-pressed="true"]')].map(node => node.getAttribute('data-project-method-sample-option')!);
const next = async () => { await waitFor(() => expect(release.length).toBeGreaterThan(0)); release.shift()!(); };

it('requires fresh sample review before saving a successor after a peer saves the same version', async () => {
  const settings = { ...HAND_BUILT_DEFAULTS, name: 'Original look', request: 'Original look' };
  const original = await handBuiltMethodVersion(settings);
  const peer = (await successorProjectMethod(original, [original],
    await handBuiltMethodVersion({ ...settings, name: 'Peer look' })))!;
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })) };
  const entry = (version: typeof original) => ({ version, proof, stale: false });
  const saved = { methodId: original.methodId, name: settings.name, versions: [entry(original)] };
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  mocks.readSaved.mockResolvedValueOnce({ methods: [saved] })
    .mockResolvedValue({ methods: [{ ...saved, name: peer.definition.name, versions: [entry(original), entry(peer)] }] });
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read, onProgress) =>
    refIds.forEach((refId, index) => onProgress(index + 1, { refId, witness: { id: refId }, trial: {
      sample: { id: refId }, result: { status: 'checks-passed', receipt: { checks: [] }, candidate: {
        transform: { scale: 1, translateX: 0, translateY: 0 }, source: { width: 1, height: 1, rgba: new Uint8Array(4) },
        preview: { width: 1, height: 1, rgba: new Uint8Array(4) },
      } },
    }, reason: null })));
  mocks.accept.mockResolvedValue(true);
  mocks.prove.mockImplementation(async (version, parameters) => ({ context: { version, parameters }, proof }));
  mocks.save.mockResolvedValueOnce('stale').mockResolvedValue('saved');
  try {
    const user = userEvent.setup();
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
    const startRenameFlow = async () => {
      await user.click(await screen.findByRole('button', { name: COPY.reviewMore }));
      await user.click(await screen.findByRole('menuitem', { name: COPY.rename }));
      fireEvent.change(screen.getByRole('textbox', { name: COPY.renameTo }), { target: { value: 'Name from this tab' } });
      fireEvent.click(screen.getByRole('button', { name: COPY.renameContinue }));
    };
    const proveAndSave = async () => {
      await waitFor(() => expect(cards()).toHaveLength(3));
      fireEvent.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
      const save = screen.getByRole('button', { name: COPY.saveVersion }) as HTMLButtonElement;
      await waitFor(() => expect(save.disabled).toBe(false));
      fireEvent.click(save);
    };
    await startRenameFlow();
    await proveAndSave();
    await screen.findByText(COPY.saveRefused);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save.mock.calls[0]?.[1].version.version).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: COPY.back }));
    await startRenameFlow();
    await proveAndSave();
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1]?.[1].version).toMatchObject({
      version: 3, parentDigest: peer.contentDigest, definition: { name: 'Name from this tab' },
    });
  } finally {
    canvas.mockRestore();
  }
});

const found: ProjectSampleSubject = { subjectConfidence: 0.95, subjectRefusal: null };
const refusal: ProjectSampleSubject = { subjectConfidence: 0, subjectRefusal: { reason: 'more-than-one-product', route: 'busy-scene' } };
const warning = COPY.sampleNeedsCheck(projectMethodReasonText(['more-than-one-product']));
const tile = (id: string) => screen.getByRole('button', { name: COPY.chooseSample(`Photo ${id}`) });

function stubPickerChecks({ missing, misses = [], clipped, beforeDecode }: {
  missing?: string; misses?: string[]; clipped?: string; beforeDecode?: (id: string) => Promise<void> | undefined;
} = {}) {
  const workers: TestWorker[] = [];
  class TestWorker {
    readonly postMessage = vi.fn<(request: ProjectSampleSubjectRequest) => void>();
    readonly terminate = vi.fn();
    onmessage: ((event: { data: ProjectSampleSubject | null }) => void) | null = null;
    constructor() { workers.push(this); }
    finish(data: ProjectSampleSubject | null) { act(() => this.onmessage?.({ data })); }
    reads() { return this.postMessage.mock.calls.map(([request]) => request.id); }
  }
  vi.stubGlobal('Worker', TestWorker);
  vi.stubGlobal('Image', class {
    src = '';
    naturalWidth = 32;
    naturalHeight = 32;
    async decode() {
      await beforeDecode?.(this.src.slice(-1));
      if (missing && this.src.endsWith(missing)) throw new Error('Corrupt thumbnail');
    }
  });
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      let id = '';
      return {
        drawImage(image: { src: string }) { id = image.src.slice(-1); },
        getImageData() {
          const data = new Uint8ClampedArray(32 * 32 * 4);
          if (!misses.includes(id)) {
            for (let y = 8; y < 24; y++) for (let x = id === clipped ? 0 : 8; x < 24; x++) data[4 * (y * 32 + x) + 3] = 255;
          }
          return { data };
        },
      };
    }
  });
  const photos = { ...project, documents: ['d', 'b', 'c', 'a'].map(id => ({
    ...project.documents.find(ref => ref.id === id)!, thumbnail: `data:image/png;base64,AAA${id}`,
  })) };
  return { photos, workers };
}

const suggestions = () => ids.filter(id => within(tile(id)).queryByText(new RegExp(COPY.suggested)));
const waitForTiles = () => waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(ids.length));

it('moves focus into the sample and size steps when the activating button disappears', async () => {
  const user = userEvent.setup();
  const { photos } = stubPickerChecks();
  mocks.readSaved.mockResolvedValue({ methods: [], unavailableCount: 1 });
  const documents = [...photos.documents, ...photos.documents.slice(0, 2)].map((ref, index) => ({
    ...ref, id: `size-${index}`, width: index > 2 ? 1800 : 1200, height: index > 2 ? 1800 : 1200,
  }));
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...photos, documents }} selectedIds={[]} /></TooltipProvider>);
  const start = await screen.findByRole('button', { name: COPY.newMethod });
  start.focus();
  await user.keyboard('{Enter}');
  const heading = await screen.findByRole('heading', { name: COPY.samplesTitle });
  expect(document.activeElement).toBe(heading);
  const oneSize = screen.getByRole('button', { name: COPY.useOneSizeForPhotos(6) });
  oneSize.focus();
  await user.keyboard('{Enter}');
  expect(document.activeElement).toBe(heading);
});

it('uses one Tab stop for sample choices and moves it with the arrow keys', async () => {
  const user = userEvent.setup();
  const { photos } = stubPickerChecks();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitForTiles();
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-method-sample-option]'));
  expect(buttons.map(button => button.tabIndex)).toEqual([0, -1, -1, -1]);
  buttons[0]!.focus();
  await user.keyboard('{ArrowRight}');
  expect(document.activeElement).toBe(buttons[1]);
  expect(buttons.map(button => button.tabIndex)).toEqual([-1, 0, -1, -1]);
  const selected = buttons[1]!.getAttribute('aria-pressed');
  await user.keyboard(' ');
  expect(buttons[1]!.getAttribute('aria-pressed')).toBe(selected === 'true' ? 'false' : 'true');
});

it('draws the sample picker on the dialog tone with one caption line reserved on every tile', async () => {
  const { photos } = stubPickerChecks();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitForTiles();
  const section = screen.getByRole('heading', { name: COPY.samplesTitle }).closest('section')!;
  expect(section.className).not.toMatch(/\bborder\b|\bbg-panel\b/);
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-method-sample-option]'));
  for (const button of buttons) {
    const name = button.querySelector('[data-project-method-middle-name]')!;
    expect(name.getAttribute('title')).toBe(name.textContent);
    // The reserved note line follows the name on every tile, with or without a note.
    expect(name.nextElementSibling?.className).toMatch(/\bmin-h-4\b/);
  }
});

it('checks three initial picks while the rest of a 120-photo inventory is still unread', async () => {
  let resumeFirst!: () => void;
  let resumeSecond!: () => void;
  const first = new Promise<void>(resolve => { resumeFirst = resolve; });
  const second = new Promise<void>(resolve => { resumeSecond = resolve; });
  const beforeDecode = vi.fn((id: string) => id === 'c' ? first : id === 'e' ? second : undefined);
  const { photos, workers } = stubPickerChecks({ beforeDecode, misses: ['d'] });
  mocks.readSaved.mockResolvedValue({ methods: [], unavailableCount: 1 });
  const seedPositions = [0, 39, 79, 119];
  const documents = Array.from({ length: 120 }, (_, index) => photos.documents[seedPositions.indexOf(index)] ?? ({
    ...photos.documents[0]!, id: `extra-${index}`, title: `Extra photo ${index}`, thumbnail: 'data:image/png;base64,AAAe',
  }));
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...photos, documents }} selectedIds={[]} /></TooltipProvider>);
  fireEvent.click(await screen.findByRole('button', { name: COPY.newMethod }));
  await waitFor(() => expect(beforeDecode).toHaveBeenCalledWith('c'));
  expect(screen.queryByRole('button', { name: COPY.chooseSample('Photo d') })).toBeNull();
  await act(async () => resumeFirst());
  await waitFor(() => expect(workers[0]?.reads()).toEqual(['a']));
  expect(screen.getByRole('button', { name: COPY.continue })).toHaveProperty('disabled', false);
  expect(beforeDecode).toHaveBeenCalledTimes(4);
  expect(chosen().sort()).toEqual(['a', 'b', 'c']);
  for (let index = 0; index < 3; index++) workers[0]!.finish(found);
  expect(screen.getByText(COPY.sampleCheckProgress(3, 3))).toBeTruthy();
  await waitFor(() => expect(beforeDecode).toHaveBeenCalledWith('e'));
  expect(screen.getByText(COPY.reading(4, 120))).toBeTruthy();
  fireEvent.click(tile('d'));
  await act(async () => resumeSecond());
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(120));
  expect(chosen().sort()).toEqual(['a', 'b', 'c', 'd']);
  expect(workers.flatMap(worker => worker.reads())).toEqual(['a', 'b', 'c', 'd']);
});

it('replenishes refused initial picks from later photos without checking the whole inventory', async () => {
  const { photos, workers } = stubPickerChecks({ misses: ['d'] });
  const extra = ['e', 'f', 'g', 'h'].map(id => ({
    ...photos.documents[0]!, id, title: `Photo ${id}`, thumbnail: `data:image/png;base64,AAA${id}`,
  }));
  const [d, b, c, a] = photos.documents;
  const documents = [d!, extra[0]!, b!, extra[1]!, c!, extra[2]!, extra[3]!, a!];
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...photos, documents }} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toEqual(['a']));
  workers[0]!.finish(found);
  for (let index = 0; index < 3; index++) workers.at(-1)!.finish(refusal);
  expect(screen.queryByText(COPY.fewFindableSamples)).toBeNull();
  await waitFor(() => expect(workers.at(-1)?.reads().at(-1)).toBe('e'));
  for (let index = 0; index < 2; index++) workers.at(-1)!.finish(found);
  expect(screen.getByText(COPY.sampleCheckProgress(3, 3), { exact: false })).toBeTruthy();
  expect(chosen().sort()).toEqual(['a', 'e', 'f']);
  expect(workers.flatMap(worker => worker.reads())).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
});

it('drops late options and starts fresh checks when the sample scope changes', async () => {
  let resume!: () => void;
  const lateBatch = new Promise<void>(resolve => { resume = resolve; });
  const beforeDecode = vi.fn((id: string) => id === 'e' ? lateBatch : undefined);
  const { photos, workers } = stubPickerChecks({ beforeDecode, misses: ['d'] });
  const extra = Array.from({ length: 4 }, (_, index) => ({
    ...photos.documents[0]!, id: `extra-${index}`, thumbnail: 'data:image/png;base64,AAAe',
  }));
  const [d, b, c, a] = photos.documents;
  const scoped = { ...photos, documents: [d!, extra[0]!, b!, extra[1]!, c!, extra[2]!, extra[3]!, a!] };
  const renderDialog = (targetPhotoIds?: readonly string[]) => (
    <TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={scoped}
      selectedIds={[]} targetPhotoIds={targetPhotoIds} /></TooltipProvider>
  );
  const dialog = render(renderDialog());
  await waitFor(() => expect(workers[0]?.reads()).toEqual(['a']));
  for (let index = 0; index < 3; index++) workers[0]!.finish(found);
  await waitFor(() => expect(beforeDecode).toHaveBeenCalledWith('e'));

  dialog.rerender(renderDialog(['a', 'b', 'c']));
  await waitFor(() => expect(workers[1]?.reads()).toEqual(['a']));
  expect(screen.getByText(COPY.sampleCheckProgress(0, 3), { exact: false })).toBeTruthy();
  await act(async () => resume());
  expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(3);
  expect(chosen().sort()).toEqual(['a', 'b', 'c']);
});

it('labels every flagged tile the same when most photos share one reason, with the reason said once above the grid', async () => {
  const { photos, workers } = stubPickerChecks();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  for (let index = 0; index < 3; index++) {
    await waitFor(() => expect(workers[0]?.reads()).toHaveLength(index + 1));
    workers[0]!.finish(refusal);
  }
  await waitFor(() => expect(document.querySelector('[data-project-method-sample-shared-reason]')).not.toBeNull());
  const marks = [...document.querySelectorAll<HTMLElement>('[data-project-method-sample-status="needs-check"]')];
  expect(marks.length).toBeGreaterThanOrEqual(3);
  for (const mark of marks) expect(mark.textContent).toBe(COPY.sampleNeedsCheckShort);
});

it('suggests three samples at once without waiting for originals, checks only chosen samples, and swaps a refused suggestion', async () => {
  const { photos, workers } = stubPickerChecks({ misses: ['b', 'd'] });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toHaveLength(1));
  const proceed = screen.getByRole('button', { name: COPY.continue });
  expect(proceed).toHaveProperty('disabled', false);
  expect(proceed.getAttribute('aria-describedby')).toBe('project-method-sample-readiness');
  expect(screen.getByText(`${COPY.sampleCheckProgress(0, 3)} ${COPY.sampleSuggestionsProvisional}`)).toBeTruthy();
  expect(suggestions()).toEqual(['a', 'b', 'c']);
  expect(chosen().sort()).toEqual(['a', 'b', 'c']);
  expect(within(tile('d')).queryByText(warning)).toBeNull();
  expect(screen.queryByText(COPY.fewFindableSamples)).toBeNull();

  workers[0]!.finish(found);
  workers[0]!.finish(found);
  expect(workers[0]!.reads()).toEqual(['a', 'c', 'b']);
  workers[0]!.finish(refusal);
  expect(within(tile('b')).getByText(warning)).toBeTruthy();
  // The tile shows a short mark; the whole reason is its description and its hover text, never a cut-off line.
  const mark = tile('b').querySelector<HTMLElement>('[data-project-method-sample-status="needs-check"]')!;
  expect(mark.textContent).toBe(COPY.sampleNeedsCheckShort);
  expect(mark.getAttribute('title')).toBe(warning);
  expect(document.getElementById(tile('b').getAttribute('aria-describedby')!)?.className).toContain('sr-only');
  expect(suggestions()).toEqual(['a', 'c', 'd']);
  expect(chosen().sort()).toEqual(['a', 'c', 'd']);
  expect(screen.getByText(text => text.includes(COPY.sampleSuggestionChanged('Photo b', 'Photo d')))).toBeTruthy();
  await waitFor(() => expect(workers.at(-1)?.reads().at(-1)).toBe('d'));
  workers.at(-1)!.finish(found);
  expect(workers.at(-1)!.terminate).toHaveBeenCalledOnce();
  fireEvent.click(proceed);
  expect(screen.getByRole('heading', { name: COPY.requestTitle })).toBeTruthy();
  // The stepper marks Samples done and Look current.
  const trail = screen.getByRole('list', { name: COPY.stepTrailLabel });
  expect([...trail.querySelectorAll('[data-project-method-step-state]')].map(step => step.getAttribute('data-project-method-step-state')))
    .toEqual(['done', 'current', 'upcoming', 'upcoming']);
  expect(within(trail).getAllByRole('listitem')[0]!.textContent).toContain(COPY.stepDone);
});

it('checks newly chosen photos, skips unselected ones, and keeps an in-flight check across document metadata updates', async () => {
  const { photos, workers } = stubPickerChecks({ misses: ['b', 'd'] });
  const dialog = render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toEqual(['a']));
  const worker = workers[0]!;
  const updated = { ...photos, documents: photos.documents.map(ref => ({ ...ref, notes: 'Updated notes' })) };
  dialog.rerender(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={updated} selectedIds={[]} /></TooltipProvider>);
  expect(workers).toHaveLength(1);
  expect(worker.terminate).not.toHaveBeenCalled();
  fireEvent.click(tile('b'));
  fireEvent.click(tile('d'));
  worker.finish(found);
  worker.finish(found);
  expect(worker.reads()).toEqual(['a', 'c', 'd']);
  expect(worker.postMessage.mock.lastCall?.[0].documents[0]).toMatchObject({ notes: 'Updated notes' });
  worker.finish(refusal);
  expect(within(tile('d')).getByText(warning)).toBeTruthy();
  expect(chosen().sort()).toEqual(['a', 'c', 'd']);
  expect(screen.getByText(COPY.sampleCheckProgress(3, 3))).toBeTruthy();
  expect(screen.queryByText(text => text.includes(COPY.sampleSuggestionsProvisional))).toBeNull();
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it.each([['the object model could answer', UNASSESSED_PROJECT_SAMPLE, false], ['the second original is refused', refusal, true]] as const)(
  'accounts for possible samples correctly when %s',
  async (_label, lastResult, showFew) => {
    const { photos, workers } = stubPickerChecks({ misses: ['b', 'd'] });
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
    await waitFor(() => expect(workers[0]?.reads()).toHaveLength(1));
    workers[0]!.finish(found);
    workers[0]!.finish(found);
    workers[0]!.finish(refusal);
    expect(screen.queryByText(COPY.fewFindableSamples)).toBeNull();
    await waitFor(() => expect(workers.at(-1)?.reads().at(-1)).toBe('d'));
    workers.at(-1)!.finish(lastResult);
    expect(Boolean(screen.queryByText(COPY.fewFindableSamples))).toBe(showFew);
    expect(suggestions()).toEqual(showFew ? ['a', 'c'] : ['a', 'c', 'd']);
  },
);

it('says which suggestion was dropped and why, and how many more to choose, when fewer than 3 photos pass', async () => {
  const { photos, workers } = stubPickerChecks({ misses: ['b', 'd'] });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toHaveLength(1));
  workers[0]!.finish(found);
  workers[0]!.finish(found);
  workers[0]!.finish(refusal);
  await waitFor(() => expect(workers.at(-1)?.reads().at(-1)).toBe('d'));
  workers.at(-1)!.finish(refusal);
  await waitFor(() => expect(suggestions()).toEqual(['a', 'c']));
  const readiness = document.querySelector('[data-project-method-sample-readiness]')!.textContent!;
  const reason = projectMethodReasonText(['more-than-one-product'], 'busy-scene');
  // The footer says the count and what is needed; the photo's own reason lives on its tile.
  expect(readiness.startsWith(COPY.sampleChosenOfMinimum(2))).toBe(true);
  expect(readiness).toContain(COPY.sampleSuggestionsDropped(1));
  expect(readiness).not.toContain(reason);
  expect(document.getElementById(tile('b').getAttribute('aria-describedby')!)?.textContent).toBe(COPY.sampleNeedsCheck(reason));
  expect(readiness).toContain(COPY.sampleTooFewPassed(2));
  expect(readiness).not.toContain(COPY.sampleMinimum);
  expect(screen.getByRole('button', { name: COPY.continue })).toHaveProperty('disabled', true);
});

it('rechecks transparent photos against the flush-edge choice when returning to the picker', async () => {
  const { photos, workers } = stubPickerChecks({ clipped: 'd' });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toHaveLength(1));
  expect(suggestions()).not.toContain('d');
  expect(workers[0]!.reads()).not.toContain('d');
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.anchorClipped }));
  fireEvent.click(screen.getByRole('button', { name: COPY.back }));
  await waitForTiles();
  expect(suggestions()).toContain('d');
  fireEvent.click(tile('d'));
  const latest = workers.at(-1)!;
  for (let index = 0; index < 10 && latest.reads().at(-1) !== 'd'; index++) latest.finish(found);
  expect(latest.reads().at(-1)).toBe('d');
  expect(latest.postMessage.mock.lastCall?.[0]).toMatchObject({ id: 'd', anchorClipped: true });
});

it('cancels queued chosen checks when the picker closes and discards a late worker result', async () => {
  const { photos, workers } = stubPickerChecks();
  const dialog = render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={() => dialog.unmount()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toEqual(['a']));
  const worker = workers[0]!;
  worker.finish(found);
  expect(worker.reads()).toEqual(['a', 'b']);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(worker.terminate).toHaveBeenCalledOnce();
  worker.finish(refusal);
  expect(worker.reads()).toEqual(['a', 'b']);
});

it('carries the local check count into settings and updates the measured margin', async () => {
  const { photos, workers } = stubPickerChecks({ missing: 'a' });
  const documents = photos.documents.map(photo => ({ ...photo, width: 1000, height: 1000 }));
  const framing = { sourceSize: { width: 1000, height: 1000 }, bounds: { x: 120, y: 120, width: 760, height: 760 } };
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...photos, documents }} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(workers[0]?.reads()).toHaveLength(1));
  expect(within(tile('a')).getByText(COPY.samplePreviewUnavailable)).toBeTruthy();
  const unreadable = workers[0]!.reads()[0]!;
  workers[0]!.finish(null);
  expect(within(tile(unreadable)).getByText(COPY.sampleCheckUnavailable)).toBeTruthy();
  expect(within(tile(unreadable)).queryByText(warning)).toBeNull();
  await waitFor(() => expect(chosen()).toHaveLength(3));
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  expect(screen.getByRole('heading', { name: COPY.requestTitle })).toBeTruthy();
  expect(selectValueText(COPY.resultSizeLabel)).toContain(COPY.sameAsPhotos(1000, 1000));
  expect(screen.getByText(COPY.sampleCheckProgress(0, 3))).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.tryOnSamples })).toHaveProperty('disabled', false);

  // Bounded: an unbounded synchronous poll here never yields, so a copy change hung the gate's worker for 29 h.
  const done = () => screen.queryByText(COPY.sampleCheckProgress(3, 3), { exact: false });
  for (let index = 0; index < 10 && !done(); index++) workers.at(-1)!.finish({ ...found, framing });
  expect(done()).toBeTruthy();
  expect(screen.getByRole('slider', { name: COPY.margin }).getAttribute('aria-valuenow')).toBe('12');
  expect(screen.getByText(new RegExp(COPY.measuredMargin))).toBeTruthy();
  expect(workers.at(-1)!.terminate).toHaveBeenCalledOnce();
});

it.each(['on-device', 'test-engine'])('keeps accepted comparisons on the checked substitute retry for a %s look', async model => {
  const { photos, workers } = stubPickerChecks({ misses: ['b', 'd'] });
  const blueLocker = '64-18-23364BLU_f';
  const hashName = '0123456789abcdef'.repeat(4);
  const shortHashName = shortenName(hashName, 24);
  const catalogue = { ...photos, documents: photos.documents.map(ref => ({
    ...ref, title: ref.id === 'b' ? blueLocker : ref.id === 'd' ? hashName : ref.title,
  })) };
  const reason = projectMethodReasonText(['overlay-text']);
  mocks.accept.mockResolvedValue(true);
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read, onProgress) =>
    refIds.map((refId, index) => {
      const trial = refId === 'b' ? { refId, trial: null, reason } : {
        refId, reason: null, trial: { sample: { id: refId }, result: { status: 'checks-passed', receipt: { checks: [] }, candidate: {
          transform: { scale: 1, translateX: 0, translateY: 0 }, source: { width: 1, height: 1, rgba: new Uint8Array(4) },
          preview: { width: 1, height: 1, rgba: new Uint8Array(4) },
        } } },
      };
      onProgress(index + 1, trial);
      return trial;
    }));
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const build = handBuiltMethodVersion;
  const engineVersion = model === 'on-device' ? null : vi.spyOn(await import('./projectMethodHandBuilt'), 'handBuiltMethodVersion')
    .mockImplementationOnce(async settings => newProjectMethodVersion((await build(settings)).definition, model));
  vi.stubGlobal('ImageData', class {});
  try {
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={catalogue} selectedIds={[]} /></TooltipProvider>);
    await waitFor(() => expect(workers[0]?.reads()).toEqual(['a']));
    fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
    expect(screen.getByText(COPY.sampleCheckProgress(0, 3))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    await screen.findByText(reason);
    expect(screen.getByText(COPY.sampleCheckProgress(0, 3))).toBeTruthy();
    const firstComparison = document.querySelector('[data-project-method-sample="a"]');
    fireEvent.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
    await screen.findByText(COPY.acceptedCount(2, 3));
    expect(screen.queryByRole('button', { name: COPY.sampleSubstitute(shortHashName) })).toBeNull();
    workers[0]!.finish(found);
    workers[0]!.finish(found);
    workers[0]!.finish({ subjectConfidence: 0, subjectRefusal: { reason: 'overlay-text', route: 'mark-evidence' } });
    await waitFor(() => expect(workers.at(-1)?.reads().at(-1)).toBe('d'));
    workers.at(-1)!.finish(found);
    const refusedCard = document.querySelector<HTMLElement>('[data-project-method-sample="b"]')!;
    const substitute = await within(refusedCard).findByRole('button', { name: COPY.sampleSubstitute(shortHashName) });
    expect(screen.queryByRole('button', { name: COPY.sampleSubstitute(hashName) })).toBeNull();
    fireEvent.click(substitute);
    await screen.findByText(COPY.sampleSubstituteUsed(blueLocker, shortHashName));
    await waitFor(() => expect(cards()).toEqual(['a', 'c', 'd']));
    expect(mocks.tryOnSamples.mock.calls[0]![1].provenance.model).toBe(model);
    expect(mocks.tryOnSamples.mock.calls[0]![3]).toEqual(['a', 'c', 'b']);
    expect(mocks.tryOnSamples.mock.calls[1]![3]).toEqual(['d']);
    expect(mocks.tryOnSamples.mock.calls[1]![1]).toBe(mocks.tryOnSamples.mock.calls[0]![1]);
    expect(document.querySelector('[data-project-method-sample="a"]')).toBe(firstComparison);
    expect(mocks.accept.mock.calls.map(([trial]) => trial.refId)).toEqual(['a', 'c']);
    expect(screen.getByText(COPY.acceptedCount(2, 3))).toBeTruthy();
  } finally {
    engineVersion?.mockRestore();
    canvas.mockRestore();
  }
});

it.each(['the whole project', 'the current selection'])('keeps sample review usable when %s has no spare sample', async (scope) => {
  const sampleIds = ids.slice(0, 3);
  const scopedProject = scope === 'the whole project' ? { ...project, documents: project.documents.slice(0, 3) } : project;
  const selectedIds = scope === 'the whole project' ? [] : sampleIds;
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={scopedProject} selectedIds={selectedIds} /></TooltipProvider>);
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(3));
  if (chosen().includes('a')) fireEvent.click(tile('a'));
  for (const id of sampleIds) if (!chosen().includes(id)) fireEvent.click(tile(id));
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  await chooseSelectOption(COPY.resultSizeLabel, COPY.squareSize(2000));
  fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  await next(); await next(); await next();
  await waitFor(() => expect(cards().sort()).toEqual(sampleIds));
  await waitFor(() => expect(screen.queryByText(COPY.trying(3, 3))).toBeNull());

  expect(screen.queryAllByRole('button', { name: COPY.replace })).toHaveLength(0);
  expect(screen.queryAllByRole('button', { name: COPY.removeSample })).toHaveLength(0);
  expect(screen.getByText(COPY.noSpareSample)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.saveLook })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('button', { name: COPY.editLookSettings, description: COPY.noSpareSample }));
  expect(selectValueText(COPY.resultSizeLabel)).toContain(COPY.squareSize(2000));
  expect(screen.getByRole('button', { name: COPY.tryOnSamples })).toHaveProperty('disabled', false);
  expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1);
  expect(mocks.accept).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});

it('shows each sample result as it arrives and, after a replacement, tries only the new sample', async () => {
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  await waitForTiles();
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
  expect(screen.queryByRole('button', { name: COPY.chooseSample('Photo b') })).toBeNull();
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
    await waitForTiles();
    for (const id of ids) if (!chosen().includes(id)) fireEvent.click(tile(id));
    const proceed = screen.getByRole('button', { name: COPY.continue });
    fireEvent.click(proceed);
    expect(screen.queryByRole('textbox', { name: COPY.nameLabel })).toBeNull();
    expect(selectValueText(COPY.resultSizeLabel)).toContain(COPY.sameAsPhotos(2, 2));
    expect(selectValueText(COPY.resultSizeLabel)).toContain(COPY.sameAsPhotos(2, 2));
    await chooseSelectOption(COPY.resultSizeLabel, COPY.squareSize(2000));
    expect(screen.getByText(COPY.handSummary(COPY.white, 7.5, 'keep', false, 2000, 2000))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    const field = await screen.findByRole('textbox', { name: COPY.nameLabel });
    expect(field).toHaveProperty('value', COPY.handName(COPY.white, 7.5, 2000, 2000));
    expect(mocks.tryOnSamples.mock.calls[0]![1].definition.artifact.targetProfile).toMatchObject({ width: 2000, height: 2000 });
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

    expect(card(failed).queryByRole('button', { name: COPY.replace })).toBeNull();
    fireEvent.click(card(failed).getByRole('button', { name: COPY.removeSample }));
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

it('saves a look proved on 3 accepted samples and leaves a sample that failed its checks for Needs a check', async () => {
  const failed = 'd';
  mocks.accept.mockResolvedValue(true);
  mocks.prove.mockImplementation(async (version, parameters, trials: readonly ProjectSampleTrial[]) => ({
    context: { version, parameters, samples: trials.map(t => t.witness) }, proof: { trials: trials.map(t => ({ sample: t.witness })) },
  }));
  mocks.save.mockResolvedValue('saved');
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read, onProgress) =>
    refIds.map((refId, index) => {
      const result = { refId, witness: { id: refId }, trial: { sample: { id: refId }, result: {
        status: refId === failed ? 'needs-check' : 'checks-passed', receipt: { checks: [] },
        ...(refId === failed ? {} : { candidate: { transform: { scale: 1, translateX: 0, translateY: 0 }, source: { width: 1, height: 1, rgba: new Uint8Array(4) },
          preview: { width: 1, height: 1, rgba: new Uint8Array(4) } } }),
      } }, reason: refId === failed ? projectMethodReasonText(['no-subject']) : null };
      onProgress(index + 1, result);
      return result;
    }));
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  try {
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
    await waitForTiles();
    for (const id of ids) if (!chosen().includes(id)) fireEvent.click(tile(id));
    fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    await screen.findByText(COPY.acceptedCount(0, 4));
    fireEvent.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
    await screen.findByText(COPY.acceptedCount(3, 4));
    const save = screen.getByRole('button', { name: COPY.saveLook });
    await waitFor(() => expect(save).toHaveProperty('disabled', false));
    expect(screen.getByText(COPY.failedSamplesLeftOut(1))).toBeTruthy();
    expect(mocks.prove.mock.lastCall?.[2].map((t: ProjectSampleTrial) => t.refId)).toEqual(['a', 'b', 'c']);
    fireEvent.click(save);
    await screen.findByRole('heading', { name: COPY.runTitle });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0]?.[1].samples).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  } finally { canvasContext.mockRestore(); }
});

it('explains invalid custom dimensions or hex colour and tries the exact settings once corrected', async () => {
  mocks.tryOnSamples.mockResolvedValue([]);
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  await waitForTiles();
  for (const id of ids.slice(0, 3)) if (!chosen().includes(id)) fireEvent.click(tile(id));
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  const tryButton = screen.getByRole('button', { name: COPY.tryOnSamples });
  await chooseSelectOption(COPY.resultSizeLabel, COPY.customSize);
  const width = screen.getByRole('spinbutton', { name: COPY.sizeWidth });
  const height = screen.getByRole('spinbutton', { name: COPY.sizeHeight });
  expect(screen.getByText(COPY.sizeRange(HAND_BUILT_MAX_EDGE))).toBeTruthy();
  for (const value of ['', '0', '2.5', String(HAND_BUILT_MAX_EDGE + 1)]) {
    fireEvent.change(width, { target: { value } });
    expect(width.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(COPY.sizeInvalid)).toBeTruthy();
    expect(tryButton).toHaveProperty('disabled', true);
  }
  fireEvent.change(width, { target: { value: String(HAND_BUILT_MAX_EDGE) } });
  fireEvent.change(height, { target: { value: String(HAND_BUILT_MAX_EDGE) } });
  expect(screen.getByText(COPY.sizeArea)).toBeTruthy();
  expect(tryButton).toHaveProperty('disabled', true);
  fireEvent.change(width, { target: { value: '1500' } });
  fireEvent.change(height, { target: { value: '1800' } });
  const hex = screen.getByRole('textbox', { name: COPY.backgroundHex });
  fireEvent.change(hex, { target: { value: '#xyz' } });
  expect(screen.getByText(COPY.backgroundInvalid)).toBeTruthy();
  expect(tryButton).toHaveProperty('disabled', true);
  expect(mocks.tryOnSamples).not.toHaveBeenCalled();
  fireEvent.change(hex, { target: { value: '#B2C1D0' } });
  expect(screen.getByText(COPY.handSummary('#B2C1D0', 7.5, 'keep', false, 1500, 1800))).toBeTruthy();
  expect(tryButton).toHaveProperty('disabled', false);
  fireEvent.click(tryButton);
  expect(await screen.findByRole('textbox', { name: COPY.nameLabel })).toHaveProperty('value', COPY.handName('#B2C1D0', 7.5, 1500, 1800));
  expect(mocks.tryOnSamples.mock.calls[0]![1].definition.artifact.targetProfile).toMatchObject({ width: 1500, height: 1800, background: '#b2c1d0' });
});

it('uses original subject bounds for defaults and retries only the enlargement refusal on the quick fix', async () => {
  const { photos, workers } = stubPickerChecks();
  const documents = photos.documents.map(photo => ({ ...photo, width: 1000, height: 1000 }));
  const sourceSize = { width: 1000, height: 1000 };
  const framing = { sourceSize, bounds: { x: 120, y: 120, width: 760, height: 760 } };
  const witness = { id: 'mock', ...sourceSize };
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read, onProgress) => {
    const first = mocks.tryOnSamples.mock.calls.length === 1;
    return refIds.map((refId, index) => {
      const refused = first && refId === 'a';
      const result = { refId, witness, ...(refused ? { enlargementFraming: framing } : {}), trial: { sample: witness, result: {
        status: refused ? 'needs-check' : 'checks-passed', receipt: { checks: [] },
        ...(refused ? {} : { candidate: { transform: { scale: 1, translateX: 0, translateY: 0 },
          source: { width: 1, height: 1, rgba: new Uint8Array(4) }, preview: { width: 1, height: 1, rgba: new Uint8Array(4) } } }),
      } }, reason: null };
      onProgress(index + 1, result);
      return result;
    });
  });
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  try {
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...photos, documents }} selectedIds={[]} /></TooltipProvider>);
    await waitFor(() => expect(workers[0]?.reads()).toHaveLength(1));
    for (let index = 0; index < 3; index++) workers[0]!.finish({ ...found, framing });
    fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
    expect(selectValueText(COPY.resultSizeLabel)).toContain(COPY.sameAsPhotos(1000, 1000));
    expect(screen.getByRole('slider', { name: COPY.margin }).getAttribute('aria-valuenow')).toBe('12');
    expect(screen.getByText(new RegExp(COPY.measuredMargin))).toBeTruthy();

    const marginThumb = screen.getByRole('slider', { name: COPY.margin });
    for (let step = 0; step < Math.round((12 - 5) / 0.5); step += 1) fireEvent.keyDown(marginThumb, { key: 'ArrowLeft' });
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.fixSampleMargin(12) }));
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(2));
    expect(mocks.tryOnSamples.mock.calls[1]![3]).toEqual(['a']);
    expect(mocks.tryOnSamples.mock.calls[1]![1].definition.parameters[0].default).toBe(0.12);
    expect(screen.getAllByText(COPY.previousSampleSettings)).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: COPY.accept })).toHaveLength(1);
    expect(screen.getByRole('button', { name: COPY.saveLook })).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByRole('button', { name: COPY.tryOtherSamples }));
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(3));
    expect(mocks.tryOnSamples.mock.calls[2]![3].sort()).toEqual(['b', 'c']);
    expect(screen.queryByText(COPY.previousSampleSettings)).toBeNull();
    expect(screen.getAllByRole('button', { name: COPY.accept })).toHaveLength(3);
  } finally { canvas.mockRestore(); }
});

it('prompts before sample selection on mixed sizes, scopes to the chosen group, and counts affected photos when using one size for all', async () => {
  const { workers } = stubPickerChecks();
  const documents = [
    ...Array.from({ length: 43 }, (_, index) => ({
      id: `m-${index}`, title: `Mailbox ${index}`, width: 1000, height: 1000, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAa', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `m-${index}` },
    })),
    ...Array.from({ length: 75 }, (_, index) => ({
      id: `l-${index}`, title: `Locker ${index}`, width: 320, height: 320, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAc', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `l-${index}` },
    })),
    {
      id: 'room-1', title: 'School hallway', width: 2000, height: 1341, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAa', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: 'room-1' },
    },
  ];
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents }} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(COPY.mixedSizesLead(2));
  expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(0);
  expect(screen.getByText(COPY.mixedSizesOthers(1))).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Start with the 75' })).toBeTruthy();

  const oneSize = screen.getByRole('button', { name: COPY.useOneSizeForPhotos(118) });
  const sizeChoice = within(oneSize.closest<HTMLElement>('[data-project-method-size-split]')!);
  expect(sizeChoice.getAllByRole('button')[0]).toBe(oneSize);
  fireEvent.click(oneSize);
  await waitFor(() => expect(workers[0]?.reads()).toHaveLength(1));
  for (let index = 0; index < 4; index++) workers[0]!.finish(found);
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(118));
  expect(document.querySelector('[data-project-method-sample-option="room-1"]')).toBeNull();
  expect(screen.getByText(COPY.smallerThanOriginalPhotos(43, 1000, 1000, 320, 320))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.makeLookForEachSize }));

  fireEvent.click(screen.getByRole('button', { name: 'Start with the 43' }));
  await waitFor(() => expect(chosen()).toHaveLength(4));
  expect(chosen().every(id => id.startsWith('m-'))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  expect(selectValueText(COPY.resultSizeLabel)).toContain(COPY.sameAsPhotos(1000, 1000));
});

function mixedSizeDocuments() {
  return [
    ...Array.from({ length: 31 }, (_, index) => ({
      id: `m-${index}`, title: `Locker ${index}`, width: 1000, height: 1000, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAa', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `m-${index}` },
    })),
    ...Array.from({ length: 6 }, (_, index) => ({
      id: `s-${index}`, title: `Thumb ${index}`, width: 320, height: 320, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAc', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `s-${index}` },
    })),
    ...Array.from({ length: 3 }, (_, index) => ({
      id: `d-${index}`, title: `Diagram ${index}`, width: 525, height: 639, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAb', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `d-${index}` },
    })),
    ...Array.from({ length: 2 }, (_, index) => ({
      id: `room-${index}`, title: `Room ${index}`, width: 900, height: 500, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAb', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `room-${index}` },
    })),
  ];
}

it('defaults Use One Size for All to the majority size, suggests modal samples, labels Most photos here, and offers Remove Logo and Try Again on mark-overlap', async () => {
  stubPickerChecks();
  const documents = mixedSizeDocuments();
  const overlapReason = projectMethodReasonText(['mark-overlap']);
  mocks.tryOnSamples.mockImplementation(async (_project, version, _parameters, refIds: readonly string[], _read, onProgress) => {
    const keepingLogo = version.definition.artifact.logos?.policy !== 'remove';
    return refIds.map((refId, index) => {
      const failed = keepingLogo && index === 0;
      const result: ProjectSampleTrial = {
        refId,
        witness: { id: refId, width: 1000, height: 1000 } as ProjectSampleTrial['witness'],
        trial: {
          sample: { id: refId, width: 1000, height: 1000 },
          result: failed
            ? { status: 'needs-check', receipt: { checks: [], failures: ['mark-overlap'] } }
            : {
                status: 'checks-passed',
                receipt: { checks: [] },
                candidate: {
                  transform: { scale: 1, translateX: 0, translateY: 0 },
                  source: { width: 1, height: 1, rgba: new Uint8Array(4) },
                  preview: { width: 1, height: 1, rgba: new Uint8Array(4) },
                },
              },
        } as unknown as ProjectSampleTrial['trial'],
        reason: failed ? overlapReason : null,
      };
      onProgress(index + 1, result);
      return result;
    });
  });
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  try {
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents }} selectedIds={[]} /></TooltipProvider>);
    fireEvent.click(await screen.findByRole('button', { name: COPY.useOneSizeForPhotos(40) }));
    await waitFor(() => expect(chosen().length).toBeGreaterThanOrEqual(3));
    const firstTiles = [...document.querySelectorAll('[data-project-method-sample-option]')].slice(0, chosen().length);
    expect(firstTiles.every(tile => tile.getAttribute('aria-pressed') === 'true')).toBe(true);
    for (const id of chosen()) expect(id.startsWith('m-')).toBe(true);
    expect(screen.getByText(COPY.smallerPhotos(9, 1000, 1000))).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
    expect(selectValueText(COPY.resultSizeLabel)).toContain(COPY.mostPhotosSize(1000, 1000));
    expect(selectValueText(COPY.resultSizeLabel)).not.toContain(COPY.sameAsPhotos(1000, 1000));
    await userEvent.setup().click(screen.getByRole('combobox', { name: COPY.resultSizeLabel }));
    expect(screen.queryByRole('option', { name: COPY.squareSize(1000) })).toBeNull();
    expect(await screen.findByRole('option', { name: COPY.squareSize(1200) })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    const removeBtn = await screen.findByRole('button', { name: COPY.fixSampleRemoveLogo });
    expect(screen.getByText(COPY.fixSampleRemoveLogoHelp)).toBeTruthy();
    expect(screen.getByText(overlapReason)).toBeTruthy();
    // The live preview may render one sample first when the step outlasts its debounce; compare the retry
    // with the Try on Samples call just before it rather than with fixed call positions.
    const tried = mocks.tryOnSamples.mock.calls.length;
    fireEvent.click(removeBtn);
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(tried + 1));
    expect(mocks.tryOnSamples.mock.calls[tried]![1].definition.artifact.logos).toEqual({ policy: 'remove' });
    expect(mocks.tryOnSamples.mock.calls[tried]![3]).toEqual(mocks.tryOnSamples.mock.calls[tried - 1]![3]);
    await waitFor(() => expect(screen.queryByRole('button', { name: COPY.fixSampleRemoveLogo })).toBeNull());
  } finally {
    canvas.mockRestore();
  }
});

it.each(['single scope', 'size choice', 'all photos'] as const)('uses the chosen photo IDs from setup through Apply (%s)', async scope => {
  stubPickerChecks();
  const documents = scope === 'single scope' ? mixedSizeDocuments().slice(0, 40) : mixedSizeDocuments();
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read, onProgress) => {
    refIds.forEach((refId, index) => onProgress(index + 1, {
      refId, witness: null, reason: null, trial: { sample: { id: refId }, result: { status: 'checks-passed', receipt: { checks: [] } } },
    }));
  });
  mocks.accept.mockResolvedValue(true);
  mocks.prove.mockImplementation(async (version, parameters) => ({ context: { version, parameters }, proof: { trials: [] } }));
  mocks.save.mockResolvedValue('saved');
  const submission = {};
  mocks.runSubmission.mockResolvedValue({ submission, unreadable: [] });
  mocks.submit.mockResolvedValue({ status: 'created', job: { id: 'scoped-run' } });

  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents }} selectedIds={[]} /></TooltipProvider>);
  fireEvent.click(await screen.findByRole('button', { name: COPY.useOneSizeForPhotos(40) }));
  const continueButton = await screen.findByRole('button', { name: COPY.continue });
  await waitFor(() => expect(continueButton).toHaveProperty('disabled', false));
  expect(screen.getByText(COPY.includedSizeMix(31, 9, 1000, 1000))).toBeTruthy();
  if (scope !== 'single scope') expect(screen.getByText(COPY.mixedSizesOthers(2))).toBeTruthy();
  expect(screen.getByText(COPY.smallerPhotos(9, 1000, 1000))).toBeTruthy();
  fireEvent.click(continueButton);
  fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  const acceptRemaining = await screen.findByRole('button', { name: COPY.acceptRemaining });
  await waitFor(() => expect(acceptRemaining).toHaveProperty('disabled', false));
  fireEvent.click(acceptRemaining);
  const saveButton = screen.getByRole('button', { name: COPY.saveLook });
  await waitFor(() => expect(saveButton).toHaveProperty('disabled', false));
  fireEvent.click(saveButton);
  expect(await screen.findByText(COPY.includedSizeMix(31, 9, 1000, 1000))).toBeTruthy();
  expect(screen.getByText(COPY.smallerPhotos(9, 1000, 1000))).toBeTruthy();
  if (scope === 'single scope') {
    expect(await screen.findByText(COPY.runSizeChoice(40))).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  } else {
    const included = await screen.findByRole('radio', { name: COPY.runSizeChoice(40) });
    const all = screen.getByRole('radio', { name: COPY.runProjectIncludingOutside(42, 2) });
    expect(on(included)).toBe(true);
    expect(on(all)).toBe(false);
    expect(screen.getByText(COPY.mixedSizesOthers(2))).toBeTruthy();
    if (scope === 'all photos') fireEvent.click(all);
    expect(on(all)).toBe(scope === 'all photos');
  }
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(mocks.submit).toHaveBeenCalledExactlyOnceWith(submission));
  expect(mocks.runSubmission.mock.calls[0]![3]).toEqual(documents.slice(0, scope === 'all photos' ? 42 : 40).map(doc => doc.id));
});

it('shows the detected logo crop on Samples, reports fewer than 3 different photos, and builds logos: keep when none is found', async () => {
  stubPickerChecks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  const foundSet: BrandMarkSet = {
    photos: 43,
    distinctPhotos: 43,
    templates: [{
      id: 'mark-1-bottom-right',
      corner: 'bottom-right',
      witnesses: 40,
      members: 43,
      patchRgba: new Uint8Array(96 * 32 * 4),
      patchInk: new Uint8Array(96 * 32),
      scaleAnchors: [{ widthFraction: 0.22, heightFraction: 0.06, insetXFraction: 0.02, insetYFraction: 0.02, count: 43 }],
      sample: { width: 48, height: 14, rgba: new Uint8Array(48 * 14 * 4).fill(255) },
    }],
  };
  mocks.learnBrandMarks.mockResolvedValueOnce(foundSet);
  const documents = ids.map(id => ({
    id, title: `Photo ${id}`, width: 1000, height: 1000, layerCount: 1,
    thumbnail: 'data:image/png;base64,AAAa', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: id },
  }));
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents }} selectedIds={[]} /></TooltipProvider>);
  const foundBanner = await waitFor(() => {
    const el = document.querySelector('[data-project-method-brand-marks="found"]');
    expect(el).not.toBeNull();
    return el!;
  });
  expect(foundBanner.textContent).toContain('in this project');
  expect(screen.getByRole('img', { name: COPY.detectedLogoAlt('bottom right') })).toBeTruthy();

  // Multi-template (including a second scale-band template in the same corner) renders every crop with its photo count.
  cleanup();
  const twoBandSet: BrandMarkSet = {
    photos: 7,
    distinctPhotos: 7,
    templates: [
      { ...foundSet.templates[0]!, id: 'mark-1-bottom-right', witnesses: 7, members: 7 },
      { ...foundSet.templates[0]!, id: 'mark-2-bottom-right', witnesses: 3, members: 3, sample: { width: 32, height: 10, rgba: new Uint8Array(32 * 10 * 4).fill(200) } },
    ],
  };
  mocks.learnBrandMarks.mockResolvedValueOnce(twoBandSet);
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents }} selectedIds={[]} /></TooltipProvider>);
  const multiBanner = await waitFor(() => {
    const el = document.querySelector('[data-project-method-brand-marks="found"]');
    expect(el).not.toBeNull();
    return el!;
  });
  const templateRows = multiBanner.querySelectorAll('[data-project-method-brand-mark-template]');
  expect(templateRows).toHaveLength(2);
  expect(screen.getByText(COPY.detectedLogoMultipleMatches)).toBeTruthy();
  expect(templateRows[0]?.getAttribute('data-project-method-brand-mark-template')).toBe('mark-1-bottom-right');
  expect(templateRows[0]?.textContent).toBe(COPY.detectedLogoMayMatch(7, COPY.detectedLogoScopeProject(7)));
  expect(templateRows[1]?.getAttribute('data-project-method-brand-mark-template')).toBe('mark-2-bottom-right');
  expect(templateRows[1]?.textContent).toBe(COPY.detectedLogoMayMatch(3, COPY.detectedLogoScopeProject(7)));
  expect(within(multiBanner as HTMLElement).getAllByRole('img', { name: COPY.detectedLogoAlt('bottom right') })).toHaveLength(2);

  cleanup();
  mocks.learnBrandMarks.mockResolvedValueOnce({ ...foundSet, photos: 3, distinctPhotos: 3, templates: [{ ...foundSet.templates[0]!, members: 3 }] });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents }} selectedIds={ids.slice(0, 3)} /></TooltipProvider>);
  const selectedBanner = await waitFor(() => {
    const el = document.querySelector('[data-project-method-brand-marks="found"]');
    expect(el).not.toBeNull();
    return el!;
  });
  expect(selectedBanner.textContent).toContain('selected');

  cleanup();
  mocks.learnBrandMarks.mockResolvedValueOnce({ photos: 3, distinctPhotos: 2, templates: [] });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents }} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(COPY.logosNotCheckedTooFew);

  cleanup();
  mocks.learnBrandMarks.mockResolvedValue({ photos: 4, distinctPhotos: 4, templates: [] });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents }} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(4));
  expect(document.querySelector('[data-project-method-brand-marks]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  expect(screen.queryByRole('group', { name: COPY.logoSectionTitle })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
  expect(mocks.tryOnSamples.mock.calls[0]![1].definition.artifact.logos).toEqual({ policy: 'keep' });
});

it('counts what the person sees on Samples with one sentence and crop per learned logo for both Use one size for all and real selections', async () => {
  stubPickerChecks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  const makeTemplate = (id: string, members: number, corner: 'bottom-right' | 'bottom-left' = 'bottom-right') => ({
    id,
    corner,
    witnesses: members,
    members,
    patchRgba: new Uint8Array(96 * 32 * 4),
    patchInk: new Uint8Array(96 * 32),
    scaleAnchors: [{ widthFraction: 0.22, heightFraction: 0.06, insetXFraction: 0.02, insetYFraction: 0.02, count: members }],
    sample: { width: 48, height: 14, rgba: new Uint8Array(48 * 14 * 4).fill(255) },
  });

  // Case 1: 86 square (47 at 1000x1000 + 39 at 420x420) + 13 other-shaped photos, nothing selected -> "Use one size for all".
  const mixedDocs = [
    ...Array.from({ length: 47 }, (_, i) => ({
      id: `sq-big-${i}`, title: `Big ${i}`, width: 1000, height: 1000, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAa', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `sq-big-${i}` },
    })),
    ...Array.from({ length: 39 }, (_, i) => ({
      id: `sq-small-${i}`, title: `Small ${i}`, width: 420, height: 420, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAc', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `sq-small-${i}` },
    })),
    ...Array.from({ length: 13 }, (_, i) => ({
      id: `wide-${i}`, title: `Room ${i}`, width: 1600, height: 1000, layerCount: 1,
      thumbnail: 'data:image/png;base64,AAAa', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `wide-${i}` },
    })),
  ];
  mocks.learnBrandMarks.mockResolvedValueOnce({
    photos: 86,
    distinctPhotos: 86,
    templates: [
      makeTemplate('mark-1-bottom-right', 63, 'bottom-right'),
      makeTemplate('mark-2-bottom-left', 23, 'bottom-left'),
    ],
  });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents: mixedDocs }} selectedIds={[]} /></TooltipProvider>);
  fireEvent.click(await screen.findByRole('button', { name: COPY.useOneSizeForPhotos(86) }));
  const oneSizeBanner = await waitFor(() => {
    const el = document.querySelector('[data-project-method-brand-marks="found"]');
    expect(el).not.toBeNull();
    return el as HTMLElement;
  });
  // Neither the Samples scope line nor the detected-logos list claims anything was "selected".
  expect(screen.getByText((content) => content.includes(COPY.samplesHelp)).textContent).not.toMatch(/selected/i);
  expect(oneSizeBanner.textContent).not.toMatch(/selected/i);
  const oneSizeRows = oneSizeBanner.querySelectorAll('[data-project-method-brand-mark-template]');
  expect(oneSizeRows).toHaveLength(2);
  expect(within(oneSizeRows[0] as HTMLElement).getByRole('img', { name: COPY.detectedLogoAlt('bottom right') })).toBeTruthy();
  expect(oneSizeRows[0]?.textContent).toBe(COPY.detectedLogoMayMatch(63, COPY.detectedLogoScopeThese(86)));
  expect(within(oneSizeRows[1] as HTMLElement).getByRole('img', { name: COPY.detectedLogoAlt('bottom left') })).toBeTruthy();
  expect(oneSizeRows[1]?.textContent).toBe(COPY.detectedLogoMayMatch(23, COPY.detectedLogoScopeThese(86)));

  // Case 2: real user selection (12 selected photos out of 20 uniform photos).
  cleanup();
  const uniformDocs = Array.from({ length: 20 }, (_, i) => ({
    id: `u-${i}`, title: `Locker ${i}`, width: 1000, height: 1000, layerCount: 1,
    thumbnail: 'data:image/png;base64,AAAa', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `u-${i}` },
  }));
  mocks.learnBrandMarks.mockResolvedValueOnce({
    photos: 12,
    distinctPhotos: 12,
    templates: [
      makeTemplate('mark-1-bottom-right', 9, 'bottom-right'),
      makeTemplate('mark-2-bottom-right', 3, 'bottom-right'),
    ],
  });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents: uniformDocs }} selectedIds={uniformDocs.slice(0, 12).map(d => d.id)} /></TooltipProvider>);
  const selectionBanner = await waitFor(() => {
    const el = document.querySelector('[data-project-method-brand-marks="found"]');
    expect(el).not.toBeNull();
    return el as HTMLElement;
  });
  const selectionRows = selectionBanner.querySelectorAll('[data-project-method-brand-mark-template]');
  expect(selectionRows).toHaveLength(2);
  expect(within(selectionRows[0] as HTMLElement).getByRole('img', { name: COPY.detectedLogoAlt('bottom right') })).toBeTruthy();
  expect(selectionRows[0]?.textContent).toBe(COPY.detectedLogoMayMatch(9, COPY.detectedLogoScopeSelection(12)));
  expect(within(selectionRows[1] as HTMLElement).getByRole('img', { name: COPY.detectedLogoAlt('bottom right') })).toBeTruthy();
  expect(selectionRows[1]?.textContent).toBe(COPY.detectedLogoMayMatch(3, COPY.detectedLogoScopeSelection(12)));
});

it('names the logo policy in words on the saved look row', async () => {
  const rgba = new Uint8Array(64 * 16 * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 15; rgba[i + 1] = 40; rgba[i + 2] = 120; rgba[i + 3] = 255; }
  const png = encodeRgba8Png({ width: 64, height: 16, data: rgba });
  expect(png.byteLength).toBeGreaterThan(0);
  const mark = await encodeReplacementMarkPng({ width: 64, height: 16, rgba, corner: 'bottom-right', size: 0.22, inset: 0.02 });
  const version = await handBuiltMethodVersion({
    ...HAND_BUILT_DEFAULTS,
    name: 'Lockers 2026',
    request: 'Lockers 2026',
    logos: { policy: 'replace', mark },
  });
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })), parameters: {} };
  mocks.readSaved.mockResolvedValue({
    methods: [{ methodId: version.methodId, name: 'Lockers 2026', versions: [{ version, proof, stale: false }] }],
  });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  const summary = await waitFor(() => {
    const el = document.querySelector('[data-project-method-saved-summary="true"]');
    expect(el).not.toBeNull();
    return el!;
  });
  expect(summary.textContent).toContain('new logo, bottom right');
  // One fixed line, always drawn: no hover or focus reveal that would make the rows below jump.
  expect(summary.className.split(/\s+/)).toContain('truncate');
  expect(summary.getAttribute('title')).toBe(summary.textContent);
  const details = document.querySelector('[data-project-method-saved-details="true"]') as HTMLElement;
  expect(details.className).not.toMatch(/hidden|group-hover|group-focus-within/);
  expect(details.closest('[data-project-method-saved]')?.textContent).not.toContain('Checked on');
});

it('waits for brand-mark learning before starting sample checks, shows Checking while pending, and passes the learned markSet to the worker', async () => {
  const { photos, workers } = stubPickerChecks({ clipped: 'd' });
  let resolveMarks!: (value: BrandMarkSet) => void;
  mocks.learnBrandMarks.mockImplementationOnce(() => new Promise<BrandMarkSet>(resolve => { resolveMarks = resolve; }));

  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={photos} selectedIds={[]} /></TooltipProvider>);
  await waitForTiles();

  // Before brand-mark learning finishes, the worker has not been started and chosen tiles show Checking rather than a premature verdict.
  expect(workers).toHaveLength(0);
  expect(within(tile('a')).getByText(COPY.sampleChecking)).toBeTruthy();
  expect(within(tile('b')).getByText(COPY.sampleChecking)).toBeTruthy();
  expect(within(tile('c')).getByText(COPY.sampleChecking)).toBeTruthy();
  expect(within(tile('a')).queryByText(warning)).toBeNull();

  const learnedSet: BrandMarkSet = {
    photos: 4,
    distinctPhotos: 4,
    templates: [{
      id: 'mark-1-bottom-right',
      corner: 'bottom-right',
      witnesses: 4,
      members: 4,
      patchRgba: new Uint8Array(96 * 32 * 4),
      patchInk: new Uint8Array(96 * 32),
      scaleAnchors: [{ widthFraction: 0.22, heightFraction: 0.06, insetXFraction: 0.02, insetYFraction: 0.02, count: 4 }],
      sample: { width: 40, height: 12, rgba: new Uint8Array(40 * 12 * 4).fill(255) },
    }],
  };
  await act(async () => { resolveMarks(learnedSet); });

  await waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalled());
  expect(workers[0]!.postMessage.mock.calls[0]![0]).toMatchObject({
    id: 'a',
    markSet: learnedSet,
  });
  workers[0]!.finish(found);
  expect(within(tile('a')).queryByText(COPY.sampleChecking)).toBeNull();
});

const logoTemplate = (members: number) => ({
  id: 'mark-1-bottom-right',
  corner: 'bottom-right' as const,
  witnesses: members,
  members,
  patchRgba: new Uint8Array(96 * 32 * 4),
  patchInk: new Uint8Array(96 * 32),
  scaleAnchors: [{ widthFraction: 0.22, heightFraction: 0.06, insetXFraction: 0.02, insetYFraction: 0.02, count: members }],
  sample: { width: 48, height: 14, rgba: new Uint8Array(48 * 14 * 4).fill(255) },
});

const solidDocs = (count: number) => Array.from({ length: count }, (_, i) => ({
  id: `p-${i}`, title: `Photo ${i}`, width: 1000, height: 1000, layerCount: 1,
  thumbnail: 'data:image/png;base64,AAAa', addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `p-${i}` },
}));

it('says how many of the checked photos carry a logo when learning read fewer photos than the project has', async () => {
  stubPickerChecks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  mocks.learnBrandMarks.mockResolvedValueOnce({ photos: 256, distinctPhotos: 256, templates: [logoTemplate(244)] });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents: solidDocs(300) }} selectedIds={[]} /></TooltipProvider>);
  const banner = await waitFor(() => {
    const el = document.querySelector('[data-project-method-brand-marks="found"]');
    expect(el).not.toBeNull();
    return el as HTMLElement;
  });
  const row = banner.querySelector('[data-project-method-brand-mark-template]');
  expect(row?.textContent).toBe(COPY.detectedLogoMayMatch(244, COPY.detectedLogoScopeChecked(256, 300)));
  expect(row?.textContent).toContain('first 256 checked photos (of 300)');
  expect(banner.textContent).not.toContain('256 photos in this project');
});

it('keeps the project wording when learning read every photo', () => {
  expect(COPY.detectedLogoScopeProject(86)).toBe('the 86 photos in this project');
  expect(COPY.detectedLogoScopeChecked(256, 300)).toBe('the first 256 checked photos (of 300)');
});

async function continueToLookSettings(template: boolean) {
  stubPickerChecks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  mocks.learnBrandMarks.mockResolvedValue({ photos: 4, distinctPhotos: 4, templates: template ? [logoTemplate(4)] : [] });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents: solidDocs(4) }} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(4));
  if (template) await waitFor(() => expect(document.querySelector('[data-project-method-brand-marks="found"]')).not.toBeNull());
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
}

it('preselects Remove it when a recurring logo was detected on a new Look', async () => {
  await continueToLookSettings(true);
  const group = within(await screen.findByRole('group', { name: COPY.logoSectionTitle }));
  expect(group.getByRole('radio', { name: COPY.logoRemove }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
  expect(mocks.tryOnSamples.mock.calls[0]![1].definition.artifact.logos).toEqual({ policy: 'remove' });
});

it('keeps the logo when the person chose Keep it and then changed the margin', async () => {
  await continueToLookSettings(true);
  const group = within(await screen.findByRole('group', { name: COPY.logoSectionTitle }));
  fireEvent.click(group.getByRole('radio', { name: COPY.logoKeep }));
  const marginThumb = screen.getByRole('slider', { name: new RegExp(COPY.margin) });
  const marginSteps = Math.round((12 - Number(marginThumb.getAttribute('aria-valuenow'))) / 0.5);
  for (let step = 0; step < Math.abs(marginSteps); step += 1) fireEvent.keyDown(marginThumb, { key: marginSteps > 0 ? 'ArrowRight' : 'ArrowLeft' });
  fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
  expect(mocks.tryOnSamples.mock.calls[0]![1].definition.artifact.logos).toEqual({ policy: 'keep' });
});

it('keeps the logo by default when no recurring logo was detected', async () => {
  await continueToLookSettings(false);
  fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
  expect(mocks.tryOnSamples.mock.calls[0]![1].definition.artifact.logos).toEqual({ policy: 'keep' });
});

it('lets Find a sample reach all 300 photos while recurring-logo learning is still pending', async () => {
  stubPickerChecks();
  mocks.learnBrandMarks.mockImplementation(() => new Promise(() => {}));
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents: solidDocs(300) }} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(300), { timeout: 4000 });
});

it('waits for the first logo pass before Try on Samples so Remove it is never silently Keep it', async () => {
  stubPickerChecks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  let resolveMarks!: (set: BrandMarkSet) => void;
  mocks.learnBrandMarks.mockImplementation(() => new Promise<BrandMarkSet>(resolve => { resolveMarks = resolve; }));
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={{ ...project, documents: solidDocs(4) }} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(4));
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.tryOnSamples }));
  const checkingBtn = await screen.findByRole('button', { name: COPY.checkingLogosBeforeTry }) as HTMLButtonElement;
  expect(checkingBtn.disabled).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(mocks.tryOnSamples).not.toHaveBeenCalled();
  await act(async () => resolveMarks({ photos: 4, distinctPhotos: 4, templates: [logoTemplate(4)] }));
  await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
  expect(mocks.tryOnSamples.mock.calls[0]![1].definition.artifact.logos).toEqual({ policy: 'remove' });
});

it('stops an in-flight sample trial without closing the dialog or mutating stored data', async () => {
  stubPickerChecks();
  let capturedSignal = null as AbortSignal | null;
  let capturedProgress = null as ((done: number, trial: ProjectSampleTrial) => void) | null;
  mocks.tryOnSamples.mockImplementation((_project, _version, _parameters, _refIds, _read, onProgress, signal) => {
    capturedProgress = onProgress;
    capturedSignal = signal ?? null;
    return new Promise(() => {});
  });
  const onClose = vi.fn();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={onClose} project={project} selectedIds={[]} /></TooltipProvider>);
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(4));
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.tryOnSamples }));
  const stopBtn = await screen.findByRole('button', { name: COPY.stopTrial });
  expect(screen.getByText(COPY.trying(0, 3))).toBeTruthy();
  const bar = screen.getByRole('progressbar', { name: COPY.trying(0, 3) });
  expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['0', '3']);
  expect((screen.getByRole('button', { name: COPY.back }) as HTMLButtonElement).disabled).toBe(true);

  const firstTrial = { refId: 'a', witness: { id: 'a' }, trial: { sample: { id: 'a' }, result: { status: 'checks-passed', receipt: { checks: [] }, candidate: {
    transform: { scale: 1, translateX: 0, translateY: 0 }, source: { width: 1, height: 1, rgba: new Uint8Array(4) },
    preview: { width: 1, height: 1, rgba: new Uint8Array(4) },
  } } } as never, reason: null } as unknown as ProjectSampleTrial;
  act(() => capturedProgress?.(1, firstTrial));
  expect(screen.getByText(COPY.trying(1, 3))).toBeTruthy();
  expect(bar.getAttribute('aria-valuenow')).toBe('1');

  fireEvent.click(stopBtn);
  expect(capturedSignal?.aborted).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
  expect(document.querySelector('[data-project-methods-view]')?.getAttribute('data-project-methods-view')).toBe('proof');
  expect(screen.queryByRole('button', { name: COPY.stopTrial })).toBeNull();
  expect(screen.getByText(COPY.trialStopped)).toBeTruthy();
  expect((screen.getByRole('button', { name: COPY.back }) as HTMLButtonElement).disabled).toBe(false);
  expect(document.activeElement?.getAttribute('data-project-method-step-heading')).not.toBeNull();

  // Late progress callback after Stop is ignored and nothing stored is written or deleted.
  const lateTrial = { refId: 'b', witness: { id: 'b' }, trial: { sample: { id: 'b' }, result: { status: 'checks-passed', receipt: { checks: [] }, candidate: {
    transform: { scale: 1, translateX: 0, translateY: 0 }, source: { width: 1, height: 1, rgba: new Uint8Array(4) },
    preview: { width: 1, height: 1, rgba: new Uint8Array(4) },
  } } } as never, reason: null } as unknown as ProjectSampleTrial;
  act(() => capturedProgress?.(2, lateTrial));
  expect(screen.queryByText(COPY.trying(2, 3))).toBeNull();
  expect(document.querySelectorAll('[data-project-method-sample]')).toHaveLength(1);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.deleteVersion).not.toHaveBeenCalled();
  expect(mocks.submit).not.toHaveBeenCalled();
});

it('hides Repeat a Saved Edit until the project has remembered edits', async () => {
  stubPickerChecks();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByRole('button', { name: COPY.newMethod });
  expect(screen.queryByRole('button', { name: ROLE_COPY.open })).toBeNull();
});

it('shows Repeat a Saved Edit when the project has a remembered edit', async () => {
  stubPickerChecks();
  mocks.remembered.mockReturnValue([{ roleProgram: { description: 'x' } }]);
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  expect(await screen.findByRole('button', { name: ROLE_COPY.open })).toBeTruthy();
});

it('shows Repeat a Saved Edit on first paint when a remembered edit is stored, so the step does not shift', async () => {
  stubPickerChecks();
  mocks.remembered.mockReturnValue([{ roleProgram: { description: 'x' } }]);
  const key = programMemoryStorageKeyForProject(project.id, project.createdAt);
  localStorage.setItem(key, '{}');
  try {
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
    expect(screen.getByRole('button', { name: ROLE_COPY.open })).toBeTruthy();
  } finally { localStorage.removeItem(key); }
});
