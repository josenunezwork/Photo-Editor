import { generalImageSpendCopy } from './generalImageSetupCopy';
// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { GENERAL_IMAGE_CANDIDATE_COPY } from './generalImageCandidateCopy';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImagePreview, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GeneralImageWorkerUpdateRequiredError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY } from '@/lib/automation/generalImage/upscale';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCollectionHandoff } from './generalImageCollectionHandoff';
import type { OpenCollectionIndividualSourceResult } from '@/lib/automation/generalImage/collection/collectionIndividualEditTypes';
import { GENERAL_IMAGE_COLLECTION_INDIVIDUAL_COPY as INDIVIDUAL_COPY, collectionIndividualRequestGoal } from './generalImageCollectionIndividualCopy';
import type { OpenCollectionLearningSourceResult } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import { GENERAL_IMAGE_COLLECTION_LEARNING_COPY as LEARNING_COPY, collectionLearningRequestGoal } from './generalImageCollectionLearningCopy';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_DISCARD_UNDO_MS, GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GeneralImageThreadContext, type GeneralImageThreadSeat } from './generalImageThreadSeat';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as FAILURE_COPY } from './generalImageFailureCardCopy';
import * as exportFiles from '@/lib/export/encode';
import { GENERAL_IMAGE_LEDGER_COPY as LEDGER_COPY } from './generalImageLedgerCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_COPY as COPY, GENERAL_IMAGE_STATUS_COPY, generalImagePaidHoldSummary } from './generalImageCopy';
import { formatSendCardPaidHoldDisclosure } from './generalImagePaidDisclosure';
import { GENERAL_IMAGE_SEND_CARD_COPY as SEND_COPY } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_ROUTING_COPY } from '@/automationRuntime/generalImage/generalImageModelRoutingCopy';
import { GENERAL_IMAGE_COMPARE_COPY as COMPARE_COPY } from './generalImageCompareCopy';
import { GENERAL_IMAGE_METHODS_COPY as METHODS_COPY } from './generalImageMethodsCopy';
import { GENERAL_IMAGE_FAILURE_CAUSE_COPY, GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN, GENERAL_IMAGE_RECOVERY_COPY as RECOVERY_COPY } from './generalImageRecoveryCopy';
import { COLLECTION_COPY } from './collection/collectionCopy';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { Doubt, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_FOLLOWUP_COPY as FOLLOWUP_COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';

const methodStore = vi.hoisted(() => ({ listProjectMethods: vi.fn(), saveProjectMethod: vi.fn(), deleteProjectMethod: vi.fn() }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => methodStore);
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY, GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { generalImageConnection } from './generalImageConnection';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as CANVAS_COPY } from './generalImageCanvasResultCopy';
import { ASK_REFINE_ROW_COPY as REFINE_COPY } from '@/ui/automation/agentRun/creative/partner/askRefineRowCopy';
import { ASK_VERSIONS_COPY } from '@/ui/automation/agentRun/creative/partner/askVersionsCopy';
import { completeAskAreaMarkedGesture, cancelAskAreaPendingRequest } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); generalImageSessionSetup.clear(); localStorage.clear(); usePaidImageGenerationPreference.setState({ choice: null }); });

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const serviceWorker: GeneralImageWorkerStatus = { ...worker, imageService: { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 250_000, executionRevision: 'gemini-image-v1' } };
const off = { allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null } as const;
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null };
const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: source, summary: 'Candidate result', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };
type PairWorker = (address: string, signal: AbortSignal) => Promise<Readonly<{ controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }> | null>;

function controller(snapshot = idle): GeneralImageTaskController {
  return { getSnapshot: () => snapshot, subscribe: () => () => {}, start: vi.fn(async () => {}), answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), proceed: vi.fn(async () => {}), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() };
}

function liveController(initial: GeneralImageTaskView): Readonly<{ controller: GeneralImageTaskController; setView: (view: GeneralImageTaskView) => void }> {
  let view = initial;
  const listeners = new Set<() => void>();
  const setView = (next: GeneralImageTaskView) => { view = next; listeners.forEach(listener => listener()); };
  return { controller: { ...controller(), getSnapshot: () => view, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); } }, setView };
}

function panel(pairWorker: PairWorker, initialGoal = 'Replace the sign') {
  return render(<TooltipProvider><GeneralImageTaskPanel initialGoal={initialGoal} onClose={vi.fn()} pairWorker={pairWorker}
    readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
}

async function pairTask(task: GeneralImageTaskController, initialGoal = 'Replace the sign', status = worker) {
  const pairWorker = vi.fn(async () => ({ controller: task, status }));
  panel(pairWorker, initialGoal);
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(pairWorker).toHaveBeenCalledWith('pair', expect.any(AbortSignal)));
  return pairWorker;
}

function liveStatus(): HTMLElement {
  const status = screen.getAllByRole('status').find(element => element.getAttribute('aria-live') === 'polite');
  if (!status) throw new Error('The panel live region is missing.');
  return status;
}

it('shows the clean-source advisory and calls the paid override only on an explicit action', async () => {
  const view: GeneralImageTaskView = { ...idle, taskId: 'task', source, phase: 'partial', goal: 'Remove the sticker.',
    notice: { kind: 'needs-clean-source', text: GENERAL_IMAGE_FEASIBILITY_COPY.cleanSource, imageBoundMicros: 150_000 },
    candidates: [candidate], selectedCandidateId: candidate.id };
  const task = controller(view);
  await pairTask(task, view.goal, serviceWorker);
  const override = await screen.findByRole('button', { name: GENERAL_IMAGE_FEASIBILITY_COPY.override });
  expect(screen.getAllByText(GENERAL_IMAGE_FEASIBILITY_COPY.cleanSource).length).toBeGreaterThan(0);
  expect(document.getElementById(override.getAttribute('aria-describedby')!)?.textContent).toContain('$0.15');
  expect(task.correct).not.toHaveBeenCalled();
  expect(task.keep).not.toHaveBeenCalled();
  fireEvent.click(override);
  expect(task.correct).toHaveBeenCalledExactlyOnceWith(GENERAL_IMAGE_FEASIBILITY_COPY.override);
  expect(task.keep).not.toHaveBeenCalled();
});

it('says which part of the request was not done without opening Details', async () => {
  const goal = 'Straighten it and make the colours more vivid.';
  const accepted = { ...candidate, status: 'accepted' as const };
  const task = controller({ ...idle, taskId: 'task', source, phase: 'partial', goal, terminalReason: 'accepted', candidates: [accepted],
    selectedCandidateId: accepted.id, summary: 'Ready to keep. Not done: straighten.', unmet: ['Not done: straighten.'],
    goalCoverage: { state: 'accounted', declined: [], notAddressed: ['straighten'], unclear: [] } });
  await pairTask(task, goal, serviceWorker);
  await waitFor(() => expect(document.querySelector('[data-general-image-left-out]')?.textContent).toBe('Not done: straighten.'));
  expect(document.querySelector('[data-general-image-left-out]')!.closest('details, [hidden], [aria-hidden="true"]')).toBeNull();
});

it('heads the engine view as Image Engine, with the Ask mark and no subtitle', () => {
  render(<GeneralImageTaskPanel initialGoal="" onClose={vi.fn()} pairWorker={vi.fn(async () => null)} readAsset={vi.fn(async () => null)}
    captureCurrentPhoto={vi.fn(async () => null)} />);
  const heading = screen.getByRole('heading', { name: 'Image Engine' });
  expect(heading.textContent).toBe('Image Engine');
  expect(heading.querySelector('[data-ask-mark="true"]')).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.backToAsk }).textContent).toBe('Back to Ask');
});

it('names the on-device upscaler in the panel heading as soon as Ask opens it', () => {
  const photo = createBlankDocument(320, 240, 'Photo');
  act(() => useEditorStore.setState({ document: photo }));
  const pairWorker = vi.fn(async () => null);
  try {
    render(<GeneralImageTaskPanel initialGoal="Upscale this photo 2×" autoStartLocalUpscale
      onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn(async () => null)}
      captureCurrentPhoto={vi.fn(async () => null)} createLocalUpscaleController={() => controller()} />);
    expect(screen.getByRole('heading', { name: `${COPY.title} ${UPSCALE_COPY.start}` })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: COPY.title })).toBeNull();
    expect(pairWorker).not.toHaveBeenCalled();
  } finally { act(() => useEditorStore.setState({ document: null })); }
});

describe('GeneralImageTaskPanel', () => {
  it('forwards only the advertised V5 support-set capability in its distinct library argument', async () => {
    const task = controller();
    const capability = { version: 'general-image-method-support-set-v1' as const, executionRevision: 'sam-support-set-preparation-v1' as const, ready: true, models: [{ modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'fixed' }] };
    methodStore.listProjectMethods.mockReset().mockResolvedValue({ status: 'ready', methods: [], fence: { incarnation: 'i', epoch: 'e' } });
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: { ...worker, methodSupportSet: capability } }))} readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    expect(methodStore.listProjectMethods).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(methodStore.listProjectMethods).toHaveBeenCalledWith('project-1', undefined, capability));
  });

  it('forwards only the actual advertised prepared-reference capability during project-method Start lookup', async () => {
    const task = controller();
    const capability = { version: 'general-image-method-prepared-reference-v1' as const, executionRevision: 'sam-source-reference-preparation-v1' as const, ready: true, models: [] };
    methodStore.listProjectMethods.mockReset().mockResolvedValue({ status: 'ready', methods: [], fence: { incarnation: 'i', epoch: 'e' } });
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: { ...worker, methodPreparedReference: capability } }))} readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    expect(methodStore.listProjectMethods).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(methodStore.listProjectMethods).toHaveBeenCalledWith('project-1', capability));
  });

  it('opens local collection history without pairing or starting execution', () => {
    const onEditCollection = vi.fn(); const pairWorker = vi.fn();
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Local history" onClose={vi.fn()} onEditCollection={onEditCollection} pairWorker={pairWorker} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => null)} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: COLLECTION_COPY.entry }));
    expect(onEditCollection).toHaveBeenCalledWith('', null, 'Local history', undefined);
    expect(pairWorker).not.toHaveBeenCalled();
  });

  it('opens collection intake through the explicit pretask entry and preserves the live goal draft', async () => {
    const task = controller();
    const ready = { ...worker, collection: { version: 'general-image-collection-v1' as const, ready: true } };
    const onEditCollection = vi.fn();
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Initial draft" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} onEditCollection={onEditCollection} pairWorker={vi.fn(async () => ({ controller: task, status: ready }))} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => null)} /></TooltipProvider>);
    expect((screen.getByRole('button', { name: COLLECTION_COPY.entry }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.goal), { target: { value: 'The current collection goal' } });
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    // Busy while pairing: aria-disabled (still focusable) rather than natively disabled; the press is refused until it clears.
    await waitFor(() => expect(screen.getByRole('button', { name: COLLECTION_COPY.entry }).hasAttribute('aria-disabled')).toBe(false));
    expect(onEditCollection).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COLLECTION_COPY.entry }));
    expect(onEditCollection).toHaveBeenCalledWith('pair', 'project-1', 'The current collection goal', ready);
    expect(task.start).not.toHaveBeenCalled();
  });

  it('takes only its own choices at the whole-photo stop, with the hold beside the send alone', async () => {
    const options = [PIXEL_LOCK_COPY.wholePhotoHoldOption, PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption];
    const view = { ...idle, taskId: 'task', phase: 'needs-input' as const, goal: 'Generate an apple here', question: { text: PIXEL_LOCK_COPY.wholePhotoHoldHeadline, detail: PIXEL_LOCK_COPY.wholePhotoHoldBody, options }, summary: '', unmet: [] };
    const task = controller(view);
    await pairTask(task, 'Generate an apple here', serviceWorker);
    await waitFor(() => expect(screen.getByRole('button', { name: PIXEL_LOCK_COPY.wholePhotoHoldOption })).toBeTruthy());
    // No way to type an answer or to send the original words as one.
    expect(screen.queryByRole('button', { name: RECOVERY_COPY.useOriginal })).toBeNull();
    expect(screen.queryByText(RECOVERY_COPY.draftMeaning)).toBeNull();
    expect(screen.queryByLabelText(COPY.answer)).toBeNull();
    // The one paid line sits in the send's row; the choice that sends nothing carries none.
    const send = document.querySelector('[data-general-image-whole-photo-stop="send"]')!;
    const noSend = document.querySelector('[data-general-image-whole-photo-stop="no-send"]')!;
    expect(send.textContent).toMatch(/Send the whole photo.*never more than/iu);
    expect(noSend.textContent).toBe(PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption);
    expect(send.textContent!.match(/never more than/giu)).toHaveLength(1);
    expect(send.textContent).not.toMatch(/ held/u);
    expect(send.closest('section')!.textContent!.endsWith(PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption }));
    await waitFor(() => expect(task.answer).toHaveBeenCalledWith(PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption));
  });

  it('fills the submitted request as an answer draft without answering or changing task authority', async () => {
    const view = { ...idle, taskId: 'task', phase: 'needs-input' as const, goal: 'Keep the blue lettering', question: { text: 'Which lettering should stay?', options: [] }, summary: 'Waiting for direction', unmet: ['Lettering is unclear'] };
    const task = controller(view);
    await pairTask(task, 'An unrelated intake draft');
    expect(screen.getByText(view.goal)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: RECOVERY_COPY.useOriginal }));
    expect((screen.getByLabelText(COPY.answer) as HTMLInputElement).value).toBe(view.goal);
    expect(task.answer).not.toHaveBeenCalled();
    expect(task.start).not.toHaveBeenCalled();
    expect(task.steer).not.toHaveBeenCalled();
    expect(task.proceed).not.toHaveBeenCalled();
    fireEvent.compositionStart(screen.getByLabelText(COPY.answer));
    expect((screen.getByRole('button', { name: COPY.answer }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.compositionEnd(screen.getByLabelText(COPY.answer));
    fireEvent.click(screen.getByRole('button', { name: COPY.answer }));
    expect(task.answer).toHaveBeenCalledWith(view.goal);
  });

  it.each([
    ['repair-failed', LAYER_PROGRAM_COPY.partialDraftDetail],
    ['cannot-meet', LAYER_PROGRAM_COPY.partialDraftEditEffect('No visible shadow under the product.')],
  ] as const)('shows the %s note once and leaves Keep enabled for the partial draft', async (stopReason, note) => {
    const retained = { ...candidate, layerProgram: true as const, review: 'revise' as const, reviewSummary: 'Original finding' };
    const task = controller({
      ...idle, taskId: 'task', phase: 'partial', source, candidates: [retained], selectedCandidateId: retained.id,
      summary: note,
      delivery: { candidateId: retained.id, basis: 'best-effort', source: 'controller', stopReason,
        gate: { pass: true, failures: [], measured: [] }, rank: [] },
    });
    await pairTask(task);
    expect(screen.getAllByRole('status').filter(status => status.textContent === note)).toHaveLength(1);
    expect(screen.queryByText(RESULT_COPY.draftChecking(1))).toBeNull();
    expect(screen.queryByText(RESULT_COPY.criticNotSatisfied(retained.reviewSummary))).toBeNull();
    const keep = screen.getByRole<HTMLButtonElement>('button', { name: COPY.keep });
    expect(keep.disabled).toBe(false);
    expect(task.keep).not.toHaveBeenCalled();
    fireEvent.click(keep);
    await waitFor(() => expect(task.keep).toHaveBeenCalledTimes(1));
  });

  it('separates task blockers and critiques and selects only a current retained working result', async () => {
    const accepted = { ...candidate, review: 'accepted' as const, reviewRevision: 2, summary: 'Retained incumbent' };
    const rejected = { ...candidate, id: 'candidate-2', review: 'revise' as const, reviewSummary: 'The replacement lettering is warped' };
    const view = { ...idle, taskId: 'task', phase: 'partial' as const, intentRevision: 2, source, candidates: [accepted, rejected], selectedCandidateId: rejected.id, incumbentCandidateId: accepted.id, summary: 'The latest attempt stopped', unmet: ['Match the lighting'], error: 'Current worker error' };
    const live = liveController(view);
    await pairTask(live.controller);
    expect(screen.getByText(view.summary)).toBeTruthy();
    expect(within(screen.getByRole('region', { name: RECOVERY_COPY.taskStatus })).getByText(RECOVERY_COPY.safeError)).toBeTruthy();
    expect(screen.queryByText(view.error)).toBeNull();
    expect(screen.getAllByText(rejected.reviewSummary).length).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: RECOVERY_COPY.viewWorking }));
    expect(live.controller.selectCandidate).toHaveBeenCalledWith(accepted.id);
    expect(live.controller.proceed).not.toHaveBeenCalled();
    expect(live.controller.continueAssignment).not.toHaveBeenCalled();
    act(() => live.setView({ ...view, intentRevision: 3 }));
    expect(screen.queryByRole('button', { name: RECOVERY_COPY.viewWorking })).toBeNull();
    expect(screen.getAllByText(COPY.reviewNeedsUpdate).length).toBeGreaterThan(0);
  });

  it('fences original-request draft filling while a task transition is pending', async () => {
    const task = controller({ ...idle, taskId: 'task', phase: 'needs-input', goal: 'Retain detail', transitionPending: true, question: { text: 'Which detail?', options: [] } });
    await pairTask(task);
    const fill = screen.getByRole('button', { name: RECOVERY_COPY.useOriginal }) as HTMLButtonElement;
    expect(fill.disabled).toBe(true);
    fireEvent.click(fill);
    expect((screen.getByLabelText(COPY.answer) as HTMLInputElement).value).toBe('');
    expect(task.answer).not.toHaveBeenCalled();
  });

  it('starts a neutral learning source only on explicit Start with editable criteria and separate ordinary allowances', async () => {
    const task = controller();
    methodStore.listProjectMethods.mockReset().mockResolvedValue({ status: 'ready', methods: [], fence: { incarnation: 'i', epoch: 'e' } });
    const capture = { binding: { documentId: 'learning-doc', revision: 1, generation: 1 }, sourceKey: 'learning-source', asset: source };
    const context = { projectId: 'project-1', goal: 'Recolor', visualRequirements: [{ id: 'keep', text: 'Keep the lettering' }] };
    const validateCurrent = vi.fn(async () => true);
    const seed = { status: 'ready', owner: {} as never, capture, context, isCurrent: () => true, validateCurrent } as Extract<OpenCollectionLearningSourceResult, { status: 'ready' }>;
    const request = collectionLearningRequestGoal(context.goal, context.visualRequirements);
    const onBack = vi.fn();
    const rendered = render(<TooltipProvider><GeneralImageTaskPanel initialGoal={request} collectionHandoff={{ kind: 'develop-method', source: seed }} initialPairingAddress="pair" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} onBackToCollection={onBack} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => null)} /></TooltipProvider>);
    expect(screen.getByText(LEARNING_COPY.ready)).toBeTruthy();
    expect((screen.getByLabelText(SETUP_COPY.goal) as HTMLTextAreaElement).value).toBe(request);
    expect(task.start).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(SETUP_COPY.goal), { target: { value: `${request}\nUse a softer blue` } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    expect(task.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledTimes(1));
    const input = vi.mocked(task.start).mock.calls[0]![0];
    expect(input).toEqual(expect.objectContaining({ goal: `${request}\nUse a softer blue`, assets: [source], binding: capture.binding, sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 1_500_000 }));
    expect(input).not.toHaveProperty('repairContext');
    expect(input).not.toHaveProperty('collectionBinding');
    expect(validateCurrent).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: LEARNING_COPY.back }));
    expect(onBack).toHaveBeenCalledTimes(1);
    rendered.unmount();
    expect(task.dispose).toHaveBeenCalled();
  });

  it.each([[null, 2_000_000], [false, 0]] as const)('offers the image service on a project-seeded request by default (saved preference %s)', async (choice, expectedImageMicros) => {
    if (choice !== null) usePaidImageGenerationPreference.getState().setChoice(choice);
    const task = controller();
    methodStore.listProjectMethods.mockReset().mockResolvedValue({ status: 'ready', methods: [], fence: { incarnation: 'i', epoch: 'e' } });
    const capture = { binding: { documentId: 'learning-doc', revision: 1, generation: 1 }, sourceKey: 'learning-source', asset: source };
    const context = { projectId: 'project-1', goal: 'Recolor', visualRequirements: [{ id: 'keep', text: 'Keep the lettering' }] };
    const seed = { status: 'ready', owner: {} as never, capture, context, isCurrent: () => true, validateCurrent: vi.fn(async () => true) } as Extract<OpenCollectionLearningSourceResult, { status: 'ready' }>;
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal={collectionLearningRequestGoal(context.goal, context.visualRequirements)} collectionHandoff={{ kind: 'develop-method', source: seed }} initialPairingAddress="pair" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: serviceWorker }))} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => null)} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', choice === null);
    expect(task.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledTimes(1));
    expect(vi.mocked(task.start).mock.calls[0]![0]).toEqual(expect.objectContaining({ binding: capture.binding, maxImageCostMicros: expectedImageMicros }));
  });

  it('refuses a stale learning seed and permits only a fresh user capture afterward', async () => {
    const task = controller();
    methodStore.listProjectMethods.mockReset().mockResolvedValue({ status: 'ready', methods: [], fence: { incarnation: 'i', epoch: 'e' } });
    const capture = { binding: { documentId: 'learning-doc', revision: 1, generation: 1 }, sourceKey: 'learning-source', asset: source };
    const seed = { status: 'ready', owner: {} as never, capture, context: { projectId: 'project-1', goal: 'Edit', visualRequirements: [] }, isCurrent: () => true, validateCurrent: vi.fn(async () => false) } as Extract<OpenCollectionLearningSourceResult, { status: 'ready' }>;
    const freshCapture = { ...capture, binding: { documentId: 'fresh-doc', revision: 2, generation: 1 } };
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" collectionHandoff={{ kind: 'develop-method', source: seed }} initialPairingAddress="pair" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => freshCapture)} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(screen.getAllByText(LEARNING_COPY.stale).length).toBeGreaterThan(0));
    expect(task.start).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ binding: freshCapture.binding })));
    expect(seed.validateCurrent).toHaveBeenCalledTimes(1);
  });

  it('keeps individual criteria editable and the historical failure outside the fresh ordinary request', async () => {
    const task = controller();
    methodStore.listProjectMethods.mockReset().mockResolvedValue({ status: 'ready', methods: [], fence: { incarnation: 'i', epoch: 'e' } });
    const capture = { binding: { documentId: 'individual-doc', revision: 1, generation: 1 }, sourceKey: 'original-source', asset: source };
    const context = { projectId: 'project-1', collectionId: 'collection', memberId: 'member', goal: 'Recolor the truck', visualRequirements: [{ id: 'keep', text: 'Keep the lettering' }], recordedFailure: { kind: 'recorded-collection-outcome' as const, outcome: 'unresolved' as const } };
    const seed = { status: 'ready', owner: {} as never, capture, context, isCurrent: () => true, validateCurrent: vi.fn(async () => true) } as Extract<OpenCollectionIndividualSourceResult, { status: 'ready' }>;
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal={context.goal} collectionHandoff={{ kind: 'edit-individually', source: seed }} initialPairingAddress="pair" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => null)} /></TooltipProvider>);
    expect((screen.getByLabelText(SETUP_COPY.goal) as HTMLTextAreaElement).value).toBe(context.goal);
    expect((screen.getByLabelText(INDIVIDUAL_COPY.criteria) as HTMLTextAreaElement).value).toBe('Keep the lettering');
    expect(screen.getByText(INDIVIDUAL_COPY.outcomes.unresolved)).toBeTruthy();
    expect(screen.getByText(INDIVIDUAL_COPY.advisory)).toBeTruthy();
    expect(task.start).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(INDIVIDUAL_COPY.criteria), { target: { value: 'Keep the lettering and wheels' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledTimes(1));
    const input = vi.mocked(task.start).mock.calls[0]![0];
    expect(input).toEqual(expect.objectContaining({ goal: collectionIndividualRequestGoal(context.goal, 'Keep the lettering and wheels'), assets: [source], binding: capture.binding, sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 1_500_000 }));
    expect(input).not.toHaveProperty('repairContext');
    expect(input).not.toHaveProperty('collectionBinding');
    expect(input.goal).not.toContain(INDIVIDUAL_COPY.outcomes.unresolved);
    expect(input.goal).not.toContain(INDIVIDUAL_COPY.advisory);
    expect(screen.getByLabelText(SETUP_COPY.addReference)).toBeTruthy();
  });

  it.each(['develop-method', 'edit-individually'] as const)('clears %s context for a new assignment while preserving Back to Collection', async kind => {
    const first = controller({ ...idle, taskId: 'previous-task', phase: 'stopped', canContinue: true });
    const next = controller();
    methodStore.listProjectMethods.mockReset().mockResolvedValue({ status: 'ready', methods: [], fence: { incarnation: 'i', epoch: 'e' } });
    const previousCapture = { binding: { documentId: 'previous-document', revision: 1, generation: 1 }, sourceKey: 'previous-source', asset: source };
    const isCurrent = vi.fn(() => false); const validateCurrent = vi.fn(async () => false);
    const context = { projectId: 'project-1', collectionId: 'collection', memberId: 'member', goal: 'Previous collection goal', visualRequirements: [{ id: 'keep', text: 'Previous collection criterion' }], recordedFailure: { kind: 'recorded-collection-outcome' as const, outcome: 'unresolved' as const } };
    const seed = { status: 'ready' as const, owner: {} as never, capture: previousCapture, context, isCurrent, validateCurrent };
    const handoff = { kind, source: seed } as GeneralImageCollectionHandoff;
    const freshCapture = { ...previousCapture, binding: { documentId: 'new-document', revision: 1, generation: 2 }, sourceKey: 'new-source', asset: { ...source, id: 'new-source' } };
    const onBack = vi.fn();
    const pairWorker = vi.fn().mockResolvedValueOnce({ controller: first, status: worker }).mockResolvedValueOnce({ controller: next, status: worker });
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal={context.goal} collectionHandoff={handoff} initialPairingAddress="pair" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} onBackToCollection={onBack} pairWorker={pairWorker} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => freshCapture)} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    // A stopped request with nothing keepable loses nothing, so starting over does not ask first; the words stay.
    fireEvent.click(await screen.findByRole('button', { name: COPY.newTask }));
    expect(screen.queryByRole('dialog', { name: COPY.newAssignmentTitle })).toBeNull();
    await waitFor(() => expect(pairWorker).toHaveBeenCalledTimes(2));
    expect((screen.getByLabelText(SETUP_COPY.goal) as HTMLTextAreaElement).value).toBe(context.goal);
    expect(screen.queryByLabelText(INDIVIDUAL_COPY.criteria)).toBeNull();
    expect(screen.queryByText(INDIVIDUAL_COPY.advisory)).toBeNull();
    expect(screen.queryByText(LEARNING_COPY.ready)).toBeNull();
    fireEvent.change(screen.getByLabelText(SETUP_COPY.goal), { target: { value: 'Fresh ordinary goal' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(next.start).toHaveBeenCalledWith(expect.objectContaining({ goal: 'Fresh ordinary goal', assets: [freshCapture.asset], binding: freshCapture.binding })));
    expect(isCurrent).not.toHaveBeenCalled();
    expect(validateCurrent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: LEARNING_COPY.back }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('discloses project method sharing before Start even while the methods panel is closed', () => {
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => null)} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => null)} /></TooltipProvider>);
    expect(screen.getByText(METHODS_COPY.projectDisclosure)).toBeTruthy();
    expect(screen.getByRole('button', { name: METHODS_COPY.open }).getAttribute('aria-expanded')).toBe('false');
  });

  it('automatically admits the latest saved version per method, bounded to eight', async () => {
    const task = controller();
    const version: GeneralImageMethodVersion = { methodId: 'method-00', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null,
      definition: { schema: 'general-image-method-v1', name: 'Backdrop', purpose: 'Treat backdrop', appliesWhen: 'A backdrop is present', excludes: 'Complex occlusion', guidance: 'Protect the subject.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, provenance: { model: 'test', route: 'repair' } };
    const methods = Array.from({ length: 10 }, (_, index) => ({ ...version, methodId: `method-${String(index).padStart(2, '0')}` }));
    const newest = { ...version, version: 2, contentDigest: 'b'.repeat(64) };
    methods.unshift(newest);
    const issuedEvidence = Object.freeze({ methodId: newest.methodId, contentDigest: newest.contentDigest, sourceDigest: 'c'.repeat(64) });
    const unselectedEvidence = Object.freeze({ methodId: 'method-09', contentDigest: version.contentDigest, sourceDigest: 'd'.repeat(64) });
    methodStore.listProjectMethods.mockReset().mockResolvedValue({ status: 'ready', methods, selectedEvidence: [issuedEvidence, unselectedEvidence], fence: { incarnation: 'incarnation', epoch: 'epoch' } });
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: METHODS_COPY.open }));
    chooseSelectOption(await screen.findByRole('combobox', { name: METHODS_COPY.chooseProject }), 'Campaign');
    expect((screen.getByLabelText(METHODS_COPY.automatic) as HTMLInputElement).checked).toBe(true);
    expect(screen.getAllByText(METHODS_COPY.projectDisclosure).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledTimes(1));
    const admitted = vi.mocked(task.start).mock.calls[0]![0].selectedMethods!;
    expect(admitted).toHaveLength(8);
    expect(vi.mocked(task.start).mock.calls[0]![0]).toEqual(expect.objectContaining({ requireInitialPlan: true, selectedMethodEvidence: [issuedEvidence] }));
    expect(vi.mocked(task.start).mock.calls[0]![0].selectedMethodEvidence![0]).toBe(issuedEvidence);
    expect(admitted[0]).toEqual(newest);
    expect(admitted.map(method => method.methodId)).toEqual(Array.from({ length: 8 }, (_, index) => `method-${String(index).padStart(2, '0')}`));
    methods.push({ ...version, methodId: 'method-late' });
    expect(admitted).toHaveLength(8);
    expect(admitted.some(method => method.methodId === 'method-late')).toBe(false);
  });

  it('uses the selected project method only when its project fence is still current', async () => {
    const task = controller();
    const fence = { incarnation: 'incarnation', epoch: 'epoch' };
    const version: GeneralImageMethodVersion = { methodId: 'method-1', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null,
      definition: { schema: 'general-image-method-v1', name: 'Backdrop', purpose: 'Treat backdrop', appliesWhen: 'A backdrop is present', excludes: 'Complex occlusion', guidance: 'Protect the subject.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, provenance: { model: 'test', route: 'repair' } };
    methodStore.listProjectMethods.mockReset().mockResolvedValue({ status: 'ready', methods: [version], fence });
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: METHODS_COPY.open }));
    chooseSelectOption(await screen.findByRole('combobox', { name: METHODS_COPY.chooseProject }), 'Campaign');
    fireEvent.click(screen.getByLabelText(METHODS_COPY.manual));
    fireEvent.click(screen.getByRole('button', { name: METHODS_COPY.load }));
    fireEvent.click(await screen.findByLabelText(METHODS_COPY.select(version.definition.name)));
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ selectedMethods: [version] })));
    expect(methodStore.listProjectMethods).toHaveBeenCalledTimes(2);
  });

  it('freezes the selected project methods while Start validates them', async () => {
    const task = controller();
    const fence = { incarnation: 'incarnation', epoch: 'epoch' };
    const version: GeneralImageMethodVersion = { methodId: 'method-1', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null,
      definition: { schema: 'general-image-method-v1', name: 'Backdrop', purpose: 'Treat backdrop', appliesWhen: 'A backdrop is present', excludes: 'Complex occlusion', guidance: 'Protect the subject.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, provenance: { model: 'test', route: 'repair' } };
    const other: GeneralImageMethodVersion = { ...version, methodId: 'method-2', contentDigest: 'b'.repeat(64), definition: { ...version.definition, name: 'Color' } };
    const result = { status: 'ready' as const, methods: [version, other], fence };
    let finishValidation: ((value: typeof result) => void) | null = null;
    methodStore.listProjectMethods.mockReset().mockResolvedValueOnce(result).mockImplementationOnce(() => new Promise(resolve => { finishValidation = resolve; }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: METHODS_COPY.open }));
    chooseSelectOption(await screen.findByRole('combobox', { name: METHODS_COPY.chooseProject }), 'Campaign');
    fireEvent.click(screen.getByLabelText(METHODS_COPY.manual));
    fireEvent.click(screen.getByRole('button', { name: METHODS_COPY.load }));
    const selected = await screen.findByLabelText(METHODS_COPY.select(version.definition.name)) as HTMLInputElement;
    const unselected = screen.getByLabelText(METHODS_COPY.select(other.definition.name)) as HTMLInputElement;
    fireEvent.click(selected);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    expect(selected.disabled).toBe(true);
    expect(unselected.disabled).toBe(true);
    // Remove stays focusable while Start validates (aria-disabled), but must not change the frozen selection.
    const removeSelected = screen.getByRole('button', { name: METHODS_COPY.remove(version.definition.name) });
    expect(removeSelected.getAttribute('aria-disabled')).toBe('true');
    methodStore.deleteProjectMethod.mockClear();
    removeSelected.focus();
    expect(document.activeElement).toBe(removeSelected);
    fireEvent.click(removeSelected);
    fireEvent.keyDown(removeSelected, { key: 'Enter' });
    fireEvent.keyDown(removeSelected, { key: ' ' });
    fireEvent.keyUp(removeSelected, { key: ' ' });
    fireEvent.click(screen.getByRole('button', { name: METHODS_COPY.remove(other.definition.name) }));
    await act(async () => { await Promise.resolve(); });
    expect(methodStore.deleteProjectMethod).not.toHaveBeenCalled();
    expect(screen.getByLabelText(METHODS_COPY.select(version.definition.name))).toBe(selected);
    selected.click();
    unselected.click();
    expect(selected.checked).toBe(true);
    expect(unselected.checked).toBe(false);
    await waitFor(() => expect(finishValidation).not.toBeNull());
    await act(async () => { (finishValidation as unknown as (value: typeof result) => void)(result); });
    await waitFor(() => expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ selectedMethods: [version] })));
  });

  it('refuses to start with a selected method after its project incarnation changes', async () => {
    const task = controller();
    const version: GeneralImageMethodVersion = { methodId: 'method-1', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null,
      definition: { schema: 'general-image-method-v1', name: 'Backdrop', purpose: 'Treat backdrop', appliesWhen: 'A backdrop is present', excludes: 'Complex occlusion', guidance: 'Protect the subject.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, provenance: { model: 'test', route: 'repair' } };
    methodStore.listProjectMethods.mockReset().mockResolvedValueOnce({ status: 'ready', methods: [version], fence: { incarnation: 'old', epoch: 'epoch' } }).mockResolvedValueOnce({ status: 'ready', methods: [version], fence: { incarnation: 'new', epoch: 'epoch' } });
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: METHODS_COPY.open }));
    chooseSelectOption(await screen.findByRole('combobox', { name: METHODS_COPY.chooseProject }), 'Campaign');
    fireEvent.click(screen.getByLabelText(METHODS_COPY.manual));
    fireEvent.click(screen.getByRole('button', { name: METHODS_COPY.load }));
    fireEvent.click(await screen.findByLabelText(METHODS_COPY.select(version.definition.name)));
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    expect(await screen.findByText(METHODS_COPY.selectionChanged)).toBeTruthy();
    expect(task.start).not.toHaveBeenCalled();
  });
  it('does not capture or pair until an explicit setup action', () => {
    const captureCurrentPhoto = vi.fn(async () => null);
    const pairWorker = vi.fn(async () => ({ controller: controller(), status: worker }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    expect(captureCurrentPhoto).not.toHaveBeenCalled();
    expect(pairWorker).not.toHaveBeenCalled();
    expect((screen.getByLabelText(SETUP_COPY.goal) as HTMLTextAreaElement).value).toBe('Replace the sign');
  });

  it('keeps task progress and activity hidden until a task has started', async () => {
    await pairTask(controller());
    expect(screen.queryByLabelText('Task Progress')).toBeNull();
    expect(screen.queryByLabelText(LEDGER_COPY.activity)).toBeNull();
  });

  it('captures only on selection and starts with the captured binding after explicit pairing', async () => {
    const task = controller();
    const captureCurrentPhoto = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 2, generation: 4 }, sourceKey: null, asset: source }));
    const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledWith('editable', expect.any(AbortSignal)));
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalledWith('pair', expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ goal: 'Replace the sign', assets: [source], binding: { documentId: 'doc', revision: 2, generation: 4 }, sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 1_500_000 })));
    expect(vi.mocked(task.start).mock.calls[0]![0]).not.toHaveProperty('requireInitialPlan');
  });

  it('submits an edited model allowance separately from the image-service allowance', async () => {
    const task = controller();
    await pairTask(task, 'Replace the sign', { ...worker, imageService: { provider: 'openai', model: 'image-model', maxCostMicrosPerCall: 500_000, executionRevision: 'openai-image-png-v6' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByRole('spinbutton', { name: SETUP_COPY.maximumModelCost }), { target: { value: '3.25' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: SETUP_COPY.maximumCost }), { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ maxModelCostMicros: 3_250_000, maxImageCostMicros: 1_500_000 })));
  });

  it('explains when the selected model allowance cannot reserve an initial request', async () => {
    const task = controller();
    await pairTask(task);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByRole('spinbutton', { name: SETUP_COPY.maximumModelCost }), { target: { value: '0' } });
    expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(COPY.modelAllowanceRequired('$0.21'))).toBeTruthy();
    expect(task.start).not.toHaveBeenCalled();
  });

  it('requires a fresh capture when the current selection treatment changes', async () => {
    const task = controller();
    const captureCurrentPhoto = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 2, generation: 4 }, sourceKey: null, asset: source, selectionMask: { ...source, id: 'selection', role: 'mask' as const } }));
    const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledWith('editable', expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole('radio', { name: SETUP_COPY.selectionProtected }));
    expect(screen.getByText(SETUP_COPY.selectionRecapture)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalledOnce());
    expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(true);
  });

  it.each([
    ['editable', SETUP_COPY.selectionEditable, [255, 0, 128], [128, 0, 0]],
    ['protected', SETUP_COPY.selectionProtected, [0, 255, 127], [0, 255, 0]],
  ] as const)('admits the captured %s selection intersected with an earlier imported mask', async (selectionMode, label, selectionAlpha, expectedAlpha) => {
    const image: GeneralImageAsset = { ...source, width: 3, rgbaBase64: btoa(String.fromCharCode(...[0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255])) };
    const maskBytes = (alpha: readonly number[]) => btoa(String.fromCharCode(...alpha.flatMap(value => [255, 255, 255, value])));
    const imported: GeneralImageAsset = { id: 'uploaded-mask', name: 'Imported.png', role: 'mask', width: 3, height: 1, rgbaBase64: maskBytes([128, 255, 0]) };
    const selection: GeneralImageAsset = { id: 'selection', name: 'Selection', role: 'mask', width: 3, height: 1, rgbaBase64: maskBytes(selectionAlpha) };
    const task = controller();
    const captureCurrentPhoto = vi.fn(async (mode: 'ignore' | 'editable' | 'protected') => ({ binding: { documentId: 'doc', revision: 2, generation: 4 }, sourceKey: 'key', asset: image, ...(mode === 'ignore' ? {} : { selectionMask: selection }) }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit the subject" onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))}
      readAsset={vi.fn(async () => imported)} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.addMask), { target: { files: [new File(['mask'], 'Imported.png', { type: 'image/png' })] } });
    await screen.findByText(/Imported\.png/);
    fireEvent.click(screen.getByRole('radio', { name: label }));
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledWith(selectionMode, expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledOnce());
    const admitted = vi.mocked(task.start).mock.calls[0]![0].assets;
    expect(admitted.map(asset => asset.role)).toEqual(['source', 'mask']);
    expect(admitted[1]!.id).toBe(imported.id);
    const pixels = decodeGeneralImagePixels(admitted[1]!)!;
    expect([pixels[3], pixels[7], pixels[11]]).toEqual(expectedAlpha);
    expect(decodeGeneralImagePixels(imported)![3]).toBe(128);
    fireEvent.click(screen.getByRole('radio', { name: SETUP_COPY.selectionIgnore }));
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledWith('ignore', expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledTimes(2));
    expect(vi.mocked(task.start).mock.calls[1]![0].assets).toEqual([image, imported]);
    fireEvent.click(screen.getAllByRole('button', { name: SETUP_COPY.remove })[0]!);
    expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(true);
    const replacement = { ...image, name: 'New photo.png' };
    captureCurrentPhoto.mockResolvedValueOnce({ binding: { documentId: 'other-doc', revision: 1, generation: 5 }, sourceKey: 'other-key', asset: replacement });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/New photo\.png/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledTimes(3));
    expect(vi.mocked(task.start).mock.calls[2]![0].assets).toEqual([replacement, imported]);
  });

  it('retains captured protection when an uploaded mask is removed and drops it after a whole-image recapture', async () => {
    const image: GeneralImageAsset = { ...source, width: 2, rgbaBase64: btoa(String.fromCharCode(...[0, 0, 0, 255, 0, 0, 0, 255])) };
    const selection: GeneralImageAsset = { id: 'selection', name: 'Selection', role: 'mask', width: 2, height: 1, rgbaBase64: btoa(String.fromCharCode(...[255, 255, 255, 0, 255, 255, 255, 255])) };
    const imported: GeneralImageAsset = { ...selection, id: 'uploaded-mask', name: 'Imported.png' };
    const task = controller();
    const captureCurrentPhoto = vi.fn(async (mode: 'ignore' | 'editable' | 'protected') => ({ binding: { documentId: 'doc', revision: 2, generation: 4 }, sourceKey: 'key', asset: image, ...(mode === 'ignore' ? {} : { selectionMask: selection }) }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit the subject" onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))}
      readAsset={vi.fn(async () => imported)} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.addMask), { target: { files: [new File(['mask'], 'Imported.png', { type: 'image/png' })] } });
    await screen.findByText(/Imported\.png/);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.click(screen.getAllByRole('button', { name: SETUP_COPY.remove })[1]!);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledTimes(1));
    expect(vi.mocked(task.start).mock.calls[0]![0].assets).toEqual([image, selection]);
    fireEvent.click(screen.getByRole('radio', { name: SETUP_COPY.selectionIgnore }));
    expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledWith('ignore', expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledTimes(2));
    expect(vi.mocked(task.start).mock.calls[1]![0].assets).toEqual([image]);
  });

  it('aborts a pending capture when the panel closes', async () => {
    let capturedSignal: AbortSignal | null = null;
    const captureCurrentPhoto = vi.fn((_selection: 'ignore' | 'editable' | 'protected', signal: AbortSignal) => { capturedSignal = signal; return new Promise<null>(() => {}); });
    const rendered = render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" onClose={vi.fn()} pairWorker={vi.fn(async () => null)} readAsset={vi.fn(async () => null)} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledOnce());
    rendered.unmount();
    expect((capturedSignal as AbortSignal | null)?.aborted).toBe(true);
  });

  it('invalidates the previous source when a requested recapture fails', async () => {
    const task = controller();
    const captureCurrentPhoto = vi.fn()
      .mockResolvedValueOnce({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'key', asset: source })
      .mockResolvedValueOnce(null);
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))} readAsset={vi.fn(async () => null)} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByText(/Photo\.png/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(true));
    expect(task.start).not.toHaveBeenCalled();
  });

  it('keeps an imported mask and refuses a source capture with different dimensions', async () => {
    const task = controller();
    const imported: GeneralImageAsset = { id: 'uploaded-mask', name: 'Imported.png', role: 'mask', width: 2, height: 1, rgbaBase64: btoa(String.fromCharCode(...[255, 255, 255, 0, 255, 255, 255, 255])) };
    const captureCurrentPhoto = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'key', asset: source }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task, status: worker }))} readAsset={vi.fn(async () => imported)} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.addMask), { target: { files: [new File(['mask'], 'Imported.png', { type: 'image/png' })] } });
    await screen.findByText(/Imported\.png/);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getAllByText(COPY.maskDimensions).length).toBeGreaterThan(0));
    expect(screen.getByText(/Imported\.png/)).toBeTruthy();
    expect(task.start).not.toHaveBeenCalled();
  });

  it('shows the fixed worker-update error for an incompatible paired worker', async () => {
    panel(vi.fn(async (): Promise<never> => { throw new GeneralImageWorkerUpdateRequiredError(); }));
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getAllByText(COPY.workerUpdateRequired).length).toBeGreaterThan(0));
  });

  it('disposes a late paired controller when its pairing address changes', async () => {
    let resolvePair: ((value: Readonly<{ controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }>) => void) | undefined;
    const late = controller();
    panel(vi.fn(() => new Promise<Readonly<{ controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }>>(resolve => { resolvePair = resolve; })));
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'first' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'second' } });
    resolvePair?.({ controller: late, status: worker });
    await waitFor(() => expect(late.dispose).toHaveBeenCalledOnce());
  });

  it('moves focus to Cancel, then resets and focuses the kept words after New Request confirmation', async () => {
    // A queued direction would be lost, so starting over asks first.
    const first = liveController({ ...idle, taskId: 'task-1', phase: 'stopped', canContinue: true, pendingDirection: { text: 'Warmer', queuedAt: 1 } });
    const pairWorker = vi.fn()
      .mockResolvedValueOnce({ controller: first.controller, status: worker })
      .mockResolvedValueOnce({ controller: controller(), status: worker });
    panel(pairWorker);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.newTask })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: COPY.newTask }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.cancel })));
    fireEvent.click(screen.getByRole('button', { name: COPY.newAssignmentConfirm }));
    await waitFor(() => expect((screen.getByLabelText(SETUP_COPY.goal) as HTMLTextAreaElement).value).toBe('Replace the sign'));
    // The request from Ask is now the person's to edit: the box is open, not quoted.
    expect(screen.getByRole('textbox', { name: SETUP_COPY.goal })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(SETUP_COPY.goal)));
  });

  it('says what failed and offers Try Again, which repeats exactly what Start sent beside the sharing sentence', async () => {
    const task = liveController(idle);
    await pairTask(task.controller);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));
    act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'failed', source, terminalReason: 'provider-unavailable', error: 'The planner request failed: RAW_WORKER_TEXT' }));
    // The cause in one closed sentence, then the next step; no status headings, and the raw text stays in Activity.
    const status = screen.getByRole('region', { name: RECOVERY_COPY.taskStatus });
    expect(within(status).getByText(GENERAL_IMAGE_FAILURE_CAUSE_COPY['provider-unavailable']!)).toBeTruthy();
    expect(within(status).getByText(RECOVERY_COPY.guidance.failed)).toBeTruthy();
    expect(within(status).queryAllByRole('heading')).toHaveLength(0);
    expect(within(status).queryByText(/RAW_WORKER_TEXT/)).toBeNull();
    const actions = screen.getByRole('region', { name: FAILURE_COPY.title });
    expect(within(actions).getByText(RECOVERY_COPY.retrySharing('openai / test'), { exact: false })).toBeTruthy();
    expect(within(actions).queryByText(/RAW_WORKER_TEXT/)).toBeNull();
    const retry = within(actions).getByRole('button', { name: ACTION_COPY.tryAgain });
    expect(within(actions).getAllByRole('button').map(button => button.textContent)).toEqual([ACTION_COPY.tryAgain, FAILURE_COPY.download]);
    fireEvent.click(retry);
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(task.controller.start).mock.calls.map(call => call[0]);
    expect(second).toEqual(first);
    expect(second!.assets[0]).toBe(first!.assets[0]);
  });

  it('keeps storage errors out of spending warnings and announcements', async () => {
    const raw = 'RAW_PRIVATE_STORAGE_ERROR 409';
    const task = liveController({ ...idle, ledgerState: 'locked', ledgerMessage: raw, error: raw });
    await pairTask(task.controller);
    expect(document.body.textContent).not.toContain(raw);
    expect(liveStatus().textContent).not.toContain(raw);
    expect(screen.getAllByText(COPY.spendLedgerLocked).length).toBeGreaterThan(0);
  });

  it('does not claim nothing was sent when spending records become unreadable after a request', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'failed', ledgerState: 'unreadable', ledgerMessage: 'RAW_RECORD_ERROR', imageCostMicros: 100_000 });
    await pairTask(task.controller);
    expect(screen.getAllByText(COPY.spendLedgerUnreadable).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('RAW_RECORD_ERROR');
    expect(COPY.spendLedgerUnreadable).not.toMatch(/nothing was sent/i);
  });

  it('offers no Try Again when the panel did not start the request or the cause needs a change first', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'failed', source, terminalReason: 'provider-unavailable' });
    await pairTask(task.controller);
    expect(screen.queryByRole('button', { name: ACTION_COPY.tryAgain })).toBeNull();
    expect(screen.getByText(RECOVERY_COPY.guidance.failedFresh)).toBeTruthy();
    const started = liveController(idle);
    cleanup();
    await pairTask(started.controller);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(started.controller.start).toHaveBeenCalledTimes(1));
    act(() => started.setView({ ...idle, taskId: 'task-1', phase: 'failed', source, terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-auth' }));
    expect(screen.queryByRole('button', { name: ACTION_COPY.tryAgain })).toBeNull();
    expect(screen.getByText(RECOVERY_COPY.guidance.modelRefusal['provider-auth'])).toBeTruthy();
    act(() => started.setView({ ...idle, taskId: 'task-1', phase: 'failed', source, terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-rate-limited' }));
    expect(screen.getByRole('button', { name: ACTION_COPY.tryAgain })).toBeTruthy();
    expect(screen.getByText(RECOVERY_COPY.guidance.modelRefusal['provider-rate-limited'])).toBeTruthy();
  });

  it('presents a busy model service before any result as could-not-finish: the cause once, then waiting and Try Again', async () => {
    const task = liveController(idle);
    await pairTask(task.controller);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));
    // As the controller ends a refused planner turn: phase `partial`, the sentence as summary and as an unmet item.
    const busy = MODEL_ROUTING_COPY.refusal['provider-rate-limited'];
    act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'partial', source, terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-rate-limited', summary: busy, unmet: [busy] }));
    const header = document.querySelector('[data-general-image-task="true"] > header')!;
    expect(header.textContent).toContain(GENERAL_IMAGE_STATUS_COPY.failed);
    expect(header.textContent).not.toContain(GENERAL_IMAGE_STATUS_COPY.partial);
    // The controller's phase is unchanged; only the presentation reads it as could-not-finish.
    expect(document.querySelector('[data-general-image-task="true"]')!.getAttribute('data-general-image-phase')).toBe('partial');
    const status = screen.getByRole('region', { name: RECOVERY_COPY.taskStatus });
    expect(within(status).getAllByText(busy)).toHaveLength(1);
    expect(within(status).queryByText(RECOVERY_COPY.taskSummary)).toBeNull();
    expect(within(status).queryByText(RECOVERY_COPY.unmet)).toBeNull();
    const guidance = within(status).getByText(RECOVERY_COPY.guidance.modelRefusal['provider-rate-limited']);
    expect(within(status).getByText(busy).compareDocumentPosition(guidance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const retry = within(screen.getByRole('region', { name: FAILURE_COPY.title })).getByRole('button', { name: ACTION_COPY.tryAgain });
    fireEvent.click(retry);
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(2));
  });

  it('starts over at once when nothing would be lost, keeping the words but not the photo', async () => {
    const first = liveController({ ...idle, taskId: 'task-1', phase: 'failed', source, candidates: [{ ...candidate, hardChecks: 'failed' }] });
    const pairWorker = vi.fn()
      .mockResolvedValueOnce({ controller: first.controller, status: worker })
      .mockResolvedValueOnce({ controller: controller(), status: worker });
    panel(pairWorker);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.newTask }));
    expect(screen.queryByRole('dialog', { name: COPY.newAssignmentTitle })).toBeNull();
    await waitFor(() => expect(pairWorker).toHaveBeenCalledTimes(2));
    await waitFor(() => expect((screen.getByRole('textbox', { name: SETUP_COPY.goal }) as HTMLTextAreaElement).value).toBe('Replace the sign'));
    // The photo is captured again by the person's own action.
    expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(COPY.noSource)).toBeTruthy();
  });

  it('asks before starting over while a result that passed its checks is not kept', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'partial', source, candidates: [candidate], selectedCandidateId: candidate.id });
    await pairTask(task.controller);
    fireEvent.click(screen.getByRole('button', { name: COPY.newTask }));
    expect(screen.getByRole('dialog', { name: COPY.newAssignmentTitle })).toBeTruthy();
  });

  it('unlocks hold and direction after admission while the start promise remains pending', async () => {
    const task = liveController(idle);
    let finish!: () => void;
    vi.mocked(task.controller.start).mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    await pairTask(task.controller);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    expect(task.controller.start).toHaveBeenCalledTimes(1);
    await act(async () => { task.setView({ ...idle, taskId: 'task-1', phase: 'planning' }); });
    const hold = screen.getByRole('button', { name: PROGRESS_COPY.pauseAfterDraft });
    expect(hold.hasAttribute('disabled')).toBe(false);
    fireEvent.click(hold);
    expect(task.controller.hold).toHaveBeenCalledTimes(1);
    const direction = screen.getByLabelText(ACTION_COPY.direction) as HTMLInputElement;
    fireEvent.change(direction, { target: { value: 'Keep the lettering crisp' } });
    fireEvent.submit(direction.closest('form')!);
    expect(task.controller.steer).toHaveBeenCalledWith('Keep the lettering crisp');
    await act(async () => { finish(); });
  });

  it('does not let an old start completion unlock a new pending start', async () => {
    const first = liveController(idle);
    const second = liveController(idle);
    let finishFirst!: () => void;
    let finishSecond!: () => void;
    vi.mocked(first.controller.start).mockImplementation(() => new Promise<void>(resolve => { finishFirst = resolve; }));
    vi.mocked(second.controller.start).mockImplementation(() => new Promise<void>(resolve => { finishSecond = resolve; }));
    const pairWorker = vi.fn().mockResolvedValueOnce({ controller: first.controller, status: worker }).mockResolvedValueOnce({ controller: second.controller, status: worker });
    panel(pairWorker);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await act(async () => { first.setView({ ...idle, taskId: 'task-1', phase: 'planning' }); });
    fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
    await act(async () => { first.setView({ ...idle, taskId: 'task-1', phase: 'stopped' }); });
    fireEvent.click(screen.getByRole('button', { name: COPY.newTask }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByLabelText(SETUP_COPY.goal)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.goal), { target: { value: 'Edit again' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await act(async () => { finishFirst(); });
    expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(true);
    expect(second.controller.start).toHaveBeenCalledTimes(1);
    await act(async () => { second.setView({ ...idle, taskId: 'task-2', phase: 'planning' }); });
    expect(screen.getByRole('button', { name: PROGRESS_COPY.pauseAfterDraft }).hasAttribute('disabled')).toBe(false);
    await act(async () => { finishSecond(); });
  });

  it('retains a refused steering draft and announces the refusal', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'planning' });
    await pairTask(task.controller);
    const direction = screen.getByLabelText(ACTION_COPY.direction) as HTMLInputElement;
    fireEvent.change(direction, { target: { value: 'Keep the lettering crisp' } });
    fireEvent.submit(direction.closest('form')!);
    expect(task.controller.steer).toHaveBeenCalledWith('Keep the lettering crisp');
    expect(direction.value).toBe('Keep the lettering crisp');
    expect(screen.getAllByText(COPY.directionRefused).length).toBeGreaterThan(0);
  });

  it.each([
    ['started', COPY.directionStartedNotice],
    ['queued', COPY.directionQueuedNotice],
    ['replaced', COPY.directionReplacedNotice],
  ] as const)('announces a %s steering direction truthfully', async (outcome, notice) => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'planning' });
    vi.mocked(task.controller.steer).mockReturnValue(outcome);
    await pairTask(task.controller);
    const direction = screen.getByLabelText(ACTION_COPY.direction);
    fireEvent.change(direction, { target: { value: 'Use the warmer revision' } });
    fireEvent.submit(direction.closest('form')!);
    expect(liveStatus().textContent).toContain(notice);
  });

  it('keeps a truthful immediate snapshot when steering starts work', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'planning' });
    vi.mocked(task.controller.steer).mockImplementation(() => {
      task.setView({ ...task.controller.getSnapshot(), intentRevision: 1 });
      return 'started';
    });
    await pairTask(task.controller);
    const direction = screen.getByLabelText(ACTION_COPY.direction);
    fireEvent.change(direction, { target: { value: 'Begin the correction now' } });
    fireEvent.submit(direction.closest('form')!);
    await waitFor(() => expect(liveStatus().textContent).toContain(GENERAL_IMAGE_STATUS_COPY.planning));
    expect(liveStatus().textContent).not.toContain(COPY.directionQueuedNotice);
    expect((direction as HTMLInputElement).value).toBe('');
  });

  it('forwards a terminal pending direction through Continue Assignment', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'stopped', canContinue: true });
    await pairTask(task.controller);
    const direction = screen.getByLabelText(COPY.continuationDirection);
    fireEvent.change(direction, { target: { value: 'Make the replacement smaller' } });
    fireEvent.submit(direction.closest('form')!);
    await waitFor(() => expect(task.controller.continueAssignment).toHaveBeenCalledWith('Make the replacement smaller'));
  });

  it('names an expired or exhausted refusal factually and keeps the draft', async () => {
    const expiring = liveController({ ...idle, taskId: 'task-1', phase: 'planning' });
    vi.mocked(expiring.controller.steer).mockImplementation(() => { expiring.setView({ ...expiring.controller.getSnapshot(), phase: 'expired', canContinue: true }); return 'refused'; });
    await pairTask(expiring.controller);
    const draft = screen.getByLabelText(ACTION_COPY.direction) as HTMLInputElement;
    fireEvent.change(draft, { target: { value: 'Keep the lettering crisp' } });
    fireEvent.submit(draft.closest('form')!);
    await waitFor(() => expect(liveStatus().textContent).toContain(COPY.directionExpired));
    expect((screen.getByLabelText(COPY.continuationDirection) as HTMLInputElement).value).toBe('Keep the lettering crisp');
    // The kept draft is a direction, so the box's one button continues in it (ENGINEPANEL).
    expect(screen.getByRole('button', { name: ACTION_COPY.continueWithDirection })).toBeTruthy();
    cleanup();

    const exhausted = liveController({ ...idle, taskId: 'task-2', phase: 'partial', modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls });
    await pairTask(exhausted.controller);
    const direction = screen.getByLabelText(ACTION_COPY.direction) as HTMLInputElement;
    fireEvent.change(direction, { target: { value: 'Keep the lettering crisp' } });
    fireEvent.submit(direction.closest('form')!);
    expect(exhausted.controller.steer).toHaveBeenCalledWith('Keep the lettering crisp');
    await waitFor(() => expect(liveStatus().textContent).toContain(COPY.directionOutOfModelCalls));
    expect(direction.value).toBe('Keep the lettering crisp');
  });

  it('clears a refused direction error before continuing without erasing a newer task error', async () => {
    let resolveContinuation: (() => void) | undefined;
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'planning' });
    vi.mocked(task.controller.continueAssignment).mockImplementation(() => new Promise<void>(resolve => { resolveContinuation = resolve; }));
    await pairTask(task.controller);
    const direction = screen.getByLabelText(ACTION_COPY.direction) as HTMLInputElement;
    fireEvent.change(direction, { target: { value: 'Keep the original background' } });
    fireEvent.submit(direction.closest('form')!);
    expect(screen.getAllByText(COPY.directionRefused).length).toBeGreaterThan(0);
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), phase: 'expired', canContinue: true }); });
    const continuation = screen.getByLabelText(COPY.continuationDirection) as HTMLInputElement;
    fireEvent.submit(continuation.closest('form')!);
    await waitFor(() => expect(task.controller.continueAssignment).toHaveBeenCalledWith('Keep the original background'));
    expect(screen.queryByText(COPY.directionRefused)).toBeNull();
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), taskId: 'task-2', phase: 'planning', canContinue: false, error: 'New task error.' }); });
    expect(liveStatus().textContent).toContain(RECOVERY_COPY.safeError);
    await act(async () => { resolveContinuation?.(); });
    expect(liveStatus().textContent).toContain(RECOVERY_COPY.safeError);
    expect(screen.queryByText(COPY.directionRefused)).toBeNull();
    expect(continuation.value).toBe('');
  });

  it.each([
    ['worker-unavailable', COPY.pairAgain],
    ['worker-changed', COPY.pairAgain],
    ['publication-uncertain', COPY.newTask],
    ['retirement-failed', COPY.pairAgain],
  ] as const)('offers %s recovery without opening Details', async (kind, label) => {
    const task = controller({ ...idle, taskId: 'task-1', phase: 'failed', source, notice: { kind, text: 'RAW_ENGINE_NOTICE' } });
    await pairTask(task);
    const action = within(screen.getByRole('region', { name: FAILURE_COPY.title })).getByRole('button', { name: label });
    expect(action.closest('details')).toBeNull();
    expect(document.body.textContent).not.toContain('RAW_ENGINE_NOTICE');
    expect(task.start).not.toHaveBeenCalled();
  });

  it('offers pairing instead of retry for a lost worker transport', async () => {
    const connection = vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'interrupted', worker: null, needsReconnect: true });
    const task = controller({ ...idle, taskId: 'task-1', phase: 'failed', source, terminalReason: 'provider-unavailable', error: 'RAW_TRANSPORT_ERROR' });
    try {
      const pairWorker = await pairTask(task);
      const recovery = screen.getByRole('region', { name: FAILURE_COPY.title });
      expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(RECOVERY_COPY.guidance.workerDisconnected);
      expect(within(recovery).queryByRole('button', { name: ACTION_COPY.tryAgain })).toBeNull();
      fireEvent.click(within(recovery).getByRole('button', { name: COPY.pairAgain }));
      await waitFor(() => expect(pairWorker).toHaveBeenCalledTimes(2));
      expect(task.start).not.toHaveBeenCalled();
      expect(document.body.textContent).not.toContain('RAW_TRANSPORT_ERROR');
    } finally { connection.mockRestore(); }
  });

  it('downloads a local receipt with usage and closed failure codes when the model rejects a request', async () => {
    const privateText = 'PRIVATE_TEXT_SENTINEL';
    const taskId = '761ca7c7-d380-41eb-9847-c793b9ab8f22';
    const task = controller({
      ...idle, taskId, goal: privateText, phase: 'partial', source, error: privateText,
      terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-rejected',
      modelReceipts: [{ taskId, intentEpoch: 0, policyId: privateText, route: 'routine', model: privateText, reservedMicros: 100, usage: null }],
      imageReceipts: [{ chargedMicros: 0, costStatus: 'reported', upstreamFailure: { httpStatus: 403, message: privateText } }],
    });
    const download = vi.spyOn(exportFiles, 'saveTextFile').mockImplementation(() => {});
    try {
      await pairTask(task);
      const action = screen.getByRole('button', { name: FAILURE_COPY.download, hidden: true });
      expect(action.closest('details')?.open).toBe(false);
      expect(download).not.toHaveBeenCalled();
      fireEvent.click(action);
      expect(download).toHaveBeenCalledTimes(1);
      const [name, body, type] = download.mock.calls[0]!;
      expect(name).toBe('image-engine-diagnostic.json');
      expect(type).toBe('application/json');
      expect(JSON.parse(body)).toMatchObject({
        version: 'request-receipt-v1', taskId, phase: 'partial', modelRefusal: 'provider-rejected',
        modelReceipts: [{ route: 'routine', reservedMicros: 100, estimatedCostMicros: null }],
        imageReceipts: [{ chargedMicros: 0, httpStatus: 403 }],
      });
      for (const excluded of [privateText, source.name, source.rgbaBase64]) expect(body).not.toContain(excluded);
      expect(task.keep).not.toHaveBeenCalled();
      expect(task.start).not.toHaveBeenCalled();
    } finally { download.mockRestore(); }
  });

  it.each([
    ['failed', 'invalid-proposal', GENERAL_IMAGE_FAILURE_CAUSE_COPY['invalid-proposal']],
    ['failed', 'invalid-receipt', GENERAL_IMAGE_FAILURE_CAUSE_COPY['invalid-receipt']],
    ['expired', 'expired', RESULT_COPY.timeExpired],
    ['unsupported', 'planner-unsupported', RESULT_COPY.unsupportedWithoutImageService],
    // The fixture's engine allows $0.25 per image, below what a whole-photo call needs: the line says so.
    ['unsupported with the image service', 'planner-unsupported', PIXEL_LOCK_COPY.wholePhotoEngineLimit('$1.50', '$0.25')],
  ] as const)('explains a %s request above Details', async (label, terminalReason, cause) => {
    const phase = label === 'unsupported with the image service' ? 'unsupported' : label;
    const task = controller({ ...idle, taskId: 'task-1', phase, source, terminalReason, error: 'RAW_WORKER_ERROR' });
    await pairTask(task, 'Replace the sign', label === 'unsupported with the image service' ? serviceWorker : worker);
    const recovery = screen.getByRole('region', { name: FAILURE_COPY.title });
    expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(cause);
    expect(within(recovery).getByRole('button', { name: 'Change the Request' }).closest('details')).toBeNull();
    expect(screen.queryByText('RAW_WORKER_ERROR')).toBeNull();
  });

  it('gives a timeout a next step the panel can perform', async () => {
    const task = liveController(idle);
    await pairTask(task.controller);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));
    act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'partial', source, modelRefusalCause: 'turn-deadline' }));
    expect(document.body.textContent).not.toMatch(/choose another model/i);
    expect(screen.getByRole('button', { name: ACTION_COPY.tryAgain }).closest('details')).toBeNull();
  });

  it.each([
    ['heal', FAILURE_COPY.keepAndHeal],
    ['clone', FAILURE_COPY.keepAndClone],
  ] as const)('keeps a partial draft once, activates %s and undoes the same command', async (tool, label) => {
    const before = useEditorStore.getState();
    const photo = createBlankDocument(32, 24, 'Photo');
    act(() => {
      useEditorStore.setState({ document: photo, activeTool: 'move' });
      useEditorStore.getState().clearHistory();
    });
    const view: GeneralImageTaskView = { ...idle, taskId: 'task-1', phase: 'partial', source, candidates: [candidate], selectedCandidateId: candidate.id };
    const task = liveController(view);
    vi.mocked(task.controller.keep).mockImplementation(async () => {
      useEditorStore.getState().addLayer({ name: 'Kept result' });
      const editor = useEditorStore.getState();
      task.setView({ ...view, phase: 'published' });
      return { status: 'published', layerId: editor.activeLayerId!, sourceKey: null, form: 'overlay',
        binding: { documentId: photo.id, revision: editor.document!.revision, generation: 1 }, historyEntryId: 'kept' };
    });
    try {
      await pairTask(task.controller);
      const recovery = screen.getByRole('region', { name: FAILURE_COPY.title });
      const action = within(recovery).getByRole('button', { name: label });
      expect(action.closest('details')).toBeNull();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().activeTool).toBe('move');
      expect(task.controller.keep).not.toHaveBeenCalled();
      fireEvent.click(action);
      await waitFor(() => expect(useEditorStore.getState().activeTool).toBe(tool));
      expect(task.controller.keep).toHaveBeenCalledExactlyOnceWith('human');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: COPY.undoKeep }));
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().document).toEqual(photo);
    } finally {
      act(() => useEditorStore.setState({ document: before.document, history: before.history, activeTool: before.activeTool, activeLayerId: before.activeLayerId }));
    }
  });

  it.each(['cancelled', 'published'] as const)('leaves the current tool selected when Keep returns %s without a History command', async status => {
    const before = useEditorStore.getState();
    const photo = createBlankDocument(32, 24, 'Photo');
    act(() => useEditorStore.setState({ document: photo, activeTool: 'move' }));
    const task = controller({ ...idle, taskId: 'task-1', phase: 'partial', source, candidates: [candidate], selectedCandidateId: candidate.id });
    if (status === 'published') vi.mocked(task.keep).mockResolvedValue({
      status, layerId: 'missing-kept-layer', sourceKey: null, form: 'overlay',
      binding: { documentId: photo.id, revision: photo.revision, generation: 1 }, historyEntryId: 'missing-history-command',
    });
    try {
      await pairTask(task);
      await act(async () => fireEvent.click(screen.getByRole('button', { name: FAILURE_COPY.keepAndHeal })));
      expect(task.keep).toHaveBeenCalledTimes(1);
      expect(useEditorStore.getState().activeTool).toBe('move');
      expect(useEditorStore.getState().history).toBe(before.history);
    } finally { act(() => useEditorStore.setState({ document: before.document, activeTool: before.activeTool })); }
  });

  it('keeps recovery off healthy requests and withholds tool handoffs when a partial draft fails its checks', async () => {
    const before = useEditorStore.getState();
    act(() => useEditorStore.setState({ document: createBlankDocument(32, 24, 'Photo') }));
    const draft: GeneralImageTaskView = { ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [candidate], selectedCandidateId: candidate.id };
    const task = liveController(draft);
    try {
      await pairTask(task.controller);
      expect(screen.queryByRole('region', { name: FAILURE_COPY.title })).toBeNull();
      act(() => task.setView({ ...draft, phase: 'partial', selectedKeepCheck: 'failed' }));
      expect(screen.getByRole('region', { name: FAILURE_COPY.title })).toBeTruthy();
      expect(screen.queryByRole('button', { name: FAILURE_COPY.keepAndHeal })).toBeNull();
      expect(screen.queryByRole('button', { name: FAILURE_COPY.keepAndClone })).toBeNull();
      expect(task.controller.keep).not.toHaveBeenCalled();
    } finally { act(() => useEditorStore.setState({ document: before.document })); }
  });

  it('renders recovery notice guidance and routes recovery through the confirmation dialog', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'failed', notice: { kind: 'publication-uncertain', text: 'Publication incomplete.' } });
    await pairTask(task.controller);
    expect(screen.getByText(COPY.checkHistory)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: COPY.newTask })[0]);
    expect(screen.getByRole('dialog', { name: COPY.newAssignmentTitle })).toBeTruthy();
  });

  it('does not substitute the captured intake when a current task has no source', async () => {
    const task = liveController(idle);
    await pairTask(task.controller);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(document.querySelector('[data-general-image-task]')?.getAttribute('data-general-image-stage')).toBe('source'));
    await act(async () => { task.setView({ ...idle, taskId: 'task-without-source', phase: 'planning' }); });
    expect(document.querySelector('[data-general-image-task]')?.getAttribute('data-general-image-stage')).toBe('empty');
    expect(document.querySelector('[data-general-image-body] section[data-general-image-stage]')).toBeNull();
    expect(screen.queryByRole('img', { name: COMPARE_COPY.source })).toBeNull();
  });

  it('keeps the current task source visible until a selected candidate arrives', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'planning', source });
    await pairTask(task.controller);
    const panel = document.querySelector('[data-general-image-task="true"]');
    expect(panel?.getAttribute('data-general-image-stage')).toBe('source');
    expect(document.querySelector('[data-general-image-stage="source"]')).toBeTruthy();
    expect(screen.queryByLabelText(COMPARE_COPY.group)).toBeNull();
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), phase: 'ready', candidates: [candidate], selectedCandidateId: candidate.id }); });
    expect(panel?.getAttribute('data-general-image-stage')).toBe('candidate');
    const identity = document.querySelector('[id$="-selected-candidate"]');
    const comparison = screen.getByLabelText(COMPARE_COPY.group);
    expect(identity?.textContent).toBe(`${COPY.candidate} 1`);
    expect(identity).toBeTruthy();
    expect(identity!.compareDocumentPosition(comparison) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('describes an inconclusive review without claiming the critic was unavailable', async () => {
    const task = liveController(idle);
    await pairTask(task.controller);
    fireEvent.click(screen.getByLabelText(SETUP_COPY.previews));
    const inconclusive = { ...candidate, review: 'unreviewed' as const, reviewSummary: 'The edge is ambiguous.' };
    await act(async () => { task.setView({ ...idle, taskId: 'task-1', phase: 'partial', source, candidates: [inconclusive], selectedCandidateId: inconclusive.id }); });
    const outcome = screen.getByRole('region', { name: COPY.outcome });
    expect(outcome.textContent).toContain(COPY.reviewUnconfirmed);
    const status = screen.getByRole('region', { name: RECOVERY_COPY.taskStatus });
    expect(within(status).getByText(RECOVERY_COPY.candidateCritique)).toBeTruthy();
    expect(within(status).getByText(inconclusive.reviewSummary)).toBeTruthy();
  });

  it('calls a held pending candidate unreviewed and does not announce reviewing', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'held', holdPoint: 'before-critic', source, candidates: [candidate], selectedCandidateId: candidate.id });
    await pairTask(task.controller);
    expect(screen.getAllByText(COPY.notYetModelReviewed).length).toBeGreaterThan(0);
    await waitFor(() => expect(liveStatus().textContent).toContain(COPY.held));
    expect(liveStatus().textContent).not.toContain(GENERAL_IMAGE_STATUS_COPY.reviewing);
  });

  it('hands a paused run to Ask Activity with its own paused sentence and the spend its result shows, and takes it back on resume', async () => {
    const paused: GeneralImageTaskView = { ...idle, taskId: 'task-1', phase: 'held', holdPoint: 'before-critic', source, goal: 'Replace the sign',
      candidates: [candidate], selectedCandidateId: candidate.id, imageCostMicros: 130_000,
      imageReceipts: [{ chargedMicros: 130_000, costStatus: 'reported' }] };
    const task = liveController(paused);
    const onPausedTurn = vi.fn();
    const seat: GeneralImageThreadSeat = { onLiveTurn: vi.fn(), onPausedTurn };
    const pairWorker = vi.fn(async () => ({ controller: task.controller, status: worker }));
    render(<TooltipProvider><GeneralImageThreadContext.Provider value={seat}><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></GeneralImageThreadContext.Provider></TooltipProvider>);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(onPausedTurn).toHaveBeenLastCalledWith({ goal: 'Replace the sign', status: COPY.held, spend: '$0.13 image generation · 1 try used' }));
    // The spend handed over is the very text the result shows, not a second wording of it.
    expect(screen.getAllByText('$0.13 image generation · 1 try used').length).toBeGreaterThan(0);
    expect(task.controller.resume).not.toHaveBeenCalled();
    await act(async () => { task.setView({ ...paused, phase: 'planning', holdPoint: null }); });
    expect(onPausedTurn).toHaveBeenLastCalledWith(null);
  });

  it('places a question before image review and describes the Answer field with it', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'needs-input', source, question: { text: 'Which logo should be retained?', options: ['New logo', 'Original logo'] }, candidates: [candidate], selectedCandidateId: candidate.id });
    await pairTask(task.controller);
    const question = screen.getByText('Which logo should be retained?');
    const comparison = screen.getByLabelText(COMPARE_COPY.group);
    expect(question.compareDocumentPosition(comparison) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const answer = screen.getByLabelText(COPY.answer);
    expect(answer.getAttribute('aria-describedby')).toBe(question.id);
    expect(screen.getByRole('button', { name: 'New logo' })).toBeTruthy();
  });

  it('names a delivered result in plain words by how far review got', async () => {
    const delivery = { candidateId: candidate.id, basis: 'best-effort' as const, source: 'controller' as const, stopReason: null, gate: { status: 'not-configured' } as never, rank: [] };
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'partial', source, candidates: [candidate], selectedCandidateId: candidate.id, delivery });
    await pairTask(task.controller);
    expect(document.querySelector('[data-general-image-result-headline="best-effort"]')?.textContent).toBe(candidate.summary);
    act(() => task.setView({ ...task.controller.getSnapshot(), candidates: [{ ...candidate, review: 'unreviewed', reviewSummary: COPY.notReviewed }] }));
    expect(document.querySelector('[data-general-image-result-headline]')?.textContent).toBe(candidate.summary);
    expect(within(screen.getByRole('region', { name: RECOVERY_COPY.taskStatus })).getByText(COPY.notReviewed)).toBeTruthy();
  });

  it('keeps comparison, outcome, task status and review basis inside Details when nothing is over the photo', async () => {
    const accepted = { ...candidate, review: 'accepted' as const, reviewRevision: 0, reviewSummary: 'The new mark matches the requested direction.' };
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [accepted], selectedCandidateId: accepted.id });
    await pairTask(task.controller);
    const stage = document.querySelector('[data-general-image-body] section[data-general-image-stage="candidate"]')!;
    expect(stage.contains(screen.getByLabelText(COMPARE_COPY.group))).toBe(true);
    const details = document.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')!;
    expect(details.open).toBe(false);
    const outcome = screen.getByRole('region', { name: COPY.outcome });
    const status = screen.getByRole('region', { name: RECOVERY_COPY.taskStatus });
    const basis = screen.getByText(COPY.reviewBasis).closest('details')!;
    for (const detail of [outcome, status, basis, screen.getByText(PROGRESS_COPY.details)]) expect(details.contains(detail)).toBe(true);
    expect(details.contains(stage)).toBe(true);
    // One attempt needs no strip to choose from.
    expect(screen.queryByRole('region', { name: COPY.candidates })).toBeNull();
    expect(outcome.querySelector('h4')?.className).toContain('sr-only');
  });

  it('shows a running request as one line with Stop and a closed Details while its progress is over the photo', async () => {
    const workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:attempt'), revokeObjectURL: vi.fn() }));
    act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc' } }));
    try {
      const task = liveController({ ...idle });
      await pairTask(task.controller);
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
      await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
      const pending = { ...candidate, review: 'pending' as const };
      act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'experimenting', source, deadlineAt: Date.now() + 120_000, activeRequest: { kind: 'experiment', startedAt: Date.now() }, candidates: [pending], selectedCandidateId: pending.id }));
      await waitFor(() => expect(workspace.querySelector('[data-general-image-canvas-progress]')).not.toBeNull());
      const body = document.querySelector('[data-general-image-body] > .grid')!;
      const details = document.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')!;
      const progress = screen.getByRole('region', { name: PROGRESS_COPY.progress });
      expect(progress.querySelector('[data-general-image-rail]')).toBeTruthy();
      expect(progress.querySelector('[data-general-image-spend="true"]')).toBeNull();
      expect(details.open).toBe(false);
      // Review advice stays beside the photo while the task status remains inside Details.
      // The result parts and their check lines are layout-transparent wrappers (display: contents).
      const blocks = (element: Element): Element[] => element.classList.contains('contents') ? [...element.children].flatMap(blocks) : [element];
      // While it runs: the request, the pinned rail with Stop, the tries, then Details; no review advice beside it.
      expect(body.querySelector('[data-general-image-review-advice]')).toBeNull();
      expect([...body.children].flatMap(blocks).filter(child => !child.classList.contains('sr-only'))).toEqual([body.querySelector('[data-general-image-request-quote]'), progress, body.querySelector('[data-general-image-tries]'), details].filter(Boolean));
      expect(body.querySelector('[data-general-image-try="checking"]')).toBeTruthy();
      // One control group: the action bar leaves its Pause to the rail.
      expect(screen.getAllByRole('button', { name: new RegExp(`^(?:${COPY.holdAtNextStep}|${PROGRESS_COPY.pauseAfterDraft})$`) })).toHaveLength(1);
      expect(details.contains(screen.getByRole('region', { name: RECOVERY_COPY.taskStatus }))).toBe(true);
      expect(screen.queryByLabelText(COMPARE_COPY.group)).toBeNull();
      // The Keep description target and Stop stay where they were.
      expect(document.getElementById(document.querySelector('[id$="-selected-candidate"]')!.id)?.textContent).toBe(`${COPY.candidate} 1`);
      fireEvent.click(within(progress).getByRole('button', { name: COPY.stop }));
      expect(task.controller.stop).toHaveBeenCalledTimes(1);
      act(() => task.setView({ ...task.controller.getSnapshot(), phase: 'publishing' }));
      expect(workspace.querySelector('[data-general-image-canvas-progress="working"]')).not.toBeNull();
      // Where the layer cannot mount (another document is open), the panel shows the attempt itself.
      act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Other'), id: 'other' } }));
      await waitFor(() => expect(screen.getByLabelText(COMPARE_COPY.group)).toBeTruthy());
    } finally { workspace.remove(); act(() => useEditorStore.setState({ document: null })); }
  });

  it('draws the turn’s Stop on the photo’s line only while Ask’s column is hidden, so there is always exactly one', async () => {
    const workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:attempt'), revokeObjectURL: vi.fn() }));
    act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc' } }));
    try {
      const task = liveController({ ...idle });
      const pairWorker = vi.fn(async () => ({ controller: task.controller, status: worker }));
      const seated = (columnShown: boolean) => <GeneralImageThreadContext.Provider value={{ onLiveTurn, composerHoldsWords: false, columnShown }}><TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
        readAsset={vi.fn(async () => source)} captureCurrentPhoto={capturePhoto} /></TooltipProvider></GeneralImageThreadContext.Provider>;
      const onLiveTurn = vi.fn();
      const capturePhoto = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }));
      const view = render(seated(true));
      fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
      await waitFor(() => expect(pairWorker).toHaveBeenCalled());
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
      await waitFor(() => expect(capturePhoto).toHaveBeenCalled());
      act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'experimenting', source, activeRequest: { kind: 'experiment', startedAt: Date.now() }, candidates: [candidate], selectedCandidateId: candidate.id }));
      await waitFor(() => expect(workspace.querySelector('[data-general-image-canvas-result-bar]')).not.toBeNull());
      // On screen, the column's send seat holds the Stop it was handed; the photo's line draws none.
      expect(onLiveTurn).toHaveBeenLastCalledWith(expect.objectContaining({ stop: expect.any(Function) }));
      const lineStops = () => workspace.querySelectorAll<HTMLButtonElement>('[data-general-image-line-stop]');
      expect(lineStops()).toHaveLength(0);
      view.rerender(seated(false));
      expect(lineStops()).toHaveLength(1);
      fireEvent.click(lineStops()[0]!);
      expect(task.controller.stop).toHaveBeenCalledTimes(1);
    } finally { workspace.remove(); act(() => useEditorStore.setState({ document: null })); }
  });

  it('keeps a failure, a refusal with its next step, and a question out of Details', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'failed', source, error: 'Worker error' });
    await pairTask(task.controller);
    const details = () => document.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')!;
    expect(details().contains(screen.getByRole('region', { name: RECOVERY_COPY.taskStatus }))).toBe(true);
    expect(details().contains(document.querySelector('[data-general-image-attention]'))).toBe(false);
    expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN);
    expect(screen.queryByText('Worker error')).toBeNull();
    // The one fact the old generic advice carried that nothing else shows sits in Details.
    expect(details().contains(screen.getByText(RECOVERY_COPY.retryNotGuaranteed))).toBe(true);
    act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'partial', source, candidates: [candidate], selectedCandidateId: candidate.id, modelRefusalCause: 'provider-rate-limited' }));
    const status = screen.getByRole('region', { name: RECOVERY_COPY.taskStatus });
    expect(details().contains(status)).toBe(true);
    expect(details().contains(document.querySelector('[data-general-image-attention]'))).toBe(false);
    expect(within(status).getByText(RECOVERY_COPY.guidance.modelRefusalFresh['provider-rate-limited'])).toBeTruthy();
    act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'needs-input', source, question: { text: 'Which sign?', options: [] } }));
    expect(details().contains(screen.getByText('Which sign?'))).toBe(false);
    // A plain result in progress keeps its status as detail.
    act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [candidate], selectedCandidateId: candidate.id }));
    expect(details().contains(screen.getByRole('region', { name: RECOVERY_COPY.taskStatus }))).toBe(true);
  });

  it('keeps verdicts in Outcome and labeled critiques in Task Status while Review basis retains local evidence', async () => {
    const current = 'Current model summary.';
    const accepted = { ...candidate, review: 'accepted' as const, reviewRevision: 0, reviewSummary: current, metRequirementIds: ['keep'] };
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [accepted], selectedCandidateId: accepted.id });
    await pairTask(task.controller);
    fireEvent.click(screen.getByText(COPY.reviewBasis));
    const initialOutcome = screen.getByRole('region', { name: COPY.outcome });
    const status = screen.getByRole('region', { name: RECOVERY_COPY.taskStatus });
    expect(within(status).getByText(RECOVERY_COPY.candidateCritique)).toBeTruthy();
    expect(within(status).getByText(current)).toBeTruthy();
    expect(initialOutcome.textContent).not.toContain(current);
    expect(initialOutcome.textContent).toContain(COPY.modelAccepted);
    expect(initialOutcome.textContent).toContain(COPY.currentRequirements(1));
    const basis = screen.getByText(COPY.reviewBasis).closest('details')!;
    expect(basis.textContent).not.toContain(current);
    expect(basis.textContent).toContain(COPY.hardChecksPassed);
    expect(basis.querySelector('button')).toBeTruthy();
    const queued = { ...accepted, reviewSummary: 'Queued direction summary.' };
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), candidates: [queued], selectedCandidateId: queued.id, pendingDirection: { text: 'Make it smaller.', queuedAt: 1 } }); });
    const outcome = screen.getByRole('region', { name: COPY.outcome });
    expect(within(status).getByText(queued.reviewSummary)).toBeTruthy();
    expect(within(status).getByText(COPY.reviewOutdated)).toBeTruthy();
    expect(outcome.textContent).toContain(COPY.reviewOutdated);
    expect(outcome.textContent).not.toContain(COPY.modelAccepted);
    expect(outcome.textContent).not.toContain(COPY.currentRequirements(1));
    const narratives: readonly (readonly [GeneralImageCandidate, string])[] = [
      [{ ...accepted, review: 'accepted' as const, reviewRevision: 1, reviewSummary: 'Stale model summary.' }, COPY.reviewOutdated],
      [{ ...accepted, review: 'rejected' as const, reviewRevision: 0, reviewSummary: 'Rejected model summary.' }, COPY.resultNeedsChanges],
      [{ ...accepted, review: 'revise' as const, reviewRevision: 1, reviewSummary: 'Earlier revision summary.' }, COPY.resultNeedsChanges],
      [{ ...accepted, review: 'pending' as const, reviewRevision: null, reviewSummary: 'Pending model summary.' }, COPY.notYetModelReviewed],
      [{ ...accepted, review: 'unreviewed' as const, reviewRevision: null, reviewSummary: 'Unreviewed model summary.' }, COPY.notReviewed],
    ];
    for (const [next, verdict] of narratives) {
      await act(async () => { task.setView({ ...task.controller.getSnapshot(), candidates: [next], selectedCandidateId: next.id, pendingDirection: null }); });
      const nextOutcome = screen.getByRole('region', { name: COPY.outcome });
      expect(nextOutcome.textContent).toContain(verdict);
      expect(nextOutcome.textContent).not.toContain(next.reviewSummary);
      const critiques = within(status).getAllByText(next.reviewSummary);
      expect(critiques.length).toBe(next.review === 'rejected' || next.review === 'revise' ? 2 : 1);
      expect(within(status).getByText(RECOVERY_COPY.candidateCritique)).toBeTruthy();
      if (next.review === 'accepted') expect(within(status).getByText(RECOVERY_COPY.earlierDirectionReview)).toBeTruthy();
      if (next.review === 'revise') expect(within(status).getAllByText(RECOVERY_COPY.earlierDirectionReview)).toHaveLength(2);
      expect(basis.textContent).not.toContain(next.reviewSummary);
    }
  });

  it.each([null, 0])('keeps real review advice beside the result while omitting an absent review (%s)', async revision => {
    const reviewed = { ...candidate, review: 'unreviewed' as const, reviewRevision: revision, reviewSummary: 'The edge near the hair looks rough.' };
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [reviewed], selectedCandidateId: reviewed.id });
    await pairTask(task.controller);
    const advice = document.querySelector('[data-general-image-review-advice]');
    if (revision === null) expect(advice).toBeNull();
    else expect(advice?.textContent).toBe(RESULT_COPY.checked(reviewed.reviewSummary));
  });

  it.each(['planning', 'stopped', 'expired'] as const)('uses the phase-neutral pending verdict in %s', async phase => {
    const pending = { ...candidate, review: 'pending' as const, reviewSummary: 'Pending evidence summary.' };
    const task = liveController({ ...idle, taskId: 'task-1', phase, source, candidates: [pending], selectedCandidateId: pending.id });
    await pairTask(task.controller);
    const outcome = screen.getByRole('region', { name: COPY.outcome });
    expect(outcome.textContent).toContain(COPY.notYetModelReviewed);
    expect(within(screen.getByRole('region', { name: RECOVERY_COPY.taskStatus })).getByText(pending.reviewSummary)).toBeTruthy();
  });

  it('keeps the live direction draft, caret, IME and focus through a question arrival', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'planning', source });
    await pairTask(task.controller);
    const direction = screen.getByLabelText(ACTION_COPY.direction) as HTMLInputElement;
    fireEvent.change(direction, { target: { value: 'Keep the warm lettering' } });
    direction.focus(); direction.setSelectionRange(5, 9); fireEvent.compositionStart(direction);
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 0));
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), phase: 'needs-input', question: { text: 'Use which logo?', options: [] } }); });
    await vi.advanceTimersByTimeAsync(0);
    const answer = screen.getByLabelText(COPY.answer) as HTMLInputElement;
    expect(answer).toBe(direction);
    expect(document.activeElement).toBe(answer);
    expect(answer.value).toBe('Keep the warm lettering');
    expect(answer.selectionStart).toBe(5);
    expect(answer.selectionEnd).toBe(9);
    fireEvent.submit(answer.closest('form')!);
    expect(task.controller.answer).not.toHaveBeenCalled();
    fireEvent.compositionEnd(answer);
    fireEvent.submit(answer.closest('form')!);
    expect(task.controller.answer).toHaveBeenCalledWith('Keep the warm lettering');
    const layer = document.createElement('div');
    layer.dataset.gimpshopFocusLayer = 'true'; layer.dataset.state = 'open';
    const nested = document.createElement('button'); layer.append(nested); document.body.append(layer); nested.focus();
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), intentRevision: 1, question: { text: 'Use the old logo?', options: [] } }); });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(nested);
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), phase: 'planning', question: null }); });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(nested);
    layer.remove();
  });

  it('focuses a current question from a neutral control and drops a stale frame', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'planning', source });
    await pairTask(task.controller);
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 0));
    const close = screen.getByRole('button', { name: COPY.backToAsk }); close.focus();
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), phase: 'needs-input', question: { text: 'Keep which logo?', options: [] } }); });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
    const body = document.querySelector<HTMLElement>('[data-general-image-body="true"]');
    expect(body?.scrollTop).toBe(0);
    close.focus();
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), intentRevision: 1, question: { text: 'Use which mark?', options: [] } }); });
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), phase: 'stopped', question: null }); });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(close);
  });

  it('drops an older question frame while the newer question target remains mounted', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'planning', source });
    await pairTask(task.controller);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    const close = screen.getByRole('button', { name: COPY.backToAsk }); close.focus();
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), phase: 'needs-input', question: { text: 'Question A?', options: [] } }); });
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), question: { text: 'Question B?', options: [] } }); });
    expect(frames).toHaveLength(2);
    await act(async () => { frames.shift()?.(Date.now()); });
    expect(document.activeElement).toBe(close);
    await act(async () => { frames.shift()?.(Date.now()); });
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
  });

  it('keeps stable candidate identities and selection separate from the working result', async () => {
    const working = { ...candidate, id: 'candidate-7', review: 'accepted' as const, reviewRevision: 0, summary: 'Clean sign' };
    const alternate = { ...candidate, id: 'candidate-8', review: 'accepted' as const, reviewRevision: 0, summary: 'Warmer sign' };
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [working, alternate], selectedCandidateId: working.id, incumbentCandidateId: working.id });
    await pairTask(task.controller);
    expect(screen.getByText(`${COPY.candidate} 7 · Accepted working result`)).toBeTruthy();
    expect(screen.getAllByText('Clean sign')).toHaveLength(2);
    expect(screen.getByText(`${COPY.candidate} 8`)).toBeTruthy();
    expect(screen.getByText('Warmer sign')).toBeTruthy();
    expect(screen.getByText('Accepted working result')).toBeTruthy();
    fireEvent.click(screen.getByText(`${COPY.candidate} 8`).closest('button')!);
    expect(task.controller.selectCandidate).toHaveBeenCalledWith('candidate-8');
    expect(task.controller.keep).not.toHaveBeenCalled();
  });

  it('steps from the presented option and only keeps when the controller still has that selection', async () => {
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn(() => 'blob:option');
      static revokeObjectURL = vi.fn();
    });
    const alternate = { ...candidate, id: 'candidate-2' };
    const ready: GeneralImageTaskView = { ...idle, taskId: 'task-1', phase: 'ready', source, humanCandidates: true,
      candidates: [candidate, alternate], selectedCandidateId: candidate.id };
    const task = liveController(ready);
    await pairTask(task.controller);
    const keep = screen.getByRole('button', { name: COPY.keep });
    fireEvent.keyDown(keep, { key: '[' });
    expect(task.controller.selectCandidate).toHaveBeenCalledExactlyOnceWith(alternate.id);

    const moved = { ...ready, selectedCandidateId: alternate.id };
    vi.spyOn(task.controller, 'getSnapshot').mockReturnValueOnce(moved);
    fireEvent.keyDown(keep, { key: 'k' });
    expect(task.controller.keep).not.toHaveBeenCalled();

    act(() => task.setView(moved));
    fireEvent.keyDown(keep, { key: ']' });
    expect(task.controller.selectCandidate).toHaveBeenLastCalledWith(candidate.id);
    await act(async () => { fireEvent.keyDown(keep, { key: 'k' }); });
    expect(task.controller.keep).toHaveBeenCalledExactlyOnceWith('human');
  });

  it('labels proposed and staged editable compositions separately from raster candidates', async () => {
    const raster = { ...candidate, id: 'candidate-2' };
    const proposed = { ...candidate, id: 'candidate-3', composition: { kind: 'source-cutout' as const, regionId: 'region-1', name: 'Subject cutout' } };
    const staged = { ...candidate, id: 'candidate-4', composition: { kind: 'source-cutout' as const, regionId: 'region-1', name: 'Subject cutout' }, stagedCompositionId: 'stage-1' };
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [raster, proposed, staged], selectedCandidateId: raster.id });
    await pairTask(task.controller);
    expect(screen.getByText(COPY.rasterCandidate)).toBeTruthy();
    expect(screen.getByText(COPY.editableCompositionProposed)).toBeTruthy();
    expect(screen.getByText(COPY.editableComposition)).toBeTruthy();
  });

  it('shows an admitted local region preview even when external visual sharing stays off', async () => {
    const region = { id: 'region-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: source.id, sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 1, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: 'region-1' };
    const preview: GeneralImagePreview = { assetId: region.id, role: 'region', dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 };
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'ready', source, regions: [region], regionPreviews: [preview] });
    await pairTask(task.controller);
    expect(screen.getByRole('img', { name: COPY.regionOverlay(region.id) })).toBeTruthy();
  });

  it('announces the final-minute warning once and does not append it to later status changes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-25T12:00:00.000Z'));
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'planning', deadlineAt: Date.now() + 61_000 });
    const pairWorker = vi.fn(async () => ({ controller: task.controller, status: worker }));
    panel(pairWorker);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await vi.advanceTimersByTimeAsync(0);
    expect(pairWorker).toHaveBeenCalledWith('pair', expect.any(AbortSignal));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(liveStatus().textContent).toContain(COPY.finalMinuteWarning);
    await act(async () => { task.setView({ ...task.controller.getSnapshot(), phase: 'experimenting' }); });
    expect(liveStatus().textContent).toContain(GENERAL_IMAGE_STATUS_COPY.experimenting);
    expect(liveStatus().textContent).not.toContain(COPY.finalMinuteWarning);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(liveStatus().textContent).not.toContain(COPY.finalMinuteWarning);
  });

  it('shows a ready result over the photo, sends a one-tap reason as a direction, and discards by stopping the task (ASK3)', async () => {
    const workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
    act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc' } }));
    try {
      const task = liveController({ ...idle });
      await pairTask(task.controller);
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
      await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
      expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
      const accepted = { ...candidate, review: 'accepted' as const, reviewRevision: 0 };
      act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [accepted], selectedCandidateId: accepted.id }));
      const layer = await waitFor(() => { const found = workspace.querySelector<HTMLElement>(`[data-general-image-canvas-result="${accepted.id}"]`); expect(found).not.toBeNull(); return found!; });
      // The panel does not repeat the before/after: a plain line and Details, with Keep still in the action bar.
      await waitFor(() => expect(screen.queryByLabelText(COMPARE_COPY.group)).toBeNull());
      expect(document.querySelector('[data-general-image-result-headline]')?.textContent).toBe(accepted.summary);
      const keep = within(layer).getByRole('button', { name: COPY.keep });
      expect(within(screen.getByRole('region', { name: ACTION_COPY.taskActions })).queryByRole('button', { name: COPY.keep })).toBeNull();
      expect(keep).toHaveProperty('disabled', false);
      // A one-tap correction is a chip of the refine row above the bar, sent as a direction.
      const refine = within(layer).getByRole('group', { name: REFINE_COPY.group });
      fireEvent.keyDown(within(refine).getByRole('button', { name: REFINE_COPY.moreMenuName }), { key: 'Enter' });
      fireEvent.click(within(screen.getByRole('menu', { name: REFINE_COPY.moreMenuName })).getByRole('menuitem', { name: REFINE_COPY.reasons.colour.label }));
      expect(task.controller.steer).toHaveBeenCalledExactlyOnceWith(REFINE_COPY.reasons.colour.text);
      // Discard hides the draft and offers Undo; nothing stops until the wait ends.
      fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
      expect(task.controller.stop).not.toHaveBeenCalled();
      expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
      expect(document.querySelector('[data-general-image-discard-pending]')?.textContent).toContain(COPY.discardedPending);
      // Undo brings the same draft back over the photo, still keepable.
      fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
      const restored = await waitFor(() => { const found = workspace.querySelector<HTMLElement>(`[data-general-image-canvas-result="${accepted.id}"]`); expect(found).not.toBeNull(); return found!; });
      expect(within(restored).getByRole('button', { name: COPY.keep })).toHaveProperty('disabled', false);
      expect(task.controller.stop).not.toHaveBeenCalled();
      vi.useFakeTimers();
      fireEvent.click(within(restored).getByRole('button', { name: CANVAS_COPY.discard }));
      await act(async () => { await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_DISCARD_UNDO_MS - 1); });
      expect(task.controller.stop).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(task.controller.stop).toHaveBeenCalledTimes(1);
      expect(document.querySelector('[data-general-image-discard-pending]')).toBeNull();
      expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
      expect(screen.queryByLabelText(COMPARE_COPY.group)).toBeNull();
      expect(document.querySelector('[data-general-image-result-on-photo]')).toBeNull();
    } finally { workspace.remove(); act(() => useEditorStore.setState({ document: null })); }
  });

  it('stops a pending discard\'s request when the panel goes before the Undo wait ends', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [candidate], selectedCandidateId: candidate.id });
    await pairTask(task.controller);
    fireEvent.click(within(screen.getByRole('region', { name: ACTION_COPY.taskActions })).getByRole('button', { name: COPY.discardResult }));
    expect(screen.getByRole('button', { name: COPY.undoDiscard })).toBe(document.activeElement);
    expect(task.controller.stop).not.toHaveBeenCalled();
    cleanup();
    expect(task.controller.stop).toHaveBeenCalledTimes(1);
  });

  it('stops at once when paid variants are still pending behind a settled draft', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [candidate], selectedCandidateId: candidate.id, imageVariantsPending: true });
    await pairTask(task.controller);
    fireEvent.click(within(screen.getByRole('region', { name: ACTION_COPY.taskActions })).getByRole('button', { name: COPY.discardResult }));
    expect(task.controller.stop).toHaveBeenCalledTimes(1);
  });

  it('stops at once when the request starts working again during the Undo wait', async () => {
    const ready = { ...idle, taskId: 'task-1', phase: 'ready' as const, source, candidates: [candidate], selectedCandidateId: candidate.id };
    const task = liveController(ready);
    await pairTask(task.controller);
    fireEvent.click(within(screen.getByRole('region', { name: ACTION_COPY.taskActions })).getByRole('button', { name: COPY.discardResult }));
    act(() => task.setView({ ...ready, phase: 'experimenting' }));
    expect(task.controller.stop).toHaveBeenCalledTimes(1);
  });

  it('says when a queued direction applies and labels the first draft made with it, not one made after a withdrawal', async () => {
    const second = { ...candidate, id: 'candidate-2', summary: 'Second draft' };
    const third = { ...candidate, id: 'candidate-3', summary: 'Third draft' };
    const running = { ...idle, taskId: 'task-1', phase: 'experimenting' as const, source, candidates: [candidate], selectedCandidateId: candidate.id };
    const task = liveController({ ...running, pendingDirection: { text: 'Warmer', queuedAt: 1 } });
    await pairTask(task.controller);
    expect(document.querySelector('[data-general-image-direction-applies]')?.textContent).toBe(ACTION_COPY.queuedWaitingForDraft);
    act(() => task.setView({ ...running }));
    expect(document.querySelector('[data-general-image-with-direction]')).toBeNull();
    act(() => task.setView({ ...running, phase: 'ready', candidates: [candidate, second], selectedCandidateId: second.id }));
    expect(document.querySelector('[data-general-image-with-direction]')?.textContent).toBe(COPY.withYourDirection);
    act(() => task.setView({ ...running, phase: 'ready', candidates: [candidate, second], selectedCandidateId: candidate.id }));
    expect(document.querySelector('[data-general-image-with-direction]')).toBeNull();
    // A withdrawn direction never applied, so the next draft carries no label.
    act(() => task.setView({ ...running, candidates: [candidate, second], selectedCandidateId: second.id, pendingDirection: { text: 'Cooler', queuedAt: 2 } }));
    fireEvent.click(screen.getByRole('button', { name: COPY.withdraw }));
    expect(task.controller.withdrawDirection).toHaveBeenCalledOnce();
    act(() => task.setView({ ...running, candidates: [candidate, second], selectedCandidateId: second.id }));
    act(() => task.setView({ ...running, phase: 'ready', candidates: [candidate, second, third], selectedCandidateId: third.id }));
    expect(document.querySelector('[data-general-image-with-direction]')).toBeNull();
  });

  it('projects a numbered grounding pick over the captured photo and answers through the waiting controller', async () => {
    const workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
    act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc', revision: 1 } }));
    try {
      const task = liveController(idle);
      await pairTask(task.controller);
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
      await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
      const pick = { pick: 2, label: 'Right subject', box: { left: 2500, top: 2000, right: 7500, bottom: 8000 } };
      const groundingQuestion = { queryId: 'subject', noun: 'subject', picks: [pick] };
      act(() => task.setView({ ...idle, taskId: 'task-pick', phase: 'needs-input', source,
        question: { text: 'Pick the subject', options: [] }, groundingQuestion }));
      const box = within(workspace).getByRole('button', { name: CANVAS_COPY.groundingPick(pick.pick, pick.label) });
      expect(box.style.left).toBe('25%');
      expect(box.style.width).toBe('50%');
      fireEvent.click(box);
      expect(task.controller.answer).toHaveBeenCalledExactlyOnceWith('2', [], undefined, { question: groundingQuestion });
      act(() => useEditorStore.setState(state => ({ document: { ...state.document!, revision: 2 } })));
      expect(within(workspace).queryByRole('group', { name: CANVAS_COPY.groundingPicks })).toBeNull();
    } finally { workspace.remove(); act(() => useEditorStore.setState({ document: null })); }
  });

  it('receives an engine area gesture without sending anything until the marked area is confirmed', async () => {
    const doc = { ...createBlankDocument(4, 4, 'Photo'), id: 'doc', revision: 1 };
    act(() => useEditorStore.setState({ document: doc }));
    try {
      const task = liveController({ ...idle, taskId: 'task-area', phase: 'needs-input', source,
        question: { text: PIXEL_LOCK_COPY.showAreaHeadline, needsArea: true, options: [] } });
      const pendingCrop = {
        binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'src', asset: source,
        selectionMask: { ...source, id: 'selection', role: 'mask' as const },
        areaEdit: { documentWidth: 4, documentHeight: 4, requestWidth: 1, requestHeight: 1, cropped: true,
          cropRect: { x: 1, y: 1, width: 1, height: 1 }, maskBounds: { x: 1, y: 1, width: 1, height: 1 },
          scaleX: 1, scaleY: 1, linearScale: 1, pixelRetention: 1,
          sourceAreaPixels: 1, effectiveAreaPixels: 1, effectiveAreaWidth: 1, effectiveAreaHeight: 1 },
      };
      const capture = vi.fn(async () => pendingCrop);
      const pairWorker = vi.fn(async () => ({ controller: task.controller, status: worker }));
      render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" onClose={vi.fn()} pairWorker={pairWorker}
        readAsset={vi.fn(async () => null)} captureCurrentPhoto={capture} /></TooltipProvider>);
      fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
      await waitFor(() => expect(screen.getByText(PIXEL_LOCK_COPY.showAreaHeadline)).toBeTruthy());
      const alpha = new Float32Array(16); alpha[5] = 1;
      act(() => completeAskAreaMarkedGesture({ documentId: doc.id, revision: doc.revision, width: 4, height: 4 }, alpha));
      expect(task.controller.answer).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: PIXEL_LOCK_COPY.useMarkedArea }));
      await waitFor(() => expect(task.controller.answer).toHaveBeenCalledExactlyOnceWith(PIXEL_LOCK_COPY.markedAreaAnswer, [],
        { capture: pendingCrop, taskId: 'task-area', intentRevision: 0 }));
    } finally { act(() => { cancelAskAreaPendingRequest(); useEditorStore.setState({ document: null }); }); }
  });

  it('offers the same request for other photos once a result is kept', async () => {
    const onEditCollection = vi.fn();
    const onRepeatInProject = vi.fn();
    const task = liveController({ ...idle });
    const pairWorker = vi.fn(async () => ({ controller: task.controller, status: worker }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="White background" projectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} onEditCollection={onEditCollection} {...{ onRepeatInProject }} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => null)} /></TooltipProvider>);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalled());
    act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'ready', goal: 'White background', source }));
    expect(screen.queryByRole('button', { name: COPY.repeat })).toBeNull();
    act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'published', goal: 'White background', source }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.repeat }));
    expect(onRepeatInProject).toHaveBeenCalledExactlyOnceWith('project-1', 'White background');
    expect(onEditCollection).not.toHaveBeenCalled();
  });

  describe('express start from Ask (ASK2)', () => {
    const capture = { binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source };
    function express(pairWorker: PairWorker) {
      return render(<TooltipProvider><GeneralImageTaskPanel express initialGoal="White background" onClose={vi.fn()} pairWorker={pairWorker}
        readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => capture)} /></TooltipProvider>);
    }

    it('remembers a hand-started plain task for the page session and nothing before one', async () => {
      const task = liveController({ ...idle });
      vi.mocked(task.controller.start).mockImplementation(async () => { task.setView({ ...idle, taskId: 'task-1', phase: 'planning' }); });
      await pairTask(task.controller);
      expect(generalImageSessionSetup.get()).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
      await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
      fireEvent.click(screen.getByRole('button', { name: COPY.start }));
      await waitFor(() => expect(generalImageSessionSetup.get()).toEqual({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: expect.any(Number), pace: 'until-accepted', ...off, imageServiceChoiceUnset: true }));
    });

    it('pairs, captures and starts once with the remembered choices, showing one status line instead of the form', async () => {
      generalImageSessionSetup.set({ pairingAddress: 'remembered', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-complete', ...off });
      const task = controller();
      const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
      express(pairWorker);
      expect(document.querySelector('[data-general-image-express="true"]')).not.toBeNull();
      expect(screen.queryByLabelText(SETUP_COPY.pairingAddress)).toBeNull();
      await waitFor(() => expect(task.start).toHaveBeenCalledTimes(1));
      expect(pairWorker).toHaveBeenCalledTimes(1);
      expect(pairWorker).toHaveBeenCalledWith('remembered', expect.any(AbortSignal));
      expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ goal: 'White background', assets: [source], binding: capture.binding, sharePreviews: true, maxModelCostMicros: 900_000, maxImageCostMicros: 0 }));
      expect(task.setPace).toHaveBeenLastCalledWith('until-complete');
    });

    it('falls back to the ordinary form, with its error and the goal intact, when the remembered worker is gone', async () => {
      generalImageSessionSetup.set({ pairingAddress: 'gone', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', ...off });
      const pairWorker = vi.fn(async () => null);
      express(pairWorker);
      await waitFor(() => expect(screen.getByLabelText(SETUP_COPY.pairingAddress)).toBeTruthy());
      expect(screen.getAllByText(COPY.unavailable).length).toBeGreaterThan(0);
      expect((screen.getByLabelText(SETUP_COPY.goal) as HTMLTextAreaElement).value).toBe('White background');
      expect(document.querySelector('[data-general-image-express="true"]')).toBeNull();
      expect(generalImageSessionSetup.get()).toBeNull();
    });

    it('prefills pairing from the worker link and checks the worker once, starting nothing (ADR 0097)', async () => {
      const token = 'cd'.repeat(32);
      window.history.replaceState(null, '', '/#engine=' + token);
      expect(generalImageSessionSetup.consumeOfferFromLocation()).toBe(true);
      const task = controller();
      const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
      panel(pairWorker);
      const address = `http://127.0.0.1:48732#${token}`;
      expect((screen.getByLabelText(SETUP_COPY.pairingAddress) as HTMLInputElement).value).toBe(address);
      await waitFor(() => expect(pairWorker).toHaveBeenCalledExactlyOnceWith(address, expect.any(AbortSignal)));
      expect(task.start).not.toHaveBeenCalled();
      expect(document.querySelector('[data-general-image-express="true"]')).toBeNull();
    });

    it('still pairs, captures and starts exactly once under a development double-mount, and keeps the remembered setup', async () => {
      // A live run found the first connect aborted by React's development remount: express fell back to the form
      // and forgot the connection.
      const setup = { pairingAddress: 'remembered', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted' as const, ...off };
      generalImageSessionSetup.set(setup);
      const task = controller();
      const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
      render(<StrictMode><TooltipProvider><GeneralImageTaskPanel express initialGoal="Add a shadow" onClose={vi.fn()} pairWorker={pairWorker}
        readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => capture)} /></TooltipProvider></StrictMode>);
      await waitFor(() => expect(task.start).toHaveBeenCalledTimes(1));
      expect(pairWorker).toHaveBeenCalledTimes(1);
      expect(screen.queryByLabelText(SETUP_COPY.pairingAddress)).toBeNull();
      expect(generalImageSessionSetup.get()).toEqual(setup);
    });

    it('checks an offered worker once under a development double-mount', async () => {
      const token = 'ef'.repeat(32);
      window.history.replaceState(null, '', '/#engine=' + token);
      generalImageSessionSetup.consumeOfferFromLocation();
      const task = controller();
      const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
      render(<StrictMode><TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" onClose={vi.fn()} pairWorker={pairWorker}
        readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => capture)} /></TooltipProvider></StrictMode>);
      await waitFor(() => expect(pairWorker).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByText(SETUP_COPY.workerReady)).toBeTruthy());
    });

    async function handStart(status: GeneralImageWorkerStatus, choose: () => void) {
      const task = liveController({ ...idle });
      vi.mocked(task.controller.start).mockImplementation(async () => { task.setView({ ...idle, taskId: 'task-1', phase: 'planning' }); });
      const pairWorker = vi.fn(async () => ({ controller: task.controller, status }));
      panel(pairWorker);
      fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
      await waitFor(() => expect(screen.getByText(SETUP_COPY.workerReady)).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
      await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
      choose();
      fireEvent.click(screen.getByRole('button', { name: COPY.start }));
      await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));
      return Object.assign(task.controller, { setView: task.setView });
    }

    it('remembers the image-service choice, its $2.00 first limit and the service it named', async () => {
      const task = await handStart(serviceWorker, () => {
        expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
        expect((screen.getByRole('spinbutton', { name: SETUP_COPY.maximumCost }) as HTMLInputElement).value).toBe('2');
      });
      expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ maxImageCostMicros: 2_000_000 }));
      // The original-reference path was retired with the paid best-of-N; a paid start never shares the original.
      expect(vi.mocked(task.start).mock.calls[0]![0]).not.toHaveProperty('originalReferenceSharing');
      await waitFor(() => expect(generalImageSessionSetup.get()).toEqual(expect.objectContaining({ allowImageServices: true, maxImageCostMicros: 2_000_000, imageServiceName: 'gemini / image-model' })));
    });

    it('remembers an edited image limit, and an unticked choice as off', async () => {
      await handStart(serviceWorker, () => {
        expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
        fireEvent.change(screen.getByRole('spinbutton', { name: SETUP_COPY.maximumCost }), { target: { value: '2.5' } });
      });
      await waitFor(() => expect(generalImageSessionSetup.get()).toEqual(expect.objectContaining({ allowImageServices: true, maxImageCostMicros: 2_500_000 })));
      cleanup(); generalImageSessionSetup.clear();
      const task = await handStart(serviceWorker, () => fireEvent.click(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })));
      expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ maxImageCostMicros: 0 }));
      expect(vi.mocked(task.start).mock.calls[0]![0]).not.toHaveProperty('originalReferenceSharing');
      await waitFor(() => expect(generalImageSessionSetup.get()).toEqual(expect.objectContaining(off)));
    });

    it('opens the disclosed Send card from Ask when the remembered setup is paid, and starts only after clicking Send on the card', async () => {
      generalImageSessionSetup.set({ pairingAddress: 'remembered', sharePreviews: false, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: true, maxImageCostMicros: 1_500_000, imageServiceName: 'gemini / image-model' });
      const task = controller();
      express(vi.fn(async () => ({ controller: task, status: serviceWorker })));
      // Must open the Send card with the paid hold disclosure instead of auto-dispatching on the Ask click.
      await waitFor(() => {
        expect(document.querySelector('[data-general-image-send-card="true"]')).not.toBeNull();
        expect(document.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent)
          .toBe(formatSendCardPaidHoldDisclosure(generalImagePaidHoldSummary(1, serviceWorker.imageService!.maxCostMicrosPerCall), null));
      });
      expect(task.start).not.toHaveBeenCalled();
      expect(document.querySelector('[data-general-image-express="true"]')).toBeNull();
      // Clicking the disclosed Send button on the card starts with the remembered paid setup.
      const sendWithoutPhoto = screen.getByRole('button', { name: SEND_COPY.sendWithoutPhoto });
      await waitFor(() => expect(sendWithoutPhoto).toHaveProperty('disabled', false));
      fireEvent.click(sendWithoutPhoto);
      await waitFor(() => expect(task.start).toHaveBeenCalledTimes(1));
      expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ maxImageCostMicros: 1_500_000, maxModelCostMicros: 900_000 }));
      expect(vi.mocked(task.start).mock.calls[0]![0]).not.toHaveProperty('originalReferenceSharing');
    });

    it('starts from Ask with no image service when the remembered choice is off, even if the engine offers one', async () => {
      generalImageSessionSetup.set({ pairingAddress: 'remembered', sharePreviews: false, maxModelCostMicros: 900_000, pace: 'until-accepted', ...off });
      const task = controller();
      express(vi.fn(async () => ({ controller: task, status: serviceWorker })));
      await waitFor(() => expect(task.start).toHaveBeenCalledTimes(1));
      expect(task.start).toHaveBeenCalledWith(expect.objectContaining({ maxImageCostMicros: 0 }));
      expect(vi.mocked(task.start).mock.calls[0]![0]).not.toHaveProperty('originalReferenceSharing');
    });

    it('hands the choice back to the form when the engine now names a different image service', async () => {
      generalImageSessionSetup.set({ pairingAddress: 'remembered', sharePreviews: false, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: true, maxImageCostMicros: 1_500_000, imageServiceName: 'openai / older-image-model' });
      const task = controller();
      express(vi.fn(async () => ({ controller: task, status: serviceWorker })));
      await waitFor(() => expect(screen.getByText(COPY.expressImageServiceChanged)).toBeTruthy());
      expect(task.start).not.toHaveBeenCalled();
      expect((screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent }) as HTMLInputElement).checked).toBe(false);
      expect(document.querySelector('[data-general-image-express="true"]')).toBeNull();
    });

    it('keeps the exact spend line in Details while running and once finished', async () => {
      const task = await handStart(serviceWorker, () => undefined);
      const line = () => document.querySelectorAll('[data-general-image-spend="true"]');
      expect(line()).toHaveLength(0);
      act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'planning', modelCostMicros: 210_000 }));
      expect(line()).toHaveLength(1);
      expect(screen.getByLabelText(PROGRESS_COPY.progress).contains(line()[0]!)).toBe(false);
      const details = document.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')!;
      expect(details.open).toBe(false);
      expect(details.contains(line()[0]!)).toBe(true);
      expect(line()[0]!.textContent).toBe(generalImageSpendCopy(210000,5000000,0,2000000));
      act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'stopped', modelCostMicros: 210_000, imageCostMicros: 250_000 }));
      expect(line()).toHaveLength(1);
      expect(line()[0]!.textContent).toBe(generalImageSpendCopy(210000,5000000,250000,2000000));
      // Once activity ends the status line is gone and the spend is inside Details.
      expect(screen.queryByLabelText(PROGRESS_COPY.progress)).toBeNull();
      expect(document.querySelector('details[data-general-image-details="true"]')!.contains(line()[0]!)).toBe(true);
    });

    it('is the ordinary form when nothing is remembered', () => {
      express(vi.fn(async () => null));
      expect(screen.getByLabelText(SETUP_COPY.pairingAddress)).toBeTruthy();
      expect(document.querySelector('[data-general-image-express="true"]')).toBeNull();
    });
  });

  describe('before a task (ASK6)', () => {
    const capture = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }));
    const kept = { pairingAddress: 'kept', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-complete' as const, ...off };
    function open(pairWorker: PairWorker, extra: Partial<Parameters<typeof GeneralImageTaskPanel>[0]> = {}) {
      return render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
        readAsset={vi.fn(async () => source)} captureCurrentPhoto={capture} {...extra} /></TooltipProvider>);
    }
    const addressDisclosure = () => document.querySelector<HTMLDetailsElement>('details[data-general-image-address="true"]')!;
    const engineStatus = () => document.querySelector('[data-general-image-engine-status]')?.getAttribute('data-general-image-engine-status');

    it('connects with the connection kept for the tab without showing the address, and chooses nothing (ADR 0097)', async () => {
      generalImageSessionSetup.set(kept);
      capture.mockClear();
      const task = controller();
      const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
      open(pairWorker);
      expect(addressDisclosure().open).toBe(false);
      await waitFor(() => expect(engineStatus()).toBe('connected'));
      expect(pairWorker).toHaveBeenCalledExactlyOnceWith('kept', expect.any(AbortSignal));
      expect(capture).not.toHaveBeenCalled();
      expect(task.start).not.toHaveBeenCalled();
      // The form keeps its own defaults: the kept choices are used only by a start from Ask's own box.
      expect((screen.getByLabelText(SETUP_COPY.previews) as HTMLInputElement).checked).toBe(false);
      expect(generalImageSessionSetup.get()).toEqual(kept);
    });

    it('forgets a kept connection whose engine is gone and says how to start it', async () => {
      generalImageSessionSetup.set(kept);
      const pairWorker = vi.fn(async () => null);
      open(pairWorker);
      await waitFor(() => expect(generalImageSessionSetup.get()).toBeNull());
      expect(pairWorker).toHaveBeenCalledTimes(1);
      expect(engineStatus()).toBe('not-running');
      expect(screen.getAllByText(COPY.unavailable).length).toBeGreaterThan(0);
    });

    it('does not pair on open with nothing kept or offered, and opens the address only when asked', () => {
      const pairWorker = vi.fn(async () => null);
      const first = open(pairWorker);
      expect(addressDisclosure().open).toBe(false);
      expect(engineStatus()).toBe('not-running');
      first.unmount();
      open(pairWorker, { revealAddress: true });
      expect(addressDisclosure().open).toBe(true);
      expect(pairWorker).not.toHaveBeenCalled();
    });

    it('shows a request from Ask as its words, and a collection request in its box', () => {
      const first = open(vi.fn(async () => null));
      expect(screen.getByText(SETUP_COPY.requestQuote('Replace the sign'))).toBeTruthy();
      expect(screen.queryByRole('textbox', { name: SETUP_COPY.goal })).toBeNull();
      first.unmount();
      open(vi.fn(async () => null), { initialGoal: '' });
      expect(screen.getByRole('textbox', { name: SETUP_COPY.goal })).toBeTruthy();
    });

    it('keeps More Ways to Work closed even when task Details were left open', () => {
      sessionStorage.setItem('gimpshop.generalImage.detailsOpen', 'open');
      try {
        open(vi.fn(async () => null));
        const more = document.querySelector<HTMLDetailsElement>('details[data-general-image-more-ways="true"]')!;
        expect(more.open).toBe(false);
        expect(more.className).toBe('border-t border-border');
        expect(more.querySelector('summary')!.className).toBe(document.querySelector('details[data-general-image-shared="true"] > summary')!.className);
        expect(more.contains(screen.getByRole('button', { name: METHODS_COPY.open }))).toBe(true);
      } finally { sessionStorage.removeItem('gimpshop.generalImage.detailsOpen'); }
    });

    it('keeps the before-a-task view to a few visible controls and about a hundred words', () => {
      // Before ASK6, with Details remembered open: 11 visible inputs (2 of them files), 5 buttons, 362 words; closed: 4 inputs, 142 words.
      sessionStorage.setItem('gimpshop.generalImage.detailsOpen', 'open');
      try {
        const view = open(vi.fn(async () => null));
        const visible = (element: Element, srOnlyCounts = false) => {
          if (element.closest('[hidden]') || (!srOnlyCounts && element.closest('.sr-only'))) return false;
          for (let node = element.parentElement; node; node = node.parentElement) {
            if (node instanceof HTMLDetailsElement && !node.open && ![...node.children].some(child => child.tagName === 'SUMMARY' && child.contains(element))) return false;
          }
          return true;
        };
        const root = view.container.querySelector('[data-general-image-task="true"]')!;
        const inputs = [...root.querySelectorAll('input, textarea, select')].filter(element => visible(element, true));
        const buttons = [...root.querySelectorAll('button')].filter(element => visible(element));
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let words = 0;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.parentElement && visible(node.parentElement) && !node.parentElement.closest('[aria-live]')) words += (node.textContent ?? '').split(/\s+/).filter(Boolean).length;
        expect(inputs.length).toBeLessThanOrEqual(3);
        expect(screen.queryByRole('group', { name: GENERAL_IMAGE_CANDIDATE_COPY.optionsLabel })).toBeNull();
        expect(buttons.length).toBeLessThanOrEqual(4);
        expect(words).toBeLessThanOrEqual(125);
      } finally { sessionStorage.removeItem('gimpshop.generalImage.detailsOpen'); }
    });
  });
});


it('keeps failed checks and spending stops outside Details without inventing them for a passing result', async () => {
  const ready = { ...idle, taskId: 'task-1', phase: 'ready' as const, source, candidates: [candidate], selectedCandidateId: candidate.id };
  const live = liveController(ready);
  await pairTask(live.controller);
  expect(document.querySelector('[data-general-image-attention]')).toBeNull();
  act(() => live.setView({ ...ready, candidates: [{ ...candidate, hardChecks: 'failed' }] }));
  const details = document.querySelector('[data-general-image-details]')!;
  expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(RESULT_COPY.checkFailed);
  expect(details.contains(document.querySelector('[data-general-image-attention]'))).toBe(false);
  act(() => live.setView({ ...ready, terminalReason: 'model-allowance' }));
  expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(RESULT_COPY.spendingStopped);
  act(() => live.setView(ready));
  expect(document.querySelector('[data-general-image-attention]')).toBeNull();
});

it('attaches a reference beside the question, and sends it only with Answer', async () => {
  const task = controller({ ...idle, taskId: 'task', phase: 'needs-input', source, question: { text: 'Could you upload a reference photo?', options: [] } });
  const reference = { ...source, id: 'reference', role: 'reference' as const };
  const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn(async () => reference)} captureCurrentPhoto={vi.fn(async () => null)} /></TooltipProvider>);
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(pairWorker).toHaveBeenCalled());
  const question = screen.getByText('Could you upload a reference photo?').closest('section')!;
  const input = within(question).getByLabelText(SETUP_COPY.addReference);
  fireEvent.change(input, { target: { files: [new File(['reference'], 'reference.png', { type: 'image/png' })] } });
  await waitFor(() => expect(within(question).getByText(source.name)).toBeTruthy());
  expect(task.answer).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(COPY.answer), { target: { value: 'Use this reference' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.answer }));
  expect(task.answer).toHaveBeenCalledWith('Use this reference', [reference]);
});

it('shows a plain critic-rejected warning beside Keep, focuses the conversation input, and does not duplicate the critic line', async () => {
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:rejected'), revokeObjectURL: vi.fn() }));
  act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc' } }));
  try {
    const reviewSummary = 'Cooled the men and lockers, but the locker tops still had a hard cut-out edge.';
    const revised = { ...candidate, review: 'revise' as const, reviewRevision: 0, reviewSummary };
    const task = liveController({ ...idle });
    await pairTask(task.controller);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
    act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [revised], selectedCandidateId: revised.id }));

    await waitFor(() => expect(workspace.querySelector('[data-general-image-canvas-result-bar="true"]')).not.toBeNull());
    const bar = workspace.querySelector('[data-general-image-canvas-result-bar="true"]') as HTMLElement;
    const keepButton = within(bar).getByRole('button', { name: COPY.keep });
    expect(keepButton).toHaveProperty('disabled', false);
    const warning = bar.querySelector('[data-ask-result-check-text="true"]');
    // The one check line says the critic's finding in its own words (the "not satisfied" preface is retired).
    expect(warning?.textContent).toBe(reviewSummary);

    // Default focus lands on the conversation input, not on Keep.
    const conversationInput = document.getElementById('general-image-direction');
    await waitFor(() => expect(document.activeElement).toBe(conversationInput));
    expect(document.activeElement).not.toBe(keepButton);

    // No duplicated "Checked: <same sentence>" right underneath the headline in the panel.
    const body = document.querySelector('[data-general-image-body="true"]')!;
    expect(body.querySelector('[data-general-image-review-advice="true"]')).toBeNull();
    const visibleHeadline = body.querySelector('[data-general-image-result-headline]');
    expect(visibleHeadline?.textContent).toContain(reviewSummary);
  } finally {
    workspace.remove();
    act(() => useEditorStore.setState({ document: null }));
  }
});

it('checks the live Keep decision when the selected alternate has the same id across a revision change', async () => {
  const alternate = { ...candidate, id: 'candidate-1-runner', localVariant: { winnerId: 'candidate-1', option: 'donor' }, reviewRevision: 0 };
  const ready: GeneralImageTaskView = { ...idle, taskId: 'task-1', phase: 'ready', source,
    candidates: [alternate], selectedCandidateId: alternate.id };
  const task = liveController(ready);
  await pairTask(task.controller);
  const keep = screen.getByRole<HTMLButtonElement>('button', { name: COPY.keep });
  expect(keep.disabled).toBe(false);
  const stale: GeneralImageTaskView = { ...ready, phase: 'planning', intentRevision: 1, selectedKeepCheck: 'failed' };
  vi.spyOn(task.controller, 'getSnapshot').mockReturnValueOnce(stale);
  fireEvent.click(keep);
  expect(task.controller.keep).not.toHaveBeenCalled();
});

it.each(['', 'Keep the background'])('continues a stopped assignment with the exact on-photo correction (sidebar: %j)', async sidebar => {
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  const photo = createBlankDocument(1, 1, 'Photo');
  act(() => useEditorStore.setState({ document: photo }));
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:stopped-draft');
    static revokeObjectURL = vi.fn();
  });
  const ready: GeneralImageTaskView = { ...idle, taskId: 'task-1', phase: 'idle', source, canContinue: true,
    candidates: [candidate], selectedCandidateId: candidate.id };
  const task = liveController(ready);
  try {
    const captureCurrentPhoto = vi.fn(async () => ({
      asset: source, binding: { documentId: photo.id, revision: photo.revision, generation: 1 }, sourceKey: null,
    }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit photo" onClose={vi.fn()}
      pairWorker={async () => ({ controller: task.controller, status: worker })}
      readAsset={async () => null} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'fake-local' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    act(() => task.setView({ ...ready, phase: 'stopped' }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.continuationDirection }), { target: { value: sidebar } });
    const firstReason = REFINE_COPY.reasons.edges;
    fireEvent.keyDown(await within(workspace).findByRole('button', { name: REFINE_COPY.moreMenuName }), { key: 'Enter' });
    fireEvent.click(within(screen.getByRole('menu', { name: REFINE_COPY.moreMenuName })).getByRole('menuitem', { name: firstReason.label }));
    expect(task.controller.continueAssignment).toHaveBeenCalledExactlyOnceWith(firstReason.text);
  } finally {
    workspace.remove();
    act(() => useEditorStore.setState({ document: null }));
  }
});

it('opens a deferred local option while the active draft stays available', async () => {
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  const photo = createBlankDocument(1, 1, 'Photo');
  act(() => useEditorStore.setState({ document: photo }));
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:deferred-alternative');
    static revokeObjectURL = vi.fn();
  });
  const winner = { ...candidate, reviewRevision: 0 };
  const alternative = { ...winner, id: 'candidate-1-donor', localVariant: { winnerId: winner.id, option: 'donor' } };
  const offer = { winnerId: winner.id, loading: false };
  const ready: GeneralImageTaskView = { ...idle, taskId: 'task-1', phase: 'ready', source,
    candidates: [winner], selectedCandidateId: winner.id, localAlternatives: offer };
  const task = liveController(idle);
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const open = vi.fn(async () => {
    task.setView({ ...ready, localAlternatives: { ...offer, loading: true } });
    await pending;
    task.setView({ ...ready, localAlternatives: undefined, candidates: [winner, alternative] });
  });
  const captureCurrentPhoto = vi.fn(async () => ({
    asset: source, binding: { documentId: photo.id, revision: photo.revision, generation: 1 }, sourceKey: null,
  }));
  try {
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit photo" onClose={vi.fn()}
      pairWorker={async () => ({ controller: { ...task.controller, openLocalAlternatives: open }, status: worker })}
      readAsset={async () => null} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'local' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.start }).disabled).toBe(false));
    act(() => task.setView(ready));
    // The refine row's Try again opens the on-device alternatives; they arrive as version tiles above the bar.
    const refine = await within(workspace).findByRole('group', { name: REFINE_COPY.group });
    fireEvent.click(within(refine).getByRole('button', { name: REFINE_COPY.tryAgain }));
    expect(open).toHaveBeenCalledExactlyOnceWith(winner.id);
    expect(task.controller.steer).not.toHaveBeenCalled();
    expect(within(workspace).getByRole<HTMLButtonElement>('button', { name: COPY.keep }).getAttribute('aria-disabled')).toBeNull();
    await act(async () => { finish(); await pending; });
    const strip = within(workspace).getByRole('group', { name: ASK_VERSIONS_COPY.group });
    fireEvent.click(within(strip).getByRole('button', { name: ASK_VERSIONS_COPY.version('2', undefined) }));
    expect(task.controller.selectCandidate).toHaveBeenCalledWith(alternative.id);
    expect(task.controller.keep).not.toHaveBeenCalled();
  } finally {
    finish();
    workspace.remove();
    act(() => useEditorStore.setState({ document: null }));
  }
});

it('never hands Keep an undisplayed alternate after an image decode failure', async () => {
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  const photo = createBlankDocument(1, 1, 'Photo');
  act(() => useEditorStore.setState({ document: photo }));
  let urls = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:review-product-' + String(++urls));
    static revokeObjectURL = vi.fn();
  });
  const winner = { ...candidate, reviewRevision: 0 };
  const alternate = { ...winner, id: 'candidate-1-alternate', localVariant: { winnerId: winner.id, option: 'alternate' },
    pixels: { width: 1, height: 1, rgbaBase64: 'AQID/w==' } };
  const ready: GeneralImageTaskView = { ...idle, taskId: 'task-1', phase: 'ready', source,
    candidates: [winner, alternate], selectedCandidateId: winner.id };
  const task = liveController({ ...ready, phase: 'idle' });
  vi.mocked(task.controller.selectCandidate).mockImplementation(id => task.setView({ ...ready, selectedCandidateId: id }));
  try {
    const captureCurrentPhoto = vi.fn(async () => ({
      asset: source, binding: { documentId: photo.id, revision: photo.revision, generation: 1 }, sourceKey: null,
    }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit photo" onClose={vi.fn()}
      pairWorker={async () => ({ controller: task.controller, status: worker })}
      readAsset={async () => null} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'fake-local' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    act(() => task.setView(ready));
    const strip = await within(workspace).findByRole('group', { name: ASK_VERSIONS_COPY.group });
    expect(workspace.querySelector('[data-general-image-canvas-result="candidate-1"]')).not.toBeNull();
    const decode = vi.fn().mockRejectedValue(new DOMException('Decode failed', 'EncodingError'));
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: decode });
    fireEvent.click(within(strip).getByRole('button', { name: ASK_VERSIONS_COPY.version('2', undefined) }));
    await waitFor(() => expect(decode).toHaveBeenCalled());
    const result = workspace.querySelector<HTMLElement>('[data-general-image-canvas-result]');
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect({
      selection: task.controller.getSnapshot().selectedCandidateId,
      painted: result?.dataset.generalImageCanvasResult,
      keptUnseenDraft: vi.mocked(task.controller.keep).mock.calls.length > 0
        && task.controller.getSnapshot().selectedCandidateId === alternate.id,
    }).toEqual({ selection: winner.id, painted: winner.id, keptUnseenDraft: false });
  } finally {
    Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
    workspace.remove();
    act(() => useEditorStore.setState({ document: null }));
  }
});

it('defers background Enhanced upgrade while hovering Keep, switches cleanly on click, and gates zero-outside badge on post-verifier proof', async () => {
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  const photo = createBlankDocument(2, 2, 'Photo');
  act(() => useEditorStore.setState({ document: photo }));
  let urls = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:g10-panel-' + String(++urls));
    static revokeObjectURL = vi.fn();
  });
  const src2x2 = { id: 'src-2x2', name: 'photo.png', role: 'source' as const, width: 2, height: 2, rgbaBase64: btoa(String.fromCharCode(...new Uint8Array(16).fill(100))) };
  const localPx = { width: 2, height: 2, rgbaBase64: btoa(String.fromCharCode(...new Uint8Array(16).fill(140))) };
  const enhancedPx = { width: 2, height: 2, rgbaBase64: btoa(String.fromCharCode(...new Uint8Array(16).fill(180))) };
  const verifiedLock = {
    changedAreaMaskAlpha8Base64: btoa(String.fromCharCode(255, 255, 0, 0)),
    width: 2,
    height: 2,
    inwardFeatherPx: 2,
    outsideAreaMaxDelta: 0,
    outsideAreaChangedPixels: 0,
    insideAreaChangedPixels: 2,
    editableAreaPixels: 2,
    summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence,
  };
  const localCandidate: GeneralImageCandidate = {
    ...candidate,
    id: 'cand-local',
    pixels: localPx,
    reviewRevision: 0,
    pixelLock: verifiedLock,
    editScope: { kind: 'region' },
  };
  const enhancedCandidate: GeneralImageCandidate = {
    ...candidate,
    id: 'cand-enhanced',
    pixels: enhancedPx,
    reviewRevision: 0,
    pixelLock: verifiedLock,
    editScope: { kind: 'region' },
  };
  const baseView: GeneralImageTaskView = {
    ...idle,
    taskId: 'task-g10',
    assignmentId: 'asg-g10',
    phase: 'ready',
    source: src2x2,
    candidates: [localCandidate],
    selectedCandidateId: localCandidate.id,
    imageCostMicros: 40_000,
    spendSnapshot: {
      assignmentId: 'asg-g10',
      allowanceMicros: 500_000,
      settledMicros: 40_000,
      heldMicros: 0,
      unconfirmedMicros: 0,
      remainingMicros: 460_000,
      calls: [],
    },
  };
  const task = liveController({ ...idle });
  task.controller.followupCandidateLineage = id => ({
    isPaidImageCandidate: id === enhancedCandidate.id,
    isGenerativeDerived: id === enhancedCandidate.id,
  });
  vi.mocked(task.controller.selectCandidate).mockImplementation(id => {
    const current = task.controller.getSnapshot();
    task.setView({ ...current, selectedCandidateId: id });
  });
  const counters = { reached: 0, hoverDeferred: 0, switchedToEnhanced: 0, adversarialUnverifiedRejected: 0 };
  try {
    const captureCurrentPhoto = vi.fn(async () => ({
      asset: src2x2,
      binding: { documentId: photo.id, revision: photo.revision, generation: 1 },
      sourceKey: null,
    }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Remove the badge" onClose={vi.fn()}
      pairWorker={async () => ({ controller: task.controller, status: { ...worker, imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'rev-1' } } })}
      readAsset={async () => null} captureCurrentPhoto={captureCurrentPhoto} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'fake-local' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));

    // Local draft arrives first and is displayed on canvas.
    act(() => task.setView(baseView));
    const keepButton = await within(workspace).findByRole('button', { name: COPY.keep });
    expect(workspace.querySelector('[data-general-image-canvas-result="cand-local"]')).not.toBeNull();
    counters.reached += 1;

    // Hover Keep on Local, then background Enhanced arrives -> must NOT swap displayed draft away from Local!
    fireEvent.pointerEnter(keepButton);
    act(() => task.setView({
      ...baseView,
      candidates: [localCandidate, enhancedCandidate],
      selectedCandidateId: enhancedCandidate.id,
    }));
    expect(workspace.querySelector('[data-general-image-canvas-result="cand-local"]')).not.toBeNull();
    // Both drafts are version tiles above the bar; the photo's tile stays the local one.
    const tile = (id: string) => workspace.querySelector(`[data-ask-version="${id}"] button`);
    expect(tile('cand-local')?.getAttribute('aria-pressed')).toBe('true');
    expect(tile('cand-enhanced')?.getAttribute('aria-pressed')).toBe('false');
    expect(workspace.querySelector('[data-general-image-settled-spend="true"]')?.textContent).toBe(RESULT_COPY.lineSpend('$0.04', 0));
    expect(workspace.querySelector('[data-general-image-zero-outside-badge="true"]')?.textContent).toBe('0 pixels changed outside');
    counters.hoverDeferred += 1;

    // Clicking Enhanced ($0.04) switches cleanly to Enhanced.
    fireEvent.pointerLeave(keepButton);
    fireEvent.click(tile('cand-enhanced')!);
    expect(workspace.querySelector('[data-general-image-canvas-result="cand-enhanced"]')).not.toBeNull();
    expect(tile('cand-enhanced')?.getAttribute('aria-pressed')).toBe('true');
    counters.switchedToEnhanced += 1;

    // Adversarial: tampered pixelLock (outsideAreaChangedPixels: 1) MUST suppress the zero-outside badge.
    act(() => task.setView({
      ...baseView,
      candidates: [localCandidate, { ...enhancedCandidate, pixelLock: { ...verifiedLock, outsideAreaChangedPixels: 1, outsideAreaMaxDelta: 1 } }],
      selectedCandidateId: enhancedCandidate.id,
    }));
    expect(workspace.querySelector('[data-general-image-zero-outside-badge="true"]')).toBeNull();
    counters.adversarialUnverifiedRejected += 1;

    expect(counters.reached).toBeGreaterThan(0);
    expect(counters.hoverDeferred).toBeGreaterThan(0);
    expect(counters.switchedToEnhanced).toBeGreaterThan(0);
    expect(counters.adversarialUnverifiedRejected).toBeGreaterThan(0);
  } finally {
    workspace.remove();
    act(() => useEditorStore.setState({ document: null }));
  }
});


describe('kept Ask continuation', () => {
  it.each(['send', 'draft', 'model-spent', 'image-spent'] as const)('serves one continuation: %s', async mode => {
    const photo = createBlankDocument(1, 1, 'Photo');
    act(() => { useEditorStore.setState({ document: photo }); useEditorStore.getState().clearHistory(); });
    const binding = { documentId: photo.id, revision: 1, generation: 1 };
    const original = { ...source, rgbaBase64: 'AAAA/w==' };
    const edited = { ...source, rgbaBase64: '/wAA/w==' };
    const start = vi.fn();
    const create = vi.fn(() => {
      const task = liveController(idle);
      task.controller.start = vi.fn(async input => {
        start(input);
        task.setView({ ...idle, taskId: 'kept-test', source: original, phase: 'ready', goal: input.goal,
          modelCostMicros: mode === 'model-spent' ? 900_000 : 0,
          imageCostMicros: mode === 'image-spent' ? 250_000 : 0,
          candidates: [{ ...candidate, pixels: edited }], selectedCandidateId: candidate.id });
      });
      task.controller.keep = vi.fn(async () => {
        useEditorStore.getState().addLayer({ name: 'Engine result' });
        return { status: 'published' as const, historyEntryId: 'keep', layerId: useEditorStore.getState().activeLayerId!, form: 'replacement' as const, binding, sourceKey: 'kept' };
      });
      return task.controller;
    });
    const wrapper = createGeneralImageFollowupController(create, {
      capture: vi.fn(async () => ({ asset: edited, binding: { ...binding, revision: 2 }, sourceKey: 'kept' })),
      publish: vi.fn(async publication => {
        useEditorStore.getState().addLayer({ name: 'Engine result' });
        return { status: 'published' as const, historyEntryId: 'keep', layerId: useEditorStore.getState().activeLayerId!, form: publication.form, binding, sourceKey: 'kept' };
      }),
    }, worker.modelRouting.routine.maxCostMicrosPerCall);
    await wrapper.start({ goal: 'Replace the logo', assets: [original], binding, sourceKey: 'original', sharePreviews: true,
      maxModelCostMicros: 900_000, maxImageCostMicros: 250_000 });
    const followups = generalImageFollowups(wrapper)!;
    const send = vi.spyOn(followups, 'send');
    const onContinueDeclined = vi.fn();
    const props = { initialGoal: 'Replace the logo', onClose: vi.fn(), pairWorker: vi.fn(async () => ({ controller: wrapper, status: mode === 'image-spent' ? serviceWorker : worker })),
      readAsset: vi.fn(async () => original), captureCurrentPhoto: vi.fn(async () => ({ asset: original, binding, sourceKey: 'original' })), onContinueDeclined };
    const { rerender } = render(<TooltipProvider><GeneralImageTaskPanel {...props} /></TooltipProvider>);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.keep }));
    await waitFor(() => expect(wrapper.getSnapshot().phase).toBe('published'));
    expect(followups.snapshot().count).toBe(1);
    const previousPasses = start.mock.calls.length;
    const previousCreates = create.mock.calls.length;
    const continueGoal = { id: 1, goal: 'Make the logo smaller', send: mode !== 'draft' };
    rerender(<TooltipProvider><GeneralImageTaskPanel {...props} continueGoal={continueGoal} /></TooltipProvider>);
    if (mode === 'send') {
      await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith(continueGoal.goal));
      expect(onContinueDeclined).not.toHaveBeenCalled();
      expect(document.querySelector('[data-general-image-send-card]')).toBeNull();
    } else {
      if (mode === 'draft') {
        expect((document.getElementById('general-image-direction') as HTMLInputElement).value).toBe(continueGoal.goal);
        expect(onContinueDeclined).not.toHaveBeenCalled();
      } else expect(onContinueDeclined).toHaveBeenCalledExactlyOnceWith(continueGoal.goal);
      expect(send).not.toHaveBeenCalled();
      expect(start).toHaveBeenCalledTimes(previousPasses);
      expect(create).toHaveBeenCalledTimes(previousCreates);
    }
    rerender(<TooltipProvider><GeneralImageTaskPanel {...props} continueGoal={{ ...continueGoal }} /></TooltipProvider>);
    expect(send).toHaveBeenCalledTimes(mode === 'send' ? 1 : 0);
    wrapper.dispose();
  });
});

describe('a layer-program draft', () => {
  const program: LayerProgram = {
    programId: 'prog-panel-1', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'i-1', say: 'Center the locker in a square frame.', layerId: 'reframe' }],
    queries: [], pre: [], post: [], attempts: [],
    reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] },
  };
  const doubt: Doubt = { layerId: 'reframe', primitive: 'seam', about: 'what', box: { left: 7800, top: 8200, right: 9400, bottom: 9600 }, from: 'review', gating: false, note: 'A faint shadow remains near the right edge.' };
  const draft: GeneralImageCandidate = { ...candidate, layerProgram: true, review: 'accepted', reviewRevision: 0 };
  const following = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  async function startWithFollowups(view: GeneralImageTaskView) {
    const live = liveController(idle);
    const task = createGeneralImageFollowupController(() => live.controller, { capture: vi.fn(), publish: vi.fn() });
    await pairTask(task);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(live.controller.start).toHaveBeenCalledTimes(1));
    act(() => live.setView(view));
    return task;
  }

  it('puts Fine-tune and the doubts above the follow-ups so the draft controls come first', async () => {
    await startWithFollowups({ ...idle, taskId: 'task-1', phase: 'ready', source, goal: 'Center the locker',
      candidates: [draft], selectedCandidateId: draft.id, layerProgram: program, layerProgramVerdict: { state: 'look', doubts: [doubt] } });
    const followups = document.querySelectorAll('[data-general-image-followups="true"]');
    expect(followups).toHaveLength(1);
    for (const marker of ['layer-program-panel', 'doubts-list', 'steer-controls']) {
      const element = document.querySelector(`[data-general-image-${marker}="true"]`);
      expect(element, marker).not.toBeNull();
      expect(following(element!, followups[0]!), marker).toBe(true);
    }
  });

  it('mid-run shows the request, the rail and the try with its plain critic label, and no verdict flip, fix chips or Try Again', async () => {
    const flagged: Doubt = { ...doubt, note: 'crop-2 shows a 3px chromatic halo where inpainting met the table.' };
    const repairing = { ...draft, review: 'revise' as const, reviewSummary: 'crop-2 shows a 3px chromatic halo where inpainting met the table.' };
    const workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:attempt'), revokeObjectURL: vi.fn() }));
    act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc' } }));
    try {
    await startWithFollowups({ ...idle, taskId: 'task-1', phase: 'experimenting', source, goal: 'Remove the cable', startedAt: Date.now(),
      activeRequest: { kind: 'experiment', startedAt: Date.now() }, candidates: [repairing], selectedCandidateId: repairing.id,
      layerProgram: program, layerProgramVerdict: { state: 'look', doubts: [flagged] } });
    // What the panel shows: everything outside the closed Details disclosure.
    const shown = document.querySelector('[data-general-image-task]')!.cloneNode(true) as Element;
    expect(shown.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')?.open).toBe(false);
    shown.querySelectorAll('details[data-general-image-details="true"] > :not(summary)').forEach(node => node.remove());
    const panelText = shown.textContent!;
    expect(document.querySelector('[data-general-image-request-quote]')).not.toBeNull();
    expect(document.querySelectorAll('[data-general-image-rail-step]')).toHaveLength(4);
    expect(document.querySelector('[data-general-image-try="flagged"]')).not.toBeNull();
    expect(document.querySelector('[data-general-image-try="drafting"]')).not.toBeNull();
    expect(document.querySelector('[data-general-image-try-reason]')?.textContent).toBe('Area 2 shows a thin colored edge where fill met the table');
    expect(panelText).not.toContain(LAYER_PROGRAM_COPY.verdictLook);
    expect(panelText).not.toMatch(/crop-2|inpainting|\d+\s?s so far/i);
    expect(document.querySelector('[data-general-image-doubt-repair-button]')).toBeNull();
    expect(document.querySelector('[data-general-image-followups="true"]')).toBeNull();
    expect(within(document.querySelector<HTMLElement>('[data-general-image-task]')!).queryByRole('button', { name: RESULT_COPY.fixSomething })).toBeNull();
    // The repair round pins what it fixes on the photo without a hover.
    await waitFor(() => expect(document.querySelector('[data-general-image-doubt-focus-box]')?.getAttribute('aria-label')).toBe(PROGRESS_COPY.fixing(PROGRESS_COPY.fixingNoun.seam)));
    } finally { workspace.remove(); act(() => useEditorStore.setState({ document: null })); }
  });

  it('gives a paused run its review tools back: Fine-tune and the follow-ups show while held, the tries strip does not', async () => {
    await startWithFollowups({ ...idle, taskId: 'task-1', phase: 'held', source, goal: 'Center the locker', startedAt: Date.now(),
      candidates: [draft], selectedCandidateId: draft.id, layerProgram: program, layerProgramVerdict: { state: 'look', doubts: [doubt] } });
    expect(document.querySelector('[data-general-image-layer-program-panel="true"]')).not.toBeNull();
    expect(document.querySelector('[data-general-image-followups="true"]')).not.toBeNull();
    expect(document.querySelector('[data-general-image-tries="true"]')).toBeNull();
  });

  it('keeps the follow-ups above the result headline for a draft without a layer program', async () => {
    await startWithFollowups({ ...idle, taskId: 'task-1', phase: 'ready', source, goal: 'Center the locker',
      candidates: [{ ...candidate, review: 'accepted', reviewRevision: 0 }], selectedCandidateId: candidate.id });
    const followups = document.querySelectorAll('[data-general-image-followups="true"]');
    expect(followups).toHaveLength(1);
    const headline = document.querySelector('[data-general-image-result-headline]');
    expect(headline).not.toBeNull();
    expect(following(followups[0]!, headline!)).toBe(true);
  });

  it('after a typed undo on the lone first step, returns to the original with no step strip in the panel', async () => {
    const task = await startWithFollowups({ ...idle, taskId: 'task-1', phase: 'ready', source, goal: 'Center the locker',
      candidates: [draft], selectedCandidateId: draft.id, layerProgram: program, layerProgramVerdict: { state: 'clean', doubts: [] } });
    const session = () => generalImageFollowups(task)!.snapshot();
    expect(session()).toMatchObject({ count: 1, selected: 1 });
    expect(screen.queryByRole('group', { name: FOLLOWUP_COPY.steps })).toBeNull();
    expect(screen.queryByRole('button', { name: FOLLOWUP_COPY.undo })).toBeNull();
    const direction = screen.getByLabelText(ACTION_COPY.direction) as HTMLInputElement;
    fireEvent.change(direction, { target: { value: 'undo that' } });
    await act(async () => { fireEvent.submit(direction.closest('form')!); });
    await waitFor(() => expect(session().selected).toBe(0));
    // The panel's step strip is retired (wire-engres); the versions strip above the result bar holds versions.
    expect(screen.queryByRole('group', { name: FOLLOWUP_COPY.steps })).toBeNull();
  });

  describe('a keepable partial layer-program draft', () => {
    const gating: Doubt = { ...doubt, gating: true };
    const partial = (overrides: Partial<GeneralImageTaskView> = {}, selectedOverrides: Partial<GeneralImageCandidate> = {}): GeneralImageTaskView => {
      const retained: GeneralImageCandidate = { ...draft, review: 'revise', reviewSummary: 'Edge still visible', ...selectedOverrides };
      return { ...idle, taskId: 'task-1', phase: 'partial', source, goal: 'Center the locker', candidates: [retained], selectedCandidateId: retained.id,
        layerProgram: program, layerProgramVerdict: { state: 'partial', doubts: [gating] }, summary: LAYER_PROGRAM_COPY.partialDraftUnfinished,
        delivery: { candidateId: retained.id, basis: 'best-effort', source: 'controller', stopReason: 'cannot-meet', gate: { pass: true, failures: [], measured: [] }, rank: [] },
        ...overrides };
    };
    async function withDocument(run: () => Promise<void>) {
      const before = useEditorStore.getState();
      act(() => useEditorStore.setState({ document: createBlankDocument(32, 24, 'Photo') }));
      try { await run(); } finally { act(() => useEditorStore.setState({ document: before.document })); }
    }

    it('a finished task with no verdict says the draft was not checked, never that a check is running', () => withDocument(async () => {
      await pairTask(controller(partial({ layerProgramVerdict: null, summary: '', unmet: [] })));
      const text = document.querySelector('[data-general-image-attention]')?.textContent ?? '';
      expect(text).toBe(FAILURE_COPY.notCheckedSentence);
      expect(screen.queryByText(FAILURE_COPY.checkingResult)).toBeNull();
    }));

    it('the snapshot a stalled critic leaves says the check could not finish, not the draft note', () => withDocument(async () => {
      const lookDoubt: Doubt = { ...doubt, from: 'measured', note: 'Visual review could not complete. Inspect the draft before keeping.' };
      await pairTask(controller(partial({
        layerProgramVerdict: { state: 'look', doubts: [lookDoubt], reviewIncomplete: true }, summary: 'This is the best draft I could make.', unmet: [lookDoubt.note],
        delivery: { candidateId: 'candidate-1', basis: 'best-effort', source: 'controller', stopReason: 'repair-failed', gate: { pass: true, failures: [], measured: [] }, rank: [] },
      }, { id: 'candidate-1' })));
      expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(FAILURE_COPY.checkUnfinished);
    }));

    it('keeps the partial sentence, Keep and both Keep-and-Finish buttons in view and tucks only the diagnostic away', () => withDocument(async () => {
      await pairTask(controller(partial()));
      const recovery = screen.getByRole('region', { name: FAILURE_COPY.title });
      expect(document.querySelector('[data-general-image-attention]')?.textContent).toBe(LAYER_PROGRAM_COPY.partialDraftUnfinished);
      for (const label of [FAILURE_COPY.keepAndHeal, FAILURE_COPY.keepAndClone]) expect(within(recovery).getByRole('button', { name: label }).closest('details')).toBeNull();
      expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.keep }).disabled).toBe(false);
      const disclosure = recovery.querySelector<HTMLDetailsElement>('[data-general-image-diagnostic-disclosure="true"]');
      expect(disclosure).not.toBeNull();
      expect(disclosure!.open).toBe(false);
      expect(within(disclosure!).getByRole('button', { name: FAILURE_COPY.download, hidden: true })).toBeTruthy();
    }));

    it.each([
      ['a model refusal', { modelRefusalCause: 'provider-rejected' as const }, {}],
      ['a notice', { notice: { kind: 'worker-changed' as const, text: 'changed' } }, {}],
      ['a task error', { error: 'worker error' }, {}],
      ['failed hard checks', {}, { hardChecks: 'failed' as const }],
      ['no layer program', { layerProgram: undefined }, {}],
    ] as const)('keeps Download Diagnostic behind its disclosure with %s', (_label, overrides, selectedOverrides) => withDocument(async () => {
      await pairTask(controller(partial(overrides, selectedOverrides)));
      const recovery = screen.getByRole('region', { name: FAILURE_COPY.title });
      const disclosure = recovery.querySelector<HTMLDetailsElement>('[data-general-image-diagnostic-disclosure="true"]');
      expect(disclosure?.open).toBe(false);
      expect(within(disclosure!).getByRole('button', { name: FAILURE_COPY.download, hidden: true })).toBeTruthy();
    }));
  });
});

describe('which draft Keep invites', () => {
  const checked: GeneralImageCandidate = { ...candidate, id: 'candidate-1', review: 'accepted', reviewRevision: 0, reviewSummary: 'The result adds a warm glow.' };
  const checking: GeneralImageCandidate = { ...candidate, id: 'candidate-2', review: 'pending', reviewRevision: null };

  it('keeps Keep plain, names the draft in view and offers the checked draft while a newer one is being checked', async () => {
    const task = controller({ ...idle, taskId: 'task', phase: 'ready', source, candidates: [checked, checking], selectedCandidateId: checking.id });
    await pairTask(task);
    const keep = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.keep });
    expect(keep.dataset.keepEmphasis).toBe('plain');
    expect(keep.disabled).toBe(false);
    expect(screen.getByText(RESULT_COPY.draftChecking(2))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: RESULT_COPY.showCheckedDraft(1) }));
    expect(task.selectCandidate).toHaveBeenCalledExactlyOnceWith(checked.id);
    expect(task.keep).not.toHaveBeenCalled();
  });

  it('gives Keep the accent once the draft in view has passed its check', async () => {
    await pairTask(controller({ ...idle, taskId: 'task', phase: 'ready', source, candidates: [checked], selectedCandidateId: checked.id }));
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: COPY.keep })).dataset.keepEmphasis).toBe('primary');
    expect(screen.queryByRole('button', { name: RESULT_COPY.showCheckedDraft(1) })).toBeNull();
  });

  it('lists at most two plain things to check and leaves measurement wording out', async () => {
    const noted: GeneralImageCandidate = { ...checked, verificationNotes: ['Small person region checked without erosion using overall relative colour shift.', 'Check the edge of the lid.', 'Check the label.', 'Check the shadow.'] };
    await pairTask(controller({ ...idle, taskId: 'task', phase: 'ready', source, candidates: [noted], selectedCandidateId: noted.id }));
    await screen.findByRole('button', { name: COPY.keep });
    const notes = [...document.querySelectorAll('[data-general-image-verification-note="true"]')].map(note => note.textContent);
    expect(notes).toEqual(['Check the edge of the lid.', 'Check the label.']);
    expect(screen.queryByText(/without erosion/)).toBeNull();
  });
});

describe('Back to Ask confirmation', () => {
  async function mountPaired(view: GeneralImageTaskView) {
    const onClose = vi.fn();
    const task = controller(view);
    const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={onClose} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)}
      captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalledWith('pair', expect.any(AbortSignal)));
    await waitFor(() => expect(screen.queryByRole('button', { name: SETUP_COPY.checkWorker })).toBeNull());
    return { onClose, task };
  }

  it.each([
    ['the Send card (idle)', idle],
    ['a kept result (published)', { ...idle, taskId: 'task-1', phase: 'published' as const, source, candidates: [candidate], selectedCandidateId: candidate.id }],
    ['a failed task with nothing keepable', { ...idle, taskId: 'task-1', phase: 'failed' as const, source, error: 'Could not finish' }],
  ])('closes immediately from %s without asking', async (_label, view) => {
    const { onClose } = await mountPaired(view);
    fireEvent.click(screen.getByRole('button', { name: COPY.backToAsk }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks before leaving a running request; Stay keeps it and Leave Request closes', async () => {
    const { onClose } = await mountPaired({ ...idle, taskId: 'task-1', phase: 'planning', source });
    fireEvent.click(screen.getByRole('button', { name: COPY.backToAsk }));
    expect(onClose).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(COPY.leaveEngineTitle)).toBeTruthy();
    expect(within(dialog).getByText(COPY.leaveEngineRunning)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: COPY.stayInRequest }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: COPY.backToAsk }));
    const reopened = screen.getByRole('dialog');
    fireEvent.click(within(reopened).getByRole('button', { name: COPY.leaveEngineConfirm }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks before leaving an unkept ready result; Stay keeps it and Leave Request closes', async () => {
    const { onClose } = await mountPaired({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [candidate], selectedCandidateId: candidate.id });
    fireEvent.click(screen.getByRole('button', { name: COPY.backToAsk }));
    expect(onClose).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(COPY.leaveEngineTitle)).toBeTruthy();
    expect(within(dialog).getByText(COPY.leaveEngineUnkept)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: COPY.stayInRequest }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: COPY.backToAsk }));
    const reopened = screen.getByRole('dialog');
    fireEvent.click(within(reopened).getByRole('button', { name: COPY.leaveEngineConfirm }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('guards beforeunload only while engine work is running or unkept, and clears once kept or idle', async () => {
    const fireBeforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event;
    };
    const live = liveController(idle);
    const pairWorker = vi.fn(async () => ({ controller: live.controller, status: worker }));
    const view = render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)}
      captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.queryByRole('button', { name: SETUP_COPY.checkWorker })).toBeNull());

    // Idle: safe to leave.
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // Running: prompt before unload.
    act(() => live.setView({ ...idle, taskId: 'task-1', phase: 'experimenting', source }));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // Unkept ready result: prompt before unload.
    act(() => live.setView({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [candidate], selectedCandidateId: candidate.id }));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // Kept (published): safe to leave.
    act(() => live.setView({ ...idle, taskId: 'task-1', phase: 'published', source, candidates: [candidate], selectedCandidateId: candidate.id }));
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // Failed without any keepable candidate: safe to leave.
    act(() => live.setView({ ...idle, taskId: 'task-1', phase: 'failed', source, error: 'Stopped' }));
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // Unmount clears an active guard cleanly.
    act(() => live.setView({ ...idle, taskId: 'task-1', phase: 'planning', source }));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
    view.unmount();
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
  });
});
