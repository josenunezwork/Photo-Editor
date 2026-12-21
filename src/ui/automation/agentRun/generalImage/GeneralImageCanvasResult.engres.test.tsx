// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render as baseRender, renderHook, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { AskResultBar } from '@/ui/automation/agentRun/creative/partner/AskResultBar';
import { GeneralImageActionBar } from './GeneralImageActionBar';
import { GENERAL_IMAGE_VERSIONS_EMPTY, generalImageVersionsRelease, generalImageVersionsStep, useGeneralImageHeldSelectBack } from './GeneralImageCandidateFilmstrip';
import { GeneralImageCanvasResult, type GeneralImageCanvasResultProps } from './GeneralImageCanvasResult';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

// The app root supplies the one tooltip provider; a test mounts the component under one too.
const render = (ui: ReactElement) => baseRender(ui, { wrapper: TooltipProvider });

const pixels = { width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' };
const HOLD = 'Never more than $1.50';
let workspace: HTMLElement;

function show(overrides: Partial<GeneralImageCanvasResultProps> = {}) {
  const doc = createBlankDocument(200, 100, 'Product');
  act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 0.5, panX: 30, panY: 40 } }));
  const props: GeneralImageCanvasResultProps = { candidateId: 'candidate-1', pixels, documentId: doc.id, keepLabel: COPY.keep, busy: false,
    onKeep: vi.fn(), onTryAgain: vi.fn(), onDiscard: vi.fn(), resultName: 'White background', ...overrides };
  const view = render(<GeneralImageCanvasResult {...props} />);
  const bar = () => workspace.querySelector<HTMLElement>('[data-general-image-canvas-result-bar="true"]')!;
  return { props, bar, rerender: (next: Partial<GeneralImageCanvasResultProps>) => view.rerender(<GeneralImageCanvasResult {...props} {...next} />) };
}

/** The bar's own controls, in reading order, outside the stack floating beside it. */
const barParts = (bar: HTMLElement) => [...bar.querySelectorAll<HTMLElement>('[data-ask-result-part]')]
  .filter(part => !part.closest('[data-ask-result-stack]'))
  .map(part => part.getAttribute('data-ask-result-part'));
const filled = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('button')].filter(button => /(^|\s)bg-ask-action(\s|$)/.test(button.className));

beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.unstubAllGlobals(); act(() => useEditorStore.setState({ document: null })); });

describe('an engine result uses the device bar', () => {
  it('control order equals the device bar\'s', () => {
    const { bar } = show();
    const engine = barParts(bar());
    cleanup();
    const device = baseRender(<TooltipProvider><AskResultBar label="Draft" name="Warmer" amount={<span>slider</span>}
      before={{ showing: false, available: true, onChange: vi.fn() }} discard={{ onDiscard: vi.fn() }} keep={{ onKeep: vi.fn(), canKeep: true }} /></TooltipProvider>);
    const deviceParts = barParts(device.container.querySelector<HTMLElement>('[data-ask-result-bar="true"]')!).filter(part => part !== 'amount');
    expect(engine).toEqual(['name', 'before', 'discard', 'keep']);
    expect(engine).toEqual(deviceParts);
  });

  it('has exactly one filled button, Keep, even where the old bar filled a fix and a checked draft beside it', () => {
    const { bar } = show({ keepPrimary: false, criticWarning: 'The lettering is uneven.',
      checkedAlternative: { label: 'Show Draft 2', note: 'Draft 2 passed its check.', onShow: vi.fn() } });
    const buttons = filled(bar());
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.getAttribute('data-ask-result-part')).toBe('keep');
    expect(buttons[0]!.textContent).toContain(COPY.keep);
    // The old bar's extra controls are gone: no Compare toggle, no Esc key box, no "Fix something…", no Show Draft N.
    expect(within(bar()).queryByRole('button', { name: COPY.compare })).toBeNull();
    expect(within(bar()).queryByRole('button', { name: COPY.fixSomething })).toBeNull();
    expect(within(bar()).queryByRole('button', { name: 'Show Draft 2' })).toBeNull();
    expect(bar().querySelector('kbd[data-general-image-discard-key]')).toBeNull();
  });

  it('with one doubt the first refine chip is that doubt, and it runs the engine\'s fix once', () => {
    const onRepair = vi.fn();
    const { bar } = show({ repair: { label: 'Refine this highlighted area', note: 'Rough edge on the left.', count: 1, disabled: false, onRepair } });
    const chips = [...bar().querySelectorAll<HTMLElement>('[data-ask-refine-chip]')];
    expect(chips[0]!.getAttribute('data-ask-refine-kind')).toBe('repair');
    expect(chips[0]!.textContent).toContain('Fix: Rough edge on the left');
    expect(chips.map(chip => chip.getAttribute('data-ask-refine-kind'))).toEqual(['repair', 'try-again', 'more-menu']);
    fireEvent.click(chips[0]!);
    expect(onRepair).toHaveBeenCalledTimes(1);
  });

  it('a paid chip still shows its hold line, and sends through the same correction', () => {
    const onTryAgain = vi.fn();
    const { bar } = show({ correctionHoldSummary: HOLD, onTryAgain });
    expect(bar().querySelector('[data-general-image-paid-hold="canvas-correction"]')?.textContent).toBe(HOLD);
    fireEvent.keyDown(bar().querySelector<HTMLElement>('[data-ask-refine-chip="more-menu"]')!, { key: 'Enter' });
    const less = document.querySelector<HTMLElement>('[data-ask-refine-more-menu] [data-ask-refine-chip="less"]')!;
    expect(less.querySelector('[data-ask-refine-paid]')).not.toBeNull();
    fireEvent.click(less);
    expect(onTryAgain).toHaveBeenCalledExactlyOnceWith('A bit less');
  });

  it('says one line at most, with the spend at its right end', () => {
    const { bar } = show({ keepBlockedReason: 'This draft did not pass its check.', criticWarning: 'The lettering is uneven.', advice: 'Look at the shadow.',
      settledSpendLabel: '$0.13 · 1 try', outsidePreservedVerified: true });
    const lines = bar().querySelectorAll('[data-ask-result-check]');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.querySelector('[data-ask-result-check-text]')?.textContent).toBe('This draft did not pass its check.');
    expect(lines[0]!.querySelector('[data-ask-result-check-end]')?.textContent).toContain('$0.13 · 1 try');
    expect(lines[0]!.querySelector('[data-ask-result-check-end]')?.textContent).toContain(COPY.zeroOutsideBadge);
  });

  it('refuses Keep on a selection the keep rule does not allow: no call, and Keep says it is off', () => {
    const onKeep = vi.fn();
    const { bar } = show({ onKeep, keepBlockedReason: 'This draft did not pass its check.' });
    const keep = bar().querySelector<HTMLElement>('[data-ask-result-part="keep"]')!;
    expect(keep.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(keep);
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('keeps an allowed result on one press of Keep', () => {
    const onKeep = vi.fn();
    const { bar } = show({ onKeep });
    fireEvent.click(bar().querySelector<HTMLElement>('[data-ask-result-part="keep"]')!);
    expect(onKeep).toHaveBeenCalledTimes(1);
  });

  it('draws the versions strip above the bar, and the Original tile shows Before without selecting a version', () => {
    const onSelect = vi.fn();
    const items = ['a', 'b', 'c', 'd'].map(id => ({ id }));
    const { bar } = show({ versions: { original: {}, items, selectedId: 'b', newIds: ['d'], onSelect } });
    const strip = bar().querySelector<HTMLElement>('[data-ask-versions-strip="true"]')!;
    expect(strip.getAttribute('data-ask-versions-count')).toBe('4');
    const tiles = within(strip).getAllByRole('button');
    fireEvent.click(tiles[0]!);
    expect(onSelect).not.toHaveBeenCalled();
    expect(bar().querySelector('[data-ask-result-part="before"] button')?.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(tiles[3]!);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('c');
    expect(bar().querySelector('[data-ask-result-part="before"] button')?.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('the versions rule for an engine task', () => {
  it('a fourth version arriving while tile 2 is selected leaves the photo on tile 2', () => {
    let state = generalImageVersionsStep(GENERAL_IMAGE_VERSIONS_EMPTY, 'task', ['v1', 'v2', 'v3'], 'v3');
    expect(state.versions.selectedId).toBe('v3');
    // The person picks tile 2: the engine's selection follows the click.
    state = generalImageVersionsStep(state, 'task', ['v1', 'v2', 'v3'], 'v2');
    expect(state.versions.selectedId).toBe('v2');
    // The engine jumps to the new draft: the photo stays on tile 2 and the jump is held, to be selected back.
    state = generalImageVersionsStep(state, 'task', ['v1', 'v2', 'v3', 'v4'], 'v4');
    expect(state.versions.selectedId).toBe('v2');
    expect(state.held).toBe('v4');
    expect(state.versions.newIds).toEqual(['v4']);
    // Selected back in the engine, the hold ends with the person still on tile 2.
    state = generalImageVersionsStep(state, 'task', ['v1', 'v2', 'v3', 'v4'], 'v2');
    expect(state.versions.selectedId).toBe('v2');
    expect(state.held).toBeNull();
  });

  it('a version arriving while the newest is selected is followed', () => {
    let state = generalImageVersionsStep(GENERAL_IMAGE_VERSIONS_EMPTY, 'task', ['v1', 'v2'], 'v2');
    state = generalImageVersionsStep(state, 'task', ['v1', 'v2', 'v3'], 'v3');
    expect(state.versions.selectedId).toBe('v3');
    expect(state.held).toBeNull();
  });

  it('never moves the photo to a version the engine did not select', () => {
    let state = generalImageVersionsStep(GENERAL_IMAGE_VERSIONS_EMPTY, 'task', ['v1', 'v2'], 'v1');
    expect(state.versions.selectedId).toBe('v1');
    state = generalImageVersionsStep(state, 'task', ['v1', 'v2', 'v3'], 'v1');
    expect(state.versions.selectedId).toBe('v1');
    expect(state.held).toBeNull();
  });

  it('a click on the engine’s own tile while another is held ends the hold there', () => {
    let state = generalImageVersionsStep(GENERAL_IMAGE_VERSIONS_EMPTY, 'task', ['v1', 'v2'], 'v2');
    state = generalImageVersionsStep(state, 'task', ['v1', 'v2'], 'v1');
    state = generalImageVersionsStep(state, 'task', ['v1', 'v2', 'v3'], 'v3');
    expect(state).toMatchObject({ held: 'v3', versions: { selectedId: 'v1' } });
    // The engine already has v3, so selecting it changes nothing there; the photo must still move to it.
    state = generalImageVersionsRelease(state, 'v3');
    state = generalImageVersionsStep(state, 'task', ['v1', 'v2', 'v3'], 'v3');
    expect(state).toMatchObject({ held: null, versions: { selectedId: 'v3' } });
  });

  it('selects the held tile back once the engine’s transition clears, not only when the hold starts', () => {
    const controller = { selectCandidate: vi.fn() };
    const hook = renderHook(({ pending }: { pending: boolean }) => useGeneralImageHeldSelectBack('v1', 'v3', pending, controller, () => true, () => undefined),
      { initialProps: { pending: true } });
    expect(controller.selectCandidate).not.toHaveBeenCalled();
    hook.rerender({ pending: false });
    expect(controller.selectCandidate).toHaveBeenCalledExactlyOnceWith('v1');
  });

  it('starts over for a new task', () => {
    let state = generalImageVersionsStep(GENERAL_IMAGE_VERSIONS_EMPTY, 'task-1', ['v1', 'v2'], 'v1');
    state = generalImageVersionsStep(state, 'task-2', ['w1'], 'w1');
    expect(state.versions.ids).toEqual(['w1']);
    expect(state.versions.selectedId).toBe('w1');
  });
});

const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'candidate', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] };
const taskView = (overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase: 'ready', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: 1, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [candidate], selectedCandidateId: candidate.id, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });

function actionBar(overrides: Partial<GeneralImageActionBarProps> = {}, extra: Readonly<{ resultOnPhoto?: boolean; before?: boolean }> = {}) {
  const onKeep = vi.fn();
  const onEnterKeepsChange = vi.fn();
  const input: GeneralImageActionBarProps = { view: taskView(), selected: candidate, direction: '', onDirectionChange: vi.fn(), answerDescriptionId: null, startDisabledReason: null, onStart: vi.fn(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn(), onResume: vi.fn(), onSendDirection: vi.fn(), onWithdrawDirection: vi.fn(), onKeep, onProceed: vi.fn(), onContinue: vi.fn(), onNewTask: vi.fn(), onAnswer: vi.fn(), busy: false, ...overrides };
  const canvasReviewRef = { current: extra.before ? { element: document.createElement('section'), before: true, holdBefore: vi.fn() } : null };
  const rendered = baseRender(<GeneralImageActionBar {...input} resultOnPhoto={extra.resultOnPhoto ?? true} canvasReviewRef={canvasReviewRef} onEnterKeepsChange={onEnterKeepsChange} />);
  const field = rendered.container.querySelector<HTMLInputElement>('#general-image-direction')!;
  return { onKeep, onEnterKeepsChange, field, input };
}

describe('Enter in the empty request box keeps the result on the photo', () => {
  it('keeps once the result has been keepable for the guard, and shows the cap while the box is focused and empty', () => {
    vi.useFakeTimers({ now: 10_000 });
    const { onKeep, onEnterKeepsChange, field } = actionBar();
    act(() => field.focus());
    expect(onEnterKeepsChange).toHaveBeenLastCalledWith(true);
    vi.setSystemTime(10_100);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onKeep).not.toHaveBeenCalled();
    vi.setSystemTime(10_500);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onKeep).toHaveBeenCalledExactlyOnceWith(undefined);
    vi.useRealTimers();
  });

  it('never keeps with words in the box, on a repeat, while composing, with Before shown, off the photo, or on a refused result', () => {
    vi.useFakeTimers({ now: 10_000 });
    const cases = [
      actionBar({ direction: 'warmer' }),
      actionBar({}, { before: true }),
      actionBar({}, { resultOnPhoto: false }),
      actionBar({ selected: { ...candidate, hardChecks: 'failed' } }),
      actionBar({ view: taskView({ selectedKeepCheck: 'pending' }) }),
    ];
    vi.setSystemTime(20_000);
    for (const { field, onKeep } of cases) {
      fireEvent.keyDown(field, { key: 'Enter' });
      expect(onKeep).not.toHaveBeenCalled();
    }
    const { field, onKeep } = actionBar();
    vi.setSystemTime(30_000);
    fireEvent.keyDown(field, { key: 'Enter', repeat: true });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    expect(onKeep).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
