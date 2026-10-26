// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GeneralImageActionBar } from './GeneralImageActionBar';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

afterEach(cleanup);

const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'candidate', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };
const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: 1, deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [], selectedCandidateId: null, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, error: null, ...overrides });

function props(overrides: Partial<GeneralImageActionBarProps> = {}): GeneralImageActionBarProps {
  return { view: view('planning'), selected: null, direction: '', onDirectionChange: vi.fn(), startDisabledReason: null, onStart: vi.fn(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn(), onResume: vi.fn(), onSendDirection: vi.fn(), onWithdrawDirection: vi.fn(), onKeep: vi.fn(), onContinue: vi.fn(), onNewTask: vi.fn(), onAnswer: vi.fn(), busy: false, ...overrides };
}

describe('GeneralImageActionBar', () => {
  it('shows a queued direction that can be withdrawn without clearing the draft', () => {
    const onWithdrawDirection = vi.fn();
    const onDirectionChange = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Keep the sky blue', onDirectionChange, onWithdrawDirection, view: view('planning', { pendingDirection: { text: 'Keep the sky blue', queuedAt: 1 } }) })} />);
    expect(screen.getByText(ACTION_COPY.directionQueued)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.withdraw }));
    expect(onWithdrawDirection).toHaveBeenCalledOnce();
    expect(onDirectionChange).not.toHaveBeenCalled();
  });

  it('offers held review controls and resumes with the typed direction', () => {
    const onResume = vi.fn();
    const onKeep = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Make it warmer', onResume, onKeep, selected: candidate, view: view('held', { holdPoint: 'before-critic', candidates: [candidate], selectedCandidateId: candidate.id }) })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.resumeWithDirection }));
    expect(onResume).toHaveBeenCalledWith('Make it warmer');
    fireEvent.click(screen.getByRole('button', { name: COPY.keepAfterReview }));
    expect(onKeep).toHaveBeenCalledWith('human');
    expect(screen.getByRole('button', { name: COPY.stop })).toBeTruthy();
  });

  it('keeps model acceptance current to the intent revision and fences actions during settlement', () => {
    const onKeep = vi.fn();
    render(<GeneralImageActionBar {...props({ onKeep, selected: { ...candidate, review: 'accepted', reviewRevision: 1 }, view: view('ready', { intentRevision: 2, candidates: [candidate], selectedCandidateId: candidate.id, transitionPending: true }) })} />);
    const keep = screen.getByRole('button', { name: COPY.keepAfterReview }) as HTMLButtonElement;
    expect(keep.disabled).toBe(true);
    expect(screen.getByRole('button', { name: COPY.stop })).toBeTruthy();
  });

  it('keeps Stop available while a cancellable publication is settling', () => {
    const onStop = vi.fn();
    render(<GeneralImageActionBar {...props({ onStop, view: view('publishing', { transitionPending: true }) })} />);
    const stop = screen.getByRole('button', { name: COPY.stop }) as HTMLButtonElement;
    expect(stop.disabled).toBe(false);
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText(ACTION_COPY.direction)).toBeNull();
  });

  it('does not submit a direction while IME composition is active', () => {
    const onSendDirection = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Correct the edge', onSendDirection })} />);
    const input = screen.getByLabelText(ACTION_COPY.direction);
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSendDirection).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    fireEvent.submit(input.closest('form')!);
    expect(onSendDirection).toHaveBeenCalledOnce();
  });
});
