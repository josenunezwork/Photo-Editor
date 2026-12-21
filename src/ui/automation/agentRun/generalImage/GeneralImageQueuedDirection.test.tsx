// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageTaskJournalEntry, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GeneralImageQueuedDirection, QUEUED_DIRECTION_TAKEN_MS, queuedDirectionCaption, queuedDirectionHandOver } from './GeneralImageQueuedDirection';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: 1, deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });
const queued = { text: 'Make the shadow softer', queuedAt: 100 };
const seen = { taskId: 'task-1', text: queued.text, queuedAt: queued.queuedAt };
const delivered = (at: number): GeneralImageTaskJournalEntry => ({ sequence: 1, stage: 'plan', summary: '', at, event: 'direction-delivered', taskId: 'task-1', step: 1 });

function reducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}

describe('queuedDirectionHandOver', () => {
  it('shows a waiting direction and has nothing to do when none waited', () => {
    expect(queuedDirectionHandOver(null, view('experimenting', { pendingDirection: queued }))).toBe('shown');
    expect(queuedDirectionHandOver(null, view('experimenting'))).toBe('none');
  });

  it('is taken only when the request took it up', () => {
    expect(queuedDirectionHandOver(seen, view('ready', { journal: [delivered(150)] }))).toBe('taken');
    expect(queuedDirectionHandOver(seen, view('ready', { journal: [delivered(50)] }))).toBe('leave');
    // The controller empties the queue mid-run only when it applies the direction.
    expect(queuedDirectionHandOver(seen, view('experimenting'))).toBe('taken');
  });

  it('leaves at once when withdrawn, stopped or replaced by another task', () => {
    expect(queuedDirectionHandOver(seen, view('experimenting'), true)).toBe('leave');
    expect(queuedDirectionHandOver(seen, view('experimenting', { journal: [delivered(150)] }), true)).toBe('leave');
    expect(queuedDirectionHandOver(seen, view('stopped'))).toBe('leave');
    expect(queuedDirectionHandOver(seen, view('experimenting', { taskId: 'task-2' }))).toBe('leave');
    expect(queuedDirectionHandOver(seen, null)).toBe('leave');
  });
});

describe('queuedDirectionCaption', () => {
  it('says when the words go in with one "Next:" form, and "resume" as the Resume button says', () => {
    expect([ACTION_COPY.queuedWaitingForDraft, ACTION_COPY.queuedWithFirstDraft, ACTION_COPY.queuedOnContinue])
      .toEqual(['Next: after this draft', 'Next: with the first draft', 'Next: when you resume']);
    expect(ACTION_COPY.queuedTaken).toBe('Using this now');
  });
  it('says when the words will count from the step the request is in', () => {
    expect(queuedDirectionCaption(view('experimenting'))).toBe(ACTION_COPY.queuedWaitingForDraft);
    expect(queuedDirectionCaption(view('reviewing'))).toBe(ACTION_COPY.queuedWaitingForDraft);
    expect(queuedDirectionCaption(view('planning'))).toBe(ACTION_COPY.queuedWithFirstDraft);
    expect(queuedDirectionCaption(view('planning', { activeRequest: { kind: 'capture' } as GeneralImageTaskView['activeRequest'] }))).toBe(ACTION_COPY.queuedWithFirstDraft);
    expect(queuedDirectionCaption(view('held'))).toBe(ACTION_COPY.queuedOnContinue);
    expect(queuedDirectionCaption(view('ready'))).toBe(COPY.directionAppliesNext);
  });
});

describe('GeneralImageQueuedDirection', () => {
  it('shows the words, the caption and Withdraw while it waits', () => {
    const onWithdraw = vi.fn();
    const { container } = render(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: queued })} fenced={false} onWithdraw={onWithdraw} />);
    expect(screen.getByText(queued.text).getAttribute('title')).toBe(queued.text);
    expect(container.querySelector('[data-general-image-direction-applies]')?.textContent).toBe(ACTION_COPY.queuedWaitingForDraft);
    expect(container.querySelector('[data-general-image-queued-glyph="waiting"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.withdraw }));
    expect(onWithdraw).toHaveBeenCalledOnce();
  });

  it('keeps Withdraw disabled while the bar is fenced', () => {
    render(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: queued })} fenced onWithdraw={vi.fn()} />);
    expect((screen.getByRole('button', { name: COPY.withdraw }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('ticks, says it is used, then folds away when the request takes the direction up', () => {
    vi.useFakeTimers();
    const rendered = render(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: queued })} fenced={false} onWithdraw={vi.fn()} />);
    rendered.rerender(<GeneralImageQueuedDirection view={view('experimenting')} fenced={false} onWithdraw={vi.fn()} />);
    const row = rendered.container.querySelector('[data-general-image-queued-direction]');
    expect(row?.getAttribute('data-general-image-queued-direction')).toBe('taken');
    expect(rendered.container.querySelector('[data-general-image-queued-glyph="taken"]')).toBeTruthy();
    expect(rendered.container.querySelector('[data-general-image-direction-applies]')?.textContent).toBe(ACTION_COPY.queuedTaken);
    expect(screen.getByRole('status').textContent).toBe(ACTION_COPY.queuedTaken);
    expect(screen.queryByRole('button', { name: COPY.withdraw })).toBeNull();
    act(() => { vi.advanceTimersByTime(QUEUED_DIRECTION_TAKEN_MS - 1); });
    expect(rendered.container.querySelector('[data-general-image-queued-direction]')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1 + 120); });
    expect(rendered.container.querySelector('[data-general-image-queued-direction]')).toBeNull();
  });

  it('leaves at once after Withdraw, never showing the taken state', () => {
    const rendered = render(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: queued })} fenced={false} onWithdraw={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.withdraw }));
    rendered.rerender(<GeneralImageQueuedDirection view={view('experimenting')} fenced={false} onWithdraw={vi.fn()} />);
    expect(rendered.container.querySelector('[data-general-image-queued-direction]')).toBeNull();
  });

  it('leaves at once when the request stops', () => {
    const rendered = render(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: queued })} fenced={false} onWithdraw={vi.fn()} />);
    rendered.rerender(<GeneralImageQueuedDirection view={view('stopped')} fenced={false} onWithdraw={vi.fn()} />);
    expect(rendered.container.querySelector('[data-general-image-queued-direction]')).toBeNull();
  });

  it('replaces the words in the same row when a new direction is queued', () => {
    const rendered = render(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: queued })} fenced={false} onWithdraw={vi.fn()} />);
    const row = rendered.container.querySelector('[data-general-image-queued-direction]');
    rendered.rerender(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: { text: 'Keep the label sharp', queuedAt: 200 } })} fenced={false} onWithdraw={vi.fn()} />);
    expect(rendered.container.querySelector('[data-general-image-queued-direction]')).toBe(row);
    expect(screen.getByText('Keep the label sharp')).toBeTruthy();
  });

  it('breathes the waiting dot and draws the tick when motion is allowed', () => {
    reducedMotion(false);
    const rendered = render(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: queued })} fenced={false} onWithdraw={vi.fn()} />);
    expect(rendered.container.querySelectorAll('[data-general-image-queued-glyph] animate')).toHaveLength(1);
    rendered.rerender(<GeneralImageQueuedDirection view={view('experimenting')} fenced={false} onWithdraw={vi.fn()} />);
    expect(rendered.container.querySelector('[data-general-image-queued-glyph="taken"] animate')).toBeTruthy();
  });

  it('mounts its final geometry with nothing animated under reduced motion, and leaves without a fold', () => {
    vi.useFakeTimers();
    reducedMotion(true);
    const rendered = render(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: queued })} fenced={false} onWithdraw={vi.fn()} />);
    expect(rendered.container.querySelector('[data-general-image-queued-glyph="waiting"]')).toBeTruthy();
    expect(rendered.container.querySelector('animate')).toBeNull();
    rendered.rerender(<GeneralImageQueuedDirection view={view('experimenting')} fenced={false} onWithdraw={vi.fn()} />);
    const tick = rendered.container.querySelector('[data-general-image-queued-glyph="taken"] path');
    expect(tick?.getAttribute('d')).toBe('M5.2 8.3l2 2 3.6-4');
    expect(tick?.getAttribute('stroke-dasharray')).toBeNull();
    expect(rendered.container.querySelector('animate')).toBeNull();
    act(() => { vi.advanceTimersByTime(QUEUED_DIRECTION_TAKEN_MS); });
    expect(rendered.container.querySelector('[data-general-image-queued-direction]')).toBeNull();
  });
});
