// @vitest-environment jsdom
// The Send card names the open project's saved Looks and close earlier edits exactly when Start would send them to the
// planner, and Start sends nothing the card has not named.
import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { GeneralImageMethodVersion, GeneralImageSelectedMethodEvidence } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageTaskController, type GeneralImageTaskInput, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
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
