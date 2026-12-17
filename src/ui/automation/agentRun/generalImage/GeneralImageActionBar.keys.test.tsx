// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_DISCARD_CONFIRM_WINDOW_MS, GeneralImageActionBar, discardNeedsSecondEsc, firstDraftWithDirection } from './GeneralImageActionBar';
import type { GeneralImageCanvasReview } from './GeneralImageCanvasResult';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

afterEach(() => { cleanup(); document.body.innerHTML = ''; });

const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'candidate', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };
const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: Date.now(), deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });

function props(overrides: Partial<GeneralImageActionBarProps> = {}): GeneralImageActionBarProps {
  return { view: view('ready'), selected: candidate, direction: '', onDirectionChange: vi.fn(), answerDescriptionId: null, startDisabledReason: null, onStart: vi.fn(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn(), onResume: vi.fn(), onSendDirection: vi.fn(), onWithdrawDirection: vi.fn(), onKeep: vi.fn(), onProceed: vi.fn(), onContinue: vi.fn(), onNewTask: vi.fn(), onAnswer: vi.fn(), busy: false, ...overrides };
}

/** The panel Ask hosts the engine in, and the result layer over the photo with its option strip. */
function mount(input: GeneralImageActionBarProps, extra: { resultSwapPending?: boolean; onDiscard?: () => void; onSelectOption?: (step: 1 | -1) => void } = {}) {
  const layer = document.createElement('section');
  layer.setAttribute('data-general-image-canvas-result', 'candidate-1');
  layer.innerHTML = '<div data-general-image-canvas-result-bar="true"><button type="button" aria-pressed="false" id="before">Before</button>'
    + '<div data-general-image-filmstrip="true"><button type="button" aria-pressed="true" id="o1">1</button><button type="button" aria-pressed="false" id="o2">2</button><button type="button" aria-pressed="false" id="o3">3</button></div></div>';
  document.body.append(layer);
  const holdBefore = vi.fn();
  const canvasReviewRef = { current: { element: layer, before: false, holdBefore } as GeneralImageCanvasReview | null };
  const reviewProps = { canvasReviewRef, ...extra };
  const component = (current: GeneralImageActionBarProps) => <div data-ask-experience="true" data-automation-workspace-host="true"><button type="button">Panel control</button>
    <GeneralImageActionBar {...current} {...reviewProps} /></div>;
  const rendered = render(component(input));
  return { rendered, rerender: (current: GeneralImageActionBarProps) => rendered.rerender(component(current)),
    layer, canvasReviewRef, holdBefore, panelControl: screen.getByRole('button', { name: 'Panel control' }) };
}

describe('engine result review keys', () => {
  it('K keeps and Esc discards the result in view, from the panel or the result over the photo', () => {
    const onDiscard = vi.fn();
    const input = props();
    const { layer, panelControl } = mount(input, { onDiscard });
    fireEvent.keyDown(panelControl, { key: 'k' });
    expect(input.onKeep).toHaveBeenCalledExactlyOnceWith('human');
    fireEvent.keyDown(layer.querySelector('#o2')!, { key: 'Escape' });
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it('never fires while typing in the direction box, on a chord, or with nothing selected', () => {
    const input = props({ direction: 'warmer' });
    const onDiscard = vi.fn(), onSelectOption = vi.fn();
    const { panelControl, rendered, holdBefore } = mount(input, { onDiscard, onSelectOption });
    for (const key of ['k', 'Escape', 'h', ']', '[']) fireEvent.keyDown(screen.getByRole('textbox'), { key });
    fireEvent.keyDown(panelControl, { key: 'k', ctrlKey: true });
    expect(input.onKeep).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();
    expect(onSelectOption).not.toHaveBeenCalled();
    expect(holdBefore).not.toHaveBeenCalled();
    rendered.unmount(); document.body.innerHTML = '';
    const none = props({ selected: null });
    const second = mount(none);
    expect(fireEvent.keyDown(second.panelControl, { key: 'k' })).toBe(true);
    expect(none.onKeep).not.toHaveBeenCalled();
  });

  it('does not keep while the result is fenced, and leaves keys outside the panel and the photo alone', () => {
    const input = props({ busy: true });
    const { panelControl } = mount(input);
    fireEvent.keyDown(panelControl, { key: 'k' });
    expect(input.onKeep).not.toHaveBeenCalled();
    const outside = document.createElement('button'); document.body.append(outside);
    expect(fireEvent.keyDown(outside, { key: 'k' })).toBe(true);
  });

  it('calls review controls directly and keeps the editor from seeing the keys', () => {
    const onSelectOption = vi.fn();
    const { layer, panelControl, holdBefore } = mount(props(), { onSelectOption });
    const synthetic = vi.fn();
    layer.querySelectorAll('button').forEach(button => {
      button.addEventListener('click', synthetic);
      button.addEventListener('keydown', synthetic);
      button.addEventListener('keyup', synthetic);
    });
    const editor = vi.fn();
    window.addEventListener('keydown', editor);
    try {
      expect(fireEvent.keyDown(panelControl, { key: ']' })).toBe(false);
      expect(fireEvent.keyDown(panelControl, { key: '[' })).toBe(false);
      expect(fireEvent.keyDown(panelControl, { key: 'h' })).toBe(false);
    } finally { window.removeEventListener('keydown', editor); }
    fireEvent.keyDown(panelControl, { key: 'h', repeat: true });
    expect(fireEvent.keyUp(screen.getByRole('textbox'), { key: 'h' })).toBe(false);
    expect(onSelectOption.mock.calls).toEqual([[1], [-1]]);
    expect(holdBefore.mock.calls).toEqual([[true], [false]]);
    expect(synthetic).not.toHaveBeenCalled();
    expect(editor).not.toHaveBeenCalled();
  });

  it('releases the canvas that started Before when the result changes or the window blurs', () => {
    const { canvasReviewRef, panelControl, holdBefore, layer } = mount(props());
    fireEvent.keyDown(panelControl, { key: 'h' });
    const nextHold = vi.fn();
    canvasReviewRef.current = { element: layer, before: false, holdBefore: nextHold };
    fireEvent.keyUp(panelControl, { key: 'h' });
    expect(holdBefore.mock.calls).toEqual([[true], [false]]);
    expect(nextHold).not.toHaveBeenCalled();
    fireEvent.keyDown(panelControl, { key: 'h' });
    fireEvent.blur(window);
    expect(nextHold.mock.calls).toEqual([[true], [false]]);
  });

  it('keeps review focus when the photo controls unmount to render the next option', () => {
    const onSelectOption = vi.fn();
    const { layer, canvasReviewRef } = mount(props(), { onSelectOption });
    const option = layer.querySelector<HTMLButtonElement>('#o1')!;
    option.focus();
    fireEvent.keyDown(option, { key: ']' });
    layer.remove();
    canvasReviewRef.current = null;
    const actions = screen.getByRole('region', { name: ACTION_COPY.taskActions });
    expect(document.activeElement).toBe(actions);
    fireEvent.keyDown(actions, { key: '[' });
    expect(onSelectOption.mock.calls).toEqual([[1], [-1]]);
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

  it('names the keys on its own Keep and Discard', () => {
    mount(props(), { onDiscard: vi.fn() });
    const keep = screen.getByRole('button', { name: COPY.keep });
    expect(keep.getAttribute('aria-keyshortcuts')).toBe('K');
    expect(keep.getAttribute('title')).toBe(`${COPY.keep} (K)`);
    expect(screen.getByRole('button', { name: COPY.discardResult }).getAttribute('aria-keyshortcuts')).toBe('Escape');
  });

  it('Escape closes an open 1:1 loupe first from anywhere in Ask, and the next Escape discards as before', () => {
    const onDiscard = vi.fn();
    const input = props({ direction: 'warmer' });
    const { layer, canvasReviewRef, holdBefore, panelControl } = mount(input, { onDiscard });
    let open = false;
    const closeLoupe = vi.fn(() => { const was = open; open = false; return was; });
    canvasReviewRef.current = { element: layer, before: false, holdBefore, closeLoupe };
    const editor = vi.fn();
    window.addEventListener('keydown', editor);
    try {
      // The result's own buttons, a panel control, the Ask box with words in it, and nothing focused at all.
      for (const target of [layer.querySelector('#o2')!, panelControl, screen.getByRole('textbox'), document.body]) {
        open = true;
        expect(fireEvent.keyDown(target, { key: 'Escape' })).toBe(false);
        expect(open).toBe(false);
        expect(onDiscard).not.toHaveBeenCalled();
      }
      expect(editor).not.toHaveBeenCalled();
    } finally { window.removeEventListener('keydown', editor); }
    // A chord or an input-method composition is not the loupe's Escape.
    open = true;
    fireEvent.keyDown(panelControl, { key: 'Escape', metaKey: true });
    fireEvent.keyDown(panelControl, { key: 'Escape', isComposing: true });
    expect(open).toBe(true);
    open = false;
    fireEvent.keyDown(panelControl, { key: 'Escape' });
    expect(onDiscard).toHaveBeenCalledOnce();
    // With the loupe closed, Escape from nowhere is not Ask's to take.
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(true);
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it.each([
    ['cost money', { imageCostMicros: 40_000 }],
    ['used a paid model', { modelCostMicros: 1 }],
    ['took more than 20 s', { startedAt: Date.now() - 20_001 }],
  ] as const)('asks for a second Esc before discarding a result that %s', (_, overrides) => {
    const onDiscard = vi.fn();
    const { panelControl } = mount(props({ view: view('ready', overrides) }), { onDiscard });
    fireEvent.keyDown(panelControl, { key: 'Escape' });
    expect(onDiscard).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(COPY.pressEscAgainToDiscard);
    fireEvent.keyDown(panelControl, { key: 'Escape' });
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-general-image-discard-confirm]')).toBeNull();
  });

  it('lets the second-Esc prompt lapse, so a late Esc asks again', () => {
    vi.useFakeTimers();
    try {
      const onDiscard = vi.fn();
      const { panelControl } = mount(props({ view: view('ready', { imageCostMicros: 40_000 }) }), { onDiscard });
      fireEvent.keyDown(panelControl, { key: 'Escape' });
      act(() => { vi.advanceTimersByTime(GENERAL_IMAGE_DISCARD_CONFIRM_WINDOW_MS + 1); });
      expect(document.querySelector('[data-general-image-discard-confirm]')).toBeNull();
      fireEvent.keyDown(panelControl, { key: 'Escape' });
      expect(onDiscard).not.toHaveBeenCalled();
      expect(document.querySelector('[data-general-image-discard-confirm]')?.textContent).toBe(COPY.pressEscAgainToDiscard);
    } finally { vi.useRealTimers(); }
  });

  it('decides the second Esc and the directed draft from the view alone', () => {
    const now = 1_000_000;
    expect(discardNeedsSecondEsc(null, now)).toBe(false);
    expect(discardNeedsSecondEsc({ imageCostMicros: 0, modelCostMicros: 0, startedAt: null }, now)).toBe(false);
    expect(discardNeedsSecondEsc({ imageCostMicros: 0, modelCostMicros: 0, startedAt: now - 20_000 }, now)).toBe(false);
    expect(discardNeedsSecondEsc({ imageCostMicros: 0, modelCostMicros: 0, startedAt: now - 20_001 }, now)).toBe(true);
    expect(firstDraftWithDirection(new Set(['a']), [{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toBe('b');
    expect(firstDraftWithDirection(new Set(['a']), [{ id: 'a' }])).toBeNull();
  });
});
