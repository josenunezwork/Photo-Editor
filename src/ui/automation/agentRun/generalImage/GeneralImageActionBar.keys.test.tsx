// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GeneralImageActionBar } from './GeneralImageActionBar';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

afterEach(() => { cleanup(); document.body.innerHTML = ''; });

const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'candidate', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };
const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: 1, deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });

function props(overrides: Partial<GeneralImageActionBarProps> = {}): GeneralImageActionBarProps {
  return { view: view('ready'), selected: candidate, direction: '', onDirectionChange: vi.fn(), answerDescriptionId: null, startDisabledReason: null, onStart: vi.fn(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn(), onResume: vi.fn(), onSendDirection: vi.fn(), onWithdrawDirection: vi.fn(), onKeep: vi.fn(), onProceed: vi.fn(), onContinue: vi.fn(), onNewTask: vi.fn(), onAnswer: vi.fn(), busy: false, ...overrides };
}

/** The panel Ask hosts the engine in, and the result layer over the photo with its option strip. */
function mount(input: GeneralImageActionBarProps, extra: { onDiscard?: () => void; resultOnPhoto?: boolean } = {}) {
  const rendered = render(<div data-ask-experience="true" data-automation-workspace-host="true"><button type="button">Panel control</button>
    <GeneralImageActionBar {...input} onDiscard={extra.onDiscard} resultOnPhoto={extra.resultOnPhoto} /></div>);
  const layer = document.createElement('section');
  layer.setAttribute('data-general-image-canvas-result', 'candidate-1');
  layer.innerHTML = '<div data-general-image-canvas-result-bar="true"><button type="button" aria-pressed="false" id="before">Before</button>'
    + '<div data-general-image-filmstrip="true"><button type="button" aria-pressed="true" id="o1">1</button><button type="button" aria-pressed="false" id="o2">2</button><button type="button" aria-pressed="false" id="o3">3</button></div></div>';
  document.body.append(layer);
  return { rendered, layer, panelControl: screen.getByRole('button', { name: 'Panel control' }) };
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
    const { panelControl, rendered } = mount(input, { onDiscard: vi.fn() });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'k' });
    fireEvent.keyDown(panelControl, { key: 'k', ctrlKey: true });
    expect(input.onKeep).not.toHaveBeenCalled();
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

  it('] and [ step through the options; H holds the photo’s Before until released', () => {
    const { layer, panelControl } = mount(props(), { resultOnPhoto: true });
    const clicks: string[] = [];
    layer.querySelectorAll('[data-general-image-filmstrip] button').forEach(button => button.addEventListener('click', () => clicks.push(button.id)));
    fireEvent.keyDown(panelControl, { key: ']' });
    fireEvent.keyDown(panelControl, { key: '[' });
    expect(clicks).toEqual(['o2', 'o3']);
    const presses: string[] = [];
    const before = layer.querySelector('#before')!;
    for (const type of ['keydown', 'keyup']) before.addEventListener(type, event => presses.push(`${type}:${(event as KeyboardEvent).key}`));
    fireEvent.keyDown(panelControl, { key: 'h' });
    fireEvent.keyDown(panelControl, { key: 'h', repeat: true });
    fireEvent.keyUp(panelControl, { key: 'h' });
    expect(presses).toEqual(['keydown: ', 'keyup: ']);
  });

  it('names the keys on its own Keep and Discard', () => {
    mount(props(), { onDiscard: vi.fn() });
    const keep = screen.getByRole('button', { name: COPY.keep });
    expect(keep.getAttribute('aria-keyshortcuts')).toBe('K');
    expect(keep.getAttribute('title')).toBe(`${COPY.keep} (K)`);
    expect(screen.getByRole('button', { name: COPY.discardResult }).getAttribute('aria-keyshortcuts')).toBe('Escape');
  });
});
