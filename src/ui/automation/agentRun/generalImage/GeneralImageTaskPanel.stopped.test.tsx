/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { GENERAL_IMAGE_SEND_CARD_COPY } from './generalImageSendCardCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import { SPEND_LEDGER_LOCKED_MESSAGE } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GeneralImageImageServiceError, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));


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
    continueWithThreeOptions: vi.fn(async () => undefined),
    clearUnconfirmedHold: vi.fn(async () => true),
    setAssignmentAllowance: vi.fn(async () => true),
    resetUnreadableSpendLedger: vi.fn(async () => true),
    refreshSpendLedger: vi.fn(async () => true),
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
  expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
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
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn(() => undefined) });
  }
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  generalImageSessionSetup.clear();
});

const ACCENT_TOKEN = ASK_PRIMARY_CLASS.split(/\s+/).find(token => token.startsWith('bg-ask-action')) ?? 'bg-ask-action';

function accentButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].filter(button => button.className.includes(ACCENT_TOKEN));
}

describe('panel after Stop or failure (Rulings 2, 4, 5, 6)', () => {
  it('Ruling 5 & 6 (ENGINEPANEL): renders heading "Stopped" only, one non-redundant sentence, no duplicate Nothing is held line, no Start Again beside the box that continues, and strictly one accent button', async () => {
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
        imageCostMicros: 47_000,
        imageHeldMicros: 0,
        imageUnconfirmedMicros: 0,
        unconfirmedHolds: [],
        stopSettlement: { status: 'settled', stoppedCallMicros: 47_000, totalSpentMicros: 47_000, heldMicros: 0, unconfirmedMicros: 0 },
      });
    });

    const details = document.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')!;
    expect(details.open).toBe(false);

    const card = document.querySelector<HTMLElement>('[data-general-image-terminal-summary="true"]')!;
    expect(card).toBeTruthy();
    expect(details.contains(card)).toBe(false);

    // Ruling 6: heading is "Stopped" only; body is one sentence without repeating "Stopped".
    expect(card.querySelector('h4')?.textContent).toBe('Stopped');
    expect(card.querySelector('h4 [data-engine-state-mark]')?.getAttribute('data-engine-state-mark')).toBe('stopped');
    const spendText = card.querySelector('[data-general-image-terminal-spend="true"]')?.textContent ?? '';
    expect(spendText).toBe(generalImageStopSettlementCopy({ status: 'settled', stoppedCallMicros: 47_000, totalSpentMicros: 47_000, heldMicros: 0, unconfirmedMicros: 0 }));
    expect(spendText).toContain('$0.047');
    expect(spendText.startsWith('Stopped')).toBe(false);
    // Ruling 6: no duplicate "Nothing is held." line.
    expect(card.querySelector('[data-general-image-terminal-held="true"]')).toBeNull();
    // Last result shown.
    const lastResult = card.querySelector('[data-general-image-terminal-last-result="true"]')!;
    expect(lastResult).toBeTruthy();
    expect(lastResult.textContent).toContain('Locker glass draft 1.');
    // The row sits flat inside the card: no second filled box around it, and the spend line above it is untouched.
    expect(lastResult.className).not.toMatch(/bg-panel|rounded|(^|\s)p-2/);
    expect(card.querySelector('[data-general-image-terminal-spend="true"]')).toBeTruthy();

    // ENGINEPANEL (replaces Ruling 6's plain Start Again): the box's Continue Request is the one way to continue, so the
    // card offers no Start Again; Keep This Result is strictly the ONE accent button in the panel.
    expect(screen.queryByRole('button', { name: COPY.startAgain })).toBeNull();
    const continueRequest = screen.getByRole('button', { name: COPY.continueAssignment }) as HTMLButtonElement;
    expect(continueRequest.disabled).toBe(false);
    expect(continueRequest.className).not.toContain(ACCENT_TOKEN);
    expect(accentButtons()).toHaveLength(1);
    expect(accentButtons()[0]!.textContent).toContain(COPY.keep);

    // Ruling 4: the one way to continue states 1 image and the held amount before click, once in the view.
    expect(document.querySelector('[data-general-image-paid-hold="continue"]')?.textContent).toBe('Never more than $1.50');
    expect(document.querySelectorAll('[data-general-image-paid-hold]')).toHaveLength(1);

    fireEvent.click(continueRequest);
    expect(task.controller.continueAssignment).toHaveBeenCalledTimes(1);
    expect(task.controller.continueWithThreeOptions).not.toHaveBeenCalled();
  });

  it('Ruling 4: Start discloses 1 image ($1.50) before click, and Start Again after a failure also sends one image', async () => {
    const task = makeController();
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
    expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
    await waitFor(() => expect(document.querySelector('[data-general-image-paid-hold="start"]')?.textContent).toBe('Never more than $1.50'));

    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));
    expect(vi.mocked(task.controller.start).mock.calls[0]![0].candidateCount).toBe(1);

    act(() => {
      task.setView({
        ...idleView,
        taskId: 'task-1',
        assignmentId: 'asg-1',
        phase: 'failed',
        terminalReason: 'provider-unavailable',
        source: sourceAsset,
        goal: 'Make locker glass look real.',
        canContinue: false,
        imageCostMicros: 0,
        imageHeldMicros: 0,
        imageUnconfirmedMicros: 0,
        unconfirmedHolds: [],
        error: 'The image service failed.',
      });
    });

    // ASKTOUR2: the failure card's Try Again is the one retry after a failure; it discloses the same hold.
    expect(screen.queryByRole('button', { name: COPY.startAgain })).toBeNull();
    expect(document.querySelector('[data-general-image-paid-hold="failure-retry"]')?.textContent).toBe('Never more than $1.50');
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(2));
    expect(vi.mocked(task.controller.start).mock.calls[1]![0].candidateCount).toBe(1);
  });

  it('Ruling 6 (ENGINEPANEL): without a keepable draft after Stop, Continue Request is the single accent button', async () => {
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
        candidates: [],
        selectedCandidateId: null,
        canContinue: true,
        imageCostMicros: 47_000,
        imageHeldMicros: 0,
        imageUnconfirmedMicros: 0,
        unconfirmedHolds: [],
        stopSettlement: { status: 'settled', stoppedCallMicros: 47_000, totalSpentMicros: 47_000, heldMicros: 0, unconfirmedMicros: 0 },
      });
    });

    expect(screen.queryByRole('button', { name: COPY.startAgain })).toBeNull();
    const continueRequest = screen.getByRole('button', { name: COPY.continueAssignment }) as HTMLButtonElement;
    expect(continueRequest.className).toContain(ACCENT_TOKEN);
    expect(accentButtons()).toHaveLength(1);
    expect(accentButtons()[0]).toBe(continueRequest);
  });

  it('Ruling 2: renders unconfirmed hold copy, counts it against allowance, and puts the explicit clear control in Details', async () => {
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
        imageCostMicros: 1_500_000,
        imageHeldMicros: 0,
        imageUnconfirmedMicros: 1_500_000,
        unconfirmedHolds: [{
          reservationId: 'res-unconfirmed-1',
          assignmentId: 'asg-1',
          taskId: 'task-1',
          reservedMicros: 1_500_000,
          heldAt: 1,
          status: 'unconfirmed',
        }],
        stopSettlement: { status: 'unconfirmed', stoppedCallMicros: 0, totalSpentMicros: 0, heldMicros: 0, unconfirmedMicros: 1_500_000, stoppedCallCount: 1 },
      });
    });

    const card = document.querySelector<HTMLElement>('[data-general-image-terminal-summary="true"]')!;
    expect(card.querySelector('[data-general-image-terminal-spend="true"]')?.textContent).toContain(
      '$1.50 is counted for an image the service has not confirmed.',
    );
    // $0.50 left of $2.00 -> Continue Request disabled!
    const continueRequest = screen.getByRole('button', { name: COPY.continueAssignment }) as HTMLButtonElement;
    expect(continueRequest.disabled).toBe(true);
    expect(card.textContent).toContain('$0.50 left of $2.00; one image needs room for up to $1.50.');

    // Clear control lives inside Details, states the amount, and calls clearUnconfirmedHold only on explicit click.
    const details = document.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')!;
    const clearButton = details.querySelector<HTMLButtonElement>('[data-general-image-clear-unconfirmed="res-unconfirmed-1"]')!;
    expect(clearButton).toBeTruthy();
    expect(clearButton.textContent).toContain('I checked my provider account: clear this');
    expect(clearButton.textContent).toContain('$1.50');
    expect(task.controller.clearUnconfirmedHold).not.toHaveBeenCalled();

    fireEvent.click(clearButton);
    expect(task.controller.clearUnconfirmedHold).toHaveBeenCalledExactlyOnceWith('res-unconfirmed-1', 'asg-1');
  });

  it('Ruling 4: after a 3-option run is stopped, Continue Request discloses 1 image ($1.50) and no retired three-option control is offered', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView,
        taskId: 'task-1',
        assignmentId: 'asg-1',
        phase: 'stopped',
        terminalReason: 'stopped',
        humanCandidates: true,
        source: sourceAsset,
        goal: 'Make locker glass look real.',
        candidates: [sampleCandidate],
        selectedCandidateId: sampleCandidate.id,
        canContinue: true,
        imageCostMicros: 141_000,
        imageHeldMicros: 0,
        imageUnconfirmedMicros: 0,
        unconfirmedHolds: [],
        stopSettlement: { status: 'settled', stoppedCallMicros: 141_000, totalSpentMicros: 141_000, heldMicros: 0, unconfirmedMicros: 0, stoppedCallCount: 3 },
      });
    });

    const card = document.querySelector<HTMLElement>('[data-general-image-terminal-summary="true"]')!;
    expect(document.querySelector('[data-general-image-paid-hold="continue"]')?.textContent).toBe('Never more than $1.50');
    // The paid best-of-three path was retired; even a controller that still exposes the method gets no button or 3-image hold.
    expect(card.querySelector('[data-general-image-make-three-options="true"]')).toBeNull();
    expect(card.querySelector('[data-general-image-paid-hold="make-three"]')).toBeNull();
    expect(document.body.textContent).not.toContain('3 images');
    const continueRequest = screen.getByRole('button', { name: COPY.continueAssignment }) as HTMLButtonElement;
    expect(continueRequest.disabled).toBe(false);
    fireEvent.click(continueRequest);
    expect(task.controller.continueAssignment).toHaveBeenCalledTimes(1);
    expect(task.controller.continueWithThreeOptions).not.toHaveBeenCalled();
  });

  it('disables Continue Request with the plain allowance reason when remaining allowance after Stop is below the minimum hold', async () => {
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
        imageUnconfirmedMicros: 0,
        unconfirmedHolds: [],
        stopSettlement: { status: 'settled', stoppedCallMicros: 50_000, totalSpentMicros: 1_790_000, heldMicros: 0, unconfirmedMicros: 0 },
      });
    });

    const continueRequest = screen.getByRole('button', { name: COPY.continueAssignment }) as HTMLButtonElement;
    expect(continueRequest.disabled).toBe(true);
    expect(document.querySelector('[data-general-image-terminal-summary="true"]')?.textContent).toContain(
      '$0.21 left of $2.00; one image needs room for up to $1.50.',
    );
  });

  it('ASKTOUR2: a failure whose card offers Try Again shows one retry, not Start Again beside it', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView, taskId: 'task-1', assignmentId: 'asg-1', phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-unavailable',
        source: sourceAsset, goal: 'Make locker glass look real.', canContinue: false, error: 'The planner did not answer.',
      });
    });
    const card = document.querySelector<HTMLElement>('[data-general-image-terminal-summary="true"]')!;
    expect(card.querySelector('[data-general-image-terminal-spend="true"]')).toBeTruthy();
    expect(document.querySelector('[data-general-image-failure-action="try-again"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.startAgain })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Try Again' })).toHaveLength(1);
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
        imageUnconfirmedMicros: 0,
        unconfirmedHolds: [],
        error: 'The image service failed.',
      });
    });

    const details = document.querySelector<HTMLDetailsElement>('details[data-general-image-details="true"]')!;
    expect(details.open).toBe(false);
    const card = document.querySelector<HTMLElement>('[data-general-image-terminal-summary="true"]')!;
    expect(card).toBeTruthy();
    expect(details.contains(card)).toBe(false);
    expect(card.querySelector('[data-general-image-terminal-spend="true"]')?.textContent).toContain('$0.05');
    expect(card.querySelector('[data-general-image-terminal-last-result="true"]')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^(Start Again|Try Again)$/u })).toHaveLength(1);
    // Strictly one accent button in the panel.
    expect(accentButtons().length).toBeLessThanOrEqual(1);
  });

  it('Ruling 1, 4, 5, 6: refreshes on pair, surfaces unreadable ledger & reset in Details, flags invalid usage, and updates allowance via Details control', async () => {
    const task = await startPaidTask();
    // Ruling 4: panel refreshes spend ledger on mount / after pairing.
    expect(task.controller.refreshSpendLedger).toHaveBeenCalled();

    // Ruling 1: unreadable ledger blocks Start Again and exposes explicit "Start a new spending record" in Details.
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
        ledgerState: 'unreadable',
        ledgerMessage: COPY.spendLedgerUnreadable,
      });
    });

    const continueRequest = screen.getByRole('button', { name: COPY.continueAssignment }) as HTMLButtonElement;
    expect(continueRequest.disabled).toBe(true);
    const resetBtn = document.querySelector<HTMLButtonElement>('[data-general-image-reset-spending-record="true"]')!;
    expect(resetBtn).toBeTruthy();
    expect(resetBtn.textContent).toBe(COPY.startNewSpendingRecord);
    expect(task.controller.resetUnreadableSpendLedger).not.toHaveBeenCalled();
    fireEvent.click(resetBtn);
    expect(task.controller.resetUnreadableSpendLedger).toHaveBeenCalledOnce();

    // Ruling 1 & 6: after reset, priorSpendUnknown + invalidUsageFlag + allowance control appear in Details.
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
        ledgerState: 'ready',
        priorSpendUnknown: true,
        spendSnapshot: {
          assignmentId: 'asg-1',
          allowanceMicros: 4_000_000,
          settledMicros: 795_456,
          heldMicros: 0,
          unconfirmedMicros: 0,
          unmatchedMicros: 0,
          remainingMicros: 3_204_544,
          priorSpendUnknown: true,
          calls: [{
            reservationId: 'res-bad-usage',
            assignmentId: 'asg-1',
            taskId: 'task-1',
            reservedMicros: 1_500_000,
            heldAt: 1,
            status: 'settled',
            chargedMicros: 795_456,
            costStatus: 'upper-bound',
            estimated: true,
            invalidUsageFlag: true,
            settledAt: 2,
          }],
          unmatched: [],
        },
        stopSettlement: { status: 'settled-estimated', stoppedCallMicros: 795_456, totalSpentMicros: 795_456, estimated: true, heldMicros: 0, unconfirmedMicros: 0 },
      });
    });

    expect(document.querySelector('[data-general-image-prior-spend-unknown="true"]')?.textContent).toContain(COPY.priorSpendUnknown);
    expect(document.querySelector('[data-general-image-invalid-usage="true"]')?.textContent).toContain(COPY.invalidUsageNotice);

    // Failed no-image estimated settlement and documented not-billed settlement are both flagged in Details.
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
        ledgerState: 'ready',
        imageReceipts: [
          { chargedMicros: 33_600, costStatus: 'upper-bound', reservedMicros: 1_500_000, usageStatus: 'estimated-failed-no-image' },
          { chargedMicros: 0, costStatus: 'reported', reservedMicros: 1_500_000, usageStatus: 'not-billed-provider-docs' },
        ],
        spendSnapshot: {
          assignmentId: 'asg-1',
          allowanceMicros: 4_000_000,
          settledMicros: 33_600,
          heldMicros: 0,
          unconfirmedMicros: 0,
          unmatchedMicros: 0,
          remainingMicros: 3_966_400,
          calls: [
            {
              reservationId: 'res-failed-est',
              assignmentId: 'asg-1',
              taskId: 'task-1',
              reservedMicros: 1_500_000,
              heldAt: 1,
              status: 'settled',
              chargedMicros: 33_600,
              costStatus: 'upper-bound',
              estimated: true,
              usageStatus: 'estimated-failed-no-image',
              settledAt: 2,
            },
            {
              reservationId: 'res-not-billed',
              assignmentId: 'asg-1',
              taskId: 'task-1',
              reservedMicros: 1_500_000,
              heldAt: 3,
              status: 'settled',
              chargedMicros: 0,
              costStatus: 'reported',
              estimated: false,
              usageStatus: 'not-billed-provider-docs',
              settledAt: 4,
            },
          ],
          unmatched: [],
        },
        stopSettlement: { status: 'settled-estimated', stoppedCallMicros: 33_600, totalSpentMicros: 33_600, estimated: true, heldMicros: 0, unconfirmedMicros: 0 },
      });
    });
    expect(document.querySelector('[data-general-image-failed-no-image-estimate="true"]')?.textContent).toContain(COPY.failedNoImageEstimateNotice);
    expect(document.querySelector('[data-general-image-not-billed-failure="true"]')?.textContent).toContain(COPY.notBilledFailureNotice);

    // Lower allowance via Details allowance form -> invokes controller.setAssignmentAllowance(1_000_000).
    const allowanceForm = document.querySelector<HTMLFormElement>('[data-general-image-assignment-allowance="true"]')!;
    const allowanceInput = allowanceForm.querySelector<HTMLInputElement>('input[type="number"]')!;
    fireEvent.change(allowanceInput, { target: { value: '1' } });
    fireEvent.submit(allowanceForm);
    expect(task.controller.setAssignmentAllowance).toHaveBeenCalledExactlyOnceWith(1_000_000);
  });

  it('Ruling 5: after restart and re-pair (before starting a task), unconfirmed holds appear in Details with explicit clear button', async () => {
    const task = makeController({
      ...idleView,
      taskId: null,
      assignmentId: null,
      unconfirmedHolds: [{
        reservationId: 'res-restart-1',
        assignmentId: 'asg-prev',
        taskId: 'task-prev',
        reservedMicros: 1_500_000,
        heldAt: 1000,
        status: 'unconfirmed',
      }],
      imageUnconfirmedMicros: 1_500_000,
    });
    render(
      <GeneralImageTaskPanel
        initialGoal="Make locker glass look real."
        onClose={vi.fn()}
        pairWorker={vi.fn(async () => ({ controller: task.controller, status: geminiWorker }))}
        readAsset={vi.fn(async () => null)}
        captureCurrentPhoto={vi.fn(async () => captureFixture)}
      />,
    );
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'http://127.0.0.1:41234#token' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
      await Promise.resolve();
    });

    const clearButton = document.querySelector<HTMLButtonElement>('[data-general-image-clear-unconfirmed="res-restart-1"]')!;
    expect(clearButton).toBeTruthy();
    fireEvent.click(clearButton);
    expect(task.controller.clearUnconfirmedHold).toHaveBeenCalledExactlyOnceWith('res-restart-1', 'asg-prev');
  });

  it('Ruling 8 & 3: Send and Keep Going on a ready result disclose 1 image and $1.50 held, and partial option batches state how many were sent', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView,
        taskId: 'task-1',
        assignmentId: 'asg-1',
        phase: 'ready',
        source: sourceAsset,
        goal: 'Make locker glass look real.',
        candidates: [sampleCandidate],
        selectedCandidateId: sampleCandidate.id,
        canProceed: true,
        humanCandidates: true,
        humanCandidateBatch: {
          requested: 3,
          ready: 2,
          sent: 2,
          failures: [{ option: 3, kind: 'billing', dispatch: 'notSent' }],
        },
      });
    });

    const actionBar = document.querySelector<HTMLElement>('[data-general-image-action-bar="true"]')!;
    expect(actionBar.querySelector('[data-general-image-paid-hold="proceed"]')?.textContent).toBe('Never more than $1.50');
    expect(actionBar.querySelector('[data-general-image-paid-hold="send"]')?.textContent).toBe('Never more than $1.50');
    expect(document.querySelector('[data-general-image-result-headline]')?.textContent).toContain('(2 of 3 sent)');
  });

  it('Start Again and Try Again after $1.30 failed edit + planner rate limit on $2.00 keep the same assignment and are refused by the $0.70 left', async () => {
    const assignments = new Map<string, { allowanceMicros: number; settledMicros: number }>();
    const taskAssignments = new Map<string, string>();
    let imageDispatches = 0;
    let proposeCount = 0;
    let taskSeq = 0;
    const liveWorkerStatus: GeneralImageWorkerStatus = {
      ...geminiWorker,
      provider: GENERAL_IMAGE_TEST_POLICY.plannerProvider,
    };
    const worker: import('@/lib/automation/generalImage/types').GeneralImageWorkerPort = {
      status: vi.fn(async () => liveWorkerStatus),
      propose: vi.fn(async (req: import('@/lib/automation/generalImage/types').GeneralImageModelRequest) => {
        if (req.assignmentId) taskAssignments.set(req.taskId, req.assignmentId);
        proposeCount += 1;
        if (proposeCount === 1) {
          return generalImageTestTurn(req, {
            kind: 'layer-program-plan',
            intent: [{ id: 'int-1', say: 'Paid image edit attempt.', layerId: 'l-1' }],
            queries: [],
            pre: [{
              id: 'l-1',
              kind: 'patch',
              where: { part: 'whole-photo' },
              source: { generative: { prompt: 'Make the locker glass look real.', refs: [] } },
              detail: 'none',
            }],
            reframe: null,
            post: [],
            summary: 'Paid image edit attempt.',
          });
        }
        throw new GeneralImageModelTurnError('provider-refused', null, null, 'provider-rate-limited');
      }),
      experiment: vi.fn(async () => { throw new Error('unused'); }),
      imageEdit: vi.fn(async req => {
        imageDispatches += 1;
        const asg = taskAssignments.get(req.taskId) ?? '';
        const entry = assignments.get(asg);
        if (entry) entry.settledMicros += 1_300_000;
        throw new GeneralImageImageServiceError('unknown', 'sent', undefined, undefined, {
          chargedMicros: 1_300_000,
          costStatus: 'actual',
          reservedMicros: 1_500_000,
        });
      }),
      spendLedger: vi.fn(async assignmentId => {
        const entry = assignmentId ? assignments.get(assignmentId) : undefined;
        const settledMicros = entry?.settledMicros ?? 0;
        const allowanceMicros = entry?.allowanceMicros ?? 0;
        return {
          version: GENERAL_IMAGE_PROTOCOL,
          ledgerState: 'ready' as const,
          assignment: entry && assignmentId ? {
            assignmentId,
            allowanceMicros,
            settledMicros,
            heldMicros: 0,
            unconfirmedMicros: 0,
            unmatchedMicros: 0,
            remainingMicros: Math.max(0, allowanceMicros - settledMicros),
            calls: settledMicros > 0 ? [{
              reservationId: 'res-failed-1',
              assignmentId,
              taskId: 'task-1',
              reservedMicros: 1_500_000,
              heldAt: 1,
              status: 'settled' as const,
              dispatched: true,
              chargedMicros: settledMicros,
              costStatus: 'actual' as const,
              estimated: false,
              settledAt: 2,
            }] : [],
            unmatched: [],
          } : null,
          unconfirmed: [],
        };
      }),
      setSpendAllowance: vi.fn(async (assignmentId, allowanceMicros) => {
        const existing = assignments.get(assignmentId) ?? { allowanceMicros, settledMicros: 0 };
        existing.allowanceMicros = allowanceMicros;
        assignments.set(assignmentId, existing);
        return {
          version: GENERAL_IMAGE_PROTOCOL,
          assignment: {
            assignmentId,
            allowanceMicros: existing.allowanceMicros,
            settledMicros: existing.settledMicros,
            heldMicros: 0,
            unconfirmedMicros: 0,
            unmatchedMicros: 0,
            remainingMicros: Math.max(0, existing.allowanceMicros - existing.settledMicros),
            calls: [],
            unmatched: [],
          },
          unconfirmed: [],
        };
      }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: import('@/lib/automation/generalImage/types').GeneralImageCanvasPort = {
      capture: vi.fn(async () => captureFixture),
      publish: vi.fn(async () => ({ status: 'invalid' as const })),
    };
    const controller = createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => `task-${++taskSeq}`,
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    });

    // A whole-photo request holds the service's full $1.50 per image; an area request would hold the lowered regional amount.
    render(
      <GeneralImageTaskPanel
        initialGoal="Use the image model to make the locker glass look real."
        onClose={vi.fn()}
        pairWorker={vi.fn(async () => ({ controller, status: liveWorkerStatus }))}
        readAsset={vi.fn(async () => null)}
        captureCurrentPhoto={vi.fn(async () => captureFixture)}
      />,
    );
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'http://127.0.0.1:48732#token' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByText(SETUP_COPY.workerReady)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    fireEvent.click(await screen.findByRole('button', { name: PIXEL_LOCK_COPY.showAreaWholePhotoOption }));

    await waitFor(() => {
      const card = document.querySelector<HTMLElement>('[data-general-image-terminal-summary="true"]');
      expect(card).toBeTruthy();
      expect(card?.querySelector('[data-general-image-terminal-spend="true"]')?.textContent).toContain('$1.30');
    });
    expect(imageDispatches).toBe(1);
    expect(assignments.size).toBe(1);

    const card = document.querySelector<HTMLElement>('[data-general-image-terminal-summary="true"]')!;
    // ASKTOUR2: the failure's one retry (Start Again, or the card's Try Again when it offers one) is refused by the $0.70 left.
    const retries = screen.getAllByRole('button', { name: /^(Start Again|Try Again)$/u }) as HTMLButtonElement[];
    expect(retries).toHaveLength(1);
    expect(retries[0]!.disabled).toBe(true);
    expect(document.body.textContent).toContain('$0.70 left of $2.00; one image needs room for up to $1.50.');
    void card;

    // Even attempting clicks must never create a fresh $2.00 assignment or dispatch another $1.50 hold.
    for (const retry of retries) fireEvent.click(retry);
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(assignments.size).toBe(1);
    expect(imageDispatches).toBe(1);
  });

  it('Start Again preserves the same assignment ID and remaining allowance when $0.40 was spent of $2.00', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView,
        taskId: 'task-1',
        assignmentId: 'asg-1',
        phase: 'failed',
        terminalReason: 'provider-unavailable',
        modelRefusalCause: 'provider-rate-limited',
        source: sourceAsset,
        goal: 'Make what you see through the locker glass look real.',
        canContinue: false,
        imageCostMicros: 400_000,
        spendSnapshot: {
          assignmentId: 'asg-1',
          allowanceMicros: 2_000_000,
          settledMicros: 400_000,
          heldMicros: 0,
          unconfirmedMicros: 0,
          unmatchedMicros: 0,
          remainingMicros: 1_600_000,
          calls: [],
          unmatched: [],
        },
      });
    });

    const [startAgain] = screen.getAllByRole('button', { name: /^(Start Again|Try Again)$/u }) as HTMLButtonElement[];
    expect(startAgain!.disabled).toBe(false);
    fireEvent.click(startAgain!);
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(2));
    const retryInput = vi.mocked(task.controller.start).mock.calls[1]![0];
    expect(retryInput.assignmentId).toBe('asg-1');
    expect(retryInput.assignmentAllowanceMicros).toBe(2_000_000);
    expect(retryInput.maxImageCostMicros).toBe(1_600_000);
    expect(retryInput.candidateCount).toBe(1);
  });

  it('does not disable Start on a launch lock refusal: clears when contention ends, and refuses with the worker message when contention persists', async () => {
    const runScenario = async (contentionClearsBeforeStart: boolean) => {
      let locked = true;
      let retryLockCalls = 0;
      let proposeCalls = 0;
      let taskSeq = 0;
      const liveWorkerStatus: GeneralImageWorkerStatus = {
        ...geminiWorker,
        provider: GENERAL_IMAGE_TEST_POLICY.plannerProvider,
      };
      const worker: import('@/lib/automation/generalImage/types').GeneralImageWorkerPort = {
        status: vi.fn(async () => liveWorkerStatus),
        propose: vi.fn(async (req: import('@/lib/automation/generalImage/types').GeneralImageModelRequest) => {
          proposeCalls += 1;
          return generalImageTestTurn(req, {
            kind: 'question',
            question: 'Which area should change?',
            options: ['Whole photo'],
          });
        }),
        experiment: vi.fn(async () => { throw new Error('unused'); }),
        imageEdit: vi.fn(async () => { throw new Error('unused'); }),
        spendLedger: vi.fn(async () => ({
          version: GENERAL_IMAGE_PROTOCOL,
          ledgerState: locked ? 'locked' as const : 'ready' as const,
          ...(locked ? { ledgerMessage: SPEND_LEDGER_LOCKED_MESSAGE } : {}),
          assignment: null,
          unconfirmed: [],
        })),
        setSpendAllowance: vi.fn(async (assignmentId, allowanceMicros) => {
          retryLockCalls += 1;
          if (locked) {
            throw new Error(SPEND_LEDGER_LOCKED_MESSAGE);
          }
          return {
            version: GENERAL_IMAGE_PROTOCOL,
            assignment: {
              assignmentId,
              allowanceMicros,
              settledMicros: 0,
              heldMicros: 0,
              unconfirmedMicros: 0,
              unmatchedMicros: 0,
              remainingMicros: allowanceMicros,
              calls: [],
              unmatched: [],
            },
            unconfirmed: [],
          };
        }),
        cancel: vi.fn(async () => undefined),
      };
      const canvas: import('@/lib/automation/generalImage/types').GeneralImageCanvasPort = {
        capture: vi.fn(async () => captureFixture),
        publish: vi.fn(async () => ({ status: 'invalid' as const })),
      };
      const controller = createGeneralImageTaskController(worker, canvas, {
        createTaskId: () => `lock-task-${++taskSeq}`,
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      });

      try {
        render(
          <GeneralImageTaskPanel
            initialGoal="Make locker glass look real."
            onClose={vi.fn()}
            pairWorker={vi.fn(async () => ({ controller, status: liveWorkerStatus }))}
            readAsset={vi.fn(async () => null)}
            captureCurrentPhoto={vi.fn(async () => captureFixture)}
          />,
        );
        fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'http://127.0.0.1:48732#token' } });
        fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
        await waitFor(() => expect(screen.getByText(SETUP_COPY.workerReady)).toBeTruthy());
        // Pairing observed the launch lock refusal in Details.
        await waitFor(() => expect(document.querySelector('[data-general-image-ledger-locked="true"]')?.textContent).toContain(SPEND_LEDGER_LOCKED_MESSAGE));

        fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
        expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);

        // Disclosed Start at $2.00 must NOT be disabled by the launch lock refusal.
        await waitFor(() => expect(document.querySelector('[data-general-image-paid-hold="start"]')?.textContent).toBe('Never more than $1.50'));
        const startButton = screen.getByRole('button', { name: COPY.start }) as HTMLButtonElement;
        expect(startButton.disabled).toBe(false);

        if (contentionClearsBeforeStart) {
          // Simulate port becoming free before the user clicks Start (the worker's spendLedger still reports locked until retryLock runs on /v1/spend/allowance).
          let firstLedgerRead = true;
          worker.spendLedger = vi.fn(async () => {
            const reportLocked = firstLedgerRead;
            firstLedgerRead = false;
            return {
              version: GENERAL_IMAGE_PROTOCOL,
              ledgerState: reportLocked ? 'locked' as const : 'ready' as const,
              ...(reportLocked ? { ledgerMessage: SPEND_LEDGER_LOCKED_MESSAGE } : {}),
              assignment: null,
              unconfirmed: [],
            };
          });
          locked = false;
        }

        fireEvent.click(startButton);

        if (contentionClearsBeforeStart) {
          await waitFor(() => expect(proposeCalls).toBe(1));
          expect(retryLockCalls).toBe(1);
          expect(controller.getSnapshot().ledgerState).toBe('ready');
        } else {
          await waitFor(() => expect(retryLockCalls).toBe(1));
          await waitFor(() => expect(controller.getSnapshot().phase).toBe('failed'));
          expect(proposeCalls).toBe(0);
          expect(controller.getSnapshot().error).toBe(SPEND_LEDGER_LOCKED_MESSAGE);
          expect(document.querySelector('[data-general-image-attention="true"]')?.textContent).toContain(SPEND_LEDGER_LOCKED_MESSAGE);
        }
      } finally {
        controller.dispose();
        cleanup();
        generalImageSessionSetup.clear();
      }
    };

    // Outcome 1: contention clears before Start -> Start reaches worker retryLock and succeeds.
    await runScenario(true);
    // Outcome 2: contention persists -> Start reaches worker retryLock, refuses with the worker's message, zero dispatches.
    await runScenario(false);
  });
});

describe('ENGINEPANEL: one obvious next step per engine state', () => {
  it('a question: the photo-permission button is primary while the box is empty, Answer once it has text', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView, taskId: 'task-1', assignmentId: 'asg-1', phase: 'needs-input', source: sourceAsset, goal: 'Make locker glass look real.',
        question: { text: 'Which window do you mean?', options: ['The left window', 'The right window'] },
      });
    });
    const letItSee = await screen.findByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.letItSee });
    expect(accentButtons()).toEqual([letItSee]);
    fireEvent.change(screen.getByLabelText(COPY.answer), { target: { value: 'The left one' } });
    expect(accentButtons().map(button => button.textContent)).toEqual([COPY.answer]);
    expect(letItSee.className).not.toContain(ACCENT_TOKEN);
  });

  it('a partial result says what is done and what is left outside Details, in one truncated line', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView, taskId: 'task-1', assignmentId: 'asg-1', phase: 'partial', terminalReason: 'deadline-minor', source: sourceAsset, goal: 'Make locker glass look real.',
        requirements: [{ id: 'req-1', text: 'Glass shows the scene behind it', status: 'open', step: null, basis: null }, { id: 'req-2', text: 'Nothing outside the glass changes', status: 'open', step: null, basis: null }],
        candidates: [{ ...sampleCandidate, metRequirementIds: ['req-2'] }], selectedCandidateId: sampleCandidate.id, canContinue: true,
      });
    });
    const line = document.querySelector<HTMLElement>('[data-general-image-partial-progress="true"]')!;
    expect(line.textContent).toBe('1 of 2 done · left: Glass shows the scene behind it');
    expect(line.title).toBe(line.textContent);
    expect(line.className).toContain('truncate');
    expect(document.querySelector('details[data-general-image-details="true"]')!.contains(line)).toBe(false);
  });

  it('Try Again after a failure asks consent in at most two sentences that keep the recipient, what is sent, and the cost', async () => {
    const task = await startPaidTask();
    act(() => {
      task.setView({
        ...idleView, taskId: 'task-1', assignmentId: 'asg-1', phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-unavailable',
        source: sourceAsset, goal: 'Make locker glass look real.', canContinue: false, error: 'The planner did not answer.',
      });
    });
    const retry = screen.getByRole('button', { name: 'Try Again' });
    const consent = document.getElementById(retry.getAttribute('aria-describedby')!)!;
    const sentence = consent.querySelector('p:not([data-general-image-paid-hold])')!.textContent!;
    expect(sentence.match(/[.!?](?:\s|$)/gu)).toHaveLength(2);
    expect(sentence).toContain('codex-cli / gpt-6.2-sol');
    expect(sentence).toContain('name and size');
    expect(sentence).toMatch(/previews stay off/u);
    expect(sentence).toMatch(/limit/u);
    expect(sentence).toMatch(/empty reply may retry once/u);
    // The image hold is the line above, said once.
    expect(consent.textContent!.split(/never more than \$1\.50/iu)).toHaveLength(2);
    expect(consent.textContent).not.toMatch(/ held/u);
    expect(sentence).not.toContain('held for each image');
  });
});
