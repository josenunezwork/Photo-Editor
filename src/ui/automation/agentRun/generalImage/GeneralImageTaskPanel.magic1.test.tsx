// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GeneralImageTaskPanel, type GeneralImageTaskPanelProps } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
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

describe('starter send review with remembered choices', () => {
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
