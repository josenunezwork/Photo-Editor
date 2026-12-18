// @vitest-environment jsdom
// Policy: a control that starts paid (or engine) work starts it once. A second click, Enter or Space while the first
// start is pending is refused in the handler, not only by the attribute, because busy controls stay focusable.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageCapture, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY } from '@/lib/automation/generalImage/upscale';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { completeAskAreaMarkedGesture, cancelAskAreaPendingRequest, resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { requestProjectMethods, takeProjectMethodsRequest } from '@/ui/projects/projectMethodsRequest';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { GeneralImageTaskPanel, type GeneralImageTaskPanelProps } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const serviceWorker: GeneralImageWorkerStatus = { ...worker, imageService: { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 250_000, executionRevision: 'gemini-image-v1' } };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null };
const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: source, summary: 'Candidate result', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };
const TOKEN = 'ab'.repeat(32);
const never = <T,>() => new Promise<T>(() => {});

afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); generalImageSessionSetup.clear(); resetAskAreaState(); localStorage.clear();
  window.history.replaceState(null, '', '/');
  act(() => useEditorStore.setState({ document: null }));
  usePaidImageGenerationPreference.setState({ choice: null });
  takeProjectMethodsRequest('project-1');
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

// The address field lives in the engine door's body, a lazy chunk: wait for it rather than relying on an earlier file
// in the same worker having loaded it.
async function pair() {
  fireEvent.change(await screen.findByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
}

/** Click, click again, then Enter and Space on the focused button: the burst a keyboard or mouse user can make. */
async function pressBurst(button: HTMLElement) {
  const user = userEvent.setup();
  fireEvent.click(button);
  fireEvent.click(button);
  act(() => button.focus());
  await user.keyboard('{Enter}');
  await user.keyboard(' ');
}

it('Upscale start: one capture and one local upscale for a burst of presses', async () => {
  const photo = createBlankDocument(320, 240, 'Photo');
  act(() => useEditorStore.setState({ document: photo }));
  let release = (_capture: GeneralImageCapture) => {};
  const capture = vi.fn(() => new Promise<GeneralImageCapture>(resolve => { release = resolve; }));
  const upscale = liveController(idle);
  const createLocalUpscaleController = vi.fn(() => upscale.controller);
  panel({ initialGoal: 'Upscale this photo 2×', pairWorker: vi.fn(async () => null), captureCurrentPhoto: capture, createLocalUpscaleController });
  const start = screen.getByRole('button', { name: UPSCALE_COPY.start });
  await pressBurst(start);
  expect(capture).toHaveBeenCalledTimes(1);
  await act(async () => { release({ binding: { documentId: photo.id, revision: photo.revision, generation: 1 }, sourceKey: null, asset: { ...source, width: 320, height: 240 } }); });
  await waitFor(() => expect(createLocalUpscaleController).toHaveBeenCalledTimes(1));
  expect(upscale.controller.start).toHaveBeenCalledTimes(1);
  expect(capture).toHaveBeenCalledTimes(1);
});

it('Use marked area: one capture and one paid answer for a burst of presses', async () => {
  const doc = { ...createBlankDocument(4, 4, 'Photo'), id: 'doc', revision: 1 };
  act(() => useEditorStore.setState({ document: doc }));
  try {
    const task = liveController({ ...idle, taskId: 'task-area', phase: 'needs-input', source,
      question: { text: PIXEL_LOCK_COPY.showAreaHeadline, needsArea: true, options: [] } });
    const crop = {
      binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'src', asset: source,
      selectionMask: { ...source, id: 'selection', role: 'mask' as const },
      areaEdit: { documentWidth: 4, documentHeight: 4, requestWidth: 1, requestHeight: 1, cropped: true,
        cropRect: { x: 1, y: 1, width: 1, height: 1 }, maskBounds: { x: 1, y: 1, width: 1, height: 1 },
        scaleX: 1, scaleY: 1, linearScale: 1, pixelRetention: 1,
        sourceAreaPixels: 1, effectiveAreaPixels: 1, effectiveAreaWidth: 1, effectiveAreaHeight: 1 },
    };
    let release = () => {};
    const capture = vi.fn(() => new Promise<typeof crop>(resolve => { release = () => resolve(crop); }));
    vi.mocked(task.controller.answer).mockImplementation(() => never());
    panel({ pairWorker: vi.fn(async () => ({ controller: task.controller, status: worker })), captureCurrentPhoto: capture });
    await pair();
    await waitFor(() => expect(screen.getByText(PIXEL_LOCK_COPY.showAreaHeadline)).toBeTruthy());
    const alpha = new Float32Array(16); alpha[5] = 1;
    act(() => completeAskAreaMarkedGesture({ documentId: doc.id, revision: doc.revision, width: 4, height: 4 }, alpha));
    const use = screen.getByRole('button', { name: PIXEL_LOCK_COPY.useMarkedArea });
    await pressBurst(use);
    expect(capture).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    await waitFor(() => expect(task.controller.answer).toHaveBeenCalledTimes(1));
    // The paid answer is still pending: more presses send nothing more.
    await pressBurst(use);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(task.controller.answer).toHaveBeenCalledTimes(1);
  } finally { act(() => { cancelAskAreaPendingRequest(); }); }
});

describe('Let it see', () => {
  const asked = { ...idle, taskId: 'task-1', assignmentId: 'a-1', phase: 'needs-input' as const, goal: 'Make the tote forest green', source, question: { text: 'Could you provide a mask of the bag?', options: [] } };
  async function startBlind() {
    window.history.replaceState(null, '', `/#engine=${TOKEN}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    const live = liveController(idle);
    const capture = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }));
    panel({ initialGoal: asked.goal, confirmFromAsk: true, previewPhoto: vi.fn(() => 'data:image/png;base64,AAAA'), captureCurrentPhoto: capture,
      pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })) });
    const send = await screen.findByRole('button', { name: CARD.sendWithoutPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));
    live.setView(asked);
    return { ...live, capture };
  }

  it('Send card: two presses inside one frame reach the same launch latch and start once', async () => {
    window.history.replaceState(null, '', `/#engine=${TOKEN}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    const live = liveController(idle);
    const capture = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }));
    panel({ initialGoal: asked.goal, confirmFromAsk: true, previewPhoto: vi.fn(() => 'data:image/png;base64,AAAA'), captureCurrentPhoto: capture,
      pairWorker: vi.fn(async () => ({ controller: live.controller, status: worker })) });
    const send = await screen.findByRole('button', { name: CARD.sendWithoutPhoto });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length; });
    act(() => { send.click(); send.click(); });
    expect(frames).toHaveLength(1);
    await act(async () => { for (const callback of frames.splice(0)) callback(performance.now()); await new Promise(resolve => setTimeout(resolve, 0)); });
    await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('Let it see: one capture and one paid start for a burst of presses', async () => {
    const { controller, capture } = await startBlind();
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length; });
    const see = screen.getByRole('button', { name: CARD.letItSee });
    await pressBurst(see);
    await act(async () => { for (const callback of frames.splice(0)) callback(performance.now()); await new Promise(resolve => setTimeout(resolve, 0)); });
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(2));
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it('Let it see: two presses inside one frame, before React re-renders, still start once (the launch latch)', async () => {
    const { controller, capture } = await startBlind();
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length; });
    const see = screen.getByRole('button', { name: CARD.letItSee });
    act(() => { see.click(); see.click(); });
    expect(frames).toHaveLength(1);
    await act(async () => { for (const callback of frames.splice(0)) callback(performance.now()); await new Promise(resolve => setTimeout(resolve, 0)); });
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(2));
    expect(capture).toHaveBeenCalledTimes(2);
  });
});

it('Feasibility override: one paid correction for a burst of presses while it is pending', async () => {
  const view: GeneralImageTaskView = { ...idle, taskId: 'task', source, phase: 'partial', goal: 'Remove the sticker.',
    notice: { kind: 'needs-clean-source', text: GENERAL_IMAGE_FEASIBILITY_COPY.cleanSource, imageBoundMicros: 150_000 },
    candidates: [candidate], selectedCandidateId: candidate.id };
  const task = liveController(view);
  vi.mocked(task.controller.correct).mockImplementation(() => never());
  panel({ initialGoal: view.goal, pairWorker: vi.fn(async () => ({ controller: task.controller, status: serviceWorker })) });
  await pair();
  const override = await screen.findByRole('button', { name: GENERAL_IMAGE_FEASIBILITY_COPY.override });
  await pressBurst(override);
  expect(task.controller.correct).toHaveBeenCalledExactlyOnceWith(GENERAL_IMAGE_FEASIBILITY_COPY.override);
});

it('Feasibility override: disposed controller does not lock out replacement, and late settlement cannot unlatch it', async () => {
  const needsClean: GeneralImageTaskView = {
    ...idle, taskId: 'task-1', source, phase: 'partial', goal: 'Remove the sticker.',
    notice: { kind: 'needs-clean-source', text: GENERAL_IMAGE_FEASIBILITY_COPY.cleanSource, imageBoundMicros: 150_000 },
    candidates: [candidate], selectedCandidateId: candidate.id,
  };
  let settleFirst = () => {};
  let settleSecond = () => {};
  const first = liveController(needsClean);
  vi.mocked(first.controller.correct).mockImplementation(() => new Promise<void>(resolve => { settleFirst = resolve; }));
  const second = liveController({ ...needsClean, taskId: 'task-2' });
  vi.mocked(second.controller.correct).mockImplementation(() => new Promise<void>(resolve => { settleSecond = resolve; }));
  const pairWorker = vi.fn()
    .mockResolvedValueOnce({ controller: first.controller, status: serviceWorker })
    .mockResolvedValueOnce({ controller: second.controller, status: serviceWorker });

  panel({ initialGoal: needsClean.goal, pairWorker });
  await pair();

  const firstOverride = await screen.findByRole('button', { name: GENERAL_IMAGE_FEASIBILITY_COPY.override });
  fireEvent.click(firstOverride);
  expect(first.controller.correct).toHaveBeenCalledExactlyOnceWith(GENERAL_IMAGE_FEASIBILITY_COPY.override);

  // Dispose controller1 via New Request while its override is unsettled, then pair controller2.
  fireEvent.click(screen.getByRole('button', { name: COPY.newTask }));
  const confirm = screen.queryByRole('button', { name: COPY.newAssignmentConfirm });
  if (confirm) fireEvent.click(confirm);
  await waitFor(() => expect(pairWorker).toHaveBeenCalledTimes(2));
  expect(first.controller.dispose).toHaveBeenCalled();

  const secondOverride = await screen.findByRole('button', { name: GENERAL_IMAGE_FEASIBILITY_COPY.override });
  expect((secondOverride as HTMLButtonElement).disabled).toBe(false);
  expect(secondOverride.hasAttribute('aria-disabled')).toBe(false);
  fireEvent.click(secondOverride);
  expect(second.controller.correct).toHaveBeenCalledExactlyOnceWith(GENERAL_IMAGE_FEASIBILITY_COPY.override);

  // Late settlement of the disposed controller must not clear the new controller's active paid override latch.
  await act(async () => { settleFirst(); await Promise.resolve(); });
  await pressBurst(secondOverride);
  expect(second.controller.correct).toHaveBeenCalledTimes(1);

  // Once the new controller's own override settles, its latch releases.
  await act(async () => { settleSecond(); await Promise.resolve(); });
  fireEvent.click(secondOverride);
  expect(second.controller.correct).toHaveBeenCalledTimes(2);
});

it('Feasibility override: Stop then Continue to a new taskId on the same controller is not locked out, and late settlement cannot unlatch the new task', async () => {
  const needsClean: GeneralImageTaskView = {
    ...idle, taskId: 'task-1', assignmentId: 'a-1', source, phase: 'partial', goal: 'Remove the sticker.',
    notice: { kind: 'needs-clean-source', text: GENERAL_IMAGE_FEASIBILITY_COPY.cleanSource, imageBoundMicros: 150_000 },
    candidates: [candidate], selectedCandidateId: candidate.id,
  };
  let settleFirst = () => {};
  let settleSecond = () => {};
  const task = liveController(needsClean);
  vi.mocked(task.controller.correct)
    .mockImplementationOnce(() => {
      task.setView({ ...needsClean, intentRevision: 1, phase: 'planning', notice: null });
      return new Promise<void>(resolve => { settleFirst = resolve; });
    })
    .mockImplementationOnce(() => new Promise<void>(resolve => { settleSecond = resolve; }))
    .mockImplementation(async () => {});
  vi.mocked(task.controller.stop).mockImplementation(() => {
    task.setView({ ...needsClean, intentRevision: 1, phase: 'stopped', canContinue: true, notice: null });
  });
  vi.mocked(task.controller.continueAssignment).mockImplementation(async () => {
    task.setView({ ...needsClean, taskId: 'task-2', step: 2, intentRevision: 0 });
  });

  panel({ initialGoal: needsClean.goal, pairWorker: vi.fn(async () => ({ controller: task.controller, status: serviceWorker })) });
  await pair();

  const firstOverride = await screen.findByRole('button', { name: GENERAL_IMAGE_FEASIBILITY_COPY.override });
  fireEvent.click(firstOverride);
  expect(task.controller.correct).toHaveBeenCalledTimes(1);

  fireEvent.click(await screen.findByRole('button', { name: COPY.stop }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.continueAssignment }));
  expect(task.controller.continueAssignment).toHaveBeenCalledTimes(1);

  const secondOverride = await screen.findByRole('button', { name: GENERAL_IMAGE_FEASIBILITY_COPY.override });
  expect((secondOverride as HTMLButtonElement).disabled).toBe(false);
  expect(secondOverride.hasAttribute('aria-disabled')).toBe(false);
  fireEvent.click(secondOverride);
  expect(task.controller.correct).toHaveBeenCalledTimes(2);

  // Late settlement of task-1 on the same controller must not unlatch task-2's active paid override.
  await act(async () => { settleFirst(); await Promise.resolve(); });
  await pressBurst(secondOverride);
  expect(task.controller.correct).toHaveBeenCalledTimes(2);

  // Once task-2's own override settles, its latch releases.
  await act(async () => { settleSecond(); await Promise.resolve(); });
  fireEvent.click(secondOverride);
  expect(task.controller.correct).toHaveBeenCalledTimes(3);
});

it('Feasibility override: Try Again under createGeneralImageFollowupController disposes inner controller without locking out replacement task', async () => {
  usePaidImageGenerationPreference.setState({ choice: true });
  act(() => useEditorStore.setState({ document: createBlankDocument(1, 1, 'Photo') }));

  const needsClean = (taskId: string): GeneralImageTaskView => ({
    ...idle, taskId, assignmentId: 'a-1', source, phase: 'partial', goal: 'Remove the sticker.',
    notice: { kind: 'needs-clean-source', text: GENERAL_IMAGE_FEASIBILITY_COPY.cleanSource, imageBoundMicros: 150_000 },
    candidates: [], selectedCandidateId: null,
  });

  let settleFirst = () => {};
  let settleSecond = () => {};
  const boot = liveController(idle);
  const first = liveController(idle);
  vi.mocked(first.controller.start).mockImplementation(async () => {
    first.setView(needsClean('task-1'));
  });
  vi.mocked(first.controller.correct).mockImplementation(() => {
    first.setView({
      ...needsClean('task-1'),
      intentRevision: 1,
      phase: 'failed',
      terminalReason: 'provider-unavailable',
      error: 'The worker timed out.',
      notice: null,
    });
    return new Promise<void>(resolve => { settleFirst = resolve; });
  });

  const second = liveController(idle);
  vi.mocked(second.controller.start).mockImplementation(async () => {
    second.setView(needsClean('task-2'));
  });
  vi.mocked(second.controller.correct)
    .mockImplementationOnce(() => new Promise<void>(resolve => { settleSecond = resolve; }))
    .mockImplementation(async () => {});

  const queue = [boot.controller, first.controller, second.controller];
  const followupController = createGeneralImageFollowupController(
    () => queue.shift() ?? liveController(idle).controller,
    { capture: vi.fn(), publish: vi.fn() },
  );
  const pairWorker = vi.fn(async () => ({ controller: followupController, status: serviceWorker }));

  panel({ initialGoal: 'Remove the sticker.', pairWorker });
  await pair();
  await waitFor(() => expect(pairWorker).toHaveBeenCalledTimes(1));

  fireEvent.click(await screen.findByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
  const start = await screen.findByRole('button', { name: COPY.start });
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(start);

  const firstOverride = await screen.findByRole('button', { name: GENERAL_IMAGE_FEASIBILITY_COPY.override });
  fireEvent.click(firstOverride);
  expect(first.controller.correct).toHaveBeenCalledTimes(1);

  fireEvent.click(await screen.findByRole('button', { name: ACTION_COPY.tryAgain }));
  await waitFor(() => expect(second.controller.start).toHaveBeenCalledTimes(1));
  expect(first.controller.dispose).toHaveBeenCalledTimes(1);
  expect(pairWorker).toHaveBeenCalledTimes(1);

  const secondOverride = await screen.findByRole('button', { name: GENERAL_IMAGE_FEASIBILITY_COPY.override });
  expect((secondOverride as HTMLButtonElement).disabled).toBe(false);
  expect(secondOverride.hasAttribute('aria-disabled')).toBe(false);
  fireEvent.click(secondOverride);
  expect(second.controller.correct).toHaveBeenCalledTimes(1);

  // Late settlement of the disposed inner controller must not unlatch the replacement inner task.
  await act(async () => { settleFirst(); await Promise.resolve(); });
  await pressBurst(secondOverride);
  expect(second.controller.correct).toHaveBeenCalledTimes(1);

  // Once the replacement task's own override settles, its latch releases.
  await act(async () => { settleSecond(); await Promise.resolve(); });
  fireEvent.click(secondOverride);
  expect(second.controller.correct).toHaveBeenCalledTimes(2);
});

it('Repeat in project: starts no run itself; a burst of presses opens one project flow', async () => {
  // Repeat hands the words to the project page (one pending slot that a repeat press overwrites); the run starts there.
  const onRepeatInProject = vi.fn((projectId: string, goal: string) => requestProjectMethods(projectId, goal));
  const task = liveController(idle);
  panel({ initialGoal: 'White background', projectId: 'project-1', projects: [{ id: 'project-1', name: 'Campaign' }], onRepeatInProject,
    pairWorker: vi.fn(async () => ({ controller: task.controller, status: worker })) });
  await pair();
  await waitFor(() => expect(task.controller.subscribe).toBeDefined());
  task.setView({ ...idle, taskId: 'task-1', phase: 'published', goal: 'White background', source });
  const repeat = await screen.findByRole('button', { name: COPY.repeat });
  await pressBurst(repeat);
  expect(task.controller.start).not.toHaveBeenCalled();
  expect(takeProjectMethodsRequest('project-1')).toEqual({ projectId: 'project-1', repeatGoal: 'White background' });
  expect(takeProjectMethodsRequest('project-1')).toBeNull();
});
