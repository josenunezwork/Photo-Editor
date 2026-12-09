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
import { GENERAL_IMAGE_COPY as COPY, generalImageStopNotice } from './generalImageCopy';
import { generalImageNoticeContent } from './useGeneralImageArrivalNotice';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';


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

let hidden = false;
let requestPermission = vi.fn();
let NotificationMock = vi.fn();
let closes: ReturnType<typeof vi.fn>[] = [];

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
  hidden = false;
  document.title = 'GIMPshop Web';
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  requestPermission = vi.fn();
  closes = [];
  NotificationMock = Object.assign(
    vi.fn(() => { const close = vi.fn(); closes.push(close); return { close }; }),
    { permission: 'granted' as NotificationPermission, requestPermission },
  );
  vi.stubGlobal('Notification', NotificationMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.title = 'GIMPshop Web';
  localStorage.clear();
  sessionStorage.clear();
  generalImageSessionSetup.clear();
});

const questionView = (base: GeneralImageTaskView, deadlineAt: number): GeneralImageTaskView => ({
  ...base, phase: 'needs-input', goal: 'Remove the sign', deadlineAt,
  question: { text: 'Which sign?', options: ['The left one', 'The right one'] },
});

describe('panel notices while the tab is hidden', () => {
  it('sends one question notice, states the time left, and never asks for permission', async () => {
    const task = await startPaidTask();
    hidden = true;
    const asked = questionView(task.controller.getSnapshot(), Date.now() + 5 * 60_000 + 30_000);
    act(() => { task.setView(asked); });
    const expected = generalImageNoticeContent(generalImageStopNotice(asked));
    expect(expected.tag).toBe('gimpshop-engine-question');
    expect(expected.title).toBe('Remove the sign needs a quick answer');
    await waitFor(() => expect(NotificationMock).toHaveBeenCalledTimes(1));
    expect(NotificationMock).toHaveBeenCalledWith(expected.title, expect.objectContaining({ tag: expected.tag }));
    expect(document.querySelector('[data-general-image-question-time-left]')?.textContent).toBe('About 5 minutes left to answer.');
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('a failure replaces the question notice', async () => {
    const task = await startPaidTask();
    hidden = true;
    const asked = questionView(task.controller.getSnapshot(), Date.now() + 5 * 60_000);
    act(() => { task.setView(asked); });
    await waitFor(() => expect(NotificationMock).toHaveBeenCalledTimes(1));
    const failed: GeneralImageTaskView = { ...asked, phase: 'failed', question: null, error: 'could not finish' };
    act(() => { task.setView(failed); });
    const expected = generalImageNoticeContent(generalImageStopNotice(failed));
    expect(expected.tag).toBe('gimpshop-engine-stopped');
    await waitFor(() => expect(NotificationMock).toHaveBeenCalledTimes(2));
    expect(NotificationMock).toHaveBeenLastCalledWith(expected.title, expect.objectContaining({ tag: expected.tag }));
    expect(closes[0]).toHaveBeenCalledTimes(1);
  });

  it("the person's own Stop sends no new notice", async () => {
    const task = await startPaidTask();
    hidden = true;
    const asked = questionView(task.controller.getSnapshot(), Date.now() + 5 * 60_000);
    act(() => { task.setView(asked); });
    await waitFor(() => expect(NotificationMock).toHaveBeenCalledTimes(1));
    act(() => { task.setView({ ...asked, phase: 'stopped', question: null }); });
    await act(async () => { await Promise.resolve(); });
    expect(NotificationMock).toHaveBeenCalledTimes(1);
  });

  it('a visible tab sends nothing', async () => {
    const task = await startPaidTask();
    hidden = false;
    act(() => { task.setView(questionView(task.controller.getSnapshot(), Date.now() + 5 * 60_000)); });
    await act(async () => { await Promise.resolve(); });
    expect(NotificationMock).not.toHaveBeenCalled();
  });
});
