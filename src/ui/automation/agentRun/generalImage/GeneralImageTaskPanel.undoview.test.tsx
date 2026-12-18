// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus, GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as CANVAS_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { GENERAL_IMAGE_DISCARD_UNDO_MS, GeneralImageTaskPanel } from './GeneralImageTaskPanel';

// Cloned from the Discard/Undo fixture in GeneralImageTaskPanel.test.tsx (ASK3): Undo of a Discard brings back the view.

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null };
const draft: GeneralImageCandidate = { id: 'candidate-1', pixels: source, summary: 'Candidate result', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] };
const second: GeneralImageCandidate = { ...draft, id: 'candidate-2', summary: 'Second result' };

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
  cleanup(); workspace.remove(); vi.unstubAllGlobals(); vi.useRealTimers();
  Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  act(() => useEditorStore.setState({ document: null }));
  generalImageSessionSetup.clear(); localStorage.clear(); usePaidImageGenerationPreference.setState({ choice: null });
});

const ready = { ...idle, taskId: 'task-1', phase: 'ready' as const, source, candidates: [draft, second], selectedCandidateId: draft.id };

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
  return task;
}

const layerFor = (id: string) => waitFor(() => {
  const found = workspace.querySelector<HTMLElement>(`[data-general-image-canvas-result="${id}"]`);
  expect(found).not.toBeNull();
  expect(within(found!).queryByRole('button', { name: CANVAS_COPY.compare })).not.toBeNull();
  return found!;
});
const compare = (layer: HTMLElement) => within(layer).getByRole('button', { name: CANVAS_COPY.compare });
const splitValue = (layer: HTMLElement) => within(layer).getByRole('slider', { name: CANVAS_COPY.slider }).getAttribute('aria-valuenow');
const loupe = () => workspace.querySelector<HTMLElement>('[data-general-image-loupe="true"]');

/** Compare on at 35% and the loupe open on Before. */
function lookClosely(layer: HTMLElement) {
  fireEvent.click(compare(layer));
  const slider = within(layer).getByRole('slider', { name: CANVAS_COPY.slider });
  for (let i = 0; i < 3; i += 1) fireEvent.keyDown(slider, { key: 'PageUp' });
  for (let i = 0; i < 5; i += 1) fireEvent.keyDown(slider, { key: 'ArrowRight' });
  // The loupe is not reset by a draft swap (as before this change), so open it only if it is closed.
  if (!loupe()) fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.loupeOpen }));
  fireEvent.click(within(loupe()!).getByRole('button', { name: CANVAS_COPY.loupeBefore }));
}

function expectRestored(layer: HTMLElement) {
  expect(compare(layer).getAttribute('aria-pressed')).toBe('true');
  expect(splitValue(layer)).toBe('35');
  expect(within(layer).getByRole('button', { name: CANVAS_COPY.loupeOpen }).getAttribute('aria-pressed')).toBe('true');
  expect(within(loupe()!).getByRole('img', { name: CANVAS_COPY.loupeBeforeAlt })).toBeTruthy();
  expect(layer.querySelector('[data-general-image-reveal="settled"]')).not.toBeNull();
}

describe('Undo of a Discard restores the view on the photo (u-undoview)', () => {
  it('brings back Compare, the split and the open loupe; Escape still closes the loupe before it discards', async () => {
    const task = await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    const restored = await layerFor(draft.id);
    expectRestored(restored);
    // The restored loupe still owns the first Escape; the second discards as before.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(loupe()).toBeNull();
    expect(document.querySelector('[data-general-image-discard-pending]')).toBeNull();
    expect(compare(restored).getAttribute('aria-pressed')).toBe('true');
    expect(task.controller.stop).not.toHaveBeenCalled();
  });

  it('does not carry the view to a later draft, nor past a discard that completes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const task = await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    expectRestored(await layerFor(draft.id));
    // Another draft selected after the Undo starts clean, as it always has.
    act(() => task.setView({ ...ready, selectedCandidateId: second.id }));
    const other = await layerFor(second.id);
    expect(compare(other).getAttribute('aria-pressed')).toBe('false');
    act(() => task.setView(ready));
    const back = await layerFor(draft.id);
    expect(compare(back).getAttribute('aria-pressed')).toBe('false');
    lookClosely(back);
    // Discard runs out its wait: the request stops and nothing is held for a new draft.
    fireEvent.click(within(back).getByRole('button', { name: CANVAS_COPY.discard }));
    await act(async () => { await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_DISCARD_UNDO_MS); });
    expect(task.controller.stop).toHaveBeenCalledTimes(1);
    expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
    cleanup();
    const fresh = await mountReady();
    const freshLayer = await layerFor(draft.id);
    expect(compare(freshLayer).getAttribute('aria-pressed')).toBe('false');
    expect(loupe()).toBeNull();
    expect(fresh.controller.stop).not.toHaveBeenCalled();
  });

  it('keeps the view when Undo lands while the draft is still decoding, and through a second Discard in that window', async () => {
    const task = await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    const finishers: (() => void)[] = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(() => new Promise<void>(resolve => { finishers.push(resolve); })) });
    fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    // The picture is decoding: nothing on the photo yet, so Discard comes from the panel's own bar.
    await waitFor(() => expect(finishers.length).toBe(1));
    expect(workspace.querySelector('[data-general-image-canvas-result] button')).toBeNull();
    fireEvent.click(within(screen.getByRole('region', { name: ACTION_COPY.taskActions })).getByRole('button', { name: COPY.discardResult }));
    expect(document.querySelector('[data-general-image-discard-pending]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    await waitFor(() => expect(finishers.length).toBe(2));
    await act(async () => { finishers[0]!(); finishers[1]!(); });
    expectRestored(await layerFor(draft.id));
    expect(task.controller.stop).not.toHaveBeenCalled();
  });

  // Fix round 2: interleavings the first round missed.
  const holdDecodes = () => {
    const finishers: (() => void)[] = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(() => new Promise<void>(resolve => { finishers.push(resolve); })) });
    return finishers;
  };

  it('a Discard while another draft is still decoding does not carry the shown draft\'s view onto it', async () => {
    const task = await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    const finishers = holdDecodes();
    act(() => task.setView({ ...ready, selectedCandidateId: second.id }));
    await waitFor(() => expect(finishers.length).toBe(1));
    fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    expect(document.querySelector('[data-general-image-discard-pending]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    await waitFor(() => expect(finishers.length).toBe(2));
    await act(async () => { finishers[0]!(); finishers[1]!(); });
    const restoredSecond = await layerFor(second.id);
    expect(compare(restoredSecond).getAttribute('aria-pressed')).toBe('false');
    expect(within(restoredSecond).queryByRole('slider', { name: CANVAS_COPY.slider })).toBeNull();
  });

  it('a restored view superseded by another draft before its first paint opens no loupe on that draft', async () => {
    const task = await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    const finishers = holdDecodes();
    fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    await waitFor(() => expect(finishers.length).toBe(1));
    act(() => task.setView({ ...ready, selectedCandidateId: second.id }));
    await waitFor(() => expect(finishers.length).toBe(2));
    await act(async () => { finishers[0]!(); finishers[1]!(); });
    const other = await layerFor(second.id);
    expect(compare(other).getAttribute('aria-pressed')).toBe('false');
    expect(loupe()).toBeNull();
  });

  it('a rapid double Escape (loupe closes, then Discard) restores with the loupe closed', async () => {
    await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    expect(loupe()).not.toBeNull();
    const target = compare(layer);
    act(() => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-general-image-discard-pending]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    const restored = await layerFor(draft.id);
    expect(compare(restored).getAttribute('aria-pressed')).toBe('true');
    expect(splitValue(restored)).toBe('35');
    expect(loupe()).toBeNull();
  });
  // Fix round 3: the view snapshot is synchronous and single-sourced (reviewer reproductions, agy-neon round 3).
  it('Escape on Before, then Escape on the 1:1 toggle discards; Undo keeps the loupe closed', async () => {
    await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    const beforeButton = within(loupe()!).getByRole('button', { name: CANVAS_COPY.loupeBefore });
    beforeButton.focus();
    const scope = globalThis as Record<string, unknown>;
    const actEnvironment = scope.IS_REACT_ACT_ENVIRONMENT;
    scope.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      // Real discrete events: each key commits on its own, and no passive effect is flushed for the host in between.
      beforeButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await Promise.resolve();
      expect(document.activeElement?.getAttribute('data-general-image-loupe-toggle')).toBe('true');
      (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await Promise.resolve();
    } finally {
      scope.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
    }
    await act(async () => {});
    expect(document.querySelector('[data-general-image-discard-pending]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    const restored = await layerFor(draft.id);
    expect(compare(restored).getAttribute('aria-pressed')).toBe('true');
    expect(splitValue(restored)).toBe('35');
    expect(loupe()).toBeNull();
  });

  it('closing the loupe with its close button and Discard in one act restores with the loupe closed', async () => {
    await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    const closeButton = within(loupe()!).getByRole('button', { name: CANVAS_COPY.loupeClose });
    const discardButton = within(layer).getByRole('button', { name: CANVAS_COPY.discard });
    act(() => {
      closeButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      discardButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-general-image-discard-pending]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    const restored = await layerFor(draft.id);
    expect(compare(restored).getAttribute('aria-pressed')).toBe('true');
    expect(loupe()).toBeNull();
  });

  it('a seeded loupe never shown (narrow window) is not carried onto the next draft', async () => {
    let wide = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', vi.fn((media: string) => ({
      get matches() { return media === '(min-width: 1024px)' ? wide : false; },
      media, onchange: null,
      addEventListener: (_: string, listener: () => void) => { if (media === '(min-width: 1024px)') listeners.add(listener); },
      removeEventListener: (_: string, listener: () => void) => { listeners.delete(listener); },
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })));
    const resize = (next: boolean) => act(() => { wide = next; listeners.forEach(listener => listener()); });
    const task = await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    resize(false);
    // Undo on a narrow window: candidate-1 paints with its seeded loupe, but the controls (and the loupe) stay off the photo.
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    await waitFor(() => expect(workspace.querySelector(`[data-general-image-canvas-result="${draft.id}"]`)).not.toBeNull());
    expect(loupe()).toBeNull();
    act(() => task.setView({ ...ready, selectedCandidateId: second.id }));
    await waitFor(() => expect(workspace.querySelector(`[data-general-image-canvas-result="${second.id}"]`)).not.toBeNull());
    fireEvent.click(within(screen.getByRole('region', { name: ACTION_COPY.taskActions })).getByRole('button', { name: COPY.discardResult }));
    expect(document.querySelector('[data-general-image-discard-pending]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    await waitFor(() => expect(workspace.querySelector(`[data-general-image-canvas-result="${second.id}"]`)).not.toBeNull());
    resize(true);
    const restored = await layerFor(second.id);
    expect(compare(restored).getAttribute('aria-pressed')).toBe('false');
    expect(loupe()).toBeNull();
  });
  it('round 4: Undo with no result layer on the photo restores nothing stale', async () => {
    const task = await mountReady();
    lookClosely(await layerFor(draft.id));
    // 'unsupported' keeps the panel's Discard but takes the layer off the photo.
    act(() => task.setView({ ...ready, phase: 'unsupported' }));
    await waitFor(() => expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull());
    fireEvent.click(within(screen.getByRole('region', { name: ACTION_COPY.taskActions })).getByRole('button', { name: COPY.discardResult }));
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
    act(() => task.setView({ ...ready }));
    const back = await layerFor(draft.id);
    expect(compare(back).getAttribute('aria-pressed')).toBe('false');
    expect(loupe()).toBeNull();
  });

  it('round 4: a seeded loupe remounted on a narrow window comes back closed when the window widens', async () => {
    let wide = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', vi.fn((media: string) => ({
      get matches() { return media === '(min-width: 1024px)' ? wide : false; },
      media, onchange: null,
      addEventListener: (_: string, listener: () => void) => { if (media === '(min-width: 1024px)') listeners.add(listener); },
      removeEventListener: (_: string, listener: () => void) => { listeners.delete(listener); },
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })));
    const resize = (next: boolean) => act(() => { wide = next; listeners.forEach(listener => listener()); });
    await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    resize(false);
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    await waitFor(() => expect(workspace.querySelector(`[data-general-image-canvas-result="${draft.id}"]`)).not.toBeNull());
    expect(loupe()).toBeNull();
    resize(true);
    await layerFor(draft.id);
    expect(loupe()).toBeNull();
  });
});

describe('Undo of a Discard restores what was on the photo while a draft decodes (u-undoview2)', () => {
  const holdDecodes = () => {
    const finishers: (() => void)[] = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(() => new Promise<void>(resolve => { finishers.push(resolve); })) });
    return finishers;
  };

  it('a Discard during a same-draft repaint restores Compare off, as the repaint would have left it', async () => {
    const task = await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    const finishers = holdDecodes();
    // Same draft, new pixels: the split is hidden while the new picture decodes.
    act(() => task.setView({ ...ready, candidates: [{ ...draft, pixels: { ...source } }, second] }));
    await waitFor(() => expect(finishers.length).toBe(1));
    expect(within(layer).queryByRole('slider', { name: CANVAS_COPY.slider })).toBeNull();
    // Compare toggled during the swap changes nothing on the photo either.
    fireEvent.click(compare(layer));
    fireEvent.click(compare(layer));
    fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    await waitFor(() => expect(finishers.length).toBe(2));
    await act(async () => { finishers.forEach(finish => finish()); });
    const restored = await layerFor(draft.id);
    expect(compare(restored).getAttribute('aria-pressed')).toBe('false');
    expect(within(restored).queryByRole('slider', { name: CANVAS_COPY.slider })).toBeNull();
    // The loupe was on the photo through the repaint, so it comes back.
    expect(within(restored).getByRole('button', { name: CANVAS_COPY.loupeOpen }).getAttribute('aria-pressed')).toBe('true');
  });

  it('a Discard during a draft switch restores the open loupe on the draft that was switching in', async () => {
    const task = await mountReady();
    const layer = await layerFor(draft.id);
    lookClosely(layer);
    const finishers = holdDecodes();
    act(() => task.setView({ ...ready, selectedCandidateId: second.id }));
    await waitFor(() => expect(finishers.length).toBe(1));
    expect(loupe()).not.toBeNull();
    expect(within(layer).getByRole('button', { name: CANVAS_COPY.loupeOpen }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(layer).getByRole('button', { name: CANVAS_COPY.discard }));
    fireEvent.click(screen.getByRole('button', { name: COPY.undoDiscard }));
    await waitFor(() => expect(finishers.length).toBe(2));
    await act(async () => { finishers.forEach(finish => finish()); });
    const restored = await layerFor(second.id);
    expect(compare(restored).getAttribute('aria-pressed')).toBe('false');
    expect(within(restored).getByRole('button', { name: CANVAS_COPY.loupeOpen }).getAttribute('aria-pressed')).toBe('true');
    expect(within(loupe()!).getByRole('img', { name: CANVAS_COPY.loupeBeforeAlt })).toBeTruthy();
  });

  it('the first Escape on a focused on-photo Discard discards, and its reason stays in the description', async () => {
    await mountReady();
    const layer = await layerFor(draft.id);
    const discard = within(layer).getByRole('button', { name: CANVAS_COPY.discard });
    act(() => discard.focus());
    expect(discard.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(discard.getAttribute('aria-describedby')!)?.textContent).toContain(CANVAS_COPY.discard);
    fireEvent.keyDown(discard, { key: 'Escape' });
    expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
    expect(document.querySelector('[data-general-image-discard-pending]')).not.toBeNull();
  });
});
