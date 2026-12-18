// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { Doubt, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

const methodStore = vi.hoisted(() => ({ listProjectMethods: vi.fn(), saveProjectMethod: vi.fn(), deleteProjectMethod: vi.fn() }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => methodStore);

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null };
const flagged: GeneralImageCandidate = { id: 'candidate-1', pixels: source, summary: 'Removed the strap', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'revise', reviewSummary: 'A seam shows near the strap.', reviewRevision: 0, requirementIds: [], metRequirementIds: [], layerProgram: true };
const program: LayerProgram = { programId: 'prog-fix', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [{ id: 'i-1', say: 'Remove the strap.', layerId: 'l-1' }], queries: [],
  pre: [{ id: 'l-1', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }], reframe: null, post: [], attempts: [] };
const seam: Doubt = { layerId: 'l-1', primitive: 'seam', about: 'what', box: { left: 100, top: 100, right: 900, bottom: 900 }, from: 'review', gating: false, note: 'A seam shows near the strap.',
  suggestedFix: { id: 'fix-1', layerId: 'l-1', label: 'Refine this highlighted area', description: 'Refines the area.', action: 'repair-layer', rung: 'r1', box: null, onDevice: true } };
const halo: Doubt = { layerId: 'l-1', primitive: 'edit-effect', about: 'what', box: null, from: 'review', gating: false, note: 'A pale halo rings the buckle.' };
const grounded: Doubt = { ...seam, groundedMarkTargetId: 'q-1', note: 'The marked strap is still there.' };

let workspace: HTMLElement;
beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc' } }));
});
afterEach(() => {
  cleanup(); workspace.remove(); vi.unstubAllGlobals(); generalImageSessionSetup.clear(); localStorage.clear();
  usePaidImageGenerationPreference.setState({ choice: null }); act(() => useEditorStore.setState({ document: null }));
});

function liveController(withRepair = true) {
  let view = idle;
  const listeners = new Set<() => void>();
  const repairLayerProgramDoubt = vi.fn(async () => {});
  const controller: GeneralImageTaskController = { getSnapshot: () => view, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    start: vi.fn(async () => {}), answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), proceed: vi.fn(async () => {}), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn(),
    ...(withRepair ? { repairLayerProgramDoubt } : {}) };
  return { controller, repairLayerProgramDoubt, setView: (next: GeneralImageTaskView) => { view = next; listeners.forEach(listener => listener()); } };
}

async function showResult(doubts: readonly Doubt[], overrides: Partial<GeneralImageTaskView> = {}, withRepair = true) {
  const task = liveController(withRepair);
  const pairWorker = vi.fn(async () => ({ controller: task.controller, status: worker }));
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Remove the strap" onClose={vi.fn()} pairWorker={pairWorker}
    readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(pairWorker).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
  act(() => task.setView({ ...idle, taskId: 'task-1', phase: 'ready', source, goal: 'Remove the strap', candidates: [flagged], selectedCandidateId: flagged.id,
    layerProgram: program, layerProgramVerdict: { state: 'look', doubts }, ...overrides }));
  await waitFor(() => expect(workspace.querySelector('[data-general-image-canvas-result-bar="true"]')).not.toBeNull());
  const bar = workspace.querySelector<HTMLElement>('[data-general-image-canvas-result-bar="true"]')!;
  return { task, bar };
}
// The engine's fix is the first chip of the refine row above the bar; Keep stays the bar's one filled button.
const fixButton = (bar: HTMLElement) => bar.querySelector<HTMLButtonElement>('[data-ask-refine-kind="repair"]');
const firstChip = (bar: HTMLElement) => bar.querySelector<HTMLButtonElement>('[data-ask-refine-chip]');
const keepFilledAlone = (bar: HTMLElement) => {
  const keep = within(bar).getByRole('button', { name: COPY.keep });
  expect(keep.getAttribute('data-ask-keep')).toBe('bar');
  expect(keep.getAttribute('aria-disabled')).toBeNull();
};
const checkLine = (bar: HTMLElement) => bar.querySelector('[data-ask-result-check-text="true"]');

describe('the doubted result offers the engine’s own fix on the photo', () => {
  it('puts the side panel’s fix for the first finding on the bar and sends that same finding once', async () => {
    const { task, bar } = await showResult([seam]);
    expect(checkLine(bar)).not.toBeNull();
    const button = fixButton(bar)!;
    expect(button).not.toBeNull();
    expect(firstChip(bar)).toBe(button);
    expect(button.textContent).toBe('Fix: A seam shows near the strap');
    expect(button.getAttribute('aria-label')).toBe('Fix: A seam shows near the strap (Refine this highlighted area)');
    keepFilledAlone(bar);
    // The side panel offers the very same fix.
    expect(document.querySelector('[data-general-image-doubt-repair-button="true"]')).not.toBeNull();
    fireEvent.click(button);
    expect(task.repairLayerProgramDoubt).toHaveBeenCalledTimes(1);
    expect(task.repairLayerProgramDoubt).toHaveBeenCalledWith(seam);
  });

  it('counts the repairable findings, skips a marked-part finding, and acts on the first repairable one', async () => {
    const { task, bar } = await showResult([grounded, halo, seam]);
    const button = fixButton(bar)!;
    expect(button.textContent).toBe('Fix: A pale halo rings the buckle');
    expect(button.getAttribute('aria-label')).toBe('Fix 2 issues, starting with: A pale halo rings the buckle (Try fixing this)');
    fireEvent.click(button);
    expect(task.repairLayerProgramDoubt).toHaveBeenCalledWith(halo);
  });

  it('offers nothing when no finding is repairable, and Keep stays as it is today', async () => {
    const { bar } = await showResult([grounded]);
    expect(checkLine(bar)).not.toBeNull();
    expect(fixButton(bar)).toBeNull();
    keepFilledAlone(bar);
  });

  it('offers nothing on a clean verdict', async () => {
    const { bar } = await showResult([], { layerProgramVerdict: { state: 'clean', doubts: [] } });
    expect(fixButton(bar)).toBeNull();
  });

  it('offers nothing when the controller cannot repair', async () => {
    const { bar } = await showResult([seam], {}, false);
    expect(fixButton(bar)).toBeNull();
  });

  it('greys out with the side panel’s button while a step is pending', async () => {
    const { bar } = await showResult([seam], { transitionPending: true });
    expect(fixButton(bar)!.getAttribute('aria-disabled')).toBe('true');
    expect(document.querySelector<HTMLButtonElement>('[data-general-image-doubt-repair-button="true"]')!.disabled).toBe(true);
  });
});
