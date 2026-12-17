/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCapture, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { GENERAL_IMAGE_SEND_CARD_COPY as SEND_COPY } from './generalImageSendCardCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const sourceAsset: GeneralImageAsset = { id: 'source', name: 'photo.webp', role: 'source', ...encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))! };
const capture: GeneralImageCapture = { binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-1', asset: sourceAsset, selectionMask: { ...sourceAsset, id: 'mask', role: 'mask' } };
const worker: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-gemini', runtime: 'ready', provider: 'codex-cli', model: 'gpt-6.2-sol', providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' },
};
const idleView: GeneralImageTaskView = {
  taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle',
  pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null,
  activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [],
  noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000,
  modelReceipts: [], error: null,
};

function makeController() {
  let view = idleView;
  const listeners = new Set<() => void>();
  const setView = (next: GeneralImageTaskView) => { view = next; for (const listener of listeners) listener(); };
  const controller = {
    getSnapshot: () => view,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: vi.fn(async () => { setView({ ...view, taskId: 'task-1', assignmentId: 'asg-1', phase: 'planning', source: sourceAsset }); }),
    answer: vi.fn(async () => undefined), correct: vi.fn(async () => undefined), steer: vi.fn(() => 'queued' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => true),
    resume: vi.fn(async () => undefined), setPace: vi.fn(), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'invalid' as const })), proceed: vi.fn(async () => undefined),
    continueAssignment: vi.fn(async () => undefined), stop: vi.fn(), dispose: vi.fn(),
  } as unknown as GeneralImageTaskController;
  return { controller, setView };
}

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); generalImageSessionSetup.clear();
  if (!URL.createObjectURL) Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:mock') });
  if (!URL.revokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn(() => undefined) });
});
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); generalImageSessionSetup.clear(); resetAskAreaState(); act(() => useEditorStore.setState({ document: null })); });

it('Try Again after a marked-area request names the same most-it-can-cost as the Send card did', async () => {
  window.history.replaceState(null, '', `/#engine=${'ab'.repeat(32)}`);
  act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
  const doc = createBlankDocument(4, 4, 'Photo');
  act(() => {
    useEditorStore.setState({ document: doc });
    const mask = new Float32Array(16); mask[5] = 1; mask[6] = 1;
    setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: doc.width, height: doc.height }, mask);
  });
  const task = makeController();
  render(<GeneralImageTaskPanel initialGoal="Remove the badge" confirmFromAsk onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task.controller, status: worker }))}
    readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => capture)} />);
  await waitFor(() => expect(document.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe('Never more than $0.15 · $0.50 left'));
  const send = screen.getByRole('button', { name: SEND_COPY.sendWithPhoto }) as HTMLButtonElement;
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));

  // The engine could not serve the request; nothing was kept or spent, and Try Again repeats the same Start.
  act(() => { task.setView({ ...idleView, taskId: 'task-1', assignmentId: 'asg-1', phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-unavailable', source: sourceAsset, goal: 'Remove the badge' }); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try Again' })).toBeTruthy());
  expect(document.querySelector('[data-general-image-paid-hold="failure-retry"]')?.textContent).toBe('Never more than $0.15');
  fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
  await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(2));
  // The spending limit itself is the same on both Starts.
  const [first, second] = vi.mocked(task.controller.start).mock.calls.map(call => call[0]);
  expect(second!.maxImageCostMicros).toBe(first!.maxImageCostMicros);
});

it('Try Again after a whole-photo request keeps the whole-photo amount when an area is marked afterwards', async () => {
  window.history.replaceState(null, '', `/#engine=${'ab'.repeat(32)}`);
  act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
  const doc = createBlankDocument(4, 4, 'Photo');
  act(() => { useEditorStore.setState({ document: doc }); });
  const wholePhoto: GeneralImageCapture = { binding: capture.binding, sourceKey: capture.sourceKey, asset: sourceAsset };
  const task = makeController();
  render(<GeneralImageTaskPanel initialGoal="Warm up the colours" confirmFromAsk onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task.controller, status: worker }))}
    readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => wholePhoto)} />);
  const sendCardLine = () => document.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent ?? '';
  await waitFor(() => expect(sendCardLine()).toMatch(/^Never more than \$/));
  const wholeAmount = sendCardLine().split(' · ')[0];
  expect(wholeAmount).not.toBe('Never more than $0.15');
  const send = screen.getByRole('button', { name: SEND_COPY.sendWithPhoto }) as HTMLButtonElement;
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));
  expect(vi.mocked(task.controller.start).mock.calls[0]![0].areaEdit).toBeUndefined();

  act(() => { task.setView({ ...idleView, taskId: 'task-1', assignmentId: 'asg-1', phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-unavailable', source: sourceAsset, goal: 'Warm up the colours' }); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try Again' })).toBeTruthy());
  expect(document.querySelector('[data-general-image-paid-hold="failure-retry"]')?.textContent).toBe(wholeAmount);
  // Marking an area now changes nothing Try Again sends, so it must not change the amount it names.
  act(() => {
    const mask = new Float32Array(16); mask[5] = 1;
    setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: doc.width, height: doc.height }, mask);
  });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try Again' })).toBeTruthy());
  expect(document.querySelector('[data-general-image-paid-hold="failure-retry"]')?.textContent).toBe(wholeAmount);
  fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
  await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(2));
  expect(vi.mocked(task.controller.start).mock.calls[1]![0].areaEdit).toBeUndefined();
});
