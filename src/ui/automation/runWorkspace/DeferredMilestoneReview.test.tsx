// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AGENT_OUTCOME_EVALUATION_V1,
  type AgentOutcomeEvaluationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { createBlankDocument } from '@/model/Document';
import { DeferredMilestoneReview } from './DeferredMilestoneReview';
import { EMPTY_RESULT_DIFF, type DeferredMilestoneResult } from './types';

afterEach(cleanup);

function evaluation(
  verdict: AgentOutcomeEvaluationV1['verdict'],
): AgentOutcomeEvaluationV1 {
  return Object.freeze({
    version: AGENT_OUTCOME_EVALUATION_V1,
    verdict,
    perAssertion: Object.freeze([]),
    copyCode:
      verdict === 'pass'
        ? ('outcome-pass' as const)
        : verdict === 'fail'
          ? ('outcome-fail' as const)
          : ('outcome-unverifiable' as const),
  });
}

function card(
  key: string,
  verdict: AgentOutcomeEvaluationV1 | null,
): DeferredMilestoneResult {
  return Object.freeze({
    key,
    turn: 2,
    title: 'Change Layer Properties',
    beforeDataUrl: null,
    afterDataUrl: null,
    diff: EMPTY_RESULT_DIFF,
    verdict,
    document: createBlankDocument(64, 64),
    revisionAfter: 3,
    command: Object.freeze({}),
  });
}

function renderReview(results: readonly DeferredMilestoneResult[]) {
  render(
    <DeferredMilestoneReview
      onKeep={() => undefined}
      onUndo={() => undefined}
      results={results}
    />,
  );
  return screen.getByRole('region', { name: 'Milestone review' });
}

describe('DeferredMilestoneReview fail-verdict advice', () => {
  // IMP35 (slate 3.2, copy-only form): the recommendation is words, in
  // text-secondary, and nothing else changes.
  it('states in words that Undo is the recommended answer on a fail card', () => {
    const region = renderReview([card('fail-card', evaluation('fail'))]);
    const advice = within(region).getByTestId(
      'agent-run-milestone-fail-advice',
    );
    expect(advice.textContent).toBe(
      'Undo is the recommended answer for this card.',
    );
    expect(advice.className).toContain('text-secondary');
  });

  it('shows no advice line on a pass, unverifiable, or verdict-free card', () => {
    const region = renderReview([
      card('pass-card', evaluation('pass')),
      card('unverifiable-card', evaluation('unverifiable')),
      card('no-verdict-card', null),
    ]);
    expect(
      within(region).queryByTestId('agent-run-milestone-fail-advice'),
    ).toBeNull();
  });

  it('keeps Keep Edit as the stable primary action even on a fail card', () => {
    // Deliberate: the salience flip (Undo visually primary on a fail card)
    // was REJECTED in the agent-ux slate's Owner decisions — promoting the
    // advisory badge through visual hierarchy would grant it de facto
    // authority. The advice above is words only; do not "fix" this.
    const region = renderReview([card('fail-card', evaluation('fail'))]);
    const keep = within(region).getByRole('button', { name: 'Keep Edit' });
    const undo = within(region).getByRole('button', { name: 'Undo Edit' });
    expect(keep.className).toContain('bg-action');
    expect(undo.className).not.toContain('bg-action');
    expect(undo.className).toContain('border-danger');
  });
});
