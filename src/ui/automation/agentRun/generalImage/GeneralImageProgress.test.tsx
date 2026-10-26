// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GeneralImageProgress } from './GeneralImageProgress';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY } from './generalImageSetupCopy';

const view = (overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'planning', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: { kind: 'planner', startedAt: 1_000 }, startedAt: 1_000, deadlineAt: 61_000, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'Replace', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 2, inspections: 1, modelCalls: 3, imageCostMicros: 100_000, error: null, ...overrides });

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('GeneralImageProgress', () => {
  it('shows factual request elapsed time, time left, and used counts', () => { render(<GeneralImageProgress view={view()} worker={null} allowanceMicros={500_000} onPaceChange={vi.fn()} now={() => 31_000} />); expect(screen.getByText(/Planning next step · 30s elapsed/)).toBeTruthy(); expect(screen.getByLabelText(COPY.timeLeft).textContent).toBe('30s'); expect(screen.getByText('3 / 24 model calls used')).toBeTruthy(); expect(screen.getByText('$0.10 reserved or used · $0.40 remaining')).toBeTruthy(); });
  it('uses a non-live timer and labels held time honestly', () => { render(<GeneralImageProgress view={view({ phase: 'held', activeRequest: null })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />); expect(screen.getByLabelText(COPY.timeLeft).getAttribute('aria-live')).toBe('off'); expect(screen.getByText(COPY.taskTimeContinues)).toBeTruthy(); });
  it('refreshes the visible timer without requiring a task-view update', () => { vi.useFakeTimers(); let current = 31_000; render(<GeneralImageProgress view={view()} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => current} />); current = 32_000; act(() => { vi.advanceTimersByTime(1_000); }); expect(screen.getByLabelText(COPY.timeLeft).textContent).toBe('29s'); });
  it('forwards the selected pace and keeps attempts local and factual', () => { const onPaceChange = vi.fn(); render(<GeneralImageProgress view={view({ attempts: [{ sequence: 1, at: 1, kind: 'experiment', requirementIds: ['req-1'], outcome: 'no-change', candidateId: null, repeatOf: null, changedPixels: 0, outsideMaskDelta: null, verdict: null, note: 'No change.' }], noProgressStreak: 1 })} worker={null} allowanceMicros={null} onPaceChange={onPaceChange} now={() => 1_000} />); fireEvent.change(screen.getByRole('combobox', { name: COPY.pace }), { target: { value: 'each-candidate' } }); expect(onPaceChange).toHaveBeenCalledWith('each-candidate'); expect(screen.getByText(COPY.attempts(1))).toBeTruthy(); expect(screen.queryByText('No change.')).toBeNull(); });
});
