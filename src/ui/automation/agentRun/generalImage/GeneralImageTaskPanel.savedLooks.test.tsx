// @vitest-environment jsdom
// The Send card names the open project's saved Looks and close earlier edits exactly when Start would send them to the
// planner, and Start sends nothing the card has not named.
import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { GeneralImageMethodVersion, GeneralImageSelectedMethodEvidence } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageTaskController, type GeneralImageTaskInput, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { LayerProgram, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_CANDIDATE_COPY as CANDIDATE_COPY } from './generalImageCandidateCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from './generalImageSendCardCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const store = vi.hoisted(() => ({ listProjectMethods: vi.fn(), saveProjectMethod: vi.fn(), deleteProjectMethod: vi.fn() }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => store);

const TOKEN = 'ab'.repeat(32);
const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000, modelReceipts: [], error: null };

const look: GeneralImageMethodVersion = { methodId: 'look-1', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null,
  definition: { schema: 'general-image-method-v1', name: 'Bright shelf', purpose: 'Brighten the shelf', appliesWhen: 'A shelf', excludes: 'Glass', guidance: 'Protect the product.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, provenance: { model: 'test', route: 'repair' } };
const evidence = (qualified: boolean) => [{ methodId: look.methodId, contentDigest: look.contentDigest, sourceDigest: 'c'.repeat(64), ...(qualified ? { qualification: {} } : {}) }] as unknown as readonly GeneralImageSelectedMethodEvidence[];

async function openCard(methods: readonly GeneralImageMethodVersion[], projectId: string | null = 'project-1', selectedEvidence: readonly GeneralImageSelectedMethodEvidence[] = []) {
  store.listProjectMethods.mockResolvedValue({ status: 'ready', methods, selectedEvidence, fence: { incarnation: 'i', epoch: 'e' } });
  const start = vi.fn(async (_input: GeneralImageTaskInput) => {});
  const controller = { getSnapshot: () => idle, subscribe: () => () => {}, start, stop: vi.fn(), dispose: vi.fn(), setPace: vi.fn() } as unknown as GeneralImageTaskController;
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Brighten the shelf" confirmFromAsk reviewBeforeSend projectId={projectId} projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller, status: worker }))}
    readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))}
    previewPhoto={() => 'data:image/png;base64,AAAA'} /></TooltipProvider>);
  await waitFor(() => expect(document.querySelector('[data-general-image-send-planner-recipient]')).not.toBeNull());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  const planner = document.querySelector('[data-general-image-send-planner-recipient]')!.textContent!;
  const send = screen.getByRole('button', { name: CARD.sendWithoutPhoto }) as HTMLButtonElement;
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(start).toHaveBeenCalled());
  return { planner, sent: start.mock.calls[0]![0].selectedMethods ?? [] };
}

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'C12') }));
  window.history.replaceState(null, '', `/#engine=${TOKEN}`);
  act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  generalImageSessionSetup.clear();
  window.history.replaceState(null, '', '/');
  act(() => useEditorStore.setState({ document: null }));
  store.listProjectMethods.mockReset();
});

it('names them when the open project has a tested Look that goes along', async () => {
  const { planner, sent } = await openCard([look], 'project-1', evidence(true));
  expect(sent.map(method => method.methodId)).toEqual([look.methodId]);
  expect(planner).toMatch(/names and descriptions of your saved Looks/u);
});

it('says nothing about a Look the engine keeps from the planner: an untested one', async () => {
  const { planner } = await openCard([look], 'project-1', evidence(false));
  expect(planner).not.toMatch(/Look/u);
});

it('says nothing about a device recipe, which Start leaves out unless it is picked by hand', async () => {
  const { planner, sent } = await openCard([await sampleTestVersion()]);
  expect(sent).toEqual([]);
  expect(planner).not.toMatch(/Look/u);
});

it.each([['a project with no Looks', 'project-1'], ['no open project', null]] as const)('says nothing about Looks for %s', async (_, projectId) => {
  const { planner, sent } = await openCard([], projectId);
  expect(store.listProjectMethods.mock.calls.length > 0).toBe(projectId !== null);
  expect(sent).toEqual([]);
  expect(planner).not.toMatch(/Look/u);
});

const ready = (methods: readonly GeneralImageMethodVersion[]) => ({ status: 'ready', methods, selectedEvidence: evidence(true), fence: { incarnation: 'i', epoch: 'e' } });
type Recall = NonNullable<Parameters<typeof GeneralImageTaskPanel>[0]['mayRecallKeptEdit']>;
async function open(props: Partial<Parameters<typeof GeneralImageTaskPanel>[0]> = {}) {
  let view = idle;
  const start = vi.fn(async (input: GeneralImageTaskInput) => { view = { ...idle, taskId: 'task-1', goal: input.goal, phase: 'planning' }; });
  const controller = { getSnapshot: () => view, subscribe: () => () => {}, start, stop: vi.fn(), dispose: vi.fn(), setPace: vi.fn() } as unknown as GeneralImageTaskController;
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Brighten the shelf" confirmFromAsk reviewBeforeSend projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller, status: worker }))}
    readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))}
    previewPhoto={() => 'data:image/png;base64,AAAA'} {...props} /></TooltipProvider>);
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
  return {
    start,
    planner: () => document.querySelector('[data-general-image-send-planner-recipient]')?.textContent ?? null,
    press: async (name: string) => { await waitFor(() => expect(button(name).disabled).toBe(false)); fireEvent.click(button(name)); },
    settle: () => act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); }),
  };
}
const LOOKS = /names and descriptions of your saved Looks/u;

describe('Start sends nothing the card has not named', () => {
  it.each([
    ['Send is pressed before the card has read them', () => { store.listProjectMethods.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue(ready([look])); }],
    ['the card could not read them', () => { store.listProjectMethods.mockRejectedValueOnce(new Error('busy')).mockResolvedValue(ready([look])); }],
    ['one was saved after the card opened', () => { store.listProjectMethods.mockResolvedValueOnce(ready([])).mockResolvedValue(ready([look])); }],
  ])('saved Looks: %s', async (_, arrange) => {
    arrange();
    const card = await open();
    await waitFor(() => expect(card.planner()).not.toBeNull());
    await card.settle();
    expect(card.planner()).not.toMatch(LOOKS);
    await card.press(CARD.sendWithoutPhoto);
    await card.settle();
    expect(card.start).not.toHaveBeenCalled();
    expect(card.planner()).toMatch(LOOKS);
    expect(screen.getByText(CARD.notSentYet(['looks']))).toBeTruthy();
    // The card now names them, so the next press is a yes to them.
    await card.press(CARD.sendWithoutPhoto);
    await waitFor(() => expect(card.start).toHaveBeenCalledOnce());
    expect(card.start.mock.calls[0]![0].selectedMethods?.map(method => method.methodId)).toEqual([look.methodId]);
  });

  it('earlier edits: named with the button they go with, with a project open or not', async () => {
    store.listProjectMethods.mockResolvedValue(ready([]));
    for (const projectId of ['project-1', null]) {
      const recall = vi.fn<Recall>(({ goal, replayHere }) => goal === 'Brighten the shelf' && (replayHere || projectId === null));
      const card = await open({ projectId, mayRecallKeptEdit: recall });
      await waitFor(() => expect(card.planner()).not.toBeNull());
      await card.settle();
      expect(recall.mock.calls.every(([asked]) => asked.projectId === projectId)).toBe(true);
      // Checked recipes repeat only without previews and with a project open, as in the engine.
      expect(card.planner()!.includes('steps from earlier edits')).toBe(projectId === null);
      fireEvent.focus(screen.getByRole('button', { name: CARD.sendWithoutPhoto }));
      expect(card.planner()).toMatch(/steps from earlier edits/u);
      await card.press(CARD.sendWithoutPhoto);
      await waitFor(() => expect(card.start).toHaveBeenCalledOnce());
      expect(card.start.mock.calls[0]![0].skipProgramMemory).toBeUndefined();
      cleanup();
      act(() => { generalImageSessionSetup.clear(); window.history.replaceState(null, '', `/#engine=${TOKEN}`); generalImageSessionSetup.consumeOfferFromLocation(); });
    }
  });

  it('earlier edits: one kept after the card opened stops the first press; none close tells the engine to use none', async () => {
    store.listProjectMethods.mockResolvedValue(ready([]));
    let close = false;
    const card = await open({ mayRecallKeptEdit: () => close });
    await waitFor(() => expect(card.planner()).not.toBeNull());
    await card.settle();
    expect(card.planner()).not.toMatch(/earlier edits/u);
    close = true;
    await card.press(CARD.sendWithPhoto);
    await card.settle();
    expect(card.start).not.toHaveBeenCalled();
    expect(card.planner()).toMatch(/steps from earlier edits/u);
    close = false;
    await card.press(CARD.sendWithPhoto);
    await waitFor(() => expect(card.start).toHaveBeenCalledOnce());
    expect(card.start.mock.calls[0]![0].skipProgramMemory).toBe(true);
  });

  it('a repeated setup that starts without a card opens the card when saved Looks would go along', async () => {
    generalImageSessionSetup.set({ pairingAddress: `http://127.0.0.1:47831#${TOKEN}`, sharePreviews: false, maxModelCostMicros: 1_500_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    store.listProjectMethods.mockResolvedValue(ready([look]));
    const card = await open({ express: true, confirmFromAsk: false, reviewBeforeSend: false });
    await waitFor(() => expect(card.planner()).toMatch(LOOKS));
    expect(card.start).not.toHaveBeenCalled();
    await card.press(CARD.sendWithoutPhoto);
    await waitFor(() => expect(card.start).toHaveBeenCalledOnce());
  });
});

function visibleTextOutsideClosedDetails(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('details:not([open]), .sr-only').forEach(el => el.remove());
  return clone.textContent ?? '';
}

function visibleStopStatus(root: HTMLElement): HTMLElement | null {
  const el = root.querySelector<HTMLElement>('[data-general-image-send-stopped="true"]');
  if (!el || el.closest('details:not([open])')) return null;
  return el;
}

const passedCandidate: GeneralImageCandidate = {
  id: 'cand-1',
  pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' },
  summary: 'Brightened the shelf.',
  measurement: { changedPixels: 1, totalPixels: 1, maxOutsideMaskDelta: 0, meanAbsoluteDelta: 10, opaquePixels: 1 },
  hardChecks: 'passed',
  review: 'accepted',
  reviewSummary: 'Looks clean.',
  reviewRevision: 0,
  requirementIds: [],
  metRequirementIds: [],
};

const sampleLayerProgram: LayerProgram = {
  programId: 'prog-1', sourceSha256: 'd'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Brighten the shelf', layerId: 'l1' }],
  queries: [], pre: [], reframe: null, post: [], attempts: [],
};

const sampleVerdict: Verdict = {
  state: 'look',
  doubts: [{ layerId: 'l1', primitive: 'seam', about: 'where', box: null, from: 'review', gating: false, note: 'Edge halo' }],
  summary: 'Check the edge.',
};

type PostStartCase = Readonly<{ label: string; addLook: boolean; addEdit: boolean }>;
const POST_START_CASES: readonly PostStartCase[] = [
  { label: 'nothing new', addLook: false, addEdit: false },
  { label: 'a new Look', addLook: true, addEdit: false },
  { label: 'a new earlier edit', addLook: false, addEdit: true },
  { label: 'both a new Look and a new earlier edit', addLook: true, addEdit: true },
];

async function startTaskForPostStartControl(options: Readonly<{
  initialLook?: boolean;
  initialEdit?: boolean;
  workerStatus?: GeneralImageWorkerStatus;
  onStartView: (input: GeneralImageTaskInput, call: number) => GeneralImageTaskView;
}>) {
  let hasLook = options.initialLook ?? false;
  let hasEdit = options.initialEdit ?? false;
  store.listProjectMethods.mockImplementation(async () => ready(hasLook ? [look] : []));
  let view = idle;
  const listeners = new Set<() => void>();
  const emit = (next: GeneralImageTaskView) => { view = next; listeners.forEach(fn => fn()); };
  const start = vi.fn(async (input: GeneralImageTaskInput) => { emit(options.onStartView(input, start.mock.calls.length)); });
  const steer = vi.fn(() => 'started' as const);
  const correct = vi.fn(async () => undefined);
  const continueAssignment = vi.fn(async () => undefined);
  const repairLayerProgramDoubt = vi.fn(async () => undefined);
  const retryFailedOption = vi.fn(async () => undefined);
  const answer = vi.fn(async () => undefined);
  const resume = vi.fn(async () => undefined);
  const controller = {
    getSnapshot: () => view,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
    start, steer, correct, continueAssignment, repairLayerProgramDoubt, retryFailedOption, answer, resume,
    withdrawDirection: vi.fn(), hold: vi.fn(() => true), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'invalid' as const })),
    proceed: vi.fn(async () => undefined), stop: vi.fn(), dispose: vi.fn(), setPace: vi.fn(),
  } as unknown as GeneralImageTaskController;

  const { container } = render(<TooltipProvider><GeneralImageTaskPanel
    initialGoal="Brighten the shelf" confirmFromAsk reviewBeforeSend
    projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]}
    mayRecallKeptEdit={() => hasEdit}
    onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller, status: options.workerStatus ?? worker }))}
    readAsset={vi.fn(async () => source)}
    captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))}
    previewPhoto={() => 'data:image/png;base64,AAAA'}
  /></TooltipProvider>);

  await waitFor(() => expect(document.querySelector('[data-general-image-send-planner-recipient]')).not.toBeNull());
  if (hasLook) await waitFor(() => expect(document.querySelector('[data-general-image-send-planner-recipient]')?.textContent).toMatch(LOOKS));
  else await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  const sendBtn = screen.getByRole('button', { name: CARD.sendWithoutPhoto }) as HTMLButtonElement;
  await waitFor(() => expect(sendBtn.disabled).toBe(false));
  fireEvent.click(sendBtn);
  await waitFor(() => expect(start).toHaveBeenCalledTimes(1));

  return {
    container, start, steer, correct, continueAssignment, repairLayerProgramDoubt, retryFailedOption, answer, resume, emit,
    setLook: (next: boolean) => { hasLook = next; },
    setEdit: (next: boolean) => { hasEdit = next; },
    settle: () => act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); }),
  };
}

describe('post-start controls share one disclosure rule', () => {
  const retryRestartControls = [
    {
      name: 'Try Again (failed task)',
      buttonName: 'Try Again',
      initialLook: true,
      initialEdit: true,
      viewFor: (input: GeneralImageTaskInput, call: number): GeneralImageTaskView => ({
        ...idle, taskId: `task-${call}`, assignmentId: 'a1', goal: input.goal, source,
        phase: 'failed', terminalReason: 'provider-unavailable', summary: 'Temporary provider error.',
      }),
    },
    {
      name: 'Try Again (expired EngineFailureCard)',
      buttonName: 'Try Again',
      initialLook: true,
      initialEdit: true,
      viewFor: (input: GeneralImageTaskInput, call: number): GeneralImageTaskView => ({
        ...idle, taskId: `task-${call}`, assignmentId: 'a1', goal: input.goal, source,
        phase: 'expired', canContinue: false, summary: 'Time expired.',
      }),
    },
    {
      name: 'Send Again (usage-limit EngineFailureCard)',
      buttonName: 'Send Again',
      initialLook: true,
      initialEdit: true,
      viewFor: (input: GeneralImageTaskInput, call: number): GeneralImageTaskView => ({
        ...idle, taskId: `task-${call}`, assignmentId: 'a1', goal: input.goal, source,
        phase: 'failed', terminalReason: 'provider-unavailable',
        engineProblem: { kind: 'usage-limit', until: Date.now() - 60_000, checkedAt: Date.now() },
      }),
    },
    {
      name: 'Start Again (terminal summary with candidate)',
      buttonName: COPY.startAgain,
      initialLook: true,
      initialEdit: true,
      viewFor: (input: GeneralImageTaskInput, call: number): GeneralImageTaskView => ({
        ...idle, taskId: `task-${call}`, assignmentId: 'a1', goal: input.goal, source,
        phase: 'failed', terminalReason: 'provider-unavailable',
        candidates: [passedCandidate], selectedCandidateId: passedCandidate.id,
      }),
    },
    {
      name: 'Let it see the photo and try again',
      buttonName: CARD.letItSee,
      initialLook: true,
      initialEdit: false,
      viewFor: (input: GeneralImageTaskInput, call: number): GeneralImageTaskView => ({
        ...idle, taskId: `task-${call}`, assignmentId: 'a1', goal: input.goal, source,
        phase: 'needs-input',
        question: { text: 'Which shelf should I brighten?', options: [], allowCustom: true },
      }),
    },
  ] as const;

  for (const control of retryRestartControls) {
    describe(control.name, () => {
      it.each(POST_START_CASES)('$label', async ({ addLook, addEdit }) => {
        const expectedExtra = [...(addLook ? ['looks' as const] : []), ...(addEdit ? ['earlier-edits' as const] : [])];
        const run = await startTaskForPostStartControl({
          initialLook: !addLook && !addEdit && control.initialLook,
          initialEdit: !addLook && !addEdit && control.initialEdit,
          onStartView: control.viewFor,
        });

        if (addLook) run.setLook(true);
        if (addEdit) run.setEdit(true);

        const button = await screen.findByRole('button', { name: control.buttonName });
        fireEvent.click(button);

        if (expectedExtra.length === 0) {
          await waitFor(() => expect(run.start).toHaveBeenCalledTimes(2));
          if (control.initialLook) expect(run.start.mock.calls[1]![0].selectedMethods?.map(m => m.methodId)).toEqual([look.methodId]);
          if (control.name === 'Let it see the photo and try again') expect(run.start.mock.calls[1]![0].sharePreviews).toBe(true);
          expect(visibleStopStatus(run.container)).toBeNull();
          return;
        }

        const expectedNotice = CARD.notSentYet(expectedExtra);
        await waitFor(() => expect(visibleTextOutsideClosedDetails(run.container)).toContain(expectedNotice));
        expect(run.start).toHaveBeenCalledTimes(1);

        const details = run.container.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]');
        expect(details?.open).toBe(false);
        const status = visibleStopStatus(run.container);
        expect(status).not.toBeNull();
        expect(status!.getAttribute('role')).toBe('status');
        expect(status!.textContent).toBe(expectedNotice);
        // The pressed control stays mounted and ready for the second press.
        const stillThere = screen.getByRole('button', { name: control.buttonName });
        expect(stillThere).toBeTruthy();

        fireEvent.click(stillThere);
        await waitFor(() => expect(run.start).toHaveBeenCalledTimes(2));
        if (addLook) expect(run.start.mock.calls[1]![0].selectedMethods?.map(m => m.methodId)).toEqual([look.methodId]);
        else expect(run.start.mock.calls[1]![0].selectedMethods).toBeUndefined();
        if (addEdit) expect(run.start.mock.calls[1]![0].skipProgramMemory).toBeUndefined();
        else expect(run.start.mock.calls[1]![0].skipProgramMemory).toBe(true);
        if (control.name === 'Let it see the photo and try again') expect(run.start.mock.calls[1]![0].sharePreviews).toBe(true);
      });
    });
  }

  it('keeps one record of named data per task and stops again if another kind arrives before the second press', async () => {
    const run = await startTaskForPostStartControl({
      onStartView: (input, call) => ({
        ...idle, taskId: `task-${call}`, assignmentId: 'a1', goal: input.goal, source,
        phase: 'failed', terminalReason: 'provider-unavailable', summary: 'Temporary provider error.',
      }),
    });

    run.setLook(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(visibleTextOutsideClosedDetails(run.container)).toContain(CARD.notSentYet(['looks'])));
    expect(run.start).toHaveBeenCalledTimes(1);

    // A new earlier edit arrives before the second press: Looks were shown, earlier edits were not.
    run.setEdit(true);
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(visibleTextOutsideClosedDetails(run.container)).toContain(CARD.notSentYet(['earlier-edits'])));
    expect(run.start).toHaveBeenCalledTimes(1);

    // Now both have been shown in plain view, so the third press sends both.
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(run.start).toHaveBeenCalledTimes(2));
    expect(run.start.mock.calls[1]![0].selectedMethods?.map(m => m.methodId)).toEqual([look.methodId]);
    expect(run.start.mock.calls[1]![0].skipProgramMemory).toBeUndefined();
  });

  describe('controls that reuse the started task input never re-read Looks or recall new earlier edits', () => {
    const imageWorker: GeneralImageWorkerStatus = {
      ...worker,
      imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-v4' },
    };
    const reuseControls = [
      {
        name: 'Correction (action bar Send)',
        viewFor: (input: GeneralImageTaskInput): GeneralImageTaskView => ({
          ...idle, taskId: 'task-1', assignmentId: 'a1', goal: input.goal, source,
          phase: 'ready', candidates: [passedCandidate], selectedCandidateId: passedCandidate.id,
        }),
        trigger: async () => {
          const box = screen.getByRole('textbox');
          fireEvent.change(box, { target: { value: 'A little warmer' } });
          fireEvent.click(screen.getByRole('button', { name: COPY.sendDirection }));
        },
        assertSent: (run: Awaited<ReturnType<typeof startTaskForPostStartControl>>) => expect(run.steer).toHaveBeenCalledWith('A little warmer'),
      },
      {
        name: 'Correction / Second try (Fix something -> Try again)',
        viewFor: (input: GeneralImageTaskInput): GeneralImageTaskView => ({
          ...idle, taskId: 'task-1', assignmentId: 'a1', goal: input.goal, source,
          phase: 'ready', candidates: [passedCandidate], selectedCandidateId: passedCandidate.id,
        }),
        trigger: async () => {
          fireEvent.click(await screen.findByRole('button', { name: RESULT_COPY.fixSomething }));
          fireEvent.click(await screen.findByRole('button', { name: 'Try Again' }));
        },
        assertSent: (run: Awaited<ReturnType<typeof startTaskForPostStartControl>>) => expect(run.steer).toHaveBeenCalledTimes(1),
      },
      {
        name: 'Correction (feasibility override)',
        workerStatus: imageWorker,
        viewFor: (input: GeneralImageTaskInput): GeneralImageTaskView => ({
          ...idle, taskId: 'task-1', assignmentId: 'a1', goal: input.goal, source,
          phase: 'ready', candidates: [passedCandidate], selectedCandidateId: passedCandidate.id,
          notice: { kind: 'needs-clean-source', text: 'Needs a clean source.', imageBoundMicros: 150_000 },
        }),
        trigger: async () => { fireEvent.click(await screen.findByRole('button', { name: GENERAL_IMAGE_FEASIBILITY_COPY.override })); },
        assertSent: (run: Awaited<ReturnType<typeof startTaskForPostStartControl>>) => expect(run.correct).toHaveBeenCalledWith(GENERAL_IMAGE_FEASIBILITY_COPY.override),
      },
      {
        name: 'Continue (stopped task)',
        viewFor: (input: GeneralImageTaskInput): GeneralImageTaskView => ({
          ...idle, taskId: 'task-1', assignmentId: 'a1', goal: input.goal, source,
          phase: 'stopped', terminalReason: 'stopped', canContinue: true,
        }),
        trigger: async () => { fireEvent.click(await screen.findByRole('button', { name: COPY.continueAssignment })); },
        assertSent: (run: Awaited<ReturnType<typeof startTaskForPostStartControl>>) => expect(run.continueAssignment).toHaveBeenCalledTimes(1),
      },
      {
        name: 'Repair (flagged doubt)',
        viewFor: (input: GeneralImageTaskInput): GeneralImageTaskView => ({
          ...idle, taskId: 'task-1', assignmentId: 'a1', goal: input.goal, source,
          phase: 'ready', candidates: [passedCandidate], selectedCandidateId: passedCandidate.id,
          layerProgram: sampleLayerProgram, layerProgramVerdict: sampleVerdict,
        }),
        trigger: async (container: HTMLElement) => {
          const btn = await waitFor(() => {
            const el = container.querySelector<HTMLButtonElement>('[data-general-image-doubt-repair-button="true"]');
            expect(el).not.toBeNull();
            return el!;
          });
          fireEvent.click(btn);
        },
        assertSent: (run: Awaited<ReturnType<typeof startTaskForPostStartControl>>) => expect(run.repairLayerProgramDoubt).toHaveBeenCalledTimes(1),
      },
      {
        name: 'Second try (retry failed option)',
        workerStatus: imageWorker,
        viewFor: (input: GeneralImageTaskInput): GeneralImageTaskView => ({
          ...idle, taskId: 'task-1', assignmentId: 'a1', goal: input.goal, source,
          phase: 'ready', candidates: [passedCandidate], selectedCandidateId: passedCandidate.id,
          humanCandidates: true,
          humanCandidateBatch: { requested: 2, ready: 1, sent: 1, failures: [{ option: 2, kind: 'transient', dispatch: 'notSent' }] },
        }),
        trigger: async () => { fireEvent.click(await screen.findByRole('button', { name: CANDIDATE_COPY.retryOption(2) })); },
        assertSent: (run: Awaited<ReturnType<typeof startTaskForPostStartControl>>) => expect(run.retryFailedOption).toHaveBeenCalledWith(2),
      },
      {
        name: 'Answer (question option)',
        viewFor: (input: GeneralImageTaskInput): GeneralImageTaskView => ({
          ...idle, taskId: 'task-1', assignmentId: 'a1', goal: input.goal, source,
          phase: 'needs-input',
          question: { text: 'Which shelf should I brighten?', options: ['Top shelf'], allowCustom: false },
        }),
        trigger: async () => { fireEvent.click(await screen.findByRole('button', { name: 'Top shelf' })); },
        assertSent: (run: Awaited<ReturnType<typeof startTaskForPostStartControl>>) => expect(run.answer).toHaveBeenCalledWith('Top shelf'),
      },
      {
        name: 'Resume (held task)',
        viewFor: (input: GeneralImageTaskInput): GeneralImageTaskView => ({
          ...idle, taskId: 'task-1', assignmentId: 'a1', goal: input.goal, source,
          phase: 'held',
        }),
        trigger: async () => { fireEvent.click(await screen.findByRole('button', { name: COPY.resume })); },
        assertSent: (run: Awaited<ReturnType<typeof startTaskForPostStartControl>>) => expect(run.resume).toHaveBeenCalledTimes(1),
      },
    ] as const;

    for (const control of reuseControls) {
      describe(control.name, () => {
        it.each(POST_START_CASES)('$label', async ({ addLook, addEdit }) => {
          const run = await startTaskForPostStartControl({
            workerStatus: 'workerStatus' in control ? control.workerStatus : worker,
            onStartView: control.viewFor,
          });
          // Start froze no Looks and skipProgramMemory: true, so the controller cannot send new ones.
          expect(run.start.mock.calls[0]![0].selectedMethods).toBeUndefined();
          expect(run.start.mock.calls[0]![0].skipProgramMemory).toBe(true);
          const lookReadsBefore = store.listProjectMethods.mock.calls.length;

          if (addLook) run.setLook(true);
          if (addEdit) run.setEdit(true);

          await control.trigger(run.container);
          await waitFor(() => control.assertSent(run));
          expect(run.start).toHaveBeenCalledTimes(1);
          expect(store.listProjectMethods.mock.calls.length).toBe(lookReadsBefore);
          expect(visibleStopStatus(run.container)).toBeNull();
        });
      });
    }
  });
});
