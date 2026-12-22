// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus, GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { askKeyTitle } from '@/lib/shell/askKeys';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as CANVAS_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';
import { passTime, skippableClock } from '@/test/skippableClock';

beforeEach(skippableClock);

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null };
const draft: GeneralImageCandidate = { id: 'candidate-1', pixels: source, summary: 'Candidate result', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] };
const ready = { ...idle, taskId: 'task-1', phase: 'ready' as const, source, candidates: [draft], selectedCandidateId: draft.id };

function liveController(initial: GeneralImageTaskView) {
  let view = initial;
  const listeners = new Set<() => void>();
  const controller: GeneralImageTaskController = { getSnapshot: () => view, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, start: vi.fn(async () => {}), answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), proceed: vi.fn(async () => {}), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() };
  return { controller, setView: (next: GeneralImageTaskView) => { view = next; listeners.forEach(listener => listener()); } };
}

let workspace: HTMLElement;
beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  act(() => useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'doc' } }));
});
afterEach(() => {
  cleanup(); workspace.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
  act(() => useEditorStore.setState({ document: null }));
  generalImageSessionSetup.clear(); localStorage.clear(); usePaidImageGenerationPreference.setState({ choice: null });
});

async function mountReady() {
  const task = liveController({ ...idle });
  const pairWorker = vi.fn(async () => ({ controller: task.controller, status: worker }));
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
    readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(pairWorker).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
  act(() => task.setView(ready));
  const layer = await waitFor(() => {
    const found = workspace.querySelector<HTMLElement>(`[data-general-image-canvas-result="${draft.id}"]`);
    expect(found).not.toBeNull();
    expect(within(found!).queryByRole('button', { name: CANVAS_COPY.discard })).not.toBeNull();
    return found!;
  });
  return { task, layer };
}

// Radix plays the tooltip's pop-out on close; jsdom reports no animation unless told, so the exit window is invisible
// to a plain test (as in Select.inspectorFocus.test.tsx).
function stubTooltipAnimation() {
  const nativeGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const styles = nativeGetComputedStyle(element, pseudo);
    if (element.getAttribute('data-gimpshop-tooltip') !== 'true') return styles;
    return new Proxy(styles, {
      get(target, key) {
        if (key === 'animationName') return element.getAttribute('data-state') === 'closed' ? 'pop-out' : 'pop-in';
        return Reflect.get(target, key, target);
      },
    });
  });
  vi.stubGlobal('CSS', { ...globalThis.CSS, escape: (value: string) => value });
}

function stubWidth() {
  let wide = true;
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', vi.fn((media: string) => ({
    get matches() { return media === '(min-width: 1024px)' ? wide : false; },
    media, onchange: null,
    addEventListener: (_: string, listener: () => void) => { if (media === '(min-width: 1024px)') listeners.add(listener); },
    removeEventListener: (_: string, listener: () => void) => { listeners.delete(listener); },
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  })));
  return (next: boolean) => act(() => { wide = next; listeners.forEach(listener => listener()); });
}

// Long enough for any hover tooltip (350 ms delay) to have opened.
const hover = async (element: HTMLElement) => {
  fireEvent.pointerMove(element, { pointerType: 'mouse' });
  await act(() => passTime(400));
};

// A pointer user sees Discard's Esc hint in its tooltip (never only in sr-only text).
function discardHintVisible(_button: HTMLElement) {
  return document.querySelector('[role="tooltip"]')?.textContent === askKeyTitle(CANVAS_COPY.discard, 'Esc');
}

const discarded = () => {
  expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
  expect(document.querySelector('[data-general-image-discard-pending]')).not.toBeNull();
};

describe('u-undoview2 fix round 1: the first Esc on the on-photo Discard never depends on a tooltip', () => {
  it('discards on the first Esc when Discard is focused after a hover, even while a tooltip would play its exit animation', async () => {
    stubTooltipAnimation();
    const { layer } = await mountReady();
    const discard = within(layer).getByRole('button', { name: CANVAS_COPY.discard });
    await hover(discard);
    act(() => discard.focus());
    fireEvent.keyDown(discard, { key: 'Escape' });
    discarded();
  });

  it('unmounted while focused, then back: the hint is still shown to the pointer, and the first Esc on Discard discards', async () => {
    const resize = stubWidth();
    const { layer } = await mountReady();
    act(() => within(layer).getByRole('button', { name: CANVAS_COPY.discard }).focus());
    resize(false);
    resize(true);
    const discard = within(layer).getByRole('button', { name: CANVAS_COPY.discard });
    expect(document.activeElement).not.toBe(discard);
    await hover(discard);
    expect(discardHintVisible(discard)).toBe(true);
    act(() => discard.focus());
    fireEvent.keyDown(discard, { key: 'Escape' });
    discarded();
  });

  it('unmounted while hovered, then back: nothing opens by itself, and the first Esc anywhere on the photo discards', async () => {
    stubTooltipAnimation();
    const resize = stubWidth();
    const { layer } = await mountReady();
    await hover(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    resize(false);
    resize(true);
    expect(screen.queryByRole('tooltip')).toBeNull();
    const divider = within(layer).getByRole('slider', { name: CANVAS_COPY.slider });
    act(() => divider.focus());
    fireEvent.keyDown(divider, { key: 'Escape' });
    discarded();
  });

  it('unmounted while hovered, then back: the first Esc on the focused Discard discards', async () => {
    stubTooltipAnimation();
    const resize = stubWidth();
    const { layer } = await mountReady();
    await hover(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    resize(false);
    resize(true);
    const discard = within(layer).getByRole('button', { name: CANVAS_COPY.discard });
    act(() => discard.focus());
    fireEvent.keyDown(discard, { key: 'Escape' });
    discarded();
  });
});

describe('review finding 1: one Esc never ends a paid draft that cannot be brought back', () => {
  it('a paid draft still improving on the photo asks for a second Esc before the run stops; a settled one discards at once with Bring back', async () => {
    const { task, layer } = await mountReady();
    act(() => task.setView({ ...ready, phase: 'experimenting', imageCostMicros: 40_000 }));
    const divider = within(layer).getByRole('slider', { name: CANVAS_COPY.slider });
    act(() => divider.focus());
    fireEvent.keyDown(divider, { key: 'Escape' });
    expect(task.controller.stop).not.toHaveBeenCalled();
    expect(document.querySelector('[data-general-image-discard-confirm]')?.textContent).toBe(COPY.pressEscAgainToDiscard);
    act(() => task.setView({ ...ready, imageCostMicros: 40_000 }));
    const settled = within(workspace.querySelector<HTMLElement>(`[data-general-image-canvas-result="${draft.id}"]`)!).getByRole('slider', { name: CANVAS_COPY.slider });
    act(() => settled.focus());
    fireEvent.keyDown(settled, { key: 'Escape' });
    discarded();
    expect(task.controller.stop).not.toHaveBeenCalled();
  });
});
