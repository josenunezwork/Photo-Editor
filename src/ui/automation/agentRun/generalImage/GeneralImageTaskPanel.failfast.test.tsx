// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageTaskController,
  type GeneralImageTaskView,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { engineFailFastGuard } from './engineFailFastGuard';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';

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
  engineFailFastGuard.clear();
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
  async function startOne(onStart: (setView: (next: GeneralImageTaskView) => void) => Promise<void>) {
    const controller = childController(onStart);
    const pairWorker = vi.fn(async () => ({ controller, status: worker }));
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
    return controller;
  }
  const providerFailure = (taskId: string): GeneralImageTaskView => ({ ...idle, taskId, phase: 'failed', terminalReason: 'provider-unavailable', source, error: 'Model provider unavailable.' });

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

  it('a start that throws records one failure', async () => {
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    await startOne(async () => { throw new Error('worker down'); });
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });
});
