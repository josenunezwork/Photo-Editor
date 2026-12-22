// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageTaskJournalEntry, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GeneralImageQueuedDirection, queuedDirectionCaption, queuedDirectionHandOver } from './GeneralImageQueuedDirection';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: 1, deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });
const queued = { text: 'Make the shadow softer', queuedAt: 100 };
const seen = { taskId: 'task-1', text: queued.text, queuedAt: queued.queuedAt };
const delivered = (at: number): GeneralImageTaskJournalEntry => ({ sequence: 1, stage: 'plan', summary: '', at, event: 'direction-delivered', taskId: 'task-1', step: 1 });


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

  it('keeps Withdraw disabled while the bar is fenced', () => {
    render(<GeneralImageQueuedDirection view={view('experimenting', { pendingDirection: queued })} fenced onWithdraw={vi.fn()} />);
    expect((screen.getByRole('button', { name: COPY.withdraw }) as HTMLButtonElement).disabled).toBe(true);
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
});
