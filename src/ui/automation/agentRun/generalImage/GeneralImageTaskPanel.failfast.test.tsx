// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSyncExternalStore } from 'react';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GeneralImageModelTurnError, GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageTaskController,
  type GeneralImageTaskView,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { AskEnginePausedLine, useAskEngineHeldReply } from '@/ui/automation/agentRun/creative/partner/AskEnginePausedLine';
import { ENGINE_FAIL_FAST, engineFailFastGuard } from './engineFailFastGuard';
import { engineProblemSentence } from './engineProblemCopy';
import { ENGINE_FAILURE_COPY, engineProblemFixTime } from './engineProblemFixCopy';
import { generalImageConnection, generalImageSessionAddress } from './generalImageConnection';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_RECOVERY_COPY as RECOVERY_COPY } from './generalImageRecoveryCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';
// Loaded with the file: these modules would otherwise load inside a test's own wait.
import '@/automationRuntime/generalImage/generalImageProgramTask';
import '@/ui/automation/agentRun/generalImage/EngineDoor';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const edited: GeneralImageAsset = { id: 'edited', name: 'Edited.png', role: 'source', width: 1, height: 1, rgbaBase64: '//8AAA==' };
const worker: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'local',
  runtime: 'ready',
  provider: 'openai',
  model: 'test',
  providerReady: true,
  modelRouting: {
    plannerProvider: 'openai' as const,
    plannerAdapterRevision: 'openai-responses-v1' as const,
    policyId: 'a'.repeat(64),
    routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 },
    repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 },
    critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 },
    'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 },
    maxRepairCallsPerTask: 8,
    maxConcurrentModelCalls: 4,
    maxInputTokens: 64_000,
    maxOutputTokens: 8_192,
  },
  imageService: null,
};
const idle: GeneralImageTaskView = {
  taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null,
  canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted',
  holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null,
  tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [],
  candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0,
  question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0,
  modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null,
};
const candidate: GeneralImageCandidate = {
  id: 'candidate-1',
  pixels: edited,
  summary: 'Candidate result',
  measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 85, maxOutsideMaskDelta: null, opaquePixels: 1 },
  hardChecks: 'passed',
  review: 'accepted',
  reviewSummary: '',
  reviewRevision: 0,
  requirementIds: [],
  metRequirementIds: [],
};

function childController(onStart: (setView: (next: GeneralImageTaskView) => void) => Promise<void>): GeneralImageTaskController {
  let view = idle;
  const listeners = new Set<() => void>();
  const setView = (next: GeneralImageTaskView) => {
    view = next;
    listeners.forEach(listener => listener());
  };
  return {
    getSnapshot: () => view,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    start: vi.fn(async () => { await onStart(setView); }),
    answer: vi.fn(async () => {}),
    correct: vi.fn(async () => {}),
    steer: vi.fn(() => 'refused' as const),
    withdrawDirection: vi.fn(),
    hold: vi.fn(() => false),
    resume: vi.fn(async () => {}),
    setPace: vi.fn(),
    selectCandidate: vi.fn(),
    keep: vi.fn(async () => ({ status: 'cancelled' as const })),
    proceed: vi.fn(async () => {}),
    continueAssignment: vi.fn(async () => {}),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
}

let workspace: HTMLElement;
beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc' } }));
});

afterEach(() => {
  cleanup();
  workspace.remove();
  engineFailFastGuard.recordSuccess();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  act(() => useEditorStore.setState({ document: null }));
  generalImageSessionSetup.clear();
  localStorage.clear();
  usePaidImageGenerationPreference.setState({ choice: null });
});

describe('GeneralImageTaskPanel fail-fast outcome recording', () => {
  it('does not erase a provider-unavailable follow-up failure by recording a success when the wrapper falls back to the previous step', async () => {
    let startCalls = 0;
    const followup = createGeneralImageFollowupController(
      () =>
        childController(async setView => {
          startCalls += 1;
          const passNumber = startCalls;
          if (passNumber === 1) {
            setView({
              ...idle,
              taskId: 'task-pass-1',
              assignmentId: 'assign-1',
              phase: 'ready',
              terminalReason: 'accepted',
              source,
              candidates: [candidate],
              selectedCandidateId: candidate.id,
              incumbentCandidateId: candidate.id,
              modelCalls: 1,
            });
          } else {
            setView({
              ...idle,
              taskId: `task-pass-${passNumber}`,
              assignmentId: 'assign-1',
              phase: 'failed',
              terminalReason: 'provider-unavailable',
              source,
              candidates: [],
              selectedCandidateId: null,
              error: 'Model provider unavailable.',
            });
          }
        }),
      { capture: vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source })) } as never,
    );

    const pairWorker = vi.fn(async () => ({ controller: followup, status: worker }));
    render(
      <TooltipProvider>
        <GeneralImageTaskPanel
          initialGoal="Replace the sign"
          onClose={vi.fn()}
          pairWorker={pairWorker}
          readAsset={vi.fn(async () => source)}
          captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))}
        />
      </TooltipProvider>,
    );
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.start })); });
    await waitFor(() => expect(followup.getSnapshot().phase).toBe('ready'));

    engineFailFastGuard.recordFailure(Date.now() - 2_000);
    engineFailFastGuard.recordFailure(Date.now() - 1_000);
    expect(engineFailFastGuard.isPaused()).toBe(false);

    const session = generalImageFollowups(followup)!;
    await act(async () => { await session.send('Make the shadow softer'); });

    // Fix round 2: the fallback shows a result, so it is neither outcome (one definition of a provider failure); what
    // matters is that no success erased the two failures already counted, so the next failure pauses.
    expect(engineFailFastGuard.isPaused()).toBe(false);
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('does not clear a paused provider guard when an on-device localFrameCapture task completes with zero model calls', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);

    const doc = useEditorStore.getState().document!;
    const localController = childController(async setView => {
      setView({
        ...idle,
        taskId: 'local-frame-1',
        phase: 'ready',
        terminalReason: 'accepted',
        source,
        candidates: [{ ...candidate, frame: { width: 1, height: 1, placement: { left: 0, top: 0, width: 1, height: 1 } } as never }],
        selectedCandidateId: candidate.id,
        modelCalls: 0,
      });
    });

    render(
      <TooltipProvider>
        <GeneralImageTaskPanel
          initialGoal="Resize to 1 × 1"
          onClose={vi.fn()}
          localFrameCapture={{ binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null, asset: source }}
          createLocalUpscaleController={() => localController}
          pairWorker={vi.fn(async () => { throw new Error('not paired in this test'); })}
          readAsset={vi.fn(async () => source)}
          captureCurrentPhoto={vi.fn(async () => null)}
        />
      </TooltipProvider>,
    );

    await waitFor(() => expect(localController.start).toHaveBeenCalled());
    for (let i = 0; i < 4; i += 1) await act(async () => {});

    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  /** Pairs a worker and starts one request whose controller reports what `onStart` sets (the lane's follow-up). */
  async function startOne(onStart: (setView: (next: GeneralImageTaskView) => void) => Promise<void>, status: GeneralImageWorkerStatus = worker) {
    const controller = childController(onStart);
    const pairWorker = vi.fn(async (_address: string) => ({ controller, status }));
    render(
      <TooltipProvider>
        <GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn(async () => source)}
          captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} />
      </TooltipProvider>,
    );
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.start })); });
    for (let i = 0; i < 4; i += 1) await act(async () => {});
    return { controller, pairWorker };
  }
  const providerFailure = (taskId: string): GeneralImageTaskView => ({ ...idle, taskId, phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-unavailable', source, error: 'Model provider unavailable.' });

  it('records a provider failure once per task, however often the view repeats it', async () => {
    engineFailFastGuard.recordFailure();
    await startOne(async setView => {
      setView(providerFailure('task-a'));
      setView({ ...providerFailure('task-a'), error: 'Still unavailable.' });
    });
    expect(engineFailFastGuard.isPaused()).toBe(false);
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('a third failing task pauses Ask', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async setView => { setView(providerFailure('task-b')); });
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('a request refused for its own size or allowance is not counted', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async setView => { setView({ ...providerFailure('task-c'), modelRefusalCause: 'allowance-exhausted' }); });
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('a candidate the model provider delivered records a success and lifts the pause', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
    await startOne(async setView => {
      setView({ ...idle, taskId: 'task-d', phase: 'ready', terminalReason: 'accepted', source, candidates: [candidate], selectedCandidateId: candidate.id, incumbentCandidateId: candidate.id, modelCalls: 1 });
    });
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('a start that throws a provider failure records one failure', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async () => { throw new GeneralImageModelTurnError('model-provider-unavailable'); });
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('a start that throws a local bug or a capture/read failure is not counted (round 4)', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async () => { throw new Error('worker down'); });
    expect(engineFailFastGuard.isPaused()).toBe(false);
    cleanup();
    await startOne(async () => { throw new GeneralImageUnsentModelRequestError('invalid-request'); });
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('a program task error with no provider cause is not counted (round 4)', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async setView => { setView({ ...providerFailure('task-local'), modelRefusalCause: null }); });
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('no cause counts while the worker\'s status header says its provider is halted (round 4)', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async setView => { setView({ ...providerFailure('task-halt'), modelRefusalCause: null }); },
      { ...worker, providerState: { kind: 'halted', since: Date.now() - 1_000 } });
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('the person\'s Start never clears the streak, paused or not: only a provider-served result does (round 5)', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
    // A Start that reaches the controller but nothing comes back from the provider.
    await startOne(async () => {});
    expect(engineFailFastGuard.isPaused()).toBe(true);
    cleanup();
    engineFailFastGuard.clear();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async () => {});
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('a candidate or a question the provider served clears the streak (round 5)', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async setView => {
      setView({ ...idle, taskId: 'task-q', phase: 'needs-input', terminalReason: null, source, question: { text: 'Which sign?', options: ['Left', 'Right'] }, modelCalls: 1 });
    });
    expect(engineFailFastGuard.isPaused()).toBe(false);
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  const usedUp = (taskId: string, until: number): GeneralImageTaskView => ({ ...providerFailure(taskId), modelRefusalCause: 'provider-quota', engineProblem: { kind: 'usage-limit', tool: 'claude-cli', until } });
  const engineCard = () => document.querySelector('[data-engine-failure-card]');

  it('a used-up plan never pauses Ask, and the line Ask still holds says when the plan is back, not that the engine is', async () => {
    const until = Date.now() + 120 * 60_000;
    for (const task of ['limit-a', 'limit-b', 'limit-c']) {
      await startOne(async setView => { setView(usedUp(task, until)); });
      cleanup();
    }
    expect(engineFailFastGuard.isPaused()).toBe(false);
    // A request held by an earlier pause that has since lifted.
    const held = { id: 1, goal: 'Replace the sign', express: false, available: true, ownsReply: true, onOpen: vi.fn() };
    render(<AskEnginePausedLine paused={held} />);
    const said = () => document.querySelector('[data-engine-failure-sentence]')?.textContent ?? null;
    /** What Ask keeps as its reply to the held words. */
    const { result: kept } = renderHook(() => useAskEngineHeldReply(held));
    await waitFor(() => expect(said()).not.toBeNull());
    expect(said()).toContain(engineProblemFixTime(until, Date.now()));
    expect(kept.current).toBe(said());
    act(() => { engineFailFastGuard.recordSuccess(); });
    expect(said()).toBe(ENGINE_FAILURE_COPY.back);
    expect(kept.current).toBe(said());
  });

  it('a used-up plan thrown by the start is not the third failure either', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async () => { throw new GeneralImageModelTurnError('provider-refused', null, null, 'provider-quota'); });
    expect(engineFailFastGuard.isPaused()).toBe(false);
    expect(engineFailFastGuard.limit()).not.toBeNull();
  });

  it('while a plan is out the words beside Send Again are its own, and Details moves on when the plan is back', async () => {
    let setView = null as ((next: GeneralImageTaskView) => void) | null;
    const { controller } = await startOne(async set => { setView = set; set(usedUp('limit-held', Date.now() + 60 * 60_000)); });
    vi.useFakeTimers({ now: Date.now() });
    const until = Date.now() + 60_000;
    act(() => { setView!(usedUp('limit-held', until)); });
    const primary = () => document.querySelector<HTMLButtonElement>('[data-engine-failure-primary]')!;
    const details = () => document.querySelector('[data-general-image-details]')!.textContent!;
    const described = (primary().getAttribute('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(described).toContain(primary().textContent!);
    expect(described).toContain(engineProblemFixTime(until, Date.now()));
    expect(described).not.toContain('Try Again');
    expect(details()).toContain(engineProblemFixTime(until, Date.now()));
    expect(details()).not.toContain(COPY.newTask);
    for (let wake = 0; wake < 2; wake += 1) act(() => { vi.advanceTimersByTime(30_000); });
    for (const stillOut of [engineProblemFixTime(until, Date.now()), engineProblemSentence({ kind: 'usage-limit', tool: 'claude-cli' }), RECOVERY_COPY.guidance.modelRefusal['provider-quota']]) {
      expect(details()).not.toContain(stillOut);
    }
    await act(async () => { fireEvent.click(primary()); });
    expect(controller.start).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a used-up plan', usedUp('limit-old', Date.now() + 60 * 60_000)],
    ['a tool too old', { ...providerFailure('old-tool'), modelRefusalCause: null, engineProblem: { kind: 'cli-not-accepted', tool: 'claude-cli' } }],
    ['a busy model', providerFailure('busy')],
  ] as const)('once another engine answers, the card for %s gives way to Pair Again, which pairs with that engine', async (_, view) => {
    const { pairWorker } = await startOne(async setView => { setView(view); });
    const pairAgain = () => document.querySelector('[data-general-image-failure-action="pair-again"]');
    expect(pairAgain()).toBeNull();
    act(() => { generalImageSessionSetup.offer('ab'.repeat(32)); generalImageConnection.paired({ ...worker, workerId: 'restarted' }); });
    expect(engineCard()).toBeNull();
    const address = generalImageSessionAddress();
    await act(async () => { fireEvent.click(pairAgain()!); });
    expect(pairWorker.mock.lastCall?.[0]).toBe(address);
  });

  it('a lost connection comes before a used-up plan too', async () => {
    await startOne(async setView => { setView(usedUp('limit-lost', Date.now() + 60 * 60_000)); });
    act(() => { generalImageConnection.transportFailed(); });
    expect(engineCard()).toBeNull();
    expect(document.querySelector('[data-general-image-failure-action="pair-again"]')).not.toBeNull();
  });

  it('an express start (no click) does not lift the pause (round 4)', async () => {
    generalImageSessionSetup.set({ pairingAddress: 'remembered', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    const controller = childController(async () => {});
    const pairWorker = vi.fn(async () => ({ controller, status: worker }));
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    render(<TooltipProvider><GeneralImageTaskPanel express initialGoal="White background" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
    await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });
});

describe('a task that delivered a keepable candidate is never a provider failure (fix round 2, carbon finding 2)', () => {
  const twoFailures = () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(false);
  };
  async function pairAndStart(controller: GeneralImageTaskController, goal: string) {
    const pairWorker = vi.fn(async () => ({ controller, status: policyWorker }));
    render(
      <TooltipProvider>
        <GeneralImageTaskPanel initialGoal={goal} onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn(async () => wide)}
          captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 's1', asset: wide }))} />
      </TooltipProvider>,
    );
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.start })); });
  }
  const policyWorker: GeneralImageWorkerStatus = { ...worker, model: GENERAL_IMAGE_TEST_POLICY.routine.model, modelRouting: GENERAL_IMAGE_TEST_POLICY };
  const wide: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', ...encodeGeneralImagePixels(4, 1, new Uint8Array([60, 70, 80, 255, 60, 70, 80, 255, 60, 70, 80, 255, 60, 70, 80, 255]))! };
  beforeEach(() => { act(() => useEditorStore.setState({ document: { ...createBlankDocument(4, 1, 'Photo'), id: 'doc' } })); });

  it('keeping a best-effort partial candidate (published, provider-unavailable) does not count a failure', async () => {
    const port: GeneralImageWorkerPort = {
      status: vi.fn(async () => policyWorker),
      propose: vi.fn(async request => generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Brighten it.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1.0 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Brighten it.',
      })),
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const controller = createGeneralImageTaskController(port, {
      capture: vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 's1', asset: wide })),
      publish: vi.fn(async ({ binding, form }) => ({ status: 'published' as const, binding, form, historyEntryId: 'h1', layerId: 'layer-1', sourceKey: 's2' })),
    }, { yieldAfterDraft: async () => { throw new GeneralImageModelTurnError('model-provider-unavailable'); } });
    twoFailures();
    await pairAndStart(controller, 'Put the product on a marble table');
    await waitFor(() => expect(controller.getSnapshot().phase).toBe('partial'));
    expect(controller.getSnapshot().candidates.length).toBeGreaterThan(0);
    expect(controller.getSnapshot().terminalReason).toBe('provider-unavailable');
    expect(engineFailFastGuard.isPaused()).toBe(false);
    await act(async () => { await controller.keep('human'); });
    expect(controller.getSnapshot().phase).toBe('published');
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('comparing Original on a follow-up session whose pass delivered a best-effort candidate does not count a failure', async () => {
    const child = childController(async setView => {
      setView({ ...idle, taskId: 'task-partial-1', assignmentId: 'assign-1', phase: 'partial', terminalReason: 'provider-unavailable', source: wide,
        candidates: [candidate], selectedCandidateId: candidate.id, incumbentCandidateId: candidate.id, modelCalls: 2 });
    });
    const followup = createGeneralImageFollowupController(() => child,
      { capture: vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: wide })) } as never);
    twoFailures();
    await pairAndStart(followup, 'Make it warmer');
    await waitFor(() => expect(followup.getSnapshot().phase).toBe('partial'));
    expect(engineFailFastGuard.isPaused()).toBe(false);
    await act(async () => { generalImageFollowups(followup)!.select(0); });
    expect(followup.getSnapshot().phase).toBe('ready');
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });
});

describe('readers see the pause lift however the timer runs (fix round 2, carbon finding 3)', () => {
  function Reader() {
    const paused = useSyncExternalStore(engineFailFastGuard.subscribe, engineFailFastGuard.isPaused, engineFailFastGuard.isPaused);
    return <div data-testid="paused">{String(paused)}</div>;
  }

  it('lifts for a reader when the timer fires a moment before the wall clock reaches the end', () => {
    vi.useFakeTimers();
    const start = 1_000_000;
    vi.setSystemTime(start);
    render(<Reader />);
    act(() => { engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); });
    expect(screen.getByTestId('paused').textContent).toBe('true');
    let now = start + ENGINE_FAIL_FAST.pauseMs - 1;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    act(() => { vi.advanceTimersByTime(ENGINE_FAIL_FAST.pauseMs); });
    now = start + ENGINE_FAIL_FAST.pauseMs + 5;
    act(() => { vi.advanceTimersByTime(10); });
    clock.mockRestore();
    expect(engineFailFastGuard.isPaused()).toBe(false);
    expect(screen.getByTestId('paused').textContent).toBe('false');
  });

  it('a wall clock set back an hour does not stretch the pause past a minute', () => {
    vi.useFakeTimers();
    const start = 5_000_000_000;
    vi.setSystemTime(start);
    render(<Reader />);
    act(() => { engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); });
    expect(screen.getByTestId('paused').textContent).toBe('true');
    let now = start - 60 * 60_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    // Capped, not dropped (fix round 3): the clock set back keeps the pause until a minute after the failures.
    expect(engineFailFastGuard.isPaused()).toBe(true);
    act(() => { vi.advanceTimersByTime(ENGINE_FAIL_FAST.pauseMs + 10); now += ENGINE_FAIL_FAST.pauseMs + 10; });
    clock.mockRestore();
    expect(screen.getByTestId('paused').textContent).toBe('false');
  });

  it('after a sleep longer than the pause, a reader lifts as soon as the timer runs', () => {
    vi.useFakeTimers();
    const start = 2_000_000;
    vi.setSystemTime(start);
    render(<Reader />);
    act(() => { engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); });
    // The machine sleeps: the wall clock jumps ten minutes, the timer has not run yet.
    vi.setSystemTime(start + 10 * 60_000);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    act(() => { vi.advanceTimersByTime(ENGINE_FAIL_FAST.pauseMs); });
    expect(screen.getByTestId('paused').textContent).toBe('false');
  });

  it('overlapping failures keep one timer, set from the newest, and the reader lifts once a minute after it', () => {
    vi.useFakeTimers();
    const start = 3_000_000;
    vi.setSystemTime(start);
    render(<Reader />);
    act(() => { engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); });
    act(() => { vi.advanceTimersByTime(30_000); engineFailFastGuard.recordFailure(); });
    act(() => { vi.advanceTimersByTime(ENGINE_FAIL_FAST.pauseMs - 30_000 + 1); });
    expect(screen.getByTestId('paused').textContent).toBe('true');
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(screen.getByTestId('paused').textContent).toBe('false');
    expect(vi.getTimerCount()).toBe(0);
  });
});
