// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GeneralImageRecovery, GeneralImageRequestContext } from './GeneralImageRecovery';
import { GENERAL_IMAGE_FAILURE_CAUSE_COPY, GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_ROUTING_COPY } from '@/automationRuntime/generalImage/generalImageModelRoutingCopy';

afterEach(cleanup);

const candidate = { id: 'candidate-1', summary: 'Retained chair result', hardChecks: 'passed', review: 'accepted', reviewRevision: 3, reviewSummary: 'The chair is improved' } as GeneralImageCandidate;
const view = { candidates: [candidate], incumbentCandidateId: candidate.id, intentRevision: 3, pendingDirection: null, transitionPending: false, requirements: [], unmet: [], error: null, summary: '', goal: 'Repair the chair and preserve lighting' } as unknown as GeneralImageTaskView;

describe('General Image recovery evidence presentation', () => {
  it.each([3, 4])('shows the selected critique once when task status repeats it at intent revision %s', intentRevision => {
    render(<GeneralImageRecovery view={{ ...view, summary: candidate.reviewSummary, intentRevision }} selected={candidate} error={null} onSelect={vi.fn()} />);
    expect(screen.getByText(COPY.candidateCritique)).toBeTruthy();
    expect(screen.getAllByText(candidate.reviewSummary)).toHaveLength(1);
    expect(screen.queryByText(COPY.taskSummary)).toBeNull();
    if (intentRevision === candidate.reviewRevision) {
      expect(screen.queryByText(COPY.earlierDirectionReview)).toBeNull();
      expect(screen.getByRole('button', { name: COPY.viewWorking })).toBeTruthy();
    } else {
      expect(screen.getByText(COPY.earlierDirectionReview)).toBeTruthy();
      expect(screen.queryByRole('button', { name: COPY.viewWorking })).toBeNull();
    }
  });

  it.each(['revise', 'rejected'] as const)('qualifies a stale %s critique in selected and historical review', review => {
    const earlier = { ...candidate, review, reviewRevision: 2, reviewSummary: 'The earlier chair edge is distorted' };
    render(<GeneralImageRecovery view={{ ...view, candidates: [earlier], summary: 'Waiting for the latest direction' }} selected={earlier} error={null} onSelect={vi.fn()} />);
    const history = screen.getByText(COPY.rejectedCritiques).closest('details');
    expect(history).toBeTruthy();
    expect(within(history!).getByText(COPY.earlierDirectionReview)).toBeTruthy();
    expect(screen.getAllByText(COPY.earlierDirectionReview)).toHaveLength(2);
    expect(screen.getAllByText(earlier.reviewSummary)).toHaveLength(2);
    expect(screen.getByText('Waiting for the latest direction')).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.viewWorking })).toBeNull();
  });

  it('says a refused model turn once, as the cause, before its next step', () => {
    const busy = MODEL_ROUTING_COPY.refusal['provider-rate-limited'];
    const refused = { ...view, candidates: [], incumbentCandidateId: null, phase: 'partial', notice: null, modelRefusalCause: 'provider-rate-limited', summary: busy, unmet: [busy, 'Match the lighting'], modelCalls: 1, modelCostMicros: 0, modelAllowanceMicros: 100 } as unknown as GeneralImageTaskView;
    const rendered = render(<GeneralImageRecovery view={refused} selected={null} error={null} onSelect={vi.fn()} canRetry />);
    expect(screen.getAllByText(busy)).toHaveLength(1);
    expect(screen.queryByText(COPY.taskSummary)).toBeNull();
    // Other unmet items stay; only the repeated sentence goes.
    expect(screen.getByText('Match the lighting')).toBeTruthy();
    const row = screen.getByText('Match the lighting').closest('li')!;
    expect(row.querySelector('[data-ask-status-glyph="open"]')).not.toBeNull();
    const paragraphs = [...rendered.container.querySelectorAll('section > p')].map(node => node.textContent);
    expect(paragraphs.slice(0, 2)).toEqual([busy, COPY.guidance.modelRefusal['provider-rate-limited']]);
  });

  it('keeps current and undated critiques separate from the earlier-direction qualifier', () => {
    const current = { ...candidate, review: 'revise' as const };
    const undated = { ...current, id: 'candidate-2', reviewRevision: null };
    render(<GeneralImageRecovery view={{ ...view, candidates: [current, undated] }} selected={current} error={null} onSelect={vi.fn()} />);
    expect(screen.queryByText(COPY.earlierDirectionReview)).toBeNull();
  });

  it('qualifies a passed incumbent while explicit unmet requirements remain', () => {
    render(<GeneralImageRequestContext view={{ ...view, unmet: ['Restore the remaining chair leg'] }} />);
    expect(screen.getByText(candidate.summary)).toBeTruthy();
    expect(screen.getByText(COPY.workingResultPartial)).toBeTruthy();
    expect(screen.getByText('Restore the remaining chair leg')).toBeTruthy();
  });

  it('qualifies a passed incumbent from open requirements even when the task unmet list is empty', () => {
    const remaining = { id: 'lighting', text: 'Preserve the lighting', status: 'open' as const, step: null, basis: null, proof: { kind: 'visual' as const } };
    const partial = { ...view, requirements: [remaining] } as GeneralImageTaskView;
    render(<GeneralImageRecovery view={partial} selected={candidate} error={null} onSelect={vi.fn()} />);
    expect(screen.getByText(COPY.workingResultPartial)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.viewWorking })).toBeTruthy();
    expect(screen.queryByText(COPY.earlierDirectionReview)).toBeNull();
  });
  it('retains a distinct task summary, selected critique and a closed cause without forwarding raw errors', () => {
    const summary = 'The latest experiment stopped before producing a replacement.';
    render(<GeneralImageRecovery view={{ ...view, summary, phase: 'failed', terminalReason: 'provider-unavailable', notice: null, error: 'RAW_PROVIDER_ERROR_SENTINEL' }} selected={candidate} error="RAW_UI_ERROR_SENTINEL" onSelect={vi.fn()} />);
    expect(screen.getByText(COPY.taskSummary)).toBeTruthy();
    expect(screen.getByText(summary)).toBeTruthy();
    expect(screen.getByText(COPY.candidateCritique)).toBeTruthy();
    // What failed, in one closed sentence, then the next step; no visible status headings.
    const status = screen.getByRole('region', { name: COPY.taskStatus });
    const [cause, next] = [...status.querySelectorAll(':scope > p')].map(element => element.textContent);
    expect(cause).toBe(GENERAL_IMAGE_FAILURE_CAUSE_COPY['provider-unavailable']);
    expect(next).toBe(COPY.guidance.failedFresh);
    expect(screen.queryAllByRole('heading')).toHaveLength(0);
    expect(screen.queryByText(COPY.safeError)).toBeNull();
    expect(screen.queryByText('RAW_PROVIDER_ERROR_SENTINEL')).toBeNull();
    expect(screen.queryByText('RAW_UI_ERROR_SENTINEL')).toBeNull();
    expect(screen.getByText(candidate.reviewSummary)).toBeTruthy();
  });

  it('names Try Again in the next step only when the panel offers it', () => {
    render(<GeneralImageRecovery view={{ ...view, phase: 'failed', terminalReason: null, notice: null, error: 'RAW' }} selected={null} error={null} canRetry onSelect={vi.fn()} />);
    expect(screen.getByText(COPY.guidance.failed)).toBeTruthy();
    expect(screen.queryByText('RAW')).toBeNull();
  });

  it('says only that an action did not go through when a request that has not failed carries an error', () => {
    render(<GeneralImageRecovery view={{ ...view, phase: 'ready', notice: null, error: null }} selected={candidate} error="RAW_UI_ERROR_SENTINEL" onSelect={vi.fn()} />);
    expect(screen.getByText(COPY.safeError)).toBeTruthy();
    expect(screen.queryByText('RAW_UI_ERROR_SENTINEL')).toBeNull();
  });

  it('keeps incumbent inspection as an explicit selection while a task is stopped', () => {
    const onSelect = vi.fn();
    render(<GeneralImageRecovery view={{ ...view, phase: 'stopped', notice: null }} selected={candidate} error={null} onSelect={onSelect} />);
    expect(screen.getByText(COPY.guidance.stopped)).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.viewWorking }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(candidate.id);
  });

});

describe('refused model turn presentation', () => {
  it('shows the controller sentence once, as the cause, and the cause next step after it', () => {
    const sentence = MODEL_ROUTING_COPY.refusal['allowance-exhausted'];
    render(<GeneralImageRecovery view={{ ...view, phase: 'partial', notice: null, modelCalls: 1, modelCostMicros: 0, modelAllowanceMicros: 100, canProceed: false, holdRequested: false, incumbentCandidateId: null, summary: sentence, unmet: [sentence], modelRefusalCause: 'allowance-exhausted' }} selected={null} error={null} onSelect={vi.fn()} />);
    const status = screen.getByRole('region', { name: COPY.taskStatus });
    expect(within(status).queryByText(COPY.taskSummary)).toBeNull();
    expect(within(status).queryByText(COPY.unmet)).toBeNull();
    expect(within(status).getAllByText(sentence)).toHaveLength(1);
    const next = within(status).getByText(COPY.guidance.modelRefusal['allowance-exhausted']);
    expect(within(status).getByText(sentence).compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
