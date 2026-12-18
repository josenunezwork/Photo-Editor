// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus, GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

// The panel-level half of the engine result bar: Esc discards on the first press, the photo shows
// "Discarded · Bring back", and Bring back puts the same draft, on the same version, back on the photo.
const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null };
const draft = (id: string): GeneralImageCandidate => ({ id, pixels: source, summary: 'Candidate result', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] });
const first = draft('candidate-1');
const second = draft('candidate-2');

function liveController(initial: GeneralImageTaskView) {
  let view = initial;
  const listeners = new Set<() => void>();
  const setView = (next: GeneralImageTaskView) => { view = next; listeners.forEach(listener => listener()); };
  const controller: GeneralImageTaskController = { getSnapshot: () => view, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, start: vi.fn(async () => {}), answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(),
    selectCandidate: vi.fn((id: string) => setView({ ...view, selectedCandidateId: id })), keep: vi.fn(async () => ({ status: 'cancelled' as const })), proceed: vi.fn(async () => {}), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() };
  return { controller, setView };
}

let workspace: HTMLElement;
beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc' } }));
});
afterEach(() => {
  cleanup(); workspace.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  act(() => useEditorStore.setState({ document: null }));
  generalImageSessionSetup.clear(); localStorage.clear(); usePaidImageGenerationPreference.setState({ choice: null });
});

async function mountWithTwoVersions() {
  const task = liveController({ ...idle });
  const pairWorker = vi.fn(async () => ({ controller: task.controller, status: worker }));
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
    readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(pairWorker).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
  act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'ready', source, candidates: [first, second], selectedCandidateId: second.id }));
  await waitFor(() => expect(workspace.querySelector(`[data-general-image-canvas-result="${second.id}"]`)).not.toBeNull());
  return task;
}

const layer = (id: string) => workspace.querySelector<HTMLElement>(`[data-general-image-canvas-result="${id}"]`);

describe('one Esc discards an engine result, and Bring back restores the same selection', () => {
  it('discards on the first Esc, offers Bring back on the photo, and brings back the version the person chose', async () => {
    const task = await mountWithTwoVersions();
    // The person chooses version 1 on the strip; the photo and the engine both move to it.
    const strip = workspace.querySelector<HTMLElement>('[data-ask-versions-strip="true"]')!;
    fireEvent.click(within(strip).getAllByRole('button')[1]!);
    await waitFor(() => expect(layer(first.id)).not.toBeNull());
    expect(task.controller.selectCandidate).toHaveBeenLastCalledWith(first.id);
    const selections = vi.mocked(task.controller.selectCandidate).mock.calls.length;

    fireEvent.keyDown(layer(first.id)!, { key: 'Escape' });
    expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
    const pill = await waitFor(() => {
      const found = workspace.querySelector<HTMLElement>('[data-ask-kept-pill="discarded"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(task.controller.stop).not.toHaveBeenCalled();

    fireEvent.click(within(pill).getByRole('button', { name: 'Bring back' }));
    await waitFor(() => expect(layer(first.id)).not.toBeNull());
    expect(workspace.querySelector('[data-ask-kept-pill="discarded"]')).toBeNull();
    // Nothing was re-selected or stopped on the way: the same draft, on the same version, is back unkept.
    expect(vi.mocked(task.controller.selectCandidate).mock.calls.length).toBe(selections);
    expect(task.controller.stop).not.toHaveBeenCalled();
    expect(task.controller.keep).not.toHaveBeenCalled();
  });

  it('a new version arriving while version 1 is shown leaves the photo on version 1', async () => {
    const task = await mountWithTwoVersions();
    const strip = workspace.querySelector<HTMLElement>('[data-ask-versions-strip="true"]')!;
    fireEvent.click(within(strip).getAllByRole('button')[1]!);
    await waitFor(() => expect(layer(first.id)).not.toBeNull());
    const third = draft('candidate-3');
    // The engine selects its newest draft as it arrives.
    act(() => task.setView({ ...task.controller.getSnapshot(), candidates: [first, second, third], selectedCandidateId: third.id }));
    await waitFor(() => expect(task.controller.selectCandidate).toHaveBeenLastCalledWith(first.id));
    expect(layer(third.id)).toBeNull();
    expect(layer(first.id)).not.toBeNull();
    const tiles = within(workspace.querySelector<HTMLElement>('[data-ask-versions-strip="true"]')!).getAllByRole('button');
    expect(tiles[3]!.querySelector('[data-ask-version-dot]')).not.toBeNull();
  });
});
