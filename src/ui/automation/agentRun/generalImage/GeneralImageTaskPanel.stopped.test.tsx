/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageCapture,
  type GeneralImageTaskController,
  type GeneralImageTaskView,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';

vi.mock('./generalImageOriginalReferenceIntake', () => ({
  generalImageOriginalReferenceIntake: vi.fn(async () => null),
}));

const sourcePixels = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!;
const sourceAsset: GeneralImageAsset = { id: 'source', name: 'lockers.webp', role: 'source', ...sourcePixels };
const candidatePixels = encodeGeneralImagePixels(2, 2, new Uint8Array([200, 180, 160, 255, 200, 180, 160, 255, 200, 180, 160, 255, 200, 180, 160, 255]))!;
const sampleCandidate: GeneralImageCandidate = {
  id: 'candidate-1',
  pixels: candidatePixels,
  summary: 'Locker glass draft 1.',
  measurement: { changedPixels: 4, totalPixels: 4, maxOutsideMaskDelta: 0, meanAbsoluteDelta: 20, opaquePixels: 4 },
  hardChecks: 'passed',
  review: 'unreviewed',
  reviewSummary: 'Stopped before model review.',
  reviewRevision: 0,
  requirementIds: ['req-1'],
  metRequirementIds: [],
};

const captureFixture: GeneralImageCapture = {
  binding: { documentId: 'doc-1', revision: 1, generation: 1 },
  sourceKey: 'src-1',
  asset: sourceAsset,
};

const geminiService = {
  provider: 'gemini',
  model: 'gemini-nano-banana-2.1',
  maxCostMicrosPerCall: 1_500_000,
  executionRevision: 'gemini-image-jpeg-v4',
} as const;

const geminiWorker: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker-gemini',
  runtime: 'ready',
  provider: 'codex-cli',
  model: 'gpt-6.2-sol',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  imageService: geminiService,
};

const idleView: GeneralImageTaskView = {
  taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null,
  canContinue: false, canProceed: false, transitionPending: false, phase: 'idle',
  pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null,
  activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null,
  activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [],
  candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [],
  noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0,
  modelCalls: 0, imageCostMicros: 0, imageHeldMicros: 0, stopSettlement: null,
  modelCostMicros: 0, modelAllowanceMicros: 1_500_000, modelReceipts: [], error: null,
};

function makeController(initial: GeneralImageTaskView = idleView) {
  let view = initial;
  const listeners = new Set<() => void>();
  const setView = (next: GeneralImageTaskView) => { view = next; for (const l of listeners) l(); };
  const controller: GeneralImageTaskController = {
    getSnapshot: () => view,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: vi.fn(async () => {
      setView({ ...view, taskId: 'task-1', assignmentId: 'asg-1', phase: 'experimenting', source: sourceAsset, goal: 'Make locker glass look real.' });
    }),
    answer: vi.fn(async () => undefined),
    correct: vi.fn(async () => undefined),
    steer: vi.fn(() => 'queued' as const),
    withdrawDirection: vi.fn(),
    hold: vi.fn(() => true),
    resume: vi.fn(async () => undefined),
    setPace: vi.fn(),
    selectCandidate: vi.fn(),
    keep: vi.fn(async () => ({ status: 'invalid' as const })),
    proceed: vi.fn(async () => undefined),
    continueAssignment: vi.fn(async () => undefined),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  return { controller, setView };
}

async function startPaidTask(task = makeController()) {
  render(
    <GeneralImageTaskPanel
      initialGoal="Make what you see through the locker glass look real."
      onClose={vi.fn()}
      pairWorker={vi.fn(async () => ({ controller: task.controller, status: geminiWorker }))}
      readAsset={vi.fn(async () => null)}
      captureCurrentPhoto={vi.fn(async () => captureFixture)}
    />,
  );
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'http://127.0.0.1:48732#token' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(screen.getByText(SETUP_COPY.workerReady)).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
  fireEvent.click(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent }));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
  fireEvent.click(screen.getByRole('button', { name: COPY.start }));
  await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));
  return task;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  generalImageSessionSetup.clear();
  if (!URL.createObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:mock') });
  }
  if (!URL.revokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  }
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  generalImageSessionSetup.clear();
});

describe('panel after Stop or failure is never blank (item 5)', () => {
  it('renders spent, nothing held, last result, and Start Again outside collapsed Details after Stop', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView,
        taskId: 'task-1',
        assignmentId: 'asg-1',
        phase: 'stopped',
        terminalReason: 'stopped',
        source: sourceAsset,
        goal: 'Make locker glass look real.',
        candidates: [sampleCandidate],
        selectedCandidateId: sampleCandidate.id,
        canContinue: true,
        imageCostMicros: 50_000,
        imageHeldMicros: 0,
        stopSettlement: { status: 'settled', spentMicros: 50_000, totalSpentMicros: 50_000 },
      });
    });

    const details = document.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')!;
    expect(details.open).toBe(false);

    const card = document.querySelector<HTMLElement>('[data-general-image-terminal-summary="true"]')!;
    expect(card).toBeTruthy();
    expect(details.contains(card)).toBe(false);

    // 1. What was spent (exact Stop ledger line)
    expect(card.querySelector('[data-general-image-terminal-spend="true"]')?.textContent).toBe(
      'Stopped. $0.05 spent on the image that was in progress; nothing else is held.',
    );
    // 2. What is held (nothing)
    expect(card.querySelector('[data-general-image-terminal-held="true"]')?.textContent).toContain('Nothing is held.');
    // 3. Last result
    const lastResult = card.querySelector('[data-general-image-terminal-last-result="true"]')!;
    expect(lastResult).toBeTruthy();
    expect(lastResult.textContent).toContain('Locker glass draft 1.');
    // 4. Start Again
    const startAgain = screen.getByRole('button', { name: COPY.startAgain }) as HTMLButtonElement;
    expect(startAgain.disabled).toBe(false);
    fireEvent.click(startAgain);
    expect(task.controller.continueAssignment).toHaveBeenCalledTimes(1);
  });

  it('disables Start Again with the plain allowance reason when remaining allowance after Stop is below the minimum hold', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView,
        taskId: 'task-1',
        assignmentId: 'asg-1',
        phase: 'stopped',
        terminalReason: 'stopped',
        source: sourceAsset,
        goal: 'Make locker glass look real.',
        canContinue: true,
        imageCostMicros: 1_790_000, // $0.21 left of $2.00
        imageHeldMicros: 0,
        stopSettlement: { status: 'settled', spentMicros: 50_000, totalSpentMicros: 1_790_000 },
      });
    });

    const startAgain = screen.getByRole('button', { name: COPY.startAgain }) as HTMLButtonElement;
    expect(startAgain.disabled).toBe(true);
    expect(document.querySelector('[data-general-image-terminal-summary="true"]')?.textContent).toContain(
      '$0.21 left of $2.00; one image needs $1.50 held.',
    );
  });

  it('renders spent, nothing held, and Start Again outside collapsed Details after failure without a result', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView,
        taskId: 'task-1',
        assignmentId: 'asg-1',
        phase: 'failed',
        terminalReason: 'internal',
        source: sourceAsset,
        goal: 'Make locker glass look real.',
        canContinue: false,
        imageCostMicros: 50_000,
        imageHeldMicros: 0,
        error: 'The image service failed.',
      });
    });

    const details = document.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')!;
    expect(details.open).toBe(false);
    const card = document.querySelector<HTMLElement>('[data-general-image-terminal-summary="true"]')!;
    expect(card).toBeTruthy();
    expect(details.contains(card)).toBe(false);
    expect(card.querySelector('[data-general-image-terminal-spend="true"]')?.textContent).toContain('$0.05');
    expect(card.querySelector('[data-general-image-terminal-held="true"]')?.textContent).toContain('Nothing is held.');
    expect(card.querySelector('[data-general-image-terminal-last-result="true"]')).toBeNull();
    expect(screen.getByRole('button', { name: COPY.startAgain })).toBeTruthy();
  });
});
