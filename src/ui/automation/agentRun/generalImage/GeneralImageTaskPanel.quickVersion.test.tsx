// @vitest-environment jsdom
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IMAGE_ENGINE_QUICK_PREVIEW_LABEL } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from './generalImageSendCardCopy';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GeneralImageTaskPanel, type GeneralImageTaskPanelProps } from './GeneralImageTaskPanel';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000, modelReceipts: [], error: null };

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

const BACKGROUND = 'Replace the background with a sunlit kitchen counter';
const quickLayer = () => document.querySelector<HTMLElement>('[data-general-image-quick-version]');

function remember() {
  act(() => generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null }));
}

function panel(props: Partial<GeneralImageTaskPanelProps> & Pick<GeneralImageTaskPanelProps, 'pairWorker'>, strict = false) {
  const capture = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }));
  const renderQuickVersion = vi.fn(async (_text: string, _longEdge: number, _signal: AbortSignal) => 'data:image/jpeg;quick');
  const tree = <TooltipProvider><GeneralImageTaskPanel initialGoal={BACKGROUND} express onClose={vi.fn()} readAsset={vi.fn(async () => source)} captureCurrentPhoto={capture} renderQuickVersion={renderQuickVersion} {...props} /></TooltipProvider>;
  render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  return { renderQuickVersion };
}

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  act(() => useEditorStore.setState({ document: createBlankDocument(4000, 3000, 'Photo') }));
});
afterEach(() => { cleanup(); document.getElementById('canvas-workspace')?.remove(); vi.unstubAllGlobals(); generalImageSessionSetup.clear(); act(() => useEditorStore.setState({ document: null })); });

it('shows the on-device version, dimmed and labelled, at once, and replaces it with the engine\'s first partial for good', async () => {
  remember();
  const live = liveController();
  const { renderQuickVersion } = panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })) });
  expect(renderQuickVersion).toHaveBeenCalledWith('Make the background white', expect.any(Number), expect.any(AbortSignal));
  await waitFor(() => expect(quickLayer()).not.toBeNull());
  expect(quickLayer()!.querySelector('img')!.getAttribute('src')).toBe('data:image/jpeg;quick');
  expect(quickLayer()!.textContent).toBe(IMAGE_ENGINE_QUICK_PREVIEW_LABEL);
  // One wording for the stand-in: the photo's label says what Ask's thread says.
  expect(IMAGE_ENGINE_QUICK_PREVIEW_LABEL).toBe('Quick preview · the engine’s result will replace it');
  await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));
  expect(quickLayer()).not.toBeNull();
  // The stand-in is display only: nothing on the photo or in the panel can keep it.
  expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
  live.setView({ ...live.controller.getSnapshot(), phase: 'experimenting', partialPreview: { index: 0, total: 3, pixels: source } });
  expect(quickLayer()).toBeNull();
  live.setView({ ...live.controller.getSnapshot(), phase: 'experimenting', partialPreview: null });
  expect(quickLayer()).toBeNull();
});

it('leaves the photo when the request stops without an image, or the photo changes', async () => {
  remember();
  const live = liveController();
  panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })) });
  await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(quickLayer()).not.toBeNull());
  act(() => useEditorStore.setState(state => ({ document: { ...state.document!, revision: state.document!.revision + 1 } })));
  expect(quickLayer()).toBeNull();
  cleanup();
  remember();
  const failing = liveController();
  panel({ pairWorker: vi.fn(async () => ({ controller: failing.controller, status: worker })) });
  await waitFor(() => expect(failing.controller.start).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(quickLayer()).not.toBeNull());
  failing.setView({ ...failing.controller.getSnapshot(), phase: 'failed', error: 'stopped' });
  expect(quickLayer()).toBeNull();
});

it('renders nothing for a request the device has no version of, and waits at the send card for the person\'s send', async () => {
  remember();
  const live = liveController();
  const plain = panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })), initialGoal: 'Make the tote forest green' });
  await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));
  expect(plain.renderQuickVersion).not.toHaveBeenCalled();
  expect(quickLayer()).toBeNull();
  cleanup();
  remember();
  const carded = liveController();
  const card = panel({ pairWorker: vi.fn(async () => ({ controller: carded.controller, status: worker })), express: false, confirmFromAsk: true, reviewBeforeSend: true });
  // The send card is visible before pairing enables its buttons.
  const send = await waitFor(() => {
    const button = screen.getByRole('button', { name: CARD.sendWithPhoto });
    expect(button).toHaveProperty('disabled', false);
    return button;
  });
  expect(carded.controller.start).not.toHaveBeenCalled();
  expect(card.renderQuickVersion).not.toHaveBeenCalled();
  expect(quickLayer()).toBeNull();
  await act(async () => { fireEvent.click(send); });
  expect(card.renderQuickVersion).toHaveBeenCalledTimes(1);
  expect(quickLayer()).not.toBeNull();
});

it('still shows it when the panel is mounted twice on open, as React does in development', async () => {
  remember();
  const live = liveController();
  const { renderQuickVersion } = panel({ pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })) }, true);
  await waitFor(() => expect(quickLayer()).not.toBeNull());
  expect(renderQuickVersion.mock.calls.filter(([, , signal]) => !signal.aborted)).toHaveLength(1);
});
