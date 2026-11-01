// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GeneralImageProgress } from './GeneralImageProgress';
import { GENERAL_IMAGE_COPY, GENERAL_IMAGE_STATUS_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY, generalImageModelAllowanceCopy, generalImageModelReceiptCopy } from './generalImageSetupCopy';

const view = (overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'planning', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: { kind: 'planner', startedAt: 1_000 }, startedAt: 1_000, deadlineAt: 61_000, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'Replace', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 2, inspections: 1, modelCalls: 3, imageCostMicros: 100_000, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('GeneralImageProgress', () => {
  it('keeps the factual request and time strip visible while usage starts in a closed disclosure', () => { const rendered = render(<GeneralImageProgress view={view()} worker={null} allowanceMicros={500_000} onPaceChange={vi.fn()} now={() => 31_000} />); expect(screen.getByText(/Planning next step · 30s elapsed/)).toBeTruthy(); expect(rendered.container.querySelector('[data-general-image-now]')).toBeTruthy(); expect(screen.queryByText(GENERAL_IMAGE_STATUS_COPY.planning, { exact: true })).toBeNull(); expect(screen.getByLabelText(COPY.timeLeft).textContent).toBe('30s'); expect(rendered.container.querySelector('[aria-live="polite"]')).toBeNull(); const summary = screen.getByText(COPY.details); const details = summary.closest('details'); expect(details?.open).toBe(false); fireEvent.click(summary); expect(details?.open).toBe(true); expect(screen.getByText(/3 \/ 24 model calls used/)).toBeTruthy(); expect(screen.getByText(/\$0\.10 reserved or used · \$0\.40 remaining/)).toBeTruthy(); });
  it('keeps model spending separate from image services and discloses routed receipts on demand', () => {
    const routine = { taskId: 'task-1', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'routine-model', reservedMicros: 21_000, usage: { inputTokens: 1_000, outputTokens: 200, cachedInputTokens: 0, cacheWriteTokens: 1_000, estimatedCostMicros: 425 } };
    const repair = { ...routine, route: 'repair' as const, model: 'repair-model', reservedMicros: 210_000, usage: null };
    render(<GeneralImageProgress view={view({ modelCostMicros: 231_000, modelAllowanceMicros: 5_000_000, modelReceipts: [routine, repair] })} worker={null} allowanceMicros={500_000} onPaceChange={vi.fn()} now={() => 31_000} />);
    fireEvent.click(screen.getByText(COPY.details));
    expect(screen.getByText(`${COPY.modelUsage}: ${generalImageModelAllowanceCopy(231_000, 5_000_000)}`)).toBeTruthy();
    expect(screen.getByText(COPY.imageUsage, { exact: false })).toBeTruthy();
    const receiptSummary = screen.getByText(COPY.modelReceipts);
    expect(receiptSummary.closest('details')?.open).toBe(false);
    fireEvent.click(receiptSummary);
    expect(screen.getByText(COPY.modelReceiptMeaning)).toBeTruthy();
    expect(screen.getByText(generalImageModelReceiptCopy(routine))).toBeTruthy();
    expect(screen.getByText(generalImageModelReceiptCopy(repair))).toBeTruthy();
    expect(generalImageModelReceiptCopy(routine)).toContain(COPY.modelEstimate('$0.000425'));
    expect(generalImageModelReceiptCopy(repair)).toContain(COPY.modelUsageUnknown);
  });
  it('uses a non-live timer and shows held time semantics with or without a concrete boundary', () => { const rendered = render(<GeneralImageProgress view={view({ phase: 'held', activeRequest: null, holdPoint: 'before-planner' })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />); expect(screen.getByLabelText(COPY.timeLeft).getAttribute('aria-live')).toBe('off'); expect(screen.getByText(/Held before planning the next step/)).toBeTruthy(); expect(screen.getByText(COPY.taskTimeContinues, { exact: false })).toBeTruthy(); expect(screen.queryByText(GENERAL_IMAGE_STATUS_COPY.held, { exact: true })).toBeNull(); rendered.rerender(<GeneralImageProgress view={view({ phase: 'held', activeRequest: null, holdPoint: null })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />); expect(screen.getByText(COPY.taskTimeContinues)).toBeTruthy(); });
  it('refreshes the visible timer without requiring a task-view update', () => { vi.useFakeTimers(); let current = 31_000; render(<GeneralImageProgress view={view()} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => current} />); current = 32_000; act(() => { vi.advanceTimersByTime(1_000); }); expect(screen.getByLabelText(COPY.timeLeft).textContent).toBe('29s'); });
  it('keeps the final-minute warning visible before the disclosure opens only for a live task phase', () => { const rendered = render(<GeneralImageProgress view={view({ deadlineAt: 31_000 })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 1_000} />); expect(screen.getByText(GENERAL_IMAGE_COPY.finalMinuteWarning)).toBeTruthy(); expect(rendered.container.querySelector('.border-warn-border')).toBeTruthy(); rendered.rerender(<GeneralImageProgress view={view({ phase: 'published', activeRequest: null, deadlineAt: 31_000 })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 1_000} />); expect(screen.queryByText(GENERAL_IMAGE_COPY.finalMinuteWarning)).toBeNull(); expect(rendered.container.querySelector('.border-warn-border')).toBeNull(); });
  it.each(['published', 'stopped', 'expired', 'failed'] as const)('stops the clock at %s while retaining usage and pace', phase => {
    vi.useFakeTimers();
    const now = vi.fn(() => 1_000);
    const props = { worker: null, allowanceMicros: null, onPaceChange: vi.fn(), now };
    const rendered = render(<GeneralImageProgress {...props} view={view()} />);
    expect(vi.getTimerCount()).toBe(1);
    rendered.rerender(<GeneralImageProgress {...props} view={view({ phase, deadlineAt: 31_000 })} />);
    expect(vi.getTimerCount()).toBe(0);
    now.mockClear();
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(now).not.toHaveBeenCalled();
    expect(rendered.container.querySelector('[data-general-image-now]')).toBeNull();
    expect(screen.queryByText(GENERAL_IMAGE_STATUS_COPY[phase], { exact: true })).toBeNull();
    expect(screen.queryByLabelText(COPY.timeLeft)).toBeNull();
    expect(rendered.container.querySelector('.animate-spin')).toBeNull();
    fireEvent.click(screen.getByText(COPY.details));
    expect(screen.getByRole('combobox', { name: COPY.pace })).toBeTruthy();
    expect(screen.getByText(/3 \/ 24 model calls used/)).toBeTruthy();
    act(() => { vi.runOnlyPendingTimers(); });
    expect(vi.getTimerCount()).toBe(0);
    rendered.rerender(<GeneralImageProgress {...props} view={view()} />);
    expect(vi.getTimerCount()).toBe(1);
    rendered.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('forwards every selected pace and keeps historical verdicts neutral after steering', () => { const onPaceChange = vi.fn(); const accepted = { sequence: 1, at: 1, kind: 'experiment' as const, requirementIds: ['req-1'], outcome: 'candidate' as const, candidateId: 'candidate-1', repeatOf: null, changedPixels: 1, outsideMaskDelta: null, verdict: 'accepted' as const, note: 'Accepted local measurement.' }; const revised = { ...accepted, sequence: 2, requirementIds: ['req-2'], candidateId: 'candidate-2', verdict: 'revise' as const, note: 'Revision requested.' }; const unreviewed = { ...accepted, sequence: 3, requirementIds: ['req-3'], candidateId: 'candidate-3', verdict: 'unreviewed' as const, note: 'No visual evidence shared.' }; render(<GeneralImageProgress view={view({ intentRevision: 1, attempts: [accepted, revised, unreviewed], noProgressStreak: 2 })} worker={null} allowanceMicros={null} onPaceChange={onPaceChange} now={() => 1_000} />); const summary = screen.getByText(COPY.details); expect(summary.closest('details')?.open).toBe(false); fireEvent.click(summary); const select = screen.getByRole('combobox', { name: COPY.pace }); fireEvent.change(select, { target: { value: 'until-accepted' } }); fireEvent.change(select, { target: { value: 'until-complete' } }); fireEvent.change(select, { target: { value: 'each-candidate' } }); expect(onPaceChange).toHaveBeenNthCalledWith(1, 'until-accepted'); expect(onPaceChange).toHaveBeenNthCalledWith(2, 'until-complete'); expect(onPaceChange).toHaveBeenNthCalledWith(3, 'each-candidate'); expect(screen.getByText(COPY.attempts(3))).toBeTruthy(); expect(screen.getByText(COPY.attemptMeaning(3, 2))).toBeTruthy(); expect(screen.getByText(COPY.attemptEntry(2, revised.kind, revised.outcome))).toBeTruthy(); expect(screen.getByText(COPY.attemptRequirements(revised.requirementIds), { exact: false })).toBeTruthy(); expect(screen.getByText(COPY.attemptReview(revised.verdict), { exact: false })).toBeTruthy(); expect(screen.getByText(COPY.attemptReview(unreviewed.verdict), { exact: false })).toBeTruthy(); expect(screen.getByText(COPY.attemptCandidate(accepted.candidateId))).toBeTruthy(); expect(screen.getByText(COPY.attemptNote(accepted.note))).toBeTruthy(); expect(screen.queryByText(/made no progress|requirements complete|current intent/i)).toBeNull(); });
});
