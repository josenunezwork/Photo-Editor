// @vitest-environment jsdom
// A busy engine-panel button stays focusable: aria-disabled while pairing, capturing or starting, never natively
// disabled, so a keyboard user's focus does not drop to the page for the seconds the work takes.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, afterEach, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCapture, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY } from '@/lib/automation/generalImage/upscale';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { completeAskAreaMarkedGesture, cancelAskAreaPendingRequest, resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { GeneralImageTaskPanel, type GeneralImageTaskPanelProps } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { GENERAL_IMAGE_RECOVERY_COPY as RECOVERY_COPY } from './generalImageRecoveryCopy';
import { COLLECTION_COPY } from './collection/collectionCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null };
type PairResult = Readonly<{ controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }> | null;

afterEach(() => {
  cleanup(); vi.restoreAllMocks(); generalImageSessionSetup.clear(); resetAskAreaState(); localStorage.clear();
  window.history.replaceState(null, '', '/');
  act(() => useEditorStore.setState({ document: null }));
  usePaidImageGenerationPreference.setState({ choice: null });
});

function liveController(initial: GeneralImageTaskView) {
  let view = initial;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());
  const setView = (next: GeneralImageTaskView) => { view = next; act(notify); };
  const controller: GeneralImageTaskController = { getSnapshot: () => view, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    start: vi.fn(async input => { view = { ...view, taskId: 'task-1', assignmentId: 'a-1', phase: 'planning', goal: input.goal, source: input.assets[0] ?? null }; notify(); }),
    answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(),
    selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), proceed: vi.fn(async () => {}), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() };
  return { controller, setView };
}

function panel(props: Partial<GeneralImageTaskPanelProps> & Pick<GeneralImageTaskPanelProps, 'pairWorker'>) {
  return render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" onClose={vi.fn()} readAsset={vi.fn(async () => source)}
    captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} {...props} /></TooltipProvider>);
}

function expectBusyAndFocused(button: HTMLElement) {
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(document.activeElement).toBe(button);
}

it('keeps Upscale start, the collection entry and Clear remembered edits focused while pairing, and refuses their presses', async () => {
  const photo = createBlankDocument(320, 240, 'Photo');
  act(() => useEditorStore.setState({ document: photo }));
  let finishPairing = (_result: PairResult) => {};
  const pairWorker = vi.fn(() => new Promise<PairResult>(resolve => { finishPairing = resolve; }));
  const onEditCollection = vi.fn(); const clearProjectRememberedEdits = vi.fn();
  const capture = vi.fn(async (): Promise<GeneralImageCapture | null> => null);
  const createLocalUpscaleController = vi.fn(() => liveController(idle).controller);
  panel({ initialGoal: 'Upscale this photo 2×', pairWorker, onEditCollection, captureCurrentPhoto: capture, createLocalUpscaleController,
    projectId: 'project-1', projects: [{ id: 'project-1', name: 'Campaign' }], countRememberedEdits: () => 2, clearProjectRememberedEdits });
  const upscale = screen.getByRole('button', { name: UPSCALE_COPY.start });
  const entry = screen.getByRole('button', { name: COLLECTION_COPY.entry });
  const clear = screen.getByRole('button', { name: LAYER_PROGRAM_COPY.clearRememberedEdits });
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  for (const button of [upscale, entry, clear]) {
    act(() => button.focus());
    if (button === upscale) fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('true'));
    expectBusyAndFocused(button);
    fireEvent.click(button);
  }
  expect(pairWorker).toHaveBeenCalledTimes(1);
  expect(capture).not.toHaveBeenCalled();
  expect(onEditCollection).not.toHaveBeenCalled();
  expect(clearProjectRememberedEdits).not.toHaveBeenCalled();
  await act(async () => { finishPairing(null); });
  for (const button of [upscale, entry, clear]) await waitFor(() => expect(button.hasAttribute('aria-disabled')).toBe(false));
});

it('keeps Back to Ask focused while a start is pending and refuses to leave', async () => {
  const task = liveController(idle);
  vi.mocked(task.controller.start).mockImplementation(() => new Promise(() => {}));
  const onClose = vi.fn();
  panel({ onClose, pairWorker: vi.fn(async () => ({ controller: task.controller, status: worker })) });
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(screen.queryByRole('button', { name: SETUP_COPY.checkWorker })).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
  const back = screen.getByRole('button', { name: COPY.backToAsk });
  act(() => back.focus());
  fireEvent.click(screen.getByRole('button', { name: COPY.start }));
  await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(back.getAttribute('aria-disabled')).toBe('true'));
  expectBusyAndFocused(back);
  fireEvent.click(back);
  expect(onClose).not.toHaveBeenCalled();
});

it('keeps Use marked area and Use original focused while the marked area is captured, then clears', async () => {
  const doc = { ...createBlankDocument(4, 4, 'Photo'), id: 'doc', revision: 1 };
  act(() => useEditorStore.setState({ document: doc }));
  try {
    const task = liveController({ ...idle, taskId: 'task-area', phase: 'needs-input', source, goal: 'Edit',
      question: { text: PIXEL_LOCK_COPY.showAreaHeadline, needsArea: true, options: [] } });
    let finish = () => {};
    const capture = vi.fn(() => new Promise<GeneralImageCapture | null>(resolve => { finish = () => resolve(null); }));
    panel({ pairWorker: vi.fn(async () => ({ controller: task.controller, status: worker })), captureCurrentPhoto: capture });
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByText(PIXEL_LOCK_COPY.showAreaHeadline)).toBeTruthy());
    const alpha = new Float32Array(16); alpha[5] = 1;
    act(() => completeAskAreaMarkedGesture({ documentId: doc.id, revision: doc.revision, width: 4, height: 4 }, alpha));
    // Let the question's own focus handoff (one frame after it appears) land first.
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(() => resolve(null))); });
    const use = screen.getByRole('button', { name: PIXEL_LOCK_COPY.useMarkedArea });
    const original = screen.getByRole('button', { name: RECOVERY_COPY.useOriginal });
    act(() => use.focus());
    fireEvent.click(use);
    await waitFor(() => expect(use.getAttribute('aria-disabled')).toBe('true'));
    expectBusyAndFocused(use);
    act(() => original.focus());
    expectBusyAndFocused(original);
    await act(async () => { finish(); });
    await waitFor(() => expect(use.hasAttribute('aria-disabled')).toBe(false));
    expect(original.hasAttribute('aria-disabled')).toBe(false);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(task.controller.answer).not.toHaveBeenCalled();
  } finally { act(() => { cancelAskAreaPendingRequest(); }); }
});
