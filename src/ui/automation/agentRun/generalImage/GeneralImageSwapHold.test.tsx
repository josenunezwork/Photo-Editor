// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GeneralImageActionBar } from './GeneralImageActionBar';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GeneralImageProgress } from './GeneralImageProgress';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY } from './generalImageSetupCopy';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

// A press 100 ms after a control changed meaning in place does nothing; one 800 ms after it acts once.
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
function lateThenDeliberate(button: HTMLElement, acted: unknown) {
  pass(100);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(button, { detail: 1 });
  expect(acted).not.toHaveBeenCalled();
  pass(700);
  expect(button.getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(button, { detail: 1 });
  expect(acted).toHaveBeenCalledTimes(1);
}

const candidate = { id: 'candidate-1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'candidate', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] } as GeneralImageCandidate;
const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: 1, deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });
const props = (overrides: Partial<GeneralImageActionBarProps> = {}): GeneralImageActionBarProps => ({ view: view('planning'), selected: null, direction: '', onDirectionChange: vi.fn(), answerDescriptionId: null, startDisabledReason: null, onStart: vi.fn(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn(), onResume: vi.fn(), onSendDirection: vi.fn(), onWithdrawDirection: vi.fn(), onKeep: vi.fn(), onProceed: vi.fn(), onContinue: vi.fn(), onNewTask: vi.fn(), onAnswer: vi.fn(), busy: false, ...overrides });

it('action bar: the second click of a double click on Pause does not cancel the pause', () => {
  const input = props();
  const rendered = render(<GeneralImageActionBar {...input} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.holdAtNextStep }));
  expect(input.onHold).toHaveBeenCalledTimes(1);
  rendered.rerender(<GeneralImageActionBar {...input} view={view('planning', { holdRequested: true })} />);
  lateThenDeliberate(screen.getByRole('button', { name: COPY.cancelHold }), input.onCancelHold);
});

it('action bar: a press aimed at Send does not answer the question that has just arrived, but Enter in the box does', () => {
  const input = props({ direction: 'left one' });
  const rendered = render(<GeneralImageActionBar {...input} />);
  const answering = <GeneralImageActionBar {...input} view={view('needs-input', { question: { text: 'Which mug?' } as unknown as GeneralImageTaskView['question'] })} />;
  rendered.rerender(answering);
  const field = screen.getByRole('textbox');
  field.focus();
  fireEvent.submit(field.closest('form')!);
  expect(input.onAnswer).toHaveBeenCalledTimes(1);
  vi.mocked(input.onAnswer).mockClear();
  lateThenDeliberate(screen.getByRole('button', { name: COPY.answer }), input.onAnswer);
});

it('action bar: a late Stop neither starts again nor keeps', () => {
  const input = props({ onRetry: vi.fn(), retryDisclosure: 'Sends the same photo.' });
  const rendered = render(<GeneralImageActionBar {...input} />);
  rendered.rerender(<GeneralImageActionBar {...input} view={view('failed')} />);
  lateThenDeliberate(screen.getByRole('button', { name: ACTION_COPY.tryAgain }), input.onRetry);
  rendered.rerender(<GeneralImageActionBar {...input} />);
  pass(1000);
  rendered.rerender(<GeneralImageActionBar {...input} view={view('stopped')} selected={candidate} />);
  lateThenDeliberate(screen.getByRole('button', { name: COPY.keep }), input.onKeep);
});

it('progress line: the second click of a double click on Pause After Draft does not cancel the pause', () => {
  const run = { worker: null, now: () => Date.now(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn() };
  const running = (holdRequested: boolean) => view('experimenting', { holdRequested, startedAt: Date.now(), activeRequest: { kind: 'experiment', startedAt: Date.now() } });
  const rendered = render(<GeneralImageProgress {...run} view={running(false)} />);
  fireEvent.click(screen.getByRole('button', { name: PROGRESS_COPY.pauseAfterDraft }));
  expect(run.onHold).toHaveBeenCalledTimes(1);
  rendered.rerender(<GeneralImageProgress {...run} view={running(true)} />);
  lateThenDeliberate(screen.getByRole('button', { name: PROGRESS_COPY.cancelPause }), run.onCancelHold);
});
