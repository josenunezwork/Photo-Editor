// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ASK_ENTER_KEEP_GUARD_MS } from '@/lib/shell/askKeys';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_DISCARD_CONFIRM_WINDOW_MS, GeneralImageActionBar } from './GeneralImageActionBar';
import type { GeneralImageCanvasReview } from './GeneralImageCanvasResult';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.useRealTimers(); });

const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'candidate', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };
const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: Date.now(), deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [candidate], selectedCandidateId: candidate.id, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });

function props(overrides: Partial<GeneralImageActionBarProps> = {}): GeneralImageActionBarProps {
  return { view: view('ready'), selected: candidate, direction: '', onDirectionChange: vi.fn(), answerDescriptionId: null, startDisabledReason: null, onStart: vi.fn(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn(), onResume: vi.fn(), onSendDirection: vi.fn(), onWithdrawDirection: vi.fn(), onKeep: vi.fn(), onProceed: vi.fn(), onContinue: vi.fn(), onNewTask: vi.fn(), onAnswer: vi.fn(), busy: false, ...overrides };
}

type Extra = { onDiscard?: () => void; discardBringsBack?: boolean; resultOnPhoto?: boolean; resultSwapPending?: boolean };
function mount(input: GeneralImageActionBarProps, extra: Extra = {}) {
  const layer = document.createElement('section');
  layer.setAttribute('data-general-image-canvas-result', candidate.id);
  layer.innerHTML = '<button type="button" id="discard">Discard</button>';
  document.body.append(layer);
  const holdBefore = vi.fn();
  const canvasReviewRef = { current: { element: layer, before: false, holdBefore } as GeneralImageCanvasReview | null };
  const component = (current: GeneralImageActionBarProps, more: Extra) => <div data-ask-experience="true" data-automation-workspace-host="true">
    <button type="button">Panel control</button><GeneralImageActionBar {...current} canvasReviewRef={canvasReviewRef} {...more} /></div>;
  const rendered = render(component(input, extra));
  return { layer, canvasReviewRef, holdBefore, rerender: (current: GeneralImageActionBarProps, more: Extra = extra) => rendered.rerender(component(current, more)),
    panelControl: screen.getByRole('button', { name: 'Panel control' }) };
}

describe('Esc on an engine draft whose discard cannot be brought back (review finding 1)', () => {
  it('asks for a second Esc before ending a paid draft that is still improving', () => {
    const onDiscard = vi.fn();
    const { panelControl } = mount(props({ view: view('experimenting', { imageCostMicros: 40_000 }) }), { onDiscard, discardBringsBack: false });
    fireEvent.keyDown(panelControl, { key: 'Escape' });
    expect(onDiscard).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(COPY.pressEscAgainToDiscard);
    fireEvent.keyDown(panelControl, { key: 'Escape' });
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-general-image-discard-confirm]')).toBeNull();
  });

  it('lets the prompt lapse, so a late Esc asks again', () => {
    vi.useFakeTimers();
    const onDiscard = vi.fn();
    const { panelControl } = mount(props({ view: view('experimenting', { modelCostMicros: 1 }) }), { onDiscard });
    fireEvent.keyDown(panelControl, { key: 'Escape' });
    act(() => { vi.advanceTimersByTime(GENERAL_IMAGE_DISCARD_CONFIRM_WINDOW_MS + 1); });
    expect(document.querySelector('[data-general-image-discard-confirm]')).toBeNull();
    fireEvent.keyDown(panelControl, { key: 'Escape' });
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it('an Escape that only closed a tooltip never ends a draft with no Bring back; with Bring back it still discards', () => {
    const tooltip = document.createElement('div');
    tooltip.setAttribute('role', 'tooltip');
    tooltip.id = 'discard-tip';
    const closeTooltip = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); tooltip.remove(); } };
    document.addEventListener('keydown', closeTooltip, true);
    try {
      const onDiscard = vi.fn();
      const { layer, rerender } = mount(props({ view: view('ready') }), { onDiscard, discardBringsBack: false });
      layer.querySelector('#discard')!.setAttribute('aria-describedby', 'discard-tip');
      document.body.append(tooltip);
      fireEvent.keyDown(layer.querySelector('#discard')!, { key: 'Escape' });
      expect(onDiscard).not.toHaveBeenCalled();
      rerender(props({ view: view('ready') }), { onDiscard, discardBringsBack: true });
      document.body.append(tooltip);
      fireEvent.keyDown(layer.querySelector('#discard')!, { key: 'Escape' });
      expect(onDiscard).toHaveBeenCalledOnce();
    } finally { document.removeEventListener('keydown', closeTooltip, true); }
  });
});

describe('Enter after sending a direction (review finding 2)', () => {
  it('a double Enter that sends words never keeps the draft they were meant to change', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const onSendDirection = vi.fn(), onKeep = vi.fn();
    const typed = props({ view: view('ready'), direction: 'brighter', onSendDirection, onKeep });
    const { rerender } = mount(typed, { resultOnPhoto: true, discardBringsBack: true });
    vi.setSystemTime(1_000_000 + 5_000);
    const box = screen.getByRole('textbox');
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.submit(box.closest('form')!);
    expect(onSendDirection).toHaveBeenCalledOnce();
    // The box empties at once; the same draft is still in view.
    rerender({ ...typed, direction: '' });
    vi.setSystemTime(1_000_000 + 5_080);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(onKeep).not.toHaveBeenCalled();
    // A deliberate Enter after the guard still keeps.
    vi.setSystemTime(1_000_000 + 5_000 + ASK_ENTER_KEEP_GUARD_MS + 1);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(onKeep).toHaveBeenCalledOnce();
  });
});

describe('Keep never lands on a result the person is not looking at or that is not ready', () => {
  it('does not keep while the result is fenced, and leaves keys outside the panel and the photo alone', () => {
    const input = props({ busy: true });
    const { panelControl } = mount(input);
    fireEvent.keyDown(panelControl, { key: 'k' });
    expect(input.onKeep).not.toHaveBeenCalled();
    const outside = document.createElement('button'); document.body.append(outside);
    expect(fireEvent.keyDown(outside, { key: 'k' })).toBe(true);
  });

  it('uses the current result and cannot Keep while Before is on the photo', () => {
    const input = props();
    const { canvasReviewRef, layer, panelControl, rerender, holdBefore } = mount(input);
    canvasReviewRef.current = { element: layer, before: true, holdBefore };
    fireEvent.keyDown(panelControl, { key: 'k' });
    expect(input.onKeep).not.toHaveBeenCalled();
    const next = props({ selected: { ...candidate, id: 'candidate-2', review: 'accepted', reviewRevision: 0 } });
    rerender(next);
    canvasReviewRef.current = { element: layer, before: false, holdBefore };
    fireEvent.keyDown(panelControl, { key: 'k' });
    expect(next.onKeep).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('cannot keep from the panel while the photo still shows the previous candidate', () => {
    const input = props();
    const { panelControl } = mount(input, { resultSwapPending: true });
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
    fireEvent.keyDown(panelControl, { key: 'k' });
    expect(input.onKeep).not.toHaveBeenCalled();
  });

  it.each(['pending', 'failed'] as const)('fences panel and keyboard Keep while the required photo check is %s', check => {
    const input = props({ view: view('reviewing', { selectedKeepCheck: check }) });
    const { panelControl, rerender } = mount(input);
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
    fireEvent.keyDown(panelControl, { key: 'k' });
    expect(input.onKeep).not.toHaveBeenCalled();
    rerender({ ...input, view: view('reviewing') });
    expect(screen.getByRole('button', { name: COPY.keep })).toHaveProperty('disabled', false);
    fireEvent.keyDown(panelControl, { key: 'k' });
    expect(input.onKeep).toHaveBeenCalledExactlyOnceWith('human');
  });
});
