// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { GENERAL_IMAGE_CANDIDATE_COPY } from './generalImageCandidateCopy';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GeneralImageTaskPanel, type GeneralImageTaskPanelProps } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_STATUS_COPY, GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_FAILURE_HELP_COPY } from './generalImageFailureHelp';
import { ENGINE_FAILURE_COPY } from './engineProblemFixCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { getAskAreaRawState, resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageConnection } from './generalImageConnection';
import { ENGINE_DOOR_COPY } from './engineDoorCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { SCENE_STAGING_COPY } from '@/lib/automation/generalImage/sceneStagingRequest';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';

/** Matches a Send card recipient row by its label row, the model name shown beside it, and its sentence. */
const recipientRow = (row: 'planner' | 'image-service', name: string, sentence: string) => (_content: string, element: Element | null) =>
  element?.getAttribute('data-general-image-send-recipient-row') === row
  && element.querySelector('[data-general-image-send-recipient-name]')?.textContent === name
  && (element.textContent ?? '').endsWith(sentence);

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000, modelReceipts: [], error: null };
const TOKEN = 'ab'.repeat(32);

function liveController(initial: GeneralImageTaskView = idle) {
  let view = initial;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());
  const setView = (next: GeneralImageTaskView) => { view = next; act(notify); };
  const controller: GeneralImageTaskController = { getSnapshot: () => view, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    // Called from the panel's own effect, so it notifies without a second act().
    start: vi.fn(async input => { view = { ...view, taskId: 'task-1', assignmentId: 'a-1', phase: 'planning', goal: input.goal, source: input.assets[0] ?? null }; notify(); }),
    answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(),
    selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), proceed: vi.fn(async () => {}), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() };
  return { controller, setView };
}

function offer() {
  window.history.replaceState(null, '', `/#engine=${TOKEN}`);
  act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
}

function panel(props: Partial<GeneralImageTaskPanelProps> & Pick<GeneralImageTaskPanelProps, 'pairWorker'>) {
  const capture = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }));
  const previewPhoto = vi.fn(() => 'data:image/png;base64,AAAA');
  const view = render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Make the tote forest green" onClose={vi.fn()} readAsset={vi.fn(async () => source)} captureCurrentPhoto={capture} previewPhoto={previewPhoto} confirmFromAsk {...props} /></TooltipProvider>);
  return { view, capture, previewPhoto };
}

beforeEach(() => { vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() })); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); generalImageSessionSetup.clear(); resetAskAreaState(); window.history.replaceState(null, '', '/'); act(() => useEditorStore.setState({ document: null })); localStorage.clear(); usePaidImageGenerationPreference.setState({ choice: null }); });

describe('MAGIC1 E1: one card, then none', () => {
  it('does not capture a replacement photo while the first Planning frame is being painted', async () => {
    offer();
    const { controller } = liveController();
    const capture = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }));
    const frames: FrameRequestCallback[] = [];
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length; });
    try {
      panel({ pairWorker: async () => ({ controller, status: worker }), captureCurrentPhoto: capture });
      const button = await screen.findByRole('button', { name: CARD.sendWithPhoto });
      await waitFor(() => expect(button).not.toHaveProperty('disabled', true));
      fireEvent.click(button);
      act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Replacement') }));
      await act(async () => { for (const callback of frames) callback(performance.now()); await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(capture).not.toHaveBeenCalled(); expect(controller.start).not.toHaveBeenCalled();
      expect(screen.getAllByText(COPY.noSource).length).toBeGreaterThan(0);
    } finally { frame.mockRestore(); }
  });

  it('shows Planning immediately while the sent photo is still being captured', async () => {
    offer();
    const { controller } = liveController();
    const capture = vi.fn(() => new Promise<never>(() => {}));
    panel({ pairWorker: async () => ({ controller, status: worker }), captureCurrentPhoto: capture });
    const button = await screen.findByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect(button).not.toHaveProperty('disabled', true));
    fireEvent.click(button);
    expect(document.querySelector('[data-general-image-preparing]')?.textContent).toBe(GENERAL_IMAGE_STATUS_COPY.planning);
    expect(controller.start).not.toHaveBeenCalled();
    await waitFor(() => expect(capture).toHaveBeenCalled());
    expect(controller.start).not.toHaveBeenCalled();
  });

  it('answers words from Ask with one card in place of the form, and captures nothing until a send button', async () => {
    offer();
    const { controller } = liveController();
    const pairWorker = vi.fn(async () => ({ controller, status: worker }));
    const { capture, previewPhoto } = panel({ pairWorker });
    const card = await screen.findByRole('region', { name: CARD.region });
    await waitFor(() => expect(within(card).getByText(recipientRow('planner', 'OpenAI', CARD.plannerRecipient('$1.50')))).toBeTruthy());
    // The request once, the photo thumbnail, the plain-name recipient line, and both unselected sends.
    expect(within(card).getByText(SETUP_COPY.requestQuote('Make the tote forest green'))).toBeTruthy();
    expect(screen.queryByLabelText(SETUP_COPY.goal)).toBeNull();
    expect(within(card).getByRole('img', { name: CARD.photoAlt }).getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(previewPhoto).toHaveBeenCalled();
    expect(within(card).getByRole('button', { name: CARD.sendWithoutPhoto })).toBeTruthy();
    // ADR 0092's remaining Start facts and raw IDs live inside What leaves this device, one step away.
    const shared = within(card).getByText(CARD.whatLeavesDevice).closest('details')!;
    for (const sentence of [CARD.modelSharing, CARD.previewsMeaning, CARD.imageServiceOff, CARD.noSharing, SETUP_COPY.modelCostMeaning]) expect(within(shared).getByText(sentence)).toBeTruthy();
    expect(within(shared).getByText(/openai \/ terra/)).toBeTruthy();
    expect(within(shared).getByText(CARD.plannerSpendingLimit('$1.50'))).toBeTruthy();
    expect(within(shared).getByText(/Familiar planning: routine-model/)).toBeTruthy();
    // No form, no Start, no capture, no task.
    expect(screen.queryByRole('button', { name: COPY.start })).toBeNull();
    expect(screen.queryByRole('button', { name: SETUP_COPY.useCurrentPhoto })).toBeNull();
    expect(pairWorker).toHaveBeenCalledTimes(1);
    expect(capture).not.toHaveBeenCalled();
    expect(controller.start).not.toHaveBeenCalled();
    expect(generalImageSessionSetup.get()).toBeNull();
  });

  it.each([[CARD.sendWithoutPhoto, false], [CARD.sendWithPhoto, true]] as const)('%s: captures then, starts with that choice, and keeps it for the tab', async (label, share) => {
    offer();
    const { controller } = liveController();
    const { capture } = panel({ pairWorker: vi.fn(async () => ({ controller, status: worker })) });
    const send = await screen.findByRole('button', { name: label });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
    expect(capture).toHaveBeenCalledTimes(1);
    expect(controller.start).toHaveBeenCalledWith(expect.objectContaining({ goal: 'Make the tote forest green', sharePreviews: share, maxModelCostMicros: 1_500_000, maxImageCostMicros: 0 }));
    await waitFor(() => expect(generalImageSessionSetup.get()).toEqual(expect.objectContaining({ sharePreviews: share, maxModelCostMicros: 1_500_000, allowImageServices: false })));
    await waitFor(() => expect(screen.queryByRole('region', { name: CARD.region })).toBeNull());
  });

  it('keeps both sends waiting until the engine is connected', async () => {
    offer();
    let resolve: (value: { controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }) => void = () => {};
    const { controller } = liveController();
    panel({ pairWorker: vi.fn(() => new Promise<{ controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }>(next => { resolve = next; })) });
    const card = await screen.findByRole('region', { name: CARD.region });
    // While connecting, the primary send is a flat disabled button that says only Connecting….
    expect(within(card).getByRole('button', { name: CARD.connecting }).hasAttribute('disabled')).toBe(true);
    expect((within(card).getByRole('button', { name: CARD.sendWithoutPhoto }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { resolve({ controller, status: worker }); });
    for (const name of [CARD.sendWithPhoto, CARD.sendWithoutPhoto]) expect((within(card).getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('opens the full form with the same words under More Options, and on a failed connection', async () => {
    offer();
    const { controller } = liveController();
    panel({ pairWorker: vi.fn(async () => ({ controller, status: worker })) });
    fireEvent.click(await screen.findByRole('button', { name: CARD.moreOptions }));
    expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
    expect(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto })).toBeTruthy();
    expect(screen.getByText(SETUP_COPY.requestQuote('Make the tote forest green'))).toBeTruthy();
    // The form's previews choice is not ticked for the person.
    expect((screen.getByRole('checkbox', { name: SETUP_COPY.previews }) as HTMLInputElement).checked).toBe(false);
    cleanup();
    offer();
    panel({ pairWorker: vi.fn(async () => null) });
    await waitFor(() => expect(screen.getByText(COPY.unavailable)).toBeTruthy());
    expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
  });

  it('is never shown without words from Ask, or for the ordinary launch', async () => {
    offer();
    const { controller } = liveController();
    panel({ pairWorker: vi.fn(async () => ({ controller, status: worker })), confirmFromAsk: false });
    await waitFor(() => expect(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto })).toBeTruthy());
    expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
    cleanup();
    offer();
    panel({ pairWorker: vi.fn(async () => ({ controller, status: worker })), initialGoal: '  ' });
    await waitFor(() => expect(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto })).toBeTruthy());
    expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
  });

  it('starts Ask Point and Brush area tools from the Send card and shows the marked area on the card thumbnail before sending', async () => {
    const doc = createBlankDocument(40, 20, 'Lockers');
    act(() => useEditorStore.setState({ document: doc }));
    const putImageData = vi.fn();
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
      createImageData: (cw: number, ch: number) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }),
      putImageData,
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext);
    const toDataUrlSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,MASKOVERLAY');
    try {
      offer();
      const { controller } = liveController();
      const { capture } = panel({ pairWorker: vi.fn(async () => ({ controller, status: worker })) });
      const card = await screen.findByRole('region', { name: CARD.region });
      await waitFor(() => expect(within(card).getByText(recipientRow('planner', 'OpenAI', CARD.plannerRecipient('$1.50')))).toBeTruthy());

      // Clicking Point and Brush on the Send card starts Ask's area tools without starting or capturing anything.
      fireEvent.click(within(card).getByRole('button', { name: ASK_AREA_COPY.pointToolShort }));
      expect(getAskAreaRawState().toolMode).toBe('point');
      fireEvent.click(within(card).getByRole('button', { name: ASK_AREA_COPY.brushToolShort }));
      expect(getAskAreaRawState().toolMode).toBe('brush');
      expect(capture).not.toHaveBeenCalled();
      expect(controller.start).not.toHaveBeenCalled();

      // Marking an area updates the Send card thumbnail overlay and count.
      const mask = new Float32Array(40 * 20);
      for (let y = 4; y < 12; y += 1) {
        for (let x = 8; x < 24; x += 1) mask[y * 40 + x] = 1;
      }
      act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 40, height: 20 }, mask));

      expect(card.querySelector('[data-general-image-send-photo-marked="true"]')).not.toBeNull();
      expect(card.querySelector('[data-general-image-send-photo-overlay="true"]')?.getAttribute('src')).toBe('data:image/png;base64,MASKOVERLAY');
      expect(within(card).getByText(CARD.areaMarked(1))).toBeTruthy();

      // Sending exits the area tool cleanly and captures with the marked area enabled.
      fireEvent.click(within(card).getByRole('button', { name: CARD.sendWithPhoto }));
      expect(getAskAreaRawState().toolMode).toBe('idle');
      await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
      expect(capture).toHaveBeenCalledWith('editable', expect.any(AbortSignal));
    } finally {
      getContextSpy.mockRestore();
      toDataUrlSpy.mockRestore();
    }
  });

  it('sends words from Ask straight through once a choice is kept for the tab, as Ask’s own box does', async () => {
    act(() => generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null }));
    const { controller } = liveController();
    const pairWorker = vi.fn(async () => ({ controller, status: worker }));
    const { capture } = panel({ pairWorker });
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
    expect(pairWorker).toHaveBeenCalledTimes(1);
    expect(pairWorker).toHaveBeenCalledWith('pair', expect.any(AbortSignal));
    expect(capture).toHaveBeenCalledTimes(1);
    expect(controller.start).toHaveBeenCalledWith(expect.objectContaining({ sharePreviews: true, maxModelCostMicros: 900_000 }));
    expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
  });
});

describe('MAGIC1 E3: a question asked without seeing the photo', () => {
  const asked = { ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'needs-input' as const, goal: 'Make the tote forest green', source, question: { text: 'Could you provide a mask of the bag?', options: [] } };

  async function startBlind(share: boolean) {
    offer();
    const live = liveController();
    const { capture } = panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })) });
    const send = await screen.findByRole('button', { name: share ? CARD.sendWithPhoto : CARD.sendWithoutPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));
    live.setView(asked);
    return { ...live, capture };
  }

  it('offers one line and one button after a question when previews were not shared, and the button sends again with them', async () => {
    const { controller, capture } = await startBlind(false);
    expect(screen.getByText(asked.question.text)).toBeTruthy();
    expect(screen.getByText(CARD.blindQuestion)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: CARD.letItSee }));
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(2));
    // The photo is captured again by this click, and the same request goes with previews shared.
    expect(capture).toHaveBeenCalledTimes(2);
    expect(controller.start).toHaveBeenLastCalledWith(expect.objectContaining({ goal: asked.goal, sharePreviews: true }));
    await waitFor(() => expect(generalImageSessionSetup.get()?.sharePreviews).toBe(true));
  });

  it('says nothing of the kind when the model could see the photo', async () => {
    await startBlind(true);
    expect(screen.getByText(asked.question.text)).toBeTruthy();
    expect(screen.queryByText(CARD.blindQuestion)).toBeNull();
    expect(screen.queryByRole('button', { name: CARD.letItSee })).toBeNull();
  });
});

describe('MAGIC1 E4: after Keep', () => {
  const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: { ...source, rgbaBase64: 'AAAA/w==' }, summary: 'Green tote', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] };

  it('says Kept. with the editor’s Undo of that Keep, keeps the comparison in Details, and Undo restores the photo', async () => {
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }));
    offer();
    const live = liveController();
    const ready = { ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'ready' as const, goal: 'Make the tote forest green', source, candidates: [candidate], selectedCandidateId: candidate.id, incumbentCandidateId: candidate.id, delivery: { candidateId: candidate.id, basis: 'accepted' as const, source: 'controller' as const, stopReason: null, gate: { status: 'not-configured' } as never, rank: [] } };
    let keptLayer = '';
    live.controller.keep = vi.fn(async () => {
      // The canvas host's Keep: one History command that adds the result layer.
      useEditorStore.getState().addLayer({ name: 'General image result' });
      keptLayer = useEditorStore.getState().activeLayerId!;
      live.setView({ ...ready, phase: 'published', steps: [{ step: 1, taskId: 'task-1', candidateId: candidate.id, candidateDigest: 'd', requirementIds: [], basis: 'model', form: 'overlay', historyEntryId: `general-image-${keptLayer}`, layerId: keptLayer, binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, changedPixels: 1, previewDataUrl: null }] });
      return { status: 'published' as const, historyEntryId: `general-image-${keptLayer}`, layerId: keptLayer, form: 'overlay' as const, binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null };
    });
    panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })) });
    const send = await screen.findByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalled());
    live.setView(ready);
    const layers = useEditorStore.getState().document!.layers.length;
    fireEvent.click(screen.getAllByRole('button', { name: COPY.keep })[0]!);
    const kept = await waitFor(() => { const element = document.querySelector<HTMLElement>('[data-general-image-kept]'); if (!element) throw new Error('not kept yet'); return element; });
    expect(within(kept).getByText(COPY.kept)).toBeTruthy();
    expect(kept.querySelector('[data-ask-status-glyph="met"]')).not.toBeNull();
    // The delivery sentence before Keep does not linger, and the comparison waits in Details.
    expect(document.querySelector('[data-general-image-result-headline]')).toBeNull();
    const details = document.querySelector<HTMLDetailsElement>('[data-general-image-details]')!;
    expect(details.querySelector('[data-general-image-stage="candidate"]')).not.toBeNull();
    expect(document.querySelector('[data-general-image-body] > div > [data-general-image-stage]')).toBeNull();
    expect(useEditorStore.getState().document!.layers.length).toBe(layers + 1);
    fireEvent.click(within(kept).getByRole('button', { name: COPY.undoKeep }));
    expect(useEditorStore.getState().document!.layers.length).toBe(layers);
    expect(within(kept).getByText(COPY.keptUndone)).toBeTruthy();
    // The tick stands for a Keep that holds; it leaves with the Undo.
    expect(kept.querySelector('[data-ask-status-glyph]')).toBeNull();
    expect(within(kept).queryByRole('button', { name: COPY.undoKeep })).toBeNull();
  });

  it('offers Keep Again after Undo, puts the result back without asking the engine, and reads Kept again', async () => {
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }));
    const documentId = useEditorStore.getState().document!.id;
    offer();
    const live = liveController();
    const ready = { ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'ready' as const, goal: 'g', source, candidates: [candidate], selectedCandidateId: candidate.id, incumbentCandidateId: candidate.id };
    let keptLayer = '';
    const publish = async () => {
      useEditorStore.getState().addLayer({ name: 'General image result' });
      keptLayer = useEditorStore.getState().activeLayerId!;
      return { status: 'published' as const, historyEntryId: `general-image-${keptLayer}`, layerId: keptLayer, form: 'overlay' as const, binding: { documentId, revision: 1, generation: 1 }, sourceKey: null };
    };
    live.controller.keep = vi.fn(async () => {
      const result = await publish();
      live.setView({ ...ready, phase: 'published', steps: [{ step: 1, taskId: 'task-1', candidateId: candidate.id, candidateDigest: 'd', requirementIds: [], basis: 'model', form: 'overlay', historyEntryId: result.historyEntryId, layerId: result.layerId, binding: result.binding, sourceKey: null, changedPixels: 1, previewDataUrl: null }] });
      return result;
    });
    const again = { documentId, layerId: () => keptLayer, available: () => true, publish: vi.fn(publish) };
    panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })), initialGoal: 'g', lastKeep: () => again });
    const send = await screen.findByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalled());
    live.setView(ready);
    fireEvent.click(screen.getAllByRole('button', { name: COPY.keep })[0]!);
    const kept = await waitFor(() => { const element = document.querySelector<HTMLElement>('[data-general-image-kept]'); if (!element) throw new Error('not kept yet'); return element; });
    expect(within(kept).queryByRole('button', { name: COPY.keepAgain })).toBeNull();
    fireEvent.click(within(kept).getByRole('button', { name: COPY.undoKeep }));
    const keepAgain = within(kept).getByRole('button', { name: COPY.keepAgain });
    // Keep Again has just taken Undo's place: the second click of a double click must not keep the result again.
    fireEvent.click(keepAgain);
    expect(again.publish).not.toHaveBeenCalled();
    await waitFor(() => expect(keepAgain.getAttribute('aria-disabled')).toBeNull(), { timeout: 5_000 });
    fireEvent.click(keepAgain);
    await waitFor(() => expect(within(kept).getByText(COPY.kept)).toBeTruthy());
    expect(within(kept).getByRole('button', { name: COPY.undoKeep })).toBeTruthy();
    expect(within(kept).queryByRole('button', { name: COPY.keepAgain })).toBeNull();
    expect(again.publish).toHaveBeenCalledOnce();
    expect(live.controller.keep).toHaveBeenCalledOnce();
    expect(live.controller.start).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('withdraws Undo once the photo is edited further', async () => {
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }));
    offer();
    const live = liveController();
    const ready = { ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'ready' as const, goal: 'g', source, candidates: [candidate], selectedCandidateId: candidate.id, incumbentCandidateId: candidate.id };
    live.controller.keep = vi.fn(async () => {
      useEditorStore.getState().addLayer({ name: 'General image result' });
      const layerId = useEditorStore.getState().activeLayerId!;
      live.setView({ ...ready, phase: 'published' });
      return { status: 'published' as const, historyEntryId: `general-image-${layerId}`, layerId, form: 'overlay' as const, binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null };
    });
    panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })), initialGoal: 'g' });
    const send = await screen.findByRole('button', { name: CARD.sendWithoutPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalled());
    live.setView(ready);
    fireEvent.click(screen.getAllByRole('button', { name: COPY.keep })[0]!);
    await screen.findByRole('button', { name: COPY.undoKeep });
    act(() => useEditorStore.getState().addLayer({ name: 'Later work' }));
    expect(screen.queryByRole('button', { name: COPY.undoKeep })).toBeNull();
    expect(screen.getByText(COPY.kept)).toBeTruthy();
  });

  it('MAGIC1 A1 addition C: words sent from Ask\'s box (express) end in the same kept view as the card', async () => {
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }));
    act(() => generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null }));
    const live = liveController();
    const ready = { ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'ready' as const, goal: 'Make the tote forest green', source, candidates: [candidate], selectedCandidateId: candidate.id, incumbentCandidateId: candidate.id, delivery: { candidateId: candidate.id, basis: 'accepted' as const, source: 'controller' as const, stopReason: null, gate: { status: 'not-configured' } as never, rank: [] } };
    live.controller.keep = vi.fn(async () => {
      useEditorStore.getState().addLayer({ name: 'General image result' });
      const layerId = useEditorStore.getState().activeLayerId!;
      live.setView({ ...ready, phase: 'published' });
      return { status: 'published' as const, historyEntryId: `general-image-${layerId}`, layerId, form: 'overlay' as const, binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null };
    });
    // The comparison under Kept. came from a Details disclosure remembered open in that browser.
    sessionStorage.setItem('gimpshop.generalImage.detailsOpen', 'open');
    panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })), express: true, confirmFromAsk: false });
    await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));
    live.setView(ready);
    await passSwapHold();
    fireEvent.click(screen.getAllByRole('button', { name: COPY.keep })[0]!);
    const kept = await waitFor(() => { const element = document.querySelector<HTMLElement>('[data-general-image-kept]'); if (!element) throw new Error('not kept yet'); return element; });
    expect(within(kept).getByText(COPY.kept)).toBeTruthy();
    expect(within(kept).getByRole('button', { name: COPY.undoKeep })).toBeTruthy();
    expect(document.querySelector('[data-general-image-body] > div > [data-general-image-stage]')).toBeNull();
    expect(document.querySelector<HTMLDetailsElement>('[data-general-image-details]')!.open).toBe(false);
    // The person's remembered choice is theirs: it is not rewritten.
    expect(sessionStorage.getItem('gimpshop.generalImage.detailsOpen')).toBe('open');
    localStorage.removeItem('gimpshop.generalImage.detailsOpen');
  });
});


describe('local warmup admission in the engine panel', () => {
  it.each([false, true])('warms while idle only with remembered and current preview sharing (remembered %s)', async remembered => {
    const address = `panel-warmup-${remembered}`;
    generalImageSessionSetup.set({ pairingAddress: address, sharePreviews: remembered, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    act(() => useEditorStore.setState({ document: createBlankDocument(1, 1, 'Photo') }));
    const live = liveController();
    const prewarmPhoto = vi.fn<(source: GeneralImageAsset, signal: AbortSignal) => Promise<boolean>>().mockResolvedValue(true);
    const controller = { ...live.controller, prewarmPhoto };
    const capture = vi.fn(async () => {
      const document = useEditorStore.getState().document!;
      return { asset: source, sourceKey: document.id, binding: { documentId: document.id, revision: document.revision, generation: 1 } };
    });
    const pairWorker = vi.fn(async () => ({ controller, status: worker }));
    panel({ pairWorker, confirmFromAsk: false, initialPairingAddress: address, captureCurrentPhoto: capture });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalledOnce());
    const sharing = screen.getByRole('checkbox', { name: SETUP_COPY.previews });
    expect(sharing).toHaveProperty('checked', false);
    vi.useFakeTimers();
    try {
      fireEvent.click(sharing);
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(prewarmPhoto).toHaveBeenCalledTimes(Number(remembered));
      fireEvent.click(sharing);
      if (remembered) expect(prewarmPhoto.mock.calls[0]?.[1].aborted).toBe(true);
      act(() => useEditorStore.setState({ document: createBlankDocument(2, 2, 'Later Photo') }));
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(capture).toHaveBeenCalledTimes(Number(remembered));
      expect(prewarmPhoto).toHaveBeenCalledTimes(Number(remembered));
      if (remembered) {
        fireEvent.click(screen.getByRole('checkbox', { name: SETUP_COPY.previews }));
        await act(async () => { await vi.advanceTimersByTimeAsync(300); });
        expect(prewarmPhoto).toHaveBeenCalledTimes(2);
        live.setView({ ...idle, taskId: 'running', phase: 'planning' });
        expect(prewarmPhoto.mock.calls[1]?.[1].aborted).toBe(true);
      }
    } finally { vi.useRealTimers(); }
  });
});


describe('returning after a result decision', () => {
  it.each([{ status: 'published', followup: false }, { status: 'cancelled', followup: false }, { status: 'published', followup: true }] as const)('reports Keep only after a $status publication (followup: $followup)', async ({ status, followup }) => {
    offer();
    const live = liveController();
    const onComplete = vi.fn();
    const result: GeneralImageCandidate = { id: 'candidate-1', pixels: { ...source, rgbaBase64: 'AAAA/w==' }, summary: 'Green tote', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] };
    live.controller.keep = vi.fn(async () => status === 'published' ? { status, layerId: 'result-layer', historyEntryId: 'entry', form: 'overlay' as const, binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null } : { status });
    const controller = followup ? createGeneralImageFollowupController(() => live.controller, { capture: vi.fn(), publish: vi.fn() }) : live.controller;
    panel({ pairWorker: vi.fn(async () => ({ controller, status: worker })), onComplete });
    const send = await screen.findByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect(send).toHaveProperty('disabled', false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalled());
    live.setView({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [result], selectedCandidateId: result.id });
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    await waitFor(() => expect(live.controller.keep).toHaveBeenCalled());
    if (status === 'published') await waitFor(() => expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'kept', layerId: 'result-layer' })));
    else expect(onComplete).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'selected candidate changed', mutate: (current: GeneralImageTaskView, other: GeneralImageCandidate) => ({ ...current, candidates: [...current.candidates, other], selectedCandidateId: other.id }) },
    { label: 'transitionPending became true', mutate: (current: GeneralImageTaskView) => ({ ...current, transitionPending: true }) },
    { label: 'intentRevision advanced', mutate: (current: GeneralImageTaskView) => ({ ...current, intentRevision: current.intentRevision + 1 }) },
  ])('refuses Keep when the live controller snapshot diverged before React presented it ($label)', async ({ mutate }) => {
    offer();
    const live = liveController();
    const onComplete = vi.fn();
    const shown: GeneralImageCandidate = { id: 'candidate-1', pixels: { ...source, rgbaBase64: 'AAAA/w==' }, summary: 'Shown draft', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] };
    const unseen: GeneralImageCandidate = { ...shown, id: 'candidate-2', pixels: { ...source, rgbaBase64: '////AA==' }, summary: 'Unseen draft' };
    live.controller.keep = vi.fn(async () => ({ status: 'published' as const, layerId: 'result-layer', historyEntryId: 'entry', form: 'overlay' as const, binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null }));
    panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })), onComplete });
    const send = await screen.findByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect(send).toHaveProperty('disabled', false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalled());
    const shownView: GeneralImageTaskView = { ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [shown], selectedCandidateId: shown.id };
    live.setView(shownView);

    // Controller advances its live snapshot without notifying React yet (simulating the race before paint).
    const diverged = mutate(shownView, unseen);
    live.controller.getSnapshot = () => diverged;

    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    await act(async () => { await Promise.resolve(); });
    expect(live.controller.keep).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });
});

describe('a Keep reports the kept words, for the repeat on other project photos', () => {
  it.each([
    { goal: 'Make the tote forest green', request: { words: 'Make the tote forest green', markedArea: false } },
    { goal: 'Remove the sticker (Where: the person drew a rough mark over the lid.)', request: { words: 'Remove the sticker', markedArea: true } },
  ])('goal "$goal"', async ({ goal, request }) => {
    offer();
    const live = liveController();
    const onComplete = vi.fn();
    const result: GeneralImageCandidate = { id: 'candidate-1', pixels: { ...source, rgbaBase64: 'AAAA/w==' }, summary: 'Green tote', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] };
    live.controller.keep = vi.fn(async () => ({ status: 'published' as const, layerId: 'result-layer', historyEntryId: 'entry', form: 'overlay' as const, binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null }));
    panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })), onComplete });
    const send = await screen.findByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect(send).toHaveProperty('disabled', false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalled());
    live.setView({ ...idle, taskId: 'task-1', phase: 'ready', goal, source, candidates: [result], selectedCandidateId: result.id });
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'kept', request })));
  });
});

describe('starter send review with remembered choices', () => {
  it.each([false, true])('waits for a send click and retains the model limit (share previews: %s)', async share => {
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: !share, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    const { controller } = liveController();
    const { capture } = panel({ reviewBeforeSend: true, pairWorker: vi.fn(async () => ({ controller, status: worker })) });
    const send = await screen.findByRole('button', { name: share ? CARD.sendWithPhoto : CARD.sendWithoutPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText(recipientRow('planner', 'OpenAI', CARD.plannerRecipient('$0.90')))).toBeTruthy();
    expect(capture).not.toHaveBeenCalled();
    expect(controller.start).not.toHaveBeenCalled();
    fireEvent.click(send);
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
    expect(capture).toHaveBeenCalledTimes(1);
    expect(controller.start).toHaveBeenCalledWith(expect.objectContaining({ sharePreviews: share, maxModelCostMicros: 900_000, maxImageCostMicros: 0 }));
  });

  it('discloses the remembered image service and its unchanged limit before sending', async () => {
    const service = { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 250_000, executionRevision: 'gemini-image-v1' as const };
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'gemini / image-model' });
    const { controller } = liveController();
    const { capture } = panel({ reviewBeforeSend: true, pairWorker: vi.fn(async () => ({ controller, status: { ...worker, imageService: service } })) });
    const send = await screen.findByRole('button', { name: CARD.sendWithoutPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText(recipientRow('image-service', 'Gemini', CARD.imageServiceRecipient()))).toBeTruthy();
    expect(screen.getByText(CARD.imageServiceOn)).toBeTruthy();
    expect(screen.queryByText(CARD.imageServiceOff)).toBeNull();
    expect((screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('textbox', { name: CARD.imageLimit }) as HTMLInputElement).value).toBe('$1.00');
    expect(document.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe('Never more than $0.25');
    expect(capture).not.toHaveBeenCalled();
    expect(controller.start).not.toHaveBeenCalled();
    fireEvent.click(send);
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
    expect(controller.start).toHaveBeenCalledWith(expect.objectContaining({ sharePreviews: false, maxModelCostMicros: 900_000, maxImageCostMicros: 1_000_000 }));
  });

  it('offers paid editing by default, discloses it before Send, and remembers only after Send', async () => {
    offer();
    const service = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-v4' as const };
    const { controller } = liveController();
    panel({ pairWorker: vi.fn(async () => ({ controller, status: { ...worker, imageService: service } })) });
    const checkbox = await screen.findByRole('checkbox', { name: SETUP_COPY.imageServiceConsent }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(screen.getByText(recipientRow('image-service', 'Gemini', CARD.imageServiceRecipient()))).toBeTruthy();
    expect((screen.getByRole('textbox', { name: CARD.imageLimit }) as HTMLInputElement).value).toBe('$2.00');
    expect(document.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe('Never more than $1.50');

    const send = screen.getByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    expect(controller.start).not.toHaveBeenCalled();
    expect(generalImageSessionSetup.get()).toBeNull();
    fireEvent.click(send);
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
    expect(controller.start).toHaveBeenCalledWith(expect.objectContaining({ sharePreviews: true, maxImageCostMicros: 2_000_000 }));
    await waitFor(() => expect(generalImageSessionSetup.get()).toEqual(expect.objectContaining({
      allowImageServices: true,
      maxImageCostMicros: 2_000_000,
      imageServiceName: 'gemini / gemini-nano-banana-2.1',
    })));
  });

  it('uses the same disclosure before sending when a previous local request had no image service', async () => {
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: false, imageServiceChoiceUnset: true, maxImageCostMicros: 0, imageServiceName: null });
    const service = { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-v4' } as const;
    const { controller } = liveController();
    panel({ express: true, confirmFromAsk: false, pairWorker: async () => ({ controller, status: { ...worker, imageService: service } }) });
    await screen.findByText(recipientRow('image-service', 'Gemini', CARD.imageServiceRecipient()));
    expect(controller.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: CARD.sendWithoutPhoto }));
    await waitFor(() => expect(controller.start).toHaveBeenCalledOnce());
    expect(controller.start).toHaveBeenCalledWith(expect.objectContaining({ sharePreviews: false, maxImageCostMicros: 2_000_000 }));
  });

  it('falls back to local editing when pairing offers no image service', async () => {
    offer();
    const { controller } = liveController();
    panel({ pairWorker: async () => ({ controller, status: worker }) });
    await screen.findByText(SETUP_COPY.imageServiceUnavailable);
    expect(screen.queryByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toBeNull();
    const send = screen.getByRole('button', { name: CARD.sendWithoutPhoto });
    await waitFor(() => expect(send).toHaveProperty('disabled', false));
    fireEvent.click(send);
    await waitFor(() => expect(controller.start).toHaveBeenCalledOnce());
    expect(controller.start).toHaveBeenCalledWith(expect.objectContaining({ maxImageCostMicros: 0, sharePreviews: false }));
    expect(generalImageSessionSetup.get()?.imageServiceChoiceUnset).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not add paid sharing if Preferences changes while a local-only Send captures the photo', async () => {
    usePaidImageGenerationPreference.getState().setChoice(false);
    offer();
    const service = { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-v4' } as const;
    const { controller } = liveController();
    const captureFixture = { binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source };
    let finishCapture!: (value: typeof captureFixture) => void;
    const capture = vi.fn(() => new Promise<typeof captureFixture>(resolve => { finishCapture = resolve; }));
    panel({ captureCurrentPhoto: capture, pairWorker: async () => ({ controller, status: { ...worker, imageService: service } }) });
    const send = await screen.findByRole('button', { name: CARD.sendWithoutPhoto });
    await waitFor(() => expect(send).toHaveProperty('disabled', false));
    expect(screen.queryByText(recipientRow('image-service', 'Gemini', CARD.imageServiceRecipient()))).toBeNull();
    fireEvent.click(send);
    await waitFor(() => expect(capture).toHaveBeenCalledOnce());
    act(() => usePaidImageGenerationPreference.getState().setChoice(true));
    await act(async () => finishCapture(captureFixture));
    await waitFor(() => expect(screen.getByRole('button', { name: CARD.sendWithoutPhoto })).not.toHaveProperty('disabled', true));
    expect(screen.getByText(recipientRow('image-service', 'Gemini', CARD.imageServiceRecipient()))).toBeTruthy();
    expect(controller.start).not.toHaveBeenCalled();
  });

  it('returns to setup without sending when the remembered image service changes', async () => {
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'gemini / previous-model' });
    const { controller } = liveController();
    const { capture } = panel({ reviewBeforeSend: true, pairWorker: vi.fn(async () => ({ controller, status: worker })) });
    await screen.findByText(COPY.expressImageServiceChanged);
    expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
    expect(capture).not.toHaveBeenCalled();
    expect(controller.start).not.toHaveBeenCalled();
  });
});

it('forgets a failed starter connection without capturing or sending', async () => {
  generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000,
    pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  const { capture } = panel({ reviewBeforeSend: true, pairWorker: vi.fn(async () => null) });
  await screen.findByText(COPY.unavailable);
  await waitFor(() => expect(generalImageSessionSetup.get()).toBeNull());
  expect(capture).not.toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
});

it('says a lost connection once, in the engine door', async () => {
  generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000,
    pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  try {
    panel({ reviewBeforeSend: true, pairWorker: vi.fn(async () => { generalImageConnection.transportFailed(); return null; }) });
    const headline = await screen.findByText(ENGINE_DOOR_COPY.headline.lost);
    expect(headline.closest('[role="status"]')).toBeTruthy();
    expect(screen.queryByText(COPY.unavailable)).toBeNull();
  } finally {
    act(() => { void generalImageConnection.disconnect(); });
  }
});

describe('failure that helps: plain sentence, single next action, and zero raw provider text', () => {
  it('shows a refused scene request as its plain summary with Change the Request, and keeps the diagnostic behind its disclosure', async () => {
    offer();
    const live = liveController();
    panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })), onTryOnDevice: vi.fn() });
    const send = await screen.findByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));

    live.setView({ ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'unsupported', terminalReason: 'planner-unsupported', goal: 'Place the product in a kitchen',
      source, summary: SCENE_STAGING_COPY.unsupported, unmet: [SCENE_STAGING_COPY.unsupported] });
    expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(SCENE_STAGING_COPY.unsupported);
    // Asking again would be refused again, so the one next action is to change the words.
    expect(screen.getByRole('button', { name: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['change-request'] })).toBeTruthy();
    expect(screen.queryByRole('button', { name: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['try-again'] })).toBeNull();
    expect(screen.queryByRole('button', { name: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['try-on-device'] })).toBeNull();
    const disclosure = document.querySelector<HTMLDetailsElement>('[data-general-image-diagnostic-disclosure]')!;
    expect(disclosure.open).toBe(false);
    expect(document.body.textContent).not.toContain(RESULT_COPY.unsupported);
  });

  it('offers Change the Request on unsupported edits, Try Again on timeouts, Try on Device on spending stops, and hides raw error text everywhere', async () => {
    offer();
    const live = liveController();
    const onTryOnDevice = vi.fn();
    panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })), onTryOnDevice });
    const send = await screen.findByRole('button', { name: CARD.sendWithPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));

    live.setView({ ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'expired', canContinue: false, goal: 'Make the tote forest green', source, error: 'RAW_PROVIDER_TIMEOUT_TRACE_504' });
    // A run out of time is an engine failure: the fail-card lane's one card says it (ENGINE_FAILURE_COPY.timedOut).
    expect(document.body.textContent).toContain(ENGINE_FAILURE_COPY.timedOut);
    expect(document.body.textContent).not.toContain('RAW_PROVIDER_TIMEOUT_TRACE_504');
    fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['try-again'] }));
    await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(2));

    live.setView({ ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'failed', terminalReason: 'model-allowance', goal: 'Make the tote forest green', source, error: 'RAW_BILLING_TRACE' });
    expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(RESULT_COPY.spendingStopped);
    expect(document.body.textContent).not.toContain('RAW_BILLING_TRACE');
    fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['try-on-device'] }));
    expect(onTryOnDevice).toHaveBeenCalledExactlyOnceWith('Make the tote forest green');

    live.setView({ ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'unsupported', goal: 'Make the tote forest green', source, error: 'RAW_SAFETY_REJECT' });
    expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(RESULT_COPY.unsupported);
    expect(document.body.textContent).not.toContain('RAW_SAFETY_REJECT');
    expect(screen.getByRole('button', { name: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['change-request'] })).toBeTruthy();
  });
});

it('reports an unconfigured provider without claiming a connection failure or searching', async () => {
  offer();
  const { controller } = liveController();
  panel({ pairWorker: vi.fn(async () => ({ controller, status: { ...worker, providerReady: false } })) });
  await screen.findAllByText(ENGINE_CONNECTION_COPY.modelMissing);
  expect(screen.queryByText(COPY.unavailable)).toBeNull();
  expect(screen.queryByText(CARD.connecting)).toBeNull();
  expect(screen.queryByText(ENGINE_CONNECTION_COPY.checking)).toBeNull();
  expect(screen.getByText(ENGINE_CONNECTION_COPY.providerSetup)).toBeTruthy();
});

it.each([2, 3])('states how many of three options are ready (%s)', async count => {
  offer();
  const live = liveController();
  const pricedWorker = { ...worker, imageService: { provider: 'fixture', model: 'fixture', executionRevision: 'fixture-v1', maxCostMicrosPerCall: 100_000 } };
  panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: pricedWorker })) });
  await screen.findByText(recipientRow('planner', 'OpenAI', CARD.plannerRecipient('$1.50')));
  const candidates: GeneralImageCandidate[] = Array.from({ length: count }, (_, index) => ({ id: `candidate-${index}`, pixels: source, summary: '', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'unreviewed', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] }));
  live.setView({ ...idle, taskId: 'task', phase: count === 3 ? 'ready' : 'partial', source, candidates, selectedCandidateId: candidates[0]!.id, humanCandidates: true, humanCandidateBatch: { requested: 3, ready: count, failures: count < 3 ? [{ option: 3, kind: 'rate', dispatch: 'notSent' }] : [], imageBoundMicros: 40_000 } });
  expect(screen.getAllByText(GENERAL_IMAGE_CANDIDATE_COPY.ready(count, 3)).length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: GENERAL_IMAGE_CANDIDATE_COPY.retryOption(3) }) !== null).toBe(count < 3);
  expect(screen.queryByText(GENERAL_IMAGE_CANDIDATE_COPY.retryCost(pricedWorker.imageService.maxCostMicrosPerCall)) !== null).toBe(count < 3);
});

it('rechecks idle setup when polling confirms a configured model', async () => {
  const { generalImageConnection } = await import('./generalImageConnection');
  offer();
  const { controller } = liveController();
  let ready = false;
  const pairWorker = vi.fn(async () => ({ controller, status: { ...worker, providerReady: ready } }));
  panel({ pairWorker });
  await screen.findAllByText(ENGINE_CONNECTION_COPY.modelMissing);
  ready = true;
  act(() => generalImageConnection.paired(worker));
  await screen.findByText(recipientRow('planner', 'OpenAI', CARD.plannerRecipient('$1.50')));
  expect(pairWorker).toHaveBeenCalledTimes(2);
  expect(controller.start).not.toHaveBeenCalled();
});

it('rechecks idle setup when object detection finishes loading after the editor connected', async () => {
  const { generalImageConnection } = await import('./generalImageConnection');
  offer();
  const { controller } = liveController();
  const sam = { modelId: 'sam3', checkpointSha256: 'd'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] };
  let regionCapabilities: GeneralImageWorkerStatus['regionCapabilities'] = [];
  const pairWorker = vi.fn(async () => ({ controller, status: { ...worker, regionCapabilities } }));
  panel({ pairWorker });
  await screen.findByText(recipientRow('planner', 'OpenAI', CARD.plannerRecipient('$1.50')));
  expect(pairWorker).toHaveBeenCalledTimes(1);
  regionCapabilities = [sam];
  act(() => generalImageConnection.paired({ ...worker, regionCapabilities }));
  await waitFor(() => expect(pairWorker).toHaveBeenCalledTimes(2));
  expect(controller.start).not.toHaveBeenCalled();
});
