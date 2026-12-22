// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { askPointerScopeSentenceV1 } from '@/ui/automation/agentRun/creative/partner/area/askAreaPointer';
import { resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from './generalImageSendCardCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000, modelReceipts: [], error: null };


function liveController(): GeneralImageTaskController {
  let view = idle;
  const listeners = new Set<() => void>();
  return { getSnapshot: () => view, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    start: vi.fn(async input => { view = { ...view, taskId: 'task-1', assignmentId: 'a-1', phase: 'planning', goal: input.goal, source: input.assets[0] ?? null }; listeners.forEach(listener => listener()); }),
    answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(),
    selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), proceed: vi.fn(async () => {}), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() };
}

/** A rough diagonal brush stroke across a 120 x 80 photo, the shape a person draws over part of a coiled cable. */
function diagonalStroke(): Float32Array {
  const mask = new Float32Array(120 * 80);
  for (let x = 20; x < 100; x += 1) {
    const cy = 15 + Math.round((x - 20) * 0.6);
    for (let y = cy - 2; y <= cy + 2; y += 1) mask[y * 120 + x] = 1;
  }
  return mask;
}

async function sendMarked(goal: string) {
  const doc = createBlankDocument(120, 80, 'Watch');
  act(() => useEditorStore.setState({ document: doc }));
  window.history.replaceState(null, '', `/#engine=${'ab'.repeat(32)}`);
  act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
  const controller = liveController();
  const capture = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }));
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal={goal} onClose={vi.fn()} readAsset={vi.fn(async () => source)} captureCurrentPhoto={capture}
    previewPhoto={() => 'data:image/png;base64,AAAA'} confirmFromAsk pairWorker={vi.fn(async () => ({ controller, status: worker }))} /></TooltipProvider>);
  const card = await screen.findByRole('region', { name: CARD.region });
  await waitFor(() => expect(within(card).getByRole('button', { name: CARD.sendWithPhoto })).toBeTruthy());
  act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 120, height: 80 }, diagonalStroke()));
  fireEvent.click(within(card).getByRole('button', { name: CARD.sendWithPhoto }));
  await waitFor(() => expect(controller.start).toHaveBeenCalledTimes(1));
  return { capture, goal: vi.mocked(controller.start).mock.calls[0]![0].goal };
}


beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    createImageData: (cw: number, ch: number) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }), putImageData: vi.fn(),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,MASK');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); generalImageSessionSetup.clear(); resetAskAreaState(); window.history.replaceState(null, '', '/'); act(() => useEditorStore.setState({ document: null })); localStorage.clear(); usePaidImageGenerationPreference.setState({ choice: null }); });

describe('a brush stroke beside “remove this” at the engine', () => {
  it('sends the whole photo and says where the mark points, instead of fencing the edit to the stroke', async () => {
    const { capture, goal } = await sendMarked('remove this');
    expect(capture).toHaveBeenCalledWith('ignore', expect.any(AbortSignal));
    expect(goal.startsWith('remove this. (Where:')).toBe(true);
    expect(goal).toContain('remove the whole object with its shadow');
  });

  it('still edits inside the mark when the words name the marked area or a blemish', async () => {
    const { capture, goal } = await sendMarked('remove the dust');
    expect(capture).toHaveBeenCalledWith('editable', expect.any(AbortSignal));
    expect(goal).toBe('remove the dust');
  });
});

describe('the pointer-run result line', () => {
  it('names one removal and stays general otherwise', () => {
    expect(askPointerScopeSentenceV1(['Find and remove the metal spoon and its shadow from the table.']))
      .toBe('Removed the metal spoon and its shadow from the table. 0 pixels changed outside that edit.');
    expect(askPointerScopeSentenceV1([])).toBe('Removed what your mark pointed at. 0 pixels changed outside that edit.');
    expect(askPointerScopeSentenceV1(['Remove the cable', 'Remove the plug'])).toBe('Removed what your mark pointed at. 0 pixels changed outside that edit.');
    expect(askPointerScopeSentenceV1(['Brighten the wood'])).toBe('Removed what your mark pointed at. 0 pixels changed outside that edit.');
  });
});
