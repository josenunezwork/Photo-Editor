// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ASK_ENTER_KEEP_GUARD_MS } from '@/lib/shell/askKeys';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_DISCARD_CONFIRM_WINDOW_MS, GeneralImageActionBar, discardNeedsSecondEsc } from './GeneralImageActionBar';
import type { GeneralImageCanvasReview } from './GeneralImageCanvasResult';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.useRealTimers(); });

const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'candidate', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };
const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: Date.now(), deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [candidate], selectedCandidateId: candidate.id, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });

function props(overrides: Partial<GeneralImageActionBarProps> = {}): GeneralImageActionBarProps {
  return { view: view('ready'), selected: candidate, direction: '', onDirectionChange: vi.fn(), answerDescriptionId: null, startDisabledReason: null, onStart: vi.fn(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn(), onResume: vi.fn(), onSendDirection: vi.fn(), onWithdrawDirection: vi.fn(), onKeep: vi.fn(), onProceed: vi.fn(), onContinue: vi.fn(), onNewTask: vi.fn(), onAnswer: vi.fn(), busy: false, ...overrides };
}

type Extra = { onDiscard?: () => void; discardBringsBack?: boolean; resultOnPhoto?: boolean };
function mount(input: GeneralImageActionBarProps, extra: Extra = {}) {
  const layer = document.createElement('section');
  layer.setAttribute('data-general-image-canvas-result', candidate.id);
  layer.innerHTML = '<button type="button" id="discard">Discard</button>';
  document.body.append(layer);
  const canvasReviewRef = { current: { element: layer, before: false, holdBefore: vi.fn() } as GeneralImageCanvasReview | null };
  const component = (current: GeneralImageActionBarProps, more: Extra) => <div data-ask-experience="true" data-automation-workspace-host="true">
    <button type="button">Panel control</button><GeneralImageActionBar {...current} canvasReviewRef={canvasReviewRef} {...more} /></div>;
  const rendered = render(component(input, extra));
  return { layer, rerender: (current: GeneralImageActionBarProps, more: Extra = extra) => rendered.rerender(component(current, more)),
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

  it('discards on the first Esc when the discard offers Bring back, costly or not', () => {
    const onDiscard = vi.fn();
    const { panelControl } = mount(props({ view: view('ready', { imageCostMicros: 40_000 }) }), { onDiscard, discardBringsBack: true });
    fireEvent.keyDown(panelControl, { key: 'Escape' });
    expect(onDiscard).toHaveBeenCalledOnce();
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

  it('an Escape another layer spends while some other tooltip is open never discards, even with Bring back', () => {
    const tooltip = document.createElement('div');
    tooltip.setAttribute('role', 'tooltip');
    tooltip.id = 'menu-tip';
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-describedby', 'menu-tip');
    // A menu outside the review closes on this Escape and marks it handled.
    const closeMenu = (event: KeyboardEvent) => { if (event.key === 'Escape') event.preventDefault(); };
    document.addEventListener('keydown', closeMenu, true);
    try {
      const onDiscard = vi.fn();
      const { layer } = mount(props({ view: view('ready') }), { onDiscard, discardBringsBack: true });
      document.body.append(trigger, tooltip);
      fireEvent.keyDown(layer.querySelector('#discard')!, { key: 'Escape' });
      expect(onDiscard).not.toHaveBeenCalled();
    } finally { document.removeEventListener('keydown', closeMenu, true); }
  });

  it('decides the second Esc from the view alone', () => {
    const now = 1_000_000;
    expect(discardNeedsSecondEsc(null, now)).toBe(false);
    expect(discardNeedsSecondEsc({ imageCostMicros: 0, modelCostMicros: 0, startedAt: now - 20_000 }, now)).toBe(false);
    expect(discardNeedsSecondEsc({ imageCostMicros: 0, modelCostMicros: 0, startedAt: now - 20_001 }, now)).toBe(true);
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
