// @vitest-environment jsdom
import { StrictMode, type ReactElement } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageAssetRole, type GeneralImageTaskController, type GeneralImageTaskInput, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_OPERATIONS, type GeneralImageOperationScene } from '@/lib/automation/generalImage/operationRegistry';
import { isPersonSuppliedGeneralImageReference } from '@/lib/automation/generalImage/layerProgramContract';
import { turnMaySendGraphicPrint } from '@/lib/automation/generalImage/paidTurnCalls';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { handoffAskReferenceOnSubmit, peekAskReference, resetAskReferenceAttachmentState, stageAskReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { claimAskTurnInputs, resetAskTurnInputsForTests, useAskTurnInputsLine } from '@/ui/automation/agentRun/creative/partner/askTurnInputs';
import { GeneralImageTaskPanel, type GeneralImageTaskPanelProps } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY } from './generalImageSetupCopy';
import { generalImageProjectReferences } from './generalImageProjectReferences';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const badge: GeneralImageAsset = { id: 'reference-northwind', name: 'northwind-badge.png', role: 'reference', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 250_000, executionRevision: 'gemini-image-v1' } };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000, modelReceipts: [], error: null };
const TOKEN = 'ab'.repeat(32);
const unpaidSetup = { pairingAddress: 'remembered', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted' as const, allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };

function liveController() {
  let view = idle;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());
  /** The first model call came back; `referenceAssetIds` are the reference previews it sent. */
  const receive = (referenceAssetIds: readonly string[]) => {
    view = { ...view, modelReceipts: [{ taskId: view.taskId!, intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine', model: 'routine-model', reservedMicros: 1, usage: null,
      ...(referenceAssetIds.length > 0 ? { referenceAssetIds } : {}) }] };
    notify();
  };
  const controller: GeneralImageTaskController & { receive: typeof receive } = { receive, getSnapshot: () => view, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    start: vi.fn(async (input: GeneralImageTaskInput) => { view = { ...view, taskId: 'task-1', assignmentId: 'a-1', phase: 'planning', goal: input.goal, source: input.assets[0] ?? null }; notify(); }),
    answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(),
    selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), proceed: vi.fn(async () => {}), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() };
  return controller;
}

function setup(goal: string, props: Partial<GeneralImageTaskPanelProps> = {}, strict = false) {
  const controller = liveController();
  const pairWorker = vi.fn(async () => ({ controller, status: worker }));
  const readAsset = vi.fn(async (_file: File, role: GeneralImageAssetRole) => role === 'reference' ? badge : source);
  const captureCurrentPhoto = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }));
  const element = (extra: Partial<GeneralImageTaskPanelProps> = {}): ReactElement => {
    const panel = <TooltipProvider><GeneralImageTaskPanel initialGoal={goal} onClose={vi.fn()} pairWorker={pairWorker} readAsset={readAsset} captureCurrentPhoto={captureCurrentPhoto}
      previewPhoto={() => 'data:image/png;base64,AAAA'} {...props} {...extra} /></TooltipProvider>;
    return strict ? <StrictMode>{panel}</StrictMode> : panel;
  };
  const view = render(element());
  return { controller, pairWorker, readAsset, captureCurrentPhoto, view, element };
}

/** What the composer does on a send with the badge attached. */
function sendWithBadge(documentId: string, words: string) {
  stageAskReference(documentId, { file: new File(['x'], 'northwind-badge.png', { type: 'image/png' }), name: 'northwind-badge.png', width: 256, height: 128 });
  handoffAskReferenceOnSubmit(documentId, words);
}

const referenceItems = () => [...document.querySelectorAll<HTMLElement>('[data-general-image-send-reference-item]')];
const referenceToggle = () => document.querySelector<HTMLInputElement>('[data-general-image-send-reference-toggle]');

let documentId = '';
beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  const photo = createBlankDocument(8, 8, 'C12');
  documentId = photo.id;
  act(() => useEditorStore.setState({ document: photo }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  generalImageSessionSetup.clear();
  generalImageProjectReferences.clear('project-1');
  window.history.replaceState(null, '', '/');
  act(() => useEditorStore.setState({ document: null }));
  resetAskReferenceAttachmentState();
  resetAskTurnInputsForTests();
  localStorage.clear();
  usePaidImageGenerationPreference.setState({ choice: null });
});

describe('a reference image attached in Ask', () => {
  it('becomes exactly one unticked reference on the Send card, once, and is never remembered for the project', async () => {
    window.history.replaceState(null, '', `/#engine=${TOKEN}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    sendWithBadge(documentId, 'Place our logo');
    const { readAsset, view, element } = setup('Place our logo', { confirmFromAsk: true, reviewBeforeSend: true, projectId: 'project-1' }, true);
    const card = await screen.findByRole('region', { name: CARD.region });
    await waitFor(() => expect(referenceItems()).toHaveLength(1));
    expect(within(card).getByText('northwind-badge.png')).toBeTruthy();
    expect(readAsset).toHaveBeenCalledTimes(1);
    expect(readAsset).toHaveBeenCalledWith(expect.any(File), 'reference');
    // The image service itself is on for this card, but sending the reference to it stays the person's own tick.
    await waitFor(() => expect(referenceToggle()).not.toBeNull());
    expect(referenceToggle()!.checked).toBe(false);
    view.rerender(element());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(readAsset).toHaveBeenCalledTimes(1);
    expect(referenceItems()).toHaveLength(1);
    expect(peekAskReference(documentId, 'Place our logo')).toBeNull();
    expect(generalImageProjectReferences.get('project-1')).toEqual([]);
  });

  it.each([
    ['ticked, before the engine answers', { tick: true }, null],
    ['ticked and in the first model call', { tick: true, receipt: [badge.id] }, 'Image: northwind-badge.png'],
    ['left unticked', { receipt: [] }, null],
    ['only the words sent', { tick: true, wordsOnly: true, receipt: [] }, null],
    ['removed on the card', { remove: true, receipt: [] }, 'Image: northwind-badge.png · not sent'],
    ['never sent from the card', { stayOnCard: true }, null],
  ] as const)('the thread\'s line says only what left: %s', async (_case, choice: { tick?: boolean; remove?: boolean; wordsOnly?: boolean; stayOnCard?: boolean; receipt?: readonly string[] }, said) => {
    window.history.replaceState(null, '', `/#engine=${TOKEN}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    sendWithBadge(documentId, 'Place our logo');
    const turn = claimAskTurnInputs(documentId, 'Place our logo', false);
    const { result } = renderHook(() => useAskTurnInputsLine(turn));
    const { controller } = setup('Place our logo', { confirmFromAsk: true, reviewBeforeSend: true });
    const card = await screen.findByRole('region', { name: CARD.region });
    await waitFor(() => expect(referenceItems()).toHaveLength(1));
    expect(result.current).toBeNull();
    if (choice.stayOnCard) return;
    if (choice.tick) { await waitFor(() => expect(referenceToggle()).not.toBeNull()); fireEvent.click(referenceToggle()!); }
    if (choice.remove) fireEvent.click(within(card).getByRole('button', { name: CARD.removeReference('northwind-badge.png') }));
    const send = within(card).getByRole('button', { name: choice.wordsOnly ? CARD.sendWithoutPhoto : CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
    const input = vi.mocked(controller.start).mock.calls[0]![0];
    expect(input.assets.some(asset => asset.id === badge.id)).toBe(!choice.remove);
    expect(input.approvedImageReferences?.length ?? 0).toBe(choice.tick ? 1 : 0);
    if (choice.receipt) act(() => controller.receive(choice.receipt!));
    await waitFor(() => expect(result.current).toBe(said));
  });

  it('shows the graphic print\'s second try on the Send card only while the attachment is ticked for sending, and sends what it showed', async () => {
    window.history.replaceState(null, '', `/#engine=${TOKEN}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    sendWithBadge(documentId, 'Place our logo');
    const { controller } = setup('Place our logo', { confirmFromAsk: true, reviewBeforeSend: true, projectId: 'project-1' });
    const card = await screen.findByRole('region', { name: CARD.region });
    await waitFor(() => expect(referenceToggle()).not.toBeNull());
    const paidLine = () => card.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent ?? null;
    // Attached, not ticked: the graphic is placed on the device only, so the line is a one-call line.
    const oneCall = paidLine();
    expect(oneCall).toMatch(/^(?:About \S+ · n|N)ever more than \$\d/u);
    expect(oneCall).not.toMatch(/tr(?:y|ies)/u);
    fireEvent.click(referenceToggle()!);
    await waitFor(() => expect(paidLine()).toMatch(/[Uu]p to 2 tries · /u));
    fireEvent.click(referenceToggle()!);
    await waitFor(() => expect(paidLine()).toBe(oneCall));
    fireEvent.click(referenceToggle()!);
    await waitFor(() => expect(paidLine()).toMatch(/[Uu]p to 2 tries · /u));
    const send = within(card).getByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
    const input = vi.mocked(controller.start).mock.calls[0]![0];
    // The turn that was shown with two tries is the turn that declares them.
    expect(turnMaySendGraphicPrint(input)).toBe(true);
  });

  it('stops a remembered setup at the Send card and starts nothing before Send', async () => {
    generalImageSessionSetup.set(unpaidSetup);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    sendWithBadge(documentId, 'Place our logo');
    const { controller, captureCurrentPhoto } = setup('Place our logo', { express: true });
    const card = await screen.findByRole('region', { name: CARD.region });
    expect(document.querySelector('[data-general-image-express="true"]')).toBeNull();
    await waitFor(() => expect(referenceItems()).toHaveLength(1));
    expect(within(card).getByText('northwind-badge.png')).toBeTruthy();
    expect(referenceToggle()?.checked ?? false).toBe(false);
    const send = within(card).getByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    expect(controller.start).not.toHaveBeenCalled();
    expect(captureCurrentPhoto).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(send);
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
    const input = vi.mocked(controller.start).mock.calls[0]![0];
    expect(input.assets.map(asset => asset.id)).toEqual(['source', 'reference-northwind']);
    expect(input.approvedImageReferences).toBeUndefined();
  });

  it('leaves the next request without it: no reference, no logo reference, and mark removal still offered', async () => {
    generalImageSessionSetup.set(unpaidSetup);
    sendWithBadge(documentId, 'Place our logo');
    const first = setup('Place our logo', { express: true });
    const send = await screen.findByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(first.controller.start).toHaveBeenCalledTimes(1));
    cleanup();
    // The first Send remembers the image-service choice as unset; an explicit "off" keeps the next request on its own path.
    generalImageSessionSetup.set(unpaidSetup);

    handoffAskReferenceOnSubmit(documentId, 'Remove the corner badge');
    const second = setup('Remove the corner badge', { express: true });
    // Without an attachment the remembered setup starts on its own, exactly as before.
    await waitFor(() => expect(second.controller.start).toHaveBeenCalledTimes(1));
    expect(second.readAsset).not.toHaveBeenCalled();
    const assets = vi.mocked(second.controller.start).mock.calls[0]![0].assets;
    expect(assets.filter(asset => asset.role === 'reference')).toEqual([]);
    const logoReference = assets.some(isPersonSuppliedGeneralImageReference);
    expect(logoReference).toBe(false);
    const scene: GeneralImageOperationScene = { native: { width: 8, height: 8 }, working: { width: 8, height: 8 }, backdrop: 'uncertain', subject: null, tilt: null, corners: [], logoReference, upscale: false, markRemoval: true };
    expect(GENERAL_IMAGE_OPERATIONS['remove-mark'].available(scene)).toBe(true);
    expect(GENERAL_IMAGE_OPERATIONS['remove-mark'].available({ ...scene, logoReference: true })).toBe(false);
  });

  it('turns a follow-up to a kept task into a fresh request when it carries an attachment, leaving the image for that request', async () => {
    const onContinueDeclined = vi.fn();
    const { view, element } = setup('Make the tote forest green', { onContinueDeclined });
    view.rerender(element({ continueGoal: { id: 1, goal: 'Make it warmer', send: false } }));
    expect(onContinueDeclined).not.toHaveBeenCalled();
    sendWithBadge(documentId, 'Now add our logo');
    view.rerender(element({ continueGoal: { id: 2, goal: 'Now add our logo', send: false } }));
    expect(onContinueDeclined).toHaveBeenCalledExactlyOnceWith('Now add our logo');
    expect(peekAskReference(documentId, 'Now add our logo')?.name).toBe('northwind-badge.png');
  });

  it.each([
    ['the same words', 'Place our logo', 'Image: northwind-badge.png'],
    ['edited words, which are not that turn\'s', 'Place our logo smaller', null],
  ])('a card closed unsent comes back with its image unticked and nothing sent: %s', async (_case, words, said) => {
    window.history.replaceState(null, '', `/#engine=${TOKEN}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    sendWithBadge(documentId, 'Place our logo');
    const turn = claimAskTurnInputs(documentId, 'Place our logo', false);
    const onClose = vi.fn<GeneralImageTaskPanelProps['onClose']>();
    const first = setup('Place our logo', { confirmFromAsk: true, reviewBeforeSend: true, onClose });
    await waitFor(() => expect(referenceToggle()).not.toBeNull());
    fireEvent.click(referenceToggle()!);
    expect(referenceToggle()!.checked).toBe(true);
    if (words !== 'Place our logo') {
      fireEvent.click(screen.getByRole('button', { name: CARD.moreOptions }));
      fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SETUP_COPY.changeRequest }));
      fireEvent.change(screen.getByDisplayValue('Place our logo'), { target: { value: words } });
    }
    fireEvent.click(screen.getByRole('button', { name: COPY.backToAsk }));
    const held = onClose.mock.calls[0]![0]!;
    expect(held).toEqual({ goal: words, askedGoal: 'Place our logo', references: [badge], askImage: badge });
    expect(first.controller.start).not.toHaveBeenCalled();
    cleanup();

    const { result } = renderHook(() => useAskTurnInputsLine(turn));
    const again = setup(held.goal, { confirmFromAsk: true, reviewBeforeSend: true, restored: held });
    const card = await screen.findByRole('region', { name: CARD.region });
    expect(card.textContent).toContain(words);
    expect(referenceItems()).toHaveLength(1);
    await waitFor(() => expect(referenceToggle()).not.toBeNull());
    expect(referenceToggle()!.checked).toBe(false);
    expect(again.readAsset).not.toHaveBeenCalled();
    expect(again.captureCurrentPhoto).not.toHaveBeenCalled();
    expect(again.controller.start).not.toHaveBeenCalled();
    const send = within(card).getByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(again.controller.start).toHaveBeenCalledTimes(1));
    const input = vi.mocked(again.controller.start).mock.calls[0]![0];
    expect(input.goal).toBe(words);
    expect(input.assets.map(asset => asset.id)).toEqual([source.id, badge.id]);
    expect(input.approvedImageReferences).toBeUndefined();
    act(() => again.controller.receive([badge.id]));
    await waitFor(() => expect(result.current).toBe(said));
  });
});
